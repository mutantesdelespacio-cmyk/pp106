import { PROJECT_SAMPLE_RATE } from '../../audio/AudioStandard';
import {
  getDefaultParamsForProcessor,
  getDefaultParamsForRoute,
  getMonoInsertCatalog,
  getProcessorDescriptor,
  getStereoMasterCatalog,
  isProcessorCompatibleWithFormat,
  UniversalDspProcessorInstance,
  type StereoSamplePair,
  type UniversalProcessorDescriptor,
  type UniversalProcessorType,
} from '../../dsp/effects/UniversalProcessorCatalog';
import type { ChannelEqualizer } from '../../dsp/equalizers/ChannelEqualizer';
import { createChannelEqualizer } from '../../dsp/equalizers/ChannelEqualizerFactory';
import { EqMtr642 } from '../../dsp/equalizers/EqMtr642';
import {
  ChannelMeterAccumulator,
  createIdleStageMeterTelemetry,
  METER_CALIBRATION,
} from '../../dsp/metering/ChannelMeter';
import { PreampMtr642 } from '../../dsp/preamps/PreampMtr642';
import {
  createChannelPreamp,
  NOMINAL_0VU_INTERNAL,
  type ChannelPreamp,
} from '../../dsp/preamps/TascamPreamp';
import { defaultComponentRegistry } from '../components/InterchangeableComponentRegistry';
import {
  listEqualizerHardwareModules,
  listPreampHardwareModules,
} from '../HardwareModuleCatalog';
import { param, type MachineId } from '../Machine';
import type {
  EqualizerHardwareConfig,
  EqualizerTopology,
  PreampHardwareConfig,
} from '../MachineHardwareConfig';
import { defaultMachineRegistry } from '../MachineRegistry';
import type {
  Mtr642ChannelInsertSlotIndex,
  Mtr642ChannelInsertSlotState,
  Mtr642ChannelInsertStage,
  Mtr642ChannelNumber,
  Mtr642ChannelState,
  Mtr642MasterFxBusId,
  Mtr642MasterFxBusState,
  Mtr642MasterInsertSlotIndex,
  Mtr642MasterInsertSlotState,
  Mtr642SessionState,
  Mtr642TelemetryData,
  Mtr642VirtualFxInsertSlot,
  Mtr642VirtualFxInsertTarget,
} from './Mtr642Types';

export const MTR_642_MIXER_ID = 'mtr-642' as const;
export const MTR_642_DISPLAY_NAME = 'MTR 6-4-2 (1984)' as const;

export const MTR_642_SPEC = Object.freeze({
  mixerId: MTR_642_MIXER_ID,
  displayName: MTR_642_DISPLAY_NAME,
  releaseYear: param(1984, 'VERIFIED', 'Home & Studio Recording (junio 1984); E&MM (julio 1984)'),
  inputChannels: param(6, 'VERIFIED', '6 canales de entrada (CH 1–2 externos, CH 3–6 retornos de cinta)'),
  groupBuses: param(4, 'VERIFIED', '4 grupos de grabación (GROUP 1/2 y GROUP 3/4 con PAN)'),
  stereoMasterBuses: param(2, 'VERIFIED', '2 buses principales estéreo L/R'),
  faderLengthMm: param(105, 'VERIFIED', 'Faders de canal de 105 mm'),
  eqBands: param('LOW 80 Hz / MID 2 kHz / HIGH 12 kHz (~±15–18 dB)', 'APPROXIMATION', 'Home & Studio Recording (junio 1984) / OTT (mayo 1985): frecuencias verificadas; rango ~±15–18 dB (implementado ±18 dB)'),
  aux1Function: param('Foldback/cue mono (PRE/POST en CH 1–2; TAPE CUE en CH 3–6)', 'VERIFIED', 'Home & Studio Recording (junio 1984)'),
  aux2Function: param('Post-fader mono SEND / RETURN con PAN y asignación a grupos/estéreo', 'VERIFIED', 'Home & Studio Recording (junio 1984)'),
  metering: param('Red PPI peak LED post-EQ per channel (no physical VU meters). C.A.S.E. virtual adaptation adds 4 mono INPUT LED meters (CH 1–4 REC-gated) + 1 stereo MASTER LED meter (L/R).', 'VERIFIED', 'Home & Studio Recording (junio 1984)'),
  insertsStatus: param<null>(
    null,
    'PENDING',
    'Existencia de 6 puntos de inserción TRS por canal confirmada por HSR (1984/1986); punto exacto de inserción y normalización PENDING (deshabilitados en DSP y sin ruteo). Los insertos virtuales internos de efectos C.A.S.E. son independientes.'
  ),
  pflTalkback: param<null>(null, 'NOT_APPLICABLE', 'PFL y talkback no están documentados en la MTR 6-4-2'),
  sources: param(
    'Ian Gilby, "MTR 6-4-2 Mixer", Home & Studio Recording (junio 1984, muzines #4046); E&MM (julio 1984)',
    'VERIFIED',
    'Fuentes históricas consultadas'
  ),
});

export interface Mtr642PreampModuleOption {
  readonly modelId: MachineId;
  readonly shortName: string;
  readonly displayName: string;
  readonly releaseYear: number;
  readonly summary: string;
  readonly isFactoryOriginal: boolean;
  readonly config: PreampHardwareConfig | null;
}

export interface Mtr642EqModuleOption {
  readonly modelId: MachineId;
  readonly shortName: string;
  readonly displayName: string;
  readonly releaseYear: number;
  readonly topology: EqualizerTopology | 'three-band-fixed-mtr642';
  readonly summary: string;
  readonly isFactoryOriginal: boolean;
  readonly gainRangeDb: number;
  readonly config: EqualizerHardwareConfig | null;
}

export interface Mtr642ModuleCompatibilityResult<TConfig = unknown> {
  readonly compatible: boolean;
  readonly modelId: MachineId;
  readonly isFactoryOriginal: boolean;
  readonly reason: string;
  readonly config: TConfig | null;
  readonly shortName: string;
}

const MTR_642_FACTORY_PREAMP_OPTION: Mtr642PreampModuleOption = Object.freeze({
  modelId: MTR_642_MIXER_ID as unknown as MachineId,
  shortName: 'MTR 6-4-2',
  displayName: 'MTR 6-4-2 Original (1984)',
  releaseYear: 1984,
  summary: 'GAIN 0–42 dB · LINE pad −30 dB (CH 1–2) · Entrada 50 kΩ (original fábrica)',
  isFactoryOriginal: true,
  config: null,
});

const MTR_642_FACTORY_EQ_OPTION: Mtr642EqModuleOption = Object.freeze({
  modelId: MTR_642_MIXER_ID as unknown as MachineId,
  shortName: 'MTR 6-4-2',
  displayName: 'MTR 6-4-2 Original 3-Band (1984)',
  releaseYear: 1984,
  topology: 'three-band-fixed-mtr642',
  summary: '80 Hz / 2 kHz / 12 kHz ±18 dB (3 bandas fijas · original fábrica)',
  isFactoryOriginal: true,
  gainRangeDb: 18,
  config: null,
});

/**
 * Evalúa si un módulo PRE es compatible con los canales del MTR 6-4-2.
 * Mantiene `'mtr-642'` nativo y acepta únicamente módulos registrados, instalados y con DSP real.
 * Rechaza explícitamente IDs desconocidos o no registrados sin alterar otros modelos.
 */
export function evaluateMtr642PreampCompatibility(
  modelId?: string | null
): Mtr642ModuleCompatibilityResult<PreampHardwareConfig> {
  const normalized = typeof modelId === 'string' ? modelId.trim() : '';
  if (!normalized || normalized === MTR_642_MIXER_ID) {
    return {
      compatible: true,
      modelId: MTR_642_MIXER_ID as unknown as MachineId,
      isFactoryOriginal: true,
      reason: 'Módulo original de fábrica MTR 6-4-2.',
      config: null,
      shortName: 'MTR 6-4-2',
    };
  }
  const regDef = defaultComponentRegistry.resolveByModelOrComponentId('preamp', normalized);
  if (regDef && regDef.availability === 'installed' && regDef.preampConfig) {
    const machineMeta = regDef.originMachineId
      ? defaultMachineRegistry.getEntry(regDef.originMachineId)
      : undefined;
    return {
      compatible: true,
      modelId: regDef.modelId,
      isFactoryOriginal: false,
      reason: `Módulo PRE compatible registrado: ${regDef.shortName}.`,
      config: regDef.preampConfig,
      shortName: machineMeta?.hardwareConfig?.identity.shortName ?? regDef.shortName,
    };
  }
  const entry = defaultMachineRegistry.getEntry(normalized as MachineId);
  if (entry?.hardwareConfig && entry.implementationStatus === 'full-dsp') {
    return {
      compatible: true,
      modelId: entry.machineId,
      isFactoryOriginal: false,
      reason: `Módulo PRE compatible registrado: ${entry.hardwareConfig.identity.shortName}.`,
      config: entry.hardwareConfig.preamp,
      shortName: entry.hardwareConfig.identity.shortName,
    };
  }
  return {
    compatible: false,
    modelId: MTR_642_MIXER_ID as unknown as MachineId,
    isFactoryOriginal: true,
    reason: `Módulo PRE "${normalized}" incompatible o no registrado en C.A.S.E.; se conserva MTR 6-4-2 original.`,
    config: null,
    shortName: 'MTR 6-4-2',
  };
}

/**
 * Evalúa si un módulo EQ es compatible con los canales del MTR 6-4-2.
 * Rechaza `'none'`, IDs desconocidos o módulos sin DSP implementado.
 */
export function evaluateMtr642EqCompatibility(
  modelId?: string | null
): Mtr642ModuleCompatibilityResult<EqualizerHardwareConfig> {
  const normalized = typeof modelId === 'string' ? modelId.trim() : '';
  if (!normalized || normalized === MTR_642_MIXER_ID) {
    return {
      compatible: true,
      modelId: MTR_642_MIXER_ID as unknown as MachineId,
      isFactoryOriginal: true,
      reason: 'Módulo EQ 3 bandas original de fábrica MTR 6-4-2.',
      config: null,
      shortName: 'MTR 6-4-2',
    };
  }
  const regDef = defaultComponentRegistry.resolveByModelOrComponentId('equalizer', normalized);
  if (regDef && regDef.availability === 'installed' && regDef.equalizerConfig) {
    if (regDef.equalizerConfig.topology === 'none') {
      return {
        compatible: false,
        modelId: MTR_642_MIXER_ID as unknown as MachineId,
        isFactoryOriginal: true,
        reason: `El módulo EQ "${normalized}" no dispone de circuito de ecualización (topology: none).`,
        config: null,
        shortName: 'MTR 6-4-2',
      };
    }
    const machineMeta = regDef.originMachineId
      ? defaultMachineRegistry.getEntry(regDef.originMachineId)
      : undefined;
    return {
      compatible: true,
      modelId: regDef.modelId,
      isFactoryOriginal: false,
      reason: `Módulo EQ compatible registrado: ${regDef.shortName}.`,
      config: regDef.equalizerConfig,
      shortName: machineMeta?.hardwareConfig?.identity.shortName ?? regDef.shortName,
    };
  }
  const entry = defaultMachineRegistry.getEntry(normalized as MachineId);
  if (entry?.hardwareConfig && entry.implementationStatus === 'full-dsp') {
    if (entry.hardwareConfig.equalizer.topology === 'none') {
      return {
        compatible: false,
        modelId: MTR_642_MIXER_ID as unknown as MachineId,
        isFactoryOriginal: true,
        reason: `El modelo "${normalized}" no posee EQ integrado (topology: none).`,
        config: null,
        shortName: 'MTR 6-4-2',
      };
    }
    return {
      compatible: true,
      modelId: entry.machineId,
      isFactoryOriginal: false,
      reason: `Módulo EQ compatible registrado: ${entry.hardwareConfig.identity.shortName}.`,
      config: entry.hardwareConfig.equalizer,
      shortName: entry.hardwareConfig.identity.shortName,
    };
  }
  return {
    compatible: false,
    modelId: MTR_642_MIXER_ID as unknown as MachineId,
    isFactoryOriginal: true,
    reason: `Módulo EQ "${normalized}" incompatible o no registrado en C.A.S.E.; se conserva MTR 6-4-2 original.`,
    config: null,
    shortName: 'MTR 6-4-2',
  };
}

/**
 * Lista los módulos PRE seleccionables en MTR 6-4-2 (original primero, luego catálogo C.A.S.E.).
 */
export function listMtr642CompatiblePreampModules(): Mtr642PreampModuleOption[] {
  const registered = listPreampHardwareModules()
    .filter((mod) => (mod.modelId as string) !== MTR_642_MIXER_ID)
    .map<Mtr642PreampModuleOption>((mod) => ({
      modelId: mod.modelId,
      shortName: mod.shortName,
      displayName: mod.displayName,
      releaseYear: mod.releaseYear,
      summary: mod.summary,
      isFactoryOriginal: false,
      config: mod.config,
    }));
  return [MTR_642_FACTORY_PREAMP_OPTION, ...registered];
}

/**
 * Lista los módulos EQ seleccionables en MTR 6-4-2 (original 3-bandas primero, luego catálogo C.A.S.E.).
 */
export function listMtr642CompatibleEqModules(): Mtr642EqModuleOption[] {
  const registered = listEqualizerHardwareModules()
    .filter(
      (mod) =>
        (mod.modelId as string) !== MTR_642_MIXER_ID && mod.topology !== 'none'
    )
    .map<Mtr642EqModuleOption>((mod) => ({
      modelId: mod.modelId,
      shortName: mod.shortName,
      displayName: mod.displayName,
      releaseYear: mod.releaseYear,
      topology: mod.topology,
      summary: mod.summary,
      isFactoryOriginal: false,
      gainRangeDb: mod.config.gainRangeDb.value,
      config: mod.config,
    }));
  return [MTR_642_FACTORY_EQ_OPTION, ...registered];
}

export const MTR_642_VIRTUAL_FX_TARGETS: ReadonlyArray<{
  readonly id: Mtr642VirtualFxInsertTarget;
  readonly label: string;
}> = Object.freeze([
  { id: 'master-stereo', label: 'MASTER L/R' },
  { id: 'ch-1', label: 'CH 1' },
  { id: 'ch-2', label: 'CH 2' },
  { id: 'ch-3', label: 'CH 3' },
  { id: 'ch-4', label: 'CH 4' },
  { id: 'ch-5', label: 'CH 5' },
  { id: 'ch-6', label: 'CH 6' },
  { id: 'group-12', label: 'GRP 1/2' },
  { id: 'group-34', label: 'GRP 3/4' },
]);

export const MTR_642_CHANNEL_INSERT_STAGES: ReadonlyArray<{
  readonly slotIndex: Mtr642ChannelInsertSlotIndex;
  readonly stage: Mtr642ChannelInsertStage;
  readonly shortLabel: string;
  readonly label: string;
  readonly positionLabel: string;
}> = Object.freeze([
  {
    slotIndex: 0,
    stage: 'pre-eq',
    shortLabel: 'INS 1',
    label: 'INSERT 1',
    positionLabel: 'PRE EQ',
  },
  {
    slotIndex: 1,
    stage: 'post-eq-1',
    shortLabel: 'INS 2',
    label: 'INSERT 2',
    positionLabel: 'POST EQ 1',
  },
  {
    slotIndex: 2,
    stage: 'post-eq-2',
    shortLabel: 'INS 3',
    label: 'INSERT 3',
    positionLabel: 'POST EQ 2',
  },
]);

/**
 * Efectos compatibles del catálogo universal C.A.S.E. para los 3 slots mono por canal.
 * Excluye procesadores `stereo-only` y `'bypass'`.
 */
export function listMtr642ChannelInsertCatalog(): UniversalProcessorDescriptor[] {
  return getMonoInsertCatalog().filter((desc) => desc.type !== 'bypass');
}

/**
 * Efectos compatibles del catálogo universal C.A.S.E. para los buses estéreo MASTER FX A/B.
 * Excluye procesadores `mono-only` y `'bypass'`.
 */
export function listMtr642MasterFxCatalog(): UniversalProcessorDescriptor[] {
  return getStereoMasterCatalog().filter((desc) => desc.type !== 'bypass');
}

export function createDefaultMtr642ChannelInserts(): [
  Mtr642ChannelInsertSlotState,
  Mtr642ChannelInsertSlotState,
  Mtr642ChannelInsertSlotState,
] {
  return [
    { slotIndex: 0, stage: 'pre-eq', processorType: 'bypass', bypassed: false, params: {} },
    { slotIndex: 1, stage: 'post-eq-1', processorType: 'bypass', bypassed: false, params: {} },
    { slotIndex: 2, stage: 'post-eq-2', processorType: 'bypass', bypassed: false, params: {} },
  ];
}

export const MTR_642_MASTER_INSERT_SLOTS: ReadonlyArray<{
  readonly slotIndex: Mtr642MasterInsertSlotIndex;
  readonly shortLabel: string;
  readonly label: string;
}> = Object.freeze([
  { slotIndex: 0, shortLabel: 'M.INS 1', label: 'MASTER INSERT 1' },
  { slotIndex: 1, shortLabel: 'M.INS 2', label: 'MASTER INSERT 2' },
]);

export function createDefaultMtr642MasterInserts(): [
  Mtr642MasterInsertSlotState,
  Mtr642MasterInsertSlotState,
] {
  return [
    { slotIndex: 0, processorType: 'bypass', bypassed: false, params: {} },
    { slotIndex: 1, processorType: 'bypass', bypassed: false, params: {} },
  ];
}

export function createDefaultMtr642MasterFxBus(
  busId: Mtr642MasterFxBusId
): Mtr642MasterFxBusState {
  return {
    busId,
    processorType: 'bypass',
    bypassed: false,
    returnMuted: false,
    returnLevel: 0.75,
    params: {},
  };
}

function normalizeProcessorParams(
  processorType: UniversalProcessorType,
  rawParams: unknown,
  routeKind: 'insert' | 'parallel-fx'
): Record<string, number> {
  if (processorType === 'bypass') return {};
  const defaults = getDefaultParamsForRoute(processorType, routeKind);
  const out: Record<string, number> = { ...defaults };
  if (rawParams && typeof rawParams === 'object') {
    for (const [k, v] of Object.entries(rawParams as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        out[k] = v;
      }
    }
  }
  return out;
}

export function normalizeMtr642ChannelInserts(
  raw: unknown
): [
  Mtr642ChannelInsertSlotState,
  Mtr642ChannelInsertSlotState,
  Mtr642ChannelInsertSlotState,
] {
  const defaults = createDefaultMtr642ChannelInserts();
  const arr = Array.isArray(raw) ? raw : [];
  const normOne = (idx: Mtr642ChannelInsertSlotIndex): Mtr642ChannelInsertSlotState => {
    const def = defaults[idx];
    const item = arr[idx];
    if (!item || typeof item !== 'object') return def;
    const obj = item as Record<string, unknown>;
    const rawType =
      typeof obj.processorType === 'string' && obj.processorType.trim().length > 0
        ? (obj.processorType.trim() as UniversalProcessorType)
        : ('bypass' as UniversalProcessorType);
    const desc = rawType === 'bypass' ? null : getProcessorDescriptor(rawType);
    const isValid =
      Boolean(desc) &&
      desc!.type === rawType &&
      isProcessorCompatibleWithFormat(desc!, 'mono');
    const processorType: UniversalProcessorType = isValid ? rawType : 'bypass';
    return {
      slotIndex: idx,
      stage: def.stage,
      processorType,
      bypassed: Boolean(obj.bypassed),
      params: normalizeProcessorParams(processorType, obj.params, 'insert'),
    };
  };
  return [normOne(0), normOne(1), normOne(2)];
}

export function normalizeMtr642MasterInserts(
  raw: unknown
): [Mtr642MasterInsertSlotState, Mtr642MasterInsertSlotState] {
  const defaults = createDefaultMtr642MasterInserts();
  const arr = Array.isArray(raw) ? raw : [];
  const normOne = (idx: Mtr642MasterInsertSlotIndex): Mtr642MasterInsertSlotState => {
    const def = defaults[idx];
    const item = arr[idx];
    if (!item || typeof item !== 'object') return def;
    const obj = item as Record<string, unknown>;
    const rawType =
      typeof obj.processorType === 'string' && obj.processorType.trim().length > 0
        ? (obj.processorType.trim() as UniversalProcessorType)
        : ('bypass' as UniversalProcessorType);
    const desc = rawType === 'bypass' ? null : getProcessorDescriptor(rawType);
    const isValid =
      Boolean(desc) &&
      desc!.type === rawType &&
      isProcessorCompatibleWithFormat(desc!, 'stereo');
    const processorType: UniversalProcessorType = isValid ? rawType : 'bypass';
    return {
      slotIndex: idx,
      processorType,
      bypassed: Boolean(obj.bypassed),
      params: normalizeProcessorParams(processorType, obj.params, 'insert'),
    };
  };
  return [normOne(0), normOne(1)];
}

export function normalizeMtr642MasterFxBus(
  raw: unknown,
  busId: Mtr642MasterFxBusId
): Mtr642MasterFxBusState {
  const def = createDefaultMtr642MasterFxBus(busId);
  if (!raw || typeof raw !== 'object') return def;
  const obj = raw as Record<string, unknown>;
  const rawType =
    typeof obj.processorType === 'string' && obj.processorType.trim().length > 0
      ? (obj.processorType.trim() as UniversalProcessorType)
      : ('bypass' as UniversalProcessorType);
  const desc = rawType === 'bypass' ? null : getProcessorDescriptor(rawType);
  const isValid =
    Boolean(desc) &&
    desc!.type === rawType &&
    isProcessorCompatibleWithFormat(desc!, 'stereo');
  const processorType: UniversalProcessorType = isValid ? rawType : 'bypass';
  const rawRet = obj.returnLevel;
  const returnLevel =
    typeof rawRet === 'number' && Number.isFinite(rawRet)
      ? Math.max(0, Math.min(1, rawRet))
      : def.returnLevel;
  return {
    busId,
    processorType,
    bypassed: Boolean(obj.bypassed),
    returnMuted: Boolean(obj.returnMuted),
    returnLevel,
    params: normalizeProcessorParams(processorType, obj.params, 'parallel-fx'),
  };
}

export function createIdleMtr642Telemetry(): Mtr642TelemetryData {
  return {
    ppiPeakLeds: [false, false, false, false, false, false],
    channelPostEqPeaks: [0, 0, 0, 0, 0, 0],
    groupLevels: [0, 0, 0, 0],
    stereoOutPeakL: 0,
    stereoOutPeakR: 0,
    inputMeters: [
      createIdleStageMeterTelemetry(),
      createIdleStageMeterTelemetry(),
      createIdleStageMeterTelemetry(),
      createIdleStageMeterTelemetry(),
    ],
    recArmedMask: [false, false, false, false],
    masterMeterL: createIdleStageMeterTelemetry(),
    masterMeterR: createIdleStageMeterTelemetry(),
  };
}

function fader105mmToGain(level01: number): number {
  const c = Math.max(0, Math.min(1, Number.isFinite(level01) ? level01 : 0));
  if (c <= 0.002) return 0;
  return Math.pow(c / 0.75, 1.7);
}

function equalPowerPan(pan: number): [number, number] {
  const p = Math.max(-1, Math.min(1, Number.isFinite(pan) ? pan : 0));
  const angle = ((p + 1) * 0.5) * (Math.PI * 0.5);
  return [Math.cos(angle), Math.sin(angle)];
}

function isValidVirtualFxTarget(v: unknown): v is Mtr642VirtualFxInsertTarget {
  return (
    v === 'ch-1' ||
    v === 'ch-2' ||
    v === 'ch-3' ||
    v === 'ch-4' ||
    v === 'ch-5' ||
    v === 'ch-6' ||
    v === 'group-12' ||
    v === 'group-34' ||
    v === 'master-stereo'
  );
}

export function normalizeMtr642VirtualFxInserts(
  raw: unknown
): Mtr642VirtualFxInsertSlot[] {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set<string>();
  const out: Mtr642VirtualFxInsertSlot[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawId = typeof obj.id === 'string' && obj.id.trim().length > 0 ? obj.id.trim() : `mtr-vfx-${i + 1}`;
    const id = seenIds.has(rawId) ? `${rawId}-${i + 1}` : rawId;
    seenIds.add(id);
    const target: Mtr642VirtualFxInsertTarget = isValidVirtualFxTarget(obj.target)
      ? obj.target
      : 'master-stereo';
    const rawType =
      typeof obj.processorType === 'string' && obj.processorType.trim().length > 0
        ? (obj.processorType.trim() as UniversalProcessorType)
        : ('bypass' as UniversalProcessorType);
    const desc = getProcessorDescriptor(rawType);
    const processorType: UniversalProcessorType = desc ? rawType : 'bypass';
    const defaults = getDefaultParamsForProcessor(processorType);
    const params: Record<string, number> = { ...defaults };
    if (obj.params && typeof obj.params === 'object') {
      for (const [k, v] of Object.entries(obj.params as Record<string, unknown>)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          params[k] = v;
        }
      }
    }
    out.push({
      id,
      ...(typeof obj.label === 'string' && obj.label.trim().length > 0
        ? { label: obj.label.trim() }
        : {}),
      target,
      processorType,
      bypassed: Boolean(obj.bypassed),
      params,
    });
  }
  return out;
}

export function createDefaultMtr642SessionState(): Mtr642SessionState {
  const makeCh = (channelNumber: Mtr642ChannelNumber): Mtr642ChannelState => {
    const isTapeReturn = channelNumber >= 3;
    return {
      channelNumber,
      inputSource: isTapeReturn ? 'tape-return' : 'line',
      gainDb: isTapeReturn ? 0 : 30, // Compensates published -30 dB line pad on CH 1–2
      eqLowDb: 0,
      eqMidDb: 0,
      eqHighDb: 0,
      preampModelId: MTR_642_MIXER_ID as unknown as MachineId,
      eqModelId: MTR_642_MIXER_ID as unknown as MachineId,
      preampBypassed: false,
      eqBypassed: false,
      eqLowMidFreqHz: 80,
      eqLowMidGainDb: 0,
      eqMidHighFreqHz: 12000,
      eqMidHighGainDb: 0,
      aux1Send: 0,
      aux1PrePost: 'pre',
      tapeCueEnabled: isTapeReturn,
      tapeCueLevel: isTapeReturn ? 0.65 : 0,
      monitorPan: channelNumber === 3 || channelNumber === 5 ? -0.4 : channelNumber === 4 || channelNumber === 6 ? 0.4 : 0,
      aux2Send: 0,
      fxSendA: 0,
      fxSendB: 0,
      channelInserts: createDefaultMtr642ChannelInserts(),
      pan: 0,
      assignGroup12: false,
      assignGroup34: false,
      // Conveniencia UX de asignación explícita; en hardware (OTT mayo 1985) los buses pueden salir simultáneamente
      assignStereoMix: true,
      fader: 0.75,
      insertStatus: 'PENDING',
    };
  };

  return {
    schemaVersion: 1,
    mixerId: 'mtr-642',
    powerOn: true,
    channels: [makeCh(1), makeCh(2), makeCh(3), makeCh(4), makeCh(5), makeCh(6)],
    aux1MasterLevel: 0.75,
    aux2SendMasterLevel: 0.75,
    aux2Return: {
      level: 0.75,
      pan: 0,
      assignGroup12: false,
      assignGroup34: false,
      assignStereoMix: true,
    },
    groupFaders: [0.75, 0.75, 0.75, 0.75],
    stereoMasterFader: 0.75,
    monitorLevel: 0.75,
    phonesLevel: 0.75,
    phonesAux1Level: 0.75,
    monitorPlayback2Track: false,
    masterInserts: createDefaultMtr642MasterInserts(),
    masterFxA: createDefaultMtr642MasterFxBus('fx-a'),
    masterFxB: createDefaultMtr642MasterFxBus('fx-b'),
    virtualFxInserts: [],
  };
}

export interface Mtr642StepInputs {
  /** External MIC/LINE inputs on CH 1–2 (and MIC inputs on CH 3–6 when not switched to tape-return). */
  channelInputs: readonly [number, number, number, number, number, number];
  /** Dedicated 4 off-tape returns feeding channels 3, 4, 5 and 6 (from recorder LINE OUT 1..4). */
  tapeReturns: readonly [number, number, number, number];
  /** Mono AUX 2 RETURN jack (external shared effect return). */
  aux2ReturnIn: number;
  /** Stereo 2 TRACK IN return (listened via MIX/PLAYBACK switch without repatching). */
  twoTrackInL: number;
  twoTrackInR: number;
}

export interface Mtr642StepOutputs {
  /** Four individual TAPE LINE OUT jacks feeding recorder record inputs 1..4. */
  tapeLineOut: [number, number, number, number];
  /** Main stereo mix bus L/R (STEREO OUTPUT). */
  stereoOutL: number;
  stereoOutR: number;
  /** Stereo MONITOR OUTPUT L/R (input mix + tape cue or 2 TRACK IN). */
  monitorOutL: number;
  monitorOutR: number;
  /** Stereo PHONES output. */
  phonesOutL: number;
  phonesOutR: number;
  /** Mono PHONES AUX 1 foldback output. */
  phonesAux1Out: number;
  /** Mono AUX 1 OUT foldback/cue output. */
  aux1Out: number;
  /** Mono AUX 2 SEND post-fader output. */
  aux2SendOut: number;
}

interface ActiveVirtualFxEntry {
  id: string;
  target: Mtr642VirtualFxInsertTarget;
  processorType: UniversalProcessorType;
  bypassed: boolean;
  instance: UniversalDspProcessorInstance;
}

/**
 * Unidad DSP independiente **MTR 6-4-2 (1984)**.
 * Arquitectura real: 6 canales de entrada → 4 buses de grupo + 2 buses principales estéreo.
 * - Canales 1–2: fuentes externas (MIC / LINE -30 dB), AUX 1 PRE/POST.
 * - Canales 3–6: retornos de cinta off-tape + TAPE CUE + MONITOR PAN.
 * - Extensiones virtuales C.A.S.E. independientes:
 *   - PRE / EQ intercambiables por canal (original `'mtr-642'` siempre recuperable).
 *   - 4 LED meters mono INPUT (CH 1–4 pre-EQ/pre-fader, filtrados por estado REC armado).
 *   - 1 LED meter estéreo MASTER (columnas L/R independientes).
 *   - Insertos internos virtuales de efectos (`virtualFxInserts`).
 * - Inserts físicos traseros TRS por canal: estrictamente deshabilitados / PENDING.
 */
export class Mtr642MixerUnit {
  public readonly mixerId = MTR_642_MIXER_ID;
  public readonly sampleRate: number;
  private state: Mtr642SessionState;

  // Original factory MTR 6-4-2 preamps & 3-band EQs (always preserved & recoverable)
  private readonly basePreamps: [
    PreampMtr642,
    PreampMtr642,
    PreampMtr642,
    PreampMtr642,
    PreampMtr642,
    PreampMtr642,
  ];
  private readonly baseEqs: [EqMtr642, EqMtr642, EqMtr642, EqMtr642, EqMtr642, EqMtr642];

  // Interchangeable foreign PRE / EQ per-channel caches (lazy, zero leak, zero alloc in audio loop)
  private readonly foreignPreampCaches: [
    Map<string, ChannelPreamp>,
    Map<string, ChannelPreamp>,
    Map<string, ChannelPreamp>,
    Map<string, ChannelPreamp>,
    Map<string, ChannelPreamp>,
    Map<string, ChannelPreamp>,
  ];
  private readonly foreignEqCaches: [
    Map<string, ChannelEqualizer>,
    Map<string, ChannelEqualizer>,
    Map<string, ChannelEqualizer>,
    Map<string, ChannelEqualizer>,
    Map<string, ChannelEqualizer>,
    Map<string, ChannelEqualizer>,
  ];
  private readonly activeForeignPreamps: [
    ChannelPreamp | null,
    ChannelPreamp | null,
    ChannelPreamp | null,
    ChannelPreamp | null,
    ChannelPreamp | null,
    ChannelPreamp | null,
  ] = [null, null, null, null, null, null];
  private readonly activeForeignEqs: [
    ChannelEqualizer | null,
    ChannelEqualizer | null,
    ChannelEqualizer | null,
    ChannelEqualizer | null,
    ChannelEqualizer | null,
    ChannelEqualizer | null,
  ] = [null, null, null, null, null, null];
  private readonly activePreampIds: [string, string, string, string, string, string] = [
    MTR_642_MIXER_ID,
    MTR_642_MIXER_ID,
    MTR_642_MIXER_ID,
    MTR_642_MIXER_ID,
    MTR_642_MIXER_ID,
    MTR_642_MIXER_ID,
  ];
  private readonly activeEqIds: [string, string, string, string, string, string] = [
    MTR_642_MIXER_ID,
    MTR_642_MIXER_ID,
    MTR_642_MIXER_ID,
    MTR_642_MIXER_ID,
    MTR_642_MIXER_ID,
    MTR_642_MIXER_ID,
  ];
  private readonly preampBypassedFlags: [boolean, boolean, boolean, boolean, boolean, boolean] = [
    false,
    false,
    false,
    false,
    false,
    false,
  ];
  private readonly eqBypassedFlags: [boolean, boolean, boolean, boolean, boolean, boolean] = [
    false,
    false,
    false,
    false,
    false,
    false,
  ];

  // Fixed 3 independent virtual insert slots per channel (6 × 3 matrix, zero accidental sharing)
  private readonly chInsertInstances: [
    [
      UniversalDspProcessorInstance | null,
      UniversalDspProcessorInstance | null,
      UniversalDspProcessorInstance | null,
    ],
    [
      UniversalDspProcessorInstance | null,
      UniversalDspProcessorInstance | null,
      UniversalDspProcessorInstance | null,
    ],
    [
      UniversalDspProcessorInstance | null,
      UniversalDspProcessorInstance | null,
      UniversalDspProcessorInstance | null,
    ],
    [
      UniversalDspProcessorInstance | null,
      UniversalDspProcessorInstance | null,
      UniversalDspProcessorInstance | null,
    ],
    [
      UniversalDspProcessorInstance | null,
      UniversalDspProcessorInstance | null,
      UniversalDspProcessorInstance | null,
    ],
    [
      UniversalDspProcessorInstance | null,
      UniversalDspProcessorInstance | null,
      UniversalDspProcessorInstance | null,
    ],
  ] = [
    [null, null, null],
    [null, null, null],
    [null, null, null],
    [null, null, null],
    [null, null, null],
    [null, null, null],
  ];
  private readonly chInsertActiveFlags: [
    [boolean, boolean, boolean],
    [boolean, boolean, boolean],
    [boolean, boolean, boolean],
    [boolean, boolean, boolean],
    [boolean, boolean, boolean],
    [boolean, boolean, boolean],
  ] = [
    [false, false, false],
    [false, false, false],
    [false, false, false],
    [false, false, false],
    [false, false, false],
    [false, false, false],
  ];
  private readonly chFxSendA: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
  private readonly chFxSendB: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];

  // Independent stereo Master inserts (MASTER INSERT 1 & MASTER INSERT 2, post-fader)
  private readonly masterInsertInstances: [
    UniversalDspProcessorInstance | null,
    UniversalDspProcessorInstance | null,
  ] = [null, null];
  private readonly masterInsertActiveFlags: [boolean, boolean] = [false, false];

  // Independent parallel stereo Master FX A & B buses (wet-only parallel returns)
  private masterFxAInstance: UniversalDspProcessorInstance | null = null;
  private masterFxBInstance: UniversalDspProcessorInstance | null = null;
  private masterFxAActive = false;
  private masterFxBActive = false;
  private masterFxAReturnGain = 0;
  private masterFxBReturnGain = 0;

  // Virtual internal FX inserts (legacy list, one independent DSP instance per slot ID)
  private readonly virtualFxMap = new Map<string, ActiveVirtualFxEntry>();
  private readonly chFxSlots: [
    UniversalDspProcessorInstance[],
    UniversalDspProcessorInstance[],
    UniversalDspProcessorInstance[],
    UniversalDspProcessorInstance[],
    UniversalDspProcessorInstance[],
    UniversalDspProcessorInstance[],
  ] = [[], [], [], [], [], []];
  private group12FxSlots: UniversalDspProcessorInstance[] = [];
  private group34FxSlots: UniversalDspProcessorInstance[] = [];
  private masterFxSlots: UniversalDspProcessorInstance[] = [];
  private readonly fxStereoScratch: StereoSamplePair = { left: 0, right: 0 };

  // Metering: documented post-EQ red PPI LEDs + C.A.S.E. virtual 4x mono INPUT + stereo MASTER L/R
  private readonly postEqPeaks: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
  private readonly ppiLeds: [boolean, boolean, boolean, boolean, boolean, boolean] = [false, false, false, false, false, false];
  private readonly groupLevels: [number, number, number, number] = [0, 0, 0, 0];
  private readonly inputMeterAccumulators: [
    ChannelMeterAccumulator,
    ChannelMeterAccumulator,
    ChannelMeterAccumulator,
    ChannelMeterAccumulator,
  ];
  private readonly recArmedMask: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  private readonly masterMeterL: ChannelMeterAccumulator;
  private readonly masterMeterR: ChannelMeterAccumulator;
  private stereoPeakL = 0;
  private stereoPeakR = 0;

  private readonly stepOut: Mtr642StepOutputs = {
    tapeLineOut: [0, 0, 0, 0],
    stereoOutL: 0,
    stereoOutR: 0,
    monitorOutL: 0,
    monitorOutR: 0,
    phonesOutL: 0,
    phonesOutR: 0,
    phonesAux1Out: 0,
    aux1Out: 0,
    aux2SendOut: 0,
  };
  private disposed = false;

  constructor(options?: { sampleRate?: number; initialState?: Mtr642SessionState }) {
    this.sampleRate = Math.max(8000, options?.sampleRate ?? PROJECT_SAMPLE_RATE);
    this.state = options?.initialState
      ? structuredClone(options.initialState)
      : createDefaultMtr642SessionState();
    this.basePreamps = [
      new PreampMtr642(0, false, 0, this.sampleRate),
      new PreampMtr642(0, false, 1, this.sampleRate),
      new PreampMtr642(0, false, 2, this.sampleRate),
      new PreampMtr642(0, false, 3, this.sampleRate),
      new PreampMtr642(0, false, 4, this.sampleRate),
      new PreampMtr642(0, false, 5, this.sampleRate),
    ];
    this.baseEqs = [
      new EqMtr642(this.sampleRate),
      new EqMtr642(this.sampleRate),
      new EqMtr642(this.sampleRate),
      new EqMtr642(this.sampleRate),
      new EqMtr642(this.sampleRate),
      new EqMtr642(this.sampleRate),
    ];
    this.foreignPreampCaches = [
      new Map(),
      new Map(),
      new Map(),
      new Map(),
      new Map(),
      new Map(),
    ];
    this.foreignEqCaches = [
      new Map(),
      new Map(),
      new Map(),
      new Map(),
      new Map(),
      new Map(),
    ];
    this.inputMeterAccumulators = [
      new ChannelMeterAccumulator(this.sampleRate),
      new ChannelMeterAccumulator(this.sampleRate),
      new ChannelMeterAccumulator(this.sampleRate),
      new ChannelMeterAccumulator(this.sampleRate),
    ];
    this.masterMeterL = new ChannelMeterAccumulator(this.sampleRate);
    this.masterMeterR = new ChannelMeterAccumulator(this.sampleRate);
    this.applyState(this.state, true);
  }

  public getState(): Mtr642SessionState {
    return structuredClone(this.state);
  }

  public getActivePreampModelId(channelIndex: number): string {
    return this.activePreampIds[channelIndex] ?? MTR_642_MIXER_ID;
  }

  public getActiveEqModelId(channelIndex: number): string {
    return this.activeEqIds[channelIndex] ?? MTR_642_MIXER_ID;
  }

  public getVirtualFxInstanceCount(): number {
    return this.virtualFxMap.size;
  }

  public getChannelInsertInstanceCount(): number {
    let count = 0;
    for (let i = 0; i < 6; i++) {
      for (let s = 0; s < 3; s++) {
        if (this.chInsertInstances[i][s] !== null) count++;
      }
    }
    return count;
  }

  public getChannelInsertInstanceRef(
    channelIndex: number,
    slotIndex: Mtr642ChannelInsertSlotIndex
  ): UniversalDspProcessorInstance | null {
    return this.chInsertInstances[channelIndex]?.[slotIndex] ?? null;
  }

  public getMasterInsertInstanceCount(): number {
    return (
      (this.masterInsertInstances[0] !== null ? 1 : 0) +
      (this.masterInsertInstances[1] !== null ? 1 : 0)
    );
  }

  public getMasterInsertInstanceRef(
    slotIndex: Mtr642MasterInsertSlotIndex
  ): UniversalDspProcessorInstance | null {
    return this.masterInsertInstances[slotIndex] ?? null;
  }

  public hasMasterFxAInstance(): boolean {
    return this.masterFxAInstance !== null;
  }

  public hasMasterFxBInstance(): boolean {
    return this.masterFxBInstance !== null;
  }

  public getMasterFxAInstanceRef(): UniversalDspProcessorInstance | null {
    return this.masterFxAInstance;
  }

  public getMasterFxBInstanceRef(): UniversalDspProcessorInstance | null {
    return this.masterFxBInstance;
  }

  /**
   * Actualiza el estado REC armado efectivo (canales 1–4) utilizado por los
   * 4 LED meters mono INPUT virtuales C.A.S.E.
   */
  public setRecArmedMask(
    ch1: boolean,
    ch2: boolean,
    ch3: boolean,
    ch4: boolean
  ): void {
    this.recArmedMask[0] = Boolean(ch1);
    this.recArmedMask[1] = Boolean(ch2);
    this.recArmedMask[2] = Boolean(ch3);
    this.recArmedMask[3] = Boolean(ch4);
  }

  public setRecArmedMaskArray(mask: readonly [boolean, boolean, boolean, boolean]): void {
    this.recArmedMask[0] = Boolean(mask[0]);
    this.recArmedMask[1] = Boolean(mask[1]);
    this.recArmedMask[2] = Boolean(mask[2]);
    this.recArmedMask[3] = Boolean(mask[3]);
  }

  private getOrCreateForeignPreamp(
    channelIdx: number,
    modelId: MachineId,
    config: PreampHardwareConfig
  ): ChannelPreamp {
    const cache = this.foreignPreampCaches[channelIdx];
    let inst = cache.get(modelId);
    if (!inst) {
      inst = createChannelPreamp(this.sampleRate, config, channelIdx);
      cache.set(modelId, inst);
    }
    return inst;
  }

  private getOrCreateForeignEq(
    channelIdx: number,
    modelId: MachineId,
    config: EqualizerHardwareConfig
  ): ChannelEqualizer {
    const cache = this.foreignEqCaches[channelIdx];
    let inst = cache.get(modelId);
    if (!inst) {
      inst = createChannelEqualizer(this.sampleRate, config);
      cache.set(modelId, inst);
    }
    return inst;
  }

  private syncVirtualFxInserts(rawSlots: unknown, immediate: boolean): Mtr642VirtualFxInsertSlot[] {
    const normalized = normalizeMtr642VirtualFxInserts(rawSlots);
    const keepIds = new Set<string>();

    this.chFxSlots[0].length = 0;
    this.chFxSlots[1].length = 0;
    this.chFxSlots[2].length = 0;
    this.chFxSlots[3].length = 0;
    this.chFxSlots[4].length = 0;
    this.chFxSlots[5].length = 0;
    this.group12FxSlots = [];
    this.group34FxSlots = [];
    this.masterFxSlots = [];

    for (let i = 0; i < normalized.length; i++) {
      const slot = normalized[i];
      keepIds.add(slot.id);
      let entry = this.virtualFxMap.get(slot.id);
      if (!entry) {
        entry = {
          id: slot.id,
          target: slot.target,
          processorType: slot.processorType,
          bypassed: slot.bypassed,
          instance: new UniversalDspProcessorInstance(
            this.sampleRate,
            slot.processorType,
            slot.params
          ),
        };
        entry.instance.configure(slot.processorType, slot.params, slot.bypassed, true);
        this.virtualFxMap.set(slot.id, entry);
      } else {
        entry.target = slot.target;
        entry.processorType = slot.processorType;
        entry.bypassed = slot.bypassed;
        // Preserves delay/reverb tails when processorType is unchanged
        entry.instance.configure(slot.processorType, slot.params, slot.bypassed, immediate);
      }

      if (!slot.bypassed && slot.processorType !== 'bypass') {
        switch (slot.target) {
          case 'ch-1':
            this.chFxSlots[0].push(entry.instance);
            break;
          case 'ch-2':
            this.chFxSlots[1].push(entry.instance);
            break;
          case 'ch-3':
            this.chFxSlots[2].push(entry.instance);
            break;
          case 'ch-4':
            this.chFxSlots[3].push(entry.instance);
            break;
          case 'ch-5':
            this.chFxSlots[4].push(entry.instance);
            break;
          case 'ch-6':
            this.chFxSlots[5].push(entry.instance);
            break;
          case 'group-12':
            this.group12FxSlots.push(entry.instance);
            break;
          case 'group-34':
            this.group34FxSlots.push(entry.instance);
            break;
          case 'master-stereo':
            this.masterFxSlots.push(entry.instance);
            break;
        }
      }
    }

    // Dispose/remove deleted slots cleanly (no stale references or leaked state)
    for (const [id, entry] of this.virtualFxMap.entries()) {
      if (!keepIds.has(id)) {
        entry.instance.reset();
        this.virtualFxMap.delete(id);
      }
    }

    return normalized;
  }

  private syncChannelInsertSlot(
    channelIdx: number,
    slotIdx: Mtr642ChannelInsertSlotIndex,
    slot: Mtr642ChannelInsertSlotState,
    immediate: boolean
  ): void {
    const existing = this.chInsertInstances[channelIdx][slotIdx];
    if (slot.processorType === 'bypass') {
      if (existing) {
        existing.reset();
        this.chInsertInstances[channelIdx][slotIdx] = null;
      }
      this.chInsertActiveFlags[channelIdx][slotIdx] = false;
      return;
    }

    let inst = existing;
    if (!inst) {
      inst = new UniversalDspProcessorInstance(
        this.sampleRate,
        slot.processorType,
        slot.params
      );
      inst.configure(slot.processorType, slot.params, slot.bypassed, true);
      this.chInsertInstances[channelIdx][slotIdx] = inst;
    } else {
      inst.configure(slot.processorType, slot.params, slot.bypassed, immediate);
    }
    this.chInsertActiveFlags[channelIdx][slotIdx] = !slot.bypassed;
  }

  private syncMasterInsertSlot(
    slotIdx: Mtr642MasterInsertSlotIndex,
    slot: Mtr642MasterInsertSlotState,
    immediate: boolean
  ): void {
    const existing = this.masterInsertInstances[slotIdx];
    if (slot.processorType === 'bypass') {
      if (existing) {
        existing.reset();
        this.masterInsertInstances[slotIdx] = null;
      }
      this.masterInsertActiveFlags[slotIdx] = false;
      return;
    }

    let inst = existing;
    if (!inst) {
      inst = new UniversalDspProcessorInstance(
        this.sampleRate,
        slot.processorType,
        slot.params
      );
      inst.configure(slot.processorType, slot.params, slot.bypassed, true);
      this.masterInsertInstances[slotIdx] = inst;
    } else {
      inst.configure(slot.processorType, slot.params, slot.bypassed, immediate);
    }
    this.masterInsertActiveFlags[slotIdx] = !slot.bypassed;
  }

  private syncMasterFxBus(
    busId: Mtr642MasterFxBusId,
    bus: Mtr642MasterFxBusState,
    immediate: boolean
  ): void {
    const isA = busId === 'fx-a';
    const existing = isA ? this.masterFxAInstance : this.masterFxBInstance;
    const retGain = bus.returnLevel <= 0.001 ? 0 : Math.max(0, Math.min(1, bus.returnLevel));

    if (bus.processorType === 'bypass') {
      if (existing) {
        existing.reset();
      }
      if (isA) {
        this.masterFxAInstance = null;
        this.masterFxAActive = false;
        this.masterFxAReturnGain = 0;
      } else {
        this.masterFxBInstance = null;
        this.masterFxBActive = false;
        this.masterFxBReturnGain = 0;
      }
      return;
    }

    let inst = existing;
    if (!inst) {
      inst = new UniversalDspProcessorInstance(
        this.sampleRate,
        bus.processorType,
        bus.params
      );
      inst.setParallelWetOnly(true);
      inst.configure(bus.processorType, bus.params, bus.bypassed, true);
    } else {
      inst.setParallelWetOnly(true);
      inst.configure(bus.processorType, bus.params, bus.bypassed, immediate);
    }

    // Muting the stereo return silences wet output without modifying processor bypass or params
    const active = !bus.bypassed && !bus.returnMuted && retGain > 0;
    if (isA) {
      this.masterFxAInstance = inst;
      this.masterFxAActive = active;
      this.masterFxAReturnGain = retGain;
    } else {
      this.masterFxBInstance = inst;
      this.masterFxBActive = active;
      this.masterFxBReturnGain = retGain;
    }
  }

  public applyState(next: Mtr642SessionState, immediate = false): void {
    const cloned = structuredClone(next);
    cloned.virtualFxInserts = this.syncVirtualFxInserts(cloned.virtualFxInserts, immediate);
    cloned.masterInserts = normalizeMtr642MasterInserts(cloned.masterInserts);
    this.syncMasterInsertSlot(0, cloned.masterInserts[0], immediate);
    this.syncMasterInsertSlot(1, cloned.masterInserts[1], immediate);
    cloned.masterFxA = normalizeMtr642MasterFxBus(cloned.masterFxA, 'fx-a');
    cloned.masterFxB = normalizeMtr642MasterFxBus(cloned.masterFxB, 'fx-b');
    this.syncMasterFxBus('fx-a', cloned.masterFxA, immediate);
    this.syncMasterFxBus('fx-b', cloned.masterFxB, immediate);
    this.state = cloned;

    for (let i = 0; i < 6; i++) {
      const ch = this.state.channels[i];
      // Strictly keep all 6 physical rear TRS inserts disabled/PENDING regardless of external input
      (ch as { insertStatus: 'PENDING' }).insertStatus = 'PENDING';
      this.preampBypassedFlags[i] = Boolean(ch.preampBypassed);
      this.eqBypassedFlags[i] = Boolean(ch.eqBypassed);

      // Sync continuous FX SEND A / B levels (0..1; <= 0.001 clamps cleanly to exact 0)
      const sendA = typeof ch.fxSendA === 'number' && Number.isFinite(ch.fxSendA) ? Math.max(0, Math.min(1, ch.fxSendA)) : 0;
      const sendB = typeof ch.fxSendB === 'number' && Number.isFinite(ch.fxSendB) ? Math.max(0, Math.min(1, ch.fxSendB)) : 0;
      ch.fxSendA = sendA;
      ch.fxSendB = sendB;
      this.chFxSendA[i] = sendA <= 0.001 ? 0 : sendA;
      this.chFxSendB[i] = sendB <= 0.001 ? 0 : sendB;

      // Sync 3 independent virtual insert slots per channel (INSERT 1/2/3)
      const normInserts = normalizeMtr642ChannelInserts(ch.channelInserts);
      ch.channelInserts = normInserts;
      this.syncChannelInsertSlot(i, 0, normInserts[0], immediate);
      this.syncChannelInsertSlot(i, 1, normInserts[1], immediate);
      this.syncChannelInsertSlot(i, 2, normInserts[2], immediate);

      // ── PREAMP RESOLUTION ──
      const preEval = evaluateMtr642PreampCompatibility(ch.preampModelId);
      const isLinePad = (i === 0 || i === 1) && ch.inputSource === 'line';
      if (preEval.isFactoryOriginal || !preEval.config) {
        ch.preampModelId = MTR_642_MIXER_ID as unknown as MachineId;
        this.activePreampIds[i] = MTR_642_MIXER_ID;
        this.activeForeignPreamps[i] = null;
        this.basePreamps[i].setGainDb(ch.gainDb, immediate);
        this.basePreamps[i].setLinePadActive(isLinePad, immediate);
      } else {
        ch.preampModelId = preEval.modelId;
        this.activePreampIds[i] = preEval.modelId;
        const foreignPre = this.getOrCreateForeignPreamp(i, preEval.modelId, preEval.config);
        const maxTrim = preEval.config.trimRangeDb.value;
        foreignPre.setTrimDb(Math.max(0, Math.min(maxTrim, ch.gainDb)), immediate);
        this.activeForeignPreamps[i] = foreignPre;
      }

      // ── EQUALIZER RESOLUTION ──
      const eqEval = evaluateMtr642EqCompatibility(ch.eqModelId);
      if (eqEval.isFactoryOriginal || !eqEval.config) {
        ch.eqModelId = MTR_642_MIXER_ID as unknown as MachineId;
        this.activeEqIds[i] = MTR_642_MIXER_ID;
        this.activeForeignEqs[i] = null;
        this.baseEqs[i].setBands(ch.eqLowDb, ch.eqMidDb, ch.eqHighDb, immediate);
      } else {
        ch.eqModelId = eqEval.modelId;
        this.activeEqIds[i] = eqEval.modelId;
        const foreignEq = this.getOrCreateForeignEq(i, eqEval.modelId, eqEval.config);
        const cfg = eqEval.config;
        const limit = cfg.gainRangeDb.value;
        const lowGain = Math.max(-limit, Math.min(limit, ch.eqLowMidGainDb ?? ch.eqLowDb));
        const highGain = Math.max(-limit, Math.min(limit, ch.eqMidHighGainDb ?? ch.eqHighDb));
        const isFixed =
          cfg.topology === 'two-band-shelving' ||
          cfg.topology === 'two-band-bass-treble' ||
          cfg.topology === 'two-band-shelf-peak' ||
          cfg.topology === 'single-band-high-shelf';
        const lowFreq = isFixed
          ? cfg.lowShelfCornerHz?.value ?? 100
          : Math.max(
              cfg.lowMidMinHz.value,
              Math.min(cfg.lowMidMaxHz.value, ch.eqLowMidFreqHz ?? 250)
            );
        const highFreq = isFixed
          ? cfg.highPeakCenterHz?.value ?? cfg.highShelfCornerHz?.value ?? 10000
          : Math.max(
              cfg.midHighMinHz.value,
              Math.min(cfg.midHighMaxHz.value, ch.eqMidHighFreqHz ?? 3000)
            );
        foreignEq.update(lowFreq, lowGain, highFreq, highGain, immediate);
        this.activeForeignEqs[i] = foreignEq;
      }
    }
  }

  public reset(): void {
    for (let i = 0; i < 6; i++) {
      this.basePreamps[i].reset();
      this.baseEqs[i].reset();
      for (const p of this.foreignPreampCaches[i].values()) p.reset();
      for (const e of this.foreignEqCaches[i].values()) e.reset();
      for (let s = 0; s < 3; s++) {
        this.chInsertInstances[i][s]?.reset();
      }
      this.postEqPeaks[i] = 0;
      this.ppiLeds[i] = false;
    }
    this.masterInsertInstances[0]?.reset();
    this.masterInsertInstances[1]?.reset();
    this.masterFxAInstance?.reset();
    this.masterFxBInstance?.reset();
    for (const entry of this.virtualFxMap.values()) {
      entry.instance.reset();
    }
    for (let i = 0; i < 4; i++) {
      this.inputMeterAccumulators[i].reset();
      this.groupLevels[i] = 0;
    }
    this.masterMeterL.reset();
    this.masterMeterR.reset();
    this.stereoPeakL = 0;
    this.stereoPeakR = 0;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.reset();
    for (let i = 0; i < 6; i++) {
      this.foreignPreampCaches[i].clear();
      this.foreignEqCaches[i].clear();
      this.activeForeignPreamps[i] = null;
      this.activeForeignEqs[i] = null;
      this.chFxSlots[i].length = 0;
      for (let s = 0; s < 3; s++) {
        this.chInsertInstances[i][s] = null;
        this.chInsertActiveFlags[i][s] = false;
      }
    }
    this.masterInsertInstances[0] = null;
    this.masterInsertInstances[1] = null;
    this.masterInsertActiveFlags[0] = false;
    this.masterInsertActiveFlags[1] = false;
    this.masterFxAInstance = null;
    this.masterFxBInstance = null;
    this.masterFxAActive = false;
    this.masterFxBActive = false;
    this.masterFxAReturnGain = 0;
    this.masterFxBReturnGain = 0;
    this.group12FxSlots = [];
    this.group34FxSlots = [];
    this.masterFxSlots = [];
    this.virtualFxMap.clear();
    this.disposed = true;
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public processSample(inputs: Mtr642StepInputs, includeNoise = true): Mtr642StepOutputs {
    if (!this.state.powerOn || this.disposed) {
      this.stepOut.tapeLineOut[0] = 0;
      this.stepOut.tapeLineOut[1] = 0;
      this.stepOut.tapeLineOut[2] = 0;
      this.stepOut.tapeLineOut[3] = 0;
      this.stepOut.stereoOutL = 0;
      this.stepOut.stereoOutR = 0;
      this.stepOut.monitorOutL = 0;
      this.stepOut.monitorOutR = 0;
      this.stepOut.phonesOutL = 0;
      this.stepOut.phonesOutR = 0;
      this.stepOut.phonesAux1Out = 0;
      this.stepOut.aux1Out = 0;
      this.stepOut.aux2SendOut = 0;
      for (let i = 0; i < 4; i++) {
        this.inputMeterAccumulators[i].processSample(0, false);
      }
      this.masterMeterL.processSample(0, false);
      this.masterMeterR.processSample(0, false);
      this.stereoPeakL = 0;
      this.stereoPeakR = 0;
      return this.stepOut;
    }

    let g1 = 0;
    let g2 = 0;
    let g3 = 0;
    let g4 = 0;
    let stL = 0;
    let stR = 0;
    let fxASumL = 0;
    let fxASumR = 0;
    let fxBSumL = 0;
    let fxBSumR = 0;
    let aux1Sum = 0;
    let aux2Sum = 0;
    let cueL = 0;
    let cueR = 0;

    const ppiThreshold = NOMINAL_0VU_INTERNAL * 2.5; // Post-EQ peak indicator threshold (~+8 dB over 0 VU)
    const clipThreshold = METER_CALIBRATION.digital0DbfsInternal;

    // 4 mono INPUT LED meters (CH 1–4): strictly measure real raw INPUT pre-EQ/pre-fader, gated by REC armed state
    for (let i = 0; i < 4; i++) {
      const armed = this.recArmedMask[i];
      const rawInputSig = armed ? inputs.channelInputs[i] : 0;
      this.inputMeterAccumulators[i].processSample(
        rawInputSig,
        armed && Math.abs(rawInputSig) >= clipThreshold
      );
    }

    for (let i = 0; i < 6; i++) {
      const ch = this.state.channels[i];
      const isTapeCh = i >= 2;
      const rawIn =
        isTapeCh && ch.inputSource === 'tape-return'
          ? inputs.tapeReturns[i - 2]
          : inputs.channelInputs[i];

      let preOut: number;
      if (this.preampBypassedFlags[i]) {
        preOut = rawIn;
      } else {
        const foreignPre = this.activeForeignPreamps[i];
        preOut = foreignPre
          ? foreignPre.processSample(rawIn, true)
          : this.basePreamps[i].processSample(rawIn, includeNoise);
      }

      // 6 physical rear TRS channel inserts remain strictly disabled while insertStatus === 'PENDING'

      // Virtual INSERT 1 (PRE EQ) — skipped with zero alteration when empty/bypassed
      const chIns = this.chInsertInstances[i];
      const chInsActive = this.chInsertActiveFlags[i];
      if (chInsActive[0] && chIns[0]) {
        preOut = chIns[0].processMono(preOut);
      }

      let eqOut: number;
      if (this.eqBypassedFlags[i]) {
        eqOut = preOut;
      } else {
        const foreignEq = this.activeForeignEqs[i];
        eqOut = foreignEq
          ? foreignEq.processSample(preOut)
          : this.baseEqs[i].processSample(preOut);
      }

      // Post-EQ red PPI peak LED per channel (authentic tap immediately after EQ)
      const absPostEq = Math.abs(eqOut);
      this.postEqPeaks[i] = absPostEq > this.postEqPeaks[i] ? absPostEq : this.postEqPeaks[i] * 0.9992;
      this.ppiLeds[i] = this.postEqPeaks[i] >= ppiThreshold;

      // Virtual INSERT 2 (POST EQ 1, PRE FADER/PAN)
      if (chInsActive[1] && chIns[1]) {
        eqOut = chIns[1].processMono(eqOut);
      }
      // Virtual INSERT 3 (POST EQ 2, PRE FADER/PAN)
      if (chInsActive[2] && chIns[2]) {
        eqOut = chIns[2].processMono(eqOut);
      }

      // Legacy virtual internal FX inserts targeted to this channel (mono, post-EQ, pre-fader)
      const chFx = this.chFxSlots[i];
      for (let f = 0; f < chFx.length; f++) {
        eqOut = chFx[f].processMono(eqOut);
      }

      const faderGain = fader105mmToGain(ch.fader);
      const postFader = eqOut * faderGain;

      // AUX 1: PRE/POST on CH 1–2; TAPE CUE off-tape monitoring on CH 3–6
      if (!isTapeCh) {
        const aux1Src = ch.aux1PrePost === 'pre' ? eqOut : postFader;
        aux1Sum += aux1Src * fader105mmToGain(ch.aux1Send);
      } else if (ch.tapeCueEnabled) {
        const cueSig = inputs.tapeReturns[i - 2] * fader105mmToGain(ch.tapeCueLevel);
        const [mL, mR] = equalPowerPan(ch.monitorPan);
        cueL += cueSig * mL;
        cueR += cueSig * mR;
        // Tape cue also feeds mono foldback AUX 1 when enabled
        aux1Sum += cueSig * fader105mmToGain(ch.aux1Send);
      }

      // AUX 2: fixed post-fader mono send
      aux2Sum += postFader * fader105mmToGain(ch.aux2Send);

      // Explicit group and stereo mix bus routing (pan steers odd/even within each pair)
      const [pL, pR] = equalPowerPan(ch.pan);
      const sendAGain = this.chFxSendA[i];
      if (sendAGain > 0) {
        fxASumL += postFader * pL * sendAGain;
        fxASumR += postFader * pR * sendAGain;
      }
      const sendBGain = this.chFxSendB[i];
      if (sendBGain > 0) {
        fxBSumL += postFader * pL * sendBGain;
        fxBSumR += postFader * pR * sendBGain;
      }

      if (ch.assignGroup12) {
        g1 += postFader * pL;
        g2 += postFader * pR;
      }
      if (ch.assignGroup34) {
        g3 += postFader * pL;
        g4 += postFader * pR;
      }
      if (ch.assignStereoMix) {
        stL += postFader * pL;
        stR += postFader * pR;
      }
    }

    // AUX 2 RETURN mono -> assignable to groups 1/2, 3/4 and/or stereo mix via AUX 2 PAN
    const ret = this.state.aux2Return;
    const retSig = inputs.aux2ReturnIn * fader105mmToGain(ret.level);
    const [rL, rR] = equalPowerPan(ret.pan);
    if (ret.assignGroup12) {
      g1 += retSig * rL;
      g2 += retSig * rR;
    }
    if (ret.assignGroup34) {
      g3 += retSig * rL;
      g4 += retSig * rR;
    }
    if (ret.assignStereoMix) {
      stL += retSig * rL;
      stR += retSig * rR;
    }

    // Virtual internal FX inserts targeted to GROUP 1/2 or GROUP 3/4
    const fxOut = this.fxStereoScratch;
    for (let f = 0; f < this.group12FxSlots.length; f++) {
      this.group12FxSlots[f].processStereo(g1, g2, fxOut);
      g1 = fxOut.left;
      g2 = fxOut.right;
    }
    for (let f = 0; f < this.group34FxSlots.length; f++) {
      this.group34FxSlots[f].processStereo(g3, g4, fxOut);
      g3 = fxOut.left;
      g4 = fxOut.right;
    }

    // Four group master faders -> TAPE LINE OUT 1..4
    const gf = this.state.groupFaders;
    const tOut1 = g1 * fader105mmToGain(gf[0]);
    const tOut2 = g2 * fader105mmToGain(gf[1]);
    const tOut3 = g3 * fader105mmToGain(gf[2]);
    const tOut4 = g4 * fader105mmToGain(gf[3]);

    this.stepOut.tapeLineOut[0] = tOut1;
    this.stepOut.tapeLineOut[1] = tOut2;
    this.stepOut.tapeLineOut[2] = tOut3;
    this.stepOut.tapeLineOut[3] = tOut4;

    this.groupLevels[0] = Math.abs(tOut1);
    this.groupLevels[1] = Math.abs(tOut2);
    this.groupLevels[2] = Math.abs(tOut3);
    this.groupLevels[3] = Math.abs(tOut4);

    // Parallel stereo returns from MASTER FX A & FX B (wet-only; zero feedback into channels)
    if (this.masterFxAActive && this.masterFxAInstance && this.masterFxAReturnGain > 0) {
      this.masterFxAInstance.processStereo(fxASumL, fxASumR, fxOut);
      stL += fxOut.left * this.masterFxAReturnGain;
      stR += fxOut.right * this.masterFxAReturnGain;
    }
    if (this.masterFxBActive && this.masterFxBInstance && this.masterFxBReturnGain > 0) {
      this.masterFxBInstance.processStereo(fxBSumL, fxBSumR, fxOut);
      stL += fxOut.left * this.masterFxBReturnGain;
      stR += fxOut.right * this.masterFxBReturnGain;
    }

    // Legacy virtual internal FX inserts targeted to MASTER L/R (stereo, pre-master fader)
    for (let f = 0; f < this.masterFxSlots.length; f++) {
      this.masterFxSlots[f].processStereo(stL, stR, fxOut);
      stL = fxOut.left;
      stR = fxOut.right;
    }

    // Stereo master bus L/R → MASTER INSERT 1 → MASTER INSERT 2 → MASTER OUTPUT
    // Matches C.A.S.E. convention (CutecMr402System / TapeCoreKernel): post-fader stereo inserts
    const stMasterGain = fader105mmToGain(this.state.stereoMasterFader);
    let finalStL = stL * stMasterGain;
    let finalStR = stR * stMasterGain;
    if (this.masterInsertActiveFlags[0] && this.masterInsertInstances[0]) {
      this.masterInsertInstances[0].processStereo(finalStL, finalStR, fxOut);
      finalStL = fxOut.left;
      finalStR = fxOut.right;
    }
    if (this.masterInsertActiveFlags[1] && this.masterInsertInstances[1]) {
      this.masterInsertInstances[1].processStereo(finalStL, finalStR, fxOut);
      finalStL = fxOut.left;
      finalStR = fxOut.right;
    }
    this.stepOut.stereoOutL = finalStL;
    this.stepOut.stereoOutR = finalStR;
    this.stereoPeakL = Math.abs(finalStL);
    this.stereoPeakR = Math.abs(finalStR);

    // Independent stereo MASTER LED meter (never summed mono, zero audio alteration)
    this.masterMeterL.processSample(finalStL, this.stereoPeakL >= clipThreshold);
    this.masterMeterR.processSample(finalStR, this.stereoPeakR >= clipThreshold);

    // AUX outputs
    const aux1Out = aux1Sum * fader105mmToGain(this.state.aux1MasterLevel);
    const aux2SendOut = aux2Sum * fader105mmToGain(this.state.aux2SendMasterLevel);
    this.stepOut.aux1Out = aux1Out;
    this.stepOut.aux2SendOut = aux2SendOut;

    // MIX / PLAYBACK switch lets operator monitor 2 TRACK IN without repatching
    const monSrcL = this.state.monitorPlayback2Track ? inputs.twoTrackInL : finalStL + cueL;
    const monSrcR = this.state.monitorPlayback2Track ? inputs.twoTrackInR : finalStR + cueR;
    const monGain = fader105mmToGain(this.state.monitorLevel);
    const phonesGain = fader105mmToGain(this.state.phonesLevel);
    const phonesAux1Gain = fader105mmToGain(this.state.phonesAux1Level);

    this.stepOut.monitorOutL = monSrcL * monGain;
    this.stepOut.monitorOutR = monSrcR * monGain;
    this.stepOut.phonesOutL = monSrcL * phonesGain;
    this.stepOut.phonesOutR = monSrcR * phonesGain;
    this.stepOut.phonesAux1Out = aux1Out * phonesAux1Gain;

    return this.stepOut;
  }

  public fillTelemetry(target: Mtr642TelemetryData): Mtr642TelemetryData {
    for (let i = 0; i < 6; i++) {
      target.ppiPeakLeds[i] = this.ppiLeds[i];
      target.channelPostEqPeaks[i] = this.postEqPeaks[i];
    }
    for (let g = 0; g < 4; g++) {
      target.groupLevels[g] = this.groupLevels[g];
    }
    target.stereoOutPeakL = this.stereoPeakL;
    target.stereoOutPeakR = this.stereoPeakR;
    if (!target.inputMeters) {
      target.inputMeters = [
        createIdleStageMeterTelemetry(),
        createIdleStageMeterTelemetry(),
        createIdleStageMeterTelemetry(),
        createIdleStageMeterTelemetry(),
      ];
    }
    if (!target.recArmedMask) {
      target.recArmedMask = [false, false, false, false];
    }
    for (let i = 0; i < 4; i++) {
      this.inputMeterAccumulators[i].fillSnapshot(target.inputMeters[i]);
      target.recArmedMask[i] = this.recArmedMask[i];
    }
    if (!target.masterMeterL) {
      target.masterMeterL = createIdleStageMeterTelemetry();
    }
    if (!target.masterMeterR) {
      target.masterMeterR = createIdleStageMeterTelemetry();
    }
    this.masterMeterL.fillSnapshot(target.masterMeterL);
    this.masterMeterR.fillSnapshot(target.masterMeterR);
    return target;
  }
}

