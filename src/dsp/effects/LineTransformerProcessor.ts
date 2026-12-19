import { BiquadFilter } from '../filters/BiquadFilter';
import { fastTanh } from '../filters/FastMath';
import {
  HalfBand2xStage,
  HB_COEFFS_S1_K12,
  HB_COEFFS_S2_K6,
  HB_COEFFS_S3_K3,
} from '../filters/HalfBandFir';
import { StereoSamplePair } from './ProcessorRegistry';
import { NOMINAL_0VU_INTERNAL } from '../preamps/TascamPreamp';

/**
 * STAGE 1 — FORMAL DATA SPECIFICATION & EVIDENCE CLASSIFICATION
 * ============================================================
 * Functional reference: Line transformer saturation processor inspired by Kazrog True Iron,
 * implemented independently for C.A.S.E. (Classic Analog Studio Emulator).
 *
 * Explicit evidence status per design requirement (Sections 3, 6, 11, 13):
 *
 * [VERIFIED]
 * - Six transformer voicings: 108X, 4001B, V178, 111C, 1166, O-12.
 * - Control architecture: Voicing, Crush (auto-gain-compensated drive), Crush x2,
 *   Unity / Boost (+3 dB), Strength (5.0 nominal reference), Morph (even-harmonic shift),
 *   DNA (enhanced core fidelity/numerical resolution), Oversampling (1x..32x),
 *   optional DC Filter, Mix, Out Gain.
 * - UTC HA-108X published catalog reference: 20 Hz - 50 kHz nominal bandwidth, +18 dBm ref.
 * - C.A.S.E. internal level standard: NOMINAL_0VU_INTERNAL = 0.1 (-20 dBFS digital peak ref),
 *   48 kHz canonical project sample rate, mono & stereo routing paths.
 *
 * [APPROXIMATION]
 * - Per-voicing linear input/load RLC-equivalent filter networks (pre/post biquad poles,
 *   shelving contours, and ultrasonic leakage rolloffs) calibrated from audible hardware
 *   descriptions rather than proprietary circuit schematics.
 * - Frequency-dependent core flux integration (Faraday flux ~ V / f via 1-pole reciprocal
 *   shelf anchored by lowFluxWeight) and reduced Jiles-Atherton hysteresis minor-loop
 *   memory parameters (pinning/coercivity kPin, domain coupling alpha, reversibility c)
 *   with eddy-current rate damping scaled by hfEddyWeight.
 * - Dynamic envelope-coupled H2 asymmetry (scales smoothly with normalized flux RMS so
 *   low-level linearity stays clean while even harmonics persist at hot drive).
 * - Boost (+3 dB) primary loading interaction (+0.20..0.65 dB contour shift alongside
 *   +3 dB drive push).
 * - DNA mode: 2-substep Jiles-Atherton core + midpoint eddy refinement across ALL
 *   oversampling factors (1x..32x) plus secondary presence contour filter with strictly
 *   matched L/R channels (zero synthetic L/R random mismatch).
 *
 * [PENDING]
 * - Measured B-H hysteresis loops, exact winding DCR, and impedance-loaded Swept-Sine
 *   transfer plots on original physical 1960s/70s transformers (e.g. original Marinair LO1166/A;
 *   note modern 1:1.67 / 215:600 ohm / 180 mH figures belong to modern replicas, not original).
 *
 * [NOT_APPLICABLE]
 * - Thermal noise floor, mains hum, inter-channel crosstalk, tape hiss, and wow/flutter
 *   (explicitly excluded for line transformer processor fidelity).
 */
export type LineTransformerEvidenceTag = 'VERIFIED' | 'APPROXIMATION' | 'PENDING' | 'NOT_APPLICABLE';

export interface LineTransformerVoicingSpec {
  readonly index: number;
  readonly code: '108X' | '4001B' | 'V178' | '111C' | '1166' | 'O-12';
  readonly referenceHardware: string;
  readonly characterSummary: string;
  readonly evidenceStatus: {
    readonly nameAndRole: LineTransformerEvidenceTag;
    readonly linearNetwork: LineTransformerEvidenceTag;
    readonly nonlinearCore: LineTransformerEvidenceTag;
  };
  // Linear network Stage A (low-end/mid body) & Stage B (presence/ultrasonic leakage)
  readonly hpfCutoffHz: number;
  readonly lowFreqHz: number;
  readonly lowGainDb: number;
  readonly lowQ: number;
  readonly midFreqHz: number;
  readonly midGainDb: number;
  readonly midQ: number;
  readonly highFreqHz: number;
  readonly highGainDb: number;
  readonly lpfCutoffHz: number;
  readonly lpfQ: number;
  // Boost (+3 dB) secondary impedance interaction delta
  readonly boostInteractionDb: number;
  readonly boostInteractionFreqHz: number;
  // Nonlinear magnetic core & hysteresis parameters
  readonly headroomScale: number; // Relative to 0 VU reference (higher = cleaner, e.g. 111C)
  readonly subFluxWeight: number; // <= ~95 Hz core flux sensitivity
  readonly lowFluxWeight: number; // ~95-380 Hz core flux sensitivity
  readonly hfEddyWeight: number; // High-frequency core/eddy nonlinearity weight
  readonly baseAsymBias: number; // Intrinsic H2 asymmetry before Morph
  readonly morphAsymSpan: number; // Sensitivity to Morph control
  readonly jaReversibility: number; // c in (0..1): reversible magnetization ratio
  readonly jaPinning: number; // kPin: coercivity/hysteresis loop width
  readonly jaAlpha: number; // Inter-domain coupling
  readonly eddySlewHz: number; // Eddy current core damping corner
}

export const LINE_TRANSFORMER_VOICINGS: readonly LineTransformerVoicingSpec[] = [
  {
    index: 0,
    code: '108X',
    referenceHardware: 'UTC HA-108X',
    characterSummary: 'Cálido, grueso y rico en armónicos graves y medios-graves.',
    evidenceStatus: {
      nameAndRole: 'VERIFIED',
      linearNetwork: 'APPROXIMATION',
      nonlinearCore: 'APPROXIMATION',
    },
    hpfCutoffHz: 17,
    lowFreqHz: 115,
    lowGainDb: 0.9,
    lowQ: 0.68,
    midFreqHz: 3100,
    midGainDb: -0.35,
    midQ: 0.85,
    highFreqHz: 11000,
    highGainDb: -0.2,
    lpfCutoffHz: 24000,
    lpfQ: 0.65,
    boostInteractionDb: 0.45,
    boostInteractionFreqHz: 180,
    headroomScale: 0.92,
    subFluxWeight: 5.8,
    lowFluxWeight: 1.85,
    hfEddyWeight: 0.72,
    baseAsymBias: 0.22,
    morphAsymSpan: 0.68,
    jaReversibility: 0.36,
    jaPinning: 0.48,
    jaAlpha: 0.18,
    eddySlewHz: 16500,
  },
  {
    index: 1,
    code: '4001B',
    referenceHardware: 'Malotki E4-M 4001B',
    characterSummary: 'Alta fidelidad, ancho de banda extendido, dinámico y definido.',
    evidenceStatus: {
      nameAndRole: 'VERIFIED',
      linearNetwork: 'APPROXIMATION',
      nonlinearCore: 'APPROXIMATION',
    },
    hpfCutoffHz: 15,
    lowFreqHz: 85,
    lowGainDb: 0.2,
    lowQ: 0.65,
    midFreqHz: 2400,
    midGainDb: 0.15,
    midQ: 0.7,
    highFreqHz: 12500,
    highGainDb: 0.3,
    lpfCutoffHz: 32000,
    lpfQ: 0.7,
    boostInteractionDb: 0.2,
    boostInteractionFreqHz: 6000,
    headroomScale: 1.28,
    subFluxWeight: 3.8,
    lowFluxWeight: 1.35,
    hfEddyWeight: 0.56,
    baseAsymBias: 0.08,
    morphAsymSpan: 0.58,
    jaReversibility: 0.52,
    jaPinning: 0.28,
    jaAlpha: 0.1,
    eddySlewHz: 22000,
  },
  {
    index: 2,
    code: 'V178',
    referenceHardware: 'Haufe V178',
    characterSummary: 'Empuje en medios-graves y medios-agudos con notables armónicos impares (H3) al exigir.',
    evidenceStatus: {
      nameAndRole: 'VERIFIED',
      linearNetwork: 'APPROXIMATION',
      nonlinearCore: 'APPROXIMATION',
    },
    hpfCutoffHz: 26,
    lowFreqHz: 230,
    lowGainDb: 0.85,
    lowQ: 0.82,
    midFreqHz: 2750,
    midGainDb: 1.05,
    midQ: 0.9,
    highFreqHz: 10500,
    highGainDb: -0.25,
    lpfCutoffHz: 21500,
    lpfQ: 0.72,
    boostInteractionDb: 0.5,
    boostInteractionFreqHz: 2100,
    headroomScale: 0.98,
    subFluxWeight: 4.9,
    lowFluxWeight: 1.7,
    hfEddyWeight: 0.82,
    baseAsymBias: 0.05,
    morphAsymSpan: 0.54,
    jaReversibility: 0.3,
    jaPinning: 0.55,
    jaAlpha: 0.22,
    eddySlewHz: 15500,
  },
  {
    index: 3,
    code: '111C',
    referenceHardware: 'Western Electric 111C',
    characterSummary: 'Máximo headroom, transparencia de bus/master y densidad equilibrada al empujarse.',
    evidenceStatus: {
      nameAndRole: 'VERIFIED',
      linearNetwork: 'APPROXIMATION',
      nonlinearCore: 'APPROXIMATION',
    },
    hpfCutoffHz: 14,
    lowFreqHz: 68,
    lowGainDb: 0.35,
    lowQ: 0.62,
    midFreqHz: 1400,
    midGainDb: -0.1,
    midQ: 0.65,
    highFreqHz: 9500,
    highGainDb: 0.25,
    lpfCutoffHz: 29000,
    lpfQ: 0.68,
    boostInteractionDb: 0.25,
    boostInteractionFreqHz: 140,
    headroomScale: 1.58,
    subFluxWeight: 3.5,
    lowFluxWeight: 1.3,
    hfEddyWeight: 0.48,
    baseAsymBias: 0.1,
    morphAsymSpan: 0.55,
    jaReversibility: 0.48,
    jaPinning: 0.32,
    jaAlpha: 0.12,
    eddySlewHz: 21000,
  },
  {
    index: 4,
    code: '1166',
    referenceHardware: 'Marinair LO1166/A',
    characterSummary: 'Énfasis clásico en rango medio, textura densa de hierro británico y cohesión armónica.',
    evidenceStatus: {
      nameAndRole: 'VERIFIED',
      linearNetwork: 'APPROXIMATION',
      nonlinearCore: 'APPROXIMATION',
    },
    hpfCutoffHz: 18,
    lowFreqHz: 145,
    lowGainDb: 0.55,
    lowQ: 0.75,
    midFreqHz: 980,
    midGainDb: 1.1,
    midQ: 0.88,
    highFreqHz: 4600,
    highGainDb: 0.55,
    lpfCutoffHz: 21500,
    lpfQ: 0.65,
    boostInteractionDb: 0.55,
    boostInteractionFreqHz: 950,
    headroomScale: 0.84,
    subFluxWeight: 5.4,
    lowFluxWeight: 1.85,
    hfEddyWeight: 0.78,
    baseAsymBias: 0.18,
    morphAsymSpan: 0.66,
    jaReversibility: 0.34,
    jaPinning: 0.52,
    jaAlpha: 0.2,
    eddySlewHz: 14800,
  },
  {
    index: 5,
    code: 'O-12',
    referenceHardware: 'UTC O-12',
    characterSummary: 'Transformador compacto y agresivo; carácter marcado, pares prominentes y H3 incisivo.',
    evidenceStatus: {
      nameAndRole: 'VERIFIED',
      linearNetwork: 'APPROXIMATION',
      nonlinearCore: 'APPROXIMATION',
    },
    hpfCutoffHz: 24,
    lowFreqHz: 185,
    lowGainDb: 0.9,
    lowQ: 0.95,
    midFreqHz: 3600,
    midGainDb: 1.35,
    midQ: 1.05,
    highFreqHz: 11500,
    highGainDb: -0.35,
    lpfCutoffHz: 21500,
    lpfQ: 0.78,
    boostInteractionDb: 0.65,
    boostInteractionFreqHz: 3200,
    headroomScale: 0.68,
    subFluxWeight: 6.2,
    lowFluxWeight: 2.1,
    hfEddyWeight: 0.95,
    baseAsymBias: 0.34,
    morphAsymSpan: 0.72,
    jaReversibility: 0.28,
    jaPinning: 0.62,
    jaAlpha: 0.24,
    eddySlewHz: 13200,
  },
];

export const OVERSAMPLING_FACTORS = [1, 2, 4, 8, 16, 32] as const;
// Exact base-rate integer latencies per oversampling index (0..5 -> 1x..32x)
export const LINE_TRANSFORMER_LATENCIES = [0, 25, 33, 35, 36, 37] as const;

export interface LineTransformerParams {
  voicing: number; // 0..5
  crushDb: number; // 0..24 dB
  crushX2: number; // 0..1 (boolean)
  boost: number; // 0..1 (Unity vs +3 dB Boost)
  strength: number; // 0..10 (5.0 nominal)
  morph: number; // 0..1
  dna: number; // 0..1 (Standard vs DNA high-resolution core)
  oversampling: number; // 0..5 -> 1x, 2x, 4x, 8x, 16x, 32x
  dcFilter: number; // 0..1 (Off vs On)
  outGainDb: number; // -12..+12 dB
}



/**
 * Per-channel DSP state for LineTransformerDsp.
 * Zero dynamic heap allocations occur during processSample().
 */
class LineTransformerChannelState {
  // Pre-core linear transformer network (Stage A: low/mid body, Stage B: presence/leakage)
  public readonly preHpf: BiquadFilter;
  public readonly preLow: BiquadFilter;
  public readonly preMid: BiquadFilter;
  public readonly boostLoadFilter: BiquadFilter;
  public readonly postHigh: BiquadFilter;
  public readonly postLpf: BiquadFilter;
  public readonly dnaDispersion: BiquadFilter;

  // Oversampling cascade (up to 5 stages -> 32x)
  public readonly stages: readonly [
    HalfBand2xStage,
    HalfBand2xStage,
    HalfBand2xStage,
    HalfBand2xStage,
    HalfBand2xStage,
  ];
  public readonly osBuf: Float64Array = new Float64Array(64);

  // Magnetic flux pre-emphasis / exact reciprocal de-emphasis + Jiles-Atherton hysteresis state
  public fluxPreX1 = 0;
  public fluxPreY1 = 0;
  public fluxPostX1 = 0;
  public fluxPostY1 = 0;
  public prevH = 0;
  public magIrr = 0;
  public magTotal = 0;
  public eddyState = 0;

  // Slow RMS trackers for level-aware CRUSH auto-gain & envelope-coupled H2 asymmetry
  public preEnvSq = NOMINAL_0VU_INTERNAL * NOMINAL_0VU_INTERNAL * 0.5;
  public hEnvSq = 0;

  // 1-pole phase-matching allpass states for comb-free parallel wet/dry MIX
  public apHpfX1 = 0;
  public apHpfY1 = 0;
  public apLpfX1 = 0;
  public apLpfY1 = 0;

  // Optional base-rate DC blocker (4.5 Hz transparent 1st-order HPF)
  public dcPrevIn = 0;
  public dcPrevOut = 0;

  // Dry path alignment delay line (max latency 37 samples -> length 64)
  public readonly dryDelayBuf: Float64Array = new Float64Array(64);
  public dryDelayIdx = 0;

  // Raw input history ring buffer for pre-warming live OS/voicing transitions (128 samples = 2.67 ms @ 48 kHz)
  public readonly rawHist: Float64Array = new Float64Array(128);
  public rawHistIdx = 0;
  public rawHistFilled = 0;

  constructor(baseSampleRate: number) {
    this.preHpf = new BiquadFilter(baseSampleRate);
    this.preLow = new BiquadFilter(baseSampleRate);
    this.preMid = new BiquadFilter(baseSampleRate);
    this.boostLoadFilter = new BiquadFilter(baseSampleRate);
    this.postHigh = new BiquadFilter(baseSampleRate);
    this.postLpf = new BiquadFilter(baseSampleRate);
    this.dnaDispersion = new BiquadFilter(baseSampleRate);

    // Exact integer base-rate latencies per stage:
    // S1 (2x): d=25 -> 25 base samples (extra=0)
    // S2 (4x): d=13 at 2x rate + 3 at 2x rate = 16 at 2x rate -> 8 base samples
    // S3 (8x): d=7 at 4x rate + 1 at 4x rate = 8 at 4x rate -> 2 base samples
    // S4 (16x): d=7 at 8x rate + 1 at 8x rate = 8 at 8x rate -> 1 base sample
    // S5 (32x): d=7 at 16x rate + 9 at 16x rate = 16 at 16x rate -> 1 base sample
    this.stages = [
      new HalfBand2xStage(HB_COEFFS_S1_K12, 0, false),
      new HalfBand2xStage(HB_COEFFS_S2_K6, 3, false),
      new HalfBand2xStage(HB_COEFFS_S3_K3, 1, false),
      new HalfBand2xStage(HB_COEFFS_S3_K3, 1, false),
      new HalfBand2xStage(HB_COEFFS_S3_K3, 9, false),
    ];
  }

  public reset(): void {
    this.preHpf.resetState();
    this.preLow.resetState();
    this.preMid.resetState();
    this.boostLoadFilter.resetState();
    this.postHigh.resetState();
    this.postLpf.resetState();
    this.dnaDispersion.resetState();
    for (let i = 0; i < 5; i++) {
      this.stages[i].reset();
    }
    this.osBuf.fill(0);
    this.fluxPreX1 = 0;
    this.fluxPreY1 = 0;
    this.fluxPostX1 = 0;
    this.fluxPostY1 = 0;
    this.prevH = 0;
    this.magIrr = 0;
    this.magTotal = 0;
    this.eddyState = 0;
    this.preEnvSq = NOMINAL_0VU_INTERNAL * NOMINAL_0VU_INTERNAL * 0.5;
    this.hEnvSq = 0;
    this.apHpfX1 = 0;
    this.apHpfY1 = 0;
    this.apLpfX1 = 0;
    this.apLpfY1 = 0;
    this.dcPrevIn = 0;
    this.dcPrevOut = 0;
    this.dryDelayBuf.fill(0);
    this.dryDelayIdx = 0;
    this.rawHist.fill(0);
    this.rawHistIdx = 0;
    this.rawHistFilled = 0;
  }
}

/**
 * Standalone, zero-allocation stereo/mono Line Transformer Saturation DSP processor.
 * Designed around hybrid linear transformer impedance networks, frequency-dependent
 * core flux saturation (flux ~ V / f), reduced Jiles-Atherton hysteresis memory,
 * and linear-phase polyphase half-band oversampling (1x to 32x) with exact integer PDC.
 */
export class LineTransformerDsp {
  public readonly sampleRate: number;
  private chL: LineTransformerChannelState;
  private chR: LineTransformerChannelState;

  // Cached configuration scalars
  private voicingIdx = 0;
  private osIndex = 1; // 0..5 -> 1x..32x
  private maxOsIndex = 5;
  private osStagesCount = 1;
  private osFactor = 2;
  private latencySamples: number = LINE_TRANSFORMER_LATENCIES[1];
  private dnaEnabled = false;
  private dcFilterEnabled = true;
  private readonly lastParams: LineTransformerParams = {
    voicing: 0,
    crushDb: 6,
    crushX2: 0,
    boost: 0,
    strength: 5,
    morph: 0,
    dna: 0,
    oversampling: 1,
    dcFilter: 1,
    outGainDb: 0,
  };

  private inputDrive = 1;
  private crushGain = 1;
  private invCrushGain = 1;
  private outTrimGain = 1;
  private strengthCoupling = 1;
  private effectiveAsym = 0;
  private boostActive = false;

  // Oversampled Faraday flux pre/post reciprocal shelf + eddy coefficients
  private preB0 = 1;
  private preB1 = 0;
  private preA1 = 0;
  private postB0 = 1;
  private postB1 = 0;
  private postA1 = 0;
  private alphaEddy = 0.5;
  private oneMinusAlphaEddy = 0.5;
  private alphaEddyHalf = 0.707;
  private oneMinusAlphaEddyHalf = 0.293;
  private alphaPreEnv = 0.0003;
  private alphaHEnvBase = 0.0005;
  private dcCoeff = 0.999;

  // 1-pole allpass coefficients matching preHpf / postLpf phase for parallel MIX
  private apHpfCoeff = 0;
  private apLpfCoeff = 0;

  // Current voicing constants cached for fast inner loop
  private eddyCoupling = 0.16;
  private coreGDrive = 0.75;
  private jaReversibility = 0.35;
  private oneMinusJaReversibility = 0.65;
  private jaPinning = 0.45;
  private jaAlpha = 0.16;
  private coreInvRef = 1.0 / (NOMINAL_0VU_INTERNAL * 2.8);
  private coreDriveNorm = 1.0;
  private scaleBack = NOMINAL_0VU_INTERNAL * 2.8;
  private coreSubSteps = 1;

  // Scratch buffers for cascade processing (avoid allocations)
  private readonly stageScratch0 = new Float64Array(2);
  private readonly stageScratch1 = new Float64Array(4);
  private readonly stageScratch2 = new Float64Array(8);
  private readonly stageScratch3 = new Float64Array(16);
  private readonly stageScratch4 = new Float64Array(32);

  // Lazy dual-path transition state for glitch-free live oversampling & voicing changes
  private incomingDsp: LineTransformerDsp | null = null;
  private osFadePos = 0;
  private readonly osFadeLen: number;
  private hasPendingStructural = false;
  private isTransitionClone = false;
  private readonly pendingParams: LineTransformerParams = {
    voicing: 0,
    crushDb: 6,
    crushX2: 0,
    boost: 0,
    strength: 5,
    morph: 0,
    dna: 0,
    oversampling: 1,
    dcFilter: 1,
    outGainDb: 0,
  };
  private readonly trOutPair: StereoSamplePair = { left: 0, right: 0 };

  // Smooth raised-cosine bypass crossfade (0 = active, 1 = true bypass raw dry or 0 if parallelWetOnly)
  private targetBypassed = false;
  private bypassFade = 0;
  private bypassFadeStart = 0;
  private bypassFadeTarget = 0;
  private bypassFadePos: number;
  private readonly bypassFadeLen: number;
  private parallelWetOnly = false;

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
    this.chL = new LineTransformerChannelState(sampleRate);
    this.chR = new LineTransformerChannelState(sampleRate);
    const fadeSamples = Math.max(128, Math.round(Math.max(8000, sampleRate) * 0.01)); // 10 ms
    this.osFadeLen = fadeSamples;
    this.bypassFadeLen = fadeSamples;
    this.bypassFadePos = fadeSamples;
    this.dcCoeff = Math.exp((-2 * Math.PI * 4.5) / Math.max(8000, sampleRate));
    // Sample-rate-invariant RMS envelope trackers (~65 ms auto-gain, ~45 ms H2 asymmetry)
    this.alphaPreEnv = 1.0 - Math.exp(-1.0 / (Math.max(8000, sampleRate) * 0.065));
    this.alphaHEnvBase = 1.0 - Math.exp(-1.0 / (Math.max(8000, sampleRate) * 0.045));
    this.configure(
      {
        voicing: 0,
        crushDb: 6,
        crushX2: 0,
        boost: 0,
        strength: 5,
        morph: 0,
        dna: 0,
        oversampling: 1,
        dcFilter: 1,
        outGainDb: 0,
      },
      true
    );
  }

  public getLatencySamples(): number {
    if (this.hasPendingStructural) {
      const reqOsIdx = Math.max(0, Math.min(5, Math.round(this.pendingParams.oversampling)));
      return LINE_TRANSFORMER_LATENCIES[Math.min(this.maxOsIndex, reqOsIdx)];
    }
    if (this.incomingDsp !== null) {
      return this.incomingDsp.getLatencySamples();
    }
    return this.latencySamples;
  }

  public getEffectiveOversamplingFactor(): number {
    if (this.hasPendingStructural) {
      const reqOsIdx = Math.max(0, Math.min(5, Math.round(this.pendingParams.oversampling)));
      return OVERSAMPLING_FACTORS[Math.min(this.maxOsIndex, reqOsIdx)];
    }
    if (this.incomingDsp !== null) {
      return this.incomingDsp.getEffectiveOversamplingFactor();
    }
    return this.osFactor;
  }

  public setParallelWetOnly(enabled: boolean): void {
    this.parallelWetOnly = enabled;
    if (this.incomingDsp !== null) {
      this.incomingDsp.parallelWetOnly = enabled;
    }
  }

  public setBypassed(bypassed: boolean, immediate = false): void {
    if (immediate) {
      this.targetBypassed = bypassed;
      const v = bypassed ? 1 : 0;
      this.bypassFade = v;
      this.bypassFadeStart = v;
      this.bypassFadeTarget = v;
      this.bypassFadePos = this.bypassFadeLen;
      return;
    }
    if (bypassed === this.targetBypassed) return;
    const current = this.currentBypassFade();
    this.targetBypassed = bypassed;
    this.bypassFade = current;
    this.bypassFadeStart = current;
    this.bypassFadeTarget = bypassed ? 1 : 0;
    this.bypassFadePos = 0;
  }

  public isBypassTransitionActive(): boolean {
    return this.bypassFadePos < this.bypassFadeLen;
  }

  public isOversamplingTransitionActive(): boolean {
    return this.incomingDsp !== null || this.hasPendingStructural;
  }

  public isBypassedSettled(): boolean {
    return this.targetBypassed && this.bypassFade >= 1 && this.bypassFadePos >= this.bypassFadeLen;
  }

  private currentBypassFade(): number {
    if (this.bypassFadePos >= this.bypassFadeLen) {
      return this.bypassFadeTarget;
    }
    const p = this.bypassFadePos / this.bypassFadeLen;
    const w = 0.5 * (1.0 - Math.cos(Math.PI * p));
    return this.bypassFadeStart + (this.bypassFadeTarget - this.bypassFadeStart) * w;
  }

  private advanceBypassFade(): number {
    if (this.bypassFadePos >= this.bypassFadeLen) {
      this.bypassFade = this.bypassFadeTarget;
      return this.bypassFadeTarget;
    }
    const p = this.bypassFadePos / this.bypassFadeLen;
    const w = 0.5 * (1.0 - Math.cos(Math.PI * p));
    const bf = this.bypassFadeStart + (this.bypassFadeTarget - this.bypassFadeStart) * w;
    this.bypassFadePos += 1;
    if (this.bypassFadePos >= this.bypassFadeLen) {
      this.bypassFade = this.bypassFadeTarget;
    } else {
      this.bypassFade = bf;
    }
    return bf;
  }

  private static recordRawHistory(ch: LineTransformerChannelState, sample: number): void {
    ch.rawHist[ch.rawHistIdx] = sample;
    ch.rawHistIdx = (ch.rawHistIdx + 1) & 127;
    if (ch.rawHistFilled < 128) ch.rawHistFilled += 1;
  }

  private static copyParamsInto(dst: LineTransformerParams, src: LineTransformerParams): void {
    dst.voicing = src.voicing;
    dst.crushDb = src.crushDb;
    dst.crushX2 = src.crushX2;
    dst.boost = src.boost;
    dst.strength = src.strength;
    dst.morph = src.morph;
    dst.dna = src.dna;
    dst.oversampling = src.oversampling;
    dst.dcFilter = src.dcFilter;
    dst.outGainDb = src.outGainDb;
  }

  private preWarmChannelFrom(
    dst: LineTransformerChannelState,
    src: LineTransformerChannelState
  ): void {
    const count = src.rawHistFilled;
    if (count <= 0) return;
    // Seed slow RMS envelopes & DC state from live channel to prevent gain/H2 pump
    dst.preEnvSq = src.preEnvSq;
    dst.hEnvSq = src.hEnvSq;
    const start = (src.rawHistIdx - count + 128) & 127;
    for (let i = 0; i < count; i++) {
      const s = src.rawHist[(start + i) & 127];
      LineTransformerDsp.recordRawHistory(dst, s);
      const aligned = this.getAlignedDry(dst, s);
      this.processChannelSingle(dst, s);
      this.applyDryPhaseMatch(dst, aligned);
    }
  }

  private startIncomingTransition(p: LineTransformerParams): void {
    const inc = new LineTransformerDsp(this.sampleRate);
    inc.isTransitionClone = true;
    inc.maxOsIndex = this.maxOsIndex;
    inc.parallelWetOnly = this.parallelWetOnly;
    inc.configure(p, true);
    if (this.chL.rawHistFilled > 0) {
      inc.preWarmChannelFrom(inc.chL, this.chL);
    }
    if (this.chR.rawHistFilled > 0) {
      inc.preWarmChannelFrom(inc.chR, this.chR);
    }
    this.incomingDsp = inc;
    this.osFadePos = 0;
  }

  private completeIncomingSwap(): void {
    const inc = this.incomingDsp;
    if (!inc) return;
    this.incomingDsp = null;
    this.osFadePos = 0;

    // Adopt pre-warmed target channel states and exact scalar DSP configuration
    this.chL = inc.chL;
    this.chR = inc.chR;
    LineTransformerDsp.copyParamsInto(this.lastParams, inc.lastParams);
    this.voicingIdx = inc.voicingIdx;
    this.osIndex = inc.osIndex;
    this.osStagesCount = inc.osStagesCount;
    this.osFactor = inc.osFactor;
    this.latencySamples = inc.latencySamples;
    this.dnaEnabled = inc.dnaEnabled;
    this.dcFilterEnabled = inc.dcFilterEnabled;
    this.boostActive = inc.boostActive;
    this.inputDrive = inc.inputDrive;
    this.crushGain = inc.crushGain;
    this.invCrushGain = inc.invCrushGain;
    this.outTrimGain = inc.outTrimGain;
    this.strengthCoupling = inc.strengthCoupling;
    this.effectiveAsym = inc.effectiveAsym;
    this.preB0 = inc.preB0;
    this.preB1 = inc.preB1;
    this.preA1 = inc.preA1;
    this.postB0 = inc.postB0;
    this.postB1 = inc.postB1;
    this.postA1 = inc.postA1;
    this.alphaEddy = inc.alphaEddy;
    this.oneMinusAlphaEddy = inc.oneMinusAlphaEddy;
    this.alphaEddyHalf = inc.alphaEddyHalf;
    this.oneMinusAlphaEddyHalf = inc.oneMinusAlphaEddyHalf;
    this.apHpfCoeff = inc.apHpfCoeff;
    this.apLpfCoeff = inc.apLpfCoeff;
    this.eddyCoupling = inc.eddyCoupling;
    this.coreGDrive = inc.coreGDrive;
    this.jaReversibility = inc.jaReversibility;
    this.oneMinusJaReversibility = inc.oneMinusJaReversibility;
    this.jaPinning = inc.jaPinning;
    this.jaAlpha = inc.jaAlpha;
    this.coreInvRef = inc.coreInvRef;
    this.coreDriveNorm = inc.coreDriveNorm;
    this.scaleBack = inc.scaleBack;
    this.coreSubSteps = inc.coreSubSteps;

    // Deterministic coalescing: if a newer structural change arrived mid-fade, start it now
    if (this.hasPendingStructural) {
      this.hasPendingStructural = false;
      const pvIdx = Math.max(0, Math.min(5, Math.round(this.pendingParams.voicing)));
      const pReqOsIdx = Math.max(0, Math.min(5, Math.round(this.pendingParams.oversampling)));
      const pOsIdx = Math.min(this.maxOsIndex, pReqOsIdx);
      if (pvIdx !== this.voicingIdx || pOsIdx !== this.osIndex) {
        this.startIncomingTransition(this.pendingParams);
      } else {
        this.configure(this.pendingParams, false);
      }
    }
  }

  public setMaxOversamplingFactor(maxFactor: number): void {
    const nextMaxIdx =
      maxFactor >= 32
        ? 5
        : maxFactor >= 16
        ? 4
        : maxFactor >= 8
        ? 3
        : maxFactor >= 4
        ? 2
        : maxFactor >= 2
        ? 1
        : 0;
    if (nextMaxIdx === this.maxOsIndex) return;
    this.maxOsIndex = nextMaxIdx;
    if (this.hasPendingStructural) {
      this.configure(this.pendingParams, false);
    } else if (this.incomingDsp !== null) {
      const targetCopy = this.pendingParams;
      LineTransformerDsp.copyParamsInto(targetCopy, this.incomingDsp.lastParams);
      this.configure(targetCopy, false);
    } else {
      this.configure(this.lastParams, false);
    }
  }

  public reset(): void {
    this.incomingDsp = null;
    this.osFadePos = 0;
    this.hasPendingStructural = false;
    this.bypassFade = this.targetBypassed ? 1 : 0;
    this.bypassFadeStart = this.bypassFade;
    this.bypassFadeTarget = this.bypassFade;
    this.bypassFadePos = this.bypassFadeLen;
    this.chL.reset();
    this.chR.reset();
  }

  public configure(p: LineTransformerParams, immediate = false): void {
    const vIdx = Math.max(0, Math.min(5, Math.round(p.voicing)));
    const reqOsIdx = Math.max(0, Math.min(5, Math.round(p.oversampling)));
    const osIdx = Math.min(this.maxOsIndex, reqOsIdx);
    const voicingChanged = vIdx !== this.voicingIdx;
    const osChanged = osIdx !== this.osIndex;

    // Immediate configuration cancels any in-flight transition and snaps cleanly
    if (immediate) {
      this.incomingDsp = null;
      this.osFadePos = 0;
      this.hasPendingStructural = false;
    } else if (!this.isTransitionClone) {
      // If a structural transition is already in progress, apply deterministic latest-wins coalescing
      if (this.incomingDsp !== null) {
        const inc = this.incomingDsp;
        const incMatches = vIdx === inc.voicingIdx && osIdx === inc.osIndex;
        if (incMatches) {
          this.hasPendingStructural = false;
          inc.configure(p, false);
        } else {
          LineTransformerDsp.copyParamsInto(this.pendingParams, p);
          this.hasPendingStructural = true;
          // Keep non-structural scalar controls responsive on the incoming path
          inc.configure(
            {
              ...p,
              voicing: inc.voicingIdx,
              oversampling: inc.osIndex,
            },
            false
          );
        }
        return;
      }

      // Start a lazy pre-warmed dual-path crossfade when audio history is active
      if ((osChanged || voicingChanged) && (this.chL.rawHistFilled > 0 || this.chR.rawHistFilled > 0)) {
        this.startIncomingTransition(p);
        return;
      }
    }

    LineTransformerDsp.copyParamsInto(this.lastParams, p);

    this.voicingIdx = vIdx;
    this.osIndex = osIdx;
    this.osStagesCount = osIdx;
    this.osFactor = OVERSAMPLING_FACTORS[osIdx];
    this.latencySamples = LINE_TRANSFORMER_LATENCIES[osIdx];
    this.dnaEnabled = p.dna >= 0.5;
    this.dcFilterEnabled = p.dcFilter >= 0.5;
    this.boostActive = p.boost >= 0.5;

    const spec = LINE_TRANSFORMER_VOICINGS[vIdx];

    // Clear multi-rate ring buffers only on immediate/cold structural setup
    if (osChanged && !immediate) {
      for (let i = 0; i < 5; i++) {
        this.chL.stages[i].reset();
        this.chR.stages[i].reset();
      }
      this.chL.dryDelayBuf.fill(0);
      this.chR.dryDelayBuf.fill(0);
      this.chL.dryDelayIdx = 0;
      this.chR.dryDelayIdx = 0;
    }

    // ─── Drive, Boost, Strength & Auto-Gain Compensation ─────────────────────
    const crushDbClamped = Math.max(0, Math.min(24, p.crushDb));
    const effCrushDb = crushDbClamped * (p.crushX2 >= 0.5 ? 2.0 : 1.0);
    const crushGain = Math.pow(10, effCrushDb / 20);
    const boostGain = this.boostActive ? Math.SQRT2 : 1.0; // +3.01 dB input push
    const outTrimGain = Math.pow(10, Math.max(-12, Math.min(12, p.outGainDb)) / 20);

    // Strength: 5.0 = nominal reference (1.0).
    // < 5.0 widens clean headroom smoothly down to subtle coloration; > 5.0 pushes deeper.
    const strengthClamped = Math.max(0, Math.min(10, p.strength));
    const strengthNorm =
      strengthClamped <= 5.0
        ? Math.pow(strengthClamped / 5.0, 1.35) * 0.95 + 0.05 * (strengthClamped > 0 ? 1 : 0)
        : 1.0 + Math.pow((strengthClamped - 5.0) / 5.0, 1.15) * 1.45;
    this.strengthCoupling = strengthClamped <= 0.001 ? 0 : strengthNorm;

    this.crushGain = crushGain;
    this.invCrushGain = crushGain > 1.0001 ? 1.0 / crushGain : 1.0;
    this.outTrimGain = outTrimGain;
    this.inputDrive = crushGain * boostGain;

    // Morph tilts harmonic symmetry toward even harmonics (H2/H4)
    const morphClamped = Math.max(0, Math.min(1, p.morph));
    this.effectiveAsym = spec.baseAsymBias + morphClamped * spec.morphAsymSpan;

    // ─── Core & Hysteresis Parameters ───────────────────────────────────────
    const baseRef = NOMINAL_0VU_INTERNAL * 2.8 * spec.headroomScale;
    this.coreInvRef = 1.0 / baseRef;
    this.coreDriveNorm = this.coreInvRef * this.strengthCoupling;
    this.scaleBack = this.coreDriveNorm > 0 ? 1.0 / this.coreDriveNorm : baseRef;
    // Separate static core knee scaling (jaPinning) from HF eddy-current rate damping (hfEddyWeight)
    this.coreGDrive = 0.6 + spec.jaPinning * 0.3;
    this.eddyCoupling = 0.08 + spec.hfEddyWeight * 0.14;
    this.jaReversibility = spec.jaReversibility;
    this.oneMinusJaReversibility = 1.0 - spec.jaReversibility;
    this.jaPinning = spec.jaPinning;
    this.jaAlpha = spec.jaAlpha;

    // DNA always enables 2-substep hysteresis + midpoint eddy integration across 1x..32x
    this.coreSubSteps = this.dnaEnabled ? 2 : 1;

    // Sample-rate & oversampling-rate invariant Faraday flux pre/post reciprocal shelf:
    // H_pre(s) = (s + K * w0) / (s + w0), H_post(s) = 1 / H_pre(s)
    // lowFluxWeight anchors the upper transition corner f0 while subFluxWeight sets gain K.
    const coreRate = this.sampleRate * this.osFactor;
    const fluxK = 1.15 + spec.subFluxWeight * 0.32;
    const f0 = 32 + spec.lowFluxWeight * 16;
    const gPre = Math.tan((Math.PI * Math.min(coreRate * 0.25, f0)) / coreRate);
    const denomPre = 1.0 + gPre;
    const denomPost = 1.0 + fluxK * gPre;
    this.preB0 = (1.0 + fluxK * gPre) / denomPre;
    this.preB1 = (fluxK * gPre - 1.0) / denomPre;
    this.preA1 = (gPre - 1.0) / denomPre;
    this.postB0 = denomPre / denomPost;
    this.postB1 = (gPre - 1.0) / denomPost;
    this.postA1 = (fluxK * gPre - 1.0) / denomPost;

    const eddyHz = Math.min(coreRate * 0.42, spec.eddySlewHz * (this.dnaEnabled ? 1.15 : 1.0));
    this.alphaEddy = Math.exp((-2 * Math.PI * eddyHz) / coreRate);
    this.oneMinusAlphaEddy = 1.0 - this.alphaEddy;
    this.alphaEddyHalf = Math.sqrt(this.alphaEddy);
    this.oneMinusAlphaEddyHalf = 1.0 - this.alphaEddyHalf;

    // ─── Linear Input/Output Transformer Filter Networks (base rate) ────────
    const nyquistSafe = this.sampleRate * 0.45;
    const imm = immediate || voicingChanged;

    const hpfHz = Math.min(nyquistSafe, spec.hpfCutoffHz);
    const lowHz = Math.min(nyquistSafe, spec.lowFreqHz);
    const midHz = Math.min(nyquistSafe, spec.midFreqHz);
    const highHz = Math.min(nyquistSafe, spec.highFreqHz);
    const lpfHz = Math.min(nyquistSafe, spec.lpfCutoffHz);
    const boostHz = Math.min(nyquistSafe, spec.boostInteractionFreqHz);
    const boostDb = this.boostActive ? spec.boostInteractionDb : 0;

    // Precompute 1-pole allpass coefficients matching preHpf/postLpf phase for comb-free MIX
    const gApH = Math.tan((Math.PI * hpfHz) / this.sampleRate);
    this.apHpfCoeff = (gApH - 1.0) / (gApH + 1.0);
    const gApL = Math.tan((Math.PI * lpfHz) / this.sampleRate);
    this.apLpfCoeff = (gApL - 1.0) / (gApL + 1.0);

    // DNA extends fine high-frequency transformer phase/presence contour
    const dnaPresenceDb = this.dnaEnabled ? 0.25 : 0;
    const dnaPresenceHz = Math.min(nyquistSafe, highHz * 0.85);

    this.configureChannelFilters(
      this.chL,
      hpfHz,
      lowHz,
      spec.lowGainDb,
      spec.lowQ,
      midHz,
      spec.midGainDb,
      spec.midQ,
      boostHz,
      boostDb,
      highHz,
      spec.highGainDb,
      lpfHz,
      spec.lpfQ,
      dnaPresenceHz,
      dnaPresenceDb,
      imm
    );
    this.configureChannelFilters(
      this.chR,
      hpfHz,
      lowHz,
      spec.lowGainDb,
      spec.lowQ,
      midHz,
      spec.midGainDb,
      spec.midQ,
      boostHz,
      boostDb,
      highHz,
      spec.highGainDb,
      lpfHz,
      spec.lpfQ,
      dnaPresenceHz,
      dnaPresenceDb,
      imm
    );
  }

  private configureChannelFilters(
    ch: LineTransformerChannelState,
    hpfHz: number,
    lowHz: number,
    lowDb: number,
    lowQ: number,
    midHz: number,
    midDb: number,
    midQ: number,
    boostHz: number,
    boostDb: number,
    highHz: number,
    highDb: number,
    lpfHz: number,
    lpfQ: number,
    dnaHz: number,
    dnaDb: number,
    immediate: boolean
  ): void {
    ch.preHpf.setParameters('highpass', hpfHz, 0.707, 0, immediate);
    ch.preLow.setParameters('peaking', lowHz, lowQ, lowDb, immediate);
    ch.preMid.setParameters('peaking', midHz, midQ, midDb, immediate);
    ch.boostLoadFilter.setParameters('peaking', boostHz, 0.85, boostDb, immediate);
    ch.postHigh.setParameters('highshelf', highHz, 0.707, highDb, immediate);
    ch.postLpf.setParameters('lowpass', lpfHz, lpfQ, 0, immediate);
    ch.dnaDispersion.setParameters('peaking', dnaHz, 0.75, dnaDb, immediate);
  }

  private static tanhRmsGain(uPeak: number): number {
    if (uPeak < 1e-4) return 1.0;
    const scaled = uPeak * Math.SQRT1_2;
    return fastTanh(scaled) / scaled;
  }

  /**
   * Computes level-aware CRUSH delta auto-gain compensation from the slow pre-crush
   * RMS envelope (excluding Boost so Boost remains a true +3 dB stage push).
   * Returns exact 1.0 when crushGain <= 1.0001 and exact 1/crushGain when Strength = 0.
   */
  private computeOutCompGain(preEnvSq: number): number {
    const crushGain = this.crushGain;
    if (crushGain <= 1.0001) {
      return this.outTrimGain;
    }
    if (this.strengthCoupling <= 0) {
      return this.invCrushGain * this.outTrimGain;
    }
    const effPeak = Math.sqrt(Math.max(0, 2.0 * preEnvSq));
    const u0 = effPeak * this.coreDriveNorm * this.coreGDrive;
    const g0 = LineTransformerDsp.tanhRmsGain(u0);
    const gDriven = LineTransformerDsp.tanhRmsGain(u0 * crushGain);
    let comp = g0 / (crushGain * gDriven);
    if (comp < this.invCrushGain) comp = this.invCrushGain;
    else if (comp > 1.0) comp = 1.0;
    return comp * this.outTrimGain;
  }

  /**
   * Updates base-rate envelope-coupled dynamic H2 asymmetry coefficients once per sample.
   */
  private evalCoreSample(ch: LineTransformerChannelState, xDriven: number): number {
    if (this.strengthCoupling <= 0) {
      return xDriven;
    }

    const xFlux =
      this.preB0 * xDriven + this.preB1 * ch.fluxPreX1 - this.preA1 * ch.fluxPreY1;
    ch.fluxPreX1 = xDriven;
    ch.fluxPreY1 = xFlux;

    const hInst = xFlux * this.coreDriveNorm;

    // Envelope-coupled duty-cycle asymmetry: clean at -40 dBFS, persists at hot drive
    const hEnvSq = ch.hEnvSq + this.alphaHEnvBase * (hInst * hInst - ch.hEnvSq);
    ch.hEnvSq = hEnvSq;
    const hRms = Math.sqrt(hEnvSq);
    const bDyn = this.effectiveAsym * 0.85 * (hRms / (0.35 + 0.8 * hRms));
    const tanhBDyn = fastTanh(bDyn);
    const biasShift = bDyn * 0.65;
    const tanhBiasShift = fastTanh(biasShift);
    const sech2B = 1.0 - tanhBDyn * tanhBDyn;
    const invSech2BDivGDrive = 1.0 / (Math.max(0.25, sech2B) * this.coreGDrive);

    const c = this.jaReversibility;
    const oneMinusC = this.oneMinusJaReversibility;
    const kPin = this.jaPinning;
    const alpha = this.jaAlpha;

    const prevH = ch.prevH;
    let mTotal = ch.magTotal;
    let mIrr = ch.magIrr;
    let eddy = ch.eddyState;

    if (this.coreSubSteps === 1) {
      const dH = hInst - prevH;
      const mAn = fastTanh(hInst + alpha * mTotal + biasShift) - tanhBiasShift;
      const absDH = dH >= 0 ? dH : -dH;
      const dMAn = mAn - mIrr;
      if (dH * dMAn > 0 && absDH > 1e-12) {
        const wIrr = (absDH / (kPin + absDH)) * 1.15;
        mIrr += dMAn * (wIrr < 1.0 ? wIrr : 1.0);
        if (mIrr > 1.25) mIrr = 1.25;
        else if (mIrr < -1.25) mIrr = -1.25;
      }
      mTotal = oneMinusC * mIrr + c * mAn;
      eddy = this.alphaEddy * eddy + this.oneMinusAlphaEddy * mTotal;
    } else {
      const dHStep = (hInst - prevH) * 0.5;
      const absDH = dHStep >= 0 ? dHStep : -dHStep;
      const wIrr = absDH > 1e-12 ? Math.min(1.0, (absDH / (kPin + absDH)) * 1.15) : 0;
      const aH = this.alphaEddyHalf;
      const omAH = this.oneMinusAlphaEddyHalf;
      let hCur = prevH;
      for (let s = 0; s < 2; s++) {
        hCur += dHStep;
        const mAn = fastTanh(hCur + alpha * mTotal + biasShift) - tanhBiasShift;
        const dMAn = mAn - mIrr;
        if (dHStep * dMAn > 0 && wIrr > 0) {
          mIrr += dMAn * wIrr;
          if (mIrr > 1.25) mIrr = 1.25;
          else if (mIrr < -1.25) mIrr = -1.25;
        }
        mTotal = oneMinusC * mIrr + c * mAn;
        eddy = aH * eddy + omAH * mTotal;
      }
    }
    ch.prevH = hInst;
    ch.magIrr = mIrr;
    ch.magTotal = mTotal;
    ch.eddyState = eddy;

    const shapedNorm = (fastTanh(hInst * this.coreGDrive + bDyn) - tanhBDyn) * invSech2BDivGDrive;
    const hystDelta = (mTotal - eddy) * this.eddyCoupling;
    const hAbsSmooth = Math.sqrt(hInst * hInst + 1e-6);
    const satFlux = (shapedNorm + hystDelta * (hAbsSmooth / (1.0 + hAbsSmooth))) * this.scaleBack;

    const out =
      this.postB0 * satFlux + this.postB1 * ch.fluxPostX1 - this.postA1 * ch.fluxPostY1;
    ch.fluxPostX1 = satFlux;
    ch.fluxPostY1 = out;
    return out;
  }

  /**
   * Block-hoisted register-local magnetic core loop for 2x..32x oversampled stages.
   * Loads all transformer/hysteresis constants and channel states once into CPU registers.
   * Dynamic H2 bias is updated once per base-rate sample (smooth 45 ms RMS envelope).
   */
  private processCoreBlock(ch: LineTransformerChannelState, buf: Float64Array, count: number): void {
    const preB0 = this.preB0;
    const preB1 = this.preB1;
    const preA1 = this.preA1;
    const postB0 = this.postB0;
    const postB1 = this.postB1;
    const postA1 = this.postA1;
    const coreDriveNorm = this.coreDriveNorm;
    const scaleBack = this.scaleBack;

    const c = this.jaReversibility;
    const oneMinusC = this.oneMinusJaReversibility;
    const kPin = this.jaPinning;
    const alpha = this.jaAlpha;
    const alphaEddy = this.alphaEddy;
    const oneMinusAlphaEddy = this.oneMinusAlphaEddy;
    const alphaEddyHalf = this.alphaEddyHalf;
    const oneMinusAlphaEddyHalf = this.oneMinusAlphaEddyHalf;
    const eddyCoupling = this.eddyCoupling;
    const gDrive = this.coreGDrive;

    // Update base-rate flux RMS envelope & dynamic asymmetry coefficients once per block
    let hSqAccum = 0;
    const hRms = Math.sqrt(ch.hEnvSq);
    const bDyn = this.effectiveAsym * 0.85 * (hRms / (0.35 + 0.8 * hRms));
    const tanhBDyn = fastTanh(bDyn);
    const biasShift = bDyn * 0.65;
    const tanhBiasShift = fastTanh(biasShift);
    const sech2B = 1.0 - tanhBDyn * tanhBDyn;
    const invSech2BDivGDrive = 1.0 / (Math.max(0.25, sech2B) * gDrive);

    let fluxPreX1 = ch.fluxPreX1;
    let fluxPreY1 = ch.fluxPreY1;
    let fluxPostX1 = ch.fluxPostX1;
    let fluxPostY1 = ch.fluxPostY1;
    let prevH = ch.prevH;
    let mIrr = ch.magIrr;
    let mTotal = ch.magTotal;
    let eddy = ch.eddyState;

    if (this.coreSubSteps === 1) {
      for (let i = 0; i < count; i++) {
        const xDriven = buf[i];
        const xFlux = preB0 * xDriven + preB1 * fluxPreX1 - preA1 * fluxPreY1;
        fluxPreX1 = xDriven;
        fluxPreY1 = xFlux;

        const hInst = xFlux * coreDriveNorm;
        hSqAccum += hInst * hInst;
        const dH = hInst - prevH;
        const mAn = fastTanh(hInst + alpha * mTotal + biasShift) - tanhBiasShift;
        const absDH = dH >= 0 ? dH : -dH;
        const dMAn = mAn - mIrr;
        if (dH * dMAn > 0 && absDH > 1e-12) {
          const wIrr = (absDH / (kPin + absDH)) * 1.15;
          mIrr += dMAn * (wIrr < 1.0 ? wIrr : 1.0);
          if (mIrr > 1.25) mIrr = 1.25;
          else if (mIrr < -1.25) mIrr = -1.25;
        }
        mTotal = oneMinusC * mIrr + c * mAn;
        prevH = hInst;

        eddy = alphaEddy * eddy + oneMinusAlphaEddy * mTotal;

        const shapedNorm = (fastTanh(hInst * gDrive + bDyn) - tanhBDyn) * invSech2BDivGDrive;
        const hystDelta = (mTotal - eddy) * eddyCoupling;
        const hAbsSmooth = Math.sqrt(hInst * hInst + 1e-6);
        const satFlux = (shapedNorm + hystDelta * (hAbsSmooth / (1.0 + hAbsSmooth))) * scaleBack;

        const out = postB0 * satFlux + postB1 * fluxPostX1 - postA1 * fluxPostY1;
        fluxPostX1 = satFlux;
        fluxPostY1 = out;
        buf[i] = out;
      }
    } else {
      for (let i = 0; i < count; i++) {
        const xDriven = buf[i];
        const xFlux = preB0 * xDriven + preB1 * fluxPreX1 - preA1 * fluxPreY1;
        fluxPreX1 = xDriven;
        fluxPreY1 = xFlux;

        const hInst = xFlux * coreDriveNorm;
        hSqAccum += hInst * hInst;
        const dHStep = (hInst - prevH) * 0.5;
        const absDH = dHStep >= 0 ? dHStep : -dHStep;
        const wIrr = absDH > 1e-12 ? Math.min(1.0, (absDH / (kPin + absDH)) * 1.15) : 0;
        let hCur = prevH;
        for (let s = 0; s < 2; s++) {
          hCur += dHStep;
          const mAn = fastTanh(hCur + alpha * mTotal + biasShift) - tanhBiasShift;
          const dMAn = mAn - mIrr;
          if (dHStep * dMAn > 0 && wIrr > 0) {
            mIrr += dMAn * wIrr;
            if (mIrr > 1.25) mIrr = 1.25;
            else if (mIrr < -1.25) mIrr = -1.25;
          }
          mTotal = oneMinusC * mIrr + c * mAn;
          eddy = alphaEddyHalf * eddy + oneMinusAlphaEddyHalf * mTotal;
        }
        prevH = hInst;

        const shapedNorm = (fastTanh(hInst * gDrive + bDyn) - tanhBDyn) * invSech2BDivGDrive;
        const hystDelta = (mTotal - eddy) * eddyCoupling;
        const hAbsSmooth = Math.sqrt(hInst * hInst + 1e-6);
        const satFlux = (shapedNorm + hystDelta * (hAbsSmooth / (1.0 + hAbsSmooth))) * scaleBack;

        const out = postB0 * satFlux + postB1 * fluxPostX1 - postA1 * fluxPostY1;
        fluxPostX1 = satFlux;
        fluxPostY1 = out;
        buf[i] = out;
      }
    }

    const avgHSq = hSqAccum / Math.max(1, count);
    ch.hEnvSq += this.alphaHEnvBase * (avgHSq - ch.hEnvSq);
    ch.fluxPreX1 = fluxPreX1;
    ch.fluxPreY1 = fluxPreY1;
    ch.fluxPostX1 = fluxPostX1;
    ch.fluxPostY1 = fluxPostY1;
    ch.prevH = prevH;
    ch.magIrr = mIrr;
    ch.magTotal = mTotal;
    ch.eddyState = eddy;
  }

  private processChannelSingle(ch: LineTransformerChannelState, dryIn: number): number {
    // Stage 0: Linear primary transformer network (pre-core)
    let x = ch.preHpf.processSample(dryIn);
    x = ch.preLow.processSample(x);
    x = ch.preMid.processSample(x);
    if (this.boostActive) {
      x = ch.boostLoadFilter.processSample(x);
    }

    // Track slow pre-crush RMS envelope (Boost excluded so Boost remains a true +3 dB push)
    ch.preEnvSq += this.alphaPreEnv * (x * x - ch.preEnvSq);

    // Apply input Crush & Boost drive into magnetic core
    const driven = x * this.inputDrive;

    // Stage 1: Polyphase linear-phase oversampling cascade around magnetic core
    let coreOut: number;
    const stagesCount = this.osStagesCount;
    const coreActive = this.strengthCoupling > 0;

    if (stagesCount === 0) {
      coreOut = coreActive ? this.evalCoreSample(ch, driven) : driven;
    } else if (stagesCount === 1) {
      // 2x fast path
      const s0 = this.stageScratch0;
      ch.stages[0].upsample(driven, s0, 0);
      if (coreActive) this.processCoreBlock(ch, s0, 2);
      coreOut = ch.stages[0].downsample(s0[0], s0[1]);
    } else if (stagesCount === 2) {
      // 4x
      const s0 = this.stageScratch0;
      const s1 = this.stageScratch1;
      ch.stages[0].upsample(driven, s0, 0);
      ch.stages[1].upsampleBlock(s0, 2, s1);
      if (coreActive) this.processCoreBlock(ch, s1, 4);
      ch.stages[1].downsampleBlock(s1, 2, s0);
      coreOut = ch.stages[0].downsample(s0[0], s0[1]);
    } else if (stagesCount === 3) {
      // 8x
      const s0 = this.stageScratch0;
      const s1 = this.stageScratch1;
      const s2 = this.stageScratch2;
      ch.stages[0].upsample(driven, s0, 0);
      ch.stages[1].upsampleBlock(s0, 2, s1);
      ch.stages[2].upsampleBlock(s1, 4, s2);
      if (coreActive) this.processCoreBlock(ch, s2, 8);
      ch.stages[2].downsampleBlock(s2, 4, s1);
      ch.stages[1].downsampleBlock(s1, 2, s0);
      coreOut = ch.stages[0].downsample(s0[0], s0[1]);
    } else if (stagesCount === 4) {
      // 16x
      const s0 = this.stageScratch0;
      const s1 = this.stageScratch1;
      const s2 = this.stageScratch2;
      const s3 = this.stageScratch3;
      ch.stages[0].upsample(driven, s0, 0);
      ch.stages[1].upsampleBlock(s0, 2, s1);
      ch.stages[2].upsampleBlock(s1, 4, s2);
      ch.stages[3].upsampleBlock(s2, 8, s3);
      if (coreActive) this.processCoreBlock(ch, s3, 16);
      ch.stages[3].downsampleBlock(s3, 8, s2);
      ch.stages[2].downsampleBlock(s2, 4, s1);
      ch.stages[1].downsampleBlock(s1, 2, s0);
      coreOut = ch.stages[0].downsample(s0[0], s0[1]);
    } else {
      // 32x
      const s0 = this.stageScratch0;
      const s1 = this.stageScratch1;
      const s2 = this.stageScratch2;
      const s3 = this.stageScratch3;
      const s4 = this.stageScratch4;
      ch.stages[0].upsample(driven, s0, 0);
      ch.stages[1].upsampleBlock(s0, 2, s1);
      ch.stages[2].upsampleBlock(s1, 4, s2);
      ch.stages[3].upsampleBlock(s2, 8, s3);
      ch.stages[4].upsampleBlock(s3, 16, s4);
      if (coreActive) this.processCoreBlock(ch, s4, 32);
      ch.stages[4].downsampleBlock(s4, 16, s3);
      ch.stages[3].downsampleBlock(s3, 8, s2);
      ch.stages[2].downsampleBlock(s2, 4, s1);
      ch.stages[1].downsampleBlock(s1, 2, s0);
      coreOut = ch.stages[0].downsample(s0[0], s0[1]);
    }

    // Stage 2: Level-aware CRUSH auto-gain + Out Gain + secondary transformer linear network
    let y = coreOut * this.computeOutCompGain(ch.preEnvSq);
    y = ch.postHigh.processSample(y);
    y = ch.postLpf.processSample(y);
    if (this.dnaEnabled) {
      y = ch.dnaDispersion.processSample(y);
    }

    // Stage 3: Optional transparent 4.5 Hz DC filter
    if (this.dcFilterEnabled) {
      const dcOut = y - ch.dcPrevIn + this.dcCoeff * ch.dcPrevOut;
      ch.dcPrevIn = y;
      ch.dcPrevOut = dcOut;
      y = dcOut;
    }

    return Number.isFinite(y) ? y : dryIn;
  }

  private getAlignedDry(ch: LineTransformerChannelState, dryIn: number): number {
    const lat = this.latencySamples;
    if (lat <= 0) return dryIn;

    const buf = ch.dryDelayBuf;
    const len = buf.length; // 64 (max latency 37 samples)
    const wIdx = ch.dryDelayIdx;
    buf[wIdx] = dryIn;
    let rIdx = wIdx - lat;
    if (rIdx < 0) rIdx += len;
    const delayed = buf[rIdx];
    ch.dryDelayIdx = wIdx + 1 >= len ? 0 : wIdx + 1;
    return delayed;
  }

  /**
   * 1-pole allpass cascade matching preHpf (+180..0 deg) and postLpf (0..-180 deg) phase
   * so parallel wet/dry blending avoids comb-filtering while keeping unit magnitude.
   */
  private applyDryPhaseMatch(ch: LineTransformerChannelState, alignedDry: number): number {
    const apH = this.apHpfCoeff;
    const ydH = -(apH * alignedDry + ch.apHpfX1 - apH * ch.apHpfY1);
    ch.apHpfX1 = alignedDry;
    ch.apHpfY1 = -ydH;

    const apL = this.apLpfCoeff;
    const ydL = apL * ydH + ch.apLpfX1 - apL * ch.apLpfY1;
    ch.apLpfX1 = ydH;
    ch.apLpfY1 = ydL;
    return ydL;
  }

  /**
   * Stereo processing matching UniversalDspProcessorInstance's dryRef PDC contract.
   * dryRef contains the exact unprocessed delayed input.
   */
  public process(inL: number, inR: number, dryRef: StereoSamplePair, wetOut: StereoSamplePair): void {
    LineTransformerDsp.recordRawHistory(this.chL, inL);
    LineTransformerDsp.recordRawHistory(this.chR, inR);
    dryRef.left = this.getAlignedDry(this.chL, inL);
    dryRef.right = this.getAlignedDry(this.chR, inR);
    wetOut.left = this.processChannelSingle(this.chL, inL);
    wetOut.right = this.processChannelSingle(this.chR, inR);

    if (this.incomingDsp !== null) {
      const inc = this.incomingDsp;
      const incDry = this.trOutPair; // reuse scratch cleanly
      const incWetL = inc.processChannelSingle(inc.chL, inL);
      const incWetR = inc.processChannelSingle(inc.chR, inR);
      LineTransformerDsp.recordRawHistory(inc.chL, inL);
      LineTransformerDsp.recordRawHistory(inc.chR, inR);
      incDry.left = inc.getAlignedDry(inc.chL, inL);
      incDry.right = inc.getAlignedDry(inc.chR, inR);
      inc.applyDryPhaseMatch(inc.chL, incDry.left);
      inc.applyDryPhaseMatch(inc.chR, incDry.right);

      const p = this.osFadePos / this.osFadeLen;
      const w = 0.5 * (1.0 - Math.cos(Math.PI * p));
      const omw = 1.0 - w;
      wetOut.left = omw * wetOut.left + w * incWetL;
      wetOut.right = omw * wetOut.right + w * incWetR;
      dryRef.left = omw * dryRef.left + w * incDry.left;
      dryRef.right = omw * dryRef.right + w * incDry.right;
      this.osFadePos += 1;
      if (this.osFadePos >= this.osFadeLen) {
        this.completeIncomingSwap();
      }
    }
  }

  /**
   * Stereo processing with phase-matched parallel dry/wet MIX (zero comb-filtering at 0<mix<1,
   * bit-exact unprocessed delayed dry null at mix=0, full voicing wet at mix=1),
   * plus glitch-free live oversampling/voicing dual-path transitions and smooth bypass crossfade.
   */
  public processBlended(
    inL: number,
    inR: number,
    mix: number,
    dryMix: number,
    out: StereoSamplePair
  ): void {
    LineTransformerDsp.recordRawHistory(this.chL, inL);
    LineTransformerDsp.recordRawHistory(this.chR, inR);

    if (!this.isTransitionClone && this.isBypassedSettled()) {
      const target = this.parallelWetOnly ? 0 : 1;
      out.left = target * inL;
      out.right = target * inR;
      return;
    }

    const alignedDryL = this.getAlignedDry(this.chL, inL);
    const alignedDryR = this.getAlignedDry(this.chR, inR);
    const wetL = this.processChannelSingle(this.chL, inL);
    const wetR = this.processChannelSingle(this.chR, inR);
    // Keep allpass states continuously warmed to prevent clicks when crossing mix=0
    const phasedDryL = this.applyDryPhaseMatch(this.chL, alignedDryL);
    const phasedDryR = this.applyDryPhaseMatch(this.chR, alignedDryR);

    let actL: number;
    let actR: number;
    if (mix <= 0) {
      actL = Number.isFinite(alignedDryL) ? alignedDryL : inL;
      actR = Number.isFinite(alignedDryR) ? alignedDryR : inR;
    } else if (dryMix <= 0) {
      actL = Number.isFinite(wetL) ? wetL : inL;
      actR = Number.isFinite(wetR) ? wetR : inR;
    } else {
      const outL = phasedDryL * dryMix + wetL * mix;
      const outR = phasedDryR * dryMix + wetR * mix;
      actL = Number.isFinite(outL) ? outL : inL;
      actR = Number.isFinite(outR) ? outR : inR;
    }

    if (this.incomingDsp !== null) {
      const incOut = this.trOutPair;
      this.incomingDsp.processBlended(inL, inR, mix, dryMix, incOut);
      const p = this.osFadePos / this.osFadeLen;
      const w = 0.5 * (1.0 - Math.cos(Math.PI * p));
      const omw = 1.0 - w;
      actL = omw * actL + w * incOut.left;
      actR = omw * actR + w * incOut.right;
      this.osFadePos += 1;
      if (this.osFadePos >= this.osFadeLen) {
        this.completeIncomingSwap();
      }
    }

    if (!this.isTransitionClone && (this.bypassFade > 0 || this.bypassFadePos < this.bypassFadeLen)) {
      const bf = this.advanceBypassFade();
      const omb = 1.0 - bf;
      const bypL = this.parallelWetOnly ? 0 : inL;
      const bypR = this.parallelWetOnly ? 0 : inR;
      actL = omb * actL + bf * bypL;
      actR = omb * actR + bf * bypR;
    }

    out.left = Number.isFinite(actL) ? actL : inL;
    out.right = Number.isFinite(actR) ? actR : inR;
  }

  /**
   * Native single-channel mono processing with phase-matched parallel dry/wet mix,
   * live oversampling/voicing transitions, and smooth bypass crossfade.
   * Executes only channel L (half CPU of stereo) for mono channel inserts.
   */
  public processMonoBlended(sample: number, mix: number, dryMix: number): number {
    LineTransformerDsp.recordRawHistory(this.chL, sample);

    if (!this.isTransitionClone && this.isBypassedSettled()) {
      return this.parallelWetOnly ? 0 : sample;
    }

    const alignedDry = this.getAlignedDry(this.chL, sample);
    const wet = this.processChannelSingle(this.chL, sample);
    const phasedDry = this.applyDryPhaseMatch(this.chL, alignedDry);

    let act: number;
    if (mix <= 0) {
      act = Number.isFinite(alignedDry) ? alignedDry : sample;
    } else if (dryMix <= 0) {
      act = Number.isFinite(wet) ? wet : sample;
    } else {
      const out = phasedDry * dryMix + wet * mix;
      act = Number.isFinite(out) ? out : sample;
    }

    if (this.incomingDsp !== null) {
      const incOut = this.incomingDsp.processMonoBlended(sample, mix, dryMix);
      const p = this.osFadePos / this.osFadeLen;
      const w = 0.5 * (1.0 - Math.cos(Math.PI * p));
      act = (1.0 - w) * act + w * incOut;
      this.osFadePos += 1;
      if (this.osFadePos >= this.osFadeLen) {
        this.completeIncomingSwap();
      }
    }

    if (!this.isTransitionClone && (this.bypassFade > 0 || this.bypassFadePos < this.bypassFadeLen)) {
      const bf = this.advanceBypassFade();
      const byp = this.parallelWetOnly ? 0 : sample;
      act = (1.0 - bf) * act + bf * byp;
    }

    return Number.isFinite(act) ? act : sample;
  }
}
