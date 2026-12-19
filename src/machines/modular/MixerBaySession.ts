import { MAX_PHYSICAL_AUDIO_CHANNELS } from '../../audio/AudioStandard';
import type { MachineId } from '../Machine';
import { createDefaultAriaR504SessionExtension } from '../ariaR504/AriaR504Config';
import type {
  AriaR504ChannelMode,
  AriaR504InputSource,
  AriaR504MonitorSelect,
  AriaR504SystemSessionExtension,
} from '../ariaR504/AriaR504Types';
import {
  createDefaultMtr642SessionState,
  evaluateMtr642EqCompatibility,
  evaluateMtr642PreampCompatibility,
  MTR_642_MIXER_ID,
  normalizeMtr642ChannelInserts,
  normalizeMtr642MasterFxBus,
  normalizeMtr642MasterInserts,
  normalizeMtr642VirtualFxInserts,
} from '../mtr642/Mtr642MixerUnit';
import type { Mtr642SessionState } from '../mtr642/Mtr642Types';
import {
  createDefaultMm30SessionState,
  type Mm30ChannelInputSource,
  type Mm30SessionState,
} from '../yamahaMt44/Mm30MixerUnit';
import {
  findConnectionProfile,
  resolveConnectionProfile,
} from './MixerConnectionProfiles';
import {
  isRegisteredMixerId,
  type RegisteredMixerId,
} from './MixerRegistry';

export type MixerBayResolutionStatus =
  | 'ok'
  | 'detached'
  | 'missing-mixer'
  | 'invalid-profile'
  | 'pending-integration';

/**
 * Estado persistente independiente de **C.A.S.E. MIXER BAY**.
 * Conserva por separado el estado de cada grabador y de cada mixer para que
 * desconectar o intercambiar mixers nunca destruya parámetros, automatizaciones
 * ni configuraciones previas.
 */
export interface MixerBaySessionState {
  readonly schemaVersion: 1;
  activeRecorderId: MachineId;
  activeMixerId: RegisteredMixerId | null;
  activeConnectionProfileId: string | null;
  ariaR504State: AriaR504SystemSessionExtension;
  mtr642State: Mtr642SessionState;
  yamahaMm30State: Mm30SessionState;
  unresolvedMixerId?: string | null;
  resolutionStatus?: MixerBayResolutionStatus;
  resolutionMessage?: string | null;
}

export type MixerExchangeTransportState =
  | 'STOP'
  | 'PLAY'
  | 'RECORD'
  | 'PAUSE'
  | 'REWIND'
  | 'FAST_FORWARD'
  | 'PUNCH'
  | (string & {});

export interface MixerExchangeGuardContext {
  readonly transportState: MixerExchangeTransportState;
  readonly punchActive?: boolean;
  readonly offlineMixdownActive?: boolean;
  readonly realtimeMixdownActive?: boolean;
  readonly pendingTransition?: boolean;
}

export type MixerExchangeGuardCode =
  | 'ALLOWED'
  | 'BLOCKED_PLAY'
  | 'BLOCKED_RECORD'
  | 'BLOCKED_PUNCH'
  | 'BLOCKED_OFFLINE_MIXDOWN'
  | 'BLOCKED_REALTIME_MIXDOWN'
  | 'BLOCKED_TRANSPORT_ACTIVE';

export interface MixerExchangeGuardResult {
  readonly allowed: boolean;
  readonly code: MixerExchangeGuardCode;
  readonly reason: string;
}

/**
 * Política centralizada de seguridad para conectar, desconectar o sustituir mixers.
 * Únicamente permite cambios topológicos en estado `STOP` sin punch ni mixdown activos.
 */
export function evaluateMixerExchangeSafety(
  ctx: MixerExchangeGuardContext
): MixerExchangeGuardResult {
  if (ctx.offlineMixdownActive) {
    return {
      allowed: false,
      code: 'BLOCKED_OFFLINE_MIXDOWN',
      reason: 'Intercambio bloqueado: hay un mixdown offline en curso.',
    };
  }
  if (ctx.realtimeMixdownActive) {
    return {
      allowed: false,
      code: 'BLOCKED_REALTIME_MIXDOWN',
      reason: 'Intercambio bloqueado: hay una grabación de mixdown en tiempo real en curso.',
    };
  }
  if (ctx.punchActive || ctx.transportState === 'PUNCH') {
    return {
      allowed: false,
      code: 'BLOCKED_PUNCH',
      reason: 'Intercambio bloqueado: PUNCH activo. Detené el transporte antes de cambiar la mixer.',
    };
  }
  if (ctx.transportState === 'RECORD') {
    return {
      allowed: false,
      code: 'BLOCKED_RECORD',
      reason: 'Intercambio bloqueado durante RECORD. Detené la grabación antes de cambiar la mixer.',
    };
  }
  if (ctx.transportState === 'PLAY') {
    return {
      allowed: false,
      code: 'BLOCKED_PLAY',
      reason: 'Intercambio bloqueado durante PLAY. Detené el transporte antes de cambiar la mixer.',
    };
  }
  if (ctx.pendingTransition || ctx.transportState !== 'STOP') {
    return {
      allowed: false,
      code: 'BLOCKED_TRANSPORT_ACTIVE',
      reason: `Intercambio bloqueado: el transporte no está en STOP (estado actual: ${ctx.transportState}).`,
    };
  }
  return {
    allowed: true,
    code: 'ALLOWED',
    reason: 'Transporte en STOP; intercambio de mixer permitido.',
  };
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v)
    ? Math.max(min, Math.min(max, v))
    : fallback;
}

export function normalizeAriaR504State(raw: unknown): AriaR504SystemSessionExtension {
  const fallback = createDefaultAriaR504SessionExtension();
  if (!raw || typeof raw !== 'object') {
    return fallback;
  }
  const obj = raw as Partial<AriaR504SystemSessionExtension>;
  const rawChannels = Array.isArray(obj.channels) ? obj.channels : [];
  const normCh = (idx: 0 | 1 | 2 | 3): AriaR504SystemSessionExtension['channels'][number] => {
    const def = fallback.channels[idx];
    const entry = (rawChannels[idx] ?? {}) as Partial<
      AriaR504SystemSessionExtension['channels'][number]
    >;
    const mode: AriaR504ChannelMode =
      entry.mode === 'rec' || entry.mode === 'send' ? entry.mode : 'play';
    const inputSource: AriaR504InputSource =
      entry.inputSource === 'mic' ? 'mic' : 'line';
    const loopObj =
      entry.loop && typeof entry.loop === 'object' ? entry.loop : def.loop;
    return {
      channelNumber: (idx + 1) as 1 | 2 | 3 | 4,
      mode,
      inputSource,
      inputLevel: clampNum(entry.inputLevel, 0, 1, def.inputLevel),
      outputLevel: clampNum(entry.outputLevel, 0, 1, def.outputLevel),
      pan: clampNum(entry.pan, -1, 1, def.pan),
      loop: {
        uJointBridged: loopObj.uJointBridged !== false,
        processorType:
          typeof loopObj.processorType === 'string' && loopObj.processorType.trim().length > 0
            ? (loopObj.processorType as AriaR504SystemSessionExtension['channels'][number]['loop']['processorType'])
            : def.loop.processorType,
        params:
          loopObj.params && typeof loopObj.params === 'object'
            ? { ...loopObj.params }
            : {},
      },
    };
  };

  const monitorSelect: AriaR504MonitorSelect =
    obj.monitorSelect === 1 ||
    obj.monitorSelect === 2 ||
    obj.monitorSelect === 3 ||
    obj.monitorSelect === 4
      ? obj.monitorSelect
      : 'mix';

  return {
    schemaVersion: 1,
    powerOn: obj.powerOn !== false,
    pitchFraction: clampNum(obj.pitchFraction, -0.1, 0.1, fallback.pitchFraction),
    monitorSelect,
    monitorLevel: clampNum(obj.monitorLevel, 0, 1, fallback.monitorLevel),
    outputLevel: clampNum(obj.outputLevel, 0, 1, fallback.outputLevel),
    memoryStopEnabled: Boolean(obj.memoryStopEnabled),
    counterZeroMeters: clampNum(obj.counterZeroMeters, 0, 500, fallback.counterZeroMeters),
    // Safety invariant: loaded sessions never boot with momentary footswitch held closed
    footswitchClosed: false,
    activeCassetteProfileId:
      typeof obj.activeCassetteProfileId === 'string' && obj.activeCassetteProfileId.trim().length > 0
        ? obj.activeCassetteProfileId.trim()
        : fallback.activeCassetteProfileId,
    channels: [normCh(0), normCh(1), normCh(2), normCh(3)],
  };
}

export function normalizeMtr642State(raw: unknown): Mtr642SessionState {
  const fallback = createDefaultMtr642SessionState();
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawChannels = Array.isArray(obj.channels) ? obj.channels : [];
  const rawGroupFaders = Array.isArray(obj.groupFaders) ? obj.groupFaders : [];
  const rawAux2Ret =
    obj.aux2Return && typeof obj.aux2Return === 'object'
      ? (obj.aux2Return as Record<string, unknown>)
      : {};

  const normCh = (idx: 0 | 1 | 2 | 3 | 4 | 5) => {
    const def = fallback.channels[idx];
    const entry =
      rawChannels[idx] && typeof rawChannels[idx] === 'object'
        ? (rawChannels[idx] as Record<string, unknown>)
        : {};
    const isTapeCh = idx >= 2;
    const rawSrc = entry.inputSource;
    const inputSource: 'mic' | 'line' | 'tape-return' = isTapeCh
      ? rawSrc === 'mic'
        ? 'mic'
        : 'tape-return'
      : rawSrc === 'mic'
      ? 'mic'
      : 'line';

    const rawPreId =
      typeof entry.preampModelId === 'string' && entry.preampModelId.trim().length > 0
        ? entry.preampModelId.trim()
        : MTR_642_MIXER_ID;
    const preCheck = evaluateMtr642PreampCompatibility(rawPreId);
    const rawEqId =
      typeof entry.eqModelId === 'string' && entry.eqModelId.trim().length > 0
        ? entry.eqModelId.trim()
        : MTR_642_MIXER_ID;
    const eqCheck = evaluateMtr642EqCompatibility(rawEqId);

    const maxGainDb = preCheck.config
      ? Math.max(42, preCheck.config.trimRangeDb.value)
      : 42;

    return {
      channelNumber: def.channelNumber,
      inputSource,
      gainDb: clampNum(entry.gainDb, 0, maxGainDb, def.gainDb),
      eqLowDb: clampNum(entry.eqLowDb, -18, 18, def.eqLowDb),
      eqMidDb: clampNum(entry.eqMidDb, -18, 18, def.eqMidDb),
      eqHighDb: clampNum(entry.eqHighDb, -18, 18, def.eqHighDb),
      preampModelId: preCheck.modelId,
      eqModelId: eqCheck.modelId,
      preampBypassed: Boolean(entry.preampBypassed),
      eqBypassed: Boolean(entry.eqBypassed),
      eqLowMidFreqHz: clampNum(entry.eqLowMidFreqHz, 20, 20000, def.eqLowMidFreqHz ?? 80),
      eqLowMidGainDb: clampNum(entry.eqLowMidGainDb, -24, 24, def.eqLowMidGainDb ?? 0),
      eqMidHighFreqHz: clampNum(entry.eqMidHighFreqHz, 20, 20000, def.eqMidHighFreqHz ?? 12000),
      eqMidHighGainDb: clampNum(entry.eqMidHighGainDb, -24, 24, def.eqMidHighGainDb ?? 0),
      aux1Send: clampNum(entry.aux1Send, 0, 1, def.aux1Send),
      aux1PrePost: entry.aux1PrePost === 'post' ? ('post' as const) : ('pre' as const),
      tapeCueEnabled:
        typeof entry.tapeCueEnabled === 'boolean' ? entry.tapeCueEnabled : def.tapeCueEnabled,
      tapeCueLevel: clampNum(entry.tapeCueLevel, 0, 1, def.tapeCueLevel),
      monitorPan: clampNum(entry.monitorPan, -1, 1, def.monitorPan),
      aux2Send: clampNum(entry.aux2Send, 0, 1, def.aux2Send),
      fxSendA: clampNum(entry.fxSendA, 0, 1, def.fxSendA ?? 0),
      fxSendB: clampNum(entry.fxSendB, 0, 1, def.fxSendB ?? 0),
      channelInserts: normalizeMtr642ChannelInserts(entry.channelInserts),
      pan: clampNum(entry.pan, -1, 1, def.pan),
      assignGroup12:
        typeof entry.assignGroup12 === 'boolean' ? entry.assignGroup12 : def.assignGroup12,
      assignGroup34:
        typeof entry.assignGroup34 === 'boolean' ? entry.assignGroup34 : def.assignGroup34,
      assignStereoMix:
        typeof entry.assignStereoMix === 'boolean' ? entry.assignStereoMix : def.assignStereoMix,
      fader: clampNum(entry.fader, 0, 1, def.fader),
      // Strictly keep all 6 MTR 6-4-2 physical rear TRS inserts disabled / PENDING on restore
      insertStatus: 'PENDING' as const,
    };
  };

  return {
    schemaVersion: 1,
    mixerId: 'mtr-642',
    powerOn: typeof obj.powerOn === 'boolean' ? obj.powerOn : fallback.powerOn,
    channels: [normCh(0), normCh(1), normCh(2), normCh(3), normCh(4), normCh(5)],
    aux1MasterLevel: clampNum(obj.aux1MasterLevel, 0, 1, fallback.aux1MasterLevel),
    aux2SendMasterLevel: clampNum(obj.aux2SendMasterLevel, 0, 1, fallback.aux2SendMasterLevel),
    aux2Return: {
      level: clampNum(rawAux2Ret.level, 0, 1, fallback.aux2Return.level),
      pan: clampNum(rawAux2Ret.pan, -1, 1, fallback.aux2Return.pan),
      assignGroup12:
        typeof rawAux2Ret.assignGroup12 === 'boolean'
          ? rawAux2Ret.assignGroup12
          : fallback.aux2Return.assignGroup12,
      assignGroup34:
        typeof rawAux2Ret.assignGroup34 === 'boolean'
          ? rawAux2Ret.assignGroup34
          : fallback.aux2Return.assignGroup34,
      assignStereoMix:
        typeof rawAux2Ret.assignStereoMix === 'boolean'
          ? rawAux2Ret.assignStereoMix
          : fallback.aux2Return.assignStereoMix,
    },
    groupFaders: [
      clampNum(rawGroupFaders[0], 0, 1, fallback.groupFaders[0]),
      clampNum(rawGroupFaders[1], 0, 1, fallback.groupFaders[1]),
      clampNum(rawGroupFaders[2], 0, 1, fallback.groupFaders[2]),
      clampNum(rawGroupFaders[3], 0, 1, fallback.groupFaders[3]),
    ],
    stereoMasterFader: clampNum(obj.stereoMasterFader, 0, 1, fallback.stereoMasterFader),
    monitorLevel: clampNum(obj.monitorLevel, 0, 1, fallback.monitorLevel),
    phonesLevel: clampNum(obj.phonesLevel, 0, 1, fallback.phonesLevel),
    phonesAux1Level: clampNum(obj.phonesAux1Level, 0, 1, fallback.phonesAux1Level),
    monitorPlayback2Track:
      typeof obj.monitorPlayback2Track === 'boolean'
        ? obj.monitorPlayback2Track
        : fallback.monitorPlayback2Track,
    masterInserts: normalizeMtr642MasterInserts(obj.masterInserts),
    masterFxA: normalizeMtr642MasterFxBus(obj.masterFxA, 'fx-a'),
    masterFxB: normalizeMtr642MasterFxBus(obj.masterFxB, 'fx-b'),
    virtualFxInserts: normalizeMtr642VirtualFxInserts(obj.virtualFxInserts),
  };
}

export function normalizeMm30SessionState(raw: unknown): Mm30SessionState {
  const fallback = createDefaultMm30SessionState();
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawChannels = Array.isArray(obj.channels) ? obj.channels : [];
  const rawEcho =
    obj.echo && typeof obj.echo === 'object' ? (obj.echo as Record<string, unknown>) : {};
  const rawBands = Array.isArray(obj.graphicEqBandsDb) ? obj.graphicEqBandsDb : [];

  const normCh = (idx: 0 | 1 | 2 | 3): Mm30SessionState['channels'][number] => {
    const def = fallback.channels[idx];
    const c =
      rawChannels[idx] && typeof rawChannels[idx] === 'object'
        ? (rawChannels[idx] as Record<string, unknown>)
        : {};
    const inputSource: Mm30ChannelInputSource =
      c.inputSource === 'mic-line' || c.inputSource === 'tape' || c.inputSource === 'off'
        ? c.inputSource
        : def.inputSource;
    const rawChNum = c.audioInputChannel;
    const audioInputChannel =
      typeof rawChNum === 'number' && Number.isFinite(rawChNum)
        ? Math.max(1, Math.min(MAX_PHYSICAL_AUDIO_CHANNELS, Math.round(rawChNum)))
        : idx + 1;
    const audioInputDeviceId =
      typeof c.audioInputDeviceId === 'string' && c.audioInputDeviceId.trim().length > 0
        ? c.audioInputDeviceId.trim()
        : c.audioInputDeviceId === null
        ? null
        : 'default';

    return {
      channelNumber: def.channelNumber,
      inputSource,
      trimDb: clampNum(c.trimDb, 0, 50, def.trimDb),
      toneDb: clampNum(c.toneDb, -12, 12, def.toneDb),
      fader: clampNum(c.fader, 0, 1, def.fader),
      pan: clampNum(c.pan, -1, 1, def.pan),
      echoSend: clampNum(c.echoSend, 0, 1, def.echoSend),
      mute: typeof c.mute === 'boolean' ? c.mute : def.mute,
      preampModelId:
        typeof c.preampModelId === 'string' && c.preampModelId.trim().length > 0
          ? (c.preampModelId.trim() as MachineId)
          : def.preampModelId,
      eqModelId:
        typeof c.eqModelId === 'string' && c.eqModelId.trim().length > 0
          ? (c.eqModelId.trim() as MachineId)
          : def.eqModelId,
      ...(typeof c.preampBypassed === 'boolean' ? { preampBypassed: c.preampBypassed } : {}),
      ...(typeof c.eqBypassed === 'boolean' ? { eqBypassed: c.eqBypassed } : {}),
      audioInputDeviceId,
      audioInputChannel,
      eqLowMidFreqHz: clampNum(c.eqLowMidFreqHz, 20, 20000, def.eqLowMidFreqHz ?? 250),
      eqLowMidGainDb: clampNum(c.eqLowMidGainDb, -24, 24, def.eqLowMidGainDb ?? 0),
      eqMidHighFreqHz: clampNum(c.eqMidHighFreqHz, 20, 20000, def.eqMidHighFreqHz ?? 10000),
      eqMidHighGainDb: clampNum(c.eqMidHighGainDb, -24, 24, def.eqMidHighGainDb ?? 0),
    };
  };

  return {
    channels: [normCh(0), normCh(1), normCh(2), normCh(3)],
    auxInLevel: clampNum(obj.auxInLevel, 0, 1, fallback.auxInLevel),
    echo: {
      enabled: typeof rawEcho.enabled === 'boolean' ? rawEcho.enabled : fallback.echo.enabled,
      time: clampNum(rawEcho.time, 0, 1, fallback.echo.time),
      repeat: clampNum(rawEcho.repeat, 0, 1, fallback.echo.repeat),
      level: clampNum(rawEcho.level, 0, 1, fallback.echo.level),
    },
    graphicEqEnabled:
      typeof obj.graphicEqEnabled === 'boolean'
        ? obj.graphicEqEnabled
        : fallback.graphicEqEnabled,
    graphicEqBandsDb: [
      clampNum(rawBands[0], -12, 12, fallback.graphicEqBandsDb[0]),
      clampNum(rawBands[1], -12, 12, fallback.graphicEqBandsDb[1]),
      clampNum(rawBands[2], -12, 12, fallback.graphicEqBandsDb[2]),
      clampNum(rawBands[3], -12, 12, fallback.graphicEqBandsDb[3]),
      clampNum(rawBands[4], -12, 12, fallback.graphicEqBandsDb[4]),
      clampNum(rawBands[5], -12, 12, fallback.graphicEqBandsDb[5]),
      clampNum(rawBands[6], -12, 12, fallback.graphicEqBandsDb[6]),
    ],
    masterFader: clampNum(obj.masterFader, 0, 1, fallback.masterFader),
    phonesLevel: clampNum(obj.phonesLevel, 0, 1, fallback.phonesLevel),
  };
}

export function createDefaultMixerBayState(
  recorderId: MachineId = 'aria-r504'
): MixerBaySessionState {
  const defaultMixerId: RegisteredMixerId | null =
    recorderId === 'aria-r504'
      ? 'mtr-642'
      : recorderId === 'yamaha-mt44'
      ? 'yamaha-mm30'
      : null;
  const defaultProfile = defaultMixerId
    ? resolveConnectionProfile(recorderId, defaultMixerId)
    : null;
  return {
    schemaVersion: 1,
    activeRecorderId: recorderId,
    activeMixerId: defaultProfile ? defaultMixerId : null,
    activeConnectionProfileId: defaultProfile?.profileId ?? null,
    ariaR504State: createDefaultAriaR504SessionExtension(),
    mtr642State: createDefaultMtr642SessionState(),
    yamahaMm30State: createDefaultMm30SessionState(),
    unresolvedMixerId: null,
    resolutionStatus: defaultProfile ? 'ok' : 'detached',
    resolutionMessage: null,
  };
}

/**
 * Normaliza un estado de MIXER BAY sin aplicar jamás fallback silencioso a `mtr-642`.
 * Ante identificadores ausentes, desconocidos, pendientes o perfiles inválidos,
 * desconecta la mixer activa (`activeMixerId: null`) y preserva el motivo explícito.
 */
export function normalizeMixerBayState(raw: unknown): MixerBaySessionState {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const recorderId: MachineId =
    typeof obj.activeRecorderId === 'string' && obj.activeRecorderId.trim().length > 0
      ? obj.activeRecorderId.trim()
      : 'aria-r504';

  const rawMixerId = obj.activeMixerId;
  const rawProfileId =
    typeof obj.activeConnectionProfileId === 'string' &&
    obj.activeConnectionProfileId.trim().length > 0
      ? obj.activeConnectionProfileId.trim()
      : null;

  let activeMixerId: RegisteredMixerId | null = null;
  let activeConnectionProfileId: string | null = null;
  let unresolvedMixerId: string | null = null;
  let resolutionStatus: MixerBayResolutionStatus = 'detached';
  let resolutionMessage: string | null = null;

  if (rawMixerId === undefined || rawMixerId === null) {
    // Ausente o explícitamente desconectado: no se sustituye silenciosamente por 'mtr-642'.
    resolutionStatus = 'detached';
    if (typeof obj.unresolvedMixerId === 'string' && obj.unresolvedMixerId.trim().length > 0) {
      unresolvedMixerId = obj.unresolvedMixerId.trim();
      resolutionStatus =
        obj.resolutionStatus === 'missing-mixer' ||
        obj.resolutionStatus === 'invalid-profile' ||
        obj.resolutionStatus === 'pending-integration'
          ? obj.resolutionStatus
          : 'missing-mixer';
      resolutionMessage =
        typeof obj.resolutionMessage === 'string' && obj.resolutionMessage.trim().length > 0
          ? obj.resolutionMessage.trim()
          : `Mixer no disponible: "${unresolvedMixerId}".`;
    }
  } else if (typeof rawMixerId !== 'string' || rawMixerId.trim().length === 0) {
    unresolvedMixerId = String(rawMixerId);
    resolutionStatus = 'missing-mixer';
    resolutionMessage = `Identificador de mixer inválido en sesión: "${unresolvedMixerId}".`;
  } else {
    const trimmedMixerId = rawMixerId.trim();
    if (!isRegisteredMixerId(trimmedMixerId)) {
      unresolvedMixerId = trimmedMixerId;
      resolutionStatus = 'missing-mixer';
      resolutionMessage = `La mixer "${trimmedMixerId}" no está registrada ni disponible; no se sustituyó por otra unidad.`;
    } else {
      const documentedProfile = findConnectionProfile(recorderId, trimmedMixerId);
      if (!documentedProfile) {
        unresolvedMixerId = trimmedMixerId;
        resolutionStatus = 'invalid-profile';
        resolutionMessage = `Combinación no autorizada: "${recorderId}" + "${trimmedMixerId}" no tiene perfil de conexión válido.`;
      } else if (!documentedProfile.authorized) {
        unresolvedMixerId = trimmedMixerId;
        resolutionStatus = 'pending-integration';
        resolutionMessage =
          documentedProfile.unavailableReason ??
          `La integración "${documentedProfile.profileId}" está pendiente y no puede activarse.`;
      } else if (rawProfileId !== null && rawProfileId !== documentedProfile.profileId) {
        unresolvedMixerId = trimmedMixerId;
        resolutionStatus = 'invalid-profile';
        resolutionMessage = `Perfil de conexión inválido "${rawProfileId}" para "${recorderId}" + "${trimmedMixerId}".`;
      } else {
        activeMixerId = trimmedMixerId;
        activeConnectionProfileId = documentedProfile.profileId;
        resolutionStatus = 'ok';
        resolutionMessage = null;
      }
    }
  }

  return {
    schemaVersion: 1,
    activeRecorderId: recorderId,
    activeMixerId,
    activeConnectionProfileId,
    ariaR504State: normalizeAriaR504State(obj.ariaR504State),
    mtr642State: normalizeMtr642State(obj.mtr642State),
    yamahaMm30State: normalizeMm30SessionState(obj.yamahaMm30State),
    unresolvedMixerId,
    resolutionStatus,
    resolutionMessage,
  };
}

export interface MixerSwitchResult {
  readonly accepted: boolean;
  readonly code:
    | MixerExchangeGuardCode
    | 'INVALID_PROFILE'
    | 'PENDING_INTEGRATION'
    | 'FIXED_SYSTEM_LOCKED';
  readonly reason: string;
  readonly state: MixerBaySessionState;
}

/**
 * Conecta o desconecta una mixer independiente respetando la política de seguridad
 * de transporte y los perfiles autorizados, sin modificar jamás el estado del grabador
 * ni sobrescribir el estado almacenado de las mixers desconectadas.
 */
export function selectMixerForRecorder(
  current: MixerBaySessionState,
  mixerId: RegisteredMixerId | null,
  guardContext?: MixerExchangeGuardContext
): MixerSwitchResult {
  const isTopologyChange = mixerId !== current.activeMixerId;

  if (isTopologyChange && guardContext) {
    const safety = evaluateMixerExchangeSafety(guardContext);
    if (!safety.allowed) {
      return {
        accepted: false,
        code: safety.code,
        reason: safety.reason,
        state: current,
      };
    }
  }

  if (current.activeRecorderId === 'yamaha-mt44' && mixerId === null) {
    return {
      accepted: false,
      code: 'FIXED_SYSTEM_LOCKED',
      reason:
        'Yamaha MT44 requiere un mixer externo conectado (Yamaha MM30 o MTR 6-4-2); no admite operación autónoma sin mixer.',
      state: current,
    };
  }

  if (mixerId === null) {
    return {
      accepted: true,
      code: 'ALLOWED',
      reason: 'Mixer desconectada; el grabador opera de forma independiente conservando su estado.',
      state: {
        ...structuredClone(current),
        activeMixerId: null,
        activeConnectionProfileId: null,
        unresolvedMixerId: null,
        resolutionStatus: 'detached',
        resolutionMessage: null,
      },
    };
  }

  const documented = findConnectionProfile(current.activeRecorderId, mixerId);
  if (documented && !documented.authorized) {
    return {
      accepted: false,
      code: 'PENDING_INTEGRATION',
      reason:
        documented.unavailableReason ??
        `Combinación "${current.activeRecorderId}" + "${mixerId}" pendiente de integración DSP.`,
      state: current,
    };
  }

  const profile = resolveConnectionProfile(current.activeRecorderId, mixerId);
  if (!profile) {
    return {
      accepted: false,
      code: 'INVALID_PROFILE',
      reason: `Combinación no autorizada: "${current.activeRecorderId}" + "${mixerId}" no tiene perfil de conexión verificado.`,
      state: current,
    };
  }

  return {
    accepted: true,
    code: 'ALLOWED',
    reason: `Conectado mediante ${profile.profileId}.`,
    state: {
      ...structuredClone(current),
      activeMixerId: mixerId,
      activeConnectionProfileId: profile.profileId,
      unresolvedMixerId: null,
      resolutionStatus: 'ok',
      resolutionMessage: null,
    },
  };
}

export function serializeMixerBayState(state: MixerBaySessionState): string {
  return JSON.stringify(normalizeMixerBayState(state));
}

export function parseMixerBayState(json: string): MixerBaySessionState {
  const parsed = JSON.parse(json) as unknown;
  return normalizeMixerBayState(parsed);
}
