import { scaleExpAlphaFrom48k } from '../../audio/AudioStandard';
import { BiquadFilter } from '../filters/BiquadFilter';
import { NOMINAL_0VU_INTERNAL } from '../preamps/TascamPreamp';
import type { StereoSamplePair } from './ProcessorRegistry';

function softClip(x: number, knee = 1.0): number {
  const ax = Math.abs(x);
  if (ax < 1e-12) return 0;
  return Math.tanh(x * knee) / Math.tanh(knee);
}

function diodeAsymClip(x: number, posDrive: number, negDrive: number): number {
  return x >= 0 ? Math.tanh(x * posDrive) : Math.tanh(x * negDrive);
}

class StereoDcBlocker {
  private readonly pole: number;
  private x1L = 0;
  private y1L = 0;
  private x1R = 0;
  private y1R = 0;

  constructor(sampleRate: number, cutoffHz = 8) {
    this.pole = Math.exp((-2 * Math.PI * cutoffHz) / Math.max(1000, sampleRate));
  }

  public reset(): void {
    this.x1L = 0;
    this.y1L = 0;
    this.x1R = 0;
    this.y1R = 0;
  }

  public processL(x: number): number {
    const y = x - this.x1L + this.pole * this.y1L;
    this.x1L = x;
    this.y1L = y;
    return y;
  }

  public processR(x: number): number {
    const y = x - this.x1R + this.pole * this.y1R;
    this.x1R = x;
    this.y1R = y;
    return y;
  }
}

export type PorCoCatMode = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
/** @deprecated Alias kept for backward compatibility with prior 6-mode DIY API. */
export type PorCoCatDiodeMode = PorCoCatMode;
export type PorCoCatCapMode = 0 | 1 | 2;
export type PorCoCatOpAmpMode = 0 | 1 | 2;

export interface PorCoCatConfig {
  /**
   * 0 = OG V1 (1979–83) — ProCo official, ascending Tone
   * 1 = White Face V3 (1984–86) — ProCo official, reverse Filter
   * 2 = Turbo RAT (1989) — ProCo official, LED clipping
   * 3 = BRAT (1997) — ProCo official, input buffer + hybrid soft/hard clipping
   * 4 = Dirty RAT (2004) — ProCo official, germanium clipping
   * 5 = Ibanez L.A. Metal (1986) — Third-party LM7, buffer + op-amp rail clip (no diodes)
   * 6 = Landgraff Mo'D (1999–2000) — Third-party boutique RAT mod
   * 7 = Caroline Wave Cannon V1 (2010) — Third-party Philippe Herndon mod
   * 8 = JHS Mode — Third-party All American / PackRat mod
   */
  version: number;
  /** Optional internal override: 0=Tight (10nF), 1=Stock (22nF), 2=Fat (100nF) */
  capMod?: number;
  /** Optional internal override: 0=LM308 (30pF), 1=LM308 (100pF), 2=OP07 (Rápido) */
  opAmp?: number;
  /** Optional internal override: Ruetz mod 47Ω -> 1kΩ sweep (0..1) */
  ruetz?: number;
  /** Mode-aware passive Filter/Tone control (0..1). Mode 0 (OG V1) is ascending Tone; modes 1–8 are reverse Filter. */
  filter: number;
  /** Immediate coefficient & mode snap (no crossfade envelope). */
  immediate?: boolean;
}

/**
 * First-order bilinear / TPT (zero-delay-feedback) passive RC low-pass filter.
 * Produces an exact -6 dB/oct slope without 2nd-order resonance, unconditional stability
 * at all sample rates, and click-free coefficient smoothing. Zero heap allocations.
 */
class OnePoleRcLowpass {
  private g = 1;
  private targetG = 1;
  private s = 0;
  private settled = true;
  private readonly sampleRate: number;
  private readonly smoothAlpha: number;

  constructor(sampleRate: number) {
    this.sampleRate = Math.max(4000, sampleRate);
    this.smoothAlpha = scaleExpAlphaFrom48k(0.015, this.sampleRate);
  }

  public setCutoffHz(freqHz: number, immediate = false): void {
    const nyquistSafe = this.sampleRate * 0.48;
    const f = Math.max(10, Math.min(nyquistSafe, Number.isFinite(freqHz) ? freqHz : 1000));
    const wa = Math.tan((Math.PI * f) / this.sampleRate);
    const nextG = wa / (1 + wa);
    this.targetG = nextG;
    if (immediate) {
      this.g = nextG;
      this.settled = true;
    } else {
      this.settled = Math.abs(this.targetG - this.g) < 1e-12;
    }
  }

  public reset(): void {
    this.s = 0;
  }

  public processSample(x: number): number {
    if (!this.settled) {
      const dg = this.targetG - this.g;
      if (Math.abs(dg) < 1e-12) {
        this.g = this.targetG;
        this.settled = true;
      } else {
        this.g += dg * this.smoothAlpha;
      }
    }
    const v = this.g * (x - this.s);
    const y = v + this.s;
    this.s = y + v;
    return y;
  }
}

/**
 * First-order bilinear / TPT passive RC high-pass filter branch for the op-amp
 * non-inverting feedback leg admittance: Y(s) = (1/R) * (sRC / (1 + sRC)).
 * State variable depends only on R and C, so sweeping R_dist produces zero clicks.
 */
class OnePoleRcHighpass {
  private hLp = 0;
  private s = 0;
  private readonly sampleRate: number;

  constructor(sampleRate: number) {
    this.sampleRate = Math.max(4000, sampleRate);
  }

  public setCutoffHz(freqHz: number): void {
    const nyquistSafe = this.sampleRate * 0.48;
    const f = Math.max(1, Math.min(nyquistSafe, Number.isFinite(freqHz) ? freqHz : 100));
    const wa = Math.tan((Math.PI * f) / this.sampleRate);
    this.hLp = wa / (1 + wa);
  }

  public reset(): void {
    this.s = 0;
  }

  public processSample(x: number): number {
    const v = this.hLp * (x - this.s);
    const lp = v + this.s;
    this.s = lp + v;
    return x - lp;
  }
}

/**
 * Private 12th-order (6-biquad) minimum-phase Chebyshev Type II anti-imaging/anti-aliasing
 * low-pass filter operating at the 4x oversampled rate.
 * - Passband: monotonically flat (0.00 dB ripple) up to ~18–20 kHz at 48 kHz (~18 kHz at 44.1 kHz).
 * - Stopband: >= 56 dB rejection across the audible-folding image band (>= 0.505 * session SR).
 * - Latency: zero algorithmic framing delay, strictly internal to ProCoRatDsp, zero RT allocations.
 */
class AntiAliasCheby2 {
  private readonly b0 = new Float64Array(6);
  private readonly b1 = new Float64Array(6);
  private readonly b2 = new Float64Array(6);
  private readonly a1 = new Float64Array(6);
  private readonly a2 = new Float64Array(6);
  private readonly z1L = new Float64Array(6);
  private readonly z2L = new Float64Array(6);
  private readonly z1R = new Float64Array(6);
  private readonly z2R = new Float64Array(6);

  constructor(sessionSampleRate: number, osFactor = 4) {
    const osRate = Math.max(4000, sessionSampleRate) * osFactor;
    const order = 12;
    const pairs = 6;
    const stopAttenDb = 56;
    // Set stopband edge slightly past session Nyquist so audible foldback (< ~21.6 kHz @ 48k)
    // lands squarely in the >=56 dB equiripple stopband while keeping 18–20 kHz flat.
    const stopFreqHz = Math.min(osRate * 0.45, Math.max(2000, sessionSampleRate * 0.505));

    const eps = 1 / Math.sqrt(Math.pow(10, stopAttenDb / 10) - 1);
    const alpha = Math.asinh(1 / eps) / order;
    const wa = 2 * osRate * Math.tan((Math.PI * stopFreqHz) / osRate);
    const K = 2 * osRate;

    for (let k = 0; k < pairs; k++) {
      const theta = ((2 * (k + 1) - 1) * Math.PI) / (2 * order);
      const spRe = -Math.sinh(alpha) * Math.sin(theta);
      const spIm = Math.cosh(alpha) * Math.cos(theta);
      const spMag2 = spRe * spRe + spIm * spIm;
      const pRe = (wa * spRe) / spMag2;
      const pIm = (-wa * spIm) / spMag2;
      const wz = wa / Math.cos(theta);

      const pMag2 = pRe * pRe + pIm * pIm;
      const a0 = K * K - 2 * K * pRe + pMag2;
      const a1 = (2 * (pMag2 - K * K)) / a0;
      const a2 = (K * K + 2 * K * pRe + pMag2) / a0;

      const b0r = K * K + wz * wz;
      const b1r = 2 * (wz * wz - K * K);
      const b2r = b0r;
      const dcNum = b0r + b1r + b2r;
      const dcDen = a0 * (1 + a1 + a2);
      const gain = dcDen / dcNum;

      this.b0[k] = (b0r * gain) / a0;
      this.b1[k] = (b1r * gain) / a0;
      this.b2[k] = (b2r * gain) / a0;
      this.a1[k] = a1;
      this.a2[k] = a2;
    }
  }

  public reset(): void {
    this.z1L.fill(0);
    this.z2L.fill(0);
    this.z1R.fill(0);
    this.z2R.fill(0);
  }

  public processL(x: number): number {
    let s = x;
    const b0 = this.b0;
    const b1 = this.b1;
    const b2 = this.b2;
    const a1 = this.a1;
    const a2 = this.a2;
    const z1 = this.z1L;
    const z2 = this.z2L;
    for (let k = 0; k < 6; k++) {
      const y = b0[k] * s + z1[k];
      z1[k] = b1[k] * s - a1[k] * y + z2[k];
      z2[k] = b2[k] * s - a2[k] * y;
      s = y;
    }
    return s;
  }

  public processR(x: number): number {
    let s = x;
    const b0 = this.b0;
    const b1 = this.b1;
    const b2 = this.b2;
    const a1 = this.a1;
    const a2 = this.a2;
    const z1 = this.z1R;
    const z2 = this.z2R;
    for (let k = 0; k < 6; k++) {
      const y = b0[k] * s + z1[k];
      z1[k] = b1[k] * s - a1[k] * y + z2[k];
      z2[k] = b2[k] * s - a2[k] * y;
      s = y;
    }
    return s;
  }
}

/**
 * Physical A100k logarithmic audio-taper law (Bourns/Alpha ~12% resistance at 50% rotation).
 * Maps normalized knob position [0..1] continuously to resistance [0..rMaxOhm].
 */
const A100K_TAPER_MID = 0.12;
const A100K_TAPER_BASE = Math.pow(1 / A100K_TAPER_MID - 1, 2); // ~53.778
const A100K_TAPER_DENOM = A100K_TAPER_BASE - 1;

function mapAudioPotA100k(norm: number, rMaxOhm: number): number {
  const x = Math.max(0, Math.min(1, Number.isFinite(norm) ? norm : 0));
  const taper = (Math.pow(A100K_TAPER_BASE, x) - 1) / A100K_TAPER_DENOM;
  return taper * rMaxOhm;
}

/**
 * Shared input voltage calibration mapping C.A.S.E. internal level to approximate
 * guitar-pickup signal voltage feeding the non-inverting gain leg (1 + R_dist / Z_leg(s))
 * before the ~0.65V silicon / ~1.68V LED / ~0.34V germanium clipping thresholds.
 * Identical across all modes (no per-mode normalizers or hidden level matching).
 */
const RAT_INPUT_VOLT_SCALE = 0.30;
/**
 * Shared post-clipping voltage-to-C.A.S.E.-internal calibration factor (identical across all 9 modes).
 * Maps Si 1N914 (~0.65V Vf) clipped steady-state RMS to ~0.088 internal units at levelDb=0
 * so Turbo (+8.2 dB LED headroom) and L.A. Metal stay comfortably below digital 1.0 even at +6 dB.
 */
const RAT_POST_CLIP_TO_INTERNAL = 0.145;

/**
 * Single source of truth for Filter/Tone control orientation per mode.
 * Evidence status (see docs/CASE_PORCO_CAT_JHS_PACKRAT_FIDELITY_GAP_AUDIT.md):
 * - M0 OG V1: CW brighter (VERIFIED consensus)
 * - M1 White Face V3, M2 Turbo V5, M4 Dirty V7, M5 LA Metal: CCW brighter (VERIFIED consensus)
 * - M3 BRAT V6, M6 Landgraff MO'D, M7 Wave Cannon V1: CW brighter (provisional Bonedo — NOT_VERIFIED_EXTERNALLY)
 * - M8 JHS Mode: CCW brighter (Bonedo — APPROXIMATION)
 */
export const PROCO_RAT_FILTER_ASCENDING_BY_MODE: readonly boolean[] = Object.freeze([
  true,  // 0: OG V1 (CW brighter)
  false, // 1: White Face V3 (CCW brighter)
  false, // 2: Turbo V5 (CCW brighter)
  true,  // 3: BRAT V6 (CW brighter — provisional Bonedo, NOT_VERIFIED_EXTERNALLY)
  false, // 4: Dirty V7 (CCW brighter)
  false, // 5: Ibanez L.A. Metal (CCW brighter)
  true,  // 6: Landgraff MO'D (CW brighter — provisional Bonedo, NOT_VERIFIED_EXTERNALLY)
  true,  // 7: Caroline Wave Cannon V1 (CW brighter — provisional Bonedo, NOT_VERIFIED_EXTERNALLY)
  false, // 8: JHS Mode (CCW brighter — Bonedo)
]);

interface PorCoCatModeSpec {
  readonly id: PorCoCatMode;
  readonly bufferedInput: boolean;
  readonly inputCapHpHz: number;
  readonly bodyFreqHz: number;
  readonly bodyQ: number;
  readonly bodyGainDb: number;
  /** True when the mode uses the dual-leg RC non-inverting op-amp feedback network (1 + R_dist/Z_leg(s)). */
  readonly hasDualRcFeedback: boolean;
  readonly rPotMaxOhm: number;
  readonly leg1R: number;
  readonly leg1C: number;
  readonly leg2R: number;
  readonly leg2C: number;
  /** Optional static voicing shelf used ONLY when hasDualRcFeedback is false (non-RAT feedback topologies). */
  readonly altFeedbackShelfHz: number;
  readonly altFeedbackShelfGainDb: number;
  /** Relative gain scale applied only for non-identical circuit topologies (1.0 for OG/WF/Turbo/Dirty). */
  readonly driveScale: number;
  /** Op-amp slew rate in normalized V/s at 4x oversampled rate. */
  readonly slewPerSec: number;
  /**
   * 2N5458 JFET source-follower square-law asymmetry coefficient (produces even-order H2).
   * 0 disables JFET modeling for circuits without that stage.
   */
  readonly hasJfetStage: boolean;
  readonly jfetK2: number;
  /** true = ascending Tone clockwise; false = reverse Filter clockwise. */
  readonly filterAscending: boolean;
  readonly filterTaperExp: number;
  readonly filterFixedR: number;
  readonly filterPotR: number;
  readonly filterCapF: number;
  /** Gentle 1st-order passive input loading cutoff (Hz), 0 when bufferedInput is true. */
  readonly passiveDampHz: number;
}

/**
 * Per-mode internal circuit parameters derived from documented topology differences.
 * - M0 OG V1 & M1 White Face V3 share IDENTICAL electrical parameters (no invented micro-differences);
 *   only filterAscending & filterTaperExp differ.
 * - M2 Turbo V5 shares the RAT RC core with symmetric Red LEDs (~1.68V Vf, natural +8.2 dB over Si).
 * - M4 Dirty V7 shares the RAT RC core with symmetric Germanium diodes (~0.34V Vf, natural -5.6 dB vs Si).
 * - M3 BRAT V6 models active buffer + dual soft/hard clipping + natural lower output level (Bonedo).
 * - M5 L.A. Metal (LM7) has NO clipping diodes in the main stage (op-amp rail + asymmetric JFET output).
 * - M6 Landgraff MO'D, M7 Wave Cannon V1, and M8 JHS Mode are transparent behavioral approximations
 *   without claiming unverified proprietary schematics.
 */
const PORCO_CAT_MODE_SPECS: readonly PorCoCatModeSpec[] = Object.freeze([
  // 0: OG V1 (1979–1983) — LM308 + 30pF, A100k + 47Ω/2.2µF + 560Ω/4.7µF, Si 1N914, RC 1.5k+100k+3.3nF CW, 2N5458
  Object.freeze({
    id: 0,
    bufferedInput: false,
    inputCapHpHz: 68,
    bodyFreqHz: 850,
    bodyQ: 0.72,
    bodyGainDb: 0,
    hasDualRcFeedback: true,
    rPotMaxOhm: 100000,
    leg1R: 47,
    leg1C: 2.2e-6,
    leg2R: 560,
    leg2C: 4.7e-6,
    altFeedbackShelfHz: 1240,
    altFeedbackShelfGainDb: 0,
    driveScale: 1.0,
    slewPerSec: 180000,
    hasJfetStage: true,
    jfetK2: 0.032,
    filterAscending: PROCO_RAT_FILTER_ASCENDING_BY_MODE[0],
    filterTaperExp: 2.0,
    filterFixedR: 1500,
    filterPotR: 100000,
    filterCapF: 3.3e-9,
    passiveDampHz: 18000,
  }),
  // 1: White Face V3 (1984–1986) — electrically identical to OG V1; reversed Filter pot & taper
  Object.freeze({
    id: 1,
    bufferedInput: false,
    inputCapHpHz: 68,
    bodyFreqHz: 850,
    bodyQ: 0.72,
    bodyGainDb: 0,
    hasDualRcFeedback: true,
    rPotMaxOhm: 100000,
    leg1R: 47,
    leg1C: 2.2e-6,
    leg2R: 560,
    leg2C: 4.7e-6,
    altFeedbackShelfHz: 1240,
    altFeedbackShelfGainDb: 0,
    driveScale: 1.0,
    slewPerSec: 180000,
    hasJfetStage: true,
    jfetK2: 0.032,
    filterAscending: PROCO_RAT_FILTER_ASCENDING_BY_MODE[1],
    filterTaperExp: 2.2,
    filterFixedR: 1500,
    filterPotR: 100000,
    filterCapF: 3.3e-9,
    passiveDampHz: 18000,
  }),
  // 2: Turbo RAT (1989) — RAT core with symmetric Red LEDs (~1.68V Vf, natural +8.2 dB headroom/output)
  Object.freeze({
    id: 2,
    bufferedInput: false,
    inputCapHpHz: 68,
    bodyFreqHz: 850,
    bodyQ: 0.72,
    bodyGainDb: 0,
    hasDualRcFeedback: true,
    rPotMaxOhm: 100000,
    leg1R: 47,
    leg1C: 2.2e-6,
    leg2R: 560,
    leg2C: 4.7e-6,
    altFeedbackShelfHz: 1240,
    altFeedbackShelfGainDb: 0,
    driveScale: 1.0,
    slewPerSec: 180000,
    hasJfetStage: true,
    jfetK2: 0.028,
    filterAscending: PROCO_RAT_FILTER_ASCENDING_BY_MODE[2],
    filterTaperExp: 2.2,
    filterFixedR: 1500,
    filterPotR: 100000,
    filterCapF: 3.3e-9,
    passiveDampHz: 18000,
  }),
  // 3: BRAT (1997) — active input buffer + soft feedback clip + hard Si clip + lower output level (Bonedo)
  // Filter orientation CW provisional per Bonedo (NOT_VERIFIED_EXTERNALLY)
  Object.freeze({
    id: 3,
    bufferedInput: true,
    inputCapHpHz: 92,
    bodyFreqHz: 1060,
    bodyQ: 0.84,
    bodyGainDb: 1.6,
    hasDualRcFeedback: true,
    rPotMaxOhm: 100000,
    leg1R: 68,
    leg1C: 1.5e-6,
    leg2R: 680,
    leg2C: 3.3e-6,
    altFeedbackShelfHz: 1100,
    altFeedbackShelfGainDb: 0,
    driveScale: 0.92,
    slewPerSec: 240000,
    hasJfetStage: true,
    jfetK2: 0.018,
    filterAscending: PROCO_RAT_FILTER_ASCENDING_BY_MODE[3],
    filterTaperExp: 1.95,
    filterFixedR: 1500,
    filterPotR: 100000,
    filterCapF: 2.9e-9,
    passiveDampHz: 0,
  }),
  // 4: Dirty RAT / You Dirty RAT (2004) — symmetric Germanium (~0.34V Vf, early clip, natural -5.6 dB vs Si)
  Object.freeze({
    id: 4,
    bufferedInput: false,
    inputCapHpHz: 56,
    bodyFreqHz: 460,
    bodyQ: 0.7,
    bodyGainDb: 1.0,
    hasDualRcFeedback: true,
    rPotMaxOhm: 100000,
    leg1R: 47,
    leg1C: 2.2e-6,
    leg2R: 560,
    leg2C: 4.7e-6,
    altFeedbackShelfHz: 1160,
    altFeedbackShelfGainDb: 0,
    driveScale: 1.0,
    slewPerSec: 160000,
    hasJfetStage: true,
    jfetK2: 0.036,
    filterAscending: PROCO_RAT_FILTER_ASCENDING_BY_MODE[4],
    filterTaperExp: 2.3,
    filterFixedR: 1500,
    filterPotR: 100000,
    filterCapF: 3.9e-9,
    passiveDampHz: 15500,
  }),
  // 5: Ibanez L.A. Metal / LM7 (1986) — buffered input, distinct non-RAT feedback voicing,
  // fast op-amp, NO clipping diodes in main stage (op-amp rail + asymmetric JFET output)
  Object.freeze({
    id: 5,
    bufferedInput: true,
    inputCapHpHz: 110,
    bodyFreqHz: 1750,
    bodyQ: 0.9,
    bodyGainDb: 2.8,
    hasDualRcFeedback: false,
    rPotMaxOhm: 100000,
    leg1R: 47,
    leg1C: 2.2e-6,
    leg2R: 560,
    leg2C: 4.7e-6,
    altFeedbackShelfHz: 1550,
    altFeedbackShelfGainDb: 6.5,
    driveScale: 1.0,
    slewPerSec: 1200000,
    hasJfetStage: true,
    jfetK2: 0.068,
    filterAscending: PROCO_RAT_FILTER_ASCENDING_BY_MODE[5],
    filterTaperExp: 1.85,
    filterFixedR: 1500,
    filterPotR: 100000,
    filterCapF: 2.4e-9,
    passiveDampHz: 0,
  }),
  // 6: Landgraff Mo'D (1999–2000) — APPROXIMATION / NOT_VERIFIED_EXTERNALLY (open asymmetric clipping)
  // Filter orientation CW provisional per Bonedo (NOT_VERIFIED_EXTERNALLY)
  Object.freeze({
    id: 6,
    bufferedInput: false,
    inputCapHpHz: 70,
    bodyFreqHz: 720,
    bodyQ: 0.68,
    bodyGainDb: 0.8,
    hasDualRcFeedback: true,
    rPotMaxOhm: 100000,
    leg1R: 47,
    leg1C: 2.2e-6,
    leg2R: 560,
    leg2C: 4.7e-6,
    altFeedbackShelfHz: 1080,
    altFeedbackShelfGainDb: 0,
    driveScale: 0.96,
    slewPerSec: 210000,
    hasJfetStage: true,
    jfetK2: 0.03,
    filterAscending: PROCO_RAT_FILTER_ASCENDING_BY_MODE[6],
    filterTaperExp: 2.1,
    filterFixedR: 1500,
    filterPotR: 100000,
    filterCapF: 3.1e-9,
    passiveDampHz: 18500,
  }),
  // 7: Caroline Wave Cannon V1 (2010) — APPROXIMATION / NOT_VERIFIED_EXTERNALLY (adapted PackRat version)
  // Filter orientation CW provisional per Bonedo (NOT_VERIFIED_EXTERNALLY)
  Object.freeze({
    id: 7,
    bufferedInput: true,
    inputCapHpHz: 86,
    bodyFreqHz: 1200,
    bodyQ: 0.76,
    bodyGainDb: 1.4,
    hasDualRcFeedback: true,
    rPotMaxOhm: 100000,
    leg1R: 62,
    leg1C: 2.2e-6,
    leg2R: 560,
    leg2C: 4.7e-6,
    altFeedbackShelfHz: 980,
    altFeedbackShelfGainDb: 0,
    driveScale: 0.92,
    slewPerSec: 900000,
    hasJfetStage: true,
    jfetK2: 0.024,
    filterAscending: PROCO_RAT_FILTER_ASCENDING_BY_MODE[7],
    filterTaperExp: 2.0,
    filterFixedR: 1500,
    filterPotR: 100000,
    filterCapF: 2.8e-9,
    passiveDampHz: 0,
  }),
  // 8: JHS Mode (All American / PackRat Mod) — APPROXIMATION / NOT_VERIFIED_EXTERNALLY
  Object.freeze({
    id: 8,
    bufferedInput: false,
    inputCapHpHz: 74,
    bodyFreqHz: 1300,
    bodyQ: 0.72,
    bodyGainDb: 1.1,
    hasDualRcFeedback: true,
    rPotMaxOhm: 100000,
    leg1R: 47,
    leg1C: 2.2e-6,
    leg2R: 560,
    leg2C: 4.7e-6,
    altFeedbackShelfHz: 1180,
    altFeedbackShelfGainDb: 0,
    driveScale: 1.0,
    slewPerSec: 280000,
    hasJfetStage: true,
    jfetK2: 0.026,
    filterAscending: PROCO_RAT_FILTER_ASCENDING_BY_MODE[8],
    filterTaperExp: 2.05,
    filterFixedR: 1500,
    filterPotR: 100000,
    filterCapF: 3.0e-9,
    passiveDampHz: 19000,
  }),
]);

/**
 * 1. JHS Pack Rat (`fx:proco-rat` — arquitectura multimodo de 9 circuitos)
 * Modelado de circuito (Etapa 2 — remediación selectiva):
 * - Etapa de entrada diferenciada: carga pasiva RC de 1.er orden vs. buffer activo (BRAT, L.A. Metal, Wave Cannon V1)
 * - Potenciómetro de Distortion A100k logarítmico acoplado a la red de realimentación dual RC
 *   (47Ω/2.2µF y 560Ω/4.7µF en modos RAT) con Gv(s) = 1 + R_dist * Y_leg(s) (topología propia en L.A. Metal)
 * - Slew-rate calibrado por op-amp (LM308 / OP07 / TL071 / JRC5534) con oversampling 4×
 * - Clipping por modo preservando niveles nativos sin auto-normalización (Turbo > OG > BRAT > Dirty)
 * - Post-Filter RC pasivo de 1.er orden (-6 dB/oct, rango completo 475 Hz..32.15 kHz) ejecutado a 4× SR
 * - Buffer JFET 2N5458 con asimetría cuadrática (H2 par sutil) antes de bloqueo DC
 * - Filtro anti-imaging Chebyshev Tipo II de 12.º orden (banda pasante plana hasta 18–20 kHz @ 48 kHz, >=56 dB rechazo)
 * - Transición suave sin clics (12 ms coseno elevado) al conmutar de modo + cero asignaciones RT
 */
export class ProCoRatDsp {
  private readonly osRate: number;
  private readonly hpPreL: BiquadFilter;
  private readonly hpPreR: BiquadFilter;
  private readonly fatBodyL: BiquadFilter;
  private readonly fatBodyR: BiquadFilter;
  private readonly altShelfL: BiquadFilter;
  private readonly altShelfR: BiquadFilter;
  private readonly passiveInL: OnePoleRcLowpass;
  private readonly passiveInR: OnePoleRcLowpass;

  // Coupled dual-RC feedback legs (1 + R_dist * (Y1(s) + Y2(s))) running at 4x OS rate
  private readonly fbLeg1L: OnePoleRcHighpass;
  private readonly fbLeg1R: OnePoleRcHighpass;
  private readonly fbLeg2L: OnePoleRcHighpass;
  private readonly fbLeg2R: OnePoleRcHighpass;

  // 1st-order passive RC post-filter (-6 dB/oct) running at 4x OS rate for analog-accurate 32 kHz corner
  private readonly postFilterL: OnePoleRcLowpass;
  private readonly postFilterR: OnePoleRcLowpass;

  // 12th-order Chebyshev Type II anti-imaging (upsampler) & anti-aliasing (decimator) at 4x OS rate
  private readonly upAntiAlias: AntiAliasCheby2;
  private readonly antiAlias: AntiAliasCheby2;
  private readonly dcBlocker: StereoDcBlocker;

  private lastVersion = -1;
  private lastCapKey = -99;
  private lastOpAmpKey = -99;
  private lastRuetzKey = -99;
  private lastFilterTone = -1;
  private lastFilterMode = -1;

  private currentVersion: PorCoCatMode = 0;
  private pendingVersion: PorCoCatMode = 0;
  private pendingCapMod: number | undefined;
  private pendingOpAmp: number | undefined;
  private pendingRuetz: number | undefined;
  private pendingFilter = 0.38;
  private appliedCapMod: number | undefined;
  private appliedOpAmp: number | undefined;
  private appliedRuetz: number | undefined;

  private currentRuetz = 0;
  private leg1InvR = 1 / 47;
  private leg2InvR = 1 / 560;
  private maxSlewPerSubSample = 0.94;
  private cachedDistParam = Number.NaN;
  private cachedDistOhms = 0;

  // Click-free raised-cosine mode swap transition (zero allocations)
  // phase 0 = steady, 1 = fading out before swap, 2 = fading back in after swap
  private readonly fadeHalfSamples: number;
  private fadePhase: 0 | 1 | 2 = 0;
  private fadeCounter = 0;

  // 4x oversampling & slew state
  private slewStateL = 0;
  private slewStateR = 0;
  private lastLevelDb = Number.NaN;
  private cachedTrim = 1;

  constructor(private readonly sampleRate: number) {
    this.osRate = Math.max(4000, sampleRate) * 4;
    this.hpPreL = new BiquadFilter(sampleRate);
    this.hpPreR = new BiquadFilter(sampleRate);
    this.fatBodyL = new BiquadFilter(sampleRate);
    this.fatBodyR = new BiquadFilter(sampleRate);
    this.altShelfL = new BiquadFilter(sampleRate);
    this.altShelfR = new BiquadFilter(sampleRate);
    this.passiveInL = new OnePoleRcLowpass(sampleRate);
    this.passiveInR = new OnePoleRcLowpass(sampleRate);

    this.fbLeg1L = new OnePoleRcHighpass(this.osRate);
    this.fbLeg1R = new OnePoleRcHighpass(this.osRate);
    this.fbLeg2L = new OnePoleRcHighpass(this.osRate);
    this.fbLeg2R = new OnePoleRcHighpass(this.osRate);

    this.postFilterL = new OnePoleRcLowpass(this.osRate);
    this.postFilterR = new OnePoleRcLowpass(this.osRate);
    this.upAntiAlias = new AntiAliasCheby2(sampleRate, 4);
    this.antiAlias = new AntiAliasCheby2(sampleRate, 4);
    this.dcBlocker = new StereoDcBlocker(sampleRate, 15);

    // 6 ms fade-out + 6 ms fade-in = 12 ms click-free mode transition
    this.fadeHalfSamples = Math.max(24, Math.round(Math.max(8000, sampleRate) * 0.006));

    this.configure(
      {
        version: 0,
        filter: 0.38,
        immediate: true,
      },
      true
    );
  }

  private computeFilterCutoffHz(spec: PorCoCatModeSpec, fc: number): number {
    const eff = spec.filterAscending ? 1 - fc : fc;
    const resistanceOhm = spec.filterFixedR + spec.filterPotR * Math.pow(eff, spec.filterTaperExp);
    const rawCutoff = 1 / (2 * Math.PI * resistanceOhm * spec.filterCapF);
    return Math.max(200, Math.min(this.osRate * 0.46, rawCutoff));
  }

  private updateFeedbackLegCoeffs(spec: PorCoCatModeSpec, ruetzVal: number): void {
    // Ruetz mod physically increases the 47Ω leg series resistor (47Ω -> ~1kΩ),
    // reducing upper-mid/treble gain while flattening the low-end response.
    const r1Eff = spec.leg1R + ruetzVal * 953;
    const r2Eff = spec.leg2R;
    this.leg1InvR = 1 / r1Eff;
    this.leg2InvR = 1 / r2Eff;
    const fc1 = 1 / (2 * Math.PI * r1Eff * spec.leg1C);
    const fc2 = 1 / (2 * Math.PI * r2Eff * spec.leg2C);
    this.fbLeg1L.setCutoffHz(fc1);
    this.fbLeg1R.setCutoffHz(fc1);
    this.fbLeg2L.setCutoffHz(fc2);
    this.fbLeg2R.setCutoffHz(fc2);
  }

  private applyCircuitNetwork(
    mode: PorCoCatMode,
    capModOverride: number | undefined,
    opAmpOverride: number | undefined,
    ruetzOverride: number | undefined,
    fc: number,
    immediate: boolean
  ): void {
    const spec = PORCO_CAT_MODE_SPECS[mode];
    const hasCapOverride = typeof capModOverride === 'number' && Number.isFinite(capModOverride);
    const hasOpAmpOverride = typeof opAmpOverride === 'number' && Number.isFinite(opAmpOverride);
    const hasRuetzOverride = typeof ruetzOverride === 'number' && Number.isFinite(ruetzOverride);

    const capKey = hasCapOverride ? Math.max(0, Math.min(2, Math.round(capModOverride))) : -1 - mode;
    const opAmpKey = hasOpAmpOverride ? Math.max(0, Math.min(2, Math.round(opAmpOverride))) : -1 - mode;
    const ruetzVal = hasRuetzOverride ? Math.max(0, Math.min(1, ruetzOverride)) : 0;
    const ruetzKey = hasRuetzOverride ? ruetzVal : -1 - mode;

    this.currentVersion = mode;
    this.lastVersion = mode;
    this.appliedCapMod = hasCapOverride ? Math.max(0, Math.min(2, Math.round(capModOverride))) : undefined;
    this.appliedOpAmp = hasOpAmpOverride ? Math.max(0, Math.min(2, Math.round(opAmpOverride))) : undefined;
    this.appliedRuetz = hasRuetzOverride ? ruetzVal : undefined;
    this.currentRuetz = ruetzVal;

    // 1. Input buffer vs gentle 1st-order passive pickup loading + input coupling cap voicing
    if (immediate || capKey !== this.lastCapKey) {
      this.lastCapKey = capKey;
      if (hasCapOverride) {
        const capMod = Math.max(0, Math.min(2, Math.round(capModOverride)));
        const hpHz = capMod === 0 ? 125 : capMod === 2 ? 32 : 68;
        this.hpPreL.setParameters('highpass', hpHz, 0.707, 0, immediate);
        this.hpPreR.setParameters('highpass', hpHz, 0.707, 0, immediate);
        if (capMod === 0) {
          this.fatBodyL.setParameters('peaking', 1450, 0.9, 1.8, immediate);
          this.fatBodyR.setParameters('peaking', 1450, 0.9, 1.8, immediate);
        } else if (capMod === 2) {
          this.fatBodyL.setParameters('peaking', 185, 0.78, 3.0, immediate);
          this.fatBodyR.setParameters('peaking', 185, 0.78, 3.0, immediate);
        } else {
          this.fatBodyL.setParameters('peaking', 900, 0.75, 0, immediate);
          this.fatBodyR.setParameters('peaking', 900, 0.75, 0, immediate);
        }
      } else {
        this.hpPreL.setParameters('highpass', spec.inputCapHpHz, 0.707, 0, immediate);
        this.hpPreR.setParameters('highpass', spec.inputCapHpHz, 0.707, 0, immediate);
        if (spec.bodyGainDb === 0) {
          this.fatBodyL.setIdentity(immediate);
          this.fatBodyR.setIdentity(immediate);
        } else {
          this.fatBodyL.setParameters('peaking', spec.bodyFreqHz, spec.bodyQ, spec.bodyGainDb, immediate);
          this.fatBodyR.setParameters('peaking', spec.bodyFreqHz, spec.bodyQ, spec.bodyGainDb, immediate);
        }
      }

      if (!spec.bufferedInput && spec.passiveDampHz > 0) {
        this.passiveInL.setCutoffHz(Math.min(spec.passiveDampHz, this.sampleRate * 0.45), immediate);
        this.passiveInR.setCutoffHz(Math.min(spec.passiveDampHz, this.sampleRate * 0.45), immediate);
      }
    }

    // 2. Op-Amp compensation & slew-rate profile at 4x oversampled rate
    if (immediate || opAmpKey !== this.lastOpAmpKey) {
      this.lastOpAmpKey = opAmpKey;
      const slewPerSec = hasOpAmpOverride
        ? (Math.max(0, Math.min(2, Math.round(opAmpOverride))) === 1
            ? 90000    // LM308 + 100pF (slower compensation cap)
            : Math.max(0, Math.min(2, Math.round(opAmpOverride))) === 2
              ? 950000 // OP07 / fast modern swap override
              : 180000) // LM308 + 30pF
        : spec.slewPerSec;
      this.maxSlewPerSubSample = slewPerSec / this.osRate;
    }

    // 3. Feedback gain leg RC network (RAT-derived modes) or distinct alternate shelf (L.A. Metal)
    if (immediate || Math.abs(ruetzKey - this.lastRuetzKey) >= 0.005) {
      this.lastRuetzKey = ruetzKey;
      if (spec.hasDualRcFeedback) {
        this.updateFeedbackLegCoeffs(spec, ruetzVal);
        this.altShelfL.setIdentity(immediate);
        this.altShelfR.setIdentity(immediate);
      } else {
        const shelfFreq = hasRuetzOverride ? spec.altFeedbackShelfHz - ruetzVal * 550 : spec.altFeedbackShelfHz;
        const shelfGainDb = hasRuetzOverride
          ? spec.altFeedbackShelfGainDb * (1 - 0.78 * ruetzVal)
          : spec.altFeedbackShelfGainDb;
        this.altShelfL.setParameters('highshelf', shelfFreq, 0.72, shelfGainDb, immediate);
        this.altShelfR.setParameters('highshelf', shelfFreq, 0.72, shelfGainDb, immediate);
      }
    }

    // 4. Mode-aware 1st-order passive RC Tone/Filter (-6 dB/oct) running at 4x OS rate
    if (immediate || mode !== this.lastFilterMode || Math.abs(fc - this.lastFilterTone) >= 0.002) {
      this.lastFilterMode = mode;
      this.lastFilterTone = fc;
      const cutoffHz = this.computeFilterCutoffHz(spec, fc);
      this.postFilterL.setCutoffHz(cutoffHz, immediate);
      this.postFilterR.setCutoffHz(cutoffHz, immediate);
    }

    // Refresh cached Distortion pot resistance if mode changed
    if (Number.isFinite(this.cachedDistParam)) {
      this.cachedDistOhms = mapAudioPotA100k(this.cachedDistParam, spec.rPotMaxOhm);
    }
  }

  public configure(filterOrConfig: number | PorCoCatConfig, immediateArg = false): void {
    const cfg: PorCoCatConfig =
      typeof filterOrConfig === 'number'
        ? {
            version: this.lastVersion < 0 ? 0 : this.lastVersion,
            capMod: this.pendingCapMod,
            opAmp: this.pendingOpAmp,
            ruetz: this.pendingRuetz,
            filter: filterOrConfig,
            immediate: immediateArg,
          }
        : filterOrConfig;

    const immediate = Boolean(cfg.immediate ?? immediateArg);
    const mode = Math.max(0, Math.min(8, Math.round(cfg.version))) as PorCoCatMode;
    const fc = Math.max(0, Math.min(1, Number.isFinite(cfg.filter) ? cfg.filter : 0.38));

    this.pendingVersion = mode;
    this.pendingCapMod = typeof cfg.capMod === 'number' && Number.isFinite(cfg.capMod) ? cfg.capMod : undefined;
    this.pendingOpAmp = typeof cfg.opAmp === 'number' && Number.isFinite(cfg.opAmp) ? cfg.opAmp : undefined;
    this.pendingRuetz = typeof cfg.ruetz === 'number' && Number.isFinite(cfg.ruetz) ? cfg.ruetz : undefined;
    this.pendingFilter = fc;

    if (immediate || this.lastVersion < 0) {
      this.fadePhase = 0;
      this.fadeCounter = 0;
      this.applyCircuitNetwork(
        mode,
        this.pendingCapMod,
        this.pendingOpAmp,
        this.pendingRuetz,
        fc,
        true
      );
      return;
    }

    // Trigger click-free raised-cosine transition when switching between circuits
    if (mode !== this.currentVersion) {
      if (this.fadePhase === 0) {
        this.fadePhase = 1;
        this.fadeCounter = 0;
      } else if (this.fadePhase === 2) {
        // Reverse smoothly back to fade-out from current partial level
        this.fadePhase = 1;
        this.fadeCounter = Math.max(0, this.fadeHalfSamples - this.fadeCounter);
      }
      return;
    }

    // Same mode: smooth continuous parameter update (only when not mid-swap fade-out)
    if (this.fadePhase !== 1) {
      this.applyCircuitNetwork(
        mode,
        this.pendingCapMod,
        this.pendingOpAmp,
        this.pendingRuetz,
        fc,
        false
      );
    }
  }

  public getCurrentMode(): PorCoCatMode {
    return this.currentVersion;
  }

  public getCurrentFilterCutoffHz(): number {
    const spec = PORCO_CAT_MODE_SPECS[this.currentVersion];
    return this.computeFilterCutoffHz(spec, this.pendingFilter);
  }

  public isFilterAscendingForMode(mode: number): boolean {
    const idx = Math.max(0, Math.min(8, Math.round(mode))) as PorCoCatMode;
    return PORCO_CAT_MODE_SPECS[idx].filterAscending;
  }

  public reset(): void {
    this.hpPreL.resetState();
    this.hpPreR.resetState();
    this.fatBodyL.resetState();
    this.fatBodyR.resetState();
    this.altShelfL.resetState();
    this.altShelfR.resetState();
    this.passiveInL.reset();
    this.passiveInR.reset();
    this.fbLeg1L.reset();
    this.fbLeg1R.reset();
    this.fbLeg2L.reset();
    this.fbLeg2R.reset();
    this.postFilterL.reset();
    this.postFilterR.reset();
    this.upAntiAlias.reset();
    this.antiAlias.reset();
    this.dcBlocker.reset();
    this.slewStateL = 0;
    this.slewStateR = 0;
    this.fadePhase = 0;
    this.fadeCounter = 0;
  }

  /**
   * Per-mode nonlinear clipping stage operating in physical-scaled Volts (Si ~0.65V,
   * LED ~1.68V, Ge ~0.34V). No artificial output normalization or level matching is applied.
   */
  private clipModeStage(x: number, mode: PorCoCatMode): number {
    // Op-amp supply rail limit (~±4.2V effective swing on 9V single supply)
    const rail = 4.2 * Math.tanh(x / 4.2);

    switch (mode) {
      case 0:
      case 1: {
        // OG V1 & White Face V3: identical symmetric silicon 1N914 (~0.65V Vf)
        const thresh = 0.65;
        const clamped = Math.max(-thresh, Math.min(thresh, rail));
        return 0.76 * (thresh * Math.tanh(rail / thresh)) + 0.24 * clamped;
      }
      case 2: {
        // Turbo RAT (1989): symmetric Red LEDs (~1.68V Vf) — natural ~+8.2 dB headroom/output over Si
        const thresh = 1.68;
        const clamped = Math.max(-thresh, Math.min(thresh, rail));
        return 0.76 * (thresh * Math.tanh(rail / thresh)) + 0.24 * clamped;
      }
      case 3: {
        // BRAT (1997): soft feedback clip inside op-amp + hard Si clip to ground + divider pad
        // (naturally quieter than OG V1 — qualitative match to Bonedo "deutlich leiser")
        const softFeedback = 1.15 * Math.tanh(rail / 1.15);
        const softMixed = 0.72 * softFeedback + 0.28 * (rail / (1 + Math.abs(rail) * 0.45));
        const hardThresh = 0.60;
        const hardClamped = Math.max(-hardThresh, Math.min(hardThresh, softMixed));
        const hardClipped = 0.62 * (hardThresh * Math.tanh(softMixed / hardThresh)) + 0.38 * hardClamped;
        return hardClipped * 0.64;
      }
      case 4: {
        // Dirty RAT (2004): symmetric Germanium (~0.34V Vf) — early fuzz/sag, natural ~-5.6 dB vs Si
        const thresh = 0.34;
        return thresh * Math.tanh((rail * 1.25) / thresh);
      }
      case 5: {
        // Ibanez L.A. Metal / LM7 (1986): NO clipping diodes in main stage — pure op-amp rail overdrive
        const opAmpRail = 2.6;
        const rawRailClip = Math.max(-opAmpRail, Math.min(opAmpRail, x));
        return 0.68 * (opAmpRail * Math.tanh(x / opAmpRail)) + 0.32 * rawRailClip;
      }
      case 6: {
        // Landgraff Mo'D (1999–2000): APPROXIMATION — open asymmetric dynamic clipping
        const posThresh = 0.88;
        const negThresh = 1.24;
        const uPos = rail / posThresh;
        const uNeg = rail / negThresh;
        return rail >= 0
          ? posThresh * (uPos / (1 + Math.abs(uPos) * 0.78 + 0.14 * uPos * uPos))
          : negThresh * Math.tanh(uNeg * 0.94);
      }
      case 7: {
        // Caroline Wave Cannon V1 (2010): APPROXIMATION — asymmetric hybrid hard clip
        const posThresh = 0.72;
        const negThresh = 1.38;
        return rail >= 0
          ? 0.65 * (posThresh * Math.tanh((rail * 1.16) / posThresh)) + 0.35 * Math.min(posThresh, rail)
          : 0.75 * (negThresh * Math.tanh((rail * 0.96) / negThresh)) + 0.25 * Math.max(-negThresh, rail);
      }
      case 8:
      default: {
        // JHS Mode (All American / PackRat Mod): APPROXIMATION — open higher-headroom silicon clip
        const thresh = 0.96;
        const clamped = Math.max(-thresh, Math.min(thresh, rail));
        return 0.8 * (thresh * Math.tanh((rail * 1.04) / thresh)) + 0.2 * clamped;
      }
    }
  }

  /**
   * Shockley square-law inspired JFET source-follower (2N5458) subtle even-order (H2) asymmetry.
   * Any small quiescent DC shift is removed physically by the AC-coupling cap (StereoDcBlocker).
   */
  private applyJfetStage(x: number, k2: number): number {
    // Clamp excursion inside safe parabolic region so transfer curve stays monotonic
    const safeX = Math.max(-3.2, Math.min(3.2, x));
    return safeX - k2 * safeX * safeX;
  }

  private stepModeTransitionEnvelope(): number {
    if (this.fadePhase === 0) return 1.0;

    if (this.fadePhase === 1) {
      this.fadeCounter += 1;
      const t = Math.min(1, this.fadeCounter / this.fadeHalfSamples);
      const gain = 0.5 * (1 + Math.cos(Math.PI * t));
      if (this.fadeCounter >= this.fadeHalfSamples) {
        // Snap circuit at zero crossing for click-free mode change
        this.applyCircuitNetwork(
          this.pendingVersion,
          this.pendingCapMod,
          this.pendingOpAmp,
          this.pendingRuetz,
          this.pendingFilter,
          true
        );
        this.fadePhase = 2;
        this.fadeCounter = 0;
        return 0;
      }
      return gain;
    }

    this.fadeCounter += 1;
    const t = Math.min(1, this.fadeCounter / this.fadeHalfSamples);
    const gain = 0.5 * (1 - Math.cos(Math.PI * t));
    if (this.fadeCounter >= this.fadeHalfSamples) {
      this.fadePhase = 0;
      this.fadeCounter = 0;
      if (this.pendingVersion !== this.currentVersion) {
        this.fadePhase = 1;
        this.fadeCounter = 0;
      }
    }
    return gain;
  }

  private getDistOhms(dist: number, rPotMaxOhm: number): number {
    if (dist !== this.cachedDistParam) {
      this.cachedDistParam = dist;
      this.cachedDistOhms = mapAudioPotA100k(dist, rPotMaxOhm);
    }
    return this.cachedDistOhms;
  }

  private processChannelSample(
    sample: number,
    isLeft: boolean,
    dist: number,
    trim: number,
    transitionGain: number
  ): number {
    const mode = this.currentVersion;
    const spec = PORCO_CAT_MODE_SPECS[mode];
    const passiveIn = isLeft ? this.passiveInL : this.passiveInR;
    const hpPre = isLeft ? this.hpPreL : this.hpPreR;
    const fatBody = isLeft ? this.fatBodyL : this.fatBodyR;
    const altShelf = isLeft ? this.altShelfL : this.altShelfR;
    const fbLeg1 = isLeft ? this.fbLeg1L : this.fbLeg1R;
    const fbLeg2 = isLeft ? this.fbLeg2L : this.fbLeg2R;
    const postFilter = isLeft ? this.postFilterL : this.postFilterR;

    // 1. Active buffer vs passive 1st-order RC pickup loading + input coupling cap voicing
    const ref = NOMINAL_0VU_INTERNAL * 1.4;
    const inputStage = spec.bufferedInput
      ? sample + 0.012 * Math.tanh(sample / Math.max(0.05, ref)) * ref
      : passiveIn.processSample(sample);
    const pre = altShelf.processSample(fatBody.processSample(hpPre.processSample(inputStage)));

    // Convert internal signal to approximate pickup Volts feeding the non-inverting gain stage
    const preVolts = pre * RAT_INPUT_VOLT_SCALE * spec.driveScale;
    const rDistOhms = this.getDistOhms(dist, spec.rPotMaxOhm);
    const hasDualRc = spec.hasDualRcFeedback;
    const invR1 = this.leg1InvR;
    const invR2 = this.leg2InvR;
    const altGain = hasDualRc ? 1 : (1 + rDistOhms / 280) * (1 - 0.54 * this.currentRuetz);

    let slew = isLeft ? this.slewStateL : this.slewStateR;
    const maxSlew = this.maxSlewPerSubSample;
    const hasJfet = spec.hasJfetStage;
    const jfetK2 = spec.jfetK2;

    let outSub = 0;

    // 2. 4x oversampled zero-stuffed Cheby2 upsampler -> dual-RC gain -> slew -> clip -> 1st-order RC Filter -> JFET -> Cheby2 decimator
    for (let k = 1; k <= 4; k++) {
      const zSample = k === 1 ? preVolts * 4 : 0;
      const upSample = isLeft ? this.upAntiAlias.processL(zSample) : this.upAntiAlias.processR(zSample);
      let gained: number;
      if (hasDualRc) {
        const vHp1 = fbLeg1.processSample(upSample);
        const vHp2 = fbLeg2.processSample(upSample);
        gained = upSample + rDistOhms * (vHp1 * invR1 + vHp2 * invR2);
      } else {
        gained = upSample * altGain;
      }

      const delta = gained - slew;
      if (delta > maxSlew) {
        slew += maxSlew;
      } else if (delta < -maxSlew) {
        slew -= maxSlew;
      } else {
        slew = gained;
      }

      const clipped = this.clipModeStage(slew, mode);
      const toneFiltered = postFilter.processSample(clipped);
      const buffered = hasJfet ? this.applyJfetStage(toneFiltered, jfetK2) : toneFiltered;
      outSub = isLeft ? this.antiAlias.processL(buffered) : this.antiAlias.processR(buffered);
    }

    if (isLeft) {
      this.slewStateL = slew;
    } else {
      this.slewStateR = slew;
    }

    const dcClean = isLeft ? this.dcBlocker.processL(outSub) : this.dcBlocker.processR(outSub);
    const out = dcClean * RAT_POST_CLIP_TO_INTERNAL * trim * transitionGain;
    return Number.isFinite(out) ? out : 0;
  }

  private getTrim(levelDb: number): number {
    if (levelDb !== this.lastLevelDb) {
      this.lastLevelDb = levelDb;
      this.cachedTrim = Math.pow(10, levelDb / 20);
    }
    return this.cachedTrim;
  }

  public processMono(sample: number, dist: number, levelDb: number): number {
    const trim = this.getTrim(levelDb);
    const transitionGain = this.stepModeTransitionEnvelope();
    return this.processChannelSample(sample, true, dist, trim, transitionGain);
  }

  public process(inL: number, inR: number, dist: number, levelDb: number, out: StereoSamplePair): void {
    const trim = this.getTrim(levelDb);
    const transitionGain = this.stepModeTransitionEnvelope();
    out.left = this.processChannelSample(inL, true, dist, trim, transitionGain);
    out.right = this.processChannelSample(inR, false, dist, trim, transitionGain);
  }
}

/**
 * Private 12th-order (6-biquad) minimum-phase Chebyshev Type II anti-aliasing /
 * anti-imaging low-pass filter strictly scoped to BossSd1Dsp at 4x oversampling.
 * Kept private so ProCoRatDsp and shared filter infrastructure remain untouched.
 */
class Sd1AntiAliasCheby2 {
  private readonly b0 = new Float64Array(6);
  private readonly b1 = new Float64Array(6);
  private readonly b2 = new Float64Array(6);
  private readonly a1 = new Float64Array(6);
  private readonly a2 = new Float64Array(6);
  private readonly z1L = new Float64Array(6);
  private readonly z2L = new Float64Array(6);
  private readonly z1R = new Float64Array(6);
  private readonly z2R = new Float64Array(6);

  constructor(sessionSampleRate: number, osFactor = 4) {
    const osRate = Math.max(4000, sessionSampleRate) * osFactor;
    const order = 12;
    const pairs = 6;
    const stopAttenDb = 66;
    const stopFreqHz = Math.min(osRate * 0.45, Math.max(2000, sessionSampleRate * 0.505));

    const eps = 1 / Math.sqrt(Math.pow(10, stopAttenDb / 10) - 1);
    const alpha = Math.asinh(1 / eps) / order;
    const wa = 2 * osRate * Math.tan((Math.PI * stopFreqHz) / osRate);
    const K = 2 * osRate;

    for (let k = 0; k < pairs; k++) {
      const theta = ((2 * (k + 1) - 1) * Math.PI) / (2 * order);
      const spRe = -Math.sinh(alpha) * Math.sin(theta);
      const spIm = Math.cosh(alpha) * Math.cos(theta);
      const spMag2 = spRe * spRe + spIm * spIm;
      const pRe = (wa * spRe) / spMag2;
      const pIm = (-wa * spIm) / spMag2;
      const wz = wa / Math.cos(theta);

      const pMag2 = pRe * pRe + pIm * pIm;
      const a0 = K * K - 2 * K * pRe + pMag2;
      const a1 = (2 * (pMag2 - K * K)) / a0;
      const a2 = (K * K + 2 * K * pRe + pMag2) / a0;

      const b0r = K * K + wz * wz;
      const b1r = 2 * (wz * wz - K * K);
      const b2r = b0r;
      const dcNum = b0r + b1r + b2r;
      const dcDen = a0 * (1 + a1 + a2);
      const gain = dcDen / dcNum;

      this.b0[k] = (b0r * gain) / a0;
      this.b1[k] = (b1r * gain) / a0;
      this.b2[k] = (b2r * gain) / a0;
      this.a1[k] = a1;
      this.a2[k] = a2;
    }
  }

  public reset(): void {
    this.z1L.fill(0);
    this.z2L.fill(0);
    this.z1R.fill(0);
    this.z2R.fill(0);
  }

  public processL(x: number): number {
    let s = x;
    const b0 = this.b0;
    const b1 = this.b1;
    const b2 = this.b2;
    const a1 = this.a1;
    const a2 = this.a2;
    const z1 = this.z1L;
    const z2 = this.z2L;
    for (let k = 0; k < 6; k++) {
      const y = b0[k] * s + z1[k];
      z1[k] = b1[k] * s - a1[k] * y + z2[k];
      z2[k] = b2[k] * s - a2[k] * y;
      s = y;
    }
    return s;
  }

  public processR(x: number): number {
    let s = x;
    const b0 = this.b0;
    const b1 = this.b1;
    const b2 = this.b2;
    const a1 = this.a1;
    const a2 = this.a2;
    const z1 = this.z1R;
    const z2 = this.z2R;
    for (let k = 0; k < 6; k++) {
      const y = b0[k] * s + z1[k];
      z1[k] = b1[k] * s - a1[k] * y + z2[k];
      z2[k] = b2[k] * s - a2[k] * y;
      s = y;
    }
    return s;
  }
}

/**
 * Private bilinear 2nd-order rational filter for the BOSS SD-1 IC1B active TONE stage
 * (VR3 20 kΩ W-taper + shunt R_s/C_5 + feedback R_9 || C_6). Zero RT allocations.
 */
class Sd1ActiveToneFilter {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;

  private targetB0 = 1;
  private targetB1 = 0;
  private targetB2 = 0;
  private targetA1 = 0;
  private targetA2 = 0;

  private z1 = 0;
  private z2 = 0;
  private settled = true;
  private readonly sampleRate: number;
  private readonly smoothAlpha: number;

  // Component values for IC1B active tone topology (1981 reference / secondary analysis):
  // - R_p = 20 kΩ (VR3 W20k, March 1981 Service Notes)
  // - R_9 = 10 kΩ || C_6 = 10 nF (1591.5 Hz rolloff, Stompbox Electronics C6 analysis)
  // - R_in = 10 kΩ, R_s = 1 kΩ, C_5 = 27 nF (secondary SD-1 reference values; not bitmap-verified)
  private static readonly R_IN = 10000;
  private static readonly R_9 = 10000;
  private static readonly C_6 = 10e-9;
  private static readonly R_POT = 20000;
  private static readonly R_S = 1000;
  private static readonly C_5 = 27e-9;

  constructor(sampleRate: number) {
    this.sampleRate = Math.max(4000, sampleRate);
    this.smoothAlpha = scaleExpAlphaFrom48k(0.015, this.sampleRate);
  }

  public setTone(toneNorm: number, immediate = false): void {
    const t = Math.max(0, Math.min(1, Number.isFinite(toneNorm) ? toneNorm : 0.55));
    // W-taper (center-broadened S-curve characteristic of 20 kΩ W tone pots):
    // gentle resolution around center (0.5), steeper sweep toward dark/bright extremes.
    const u = 2 * t - 1;
    const w = 0.5 + 0.5 * (u * 0.45 + u * u * u * 0.55);

    const Rp = Sd1ActiveToneFilter.R_POT;
    const Rin = Sd1ActiveToneFilter.R_IN;
    const R9 = Sd1ActiveToneFilter.R_9;
    const C6 = Sd1ActiveToneFilter.C_6;
    const Rs = Sd1ActiveToneFilter.R_S;
    const C5 = Sd1ActiveToneFilter.C_5;

    const Zp = w * (1 - w) * Rp;
    const tau6 = R9 * C6;
    const tauN1 = C5 * (Rs + Zp);
    const tauD1 = C5 * (Rs + Zp + (1 - w) * Rin);

    // Exact continuous-time transfer function of the active IC1B tone network:
    // H(s) = ((1 + s*tau6)*(1 + s*tauN1) + s*w*R9*C5) / ((1 + s*tau6)*(1 + s*tauD1))
    const nb0 = 1;
    const nb1 = tau6 + tauN1 + w * R9 * C5;
    const nb2 = tau6 * tauN1;

    const da0 = 1;
    const da1 = tau6 + tauD1;
    const da2 = tau6 * tauD1;

    // Bilinear transform (s = K * (1 - z^-1)/(1 + z^-1)) with prewarp at 1.5 kHz
    const fWarp = Math.min(this.sampleRate * 0.25, 1500);
    const K = (2 * Math.PI * fWarp) / Math.tan((Math.PI * fWarp) / this.sampleRate);
    const K2 = K * K;

    const tb0 = nb0 + nb1 * K + nb2 * K2;
    const tb1 = 2 * (nb0 - nb2 * K2);
    const tb2 = nb0 - nb1 * K + nb2 * K2;

    const ta0 = da0 + da1 * K + da2 * K2;
    const ta1 = 2 * (da0 - da2 * K2);
    const ta2 = da0 - da1 * K + da2 * K2;

    const invA0 = 1 / ta0;
    this.targetB0 = tb0 * invA0;
    this.targetB1 = tb1 * invA0;
    this.targetB2 = tb2 * invA0;
    this.targetA1 = ta1 * invA0;
    this.targetA2 = ta2 * invA0;

    if (immediate) {
      this.b0 = this.targetB0;
      this.b1 = this.targetB1;
      this.b2 = this.targetB2;
      this.a1 = this.targetA1;
      this.a2 = this.targetA2;
      this.settled = true;
    } else {
      this.settled = false;
    }
  }

  public reset(): void {
    this.z1 = 0;
    this.z2 = 0;
  }

  public processSample(x: number): number {
    if (!this.settled) {
      const a = this.smoothAlpha;
      const db0 = this.targetB0 - this.b0;
      const db1 = this.targetB1 - this.b1;
      const db2 = this.targetB2 - this.b2;
      const da1 = this.targetA1 - this.a1;
      const da2 = this.targetA2 - this.a2;
      if (
        Math.abs(db0) + Math.abs(db1) + Math.abs(db2) + Math.abs(da1) + Math.abs(da2) <
        1e-9
      ) {
        this.b0 = this.targetB0;
        this.b1 = this.targetB1;
        this.b2 = this.targetB2;
        this.a1 = this.targetA1;
        this.a2 = this.targetA2;
        this.settled = true;
      } else {
        this.b0 += db0 * a;
        this.b1 += db1 * a;
        this.b2 += db2 * a;
        this.a1 += da1 * a;
        this.a2 += da2 * a;
      }
    }
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

/**
 * 2. BOSS SD-1 Super OverDrive (1981) — Circuit-grounded multi-stage reconstruction.
 *
 * Signal path (9 V supply, Vref ≈ 4.5 V internal reference, 1 V ≈ 1.0 internal at input):
 *  1. Input coupling RC HPF (1981 service notes Zin = 470 kΩ, C_in = 47 nF → ~7.2 Hz) +
 *     Q1 (2SC732TM-GR) emitter-follower headroom & ultrasonic RF filter (~38 kHz).
 *  2. 4x oversampled private Chebyshev-II upsampler (zero-stuffed, 66 dB stopband).
 *  3. IC1A (µPC4558C) non-inverting gain & asymmetric 3-diode (1S2473) feedback loop:
 *     - Lower RC leg to Vref: R_g = 4.7 kΩ + C_g = 47 nF (~720.5 Hz mid-focus corner).
 *     - Feedback resistor: R_fb = 33 kΩ + VR1 (1 MΩ B-taper, linear Japanese B curve).
 *     - Feedback compensation cap: C_fb = 51 pF (backward-Euler, L-stable).
 *     - Asymmetric 1S2473 clipping: 1 diode (+v_f) vs 2 series diodes (-v_f), solved
 *       implicitly via damped Newton-Raphson KCL with exact unity dry feedthrough
 *       (v_out = v_in + v_f), zero DC bias offset, exact zero output on silence.
 *     - µPC4558C soft slew-rate limiter (~1.0 V/µs) and 9 V rail ceiling (~±3.5 V).
 *  4. IC1B (µPC4558C) active TONE network (VR3 20 kΩ W-taper + R_s/C_5 + R_9||C_6 @ 1591.5 Hz).
 *  5. Private 4x Chebyshev-II anti-imaging decimator.
 *  6. LEVEL (VR2 10 kΩ B, session contract levelDb -14..+6 dB, smoothed) + Q2 (2SC732TM-GR)
 *     output buffer headroom + 8 Hz DC blocker.
 */
export class BossSd1Dsp {
  // Voltage scaling: 0.1 internal RMS (0 dBVU) == 0.10 V RMS (matches 1981 200 mVpp ref)
  private static readonly INPUT_VOLT_SCALE = 1.0;
  private static readonly OUTPUT_TO_INTERNAL = 0.22;

  // IC1A feedback loop constants (secondary-verified against classic SD-1 schematic;
  // exact March 3, 1981 PDF designators noted as NOT_VERIFIED_EXTERNALLY for raw bitmap)
  private static readonly R_G = 4700; // 4.7 kΩ lower feedback leg
  private static readonly C_G = 47e-9; // 47 nF lower feedback leg -> 720.5 Hz corner
  private static readonly R_FB_MIN = 33000; // 33 kΩ series feedback resistor
  private static readonly R_VR1_MAX = 1_000_000; // VR1 1 MΩ B (March 1981 Service Notes)
  private static readonly C_FB = 51e-12; // 51 pF feedback compensation cap
  private static readonly INV_R_G = 1 / BossSd1Dsp.R_G;

  // 1S2473-class silicon switching diode Shockley model (APPROXIMATION)
  private static readonly DIODE_IS = 4.35e-9; // A
  private static readonly DIODE_NVT = 1.9 * 0.02585; // ~0.049115 V (1 diode)
  private static readonly DIODE_INV_NVT1 = 1 / BossSd1Dsp.DIODE_NVT;
  private static readonly DIODE_INV_NVT2 = 1 / (2 * BossSd1Dsp.DIODE_NVT);
  private static readonly EXP_MAX_ARG = 22.0; // C1 linear tangent continuation for overflow safety
  private static readonly EXP_AT_MAX = Math.exp(BossSd1Dsp.EXP_MAX_ARG);

  // µPC4558C & 9 V battery rail parameters (APPROXIMATION)
  private static readonly OPAMP_SLEW_V_PER_SEC = 1.0e6; // ~1.0 V/µs typical for 4558C
  private static readonly OPAMP_RAIL_KNEE_V = 3.2; // soft onset before ~±3.6 V swing on 9 V rail
  private static readonly OPAMP_RAIL_SPAN_V = 0.5;
  private static readonly Q1_RAIL_V = 3.6;

  private readonly sampleRate: number;
  private readonly osRate: number;
  private readonly dtOs: number;
  private readonly gcFb: number; // backward-Euler conductance C_fb / dtOs
  private readonly maxSlewPerSubSample: number;
  private readonly paramSmoothAlpha: number;

  // Private 4x oversampling filters (isolated from ProCoRatDsp and shared helpers)
  private readonly upAntiAlias: Sd1AntiAliasCheby2;
  private readonly downAntiAlias: Sd1AntiAliasCheby2;

  // Input coupling (1981 470 kΩ * 47 nF -> 7.2 Hz) & RF stop filter
  private readonly inHpL: OnePoleRcHighpass;
  private readonly inHpR: OnePoleRcHighpass;
  private readonly inRfL: OnePoleRcLowpass;
  private readonly inRfR: OnePoleRcLowpass;

  // IC1A lower feedback leg RC HPF (4.7 kΩ + 47 nF -> 720.5 Hz) running at 4x OS rate
  private readonly fbLegHpL: OnePoleRcHighpass;
  private readonly fbLegHpR: OnePoleRcHighpass;

  // IC1B active TONE stage (VR3 20 kΩ W + R_s/C_5 + R_9||C_6) running at 4x OS rate
  private readonly activeToneL: Sd1ActiveToneFilter;
  private readonly activeToneR: Sd1ActiveToneFilter;

  // Post-stage DC blocker (removes physical DC shift from asymmetric clipping)
  private readonly dcBlocker: StereoDcBlocker;

  // Per-channel dynamic states (zero heap allocations)
  private vfStateL = 0;
  private vfStateR = 0;
  private cFbStateL = 0;
  private cFbStateR = 0;
  private slewStateL = 0;
  private slewStateR = 0;

  // Parameter smoothing & caching
  private lastTone = -1;
  private smoothDrive = 0.48;
  private smoothTrim = 1;
  private lastLevelDb = Number.NaN;
  private targetTrim = 1;
  private paramsInitialized = false;

  constructor(sampleRate: number) {
    this.sampleRate = Math.max(4000, sampleRate);
    this.osRate = this.sampleRate * 4;
    this.dtOs = 1 / this.osRate;
    this.gcFb = BossSd1Dsp.C_FB / this.dtOs;
    this.maxSlewPerSubSample = BossSd1Dsp.OPAMP_SLEW_V_PER_SEC * this.dtOs;
    this.paramSmoothAlpha = scaleExpAlphaFrom48k(0.012, this.sampleRate);

    this.upAntiAlias = new Sd1AntiAliasCheby2(this.sampleRate, 4);
    this.downAntiAlias = new Sd1AntiAliasCheby2(this.sampleRate, 4);

    this.inHpL = new OnePoleRcHighpass(this.sampleRate);
    this.inHpR = new OnePoleRcHighpass(this.sampleRate);
    const inHpHz = 1 / (2 * Math.PI * 470000 * 47e-9); // ~7.205 Hz (1981 Zin = 470 kΩ)
    this.inHpL.setCutoffHz(inHpHz);
    this.inHpR.setCutoffHz(inHpHz);

    this.inRfL = new OnePoleRcLowpass(this.sampleRate);
    this.inRfR = new OnePoleRcLowpass(this.sampleRate);
    const rfHz = Math.min(this.sampleRate * 0.46, 38000);
    this.inRfL.setCutoffHz(rfHz, true);
    this.inRfR.setCutoffHz(rfHz, true);

    this.fbLegHpL = new OnePoleRcHighpass(this.osRate);
    this.fbLegHpR = new OnePoleRcHighpass(this.osRate);
    const fbLegCornerHz = 1 / (2 * Math.PI * BossSd1Dsp.R_G * BossSd1Dsp.C_G); // ~720.5 Hz
    this.fbLegHpL.setCutoffHz(fbLegCornerHz);
    this.fbLegHpR.setCutoffHz(fbLegCornerHz);

    this.activeToneL = new Sd1ActiveToneFilter(this.osRate);
    this.activeToneR = new Sd1ActiveToneFilter(this.osRate);

    this.dcBlocker = new StereoDcBlocker(this.sampleRate, 8);
    this.configure(0.55, true);
  }

  public configure(tone: number, immediate = false): void {
    const t = Math.max(0, Math.min(1, Number.isFinite(tone) ? tone : 0.55));
    if (!immediate && Math.abs(t - this.lastTone) < 1e-4) return;
    this.lastTone = t;
    this.activeToneL.setTone(t, immediate);
    this.activeToneR.setTone(t, immediate);
    if (immediate) {
      this.paramsInitialized = false;
    }
  }

  public reset(): void {
    this.upAntiAlias.reset();
    this.downAntiAlias.reset();
    this.inHpL.reset();
    this.inHpR.reset();
    this.inRfL.reset();
    this.inRfR.reset();
    this.fbLegHpL.reset();
    this.fbLegHpR.reset();
    this.activeToneL.reset();
    this.activeToneR.reset();
    this.dcBlocker.reset();
    this.vfStateL = 0;
    this.vfStateR = 0;
    this.cFbStateL = 0;
    this.cFbStateR = 0;
    this.slewStateL = 0;
    this.slewStateR = 0;
    this.paramsInitialized = false;
  }

  private getTargetTrim(levelDb: number): number {
    if (levelDb !== this.lastLevelDb) {
      this.lastLevelDb = levelDb;
      this.targetTrim = Math.pow(10, levelDb / 20);
    }
    return this.targetTrim;
  }

  private updateSmoothedParams(drive: number, levelDb: number): void {
    const d = Math.max(0.05, Math.min(1, Number.isFinite(drive) ? drive : 0.48));
    const targetTrim = this.getTargetTrim(Number.isFinite(levelDb) ? levelDb : 0);
    if (!this.paramsInitialized) {
      this.smoothDrive = d;
      this.smoothTrim = targetTrim;
      this.paramsInitialized = true;
      return;
    }
    const a = this.paramSmoothAlpha;
    this.smoothDrive += (d - this.smoothDrive) * a;
    this.smoothTrim += (targetTrim - this.smoothTrim) * a;
  }

  /** Soft 9 V supply rail compression above ±3.2 V (transparent under normal clipping). */
  private static softRail(v: number, knee: number, span: number): number {
    const av = Math.abs(v);
    if (av <= knee) return v;
    const excess = (av - knee) / span;
    const compressed = knee + span * Math.tanh(excess);
    return v >= 0 ? compressed : -compressed;
  }

  /**
   * Solve IC1A nodal KCL at the inverting node for feedback voltage v_f = v_out - v_in:
   *   v_f / R_fb + gcFb * (v_f - cPrev) + i_d(v_f) - i_g = 0
   * where i_d(v_f) is the asymmetric 1S2473 network (1 diode forward, 2 series reverse).
   */
  private solveFeedbackVoltage(
    iG: number,
    invRFb: number,
    cPrev: number,
    vGuess: number
  ): number {
    const gc = this.gcFb;
    const gLin = invRFb + gc;
    const iConst = gc * cPrev + iG;
    if (iConst === 0 && vGuess === 0) return 0;

    let v = vGuess;
    if (!Number.isFinite(v)) v = 0;

    const is = BossSd1Dsp.DIODE_IS;
    const inv1 = BossSd1Dsp.DIODE_INV_NVT1;
    const inv2 = BossSd1Dsp.DIODE_INV_NVT2;
    const uMax = BossSd1Dsp.EXP_MAX_ARG;
    const eMax = BossSd1Dsp.EXP_AT_MAX;

    for (let iter = 0; iter < 6; iter++) {
      const u1 = v * inv1;
      const u2 = -0.5 * u1;
      let e1: number;
      let de1: number;
      let e2: number;
      let de2: number;

      if (u1 <= uMax && u2 <= uMax) {
        e1 = Math.exp(u1);
        de1 = e1 * inv1;
        e2 = 1 / Math.sqrt(e1);
        de2 = -e2 * inv2;
      } else {
        if (u1 <= uMax) {
          e1 = Math.exp(u1);
          de1 = e1 * inv1;
        } else {
          e1 = eMax * (1 + (u1 - uMax));
          de1 = eMax * inv1;
        }
        if (u2 <= uMax) {
          e2 = Math.exp(u2);
          de2 = -e2 * inv2;
        } else {
          e2 = eMax * (1 + (u2 - uMax));
          de2 = -eMax * inv2;
        }
      }

      const iD = is * (e1 - e2); // Note: (e1 - 1) - (e2 - 1) == e1 - e2, exact 0 at v=0
      const gD = is * (de1 - de2);

      const f = gLin * v - iConst + iD;
      const df = gLin + gD;
      let step = f / Math.max(df, 1e-12);
      if (step > 0.35) step = 0.35;
      else if (step < -0.35) step = -0.35;

      v -= step;
      if (Math.abs(step) < 1e-7) break;
    }

    return v;
  }

  private processChannelSample(
    s: number,
    isLeft: boolean,
    invRFb: number,
    trim: number
  ): number {
    // 1. Input coupling (470 kΩ / 47 nF) + Q1 (2SC732TM-GR) emitter-follower buffer
    const inHp = isLeft ? this.inHpL : this.inHpR;
    const inRf = isLeft ? this.inRfL : this.inRfR;
    const fbLegHp = isLeft ? this.fbLegHpL : this.fbLegHpR;
    const activeTone = isLeft ? this.activeToneL : this.activeToneR;

    const vRaw = inRf.processSample(inHp.processSample(s)) * BossSd1Dsp.INPUT_VOLT_SCALE;
    const vIn = BossSd1Dsp.softRail(vRaw, BossSd1Dsp.Q1_RAIL_V, 0.45);

    let vf = isLeft ? this.vfStateL : this.vfStateR;
    let cFb = isLeft ? this.cFbStateL : this.cFbStateR;
    let slew = isLeft ? this.slewStateL : this.slewStateR;
    const maxSlew = this.maxSlewPerSubSample;

    let outSub = 0;

    // 2. 4x oversampled private Chebyshev-II upsampler -> IC1A loop -> slew/rail -> IC1B active tone -> decimator
    for (let k = 1; k <= 4; k++) {
      const z = k === 1 ? vIn * 4 : 0;
      const uIn = isLeft ? this.upAntiAlias.processL(z) : this.upAntiAlias.processR(z);

      // Lower feedback leg current i_g = v_hp / R_g (4.7 kΩ + 47 nF -> 720.5 Hz)
      const vHp = fbLegHp.processSample(uIn);
      const iG = vHp * BossSd1Dsp.INV_R_G;

      // Exact implicit asymmetric 3-diode loop with unity dry feedthrough
      vf = this.solveFeedbackVoltage(iG, invRFb, cFb, vf);
      cFb = vf; // backward-Euler state update (L-stable)
      const targetOut = BossSd1Dsp.softRail(
        uIn + vf,
        BossSd1Dsp.OPAMP_RAIL_KNEE_V,
        BossSd1Dsp.OPAMP_RAIL_SPAN_V
      );

      // µPC4558C slew-rate limiting (~1.0 V/µs)
      const dv = targetOut - slew;
      if (dv > maxSlew) slew += maxSlew;
      else if (dv < -maxSlew) slew -= maxSlew;
      else slew = targetOut;

      // IC1B active tone network (VR3 20 kΩ W + R_s/C_5 + R_9||C_6)
      const toned = activeTone.processSample(slew);

      // Private 4x anti-imaging decimator
      outSub = isLeft ? this.downAntiAlias.processL(toned) : this.downAntiAlias.processR(toned);
    }

    if (isLeft) {
      this.vfStateL = vf;
      this.cFbStateL = cFb;
      this.slewStateL = slew;
    } else {
      this.vfStateR = vf;
      this.cFbStateR = cFb;
      this.slewStateR = slew;
    }

    // 3. LEVEL (VR2 10 kΩ B trim, smoothed) + Q2 buffer soft rail + DC blocker
    const bufferedOut = BossSd1Dsp.softRail(
      outSub * trim * BossSd1Dsp.OUTPUT_TO_INTERNAL,
      1.8,
      0.4
    );
    const clean = isLeft
      ? this.dcBlocker.processL(bufferedOut)
      : this.dcBlocker.processR(bufferedOut);
    return Number.isFinite(clean) ? clean : 0;
  }

  public processMono(sample: number, drive: number, levelDb: number): number {
    this.updateSmoothedParams(drive, levelDb);
    const rFb = BossSd1Dsp.R_FB_MIN + this.smoothDrive * BossSd1Dsp.R_VR1_MAX;
    return this.processChannelSample(sample, true, 1 / rFb, this.smoothTrim);
  }

  public process(inL: number, inR: number, drive: number, levelDb: number, out: StereoSamplePair): void {
    this.updateSmoothedParams(drive, levelDb);
    const rFb = BossSd1Dsp.R_FB_MIN + this.smoothDrive * BossSd1Dsp.R_VR1_MAX;
    const invRFb = 1 / rFb;
    const trim = this.smoothTrim;
    out.left = this.processChannelSample(inL, true, invRFb, trim);
    out.right = this.processChannelSample(inR, false, invRFb, trim);
  }
}

/**
 * 3. BOSS DS-2 Turbo Distortion (1987) — Turbo I (classic) & Turbo II (fierce mid boost).
 */
export class BossDs2Dsp {
  private readonly turboMidL: BiquadFilter;
  private readonly turboMidR: BiquadFilter;
  private readonly toneL: BiquadFilter;
  private readonly toneR: BiquadFilter;
  private lastMode = -1;
  private lastTone = -1;
  private lastLevelDb = Number.NaN;
  private cachedTrim = 1;

  constructor(sampleRate: number) {
    this.turboMidL = new BiquadFilter(sampleRate);
    this.turboMidR = new BiquadFilter(sampleRate);
    this.toneL = new BiquadFilter(sampleRate);
    this.toneR = new BiquadFilter(sampleRate);
    this.configure(0, 0.55, true);
  }

  public configure(turboMode: number, tone: number, immediate = false): void {
    const mode = turboMode >= 0.5 ? 1 : 0;
    const t = Math.max(0, Math.min(1, tone));
    if (!immediate && mode === this.lastMode && Math.abs(t - this.lastTone) < 0.005) return;
    this.lastMode = mode;
    this.lastTone = t;

    const midGain = mode === 1 ? 8.5 : 1.5;
    const midFreq = mode === 1 ? 880 : 1200;
    this.turboMidL.setParameters('peaking', midFreq, mode === 1 ? 1.3 : 0.8, midGain, immediate);
    this.turboMidR.setParameters('peaking', midFreq, mode === 1 ? 1.3 : 0.8, midGain, immediate);
    this.toneL.setParameters('lowpass', 1300 + t * 5900, 0.75, 0, immediate);
    this.toneR.setParameters('lowpass', 1300 + t * 5900, 0.75, 0, immediate);
  }

  public reset(): void {
    this.turboMidL.resetState();
    this.turboMidR.resetState();
    this.toneL.resetState();
    this.toneR.resetState();
  }

  private shapeSample(s: number, mid: BiquadFilter, tone: BiquadFilter, dist: number, mode: number, trim: number): number {
    const ref = NOMINAL_0VU_INTERNAL * 1.4;
    const pre = mid.processSample(s);
    const gain = (mode >= 0.5 ? 2.4 : 1.8) + dist * 24.0;
    const x = (pre / ref) * gain;
    const clipped = softClip(x, 1.8) * 0.7 + Math.tanh(x * 1.6) * 0.3;
    return tone.processSample(clipped * ref * 0.85) * trim;
  }

  private getTrim(levelDb: number): number {
    if (levelDb !== this.lastLevelDb) {
      this.lastLevelDb = levelDb;
      this.cachedTrim = Math.pow(10, levelDb / 20);
    }
    return this.cachedTrim;
  }

  public processMono(sample: number, turboMode: number, dist: number, levelDb: number): number {
    return this.shapeSample(sample, this.turboMidL, this.toneL, dist, turboMode, this.getTrim(levelDb));
  }

  public process(inL: number, inR: number, turboMode: number, dist: number, levelDb: number, out: StereoSamplePair): void {
    const trim = this.getTrim(levelDb);
    out.left = this.shapeSample(inL, this.turboMidL, this.toneL, dist, turboMode, trim);
    out.right = this.shapeSample(inR, this.turboMidR, this.toneR, dist, turboMode, trim);
  }
}

/**
 * 4. BOSS HM-2 Heavy Metal (1983) — Extreme clipping + signature Low/High Chainsaw EQ.
 */
export class BossHm2Dsp {
  private readonly lowEqL: BiquadFilter;
  private readonly lowEqR: BiquadFilter;
  private readonly midSawL: BiquadFilter;
  private readonly midSawR: BiquadFilter;
  private readonly highEqL: BiquadFilter;
  private readonly highEqR: BiquadFilter;
  private readonly dcBlocker: StereoDcBlocker;
  private static readonly TANH_004 = Math.tanh(0.04);
  private lastLow = -1;
  private lastHigh = -1;
  private lastLevelDb = Number.NaN;
  private cachedTrim = 1;

  constructor(sampleRate: number) {
    this.lowEqL = new BiquadFilter(sampleRate);
    this.lowEqR = new BiquadFilter(sampleRate);
    this.midSawL = new BiquadFilter(sampleRate);
    this.midSawR = new BiquadFilter(sampleRate);
    this.highEqL = new BiquadFilter(sampleRate);
    this.highEqR = new BiquadFilter(sampleRate);
    this.dcBlocker = new StereoDcBlocker(sampleRate);
    this.configure(0.85, 0.85, true);
  }

  public configure(lowEq: number, highEq: number, immediate = false): void {
    const l = Math.max(0, Math.min(1, lowEq));
    const h = Math.max(0, Math.min(1, highEq));
    if (!immediate && Math.abs(l - this.lastLow) < 0.005 && Math.abs(h - this.lastHigh) < 0.005) return;
    this.lastLow = l;
    this.lastHigh = h;

    const lowDb = -8 + l * 22; // -8 to +14 dB @ 92 Hz
    const sawDb = -4 + h * 18; // iconic 1.15 kHz HM-2 grind
    const highDb = -8 + h * 20; // high edge @ 3.1 kHz
    this.lowEqL.setParameters('peaking', 92, 0.9, lowDb, immediate);
    this.lowEqR.setParameters('peaking', 92, 0.9, lowDb, immediate);
    this.midSawL.setParameters('peaking', 1150, 1.4, sawDb, immediate);
    this.midSawR.setParameters('peaking', 1150, 1.4, sawDb, immediate);
    this.highEqL.setParameters('peaking', 3100, 1.1, highDb, immediate);
    this.highEqR.setParameters('peaking', 3100, 1.1, highDb, immediate);
  }

  public reset(): void {
    this.lowEqL.resetState();
    this.lowEqR.resetState();
    this.midSawL.resetState();
    this.midSawR.resetState();
    this.highEqL.resetState();
    this.highEqR.resetState();
    this.dcBlocker.reset();
  }

  private shapeSample(
    s: number,
    isLeft: boolean,
    lowF: BiquadFilter,
    sawF: BiquadFilter,
    highF: BiquadFilter,
    dist: number,
    trim: number
  ): number {
    const ref = NOMINAL_0VU_INTERNAL * 1.3;
    const x = (s / ref) * (3.0 + dist * 34.0);
    // Double cascaded hard op-amp clip
    const st1 = Math.tanh(x);
    const st2 = Math.tanh(st1 * 2.4 + 0.04) - BossHm2Dsp.TANH_004;
    const eq = highF.processSample(sawF.processSample(lowF.processSample(st2 * ref * 0.65)));
    const limited = Math.tanh(eq / (ref * 2.4)) * (ref * 2.4) * trim;
    return isLeft ? this.dcBlocker.processL(limited) : this.dcBlocker.processR(limited);
  }

  private getTrim(levelDb: number): number {
    if (levelDb !== this.lastLevelDb) {
      this.lastLevelDb = levelDb;
      this.cachedTrim = Math.pow(10, levelDb / 20);
    }
    return this.cachedTrim;
  }

  public processMono(sample: number, dist: number, levelDb: number): number {
    return this.shapeSample(sample, true, this.lowEqL, this.midSawL, this.highEqL, dist, this.getTrim(levelDb));
  }

  public process(inL: number, inR: number, dist: number, levelDb: number, out: StereoSamplePair): void {
    const trim = this.getTrim(levelDb);
    out.left = this.shapeSample(inL, true, this.lowEqL, this.midSawL, this.highEqL, dist, trim);
    out.right = this.shapeSample(inR, false, this.lowEqR, this.midSawR, this.highEqR, dist, trim);
  }
}

/**
 * 5. EHX Russian Big Muff (1990) — Dense green-Russian fuzz, abundant bass, long sustain, scoop Tone.
 */
export class EhxRussianBigMuffDsp {
  private readonly lowBoostL: BiquadFilter;
  private readonly lowBoostR: BiquadFilter;
  private readonly toneLpL: BiquadFilter;
  private readonly toneLpR: BiquadFilter;
  private readonly toneHpL: BiquadFilter;
  private readonly toneHpR: BiquadFilter;
  private lastLevelDb = Number.NaN;
  private cachedTrim = 1;

  constructor(sampleRate: number) {
    this.lowBoostL = new BiquadFilter(sampleRate);
    this.lowBoostR = new BiquadFilter(sampleRate);
    this.toneLpL = new BiquadFilter(sampleRate);
    this.toneLpR = new BiquadFilter(sampleRate);
    this.toneHpL = new BiquadFilter(sampleRate);
    this.toneHpR = new BiquadFilter(sampleRate);

    this.lowBoostL.setParameters('lowshelf', 140, 0.707, 4.5, true);
    this.lowBoostR.setParameters('lowshelf', 140, 0.707, 4.5, true);
    this.toneLpL.setParameters('lowpass', 480, 0.65, 0, true);
    this.toneLpR.setParameters('lowpass', 480, 0.65, 0, true);
    this.toneHpL.setParameters('highpass', 1250, 0.65, 0, true);
    this.toneHpR.setParameters('highpass', 1250, 0.65, 0, true);
  }

  public reset(): void {
    this.lowBoostL.resetState();
    this.lowBoostR.resetState();
    this.toneLpL.resetState();
    this.toneLpR.resetState();
    this.toneHpL.resetState();
    this.toneHpR.resetState();
  }

  private shapeSample(
    s: number,
    lowB: BiquadFilter,
    lp: BiquadFilter,
    hp: BiquadFilter,
    sustain: number,
    tone: number,
    trim: number
  ): number {
    const ref = NOMINAL_0VU_INTERNAL * 1.4;
    const bassHeavy = lowB.processSample(s);
    const x1 = (bassHeavy / ref) * (2.5 + sustain * 32.0);
    // Two cascaded Muff clipping gain stages
    const stage1 = Math.tanh(x1);
    const stage2 = Math.tanh(stage1 * (2.6 + sustain * 3.5));
    const lpSig = lp.processSample(stage2);
    const hpSig = hp.processSample(stage2);
    // Passive Muff tone stack crossfade (creates natural midrange scoop at 0.5)
    const t = Math.max(0, Math.min(1, tone));
    const voiced = lpSig * (1 - t) * 1.25 + hpSig * t * 1.15;
    return voiced * ref * 0.9 * trim;
  }

  private getTrim(levelDb: number): number {
    if (levelDb !== this.lastLevelDb) {
      this.lastLevelDb = levelDb;
      this.cachedTrim = Math.pow(10, levelDb / 20);
    }
    return this.cachedTrim;
  }

  public processMono(sample: number, sustain: number, tone: number, levelDb: number): number {
    return this.shapeSample(sample, this.lowBoostL, this.toneLpL, this.toneHpL, sustain, tone, this.getTrim(levelDb));
  }

  public process(inL: number, inR: number, sustain: number, tone: number, levelDb: number, out: StereoSamplePair): void {
    const trim = this.getTrim(levelDb);
    out.left = this.shapeSample(inL, this.lowBoostL, this.toneLpL, this.toneHpL, sustain, tone, trim);
    out.right = this.shapeSample(inR, this.lowBoostR, this.toneLpR, this.toneHpR, sustain, tone, trim);
  }
}

/**
 * 6. Z.Vex Fuzz Factory (1995) — Experimental oscillating, gated & feedback fuzz.
 */
export class ZvexFuzzFactoryDsp {
  private oscPhase = 0;
  private fbStateL = 0;
  private fbStateR = 0;
  private envL = 0;
  private envR = 0;
  private readonly postToneL: BiquadFilter;
  private readonly postToneR: BiquadFilter;
  private readonly dcBlocker: StereoDcBlocker;
  private readonly envAlpha: number;
  private lastLevelDb = Number.NaN;
  private cachedTrim = 1;

  constructor(private readonly sampleRate: number) {
    this.envAlpha = scaleExpAlphaFrom48k(0.015, sampleRate);
    this.postToneL = new BiquadFilter(sampleRate);
    this.postToneR = new BiquadFilter(sampleRate);
    this.dcBlocker = new StereoDcBlocker(sampleRate);
    this.postToneL.setParameters('lowpass', 4600, 0.75, 0, true);
    this.postToneR.setParameters('lowpass', 4600, 0.75, 0, true);
  }

  public reset(): void {
    this.oscPhase = 0;
    this.fbStateL = 0;
    this.fbStateR = 0;
    this.envL = 0;
    this.envR = 0;
    this.postToneL.resetState();
    this.postToneR.resetState();
    this.dcBlocker.reset();
  }

  private processChannel(
    s: number,
    isLeft: boolean,
    gate: number,
    comp: number,
    drive: number,
    stab: number,
    trim: number
  ): number {
    const ref = NOMINAL_0VU_INTERNAL * 1.4;
    const absIn = Math.abs(s) / ref;
    const env = isLeft
      ? (this.envL += (absIn - this.envL) * this.envAlpha)
      : (this.envR += (absIn - this.envR) * this.envAlpha);

    // Starved voltage instability: when stab < 0.75, controllable oscillation/pitch sag appears
    const instability = Math.max(0, 0.78 - stab) / 0.78;
    if (isLeft) {
      const oscHz = 180 + stab * 950 + env * 420;
      this.oscPhase += (2 * Math.PI * oscHz) / this.sampleRate;
      if (this.oscPhase > 2 * Math.PI) this.oscPhase -= 2 * Math.PI;
    }

    const gateThresh = gate * 0.45;
    const gateFactor = gate > 0.05 ? Math.max(0, Math.min(1, (env - gateThresh * 0.5) / Math.max(0.04, gateThresh * 0.6))) : 1;

    const fb = isLeft ? this.fbStateL : this.fbStateR;
    const sag = 1.0 - comp * 0.55 * Math.min(1, env);
    const oscInject = instability * 0.22 * Math.sin(this.oscPhase) * (1 - Math.min(0.85, env * 0.9));
    const gain = 2.0 + drive * 36.0;
    const x = ((s / ref) * sag + fb * (0.35 * instability + 0.12) + oscInject) * gain;
    const fuzzed = diodeAsymClip(x + comp * 0.25, 1.4, 0.9) - diodeAsymClip(comp * 0.25, 1.4, 0.9);
    const gated = fuzzed * (gate > 0.05 ? gateFactor : 1);

    if (isLeft) {
      this.fbStateL = gated * 0.45;
      return this.dcBlocker.processL(this.postToneL.processSample(gated * ref * 0.85) * trim);
    } else {
      this.fbStateR = gated * 0.45;
      return this.dcBlocker.processR(this.postToneR.processSample(gated * ref * 0.85) * trim);
    }
  }

  private getTrim(levelDb: number): number {
    if (levelDb !== this.lastLevelDb) {
      this.lastLevelDb = levelDb;
      this.cachedTrim = Math.pow(10, levelDb / 20);
    }
    return this.cachedTrim;
  }

  public processMono(sample: number, gate: number, comp: number, drive: number, stab: number, levelDb: number): number {
    return this.processChannel(sample, true, gate, comp, drive, stab, this.getTrim(levelDb));
  }

  public process(
    inL: number,
    inR: number,
    gate: number,
    comp: number,
    drive: number,
    stab: number,
    levelDb: number,
    out: StereoSamplePair
  ): void {
    const trim = this.getTrim(levelDb);
    out.left = this.processChannel(inL, true, gate, comp, drive, stab, trim);
    out.right = this.processChannel(inR, false, gate, comp, drive, stab, trim);
  }
}

/**
 * 7. Marshall ShredMaster (1991) — High-gain British distortion with Bass, Contour, Treble.
 */
export class MarshallShredMasterDsp {
  private readonly bassL: BiquadFilter;
  private readonly bassR: BiquadFilter;
  private readonly contourL: BiquadFilter;
  private readonly contourR: BiquadFilter;
  private readonly trebleL: BiquadFilter;
  private readonly trebleR: BiquadFilter;
  private readonly dcBlocker: StereoDcBlocker;
  private static readonly TANH_005 = Math.tanh(0.05);
  private lastBass = -1;
  private lastContour = -1;
  private lastTreble = -1;
  private lastLevelDb = Number.NaN;
  private cachedTrim = 1;

  constructor(sampleRate: number) {
    this.bassL = new BiquadFilter(sampleRate);
    this.bassR = new BiquadFilter(sampleRate);
    this.contourL = new BiquadFilter(sampleRate);
    this.contourR = new BiquadFilter(sampleRate);
    this.trebleL = new BiquadFilter(sampleRate);
    this.trebleR = new BiquadFilter(sampleRate);
    this.dcBlocker = new StereoDcBlocker(sampleRate);
    this.configure(0.6, 0.5, 0.6, true);
  }

  public configure(bass: number, contour: number, treble: number, immediate = false): void {
    const b = Math.max(0, Math.min(1, bass));
    const c = Math.max(0, Math.min(1, contour));
    const t = Math.max(0, Math.min(1, treble));
    if (
      !immediate &&
      Math.abs(b - this.lastBass) < 0.005 &&
      Math.abs(c - this.lastContour) < 0.005 &&
      Math.abs(t - this.lastTreble) < 0.005
    ) {
      return;
    }
    this.lastBass = b;
    this.lastContour = c;
    this.lastTreble = t;

    this.bassL.setParameters('lowshelf', 140, 0.707, -6 + b * 14, immediate);
    this.bassR.setParameters('lowshelf', 140, 0.707, -6 + b * 14, immediate);
    // Contour sweeps midrange scoop vs punch
    const contourFreq = 350 + c * 1150;
    const contourGain = 4.5 - c * 14.5;
    this.contourL.setParameters('peaking', contourFreq, 1.1, contourGain, immediate);
    this.contourR.setParameters('peaking', contourFreq, 1.1, contourGain, immediate);
    this.trebleL.setParameters('highshelf', 2800, 0.707, -6 + t * 13, immediate);
    this.trebleR.setParameters('highshelf', 2800, 0.707, -6 + t * 13, immediate);
  }

  public reset(): void {
    this.bassL.resetState();
    this.bassR.resetState();
    this.contourL.resetState();
    this.contourR.resetState();
    this.trebleL.resetState();
    this.trebleR.resetState();
    this.dcBlocker.reset();
  }

  private shapeSample(
    s: number,
    isLeft: boolean,
    bassF: BiquadFilter,
    contF: BiquadFilter,
    trebF: BiquadFilter,
    gainCtrl: number,
    trim: number
  ): number {
    const ref = NOMINAL_0VU_INTERNAL * 1.4;
    const x = (s / ref) * (2.0 + gainCtrl * 28.0);
    const st1 = Math.tanh(x * 0.85);
    const st2 = Math.tanh(st1 * 2.2 + 0.05) - MarshallShredMasterDsp.TANH_005;
    const shaped = trebF.processSample(contF.processSample(bassF.processSample(st2 * ref * 0.85))) * trim;
    return isLeft ? this.dcBlocker.processL(shaped) : this.dcBlocker.processR(shaped);
  }

  private getTrim(levelDb: number): number {
    if (levelDb !== this.lastLevelDb) {
      this.lastLevelDb = levelDb;
      this.cachedTrim = Math.pow(10, levelDb / 20);
    }
    return this.cachedTrim;
  }

  public processMono(sample: number, gain: number, levelDb: number): number {
    return this.shapeSample(sample, true, this.bassL, this.contourL, this.trebleL, gain, this.getTrim(levelDb));
  }

  public process(inL: number, inR: number, gain: number, levelDb: number, out: StereoSamplePair): void {
    const trim = this.getTrim(levelDb);
    out.left = this.shapeSample(inL, true, this.bassL, this.contourL, this.trebleL, gain, trim);
    out.right = this.shapeSample(inR, false, this.bassR, this.contourR, this.trebleR, gain, trim);
  }
}

/**
 * 8. DOD FX69 Grunge (1993) — Compressed, hyper-saturated distortion with Butt & Face EQ.
 */
export class DodFx69GrungeDsp {
  private readonly buttL: BiquadFilter;
  private readonly buttR: BiquadFilter;
  private readonly faceL: BiquadFilter;
  private readonly faceR: BiquadFilter;
  private compEnvL = 0;
  private compEnvR = 0;
  private readonly envAlpha: number;
  private lastButt = -1;
  private lastFace = -1;
  private lastLevelDb = Number.NaN;
  private cachedTrim = 1;

  constructor(sampleRate: number) {
    this.envAlpha = scaleExpAlphaFrom48k(0.02, sampleRate);
    this.buttL = new BiquadFilter(sampleRate);
    this.buttR = new BiquadFilter(sampleRate);
    this.faceL = new BiquadFilter(sampleRate);
    this.faceR = new BiquadFilter(sampleRate);
    this.configure(0.65, 0.7, true);
  }

  public configure(butt: number, face: number, immediate = false): void {
    const b = Math.max(0, Math.min(1, butt));
    const f = Math.max(0, Math.min(1, face));
    if (!immediate && Math.abs(b - this.lastButt) < 0.005 && Math.abs(f - this.lastFace) < 0.005) return;
    this.lastButt = b;
    this.lastFace = f;

    this.buttL.setParameters('lowshelf', 120, 0.707, -6 + b * 15, immediate);
    this.buttR.setParameters('lowshelf', 120, 0.707, -6 + b * 15, immediate);
    this.faceL.setParameters('peaking', 2600, 1.1, -6 + f * 15, immediate);
    this.faceR.setParameters('peaking', 2600, 1.1, -6 + f * 15, immediate);
  }

  public reset(): void {
    this.buttL.resetState();
    this.buttR.resetState();
    this.faceL.resetState();
    this.faceR.resetState();
    this.compEnvL = 0;
    this.compEnvR = 0;
  }

  private shapeSample(s: number, isLeft: boolean, grunge: number, trim: number): number {
    const ref = NOMINAL_0VU_INTERNAL * 1.3;
    const ax = Math.abs(s) / ref;
    const env = isLeft
      ? (this.compEnvL += (ax - this.compEnvL) * this.envAlpha)
      : (this.compEnvR += (ax - this.compEnvR) * this.envAlpha);
    // Strong pre-compression + harsh dual stage distortion
    const compGain = 1.0 / (0.25 + env * 1.6);
    const x = (s / ref) * compGain * (3.5 + grunge * 30.0);
    const harsh = Math.tanh(x) * 0.55 + Math.max(-0.85, Math.min(0.85, x * 0.5)) * 0.45;
    const eq = isLeft
      ? this.faceL.processSample(this.buttL.processSample(harsh * ref * 0.75))
      : this.faceR.processSample(this.buttR.processSample(harsh * ref * 0.75));
    return eq * trim;
  }

  private getTrim(levelDb: number): number {
    if (levelDb !== this.lastLevelDb) {
      this.lastLevelDb = levelDb;
      this.cachedTrim = Math.pow(10, levelDb / 20);
    }
    return this.cachedTrim;
  }

  public processMono(sample: number, grunge: number, levelDb: number): number {
    return this.shapeSample(sample, true, grunge, this.getTrim(levelDb));
  }

  public process(inL: number, inR: number, grunge: number, levelDb: number, out: StereoSamplePair): void {
    const trim = this.getTrim(levelDb);
    out.left = this.shapeSample(inL, true, grunge, trim);
    out.right = this.shapeSample(inR, false, grunge, trim);
  }
}

/**
 * 9. Z.Vex Woolly Mammoth — Sub-heavy bass fuzz with Pinch (PWM/gate) & Wool EQ.
 */
export class ZvexWoollyMammothDsp {
  private readonly subKeepL: BiquadFilter;
  private readonly subKeepR: BiquadFilter;
  private readonly eqFilterL: BiquadFilter;
  private readonly eqFilterR: BiquadFilter;
  private readonly dcBlocker: StereoDcBlocker;
  private envL = 0;
  private envR = 0;
  private readonly envAlpha: number;
  private lastEq = -1;
  private lastLevelDb = Number.NaN;
  private cachedTrim = 1;

  constructor(sampleRate: number) {
    this.envAlpha = scaleExpAlphaFrom48k(0.012, sampleRate);
    this.subKeepL = new BiquadFilter(sampleRate);
    this.subKeepR = new BiquadFilter(sampleRate);
    this.eqFilterL = new BiquadFilter(sampleRate);
    this.eqFilterR = new BiquadFilter(sampleRate);
    this.dcBlocker = new StereoDcBlocker(sampleRate);

    this.subKeepL.setParameters('lowshelf', 110, 0.707, 6.5, true);
    this.subKeepR.setParameters('lowshelf', 110, 0.707, 6.5, true);
    this.configure(0.55, true);
  }

  public configure(eqControl: number, immediate = false): void {
    const eq = Math.max(0, Math.min(1, eqControl));
    if (!immediate && Math.abs(eq - this.lastEq) < 0.005) return;
    this.lastEq = eq;
    const hz = 420 + eq * 4200;
    this.eqFilterL.setParameters('lowpass', hz, 0.8, 0, immediate);
    this.eqFilterR.setParameters('lowpass', hz, 0.8, 0, immediate);
  }

  public reset(): void {
    this.subKeepL.resetState();
    this.subKeepR.resetState();
    this.eqFilterL.resetState();
    this.eqFilterR.resetState();
    this.dcBlocker.reset();
    this.envL = 0;
    this.envR = 0;
  }

  private shapeSample(s: number, isLeft: boolean, pinch: number, wool: number, trim: number): number {
    const ref = NOMINAL_0VU_INTERNAL * 1.4;
    const sub = isLeft ? this.subKeepL.processSample(s) : this.subKeepR.processSample(s);
    const absIn = Math.abs(sub) / ref;
    const env = isLeft
      ? (this.envL += (absIn - this.envL) * this.envAlpha)
      : (this.envR += (absIn - this.envR) * this.envAlpha);

    // Pinch adds pulse-width duty asymmetry + gated snap
    const gateScale = pinch > 0.15 ? Math.max(0, Math.min(1, (env - pinch * 0.06) / Math.max(0.03, pinch * 0.1))) : 1;
    const bias = pinch * 0.85;
    const x = (sub / ref) * (4.0 + wool * 38.0);
    const fuzzed = (Math.tanh(x + bias) - Math.tanh(bias)) * gateScale;
    const outSig = isLeft
      ? this.dcBlocker.processL(this.eqFilterL.processSample(fuzzed * ref * 0.9) * trim)
      : this.dcBlocker.processR(this.eqFilterR.processSample(fuzzed * ref * 0.9) * trim);
    return outSig;
  }

  private getTrim(levelDb: number): number {
    if (levelDb !== this.lastLevelDb) {
      this.lastLevelDb = levelDb;
      this.cachedTrim = Math.pow(10, levelDb / 20);
    }
    return this.cachedTrim;
  }

  public processMono(sample: number, pinch: number, wool: number, levelDb: number): number {
    return this.shapeSample(sample, true, pinch, wool, this.getTrim(levelDb));
  }

  public process(inL: number, inR: number, pinch: number, wool: number, levelDb: number, out: StereoSamplePair): void {
    const trim = this.getTrim(levelDb);
    out.left = this.shapeSample(inL, true, pinch, wool, trim);
    out.right = this.shapeSample(inR, false, pinch, wool, trim);
  }
}
