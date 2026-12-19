import { BiquadFilter } from '../filters/BiquadFilter';
import { fastTanh } from '../filters/FastMath';
import { HalfBand2xStage, HB_COEFFS_S1_K12, HB_COEFFS_S2_K6 } from '../filters/HalfBandFir';
import { NOMINAL_0VU_INTERNAL } from '../preamps/TascamPreamp';
import { StageMeterTelemetry } from '../metering/ChannelMeter';
import { StereoSamplePair } from './ProcessorRegistry';
import { MatchedLowpass2Pole, MatchedShelf1Pole } from './ReelTapeMachinesProcessor';
import {
  evalSm468MagneticShaper,
  getSm468DspSpeedParams,
  isSm468SpeedDocumented,
  resolveSm468SpeedSpec,
} from './Sm468Spec';
import {
  AMPEX_ATR102_CANONICAL_NAME,
  ATR102_ACCESSORY_IO_TRANSFORMERS,
  ATR102_CALIBRATION_LEVELS,
  ATR102_EQ_STANDARDS,
  ATR102_FORMULATIONS,
  ATR102_HEADS,
  ATR102_OS_LATENCY_2X,
  ATR102_OS_LATENCY_4X,
  ATR102_TRANSPORT_SPEC,
  AmpexAtr102Params,
  Atr102CalFluxId,
  Atr102EqFamily,
  Atr102EqStandardId,
  Atr102FormulationId,
  Atr102HumModeId,
  Atr102IoModeId,
  Atr102SignalPathId,
  Atr102SpeedIps,
  Atr102TransformerSpec,
  Atr102TransportStateId,
  DEFAULT_ATR102_PARAMS,
  getAtr102VelocityMps,
  resolveAtr102EqStandard,
  resolveAtr102SpeedIps,
} from './AmpexAtr102Spec';

const ATR_DELAY_RING_SIZE = 1024;
const ATR_DELAY_RING_MASK = ATR_DELAY_RING_SIZE - 1;
const ATR_DRY_RING_SIZE = 1024;
const ATR_DRY_RING_MASK = ATR_DRY_RING_SIZE - 1;

let globalAtr102InstanceSeq = 1;

export interface Atr102SubsystemMask {
  tapeHiss: boolean;
  electronicsNoise: boolean;
  mainsHum: boolean;
  modulationNoise: boolean;
  crosstalk: boolean;
  wow: boolean;
  flutter: boolean;
  scrapeFlutter: boolean;
  magneticCore: boolean;
  electronicsColoration: boolean;
}

export interface Atr102TransportTelemetry {
  transportState: Atr102TransportStateId;
  speedIps: Atr102SpeedIps;
  capstanServoLocked: boolean;
  hasPinchRoller: boolean;
  tapeLiftersEngaged: boolean;
  tensionArmNorm: number; // 0 = centered constant tension
  dynamicTensionNorm: number; // 1.0 = nominal constant tension
  tapeTimerSeconds: number;
  eraseHeadActive: boolean;
  recHeadActive: boolean;
  reproHeadActive: boolean;
}

export interface Atr102StereoVuTelemetry {
  left: StageMeterTelemetry;
  right: StageMeterTelemetry;
}

/**
 * Independent accessory balanced I/O line transformer stage for AMPEX ATR-102.
 * ONLY active when `atrIoMode === 1` (optional balanced I/O accessory module).
 * Standard 1977 ATR-102 factory I/O is transformerless unbalanced solid-state line.
 */
class Atr102AccessoryTransformer {
  private readonly couplingHpf: BiquadFilter;
  private readonly warmthShelf: BiquadFilter;
  private readonly windingLpf: MatchedLowpass2Pole;

  private active = false;
  private fluxAlpha = 0.01;
  private fluxState = 0;
  private satRef = 1;
  private invSatRef = 1;
  private hfSatBlend = 0.16;
  private evenAsym = 0;
  private tanhEvenAsym = 0;
  private invSech2Asym = 1;

  constructor(sampleRate: number) {
    this.couplingHpf = new BiquadFilter(sampleRate);
    this.warmthShelf = new BiquadFilter(sampleRate);
    this.windingLpf = new MatchedLowpass2Pole(sampleRate);
  }

  public configure(spec: Atr102TransformerSpec | null, sampleRate: number, immediate: boolean): void {
    if (!spec) {
      this.active = false;
      this.fluxState = 0;
      return;
    }
    this.active = true;
    const nyquistSafe = sampleRate * 0.45;
    this.couplingHpf.setParameters('highpass', Math.min(nyquistSafe, spec.couplingHpfHz), 0.707, 0, immediate);
    this.warmthShelf.setParameters('lowshelf', Math.min(nyquistSafe, spec.warmthShelfHz), 0.707, spec.warmthDb, immediate);
    this.windingLpf.setLowpass(spec.windingLpfHz, spec.windingQ);

    this.fluxAlpha = 1.0 - Math.exp((-2 * Math.PI * spec.fluxCornerHz) / Math.max(8000, sampleRate));
    this.satRef = NOMINAL_0VU_INTERNAL * spec.satDriveScale;
    this.invSatRef = 1.0 / this.satRef;
    this.hfSatBlend = spec.hfSatBlend;
    this.evenAsym = spec.evenAsym;
    this.tanhEvenAsym = Math.tanh(spec.evenAsym);
    const sech2 = 1.0 - this.tanhEvenAsym * this.tanhEvenAsym;
    this.invSech2Asym = 1.0 / Math.max(0.25, sech2);
  }

  public reset(): void {
    this.couplingHpf.resetState();
    this.warmthShelf.resetState();
    this.windingLpf.reset();
    this.fluxState = 0;
  }

  public isActive(): boolean {
    return this.active;
  }

  public processSample(x: number): number {
    if (!this.active) return x;
    let y = this.couplingHpf.processSample(x);
    y = this.warmthShelf.processSample(y);
    this.fluxState += this.fluxAlpha * (y - this.fluxState);
    const coreExc = this.fluxState * (1.0 - this.hfSatBlend) + y * this.hfSatBlend;
    const u = coreExc * this.invSatRef;
    const satDelta = ((fastTanh(u + this.evenAsym) - this.tanhEvenAsym) * this.invSech2Asym - u) * this.satRef;
    y = y + satDelta;
    return this.windingLpf.processSample(y);
  }
}

class Atr102ChannelState {
  // Optional balanced I/O accessory transformers (null/inactive in 1977 unbalanced mode)
  public readonly inputXfmr: Atr102AccessoryTransformer;
  public readonly outputXfmr: Atr102AccessoryTransformer;

  // Input / Output solid-state electronics filters (NO fake tube topology!)
  public readonly inputHpf: BiquadFilter;
  public readonly outputHpf: BiquadFilter;
  public readonly outputLpf: MatchedLowpass2Pole;

  // Record amplifier, EQ, alignment & user calibration trims
  public readonly recEqLow: MatchedShelf1Pole;
  public readonly recEqHigh: MatchedShelf1Pole;
  public readonly recHfTrim: BiquadFilter;
  public readonly recShelfTrim: BiquadFilter;
  public readonly recAlignZero: MatchedShelf1Pole;
  public readonly recAlignLpf: MatchedLowpass2Pole;
  public readonly recBiasPreHf: BiquadFilter;

  // Dedicated RECORD HEAD stack (used during SYNC monitor pass!)
  public readonly syncHeadSubDip: BiquadFilter;
  public readonly syncHeadBump: BiquadFilter;
  public readonly syncHeadGapLpf: MatchedLowpass2Pole;
  public readonly syncHeadIndLpf: MatchedLowpass2Pole;
  public readonly syncHfCompShelf: BiquadFilter;

  // Dedicated REPRODUCE HEAD stack (used during REPRO pass — non-destructive!)
  public readonly reproHeadSubDip: BiquadFilter;
  public readonly reproHeadBump: BiquadFilter;
  public readonly reproHeadGapLpf: MatchedLowpass2Pole;
  public readonly reproHeadIndLpf: MatchedLowpass2Pole;
  public readonly reproBiasEraseShelf: BiquadFilter;

  // Repro EQ de-emphasis (exact algebraic inverse of REC EQ) & user trims
  public readonly reproEqLow: MatchedShelf1Pole;
  public readonly reproEqHigh: MatchedShelf1Pole;
  public readonly reproHfTrim: BiquadFilter;
  public readonly reproLfTrim: BiquadFilter;
  // SM468 sensitivity shelf (+1.0 dB HF tilt over +0.5 dB @ 1 kHz; bypassed for Ampex 456 & HO+9)
  public readonly sm468SensShelf: BiquadFilter;

  // Wavelength-dependent crosstalk coupling LPF (LF fringes more across ¼" 2T guard band!)
  public readonly crosstalkLpf: BiquadFilter;

  // Oversampled magnetic tape core (Ampex ¼" 2T independent hysteresis curve)
  public readonly osStage1: HalfBand2xStage;
  public readonly osStage2: HalfBand2xStage;
  public fluxPreX1 = 0;
  public fluxPreY1 = 0;
  public fluxPostX1 = 0;
  public fluxPostY1 = 0;
  public prevH = 0;
  public magIrr = 0;
  public magTotal = 0;
  public eddyState = 0;
  public slewState = 0;
  public modFluxEnv = 0;

  // Base-rate DC blocker
  public dcPrevIn = 0;
  public dcPrevOut = 0;

  // Strictly decoupled PRNG streams (hiss, electronics, modulation, erase residual)
  public hissPrng: number;
  public hissSeedInit: number;
  public hissLpState = 0;

  public elecPrng: number;
  public elecSeedInit: number;
  public pinkB0 = 0;
  public pinkB1 = 0;
  public pinkB2 = 0;

  public modPrng: number;
  public modSeedInit: number;
  public modNoiseLpState = 0;

  public erasePrng: number;
  public eraseSeedInit: number;
  public eraseLpState = 0;

  // Fractional delay ring for pinch-roller-less servo transport + scrape-flutter idler
  public readonly delayBuf = new Float64Array(ATR_DELAY_RING_SIZE);
  public delayWriteIdx = 0;

  // Dry alignment delay ring for THRU / Dry-Wet phase coherence
  public readonly dryBuf = new Float64Array(ATR_DRY_RING_SIZE);
  public dryWriteIdx = 0;

  // Independent per-channel VU meter ballistics (Ampex L/R meters!)
  public vuLevel = 0;
  public vuInstant = 0;
  public vuPeak = 0;
  public vuClip = false;
  public vuPeakHoldSamples = 0;
  public vuClipHoldSamples = 0;

  constructor(sampleRate: number, noiseSeed: number) {
    this.inputXfmr = new Atr102AccessoryTransformer(sampleRate);
    this.outputXfmr = new Atr102AccessoryTransformer(sampleRate);

    this.inputHpf = new BiquadFilter(sampleRate);
    this.outputHpf = new BiquadFilter(sampleRate);
    this.outputLpf = new MatchedLowpass2Pole(sampleRate);

    this.recEqLow = new MatchedShelf1Pole(sampleRate);
    this.recEqHigh = new MatchedShelf1Pole(sampleRate);
    this.recHfTrim = new BiquadFilter(sampleRate);
    this.recShelfTrim = new BiquadFilter(sampleRate);
    this.recAlignZero = new MatchedShelf1Pole(sampleRate);
    this.recAlignLpf = new MatchedLowpass2Pole(sampleRate);
    this.recBiasPreHf = new BiquadFilter(sampleRate);

    this.syncHeadSubDip = new BiquadFilter(sampleRate);
    this.syncHeadBump = new BiquadFilter(sampleRate);
    this.syncHeadGapLpf = new MatchedLowpass2Pole(sampleRate);
    this.syncHeadIndLpf = new MatchedLowpass2Pole(sampleRate);
    this.syncHfCompShelf = new BiquadFilter(sampleRate);

    this.reproHeadSubDip = new BiquadFilter(sampleRate);
    this.reproHeadBump = new BiquadFilter(sampleRate);
    this.reproHeadGapLpf = new MatchedLowpass2Pole(sampleRate);
    this.reproHeadIndLpf = new MatchedLowpass2Pole(sampleRate);
    this.reproBiasEraseShelf = new BiquadFilter(sampleRate);

    this.reproEqLow = new MatchedShelf1Pole(sampleRate);
    this.reproEqHigh = new MatchedShelf1Pole(sampleRate);
    this.reproHfTrim = new BiquadFilter(sampleRate);
    this.reproLfTrim = new BiquadFilter(sampleRate);
    this.sm468SensShelf = new BiquadFilter(sampleRate);

    this.crosstalkLpf = new BiquadFilter(sampleRate);

    this.osStage1 = new HalfBand2xStage(HB_COEFFS_S1_K12, 0, false);
    this.osStage2 = new HalfBand2xStage(HB_COEFFS_S2_K6, 3, false);

    const base = (noiseSeed >>> 0) || 0x7f4a7c15;
    this.hissSeedInit = base;
    this.elecSeedInit = (Math.imul(base ^ 0x9e3779b9, 0x85ebca6b) >>> 0) || 0x13579bdf;
    this.modSeedInit = (Math.imul(base ^ 0xc2b2ae35, 0x27d4eb2f) >>> 0) || 0x2468ace1;
    this.eraseSeedInit = (Math.imul(base ^ 0x517cc1b7, 0x165667b1) >>> 0) || 0x3c6ef372;
    this.hissPrng = this.hissSeedInit;
    this.elecPrng = this.elecSeedInit;
    this.modPrng = this.modSeedInit;
    this.erasePrng = this.eraseSeedInit;
  }

  public setNoiseSeed(seed: number): void {
    const base = (seed >>> 0) || 0x7f4a7c15;
    this.hissSeedInit = base;
    this.elecSeedInit = (Math.imul(base ^ 0x9e3779b9, 0x85ebca6b) >>> 0) || 0x13579bdf;
    this.modSeedInit = (Math.imul(base ^ 0xc2b2ae35, 0x27d4eb2f) >>> 0) || 0x2468ace1;
    this.eraseSeedInit = (Math.imul(base ^ 0x517cc1b7, 0x165667b1) >>> 0) || 0x3c6ef372;
    this.hissPrng = this.hissSeedInit;
    this.elecPrng = this.elecSeedInit;
    this.modPrng = this.modSeedInit;
    this.erasePrng = this.eraseSeedInit;
  }

  public reset(): void {
    this.inputXfmr.reset();
    this.outputXfmr.reset();
    this.inputHpf.resetState();
    this.outputHpf.resetState();
    this.outputLpf.reset();
    this.recEqLow.reset();
    this.recEqHigh.reset();
    this.recHfTrim.resetState();
    this.recShelfTrim.resetState();
    this.recAlignZero.reset();
    this.recAlignLpf.reset();
    this.recBiasPreHf.resetState();
    this.syncHeadSubDip.resetState();
    this.syncHeadBump.resetState();
    this.syncHeadGapLpf.reset();
    this.syncHeadIndLpf.reset();
    this.syncHfCompShelf.resetState();
    this.reproHeadSubDip.resetState();
    this.reproHeadBump.resetState();
    this.reproHeadGapLpf.reset();
    this.reproHeadIndLpf.reset();
    this.reproBiasEraseShelf.resetState();
    this.reproEqLow.reset();
    this.reproEqHigh.reset();
    this.reproHfTrim.resetState();
    this.reproLfTrim.resetState();
    this.sm468SensShelf.resetState();
    this.crosstalkLpf.resetState();

    this.osStage1.reset();
    this.osStage2.reset();

    this.fluxPreX1 = 0;
    this.fluxPreY1 = 0;
    this.fluxPostX1 = 0;
    this.fluxPostY1 = 0;
    this.prevH = 0;
    this.magIrr = 0;
    this.magTotal = 0;
    this.eddyState = 0;
    this.slewState = 0;
    this.modFluxEnv = 0;

    this.dcPrevIn = 0;
    this.dcPrevOut = 0;

    this.hissPrng = this.hissSeedInit;
    this.elecPrng = this.elecSeedInit;
    this.modPrng = this.modSeedInit;
    this.erasePrng = this.eraseSeedInit;
    this.hissLpState = 0;
    this.pinkB0 = 0;
    this.pinkB1 = 0;
    this.pinkB2 = 0;
    this.modNoiseLpState = 0;
    this.eraseLpState = 0;

    this.delayBuf.fill(0);
    this.delayWriteIdx = 0;
    this.dryBuf.fill(0);
    this.dryWriteIdx = 0;

    this.vuLevel = 0;
    this.vuInstant = 0;
    this.vuPeak = 0;
    this.vuClip = false;
    this.vuPeakHoldSamples = 0;
    this.vuClipHoldSamples = 0;
  }

  private stepXorshift(state: number): number {
    let x = state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x === 0 ? 0x9e3779b9 : x;
  }

  public nextHiss(): number {
    const x = this.stepXorshift(this.hissPrng);
    this.hissPrng = x;
    return x / 2147483648.0 - 1.0;
  }

  public nextElec(): number {
    const x = this.stepXorshift(this.elecPrng);
    this.elecPrng = x;
    return x / 2147483648.0 - 1.0;
  }

  public nextMod(): number {
    const x = this.stepXorshift(this.modPrng);
    this.modPrng = x;
    return x / 2147483648.0 - 1.0;
  }

  public nextErase(): number {
    const x = this.stepXorshift(this.erasePrng);
    this.erasePrng = x;
    return x / 2147483648.0 - 1.0;
  }
}

/**
 * Pure TypeScript, zero-allocation electroacoustic DSP engine for AMPEX ATR-102 (1977).
 * Completely independent from Studer A827 / A80 RC models.
 * Supports RT (AudioWorklet / ScriptProcessor) and offline rendering with identical sample math.
 */
export class AmpexAtr102Dsp {
  public readonly canonicalName = AMPEX_ATR102_CANONICAL_NAME;
  public readonly sampleRate: number;
  private readonly chL: Atr102ChannelState;
  private readonly chR: Atr102ChannelState;
  private readonly centerDelaySamples: number;
  private activeOsFactor: 2 | 4 = 4;
  private maxOversamplingFactor = 32;
  private totalLatencySamples: number;

  // Zero-allocation oversampling scratch buffers
  private readonly osScratch1 = new Float64Array(2);
  private readonly osScratch2 = new Float64Array(4);

  // Diagnostic subsystem isolation mask (all active by default)
  private mask: Atr102SubsystemMask = {
    tapeHiss: true,
    electronicsNoise: true,
    mainsHum: true,
    modulationNoise: true,
    crosstalk: true,
    wow: true,
    flutter: true,
    scrapeFlutter: true,
    magneticCore: true,
    electronicsColoration: true,
  };

  // Active configuration state
  private signalPath: Atr102SignalPathId = 2; // REPRO
  private speedIps: Atr102SpeedIps = 15;
  private eqFamily: Atr102EqFamily = 'NAB';
  private eqStandardId: Atr102EqStandardId = 'NAB_15';
  private ioMode: Atr102IoModeId = 0; // UNBALANCED_STD
  private tapeType: Atr102FormulationId = 0; // Ampex 456
  private calFluxId: Atr102CalFluxId = 2; // 0 VU / 370 nWb/m (1977 factory reference)
  private biasIdx: 0 | 1 | 2 = 1; // NORMAL
  private humMode: Atr102HumModeId = 0; // OFF
  private transportState: Atr102TransportStateId = 1; // PLAY

  // Gains & calibration drive
  private recLevelGain = 1.0;
  private reproLevelGain = 1.0;
  private calDriveGain = 1.0;
  private calInvGain = 1.0;
  private fluxDriveGain = 1.0; // Exact linear flux drive ratio 10^(vuDb/20) rel. 370 nWb/m = 0 VU
  private fluxReproComp = 1.0;

  // Solid-state electronic saturation scales (separate from magnetic tape & transformers!)
  private readonly inputElecSatRef: number;
  private readonly inputElecInvSatRef: number;
  private readonly outputElecSatRef: number;
  private readonly outputElecInvSatRef: number;

  // ATR-102 independent magnetic core coefficients
  private coreInvRef = 1.0 / (NOMINAL_0VU_INTERNAL * 3.45);
  private coreScaleBack = NOMINAL_0VU_INTERNAL * 3.45;
  private jaPinning = 0.39;
  private jaReversibility = 0.34;
  private jaAlpha = 0.145;
  private kneeShape = 0.84;
  private sm468SensGain = 1.0;
  private sm468CurvePowerP = 3.04;
  private sm468SpeedDocumented = true;
  private coreAsym = 0.011;
  private tanhCoreAsym = 0;
  private invSech2CoreAsym = 1;
  private hystMix = 0.125;
  private alphaEddy = 0.58;
  private alphaSlew = 0.48;
  private slewClampThresh = 0.78;
  private modFluxAlpha = 0.01;
  private preB0 = 1;
  private preB1 = 0;
  private preA1 = 0;
  private postB0 = 1;
  private postB1 = 0;
  private postA1 = 0;
  private readonly dcCoeff: number;

  // Noise, hum, erase residual & crosstalk scalars
  private nrLinearScale = Math.pow(10, -24 / 20);
  private hissAmp = 0;
  private elecNoiseAmp = 0;
  private modNoiseGain = 0;
  private eraseResidualAmp = 0;
  private hissLpAlpha = 0.5;
  private modLpAlpha = 0.45;
  private eraseLpAlpha = 0.6;
  private humAmp = 0;
  private humPhase = 0;
  private humPhaseInc = 0;
  private crosstalkGain = 0;
  private prevTapeL = 0;
  private prevTapeR = 0;

  // Ampex ATR-102 servo transport (no pinch roller) + tension arms + scrape-flutter idler
  private wowFlutterNorm = 0.18;
  private scrapeNorm = 0.20;
  private reelWowDepthSamples = 0;
  private tensionArmDepthSamples = 0;
  private capstanFlutterDepthSamples = 0;
  private scrapeDepthSamples = 0;
  private contactAmDepth = 0;
  private scrapeAmDepth = 0;
  private reelWowPhase = 0;
  private tensionArmPhase = 0;
  private capstanFlutterPhase = 0;
  private scrapePhase = 0;
  private scrapeHarmPhase = 0;
  private reelWowPhaseInc = 0;
  private tensionArmPhaseInc = 0;
  private capstanFlutterPhaseInc = 0;
  private scrapePhaseInc = 0;
  private scrapeHarmPhaseInc = 0;
  private currentTensionArmNorm = 0;
  private currentDynamicTensionNorm = 1.0;
  private tapeTimerSeconds = 0;

  // VU meter ballistics (visual-only)
  private readonly vuRiseCoeff: number;
  private readonly vuFallCoeff: number;
  private readonly vuPeakDropPerSample: number;
  private readonly vuPeakHoldLimit: number;
  private readonly vuClipHoldLimit: number;

  // Parameter cache to prevent redundant filter recalculation
  private hasCachedConfig = false;
  private lastParams: AmpexAtr102Params = { ...DEFAULT_ATR102_PARAMS };
  private lastOsFactor = -1;

  constructor(sampleRate: number, initialParams?: Partial<AmpexAtr102Params>) {
    this.sampleRate = Math.max(8000, sampleRate);
    const seq = globalAtr102InstanceSeq++;
    const seedL = Math.imul(seq * 2 + 1, 0x7f4a7c15) >>> 0;
    const seedR = Math.imul(seq * 2 + 2, 0x9e3779b9) >>> 0;

    this.chL = new Atr102ChannelState(this.sampleRate, seedL);
    this.chR = new Atr102ChannelState(this.sampleRate, seedR);

    this.centerDelaySamples = Math.round(0.003 * this.sampleRate); // Exact 144 @ 48 kHz (PDC matched!)
    this.totalLatencySamples = ATR102_OS_LATENCY_4X + this.centerDelaySamples;

    this.dcCoeff = Math.exp((-2 * Math.PI * 3.8) / this.sampleRate);

    // High-headroom discrete/op-amp solid-state line electronics (~+20 dBu class approx)
    this.inputElecSatRef = NOMINAL_0VU_INTERNAL * 18.5;
    this.inputElecInvSatRef = 1.0 / this.inputElecSatRef;
    this.outputElecSatRef = NOMINAL_0VU_INTERNAL * 20.0;
    this.outputElecInvSatRef = 1.0 / this.outputElecSatRef;

    // Classic VU meter ballistics (~300 ms integration class approximation)
    this.vuRiseCoeff = 1.0 - Math.exp(-1.0 / (0.092 * this.sampleRate));
    this.vuFallCoeff = 1.0 - Math.exp(-1.0 / (0.145 * this.sampleRate));
    this.vuPeakHoldLimit = Math.round(0.45 * this.sampleRate);
    this.vuClipHoldLimit = Math.round(0.6 * this.sampleRate);
    this.vuPeakDropPerSample = 1.6 / this.sampleRate;

    this.configure({ ...DEFAULT_ATR102_PARAMS, ...initialParams }, true);
  }

  public setDeterministicSeed(slotHash: number): void {
    const h = (slotHash >>> 0) || 0x3c6ef372;
    this.chL.setNoiseSeed(Math.imul(h ^ 0x7f4a7c15, 0x85ebca6b) >>> 0);
    this.chR.setNoiseSeed(Math.imul(h ^ 0x517cc1b7, 0x27d4eb2f) >>> 0);
  }

  public setSubsystemMask(partial: Partial<Atr102SubsystemMask>): void {
    this.mask = { ...this.mask, ...partial };
  }

  public getActiveSpeedIps(): Atr102SpeedIps {
    return this.speedIps;
  }

  public getActiveEqStandardId(): Atr102EqStandardId {
    return this.eqStandardId;
  }

  public getActiveSignalPath(): Atr102SignalPathId {
    return this.signalPath;
  }

  public getActiveIoMode(): Atr102IoModeId {
    return this.ioMode;
  }

  public getActiveCalFluxNwbPerM(): number {
    return ATR102_CALIBRATION_LEVELS[this.calFluxId].fluxNwbPerM;
  }

  public getActiveCalVuDb(): number {
    return ATR102_CALIBRATION_LEVELS[this.calFluxId].vuDb;
  }

  public isActiveFormulationSpeedDocumented(): boolean {
    return this.tapeType !== 2 || this.sm468SpeedDocumented;
  }

  public getLatencySamples(): number {
    return this.totalLatencySamples;
  }

  public getActiveOversamplingFactor(): 2 | 4 {
    return this.activeOsFactor;
  }

  public setMaxOversamplingFactor(maxFactor: number): void {
    const nextMax = maxFactor <= 2 ? 2 : 32;
    if (nextMax === this.maxOversamplingFactor) return;
    this.maxOversamplingFactor = nextMax;
    this.activeOsFactor = nextMax <= 2 ? 2 : 4;
    this.totalLatencySamples =
      (this.activeOsFactor === 2 ? ATR102_OS_LATENCY_2X : ATR102_OS_LATENCY_4X) + this.centerDelaySamples;
    this.chL.osStage1.reset();
    this.chL.osStage2.reset();
    this.chR.osStage1.reset();
    this.chR.osStage2.reset();
    this.chL.dryBuf.fill(0);
    this.chR.dryBuf.fill(0);
    this.hasCachedConfig = false;
    this.configure(this.lastParams, false);
  }

  public isNoiseFloorSilent(): boolean {
    return this.signalPath === 3 || (this.nrLinearScale <= 0 && this.humMode === 0);
  }

  public reset(): void {
    this.chL.reset();
    this.chR.reset();
    this.humPhase = 0;
    this.reelWowPhase = 0;
    this.tensionArmPhase = 0;
    this.capstanFlutterPhase = 0;
    this.scrapePhase = 0;
    this.scrapeHarmPhase = 0;
    this.prevTapeL = 0;
    this.prevTapeR = 0;
    this.currentTensionArmNorm = 0;
    this.currentDynamicTensionNorm = 1.0;
    this.tapeTimerSeconds = 0;
  }

  public fillVuTelemetry(target: StageMeterTelemetry): void {
    const useL = this.chL.vuLevel >= this.chR.vuLevel;
    const src = useL ? this.chL : this.chR;
    target.vu = src.vuLevel;
    target.instant = Math.max(this.chL.vuInstant, this.chR.vuInstant);
    target.peak = Math.max(this.chL.vuPeak, this.chR.vuPeak);
    target.clip = this.chL.vuClip || this.chR.vuClip;
  }

  public fillStereoVuTelemetry(target: Atr102StereoVuTelemetry): void {
    target.left.vu = this.chL.vuLevel;
    target.left.instant = this.chL.vuInstant;
    target.left.peak = this.chL.vuPeak;
    target.left.clip = this.chL.vuClip;
    target.right.vu = this.chR.vuLevel;
    target.right.instant = this.chR.vuInstant;
    target.right.peak = this.chR.vuPeak;
    target.right.clip = this.chR.vuClip;
  }

  public getTransportTelemetry(): Atr102TransportTelemetry {
    const liftersEngaged = this.transportState === 3 || this.transportState === 4 || this.transportState === 5;
    const runningRecOrPlay = this.transportState === 1 || this.transportState === 2;
    return {
      transportState: this.transportState,
      speedIps: this.speedIps,
      capstanServoLocked: ATR102_TRANSPORT_SPEC.capstanServoLocked && !liftersEngaged && this.transportState !== 0,
      hasPinchRoller: false, // Documented ATR-102 hardware fact
      tapeLiftersEngaged: liftersEngaged,
      tensionArmNorm: this.currentTensionArmNorm,
      dynamicTensionNorm: this.currentDynamicTensionNorm,
      tapeTimerSeconds: this.tapeTimerSeconds,
      eraseHeadActive: this.transportState === 2 && this.signalPath !== 3 && this.signalPath !== 0,
      recHeadActive:
        runningRecOrPlay && (this.signalPath === 1 || this.signalPath === 2) && !liftersEngaged,
      reproHeadActive: runningRecOrPlay && this.signalPath === 2 && !liftersEngaged,
    };
  }

  public getLastParams(): Readonly<AmpexAtr102Params> {
    return this.lastParams;
  }

  public configure(raw: Partial<AmpexAtr102Params>, immediate = false): void {
    const p: AmpexAtr102Params = {
      atrPath: Math.max(0, Math.min(3, Math.round(raw.atrPath ?? DEFAULT_ATR102_PARAMS.atrPath))),
      atrSpeedPair: Math.max(0, Math.min(2, Math.round(raw.atrSpeedPair ?? DEFAULT_ATR102_PARAMS.atrSpeedPair))),
      atrSpeedSelect: (raw.atrSpeedSelect ?? DEFAULT_ATR102_PARAMS.atrSpeedSelect) >= 0.5 ? 1 : 0,
      atrEqFamily: (raw.atrEqFamily ?? DEFAULT_ATR102_PARAMS.atrEqFamily) >= 0.5 ? 1 : 0,
      atrIoMode: (raw.atrIoMode ?? DEFAULT_ATR102_PARAMS.atrIoMode) >= 0.5 ? 1 : 0,
      atrTapeType: Math.max(0, Math.min(2, Math.round(raw.atrTapeType ?? DEFAULT_ATR102_PARAMS.atrTapeType))),
      atrCalFluxId: Math.max(0, Math.min(3, Math.round(raw.atrCalFluxId ?? DEFAULT_ATR102_PARAMS.atrCalFluxId))),
      atrCalDb: Math.max(-24, Math.min(-12, raw.atrCalDb ?? DEFAULT_ATR102_PARAMS.atrCalDb)),
      atrRecLevelDb: Math.max(-24, Math.min(24, raw.atrRecLevelDb ?? DEFAULT_ATR102_PARAMS.atrRecLevelDb)),
      atrReproLevelDb: Math.max(-24, Math.min(24, raw.atrReproLevelDb ?? DEFAULT_ATR102_PARAMS.atrReproLevelDb)),
      atrBias: Math.max(0, Math.min(2, Math.round(raw.atrBias ?? DEFAULT_ATR102_PARAMS.atrBias))),
      atrRecHfDb: Math.max(-6, Math.min(6, raw.atrRecHfDb ?? DEFAULT_ATR102_PARAMS.atrRecHfDb)),
      atrRecShelfDb: Math.max(-6, Math.min(6, raw.atrRecShelfDb ?? DEFAULT_ATR102_PARAMS.atrRecShelfDb)),
      atrReproHfDb: Math.max(-6, Math.min(6, raw.atrReproHfDb ?? DEFAULT_ATR102_PARAMS.atrReproHfDb)),
      atrReproLfDb: Math.max(-6, Math.min(6, raw.atrReproLfDb ?? DEFAULT_ATR102_PARAMS.atrReproLfDb)),
      atrWowFlutterPct: Math.max(0, Math.min(100, raw.atrWowFlutterPct ?? DEFAULT_ATR102_PARAMS.atrWowFlutterPct)),
      atrScrapePct: Math.max(0, Math.min(100, raw.atrScrapePct ?? DEFAULT_ATR102_PARAMS.atrScrapePct)),
      atrCrosstalkPct: Math.max(0, Math.min(100, raw.atrCrosstalkPct ?? DEFAULT_ATR102_PARAMS.atrCrosstalkPct)),
      atrNoiseReductionDb: Math.max(-80, Math.min(0, raw.atrNoiseReductionDb ?? DEFAULT_ATR102_PARAMS.atrNoiseReductionDb)),
      atrHumMode: Math.max(0, Math.min(2, Math.round(raw.atrHumMode ?? DEFAULT_ATR102_PARAMS.atrHumMode))),
      atrTransportState: Math.max(0, Math.min(5, Math.round(raw.atrTransportState ?? DEFAULT_ATR102_PARAMS.atrTransportState))),
      mix: Math.max(0, Math.min(1, raw.mix ?? DEFAULT_ATR102_PARAMS.mix)),
    };

    if (
      !immediate &&
      this.hasCachedConfig &&
      this.lastOsFactor === this.activeOsFactor &&
      p.atrPath === this.lastParams.atrPath &&
      p.atrSpeedPair === this.lastParams.atrSpeedPair &&
      p.atrSpeedSelect === this.lastParams.atrSpeedSelect &&
      p.atrEqFamily === this.lastParams.atrEqFamily &&
      p.atrIoMode === this.lastParams.atrIoMode &&
      p.atrTapeType === this.lastParams.atrTapeType &&
      p.atrCalFluxId === this.lastParams.atrCalFluxId &&
      p.atrBias === this.lastParams.atrBias &&
      p.atrHumMode === this.lastParams.atrHumMode &&
      p.atrTransportState === this.lastParams.atrTransportState &&
      Math.abs(p.atrCalDb - this.lastParams.atrCalDb) < 1e-4 &&
      Math.abs(p.atrRecLevelDb - this.lastParams.atrRecLevelDb) < 1e-4 &&
      Math.abs(p.atrReproLevelDb - this.lastParams.atrReproLevelDb) < 1e-4 &&
      Math.abs(p.atrRecHfDb - this.lastParams.atrRecHfDb) < 1e-4 &&
      Math.abs(p.atrRecShelfDb - this.lastParams.atrRecShelfDb) < 1e-4 &&
      Math.abs(p.atrReproHfDb - this.lastParams.atrReproHfDb) < 1e-4 &&
      Math.abs(p.atrReproLfDb - this.lastParams.atrReproLfDb) < 1e-4 &&
      Math.abs(p.atrWowFlutterPct - this.lastParams.atrWowFlutterPct) < 1e-4 &&
      Math.abs(p.atrScrapePct - this.lastParams.atrScrapePct) < 1e-4 &&
      Math.abs(p.atrCrosstalkPct - this.lastParams.atrCrosstalkPct) < 1e-4 &&
      Math.abs(p.atrNoiseReductionDb - this.lastParams.atrNoiseReductionDb) < 1e-4 &&
      Math.abs(p.mix - this.lastParams.mix) < 1e-4
    ) {
      return;
    }

    const topologyChanged =
      immediate ||
      p.atrSpeedPair !== this.lastParams.atrSpeedPair ||
      p.atrSpeedSelect !== this.lastParams.atrSpeedSelect ||
      p.atrEqFamily !== this.lastParams.atrEqFamily ||
      p.atrIoMode !== this.lastParams.atrIoMode ||
      p.atrTapeType !== this.lastParams.atrTapeType ||
      p.atrPath !== this.lastParams.atrPath;

    this.hasCachedConfig = true;
    this.lastOsFactor = this.activeOsFactor;
    this.lastParams = { ...p };

    this.signalPath = p.atrPath as Atr102SignalPathId;
    this.speedIps = resolveAtr102SpeedIps(p.atrSpeedPair, p.atrSpeedSelect);
    this.eqFamily = p.atrEqFamily === 1 ? 'IEC' : 'NAB';
    this.eqStandardId = resolveAtr102EqStandard(this.speedIps, this.eqFamily);
    this.ioMode = p.atrIoMode as Atr102IoModeId;
    this.tapeType = p.atrTapeType as Atr102FormulationId;
    this.calFluxId = p.atrCalFluxId as Atr102CalFluxId;
    this.biasIdx = p.atrBias as 0 | 1 | 2;
    this.humMode = p.atrHumMode as Atr102HumModeId;
    this.transportState = p.atrTransportState as Atr102TransportStateId;

    const eqSpec = ATR102_EQ_STANDARDS[this.eqStandardId];
    const tape = ATR102_FORMULATIONS[this.tapeType];
    const calSpec = ATR102_CALIBRATION_LEVELS[this.calFluxId];
    const speedRatio = this.speedIps / 15.0; // 0.25, 0.5, 1.0, 2.0
    const velocityMps = getAtr102VelocityMps(this.speedIps);

    // ─── Gains & Real Flux Calibration ───────────────────────────────────────
    this.recLevelGain = Math.pow(10, p.atrRecLevelDb / 20);
    this.reproLevelGain = Math.pow(10, p.atrReproLevelDb / 20);
    this.calDriveGain = Math.pow(10, (-18 - p.atrCalDb) / 20);
    this.calInvGain = 1.0 / this.calDriveGain;

    // Documented factory calibration (Ampex Cat. No. 4890407-01, March 1977): 370 nWb/m = 0 VU.
    // Exact 3 dB steps modify REAL magnetic flux drive & saturation margin:
    // id=0 (-6 VU, 185 nWb/m), id=1 (-3 VU, 262 nWb/m), id=2 (0 VU, 370 nWb/m), id=3 (+3 VU, 523 nWb/m).
    this.fluxDriveGain = calSpec.driveGainLinear;
    // Repro calibration compensates sensitivity so unity gain stays nominally aligned at small signal
    // while saturation point / MOL shifts genuinely with flux!
    this.fluxReproComp = 1.0 / this.fluxDriveGain;

    // ─── Bias & Speed Scaling for ATR-102 Magnetic Core ──────────────────────
    const isSm468 = this.tapeType === 2;
    const sm468Dsp = isSm468 ? getSm468DspSpeedParams(this.speedIps, true) : null;
    const sm468Sheet = isSm468 ? resolveSm468SpeedSpec(this.speedIps) : null;
    this.sm468SensGain = sm468Dsp ? sm468Dsp.sensitivityGainLinear : 1.0;
    this.sm468CurvePowerP = sm468Dsp ? sm468Dsp.curvePowerP : 3.04;
    this.sm468SpeedDocumented = !isSm468 || isSm468SpeedDocumented(this.speedIps);

    const sm468RbiecScale = sm468Sheet ? Math.abs(sm468Sheet.rbiecBiasDb) / 2.0 : 1.0;
    const biasDriveSens = isSm468
      ? (this.biasIdx === 0 ? 1.11 : this.biasIdx === 2 ? 0.94 - 0.02 * sm468RbiecScale : 1.0)
      : (this.biasIdx === 0 ? 1.15 : this.biasIdx === 2 ? 0.93 : 1.0);
    const biasHeadroomMult = isSm468
      ? (this.biasIdx === 0 ? 0.87 : this.biasIdx === 2 ? 1.08 + 0.03 * sm468RbiecScale : 1.0)
      : (this.biasIdx === 0 ? 0.84 : this.biasIdx === 2 ? 1.12 : 1.0);
    const speedHeadroomMult = isSm468
      ? 1.0 // Speed-specific SM468 anchors already encoded in sm468Dsp.refSatScale
      : (this.speedIps === 30 ? 1.09 : this.speedIps === 15 ? 1.0 : this.speedIps === 7.5 ? 0.88 : 0.72);

    const effRefScale = sm468Dsp ? sm468Dsp.refSatScale : tape.atrRefSatScale;
    const effRefPeak =
      (NOMINAL_0VU_INTERNAL * effRefScale * biasHeadroomMult * speedHeadroomMult) / biasDriveSens;
    this.coreInvRef = 1.0 / effRefPeak;
    this.coreScaleBack = effRefPeak;
    this.jaPinning = tape.coercivityPinning * (this.biasIdx === 0 ? 0.85 : this.biasIdx === 2 ? 1.14 : 1.0);
    this.jaReversibility = tape.reversibility;
    this.jaAlpha = tape.meanFieldAlpha;
    this.kneeShape = tape.kneeShape;

    const biasAsymScale = this.biasIdx === 0 ? 1.22 : this.biasIdx === 2 ? 0.85 : 1.0;
    this.coreAsym = (sm468Dsp ? sm468Dsp.residualAsym : tape.residualAsym) * biasAsymScale;
    this.tanhCoreAsym = Math.tanh(this.coreAsym);
    const sech2 = 1.0 - this.tanhCoreAsym * this.tanhCoreAsym;
    this.invSech2CoreAsym = 1.0 / Math.max(0.25, sech2);
    this.hystMix = sm468Dsp ? sm468Dsp.hystMix : (this.tapeType === 0 ? 0.125 : 0.098);

    const coreRate = this.sampleRate * this.activeOsFactor;
    // Reciprocal Faraday flux pre/post weighting at oversampled core rate
    const fluxK = sm468Dsp
      ? sm468Dsp.lfFluxWeight
      : (tape.lfFluxWeight * (this.speedIps >= 30 ? 0.87 : this.speedIps <= 7.5 ? 1.12 : 1.0));
    const fFlux = Math.max(24, Math.min(95, 50 * Math.pow(speedRatio, 0.45)));
    const gPre = Math.tan((Math.PI * Math.min(coreRate * 0.25, fFlux)) / coreRate);
    const denomPre = 1.0 + gPre;
    const denomPost = 1.0 + fluxK * gPre;
    this.preB0 = (1.0 + fluxK * gPre) / denomPre;
    this.preB1 = (fluxK * gPre - 1.0) / denomPre;
    this.preA1 = (gPre - 1.0) / denomPre;
    this.postB0 = denomPre / denomPost;
    this.postB1 = (gPre - 1.0) / denomPost;
    this.postA1 = (fluxK * gPre - 1.0) / denomPost;

    const eddyHz =
      12500 *
      Math.pow(speedRatio, 0.55) *
      (sm468Dsp ? sm468Dsp.eddyMult : tape.hfSatCeilingMult) *
      (this.biasIdx === 2 ? 0.82 : this.biasIdx === 0 ? 1.14 : 1.0);
    this.alphaEddy = Math.exp((-2 * Math.PI * Math.min(coreRate * 0.44, eddyHz)) / coreRate);

    const slewHz = 10800 * Math.pow(speedRatio, 0.65) * (this.tapeType === 1 ? 1.18 : this.tapeType === 2 ? 1.10 : 1.0);
    this.alphaSlew = 1.0 - Math.exp((-2 * Math.PI * Math.min(coreRate * 0.42, slewHz)) / coreRate);
    this.slewClampThresh =
      0.78 *
      (sm468Dsp ? sm468Dsp.slewMult : tape.hfSatCeilingMult) *
      Math.pow(speedRatio, 0.48) *
      (this.biasIdx === 2 ? 0.82 : this.biasIdx === 0 ? 1.1 : 1.0);

    // ─── Decoupled Noise, Hum, Erase Residual & Crosstalk ────────────────────
    this.nrLinearScale = p.atrNoiseReductionDb <= -79.5 ? 0 : Math.pow(10, p.atrNoiseReductionDb / 20);
    // Speed-dependent SNR: wider HF bandwidth at 30 ips measures quieter (-2.8 dB offset),
    // slower speeds exhibit progressively higher noise floor.
    const speedNoiseOffsetDb =
      this.speedIps === 30 ? -3.1 : this.speedIps === 15 ? 0.0 : this.speedIps === 7.5 ? 3.2 : 6.4;
    // ¼" 2-track (2.03 mm) vs nominal reference
    const effHissOffsetDb = sm468Dsp ? sm468Dsp.hissOffsetDb : tape.nativeHissOffsetDb;
    const baseTapeNoiseDb = -57.2 + effHissOffsetDb + speedNoiseOffsetDb;
    const baseTapeNoiseAmp = NOMINAL_0VU_INTERNAL * Math.pow(10, baseTapeNoiseDb / 20);

    const hissCornerHz =
      this.speedIps === 30 ? 12200 : this.speedIps === 15 ? 9200 : this.speedIps === 7.5 ? 6800 : 4800;
    this.hissLpAlpha = 1.0 - Math.exp((-2 * Math.PI * Math.min(this.sampleRate * 0.42, hissCornerHz)) / this.sampleRate);
    const refHissAlpha = 1.0 - Math.exp((-2 * Math.PI * Math.min(this.sampleRate * 0.42, 9200)) / this.sampleRate);
    const bwNorm =
      Math.sqrt(Math.max(1e-6, (2.0 - this.hissLpAlpha) / this.hissLpAlpha)) /
      Math.sqrt(Math.max(1e-6, (2.0 - refHissAlpha) / refHissAlpha));

    this.hissAmp = baseTapeNoiseAmp * bwNorm * this.nrLinearScale;
    this.elecNoiseAmp = baseTapeNoiseAmp * 0.34 * this.nrLinearScale; // Low-noise solid-state Ampex electronics
    this.eraseResidualAmp = baseTapeNoiseAmp * 0.09 * this.nrLinearScale; // Double-gap ferrite erase residual

    const modCornerHz = Math.max(3200, Math.min(10500, 7400 * Math.pow(speedRatio, 0.35)));
    this.modLpAlpha = 1.0 - Math.exp((-2 * Math.PI * Math.min(this.sampleRate * 0.42, modCornerHz)) / this.sampleRate);
    this.modFluxAlpha = 1.0 - Math.exp(-1.0 / (0.0075 * this.sampleRate));
    this.modNoiseGain =
      (sm468Dsp ? sm468Dsp.modNoiseDepth : tape.modNoiseDepth) *
      (this.speedIps === 30 ? 0.8 : this.speedIps === 15 ? 1.0 : this.speedIps === 7.5 ? 1.25 : 1.55) *
      this.nrLinearScale;

    this.eraseLpAlpha = 1.0 - Math.exp((-2 * Math.PI * Math.min(this.sampleRate * 0.42, 5500)) / this.sampleRate);

    // Mains hum (strictly independent of tape hiss!)
    if (this.humMode === 0) {
      this.humAmp = 0;
      this.humPhaseInc = 0;
    } else {
      const humHz = this.humMode === 1 ? 50.0 : 60.0;
      this.humPhaseInc = (2 * Math.PI * humHz) / this.sampleRate;
      this.humAmp = NOMINAL_0VU_INTERNAL * Math.pow(10, -68 / 20) * Math.max(0.25, this.nrLinearScale);
    }

    // Wavelength-dependent ¼" 2-track crosstalk (guard-band fringing: stronger at LF!)
    // At 100% nominal slider = ~-38 dB LF crosstalk; default 25% ≈ -50 dB LF, much lower @ HF
    const xtNorm = p.atrCrosstalkPct / 100.0;
    this.crosstalkGain = xtNorm <= 1e-6 ? 0 : xtNorm * 0.0125;

    // ─── Ampex Closed-Loop Servo Transport + Scrape-Flutter Idler ────────────
    this.wowFlutterNorm = p.atrWowFlutterPct / 100.0;
    this.scrapeNorm = p.atrScrapePct / 100.0;

    // Speed-proportional servo mechanical frequencies (pinch-roller-less ATR-102!)
    const reelWowHz = ATR102_TRANSPORT_SPEC.reelServoWowHz15 * Math.pow(speedRatio, 0.35);
    const tensionArmHz = ATR102_TRANSPORT_SPEC.tensionArmHz * Math.pow(speedRatio, 0.25);
    const capstanFlutterHz = ATR102_TRANSPORT_SPEC.capstanEccentricityHz15 * Math.pow(speedRatio, 0.85);
    const scrapeIdlerHz = ATR102_TRANSPORT_SPEC.scrapeIdlerFreq15Hz * Math.pow(speedRatio, 0.72);

    this.reelWowPhaseInc = (2 * Math.PI * reelWowHz) / this.sampleRate;
    this.tensionArmPhaseInc = (2 * Math.PI * tensionArmHz) / this.sampleRate;
    this.capstanFlutterPhaseInc = (2 * Math.PI * capstanFlutterHz) / this.sampleRate;
    this.scrapePhaseInc = (2 * Math.PI * scrapeIdlerHz) / this.sampleRate;
    this.scrapeHarmPhaseInc = (2 * Math.PI * scrapeIdlerHz * 1.48) / this.sampleRate;

    const maxExcursion = Math.max(8, this.centerDelaySamples - 6);
    if (this.wowFlutterNorm <= 1e-6) {
      this.reelWowDepthSamples = 0;
      this.tensionArmDepthSamples = 0;
      this.capstanFlutterDepthSamples = 0;
      this.contactAmDepth = 0;
    } else {
      const wfCurve = Math.pow(this.wowFlutterNorm, 1.32);
      const speedWowScale =
        this.speedIps === 30 ? 0.68 : this.speedIps === 15 ? 1.0 : this.speedIps === 7.5 ? 1.42 : 1.95;
      // ATR-102 closed-loop servo delivers inherently tighter wow/flutter than pinch-roller decks
      const rawReelWow = ((0.0022 * wfCurve * speedWowScale) / (2 * Math.PI * reelWowHz)) * this.sampleRate;
      const rawTension = ((0.0010 * wfCurve * speedWowScale) / (2 * Math.PI * tensionArmHz)) * this.sampleRate;
      const rawCapstan = ((0.0011 * wfCurve * speedWowScale) / (2 * Math.PI * capstanFlutterHz)) * this.sampleRate;
      this.reelWowDepthSamples = Math.min(maxExcursion * 0.56, rawReelWow);
      this.tensionArmDepthSamples = Math.min(maxExcursion * 0.22, rawTension);
      this.capstanFlutterDepthSamples = Math.min(maxExcursion * 0.14, rawCapstan);
      this.contactAmDepth = Math.min(0.018, 0.012 * wfCurve);
    }

    // Separate scrape-flutter idler contribution (subtle, never exaggerated — APPROXIMATION)
    if (this.scrapeNorm <= 1e-6) {
      this.scrapeDepthSamples = 0;
      this.scrapeAmDepth = 0;
    } else {
      const sCurve = Math.pow(this.scrapeNorm, 1.25);
      // Conservative precision bearing idler PM (~0.00028 peak speed deviation at 100% slider)
      const rawScrape = ((0.00028 * sCurve) / (2 * Math.PI * scrapeIdlerHz)) * this.sampleRate;
      this.scrapeDepthSamples = Math.min(maxExcursion * 0.06, rawScrape);
      this.scrapeAmDepth = Math.min(0.008, 0.005 * sCurve);
    }

    // ─── Configure Accessory Balanced I/O Transformers (ONLY when ioMode===1) ─
    const useBalancedXfmr = this.ioMode === 1;
    this.chL.inputXfmr.configure(
      useBalancedXfmr ? ATR102_ACCESSORY_IO_TRANSFORMERS.input : null,
      this.sampleRate,
      topologyChanged
    );
    this.chR.inputXfmr.configure(
      useBalancedXfmr ? ATR102_ACCESSORY_IO_TRANSFORMERS.input : null,
      this.sampleRate,
      topologyChanged
    );
    this.chL.outputXfmr.configure(
      useBalancedXfmr ? ATR102_ACCESSORY_IO_TRANSFORMERS.output : null,
      this.sampleRate,
      topologyChanged
    );
    this.chR.outputXfmr.configure(
      useBalancedXfmr ? ATR102_ACCESSORY_IO_TRANSFORMERS.output : null,
      this.sampleRate,
      topologyChanged
    );

    // ─── Configure Heads, EQ Standards, and Calibration Trims ────────────────
    const nyquistSafe = this.sampleRate * 0.45;
    const preBiasHfDb = this.biasIdx === 0 ? 1.1 : this.biasIdx === 2 ? -0.45 : 0.0;
    const effBiasSlopeDb = sm468Dsp ? sm468Dsp.biasHighHfLossDb : tape.biasHfSlopeDb;
    const reproBiasEraseDb =
      this.biasIdx === 2
        ? -effBiasSlopeDb * (this.speedIps >= 30 ? 0.72 : this.speedIps <= 7.5 ? 1.25 : 1.0)
        : this.biasIdx === 0
        ? 0.48
        : 0.0;

    // RECORD HEAD physics (wider 7.2 µm gap -> steeper HF loss & distinct SYNC bump!)
    const recHead = ATR102_HEADS.record;
    const recGapCutoffHz = (0.443 * velocityMps) / recHead.effectiveGapMeters;
    const recSpaceCutoffHz = (0.11 * velocityMps) / (recHead.spacingLossMeters * tape.hfThicknessFactor);
    const recCombinedCutoffHz = Math.max(
      2600,
      1.0 / Math.sqrt(1.0 / (recGapCutoffHz * recGapCutoffHz) + 1.0 / (recSpaceCutoffHz * recSpaceCutoffHz))
    );
    const recBumpHz = Math.max(18, Math.min(nyquistSafe, recHead.headBumpFreq15Hz * speedRatio));
    const recSubDipHz = Math.max(12, Math.min(nyquistSafe, recHead.subDipFreq15Hz * speedRatio));
    const recBumpGainDb =
      recHead.headBumpGain15Db * (this.speedIps >= 30 ? 0.62 : this.speedIps === 15 ? 1.0 : this.speedIps === 7.5 ? 1.18 : 1.3);

    // REPRODUCE HEAD physics (narrow 1.8 µm precision mastering gap -> extended HF!)
    const reproHead = ATR102_HEADS.reproduce;
    const reproGapCutoffHz = (0.443 * velocityMps) / reproHead.effectiveGapMeters;
    const reproSpaceCutoffHz = (0.11 * velocityMps) / (reproHead.spacingLossMeters * tape.hfThicknessFactor);
    const reproCombinedCutoffHz = Math.max(
      3400,
      1.0 / Math.sqrt(1.0 / (reproGapCutoffHz * reproGapCutoffHz) + 1.0 / (reproSpaceCutoffHz * reproSpaceCutoffHz))
    );
    const reproBumpHz = Math.max(16, Math.min(nyquistSafe, reproHead.headBumpFreq15Hz * speedRatio));
    const reproSubDipHz = Math.max(11, Math.min(nyquistSafe, reproHead.subDipFreq15Hz * speedRatio));
    const reproBumpGainDb =
      reproHead.headBumpGain15Db * (this.speedIps >= 30 ? 0.58 : this.speedIps === 15 ? 1.0 : this.speedIps === 7.5 ? 1.22 : 1.35);

    // ATR-102 calibrated Record HF alignment trimmer
    const alignZeroHz = 16500 * Math.pow(speedRatio, 0.85);
    const alignPoleHz = Math.max(22000, 42000 * Math.pow(speedRatio, 0.5));

    // Crosstalk LF coupling frequency (wavelength-dependent across ¼" 2T guard band)
    const crosstalkCornerHz = Math.max(180, Math.min(nyquistSafe, 620 * Math.pow(speedRatio, 0.65)));

    const configureChannel = (ch: Atr102ChannelState) => {
      ch.inputHpf.setParameters('highpass', Math.min(nyquistSafe, 10.5), 0.707, 0, topologyChanged);
      ch.outputHpf.setParameters('highpass', Math.min(nyquistSafe, 9.5), 0.707, 0, topologyChanged);
      ch.outputLpf.setLowpass(36000, 0.707);

      // Separated REC / PLAY EQ curves with exact algebraic inverse
      if (eqSpec.lfCornerHz !== null && eqSpec.lfCapHz !== null) {
        ch.recEqLow.setZeroPole(eqSpec.lfCornerHz, eqSpec.lfCapHz, 1000);
        ch.reproEqLow.setInverseOf(ch.recEqLow);
      } else {
        ch.recEqLow.setIdentity();
        ch.reproEqLow.setIdentity();
      }
      ch.recEqHigh.setZeroPole(eqSpec.hfCornerHz, eqSpec.hfCapHz, 1000);
      ch.reproEqHigh.setInverseOf(ch.recEqHigh);

      // Independent user calibration trims (Record HF, Record Shelf, Repro HF, Repro LF)
      ch.recHfTrim.setParameters('highshelf', Math.min(nyquistSafe, 8000), 0.7, p.atrRecHfDb, topologyChanged);
      ch.recShelfTrim.setParameters('lowshelf', Math.min(nyquistSafe, 160), 0.68, p.atrRecShelfDb, topologyChanged);
      ch.reproHfTrim.setParameters('highshelf', Math.min(nyquistSafe, 8500), 0.7, p.atrReproHfDb, topologyChanged);
      ch.reproLfTrim.setParameters('lowshelf', Math.min(nyquistSafe, 110), 0.72, p.atrReproLfDb, topologyChanged);

      ch.recAlignZero.setZeroPole(alignZeroHz, alignPoleHz, 1000);
      ch.recAlignLpf.setLowpass(Math.max(46000, alignPoleHz * 1.35), 0.707);
      ch.recBiasPreHf.setParameters('highshelf', Math.min(nyquistSafe, 7800), 0.66, preBiasHfDb, topologyChanged);

      // RECORD HEAD (SYNC playback monitor) — distinct bump & gap loss!
      ch.syncHeadSubDip.setParameters('peaking', recSubDipHz, 1.3, recHead.subDipGain15Db * (this.speedIps >= 30 ? 0.55 : 1.0), topologyChanged);
      ch.syncHeadBump.setParameters('peaking', recBumpHz, recHead.headBumpQ, recBumpGainDb, topologyChanged);
      ch.syncHeadGapLpf.setLowpass(recCombinedCutoffHz, 0.64);
      ch.syncHeadIndLpf.setLowpass(Math.max(4200, recHead.elecResonanceHz * Math.pow(speedRatio, 0.45)), 0.74);
      // Partial high-frequency sync compensation amp leaves characteristic SYNC rolloff vs REPRO
      ch.syncHfCompShelf.setParameters('highshelf', Math.min(nyquistSafe, 5200), 0.62, 1.8, topologyChanged);

      // REPRODUCE HEAD (mastering PLAY path)
      ch.reproHeadSubDip.setParameters('peaking', reproSubDipHz, 1.35, reproHead.subDipGain15Db * (this.speedIps >= 30 ? 0.55 : 1.0), topologyChanged);
      ch.reproHeadBump.setParameters('peaking', reproBumpHz, reproHead.headBumpQ, reproBumpGainDb, topologyChanged);
      ch.reproHeadGapLpf.setLowpass(reproCombinedCutoffHz, 0.68);
      ch.reproHeadIndLpf.setLowpass(Math.max(6000, reproHead.elecResonanceHz * Math.pow(speedRatio, 0.45)), 0.707);
      ch.reproBiasEraseShelf.setParameters('highshelf', Math.min(nyquistSafe, 8400), 0.62, reproBiasEraseDb, topologyChanged);

      ch.crosstalkLpf.setParameters('lowpass', crosstalkCornerHz, 0.65, 0, topologyChanged);
      if (sm468Dsp) {
        ch.sm468SensShelf.setParameters(
          'highshelf',
          Math.min(nyquistSafe, sm468Dsp.sensitivityHfShelfHz),
          0.65,
          sm468Dsp.sensitivityHfShelfDb,
          topologyChanged
        );
      } else {
        ch.sm468SensShelf.setParameters('highshelf', Math.min(nyquistSafe, 5200), 0.65, 0, true);
      }
    };

    configureChannel(this.chL);
    configureChannel(this.chR);
  }

  /** Discrete solid-state input driver coloration (NO fake tube saturation!) */
  private processInputElectronics(ch: Atr102ChannelState, x: number): number {
    let y = ch.inputXfmr.processSample(x); // Inactive unless BALANCED_ACCESSORY module engaged
    y = ch.inputHpf.processSample(y);
    if (this.mask.electronicsColoration) {
      const u = y * this.inputElecInvSatRef;
      // Subtle high-headroom Class-AB solid-state soft rounding (unit slope at small signal)
      const satDelta = (fastTanh(u) - u) * this.inputElecSatRef * 0.65;
      y = y + satDelta;
    }
    return y;
  }

  /** Discrete solid-state output line driver coloration */
  private processOutputElectronics(ch: Atr102ChannelState, x: number): number {
    let y = x;
    if (this.mask.electronicsColoration) {
      const u = y * this.outputElecInvSatRef;
      const satDelta = (fastTanh(u) - u) * this.outputElecSatRef * 0.6;
      y = y + satDelta;
    }
    y = ch.outputHpf.processSample(y);
    y = ch.outputLpf.processSample(y);
    y = ch.outputXfmr.processSample(y); // Inactive unless BALANCED_ACCESSORY module engaged
    return y;
  }

  /**
   * Independent AMPEX ATR-102 ¼" 2T magnetic core evaluated at 2x/4x oversampled rate.
   * Implements Faraday flux pre/post weighting, HF slew self-demagnetization, reduced
   * Jiles-Atherton hysteresis minor-loop memory, odd-dominant AC-biased saturation,
   * and residual domain asymmetry (strictly separate from electronic/transformer distortion!).
   */
  private evalAtrMagneticCore(ch: Atr102ChannelState, xRec: number): number {
    if (!this.mask.magneticCore) return xRec;

    const xFlux = this.preB0 * xRec + this.preB1 * ch.fluxPreX1 - this.preA1 * ch.fluxPreY1;
    ch.fluxPreX1 = xRec;
    ch.fluxPreY1 = xFlux;

    // Self-demagnetization / HF slew compression
    const prevSlew = ch.slewState;
    const dx = xFlux - prevSlew;
    const normDx = dx * this.coreInvRef;
    const sScale = this.slewClampThresh;
    const nextSlew = prevSlew + this.alphaSlew * (sScale * fastTanh(normDx / sScale) * this.coreScaleBack);
    ch.slewState = nextSlew;

    const xEff = xFlux * 0.64 + nextSlew * 0.36;
    const hInst = xEff * this.coreInvRef;

    const absH = hInst >= 0 ? hInst : -hInst;
    ch.modFluxEnv += this.modFluxAlpha * (absH - ch.modFluxEnv);

    // Reduced Jiles-Atherton hysteresis minor-loop memory
    const dH = hInst - ch.prevH;
    const hEff = hInst + this.jaAlpha * ch.magTotal;
    const mAn = fastTanh(hEff + this.coreAsym) - this.tanhCoreAsym;
    const absDH = dH >= 0 ? dH : -dH;
    const dMAn = mAn - ch.magIrr;
    if (dH * dMAn > 0 && absDH > 1e-12) {
      const wIrr = absDH / (this.jaPinning + absDH);
      const step = wIrr * 1.08 < 1.0 ? wIrr * 1.08 : 1.0;
      ch.magIrr += dMAn * step;
      if (ch.magIrr > 1.25) ch.magIrr = 1.25;
      else if (ch.magIrr < -1.25) ch.magIrr = -1.25;
    }
    ch.magTotal = (1.0 - this.jaReversibility) * ch.magIrr + this.jaReversibility * mAn;
    ch.prevH = hInst;

    const eddy = this.alphaEddy * ch.eddyState + (1.0 - this.alphaEddy) * ch.magTotal;
    ch.eddyState = eddy;

    // Smooth progressive mastering curve (SM468 uses dedicated soft-power shaper; Ampex 456 / HO+9 unchanged)
    const shaped =
      this.tapeType === 2
        ? evalSm468MagneticShaper(hInst, this.coreAsym, this.sm468CurvePowerP)
        : ((fastTanh(hInst * this.kneeShape + this.coreAsym) - this.tanhCoreAsym) * this.invSech2CoreAsym) / this.kneeShape;
    const hystDelta = (ch.magTotal - eddy) * this.hystMix;
    const hWeight = Math.sqrt(hInst * hInst + 1e-6);
    const satFlux = (shaped + hystDelta * (hWeight / (1.0 + hWeight))) * this.coreScaleBack;

    const coreOut = this.postB0 * satFlux + this.postB1 * ch.fluxPostX1 - this.postA1 * ch.fluxPostY1;
    ch.fluxPostX1 = satFlux;
    ch.fluxPostY1 = coreOut;
    return coreOut;
  }

  /**
   * Independent noise & hum generator (strictly decoupled streams!):
   * - Tape oxide hiss
   * - Electronics 1/f noise
   * - Modulation / asperity noise (flux-envelope driven)
   * - Double-gap erase head residual (only when record/erase active)
   * - Mains hum (50/60 Hz + harmonics, optional)
   */
  private generateChannelNoise(ch: Atr102ChannelState, includeTapeNoise: boolean): number {
    let total = 0;

    if (this.nrLinearScale > 0) {
      if (this.mask.electronicsNoise) {
        const w = ch.nextElec();
        ch.pinkB0 = 0.99765 * ch.pinkB0 + w * 0.099046;
        ch.pinkB1 = 0.963 * ch.pinkB1 + w * 0.2965164;
        ch.pinkB2 = 0.57 * ch.pinkB2 + w * 1.0526913;
        total += (ch.pinkB0 + ch.pinkB1 + ch.pinkB2 + w * 0.1848) * 0.11 * this.elecNoiseAmp;
      }
      if (includeTapeNoise) {
        if (this.mask.tapeHiss) {
          ch.hissLpState += this.hissLpAlpha * (ch.nextHiss() - ch.hissLpState);
          total += ch.hissLpState * this.hissAmp;
        }
        if (this.mask.modulationNoise) {
          ch.modNoiseLpState += this.modLpAlpha * (ch.nextMod() - ch.modNoiseLpState);
          total += ch.modNoiseLpState * (ch.modFluxEnv * this.modNoiseGain);
        }
        if (this.transportState === 2) {
          ch.eraseLpState += this.eraseLpAlpha * (ch.nextErase() - ch.eraseLpState);
          total += ch.eraseLpState * this.eraseResidualAmp;
        }
      }
    }

    if (this.mask.mainsHum && this.humAmp > 0) {
      const p = this.humPhase;
      total +=
        this.humAmp *
        (0.55 * Math.sin(p) + 0.32 * Math.sin(p * 2.0 + 0.4) + 0.13 * Math.sin(p * 3.0 + 0.9));
    }

    return total;
  }

  private updateTransportModulators(): void {
    const twoPi = Math.PI * 2;
    const activeMotion = this.transportState === 1 || this.transportState === 2;
    if (activeMotion) {
      this.tapeTimerSeconds += 1.0 / this.sampleRate;
    } else if (this.transportState === 3 || this.transportState === 5) {
      this.tapeTimerSeconds += 8.0 / this.sampleRate; // Fast forward / spool
    } else if (this.transportState === 4) {
      this.tapeTimerSeconds = Math.max(0, this.tapeTimerSeconds - 8.0 / this.sampleRate); // Rewind
    }

    if (this.humAmp > 0) {
      this.humPhase += this.humPhaseInc;
      if (this.humPhase >= twoPi) this.humPhase -= twoPi;
    }

    if (this.wowFlutterNorm > 1e-6 || this.scrapeNorm > 1e-6) {
      this.reelWowPhase += this.reelWowPhaseInc;
      if (this.reelWowPhase >= twoPi) this.reelWowPhase -= twoPi;
      this.tensionArmPhase += this.tensionArmPhaseInc;
      if (this.tensionArmPhase >= twoPi) this.tensionArmPhase -= twoPi;
      this.capstanFlutterPhase += this.capstanFlutterPhaseInc;
      if (this.capstanFlutterPhase >= twoPi) this.capstanFlutterPhase -= twoPi;
      this.scrapePhase += this.scrapePhaseInc;
      if (this.scrapePhase >= twoPi) this.scrapePhase -= twoPi;
      this.scrapeHarmPhase += this.scrapeHarmPhaseInc;
      if (this.scrapeHarmPhase >= twoPi) this.scrapeHarmPhase -= twoPi;
    }

    // Constant-tension arm position feedback state (reflects dynamic tension control)
    const armExcursion =
      this.wowFlutterNorm > 1e-6
        ? Math.sin(this.tensionArmPhase) * 0.04 * this.wowFlutterNorm
        : 0;
    this.currentTensionArmNorm = this.transportState === 0 ? 0 : armExcursion;
    const liftersEngaged = this.transportState === 3 || this.transportState === 4 || this.transportState === 5;
    this.currentDynamicTensionNorm = liftersEngaged ? 0.65 : 1.0 + armExcursion * 0.25;
  }

  /**
   * Pinch-roller-less closed-loop servo transport + independent scrape-flutter idler
   * positioned between the REC and REPRO head stacks.
   */
  private processServoTransport(
    ch: Atr102ChannelState,
    sampleIn: number,
    phaseOffsetRad: number,
    includeScrapeIdler: boolean
  ): number {
    const wIdx = ch.delayWriteIdx;
    ch.delayBuf[wIdx] = sampleIn;

    const anyMod =
      (this.mask.wow && this.reelWowDepthSamples > 0) ||
      (this.mask.wow && this.tensionArmDepthSamples > 0) ||
      (this.mask.flutter && this.capstanFlutterDepthSamples > 0) ||
      (includeScrapeIdler && this.mask.scrapeFlutter && this.scrapeDepthSamples > 0);

    let out: number;
    if (!anyMod) {
      out = ch.delayBuf[(wIdx - this.centerDelaySamples) & ATR_DELAY_RING_MASK];
    } else {
      const modWow = this.mask.wow
        ? Math.sin(this.reelWowPhase) * this.reelWowDepthSamples +
          Math.sin(this.tensionArmPhase + 0.6) * this.tensionArmDepthSamples
        : 0;
      const modFlutter = this.mask.flutter
        ? Math.sin(this.capstanFlutterPhase + phaseOffsetRad) * this.capstanFlutterDepthSamples
        : 0;
      const scrapeOsc = Math.sin(this.scrapePhase + phaseOffsetRad * 1.35) * 0.78 +
        Math.sin(this.scrapeHarmPhase + phaseOffsetRad * 2.1) * 0.22;
      const modScrape =
        includeScrapeIdler && this.mask.scrapeFlutter ? scrapeOsc * this.scrapeDepthSamples : 0;

      const totalDelay = Math.max(
        2.0,
        Math.min(ATR_DELAY_RING_SIZE - 5.0, this.centerDelaySamples + modWow + modFlutter + modScrape)
      );
      const intDelay = Math.floor(totalDelay);
      const frac = totalDelay - intDelay;

      const y0 = ch.delayBuf[(wIdx - intDelay + 1) & ATR_DELAY_RING_MASK];
      const y1 = ch.delayBuf[(wIdx - intDelay) & ATR_DELAY_RING_MASK];
      const y2 = ch.delayBuf[(wIdx - intDelay - 1) & ATR_DELAY_RING_MASK];
      const y3 = ch.delayBuf[(wIdx - intDelay - 2) & ATR_DELAY_RING_MASK];

      // 4-point cubic Hermite/Catmull-Rom fractional interpolation (zero allocation)
      const c0 = y1;
      const c1 = 0.5 * (y2 - y0);
      const c2 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
      const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
      const delayed = ((c3 * frac + c2) * frac + c1) * frac + c0;

      // Subtle coherent contact-stability micro-AM (separate from scrape AM)
      const contactAm =
        this.mask.flutter && this.contactAmDepth > 0
          ? this.contactAmDepth * Math.sin(this.capstanFlutterPhase + phaseOffsetRad)
          : 0;
      const scrapeAm =
        includeScrapeIdler && this.mask.scrapeFlutter && this.scrapeAmDepth > 0
          ? this.scrapeAmDepth * scrapeOsc
          : 0;
      out = delayed * (1.0 + contactAm + scrapeAm);
    }

    ch.delayWriteIdx = (wIdx + 1) & ATR_DELAY_RING_MASK;
    return out;
  }

  private getAlignedDry(ch: Atr102ChannelState, dryIn: number): number {
    const wIdx = ch.dryWriteIdx;
    ch.dryBuf[wIdx] = dryIn;
    const delayed = ch.dryBuf[(wIdx - this.totalLatencySamples) & ATR_DRY_RING_MASK];
    ch.dryWriteIdx = (wIdx + 1) & ATR_DRY_RING_MASK;
    return delayed;
  }

  /**
   * Conceptual Non-Destructive RECORD PASS:
   * Input Electronics -> Rec Level -> Cal & Flux Drive -> Rec EQ & Trims ->
   * Bias Pre -> 2x/4x Oversampled ATR-102 Magnetic Core -> DC Blocker.
   */
  public processRecordChannel(ch: Atr102ChannelState, sampleIn: number): number {
    let rec = this.processInputElectronics(ch, sampleIn * this.recLevelGain);
    rec *= this.calDriveGain * this.fluxDriveGain;

    rec = ch.recEqLow.processSample(rec);
    rec = ch.recEqHigh.processSample(rec);
    rec = ch.recShelfTrim.processSample(rec);
    rec = ch.recHfTrim.processSample(rec);
    rec = ch.recAlignZero.processSample(rec);
    rec = ch.recAlignLpf.processSample(rec);
    rec = ch.recBiasPreHf.processSample(rec);
    // SM468 sensitivity anchor (+0.5 dB @ 1 kHz / +1.5 dB @ 10 kHz for 7.5/15/30 ips; bypassed for 456/HO+9 & 3.75 ips)
    if (this.tapeType === 2 && this.sm468SpeedDocumented) {
      rec = ch.sm468SensShelf.processSample(rec * this.sm468SensGain);
    }

    const s1 = this.osScratch1;
    let tapeSig: number;
    ch.osStage1.upsample(rec, s1, 0);
    if (this.activeOsFactor === 2) {
      s1[0] = this.evalAtrMagneticCore(ch, s1[0]);
      s1[1] = this.evalAtrMagneticCore(ch, s1[1]);
      tapeSig = ch.osStage1.downsample(s1[0], s1[1]);
    } else {
      const s2 = this.osScratch2;
      ch.osStage2.upsampleBlock(s1, 2, s2);
      s2[0] = this.evalAtrMagneticCore(ch, s2[0]);
      s2[1] = this.evalAtrMagneticCore(ch, s2[1]);
      s2[2] = this.evalAtrMagneticCore(ch, s2[2]);
      s2[3] = this.evalAtrMagneticCore(ch, s2[3]);
      ch.osStage2.downsampleBlock(s2, 2, s1);
      tapeSig = ch.osStage1.downsample(s1[0], s1[1]);
    }

    // Transparent DC blocker (prevents residual domain asymmetry drift)
    const dcOut = tapeSig - ch.dcPrevIn + this.dcCoeff * ch.dcPrevOut;
    ch.dcPrevIn = tapeSig;
    ch.dcPrevOut = dcOut;
    return dcOut;
  }

  /**
   * Conceptual Non-Destructive SYNC MONITOR PASS (via RECORD HEAD stack!).
   * No scrape-flutter idler sits before the REC head; reflects wider 7.2 µm REC gap.
   */
  public processSyncChannel(ch: Atr102ChannelState, tapeSig: number, phaseOffsetRad: number): number {
    let sig = this.processServoTransport(ch, tapeSig + this.generateChannelNoise(ch, true), phaseOffsetRad, false);
    sig = ch.syncHeadSubDip.processSample(sig);
    sig = ch.syncHeadBump.processSample(sig);
    sig = ch.syncHeadGapLpf.processSample(sig);
    sig = ch.syncHeadIndLpf.processSample(sig);
    sig = ch.syncHfCompShelf.processSample(sig);
    sig = ch.reproEqLow.processSample(sig);
    sig = ch.reproEqHigh.processSample(sig);
    sig = ch.reproLfTrim.processSample(sig);
    sig = ch.reproHfTrim.processSample(sig);
    sig *= this.fluxReproComp * this.calInvGain;
    sig = this.processOutputElectronics(ch, sig);
    return sig * this.reproLevelGain;
  }

  /**
   * Conceptual Non-Destructive REPRO / PLAY PASS (via REPRODUCE HEAD stack!).
   * Tape travels past the precision scrape-flutter idler between REC and REPRO heads.
   * Never mutates the recorded tape signal.
   */
  public processReproChannel(ch: Atr102ChannelState, tapeSig: number, phaseOffsetRad: number): number {
    let sig = this.processServoTransport(ch, tapeSig + this.generateChannelNoise(ch, true), phaseOffsetRad, true);
    sig = ch.reproHeadSubDip.processSample(sig);
    sig = ch.reproHeadBump.processSample(sig);
    sig = ch.reproHeadGapLpf.processSample(sig);
    sig = ch.reproHeadIndLpf.processSample(sig);
    sig = ch.reproBiasEraseShelf.processSample(sig);
    sig = ch.reproEqLow.processSample(sig);
    sig = ch.reproEqHigh.processSample(sig);
    sig = ch.reproLfTrim.processSample(sig);
    sig = ch.reproHfTrim.processSample(sig);
    sig *= this.fluxReproComp * this.calInvGain;
    sig = this.processOutputElectronics(ch, sig);
    return sig * this.reproLevelGain;
  }

  /** Public convenience accessor for non-destructive REC pass on Left/Right channels */
  public processRecordPassSample(channel: 0 | 1, sampleIn: number): number {
    return this.processRecordChannel(channel === 0 ? this.chL : this.chR, sampleIn);
  }

  /** Public convenience accessor for non-destructive REPRO pass on Left/Right channels */
  public processReproPassSample(channel: 0 | 1, tapeSig: number): number {
    return this.processReproChannel(channel === 0 ? this.chL : this.chR, tapeSig, channel === 0 ? 0 : 0.31);
  }

  /** Public convenience accessor for non-destructive SYNC pass on Left/Right channels */
  public processSyncPassSample(channel: 0 | 1, tapeSig: number): number {
    return this.processSyncChannel(channel === 0 ? this.chL : this.chR, tapeSig, channel === 0 ? 0 : 0.31);
  }

  /** INPUT Monitor path: electronics only (no tape core, no heads, no wow/flutter, no tape hiss) */
  private processInputOnlyChannel(ch: Atr102ChannelState, sampleIn: number): number {
    let sig = this.processInputElectronics(ch, sampleIn * this.recLevelGain);
    sig += this.generateChannelNoise(ch, false);
    sig = this.processOutputElectronics(ch, sig);
    return sig * this.reproLevelGain;
  }

  private updateChannelVu(ch: Atr102ChannelState, sample: number): void {
    const absVal = Math.abs(sample) / NOMINAL_0VU_INTERNAL;
    ch.vuInstant = absVal;
    const coeff = absVal > ch.vuLevel ? this.vuRiseCoeff : this.vuFallCoeff;
    ch.vuLevel += coeff * (absVal - ch.vuLevel);

    if (absVal >= ch.vuPeak) {
      ch.vuPeak = absVal;
      ch.vuPeakHoldSamples = this.vuPeakHoldLimit;
    } else if (ch.vuPeakHoldSamples > 0) {
      ch.vuPeakHoldSamples -= 1;
    } else {
      ch.vuPeak = Math.max(ch.vuLevel, ch.vuPeak - this.vuPeakDropPerSample);
    }

    if (absVal >= 1.4125) {
      ch.vuClip = true;
      ch.vuClipHoldSamples = this.vuClipHoldLimit;
    } else if (ch.vuClipHoldSamples > 0) {
      ch.vuClipHoldSamples -= 1;
    } else {
      ch.vuClip = false;
    }
  }

  public process(inL: number, inR: number, dryRef: StereoSamplePair, wetOut: StereoSamplePair): void {
    const dryL = this.getAlignedDry(this.chL, inL);
    const dryR = this.getAlignedDry(this.chR, inR);
    dryRef.left = dryL;
    dryRef.right = dryR;

    // ─── THRU: True bypass — zero DSP processing, minimal CPU ────────────────
    if (this.signalPath === 3) {
      wetOut.left = dryL;
      wetOut.right = dryR;
      this.updateChannelVu(this.chL, dryL);
      this.updateChannelVu(this.chR, dryR);
      return;
    }

    this.updateTransportModulators();

    let outL: number;
    let outR: number;

    if (this.signalPath === 0) {
      // ─── INPUT: Machine electronics only (NO tape, NO heads, NO transport mod)
      outL = this.processInputOnlyChannel(this.chL, inL);
      outR = this.processInputOnlyChannel(this.chR, inR);
    } else {
      // ─── RECORD -> (optional ¼" 2T crosstalk) -> SYNC or REPRO head ─────────
      let tapeL = this.processRecordChannel(this.chL, inL);
      let tapeR = this.processRecordChannel(this.chR, inR);

      if (this.mask.crosstalk && this.crosstalkGain > 0) {
        const bleedFromR = this.chL.crosstalkLpf.processSample(this.prevTapeR) * this.crosstalkGain;
        const bleedFromL = this.chR.crosstalkLpf.processSample(this.prevTapeL) * this.crosstalkGain;
        this.prevTapeL = tapeL;
        this.prevTapeR = tapeR;
        tapeL += bleedFromR;
        tapeR += bleedFromL;
      } else {
        this.prevTapeL = tapeL;
        this.prevTapeR = tapeR;
      }

      if (this.signalPath === 1) {
        outL = this.processSyncChannel(this.chL, tapeL, 0);
        outR = this.processSyncChannel(this.chR, tapeR, 0.31);
      } else {
        outL = this.processReproChannel(this.chL, tapeL, 0);
        outR = this.processReproChannel(this.chR, tapeR, 0.31);
      }
    }

    wetOut.left = Number.isFinite(outL) ? outL : dryL;
    wetOut.right = Number.isFinite(outR) ? outR : dryR;
    this.updateChannelVu(this.chL, wetOut.left);
    this.updateChannelVu(this.chR, wetOut.right);
  }

  public processMonoBlended(sample: number, mix: number, dryMix: number): number {
    const dryRef = this.getAlignedDry(this.chL, sample);
    if (this.signalPath === 3) {
      this.updateChannelVu(this.chL, dryRef);
      return dryRef;
    }

    this.updateTransportModulators();
    let wet: number;
    if (this.signalPath === 0) {
      wet = this.processInputOnlyChannel(this.chL, sample);
    } else {
      const tapeSig = this.processRecordChannel(this.chL, sample);
      wet =
        this.signalPath === 1
          ? this.processSyncChannel(this.chL, tapeSig, 0)
          : this.processReproChannel(this.chL, tapeSig, 0);
    }
    const safeWet = Number.isFinite(wet) ? wet : dryRef;
    this.updateChannelVu(this.chL, safeWet);
    return dryRef * dryMix + safeWet * mix;
  }
}
