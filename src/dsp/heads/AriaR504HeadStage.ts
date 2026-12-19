import { scaleExpAlphaFrom48k } from '../../audio/AudioStandard';
import { CalibratedParam, param } from '../../machines/Machine';
import { BiquadFilter } from '../filters/BiquadFilter';

export const ARIA_R504_HEAD_ID = 'aria-r504-head' as const;
export const ARIA_R504_EXCLUSIVE_MACHINE_ID = 'aria-r504' as const;

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    const props = Object.getOwnPropertyNames(value);
    for (let i = 0; i < props.length; i++) {
      const prop = (value as Record<string, unknown>)[props[i]];
      if (prop !== null && typeof prop === 'object') {
        deepFreeze(prop);
      }
    }
  }
  return value;
}

/**
 * Perfil técnico exclusivo e inmutable del conjunto de cabezales del
 * ARIA STUDIOTRACK IIII R504 (1984).
 *
 * Estado documental honesto:
 * - NO se localizó manual de servicio, esquema eléctrico, vista explotada, lista de
 *   partes, plano del bloque de cabezales ni documentación del OEM de transporte (inglés
 *   o japonés).
 * - El PDF `aria_studiotrack_iiii_504.pdf` (boombox.sk, 9 págs.) NO es un manual de
 *   fábrica de 1984: sus metadatos PDF acreditan una guía de usuario redactada en
 *   Microsoft Word el 22 de mayo de 2008 (`Author: Rick`).
 * - `Mix` (julio de 1984, worldradiohistory.com) devolvió HTTP 403 y no pudo auditarse
 *   en bytes directos; las citas de prensa de 1984 proceden exclusivamente de los
 *   artículos auditados de *One Two Testing* (abril, junio y enero de 1985).
 * - Por lo tanto, todo parámetro físico/magnético/eléctrico no verificado permanece
 *   estrictamente `null` con estado `'PENDING'`. No se copian valores de otros modelos.
 *
 * Separación arquitectónica estricta:
 * - Este módulo modela únicamente el cabezal (transferencia magnética/eléctrica y
 *   pérdidas causales Wallace / spacing / núcleo / azimut).
 * - Transporte (motor FG servo, 3¾ ips, ±10 % pitch), cinta (Compact Cassette CrO₂
 *   70 µs), electrónica (preamps, oscilador de bias/borrado) y Aria NR viven en sus
 *   respectivos módulos separados sin doble contabilización.
 */
export interface AriaR504HeadProfile {
  readonly headId: typeof ARIA_R504_HEAD_ID;
  readonly exclusiveToMachineId: typeof ARIA_R504_EXCLUSIVE_MACHINE_ID;
  readonly immutable: true;
  readonly reconstructionStatus: 'PARTIAL_DOCUMENTATION_NO_SERVICE_MANUAL';

  // --- Claves históricas de nivel superior (compatibilidad directa) ---
  readonly manufacturer: CalibratedParam<string>;
  readonly model: CalibratedParam<string>;
  readonly releaseYear: CalibratedParam<number>;
  readonly tapeFormat: CalibratedParam<string>;
  readonly channelCount: CalibratedParam<number>;
  readonly nominalSpeedIps: CalibratedParam<number>;
  readonly nominalSpeedMetersPerSec: CalibratedParam<number>;
  readonly eqMicroseconds: CalibratedParam<70>;
  readonly biasCategory: CalibratedParam<'high-bias-type-ii'>;
  // Estrictamente PENDING (null) — nunca fabricados
  readonly partNumber: CalibratedParam<string | null>;
  readonly coreMaterial: CalibratedParam<string | null>;
  readonly eraseHeadMaterial: CalibratedParam<string | null>;
  readonly documentedGapLengthMeters: CalibratedParam<number | null>;
  readonly biasOscillatorFrequencyHz: CalibratedParam<number | null>;
  readonly originalBiasCurrentAmps: CalibratedParam<number | null>;
  readonly isolatedHeadLossCurve: CalibratedParam<string | null>;
  // Especificaciones verificadas a nivel sistema / aproximaciones DSP operativas
  readonly prototypeEffectiveGapMeters: CalibratedParam<number>;
  readonly recordCoreLossCornerHz: CalibratedParam<number>;
  readonly playbackCoreLossCornerHz: CalibratedParam<number>;
  readonly eraseResidualDb: CalibratedParam<number>;
  readonly crosstalkAttenuationDb: CalibratedParam<number>;
  readonly headBumpFreqHz: CalibratedParam<number>;
  readonly headBumpGainDb: CalibratedParam<number>;
  readonly headBumpQ: CalibratedParam<number>;
  readonly nominalAzimuthLossDb: CalibratedParam<number>;
  readonly azimuthSensitivityScale: CalibratedParam<number>;

  // --- Secciones estructuradas de investigación e ingeniería ---
  readonly identification: {
    readonly canonicalName: CalibratedParam<string>;
    readonly alternativeNames: readonly string[];
    readonly manufacturerFullName: CalibratedParam<string>;
    readonly originCountry: CalibratedParam<string>;
    readonly releaseYear: CalibratedParam<number>;
    readonly hardwareRevisions: CalibratedParam<string | null>;
    readonly regionalMarketVariants: CalibratedParam<string | null>;
    readonly mainsVoltageLabel: CalibratedParam<string>;
    readonly powerConsumptionWatts: CalibratedParam<number>;
    readonly weightKg: CalibratedParam<number>;
    readonly ukRetailPriceHistory: readonly string[];
    readonly headManufacturerOem: CalibratedParam<string | null>;
    readonly headPartNumber: CalibratedParam<string | null>;
    readonly headAlternatePartNumber: CalibratedParam<string | null>;
    readonly transportManufacturerOem: CalibratedParam<string | null>;
  };

  readonly documentationStatus: {
    readonly serviceManualLocated: false;
    readonly schematicLocated: false;
    readonly partsListLocated: false;
    readonly explodedViewLocated: false;
    readonly headAssemblyDrawingLocated: false;
    readonly transportOemDocsLocated: false;
    readonly japaneseDocsLocated: false;
    readonly ownerPdfProvenanceNote: string;
    readonly externalSourceAccessLimitations: readonly string[];
    readonly faceplateStickerVerbatim: readonly string[];
    readonly photoEvidenceCaveat: string;
  };

  readonly physicalConfiguration: {
    readonly architectureType: CalibratedParam<string | null>;
    readonly classLevelReferenceNote: string;
    readonly recordAndPlaybackCombined: CalibratedParam<boolean | null>;
    readonly dedicatedEraseHeadPresent: CalibratedParam<boolean>;
    readonly magneticAssemblyCount: CalibratedParam<number | null>;
    readonly gapCountPerHead: CalibratedParam<number | null>;
    readonly windingCount: CalibratedParam<number | null>;
    readonly eraseToRecGapMeters: CalibratedParam<number>;
    readonly trackToChannelMapping: CalibratedParam<string>;
    readonly headOrientationRelativeToTape: CalibratedParam<string | null>;
  };

  readonly geometry: {
    readonly totalHeadWidthMm: CalibratedParam<number | null>;
    readonly magneticSectionWidthMm: CalibratedParam<number | null>;
    readonly trackWidthMm: CalibratedParam<number | null>;
    readonly guardBandWidthMm: CalibratedParam<number | null>;
    readonly documentedGapLengthMeters: CalibratedParam<number | null>;
    readonly prototypeEffectiveGapMeters: CalibratedParam<number>;
    readonly gapDepthMeters: CalibratedParam<number | null>;
    readonly poleDimensionsMm: CalibratedParam<string | null>;
    readonly faceContactRadiusMm: CalibratedParam<number | null>;
    readonly wrapAngleDegrees: CalibratedParam<number | null>;
    readonly eraseGapLengthMeters: CalibratedParam<number | null>;
    readonly containerFormatCaveat: string;
  };

  readonly materials: {
    readonly recordPlaybackCoreMaterial: CalibratedParam<string | null>;
    readonly eraseCoreMaterial: CalibratedParam<string | null>;
    readonly alloyOrFerriteGrade: CalibratedParam<string | null>;
    readonly laminationThicknessMm: CalibratedParam<number | null>;
    readonly surfaceCoating: CalibratedParam<string | null>;
    readonly wearResistanceRating: CalibratedParam<string | null>;
    readonly magneticShieldingMaterial: CalibratedParam<string | null>;
  };

  readonly magneticParameters: {
    readonly saturationFluxDensityTesla: CalibratedParam<number | null>;
    readonly coercivityAmpsPerMeter: CalibratedParam<number | null>;
    readonly initialPermeability: CalibratedParam<number | null>;
    readonly effectivePermeability: CalibratedParam<number | null>;
    readonly residualFluxWebers: CalibratedParam<number | null>;
    readonly bhCurveMeasured: CalibratedParam<string | null>;
  };

  readonly electricalParameters: {
    readonly recordDcResistanceOhms: CalibratedParam<number | null>;
    readonly playbackDcResistanceOhms: CalibratedParam<number | null>;
    readonly eraseDcResistanceOhms: CalibratedParam<number | null>;
    readonly recordInductanceMh: CalibratedParam<number | null>;
    readonly playbackInductanceMh: CalibratedParam<number | null>;
    readonly eraseInductanceMh: CalibratedParam<number | null>;
    readonly impedanceOhmsAt1kHz: CalibratedParam<number | null>;
    readonly parasiticCapacitancePf: CalibratedParam<number | null>;
    readonly selfResonanceHz: CalibratedParam<number | null>;
    readonly turnsCount: CalibratedParam<number | null>;
  };

  readonly recordHead: {
    readonly placementInTapeChain: 'post-tape';
    readonly nominalRecordCurrentMa: CalibratedParam<number | null>;
    readonly coreLossCornerHz: CalibratedParam<number>;
    readonly zeroDbUnityAt1kHz: true;
    readonly note: string;
  };

  readonly playbackHead: {
    readonly nominalOutputVoltageMv: CalibratedParam<number | null>;
    readonly sensitivityDbv: CalibratedParam<number | null>;
    readonly coreLossCornerHz: CalibratedParam<number>;
    readonly headBumpFreqHz: CalibratedParam<number>;
    readonly headBumpGainDb: CalibratedParam<number>;
    readonly headBumpQ: CalibratedParam<number>;
    readonly nominalWallaceNullHzAt375Ips: number;
    readonly isolatedHeadBumpDocumented: CalibratedParam<string | null>;
  };

  readonly eraseHead: {
    readonly material: CalibratedParam<string | null>;
    readonly eraseCurrentMa: CalibratedParam<number | null>;
    readonly documentedEraseRatioDb: CalibratedParam<number | null>;
    readonly operationalEraseResidualDb: CalibratedParam<number>;
    readonly note: string;
  };

  readonly biasAndEraseOscillator: {
    readonly belongsToComponent: 'electronics';
    readonly oscillatorTopology: CalibratedParam<string | null>;
    readonly oscillatorFrequencyHz: CalibratedParam<number | null>;
    readonly biasCurrentMa: CalibratedParam<number | null>;
    readonly eraseCurrentMa: CalibratedParam<number | null>;
    readonly waveformType: CalibratedParam<string | null>;
    readonly modelingStrategy: 'implicit-linearization';
  };

  readonly alignment: {
    readonly azimuthFactoryToleranceArcmin: CalibratedParam<number | null>;
    readonly azimuthProcedure: CalibratedParam<string | null>;
    readonly zenithTolerance: CalibratedParam<string | null>;
    readonly headHeightMm: CalibratedParam<number | null>;
    readonly tapeTensionGrams: CalibratedParam<number | null>;
    readonly contactPressureGrams: CalibratedParam<number | null>;
    readonly nominalAzimuthLossDb: CalibratedParam<number>;
    readonly azimuthSensitivityScale: CalibratedParam<number>;
  };

  readonly transportRelation: {
    readonly belongsToComponent: 'transport';
    readonly nominalSpeedIps: CalibratedParam<number>;
    readonly nominalSpeedCmPerSec: CalibratedParam<number>;
    readonly nominalSpeedMetersPerSec: CalibratedParam<number>;
    readonly pitchRangeFraction: CalibratedParam<number>;
    readonly driveArchitecture: CalibratedParam<string>;
    readonly wowFlutterPublishedPercent: CalibratedParam<number | null>;
    readonly mechanicalObservations: readonly string[];
  };

  readonly tapeFormatAndInteraction: {
    readonly mediumFamily: 'compact-cassette';
    readonly tapeWidthMm: CalibratedParam<number>;
    readonly trackCount: CalibratedParam<number>;
    readonly unidirectional: true;
    readonly recommendedLengths: readonly ['C-60', 'C-90'];
    readonly discouragedLengths: readonly ['C-120'];
    readonly formulationCategory: CalibratedParam<'high-bias-type-ii'>;
    readonly eqMicroseconds: CalibratedParam<70>;
    readonly primaryReferenceProfileId: 'tdk-sa';
    readonly formulationNote: string;
  };

  readonly frequencyResponse: {
    readonly systemLowHz: CalibratedParam<number>;
    readonly systemHighHz: CalibratedParam<number>;
    readonly systemToleranceDb: CalibratedParam<string | null>;
    readonly systemReferenceLevel: CalibratedParam<string | null>;
    readonly isolatedHeadResponseCurve: CalibratedParam<string | null>;
    readonly isolatedHeadPhaseCurve: CalibratedParam<string | null>;
    readonly note: string;
  };

  readonly crosstalk: {
    readonly systemSeparationDb: CalibratedParam<number>;
    readonly attenuationDbPositive: CalibratedParam<number>;
    readonly testFrequencyHz: CalibratedParam<number | null>;
    readonly adjacentCrosstalkLinear: CalibratedParam<number>;
    readonly note: string;
  };

  readonly distortionAndNoise: {
    readonly systemSnrWithAriaNrDb: CalibratedParam<number>;
    readonly systemSnrWeighting: CalibratedParam<string | null>;
    readonly systemThdPercent: CalibratedParam<number | null>;
    readonly classThdContextNote: string;
    readonly isolatedHeadNoiseFloorDb: CalibratedParam<number | null>;
    readonly barkhausenNoiseCharacterized: CalibratedParam<string | null>;
  };

  readonly losses: {
    readonly wallaceGapLossModel: 'causal-minimum-phase-sinc-fit';
    readonly spacingLossSupported: true;
    readonly coreEddyLossModel: 'first-order-causal-pole-zero';
    readonly azimuthLossModel: 'dynamic-highshelf-tilt';
    readonly zeroHeapAllocation: true;
  };

  readonly ariaNrRelation: {
    readonly belongsToComponent: 'electronics-nr';
    readonly embeddedInHeadStage: false;
    readonly doubleProcessingGuard: true;
    readonly systemName: 'Aria NR';
    readonly verifiedPrinciple: string;
    readonly historicalSourceConflictNote: string;
    readonly bouncePanDiscrepancyNote: string;
  };
}

const NOMINAL_SPEED_M_PER_SEC = 0.09525; // 3¾ ips = 9.525 cm/s (VERIFIED)
const PROTOTYPE_GAP_METERS = 1.5e-6; // APPROXIMATION (f_null = 63,500 Hz @ 3¾ ips)
const NOMINAL_WALLACE_NULL_HZ = NOMINAL_SPEED_M_PER_SEC / PROTOTYPE_GAP_METERS;
const VERIFIED_SYSTEM_CROSSTALK_DB = 50; // -50 dB system-level (Fourplay, OTT Jun 1984)
const SYSTEM_CROSSTALK_LINEAR = Math.pow(10, -VERIFIED_SYSTEM_CROSSTALK_DB / 20); // ~0.00316227766

export const ARIA_R504_HEAD_PROFILE: AriaR504HeadProfile = deepFreeze<AriaR504HeadProfile>({
  headId: ARIA_R504_HEAD_ID,
  exclusiveToMachineId: ARIA_R504_EXCLUSIVE_MACHINE_ID,
  immutable: true,
  reconstructionStatus: 'PARTIAL_DOCUMENTATION_NO_SERVICE_MANUAL',

  // Claves históricas de nivel superior
  manufacturer: param('Aria', 'VERIFIED', 'Aria (Arai & Co., Nagoya, Japón) — placa frontal R504 y One Two Testing (abril/junio 1984)'),
  model: param('Studiotrack IIII R504', 'VERIFIED', 'Placa frontal `ARIA STUDIOTRACK IIII R504`; variantes de prensa `Aria R504` (OTT abr. 1984/ene. 1985) y `Studiotrack III` (Fourplay jun. 1984)'),
  releaseYear: param(1984, 'VERIFIED', 'One Two Testing abril 1984 (pp. 80–81) y junio 1984'),
  tapeFormat: param('Compact Cassette 4-track unidirectional (3.81 mm)', 'VERIFIED', 'Etiqueta frontal de puerta de cassette R504 y One Two Testing (abril 1984)'),
  channelCount: param(4, 'VERIFIED', '4 pistas / 4 canales independientes de grabación y reproducción'),
  nominalSpeedIps: param(3.75, 'VERIFIED', 'Velocidad fija 3¾ ips (doble velocidad estándar de Compact Cassette)'),
  nominalSpeedMetersPerSec: param(NOMINAL_SPEED_M_PER_SEC, 'VERIFIED', '3¾ ips = 9,525 cm/s = 0,09525 m/s'),
  eqMicroseconds: param(70, 'VERIFIED', 'Ecualización de cinta High Bias / CrO₂ (70 µs) — etiqueta frontal y One Two Testing (abril 1984)'),
  biasCategory: param('high-bias-type-ii', 'VERIFIED', 'Formulación High Bias / CrO₂ (Type II)'),

  // Parámetros estrictamente PENDING (sin manual de servicio ni plano de cabezal)
  partNumber: param<string | null>(null, 'PENDING', 'Número de pieza OEM del cabezal R504 no documentado en fuentes públicas'),
  coreMaterial: param<string | null>(null, 'PENDING', 'Material del núcleo R/P del R504 pendiente de manual de servicio o inspección física'),
  eraseHeadMaterial: param<string | null>(null, 'PENDING', 'Material del cabezal de borrado del R504 pendiente de manual de servicio'),
  documentedGapLengthMeters: param<number | null>(null, 'PENDING', 'Ancho físico del entrehierro no publicado para el R504'),
  biasOscillatorFrequencyHz: param<number | null>(null, 'PENDING', 'Frecuencia del oscilador de bias del R504 no documentada'),
  originalBiasCurrentAmps: param<number | null>(null, 'PENDING', 'Corriente original de bias del R504 pendiente de manual de servicio'),
  isolatedHeadLossCurve: param<string | null>(null, 'PENDING', 'Curva aislada de pérdidas del cabezal pendiente de medición en banco'),

  // Especificación verificada a nivel sistema y aproximaciones DSP operativas
  prototypeEffectiveGapMeters: param(
    PROTOTYPE_GAP_METERS,
    'APPROXIMATION',
    'Entrehierro efectivo operativo para modelo Wallace causal a 3¾ ips (f_null ≈ 63,5 kHz; NO es medición de fábrica)'
  ),
  recordCoreLossCornerHz: param(
    18500,
    'APPROXIMATION',
    'Esquina causal conservadora de primer orden por pérdidas de núcleo en grabación (sin inductancia verificada)'
  ),
  playbackCoreLossCornerHz: param(
    20500,
    'APPROXIMATION',
    'Esquina causal conservadora de primer orden por pérdidas de núcleo en reproducción (sin inductancia verificada)'
  ),
  eraseResidualDb: param(
    -68,
    'APPROXIMATION',
    'Atenuación residual operativa de borrado (el erase ratio de fábrica del R504 no está publicado)'
  ),
  crosstalkAttenuationDb: param(
    VERIFIED_SYSTEM_CROSSTALK_DB,
    'VERIFIED',
    'Fourplay, One Two Testing (junio 1984): separación a nivel de sistema -50 dB ("and the rest at -50dB"); frecuencia de prueba no especificada'
  ),
  headBumpFreqHz: param(
    58,
    'APPROXIMATION',
    'Frecuencia de referencia estructural neutra para filtro LF opcional (desactivado por defecto con ganancia 0 dB)'
  ),
  headBumpGainDb: param(
    0,
    'APPROXIMATION',
    'Ganancia neutra 0 dB: no se impone head bump artificial mientras no exista medición aislada del cabezal'
  ),
  headBumpQ: param(
    1.2,
    'APPROXIMATION',
    'Factor Q estructural neutro (sin efecto mientras headBumpGainDb === 0)'
  ),
  nominalAzimuthLossDb: param(
    0,
    'APPROXIMATION',
    'Pérdida nominal de azimut 0 dB (alineación ideal de referencia; sin tolerancia de fábrica publicada)'
  ),
  azimuthSensitivityScale: param(
    1.0,
    'APPROXIMATION',
    'Escala lineal neutra para modulación dinámica de azimut proveniente de PhysicalTapeHeadCoupler'
  ),

  identification: {
    canonicalName: param('ARIA STUDIOTRACK IIII R504', 'VERIFIED', 'Fotografía de placa frontal /public/assets/aistudio/ARIA_STUDIORACK_IIII_bae90ec8.webp (cuatro barras verticales IIII)'),
    alternativeNames: [
      'ARIA STUDIOTRACK IIII R504',
      'ARIA STUDIOTRACK III R504',
      'ARIA R504',
      'STUDIOTRACK 504',
    ],
    manufacturerFullName: param('Aria (Arai & Co., Nagoya, Japan)', 'VERIFIED', 'Fabricante histórico japonés Aria'),
    originCountry: param('Japan', 'VERIFIED', 'Fabricación japonesa documentada en la línea Aria Studiotrack'),
    releaseYear: param(1984, 'VERIFIED', 'One Two Testing abril 1984 (pp. 80–81)'),
    hardwareRevisions: param<string | null>(null, 'PENDING', 'Revisiones internas de PCB o chasis no documentadas públicamente'),
    regionalMarketVariants: param<string | null>(null, 'PENDING', 'Diferencias entre versiones exportadas (100/110/220/240 V) pendientes de manual de servicio'),
    mainsVoltageLabel: param('110V AC (guía 2008); unidad UK reseñada en One Two Testing', 'APPROXIMATION', 'Sin tabla de tensiones de fábrica verificada'),
    powerConsumptionWatts: param(20, 'VERIFIED', 'Fourplay, One Two Testing (junio 1984): 20 W (menor consumo de su clase)'),
    weightKg: param(7.5, 'VERIFIED', 'Fourplay, One Two Testing (junio 1984): 7,5 kg'),
    ukRetailPriceHistory: [
      '£475 (One Two Testing, abril 1984)',
      '£474 (Fourplay, One Two Testing, junio 1984)',
      '£543 (One Two Testing, enero 1985)',
    ],
    headManufacturerOem: param<string | null>(null, 'PENDING', 'Fabricante OEM del conjunto de cabezales no identificado en fuentes públicas'),
    headPartNumber: param<string | null>(null, 'PENDING', 'Referencia de repuesto del cabezal R504 no localizada'),
    headAlternatePartNumber: param<string | null>(null, 'PENDING', 'Números de parte alternativos no documentados'),
    transportManufacturerOem: param<string | null>(null, 'PENDING', 'Fabricante OEM del mecanismo de transporte no identificado (sin atribución especulativa)'),
  },

  documentationStatus: {
    serviceManualLocated: false,
    schematicLocated: false,
    partsListLocated: false,
    explodedViewLocated: false,
    headAssemblyDrawingLocated: false,
    transportOemDocsLocated: false,
    japaneseDocsLocated: false,
    ownerPdfProvenanceNote:
      'El PDF boombox.sk/files/PDF/aria_studiotrack_iiii_504.pdf (9 págs.) contiene metadatos internos Creator="Aria Studiotrack IIII 504 - Microsoft Word", Author="Rick", CreationDate="D:20080522171109", Producer="Acrobat PDFWriter 4.05 for Windows NT" y menciona MiniDisc/CD/ordenador en pág. 9: es una guía de propietario de 2008, NO un manual original de fábrica de 1984.',
    externalSourceAccessLimitations: [
      'manualslib.com/manual/1964966/Aria-Studiotrack-Iiii-R504.html devolvió HTTP 403; contenido cubierto por el PDF equivalente de boombox.sk.',
      'worldradiohistory.com/Archive-All-Audio/Mix-Magazine/80s/84/Mix-1984-07.pdf devolvió HTTP 403 (Cloudflare); no se auditaron bytes directos de Mix julio 1984.',
      'Búsquedas en archivos públicos en inglés y japonés no arrojaron manual de servicio, esquema, lista de piezas ni vista explotada.',
    ],
    faceplateStickerVerbatim: [
      '1. Tape speed 9.5 cm/s, 4-channel only. Tape recorded on this machine cannot be played by a normal deck and vice versa.',
      '2. C-120 cassette not recommended. For best results, use C-60 or C-90 chrome dioxide (CrO2) tape.',
    ],
    photoEvidenceCaveat:
      'La imagen local ARIA_STUDIORACK_IIII_bae90ec8.webp es frontal de baja resolución sin escala y no muestra el interior ni el bloque de cabezales; no se infiere ninguna dimensión física de ella.',
  },

  physicalConfiguration: {
    architectureType: param<string | null>(
      null,
      'PENDING',
      'Arquitectura exacta del cabezal R504 (combinado R/P vs separado) sin plano ni fotografía interna verificada'
    ),
    classLevelReferenceNote:
      'Fourplay (OTT jun. 1984) describe genéricamente la clase de 4 pistas con "headblock (holding erase and combined record/playback head assembly)", sin plano específico del R504.',
    recordAndPlaybackCombined: param<boolean | null>(
      null,
      'PENDING',
      'No confirmado con evidencia interna exclusiva del R504'
    ),
    dedicatedEraseHeadPresent: param(
      true,
      'VERIFIED',
      'Borrado funcional previo a escritura inherente a un grabador multipista de cassette 4 pistas'
    ),
    magneticAssemblyCount: param<number | null>(null, 'PENDING', 'Sin vista explotada del bloque'),
    gapCountPerHead: param<number | null>(null, 'PENDING', 'Sin plano técnico del cabezal'),
    windingCount: param<number | null>(null, 'PENDING', 'Sin esquema eléctrico ni hoja de datos del cabezal'),
    eraseToRecGapMeters: param(
      0.0085,
      'APPROXIMATION',
      'Separación longitudinal operativa aproximada (no medida en el bloque físico R504)'
    ),
    trackToChannelMapping: param(
      '4 pistas físicas unidireccionales mapeadas 1:1 a canales electrónicos 1–4',
      'VERIFIED',
      'Arquitectura operativa 4 pistas/4 canales del R504'
    ),
    headOrientationRelativeToTape: param<string | null>(null, 'PENDING', 'Sin dibujo de transporte'),
  },

  geometry: {
    totalHeadWidthMm: param<number | null>(null, 'PENDING', 'Sin plano mecánico'),
    magneticSectionWidthMm: param<number | null>(null, 'PENDING', 'Sin plano mecánico'),
    trackWidthMm: param<number | null>(null, 'PENDING', 'Ancho efectivo de pista específico del R504 no publicado'),
    guardBandWidthMm: param<number | null>(null, 'PENDING', 'Ancho de banda de guarda específico del R504 no publicado'),
    documentedGapLengthMeters: param<number | null>(null, 'PENDING', 'Entrehierro físico no publicado'),
    prototypeEffectiveGapMeters: param(
      PROTOTYPE_GAP_METERS,
      'APPROXIMATION',
      '1,5 µm operativo para modelado Wallace causal a 3¾ ips'
    ),
    gapDepthMeters: param<number | null>(null, 'PENDING', 'Profundidad de entrehierro no publicada'),
    poleDimensionsMm: param<string | null>(null, 'PENDING', 'Dimensiones polares no publicadas'),
    faceContactRadiusMm: param<number | null>(null, 'PENDING', 'Radio de contacto con cinta no publicado'),
    wrapAngleDegrees: param<number | null>(null, 'PENDING', 'Ángulo de abrazo de cinta no publicado'),
    eraseGapLengthMeters: param<number | null>(null, 'PENDING', 'Entrehierro de borrado no publicado'),
    containerFormatCaveat:
      'La referencia formatId="tascam-244-special-4-track" en AriaR504Config.ts identifica exclusivamente el contenedor Compact Cassette 3,81 mm de 4 pistas unidireccionales en C.A.S.E. y NO implica geometría ni cabezal compartido con TEAC 5600064600.',
  },

  materials: {
    recordPlaybackCoreMaterial: param<string | null>(null, 'PENDING', 'Material del núcleo R/P no verificado (ni permalloy, ferrite ni sendust confirmados)'),
    eraseCoreMaterial: param<string | null>(null, 'PENDING', 'Material del núcleo de borrado no verificado'),
    alloyOrFerriteGrade: param<string | null>(null, 'PENDING', 'Grado metalúrgico no documentado'),
    laminationThicknessMm: param<number | null>(null, 'PENDING', 'Espesor de laminaciones no documentado'),
    surfaceCoating: param<string | null>(null, 'PENDING', 'Recubrimiento superficial no documentado'),
    wearResistanceRating: param<string | null>(null, 'PENDING', 'Resistencia al desgaste no documentada'),
    magneticShieldingMaterial: param<string | null>(null, 'PENDING', 'Material de blindaje magnético no documentado'),
  },

  magneticParameters: {
    saturationFluxDensityTesla: param<number | null>(null, 'PENDING', 'B_sat no documentada'),
    coercivityAmpsPerMeter: param<number | null>(null, 'PENDING', 'H_c no documentada'),
    initialPermeability: param<number | null>(null, 'PENDING', 'Permeabilidad inicial no documentada'),
    effectivePermeability: param<number | null>(null, 'PENDING', 'Permeabilidad efectiva no documentada'),
    residualFluxWebers: param<number | null>(null, 'PENDING', 'Flujo residual no documentado'),
    bhCurveMeasured: param<string | null>(null, 'PENDING', 'Curva B-H del núcleo no disponible'),
  },

  electricalParameters: {
    recordDcResistanceOhms: param<number | null>(null, 'PENDING', 'R_dc de grabación no publicada'),
    playbackDcResistanceOhms: param<number | null>(null, 'PENDING', 'R_dc de reproducción no publicada'),
    eraseDcResistanceOhms: param<number | null>(null, 'PENDING', 'R_dc de borrado no publicada'),
    recordInductanceMh: param<number | null>(null, 'PENDING', 'Inductancia de grabación no publicada'),
    playbackInductanceMh: param<number | null>(null, 'PENDING', 'Inductancia de reproducción no publicada'),
    eraseInductanceMh: param<number | null>(null, 'PENDING', 'Inductancia de borrado no publicada'),
    impedanceOhmsAt1kHz: param<number | null>(null, 'PENDING', 'Impedancia a 1 kHz no publicada'),
    parasiticCapacitancePf: param<number | null>(null, 'PENDING', 'Capacitancia parásita no publicada'),
    selfResonanceHz: param<number | null>(null, 'PENDING', 'Frecuencia de autorresonancia no publicada'),
    turnsCount: param<number | null>(null, 'PENDING', 'Número de espiras no publicado'),
  },

  recordHead: {
    placementInTapeChain: 'post-tape',
    nominalRecordCurrentMa: param<number | null>(null, 'PENDING', 'Corriente de grabación no publicada'),
    coreLossCornerHz: param(18500, 'APPROXIMATION', 'Pérdida causal de núcleo/corrientes parásitas de primer orden'),
    zeroDbUnityAt1kHz: true,
    note: 'Etapa aislada sin saturación de cinta, sin EQ de 70 µs y sin Aria NR.',
  },

  playbackHead: {
    nominalOutputVoltageMv: param<number | null>(null, 'PENDING', 'Tensión de salida aislada no publicada'),
    sensitivityDbv: param<number | null>(null, 'PENDING', 'Sensibilidad del cabezal no publicada'),
    coreLossCornerHz: param(20500, 'APPROXIMATION', 'Pérdida causal de núcleo/bobinado de primer orden'),
    headBumpFreqHz: param(58, 'APPROXIMATION', 'Referencia LF neutra (bypassed con ganancia 0 dB)'),
    headBumpGainDb: param(0, 'APPROXIMATION', '0 dB por defecto mientras el head bump aislado sea PENDING'),
    headBumpQ: param(1.2, 'APPROXIMATION', 'Q estructural neutro'),
    nominalWallaceNullHzAt375Ips: NOMINAL_WALLACE_NULL_HZ,
    isolatedHeadBumpDocumented: param<string | null>(null, 'PENDING', 'Contorno LF real pendiente de medición'),
  },

  eraseHead: {
    material: param<string | null>(null, 'PENDING', 'Material no documentado'),
    eraseCurrentMa: param<number | null>(null, 'PENDING', 'Corriente de borrado no documentada'),
    documentedEraseRatioDb: param<number | null>(null, 'PENDING', 'Relación de borrado de fábrica no publicada'),
    operationalEraseResidualDb: param(-68, 'APPROXIMATION', 'Atenuación residual operativa usada por AriaR504System'),
    note: 'Sin dato de fábrica para eficacia de borrado ni frecuencia del oscilador.',
  },

  biasAndEraseOscillator: {
    belongsToComponent: 'electronics',
    oscillatorTopology: param<string | null>(null, 'PENDING', 'Topología del oscilador no documentada'),
    oscillatorFrequencyHz: param<number | null>(null, 'PENDING', 'Frecuencia del oscilador no publicada'),
    biasCurrentMa: param<number | null>(null, 'PENDING', 'Corriente de bias no publicada'),
    eraseCurrentMa: param<number | null>(null, 'PENDING', 'Corriente de borrado no publicada'),
    waveformType: param<string | null>(null, 'PENDING', 'Forma de onda del oscilador no documentada'),
    modelingStrategy: 'implicit-linearization',
  },

  alignment: {
    azimuthFactoryToleranceArcmin: param<number | null>(null, 'PENDING', 'Tolerancia de azimut de fábrica no publicada'),
    azimuthProcedure: param<string | null>(null, 'PENDING', 'Procedimiento de alineación no localizado'),
    zenithTolerance: param<string | null>(null, 'PENDING', 'Tolerancia de cenit no publicada'),
    headHeightMm: param<number | null>(null, 'PENDING', 'Altura de cabezal no publicada'),
    tapeTensionGrams: param<number | null>(null, 'PENDING', 'Tensión de cinta no publicada'),
    contactPressureGrams: param<number | null>(null, 'PENDING', 'Presión de contacto no publicada'),
    nominalAzimuthLossDb: param(0, 'APPROXIMATION', 'Referencia nominal neutra 0 dB'),
    azimuthSensitivityScale: param(1.0, 'APPROXIMATION', 'Sensibilidad lineal neutra ante desalineación dinámica'),
  },

  transportRelation: {
    belongsToComponent: 'transport',
    nominalSpeedIps: param(3.75, 'VERIFIED', 'Etiqueta frontal y One Two Testing (abril 1984)'),
    nominalSpeedCmPerSec: param(9.525, 'VERIFIED', '3¾ ips = 9,525 cm/s'),
    nominalSpeedMetersPerSec: param(NOMINAL_SPEED_M_PER_SEC, 'VERIFIED', '0,09525 m/s'),
    pitchRangeFraction: param(0.1, 'VERIFIED', 'Control de pitch variable ±10 %'),
    driveArchitecture: param(
      'Transporte lógico con motor capstan FG servoasistido y motor(es) de carrete DC',
      'VERIFIED',
      'Fourplay, One Two Testing (junio 1984)'
    ),
    wowFlutterPublishedPercent: param<number | null>(
      null,
      'PENDING',
      'Fourplay (junio 1984) lo describe solo cualitativamente como "adequate" sin cifra porcentual'
    ),
    mechanicalObservations: [
      'Sensación mecánica ruidosa ("clanky feel") y eyección no amortiguada (One Two Testing, abril 1984).',
      'Motor de transporte notablemente ruidoso/zumbando cuando la unidad está encendida en la sala (One Two Testing, abril 1984).',
      'Contador mecánico de 3 dígitos con función MEMORY STOP (retorno a cero).',
    ],
  },

  tapeFormatAndInteraction: {
    mediumFamily: 'compact-cassette',
    tapeWidthMm: param(3.81, 'VERIFIED', 'Ancho estándar Compact Cassette'),
    trackCount: param(4, 'VERIFIED', '4 pistas unidireccionales'),
    unidirectional: true,
    recommendedLengths: ['C-60', 'C-90'],
    discouragedLengths: ['C-120'],
    formulationCategory: param('high-bias-type-ii', 'VERIFIED', 'Etiqueta frontal CrO₂ y One Two Testing (abril 1984)'),
    eqMicroseconds: param(70, 'VERIFIED', 'Ecualización 70 µs High Bias'),
    primaryReferenceProfileId: 'tdk-sa',
    formulationNote:
      'La compatibilidad real se evalúa sobre los 20 perfiles de CompactCassetteLibrary desde AriaR504Config.ts; cambiar de cassette NO altera este perfil de cabezal.',
  },

  frequencyResponse: {
    systemLowHz: param(50, 'VERIFIED', 'Fourplay, One Two Testing (junio 1984): "Aria quotes 50Hz to 13k" (sistema completo, tolerancia ±dB no declarada)'),
    systemHighHz: param(13000, 'VERIFIED', 'Fourplay, One Two Testing (junio 1984): "Aria quotes 50Hz to 13k" (sistema completo, tolerancia ±dB no declarada)'),
    systemToleranceDb: param<string | null>(null, 'PENDING', 'Tolerancia ±dB no declarada en Fourplay (junio 1984)'),
    systemReferenceLevel: param<string | null>(null, 'PENDING', 'Nivel de referencia (p.ej. 0 / -10 / -20 dB) no declarado'),
    isolatedHeadResponseCurve: param<string | null>(null, 'PENDING', 'Curva aislada del cabezal no disponible'),
    isolatedHeadPhaseCurve: param<string | null>(null, 'PENDING', 'Respuesta de fase aislada no disponible'),
    note: '50 Hz–13 kHz es respuesta de SISTEMA (incluye electrónica, cinta y Aria NR); NO se atribuye directamente como respuesta aislada del cabezal.',
  },

  crosstalk: {
    systemSeparationDb: param(
      -VERIFIED_SYSTEM_CROSSTALK_DB,
      'VERIFIED',
      'Fourplay, One Two Testing (junio 1984): separación de sistema -50 dB ("and the rest at -50dB")'
    ),
    attenuationDbPositive: param(
      VERIFIED_SYSTEM_CROSSTALK_DB,
      'VERIFIED',
      'Magnitud positiva de -50 dB (sistema completo; frecuencia de prueba no especificada)'
    ),
    testFrequencyHz: param<number | null>(null, 'PENDING', 'Frecuencia de prueba de diafonía no declarada en Fourplay'),
    adjacentCrosstalkLinear: param(
      SYSTEM_CROSSTALK_LINEAR,
      'APPROXIMATION',
      '10^(-50/20) ≈ 0,00316228 aplicado mediante applyTrackCrosstalk compartido en AriaR504System'
    ),
    note: 'Aplicado exclusivamente entre pistas adyacentes en lectura; no duplica la lógica de HeadStage.',
  },

  distortionAndNoise: {
    systemSnrWithAriaNrDb: param(
      70,
      'VERIFIED',
      'Fourplay, One Two Testing (junio 1984): "Aria 70dB... with NR, if incorporated" (sistema completo)'
    ),
    systemSnrWeighting: param<string | null>(null, 'PENDING', 'Ponderación (A / IHF-A / DIN / sin ponderar) no declarada'),
    systemThdPercent: param<number | null>(
      null,
      'PENDING',
      'Cifra individual exacta del R504 no desglosada en Fourplay'
    ),
    classThdContextNote:
      'Fourplay (junio 1984) cita un rango de clase de "1 to 1.5%" a 315 Hz o 1 kHz / 0 VU (salvo Tascam 0,05%); NO se asigna como medición individual del R504.',
    isolatedHeadNoiseFloorDb: param<number | null>(null, 'PENDING', 'Ruido térmico/aislado del cabezal no medido'),
    barkhausenNoiseCharacterized: param<string | null>(null, 'PENDING', 'No caracterizado'),
  },

  losses: {
    wallaceGapLossModel: 'causal-minimum-phase-sinc-fit',
    spacingLossSupported: true,
    coreEddyLossModel: 'first-order-causal-pole-zero',
    azimuthLossModel: 'dynamic-highshelf-tilt',
    zeroHeapAllocation: true,
  },

  ariaNrRelation: {
    belongsToComponent: 'electronics-nr',
    embeddedInHeadStage: false,
    doubleProcessingGuard: true,
    systemName: 'Aria NR',
    verifiedPrinciple:
      'Fourplay, One Two Testing (junio 1984): "the new Aria has its own system that boosts mids and highs during recording and compresses them on playback."',
    historicalSourceConflictNote:
      'Foros modernos (p.ej. homerecording.com) afirman erróneamente que el R504 carece de NR por no llevar marca ni interruptor Dolby/dbx; las reseñas primarias de 1984 contradicen esa afirmación.',
    bouncePanDiscrepancyNote:
      'One Two Testing (abril 1984) indica PAN a izquierda/derecha en bounce, mientras la guía de 2008 (pág. 8) indica PAN al centro al ser canales mono. AriaR504System implementa bounce mono con pan centrado sin realce HF automático.',
  },
});

export interface AriaR504HeadStageParams {
  readonly nominalSpeedMetersPerSec?: number;
  readonly prototypeGapMeters?: number;
  readonly headBumpFreqHz?: number;
  readonly headBumpGainDb?: number;
  readonly headBumpQ?: number;
  readonly nominalAzimuthLossDb?: number;
  readonly azimuthSensitivityScale?: number;
  readonly recordCoreLossCornerHz?: number;
  readonly playbackCoreLossCornerHz?: number;
}

interface FirstOrderIirCoeffs {
  b0: number;
  b1: number;
  a1: number;
}

interface SecondOrderIirCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/**
 * Evaluates theoretical Wallace gap-loss magnitude |sinc(π f / f_null)| where
 * f_null = v / g_eff. Returns strictly finite values in [0, 1].
 */
export function evaluateAriaR504WallaceGapLoss(
  freqHz: number,
  gapMeters: number = PROTOTYPE_GAP_METERS,
  velocityMetersPerSec: number = NOMINAL_SPEED_M_PER_SEC
): number {
  if (!Number.isFinite(freqHz) || freqHz <= 0) return 1;
  if (!Number.isFinite(gapMeters) || gapMeters <= 0) return 1;
  if (!Number.isFinite(velocityMetersPerSec) || velocityMetersPerSec <= 0) return 1;
  const fNull = velocityMetersPerSec / gapMeters;
  const x = (Math.PI * freqHz) / fNull;
  if (Math.abs(x) < 1e-6) return 1;
  return Math.min(1, Math.abs(Math.sin(x) / x));
}

function fillFirstOrderPoleZeroCoeffs(
  sampleRate: number,
  cornerHz: number,
  hfGainLinear: number,
  out: FirstOrderIirCoeffs
): void {
  const safeSr = Math.max(8000, sampleRate);
  const clampedFc = Math.max(200, Math.min(safeSr * 0.46, cornerHz));
  const gamma = Math.max(0.05, Math.min(1.0, hfGainLinear));
  const k = Math.tan((Math.PI * clampedFc) / safeSr);
  const denom = k + 1;
  out.b0 = (k + gamma) / denom;
  out.b1 = (k - gamma) / denom;
  out.a1 = (k - 1) / denom;
}

/**
 * Fits a causal minimum-phase 2nd-order + optional 1st-order IIR filter to the
 * Wallace gap-loss magnitude curve |sinc(π f / f_null)|.
 * Matches the established C.A.S.E. causal Wallace approximation architecture
 * without claiming measured hardware phase data.
 */
function fillAriaR504WallaceCoeffs(
  sampleRate: number,
  effectiveNullHz: number,
  outBiquad: SecondOrderIirCoeffs,
  outShape: FirstOrderIirCoeffs
): void {
  const safeSr = Math.max(8000, sampleRate);
  const safeFnull = Math.max(400, effectiveNullHz);
  const ratio = safeFnull / safeSr;

  if (ratio < 0.485) {
    const kz = Math.tan((Math.PI * Math.max(250, safeFnull)) / safeSr);
    const kzSq = kz * kz;

    const fA = Math.min(safeSr * 0.14, safeFnull * 0.2);
    const fB = Math.min(safeSr * 0.32, safeFnull * 0.42);
    const uA = Math.tan((Math.PI * fA) / safeSr);
    const uB = Math.tan((Math.PI * fB) / safeSr);
    const xA = uA * uA;
    const xB = uB * uB;
    const sA = evaluateAriaR504WallaceGapLoss(fA, 1, safeFnull);
    const sB = evaluateAriaR504WallaceGapLoss(fB, 1, safeFnull);
    const numA = 1 - xA / kzSq;
    const numB = 1 - xB / kzSq;
    const dA = (numA * numA) / Math.max(1e-9, sA * sA);
    const dB = (numB * numB) / Math.max(1e-9, sB * sB);
    const slopeA = (dA - 1) / Math.max(1e-12, xA);
    const slopeB = (dB - 1) / Math.max(1e-12, xB);
    const c2 = (slopeB - slopeA) / Math.max(1e-12, xB - xA);
    const c1 = slopeA - c2 * xA;

    let k1: number;
    let q1: number;
    if (c2 > 1e-6 && c1 > -2 * Math.sqrt(c2) + 0.05) {
      const k1Sq = 1 / Math.sqrt(c2);
      k1 = Math.sqrt(k1Sq);
      const invQ1Sq = 2 + c1 * k1Sq;
      q1 = invQ1Sq > 0.25 ? 1 / Math.sqrt(invQ1Sq) : 0.65;
    } else {
      k1 = Math.tan((Math.PI * Math.max(150, safeFnull * 0.65)) / safeSr);
      q1 = 0.66;
    }

    const k1sq = k1 * k1;
    const d1a = 1 + k1 / q1 + k1sq;

    const invKzSq = 1 / kzSq;
    const rawB0 = 1 + invKzSq;
    const rawB1 = 2 - 2 * invKzSq;
    const dcScale = (4 * k1sq) / (rawB0 + rawB1 + rawB0);

    outBiquad.b0 = (rawB0 * dcScale) / d1a;
    outBiquad.b1 = (rawB1 * dcScale) / d1a;
    outBiquad.b2 = outBiquad.b0;
    outBiquad.a1 = (2 * (k1sq - 1)) / d1a;
    outBiquad.a2 = (1 - k1 / q1 + k1sq) / d1a;

    outShape.b0 = 1;
    outShape.b1 = 0;
    outShape.a1 = 0;
    return;
  }

  const fA = Math.min(safeSr * 0.18, safeFnull * 0.25);
  const fB = Math.min(safeSr * 0.41, safeFnull * 0.58);
  const uA = Math.tan((Math.PI * fA) / safeSr);
  const uB = Math.tan((Math.PI * fB) / safeSr);
  const uA2 = uA * uA;
  const uB2 = uB * uB;

  const sA = evaluateAriaR504WallaceGapLoss(fA, 1, safeFnull);
  const sB = evaluateAriaR504WallaceGapLoss(fB, 1, safeFnull);
  const dA = 1 - sA * sA;
  const dB = 1 - sB * sB;
  const denom = dB * uA2 - dA * uB2;
  const k2 = Math.abs(denom) > 1e-12 ? (uA2 * uB2 * (dA - dB)) / denom : 0;
  const g2 = k2 > 1e-8 ? 1 - (dB * (uB2 + k2)) / uB2 : -1;

  if (k2 > 1e-8 && g2 >= 0) {
    const k = Math.sqrt(k2);
    const gamma = Math.sqrt(g2);
    const pzDenom = k + 1;

    outBiquad.b0 = 1;
    outBiquad.b1 = 0;
    outBiquad.b2 = 0;
    outBiquad.a1 = 0;
    outBiquad.a2 = 0;

    outShape.b0 = (k + gamma) / pzDenom;
    outShape.b1 = (k - gamma) / pzDenom;
    outShape.a1 = (k - 1) / pzDenom;
    return;
  }

  const fC = Math.min(safeSr * 0.42, safeFnull * 0.56);
  const uC = Math.tan((Math.PI * fC) / safeSr);
  const sC = evaluateAriaR504WallaceGapLoss(fC, 1, safeFnull);
  const k1 = Math.max(0.45, uC * Math.pow(Math.max(1e-4, 1 / Math.max(1e-4, sC * sC) - 1), -0.25));
  const k1sq = k1 * k1;
  const q1 = 0.65;
  const d1a = 1 + k1 / q1 + k1sq;

  outBiquad.b0 = k1sq / d1a;
  outBiquad.b1 = (2 * k1sq) / d1a;
  outBiquad.b2 = outBiquad.b0;
  outBiquad.a1 = (2 * (k1sq - 1)) / d1a;
  outBiquad.a2 = (1 - k1 / q1 + k1sq) / d1a;

  outShape.b0 = 1;
  outShape.b1 = 0;
  outShape.a1 = 0;
}

/**
 * Etapa aislada de cabezal de grabación exclusiva para ARIA STUDIOTRACK IIII R504 (1984).
 *
 * Responsabilidades:
 * - Transferencia eléctrica -> magnética con ganancia unitaria 0 dB en DC / ~1 kHz.
 * - Pérdida causal conservadora de primer orden por núcleo/corrientes parásitas,
 *   escalada dinámicamente por velocidad de cinta y severidad de pérdida de contacto (spacing).
 * - NO incluye MagneticTapeStage (CrO₂ 70 µs, saturación, histéresis, ruido),
 *   ni Aria NR, ni compensación de agudos para bounce.
 * - Cero asignaciones de memoria en el lazo de audio; equivalencia escalar/bloque (< 1e-12).
 */
export class AriaR504RecordHeadStage {
  public readonly headId = ARIA_R504_HEAD_ID;
  public readonly machineId = ARIA_R504_EXCLUSIVE_MACHINE_ID;
  public readonly partNumber: string | null = ARIA_R504_HEAD_PROFILE.partNumber.value;
  public readonly trackIndex: 0 | 1 | 2 | 3;

  private readonly sampleRate: number;
  private readonly nominalSpeedMetersPerSec: number;
  private readonly prototypeGapMeters: number;
  private readonly nominalCornerHz: number;
  private readonly smoothCoeff: number;
  private readonly coeffScratch: FirstOrderIirCoeffs = { b0: 1, b1: 0, a1: 0 };

  private b0 = 1;
  private b1 = 0;
  private a1 = 0;
  private targetB0 = 1;
  private targetB1 = 0;
  private targetA1 = 0;
  private z1 = 0;
  private coeffsSettled = true;
  private bypassed = false;

  private lastSpacingFactor = -1;
  private lastVelocity = -1;
  private lastCornerHz: number;

  constructor(sampleRate: number, trackIndex: 0 | 1 | 2 | 3 = 0, params?: AriaR504HeadStageParams) {
    this.sampleRate = Math.max(8000, sampleRate);
    this.trackIndex = trackIndex;
    this.nominalSpeedMetersPerSec = Math.max(
      0.01,
      params?.nominalSpeedMetersPerSec ?? ARIA_R504_HEAD_PROFILE.nominalSpeedMetersPerSec.value
    );
    this.prototypeGapMeters = Math.max(
      1e-7,
      params?.prototypeGapMeters ?? ARIA_R504_HEAD_PROFILE.prototypeEffectiveGapMeters.value
    );
    this.nominalCornerHz = Math.max(
      1200,
      params?.recordCoreLossCornerHz ?? ARIA_R504_HEAD_PROFILE.recordCoreLossCornerHz.value
    );
    this.lastCornerHz = this.nominalCornerHz;
    this.smoothCoeff = scaleExpAlphaFrom48k(0.015, this.sampleRate);

    this.updateDynamicHeadGeometry(1.0, this.nominalSpeedMetersPerSec, 0, true);
  }

  public getSampleRate(): number {
    return this.sampleRate;
  }

  public getNominalSpeedMetersPerSec(): number {
    return this.nominalSpeedMetersPerSec;
  }

  public getPrototypeGapMeters(): number {
    return this.prototypeGapMeters;
  }

  public getEffectiveCoreLossCornerHz(): number {
    return this.lastCornerHz;
  }

  public isBypassed(): boolean {
    return this.bypassed;
  }

  public updateGeometry(headEngagement: number, velocityMetersPerSec: number, immediate = false): void {
    this.updateDynamicHeadGeometry(headEngagement, velocityMetersPerSec, 0, immediate);
  }

  public updateDynamicHeadGeometry(
    headEngagement: number,
    velocityMetersPerSec: number,
    spacingLossSeverity = 0,
    immediate = false
  ): void {
    const eng = Math.max(0, Math.min(1.25, Number.isFinite(headEngagement) ? headEngagement : 1));
    const v = Math.max(0.005, Number.isFinite(velocityMetersPerSec) ? Math.abs(velocityMetersPerSec) : this.nominalSpeedMetersPerSec);
    const spacing = Math.max(0, Math.min(1, Number.isFinite(spacingLossSeverity) ? spacingLossSeverity : 0));
    this.bypassed = eng <= 0.001;

    const spacingFactor = eng - 1 + spacing;
    if (
      !immediate &&
      Math.abs(spacingFactor - this.lastSpacingFactor) < 0.005 &&
      Math.abs(v - this.lastVelocity) < 0.00025
    ) {
      return;
    }

    this.lastSpacingFactor = spacingFactor;
    this.lastVelocity = v;

    const speedRatio = Math.max(0.5, Math.min(1.5, v / this.nominalSpeedMetersPerSec));
    const contactPenalty = Math.max(0, Math.min(1, 1 - eng + spacing));
    const fc = Math.max(
      1200,
      Math.min(this.sampleRate * 0.46, this.nominalCornerHz * speedRatio * (1 - 0.35 * contactPenalty))
    );
    const hfGain = Math.max(0.52, Math.min(0.96, 0.93 - 0.28 * contactPenalty));
    this.lastCornerHz = fc;

    fillFirstOrderPoleZeroCoeffs(this.sampleRate, fc, hfGain, this.coeffScratch);
    this.targetB0 = this.coeffScratch.b0;
    this.targetB1 = this.coeffScratch.b1;
    this.targetA1 = this.coeffScratch.a1;

    if (immediate) {
      this.b0 = this.targetB0;
      this.b1 = this.targetB1;
      this.a1 = this.targetA1;
      this.coeffsSettled = true;
    } else {
      this.coeffsSettled = false;
    }
  }

  public reset(): void {
    this.z1 = 0;
  }

  public processSample(x: number): number {
    return this.processRecordSample(x);
  }

  public processRecordSample(x: number): number {
    if (this.bypassed) return x;
    if (!this.coeffsSettled) {
      const c = this.smoothCoeff;
      const db0 = this.targetB0 - this.b0;
      const db1 = this.targetB1 - this.b1;
      const da1 = this.targetA1 - this.a1;
      if (Math.abs(db0) < 1e-13 && Math.abs(db1) < 1e-13 && Math.abs(da1) < 1e-13) {
        this.b0 = this.targetB0;
        this.b1 = this.targetB1;
        this.a1 = this.targetA1;
        this.coeffsSettled = true;
      } else {
        this.b0 += db0 * c;
        this.b1 += db1 * c;
        this.a1 += da1 * c;
      }
    }

    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y;
    return y;
  }

  public processRecordBlock(
    src: Float32Array | Float64Array,
    dst: Float32Array | Float64Array,
    count: number,
    inOffset = 0,
    outOffset = 0
  ): void {
    if (count <= 0) return;
    if (this.bypassed) {
      for (let i = 0; i < count; i++) {
        dst[outOffset + i] = src[inOffset + i];
      }
      return;
    }
    let i = 0;
    if (!this.coeffsSettled) {
      while (i < count && !this.coeffsSettled) {
        dst[outOffset + i] = this.processRecordSample(src[inOffset + i]);
        i++;
      }
      if (i >= count) return;
    }

    const b0 = this.b0;
    const b1 = this.b1;
    const a1 = this.a1;
    let z1 = this.z1;
    for (; i < count; i++) {
      const x = src[inOffset + i];
      const y = b0 * x + z1;
      z1 = b1 * x - a1 * y;
      dst[outOffset + i] = y;
    }
    this.z1 = z1;
  }

  public processRecordBlockInPlace(buffer: Float32Array | Float64Array, count: number, offset = 0): void {
    this.processRecordBlock(buffer, buffer, count, offset, offset);
  }
}

/**
 * Etapa aislada de cabezal de reproducción exclusiva para ARIA STUDIOTRACK IIII R504 (1984).
 *
 * Responsabilidades:
 * - Filtro LF opcional neutro (0 dB por defecto mientras `isolatedHeadBump` sea `PENDING`).
 * - Modelo causal mínimo de pérdida por entrehierro de Wallace ajustado a |sinc(π f g / v)|
 *   con `prototypeGapMeters = 1.5 µm` (APPROXIMATION; dato físico real `PENDING`),
 *   escalado dinámicamente con la velocidad real de cinta `v` y pérdida de contacto (`spacingLossSeverity`).
 * - Pérdida causal conservadora de primer orden por núcleo/bobinado (independiente de grabación).
 * - Inclinación dinámica por azimut (0 dB nominal).
 * - NO incluye EQ de 70 µs (MagneticTapeStage), diafonía (AriaR504System / applyTrackCrosstalk),
 *   ni Aria NR (AriaNRDecoder).
 * - Cero asignaciones de memoria en el lazo de audio; equivalencia escalar/bloque (< 1e-12).
 */
export class AriaR504PlaybackHeadStage {
  public readonly headId = ARIA_R504_HEAD_ID;
  public readonly machineId = ARIA_R504_EXCLUSIVE_MACHINE_ID;
  public readonly partNumber: string | null = ARIA_R504_HEAD_PROFILE.partNumber.value;
  public readonly trackIndex: 0 | 1 | 2 | 3;

  private readonly sampleRate: number;
  private readonly headBumpFilter: BiquadFilter;
  private readonly azimuthTilt: BiquadFilter;
  private readonly headBumpActive: boolean;

  private readonly nominalSpeedMetersPerSec: number;
  private readonly prototypeGapMeters: number;
  private readonly nominalCoreLossCornerHz: number;
  private readonly nominalAzimuthLossDb: number;
  private readonly azimuthSensitivityScale: number;
  private readonly smoothCoeff: number;

  private readonly wallaceBiquadScratch: SecondOrderIirCoeffs = { b0: 1, b1: 0, b2: 0, a1: 0, a2: 0 };
  private readonly wallaceShapeScratch: FirstOrderIirCoeffs = { b0: 1, b1: 0, a1: 0 };
  private readonly coreCoeffScratch: FirstOrderIirCoeffs = { b0: 1, b1: 0, a1: 0 };

  private wb0 = 1;
  private wb1 = 0;
  private wb2 = 0;
  private wa1 = 0;
  private wa2 = 0;
  private targetWb0 = 1;
  private targetWb1 = 0;
  private targetWb2 = 0;
  private targetWa1 = 0;
  private targetWa2 = 0;
  private wz1 = 0;
  private wz2 = 0;

  private wsB0 = 1;
  private wsB1 = 0;
  private wsA1 = 0;
  private targetWsB0 = 1;
  private targetWsB1 = 0;
  private targetWsA1 = 0;
  private wsZ1 = 0;

  private coreB0 = 1;
  private coreB1 = 0;
  private coreA1 = 0;
  private targetCoreB0 = 1;
  private targetCoreB1 = 0;
  private targetCoreA1 = 0;
  private coreZ1 = 0;

  private coeffsSettled = true;
  private bypassed = false;

  private lastSpacingFactor = -1;
  private lastVelocity = -1;
  private lastAzimuthLossDb = -1;
  private lastEffectiveGapCutoffHz = NOMINAL_WALLACE_NULL_HZ * 0.44295;
  private lastEffectiveGapNullHz = NOMINAL_WALLACE_NULL_HZ;
  private lastCoreCornerHz: number;

  constructor(sampleRate: number, trackIndex: 0 | 1 | 2 | 3 = 0, params?: AriaR504HeadStageParams) {
    this.sampleRate = Math.max(8000, sampleRate);
    this.trackIndex = trackIndex;
    this.smoothCoeff = scaleExpAlphaFrom48k(0.015, this.sampleRate);

    this.headBumpFilter = new BiquadFilter(this.sampleRate);
    this.azimuthTilt = new BiquadFilter(this.sampleRate);

    this.nominalSpeedMetersPerSec = Math.max(
      0.01,
      params?.nominalSpeedMetersPerSec ?? ARIA_R504_HEAD_PROFILE.nominalSpeedMetersPerSec.value
    );
    this.prototypeGapMeters = Math.max(
      1e-7,
      params?.prototypeGapMeters ?? ARIA_R504_HEAD_PROFILE.prototypeEffectiveGapMeters.value
    );
    this.nominalCoreLossCornerHz = Math.max(
      1200,
      params?.playbackCoreLossCornerHz ?? ARIA_R504_HEAD_PROFILE.playbackCoreLossCornerHz.value
    );
    this.lastCoreCornerHz = this.nominalCoreLossCornerHz;
    this.nominalAzimuthLossDb = Math.max(
      0,
      params?.nominalAzimuthLossDb ?? ARIA_R504_HEAD_PROFILE.nominalAzimuthLossDb.value
    );
    this.azimuthSensitivityScale = Math.max(
      0.1,
      params?.azimuthSensitivityScale ?? ARIA_R504_HEAD_PROFILE.azimuthSensitivityScale.value
    );

    const bumpGain = params?.headBumpGainDb ?? ARIA_R504_HEAD_PROFILE.headBumpGainDb.value;
    this.headBumpActive = Math.abs(bumpGain) > 1e-6;

    this.headBumpFilter.setParameters(
      'peaking',
      params?.headBumpFreqHz ?? ARIA_R504_HEAD_PROFILE.headBumpFreqHz.value,
      params?.headBumpQ ?? ARIA_R504_HEAD_PROFILE.headBumpQ.value,
      bumpGain,
      true
    );
    this.azimuthTilt.setParameters('highshelf', 6500, 0.707, -this.nominalAzimuthLossDb, true);
    this.lastAzimuthLossDb = this.nominalAzimuthLossDb;

    this.updateDynamicHeadGeometry(1.0, this.nominalSpeedMetersPerSec, 0, true, 0);
  }

  public getSampleRate(): number {
    return this.sampleRate;
  }

  public getNominalSpeedMetersPerSec(): number {
    return this.nominalSpeedMetersPerSec;
  }

  public getPrototypeGapMeters(): number {
    return this.prototypeGapMeters;
  }

  public getEffectiveGapNullHz(): number {
    return this.lastEffectiveGapNullHz;
  }

  public getEffectiveGapCutoffHz(): number {
    return this.lastEffectiveGapCutoffHz;
  }

  public getEffectiveCoreLossCornerHz(): number {
    return this.lastCoreCornerHz;
  }

  public getEffectiveAzimuthLossDb(): number {
    return this.lastAzimuthLossDb;
  }

  public isHeadBumpActive(): boolean {
    return this.headBumpActive;
  }

  public isBypassed(): boolean {
    return this.bypassed;
  }

  public updateGeometry(
    headEngagement: number,
    velocityMetersPerSec: number,
    azimuthLossDb = 0,
    immediate = false
  ): void {
    this.updateDynamicHeadGeometry(headEngagement, velocityMetersPerSec, 0, immediate, azimuthLossDb);
  }

  public updateDynamicHeadGeometry(
    headEngagement: number,
    velocityMetersPerSec: number,
    spacingLossSeverity = 0,
    immediate = false,
    azimuthLossDb = 0
  ): void {
    const v = Math.max(0.005, Number.isFinite(velocityMetersPerSec) ? Math.abs(velocityMetersPerSec) : this.nominalSpeedMetersPerSec);
    const engagement = Math.max(0, Math.min(1.25, Number.isFinite(headEngagement) ? headEngagement : 1));
    const spacing = Math.max(0, Math.min(1, Number.isFinite(spacingLossSeverity) ? spacingLossSeverity : 0));
    this.bypassed = engagement <= 0.001;

    const spacingFactor = engagement - 1 + spacing;
    const totalAzimuthLoss = Math.min(
      18,
      this.nominalAzimuthLossDb + Math.abs(Number.isFinite(azimuthLossDb) ? azimuthLossDb : 0) * this.azimuthSensitivityScale
    );

    const geometryChanged =
      Math.abs(spacingFactor - this.lastSpacingFactor) >= 0.005 ||
      Math.abs(v - this.lastVelocity) >= 0.00025;
    const azimuthChanged = Math.abs(totalAzimuthLoss - this.lastAzimuthLossDb) >= 0.01;

    if (!immediate && !geometryChanged && !azimuthChanged) {
      return;
    }

    if (immediate || geometryChanged) {
      this.lastSpacingFactor = spacingFactor;
      this.lastVelocity = v;

      const contactPenalty = Math.max(0, Math.min(1, 1 - engagement + spacing));
      const effectiveGap = this.prototypeGapMeters * (1 + 2.2 * contactPenalty);
      const effectiveNullHz = v / effectiveGap;
      this.lastEffectiveGapNullHz = effectiveNullHz;
      // -3 dB point of |sinc(x)| occurs at x ≈ 1.39156 -> f ≈ 0.44295 * f_null
      this.lastEffectiveGapCutoffHz = effectiveNullHz * 0.44295;

      fillAriaR504WallaceCoeffs(
        this.sampleRate,
        effectiveNullHz,
        this.wallaceBiquadScratch,
        this.wallaceShapeScratch
      );
      this.targetWb0 = this.wallaceBiquadScratch.b0;
      this.targetWb1 = this.wallaceBiquadScratch.b1;
      this.targetWb2 = this.wallaceBiquadScratch.b2;
      this.targetWa1 = this.wallaceBiquadScratch.a1;
      this.targetWa2 = this.wallaceBiquadScratch.a2;

      this.targetWsB0 = this.wallaceShapeScratch.b0;
      this.targetWsB1 = this.wallaceShapeScratch.b1;
      this.targetWsA1 = this.wallaceShapeScratch.a1;

      const speedRatio = Math.max(0.5, Math.min(1.5, v / this.nominalSpeedMetersPerSec));
      const coreCornerHz = Math.max(
        1200,
        Math.min(this.sampleRate * 0.46, this.nominalCoreLossCornerHz * speedRatio * (1 - 0.3 * contactPenalty))
      );
      const coreHfGain = Math.max(0.55, Math.min(0.96, 0.94 - 0.25 * contactPenalty));
      this.lastCoreCornerHz = coreCornerHz;

      fillFirstOrderPoleZeroCoeffs(this.sampleRate, coreCornerHz, coreHfGain, this.coreCoeffScratch);
      this.targetCoreB0 = this.coreCoeffScratch.b0;
      this.targetCoreB1 = this.coreCoeffScratch.b1;
      this.targetCoreA1 = this.coreCoeffScratch.a1;

      if (immediate) {
        this.wb0 = this.targetWb0;
        this.wb1 = this.targetWb1;
        this.wb2 = this.targetWb2;
        this.wa1 = this.targetWa1;
        this.wa2 = this.targetWa2;
        this.wsB0 = this.targetWsB0;
        this.wsB1 = this.targetWsB1;
        this.wsA1 = this.targetWsA1;
        this.coreB0 = this.targetCoreB0;
        this.coreB1 = this.targetCoreB1;
        this.coreA1 = this.targetCoreA1;
        this.coeffsSettled = true;
      } else {
        this.coeffsSettled = false;
      }
    }

    if (immediate || azimuthChanged) {
      this.lastAzimuthLossDb = totalAzimuthLoss;
      this.azimuthTilt.setParameters('highshelf', 6500, 0.707, -totalAzimuthLoss, immediate);
    }
  }

  public reset(): void {
    this.wz1 = 0;
    this.wz2 = 0;
    this.wsZ1 = 0;
    this.coreZ1 = 0;
    this.headBumpFilter.resetState();
    this.azimuthTilt.resetState();
  }

  public processSample(x: number): number {
    return this.processPlaybackSample(x);
  }

  public processPlaybackSample(x: number): number {
    if (this.bypassed) return x;
    if (!this.coeffsSettled) {
      const c = this.smoothCoeff;
      this.wb0 += (this.targetWb0 - this.wb0) * c;
      this.wb1 += (this.targetWb1 - this.wb1) * c;
      this.wb2 += (this.targetWb2 - this.wb2) * c;
      this.wa1 += (this.targetWa1 - this.wa1) * c;
      this.wa2 += (this.targetWa2 - this.wa2) * c;
      this.wsB0 += (this.targetWsB0 - this.wsB0) * c;
      this.wsB1 += (this.targetWsB1 - this.wsB1) * c;
      this.wsA1 += (this.targetWsA1 - this.wsA1) * c;
      this.coreB0 += (this.targetCoreB0 - this.coreB0) * c;
      this.coreB1 += (this.targetCoreB1 - this.coreB1) * c;
      this.coreA1 += (this.targetCoreA1 - this.coreA1) * c;

      if (
        Math.abs(this.targetWb0 - this.wb0) < 1e-13 &&
        Math.abs(this.targetWa2 - this.wa2) < 1e-13 &&
        Math.abs(this.targetWsB0 - this.wsB0) < 1e-13 &&
        Math.abs(this.targetCoreB0 - this.coreB0) < 1e-13
      ) {
        this.wb0 = this.targetWb0;
        this.wb1 = this.targetWb1;
        this.wb2 = this.targetWb2;
        this.wa1 = this.targetWa1;
        this.wa2 = this.targetWa2;
        this.wsB0 = this.targetWsB0;
        this.wsB1 = this.targetWsB1;
        this.wsA1 = this.targetWsA1;
        this.coreB0 = this.targetCoreB0;
        this.coreB1 = this.targetCoreB1;
        this.coreA1 = this.targetCoreA1;
        this.coeffsSettled = true;
      }
    }

    const s0 = this.headBumpActive ? this.headBumpFilter.processSample(x) : x;
    const wy = this.wb0 * s0 + this.wz1;
    this.wz1 = this.wb1 * s0 - this.wa1 * wy + this.wz2;
    this.wz2 = this.wb2 * s0 - this.wa2 * wy;

    const wsy = this.wsB0 * wy + this.wsZ1;
    this.wsZ1 = this.wsB1 * wy - this.wsA1 * wsy;

    const cy = this.coreB0 * wsy + this.coreZ1;
    this.coreZ1 = this.coreB1 * wsy - this.coreA1 * cy;

    return this.azimuthTilt.processSample(cy);
  }

  public processPlaybackBlock(
    src: Float32Array | Float64Array,
    dst: Float32Array | Float64Array,
    count: number,
    inOffset = 0,
    outOffset = 0
  ): void {
    if (count <= 0) return;
    if (this.bypassed) {
      for (let i = 0; i < count; i++) {
        dst[outOffset + i] = src[inOffset + i];
      }
      return;
    }
    let i = 0;
    if (!this.coeffsSettled || this.headBumpActive) {
      while (i < count && !this.coeffsSettled) {
        dst[outOffset + i] = this.processPlaybackSample(src[inOffset + i]);
        i++;
      }
      if (i >= count) return;
    }

    const wb0 = this.wb0;
    const wb1 = this.wb1;
    const wb2 = this.wb2;
    const wa1 = this.wa1;
    const wa2 = this.wa2;
    let wz1 = this.wz1;
    let wz2 = this.wz2;

    const wsB0 = this.wsB0;
    const wsB1 = this.wsB1;
    const wsA1 = this.wsA1;
    let wsZ1 = this.wsZ1;

    const coreB0 = this.coreB0;
    const coreB1 = this.coreB1;
    const coreA1 = this.coreA1;
    let coreZ1 = this.coreZ1;

    const bumpActive = this.headBumpActive;
    for (; i < count; i++) {
      const x = src[inOffset + i];
      const s0 = bumpActive ? this.headBumpFilter.processSample(x) : x;
      const wy = wb0 * s0 + wz1;
      wz1 = wb1 * s0 - wa1 * wy + wz2;
      wz2 = wb2 * s0 - wa2 * wy;

      const wsy = wsB0 * wy + wsZ1;
      wsZ1 = wsB1 * wy - wsA1 * wsy;

      const cy = coreB0 * wsy + coreZ1;
      coreZ1 = coreB1 * wsy - coreA1 * cy;

      dst[outOffset + i] = this.azimuthTilt.processSample(cy);
    }

    this.wz1 = wz1;
    this.wz2 = wz2;
    this.wsZ1 = wsZ1;
    this.coreZ1 = coreZ1;
  }
}
