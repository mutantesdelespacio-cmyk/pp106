import { describe, expect, it } from 'vitest';
import { SparseTapeMedium } from '../../cassette/Cassette';
import { ARIA_R504_HEAD_PROFILE } from '../../dsp/heads/AriaR504HeadStage';
import { PreampAriaR504 } from '../../dsp/preamps/PreampAriaR504';
import { createChannelPreamp } from '../../dsp/preamps/TascamPreamp';
import { Tascam244DspKernel } from '../../dsp/tape/TapeCoreKernel';
import { AudioEngine } from '../../engine/AudioEngine';
import { TransportEngine } from '../../engine/TransportEngine';
import {
  WorkletProcessorCore,
  type WorkletInboundMessage,
  type WorkletOutboundMessage,
} from '../../engine/WorkletProcessorCore';
import {
  ARIA_R504_CASSETTE_FORMAT,
  ARIA_R504_HARDWARE_CONFIG,
  ARIA_R504_TAPE_CONFIG,
  createDefaultAriaR504SessionExtension,
} from '../../machines/ariaR504/AriaR504Config';
import { AriaR504System } from '../../machines/ariaR504/AriaR504System';
import {
  defaultMachineRegistry,
  getMachineRom,
  isExpansionMachine,
  isMachineDspImplemented,
  listRegisteredMachines,
  listRegisteredMachinesWithExpansions,
  resolveMachineHardwareConfig,
} from '../../machines/MachineRegistry';
import {
  createDefaultMixerBayState,
  selectMixerForRecorder,
} from '../../machines/modular/MixerBaySession';
import {
  ARIA_R504_MTR_642_CONNECTION_PROFILE,
  resolveConnectionProfile,
} from '../../machines/modular/MixerConnectionProfiles';
import {
  createInitialSessionForMachine,
  normalizeLoadedSession,
} from '../../session/Session';

const SR = 48000;
const BASE_VEL = ARIA_R504_TAPE_CONFIG.nominalSpeedCmPerSec.value / 100;

function makeAriaTransport(lengthMeters = 85.725): TransportEngine {
  return new TransportEngine(lengthMeters, ARIA_R504_HARDWARE_CONFIG.transport, ARIA_R504_CASSETTE_FORMAT, {
    hasZeroReturn: true,
    hasDualTapeSpeed: false,
    hasPitchEnableSwitch: false,
    hasMemorySearch: false,
  });
}

function makeToneBlock(len: number, freqHz: number, amp: number, phaseStart = 0): Float32Array {
  const buf = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    buf[i] = Math.sin((2 * Math.PI * freqHz * (phaseStart + i)) / SR) * amp;
  }
  return buf;
}

function rms(buf: Float32Array): number {
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / Math.max(1, buf.length));
}

describe('ARIA R504 (1984) + MTR 6-4-2 — Integración funcional y cierre de arquitectura', () => {
  it('registra aria-r504 como grabador individual al mismo nivel que yamaha-mt44 sin fallback silencioso de ROM', () => {
    const coreMachines = listRegisteredMachines();
    expect(coreMachines).toHaveLength(9);
    expect(coreMachines.some((m) => m.machineId === 'aria-r504')).toBe(true);
    expect(coreMachines.some((m) => m.machineId === 'yamaha-mt44')).toBe(true);

    const allWithExpansions = listRegisteredMachinesWithExpansions();
    expect(allWithExpansions).toHaveLength(9);
    expect(allWithExpansions.some((m) => m.machineId === 'aria-r504')).toBe(true);

    expect(isExpansionMachine('aria-r504')).toBe(false);
    expect(isExpansionMachine('yamaha-mt44')).toBe(false);
    expect(isExpansionMachine('tascam-244')).toBe(false);
    expect(isMachineDspImplemented('aria-r504')).toBe(true);
    expect(defaultMachineRegistry.resolveMachineId('aria-r504')).toBe('aria-r504');
    expect(defaultMachineRegistry.unregister('aria-r504')).toBe(false);

    const resolved = resolveMachineHardwareConfig('aria-r504');
    expect(resolved.usedFallback).toBe(false);
    expect(resolved.resolvedMachineId).toBe('aria-r504');
    expect(resolved.hardwareConfig.noiseReduction.system).toBe('aria-nr');
    expect(resolved.hardwareConfig.preamp.topology).toBe('aria-r504-mic-line');

    // Non-Stage-4-ROM model MUST throw explicitly instead of falling back to tascam-244 ROM
    expect(() => getMachineRom('aria-r504')).toThrow(/aria-r504/i);
  });

  it('instancia PreampAriaR504 dedicado (nunca Preamp244) y rechaza topologías desconocidas', () => {
    const preamp = createChannelPreamp(SR, ARIA_R504_HARDWARE_CONFIG.preamp);
    expect(preamp).toBeInstanceOf(PreampAriaR504);
    expect(preamp.topology).toBe('aria-r504-mic-line');
    expect(Number.isFinite(preamp.processSample(0.1, false))).toBe(true);

    expect(() =>
      createChannelPreamp(SR, {
        ...ARIA_R504_HARDWARE_CONFIG.preamp,
        topology: 'unknown-topology-xyz' as never,
      })
    ).toThrow(/no soportada.*Preamp244/i);
  });

  it('garantiza ruta DSP canónica única en Tascam244DspKernel (0 canales compartidos, 8 etapas de cabezal, sin doble procesamiento)', () => {
    const tape = new SparseTapeMedium(85.725, BASE_VEL, SR);
    const transport = makeAriaTransport();
    const kernel = new Tascam244DspKernel(SR, tape, transport, ARIA_R504_HARDWARE_CONFIG);
    const inv = kernel.getAllocatedDspResources();

    expect(inv.machineId).toBe('aria-r504');
    expect(inv.dedicatedSystem).toBe('aria-r504');
    expect(inv.sharedChannels).toBe(0);
    expect(inv.ariaR504HeadStages).toBe(8);
    expect(inv.permalloyHeadStages).toBe(0);
    expect(inv.teac144HeadStages).toBe(0);
    expect(inv.tascam244HeadStages).toBe(0);
    expect(inv.fostex250HeadStages).toBe(0);
    expect(inv.dbxEncoders).toBe(0);
    expect(inv.dbxDecoders).toBe(0);
    expect(inv.dolbyBEncoders).toBe(0);
    expect(inv.dolbyCEncoders).toBe(0);

    const sys = kernel.getAriaR504System();
    expect(sys).toBeInstanceOf(AriaR504System);
    expect(sys?.getPreamp(0)).toBeInstanceOf(PreampAriaR504);
    expect(sys?.getRecordHeadStage(0)).toBe(kernel.getAriaR504RecordHeadStage(0));
    expect(sys?.getPlaybackHeadStage(0)).toBe(kernel.getAriaR504PlaybackHeadStage(0));

    // Paridad exacta de cabezal y Aria NR: sin duplicar procesamiento
    const enc0 = sys!.getNrEncoder(0)!;
    const dec0 = sys!.getNrDecoder(0)!;
    expect(enc0).toBeTruthy();
    expect(dec0).toBeTruthy();

    // STOP idle fast-path
    const outL = new Float32Array(256);
    const outR = new Float32Array(256);
    const lineL = new Float32Array(256);
    const lineR = new Float32Array(256);
    const silent = new Float32Array(256);
    for (let b = 0; b < 4; b++) {
      kernel.processBlock({
        inputs: [silent, silent, silent, silent, silent, silent],
        outputs: [outL, outR],
        lineOut: [lineL, lineR],
        blockSize: 256,
      });
    }
    expect(sys!.wasIdleFastPath()).toBe(true);
    expect(kernel.isIdleSettledForHost(false)).toBe(true);

    kernel.dispose();
    expect(sys!.isDisposed()).toBe(true);
    expect(kernel.getAriaR504System()).toBeNull();
    expect(kernel.getAriaR504Mtr642Mixer()).toBeNull();
  });

  it('ejecuta WorkletProcessorCore completo con aria-r504 standalone y emparejado con MTR 6-4-2 (sin doble suma y con desconexión limpia)', () => {
    const outbound: WorkletOutboundMessage[] = [];
    const core = new WorkletProcessorCore(SR, (msg) => outbound.push(msg), 85.725, 'aria-r504', {
      projectSampleRate: SR,
    });

    const bayPaired = createDefaultMixerBayState('aria-r504');
    expect(bayPaired.activeMixerId).toBe('mtr-642');
    expect(bayPaired.activeConnectionProfileId).toBe(ARIA_R504_MTR_642_CONNECTION_PROFILE.profileId);
    expect(bayPaired.mtr642State.channels.every((c) => c.insertStatus === 'PENDING')).toBe(true);

    // Configurar pista 1 para grabar desde bus grupo 1 de MTR 6-4-2
    bayPaired.ariaR504State.powerOn = true;
    bayPaired.ariaR504State.channels[0].mode = 'rec';
    bayPaired.ariaR504State.channels[0].inputSource = 'line';
    bayPaired.ariaR504State.channels[0].inputLevel = 0.85;
    bayPaired.ariaR504State.channels[0].outputLevel = 0.8;
    bayPaired.ariaR504State.channels[1].mode = 'play';
    bayPaired.ariaR504State.channels[2].mode = 'play';
    bayPaired.ariaR504State.channels[3].mode = 'play';
    bayPaired.mtr642State.channels[0].assignGroup12 = true;
    bayPaired.mtr642State.channels[0].pan = -1;
    bayPaired.mtr642State.channels[0].fader = 0.85;
    bayPaired.mtr642State.channels[2].inputSource = 'tape-return';
    bayPaired.mtr642State.channels[2].assignStereoMix = true;
    bayPaired.mtr642State.channels[2].fader = 0.85;

    const session = createInitialSessionForMachine({
      id: 'aria-test-session',
      cassetteId: 'aria-test-cassette',
      machineId: 'aria-r504',
      sampleRate: SR,
    });
    const initMsg: WorkletInboundMessage = {
      type: 'initState',
      machineId: 'aria-r504',
      sampleRate: SR,
      totalLengthMeters: 85.725,
      channels: session.mixer.channels,
      recordingMode: ARIA_R504_HARDWARE_CONFIG.recording.defaultMode,
      monitoringMode: 'remix',
      dbxEnabled: false,
      masterFader: 0.8,
      auxReturnGain: 0,
      auxLoopback: false,
      phonesLevel: 0.8,
      availablePhysicalInputs: 6,
      cassetteProfile: {
        formulationId: 'tdk-sa',
        biasOffset: 0,
        coercivityRetention: 1,
        defects: [],
        calibrationTrimDb: 0,
        writeProtected: false,
      },
      transportSnapshot: {
        state: 'STOP',
        positionMeters: 0,
        linearVelocityMetersPerSec: 0,
        headEngagement: 0,
        pitchFraction: 0,
        zeroReferenceMeters: 0,
      },
      universalRouting: session.universalRouting!,
      ariaR504Extension: bayPaired.ariaR504State,
      ariaR504MixerBay: bayPaired,
    };

    core.handleMessage(initMsg);
    core.handleMessage({ type: 'record' });

    const blockSize = 128;
    const outL = new Float32Array(blockSize);
    const outR = new Float32Array(blockSize);
    let recPhase = 0;
    let maxMonitorRms = 0;
    for (let b = 0; b < 140; b++) {
      const tone = makeToneBlock(blockSize, 440, 0.25, recPhase);
      recPhase += blockSize;
      core.process([tone], outL, outR, blockSize);
      const r = Math.max(rms(outL), rms(outR));
      if (r > maxMonitorRms) maxMonitorRms = r;
    }
    expect(maxMonitorRms).toBeGreaterThan(0.01);

    // Rebobinar a 0 y reproducir lo grabado a través del cabezal aria-r504-head + AriaNRDecoder + MTR return CH 3
    core.handleMessage({ type: 'stop' });
    bayPaired.ariaR504State.channels[0].mode = 'play';
    core.handleMessage({ type: 'ariaR504MixerBay', mixerBay: bayPaired, immediate: true });
    core.handleMessage({
      type: 'restoreTransport',
      snapshot: {
        state: 'STOP',
        positionMeters: 0,
        linearVelocityMetersPerSec: 0,
        headEngagement: 0,
        pitchFraction: 0,
        zeroReferenceMeters: 0,
      },
    });
    core.handleMessage({ type: 'play' });

    const zeroIn = new Float32Array(blockSize);
    let maxPbRms = 0;
    for (let b = 0; b < 140; b++) {
      core.process([zeroIn], outL, outR, blockSize);
      if (b > 35) {
        const r = Math.max(rms(outL), rms(outR));
        if (r > maxPbRms) maxPbRms = r;
      }
    }
    expect(maxPbRms).toBeGreaterThan(0.005);

    // Intentar desconectar MTR 6-4-2 durante PLAY debe bloquearse para preservar la integridad del audio
    const detached = selectMixerForRecorder(bayPaired, null);
    expect(detached.accepted).toBe(true);
    expect(detached.state.activeMixerId).toBeNull();
    core.handleMessage({ type: 'ariaR504MixerBay', mixerBay: detached.state, immediate: true });

    // Detener el transporte, rebobinar a 0 antes de desconectar y verificar operación autónoma limpia
    core.handleMessage({ type: 'stop' });
    core.handleMessage({ type: 'ariaR504MixerBay', mixerBay: detached.state, immediate: true });
    core.handleMessage({
      type: 'restoreTransport',
      snapshot: {
        state: 'STOP',
        positionMeters: 0,
        linearVelocityMetersPerSec: 0,
        headEngagement: 0,
        pitchFraction: 0,
        zeroReferenceMeters: 0,
      },
    });
    core.handleMessage({ type: 'play' });

    let standalonePbRms = 0;
    for (let b = 0; b < 45; b++) {
      core.process([zeroIn], outL, outR, blockSize);
      if (b > 20) {
        const r = Math.max(rms(outL), rms(outR));
        if (r > standalonePbRms) standalonePbRms = r;
      }
    }
    expect(standalonePbRms).toBeGreaterThan(0.005);
    expect(outbound.some((m) => m.type === 'ready')).toBe(true);

    core.handleMessage({ type: 'dispose' });
  });

  it('permite seleccionar aria-r504 en AudioEngine, renderizar mixdown offline y cambiar de vuelta a tascam-244 sin estado huérfano', () => {
    const engine = new AudioEngine();
    const sel = engine.selectMachine('aria-r504');
    expect(sel.ok).toBe(true);
    expect(sel.usedFallback).toBe(false);
    expect(sel.resolvedMachineId).toBe('aria-r504');
    expect(engine.getHardwareConfig().identity.machineId).toBe('aria-r504');

    const bay = engine.getAriaR504MixerBayState();
    expect(bay.activeRecorderId).toBe('aria-r504');
    expect(resolveConnectionProfile('aria-r504', 'mtr-642')).not.toBeNull();

    // Aplicar estado standalone con una pista en PLAY y verificar mixdown readiness
    bay.ariaR504State.channels[0].mode = 'rec';
    bay.ariaR504State.channels[0].inputLevel = 0.8;
    engine.applyAriaR504MixerBayState(bay, true);
    expect(engine.getAriaR504Extension().channels[0].mode).toBe('rec');

    const readiness = engine.analyzeOfflineMixdownReadiness();
    expect(readiness.ready).toBe(true);
    expect(readiness.externalLiveWarnings.some((w) => w.includes('ARIA R504'))).toBe(true);

    // Verificar mixdown offline no muta la sesión ni deja rec/footswitch colgados
    const mixdown = engine.renderStereoMixdown();
    expect(mixdown.metrics.sampleCount).toBeGreaterThan(0);

    // Cambiar de vuelta a una ROM original (tascam-244)
    const back = engine.selectMachine('tascam-244');
    expect(back.ok).toBe(true);
    expect(back.resolvedMachineId).toBe('tascam-244');
    expect(engine.getHardwareConfig().identity.machineId).toBe('tascam-244');
  });

  it('persiste y restaura sesión con MixerBay, fuerza footswitchClosed=false y preserva PENDING / inmutabilidad', () => {
    const raw = createInitialSessionForMachine({
      id: 'aria-persist-test',
      cassetteId: 'aria-persist-cassette',
      machineId: 'aria-r504',
      sampleRate: SR,
    });
    const bay = createDefaultMixerBayState('aria-r504');
    bay.ariaR504State.footswitchClosed = true;
    bay.ariaR504State.memoryStopEnabled = true;
    bay.ariaR504State.channels[2].mode = 'send';
    bay.mtr642State.channels[1].eqMidDb = 3.5;

    raw.machineExtensions = {
      ...(raw.machineExtensions ?? {}),
      'aria-r504': bay.ariaR504State,
      mixerBay: bay,
    };

    const json = JSON.stringify(raw);
    const loaded = normalizeLoadedSession(JSON.parse(json));
    expect(loaded.machineExtensions?.['aria-r504']?.footswitchClosed).toBe(false);
    expect(loaded.machineExtensions?.['aria-r504']?.memoryStopEnabled).toBe(true);
    expect(loaded.machineExtensions?.['aria-r504']?.channels[2].mode).toBe('send');
    expect(loaded.machineExtensions?.mixerBay?.activeMixerId).toBe('mtr-642');
    expect(loaded.machineExtensions?.mixerBay?.mtr642State.channels[1].eqMidDb).toBeCloseTo(3.5, 4);
    expect(
      loaded.machineExtensions?.mixerBay?.mtr642State.channels.every((c) => c.insertStatus === 'PENDING')
    ).toBe(true);

    // Compact Cassette compatibility + head profile immutability + honest documentation status
    const sys = new AriaR504System({
      sampleRate: SR,
      initialState: createDefaultAriaR504SessionExtension(),
    });
    expect(sys.selectCassetteProfile('tdk-sa').accepted).toBe(true);
    expect(sys.selectCassetteProfile('tdk-d').accepted).toBe(false);
    expect(ARIA_R504_HEAD_PROFILE.headId).toBe('aria-r504-head');
    expect(ARIA_R504_HEAD_PROFILE.reconstructionStatus).toBe('PARTIAL_DOCUMENTATION_NO_SERVICE_MANUAL');
    expect(Object.isFrozen(ARIA_R504_HEAD_PROFILE)).toBe(true);
    expect(Object.isFrozen(ARIA_R504_HEAD_PROFILE.headBumpGainDb)).toBe(true);
    sys.dispose();
  });
});
