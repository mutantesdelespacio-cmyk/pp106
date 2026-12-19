import type { UniversalProcessorType } from '../../dsp/effects/UniversalProcessorCatalog';
import type { StageMeterTelemetry } from '../../dsp/metering/ChannelMeter';
import type { MachineId } from '../Machine';

export type Mtr642ChannelNumber = 1 | 2 | 3 | 4 | 5 | 6;
export type Mtr642InputSource = 'mic' | 'line' | 'tape-return';
export type Mtr642Aux1Mode = 'pre' | 'post';

export type Mtr642VirtualFxInsertTarget =
  | 'ch-1'
  | 'ch-2'
  | 'ch-3'
  | 'ch-4'
  | 'ch-5'
  | 'ch-6'
  | 'group-12'
  | 'group-34'
  | 'master-stereo';

export type Mtr642ChannelInsertSlotIndex = 0 | 1 | 2;
export type Mtr642ChannelInsertStage = 'pre-eq' | 'post-eq-1' | 'post-eq-2';

/**
 * Slot individual fijo de inserción virtual C.A.S.E. en un canal del MTR 6-4-2.
 * Ubicaciones en la cadena de señal virtual:
 * - slotIndex 0 (`pre-eq`): INSERT 1 (PRE EQ)
 * - slotIndex 1 (`post-eq-1`): INSERT 2 (POST EQ 1, PRE FADER/PAN)
 * - slotIndex 2 (`post-eq-2`): INSERT 3 (POST EQ 2, PRE FADER/PAN)
 * Estrictamente independiente de los 6 conectores físicos traseros TRS (`insertStatus: 'PENDING'`).
 */
export interface Mtr642ChannelInsertSlotState {
  readonly slotIndex: Mtr642ChannelInsertSlotIndex;
  readonly stage: Mtr642ChannelInsertStage;
  /** `'bypass'` cuando el slot está vacío; cualquier procesador mono-compatible registrado cuando está cargado. */
  processorType: UniversalProcessorType;
  bypassed: boolean;
  params: Record<string, number>;
}

export type Mtr642MasterFxBusId = 'fx-a' | 'fx-b';

/**
 * Bus estéreo independiente de efectos del Master (FX A o FX B) del MTR 6-4-2,
 * alimentado en paralelo por los controles FX SEND A / FX SEND B de los 6 canales.
 * No duplica instancias por canal ni introduce realimentación hacia las entradas.
 */
export interface Mtr642MasterFxBusState {
  readonly busId: Mtr642MasterFxBusId;
  /** `'bypass'` cuando el bus está vacío; cualquier procesador estéreo-compatible registrado cuando está cargado. */
  processorType: UniversalProcessorType;
  bypassed: boolean;
  /** Silencia el retorno estéreo hacia el bus MASTER L/R de forma independiente al bypass del procesador. */
  returnMuted?: boolean;
  /** Nivel de retorno estéreo hacia el bus MASTER L/R (0..1). */
  returnLevel: number;
  params: Record<string, number>;
}

export type Mtr642MasterInsertSlotIndex = 0 | 1;

/**
 * Slot estéreo propio de inserción del Master (MASTER INSERT 1 / MASTER INSERT 2).
 * Independiente de los 3 inserts por canal y de los retornos estéreo paralelos FX A/B.
 * Posición en la cadena C.A.S.E. (igual que CutecMr402System / TapeCoreKernel):
 * MASTER BUS + FX RETURN A/B STEREO → STEREO MASTER FADER → MASTER INSERT 1 → MASTER INSERT 2 → MASTER OUTPUT.
 */
export interface Mtr642MasterInsertSlotState {
  readonly slotIndex: Mtr642MasterInsertSlotIndex;
  /** `'bypass'` cuando el slot está vacío; cualquier procesador estéreo-compatible registrado cuando está cargado. */
  processorType: UniversalProcessorType;
  bypassed: boolean;
  params: Record<string, number>;
}

/**
 * Inserto interno virtual de efectos C.A.S.E. gestionado desde el panel del MTR 6-4-2.
 * Es estrictamente una extensión virtual independiente: NO activa ni representa los
 * 6 conectores físicos traseros TRS (`insertStatus: 'PENDING'`).
 */
export interface Mtr642VirtualFxInsertSlot {
  id: string;
  label?: string;
  target: Mtr642VirtualFxInsertTarget;
  processorType: UniversalProcessorType;
  bypassed: boolean;
  params: Record<string, number>;
}

/**
 * Canal individual de la mezcladora MTR 6-4-2 (1984).
 * - Canales 1 y 2: fuentes externas (MIC / LINE -30 dB), AUX 1 con selector PRE/POST.
 * - Canales 3–6: MIC / retorno de cinta off-tape, salida TAPE LINE OUT hacia grabador,
 *   función TAPE CUE y MONITOR PAN independientes.
 * - PRE / EQ intercambiables (extensión modular C.A.S.E.): por defecto `'mtr-642'`
 *   original de fábrica, conmutable a cualquier módulo registrado compatible.
 * - 3 slots virtuales de inserción por canal (INSERT 1 PRE EQ, INSERT 2/3 POST EQ PRE FADER/PAN)
 *   y 2 envíos paralelos independientes hacia MASTER FX A / FX B (extensión virtual C.A.S.E.).
 * - Inserts físicos traseros TRS por canal: estrictamente PENDING (sin DSP ni conectores activos).
 */
export interface Mtr642ChannelState {
  channelNumber: Mtr642ChannelNumber;
  inputSource: Mtr642InputSource;
  /** Control MIC/LINE GAIN (0..42 dB aproximado en módulo original MTR 6-4-2). */
  gainDb: number;
  /** EQ fijo 3 bandas original MTR 6-4-2: LOW 80 Hz, MID 2 kHz, HIGH 12 kHz (±18 dB). */
  eqLowDb: number;
  eqMidDb: number;
  eqHighDb: number;
  /** Módulo PRE instalado en este canal (por defecto `'mtr-642'`). */
  preampModelId?: MachineId;
  /** Módulo EQ instalado en este canal (por defecto `'mtr-642'`). */
  eqModelId?: MachineId;
  /** Bypass opcional de la etapa PRE/EQ intercambiable. */
  preampBypassed?: boolean;
  eqBypassed?: boolean;
  /** Parámetros adaptativos cuando se instala un EQ intercambiable distinto de `'mtr-642'`. */
  eqLowMidFreqHz?: number;
  eqLowMidGainDb?: number;
  eqMidHighFreqHz?: number;
  eqMidHighGainDb?: number;
  /** Envío AUX 1 mono foldback/cue (0..1). */
  aux1Send: number;
  /** Selector PRE/POST para AUX 1 (canales 1 y 2). */
  aux1PrePost: Mtr642Aux1Mode;
  /** Función TAPE CUE y MONITOR PAN (canales 3–6). */
  tapeCueEnabled: boolean;
  tapeCueLevel: number;
  monitorPan: number; // -1..+1
  /** Envío AUX 2 post-fader mono (0..1). */
  aux2Send: number;
  /** Envío paralelo continuo independiente hacia MASTER FX A (0..1, post-fader). */
  fxSendA?: number;
  /** Envío paralelo continuo independiente hacia MASTER FX B (0..1, post-fader). */
  fxSendB?: number;
  /** 3 slots virtuales independientes de inserción por canal (INSERT 1/2/3). */
  channelInserts?: [
    Mtr642ChannelInsertSlotState,
    Mtr642ChannelInsertSlotState,
    Mtr642ChannelInsertSlotState,
  ];
  /** Panorama del canal (-1..+1). */
  pan: number;
  /** Asignaciones explícitas a grupos y bus estéreo. */
  assignGroup12: boolean;
  assignGroup34: boolean;
  assignStereoMix: boolean;
  /** Fader de 105 mm (0..1). */
  fader: number;
  /**
   * Estado de los 6 inserts físicos traseros TRS documentados por HSR (1984/1986).
   * Permanece estrictamente deshabilitado/PENDING hasta evidencia primaria verificable.
   */
  readonly insertStatus: 'PENDING';
}

export interface Mtr642Aux2ReturnState {
  level: number; // 0..1
  pan: number; // -1..+1
  assignGroup12: boolean;
  assignGroup34: boolean;
  assignStereoMix: boolean;
}

export interface Mtr642SessionState {
  readonly schemaVersion: 1;
  readonly mixerId: 'mtr-642';
  powerOn: boolean;
  channels: [
    Mtr642ChannelState,
    Mtr642ChannelState,
    Mtr642ChannelState,
    Mtr642ChannelState,
    Mtr642ChannelState,
    Mtr642ChannelState,
  ];
  aux1MasterLevel: number;
  aux2SendMasterLevel: number;
  aux2Return: Mtr642Aux2ReturnState;
  groupFaders: [number, number, number, number]; // 4 buses de grupo
  stereoMasterFader: number; // Bus principal estéreo L/R
  monitorLevel: number;
  phonesLevel: number; // PHONES estéreo
  phonesAux1Level: number; // PHONES AUX 1 mono
  /** MIX/PLAYBACK: true escucha 2 TRACK IN sin reconectar cables. */
  monitorPlayback2Track: boolean;
  /** Dos slots estéreo propios de inserción del Master (MASTER INSERT 1/2, post-fader). */
  masterInserts?: [Mtr642MasterInsertSlotState, Mtr642MasterInsertSlotState];
  /** Bus estéreo paralelo de efectos MASTER FX A (alimentado por FX SEND A de CH 1–6). */
  masterFxA?: Mtr642MasterFxBusState;
  /** Bus estéreo paralelo de efectos MASTER FX B (alimentado por FX SEND B de CH 1–6). */
  masterFxB?: Mtr642MasterFxBusState;
  /**
   * Insertos internos virtuales de efectos C.A.S.E. (separados de los 6 inserts
   * físicos traseros TRS que permanecen `PENDING`).
   */
  virtualFxInserts?: Mtr642VirtualFxInsertSlot[];
}

export interface Mtr642TelemetryData {
  /** LED rojo PPI de pico post-EQ documentado por canal. */
  ppiPeakLeds: [boolean, boolean, boolean, boolean, boolean, boolean];
  channelPostEqPeaks: [number, number, number, number, number, number];
  groupLevels: [number, number, number, number];
  stereoOutPeakL: number;
  stereoOutPeakR: number;
  /** 4 LED meters mono INPUT virtuales C.A.S.E. (CH 1–4 pre-EQ/pre-fader, filtrados por REC). */
  inputMeters?: [
    StageMeterTelemetry,
    StageMeterTelemetry,
    StageMeterTelemetry,
    StageMeterTelemetry,
  ];
  /** Estado REC armado efectivo aplicado a los 4 LED meters mono INPUT. */
  recArmedMask?: [boolean, boolean, boolean, boolean];
  /** LED meter estéreo MASTER virtual C.A.S.E. (dos columnas L/R independientes). */
  masterMeterL?: StageMeterTelemetry;
  masterMeterR?: StageMeterTelemetry;
}

