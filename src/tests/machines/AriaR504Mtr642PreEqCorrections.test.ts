import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PROJECT_SAMPLE_RATE } from '../../audio/AudioStandard';
import { SparseTapeMedium } from '../../cassette/Cassette';
import { EqMtr642, MTR_642_EQ_SPEC } from '../../dsp/equalizers/EqMtr642';
import { PreampAriaR504 } from '../../dsp/preamps/PreampAriaR504';
import { PreampMtr642, MTR_642_PREAMP_SPEC } from '../../dsp/preamps/PreampMtr642';
import { Tascam244DspKernel } from '../../dsp/tape/TapeCoreKernel';
import { AudioEngine } from '../../engine/AudioEngine';
import { TransportEngine } from '../../engine/TransportEngine';
import {
  ARIA_R504_CASSETTE_FORMAT,
  ARIA_R504_HARDWARE_CONFIG,
  ARIA_R504_TAPE_CONFIG,
} from '../../machines/ariaR504/AriaR504Config';
import { AriaR504System } from '../../machines/ariaR504/AriaR504System';
import {
  createPairedR504MtrSampleState,
  processAriaR504WithMtr642Sample,
} from '../../machines/modular/MixerConnectionProfiles';
import { getRegisteredMixer } from '../../machines/modular/MixerRegistry';
import {
  Mtr642MixerUnit,
  MTR_642_SPEC,
  createDefaultMtr642SessionState,
} from '../../machines/mtr642/Mtr642MixerUnit';
import { createDefaultMixerBayState } from '../../machines/modular/MixerBaySession';
import { normalizeMixerBaySessionState } from '../../session/MachineSessionExtensions';
import { Mtr642MixerView } from '../../ui/mtr642/Mtr642MixerView';
import { Mtr642RearPanel } from '../../ui/mtr642/Mtr642RearPanel';

const SR = PROJECT_SAMPLE_RATE;

function makeAriaTransport(lengthMeters = 85.725): TransportEngine {
  return new TransportEngine(lengthMeters, ARIA_R504_HARDWARE_CONFIG.transport, ARIA_R504_CASSETTE_FORMAT, {
    hasZeroReturn: true,
    hasDualTapeSpeed: false,
    hasPitchEnableSwitch: false,
    hasMemorySearch: false,
  });
}

function rms(buf: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / Math.max(1, buf.length));
}

function pearsonCorrelation(a: Float64Array, b: Float64Array): number {
  let meanA = 0;
  let meanB = 0;
  const n = Math.min(a.length, b.length);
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
  const den = Math.sqrt(denA * denB);
  return den === 0 ? 0 : num / den;
}

describe('ARIA R504 + MTR 6-4-2 — Correcciones selectivas PRE, ruido, EQ y estado', () => {
  it('PreampAriaR504 mantiene ruido independiente por canal, determinista y sin re-sincronización tras reset()', () => {
    const N = 4096;
    const run = () => {
      const pres = [0, 1, 2, 3].map(
        (ch) => new PreampAriaR504(SR, ARIA_R504_HARDWARE_CONFIG.preamp, ch)
      );
      const out = pres.map(() => new Float64Array(N));
      for (let n = 0; n < N; n++) {
        for (let ch = 0; ch < 4; ch++) out[ch][n] = pres[ch].processSample(0, true);
      }
      return { pres, out };
    };

    const a = run();
    const b = run();

    // Determinismo exacto entre instancias/sesiones
    for (let ch = 0; ch < 4; ch++) {
      for (let n = 0; n < N; n++) {
        expect(a.out[ch][n]).toBe(b.out[ch][n]);
      }
    }

    // Independencia entre todos los pares de canales
    for (let i = 0; i < 4; i++) {
      for (let j = i + 1; j < 4; j++) {
        expect(Math.abs(pearsonCorrelation(a.out[i], a.out[j]))).toBeLessThan(0.06);
      }
    }

    // Tras reset(), los 4 canales no deben volver a coincidir entre sí ni repetir la muestra 0
    for (let ch = 0; ch < 4; ch++) a.pres[ch].reset();
    const afterReset = a.pres.map(() => new Float64Array(N));
    for (let n = 0; n < N; n++) {
      for (let ch = 0; ch < 4; ch++) afterReset[ch][n] = a.pres[ch].processSample(0, true);
    }
    for (let i = 0; i < 4; i++) {
      expect(afterReset[i][0]).not.toBe(a.out[i][0]);
      for (let j = i + 1; j < 4; j++) {
        expect(Math.abs(pearsonCorrelation(afterReset[i], afterReset[j]))).toBeLessThan(0.06);
      }
    }

    // La secuencia es reproducible entre instancias nuevas independientes (mismo índice)
    for (let ch = 0; ch < 4; ch++) {
      const freshA = new PreampAriaR504(SR, ARIA_R504_HARDWARE_CONFIG.preamp, ch);
      const freshB = new PreampAriaR504(SR, ARIA_R504_HARDWARE_CONFIG.preamp, ch);
      expect(freshA.processSample(0, true)).toBe(freshB.processSample(0, true));
    }
  });

  it('R504 autónomo preserva MIC/LINE por canal y acoplado a MTR 6-4-2 fuerza LINE sin mutar estado ni aplicar +5.34 dB', () => {
    const r504 = new AriaR504System({ sampleRate: SR });
    const st = r504.getState();
    for (let i = 0; i < 4; i++) {
      st.channels[i].mode = 'rec';
      st.channels[i].inputLevel = 0.75;
    }
    st.channels[0].inputSource = 'mic';
    st.channels[1].inputSource = 'line';
    st.channels[2].inputSource = 'mic';
    st.channels[3].inputSource = 'line';
    r504.applyState(st);

    // Funcionamiento autónomo: CH 1 MIC (1.85x) vs CH 2 LINE (1.0x)
    let peakMic = 0;
    let peakLine = 0;
    for (let n = 0; n < 256; n++) {
      const s = 0.05 * Math.sin((2 * Math.PI * 1000 * n) / SR);
      const out = r504.processSample({ chIn: [s, s, 0, 0] }, false);
      if (n >= 64) {
        peakMic = Math.max(peakMic, Math.abs(out.lineOut[0]));
        peakLine = Math.max(peakLine, Math.abs(out.lineOut[1]));
      }
    }
    const autonomousRatioDb = 20 * Math.log10(peakMic / peakLine);
    expect(autonomousRatioDb).toBeGreaterThan(5.0);
    expect(autonomousRatioDb).toBeLessThan(5.7);

    // Acoplamiento temporal vía processAriaR504WithMtr642Sample
    const mtrState = createDefaultMtr642SessionState();
    mtrState.channels[0].inputSource = 'line';
    mtrState.channels[0].gainDb = 30;
    mtrState.channels[0].assignGroup12 = true;
    mtrState.channels[0].pan = -1; // → group 1 → R504 CH 1
    mtrState.channels[1].inputSource = 'line';
    mtrState.channels[1].gainDb = 30;
    mtrState.channels[1].assignGroup12 = true;
    mtrState.channels[1].pan = 1; // → group 2 → R504 CH 2
    const mtr = new Mtr642MixerUnit({ sampleRate: SR, initialState: mtrState });
    const bridge = createPairedR504MtrSampleState();

    let pairedCh0 = 0;
    let pairedCh1 = 0;
    for (let n = 0; n < 256; n++) {
      const s = 0.05 * Math.sin((2 * Math.PI * 1000 * n) / SR);
      const { recorderOut } = processAriaR504WithMtr642Sample(
        r504,
        mtr,
        [s, s, 0, 0, 0, 0],
        0,
        0,
        0,
        bridge,
        false
      );
      if (n >= 64) {
        pairedCh0 = Math.max(pairedCh0, Math.abs(recorderOut.lineOut[0]));
        pairedCh1 = Math.max(pairedCh1, Math.abs(recorderOut.lineOut[1]));
      }
    }
    expect(Math.abs(20 * Math.log10(pairedCh0 / pairedCh1))).toBeLessThan(0.05);

    // No muta el estado autónomo ni deja override fugado tras processAriaR504WithMtr642Sample
    expect(r504.getState().channels[0].inputSource).toBe('mic');
    expect(r504.isPairedLineInputOverrideActive(0)).toBe(false);
    expect(r504.getEffectiveInputSource(0)).toBe('mic');

    // Acoplamiento persistente vía Tascam244DspKernel y restauración al desacoplar
    const baseVel = ARIA_R504_TAPE_CONFIG.nominalSpeedCmPerSec.value / 100;
    const tape = new SparseTapeMedium(85.725, baseVel, SR);
    const transport = makeAriaTransport();
    const kernel = new Tascam244DspKernel(SR, tape, transport, ARIA_R504_HARDWARE_CONFIG);
    const sys = kernel.getAriaR504System()!;

    const bayPaired = createDefaultMixerBayState('aria-r504');
    bayPaired.ariaR504State.channels[0].mode = 'rec';
    bayPaired.ariaR504State.channels[0].inputSource = 'mic';
    bayPaired.ariaR504State.channels[1].mode = 'rec';
    bayPaired.ariaR504State.channels[1].inputSource = 'line';
    kernel.applyAriaR504MixerBayState(bayPaired, true);
    expect(sys.isPairedLineInputOverrideActive(0)).toBe(true);
    expect(sys.getEffectiveInputSource(0)).toBe('line');
    expect(sys.getState().channels[0].inputSource).toBe('mic');

    const bayDetached = structuredClone(bayPaired);
    bayDetached.activeMixerId = null;
    bayDetached.activeConnectionProfileId = null;
    kernel.applyAriaR504MixerBayState(bayDetached, true);
    expect(sys.isPairedLineInputOverrideActive(0)).toBe(false);
    expect(sys.getEffectiveInputSource(0)).toBe('mic');

    mtr.dispose();
    r504.dispose();
    kernel.dispose();
  });

  it('PreampMtr642 mantiene 6 canales de ruido independiente, pad LINE -30 dB exacto, ruido unitario en CH 1-2 LINE y suma sin exceso correlacionado', () => {
    const N = 4096;
    const presA = [0, 1, 2, 3, 4, 5].map((ch) => new PreampMtr642(0, false, ch));
    const presB = [0, 1, 2, 3, 4, 5].map((ch) => new PreampMtr642(0, false, ch));
    const bufsA = presA.map(() => new Float64Array(N));
    const bufsB = presB.map(() => new Float64Array(N));

    for (let n = 0; n < N; n++) {
      for (let ch = 0; ch < 6; ch++) {
        bufsA[ch][n] = presA[ch].processSample(0, true);
        bufsB[ch][n] = presB[ch].processSample(0, true);
      }
    }

    // Determinismo exacto + independencia entre los 15 pares de canales
    for (let ch = 0; ch < 6; ch++) {
      for (let n = 0; n < N; n++) expect(bufsA[ch][n]).toBe(bufsB[ch][n]);
    }
    for (let i = 0; i < 6; i++) {
      for (let j = i + 1; j < 6; j++) {
        expect(Math.abs(pearsonCorrelation(bufsA[i], bufsA[j]))).toBeLessThan(0.06);
      }
    }

    // reset() no re-sincroniza canales
    presA.forEach((p) => p.reset());
    const afterReset = presA.map(() => new Float64Array(N));
    for (let n = 0; n < N; n++) {
      for (let ch = 0; ch < 6; ch++) afterReset[ch][n] = presA[ch].processSample(0, true);
    }
    for (let i = 0; i < 6; i++) {
      for (let j = i + 1; j < 6; j++) {
        expect(Math.abs(pearsonCorrelation(afterReset[i], afterReset[j]))).toBeLessThan(0.06);
      }
    }

    // Pad -30 dB exacto y ruido CH 1-2 LINE +30 dB equivalente a ganancia efectiva 0 dB
    const preLine = new PreampMtr642(30, true, 0);
    const preUnity = new PreampMtr642(0, false, 0);
    const outLineSig = preLine.processSample(0.05, false);
    const outUnitySig = preUnity.processSample(0.05, false);
    expect(Math.abs(20 * Math.log10(outLineSig / outUnitySig))).toBeCloseTo(0, 4);

    const preNoPad0 = new PreampMtr642(0, false, 0);
    const prePad0 = new PreampMtr642(0, true, 0);
    expect(
      20 * Math.log10(Math.abs(prePad0.processSample(0.001, false)) / Math.abs(preNoPad0.processSample(0.001, false)))
    ).toBeCloseTo(-30, 2);

    // Clear causal OS4 oversampler ring-out from the preceding 0.05 signal probe before measuring pure noise floor
    preLine.reset();
    preUnity.reset();
    const nLine = new Float64Array(N);
    const nUnity = new Float64Array(N);
    const nMic30 = new Float64Array(N);
    const preMic30 = new PreampMtr642(30, false, 0);
    for (let i = 0; i < N; i++) {
      nLine[i] = preLine.processSample(0, true);
      nUnity[i] = preUnity.processSample(0, true);
      nMic30[i] = preMic30.processSample(0, true);
    }
    expect(rms(nLine) / rms(nUnity)).toBeCloseTo(1.0, 2);
    expect(20 * Math.log10(rms(nMic30) / rms(nUnity))).toBeGreaterThan(9.5);
    expect(MTR_642_PREAMP_SPEC.ch12LinePadDb.value).toBe(-30);
    expect(MTR_642_PREAMP_SPEC.inputImpedanceOhms.value).toBe(50000);

    // Suma de 6 canales en MTR 6-4-2 sin exceso coherente (+6.34 dB)
    const st = createDefaultMtr642SessionState();
    const mtr = new Mtr642MixerUnit({ sampleRate: SR, initialState: st });
    const sumL = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      const o = mtr.processSample(
        {
          channelInputs: [0, 0, 0, 0, 0, 0],
          tapeReturns: [0, 0, 0, 0],
          aux2ReturnIn: 0,
          twoTrackInL: 0,
          twoTrackInR: 0,
        },
        true
      );
      sumL[n] = o.stereoOutL;
    }
    // Theoretical uncorrelated 6-ch equal-power center pan sum: sqrt(6) * cos(pi/4) * rmsUnity ≈ 1.732 * 1.84e-5 = 3.19e-5
    const sumRms = rms(sumL);
    const singleExpected = rms(nUnity) * Math.SQRT1_2; // center pan gain
    const theoreticalUncorrelated = singleExpected * Math.sqrt(6);
    const excessDb = 20 * Math.log10(sumRms / theoreticalUncorrelated);
    expect(Math.abs(excessDb)).toBeLessThan(1.0);
    mtr.dispose();
  });

  it('EqMtr642 elimina spike al pasar de neutral a activo tras bypass inmediato, suaviza cambios en vivo y mantiene independencia entre canales', () => {
    expect(MTR_642_EQ_SPEC.gainRangeDb.certainty).toBe('APPROXIMATION');
    expect(MTR_642_EQ_SPEC.gainRangeDb.value).toBe(18);
    expect(MTR_642_EQ_SPEC.approxMidQ.value).toBe(0.65);
    expect(MTR_642_EQ_SPEC.approxShelfQ.value).toBe(0.65);

    // 1) Bypass inmediato -> reactivación: sin spike +3.432356
    const eq = new EqMtr642(SR);
    eq.setBands(18, 0, 0, true);
    for (let i = 0; i < 64; i++) eq.processSample(0.5);
    eq.setBands(0, 0, 0, true);
    expect(eq.processSample(0)).toBe(0);
    eq.setBands(0.02, 0, 0, true);
    let peakReenable = 0;
    for (let i = 0; i < 64; i++) peakReenable = Math.max(peakReenable, Math.abs(eq.processSample(0)));
    expect(peakReenable).toBeLessThan(1e-6);

    // 2) Transición en vivo (immediate = false) sin discontinuidad abrupta ni spike
    const eqLive = new EqMtr642(SR);
    eqLive.setBands(18, 0, 0, true);
    let prev = 0;
    for (let i = 0; i < 128; i++) {
      prev = eqLive.processSample(0.25 * Math.sin((2 * Math.PI * 100 * i) / SR));
    }
    eqLive.setBands(0, 0, 0, false);
    let maxStep = 0;
    for (let i = 0; i < 256; i++) {
      const y = eqLive.processSample(0.25 * Math.sin((2 * Math.PI * 100 * (128 + i)) / SR));
      maxStep = Math.max(maxStep, Math.abs(y - prev));
      prev = y;
    }
    expect(maxStep).toBeLessThan(0.05);

    // Transición suave en vivo desde neutral -> activo
    eqLive.setBands(0.02, 0, 0, false);
    let maxStepReact = 0;
    for (let i = 0; i < 64; i++) {
      const y = eqLive.processSample(0.25 * Math.sin((2 * Math.PI * 100 * (384 + i)) / SR));
      maxStepReact = Math.max(maxStepReact, Math.abs(y - prev));
      prev = y;
    }
    expect(maxStepReact).toBeLessThan(0.05);

    // 3) Independencia de EQ entre canales del MTR 6-4-2 + applyState live vs immediate
    const st = createDefaultMtr642SessionState();
    st.channels[0].eqLowDb = 18;
    st.channels[0].assignStereoMix = true;
    st.channels[0].pan = -1; // L
    st.channels[1].eqLowDb = 0;
    st.channels[1].assignStereoMix = true;
    st.channels[1].pan = 1; // R
    const mtr = new Mtr642MixerUnit({ sampleRate: SR, initialState: st });
    let pkL = 0;
    let pkR = 0;
    for (let n = 0; n < 4096; n++) {
      const s = 0.05 * Math.sin((2 * Math.PI * 25 * n) / SR);
      const o = mtr.processSample(
        { channelInputs: [s, s, 0, 0, 0, 0], tapeReturns: [0, 0, 0, 0], aux2ReturnIn: 0, twoTrackInL: 0, twoTrackInR: 0 },
        false
      );
      if (n >= 2048) {
        pkL = Math.max(pkL, Math.abs(o.stereoOutL));
        pkR = Math.max(pkR, Math.abs(o.stereoOutR));
      }
    }
    expect(20 * Math.log10(pkL / pkR)).toBeGreaterThan(14);
    mtr.dispose();
  });

  it('AUX 1 en CH 3–6 vincula knob UI 1:1 con ch.aux1Send y normaliza/persiste estado completo MTR 6-4-2', () => {
    // DSP: ch.aux1Send controla aux1Out y phonesAux1Out en CH 3–6
    const st = createDefaultMtr642SessionState();
    st.channels[2].tapeCueEnabled = true;
    st.channels[2].tapeCueLevel = 0.65;
    st.channels[2].aux1Send = 0.75;
    const mtr = new Mtr642MixerUnit({ sampleRate: SR, initialState: st });
    const oActive = mtr.processSample(
      { channelInputs: [0, 0, 0, 0, 0, 0], tapeReturns: [0.2, 0, 0, 0], aux2ReturnIn: 0, twoTrackInL: 0, twoTrackInR: 0 },
      false
    );
    expect(Math.abs(oActive.aux1Out)).toBeGreaterThan(0.05);
    expect(Math.abs(oActive.phonesAux1Out)).toBeGreaterThan(0.05);

    st.channels[2].aux1Send = 0;
    mtr.applyState(st, true);
    const oZero = mtr.processSample(
      { channelInputs: [0, 0, 0, 0, 0, 0], tapeReturns: [0.2, 0, 0, 0], aux2ReturnIn: 0, twoTrackInL: 0, twoTrackInR: 0 },
      false
    );
    expect(oZero.aux1Out).toBe(0);
    expect(oZero.phonesAux1Out).toBe(0);
    mtr.dispose();

    // UI SSR: el tooltip del knob AUX 1 en CH 3 refleja ch.aux1Send (0%), NO tapeCueLevel (65%)
    const uiState = createDefaultMtr642SessionState();
    uiState.channels[2].tapeCueLevel = 0.65;
    uiState.channels[2].aux1Send = 0.25;
    const html = renderToStaticMarkup(
      React.createElement(Mtr642MixerView, { state: uiState, onChangeState: () => {} })
    );
    expect(html).toContain('TAPE CUE / AUX 1: 25%');
    expect(html).not.toContain('TAPE CUE / AUX 1: 65%');

    // Rear panel & registry honestos sin activar inserts ni romper asserts
    const rearHtml = renderToStaticMarkup(React.createElement(Mtr642RearPanel, {}));
    expect(rearHtml).toContain('HSR (1984/1986)');
    expect(rearHtml).toContain('6 INSERTS: PENDING');
    expect(rearHtml).not.toContain('INSERT JACK');
    expect(getRegisteredMixer('mtr-642').documentedInsertCount).toBe(6);
    expect(getRegisteredMixer('mtr-642').insertCertainty).toBe('PENDING');
    expect(MTR_642_SPEC.insertsStatus.certainty).toBe('PENDING');

    // Normalización y persistencia JSON de MTR 6-4-2
    const dirty = {
      activeRecorderId: 'aria-r504',
      activeMixerId: 'mtr-642',
      mtr642State: {
        powerOn: false,
        aux1MasterLevel: 99,
        aux2SendMasterLevel: -5,
        aux2Return: { level: Number.NaN, pan: 7, assignGroup12: true, assignGroup34: 'bad', assignStereoMix: false },
        groupFaders: [2, -1, 0.5, Number.POSITIVE_INFINITY],
        stereoMasterFader: 3.5,
        monitorLevel: -0.2,
        phonesLevel: 0.4,
        phonesAux1Level: 4,
        monitorPlayback2Track: true,
        channels: [
          { inputSource: 'tape-return', gainDb: 120, eqLowDb: -40, eqMidDb: 40, eqHighDb: Number.NaN, aux1Send: 2, aux1PrePost: 'post', pan: -5, fader: 1.5, insertStatus: 'ACTIVE' },
          { inputSource: 'invalid', gainDb: -10, insertStatus: 'ACTIVE' },
          { inputSource: 'line', aux1Send: 0.3, tapeCueLevel: 0.8, monitorPan: 9, insertStatus: 'ACTIVE' },
        ],
      },
    };
    const norm = normalizeMixerBaySessionState(dirty);
    expect(norm.mtr642State.powerOn).toBe(false);
    expect(norm.mtr642State.aux1MasterLevel).toBe(1);
    expect(norm.mtr642State.aux2SendMasterLevel).toBe(0);
    expect(norm.mtr642State.aux2Return.level).toBe(0.75);
    expect(norm.mtr642State.aux2Return.pan).toBe(1);
    expect(norm.mtr642State.aux2Return.assignGroup12).toBe(true);
    expect(norm.mtr642State.aux2Return.assignGroup34).toBe(false);
    expect(norm.mtr642State.aux2Return.assignStereoMix).toBe(false);
    expect(norm.mtr642State.groupFaders).toEqual([1, 0, 0.5, 0.75]);
    expect(norm.mtr642State.stereoMasterFader).toBe(1);
    expect(norm.mtr642State.monitorLevel).toBe(0);
    expect(norm.mtr642State.phonesLevel).toBe(0.4);
    expect(norm.mtr642State.phonesAux1Level).toBe(1);
    expect(norm.mtr642State.monitorPlayback2Track).toBe(true);
    expect(norm.mtr642State.channels).toHaveLength(6);
    expect(norm.mtr642State.channels[0].inputSource).toBe('line'); // CH 1-2 cannot be tape-return
    expect(norm.mtr642State.channels[0].gainDb).toBe(42);
    expect(norm.mtr642State.channels[0].eqLowDb).toBe(-18);
    expect(norm.mtr642State.channels[0].eqMidDb).toBe(18);
    expect(norm.mtr642State.channels[0].eqHighDb).toBe(0);
    expect(norm.mtr642State.channels[0].aux1Send).toBe(1);
    expect(norm.mtr642State.channels[0].aux1PrePost).toBe('post');
    expect(norm.mtr642State.channels[0].pan).toBe(-1);
    expect(norm.mtr642State.channels[0].fader).toBe(1);
    expect(norm.mtr642State.channels[1].inputSource).toBe('line');
    expect(norm.mtr642State.channels[1].gainDb).toBe(0);
    expect(norm.mtr642State.channels[2].inputSource).toBe('tape-return'); // CH 3-6 cannot be 'line'
    expect(norm.mtr642State.channels[2].aux1Send).toBe(0.3);
    expect(norm.mtr642State.channels[2].tapeCueLevel).toBe(0.8);
    expect(norm.mtr642State.channels[2].monitorPan).toBe(1);
    expect(norm.mtr642State.channels.every((c) => c.insertStatus === 'PENDING')).toBe(true);

    // Round-trip JSON
    const roundTrip = normalizeMixerBaySessionState(JSON.parse(JSON.stringify(norm)));
    expect(roundTrip.mtr642State).toEqual(norm.mtr642State);
  });

  it('silencia ruido de generadores MTR durante la cola offline sin afectar otros modelos', () => {
    const baseVel = ARIA_R504_TAPE_CONFIG.nominalSpeedCmPerSec.value / 100;
    const tape = new SparseTapeMedium(85.725, baseVel, SR);
    const transport = makeAriaTransport();
    const kernel = new Tascam244DspKernel(SR, tape, transport, ARIA_R504_HARDWARE_CONFIG);
    const bay = createDefaultMixerBayState('aria-r504');
    kernel.applyAriaR504MixerBayState(bay, true);

    const N = 2048;
    const silent = new Float32Array(N);
    const outL = new Float32Array(N);
    const outR = new Float32Array(N);
    const lineL = new Float32Array(N);
    const lineR = new Float32Array(N);
    const ctx = {
      inputs: [silent, silent, silent, silent, silent, silent],
      outputs: [outL, outR] as [Float32Array, Float32Array],
      lineOut: [lineL, lineR] as [Float32Array, Float32Array],
      blockSize: N,
    };

    // Durante operación normal: MTR preamp noise presente
    kernel.setOfflineTapeReadMuted(false);
    kernel.processBlock(ctx);
    const rmsNormal = Math.sqrt(lineL.reduce((a, v) => a + v * v, 0) / N);
    expect(rmsNormal).toBeGreaterThan(1e-6);

    // Durante cola offline: ruido de generadores MTR silenciado
    kernel.setOfflineTapeReadMuted(true);
    outL.fill(0);
    outR.fill(0);
    lineL.fill(0);
    lineR.fill(0);
    kernel.processBlock(ctx);
    const rmsTail = Math.sqrt(lineL.reduce((a, v) => a + v * v, 0) / N);
    expect(rmsTail).toBe(0);

    // Restaurar modo normal: ruido sigue activo
    kernel.setOfflineTapeReadMuted(false);
    lineL.fill(0);
    kernel.processBlock(ctx);
    const rmsRestored = Math.sqrt(lineL.reduce((a, v) => a + v * v, 0) / N);
    expect(rmsRestored).toBeGreaterThan(1e-6);
    kernel.dispose();

    // Otros modelos no contaminados
    const engine = new AudioEngine();
    expect(engine.selectMachine('tascam-244').ok).toBe(true);
    const mix244 = engine.renderStereoMixdown();
    expect(mix244.metrics.sampleCount).toBeGreaterThanOrEqual(0);
    engine.dispose();
  });
});
