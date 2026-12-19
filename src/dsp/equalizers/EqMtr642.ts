import { CalibratedParam, param } from '../../machines/Machine';
import { BiquadFilter } from '../filters/BiquadFilter';

/**
 * Ecualizador fijo de 3 bandas propio de la mezcladora **MTR 6-4-2 (1984)**.
 *
 * Fuente documental: Ian Gilby, «MTR 6-4-2 Mixer», Home & Studio Recording, junio de 1984.
 * - LOW: 80 Hz shelving (VERIFIED).
 * - MID: 2 kHz banda ancha (VERIFIED).
 * - HIGH: 12 kHz shelving (VERIFIED).
 * - Rango aproximado publicado: ~±15–18 dB (APPROXIMATION; implementado ±18 dB).
 * - Factor Q, pendientes y curvas exactas: APPROXIMATION.
 * - NO copia el EQ de Yamaha MM30 ni de otros mixers.
 */
export interface Mtr642EqSpec {
  readonly modelId: 'mtr-642';
  readonly lowFreqHz: CalibratedParam<number>;
  readonly midFreqHz: CalibratedParam<number>;
  readonly highFreqHz: CalibratedParam<number>;
  readonly gainRangeDb: CalibratedParam<number>;
  readonly approxMidQ: CalibratedParam<number>;
  readonly approxShelfQ: CalibratedParam<number>;
}

export const MTR_642_EQ_SPEC: Mtr642EqSpec = {
  modelId: 'mtr-642',
  lowFreqHz: param(80, 'VERIFIED', 'Home & Studio Recording (junio 1984): graves 80 Hz shelving'),
  midFreqHz: param(2000, 'VERIFIED', 'Home & Studio Recording (junio 1984): medios 2 kHz banda ancha'),
  highFreqHz: param(12000, 'VERIFIED', 'Home & Studio Recording (junio 1984): agudos 12 kHz shelving'),
  gainRangeDb: param(18, 'APPROXIMATION', 'Rango documentado ~±15–18 dB en reseñas (HSR junio 1984 / OTT mayo 1985); implementado ±18 dB'),
  approxMidQ: param(0.65, 'APPROXIMATION', 'Banda ancha descrita en reseña; Q exacto pendiente de esquema'),
  approxShelfQ: param(0.65, 'APPROXIMATION', 'Pendiente shelving suave; curva exacta pendiente de esquema'),
};

const HIGH_SHELF_FIT_POINTS = 14;
const HIGH_SHELF_LM_ITERS = 12;
const HIGH_SHELF_LM_EPS = 1e-5;

function sanitizeClampedDb(value: number, maxDb: number): number {
  if (Number.isNaN(value)) return 0;
  if (value === Infinity) return maxDb;
  if (value === -Infinity) return -maxDb;
  return Math.max(-maxDb, Math.min(maxDb, value));
}

function mapAnalogQuadraticRoots(c2: number, c1: number, c0: number, dt: number): [number, number] {
  const b = c1 / c2;
  const c = c0 / c2;
  const disc = b * b - 4 * c;
  if (disc < 0) {
    const r = Math.exp((-b * 0.5) * dt);
    const theta = Math.sqrt(-disc) * 0.5 * dt;
    return [-2 * r * Math.cos(theta), r * r];
  }
  const sd = Math.sqrt(disc);
  const z1 = Math.exp((-b + sd) * 0.5 * dt);
  const z2 = Math.exp((-b - sd) * 0.5 * dt);
  return [-(z1 + z2), z1 * z2];
}

function analogHighShelfMagSq(freqHz: number, f0Hz: number, q: number, aAmp: number): number {
  // Continuous-time RBJ high-shelf prototype:
  // H(s) = A * (A*s^2 + (sqrt(A)/Q)*s + 1) / (s^2 + (sqrt(A)/Q)*s + A), s = j * freq / f0
  const w = freqHz / f0Hz;
  const w2 = w * w;
  const mid2 = (aAmp / (q * q)) * w2;
  const numRe = 1 - aAmp * w2;
  const denRe = aAmp - w2;
  return (aAmp * aAmp * (numRe * numRe + mid2)) / (denRe * denRe + mid2);
}

/**
 * Solves a strictly stable, minimum-phase 4x4 normal equation (in-place on scratch buffers)
 * for the damped Gauss-Newton decramped HIGH 12 kHz shelf coefficient fit.
 */
function solveLinear4x4(mat: Float64Array, rhs: Float64Array, out: Float64Array, aug: Float64Array): boolean {
  for (let r = 0; r < 4; r++) {
    const base = r * 5;
    aug[base] = mat[r * 4];
    aug[base + 1] = mat[r * 4 + 1];
    aug[base + 2] = mat[r * 4 + 2];
    aug[base + 3] = mat[r * 4 + 3];
    aug[base + 4] = rhs[r];
  }
  for (let i = 0; i < 4; i++) {
    let piv = i;
    let maxAbs = Math.abs(aug[i * 5 + i]);
    for (let r = i + 1; r < 4; r++) {
      const v = Math.abs(aug[r * 5 + i]);
      if (v > maxAbs) {
        maxAbs = v;
        piv = r;
      }
    }
    if (maxAbs < 1e-14) return false;
    if (piv !== i) {
      for (let c = i; c < 5; c++) {
        const tmp = aug[i * 5 + c];
        aug[i * 5 + c] = aug[piv * 5 + c];
        aug[piv * 5 + c] = tmp;
      }
    }
    const diag = aug[i * 5 + i];
    for (let c = i; c < 5; c++) aug[i * 5 + c] /= diag;
    for (let r = 0; r < 4; r++) {
      if (r === i) continue;
      const factor = aug[r * 5 + i];
      for (let c = i; c < 5; c++) aug[r * 5 + c] -= factor * aug[i * 5 + c];
    }
  }
  out[0] = aug[4];
  out[1] = aug[9];
  out[2] = aug[14];
  out[3] = aug[19];
  return true;
}

export class EqMtr642 {
  public readonly modelId = 'mtr-642' as const;
  private readonly sampleRate: number;
  private readonly lowFilter: BiquadFilter;
  private readonly midFilter: BiquadFilter;
  private readonly highFilter: BiquadFilter;
  private lowDb = 0;
  private midDb = 0;
  private highDb = 0;
  private lastComputedHighDb = 0;
  private highCoeffsValid = false;
  private highB0 = 1;
  private highB1 = 0;
  private highB2 = 0;
  private highA1 = 0;
  private highA2 = 0;
  private active = false;

  // D4: Per-instance preallocated tables & scratch buffers for decramped HIGH 12 kHz shelf solver (zero alloc in setBands).
  private readonly hsFreqs = new Float64Array(HIGH_SHELF_FIT_POINTS);
  private readonly hsCos1 = new Float64Array(HIGH_SHELF_FIT_POINTS);
  private readonly hsSin1 = new Float64Array(HIGH_SHELF_FIT_POINTS);
  private readonly hsCos2 = new Float64Array(HIGH_SHELF_FIT_POINTS);
  private readonly hsSin2 = new Float64Array(HIGH_SHELF_FIT_POINTS);
  private readonly hsTargets = new Float64Array(HIGH_SHELF_FIT_POINTS);
  private readonly hsRes0 = new Float64Array(HIGH_SHELF_FIT_POINTS);
  private readonly hsRes1 = new Float64Array(HIGH_SHELF_FIT_POINTS);
  private readonly hsJac = new Float64Array(4 * HIGH_SHELF_FIT_POINTS);
  private readonly hsJtj = new Float64Array(16);
  private readonly hsJtr = new Float64Array(4);
  private readonly hsStep = new Float64Array(4);
  private readonly hsAug = new Float64Array(20);

  constructor(sampleRate: number) {
    const sr = Math.max(8000, Number.isFinite(sampleRate) ? sampleRate : 48000);
    this.sampleRate = sr;
    this.lowFilter = new BiquadFilter(sr);
    this.midFilter = new BiquadFilter(sr);
    this.highFilter = new BiquadFilter(sr);

    const maxFitFreq = Math.min(20000, sr * 0.48);
    const minFitFreq = Math.min(500, maxFitFreq * 0.1);
    for (let i = 0; i < HIGH_SHELF_FIT_POINTS; i++) {
      const f = minFitFreq * Math.pow(maxFitFreq / minFitFreq, i / (HIGH_SHELF_FIT_POINTS - 1));
      this.hsFreqs[i] = f;
      const w = (2 * Math.PI * f) / sr;
      this.hsCos1[i] = Math.cos(w);
      this.hsSin1[i] = Math.sin(w);
      this.hsCos2[i] = Math.cos(2 * w);
      this.hsSin2[i] = Math.sin(2 * w);
    }

    this.setBands(0, 0, 0, true);
  }

  private evalHighShelfFitError(b1: number, b2: number, a1: number, a2: number, outRes: Float64Array): number {
    // Enforce exact 0 dB DC gain: b0 + b1 + b2 = 1 + a1 + a2.
    const b0 = 1 + a1 + a2 - b1 - b2;
    if (!Number.isFinite(b0) || b0 <= 0.05 || Math.abs(a2) >= 0.96 || Math.abs(a1) >= 1 + a2) {
      return 1e12;
    }
    const rb = b2 / b0;
    if (Math.abs(rb) >= 0.99 || Math.abs(b1 / b0) >= 1 + rb) {
      return 1e12;
    }
    let sumSq = 0;
    const c1 = this.hsCos1;
    const s1 = this.hsSin1;
    const c2 = this.hsCos2;
    const s2 = this.hsSin2;
    const tgt = this.hsTargets;
    for (let i = 0; i < HIGH_SHELF_FIT_POINTS; i++) {
      const nr = b0 + b1 * c1[i] + b2 * c2[i];
      const ni = -(b1 * s1[i] + b2 * s2[i]);
      const dr = 1 + a1 * c1[i] + a2 * c2[i];
      const di = -(a1 * s1[i] + a2 * s2[i]);
      const magDb = 10 * Math.log10(Math.max((nr * nr + ni * ni) / (dr * dr + di * di), 1e-24));
      const d = magDb - tgt[i];
      outRes[i] = d;
      sumSq += d * d;
    }
    return sumSq;
  }

  private computeDecrampedHighShelf(gainDb: number): void {
    if (this.highCoeffsValid && gainDb === this.lastComputedHighDb) return;
    this.lastComputedHighDb = gainDb;
    this.highCoeffsValid = true;

    if (Math.abs(gainDb) < 1e-9) {
      this.highB0 = 1;
      this.highB1 = 0;
      this.highB2 = 0;
      this.highA1 = 0;
      this.highA2 = 0;
      return;
    }

    const isCut = gainDb < 0;
    const absGainDb = Math.abs(gainDb);
    const f0 = MTR_642_EQ_SPEC.highFreqHz.value;
    const q = MTR_642_EQ_SPEC.approxShelfQ.value;
    const aAmp = Math.pow(10, absGainDb / 40);
    const w0 = 2 * Math.PI * f0;
    const dt = 1 / this.sampleRate;

    // Seed from exact impulse-invariant pole/zero mapping (guaranteed stable & monotonic).
    const [a1Seed, a2Seed] = mapAnalogQuadraticRoots(1, (Math.sqrt(aAmp) / q) * w0, aAmp * w0 * w0, dt);
    const [z1Seed, z2Seed] = mapAnalogQuadraticRoots(aAmp, (Math.sqrt(aAmp) / q) * w0, w0 * w0, dt);
    const kSeed = (1 + a1Seed + a2Seed) / (1 + z1Seed + z2Seed);
    let b1 = z1Seed * kSeed;
    let b2 = z2Seed * kSeed;
    let a1 = a1Seed;
    let a2 = a2Seed;

    // Refine with bounded damped Gauss-Newton against the continuous-time RBJ high-shelf prototype
    // to eliminate Nyquist cramping while preserving exact 0 dB DC gain and boost/cut symmetry.
    if (f0 < this.sampleRate * 0.49) {
      for (let i = 0; i < HIGH_SHELF_FIT_POINTS; i++) {
        this.hsTargets[i] = 10 * Math.log10(analogHighShelfMagSq(this.hsFreqs[i], f0, q, aAmp));
      }

      const r0 = this.hsRes0;
      const r1 = this.hsRes1;
      const jac = this.hsJac;
      const jtj = this.hsJtj;
      const jtr = this.hsJtr;
      const step = this.hsStep;
      let curErr = this.evalHighShelfFitError(b1, b2, a1, a2, r0);
      let lambda = 1e-2;
      const eps = HIGH_SHELF_LM_EPS;

      for (let it = 0; it < HIGH_SHELF_LM_ITERS; it++) {
        // Column 0: b1, 1: b2, 2: a1, 3: a2
        this.evalHighShelfFitError(b1 + eps, b2, a1, a2, r1);
        for (let i = 0; i < HIGH_SHELF_FIT_POINTS; i++) jac[i] = (r1[i] - r0[i]) / eps;

        this.evalHighShelfFitError(b1, b2 + eps, a1, a2, r1);
        for (let i = 0; i < HIGH_SHELF_FIT_POINTS; i++) jac[HIGH_SHELF_FIT_POINTS + i] = (r1[i] - r0[i]) / eps;

        this.evalHighShelfFitError(b1, b2, a1 + eps, a2, r1);
        for (let i = 0; i < HIGH_SHELF_FIT_POINTS; i++) jac[2 * HIGH_SHELF_FIT_POINTS + i] = (r1[i] - r0[i]) / eps;

        this.evalHighShelfFitError(b1, b2, a1, a2 + eps, r1);
        for (let i = 0; i < HIGH_SHELF_FIT_POINTS; i++) jac[3 * HIGH_SHELF_FIT_POINTS + i] = (r1[i] - r0[i]) / eps;

        jtj.fill(0);
        jtr.fill(0);
        for (let j = 0; j < 4; j++) {
          const jBase = j * HIGH_SHELF_FIT_POINTS;
          let s = 0;
          for (let i = 0; i < HIGH_SHELF_FIT_POINTS; i++) s += jac[jBase + i] * r0[i];
          jtr[j] = -s;
          for (let k = j; k < 4; k++) {
            const kBase = k * HIGH_SHELF_FIT_POINTS;
            let m = 0;
            for (let i = 0; i < HIGH_SHELF_FIT_POINTS; i++) m += jac[jBase + i] * jac[kBase + i];
            jtj[j * 4 + k] = m;
            jtj[k * 4 + j] = m;
          }
          jtj[j * 4 + j] += lambda * (jtj[j * 4 + j] + 1);
        }

        if (!solveLinear4x4(jtj, jtr, step, this.hsAug)) break;
        const nb1 = b1 + step[0];
        const nb2 = b2 + step[1];
        const na1 = a1 + step[2];
        const na2 = a2 + step[3];
        const newErr = this.evalHighShelfFitError(nb1, nb2, na1, na2, r1);
        if (newErr < curErr) {
          b1 = nb1;
          b2 = nb2;
          a1 = na1;
          a2 = na2;
          curErr = newErr;
          r0.set(r1);
          lambda *= 0.3;
        } else {
          lambda *= 5.0;
        }
      }
    }

    const b0 = 1 + a1 + a2 - b1 - b2;
    if (!isCut) {
      this.highB0 = b0;
      this.highB1 = b1;
      this.highB2 = b2;
      this.highA1 = a1;
      this.highA2 = a2;
    } else {
      // Exact reciprocal swap yields machine-precision symmetric boost/cut magnitude response.
      const invB0 = 1 / b0;
      this.highB0 = invB0;
      this.highB1 = a1 * invB0;
      this.highB2 = a2 * invB0;
      this.highA1 = b1 * invB0;
      this.highA2 = b2 * invB0;
    }
  }

  public setBands(lowDb: number, midDb: number, highDb: number, immediate = false): void {
    const maxDb = MTR_642_EQ_SPEC.gainRangeDb.value;
    const l = sanitizeClampedDb(lowDb, maxDb);
    const m = sanitizeClampedDb(midDb, maxDb);
    const h = sanitizeClampedDb(highDb, maxDb);

    if (!immediate && l === this.lowDb && m === this.midDb && h === this.highDb) return;
    this.lowDb = l;
    this.midDb = m;
    this.highDb = h;

    const isNeutral = Math.abs(l) <= 0.01 && Math.abs(m) <= 0.01 && Math.abs(h) <= 0.01;
    const targetL = isNeutral ? 0 : l;
    const targetM = isNeutral ? 0 : m;
    const targetH = isNeutral ? 0 : h;

    this.lowFilter.setParameters('lowshelf', MTR_642_EQ_SPEC.lowFreqHz.value, MTR_642_EQ_SPEC.approxShelfQ.value, targetL, immediate);
    this.midFilter.setParameters('peaking', MTR_642_EQ_SPEC.midFreqHz.value, MTR_642_EQ_SPEC.approxMidQ.value, targetM, immediate);
    this.computeDecrampedHighShelf(targetH);
    this.highFilter.setCoefficients(this.highB0, this.highB1, this.highB2, this.highA1, this.highA2, immediate);

    if (immediate && isNeutral) {
      // Clear biquad delay lines before bypassing so stale z1/z2 never inject a spike on re-enable
      this.lowFilter.resetState();
      this.midFilter.resetState();
      this.highFilter.resetState();
      this.active = false;
    } else {
      // Keep filters active during live (non-immediate) ramps to/from 0 dB unity pole-zero cancellation
      // so coefficients interpolate smoothly with no click and no frozen z1/z2 state.
      this.active = true;
    }
  }

  public getBands(): { lowDb: number; midDb: number; highDb: number } {
    return { lowDb: this.lowDb, midDb: this.midDb, highDb: this.highDb };
  }

  public reset(): void {
    this.lowFilter.resetState();
    this.midFilter.resetState();
    this.highFilter.resetState();
    if (Math.abs(this.lowDb) <= 0.01 && Math.abs(this.midDb) <= 0.01 && Math.abs(this.highDb) <= 0.01) {
      this.active = false;
    }
  }

  public processSample(x: number): number {
    if (!Number.isFinite(x)) return 0;
    if (!this.active) return x;
    return this.highFilter.processSample(this.midFilter.processSample(this.lowFilter.processSample(x)));
  }
}

