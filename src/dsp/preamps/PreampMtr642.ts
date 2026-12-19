import { scaleExpAlphaFrom48k } from '../../audio/AudioStandard';
import { CalibratedParam, param } from '../../machines/Machine';

/**
 * Preamplificador propio de la mezcladora **MTR 6-4-2 (1984)**.
 *
 * Fuente documental: Ian Gilby, «MTR 6-4-2 Mixer», Home & Studio Recording, junio de 1984.
 * - Entrada jack 50 kΩ apta para micrófonos de alta impedancia (VERIFIED).
 * - Entrada LINE con atenuación nominal de -30 dB en canales 1–2 (VERIFIED).
 * - Control MIC/LINE GAIN por canal (VERIFIED).
 * - Topología interna, transistores/operacionales y headroom exacto: PENDING (null).
 * - Comportamiento analógico suave y piso de ruido modesto: APPROXIMATION.
 * - NO copia circuitos ni firmas de Yamaha MM30, Aria R504 ni Allen & Heath 621.
 */
export interface Mtr642PreampSpec {
  readonly modelId: 'mtr-642';
  readonly inputImpedanceOhms: CalibratedParam<number>;
  readonly ch12LinePadDb: CalibratedParam<number>;
  readonly topology: CalibratedParam<string | null>;
  readonly activeComponents: CalibratedParam<string | null>;
  readonly maxInputHeadroomDb: CalibratedParam<number | null>;
  readonly approxMaxGainDb: CalibratedParam<number>;
  readonly approxNoiseFloorRms: CalibratedParam<number>;
  readonly approxSaturationKnee: CalibratedParam<number>;
}

export const MTR_642_PREAMP_SPEC: Mtr642PreampSpec = {
  modelId: 'mtr-642',
  inputImpedanceOhms: param(50000, 'VERIFIED', 'Home & Studio Recording (junio 1984): entrada jack 50 kΩ'),
  ch12LinePadDb: param(-30, 'VERIFIED', 'Home & Studio Recording (junio 1984): entrada LINE de -30 dB en canales 1–2'),
  topology: param<string | null>(null, 'PENDING', 'Topología exacta de entrada pendiente de esquemático'),
  activeComponents: param<string | null>(null, 'PENDING', 'Operacionales / transistores exactos pendientes de documentación'),
  maxInputHeadroomDb: param<number | null>(null, 'PENDING', 'Headroom medido exacto pendiente de medición en banco'),
  approxMaxGainDb: param(42, 'APPROXIMATION', 'Rango operativo estimado del control MIC/LINE GAIN'),
  approxSaturationKnee: param(1.35, 'APPROXIMATION', 'Saturación suave progresiva de etapa de entrada analógica'),
  approxNoiseFloorRms: param(0.000032, 'APPROXIMATION', 'Piso de ruido propio modesto acorde a la reseña (sencilla, algo ruidosa)'),
};

const MTR_642_BASE_PRNG_SEED = 0x9e3779b9;
/** Exponential gain-smoothing coefficient calibrated at 48 kHz (tau ≈ 5.20 ms). */
const MTR_642_GAIN_SMOOTH_ALPHA_48K = 0.004;
/** Bounded Gaussian tail clamp in standard deviations (keeps variance within < 0.0001 dB). */
const MTR_642_NOISE_SIGMA_CLAMP = 5.0;

// D3: Two-stage polyphase elliptic halfband IIR 4x oversampling (zero heap allocations).
// Stage 1 (1x <-> 2x): 3+3 sections, passband ripple 0.000000 dB (0..20 kHz @ 48 kHz), stopband -73.69 dB (27..48 kHz).
const HB1_A0 = 0.04147056090217089;
const HB1_A1 = 0.33169141569740024;
const HB1_A2 = 0.7197989292749272;
const HB1_B0 = 0.159113362287183;
const HB1_B1 = 0.5274809274963526;
const HB1_B2 = 0.9041378320398247;

// Stage 2 (2x <-> 4x): 2+2 sections, passband ripple 0.000001 dB (0..24 kHz @ 192 kHz), stopband -65.02 dB (68..96 kHz).
const HB2_A0 = 0.03630307414859999;
const HB2_A1 = 0.4543205876718276;
const HB2_B0 = 0.18;
const HB2_B1 = 0.8034355250227965;

function sanitizeClampedRange(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return Math.max(min, Math.min(max, 0));
  if (value === Infinity) return max;
  if (value === -Infinity) return min;
  return Math.max(min, Math.min(max, value));
}

function shapeSoftClip(driven: number, knee: number): number {
  if (Math.abs(driven) < 0.001) return driven;
  return Math.tanh(driven / knee) * knee;
}

export class PreampMtr642 {
  public readonly modelId = 'mtr-642' as const;
  private readonly sampleRate: number;
  private readonly gainSmoothAlpha: number;
  private gainDb = 0;
  private linePadActive = false;
  private linePadLinear = 1;
  private targetCombinedGain = 1;
  private currentCombinedGain = 1;
  private targetNoiseGainMultiplier = 1;
  private currentNoiseGainMultiplier = 1;
  private gainSettled = true;

  // D2: Per-channel deterministic xorshift32 + Box-Muller Gaussian generator state.
  // reset() intentionally does NOT rewind prng or spare so channels never re-synchronize.
  private prng: number;
  private hasNoiseSpare = false;
  private noiseSpare = 0;

  // D3: Scalar allpass delay states for zero-allocation 4x polyphase elliptic halfband oversampling.
  // Stage 1 upsampler A (3 sections) & B (3 sections)
  private u1ax0 = 0; private u1ay0 = 0;
  private u1ax1 = 0; private u1ay1 = 0;
  private u1ax2 = 0; private u1ay2 = 0;
  private u1bx0 = 0; private u1by0 = 0;
  private u1bx1 = 0; private u1by1 = 0;
  private u1bx2 = 0; private u1by2 = 0;
  // Stage 1 downsampler A (3 sections), B (3 sections), and 1-sample branch delay
  private d1ax0 = 0; private d1ay0 = 0;
  private d1ax1 = 0; private d1ay1 = 0;
  private d1ax2 = 0; private d1ay2 = 0;
  private d1bx0 = 0; private d1by0 = 0;
  private d1bx1 = 0; private d1by1 = 0;
  private d1bx2 = 0; private d1by2 = 0;
  private d1Prev = 0;
  // Stage 2 upsampler A (2 sections) & B (2 sections)
  private u2ax0 = 0; private u2ay0 = 0;
  private u2ax1 = 0; private u2ay1 = 0;
  private u2bx0 = 0; private u2by0 = 0;
  private u2bx1 = 0; private u2by1 = 0;
  // Stage 2 downsampler A (2 sections), B (2 sections), and 1-sample branch delay
  private d2ax0 = 0; private d2ay0 = 0;
  private d2ax1 = 0; private d2ay1 = 0;
  private d2bx0 = 0; private d2by0 = 0;
  private d2bx1 = 0; private d2by1 = 0;
  private d2Prev = 0;

  constructor(initialGainDb = 0, isLinePadActive = false, channelIndex = 0, sampleRate = 48000) {
    this.sampleRate = Math.max(8000, Number.isFinite(sampleRate) ? sampleRate : 48000);
    this.gainSmoothAlpha = scaleExpAlphaFrom48k(MTR_642_GAIN_SMOOTH_ALPHA_48K, this.sampleRate);
    // Deterministic uncorrelated per-channel seeds (non-zero for xorshift32).
    const chIdx = Number.isFinite(channelIndex) ? Math.max(0, Math.floor(channelIndex)) : 0;
    const mixed = (MTR_642_BASE_PRNG_SEED ^ Math.imul(chIdx + 1, 0x85ebca6b)) >>> 0;
    const mixed2 = Math.imul(mixed ^ (mixed >>> 15), 0xc2b2ae35) >>> 0;
    const seed = (mixed2 ^ (mixed2 >>> 16)) >>> 0;
    this.prng = seed === 0 ? MTR_642_BASE_PRNG_SEED : seed;
    this.setGainDb(initialGainDb, true);
    this.setLinePadActive(isLinePadActive, true);
  }

  private updateTargets(immediate: boolean): void {
    // Preserve exact -30 dB LINE pad attenuation on the signal. Without schematic data on
    // whether the pad precedes or follows the active gain stage, noise scaling tracks the
    // effective net gain above unity so CH 1–2 LINE at unity (pad -30 dB + gain 30 dB) matches
    // the low-noise line behavior documented in HSR (Dec 1986) while high MIC gain stays noisy.
    const effectiveGainDb = this.linePadActive
      ? Math.max(0, this.gainDb + MTR_642_PREAMP_SPEC.ch12LinePadDb.value)
      : this.gainDb;
    this.targetCombinedGain = Math.pow(10, this.gainDb / 20) * this.linePadLinear;
    this.targetNoiseGainMultiplier = 1 + effectiveGainDb * 0.08;

    if (immediate) {
      this.currentCombinedGain = this.targetCombinedGain;
      this.currentNoiseGainMultiplier = this.targetNoiseGainMultiplier;
      this.gainSettled = true;
    } else {
      this.gainSettled =
        this.currentCombinedGain === this.targetCombinedGain &&
        this.currentNoiseGainMultiplier === this.targetNoiseGainMultiplier;
    }
  }

  public setGainDb(db: number, immediate = false): void {
    const safe = sanitizeClampedRange(db, 0, MTR_642_PREAMP_SPEC.approxMaxGainDb.value);
    this.gainDb = safe;
    this.updateTargets(immediate);
  }

  public setLinePadActive(active: boolean, immediate = false): void {
    // Published -30 dB line input attenuation on channels 1–2 (compensatable by gain)
    this.linePadActive = Boolean(active);
    this.linePadLinear = this.linePadActive ? Math.pow(10, MTR_642_PREAMP_SPEC.ch12LinePadDb.value / 20) : 1;
    this.updateTargets(immediate);
  }

  public isLinePadActive(): boolean {
    return this.linePadActive;
  }

  public getGainDb(): number {
    return this.gainDb;
  }

  public getSampleRate(): number {
    return this.sampleRate;
  }

  private nextUniform01(): number {
    let s = this.prng;
    s ^= (s << 13) >>> 0;
    s ^= s >>> 17;
    s ^= (s << 5) >>> 0;
    this.prng = s >>> 0;
    return (this.prng + 0.5) / 4294967296.0;
  }

  private nextGaussianNoise(): number {
    let z: number;
    if (this.hasNoiseSpare) {
      this.hasNoiseSpare = false;
      z = this.noiseSpare;
    } else {
      const u1 = Math.max(this.nextUniform01(), 1e-12);
      const u2 = this.nextUniform01();
      const mag = Math.sqrt(-2.0 * Math.log(u1));
      const angle = 2.0 * Math.PI * u2;
      z = mag * Math.cos(angle);
      this.noiseSpare = mag * Math.sin(angle);
      this.hasNoiseSpare = true;
    }
    if (z > MTR_642_NOISE_SIGMA_CLAMP) return MTR_642_NOISE_SIGMA_CLAMP;
    if (z < -MTR_642_NOISE_SIGMA_CLAMP) return -MTR_642_NOISE_SIGMA_CLAMP;
    return z;
  }

  private processStage2Subsample(u1Sample: number, knee: number): number {
    // Upsample 2x -> 4x (branch A / B)
    let v = u1Sample;
    let y = HB2_A0 * (v - this.u2ay0) + this.u2ax0; this.u2ax0 = v; this.u2ay0 = y; v = y;
    y = HB2_A1 * (v - this.u2ay1) + this.u2ax1; this.u2ax1 = v; this.u2ay1 = y;
    const s0 = shapeSoftClip(y, knee);

    v = u1Sample;
    y = HB2_B0 * (v - this.u2by0) + this.u2bx0; this.u2bx0 = v; this.u2by0 = y; v = y;
    y = HB2_B1 * (v - this.u2by1) + this.u2bx1; this.u2bx1 = v; this.u2by1 = y;
    const s1 = shapeSoftClip(y, knee);

    // Downsample 4x -> 2x
    v = s0;
    y = HB2_A0 * (v - this.d2ay0) + this.d2ax0; this.d2ax0 = v; this.d2ay0 = y; v = y;
    y = HB2_A1 * (v - this.d2ay1) + this.d2ax1; this.d2ax1 = v; this.d2ay1 = y;
    const d0 = y;

    v = s1;
    y = HB2_B0 * (v - this.d2by0) + this.d2bx0; this.d2bx0 = v; this.d2by0 = y; v = y;
    y = HB2_B1 * (v - this.d2by1) + this.d2bx1; this.d2bx1 = v; this.d2by1 = y;
    const d1 = y;

    const out = 0.5 * (d0 + this.d2Prev);
    this.d2Prev = d1;
    return out;
  }

  public reset(): void {
    // Clear oversampling filter states and snap smoothed gain to target.
    // Preserve per-channel PRNG progression and Box-Muller spare so resetting never re-synchronizes noise across channels.
    this.currentCombinedGain = this.targetCombinedGain;
    this.currentNoiseGainMultiplier = this.targetNoiseGainMultiplier;
    this.gainSettled = true;

    this.u1ax0 = 0; this.u1ay0 = 0; this.u1ax1 = 0; this.u1ay1 = 0; this.u1ax2 = 0; this.u1ay2 = 0;
    this.u1bx0 = 0; this.u1by0 = 0; this.u1bx1 = 0; this.u1by1 = 0; this.u1bx2 = 0; this.u1by2 = 0;
    this.d1ax0 = 0; this.d1ay0 = 0; this.d1ax1 = 0; this.d1ay1 = 0; this.d1ax2 = 0; this.d1ay2 = 0;
    this.d1bx0 = 0; this.d1by0 = 0; this.d1bx1 = 0; this.d1by1 = 0; this.d1bx2 = 0; this.d1by2 = 0;
    this.d1Prev = 0;
    this.u2ax0 = 0; this.u2ay0 = 0; this.u2ax1 = 0; this.u2ay1 = 0;
    this.u2bx0 = 0; this.u2by0 = 0; this.u2bx1 = 0; this.u2by1 = 0;
    this.d2ax0 = 0; this.d2ay0 = 0; this.d2ax1 = 0; this.d2ay1 = 0;
    this.d2bx0 = 0; this.d2by0 = 0; this.d2bx1 = 0; this.d2by1 = 0;
    this.d2Prev = 0;
  }

  public processSample(x: number, includeNoise = true): number {
    if (!Number.isFinite(x)) return 0;

    if (!this.gainSettled) {
      const a = this.gainSmoothAlpha;
      const gDiff = this.targetCombinedGain - this.currentCombinedGain;
      const nDiff = this.targetNoiseGainMultiplier - this.currentNoiseGainMultiplier;
      const gTol = 1e-7 * Math.max(1, this.targetCombinedGain);
      const nTol = 1e-7 * Math.max(1, this.targetNoiseGainMultiplier);
      if (Math.abs(gDiff) <= gTol && Math.abs(nDiff) <= nTol) {
        this.currentCombinedGain = this.targetCombinedGain;
        this.currentNoiseGainMultiplier = this.targetNoiseGainMultiplier;
        this.gainSettled = true;
      } else {
        this.currentCombinedGain += gDiff * a;
        this.currentNoiseGainMultiplier += nDiff * a;
      }
    }

    const scaled = x * this.currentCombinedGain;
    const knee = MTR_642_PREAMP_SPEC.approxSaturationKnee.value;

    // Stage 1 upsample 1x -> 2x (branch A / B)
    let v = scaled;
    let y = HB1_A0 * (v - this.u1ay0) + this.u1ax0; this.u1ax0 = v; this.u1ay0 = y; v = y;
    y = HB1_A1 * (v - this.u1ay1) + this.u1ax1; this.u1ax1 = v; this.u1ay1 = y; v = y;
    y = HB1_A2 * (v - this.u1ay2) + this.u1ax2; this.u1ax2 = v; this.u1ay2 = y;
    const u10 = y;

    v = scaled;
    y = HB1_B0 * (v - this.u1by0) + this.u1bx0; this.u1bx0 = v; this.u1by0 = y; v = y;
    y = HB1_B1 * (v - this.u1by1) + this.u1bx1; this.u1bx1 = v; this.u1by1 = y; v = y;
    y = HB1_B2 * (v - this.u1by2) + this.u1bx2; this.u1bx2 = v; this.u1by2 = y;
    const u11 = y;

    // Stage 2 (2x -> 4x -> tanh soft-clip -> 2x)
    const y10 = this.processStage2Subsample(u10, knee);
    const y11 = this.processStage2Subsample(u11, knee);

    // Stage 1 downsample 2x -> 1x
    v = y10;
    y = HB1_A0 * (v - this.d1ay0) + this.d1ax0; this.d1ax0 = v; this.d1ay0 = y; v = y;
    y = HB1_A1 * (v - this.d1ay1) + this.d1ax1; this.d1ax1 = v; this.d1ay1 = y; v = y;
    y = HB1_A2 * (v - this.d1ay2) + this.d1ax2; this.d1ax2 = v; this.d1ay2 = y;
    const d0 = y;

    v = y11;
    y = HB1_B0 * (v - this.d1by0) + this.d1bx0; this.d1bx0 = v; this.d1by0 = y; v = y;
    y = HB1_B1 * (v - this.d1by1) + this.d1bx1; this.d1bx1 = v; this.d1by1 = y; v = y;
    y = HB1_B2 * (v - this.d1by2) + this.d1bx2; this.d1bx2 = v; this.d1by2 = y;
    const d1 = y;

    const shaped = 0.5 * (d0 + this.d1Prev);
    this.d1Prev = d1;

    // Add calibrated white Gaussian noise after the OS4 waveshaper so broadband PSD stays flat to Nyquist
    // and toggling includeNoise=false for offline silent tails produces bit-exact zero with no IIR ring-out.
    if (!includeNoise) return shaped;
    const noise =
      this.nextGaussianNoise() * MTR_642_PREAMP_SPEC.approxNoiseFloorRms.value * this.currentNoiseGainMultiplier;
    return shaped + noise;
  }
}

