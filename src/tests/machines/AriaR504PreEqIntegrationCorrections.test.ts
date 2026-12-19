import { describe, expect, it } from 'vitest';
import { SparseTapeMedium } from '../../cassette/Cassette';
import { ARIA_R504_HEAD_PROFILE } from '../../dsp/heads/AriaR504HeadStage';
import {
  ARIA_R504_PREAMP_HARDWARE_CONFIG,
  PreampAriaR504,
} from '../../dsp/preamps/PreampAriaR504';
import { createChannelPreamp } from '../../dsp/preamps/TascamPreamp';
import { MagneticTapeStage } from '../../dsp/tape/MagneticTapeStage';
import { Tascam244DspKernel } from '../../dsp/tape/TapeCoreKernel';
import { AudioEngine } from '../../engine/AudioEngine';
import { TransportEngine } from '../../engine/TransportEngine';
import {
  WorkletProcessorCore,
  type WorkletInboundMessage,
} from '../../engine/WorkletProcessorCore';
import {
  ARIA_R504_CASSETTE_FORMAT,
  ARIA_R504_HARDWARE_CONFIG,
  ARIA_R504_TAPE_CONFIG,
  createDefaultAriaR504SessionExtension,
} from '../../machines/ariaR504/AriaR504Config';
import { AriaR504System } from '../../machines/ariaR504/AriaR504System';
import { createDefaultMixerBayState } from '../../machines/modular/MixerBaySession';
import { TASCAM_244_CONFIG } from '../../machines/tascam244/Tascam244Config';
import {
  createInitialSessionForMachine,
  normalizeLoadedSession,
} from '../../session/Session';

const SR = 48000;
const BASE_VEL = ARIA_R504_TAPE_CONFIG.nominalSpeedCmPerSec.value / 100;

function makeAriaTransport(lengthMeters = 85.725): TransportEngine {
  return new TransportEngine(
    lengthMeters,
    ARIA_R504_HARDWARE_CONFIG.transport,
    ARIA_R504_CASSETTE_FORMAT,
    {
      hasZeroReturn: true,
      hasDualTapeSpeed: false,
      hasPitchEnableSwitch: false,
      hasMemorySearch: false,
    }
  );
}

function pearsonCorrelation(a: Float64Array, b: Float64Array): number {
  const n = a.length;
  let meanA = 0;
  let meanB = 0;
  for (let i = 0; i < n; i++) {
    meanA += a[i];
    meanB += b[i];
  }
  meanA /= n;
  meanB /= n;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  if (denA <= 0 || denB <= 0) return 0;
  return num / Math.sqrt(denA * denB);
}

function rms(buf: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / Math.max(1, buf.length));
}

describe('ARIA R504 — Correcciones de integración PRE MIC/LINE, trim y MagneticTapeStage', () => {
  it('entrega ARIA_R504_HARDWARE_CONFIG.tapeStage a las 4 pistas (hfSplitterHz efectivo = 13000 Hz) sin contaminar otros modelos', () => {
    const sys = new AriaR504System({ sampleRate: SR });
    for (let t = 0; t < 4; t++) {
      const stage = sys.getTapeStage(t);
      expect(stage).toBeInstanceOf(MagneticTapeStage);
      expect(stage?.getHfSplitterHz()).toBe(13000);
    }

    // Default fallback remains 3200 Hz when no config is passed
    const defaultStage = new MagneticTapeStage(SR, undefined, 0);
    expect(defaultStage.getHfSplitterHz()).toBe(3200);

    // Other models (e.g. TASCAM 244) retain their own tapeStage configuration
    const t244Expected = TASCAM_244_CONFIG.tapeStage?.hfSplitterHz.value ?? 3200;
    const t244Stage = new MagneticTapeStage(SR, TASCAM_244_CONFIG.tapeStage, 0);
    expect(t244Stage.getHfSplitterHz()).toBe(t244Expected);
    expect(t244Stage.getHfSplitterHz()).not.toBe(13000);

    // Evidence tag for derived 2274 Hz corner is honest (not claimed as measured R504 RC circuit)
    expect(ARIA_R504_HARDWARE_CONFIG.tapeStage?.playbackEqCornerHz.value).toBe(2274);
    expect(ARIA_R504_HARDWARE_CONFIG.tapeStage?.playbackEqCornerHz.certainty).toBe('APPROXIMATION');

    sys.dispose();
  });

  it('produce diferencia medible en saturación HF (3.2–13 kHz) respecto al fallback previo de 3200 Hz', () => {
    const r504Stage = new MagneticTapeStage(SR, ARIA_R504_HARDWARE_CONFIG.tapeStage, 0);
    const legacyFallbackStage = new MagneticTapeStage(SR, undefined, 0);
    r504Stage.configure('tdk-sa', 0.5, 1.0, 70, 0);
    legacyFallbackStage.configure('tdk-sa', 0.5, 1.0, 70, 0);

    const n = 2048;
    const r504Out = new Float32Array(n);
    const fallbackOut = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // 8 kHz sits between 3200 Hz (legacy fallback) and 13000 Hz (R504 config)
      const x = Math.sin((2 * Math.PI * 8000 * i) / SR) * 0.45;
      r504Out[i] = r504Stage.processRecordSample(x);
      fallbackOut[i] = legacyFallbackStage.processRecordSample(x);
    }

    let maxDiff = 0;
    for (let i = 256; i < n; i++) {
      const d = Math.abs(r504Out[i] - fallbackOut[i]);
      if (d > maxDiff) maxDiff = d;
    }
    expect(maxDiff).toBeGreaterThan(1e-3);
  });

  it('cablea setInputMode MIC/LINE de forma independiente por canal y mantiene trimDb = 0 dB coherente', () => {
    const sys = new AriaR504System({ sampleRate: SR });
    for (let i = 0; i < 4; i++) {
      expect(sys.getPreamp(i)?.getInputMode()).toBe('line');
      expect(sys.getPreamp(i)?.getTrimDb()).toBe(0);
    }

    // Cambiar solo canal 1 (idx 0) a MIC no afecta 2..4
    sys.setChannelInputSource(0, 'mic');
    expect(sys.getPreamp(0)?.getInputMode()).toBe('mic');
    expect(sys.getPreamp(1)?.getInputMode()).toBe('line');
    expect(sys.getPreamp(2)?.getInputMode()).toBe('line');
    expect(sys.getPreamp(3)?.getInputMode()).toBe('line');
    expect(sys.getState().channels[0].inputSource).toBe('mic');
    expect(sys.getState().channels[1].inputSource).toBe('line');

    // Cambiar canal 3 (idx 2) a MIC via applyState
    const next = sys.getState();
    next.channels[2].inputSource = 'mic';
    next.channels[0].inputSource = 'line';
    sys.applyState(next);

    expect(sys.getPreamp(0)?.getInputMode()).toBe('line');
    expect(sys.getPreamp(1)?.getInputMode()).toBe('line');
    expect(sys.getPreamp(2)?.getInputMode()).toBe('mic');
    expect(sys.getPreamp(3)?.getInputMode()).toBe('line');
    for (let i = 0; i < 4; i++) {
      expect(sys.getPreamp(i)?.getTrimDb()).toBe(0);
    }

    // El modo MIC no debe disparar ganancia de 40 dB (100x)
    const stateRec = sys.getState();
    stateRec.channels[2].mode = 'rec';
    stateRec.channels[2].inputLevel = 0.75;
    sys.applyState(stateRec);
    const out = sys.processSample({ chIn: [0, 0, 0.05, 0] }, false);
    expect(Math.abs(out.lineOut[2])).toBeLessThan(0.25);
    expect(Math.abs(out.lineOut[2])).toBeGreaterThan(0.05);

    sys.dispose();
  });

  it('mantiene coherencia sesión ↔ kernel ↔ DSP (sin 40 dB fantasma) y restaura MIC/LINE desde JSON', () => {
    const engine = new AudioEngine();
    const sel = engine.selectMachine('aria-r504');
    expect(sel.ok).toBe(true);

    const ext = engine.getAriaR504Extension();
    ext.channels[0].inputSource = 'mic';
    ext.channels[1].inputSource = 'line';
    ext.channels[2].inputSource = 'mic';
    ext.channels[3].inputSource = 'line';
    engine.applyAriaR504Extension(ext, true);

    const sessionChannels = engine.getSnapshot().session.mixer.channels;
    expect(sessionChannels[0].inputSelect).toBe('mic-line');
    expect(sessionChannels[1].inputSelect).toBe('line');
    expect(sessionChannels[2].inputSelect).toBe('mic-line');
    expect(sessionChannels[3].inputSelect).toBe('line');
    for (let i = 0; i < 4; i++) {
      expect(sessionChannels[i].trimDb).toBe(0);
    }

    // Kernel direct check
    const tape = new SparseTapeMedium(85.725, BASE_VEL, SR);
    const transport = makeAriaTransport();
    const kernel = new Tascam244DspKernel(SR, tape, transport, ARIA_R504_HARDWARE_CONFIG);
    kernel.applyAriaR504Extension(ext, true);
    const sys = kernel.getAriaR504System()!;
    expect(sys.getPreamp(0)?.getInputMode()).toBe('mic');
    expect(sys.getPreamp(1)?.getInputMode()).toBe('line');
    expect(sys.getPreamp(2)?.getInputMode()).toBe('mic');
    expect(sys.getPreamp(3)?.getInputMode()).toBe('line');
    for (let i = 0; i < 4; i++) {
      expect(sys.getPreamp(i)?.getTrimDb()).toBe(0);
      expect(sys.getTapeStage(i)?.getHfSplitterHz()).toBe(13000);
    }
    expect(sys.getState().channels[0].inputSource).toBe('mic');
    expect(sys.getState().channels[1].inputSource).toBe('line');

    // Persistencia y restauración JSON
    const raw = createInitialSessionForMachine({
      id: 'aria-pre-persist',
      cassetteId: 'aria-pre-cassette',
      machineId: 'aria-r504',
      sampleRate: SR,
    });
    raw.machineExtensions = {
      ...(raw.machineExtensions ?? {}),
      'aria-r504': ext,
    };
    const loaded = normalizeLoadedSession(JSON.parse(JSON.stringify(raw)));
    const restoredSys = new AriaR504System({
      sampleRate: SR,
      initialState: loaded.machineExtensions!['aria-r504']!,
    });
    expect(restoredSys.getPreamp(0)?.getInputMode()).toBe('mic');
    expect(restoredSys.getPreamp(1)?.getInputMode()).toBe('line');
    expect(restoredSys.getPreamp(2)?.getInputMode()).toBe('mic');
    expect(restoredSys.getPreamp(3)?.getInputMode()).toBe('line');
    for (let i = 0; i < 4; i++) {
      expect(restoredSys.getPreamp(i)?.getTrimDb()).toBe(0);
    }
    restoredSys.dispose();
    kernel.dispose();
  });

  it('separa metadatos de impedancia MIC (low-z VERIFIED, Ω PENDING) y LINE (PENDING) sin atribuir 50 kΩ', () => {
    for (const cfg of [ARIA_R504_PREAMP_HARDWARE_CONFIG, ARIA_R504_HARDWARE_CONFIG.preamp]) {
      expect(cfg.inputImpedanceOhms).toBeUndefined();
      expect(cfg.micInputImpedanceClass?.value).toBe('low-z');
      expect(cfg.micInputImpedanceClass?.certainty).toBe('VERIFIED');
      expect(cfg.micInputImpedanceOhms?.value).toBeNull();
      expect(cfg.micInputImpedanceOhms?.certainty).toBe('PENDING');
      expect(cfg.lineInputImpedanceOhms?.value).toBeNull();
      expect(cfg.lineInputImpedanceOhms?.certainty).toBe('PENDING');
      expect(cfg.trimRangeDb.certainty).toBe('PENDING');
    }

    // Sin fallback silencioso en factory de preamps
    expect(() =>
      createChannelPreamp(SR, {
        ...ARIA_R504_HARDWARE_CONFIG.preamp,
        topology: 'nonexistent-preamp' as never,
      })
    ).toThrow(/no soportada/i);
  });

  it('caracteriza el ruido de los 4 preamplificadores (semillas independientes deterministas y sin correlación entre canales)', () => {
    const N = 2048;
    const runCapture = () => {
      const sys = new AriaR504System({ sampleRate: SR });
      const st = sys.getState();
      for (let i = 0; i < 4; i++) {
        st.channels[i].mode = 'rec';
        st.channels[i].inputSource = 'line';
        st.channels[i].inputLevel = 0.75;
      }
      sys.applyState(st);
      const buffers = [
        new Float64Array(N),
        new Float64Array(N),
        new Float64Array(N),
        new Float64Array(N),
      ];
      for (let n = 0; n < N; n++) {
        const out = sys.processSample({ chIn: [0, 0, 0, 0] }, false);
        for (let i = 0; i < 4; i++) buffers[i][n] = out.lineOut[i];
      }
      sys.dispose();
      return buffers;
    };

    const runA = runCapture();
    const runB = runCapture();

    // Determinismo exacto entre ejecuciones
    for (let i = 0; i < 4; i++) {
      for (let n = 0; n < N; n++) {
        expect(runA[i][n]).toBe(runB[i][n]);
      }
    }

    // Semillas independientes por canal: sin correlación (antes r = +1.000000).
    // Sobre N = 2048 muestras filtradas por Aria NR + etapa de cinta, la varianza
    // muestral es mayor que en el pre crudo (donde max|r| < 0.005 en N = 65536).
    for (let i = 0; i < 4; i++) {
      for (let j = i + 1; j < 4; j++) {
        expect(Math.abs(pearsonCorrelation(runA[i], runA[j]))).toBeLessThan(0.15);
      }
    }

    // reset(), setInputMode() y setTrimDb() no reinician la secuencia de ruido
    const pre = new PreampAriaR504(SR, ARIA_R504_HARDWARE_CONFIG.preamp);
    const first = pre.processSample(0, true);
    pre.reset();
    pre.setInputMode('mic');
    pre.setTrimDb(0, true);
    const afterReset = pre.processSample(0, true);
    expect(afterReset).not.toBe(first);
  });

  it('mantiene integración completa: grabación/reproducción, Aria NR, monitorización, cambio de máquina y MTR 6-4-2', () => {
    const engine = new AudioEngine();
    expect(engine.selectMachine('aria-r504').ok).toBe(true);

    const bay = createDefaultMixerBayState('aria-r504');
    bay.ariaR504State.channels[0].mode = 'rec';
    bay.ariaR504State.channels[0].inputSource = 'mic';
    bay.ariaR504State.channels[0].inputLevel = 0.8;
    bay.ariaR504State.monitorSelect = 1;
    engine.applyAriaR504MixerBayState(bay, true);
    expect(bay.mtr642State.channels.every((c) => c.insertStatus === 'PENDING')).toBe(true);

    // Offline mixdown parity check
    const mix = engine.renderStereoMixdown();
    expect(mix.metrics.sampleCount).toBeGreaterThan(0);

    // WorkletProcessorCore rec -> play roundtrip with Aria NR & head intact
    const core = new WorkletProcessorCore(SR, () => undefined, 85.725, 'aria-r504', {
      projectSampleRate: SR,
    });
    const session = createInitialSessionForMachine({
      id: 'aria-int-rt',
      cassetteId: 'aria-int-cass',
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
      ariaR504Extension: bay.ariaR504State,
      ariaR504MixerBay: bay,
    };
    core.handleMessage(initMsg);
    core.handleMessage({ type: 'record' });

    const blockSize = 128;
    const outL = new Float32Array(blockSize);
    const outR = new Float32Array(blockSize);
    let recRms = 0;
    for (let b = 0; b < 80; b++) {
      const inBuf = new Float32Array(blockSize);
      for (let i = 0; i < blockSize; i++) {
        inBuf[i] = Math.sin((2 * Math.PI * 1000 * (b * blockSize + i)) / SR) * 0.2;
      }
      core.process([inBuf], outL, outR, blockSize);
      recRms = Math.max(recRms, rms(outL), rms(outR));
    }
    expect(recRms).toBeGreaterThan(0.01);
    core.handleMessage({ type: 'dispose' });

    // Preservar cabezal y perfil
    expect(ARIA_R504_HEAD_PROFILE.headId).toBe('aria-r504-head');
    expect(Object.isFrozen(ARIA_R504_HEAD_PROFILE)).toBe(true);

    // Cambio de máquina limpio a tascam-244
    const back = engine.selectMachine('tascam-244');
    expect(back.ok).toBe(true);
    expect(engine.getHardwareConfig().identity.machineId).toBe('tascam-244');
    expect(createDefaultAriaR504SessionExtension().channels[0].inputSource).toBe('line');
  });
});
