import { describe, expect, it } from 'vitest';
import { EqMtr642, MTR_642_EQ_SPEC } from '../../dsp/equalizers/EqMtr642';
import { BiquadFilter } from '../../dsp/filters/BiquadFilter';
import { PreampAriaR504 } from '../../dsp/preamps/PreampAriaR504';
import { MTR_642_PREAMP_SPEC, PreampMtr642 } from '../../dsp/preamps/PreampMtr642';
import { ARIA_R504_HARDWARE_CONFIG } from '../../machines/ariaR504/AriaR504Config';
import {
  MTR_642_SPEC,
  Mtr642MixerUnit,
  createDefaultMtr642SessionState,
} from '../../machines/mtr642/Mtr642MixerUnit';

function rms(buf: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / Math.max(1, buf.length));
}

function kurtosisExcessAndRaw(buf: Float64Array): { mean: number; std: number; kurtosis: number; crestDb: number } {
  const n = buf.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += buf[i];
  mean /= n;
  let m2 = 0;
  let m4 = 0;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const d = buf[i] - mean;
    const d2 = d * d;
    m2 += d2;
    m4 += d2 * d2;
    const a = Math.abs(buf[i]);
    if (a > peak) peak = a;
  }
  const variance = m2 / n;
  const std = Math.sqrt(variance);
  const kurtosis = variance > 0 ? m4 / n / (variance * variance) : 0;
  const crestDb = std > 0 ? 20 * Math.log10(peak / std) : 0;
  return { mean, std, kurtosis, crestDb };
}

function pearsonCorrelation(a: Float64Array, b: Float64Array): number {
  const n = Math.min(a.length, b.length);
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
  const den = Math.sqrt(denA * denB);
  return den === 0 ? 0 : num / den;
}

function measureToneDb(sampleRate: number, freqHz: number, procFn: (x: number) => number, amp = 0.05): number {
  const nSkip = 1024;
  const nCycles = Math.max(8, Math.round((freqHz * 4096) / sampleRate));
  const nMeas = Math.max(1024, Math.round((nCycles * sampleRate) / freqHz));
  const fExact = (nCycles * sampleRate) / nMeas;
  const w = (2 * Math.PI * fExact) / sampleRate;
  let re = 0;
  let im = 0;
  for (let n = 0; n < nSkip + nMeas; n++) {
    const y = procFn(amp * Math.sin(w * n));
    if (n >= nSkip) {
      const idx = n - nSkip;
      re += y * Math.cos(w * idx);
      im -= y * Math.sin(w * idx);
    }
  }
  const mag = (2 * Math.hypot(re, im)) / nMeas;
  return 20 * Math.log10(Math.max(mag / amp, 1e-15));
}

function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    const wlr = Math.cos(ang);
    const wli = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wr = 1;
      let wi = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wr - im[i + j + half] * wi;
        const vIm = re[i + j + half] * wi + im[i + j + half] * wr;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWr = wr * wlr - wi * wli;
        wi = wr * wli + wi * wlr;
        wr = nextWr;
      }
    }
  }
}

function measureAliasDbc(sampleRate: number, freqHz: number, amp: number, procFn: (x: number) => number): {
  fundDb: number;
  aliasDbc: number;
} {
  const N = 8192;
  const skip = 1024;
  const bin = Math.round((freqHz * N) / sampleRate);
  const fExact = (bin * sampleRate) / N;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const w = (2 * Math.PI * fExact) / sampleRate;
  for (let n = 0; n < N + skip; n++) {
    const y = procFn(amp * Math.sin(w * n));
    if (n >= skip) re[n - skip] = y;
  }

  fftInPlace(re, im);

  const harmBins = new Set<number>();
  for (let h = 3; h <= 21; h += 2) {
    if (h * fExact < sampleRate * 0.5) {
      harmBins.add(h * bin);
    }
  }

  let fundP = 0;
  let aliasP = 0;
  for (let k = 1; k < N / 2; k++) {
    const p = re[k] * re[k] + im[k] * im[k];
    if (k === bin) fundP += p;
    else if (!harmBins.has(k)) aliasP += p;
  }

  return {
    fundDb: 20 * Math.log10(Math.max((Math.sqrt(fundP) * 2) / N / amp, 1e-15)),
    aliasDbc: 10 * Math.log10(Math.max(aliasP, 1e-30) / Math.max(fundP, 1e-30)),
  };
}

function analogHighShelfDb(freqHz: number, f0Hz: number, q: number, gainDb: number): number {
  const aAmp = Math.pow(10, Math.abs(gainDb) / 40);
  const w = freqHz / f0Hz;
  const w2 = w * w;
  const mid2 = (aAmp / (q * q)) * w2;
  const numRe = 1 - aAmp * w2;
  const denRe = aAmp - w2;
  const magDb = 10 * Math.log10((aAmp * aAmp * (numRe * numRe + mid2)) / (denRe * denRe + mid2));
  return gainDb >= 0 ? magDb : -magDb;
}

describe('MTR 6-4-2 — Correcciones selectivas de fidelidad DSP (D1, D2, D3, D4, D6)', () => {
  it('D1: suaviza cambios de ganancia 0 → +12 dB y +12 → 0 dB en tiempo real, y mantiene modo immediate determinista', () => {
    const sr = 48000;
    const pre = new PreampMtr642(0, false, 0, sr);
    for (let i = 0; i < 64; i++) pre.processSample(0.05, false);
    const yBefore = pre.processSample(0.05, false);

    // Realtime step 0 -> +12 dB
    pre.setGainDb(12, false);
    expect(pre.getGainDb()).toBe(12); // Visual control updates immediately
    const yFirst = pre.processSample(0.05, false);
    const firstJumpDb = 20 * Math.log10(Math.abs(yFirst / yBefore));
    expect(firstJumpDb).toBeLessThan(0.25);

    let maxStepDb = firstJumpDb;
    let prev = yFirst;
    for (let i = 1; i < 2048; i++) {
      const y = pre.processSample(0.05, false);
      maxStepDb = Math.max(maxStepDb, Math.abs(20 * Math.log10(Math.abs(y / prev))));
      prev = y;
    }
    expect(maxStepDb).toBeLessThan(0.25);
    // Settled near +12 dB (0.05 * 10^(12/20) = 0.19905, soft-clipped slightly around knee=1.35)
    expect(prev).toBeGreaterThan(0.19);
    expect(prev).toBeLessThan(0.205);

    // Downward step +12 -> 0 dB
    pre.setGainDb(0, false);
    let maxDownJumpDb = 0;
    for (let i = 0; i < 2048; i++) {
      const y = pre.processSample(0.05, false);
      maxDownJumpDb = Math.max(maxDownJumpDb, Math.abs(20 * Math.log10(Math.abs(y / prev))));
      prev = y;
    }
    expect(maxDownJumpDb).toBeLessThan(0.25);
    expect(Math.abs(prev - 0.05)).toBeLessThan(0.002);

    // Rapid automation reversal (no NaN, no overshoot spikes)
    for (let i = 0; i < 600; i++) {
      pre.setGainDb(i % 20 < 10 ? 24 : 0, false);
      const y = pre.processSample(0.02, false);
      expect(Number.isFinite(y)).toBe(true);
      expect(Math.abs(y)).toBeLessThan(0.4);
    }

    // immediate = true snaps immediately for deterministic offline parity
    const preImm = new PreampMtr642(0, false, 0, sr);
    preImm.setGainDb(12, true);
    let yImm = 0;
    for (let i = 0; i < 64; i++) yImm = preImm.processSample(0.05, false);
    expect(yImm).toBeGreaterThan(0.19);
    expect(yImm).toBeLessThan(0.205);

    // Sample-rate scaling consistency (44.1 kHz vs 48 kHz)
    const pre44 = new PreampMtr642(0, false, 0, 44100);
    for (let i = 0; i < 64; i++) pre44.processSample(0.05, false);
    pre44.setGainDb(12, false);
    const y44First = pre44.processSample(0.05, false);
    expect(20 * Math.log10(y44First / 0.05)).toBeLessThan(0.25);
  });

  it('D2: calibra approxNoiseFloorRms como RMS gaussiano determinista independiente en los 6 canales sin re-sincronización tras reset()', () => {
    const N = 65536;
    const targetRms = MTR_642_PREAMP_SPEC.approxNoiseFloorRms.value;
    expect(targetRms).toBe(0.000032);

    const runSet = () => {
      const chBufs: Float64Array[] = [];
      for (let ch = 0; ch < 6; ch++) {
        const pre = new PreampMtr642(0, false, ch, 48000);
        const buf = new Float64Array(N);
        for (let n = 0; n < N; n++) buf[n] = pre.processSample(0, true);
        chBufs.push(buf);
      }
      return chBufs;
    };

    const run1 = runSet();
    const run2 = runSet();

    // Reproducibility
    for (let ch = 0; ch < 6; ch++) {
      expect(run1[ch][0]).toBe(run2[ch][0]);
      expect(run1[ch][12345]).toBe(run2[ch][12345]);
      const st = kurtosisExcessAndRaw(run1[ch]);
      // OS4 attenuates only near Nyquist (~21.5..24 kHz), leaving broadband noise RMS within ~0.6 dB of 0.000032
      const errDb = Math.abs(20 * Math.log10(st.std / targetRms));
      expect(errDb).toBeLessThan(0.75);
      expect(Math.abs(st.mean)).toBeLessThan(targetRms * 0.05);
      expect(st.kurtosis).toBeGreaterThan(2.75);
      expect(st.kurtosis).toBeLessThan(3.25);
      expect(st.crestDb).toBeLessThanOrEqual(14.5);
    }

    // All 15 channel pairs uncorrelated
    for (let i = 0; i < 6; i++) {
      for (let j = i + 1; j < 6; j++) {
        expect(Math.abs(pearsonCorrelation(run1[i], run1[j]))).toBeLessThan(0.02);
      }
    }

    // reset() does NOT rewind or re-synchronize PRNG across channels
    const preA = new PreampMtr642(0, false, 0, 48000);
    const before = new Float64Array(2048);
    for (let n = 0; n < before.length; n++) before[n] = preA.processSample(0, true);
    preA.reset();
    const after = new Float64Array(2048);
    for (let n = 0; n < after.length; n++) after[n] = preA.processSample(0, true);
    expect(Math.abs(pearsonCorrelation(before, after))).toBeLessThan(0.08);
    expect(after[0]).not.toBe(before[0]);
  });

  it('D3: mitiga drásticamente aliasing de tanh a 44.1 y 48 kHz preservando respuesta lineal nominal y knee=1.35', () => {
    expect(MTR_642_PREAMP_SPEC.approxSaturationKnee.value).toBe(1.35);

    for (const sr of [44100, 48000]) {
      const pre = new PreampMtr642(0, false, 0, sr);
      // Nominal linear response at 1 kHz, 10 kHz, 15 kHz (<= 0 VU)
      const g1k = measureToneDb(sr, 1000, (x) => pre.processSample(x, false), 0.05);
      pre.reset();
      const g10k = measureToneDb(sr, 10000, (x) => pre.processSample(x, false), 0.05);
      pre.reset();
      const g15k = measureToneDb(sr, 15000, (x) => pre.processSample(x, false), 0.05);
      expect(Math.abs(g1k)).toBeLessThan(0.02);
      expect(Math.abs(g10k)).toBeLessThan(0.02);
      expect(Math.abs(g15k)).toBeLessThan(0.02);

      // Strong alias suppression at 10 kHz / 15 kHz overdrive
      pre.reset();
      const a10_1 = measureAliasDbc(sr, 10000, 1.0, (x) => pre.processSample(x, false));
      pre.reset();
      const a10_2 = measureAliasDbc(sr, 10000, 2.0, (x) => pre.processSample(x, false));
      pre.reset();
      const a15_1 = measureAliasDbc(sr, 15000, 1.0, (x) => pre.processSample(x, false));
      pre.reset();
      const a15_2 = measureAliasDbc(sr, 15000, 2.0, (x) => pre.processSample(x, false));

      // Baseline raw tanh was -27.9 dBc (amp=1) and -18.4 dBc (amp=2)
      expect(a10_1.aliasDbc).toBeLessThan(-95);
      expect(a10_2.aliasDbc).toBeLessThan(-90);
      expect(a15_1.aliasDbc).toBeLessThan(-90);
      expect(a15_2.aliasDbc).toBeLessThan(-75);
      // Saturation character preserved (fundamental compression matches tanh knee=1.35)
      expect(Math.abs(a10_1.fundDb - -1.072)).toBeLessThan(0.05);
      expect(Math.abs(a10_2.fundDb - -3.367)).toBeLessThan(0.05);
    }
  });

  it('D4: descrampa HIGH 12 kHz a 44.1/48/96 kHz con simetría ±18 dB sin modificar LOW 80 Hz ni MID 2 kHz', () => {
    expect(MTR_642_EQ_SPEC.lowFreqHz.value).toBe(80);
    expect(MTR_642_EQ_SPEC.midFreqHz.value).toBe(2000);
    expect(MTR_642_EQ_SPEC.highFreqHz.value).toBe(12000);
    expect(MTR_642_EQ_SPEC.gainRangeDb.value).toBe(18);
    expect(MTR_642_EQ_SPEC.approxShelfQ.value).toBe(0.65);

    for (const sr of [44100, 48000, 96000]) {
      const eqBoost = new EqMtr642(sr);
      eqBoost.setBands(0, 0, 18, true);
      const eqCut = new EqMtr642(sr);
      eqCut.setBands(0, 0, -18, true);

      for (const f of [2000, 6000, 10000, 12000, 16000, 20000]) {
        const expected = analogHighShelfDb(f, 12000, 0.65, 18);
        eqBoost.reset();
        const measBoost = measureToneDb(sr, f, (x) => eqBoost.processSample(x), 0.05);
        eqCut.reset();
        const measCut = measureToneDb(sr, f, (x) => eqCut.processSample(x), 0.05);
        expect(Math.abs(measBoost - expected)).toBeLessThan(0.2);
        expect(Math.abs(measBoost + measCut)).toBeLessThan(0.05);
      }

      // Confirm LOW 80 Hz and MID 2 kHz are bit-identical to unmodified BiquadFilter
      const eqLowMid = new EqMtr642(sr);
      eqLowMid.setBands(12, -9, 0, true);
      const refLow = new BiquadFilter(sr);
      const refMid = new BiquadFilter(sr);
      refLow.setParameters('lowshelf', 80, 0.65, 12, true);
      refMid.setParameters('peaking', 2000, 0.65, -9, true);
      for (let i = 0; i < 256; i++) {
        const x = 0.2 * Math.sin(0.11 * i) + 0.1 * Math.cos(0.37 * i);
        expect(eqLowMid.processSample(x)).toBe(refMid.processSample(refLow.processSample(x)));
      }
    }

    // Smooth live HIGH transition & long-run stability
    const eqLive = new EqMtr642(48000);
    eqLive.setBands(0, 0, 18, true);
    let prev = 0;
    for (let i = 0; i < 256; i++) prev = eqLive.processSample(0.05 * Math.sin((2 * Math.PI * 10000 * i) / 48000));
    eqLive.setBands(0, 0, -18, false);
    let peakOut = 0;
    for (let i = 0; i < 20000; i++) {
      const y = eqLive.processSample(0.05 * Math.sin((2 * Math.PI * 10000 * (i + 256)) / 48000));
      expect(Number.isFinite(y)).toBe(true);
      peakOut = Math.max(peakOut, Math.abs(y));
      prev = y;
    }
    expect(peakOut).toBeLessThan(1.0);
    expect(Number.isFinite(prev)).toBe(true);
  });

  it('D6: satura correctamente NaN, +Infinity y -Infinity en setters y protege processSample contra envenenamiento', () => {
    const pre = new PreampMtr642(0, false, 0, 48000);
    pre.setGainDb(NaN, true);
    expect(pre.getGainDb()).toBe(0);
    pre.setGainDb(Infinity, true);
    expect(pre.getGainDb()).toBe(MTR_642_PREAMP_SPEC.approxMaxGainDb.value);
    pre.setGainDb(-Infinity, true);
    expect(pre.getGainDb()).toBe(0);
    pre.setGainDb(999, true);
    expect(pre.getGainDb()).toBe(42);
    pre.setGainDb(-50, true);
    expect(pre.getGainDb()).toBe(0);

    expect(pre.processSample(NaN, false)).toBe(0);
    expect(pre.processSample(Infinity, false)).toBe(0);
    expect(pre.processSample(-Infinity, false)).toBe(0);
    expect(Number.isFinite(pre.processSample(0.1, false))).toBe(true);

    const eq = new EqMtr642(48000);
    eq.setBands(NaN, Infinity, -Infinity, true);
    expect(eq.getBands()).toEqual({ lowDb: 0, midDb: 18, highDb: -18 });
    eq.setBands(Infinity, -Infinity, NaN, true);
    expect(eq.getBands()).toEqual({ lowDb: 18, midDb: -18, highDb: 0 });

    // Non-finite input must never poison biquad delay lines
    eq.setBands(12, 12, 12, true);
    expect(eq.processSample(0.1)).not.toBe(0);
    expect(eq.processSample(NaN)).toBe(0);
    expect(eq.processSample(Infinity)).toBe(0);
    expect(eq.processSample(-Infinity)).toBe(0);
    for (let i = 0; i < 16; i++) {
      expect(Number.isFinite(eq.processSample(0.05))).toBe(true);
    }
  });

  it('Preserva paridad RT/offline (immediate=true), separación R504/inserts PENDING y D5 (AUX 1 <-> tape cue) sin cambios', () => {
    const st = createDefaultMtr642SessionState();
    st.channels[0].gainDb = 18;
    st.channels[0].eqHighDb = 12;
    st.channels[2].tapeCueEnabled = true;
    st.channels[2].tapeCueLevel = 0.65;
    st.channels[2].aux1Send = 0.75;

    const unitA = new Mtr642MixerUnit({ sampleRate: 48000, initialState: st });
    const unitB = new Mtr642MixerUnit({ sampleRate: 48000, initialState: st });
    const maxDiff = { stereoL: 0, aux1: 0 };
    for (let n = 0; n < 1024; n++) {
      const inp = {
        channelInputs: [0.05 * Math.sin(0.05 * n), 0.03 * Math.cos(0.09 * n), 0, 0, 0, 0] as const,
        tapeReturns: [0.08 * Math.sin(0.04 * n), 0, 0, 0] as const,
        aux2ReturnIn: 0,
        twoTrackInL: 0,
        twoTrackInR: 0,
      };
      const a = unitA.processSample(inp, true);
      const b = unitB.processSample(inp, true);
      maxDiff.stereoL = Math.max(maxDiff.stereoL, Math.abs(a.stereoOutL - b.stereoOutL));
      maxDiff.aux1 = Math.max(maxDiff.aux1, Math.abs(a.aux1Out - b.aux1Out));
    }
    expect(maxDiff.stereoL).toBe(0);
    expect(maxDiff.aux1).toBe(0);

    // D5 intact: tapeCueEnabled=true + tapeCueLevel + aux1Send on CH 3 feeds aux1Out
    const d5Out = unitA.processSample(
      {
        channelInputs: [0, 0, 0, 0, 0, 0],
        tapeReturns: [0.2, 0, 0, 0],
        aux2ReturnIn: 0,
        twoTrackInL: 0,
        twoTrackInR: 0,
      },
      false
    );
    expect(Math.abs(d5Out.aux1Out)).toBeGreaterThan(0.05);

    // Pending inserts remain strictly PENDING
    expect(MTR_642_SPEC.insertsStatus.certainty).toBe('PENDING');
    expect(unitA.getState().channels.every((c) => c.insertStatus === 'PENDING')).toBe(true);

    // Aria R504 Preamp remains completely independent and untouched
    const r504Pre = new PreampAriaR504(48000, ARIA_R504_HARDWARE_CONFIG.preamp, 0);
    expect(r504Pre.modelId).not.toBe(MTR_642_PREAMP_SPEC.modelId);
    expect(Number.isFinite(r504Pre.processSample(0.1, true))).toBe(true);

    unitA.dispose();
    unitB.dispose();
  });
});
