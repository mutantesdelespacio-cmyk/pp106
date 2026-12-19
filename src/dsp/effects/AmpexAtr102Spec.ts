/**
 * AMPEX ATR-102 (1977) — Formal Hardware Specification & Evidence Classification
 * =============================================================================
 * Independent third machine in CASE Reel Tape Machines.
 * This module defines ONLY the documented physical, mechanical, magnetic, head,
 * electronic, calibration, and equalization specifications of the Ampex ATR-102.
 * It does NOT inherit or reuse any Studer A827 or Studer A80 RC parameter tables.
 */

import {
  SM468_CANONICAL_NAME,
  SM468_RLIEC_FLUX_NWB,
  SM468_RLIEC_VS_370_DB,
} from './Sm468Spec';

export type Atr102EvidenceStatus = 'VERIFIED' | 'APPROXIMATION' | 'PENDING' | 'NOT_APPLICABLE';

export interface Atr102EvidenceEntry {
  readonly aspect: string;
  readonly valueSummary: string;
  readonly status: Atr102EvidenceStatus;
  readonly basis: string;
}

/** Canonical machine identity constants */
export const AMPEX_ATR102_CANONICAL_NAME = 'AMPEX ATR-102 (1977)';
export const AMPEX_ATR102_CATEGORY = 'Professional Mastering Tape Recorder';
export const AMPEX_ATR102_TAPE_WIDTH_IN = 0.25; // 1/4" ONLY for initial ATR-102 config
export const AMPEX_ATR102_TAPE_WIDTH_MM = 6.35;
export const AMPEX_ATR102_TRACK_COUNT = 2; // Stereo 2-track (NOT ATR-104 4-track!)
export const AMPEX_ATR102_MAX_REEL_SIZE_IN = 14; // NAB/EIA up to 14" per ATR-100 manual

/** Supported speeds on ATR-100 hardware (two configured at a time per hardware machine) */
export type Atr102SpeedIps = 3.75 | 7.5 | 15 | 30;
export type Atr102SpeedPairId = 0 | 1 | 2;
export type Atr102EqFamily = 'NAB' | 'IEC';
export type Atr102EqStandardId = 'NAB_375' | 'NAB_75' | 'NAB_15' | 'IEC_375' | 'IEC_75' | 'IEC_15' | 'IEC2_AES_30';
export type Atr102SignalPathId = 0 | 1 | 2 | 3; // 0=INPUT, 1=SYNC, 2=REPRO, 3=THRU
export type Atr102SignalPathName = 'INPUT' | 'SYNC' | 'REPRO' | 'THRU';
export type Atr102IoModeId = 0 | 1; // 0=UNBALANCED_STD (1977 factory), 1=BALANCED_ACCESSORY (xfmr module)
export type Atr102CalFluxId = 0 | 1 | 2 | 3; // 0=-6 VU (185), 1=-3 VU (262), 2=0 VU (370, ref. 1977), 3=+3 VU (523 nWb/m)
export type Atr102TransportStateId = 0 | 1 | 2 | 3 | 4 | 5; // 0=STOP, 1=PLAY, 2=RECORD, 3=FF, 4=RW, 5=SPOOL
export type Atr102HumModeId = 0 | 1 | 2; // 0=OFF, 1=50Hz, 2=60Hz
export type Atr102FormulationId = 0 | 1 | 2; // 0=Ampex 456 (ref. FG456), 1=High-Output +9 (ref. FG9), 2=SM468 (RTM/EMTEC)

export interface Atr102SpeedPairSpec {
  readonly id: Atr102SpeedPairId;
  readonly label: string;
  readonly lowSpeedIps: Atr102SpeedIps;
  readonly highSpeedIps: Atr102SpeedIps;
  readonly notes: string;
}

/**
 * Historical ATR-100 hardware configures TWO speeds simultaneously.
 * The user can switch between the three documented adjacent pairs and toggle Low/High.
 */
export const ATR102_SPEED_PAIRS: readonly [
  Atr102SpeedPairSpec,
  Atr102SpeedPairSpec,
  Atr102SpeedPairSpec,
] = [
  {
    id: 0,
    label: '3.75 / 7.5 ips',
    lowSpeedIps: 3.75,
    highSpeedIps: 7.5,
    notes: 'Configuración de archivo / baja velocidad (par dual histórico).',
  },
  {
    id: 1,
    label: '7.5 / 15 ips',
    lowSpeedIps: 7.5,
    highSpeedIps: 15,
    notes: 'Configuración broadcast / estudio clásico (par dual histórico).',
  },
  {
    id: 2,
    label: '15 / 30 ips',
    lowSpeedIps: 15,
    highSpeedIps: 30,
    notes: 'Configuración de referencia mastering ATR-102 (15 ips por defecto).',
  },
];

export const ATR102_ALL_SPEEDS: readonly Atr102SpeedIps[] = [3.75, 7.5, 15, 30];

export function resolveAtr102SpeedIps(pairId: number, highSelect: number): Atr102SpeedIps {
  const safePair = Math.max(0, Math.min(2, Math.round(pairId))) as Atr102SpeedPairId;
  const spec = ATR102_SPEED_PAIRS[safePair];
  return highSelect >= 0.5 ? spec.highSpeedIps : spec.lowSpeedIps;
}

export function getAtr102VelocityMps(speedIps: Atr102SpeedIps): number {
  return speedIps * 0.0254; // Exact conversion: 1 in = 0.0254 m
}

export interface Atr102EqStandardSpec {
  readonly id: Atr102EqStandardId;
  readonly family: Atr102EqFamily;
  readonly speedIps: Atr102SpeedIps;
  readonly label: string;
  readonly lfTimeConstUs: number | null; // null = infinity (flat LF)
  readonly hfTimeConstUs: number;
  readonly lfCornerHz: number | null;
  readonly hfCornerHz: number;
  readonly lfCapHz: number | null;
  readonly hfCapHz: number;
  readonly factory1977: boolean;
  readonly provenanceNote: string;
}

/**
 * Separated REC / PLAY equalization time-constant standards per speed for AMPEX ATR-102.
 * Note: At 30 ips there is NO factory 1977 NAB 3180 µs standard; 30 ips resolves to IEC2/AES (∞ / 17.5 µs).
 * Note: AES is NOT attributed automatically to the 1977 factory ATR-102 default.
 */
export const ATR102_EQ_STANDARDS: Readonly<Record<Atr102EqStandardId, Atr102EqStandardSpec>> = {
  NAB_375: {
    id: 'NAB_375',
    family: 'NAB',
    speedIps: 3.75,
    label: 'NAB 3.75 ips (3180 µs / 90 µs)',
    lfTimeConstUs: 3180,
    hfTimeConstUs: 90,
    lfCornerHz: 1e6 / (2 * Math.PI * 3180), // ~50.05 Hz
    hfCornerHz: 1e6 / (2 * Math.PI * 90), // ~1768.4 Hz
    lfCapHz: 18,
    hfCapHz: 14000,
    factory1977: true,
    provenanceNote: 'Estándar NAB para 3.75 ips (3180 / 90 µs).',
  },
  NAB_75: {
    id: 'NAB_75',
    family: 'NAB',
    speedIps: 7.5,
    label: 'NAB 7.5 ips (3180 µs / 50 µs)',
    lfTimeConstUs: 3180,
    hfTimeConstUs: 50,
    lfCornerHz: 1e6 / (2 * Math.PI * 3180), // ~50.05 Hz
    hfCornerHz: 1e6 / (2 * Math.PI * 50), // ~3183.1 Hz
    lfCapHz: 18,
    hfCapHz: 18500,
    factory1977: true,
    provenanceNote: 'Estándar NAB clásico a 7.5 ips (3180 / 50 µs).',
  },
  NAB_15: {
    id: 'NAB_15',
    family: 'NAB',
    speedIps: 15,
    label: 'NAB 15 ips (3180 µs / 50 µs)',
    lfTimeConstUs: 3180,
    hfTimeConstUs: 50,
    lfCornerHz: 1e6 / (2 * Math.PI * 3180), // ~50.05 Hz
    hfCornerHz: 1e6 / (2 * Math.PI * 50), // ~3183.1 Hz
    lfCapHz: 18,
    hfCapHz: 24000,
    factory1977: true,
    provenanceNote: 'Configuración de fábrica EE.UU. ATR-102 (1977) a 15 ips.',
  },
  IEC_375: {
    id: 'IEC_375',
    family: 'IEC',
    speedIps: 3.75,
    label: 'IEC 3.75 ips (∞ / 90 µs)',
    lfTimeConstUs: null,
    hfTimeConstUs: 90,
    lfCornerHz: null,
    hfCornerHz: 1e6 / (2 * Math.PI * 90), // ~1768.4 Hz
    lfCapHz: null,
    hfCapHz: 14000,
    factory1977: true,
    provenanceNote: 'Estándar IEC (sin realce LF) a 3.75 ips; variantes históricas con 1590 µs anotadas como APPROXIMATION.',
  },
  IEC_75: {
    id: 'IEC_75',
    family: 'IEC',
    speedIps: 7.5,
    label: 'IEC1 7.5 ips (∞ / 70 µs)',
    lfTimeConstUs: null,
    hfTimeConstUs: 70,
    lfCornerHz: null,
    hfCornerHz: 1e6 / (2 * Math.PI * 70), // ~2273.6 Hz
    lfCapHz: null,
    hfCapHz: 18500,
    factory1977: true,
    provenanceNote: 'Estándar europeo IEC1 / CCIR a 7.5 ips (∞ / 70 µs).',
  },
  IEC_15: {
    id: 'IEC_15',
    family: 'IEC',
    speedIps: 15,
    label: 'IEC1 15 ips (∞ / 35 µs)',
    lfTimeConstUs: null,
    hfTimeConstUs: 35,
    lfCornerHz: null,
    hfCornerHz: 1e6 / (2 * Math.PI * 35), // ~4547.3 Hz
    lfCapHz: null,
    hfCapHz: 24000,
    factory1977: true,
    provenanceNote: 'Estándar europeo IEC1 / CCIR a 15 ips (∞ / 35 µs).',
  },
  IEC2_AES_30: {
    id: 'IEC2_AES_30',
    family: 'IEC',
    speedIps: 30,
    label: 'IEC2 / AES 30 ips (∞ / 17.5 µs)',
    lfTimeConstUs: null,
    hfTimeConstUs: 17.5,
    lfCornerHz: null,
    hfCornerHz: 1e6 / (2 * Math.PI * 17.5), // ~9094.6 Hz
    lfCapHz: null,
    hfCapHz: 36000,
    factory1977: false, // AES/IEC2 terminology standardized/adopted as 30 ips curve (no NAB 30 ips exists)
    provenanceNote: 'Curva única internacional a 30 ips (sin realce LF, HF 17.5 µs); atribuida a IEC2/AES (revisión documentada posterior).',
  },
};

export function resolveAtr102EqStandard(
  speedIps: Atr102SpeedIps,
  eqFamily: Atr102EqFamily
): Atr102EqStandardId {
  if (speedIps === 30) return 'IEC2_AES_30';
  if (eqFamily === 'IEC') {
    if (speedIps === 3.75) return 'IEC_375';
    if (speedIps === 7.5) return 'IEC_75';
    return 'IEC_15';
  }
  if (speedIps === 3.75) return 'NAB_375';
  if (speedIps === 7.5) return 'NAB_75';
  return 'NAB_15';
}

export interface Atr102HeadSpec {
  readonly role: 'ERASE' | 'RECORD' | 'REPRODUCE';
  readonly label: string;
  readonly effectiveGapMeters: number;
  readonly spacingLossMeters: number;
  readonly trackWidthMm: number; // 1/4" 2-track stereo track width (0.080 in ≈ 2.03 mm nominal)
  readonly inductanceMh: number; // Documented typical/approx winding inductance
  readonly headBumpFreq15Hz: number;
  readonly headBumpGain15Db: number;
  readonly headBumpQ: number;
  readonly subDipFreq15Hz: number;
  readonly subDipGain15Db: number;
  readonly elecResonanceHz: number;
  readonly evidenceStatus: Atr102EvidenceStatus;
}

/**
 * Three physically distinct head stacks for AMPEX ATR-102 (1/4", 2-track stereo).
 * ERASE, RECORD, and REPRODUCE remain strictly separate (never reused from Studer).
 */
export const ATR102_HEADS: Readonly<{
  erase: Atr102HeadSpec;
  record: Atr102HeadSpec;
  reproduce: Atr102HeadSpec;
}> = {
  erase: {
    role: 'ERASE',
    label: 'ATR-102 Double-Gap Ferrite Erase Head (¼″ 2T)',
    effectiveGapMeters: 0.000125, // ~125 µm double-gap nominal class (APPROXIMATION)
    spacingLossMeters: 0.000004,
    trackWidthMm: 2.35, // Slightly wider than record track for clean overwrite margin
    inductanceMh: 0.45, // Low-Z ferrite erase winding (APPROXIMATION)
    headBumpFreq15Hz: 32,
    headBumpGain15Db: 0,
    headBumpQ: 0.7,
    subDipFreq15Hz: 20,
    subDipGain15Db: 0,
    elecResonanceHz: 110000,
    evidenceStatus: 'APPROXIMATION',
  },
  record: {
    role: 'RECORD',
    label: 'ATR-102 Record / SYNC Head (¼″ 2T)',
    effectiveGapMeters: 0.0000072, // ~7.2 µm wider REC gap -> distinct HF loss & contour in SYNC!
    spacingLossMeters: 0.0000028,
    trackWidthMm: 2.03, // 0.080 in nominal ¼" 2-track NAB stereo
    inductanceMh: 14.0, // Typical solid-state driven record head class (APPROXIMATION)
    headBumpFreq15Hz: 52, // Slightly higher/broader contour than narrow-gap repro head
    headBumpGain15Db: 1.55,
    headBumpQ: 1.12,
    subDipFreq15Hz: 24,
    subDipGain15Db: -0.55,
    elecResonanceHz: 19500, // Lower inductance resonance in SYNC playback mode
    evidenceStatus: 'APPROXIMATION',
  },
  reproduce: {
    role: 'REPRODUCE',
    label: 'ATR-102 Precision Reproduce Head (¼″ 2T)',
    effectiveGapMeters: 0.0000018, // ~1.8 µm precision mastering repro gap (APPROXIMATION)
    spacingLossMeters: 0.00000145,
    trackWidthMm: 2.03, // 0.080 in nominal ¼" 2-track NAB stereo
    inductanceMh: 42.0, // Higher-Z repro winding feeding low-noise input amp (APPROXIMATION)
    headBumpFreq15Hz: 42, // Classic ATR-102 1/4" low-end contour @ 15 ips (~84 Hz @ 30 ips)
    headBumpGain15Db: 1.35,
    headBumpQ: 1.08,
    subDipFreq15Hz: 20,
    subDipGain15Db: -0.45,
    elecResonanceHz: 31500, // Extended repro mastering bandwidth
    evidenceStatus: 'APPROXIMATION',
  },
};

/**
 * Primary factory calibration reference — Ampex ATR-100 Series Operation & Maintenance Manual,
 * Catalog No. 4890407-01 (March 1977):
 *   370 nWb/m = 0 VU on the I/O meter (approximately +6 dB relative to 185 nWb/m;
 *   exact: 20 * log10(370 / 185) = +6.0206 dB).
 */
export const ATR102_FACTORY_REF_FLUX_NWB = 370;

/** Exact inverse conversion: VU offset (dB) -> magnetic flux (nWb/m) relative to 370 nWb/m = 0 VU */
export function atr102VuDbToFluxNwb(vuDb: number, refFluxNwb = ATR102_FACTORY_REF_FLUX_NWB): number {
  return refFluxNwb * Math.pow(10, vuDb / 20);
}

/** Exact conversion: magnetic flux (nWb/m) -> VU offset (dB) relative to 370 nWb/m = 0 VU */
export function atr102FluxNwbToVuDb(fluxNwb: number, refFluxNwb = ATR102_FACTORY_REF_FLUX_NWB): number {
  return 20 * Math.log10(fluxNwb / refFluxNwb);
}

export interface Atr102CalibrationLevelSpec {
  readonly id: Atr102CalFluxId;
  readonly label: string;
  readonly shortLabel: string;
  readonly vuDb: number; // Exact VU offset relative to 370 nWb/m = 0 VU (-6 / -3 / 0 / +3 VU)
  readonly fluxNwbPerM: number; // Exact mathematical flux = 370 * 10^(vuDb / 20)
  readonly displayFluxNwbPerM: number; // Rounded integer nWb/m for compact UI labels
  readonly typicalTapes: string;
  readonly driveGainLinear: number; // Exact linear drive ratio = 10^(vuDb / 20) relative to 370 nWb/m
  readonly evidenceStatus: Atr102EvidenceStatus;
}

/**
 * Coherent 4-step calibration flux scale anchored to the 1977 factory reference
 * (370 nWb/m = 0 VU, Ampex Catalog No. 4890407-01, March 1977).
 *
 * Each step differs by exactly 3.000000 dB. Higher mathematical steps relative to
 * 370 nWb/m = 0 VU (for reference only; not added as selector options):
 *   +6 VU ≈ 738 nWb/m (exact 738.25 nWb/m)
 *   +9 VU ≈ 1043 nWb/m (exact 1042.80 nWb/m)
 *
 * Changing calibration modifies REAL electrical-to-flux drive and saturation margin,
 * NOT simply output volume. Only id=2 (0 VU / 370 nWb/m) is directly specified as the
 * 1977 factory reference; the other 3 dB steps are mathematical conversions around it.
 */
export const ATR102_CALIBRATION_LEVELS: readonly [
  Atr102CalibrationLevelSpec,
  Atr102CalibrationLevelSpec,
  Atr102CalibrationLevelSpec,
  Atr102CalibrationLevelSpec,
] = [
  {
    id: 0,
    label: '-6 VU · 185 nWb/m',
    shortLabel: '-6 VU',
    vuDb: -6,
    fluxNwbPerM: atr102VuDbToFluxNwb(-6), // 185.44 nWb/m (hist. 185 nWb/m = -6.02 dB vs 370)
    displayFluxNwbPerM: 185,
    typicalTapes: 'Escalón −6 VU (ref. histórica ~185 nWb/m)',
    driveGainLinear: Math.pow(10, -6 / 20), // Exact -6.000000 dB relative to 370 nWb/m
    evidenceStatus: 'APPROXIMATION',
  },
  {
    id: 1,
    label: '-3 VU · 262 nWb/m',
    shortLabel: '-3 VU',
    vuDb: -3,
    fluxNwbPerM: atr102VuDbToFluxNwb(-3), // 261.94 nWb/m
    displayFluxNwbPerM: 262,
    typicalTapes: 'Escalón −3 VU (conversión matemática)',
    driveGainLinear: Math.pow(10, -3 / 20), // Exact -3.000000 dB relative to 370 nWb/m
    evidenceStatus: 'APPROXIMATION',
  },
  {
    id: 2,
    label: '0 VU · 370 nWb/m',
    shortLabel: '0 VU',
    vuDb: 0,
    fluxNwbPerM: ATR102_FACTORY_REF_FLUX_NWB, // Exact 370 nWb/m factory reference (1977)
    displayFluxNwbPerM: 370,
    typicalTapes: 'Ref. fábrica ATR-102 (1977) · Cat. 4890407-01',
    driveGainLinear: 1.0, // Exact 0.000000 dB factory 1977 reference
    evidenceStatus: 'VERIFIED',
  },
  {
    id: 3,
    label: '+3 VU · 523 nWb/m',
    shortLabel: '+3 VU',
    vuDb: 3,
    fluxNwbPerM: atr102VuDbToFluxNwb(3), // 522.64 nWb/m
    displayFluxNwbPerM: 523,
    typicalTapes: 'Escalón +3 VU (conversión matemática; alta salida)',
    driveGainLinear: Math.pow(10, 3 / 20), // Exact +3.000000 dB relative to 370 nWb/m
    evidenceStatus: 'APPROXIMATION',
  },
];

export interface Atr102FormulationSpec {
  readonly id: Atr102FormulationId;
  readonly name: string;
  readonly compatRef: string;
  readonly recommendedCalId: Atr102CalFluxId;
  readonly coercivityOe: number;
  readonly retentivityG: number;
  readonly oxideThicknessUm: number;
  readonly atrRefSatScale: number; // Independent ATR-102 ¼" 2T saturation reference (NOT Studer copy)
  readonly lfFluxWeight: number;
  readonly hfSatCeilingMult: number;
  readonly hfThicknessFactor: number;
  readonly coercivityPinning: number;
  readonly reversibility: number;
  readonly meanFieldAlpha: number;
  readonly residualAsym: number; // Tiny AC-bias domain asymmetry ONLY
  readonly kneeShape: number;
  readonly nativeHissOffsetDb: number;
  readonly modNoiseDepth: number;
  readonly biasHfSlopeDb: number;
  readonly notes: string;
}

/**
 * Tape formulation profiles verified for compatibility with C.A.S.E. (no unauthorized new formulations).
 * - Profile 0: Ampex 456 (factory 1977 ATR-102 setup; shares oxide class with existing FG456
 *   while applying independent ATR-102 ¼" 2T geometry, flux scale, and saturation parameters).
 * - Profile 1: High-Output +9 (compatible with existing FG9 / Quantegy GP9 class).
 */
export const ATR102_FORMULATIONS: readonly [
  Atr102FormulationSpec,
  Atr102FormulationSpec,
  Atr102FormulationSpec,
] = [
  {
    id: 0,
    name: 'Ampex 456',
    compatRef: 'FG456 (alta salida / bajo ruido)',
    recommendedCalId: 2, // 0 VU / 370 nWb/m (1977 factory reference)
    coercivityOe: 320,
    retentivityG: 1500,
    oxideThicknessUm: 12.7,
    // Independent ATR-102 ¼" 2T calibration (distinct knee & headroom from Studer A827/A80 RC)
    atrRefSatScale: 3.45,
    lfFluxWeight: 1.28,
    hfSatCeilingMult: 0.96,
    hfThicknessFactor: 1.12,
    coercivityPinning: 0.39,
    reversibility: 0.34,
    meanFieldAlpha: 0.145,
    residualAsym: 0.011,
    kneeShape: 0.84, // Slightly smoother progressive mastering knee than Studer A827 multitrack
    nativeHissOffsetDb: 0.0,
    modNoiseDepth: 0.00044, // Lower modulation noise across wide ¼" 2T mastering track
    biasHfSlopeDb: 1.38,
    notes: 'Configuración de fábrica ATR-102 (1977). Compatibilidad verificada con FG456 (clase 320 Oe / 1500 G / ~12.7 µm); parámetros de histéresis y saturación propios del ATR-102.',
  },
  {
    id: 1,
    name: 'High-Output +9 (ref. FG9)',
    compatRef: 'FG9 / Quantegy GP9',
    recommendedCalId: 3, // +3 VU / 523 nWb/m (high-output step relative to 370 nWb/m = 0 VU)
    coercivityOe: 370,
    retentivityG: 1600,
    oxideThicknessUm: 17.7,
    atrRefSatScale: 7.45,
    lfFluxWeight: 1.12,
    hfSatCeilingMult: 1.26,
    hfThicknessFactor: 0.94,
    coercivityPinning: 0.46,
    reversibility: 0.29,
    meanFieldAlpha: 0.175,
    residualAsym: 0.006,
    kneeShape: 1.04,
    nativeHissOffsetDb: -1.65,
    modNoiseDepth: 0.00029,
    biasHfSlopeDb: 0.96,
    notes: 'Perfil de alta salida compatible con FG9 existente (no se añade formulación nueva).',
  },
  {
    id: 2,
    name: SM468_CANONICAL_NAME,
    compatRef: `SM468 · RLIEC ${SM468_RLIEC_FLUX_NWB} nWb/m (${SM468_RLIEC_VS_370_DB.toFixed(2)} dB vs 370)`,
    recommendedCalId: 2, // Keeps ATR-102 factory 0 VU = 370 nWb/m unchanged!
    // Values below are fallback metadata; active SM468 DSP uses Sm468Spec.getSm468DspSpeedParams(speedIps, true)
    coercivityOe: 345, // APPROXIMATION (not published on RTM short datasheet)
    retentivityG: 1450, // APPROXIMATION
    oxideThicknessUm: 13.0, // APPROXIMATION
    atrRefSatScale: 4.55,
    lfFluxWeight: 1.18,
    hfSatCeilingMult: 1.12,
    hfThicknessFactor: 1.02, // High-bias backcoated uniform HF coat
    coercivityPinning: 0.43,
    reversibility: 0.31,
    meanFieldAlpha: 0.165,
    residualAsym: 0.0038,
    kneeShape: 1.0,
    nativeHissOffsetDb: -0.95,
    modNoiseDepth: 0.00038,
    biasHfSlopeDb: 1.18,
    notes: 'Tercera formulación RTM/EMTEC SM468 (7.5/15/30 ips documentadas; 3.75 ips NO extrapolada). Mantiene intacta la calibración ATR-102 (370 nWb/m = 0 VU); RLIEC 320 nWb/m es magnitud separada de la ficha.',
  },
];

export interface Atr102TransformerSpec {
  readonly label: string;
  readonly couplingHpfHz: number;
  readonly windingLpfHz: number;
  readonly windingQ: number;
  readonly fluxCornerHz: number;
  readonly satDriveScale: number;
  readonly hfSatBlend: number;
  readonly evenAsym: number;
  readonly warmthShelfHz: number;
  readonly warmthDb: number;
}

/**
 * Optional Balanced I/O Accessory Module transformers for ATR-102.
 * Standard 1977 ATR-102 factory I/O is UNBALANCED line (transformerless solid-state!).
 */
export const ATR102_ACCESSORY_IO_TRANSFORMERS: Readonly<{
  input: Atr102TransformerSpec;
  output: Atr102TransformerSpec;
}> = {
  input: {
    label: 'ATR-102 Accessory Balanced Input Transformer',
    couplingHpfHz: 10.0,
    windingLpfHz: 46000,
    windingQ: 0.707,
    fluxCornerHz: 46,
    satDriveScale: 15.8,
    hfSatBlend: 0.17,
    evenAsym: 0.007,
    warmthShelfHz: 92,
    warmthDb: 0.11,
  },
  output: {
    label: 'ATR-102 Accessory Balanced Output Transformer',
    couplingHpfHz: 9.0,
    windingLpfHz: 42000,
    windingQ: 0.72,
    fluxCornerHz: 49,
    satDriveScale: 14.2,
    hfSatBlend: 0.15,
    evenAsym: 0.006,
    warmthShelfHz: 80,
    warmthDb: 0.13,
  },
};

export interface Atr102TransportSpec {
  readonly capstanServoLocked: boolean;
  readonly hasPinchRoller: boolean; // FALSE on Ampex ATR-102!
  readonly hasConstantTensionArms: boolean; // TRUE
  readonly hasScrapeFlutterIdler: boolean; // TRUE (precision ball-bearing idler between REC and REPRO)
  readonly tensionArmHz: number; // Low-frequency servo tension-arm feedback loop resonance
  readonly capstanEccentricityHz15: number; // Capstan rotational rate at 15 ips (~1.9–2.4 Hz class approx)
  readonly reelServoWowHz15: number; // Supply/take-up reel motor slow servo hunting
  readonly scrapeIdlerFreq15Hz: number; // Narrowband scrape-flutter idler mode between REC & REPRO (APPROXIMATION)
  readonly scrapeIdlerBandwidthRatio: number;
  readonly baseTensionNom: number; // Normalized constant tape tension target
}

export const ATR102_TRANSPORT_SPEC: Atr102TransportSpec = {
  capstanServoLocked: true,
  hasPinchRoller: false, // Defining Ampex ATR-100 feature: pinch-roller-less closed-loop servo
  hasConstantTensionArms: true,
  hasScrapeFlutterIdler: true,
  tensionArmHz: 0.72, // APPROXIMATION
  capstanEccentricityHz15: 2.35, // APPROXIMATION (distinct from Studer 4.7/5.4 Hz flutter!)
  reelServoWowHz15: 0.34, // APPROXIMATION (slower than pinch-roller Studer wow)
  scrapeIdlerFreq15Hz: 340, // APPROXIMATION: precision bearing idler between REC & REPRO
  scrapeIdlerBandwidthRatio: 0.08,
  baseTensionNom: 1.0,
};

export const ATR102_EVIDENCE_TABLE: readonly Atr102EvidenceEntry[] = [
  {
    aspect: 'Identidad & Configuración Inicial',
    valueSummary: 'AMPEX ATR-102 (1977) · ¼″ · 2 pistas estéreo · Carretes NAB/EIA hasta 14″',
    status: 'VERIFIED',
    basis: 'Manual oficial Ampex ATR-100 Series (sin ATR-104 ni 1″ como configuración original).',
  },
  {
    aspect: 'Transporte Servo Sin Pinch Roller',
    valueSummary: 'Capstan servo + motores supply/take-up independientes + brazos tensión constante + lifters + timer wheel',
    status: 'VERIFIED',
    basis: 'Arquitectura mecánica documentada Ampex ATR-102; constantes exactas de lazo servo marcadas APPROXIMATION.',
  },
  {
    aspect: 'Scrape-Flutter Idler (entre REC y REPRO)',
    valueSummary: 'Idler sobre rodamientos de precisión modelado como modo PM estrecho + micro-estabilidad de contacto sutil',
    status: 'APPROXIMATION',
    basis: 'Presencia física verificada entre REC y REPRO; curva exacta de modulación no publicada en manual.',
  },
  {
    aspect: 'Tres Cabezales Separados (ERASE / REC / REPRO)',
    valueSummary: '¼″ 2T: ERASE doble gap ferrita, REC gap ~7.2 µm (SYNC), REPRO gap ~1.8 µm (PLAY)',
    status: 'APPROXIMATION',
    basis: 'Separación funcional verificada; gaps/inductancias exactos aproximados sobre clase mastering ¼″ 2T.',
  },
  {
    aspect: 'Velocidades (4 documentadas en pares de 2)',
    valueSummary: '3.75 / 7.5 / 15 / 30 ips configuradas como par dual (defecto 15/30 ips, activa 15 ips)',
    status: 'VERIFIED',
    basis: 'Hardware ATR-100 admite dos velocidades simultáneas configuradas.',
  },
  {
    aspect: 'Estándares EQ (NAB / IEC)',
    valueSummary: 'NAB (3180/90 @ 3.75, 3180/50 @ 7.5/15) · IEC (∞/90, ∞/70, ∞/35) · 30 ips IEC2/AES (∞/17.5)',
    status: 'VERIFIED',
    basis: 'Estándares internacionales; AES 30 ips documentado explícitamente (no atribuido como fábrica NAB 1977).',
  },
  {
    aspect: 'Electrónica REC/PLAY y Módulo I/O',
    valueSummary: 'Estado sólido discreto/op-amp; línea desbalanceada estándar vs módulo accesorio balanceado con transformador',
    status: 'VERIFIED',
    basis: 'Manual Ampex ATR-102; sin topología valvular inventada. Curvas B-H de transformador accesorio APPROXIMATION.',
  },
  {
    aspect: 'Rutas INPUT / SYNC / REPRO / THRU',
    valueSummary: '4 rutas físicamente diferenciadas; THRU bypass real sin DSP; SYNC vía cabezal REC; REPRO vía cabezal REPRO',
    status: 'VERIFIED',
    basis: 'Arquitectura de monitorización ATR-102 y contrato no destructivo de C.A.S.E.',
  },
  {
    aspect: 'Formulación Fábrica & Niveles de Flujo',
    valueSummary: 'Ref. fábrica 1977: 370 nWb/m = 0 VU (≈ +6 dB sobre 185 nWb/m). Escala coherente 3 dB: −6/185, −3/262, 0/370, +3/523 nWb/m',
    status: 'VERIFIED',
    basis: 'Manual Ampex ATR-100 Series Cat. No. 4890407-01 (marzo 1977) para 370 nWb/m = 0 VU; escalones −6/−3/+3 VU por conversión exacta 370×10^(dB/20) (APPROXIMATION como posiciones de usuario). Mapeo físico absoluto a dBFS PENDING.',
  },
  {
    aspect: 'Curva Magnética, Histéresis y Crosstalk',
    valueSummary: 'Modelo propio ATR-102 ¼″ 2T (H3 dominante + flujo Faraday + diafonía por ancho de guardia dependiente de λ)',
    status: 'APPROXIMATION',
    basis: 'Calibrado de forma independiente a Studer A827/A80 RC; mediciones físicas B-H PENDING.',
  },
  {
    aspect: 'Medición Física en Unidad Real',
    valueSummary: 'Respuesta barrida, THD/IMD, B-H, scrape flutter y diafonía en ATR-102 físico con Ampex 456 fresco',
    status: 'PENDING',
    basis: 'Pendiente de banco de medición físico.',
  },
];

export interface AmpexAtr102Params {
  /** Signal path: 0=INPUT, 1=SYNC, 2=REPRO (default), 3=THRU (true bypass) */
  atrPath: number;
  /** Two-speed hardware pair: 0=3.75/7.5, 1=7.5/15, 2=15/30 (default) */
  atrSpeedPair: number;
  /** Active speed within selected pair: 0=LOW, 1=HIGH (default 0 -> 15 ips on 15/30 pair) */
  atrSpeedSelect: number;
  /** EQ standard family: 0=NAB (default), 1=IEC */
  atrEqFamily: number;
  /** I/O hardware module: 0=Unbalanced standard 1977 (default), 1=Balanced accessory with transformers */
  atrIoMode: number;
  /** Tape formulation: 0=Ampex 456 (ref FG456, default), 1=High-Output +9 (ref FG9), 2=SM468 (RTM/EMTEC) */
  atrTapeType: number;
  /** Flux calibration relative to 370 nWb/m = 0 VU (Cat. 4890407-01): 0=-6/185, 1=-3/262, 2=0/370 (default), 3=+3/523 nWb/m */
  atrCalFluxId: number;
  /** Fine 0 VU calibration trim (-24..-12 dB, default -18) */
  atrCalDb: number;
  /** Record Level (-24..+24 dB, default 0) */
  atrRecLevelDb: number;
  /** Reproduce Level (-24..+24 dB, default 0) */
  atrReproLevelDb: number;
  /** AC Bias trim (0=LOW, 1=NORMAL default, 2=HIGH) */
  atrBias: number;
  /** Record HF calibration trim (-6..+6 dB, default 0) */
  atrRecHfDb: number;
  /** Record Shelf calibration contour (-6..+6 dB, default 0) */
  atrRecShelfDb: number;
  /** Reproduce HF calibration trim (-6..+6 dB, default 0) */
  atrReproHfDb: number;
  /** Reproduce LF calibration contour (-6..+6 dB, default 0) */
  atrReproLfDb: number;
  /** Wow & Flutter servo transport intensity (0..100 %, default 18) */
  atrWowFlutterPct: number;
  /** Scrape-flutter idler intensity (0..100 %, default 20) */
  atrScrapePct: number;
  /** Stereo track crosstalk amount (0..100 %, default 25) */
  atrCrosstalkPct: number;
  /** Noise reduction / floor attenuation (-80..0 dB, default -24) */
  atrNoiseReductionDb: number;
  /** Mains hum mode: 0=OFF (default), 1=50 Hz, 2=60 Hz */
  atrHumMode: number;
  /** Transport state (UI/mechanical state: 0=STOP, 1=PLAY default, 2=REC, 3=FF, 4=RW, 5=SPOOL) */
  atrTransportState: number;
  /** Dry/Wet mix (0..1, default 1) */
  mix: number;
}

export const DEFAULT_ATR102_PARAMS: Readonly<AmpexAtr102Params> = {
  atrPath: 2, // REPRO
  atrSpeedPair: 2, // 15 / 30 ips
  atrSpeedSelect: 0, // 15 ips (default reference)
  atrEqFamily: 0, // NAB (factory 1977 US reference @ 15 ips: 3180 / 50 µs)
  atrIoMode: 0, // Unbalanced line standard (1977 factory)
  atrTapeType: 0, // Ampex 456 (compatible ref FG456)
  atrCalFluxId: 2, // 0 VU · 370 nWb/m (1977 factory reference, Ampex Cat. No. 4890407-01)
  atrCalDb: -18,
  atrRecLevelDb: 0,
  atrReproLevelDb: 0,
  atrBias: 1, // NORMAL
  atrRecHfDb: 0,
  atrRecShelfDb: 0,
  atrReproHfDb: 0,
  atrReproLfDb: 0,
  atrWowFlutterPct: 18,
  atrScrapePct: 20,
  atrCrosstalkPct: 25,
  atrNoiseReductionDb: -24,
  atrHumMode: 0,
  atrTransportState: 1, // PLAY
  mix: 1,
};

export const ATR102_OS_LATENCY_4X = 33;
export const ATR102_OS_LATENCY_2X = 25;
