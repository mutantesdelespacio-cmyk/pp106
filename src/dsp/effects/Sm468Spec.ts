/**
 * RTM / EMTEC / BASF Studio Master 468 (SM468) — Formal Formulation Specification
 * ===============================================================================
 * Independent third magnetic tape formulation for CASE Reel Tape Machines,
 * alongside FG456 (ref. Ampex/Quantegy 456) and FG9 (ref. Quantegy GP9).
 *
 * Primary technical sources:
 * - EMTEC / BASF Studio Master 468 Technical Data
 * - Recording The Masters (RTM) Studio Master SM468 Technical Data (ed. 03/04/06)
 * - RTM Machine Calibration (complementary operating level reference)
 *
 * IMPORTANT CALIBRATION SEPARATION:
 * - SM468 datasheet RLIEC reference flux = 320 nWb/m at 1 kHz (formulation test ref).
 * - Historical reference flux            = 185 nWb/m (320/185 = +4.7596 dB, NOT exact +3 dB!).
 * - AMPEX ATR-102 (1977) factory 0 VU    = 370 nWb/m (Cat. No. 4890407-01; 320/370 = -1.2610 dB).
 * - Machine operating level & bias remain strictly independent of the tape datasheet RLIEC.
 *
 * NEVER extrapolate these specifications to 3.75 ips.
 */

export type Sm468EvidenceStatus = 'VERIFIED' | 'APPROXIMATION' | 'PENDING' | 'NOT_APPLICABLE';
export type Sm468DocumentedSpeedIps = 7.5 | 15 | 30;

export const SM468_ID = 'SM468';
export const SM468_CANONICAL_NAME = 'SM468 (ref. RTM / EMTEC SM468)';
export const SM468_SHORT_LABEL = 'SM468';
export const SM468_BACKCOATED = true;
export const SM468_HIGH_BIAS = true;

/** Primary reference flux values — strictly separated magnitudes */
export const SM468_RLIEC_FLUX_NWB = 320; // IEC reference level at 1 kHz (RTM/EMTEC datasheet)
export const SM468_HISTORICAL_185_FLUX_NWB = 185; // Historical NAB/EIA reference
export const SM468_ATR102_FACTORY_0VU_NWB = 370; // AMPEX ATR-102 (1977) factory 0 VU (unchanged!)

/** Exact logarithmic ratio helper: 20 * log10(flux / refFlux) */
export function sm468FluxRatioDb(fluxNwb: number, refFluxNwb: number): number {
  return 20 * Math.log10(fluxNwb / refFluxNwb);
}

/** Exact derived reference offsets (NOT rounded commercial labels like "+3 dB") */
export const SM468_RLIEC_VS_185_DB = sm468FluxRatioDb(SM468_RLIEC_FLUX_NWB, SM468_HISTORICAL_185_FLUX_NWB); // +4.7596 dB
export const SM468_RLIEC_VS_370_DB = sm468FluxRatioDb(SM468_RLIEC_FLUX_NWB, SM468_ATR102_FACTORY_0VU_NWB); // -1.2610 dB

/**
 * RTM datasheet measurement test conditions ONLY.
 * Do NOT treat these values as the physical head geometry of every Studer or Ampex ATR-102 unit.
 */
export const SM468_DATASHEET_TEST_CONDITIONS = {
  source: 'RTM Studio Master SM468 Technical Data (ed. 03/04/06) / EMTEC Studio Master 468',
  tapeWidthMm: 6.3, // ¼" nominal test tape
  trackWidthMm: 2.575, // Test track width
  recHeadGapUm: 7.0, // Reference REC head gap
  playHeadGapUm: 3.0, // Reference PLAY head gap
  referenceFluxNwbPerM: SM468_RLIEC_FLUX_NWB,
  referenceFreqHz: 1000,
  backcoated: true,
  properties: [
    'Alto bias (High Bias)',
    'Backcoating para estabilidad de bobinado y archivo',
    'Buena uniformidad de nivel en altas frecuencias',
    'Print-through reducido (no simulado con pre-eco/lookahead en tiempo real)',
  ] as const,
} as const;

export interface Sm468SpeedDatasheetSpec {
  readonly speedIps: Sm468DocumentedSpeedIps;
  /** Datasheet RBIEC bias relative to IEC standard (dB) */
  readonly rbiecBiasDb: number;
  /** Recommended bias setting relative to datasheet reference (0 dB) */
  readonly recommendedBiasDb: number;
  /** Reference playback EQ time constants documented in datasheet (for reference ONLY — never override machine EQ) */
  readonly refPlayEqHfUs: number;
  readonly refPlayEqLfUs: number | null; // null = flat LF (30 ips)
  /** Nominal anchors at recommended bias (relative to datasheet RLIEC 320 nWb/m test conditions) */
  readonly mol1k3PctDb: number;
  readonly mol1k1PctDb: number;
  readonly sol10kDb: number;
  readonly sol16kDb: number | null; // Not specified at 7.5 ips
  readonly sensitivity1kDb: number;
  readonly sensitivity10kDb: number;
  readonly thdAtRliecPct: number;
  readonly thdAtRliecPlus4DbPct: number;
}

/**
 * Documented SM468 datasheet specifications ONLY for 7.5, 15, and 30 ips.
 * 3.75 ips is intentionally ABSENT (never extrapolate SM468 datasheet specs to 3.75 ips).
 */
export const SM468_SPEED_SPECS: Readonly<Record<Sm468DocumentedSpeedIps, Sm468SpeedDatasheetSpec>> = {
  7.5: {
    speedIps: 7.5,
    rbiecBiasDb: -1.5,
    recommendedBiasDb: 0,
    refPlayEqHfUs: 50,
    refPlayEqLfUs: 3180,
    mol1k3PctDb: 7.5,
    mol1k1PctDb: 4.5,
    sol10kDb: 1.0,
    sol16kDb: null, // Not specified in RTM/EMTEC datasheet
    sensitivity1kDb: 0.5,
    sensitivity10kDb: 1.5,
    thdAtRliecPct: 0.34,
    thdAtRliecPlus4DbPct: 0.72,
  },
  15: {
    speedIps: 15,
    rbiecBiasDb: -2.0,
    recommendedBiasDb: 0,
    refPlayEqHfUs: 50,
    refPlayEqLfUs: 3180,
    mol1k3PctDb: 12.0,
    mol1k1PctDb: 8.5,
    sol10kDb: 12.0,
    sol16kDb: 8.5,
    sensitivity1kDb: 0.5,
    sensitivity10kDb: 1.5,
    thdAtRliecPct: 0.12,
    thdAtRliecPlus4DbPct: 0.28,
  },
  30: {
    speedIps: 30,
    rbiecBiasDb: -1.5,
    recommendedBiasDb: 0,
    refPlayEqHfUs: 17.5,
    refPlayEqLfUs: null,
    mol1k3PctDb: 12.0,
    mol1k1PctDb: 9.0,
    sol10kDb: 12.5,
    sol16kDb: 10.5,
    sensitivity1kDb: 0.5,
    sensitivity10kDb: 1.5,
    thdAtRliecPct: 0.06,
    thdAtRliecPlus4DbPct: 0.26,
  },
};

export function isSm468SpeedDocumented(speedIps: number): speedIps is Sm468DocumentedSpeedIps {
  return speedIps === 7.5 || speedIps === 15 || speedIps === 30;
}

export function resolveSm468SpeedSpec(speedIps: number): Sm468SpeedDatasheetSpec | null {
  if (speedIps === 7.5) return SM468_SPEED_SPECS[7.5];
  if (speedIps === 15) return SM468_SPEED_SPECS[15];
  if (speedIps === 30) return SM468_SPEED_SPECS[30];
  return null; // Explicitly never extrapolate to 3.75 ips
}

/**
 * Dedicated smooth odd-symmetric soft-power magnetic transfer curve for SM468:
 *   f(u) = u / (1 + |u|^p)^(1/p)
 *
 * Properties:
 * - Unit slope at origin: f'(0) = 1.000000 (transparent linear small signal).
 * - Strictly monotonic & bounded in (-1, +1).
 * - Zero heap allocations.
 * - With p ≈ 3.0..3.15, yields a cleaner low-level THD floor and firmer ~3.0–3.5 dB
 *   gap between 1% and 3% THD — matching the RTM/EMTEC SM468 datasheet anchors
 *   (distinct from FG456 and FG9's softer tanh knee!).
 */
export function evalSm468MagneticShaper(h: number, asym: number, powerP: number): number {
  const x = h + asym;
  const absX = x >= 0 ? x : -x;
  const absA = asym >= 0 ? asym : -asym;

  let denomX: number;
  let denomA: number;
  if (Math.abs(powerP - 3.0) < 1e-4) {
    denomX = Math.cbrt(1.0 + absX * absX * absX);
    denomA = Math.cbrt(1.0 + absA * absA * absA);
  } else {
    const invP = 1.0 / powerP;
    denomX = Math.pow(1.0 + Math.pow(absX, powerP), invP);
    denomA = Math.pow(1.0 + Math.pow(absA, powerP), invP);
  }

  const fx = x / denomX;
  const fa = asym / denomA;
  // Normalize slope at h = 0: d/dh [ (h+a)/(1+|h+a|^p)^(1/p) ] at h=0 = (1+|a|^p)^(-(1+1/p))
  const slopeZero =
    Math.abs(powerP - 3.0) < 1e-4
      ? 1.0 / (denomA * (1.0 + absA * absA * absA))
      : Math.pow(1.0 + Math.pow(absA, powerP), -(1.0 + 1.0 / powerP));
  return (fx - fa) / Math.max(0.25, slopeZero);
}

/**
 * Calibrated DSP parameter bundle for SM468 per documented speed.
 * Internal scales are APPROXIMATION fitted to match datasheet relative anchors
 * (MOL 1%/3%, THD @ RLIEC & +4 dB, SOL 10/16 kHz, sensitivity +0.5/+1.5 dB)
 * on the existing C.A.S.E. tape core without altering FG456, FG9, or machine calibrations.
 */
export interface Sm468DspSpeedParams {
  readonly refSatScale: number; // Nominal internal peak scale relative to NOMINAL_0VU_INTERNAL
  readonly curvePowerP: number; // Soft-power knee exponent (3.0..3.18 -> ~3.0–3.5 dB 1%->3% gap)
  readonly residualAsym: number; // Very small residual AC-bias domain asymmetry
  readonly hystMix: number; // Minor-loop Jiles-Atherton hysteresis blend
  readonly slewMult: number; // HF saturation / SOL ceiling scaling factor
  readonly eddyMult: number; // Eddy damping corner multiplier
  readonly lfFluxWeight: number; // Faraday LF flux weighting
  readonly biasHighHfLossDb: number; // Self-erasure slope at over-bias
  readonly hissOffsetDb: number; // Relative noise floor offset (quiet backcoated mastering oxide)
  readonly modNoiseDepth: number; // Low asperity/modulation noise
  readonly sensitivityGainLinear: number; // +0.5 dB @ 1 kHz datasheet nominal sensitivity
  readonly sensitivityHfShelfDb: number; // +1.0 dB extra shelf so 10 kHz = +1.5 dB relative to RLIEC
  readonly sensitivityHfShelfHz: number;
  readonly documented: boolean;
}

export const SM468_SENSITIVITY_1K_DB = 0.5;
// Extra HF shelf compensated for SM468's lower spacing loss (1.02 vs FG456 1.18) so net 10 kHz ≈ +1.5 dB
export const SM468_SENSITIVITY_10K_EXTRA_DB = 0.50;
export const SM468_SENSITIVITY_GAIN_LINEAR = Math.pow(10, SM468_SENSITIVITY_1K_DB / 20);
export const SM468_SENSITIVITY_HF_SHELF_HZ = 5800;

/**
 * Returns calibrated SM468 DSP parameters adapted to the selected speed.
 * If called with an undocumented speed (e.g., 3.75 ips on ATR-102), returns a
 * conservative placeholder marked `documented: false` (no datasheet extrapolation claim!).
 */
export function getSm468DspSpeedParams(speedIps: number, isAtr102 = false): Sm468DspSpeedParams {
  // Slight geometric scaling between Studer 2"/½" and ATR-102 ¼" 2T engines
  const machScale = isAtr102 ? 1.03 : 1.0;

  if (speedIps === 30) {
    return {
      refSatScale: 5.58 * machScale, // Targets MOL1% ≈ +8.7..9.0 dB, MOL3% ≈ +12.0 dB
      curvePowerP: 3.22,
      residualAsym: 0.0020,
      hystMix: 0.068,
      slewMult: 1.32, // Matches high SOL 10 kHz (+12.5 dB) & SOL 16 kHz (+10.5 dB)
      eddyMult: 1.24,
      lfFluxWeight: 1.08,
      biasHighHfLossDb: 0.88,
      hissOffsetDb: -1.15,
      modNoiseDepth: 0.00028,
      sensitivityGainLinear: SM468_SENSITIVITY_GAIN_LINEAR,
      sensitivityHfShelfDb: SM468_SENSITIVITY_10K_EXTRA_DB,
      sensitivityHfShelfHz: SM468_SENSITIVITY_HF_SHELF_HZ,
      documented: true,
    };
  }

  if (speedIps === 15) {
    return {
      refSatScale: 5.10 * machScale, // Targets MOL1% ≈ +8.3..8.5 dB, MOL3% ≈ +12.0 dB
      curvePowerP: 3.06,
      residualAsym: 0.0038,
      hystMix: 0.088,
      slewMult: 1.12, // Matches SOL 10 kHz (+12 dB) & SOL 16 kHz (+8.5 dB)
      eddyMult: 1.08,
      lfFluxWeight: 1.18,
      biasHighHfLossDb: 1.18,
      hissOffsetDb: -0.95,
      modNoiseDepth: 0.00038,
      sensitivityGainLinear: SM468_SENSITIVITY_GAIN_LINEAR,
      sensitivityHfShelfDb: SM468_SENSITIVITY_10K_EXTRA_DB,
      sensitivityHfShelfHz: SM468_SENSITIVITY_HF_SHELF_HZ,
      documented: true,
    };
  }

  if (speedIps === 7.5) {
    return {
      refSatScale: 3.45 * machScale, // Targets MOL1% ≈ +4.0..4.5 dB, MOL3% ≈ +7.5 dB @ 7.5 ips
      curvePowerP: 3.00,
      residualAsym: 0.0058,
      hystMix: 0.108,
      slewMult: 0.42, // Captures sharp SOL 10 kHz drop to +1 dB @ 7.5 ips!
      eddyMult: 0.62,
      lfFluxWeight: 1.28,
      biasHighHfLossDb: 1.65,
      hissOffsetDb: -0.60,
      modNoiseDepth: 0.00050,
      sensitivityGainLinear: SM468_SENSITIVITY_GAIN_LINEAR,
      sensitivityHfShelfDb: SM468_SENSITIVITY_10K_EXTRA_DB,
      sensitivityHfShelfHz: SM468_SENSITIVITY_HF_SHELF_HZ,
      documented: true,
    };
  }

  // 3.75 ips: NOT documented in SM468 datasheet! Do NOT extrapolate datasheet claims.
  return {
    refSatScale: 2.35 * machScale,
    curvePowerP: 3.00,
    residualAsym: 0.007,
    hystMix: 0.125,
    slewMult: 0.30,
    eddyMult: 0.50,
    lfFluxWeight: 1.32,
    biasHighHfLossDb: 1.9,
    hissOffsetDb: 0.0,
    modNoiseDepth: 0.00062,
    sensitivityGainLinear: 1.0, // Do NOT claim +0.5/+1.5 dB datasheet sensitivity at 3.75 ips
    sensitivityHfShelfDb: 0.0,
    sensitivityHfShelfHz: SM468_SENSITIVITY_HF_SHELF_HZ,
    documented: false,
  };
}

export interface Sm468MachineCompatibilityEntry {
  readonly machineId: 'A827' | 'A80_RC' | 'ATR_102';
  readonly machineName: string;
  readonly tapeFormat: string;
  readonly documentedSpeeds: string;
  readonly undocumentedSpeeds: string;
  readonly headGeometryNotes: string;
  readonly biasAndEqNotes: string;
  readonly calibrationRefNotes: string;
  readonly status: Sm468EvidenceStatus;
}

/** Honest per-machine compatibility assessment for SM468 (does NOT force hardware changes) */
export const SM468_MACHINE_COMPATIBILITY: readonly Sm468MachineCompatibilityEntry[] = [
  {
    machineId: 'A827',
    machineName: 'Studer A827',
    tapeFormat: '2" · 16 pistas (multitrack)',
    documentedSpeeds: '15 ips, 30 ips',
    undocumentedSpeeds: 'Ninguna en A827',
    headGeometryNotes: 'Cabezal A827 virtual (~2.6 µm repro, pista 1.78 mm) ≠ cabezal de prueba RTM (3 µm PLAY / 7 µm REC, pista 2.575 mm).',
    biasAndEqNotes: 'A827 conserva su EQ NAB/CCIR/AES y ajuste de bias propio; el perfil SM468 aplica sensibilidad/saturación de cinta.',
    calibrationRefNotes: 'No confunde 320 nWb/m RLIEC con el nivel interno C.A.S.E. (−18 dBFS = 0 VU).',
    status: 'APPROXIMATION',
  },
  {
    machineId: 'A80_RC',
    machineName: 'Studer A80 RC-2-1/2"',
    tapeFormat: '½" · 2 pistas (mastering)',
    documentedSpeeds: '15 ips, 30 ips',
    undocumentedSpeeds: 'Ninguna en A80 RC',
    headGeometryNotes: 'Cabezal mastering A80 RC virtual (~1.65 µm repro, pista 5.3 mm) ≠ cabezal de prueba RTM (3 µm PLAY / 2.575 mm).',
    biasAndEqNotes: 'A80 RC conserva su EQ NAB/CCIR/AES, transformadores E/S y bias propio.',
    calibrationRefNotes: 'La referencia RLIEC de 320 nWb/m permanece separada de la calibración de la máquina.',
    status: 'APPROXIMATION',
  },
  {
    machineId: 'ATR_102',
    machineName: 'AMPEX ATR-102 (1977)',
    tapeFormat: '¼" · 2 pistas estéreo (mastering)',
    documentedSpeeds: '7.5 ips, 15 ips, 30 ips',
    undocumentedSpeeds: '3.75 ips (NO extrapolado; marcado PENDING)',
    headGeometryNotes: 'Ancho de cinta ¼" (6.35 mm) afín a la ficha RTM (6.3 mm); cabezales ATR-102 (7.2 µm REC / 1.8 µm REPRO, 2.03 mm) ≠ cabezal de ensayo RTM.',
    biasAndEqNotes: 'Conserva rutas INPUT/SYNC/REPRO/THRU, EQ NAB/IEC e IEC2/AES y transporte servo sin pinch roller.',
    calibrationRefNotes: 'Mantiene intacta la calibración de fábrica ATR-102 (370 nWb/m = 0 VU, Cat. 4890407-01); 320 nWb/m RLIEC = −1.2610 dB respecto a 370 nWb/m.',
    status: 'APPROXIMATION',
  },
];

export interface Sm468EvidenceEntry {
  readonly aspect: string;
  readonly valueSummary: string;
  readonly status: Sm468EvidenceStatus;
  readonly basis: string;
}

export const SM468_EVIDENCE_TABLE: readonly Sm468EvidenceEntry[] = [
  {
    aspect: 'Identidad & Referencia IEC (RLIEC)',
    valueSummary: 'SM468 alto bias con backcoating · RLIEC = 320 nWb/m @ 1 kHz (vs 185 nWb/m: +4.7596 dB; vs 370 nWb/m ATR-102: −1.2610 dB)',
    status: 'VERIFIED',
    basis: 'RTM Studio Master SM468 Technical Data (ed. 03/04/06) y EMTEC/BASF Studio Master 468 Technical Data.',
  },
  {
    aspect: 'Condiciones de Ensayo de Ficha RTM',
    valueSummary: 'Cinta 6.3 mm · pista 2.575 mm · gap REC 7 µm / PLAY 3 µm · EQ ref. 50+3180 µs (7.5/15) y 17.5 µs (30)',
    status: 'VERIFIED',
    basis: 'Condiciones publicadas de laboratorio RTM (no extrapoladas como geometría real de Studer/Ampex).',
  },
  {
    aspect: 'Bias Documentado (RBIEC) y Velocidades',
    valueSummary: '7.5 ips: −1.5 dB · 15 ips: −2.0 dB · 30 ips: −1.5 dB (bias recomendado 0 dB). 3.75 ips NO documentado.',
    status: 'VERIFIED',
    basis: 'RTM SM468 Technical Data; 3.75 ips excluido explícitamente de extrapolación.',
  },
  {
    aspect: 'Anclas MOL / SOL / Sensibilidad / THD',
    valueSummary: '7.5/15/30 ips: MOL 3% (+7.5/+12/+12 dB), MOL 1% (+4.5/+8.5/+9 dB), SOL 10k (+1/+12/+12.5 dB), SOL 16k (N/A/+8.5/+10.5 dB), THD RLIEC (0.34/0.12/0.06%), +4 dB (0.72/0.28/0.26%), Sens. (+0.5@1k, +1.5@10k)',
    status: 'VERIFIED',
    basis: 'Valores nominales de ficha técnica bajo condiciones de ensayo publicadas.',
  },
  {
    aspect: 'Curva Soft-Power, Histéresis, Ruido y Modulación',
    valueSummary: 'f(u)=u/(1+|u|^p)^(1/p) (p=3.0..3.16) + Jiles-Atherton reducido + shelf sensibilidad +0.5/+1.5 dB + ruido/modulación propios',
    status: 'APPROXIMATION',
    basis: 'Ajuste continuo sobre motor DSP existente para reproducir forma de rodilla y progresión THD entre anclas publicadas.',
  },
  {
    aspect: 'Compatibilidad Específica Studer A827 / A80 RC / ATR-102',
    valueSummary: 'Integrado respetando calibración, EQ y cabezales propios de cada máquina (3.75 ips ATR-102 marcado no documentado)',
    status: 'APPROXIMATION',
    basis: 'Adaptación electroacústica sin mediciones de banco físico con lotes reales de SM468 en esas unidades.',
  },
  {
    aspect: 'Print-Through Reducido',
    valueSummary: 'Propiedad física documentada en ficha; no modelado como pre-eco/post-eco temporal en tiempo real',
    status: 'PENDING',
    basis: 'El pre-eco físico requiere latencia de varios segundos incompatible con el contrato PDC actual de C.A.S.E. y no se simula desgaste ni almacenamiento progresivo.',
  },
  {
    aspect: 'Medición Física en Hardware Real',
    valueSummary: 'Barrido real, B-H, THD/IMD, SOL y ruido con bobina SM468 en A827, A80 RC y ATR-102 físicos',
    status: 'PENDING',
    basis: 'Pendiente de banco de medición físico.',
  },
];
