import { PROJECT_PCM_BIT_DEPTH, PROJECT_SAMPLE_RATE } from '../audio/AudioStandard';
import { encodePcmWav } from '../audio/wavEncoder';
import {
  type CassetteState,
  getActiveMediumAdditionalWowFlutterPercent,
  NORMAL_COERCIVITY_RETENTION,
  type SparseTapeMedium,
} from '../cassette/Cassette';
import type { TapeCompatibilityAnalysis } from '../cassette/TapeCompatibility';
import { metersToNominalSeconds } from '../cassette/TapePosition';
import {
  type CalibrationOscillatorKernelState,
  Tascam244DspKernel,
} from '../dsp/tape/TapeCoreKernel';
import { isExternalChannelInput } from '../machines/Machine';
import type { PortastudioHardwareConfig } from '../machines/MachineHardwareConfig';
import type { Clarion5500SystemSessionExtension } from '../machines/clarion5500/Clarion5500Types';
import type { CutecMr402SystemSessionExtension } from '../machines/cutecMr402/CutecMr402Types';
import type { AriaR504SystemSessionExtension } from '../machines/ariaR504/AriaR504Types';
import type { MixerBaySessionState } from '../machines/modular/MixerBaySession';
import type { FostexX15SystemSessionExtension } from '../machines/fostexX15/FostexX15Types';
import type { Mm30SessionState } from '../machines/yamahaMt44/Mm30MixerUnit';
import type { YamahaMt44SystemSessionExtension } from '../machines/yamahaMt44/YamahaMt44Types';
import {
  cloneUniversalRoutingConfig,
  type UniversalRoutingGraphConfig,
} from '../routing/UniversalRoutingTypes';
import {
  type AutomationHardwareContext,
  type CaseAutomationState,
  resolveAutomationStateForOfflinePlayback,
  sanitizeCaseAutomationState,
} from '../session/CaseAutomation';
import { createExternalStereoSupport, type ExternalStereoSupport } from '../session/ExternalMixdown';
import {
  normalizeClarion5500SystemSessionExtension,
  normalizeFostexX15SystemSessionExtension,
  normalizeYamahaMt44SystemSessionExtension,
} from '../session/MachineSessionExtensions';
import {
  measureStereoAudioMetrics,
  type MixdownAudioMetrics,
  type MixdownExportConfig,
  type MixdownVersionRecord,
} from '../session/MixdownExporter';
import type { Tascam244Session } from '../session/Session';
import type { OfflineMixdownProgress, OfflineMixdownReadiness } from './AudioEngineTypes';
import { renderKernelOffline, renderKernelOfflineAsync } from './OfflineRenderer';
import { extractTransportControls, TransportEngine } from './TransportEngine';

export interface OfflineMixdownOptions {
  versionNumber?: number;
  mixName?: string;
  notes?: string;
  includeEffectTails?: boolean;
  exportConfig?: MixdownExportConfig;
}

export interface OfflineMixdownAsyncOptions extends OfflineMixdownOptions {
  signal?: AbortSignal;
  onProgress?: (progress: OfflineMixdownProgress) => void;
}

export interface OfflineMixdownResult {
  wavBlob: Blob;
  externalSupport: ExternalStereoSupport;
  versionRecord: MixdownVersionRecord;
  metrics: MixdownAudioMetrics;
  warnings: string[];
  tailSecondsAdded: number;
}

export interface PreparedOfflineMixdownContext {
  startedAtIso: string;
  readiness: OfflineMixdownReadiness;
  maxEndMeters: number;
  programSamples: number;
  offKernel: Tascam244DspKernel;
  estimatedTailSec: number;
  ariaR504MixerBaySnapshot?: MixerBaySessionState;
  yamahaMt44MixerBaySnapshot?: MixerBaySessionState;
}

export interface OfflineMixdownHost {
  readonly hardwareConfig: PortastudioHardwareConfig;
  readonly session: Tascam244Session;
  readonly cassette: CassetteState;
  readonly secondaryCassette: CassetteState | null;
  readonly tape: SparseTapeMedium;
  readonly secondaryTape: SparseTapeMedium | null;
  readonly transport: TransportEngine;
  readonly auxReturnGainState: number;
  readonly auxLoopbackState: boolean;
  getActiveNominalSpeedMetersPerSec(): number;
  getCassetteCompatibilityAnalysis(): TapeCompatibilityAnalysis;
  ensureUniversalRouting(): UniversalRoutingGraphConfig;
  getHeadCouplingPayload(): Parameters<Tascam244DspKernel['configureHeadCoupling']>[0];
  getCalibrationOscillatorPayload?(): CalibrationOscillatorKernelState | null;
  getAutomationState(): CaseAutomationState;
  getAutomationContext(): AutomationHardwareContext;
  getEffectiveCassetteBiasOffset(): number;
  isPrimaryTapeWriteProtected(): boolean;
  isSecondaryTapeWriteProtected(): boolean;
  getYamahaMt44Extension(): YamahaMt44SystemSessionExtension;
  getYamahaMt44MixerBayState?(): MixerBaySessionState;
  getClarion5500Extension(): Clarion5500SystemSessionExtension;
  getFostexX15Extension(): FostexX15SystemSessionExtension;
  getCutecMr402Extension(): CutecMr402SystemSessionExtension;
  getAriaR504Extension(): AriaR504SystemSessionExtension;
  getAriaR504MixerBayState?(): MixerBaySessionState;
  onMixdownFinalized(): void;
}

const OFFLINE_TAIL_SILENCE_THRESHOLD = 0.000125; // ~-78 dBFS
const MAX_OFFLINE_TAIL_SEC = 10.0;
const PLATE_MAX_COMB_SEC_44K1 = 2281 / 44100;

const TIME_FX_TYPES = new Set([
  'bbd-delay',
  'digital-pingpong-delay',
  'reverse-delay',
  'spring-reverb',
  'studio-plate-reverb',
  'reverse-reverb',
  'boss-dm2',
  'ibanez-ad9',
  'boss-dd3',
  'line6-dl4',
  'boss-rv3',
  'ehx-holy-grail',
  'yamaha-spx90',
  'alesis-midiverb2',
  'boss-ps3',
]);

function clampFinite(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function estimateFeedbackDelayTailSec(
  delayMs: number,
  feedback: number,
  extraSettleSec = 0.04
): number {
  const dSec = Math.max(0.015, delayMs / 1000);
  const fb = Math.max(0, Math.min(0.98, feedback));
  if (fb <= 0.005) {
    return Math.min(MAX_OFFLINE_TAIL_SEC, dSec + extraSettleSec);
  }
  const cycles = Math.max(
    1,
    Math.ceil(Math.log(OFFLINE_TAIL_SILENCE_THRESHOLD) / Math.log(fb))
  );
  return Math.min(MAX_OFFLINE_TAIL_SEC, dSec * (1 + cycles) + extraSettleSec);
}

function estimateReverseReverbTailSec(
  sizeMs: number,
  damping: number,
  diffusion: number
): number {
  // ReverseReverbDsp is a feed-forward 10-tap cloud (max tap ratio 0.977)
  // preceded by a ~9.8 ms input allpass diffuser (apG = 0.25 + diffusion * 0.45)
  // and followed by a 1-pole output damper. There is no cloud feedback loop.
  const cloudSec = (clampFinite(sizeMs, 120, 850, 420) * 0.98) / 1000;
  const apG = 0.25 + clampFinite(diffusion, 0, 1, 0.7) * 0.45;
  const apBounces = Math.log(OFFLINE_TAIL_SILENCE_THRESHOLD) / Math.log(apG);
  const apTailSec = (431 / 44100) * Math.max(1, apBounces);
  // Output 1-pole damper settles in < 1 ms even at high damping; keep a tiny margin.
  const dampMarginSec = 0.01 + clampFinite(damping, 0.05, 0.9, 0.32) * 0.005;
  return Math.min(MAX_OFFLINE_TAIL_SEC, cloudSec + apTailSec + dampMarginSec);
}

function estimatePlateReverbTailSec(
  decay: number,
  predelayMs: number,
  thresholdRatio = OFFLINE_TAIL_SILENCE_THRESHOLD
): number {
  const fb = 0.64 + Math.max(0.1, Math.min(0.95, decay)) * 0.31;
  const predelaySec = Math.max(0, predelayMs) / 1000;
  const combTailSec =
    PLATE_MAX_COMB_SEC_44K1 * (Math.log(Math.min(0.99, Math.max(1e-6, thresholdRatio))) / Math.log(fb));
  return Math.min(MAX_OFFLINE_TAIL_SEC, predelaySec + Math.max(0, combTailSec));
}

function estimateSlotTailSeconds(
  processorType: string,
  params: Record<string, number> | undefined
): number {
  const p = params ?? {};
  switch (processorType) {
    case 'reverse-delay': {
      // ReverseDelayDsp reads backwards across up to 2 * windowMs with mean cycle ~windowMs.
      const windowMs = clampFinite(p.windowMs, 80, 850, 360);
      const feedback = clampFinite(p.feedback, 0, 0.82, 0.35);
      const windowSec = windowMs / 1000;
      if (feedback <= 0.005) {
        return Math.min(MAX_OFFLINE_TAIL_SEC, windowSec * 2 + 0.04);
      }
      const cycles = Math.max(
        1,
        Math.ceil(Math.log(OFFLINE_TAIL_SILENCE_THRESHOLD) / Math.log(feedback))
      );
      return Math.min(MAX_OFFLINE_TAIL_SEC, windowSec * (1 + cycles) + 0.04);
    }
    case 'reverse-reverb':
      return estimateReverseReverbTailSec(
        clampFinite(p.sizeMs, 120, 850, 420),
        clampFinite(p.damping, 0.1, 0.85, 0.32),
        clampFinite(p.diffusion, 0.2, 0.9, 0.7)
      );
    case 'boss-dm2':
      return estimateFeedbackDelayTailSec(
        clampFinite(p.timeMs, 20, 320, 210),
        clampFinite(p.intensity, 0, 0.88, 0.45),
        0.04
      );
    case 'ibanez-ad9':
      return estimateFeedbackDelayTailSec(
        clampFinite(p.timeMs, 20, 320, 240),
        clampFinite(p.repeat, 0, 0.86, 0.42),
        0.04
      );
    case 'boss-dd3': {
      const timeMs = clampFinite(p.timeMs, 15, 800, 300);
      const hold = clampFinite(p.hold, 0, 1, 0);
      const fb = hold >= 0.5 ? 0.96 : clampFinite(p.feedback, 0, 0.86, 0.42);
      return estimateFeedbackDelayTailSec(timeMs, fb, 0.04);
    }
    case 'line6-dl4': {
      const model = Math.round(clampFinite(p.model, 0, 6, 3));
      const timeMs = clampFinite(p.timeMs, 40, 1500, 340);
      const repeats = clampFinite(p.repeats, 0, 0.88, 0.48);
      if (model === 6) {
        // Looper Echo remaps feedback to [0.72..0.95].
        return estimateFeedbackDelayTailSec(
          timeMs,
          Math.min(0.95, 0.72 + repeats * 0.23),
          0.04
        );
      }
      if (model === 3) {
        // Ping-Pong cross-feedback uses dL = timeMs and dR = 0.5 * timeMs (mean 0.75 * timeMs).
        return estimateFeedbackDelayTailSec(timeMs * 0.75, repeats, 0.04);
      }
      if (model === 5 && repeats <= 0.005) {
        return Math.min(MAX_OFFLINE_TAIL_SEC, (timeMs * 2) / 1000 + 0.04);
      }
      return estimateFeedbackDelayTailSec(timeMs, repeats, 0.04);
    }
    case 'yamaha-spx90': {
      const program = Math.round(clampFinite(p.program, 0, 5, 2));
      const decay = clampFinite(p.decay, 0.2, 0.94, 0.72);
      const predelayMs = clampFinite(p.predelayMs, 0, 85, 18);
      const damping = clampFinite(p.damping, 0.1, 0.85, 0.35);
      if (program === 5) {
        // Symphonic mode is a short multi-tap modulation (~15.5 ms max, no feedback).
        return 0;
      }
      if (program === 4) {
        return estimateReverseReverbTailSec(180 + decay * 620, damping, 0.78);
      }
      if (program === 3) {
        // Gated Reverb holds for (0.08 + decay * 0.32) s, then attenuates plate (decay=0.85) by 0.02.
        const holdSec = 0.08 + decay * 0.32;
        const residualThreshold = Math.min(0.99, OFFLINE_TAIL_SILENCE_THRESHOLD / 0.02);
        return Math.min(
          MAX_OFFLINE_TAIL_SEC,
          holdSec + estimatePlateReverbTailSec(0.85, predelayMs, residualThreshold)
        );
      }
      const mappedDecay = program === 1 ? decay * 0.65 : decay;
      return estimatePlateReverbTailSec(mappedDecay, predelayMs);
    }
    case 'alesis-midiverb2': {
      const program = Math.round(clampFinite(p.program, 0, 4, 4));
      const decay = clampFinite(p.decay, 0.2, 0.94, 0.74);
      const damping = clampFinite(p.damping, 0.1, 0.85, 0.32);
      if (program === 4) {
        return estimateReverseReverbTailSec(180 + decay * 600, damping, 0.82);
      }
      if (program === 3) {
        return Math.max(
          estimateReverseReverbTailSec(260 + decay * 360, damping, 0.85),
          estimatePlateReverbTailSec(decay * 0.9, 38)
        );
      }
      const predelayMs = program === 0 ? 28 : program === 1 ? 14 : 18;
      return estimatePlateReverbTailSec(decay, predelayMs);
    }
    case 'boss-ps3': {
      const mode = Math.max(1, Math.min(11, Math.round(clampFinite(p.mode, 1, 11, 5))));
      if (mode >= 8) {
        // Modes 8-11 have no feedback loop (only short 23-33 ms pitch grains).
        return 0;
      }
      const feedback = clampFinite(p.feedback, 0, 0.92, 0.35);
      if (mode <= 3) {
        const delayTime = clampFinite(p.delayTime, 0, 1, 0.45);
        const delayMs =
          mode === 1
            ? 32 + delayTime * (125 - 32)
            : mode === 2
              ? 125 + delayTime * (500 - 125)
              : 500 + delayTime * (2000 - 500);
        return estimateFeedbackDelayTailSec(delayMs, feedback, 0.04);
      }
      if (mode === 4) {
        return estimateFeedbackDelayTailSec(28, feedback * 0.45, 0.03);
      }
      if (mode === 5) {
        return estimateFeedbackDelayTailSec(20, feedback * 0.78, 0.03);
      }
      if (mode === 6) {
        return estimateFeedbackDelayTailSec(64, feedback * 0.78, 0.03);
      }
      // Mode 7: Inverse Pitch Shift (142 ms grain, feedback * 0.84)
      return estimateFeedbackDelayTailSec(142, feedback * 0.84, 0.04);
    }
    case 'spring-reverb':
    case 'studio-plate-reverb':
    case 'ehx-holy-grail':
    case 'boss-rv3': {
      const decay = Number(p.decay ?? p.reverb ?? p.decaySeconds ?? 0.55);
      return Math.min(5.0, 1.2 + decay * 2.8);
    }
    default: {
      const delayMs = Number(
        p.delayMs ?? p.timeMs ?? Number(p.delayTime ?? 0.45) * 1200
      );
      const fb = Number(p.feedback ?? 0.4);
      const repeatsTail =
        (Math.max(80, delayMs) / 1000) * (1 + Math.min(0.9, Math.max(0, fb)) * 5.0);
      return Math.min(5.0, repeatsTail);
    }
  }
}

export function estimateActiveEffectTailSeconds(host: OfflineMixdownHost): number {
  let maxTailSec = 0;
  const routing = host.ensureUniversalRouting();
  for (const slot of routing.processorSlots) {
    if (slot.bypassed || !TIME_FX_TYPES.has(slot.processorType)) continue;
    maxTailSec = Math.max(maxTailSec, estimateSlotTailSeconds(slot.processorType, slot.params));
  }
  if (host.hardwareConfig.identity.machineId === 'clarion-5500') {
    const clarion = host.getClarion5500Extension();
    if (clarion.xa5500.echo.mode !== 'off' && clarion.xa5500.echo.level > 0.01) {
      const delaySec = Math.max(0.05, clarion.xa5500.echo.delayMs / 1000);
      const rep = Math.max(0, Math.min(0.95, clarion.xa5500.echo.repeat));
      maxTailSec = Math.max(maxTailSec, Math.min(4.5, delaySec * (2 + rep * 6)));
    }
  } else if (host.hardwareConfig.identity.machineId === 'yamaha-mt44') {
    const bay = host.getYamahaMt44MixerBayState?.();
    if (bay?.activeMixerId !== 'mtr-642') {
      const yamaha = host.getYamahaMt44Extension();
      const mm30 = yamaha.mm30 as unknown as Mm30SessionState | undefined;
      if (mm30?.echo?.enabled && mm30.echo.level > 0.01) {
        maxTailSec = Math.max(maxTailSec, 2.5);
      }
    }
  } else if (host.hardwareConfig.identity.machineId === 'aria-r504') {
    const bay = host.getAriaR504MixerBayState?.();
    if (bay?.activeMixerId === 'yamaha-mm30') {
      const mm30 = bay.yamahaMm30State;
      if (mm30?.echo?.enabled && mm30.echo.level > 0.01) {
        maxTailSec = Math.max(maxTailSec, 2.5);
      }
    }
  }
  if (host.auxReturnGainState > 0.02 && host.auxLoopbackState) {
    maxTailSec = Math.max(maxTailSec, 1.5);
  }
  return maxTailSec;
}

export function analyzeOfflineMixdownReadiness(host: OfflineMixdownHost): OfflineMixdownReadiness {
  const compat = host.getCassetteCompatibilityAnalysis();
  const blockedReason =
    !compat.canMountNormally && !compat.canMountWithExperimentalLab
      ? compat.blockedReason ??
        'No es posible realizar mixdown offline de un soporte físicamente incompatible.'
      : undefined;

  const externalLiveWarnings: string[] = [];
  const machineId = host.hardwareConfig.identity.machineId;
  if (machineId === 'fostex-x15') {
    const x15 = host.getFostexX15Extension();
    x15.channels.forEach((ch, idx) => {
      if (ch.inputSelect !== 'remix' && ch.fader > 0.005) {
        externalLiveWarnings.push(
          `Canal ${idx === 0 ? 'A' : 'B'} (Fostex X-15) está en entrada externa "${ch.inputSelect.toUpperCase()}": el render offline no procesa entradas en vivo no grabadas en cinta.`
        );
      }
    });
  } else if (machineId === 'yamaha-mt44') {
    const bay = host.getYamahaMt44MixerBayState?.();
    if (bay?.activeMixerId === 'mtr-642') {
      bay.mtr642State.channels.forEach((ch, idx) => {
        if ((idx < 2 || ch.inputSource === 'mic') && ch.fader > 0.005) {
          externalLiveWarnings.push(
            `MTR 6-4-2 Canal ${idx + 1} (acoplada al MT44) tiene entrada externa activa: el render offline no procesa entradas en vivo no grabadas en cinta.`
          );
        }
      });
    } else {
      const ym = host.getYamahaMt44Extension();
      const mm30 = ym.mm30 as unknown as Mm30SessionState | undefined;
      mm30?.channels.forEach((ch, idx) => {
        if (ch.inputSource === 'mic-line' && !ch.mute && ch.fader > 0.005) {
          externalLiveWarnings.push(
            `MM30 Canal ${idx + 1} tiene entrada externa (${ch.inputSource.toUpperCase()}) activa sin grabar en cinta.`
          );
        }
      });
      if ((mm30?.auxInLevel ?? 0) > 0.01) {
        externalLiveWarnings.push(
          'MM30 AUX IN tiene nivel activo: las señales externas en vivo requieren grabarse en cinta o usar Mixdown en Tiempo Real.'
        );
      }
    }
  } else if (machineId === 'aria-r504') {
    const bay = host.getAriaR504MixerBayState?.();
    if (bay?.activeMixerId === 'yamaha-mm30') {
      bay.yamahaMm30State?.channels.forEach((ch, idx) => {
        if (ch.inputSource === 'mic-line' && !ch.mute && ch.fader > 0.005) {
          externalLiveWarnings.push(
            `MM30 Canal ${idx + 1} (acoplada a ARIA R504) tiene entrada externa activa sin grabar en cinta.`
          );
        }
      });
      if ((bay.yamahaMm30State?.auxInLevel ?? 0) > 0.01) {
        externalLiveWarnings.push(
          'MM30 AUX IN (acoplada a ARIA R504) tiene nivel activo: las señales externas en vivo requieren grabarse en cinta o usar Mixdown en Tiempo Real.'
        );
      }
    } else if (bay?.activeMixerId === 'mtr-642') {
      bay.mtr642State.channels.forEach((ch, idx) => {
        if ((idx < 2 || ch.inputSource === 'mic') && ch.fader > 0.005) {
          externalLiveWarnings.push(
            `MTR 6-4-2 Canal ${idx + 1} (acoplada a ARIA R504) tiene entrada externa activa: el render offline no procesa entradas en vivo no grabadas en cinta.`
          );
        }
      });
    }
    const aria = host.getAriaR504Extension();
    aria.channels.forEach((ch, idx) => {
      if (ch.mode === 'rec' && ch.inputLevel > 0.005) {
        externalLiveWarnings.push(
          `ARIA R504 Canal ${idx + 1} está en REC: grabá en tiempo real o pasalo a PLAY para mezclarlo al MIXDOWN OUT offline.`
        );
      } else if (ch.mode === 'send' && ch.outputLevel > 0.005) {
        externalLiveWarnings.push(
          `ARIA R504 Canal ${idx + 1} está en SEND (bus bounce mono) y no ingresa directamente al bus estéreo MIXDOWN OUT.`
        );
      }
    });
  } else if (machineId === 'clarion-5500') {
    const cl = host.getClarion5500Extension();
    cl.xa5500.channels.forEach((ch, idx) => {
      if (
        (ch.inputSource === 'mic-line' ||
          ch.inputSource === 'guitar-hi-z' ||
          ch.inputSource === 'aux') &&
        !ch.mute &&
        ch.fader > 0.005
      ) {
        externalLiveWarnings.push(
          `XA-5500 Canal ${idx + 1} tiene entrada externa (${ch.inputSource.toUpperCase()}) activa sin grabar en cinta.`
        );
      }
    });
  } else if (machineId === 'cutec-mr402') {
    const cutec = host.getCutecMr402Extension();
    cutec.channels.forEach((ch, idx) => {
      if (ch.status === 'record' && ch.recordLevel > 0.005) {
        externalLiveWarnings.push(
          `CUTEC MR402 Canal ${idx + 1} está en RECORD: grabá en tiempo real o pasalo a PLAY para mezclarlo al MIXDOWN OUT offline.`
        );
      } else if (ch.status === 'send' && ch.outputLevel > 0.005) {
        externalLiveWarnings.push(
          `CUTEC MR402 Canal ${idx + 1} está en SEND y no ingresa al bus estéreo MIXDOWN OUT.`
        );
      }
    });
  } else {
    host.session.mixer.channels.forEach((ch, idx) => {
      const activeRouting =
        ch.fader > 0.005 ||
        ch.auxGain > 0.005 ||
        (ch.aux2Gain ?? 0) > 0.005 ||
        Boolean(ch.monitorEnabled);
      if (!ch.mute && isExternalChannelInput(ch.inputSelect) && activeRouting) {
        externalLiveWarnings.push(
          `Canal ${idx + 1} está en entrada externa (${ch.inputSelect.toUpperCase()}): grabá su señal en una pista o usá Mixdown en Tiempo Real para incluirla.`
        );
      }
    });
    if (
      host.hardwareConfig.controls.hasDualAuxIn &&
      ((host.session.mixer.auxIn1Level ?? 0) > 0.01 ||
        (host.session.mixer.auxIn2Level ?? 0) > 0.01) &&
      !host.auxLoopbackState
    ) {
      externalLiveWarnings.push(
        'Entradas AUX IN 1/2 activas sin retorno interno: si usás procesadores externos en vivo, capturá en tiempo real o grabá el retorno en cinta.'
      );
    }
  }

  const maxEndMeters = host.session.tracks.reduce(
    (acc, tr) => Math.max(acc, ...tr.recordings.map((r) => r.endPosition), 0),
    0
  );
  const hasRecordedTracks = maxEndMeters > 0;
  if (!hasRecordedTracks) {
    externalLiveWarnings.push('No hay pasajes grabados en las pistas del casete actual.');
  }

  return {
    ready: !blockedReason,
    blockedReason,
    externalLiveWarnings,
    activeTailSecondsEstimate: estimateActiveEffectTailSeconds(host),
    hasRecordedTracks,
  };
}

export function prepareOfflineMixdownContext(
  host: OfflineMixdownHost,
  options?: { includeEffectTails?: boolean }
): PreparedOfflineMixdownContext {
  const startedAtIso = new Date().toISOString();
  const readiness = analyzeOfflineMixdownReadiness(host);
  if (!readiness.ready) {
    throw new Error(
      readiness.blockedReason ??
        'No es posible realizar mixdown offline de un soporte físicamente incompatible.'
    );
  }
  const maxEndMeters = host.session.tracks.reduce(
    (acc, tr) => Math.max(acc, ...tr.recordings.map((r) => r.endPosition), 0),
    0
  );
  const snap = host.transport.getSnapshot();
  const effectivePitch =
    !host.hardwareConfig.controls.hasPitchEnableSwitch || snap.pitchEnabled !== false
      ? snap.pitchFraction
      : 0;
  const rate = Math.max(0.25, 1 + effectivePitch);
  const activeSpeed = host.getActiveNominalSpeedMetersPerSec();
  const durationSec = Math.max(2, metersToNominalSeconds(maxEndMeters, activeSpeed) / rate);
  const programSamples = Math.ceil(durationSec * host.session.sampleRate);

  const offTransport = new TransportEngine(
    host.cassette.totalLengthMeters,
    host.hardwareConfig.transport,
    host.hardwareConfig.cassette.defaultFormatSpec,
    extractTransportControls(host.hardwareConfig.controls)
  );
  offTransport.setPitch(snap.pitchFraction);
  if (host.hardwareConfig.controls.hasPitchEnableSwitch && snap.pitchEnabled !== undefined) {
    offTransport.setPitchEnabled(snap.pitchEnabled);
  }
  if (host.hardwareConfig.controls.hasDualTapeSpeed) {
    offTransport.setTapeSpeedIps(host.transport.getTapeSpeedIps());
  }
  offTransport.setMediumWowFlutterPercent(getActiveMediumAdditionalWowFlutterPercent());
  const offKernel = new Tascam244DspKernel(
    host.session.sampleRate,
    host.tape,
    offTransport,
    host.hardwareConfig,
    host.secondaryTape
  );
  offKernel.setMonitoringMode('remix');
  offKernel.setDbxEnabled(host.session.mixer.dbxGlobalEnabled);
  offKernel.setDbxTrackSwitches(
    host.session.mixer.dbxTracks12Enabled ?? true,
    host.session.mixer.dbxTracks34Enabled ?? true,
    Boolean(host.session.mixer.dbxTrack4SyncBypass)
  );
  offKernel.setDolbyCServiceBypass(Boolean(host.session.mixer.dolbyCServiceBypass));
  offKernel.setFostexAuxInLevels(
    host.session.mixer.auxIn1Level ?? 1,
    host.session.mixer.auxIn2Level ?? 1,
    true
  );
  offKernel.setMasterFader(host.session.mixer.masterFader, true);
  offKernel.setAuxReturnGain(host.auxReturnGainState, true);
  offKernel.aux.setLoopbackEnabled(host.auxLoopbackState);
  offKernel.aux2.setLoopbackEnabled(host.auxLoopbackState);
  offKernel.setUniversalRoutingConfig(host.ensureUniversalRouting(), true);
  offKernel.configureHeadCoupling(host.getHeadCouplingPayload());
  offKernel.setCalibrationOscillatorState(host.getCalibrationOscillatorPayload?.() ?? null);
  offKernel.setAutomationState(resolveAutomationStateForOfflinePlayback(host.getAutomationState()));
  let ariaR504MixerBaySnapshot: MixerBaySessionState | undefined;
  let yamahaMt44MixerBaySnapshot: MixerBaySessionState | undefined;
  if (host.hardwareConfig.identity.machineId === 'yamaha-mt44') {
    const mixExt = normalizeYamahaMt44SystemSessionExtension(host.getYamahaMt44Extension());
    // En mixdown offline desde cinta, todas las pistas del MT44 deben reproducirse en modo PLAY
    const offExt: YamahaMt44SystemSessionExtension = {
      ...mixExt,
      mt44: {
        ...mixExt.mt44,
        recMuteActive: false,
        tracks: mixExt.mt44.tracks.map((tr) => ({
          ...tr,
          mode: 'play',
        })) as YamahaMt44SystemSessionExtension['mt44']['tracks'],
      },
    };
    const bay = host.getYamahaMt44MixerBayState?.();
    const baySnapshot = bay ? structuredClone(bay) : undefined;
    if (
      baySnapshot &&
      baySnapshot.activeRecorderId === 'yamaha-mt44' &&
      baySnapshot.activeMixerId === 'mtr-642'
    ) {
      offKernel.applyYamahaMt44MixerBayState(baySnapshot, true);
      offKernel.applyYamahaMt44Extension(offExt);
    } else {
      offKernel.applyYamahaMt44Extension(offExt);
    }
    yamahaMt44MixerBaySnapshot = baySnapshot;
  } else if (host.hardwareConfig.identity.machineId === 'clarion-5500') {
    const mixClarion = normalizeClarion5500SystemSessionExtension(host.getClarion5500Extension());
    // En mixdown offline desde cinta, todas las pistas del XD-5500 deben reproducirse sin punch-in ni monitorización de entrada
    const offClarion: Clarion5500SystemSessionExtension = {
      ...mixClarion,
      xd5500: {
        ...mixClarion.xd5500,
        punchInArmed: false,
        channels: mixClarion.xd5500.channels.map((ch) => ({
          ...ch,
          mode: ch.mode === 'rec' ? 'play' : ch.mode,
        })) as Clarion5500SystemSessionExtension['xd5500']['channels'],
      },
      interconnect: {
        ...mixClarion.interconnect,
        xaMasterOutToXdRecord: false,
      },
    };
    offKernel.applyClarion5500Extension(offClarion);
  } else if (host.hardwareConfig.identity.machineId === 'fostex-x15') {
    const mixX15 = normalizeFostexX15SystemSessionExtension(host.getFostexX15Extension());
    // En mixdown offline desde cinta, ninguna pista del X-15 debe quedar armada en grabación (evitar silenciamiento 2-head)
    const offX15: FostexX15SystemSessionExtension = {
      ...mixX15,
      channels: [
        { ...mixX15.channels[0], recAssign: 'safe' },
        { ...mixX15.channels[1], recAssign: 'safe' },
      ],
    };
    offKernel.applyFostexX15Extension(offX15, true);
  } else if (host.hardwareConfig.identity.machineId === 'cutec-mr402') {
    const mixCutec = host.getCutecMr402Extension();
    // En mixdown offline desde cinta, todas las pistas RECORD del MR402 deben reproducirse en PLAY sin punch remoto
    const offCutec: CutecMr402SystemSessionExtension = {
      ...mixCutec,
      powerOn: true,
      cassetteInserted: true,
      remotePunchActive: false,
      channels: mixCutec.channels.map((ch) => ({
        ...ch,
        status: ch.status === 'record' ? 'play' : ch.status,
      })) as CutecMr402SystemSessionExtension['channels'],
    };
    offKernel.applyCutecMr402Extension(offCutec, true);
  } else if (host.hardwareConfig.identity.machineId === 'aria-r504') {
    const mixAria = host.getAriaR504Extension();
    const offAria: AriaR504SystemSessionExtension = {
      ...mixAria,
      powerOn: true,
      footswitchClosed: false,
      channels: mixAria.channels.map((ch) => ({
        ...ch,
        mode: ch.mode === 'rec' ? 'play' : ch.mode,
      })) as AriaR504SystemSessionExtension['channels'],
    };
    const bay = host.getAriaR504MixerBayState?.();
    const baySnapshot = bay ? structuredClone(bay) : undefined;
    if (
      baySnapshot &&
      baySnapshot.activeRecorderId === 'aria-r504' &&
      (baySnapshot.activeMixerId === 'mtr-642' || baySnapshot.activeMixerId === 'yamaha-mm30')
    ) {
      offKernel.applyAriaR504MixerBayState(
        {
          ...baySnapshot,
          ariaR504State: offAria,
        },
        true
      );
    } else {
      offKernel.applyAriaR504Extension(offAria, true);
    }
    ariaR504MixerBaySnapshot = baySnapshot;
  }
  offKernel.setCassetteProfile(
    host.cassette.formulationId,
    host.getEffectiveCassetteBiasOffset(),
    NORMAL_COERCIVITY_RETENTION,
    host.cassette.defects,
    host.cassette.recordedCalibrationTrimDb ?? 0,
    host.isPrimaryTapeWriteProtected()
  );
  if (host.hardwareConfig.controls.hasSecondaryStereoDeck && host.secondaryCassette) {
    offKernel.setSecondaryCassetteProfile(
      NORMAL_COERCIVITY_RETENTION,
      host.secondaryCassette.defects,
      host.isSecondaryTapeWriteProtected(),
      host.secondaryCassette.recordedCalibrationTrimDb ?? 0
    );
  }
  for (let i = 0; i < host.session.mixer.channels.length; i++) {
    offKernel.setChannelState(
      i,
      {
        ...host.session.mixer.channels[i],
        monitorEnabled: false,
        monitorLevel: 0,
      },
      true
    );
  }

  offTransport.pressPlay();
  const estimatedTailSec =
    options?.includeEffectTails === false ? 0 : readiness.activeTailSecondsEstimate;

  return {
    startedAtIso,
    readiness,
    maxEndMeters,
    programSamples,
    offKernel,
    estimatedTailSec,
    ...(ariaR504MixerBaySnapshot ? { ariaR504MixerBaySnapshot } : {}),
    ...(yamahaMt44MixerBaySnapshot ? { yamahaMt44MixerBaySnapshot } : {}),
  };
}

export function muteOfflineTailSources(
  host: OfflineMixdownHost,
  offKernel: Tascam244DspKernel,
  ariaR504MixerBaySnapshot?: MixerBaySessionState,
  yamahaMt44MixerBaySnapshot?: MixerBaySessionState
): void {
  // Mute tape read cleanly so reverb/delay/echo tails ring out without tape hiss
  offKernel.setOfflineTapeReadMuted(true);
  offKernel.setCalibrationOscillatorState(null);
  if (host.hardwareConfig.identity.machineId === 'yamaha-mt44') {
    const mixExt = normalizeYamahaMt44SystemSessionExtension(host.getYamahaMt44Extension());
    const bay = yamahaMt44MixerBaySnapshot ?? host.getYamahaMt44MixerBayState?.();
    if (bay && bay.activeRecorderId === 'yamaha-mt44' && bay.activeMixerId === 'mtr-642') {
      offKernel.applyYamahaMt44MixerBayState(bay, true);
      offKernel.applyYamahaMt44Extension({
        ...mixExt,
        mt44: {
          ...mixExt.mt44,
          recMuteActive: false,
          tracks: mixExt.mt44.tracks.map((tr) => ({
            ...tr,
            mode: 'play',
          })) as YamahaMt44SystemSessionExtension['mt44']['tracks'],
        },
      });
    } else {
      const mm30State = mixExt.mm30 as unknown as Mm30SessionState | undefined;
      offKernel.applyYamahaMt44Extension({
        ...mixExt,
        mt44: {
          ...mixExt.mt44,
          recMuteActive: false,
          tracks: mixExt.mt44.tracks.map((tr) => ({
            ...tr,
            mode: 'play',
          })) as YamahaMt44SystemSessionExtension['mt44']['tracks'],
        },
        mm30: mm30State
          ? ({
              ...mm30State,
              channels: mm30State.channels.map((ch) => ({
                ...ch,
                inputSource: 'off' as const,
              })),
            } as unknown as Record<string, unknown>)
          : mixExt.mm30,
      });
    }
  } else if (host.hardwareConfig.identity.machineId === 'clarion-5500') {
    const mixClarion = normalizeClarion5500SystemSessionExtension(host.getClarion5500Extension());
    offKernel.applyClarion5500Extension({
      ...mixClarion,
      xd5500: {
        ...mixClarion.xd5500,
        punchInArmed: false,
        channels: mixClarion.xd5500.channels.map((ch) => ({
          ...ch,
          mode: ch.mode === 'rec' ? 'play' : ch.mode,
        })) as Clarion5500SystemSessionExtension['xd5500']['channels'],
      },
      xa5500: {
        ...mixClarion.xa5500,
        channels: mixClarion.xa5500.channels.map((ch) => ({
          ...ch,
          inputSource: 'off' as const,
        })) as unknown as Clarion5500SystemSessionExtension['xa5500']['channels'],
      },
      interconnect: {
        ...mixClarion.interconnect,
        xaMasterOutToXdRecord: false,
      },
    });
  } else if (host.hardwareConfig.identity.machineId === 'cutec-mr402') {
    const mixCutec = host.getCutecMr402Extension();
    offKernel.applyCutecMr402Extension(
      {
        ...mixCutec,
        powerOn: true,
        cassetteInserted: true,
        remotePunchActive: false,
        channels: mixCutec.channels.map((ch) => ({
          ...ch,
          status: 'play' as const,
          outputLevel: 0,
        })) as CutecMr402SystemSessionExtension['channels'],
      },
      true
    );
  } else if (host.hardwareConfig.identity.machineId === 'aria-r504') {
    const mixAria = host.getAriaR504Extension();
    const mutedAria: AriaR504SystemSessionExtension = {
      ...mixAria,
      powerOn: true,
      footswitchClosed: false,
      channels: mixAria.channels.map((ch) => ({
        ...ch,
        mode: 'play' as const,
        outputLevel: 0,
      })) as AriaR504SystemSessionExtension['channels'],
    };
    const bay = ariaR504MixerBaySnapshot ?? host.getAriaR504MixerBayState?.();
    if (bay && bay.activeRecorderId === 'aria-r504' && bay.activeMixerId === 'mtr-642') {
      offKernel.applyAriaR504MixerBayState(
        {
          ...bay,
          ariaR504State: mutedAria,
        },
        true
      );
    } else if (
      bay &&
      bay.activeRecorderId === 'aria-r504' &&
      bay.activeMixerId === 'yamaha-mm30'
    ) {
      offKernel.applyAriaR504MixerBayState(
        {
          ...bay,
          ariaR504State: mutedAria,
          yamahaMm30State: bay.yamahaMm30State
            ? {
                ...bay.yamahaMm30State,
                auxInLevel: 0,
                channels: bay.yamahaMm30State.channels.map((ch) => ({
                  ...ch,
                  inputSource: 'off' as const,
                })) as typeof bay.yamahaMm30State.channels,
              }
            : bay.yamahaMm30State,
        },
        true
      );
    } else {
      offKernel.applyAriaR504Extension(mutedAria, true);
    }
  }
}

export function trimAndMergeOfflineTail(
  renderedProgram: { left: Float32Array; right: Float32Array },
  tailRes: { left: Float32Array; right: Float32Array },
  programSamples: number,
  maxTailSamples: number
): { finalLeft: Float32Array; finalRight: Float32Array; tailSamplesAdded: number } {
  // Find last sample above -78 dBFS (~0.000125 linear) so we preserve full decay without dead silence
  const silenceThresh = OFFLINE_TAIL_SILENCE_THRESHOLD;
  let lastAudibleIdx = -1;
  for (let i = maxTailSamples - 1; i >= 0; i--) {
    if (Math.abs(tailRes.left[i]) > silenceThresh || Math.abs(tailRes.right[i]) > silenceThresh) {
      lastAudibleIdx = i;
      break;
    }
  }
  if (lastAudibleIdx < 0) {
    return {
      finalLeft: renderedProgram.left,
      finalRight: renderedProgram.right,
      tailSamplesAdded: 0,
    };
  }
  const tailSamplesAdded = Math.min(maxTailSamples, lastAudibleIdx + 1);
  const finalLeft = new Float32Array(programSamples + tailSamplesAdded);
  const finalRight = new Float32Array(programSamples + tailSamplesAdded);
  finalLeft.set(renderedProgram.left, 0);
  finalRight.set(renderedProgram.right, 0);
  finalLeft.set(tailRes.left.subarray(0, tailSamplesAdded), programSamples);
  finalRight.set(tailRes.right.subarray(0, tailSamplesAdded), programSamples);
  return { finalLeft, finalRight, tailSamplesAdded };
}

export function finalizeOfflineMixdownResult(
  host: OfflineMixdownHost,
  params: {
    deviceUsed: string;
    options?: OfflineMixdownOptions;
    startedAtIso: string;
    readiness: OfflineMixdownReadiness;
    maxEndMeters: number;
    offKernel: Tascam244DspKernel;
    finalLeft: Float32Array;
    finalRight: Float32Array;
    tailSamplesAdded: number;
  }
): OfflineMixdownResult {
  const {
    deviceUsed,
    options,
    startedAtIso,
    readiness,
    maxEndMeters,
    offKernel,
    finalLeft,
    finalRight,
    tailSamplesAdded,
  } = params;
  const totalSamples = finalLeft.length;
  const offlineOutCfg = offKernel.routingEngine.getOutputGain('output-offline-render');
  const offlineGain = offlineOutCfg.enabled ? offlineOutCfg.gain : 0;
  if (Math.abs(offlineGain - 1) > 1e-4) {
    for (let i = 0; i < totalSamples; i++) {
      finalLeft[i] *= offlineGain;
      finalRight[i] *= offlineGain;
    }
  }

  const sampleRate = host.session.sampleRate || PROJECT_SAMPLE_RATE;
  const wavArrayBuffer = encodePcmWav(
    [finalLeft, finalRight],
    sampleRate,
    PROJECT_PCM_BIT_DEPTH
  );
  const wavBlob = new Blob([wavArrayBuffer], { type: 'audio/wav' });
  const metrics = measureStereoAudioMetrics(finalLeft, finalRight, sampleRate);
  const endedAtIso = new Date().toISOString();
  const tailSecondsAdded = tailSamplesAdded / sampleRate;
  const warnings = [...readiness.externalLiveWarnings];
  if (metrics.hasClipping) {
    warnings.push(
      `Se detectaron ${metrics.clippedSamples} muestras con clipping en la mezcla offline.`
    );
  }

  const versionNumber = options?.versionNumber ?? 1;
  const mixName =
    options?.mixName?.trim() || `${host.cassette.shellState.label} — Mix Estéreo v${versionNumber}`;

  const externalSupport = createExternalStereoSupport({
    id: `ext-${Date.now()}`,
    title: mixName,
    deviceUsed,
    sourceMachineId: host.session.machineId,
    sourceCassetteId: host.cassette.id,
    sampleRate,
    left: finalLeft,
    right: finalRight,
  });

  const versionRecord: MixdownVersionRecord = {
    id: `mix-off-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    versionNumber,
    name: mixName,
    notes: options?.notes?.trim() ?? '',
    createdAtIso: endedAtIso,
    startedAtIso,
    endedAtIso,
    startMeters: 0,
    endMeters: maxEndMeters,
    captureMode: 'offline',
    machineId: host.session.machineId,
    sessionId: host.session.id,
    cassetteId: host.cassette.id,
    cassetteLabel: host.cassette.shellState.label,
    deviceUsed,
    sampleRate,
    bitDepth: 24,
    durationSeconds: totalSamples / sampleRate,
    leftChannel: finalLeft,
    rightChannel: finalRight,
    metrics,
    warnings,
    mixerSnapshot: JSON.parse(JSON.stringify(host.session.mixer)),
    routingSnapshot: cloneUniversalRoutingConfig(host.ensureUniversalRouting()),
    automationSnapshot: sanitizeCaseAutomationState(
      host.getAutomationState(),
      host.getAutomationContext()
    ),
    machineExtensionsSnapshot: host.session.machineExtensions
      ? JSON.parse(JSON.stringify(host.session.machineExtensions))
      : undefined,
    auxReturnGain: host.auxReturnGainState,
    auxLoopback: host.auxLoopbackState,
    tailSecondsAdded,
    externalLiveInputWarnings: readiness.externalLiveWarnings,
    ...(options?.exportConfig
      ? { exportConfig: JSON.parse(JSON.stringify(options.exportConfig)) }
      : {}),
    exports: [],
  };

  host.session.history.push({
    id: `op-mix-${Date.now()}`,
    timestampIso: endedAtIso,
    type: 'export-mixdown',
    detail: `Mixdown estéreo offline renderizado (${deviceUsed}, ${(totalSamples / sampleRate).toFixed(2)}s, pico ${metrics.peakDbfs.toFixed(1)} dBFS, ${sampleRate / 1000}kHz 24-bit PCM).`,
  });
  host.onMixdownFinalized();

  return {
    wavBlob,
    externalSupport,
    versionRecord,
    metrics,
    warnings,
    tailSecondsAdded,
  };
}

export function renderStereoMixdown(
  host: OfflineMixdownHost,
  deviceUsed = 'Grabador Estéreo Externo (CrO₂)',
  options?: OfflineMixdownOptions
): OfflineMixdownResult {
  const ctx = prepareOfflineMixdownContext(host, options);
  try {
    // Render with exact 128-sample AudioWorklet quantum for block-level parity
    const renderedProgram = renderKernelOffline({
      kernel: ctx.offKernel,
      totalSamples: ctx.programSamples,
      blockSize: 128,
      useLineOut: true,
    });

    let finalLeft = renderedProgram.left;
    let finalRight = renderedProgram.right;
    let tailSamplesAdded = 0;

    if (ctx.estimatedTailSec > 0) {
      muteOfflineTailSources(
        host,
        ctx.offKernel,
        ctx.ariaR504MixerBaySnapshot,
        ctx.yamahaMt44MixerBaySnapshot
      );
      const maxTailSamples = Math.ceil(ctx.estimatedTailSec * host.session.sampleRate);
      const tailRes = renderKernelOffline({
        kernel: ctx.offKernel,
        totalSamples: maxTailSamples,
        blockSize: 128,
        useLineOut: true,
      });
      const merged = trimAndMergeOfflineTail(
        renderedProgram,
        tailRes,
        ctx.programSamples,
        maxTailSamples
      );
      finalLeft = merged.finalLeft;
      finalRight = merged.finalRight;
      tailSamplesAdded = merged.tailSamplesAdded;
    }

    return finalizeOfflineMixdownResult(host, {
      deviceUsed,
      options,
      startedAtIso: ctx.startedAtIso,
      readiness: ctx.readiness,
      maxEndMeters: ctx.maxEndMeters,
      offKernel: ctx.offKernel,
      finalLeft,
      finalRight,
      tailSamplesAdded,
    });
  } finally {
    ctx.offKernel.dispose();
  }
}

export async function renderStereoMixdownAsync(
  host: OfflineMixdownHost,
  deviceUsed = 'Grabador Estéreo Externo (CrO₂)',
  options?: OfflineMixdownAsyncOptions
): Promise<OfflineMixdownResult> {
  if (options?.signal?.aborted) {
    throw typeof DOMException !== 'undefined'
      ? new DOMException('Mixdown offline cancelado por el usuario.', 'AbortError')
      : Object.assign(new Error('Mixdown offline cancelado por el usuario.'), {
          name: 'AbortError',
        });
  }
  const ctx = prepareOfflineMixdownContext(host, options);
  try {
    const hasTail = ctx.estimatedTailSec > 0;
    const maxTailSamples = hasTail
      ? Math.ceil(ctx.estimatedTailSec * host.session.sampleRate)
      : 0;
    const totalEstimatedSamples = ctx.programSamples + maxTailSamples;

    const renderedProgram = await renderKernelOfflineAsync({
      kernel: ctx.offKernel,
      totalSamples: ctx.programSamples,
      blockSize: 128,
      useLineOut: true,
      signal: options?.signal,
      onProgress: (done) => {
        options?.onProgress?.({
          phase: 'render',
          fraction: Math.min(0.92, (done / Math.max(1, totalEstimatedSamples)) * 0.92),
        });
      },
    });

    let finalLeft = renderedProgram.left;
    let finalRight = renderedProgram.right;
    let tailSamplesAdded = 0;

    if (hasTail && maxTailSamples > 0) {
      muteOfflineTailSources(
        host,
        ctx.offKernel,
        ctx.ariaR504MixerBaySnapshot,
        ctx.yamahaMt44MixerBaySnapshot
      );
      const tailRes = await renderKernelOfflineAsync({
        kernel: ctx.offKernel,
        totalSamples: maxTailSamples,
        blockSize: 128,
        useLineOut: true,
        signal: options?.signal,
        onProgress: (done) => {
          options?.onProgress?.({
            phase: 'tail',
            fraction: Math.min(
              0.94,
              ((ctx.programSamples + done) / Math.max(1, totalEstimatedSamples)) * 0.94
            ),
          });
        },
      });
      const merged = trimAndMergeOfflineTail(
        renderedProgram,
        tailRes,
        ctx.programSamples,
        maxTailSamples
      );
      finalLeft = merged.finalLeft;
      finalRight = merged.finalRight;
      tailSamplesAdded = merged.tailSamplesAdded;
    }

    if (options?.signal?.aborted) {
      throw typeof DOMException !== 'undefined'
        ? new DOMException('Mixdown offline cancelado por el usuario.', 'AbortError')
        : Object.assign(new Error('Mixdown offline cancelado por el usuario.'), {
            name: 'AbortError',
          });
    }

    options?.onProgress?.({ phase: 'encode', fraction: 0.96 });
    const result = finalizeOfflineMixdownResult(host, {
      deviceUsed,
      options,
      startedAtIso: ctx.startedAtIso,
      readiness: ctx.readiness,
      maxEndMeters: ctx.maxEndMeters,
      offKernel: ctx.offKernel,
      finalLeft,
      finalRight,
      tailSamplesAdded,
    });
    options?.onProgress?.({ phase: 'encode', fraction: 1 });
    return result;
  } finally {
    ctx.offKernel.dispose();
  }
}
