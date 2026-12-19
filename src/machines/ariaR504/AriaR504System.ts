import { PROJECT_SAMPLE_RATE } from '../../audio/AudioStandard';
import { SparseTapeMedium } from '../../cassette/Cassette';
import {
  defaultCompactCassetteLibrary,
  getDspApplicationParamsForCompactCassette,
} from '../../cassette/CompactCassetteLibrary';
import {
  UniversalDspProcessorInstance,
  type UniversalProcessorType,
} from '../../dsp/effects/UniversalProcessorCatalog';
import {
  AriaR504PlaybackHeadStage,
  AriaR504RecordHeadStage,
} from '../../dsp/heads/AriaR504HeadStage';
import {
  applyTrackCrosstalk,
  crosstalkDbToLinearGain,
} from '../../dsp/heads/HeadStage';
import { ChannelMeterAccumulator, type StageMeterTelemetry } from '../../dsp/metering/ChannelMeter';
import { AriaNRDecoder, AriaNREncoder } from '../../dsp/noise-reduction/AriaNR';
import { PreampAriaR504 } from '../../dsp/preamps/PreampAriaR504';
import {
  createChannelPreamp,
  NOMINAL_0VU_INTERNAL,
} from '../../dsp/preamps/TascamPreamp';
import { MagneticTapeStage } from '../../dsp/tape/MagneticTapeStage';
import type { TapeFormulationId } from '../../dsp/tape/TapeProfiles';
import { cubicHermiteRead } from '../../dsp/tape/TapeInterpolation';
import { TransportEngine } from '../../engine/TransportEngine';
import type { TransportSnapshot } from '../../session/Session';
import {
  ARIA_R504_CASSETTE_FORMAT,
  ARIA_R504_HARDWARE_CONFIG,
  ARIA_R504_MACHINE_ID,
  ARIA_R504_TAPE_CONFIG,
  createDefaultAriaR504SessionExtension,
  evaluateCompactCassetteForAriaR504,
} from './AriaR504Config';
import type {
  AriaR504ChannelMode,
  AriaR504ChannelState,
  AriaR504InputSource,
  AriaR504SystemSessionExtension,
  AriaR504TelemetryData,
} from './AriaR504Types';

const BASE_SPEED_M_PER_SEC = ARIA_R504_TAPE_CONFIG.nominalSpeedCmPerSec.value / 100; // 0.09525 m/s
const COUNTER_UNITS_PER_METER = 7.7; // APPROXIMATION: 000..999 on C-60/C-90 @ 3¾ ips

function levelToGain(level01: number): number {
  const c = Math.max(0, Math.min(1, Number.isFinite(level01) ? level01 : 0));
  if (c <= 0.002) return 0;
  return Math.pow(c / 0.75, 1.65);
}

function equalPowerPanGains(pan: number): [number, number] {
  const p = Math.max(-1, Math.min(1, Number.isFinite(pan) ? pan : 0));
  const angle = ((p + 1) * 0.5) * (Math.PI * 0.5);
  return [Math.cos(angle), Math.sin(angle)];
}

export interface AriaR504StepInputs {
  /** External line/mic inputs for channels 1..4 (e.g., from MTR 6-4-2 TAPE LINE OUT 1..4). */
  chIn: readonly [number, number, number, number];
}

export interface AriaR504StepOutputs {
  /** Four individual off-tape/channel LINE OUT RCA outputs (connect to external mixer returns). */
  lineOut: [number, number, number, number];
  /** Stereo MONITOR OUT L/R (feeds headphones & MONITOR OUT RCA). */
  monitorOutL: number;
  monitorOutR: number;
  /** Stereo MIXDOWN OUT L/R (controlled by OUTPUT LEVEL). */
  mixdownOutL: number;
  mixdownOutR: number;
  /** Internal mono bounce SEND bus (pan centered, no automatic treble boost). */
  bounceBus: number;
}

/**
 * ARIA STUDIOTRACK IIII R504 (1984) — Grabador rack independiente de cuatro pistas.
 *
 * Reutiliza la infraestructura compartida de C.A.S.E. sin duplicar motores:
 * - SparseTapeMedium (4 pistas unidireccionales)
 * - TransportEngine (3¾ ips, ±10% pitch, Memory Stop en 000)
 * - MagneticTapeStage (CrO₂ / High Bias 70 µs)
 * - AriaNREncoder / AriaNRDecoder (sistema propietario aproximado, activo fijo)
 * - UniversalDspProcessorInstance (4 loops individuales U-Joint EFFECT SEND/RETURN)
 * - defaultCompactCassetteLibrary (matriz individual sobre los 20 perfiles)
 */
export class AriaR504System {
  public readonly machineId = ARIA_R504_MACHINE_ID;
  public readonly sampleRate: number;
  public readonly tape: SparseTapeMedium;
  public readonly transport: TransportEngine;

  private state: AriaR504SystemSessionExtension;
  private readonly preamps: [PreampAriaR504, PreampAriaR504, PreampAriaR504, PreampAriaR504];
  private readonly nrEncoders: [AriaNREncoder, AriaNREncoder, AriaNREncoder, AriaNREncoder];
  private readonly nrDecoders: [AriaNRDecoder, AriaNRDecoder, AriaNRDecoder, AriaNRDecoder];
  private readonly tapeStages: [MagneticTapeStage, MagneticTapeStage, MagneticTapeStage, MagneticTapeStage];
  private readonly recHeads: [AriaR504RecordHeadStage, AriaR504RecordHeadStage, AriaR504RecordHeadStage, AriaR504RecordHeadStage];
  private readonly playHeads: [AriaR504PlaybackHeadStage, AriaR504PlaybackHeadStage, AriaR504PlaybackHeadStage, AriaR504PlaybackHeadStage];
  private readonly loopProcessors: [
    UniversalDspProcessorInstance,
    UniversalDspProcessorInstance,
    UniversalDspProcessorInstance,
    UniversalDspProcessorInstance,
  ];
  private readonly vuMeters: [
    ChannelMeterAccumulator,
    ChannelMeterAccumulator,
    ChannelMeterAccumulator,
    ChannelMeterAccumulator,
  ];
  private readonly meterSnapScratch: StageMeterTelemetry = { instant: 0, vu: 0, peak: 0, clip: false };
  private readonly trSnapScratch: TransportSnapshot = {
    state: 'STOP',
    positionMeters: 0,
    linearVelocityMetersPerSec: 0,
    headEngagement: 0,
    pitchFraction: 0,
    zeroReferenceMeters: 0,
  };
  private readonly stepOut: AriaR504StepOutputs = {
    lineOut: [0, 0, 0, 0],
    monitorOutL: 0,
    monitorOutR: 0,
    mixdownOutL: 0,
    mixdownOutR: 0,
    bounceBus: 0,
  };
  private readonly chMonitorSignals: [number, number, number, number] = [0, 0, 0, 0];
  private readonly lastWrittenIdx: [number, number, number, number] = [-1, -1, -1, -1];
  private readonly lastWrittenFlux: [number, number, number, number] = [0, 0, 0, 0];
  private readonly lastInputSamples: [number, number, number, number] = [0, 0, 0, 0];
  private readonly lastRecordSamples: [number, number, number, number] = [0, 0, 0, 0];
  private readonly lastPlaybackSamples: [number, number, number, number] = [0, 0, 0, 0];
  private readonly eraseResidualLinear = Math.pow(
    10,
    ARIA_R504_TAPE_CONFIG.headProfile.eraseResidualDb.value / 20
  );
  private readonly crosstalkLinear = crosstalkDbToLinearGain(
    -ARIA_R504_TAPE_CONFIG.headProfile.crosstalkAttenuationDb.value
  );
  private readonly rawTapeBuf: [number, number, number, number] = [0, 0, 0, 0];
  private readonly crosstalkBuf: [number, number, number, number] = [0, 0, 0, 0];
  private readonly pairedLineInputOverride: [boolean, boolean, boolean, boolean] = [
    false,
    false,
    false,
    false,
  ];
  private memoryStopTriggered = false;
  private primaryWriteProtected = false;
  private idleFastPathActive = false;
  private stopSilentSamples = 0;
  private disposed = false;

  constructor(options?: {
    sampleRate?: number;
    tape?: SparseTapeMedium;
    transport?: TransportEngine;
    initialState?: AriaR504SystemSessionExtension;
  }) {
    this.sampleRate = Math.max(8000, options?.sampleRate ?? PROJECT_SAMPLE_RATE);
    this.tape =
      options?.tape ??
      new SparseTapeMedium(85.725, BASE_SPEED_M_PER_SEC, this.sampleRate);
    this.transport =
      options?.transport ??
      new TransportEngine(
        85.725,
        ARIA_R504_HARDWARE_CONFIG.transport,
        ARIA_R504_CASSETTE_FORMAT,
        {
          hasZeroReturn: true,
          hasDualTapeSpeed: false,
          hasPitchEnableSwitch: false,
          hasMemorySearch: false,
        }
      );

    this.state = options?.initialState
      ? structuredClone(options.initialState)
      : createDefaultAriaR504SessionExtension();

    const createDedicatedPreamp = (channelIndex: 0 | 1 | 2 | 3): PreampAriaR504 => {
      const preamp = createChannelPreamp(
        this.sampleRate,
        ARIA_R504_HARDWARE_CONFIG.preamp,
        channelIndex
      );
      if (!(preamp instanceof PreampAriaR504)) {
        throw new Error(
          'AriaR504System requiere una instancia PreampAriaR504 dedicada (no se permite fallback silencioso).'
        );
      }
      return preamp;
    };
    this.preamps = [
      createDedicatedPreamp(0),
      createDedicatedPreamp(1),
      createDedicatedPreamp(2),
      createDedicatedPreamp(3),
    ];
    this.nrEncoders = [
      new AriaNREncoder(this.sampleRate),
      new AriaNREncoder(this.sampleRate),
      new AriaNREncoder(this.sampleRate),
      new AriaNREncoder(this.sampleRate),
    ];
    this.nrDecoders = [
      new AriaNRDecoder(this.sampleRate),
      new AriaNRDecoder(this.sampleRate),
      new AriaNRDecoder(this.sampleRate),
      new AriaNRDecoder(this.sampleRate),
    ];
    const tapeStageConfig = ARIA_R504_HARDWARE_CONFIG.tapeStage;
    this.tapeStages = [
      new MagneticTapeStage(this.sampleRate, tapeStageConfig, 0),
      new MagneticTapeStage(this.sampleRate, tapeStageConfig, 1),
      new MagneticTapeStage(this.sampleRate, tapeStageConfig, 2),
      new MagneticTapeStage(this.sampleRate, tapeStageConfig, 3),
    ];
    this.recHeads = [
      new AriaR504RecordHeadStage(this.sampleRate, 0),
      new AriaR504RecordHeadStage(this.sampleRate, 1),
      new AriaR504RecordHeadStage(this.sampleRate, 2),
      new AriaR504RecordHeadStage(this.sampleRate, 3),
    ];
    this.playHeads = [
      new AriaR504PlaybackHeadStage(this.sampleRate, 0),
      new AriaR504PlaybackHeadStage(this.sampleRate, 1),
      new AriaR504PlaybackHeadStage(this.sampleRate, 2),
      new AriaR504PlaybackHeadStage(this.sampleRate, 3),
    ];
    this.loopProcessors = [
      new UniversalDspProcessorInstance(this.sampleRate),
      new UniversalDspProcessorInstance(this.sampleRate),
      new UniversalDspProcessorInstance(this.sampleRate),
      new UniversalDspProcessorInstance(this.sampleRate),
    ];
    this.vuMeters = [
      new ChannelMeterAccumulator(this.sampleRate),
      new ChannelMeterAccumulator(this.sampleRate),
      new ChannelMeterAccumulator(this.sampleRate),
      new ChannelMeterAccumulator(this.sampleRate),
    ];

    this.applyState(this.state);
  }

  public getState(): AriaR504SystemSessionExtension {
    return structuredClone(this.state);
  }

  public applyState(next: AriaR504SystemSessionExtension): void {
    this.state = structuredClone(next);
    const clampedPitch = Math.max(-0.1, Math.min(0.1, next.pitchFraction));
    this.state.pitchFraction = clampedPitch;
    this.transport.setPitch(clampedPitch);
    const snap = this.transport.getSnapshot();
    this.transport.restoreSnapshot({
      ...snap,
      zeroReferenceMeters: next.counterZeroMeters,
    });

    // Apply Compact Cassette profile strictly if compatible with R504
    const requestedProfile = defaultCompactCassetteLibrary.getById(next.activeCassetteProfileId);
    const effectiveProfile =
      requestedProfile && evaluateCompactCassetteForAriaR504(requestedProfile).isSelectable
        ? requestedProfile
        : defaultCompactCassetteLibrary.getById('tdk-sa')!;
    this.state.activeCassetteProfileId = effectiveProfile.id;
    const dspParams = getDspApplicationParamsForCompactCassette(effectiveProfile);

    for (let i = 0; i < 4; i++) {
      const chState = this.state.channels[i];
      const effectiveSource: AriaR504InputSource = this.pairedLineInputOverride[i]
        ? 'line'
        : chState.inputSource === 'mic'
        ? 'mic'
        : 'line';
      this.preamps[i].setInputMode(effectiveSource);
      // Physical MIC/LINE nominal gain and INPUT trim range are PENDING (no factory spec).
      // Keep effective preamp trim at 0 dB to match session state; never apply legacy Cutec 40 dB.
      this.preamps[i].setTrimDb(0, true);
      this.tapeStages[i].configure(
        dspParams.dspProfileId,
        dspParams.biasTrim,
        1.0,
        70, // R504 fixed 70 µs High Bias / CrO2
        dspParams.calibrationTrimDb
      );
      const loop = chState.loop;
      const procType: UniversalProcessorType = loop.uJointBridged ? 'bypass' : loop.processorType;
      this.loopProcessors[i].configure(procType, loop.params ?? {}, loop.uJointBridged);
    }
  }

  public setChannelMode(channelIndex: 0 | 1 | 2 | 3, mode: AriaR504ChannelMode): void {
    this.state.channels[channelIndex].mode = mode;
  }

  public setChannelInputSource(channelIndex: 0 | 1 | 2 | 3, inputSource: AriaR504InputSource): void {
    const normalized: AriaR504InputSource = inputSource === 'mic' ? 'mic' : 'line';
    this.state.channels[channelIndex].inputSource = normalized;
    this.preamps[channelIndex].setInputMode(
      this.pairedLineInputOverride[channelIndex] ? 'line' : normalized
    );
  }

  /**
   * Forces LINE input mode on channels fed by a verified external mixer connection profile
   * (e.g., MTR 6-4-2 TAPE LINE OUT 1..4 -> R504 LINE IN 1..4) without overwriting the user's
   * autonomous MIC/LINE selection stored in `state.channels[i].inputSource`.
   */
  public setPairedLineInputOverride(channelIndex: 0 | 1 | 2 | 3, forcedLine: boolean): void {
    const flag = Boolean(forcedLine);
    this.pairedLineInputOverride[channelIndex] = flag;
    const autonomous: AriaR504InputSource =
      this.state.channels[channelIndex].inputSource === 'mic' ? 'mic' : 'line';
    this.preamps[channelIndex].setInputMode(flag ? 'line' : autonomous);
  }

  public clearPairedLineInputOverrides(): void {
    for (let i = 0; i < 4; i++) {
      this.pairedLineInputOverride[i] = false;
      const autonomous: AriaR504InputSource =
        this.state.channels[i].inputSource === 'mic' ? 'mic' : 'line';
      this.preamps[i].setInputMode(autonomous);
    }
  }

  public isPairedLineInputOverrideActive(channelIndex: number): boolean {
    return channelIndex >= 0 && channelIndex < 4 ? this.pairedLineInputOverride[channelIndex] : false;
  }

  public getEffectiveInputSource(channelIndex: number): AriaR504InputSource {
    if (channelIndex < 0 || channelIndex >= 4) return 'line';
    if (this.pairedLineInputOverride[channelIndex]) return 'line';
    return this.state.channels[channelIndex].inputSource === 'mic' ? 'mic' : 'line';
  }

  public setChannelLoop(
    channelIndex: 0 | 1 | 2 | 3,
    uJointBridged: boolean,
    processorType: UniversalProcessorType,
    params: Record<string, number> = {}
  ): void {
    this.state.channels[channelIndex].loop = {
      uJointBridged,
      processorType,
      params: { ...params },
    };
    this.loopProcessors[channelIndex].configure(
      uJointBridged ? 'bypass' : processorType,
      params,
      uJointBridged
    );
  }

  /**
   * Contacto momentáneo normalmente abierto del pedal remoto (REMOTE FOOT SWITCH).
   * Al cerrarse, activa grabación sobre todos los canales en estado REC.
   */
  public setFootswitchClosed(closed: boolean): void {
    const prev = this.state.footswitchClosed;
    this.state.footswitchClosed = Boolean(closed);
    if (closed && !prev) {
      const hasArmed = this.state.channels.some((c) => c.mode === 'rec');
      if (hasArmed && this.state.powerOn) {
        this.transport.pressRecord();
      }
    }
  }

  public resetCounter(): void {
    this.state.counterZeroMeters = this.transport.getPositionMeters();
    this.transport.resetZeroCounter();
    this.memoryStopTriggered = false;
  }

  public getCounterDigits(): number {
    const deltaMeters = this.transport.getPositionMeters() - this.state.counterZeroMeters;
    const raw = Math.round(deltaMeters * COUNTER_UNITS_PER_METER);
    return ((raw % 1000) + 1000) % 1000;
  }

  public selectCassetteProfile(profileId: string): { accepted: boolean; reason: string } {
    const profile = defaultCompactCassetteLibrary.getById(profileId);
    if (!profile) {
      return { accepted: false, reason: `Perfil "${profileId}" no encontrado en CompactCassetteLibrary.` };
    }
    const evalRow = evaluateCompactCassetteForAriaR504(profile);
    if (!evalRow.isSelectable) {
      return { accepted: false, reason: evalRow.reason };
    }
    this.state.activeCassetteProfileId = profile.id;
    const dspParams = getDspApplicationParamsForCompactCassette(profile);
    for (let i = 0; i < 4; i++) {
      this.tapeStages[i].configure(dspParams.dspProfileId, dspParams.biasTrim, 1.0, 70, dspParams.calibrationTrimDb);
    }
    return { accepted: true, reason: evalRow.reason };
  }

  public getPreamp(channelIndex: number): PreampAriaR504 | null {
    return channelIndex >= 0 && channelIndex < 4 ? this.preamps[channelIndex] : null;
  }

  public getTapeStage(trackIndex: number): MagneticTapeStage | null {
    return trackIndex >= 0 && trackIndex < 4 ? this.tapeStages[trackIndex] : null;
  }

  public getRecordHeadStage(trackIndex: number): AriaR504RecordHeadStage | null {
    return trackIndex >= 0 && trackIndex < 4 ? this.recHeads[trackIndex] : null;
  }

  public getPlaybackHeadStage(trackIndex: number): AriaR504PlaybackHeadStage | null {
    return trackIndex >= 0 && trackIndex < 4 ? this.playHeads[trackIndex] : null;
  }

  public getNrEncoder(trackIndex: number): AriaNREncoder | null {
    return trackIndex >= 0 && trackIndex < 4 ? this.nrEncoders[trackIndex] : null;
  }

  public getNrDecoder(trackIndex: number): AriaNRDecoder | null {
    return trackIndex >= 0 && trackIndex < 4 ? this.nrDecoders[trackIndex] : null;
  }

  public setPrimaryWriteProtected(protectedFlag: boolean): void {
    this.primaryWriteProtected = Boolean(protectedFlag);
  }

  public isPrimaryWriteProtected(): boolean {
    return this.primaryWriteProtected;
  }

  public setCassetteProfile(
    formulationId: TapeFormulationId,
    biasOffset = 0,
    coercivityRetention = 1.0,
    calibrationTrimDb = 0,
    writeProtected = false
  ): void {
    this.primaryWriteProtected = Boolean(writeProtected);
    const libProfile = defaultCompactCassetteLibrary.getById(formulationId);
    const safeBias = Math.max(-0.5, Math.min(0.5, Number.isFinite(biasOffset) ? biasOffset : 0));
    const safeCoercivity = Math.max(0.1, Math.min(1.0, Number.isFinite(coercivityRetention) ? coercivityRetention : 1.0));
    const safeTrim = Number.isFinite(calibrationTrimDb) ? calibrationTrimDb : 0;
    if (libProfile && evaluateCompactCassetteForAriaR504(libProfile).isSelectable) {
      this.state.activeCassetteProfileId = libProfile.id;
      const dspParams = getDspApplicationParamsForCompactCassette(libProfile);
      for (let i = 0; i < 4; i++) {
        this.tapeStages[i].configure(
          dspParams.dspProfileId,
          dspParams.biasTrim + safeBias,
          safeCoercivity,
          70, // R504 fixed 70 µs High Bias / CrO2
          dspParams.calibrationTrimDb + safeTrim
        );
      }
      return;
    }
    // Keep tape head profile strictly immutable; apply formulation with R504 70 µs EQ contract
    for (let i = 0; i < 4; i++) {
      this.tapeStages[i].configure(formulationId, safeBias, safeCoercivity, 70, safeTrim);
    }
  }

  public getLastInputSample(channelIndex: number): number {
    return channelIndex >= 0 && channelIndex < 4 ? this.lastInputSamples[channelIndex] : 0;
  }

  public getLastRecordSample(channelIndex: number): number {
    return channelIndex >= 0 && channelIndex < 4 ? this.lastRecordSamples[channelIndex] : 0;
  }

  public getLastPlaybackSample(channelIndex: number): number {
    return channelIndex >= 0 && channelIndex < 4 ? this.lastPlaybackSamples[channelIndex] : 0;
  }

  public getChannelVuLevel(channelIndex: number): number {
    if (channelIndex < 0 || channelIndex >= 4) return 0;
    this.vuMeters[channelIndex].fillSnapshot(this.meterSnapScratch);
    return Math.max(0, Math.min(1.5, this.meterSnapScratch.vu / NOMINAL_0VU_INTERNAL));
  }

  public wasIdleFastPath(): boolean {
    return this.idleFastPathActive;
  }

  public reset(): void {
    for (let i = 0; i < 4; i++) {
      this.preamps[i].reset();
      this.nrEncoders[i].reset();
      this.nrDecoders[i].reset();
      this.tapeStages[i].reset();
      this.recHeads[i].reset();
      this.playHeads[i].reset();
      this.loopProcessors[i].reset();
      this.vuMeters[i].reset();
      this.lastWrittenIdx[i] = -1;
      this.lastWrittenFlux[i] = 0;
      this.lastInputSamples[i] = 0;
      this.lastRecordSamples[i] = 0;
      this.lastPlaybackSamples[i] = 0;
      this.chMonitorSignals[i] = 0;
    }
    this.memoryStopTriggered = false;
    this.idleFastPathActive = false;
    this.stopSilentSamples = 0;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (let i = 0; i < 4; i++) {
      this.preamps[i].reset();
      this.loopProcessors[i].dispose();
    }
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  /**
   * Procesa una muestra de las 4 pistas y canales independientes del Aria R504.
   *
   * Regla estricta de estado REC / PLAY / SEND y Aria NR:
   * - PLAY: reproduce pista -> Head PLAY -> Tape PB -> AriaNRDecoder -> U-Joint Loop -> OUTPUT/PAN. Protege contra sobrescritura.
   * - SEND: reproduce pista -> Head PLAY -> Tape PB -> AriaNRDecoder -> U-Joint Loop -> OUTPUT -> bus de bounce mono (pan centrado, SIN compensación automática de agudos).
   * - REC: recibe (input externo * INPUT) o (bus de bounce si hay pistas en SEND; nunca la propia pista) -> U-Joint Loop -> AriaNREncoder -> Tape REC -> Head REC -> escritura en cinta.
   */
  public processSample(inputs: AriaR504StepInputs, advanceTransport = true): AriaR504StepOutputs {
    if (!this.state.powerOn || this.disposed) {
      this.stepOut.lineOut[0] = 0;
      this.stepOut.lineOut[1] = 0;
      this.stepOut.lineOut[2] = 0;
      this.stepOut.lineOut[3] = 0;
      this.stepOut.monitorOutL = 0;
      this.stepOut.monitorOutR = 0;
      this.stepOut.mixdownOutL = 0;
      this.stepOut.mixdownOutR = 0;
      this.stepOut.bounceBus = 0;
      return this.stepOut;
    }

    const prevPosMeters = this.transport.getPositionMeters();
    if (advanceTransport) {
      this.transport.step(1 / this.sampleRate);
    }
    this.transport.fillSnapshot(this.trSnapScratch);

    // Memory Stop stops REW strictly at 000 relative to counterZeroMeters (no digital autolocate)
    if (
      this.state.memoryStopEnabled &&
      this.trSnapScratch.state === 'REWIND' &&
      prevPosMeters > this.state.counterZeroMeters &&
      this.trSnapScratch.positionMeters <= this.state.counterZeroMeters
    ) {
      this.transport.seekToMeters(this.state.counterZeroMeters);
      this.transport.pressStop();
      this.memoryStopTriggered = true;
      this.transport.fillSnapshot(this.trSnapScratch);
    }

    const st = this.trSnapScratch.state;
    const hEng = this.trSnapScratch.headEngagement;
    const absVel = Math.abs(this.trSnapScratch.linearVelocityMetersPerSec);
    const speedRatio = absVel > 0 ? Math.max(0.5, Math.min(1.5, absVel / BASE_SPEED_M_PER_SEC)) : 1.0;
    const tapeSamplePos = this.trSnapScratch.positionMeters * (this.sampleRate / BASE_SPEED_M_PER_SEC);
    const headEngaged = hEng >= 0.85;
    const isPlaying = (st === 'PLAY' || st === 'RECORD') && headEngaged;
    const isRecordingTransport = st === 'RECORD' && headEngaged && !this.primaryWriteProtected;

    const allInputsSilent =
      inputs.chIn[0] === 0 &&
      inputs.chIn[1] === 0 &&
      inputs.chIn[2] === 0 &&
      inputs.chIn[3] === 0;
    const isStopSettled = st === 'STOP' && absVel === 0 && hEng <= 1e-6;
    if (isStopSettled && allInputsSilent) {
      this.stopSilentSamples++;
      if (this.stopSilentSamples > 256) {
        this.idleFastPathActive = true;
        this.stepOut.lineOut[0] = 0;
        this.stepOut.lineOut[1] = 0;
        this.stepOut.lineOut[2] = 0;
        this.stepOut.lineOut[3] = 0;
        this.stepOut.monitorOutL = 0;
        this.stepOut.monitorOutR = 0;
        this.stepOut.mixdownOutL = 0;
        this.stepOut.mixdownOutR = 0;
        this.stepOut.bounceBus = 0;
        this.lastInputSamples[0] = 0;
        this.lastInputSamples[1] = 0;
        this.lastInputSamples[2] = 0;
        this.lastInputSamples[3] = 0;
        this.lastRecordSamples[0] = 0;
        this.lastRecordSamples[1] = 0;
        this.lastRecordSamples[2] = 0;
        this.lastRecordSamples[3] = 0;
        this.lastPlaybackSamples[0] = 0;
        this.lastPlaybackSamples[1] = 0;
        this.lastPlaybackSamples[2] = 0;
        this.lastPlaybackSamples[3] = 0;
        return this.stepOut;
      }
    } else {
      this.stopSilentSamples = 0;
      this.idleFastPathActive = false;
    }

    // Pass 1: Read & decode PLAY and SEND tracks first so bounceBus has zero self-feedback and zero double-summing
    let bounceSum = 0;
    let sendCount = 0;
    let mixL = 0;
    let mixR = 0;
    let monL = 0;
    let monR = 0;
    const chMonitorSignals = this.chMonitorSignals;
    chMonitorSignals[0] = 0;
    chMonitorSignals[1] = 0;
    chMonitorSignals[2] = 0;
    chMonitorSignals[3] = 0;

    // Pass 1a: Read raw magnetic flux across all 4 tracks and apply adjacent-track crosstalk (-50 dB system spec)
    let anyRawTape = false;
    for (let i = 0; i < 4; i++) {
      this.playHeads[i].updateDynamicHeadGeometry(hEng, Math.max(BASE_SPEED_M_PER_SEC * 0.5, absVel), 0, false, 0);
      this.recHeads[i].updateDynamicHeadGeometry(hEng, Math.max(BASE_SPEED_M_PER_SEC * 0.5, absVel), 0, false);
      this.tapeStages[i].setTapeSpeedRatio(speedRatio);
      if (isPlaying) {
        const rawFlux = cubicHermiteRead(this.tape, i, tapeSamplePos);
        this.rawTapeBuf[i] = rawFlux;
        if (rawFlux !== 0) anyRawTape = true;
      } else {
        this.rawTapeBuf[i] = 0;
      }
    }
    if (anyRawTape) {
      applyTrackCrosstalk(
        this.rawTapeBuf[0],
        this.rawTapeBuf[1],
        this.rawTapeBuf[2],
        this.rawTapeBuf[3],
        this.crosstalkBuf,
        this.crosstalkLinear
      );
    } else {
      this.crosstalkBuf[0] = 0;
      this.crosstalkBuf[1] = 0;
      this.crosstalkBuf[2] = 0;
      this.crosstalkBuf[3] = 0;
    }

    // Pass 1b: Decode PLAY and SEND tracks first so bounceBus has zero self-feedback and zero double-summing
    for (let i = 0; i < 4; i++) {
      const ch = this.state.channels[i] as AriaR504ChannelState;
      if (ch.mode === 'play' || ch.mode === 'send') {
        let decoded = 0;
        if (isPlaying) {
          const headSig = this.playHeads[i].processPlaybackSample(this.crosstalkBuf[i]);
          const tapeSig = this.tapeStages[i].processPlaybackSample(headSig, true);
          decoded = this.nrDecoders[i].processSample(tapeSig);
        } else if (!isStopSettled) {
          // Allow smooth decay while transport is winding/releasing heads without spinning indefinitely in STOP
          const headSig = this.playHeads[i].processPlaybackSample(0);
          const tapeSig = this.tapeStages[i].processPlaybackSample(headSig, false);
          decoded = this.nrDecoders[i].processSample(tapeSig);
        }
        const afterLoop = ch.loop.uJointBridged
          ? decoded
          : this.loopProcessors[i].processMono(decoded);
        const outGain = levelToGain(ch.outputLevel);
        const chLineOut = afterLoop * outGain;

        this.lastInputSamples[i] = 0;
        this.lastRecordSamples[i] = 0;
        this.lastPlaybackSamples[i] = chLineOut;
        this.stepOut.lineOut[i] = chLineOut;
        chMonitorSignals[i] = chLineOut;
        this.vuMeters[i].processSample(chLineOut, Math.abs(chLineOut) >= NOMINAL_0VU_INTERNAL * 1.9);

        if (ch.mode === 'send') {
          // Bounce mono: PAN is strictly centered; no automatic treble boost
          bounceSum += chLineOut;
          sendCount += 1;
        } else {
          // PLAY channel contributes to stereo mix according to OUT-PAN
          const [gL, gR] = equalPowerPanGains(ch.pan);
          mixL += chLineOut * gL;
          mixR += chLineOut * gR;
        }
      }
    }

    // Pass 2: Handle REC channels (strictly isolated from own playback to forbid feedback / self-recording)
    const rawIdx = Math.floor(tapeSamplePos);
    const totalSamples = this.tape.totalSamplesPerTrack;
    for (let i = 0; i < 4; i++) {
      const ch = this.state.channels[i];
      if (ch.mode !== 'rec') {
        this.lastWrittenIdx[i] = -1;
        continue;
      }

      // Existing operational MIC/LINE scale (APPROXIMATION; physical MIC/LINE gain difference is PENDING).
      // Channels fed by a paired external mixer LINE OUT operate strictly in LINE (extSourceScale = 1.0).
      const effectiveSource = this.pairedLineInputOverride[i] ? 'line' : ch.inputSource;
      const extSourceScale = effectiveSource === 'mic' ? 1.85 : 1.0;
      const preamped = this.preamps[i].processSample(inputs.chIn[i] * extSourceScale, true);
      // Implemented behavior: INPUT level is applied post-preamp (physical placement in 1984 schematic is PENDING).
      const extIn = preamped * levelToGain(ch.inputLevel);
      this.lastInputSamples[i] = preamped;
      // If bouncing (sendCount > 0), destination REC track receives the mono bounce sum (plus any external input)
      const preLoop = sendCount > 0 ? bounceSum + extIn : extIn;
      const afterLoop = ch.loop.uJointBridged
        ? preLoop
        : this.loopProcessors[i].processMono(preLoop);

      // Proprietary Aria NR encoder acts exclusively in the record path before tape
      const encoded = this.nrEncoders[i].processSample(afterLoop);
      const tapeFlux = this.recHeads[i].processRecordSample(this.tapeStages[i].processRecordSample(encoded));
      this.lastRecordSamples[i] = afterLoop;
      this.lastPlaybackSamples[i] = 0;

      if (isRecordingTransport && rawIdx >= 0 && rawIdx < totalSamples) {
        const prevIdx = this.lastWrittenIdx[i];
        if (prevIdx < 0 || rawIdx <= prevIdx || rawIdx - prevIdx > 16) {
          const ex = this.tape.readSample(i, rawIdx);
          this.tape.writeSample(i, rawIdx, ex * this.eraseResidualLinear + tapeFlux);
        } else {
          const span = rawIdx - prevIdx;
          const prevFlux = this.lastWrittenFlux[i];
          for (let s = 1; s <= span; s++) {
            const writeIdx = prevIdx + s;
            if (writeIdx >= 0 && writeIdx < totalSamples) {
              const ex = this.tape.readSample(i, writeIdx);
              this.tape.writeSample(i, writeIdx, ex * this.eraseResidualLinear + prevFlux + (tapeFlux - prevFlux) * (s / span));
            }
          }
        }
        this.lastWrittenIdx[i] = rawIdx;
        this.lastWrittenFlux[i] = tapeFlux;
      } else {
        this.lastWrittenIdx[i] = -1;
      }

      const recMonitor = afterLoop * levelToGain(ch.outputLevel);
      this.stepOut.lineOut[i] = recMonitor;
      chMonitorSignals[i] = recMonitor;
      const [gL, gR] = equalPowerPanGains(ch.pan);
      mixL += recMonitor * gL;
      mixR += recMonitor * gR;
      this.vuMeters[i].processSample(afterLoop, Math.abs(afterLoop) >= NOMINAL_0VU_INTERNAL * 1.9);
    }

    // Monitor routing: MONITOR 1-4 (mono to both ears) or MIX (stereo)
    if (this.state.monitorSelect === 'mix') {
      monL = mixL;
      monR = mixR;
    } else {
      const idx = this.state.monitorSelect - 1;
      const soloSig = chMonitorSignals[idx] ?? 0;
      monL = soloSig;
      monR = soloSig;
    }

    const monGain = levelToGain(this.state.monitorLevel);
    const outGain = levelToGain(this.state.outputLevel);
    this.stepOut.monitorOutL = monL * monGain;
    this.stepOut.monitorOutR = monR * monGain;
    this.stepOut.mixdownOutL = mixL * outGain;
    this.stepOut.mixdownOutR = mixR * outGain;
    this.stepOut.bounceBus = bounceSum;

    return this.stepOut;
  }

  public fillTelemetry(target: AriaR504TelemetryData): AriaR504TelemetryData {
    target.active = this.state.powerOn && !this.disposed;
    for (let i = 0; i < 4; i++) {
      this.vuMeters[i].fillSnapshot(this.meterSnapScratch);
      target.vuMeters[i] = Math.max(0, Math.min(1.5, this.meterSnapScratch.vu / NOMINAL_0VU_INTERNAL));
      target.peakMeters[i] = Math.max(0, Math.min(2.0, this.meterSnapScratch.peak / NOMINAL_0VU_INTERNAL));
      target.clipLeds[i] = this.meterSnapScratch.clip;
    }
    target.counterDigits = this.getCounterDigits();
    target.memoryStopTriggered = this.memoryStopTriggered;
    this.transport.fillSnapshot(target.transport);
    target.isRecording = target.transport.state === 'RECORD' && target.transport.headEngagement >= 0.85;
    target.isPlaying = (target.transport.state === 'PLAY' || target.transport.state === 'RECORD') && target.transport.headEngagement >= 0.85;
    return target;
  }
}
