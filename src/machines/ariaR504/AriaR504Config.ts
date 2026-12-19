import type { CassetteFormatSpec } from '../../cassette/CassetteFormat';
import {
  type CompactCassetteCompatibilityStatus,
  type CompactCassetteProfile,
  defaultCompactCassetteLibrary,
} from '../../cassette/CompactCassetteLibrary';
import { ARIA_R504_HEAD_PROFILE } from '../../dsp/heads/AriaR504HeadStage';
import { ARIA_NR_PROFILE } from '../../dsp/noise-reduction/AriaNR';
import {
  Machine,
  type MachineBusDescriptor,
  type MachineCapabilityProfile,
  type MachineInsertionPointDescriptor,
  param,
  type RecordingMode,
} from '../Machine';
import type { PortastudioHardwareConfig } from '../MachineHardwareConfig';
import type { AriaR504SystemSessionExtension } from './AriaR504Types';

export const ARIA_R504_MACHINE_ID = 'aria-r504' as const;
export const ARIA_R504_DISPLAY_NAME = 'ARIA STUDIOTRACK IIII R504 (1984)' as const;

export const ARIA_R504_CASSETTE_FORMAT: CassetteFormatSpec = {
  formatId: 'tascam-244-special-4-track',
  mediumFamily: 'compact-cassette',
  tapeWidthMm: 3.81,
  trackCount: 4,
  unidirectional: true,
  nominalSpeedMetersPerSec: 0.09525, // 3¾ ips = 9,525 cm/s (VERIFIED)
  tapeThicknessMeters: 0.000015, // APPROXIMATION
  hubRadiusMeters: 0.011, // APPROXIMATION
  physicalLengthMeters: {
    'C-60': 85.725, // 15 min @ 3¾ ips
    'C-90': 128.5875, // 22.5 min @ 3¾ ips
  },
};

export const ARIA_R504_TAPE_CONFIG = Object.freeze({
  configId: 'ARIA_R504_TAPE_CONFIG' as const,
  mediumType: 'compact-cassette' as const,
  tapeWidthMm: param(3.81, 'VERIFIED', 'Compact Cassette estándar 3,81 mm'),
  trackCount: param(4, 'VERIFIED', 'Cuatro pistas unidireccionales'),
  nominalSpeedIps: param(3.75, 'VERIFIED', 'Manual R504 / One Two Testing (abril 1984): 3¾ ips'),
  nominalSpeedCmPerSec: param(9.525, 'VERIFIED', '3¾ ips = 9,525 cm/s'),
  pitchRangeFraction: param(0.1, 'VERIFIED', 'Pitch variable ±10 %'),
  formulationCategory: param('type-ii' as const, 'VERIFIED', 'High Bias / CrO₂'),
  eqMicroseconds: param(70 as const, 'VERIFIED', 'Referencia ecualización 70 µs'),
  primaryRecommendedProfileId: 'tdk-sa' as const,
  recommendationKind: 'manual-generic-formulation' as const,
  recommendationNote:
    'La etiqueta frontal recomienda cintas C-60 o C-90 CrO₂ (C-120 no recomendada), formulación genérica High Bias / CrO₂ (70 µs), sin atribuir marcas comerciales no verificadas al manual. La clave formatId="tascam-244-special-4-track" identifica solo el contenedor CC de 3,81 mm y 4 pistas, no un cabezal compartido.',
  nrSystem: ARIA_NR_PROFILE,
  headProfile: ARIA_R504_HEAD_PROFILE,
});

export interface AriaR504PhysicalConnector {
  readonly id: string;
  readonly label: string;
  readonly jackType: '1/4-inch' | 'RCA';
  readonly direction: 'input' | 'output';
  readonly channelFormat: 'mono' | 'stereo';
  readonly trackNumber?: 1 | 2 | 3 | 4;
}

export const ARIA_R504_CONNECTIONS: readonly AriaR504PhysicalConnector[] = Object.freeze([
  { id: 'r504-mic-1', label: 'MIC IN 1', jackType: '1/4-inch', direction: 'input', channelFormat: 'mono', trackNumber: 1 },
  { id: 'r504-mic-2', label: 'MIC IN 2', jackType: '1/4-inch', direction: 'input', channelFormat: 'mono', trackNumber: 2 },
  { id: 'r504-mic-3', label: 'MIC IN 3', jackType: '1/4-inch', direction: 'input', channelFormat: 'mono', trackNumber: 3 },
  { id: 'r504-mic-4', label: 'MIC IN 4', jackType: '1/4-inch', direction: 'input', channelFormat: 'mono', trackNumber: 4 },
  { id: 'r504-line-in-1', label: 'LINE IN 1', jackType: '1/4-inch', direction: 'input', channelFormat: 'mono', trackNumber: 1 },
  { id: 'r504-line-in-2', label: 'LINE IN 2', jackType: '1/4-inch', direction: 'input', channelFormat: 'mono', trackNumber: 2 },
  { id: 'r504-line-in-3', label: 'LINE IN 3', jackType: '1/4-inch', direction: 'input', channelFormat: 'mono', trackNumber: 3 },
  { id: 'r504-line-in-4', label: 'LINE IN 4', jackType: '1/4-inch', direction: 'input', channelFormat: 'mono', trackNumber: 4 },
  { id: 'r504-line-out-1', label: 'LINE OUT 1', jackType: 'RCA', direction: 'output', channelFormat: 'mono', trackNumber: 1 },
  { id: 'r504-line-out-2', label: 'LINE OUT 2', jackType: 'RCA', direction: 'output', channelFormat: 'mono', trackNumber: 2 },
  { id: 'r504-line-out-3', label: 'LINE OUT 3', jackType: 'RCA', direction: 'output', channelFormat: 'mono', trackNumber: 3 },
  { id: 'r504-line-out-4', label: 'LINE OUT 4', jackType: 'RCA', direction: 'output', channelFormat: 'mono', trackNumber: 4 },
  { id: 'r504-fx-send-1', label: 'EFFECT SEND 1', jackType: 'RCA', direction: 'output', channelFormat: 'mono', trackNumber: 1 },
  { id: 'r504-fx-send-2', label: 'EFFECT SEND 2', jackType: 'RCA', direction: 'output', channelFormat: 'mono', trackNumber: 2 },
  { id: 'r504-fx-send-3', label: 'EFFECT SEND 3', jackType: 'RCA', direction: 'output', channelFormat: 'mono', trackNumber: 3 },
  { id: 'r504-fx-send-4', label: 'EFFECT SEND 4', jackType: 'RCA', direction: 'output', channelFormat: 'mono', trackNumber: 4 },
  { id: 'r504-fx-ret-1', label: 'EFFECT RETURN 1', jackType: 'RCA', direction: 'input', channelFormat: 'mono', trackNumber: 1 },
  { id: 'r504-fx-ret-2', label: 'EFFECT RETURN 2', jackType: 'RCA', direction: 'input', channelFormat: 'mono', trackNumber: 2 },
  { id: 'r504-fx-ret-3', label: 'EFFECT RETURN 3', jackType: 'RCA', direction: 'input', channelFormat: 'mono', trackNumber: 3 },
  { id: 'r504-fx-ret-4', label: 'EFFECT RETURN 4', jackType: 'RCA', direction: 'input', channelFormat: 'mono', trackNumber: 4 },
  { id: 'r504-monitor-out', label: 'MONITOR OUT L/R', jackType: 'RCA', direction: 'output', channelFormat: 'stereo' },
  { id: 'r504-mixdown-out', label: 'MIXDOWN OUT L/R', jackType: 'RCA', direction: 'output', channelFormat: 'stereo' },
  { id: 'r504-phones-1', label: 'PHONES 1', jackType: '1/4-inch', direction: 'output', channelFormat: 'stereo' },
  { id: 'r504-phones-2', label: 'PHONES 2', jackType: '1/4-inch', direction: 'output', channelFormat: 'stereo' },
  { id: 'r504-footswitch', label: 'REMOTE FOOT SWITCH (NO)', jackType: '1/4-inch', direction: 'input', channelFormat: 'mono' },
]);

export interface AriaR504CassetteCompatibilityRow {
  readonly profileId: string;
  readonly displayName: string;
  readonly category: string;
  readonly status: CompactCassetteCompatibilityStatus;
  readonly isSelectable: boolean;
  readonly isPrimaryRecommended: boolean;
  readonly isLevelA: boolean;
  readonly reason: string;
}

/**
 * Evalúa individualmente los 20 perfiles de CompactCassetteLibrary frente al R504.
 * No modifica la biblioteca global ni sus perfiles ni las 8 ROMs originales.
 */
export function evaluateCompactCassetteForAriaR504(
  profile: CompactCassetteProfile
): AriaR504CassetteCompatibilityRow {
  const cat = profile.formulationCategory;
  if (cat === 'type-iv') {
    return {
      profileId: profile.id,
      displayName: profile.displayName,
      category: cat,
      status: 'NOT_COMPATIBLE',
      isSelectable: false,
      isPrimaryRecommended: false,
      isLevelA: false,
      reason: 'Metal (Type IV) requiere bias y borrado de alta coercitividad incompatibles con calibración fija High Bias CrO₂ (70 µs) del R504.',
    };
  }
  if (cat === 'type-i') {
    return {
      profileId: profile.id,
      displayName: profile.displayName,
      category: cat,
      status: 'NOT_COMPATIBLE',
      isSelectable: false,
      isPrimaryRecommended: false,
      isLevelA: false,
      reason: 'Ferric (Type I, 120 µs) no coincide con el bias High Bias y ecualización fija 70 µs del R504.',
    };
  }
  if (cat === 'type-iii') {
    const pending = profile.dspMappingStatus === 'PENDING';
    return {
      profileId: profile.id,
      displayName: profile.displayName,
      category: cat,
      status: pending ? 'PENDING_VERIFICATION' : 'NOT_COMPATIBLE',
      isSelectable: false,
      isPrimaryRecommended: false,
      isLevelA: false,
      reason: pending
        ? 'Perfil Ferrichrome (Type III) sin caracterización DSP verificada ni respaldo documental para el R504.'
        : 'Ferrichrome (Type III) no está documentado como formulación soportada por el Aria R504.',
    };
  }
  if (cat === 'type-ii') {
    if (profile.dspMappingStatus === 'PENDING') {
      return {
        profileId: profile.id,
        displayName: profile.displayName,
        category: cat,
        status: 'PENDING_VERIFICATION',
        isSelectable: false,
        isPrimaryRecommended: false,
        isLevelA: false,
        reason: 'Perfil Type II con caracterización de banco PENDING; se mantiene bloqueado hasta verificación.',
      };
    }
    if (profile.id === 'tdk-sa') {
      return {
        profileId: profile.id,
        displayName: profile.displayName,
        category: cat,
        status: 'COMPATIBLE',
        isSelectable: true,
        isPrimaryRecommended: true,
        isLevelA: true,
        reason: 'Referencia operativa High Bias / CrO₂ (70 µs) acorde a la formulación genérica documentada del R504.',
      };
    }
    return {
      profileId: profile.id,
      displayName: profile.displayName,
      category: cat,
      status: 'COMPATIBLE_WITH_LIMITATIONS',
      isSelectable: true,
      isPrimaryRecommended: false,
      isLevelA: false,
      reason: 'High Bias / CrO₂ (70 µs) utilizable con el R504; sin calibración individual de fábrica documentada para este modelo.',
    };
  }

  return {
    profileId: profile.id,
    displayName: profile.displayName,
    category: cat,
    status: 'PENDING_VERIFICATION',
    isSelectable: false,
    isPrimaryRecommended: false,
    isLevelA: false,
    reason: 'Categoría no evaluada para el Aria R504.',
  };
}

export function buildAriaR504CassetteCompatibilityMatrix(): AriaR504CassetteCompatibilityRow[] {
  return defaultCompactCassetteLibrary.listAll().map(evaluateCompactCassetteForAriaR504);
}

export const ARIA_R504_BUSES: readonly MachineBusDescriptor[] = [
  { id: 'track-1', label: 'Pista 1 (Canal 1)', channelFormat: 'mono', recordAssignableTracks: [1], physicalHardwareBus: true },
  { id: 'track-2', label: 'Pista 2 (Canal 2)', channelFormat: 'mono', recordAssignableTracks: [2], physicalHardwareBus: true },
  { id: 'track-3', label: 'Pista 3 (Canal 3)', channelFormat: 'mono', recordAssignableTracks: [3], physicalHardwareBus: true },
  { id: 'track-4', label: 'Pista 4 (Canal 4)', channelFormat: 'mono', recordAssignableTracks: [4], physicalHardwareBus: true },
  { id: 'send-bounce-bus', label: 'Bus SEND (Bounce mono sin realce HF)', channelFormat: 'mono', recordAssignableTracks: [1, 2, 3, 4], physicalHardwareBus: true },
];

export const ARIA_R504_INSERTION_POINTS: readonly MachineInsertionPointDescriptor[] = (() => {
  const pts: MachineInsertionPointDescriptor[] = [];
  for (let ch = 1; ch <= 4; ch++) {
    pts.push({
      id: `ch-${ch}:effect-loop`,
      location: 'post-preamp',
      scope: 'channel',
      scopeIndex: ch,
      label: `R504 CH ${ch} EFFECT SEND/RETURN (U-Joint)`,
      signalPositionDescription:
        'Loop individual RCA con puente U-Joint normalmente cerrado; posición exacta interna APPROXIMATION.',
      channelFormat: 'mono',
      availableInSignalPath: true,
      physicalHardwareJack: true,
      virtualExternal: false,
    });
  }
  return pts;
})();

export const ARIA_R504_CAPABILITIES: MachineCapabilityProfile = {
  machineId: ARIA_R504_MACHINE_ID,
  displayName: ARIA_R504_DISPLAY_NAME,
  releaseYear: 1984,
  channelCount: 4,
  trackCount: 4,
  signalArchitecture: {
    mixerChannels: 4,
    recorderTracks: 4,
    playbackChannels: 4,
    masterOutputs: 2,
    auxSends: 0,
    auxReturns: 0,
    architectureSummary:
      'Grabador rack 4 pistas (3¾ ips, CrO₂ 70 µs, Aria NR propietario, sin EQ, 4 loops U-Joint, bounce mono interno, 4 LINE OUT RCA)',
  },
  supportedCassetteFormats: ['tascam-244-special-4-track'],
  maxSimultaneousRecordings: {
    sync: 4,
    'four-channel': 4,
  },
  machineBuses: ARIA_R504_BUSES,
  insertionPoints: ARIA_R504_INSERTION_POINTS,
};

export const ARIA_R504_HARDWARE_CONFIG: PortastudioHardwareConfig = {
  identity: {
    machineId: ARIA_R504_MACHINE_ID,
    displayName: ARIA_R504_DISPLAY_NAME,
    shortName: 'ARIA R504',
    manufacturer: 'Aria',
    releaseYear: 1984,
    implementationStatus: 'full-dsp',
  },
  tapeSpeed: {
    nominalSpeedIps: 3.75,
    nominalSpeedCmPerSec: 9.525,
    nominalSpeedMetersPerSec: 0.09525,
  },
  cassette: {
    supportedFormats: ['tascam-244-special-4-track'],
    defaultFormatSpec: ARIA_R504_CASSETTE_FORMAT,
    supportedLengths: ['C-60', 'C-90'],
    defaultLengthCode: 'C-60',
    recommendedFormulations: ['tdk-sa'],
  },
  transport: {
    nominalSpeedIps: param(3.75, 'VERIFIED', 'Velocidad fija 3¾ ips (One Two Testing, abril 1984)'),
    nominalSpeedCmPerSec: param(9.525, 'VERIFIED', '9,525 cm/s'),
    pitchRangeFraction: param(0.1, 'VERIFIED', 'Pitch variable ±10 %'),
    motorCount: param(1, 'APPROXIMATION', 'Motor capstan FG servoasistido y motor(es) de carrete DC (Fourplay, OTT jun. 1984); motor audiblemente ruidoso según OTT abr. 1984'),
    wowFlutterPeakDinPercent: param(0.08, 'APPROXIMATION', 'Estimación operativa (Fourplay jun. 1984 solo indica "adequate" sin cifra porcentual)'),
    wowFlutterRmsJisPercent: param(0.045, 'APPROXIMATION', 'Estimación operativa (sin dato porcentual de fábrica)'),
    standardSpeed1875Ips: param(1.875, 'NOT_APPLICABLE', 'Solo opera a doble velocidad 3¾ ips'),
    capstanRampSeconds: param(0.075, 'APPROXIMATION', 'Rampa capstan lógica'),
    shuttleMaxSpeedMultiplier: param(22, 'APPROXIMATION', 'Velocidad FF/REW'),
    shuttleAccelMetersPerSec2: param(1.1, 'APPROXIMATION', 'Aceleración de transporte'),
    headActuationSeconds: param(0.05, 'APPROXIMATION', 'Acoplamiento de cabezal'),
  },
  heads: {
    material: param('pending', 'PENDING', 'Material físico del cabezal R504 no documentado'),
    recPlayMaterial: param('PENDING (sin manual de servicio)', 'PENDING', 'Material físico del núcleo R/P del R504 no documentado'),
    effectiveGapMeters: param(1.5e-6, 'APPROXIMATION', 'Entrehierro efectivo operativo; dato físico real PENDING'),
    eraseToRecGapMeters: param(0.0085, 'APPROXIMATION', 'Separación longitudinal operativa aproximada (sin plano físico del bloque R504)'),
    tapeEqMicroseconds: param(70, 'VERIFIED', 'High Bias / CrO₂ 70 µs'),
    headBumpFreqHz: param(58, 'APPROXIMATION', 'Referencia estructural neutra'),
    headBumpGainDb: param(0, 'APPROXIMATION', 'Sin realce asumido mientras medición esté PENDING'),
    crosstalkFloorDb: param(-50, 'VERIFIED', 'Fourplay, One Two Testing (junio 1984): separación a nivel sistema -50 dB ("and the rest at -50dB"); frecuencia de prueba no especificada'),
    azimuthDriftArcmin: param(0, 'APPROXIMATION', 'Alineación nominal neutra'),
  },
  tapeStage: {
    defaultFormulationId: 'tdk-sa',
    biasTrimNominal: param(0.5, 'APPROXIMATION', 'Bias operativo High Bias Type II'),
    saturationDriveScale: param(1.0, 'APPROXIMATION', 'Escala operativa de saturación magnética'),
    hfContourDb: param(0, 'APPROXIMATION', 'Contorno HF neutro'),
    eraseResidualDb: param(-68, 'APPROXIMATION', 'Atenuación residual operativa'),
    modulationNoiseScale: param(1.0, 'APPROXIMATION', 'Ruido de modulación operativo'),
    hissFloorScale: param(1.0, 'APPROXIMATION', 'Piso de hiss operativo'),
    hfSplitterHz: param(13000, 'APPROXIMATION', 'Referencia operativa alineada con límite de sistema 13 kHz (Fourplay, OTT jun. 1984)'),
    playbackEqCornerHz: param(2274, 'APPROXIMATION', 'Derivada teóricamente de constante estándar IEC II 70 µs = 2273,6 Hz; red RC física del R504 PENDING'),
    playbackEqShelfDb: param(-1.5, 'APPROXIMATION', 'Valor neutro por defecto de MagneticTapeStage en C.A.S.E.'),
    solDriveScale: param(1.45, 'APPROXIMATION', 'Valor neutro por defecto de MagneticTapeStage en C.A.S.E.'),
    noiseScale: param(1.0, 'APPROXIMATION', 'Valor neutro por defecto de MagneticTapeStage en C.A.S.E.'),
  },
  bias: {
    frequencyHz: param(0, 'PENDING', 'Frecuencia del oscilador de bias no publicada para R504'),
    acBiasModel: param('implicit-linearization', 'APPROXIMATION', 'Linealización equivalente sin tono audible PCM'),
  },
  noiseReduction: {
    system: 'aria-nr',
    label: 'Aria NR (proprietary fixed active — APPROXIMATION)',
  },
  preamp: {
    topology: 'aria-r504-mic-line',
    circuitModel: 'aria-r504',
    hasOverloadLed: false,
    micInputImpedanceClass: param('low-z', 'VERIFIED', 'One Two Testing (abril 1984, #6517): entrada MIC de baja impedancia ("mic input (low impedance)")'),
    micInputImpedanceOhms: param(null, 'PENDING', 'Valor exacto en Ω de entrada MIC (baja impedancia) pendiente de esquema o medición física'),
    lineInputImpedanceOhms: param(null, 'PENDING', 'Impedancia exacta en Ω de entrada LINE pendiente de verificación (no atribuir 50 kΩ de la MTR 6-4-2)'),
    micNominalVolts: param(0.001, 'APPROXIMATION', 'Sensibilidad MIC aproximada'),
    lineNominalVolts: param(0.316, 'APPROXIMATION', 'Sensibilidad LINE aproximada'),
    maxInputVolts: param(3.16, 'APPROXIMATION', 'Techo de entrada aproximado'),
    trimRangeDb: param(40, 'PENDING', 'Rango físico INPUT PENDING; 40 dB es solo cota interna de clamp y NO se aplica como ganancia MIC efectiva (DSP opera en 0 dB)'),
    overloadLedAboveNominalDb: param(12, 'APPROXIMATION', 'Sin LED de overload separado; lectura en VU'),
    harmonicColor: param(0.008, 'APPROXIMATION', 'Coloración discreta moderada'),
    electronicNoiseInternal: param(0.000018, 'APPROXIMATION', 'Piso electrónico aproximado'),
    inputReferredNoiseInternal: param(0.00000018, 'APPROXIMATION', 'Ruido referido a entrada aproximado'),
  },
  equalizer: {
    topology: 'none',
    circuitModel: 'none',
    lowMidMinHz: param(0, 'NOT_APPLICABLE', 'Sin EQ incorporado'),
    lowMidMaxHz: param(0, 'NOT_APPLICABLE', 'Sin EQ incorporado'),
    midHighMinHz: param(0, 'NOT_APPLICABLE', 'Sin EQ incorporado'),
    midHighMaxHz: param(0, 'NOT_APPLICABLE', 'Sin EQ incorporado'),
    highShelfCornerHz: param(0, 'NOT_APPLICABLE', 'Sin EQ incorporado'),
    gainRangeDb: param(0, 'NOT_APPLICABLE', 'Sin EQ incorporado'),
    defaultQ: param(0, 'NOT_APPLICABLE', 'Sin EQ incorporado'),
  },
  busesAndInserts: {
    auxFormat: 'mono',
    machineBuses: ARIA_R504_BUSES,
    insertionPoints: ARIA_R504_INSERTION_POINTS,
  },
  recording: {
    supportedModes: ['four-channel', 'sync'],
    defaultMode: 'four-channel',
    maxSimultaneousRecordings: ARIA_R504_CAPABILITIES.maxSimultaneousRecordings,
    maxBouncesPerSession: 4,
    requireFourChannelPreErase: false,
    resolveRouting: (
      _mode: RecordingMode,
      channels: readonly { recArmed?: boolean }[],
      _availablePhysicalInputs: number
    ) => {
      const armedTrackIndices: Array<0 | 1 | 2 | 3> = [];
      const assignments: Array<{
        trackIndex: 0 | 1 | 2 | 3;
        sourceType: 'direct';
        contributingChannels: number[];
      }> = [];
      for (let i = 0; i < Math.min(4, channels.length); i++) {
        if (!channels[i]?.recArmed) continue;
        const trackIndex = i as 0 | 1 | 2 | 3;
        armedTrackIndices.push(trackIndex);
        assignments.push({ trackIndex, sourceType: 'direct', contributingChannels: [i] });
      }
      if (armedTrackIndices.length === 0) {
        return {
          valid: false,
          assignments: [],
          armedTrackIndices: [],
          error: 'ARIA R504: seleccioná al menos un canal en estado REC (1–4) antes de grabar.',
        };
      }
      return { valid: true, assignments, armedTrackIndices };
    },
  },
  controls: {
    channelCount: 4,
    trackCount: 4,
    hasConcentricOutPan: true,
    hasBounceBus: true,
    hasEq: false,
    hasFullMixer: false,
    hasMemoryStop: true,
    hasFootswitchPunchIn: true,
  },
  validationTargets: {
    publishedSnrDb: param(70, 'VERIFIED', 'Fourplay, One Two Testing (junio 1984): 70 dB a nivel de sistema con Aria NR; ponderación no declarada'),
    publishedSnrDbxIhfADb: param(0, 'NOT_APPLICABLE', 'No usa dbx'),
  },
  capabilities: ARIA_R504_CAPABILITIES,
} as unknown as PortastudioHardwareConfig;

export class AriaR504Machine implements Machine {
  public readonly capabilities = ARIA_R504_CAPABILITIES;
  public getMaxSimultaneousRecordings(mode: RecordingMode, availablePhysicalInputs: number): number {
    const cap = this.capabilities.maxSimultaneousRecordings[mode] ?? 4;
    return Math.max(0, Math.min(cap, Math.floor(availablePhysicalInputs)));
  }
}

export function createDefaultAriaR504SessionExtension(): AriaR504SystemSessionExtension {
  const makeCh = (channelNumber: 1 | 2 | 3 | 4) => ({
    channelNumber,
    mode: 'play' as const,
    inputSource: 'line' as const,
    inputLevel: 0.72,
    outputLevel: 0.75,
    pan: 0,
    loop: {
      uJointBridged: true,
      processorType: 'bypass' as const,
      params: {},
    },
  });
  return {
    schemaVersion: 1,
    powerOn: true,
    pitchFraction: 0,
    monitorSelect: 'mix',
    monitorLevel: 0.75,
    outputLevel: 0.75,
    memoryStopEnabled: false,
    counterZeroMeters: 0,
    footswitchClosed: false,
    activeCassetteProfileId: 'tdk-sa',
    channels: [makeCh(1), makeCh(2), makeCh(3), makeCh(4)],
  };
}
