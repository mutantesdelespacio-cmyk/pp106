import type { MachineId, ParameterCertainty } from '../Machine';
import type { AriaR504System } from '../ariaR504/AriaR504System';
import type { Mtr642MixerUnit } from '../mtr642/Mtr642MixerUnit';
import type { Mtr642SessionState } from '../mtr642/Mtr642Types';
import type { Mm30MixerUnit } from '../yamahaMt44/Mm30MixerUnit';
import type { Mt44RecorderUnit, Mt44SampleFrameOut } from '../yamahaMt44/Mt44RecorderUnit';
import type { RegisteredMixerId } from './MixerRegistry';

export interface ConnectionLinkDescriptor {
  readonly id: string;
  readonly direction: 'mixer-to-recorder' | 'recorder-to-mixer' | 'control-or-aux';
  readonly sourceEndpoint: string;
  readonly targetEndpoint: string;
  readonly channelFormat: 'mono' | 'stereo';
  readonly purpose: 'record-feed' | 'off-tape-return' | 'stereo-mixdown' | 'aux-or-sync';
  readonly status: 'ACTIVE' | 'PENDING';
  readonly certainty: ParameterCertainty;
  readonly note: string;
}

export type ConnectionIntegrationStatus =
  | 'ACTIVE'
  | 'FIXED_SYSTEM'
  | 'PENDING_DSP_INTEGRATION'
  | 'ACCESSORY_PATCHBAY';

export type ConnectionTargetRole = 'recorder' | 'accessory-patchbay';

export interface MixerConnectionProfile {
  readonly profileId: string;
  readonly displayName: string;
  readonly recorderId: MachineId;
  readonly mixerId: RegisteredMixerId;
  readonly authorized: boolean;
  readonly integrationStatus: ConnectionIntegrationStatus;
  readonly unitRole: ConnectionTargetRole;
  readonly unavailableReason?: string;
  readonly usesIndividualLineOuts: boolean;
  readonly documentationSource: string;
  readonly links: readonly ConnectionLinkDescriptor[];
  readonly pendingNotes: readonly string[];
}

/**
 * Perfil explícito de conexión: **ARIA STUDIOTRACK IIII R504 + MTR 6-4-2 (1984)**.
 *
 * Hacia grabación:
 *   MTR TAPE LINE OUT 1..4 → ARIA R504 LINE IN 1..4
 * Retornos off-tape:
 *   ARIA R504 LINE OUT 1..4 → MTR TAPE RETURN canales 3..6
 * (No utiliza MIXDOWN OUT del R504 como sustituto de los 4 retornos individuales.)
 */
export const ARIA_R504_MTR_642_CONNECTION_PROFILE: MixerConnectionProfile = Object.freeze<MixerConnectionProfile>({
  profileId: 'ARIA_R504_MTR_642_CONNECTION_PROFILE',
  displayName: 'ARIA R504 + MTR 6-4-2',
  recorderId: 'aria-r504',
  mixerId: 'mtr-642',
  authorized: true,
  integrationStatus: 'ACTIVE',
  unitRole: 'recorder',
  usesIndividualLineOuts: true,
  documentationSource:
    'Electronics & Music Maker (julio 1984, publicidad MTR 6-4-2 para Aria R504); Home & Studio Recording (junio 1984); Manual R504.',
  links: [
    { id: 'rec-1', direction: 'mixer-to-recorder', sourceEndpoint: 'MTR TAPE LINE OUT 1', targetEndpoint: 'ARIA R504 LINE IN 1', channelFormat: 'mono', purpose: 'record-feed', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Bus grupo 1 hacia pista 1' },
    { id: 'rec-2', direction: 'mixer-to-recorder', sourceEndpoint: 'MTR TAPE LINE OUT 2', targetEndpoint: 'ARIA R504 LINE IN 2', channelFormat: 'mono', purpose: 'record-feed', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Bus grupo 2 hacia pista 2' },
    { id: 'rec-3', direction: 'mixer-to-recorder', sourceEndpoint: 'MTR TAPE LINE OUT 3', targetEndpoint: 'ARIA R504 LINE IN 3', channelFormat: 'mono', purpose: 'record-feed', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Bus grupo 3 hacia pista 3' },
    { id: 'rec-4', direction: 'mixer-to-recorder', sourceEndpoint: 'MTR TAPE LINE OUT 4', targetEndpoint: 'ARIA R504 LINE IN 4', channelFormat: 'mono', purpose: 'record-feed', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Bus grupo 4 hacia pista 4' },
    { id: 'ret-1', direction: 'recorder-to-mixer', sourceEndpoint: 'ARIA R504 LINE OUT 1', targetEndpoint: 'MTR TAPE RETURN CH 3', channelFormat: 'mono', purpose: 'off-tape-return', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Retorno individual pista 1 (NO MIXDOWN OUT)' },
    { id: 'ret-2', direction: 'recorder-to-mixer', sourceEndpoint: 'ARIA R504 LINE OUT 2', targetEndpoint: 'MTR TAPE RETURN CH 4', channelFormat: 'mono', purpose: 'off-tape-return', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Retorno individual pista 2 (NO MIXDOWN OUT)' },
    { id: 'ret-3', direction: 'recorder-to-mixer', sourceEndpoint: 'ARIA R504 LINE OUT 3', targetEndpoint: 'MTR TAPE RETURN CH 5', channelFormat: 'mono', purpose: 'off-tape-return', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Retorno individual pista 3 (NO MIXDOWN OUT)' },
    { id: 'ret-4', direction: 'recorder-to-mixer', sourceEndpoint: 'ARIA R504 LINE OUT 4', targetEndpoint: 'MTR TAPE RETURN CH 6', channelFormat: 'mono', purpose: 'off-tape-return', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Retorno individual pista 4 (NO MIXDOWN OUT)' },
  ],
  pendingNotes: [
    'Los 6 puntos INSERT de la MTR 6-4-2 permanecen PENDING y no se incluyen en el ruteo.',
  ],
});

/**
 * Perfil de conexión cruzada: **ARIA STUDIOTRACK IIII R504 (1984) + Yamaha MM30 (1983)**.
 *
 * Respeta las capacidades reales del MM30 (4 canales, SIN buses de grupo) y del R504 (4 pistas físicas):
 *   MM30 TAPE OUT 1..4 (directo pre-fader) → ARIA R504 LINE IN 1..4
 *   ARIA R504 LINE OUT 1..4 (RCA individuales) → MM30 TAPE IN 1..4
 * Preserva el procesamiento BBD MN3008/MN3101/NE571N y el EQ gráfico 7 bandas del MM30,
 * así como Aria NR, cabezales `aria-r504-head` y loops U-Joint del R504.
 * La impedancia exacta `LINE IN` del R504 y la calibración en banco del BBD permanecen `PENDING`.
 */
export const ARIA_R504_YAMAHA_MM30_CONNECTION_PROFILE: MixerConnectionProfile = Object.freeze<MixerConnectionProfile>({
  profileId: 'ARIA_R504_YAMAHA_MM30_CONNECTION_PROFILE',
  displayName: 'ARIA R504 + Yamaha MM30',
  recorderId: 'aria-r504',
  mixerId: 'yamaha-mm30',
  authorized: true,
  integrationStatus: 'ACTIVE',
  unitRole: 'recorder',
  usesIndividualLineOuts: true,
  documentationSource:
    'Integración cruzada modular 4→4: Yamaha MM30 (TAPE OUT/IN 1–4 nominal -10 dB VERIFIED) ↔ ARIA R504 (LINE IN/OUT 1–4; Z exacta LINE IN PENDING).',
  links: [
    { id: 'r504-mm-rec-1', direction: 'mixer-to-recorder', sourceEndpoint: 'MM30 TAPE OUT 1', targetEndpoint: 'ARIA R504 LINE IN 1', channelFormat: 'mono', purpose: 'record-feed', status: 'ACTIVE', certainty: 'APPROXIMATION', note: 'Salida directa canal 1 MM30 (pre-fader, nominal -10 dB) hacia pista 1 R504' },
    { id: 'r504-mm-rec-2', direction: 'mixer-to-recorder', sourceEndpoint: 'MM30 TAPE OUT 2', targetEndpoint: 'ARIA R504 LINE IN 2', channelFormat: 'mono', purpose: 'record-feed', status: 'ACTIVE', certainty: 'APPROXIMATION', note: 'Salida directa canal 2 MM30 (pre-fader, nominal -10 dB) hacia pista 2 R504' },
    { id: 'r504-mm-rec-3', direction: 'mixer-to-recorder', sourceEndpoint: 'MM30 TAPE OUT 3', targetEndpoint: 'ARIA R504 LINE IN 3', channelFormat: 'mono', purpose: 'record-feed', status: 'ACTIVE', certainty: 'APPROXIMATION', note: 'Salida directa canal 3 MM30 (pre-fader, nominal -10 dB) hacia pista 3 R504' },
    { id: 'r504-mm-rec-4', direction: 'mixer-to-recorder', sourceEndpoint: 'MM30 TAPE OUT 4', targetEndpoint: 'ARIA R504 LINE IN 4', channelFormat: 'mono', purpose: 'record-feed', status: 'ACTIVE', certainty: 'APPROXIMATION', note: 'Salida directa canal 4 MM30 (pre-fader, nominal -10 dB) hacia pista 4 R504' },
    { id: 'r504-mm-ret-1', direction: 'recorder-to-mixer', sourceEndpoint: 'ARIA R504 LINE OUT 1', targetEndpoint: 'MM30 TAPE IN 1', channelFormat: 'mono', purpose: 'off-tape-return', status: 'ACTIVE', certainty: 'APPROXIMATION', note: 'Retorno individual pista 1 R504 (NO MIXDOWN OUT) hacia TAPE IN 1 MM30' },
    { id: 'r504-mm-ret-2', direction: 'recorder-to-mixer', sourceEndpoint: 'ARIA R504 LINE OUT 2', targetEndpoint: 'MM30 TAPE IN 2', channelFormat: 'mono', purpose: 'off-tape-return', status: 'ACTIVE', certainty: 'APPROXIMATION', note: 'Retorno individual pista 2 R504 (NO MIXDOWN OUT) hacia TAPE IN 2 MM30' },
    { id: 'r504-mm-ret-3', direction: 'recorder-to-mixer', sourceEndpoint: 'ARIA R504 LINE OUT 3', targetEndpoint: 'MM30 TAPE IN 3', channelFormat: 'mono', purpose: 'off-tape-return', status: 'ACTIVE', certainty: 'APPROXIMATION', note: 'Retorno individual pista 3 R504 (NO MIXDOWN OUT) hacia TAPE IN 3 MM30' },
    { id: 'r504-mm-ret-4', direction: 'recorder-to-mixer', sourceEndpoint: 'ARIA R504 LINE OUT 4', targetEndpoint: 'MM30 TAPE IN 4', channelFormat: 'mono', purpose: 'off-tape-return', status: 'ACTIVE', certainty: 'APPROXIMATION', note: 'Retorno individual pista 4 R504 (NO MIXDOWN OUT) hacia TAPE IN 4 MM30' },
  ],
  pendingNotes: [
    'El MM30 dispone de 4 canales y 4 salidas directas TAPE OUT (sin buses de grupo y sin PRE/EQ de MTR 6-4-2).',
    'La impedancia exacta y tensión nominal de LINE IN del ARIA R504 permanecen PENDING; enlace operativo a ganancia unitaria sin inventar atenuaciones.',
    'La curva exacta medida en banco del eco BBD MN3008/MN3101/NE571N del MM30 permanece PENDING.',
    'Los canales del R504 alimentados por MM30 operan internamente en LINE sin sobrescribir la selección MIC/LINE autónoma del usuario.',
  ],
});

/**
 * Perfil activo de conexión cruzada: **Yamaha MT44 (1983) + MTR 6-4-2 (1984)**.
 *
 * Hacia grabación (4 buses de grupo -> 4 pistas físicas MT44, NO 6 pistas):
 *   MTR TAPE LINE OUT 1..4 → MT44 LINE IN 1..4 (50 kΩ / -10 dB VERIFIED)
 * Retornos off-tape (4 salidas individuales MT44 -> retornos cinta CH 3..6 MTR):
 *   MT44 LINE OUT 1..4 (2.5 kΩ / -10 dB VERIFIED) → MTR TAPE RETURN CH 3..6
 * Cuando está activo, `MM30` y `PB44` se omiten completamente (sin doble procesamiento).
 * La calibración eléctrica exacta `mt-lvl-trim` permanece `PENDING` de medición física en banco.
 */
export const YAMAHA_MT44_MTR_642_CONNECTION_PROFILE: MixerConnectionProfile = Object.freeze<MixerConnectionProfile>({
  profileId: 'YAMAHA_MT44_MTR_642_CONNECTION_PROFILE',
  displayName: 'Yamaha MT44 + MTR 6-4-2',
  recorderId: 'yamaha-mt44',
  mixerId: 'mtr-642',
  authorized: true,
  integrationStatus: 'ACTIVE',
  unitRole: 'recorder',
  usesIndividualLineOuts: true,
  documentationSource:
    'Electronics & Music Maker (julio 1984, publicidad MTR 6-4-2 para Yamaha MT-44); YamahaMt44Config (4 LINE IN 50 kΩ/-10 dB, 4 LINE OUT 2.5 kΩ/-10 dB).',
  links: [
    { id: 'mt-rec-1', direction: 'mixer-to-recorder', sourceEndpoint: 'MTR TAPE LINE OUT 1', targetEndpoint: 'MT44 LINE IN 1', channelFormat: 'mono', purpose: 'record-feed', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Bus grupo 1 MTR hacia entrada física pista 1 MT44 (ganancia operativa 1.0)' },
    { id: 'mt-rec-2', direction: 'mixer-to-recorder', sourceEndpoint: 'MTR TAPE LINE OUT 2', targetEndpoint: 'MT44 LINE IN 2', channelFormat: 'mono', purpose: 'record-feed', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Bus grupo 2 MTR hacia entrada física pista 2 MT44 (ganancia operativa 1.0)' },
    { id: 'mt-rec-3', direction: 'mixer-to-recorder', sourceEndpoint: 'MTR TAPE LINE OUT 3', targetEndpoint: 'MT44 LINE IN 3', channelFormat: 'mono', purpose: 'record-feed', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Bus grupo 3 MTR hacia entrada física pista 3 MT44 (ganancia operativa 1.0)' },
    { id: 'mt-rec-4', direction: 'mixer-to-recorder', sourceEndpoint: 'MTR TAPE LINE OUT 4', targetEndpoint: 'MT44 LINE IN 4', channelFormat: 'mono', purpose: 'record-feed', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Bus grupo 4 MTR hacia entrada física pista 4 MT44 (ganancia operativa 1.0)' },
    { id: 'mt-ret-1', direction: 'recorder-to-mixer', sourceEndpoint: 'MT44 LINE OUT 1', targetEndpoint: 'MTR TAPE RETURN CH 3', channelFormat: 'mono', purpose: 'off-tape-return', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Retorno individual pista 1 MT44 (2.5 kΩ/-10 dB) hacia CH 3 MTR' },
    { id: 'mt-ret-2', direction: 'recorder-to-mixer', sourceEndpoint: 'MT44 LINE OUT 2', targetEndpoint: 'MTR TAPE RETURN CH 4', channelFormat: 'mono', purpose: 'off-tape-return', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Retorno individual pista 2 MT44 (2.5 kΩ/-10 dB) hacia CH 4 MTR' },
    { id: 'mt-ret-3', direction: 'recorder-to-mixer', sourceEndpoint: 'MT44 LINE OUT 3', targetEndpoint: 'MTR TAPE RETURN CH 5', channelFormat: 'mono', purpose: 'off-tape-return', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Retorno individual pista 3 MT44 (2.5 kΩ/-10 dB) hacia CH 5 MTR' },
    { id: 'mt-ret-4', direction: 'recorder-to-mixer', sourceEndpoint: 'MT44 LINE OUT 4', targetEndpoint: 'MTR TAPE RETURN CH 6', channelFormat: 'mono', purpose: 'off-tape-return', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Retorno individual pista 4 MT44 (2.5 kΩ/-10 dB) hacia CH 6 MTR' },
    { id: 'mt-lvl-trim', direction: 'control-or-aux', sourceEndpoint: 'MTR TAPE LINE OUT', targetEndpoint: 'MT44 -10 dB TRIM', channelFormat: 'stereo', purpose: 'aux-or-sync', status: 'PENDING', certainty: 'PENDING', note: 'Calibración exacta de nivel nominal MTR ↔ MT44 pendiente de medición física en banco (opera a ganancia unitaria 1.0 sin inventar trim)' },
  ],
  pendingNotes: [
    'El enlace DSP MTR 6-4-2 ↔ MT44 omite completamente MM30 y PB44 (sin doble procesamiento ni etapas PRE/EQ añadidas al MT44).',
    'El MT44 mantiene 4 pistas físicas; los 6 canales de la MTR alimentan los 4 buses de grupo (TAPE LINE OUT 1–4).',
    'La calibración eléctrica exacta de nivel nominal MTR ↔ MT44 (mt-lvl-trim) permanece PENDING; se emplea ganancia unitaria 1.0.',
    'D5 permanece PENDING_HARDWARE_VERIFICATION y los 6 puntos INSERT TRS de la MTR 6-4-2 permanecen PENDING y deshabilitados.',
  ],
});

/**
 * Perfil histórico preservado: **Yamaha MT44 + Yamaha MM30 (1983)**.
 */
export const YAMAHA_MT44_MM30_CONNECTION_PROFILE: MixerConnectionProfile = Object.freeze<MixerConnectionProfile>({
  profileId: 'YAMAHA_MT44_MM30_CONNECTION_PROFILE',
  displayName: 'Yamaha MT44 + Yamaha MM30',
  recorderId: 'yamaha-mt44',
  mixerId: 'yamaha-mm30',
  authorized: true,
  integrationStatus: 'FIXED_SYSTEM',
  unitRole: 'recorder',
  usesIndividualLineOuts: true,
  documentationSource: 'Yamaha Producer Series (1983): integración original MT44 + MM30.',
  links: [
    { id: 'mm-rec-1', direction: 'mixer-to-recorder', sourceEndpoint: 'MM30 TAPE OUT 1', targetEndpoint: 'MT44 LINE IN 1', channelFormat: 'mono', purpose: 'record-feed', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Original Yamaha Producer Series' },
    { id: 'mm-rec-2', direction: 'mixer-to-recorder', sourceEndpoint: 'MM30 TAPE OUT 2', targetEndpoint: 'MT44 LINE IN 2', channelFormat: 'mono', purpose: 'record-feed', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Original Yamaha Producer Series' },
    { id: 'mm-rec-3', direction: 'mixer-to-recorder', sourceEndpoint: 'MM30 TAPE OUT 3', targetEndpoint: 'MT44 LINE IN 3', channelFormat: 'mono', purpose: 'record-feed', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Original Yamaha Producer Series' },
    { id: 'mm-rec-4', direction: 'mixer-to-recorder', sourceEndpoint: 'MM30 TAPE OUT 4', targetEndpoint: 'MT44 LINE IN 4', channelFormat: 'mono', purpose: 'record-feed', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Original Yamaha Producer Series' },
    { id: 'mm-ret-1', direction: 'recorder-to-mixer', sourceEndpoint: 'MT44 LINE OUT 1', targetEndpoint: 'MM30 TAPE IN 1', channelFormat: 'mono', purpose: 'off-tape-return', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Original Yamaha Producer Series' },
    { id: 'mm-ret-2', direction: 'recorder-to-mixer', sourceEndpoint: 'MT44 LINE OUT 2', targetEndpoint: 'MM30 TAPE IN 2', channelFormat: 'mono', purpose: 'off-tape-return', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Original Yamaha Producer Series' },
    { id: 'mm-ret-3', direction: 'recorder-to-mixer', sourceEndpoint: 'MT44 LINE OUT 3', targetEndpoint: 'MM30 TAPE IN 3', channelFormat: 'mono', purpose: 'off-tape-return', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Original Yamaha Producer Series' },
    { id: 'mm-ret-4', direction: 'recorder-to-mixer', sourceEndpoint: 'MT44 LINE OUT 4', targetEndpoint: 'MM30 TAPE IN 4', channelFormat: 'mono', purpose: 'off-tape-return', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Original Yamaha Producer Series' },
  ],
  pendingNotes: [
    'Sistema acoplado de forma fija en YamahaMt44System (MT44 + MM30 + PB44); no admite desconexión ni sustitución dinámica desde Mixer Bay.',
  ],
});

/**
 * Perfil histórico preservado: **Yamaha PB44 + Yamaha MM30 (1983)**.
 * PB44 es un patchbay pasivo complementario del sistema Yamaha MT44, no un grabador independiente.
 */
export const YAMAHA_PB44_MM30_CONNECTION_PROFILE: MixerConnectionProfile = Object.freeze<MixerConnectionProfile>({
  profileId: 'YAMAHA_PB44_MM30_CONNECTION_PROFILE',
  displayName: 'Yamaha PB44 + Yamaha MM30',
  recorderId: 'yamaha-pb44',
  mixerId: 'yamaha-mm30',
  authorized: true,
  integrationStatus: 'ACCESSORY_PATCHBAY',
  unitRole: 'accessory-patchbay',
  usesIndividualLineOuts: true,
  documentationSource: 'Yamaha Producer Series (1983): patchbay pasivo PB44 + mixer MM30.',
  links: [
    { id: 'pb-link-1', direction: 'mixer-to-recorder', sourceEndpoint: 'MM30 TAPE OUT 1–4', targetEndpoint: 'PB44 NORMALED BUS 1–4', channelFormat: 'mono', purpose: 'record-feed', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Integración original Yamaha PB44 (unidad complementaria pasiva)' },
    { id: 'pb-link-2', direction: 'recorder-to-mixer', sourceEndpoint: 'PB44 TRACK OUT 1–4', targetEndpoint: 'MM30 TAPE IN 1–4', channelFormat: 'mono', purpose: 'off-tape-return', status: 'ACTIVE', certainty: 'VERIFIED', note: 'Integración original Yamaha PB44 (unidad complementaria pasiva)' },
  ],
  pendingNotes: [
    'Yamaha PB44 es una unidad patchbay pasiva complementaria del sistema MT44, no un grabador independiente.',
  ],
});

export const MIXER_CONNECTION_PROFILES: readonly MixerConnectionProfile[] = Object.freeze([
  ARIA_R504_MTR_642_CONNECTION_PROFILE,
  ARIA_R504_YAMAHA_MM30_CONNECTION_PROFILE,
  YAMAHA_MT44_MTR_642_CONNECTION_PROFILE,
  YAMAHA_MT44_MM30_CONNECTION_PROFILE,
  YAMAHA_PB44_MM30_CONNECTION_PROFILE,
]);

/**
 * Busca el perfil de conexión documentado entre un equipo y una mixer,
 * incluyendo perfiles pendientes de integración DSP (`authorized: false`).
 */
export function findConnectionProfile(
  recorderId: MachineId,
  mixerId: RegisteredMixerId
): MixerConnectionProfile | null {
  return (
    MIXER_CONNECTION_PROFILES.find(
      (p) => p.recorderId === recorderId && p.mixerId === mixerId
    ) ?? null
  );
}

export function resolveConnectionProfile(
  recorderId: MachineId,
  mixerId: RegisteredMixerId
): MixerConnectionProfile | null {
  return (
    MIXER_CONNECTION_PROFILES.find(
      (p) => p.recorderId === recorderId && p.mixerId === mixerId && p.authorized
    ) ?? null
  );
}

export function listAuthorizedProfilesForRecorder(
  recorderId: MachineId
): readonly MixerConnectionProfile[] {
  return MIXER_CONNECTION_PROFILES.filter((p) => p.recorderId === recorderId && p.authorized);
}

export function listDocumentedProfilesForRecorder(
  recorderId: MachineId
): readonly MixerConnectionProfile[] {
  return MIXER_CONNECTION_PROFILES.filter((p) => p.recorderId === recorderId);
}

export interface PairedR504MtrSampleState {
  lastTapeLineOut: [number, number, number, number];
  lastR504LineOut: [number, number, number, number];
}

export function createPairedR504MtrSampleState(): PairedR504MtrSampleState {
  return {
    lastTapeLineOut: [0, 0, 0, 0],
    lastR504LineOut: [0, 0, 0, 0],
  };
}

/**
 * Ejecuta una muestra del sistema real **ARIA R504 + MTR 6-4-2** usando exactamente
 * el perfil `ARIA_R504_MTR_642_CONNECTION_PROFILE`:
 *  - MTR TAPE LINE OUT 1..4 → ARIA R504 LINE IN 1..4
 *  - ARIA R504 LINE OUT 1..4 → MTR TAPE RETURN CH 3..6
 * Usa retardo de 1 muestra únicamente en la malla cerrada de retorno para impedir
 * realimentación algebraica instantánea y doble suma.
 */
export function processAriaR504WithMtr642Sample(
  r504: AriaR504System,
  mtr: Mtr642MixerUnit,
  externalInputs: readonly [number, number, number, number, number, number],
  aux2ReturnIn: number,
  twoTrackInL: number,
  twoTrackInR: number,
  bridgeState: PairedR504MtrSampleState,
  includeNoise = true
): {
  mixerOut: ReturnType<Mtr642MixerUnit['processSample']>;
  recorderOut: ReturnType<AriaR504System['processSample']>;
} {
  // 1) Process MTR 6-4-2 receiving previous-sample R504 individual LINE OUT 1..4 on CH 3..6
  const mixerOut = mtr.processSample(
    {
      channelInputs: externalInputs,
      tapeReturns: bridgeState.lastR504LineOut,
      aux2ReturnIn,
      twoTrackInL,
      twoTrackInR,
    },
    includeNoise
  );

  // 2) Feed MTR TAPE LINE OUT 1..4 directly into R504 LINE IN 1..4.
  // Temporarily enforce LINE mode on all 4 channels so the R504 does not apply
  // autonomous MIC extSourceScale (1.85) to an MTR LINE OUT signal, without
  // mutating the user's stored autonomous MIC/LINE selection.
  const wasForced0 = r504.isPairedLineInputOverrideActive(0);
  const wasForced1 = r504.isPairedLineInputOverrideActive(1);
  const wasForced2 = r504.isPairedLineInputOverrideActive(2);
  const wasForced3 = r504.isPairedLineInputOverrideActive(3);
  if (!wasForced0) r504.setPairedLineInputOverride(0, true);
  if (!wasForced1) r504.setPairedLineInputOverride(1, true);
  if (!wasForced2) r504.setPairedLineInputOverride(2, true);
  if (!wasForced3) r504.setPairedLineInputOverride(3, true);
  let recorderOut: ReturnType<AriaR504System['processSample']>;
  try {
    recorderOut = r504.processSample(
      {
        chIn: mixerOut.tapeLineOut,
      },
      true
    );
  } finally {
    if (!wasForced0) r504.setPairedLineInputOverride(0, false);
    if (!wasForced1) r504.setPairedLineInputOverride(1, false);
    if (!wasForced2) r504.setPairedLineInputOverride(2, false);
    if (!wasForced3) r504.setPairedLineInputOverride(3, false);
  }

  // 3) Latch individual R504 LINE OUT 1..4 (NOT MIXDOWN OUT) for next cycle's off-tape returns
  bridgeState.lastTapeLineOut[0] = mixerOut.tapeLineOut[0];
  bridgeState.lastTapeLineOut[1] = mixerOut.tapeLineOut[1];
  bridgeState.lastTapeLineOut[2] = mixerOut.tapeLineOut[2];
  bridgeState.lastTapeLineOut[3] = mixerOut.tapeLineOut[3];
  bridgeState.lastR504LineOut[0] = recorderOut.lineOut[0];
  bridgeState.lastR504LineOut[1] = recorderOut.lineOut[1];
  bridgeState.lastR504LineOut[2] = recorderOut.lineOut[2];
  bridgeState.lastR504LineOut[3] = recorderOut.lineOut[3];

  return { mixerOut, recorderOut };
}

export interface PairedR504Mm30SampleState {
  lastTapeOut: [number, number, number, number];
  lastR504LineOut: [number, number, number, number];
}

export function createPairedR504Mm30SampleState(): PairedR504Mm30SampleState {
  return {
    lastTapeOut: [0, 0, 0, 0],
    lastR504LineOut: [0, 0, 0, 0],
  };
}

/**
 * Ejecuta una muestra del sistema cruzado **ARIA R504 + Yamaha MM30**:
 *  - MM30 TAPE OUT 1..4 (directo pre-fader) → ARIA R504 LINE IN 1..4
 *  - ARIA R504 LINE OUT 1..4 (RCA individuales) → MM30 TAPE IN 1..4
 * Usa retardo de 1 muestra únicamente en la malla cerrada de retorno para impedir
 * realimentación algebraica instantánea y doble suma.
 * Mantiene forzado el modo LINE del R504 durante la muestra sin mutar el estado autónomo.
 */
export function processAriaR504WithMm30Sample(
  r504: AriaR504System,
  mm30: Mm30MixerUnit,
  micLineIn: readonly [number, number, number, number],
  auxInL: number,
  auxInR: number,
  bridgeState: PairedR504Mm30SampleState
): {
  mixerOut: ReturnType<Mm30MixerUnit['processSample']>;
  recorderOut: ReturnType<AriaR504System['processSample']>;
} {
  // 1) Process MM30 receiving previous-sample R504 individual LINE OUT 1..4 on TAPE IN 1..4
  const mixerOut = mm30.processSample({
    micLineIn,
    tapeIn: bridgeState.lastR504LineOut,
    auxInL,
    auxInR,
  });

  // 2) Feed MM30 direct TAPE OUT 1..4 into R504 LINE IN 1..4 with non-destructive LINE override
  const wasForced0 = r504.isPairedLineInputOverrideActive(0);
  const wasForced1 = r504.isPairedLineInputOverrideActive(1);
  const wasForced2 = r504.isPairedLineInputOverrideActive(2);
  const wasForced3 = r504.isPairedLineInputOverrideActive(3);
  if (!wasForced0) r504.setPairedLineInputOverride(0, true);
  if (!wasForced1) r504.setPairedLineInputOverride(1, true);
  if (!wasForced2) r504.setPairedLineInputOverride(2, true);
  if (!wasForced3) r504.setPairedLineInputOverride(3, true);
  let recorderOut: ReturnType<AriaR504System['processSample']>;
  try {
    recorderOut = r504.processSample(
      {
        chIn: mixerOut.tapeOut,
      },
      true
    );
  } finally {
    if (!wasForced0) r504.setPairedLineInputOverride(0, false);
    if (!wasForced1) r504.setPairedLineInputOverride(1, false);
    if (!wasForced2) r504.setPairedLineInputOverride(2, false);
    if (!wasForced3) r504.setPairedLineInputOverride(3, false);
  }

  // 3) Latch direct outputs for next sample's return loop
  bridgeState.lastTapeOut[0] = mixerOut.tapeOut[0];
  bridgeState.lastTapeOut[1] = mixerOut.tapeOut[1];
  bridgeState.lastTapeOut[2] = mixerOut.tapeOut[2];
  bridgeState.lastTapeOut[3] = mixerOut.tapeOut[3];
  bridgeState.lastR504LineOut[0] = recorderOut.lineOut[0];
  bridgeState.lastR504LineOut[1] = recorderOut.lineOut[1];
  bridgeState.lastR504LineOut[2] = recorderOut.lineOut[2];
  bridgeState.lastR504LineOut[3] = recorderOut.lineOut[3];

  return { mixerOut, recorderOut };
}

export interface PairedMt44MtrSampleState {
  lastTapeLineOut: [number, number, number, number];
  lastMt44LineOut: [number, number, number, number];
}

export function createPairedMt44MtrSampleState(): PairedMt44MtrSampleState {
  return {
    lastTapeLineOut: [0, 0, 0, 0],
    lastMt44LineOut: [0, 0, 0, 0],
  };
}

/**
 * Calcula qué pistas físicas del MT44 (bits 0..3) reciben fuente externa activa
 * desde los buses de grupo 1..4 de la MTR 6-4-2 para la compensación de grabación.
 */
export function computeMtr642TrackExternalRecMask(state: Mtr642SessionState): number {
  let g12Ext = false;
  let g34Ext = false;
  for (let i = 0; i < 6; i++) {
    const ch = state.channels[i];
    if (!ch || ch.fader <= 0.001) continue;
    const isExtSource = i < 2 || ch.inputSource === 'mic';
    if (!isExtSource) continue;
    if (ch.assignGroup12) g12Ext = true;
    if (ch.assignGroup34) g34Ext = true;
  }
  let mask = 0;
  if (g12Ext && state.groupFaders[0] > 0.001) mask |= 0b0001;
  if (g12Ext && state.groupFaders[1] > 0.001) mask |= 0b0010;
  if (g34Ext && state.groupFaders[2] > 0.001) mask |= 0b0100;
  if (g34Ext && state.groupFaders[3] > 0.001) mask |= 0b1000;
  return mask;
}

/**
 * Ejecuta una muestra del sistema cruzado **Yamaha MT44 + MTR 6-4-2**:
 *  - MTR TAPE LINE OUT 1..4 → MT44 LINE IN 1..4 (ganancia operativa 1.0; mt-lvl-trim PENDING)
 *  - MT44 LINE OUT 1..4 → MTR TAPE RETURN CH 3..6
 * Omite completamente MM30 y PB44 (sin doble procesamiento ni PRE/EQ añadidos al MT44).
 */
export function processYamahaMt44WithMtr642Sample(
  mt44: Mt44RecorderUnit,
  mtr: Mtr642MixerUnit,
  externalInputs: readonly [number, number, number, number, number, number],
  aux2ReturnIn: number,
  twoTrackInL: number,
  twoTrackInR: number,
  bridgeState: PairedMt44MtrSampleState,
  mt44OutScratch: Mt44SampleFrameOut,
  includeNoise = true
): {
  mixerOut: ReturnType<Mtr642MixerUnit['processSample']>;
  recorderOut: Mt44SampleFrameOut;
} {
  // 1) Process MTR 6-4-2 receiving previous-sample MT44 individual LINE OUT 1..4 on CH 3..6
  const mixerOut = mtr.processSample(
    {
      channelInputs: externalInputs,
      tapeReturns: bridgeState.lastMt44LineOut,
      aux2ReturnIn,
      twoTrackInL,
      twoTrackInR,
    },
    includeNoise
  );

  // 2) Feed MTR group buses TAPE LINE OUT 1..4 directly into MT44 LINE IN 1..4 (unity 1.0)
  mt44.processSampleFrame(
    mixerOut.tapeLineOut[0],
    mixerOut.tapeLineOut[1],
    mixerOut.tapeLineOut[2],
    mixerOut.tapeLineOut[3],
    mt44OutScratch
  );

  // 3) Latch individual MT44 LINE OUT 1..4 for next cycle's off-tape returns
  bridgeState.lastTapeLineOut[0] = mixerOut.tapeLineOut[0];
  bridgeState.lastTapeLineOut[1] = mixerOut.tapeLineOut[1];
  bridgeState.lastTapeLineOut[2] = mixerOut.tapeLineOut[2];
  bridgeState.lastTapeLineOut[3] = mixerOut.tapeLineOut[3];
  bridgeState.lastMt44LineOut[0] = mt44OutScratch.line0;
  bridgeState.lastMt44LineOut[1] = mt44OutScratch.line1;
  bridgeState.lastMt44LineOut[2] = mt44OutScratch.line2;
  bridgeState.lastMt44LineOut[3] = mt44OutScratch.line3;

  return { mixerOut, recorderOut: mt44OutScratch };
}
