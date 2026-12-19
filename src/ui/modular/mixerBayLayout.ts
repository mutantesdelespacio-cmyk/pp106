import type { MachineId } from '../../machines/Machine';
import {
  findConnectionProfile,
  type MixerConnectionProfile,
  resolveConnectionProfile,
} from '../../machines/modular/MixerConnectionProfiles';
import {
  getRegisteredMixer,
  isMixerAuthorizedForRecorder,
  listRegisteredMixers,
  type RegisteredMixerDescriptor,
  type RegisteredMixerId,
} from '../../machines/modular/MixerRegistry';

export interface CompatibleMixerOption {
  readonly descriptor: RegisteredMixerDescriptor;
  readonly profile: MixerConnectionProfile | null;
  readonly authorized: boolean;
  readonly isPendingIntegration: boolean;
  readonly isFixedSystem: boolean;
  readonly badgeLabel: 'AUTORIZADA' | 'ACOPLADA FIJA' | 'PENDIENTE DSP' | 'INCOMPATIBLE';
}

export type AdaptiveMixerBayLayoutMode =
  | 'standalone'
  | 'wide-side-by-side'
  | 'balanced-mm30-pair'
  | 'balanced-mtr-pair'
  | 'rb30-original-pair'
  | 'registered-generic';

export interface AdaptiveMixerBayLayoutSpec {
  readonly mode: AdaptiveMixerBayLayoutMode;
  readonly recorderId: MachineId;
  readonly mixerId: RegisteredMixerId | null;
  readonly mixerDisplayName: string;
  readonly profileId: string | null;
  readonly recorderPlacement: 'left' | 'right-top' | 'right-bottom' | 'top' | 'full' | 'header-bar';
  readonly mixerPlacement: 'left' | 'right' | 'split' | 'bottom' | 'none';
  readonly mixerPanelWidthClass: string;
  readonly showRearPanelReference: boolean;
  readonly showGroupAndAuxPanel: boolean;
  readonly showR504TapeAndLoops: boolean;
  readonly showMt44BypassBanner: boolean;
  readonly showPb44AccessoryNote: boolean;
  readonly layoutSummary: string;
  readonly pendingNotice: string | null;
}

/**
 * Obtiene dinámicamente la lista de mixers registradas compatibles (o documentadas)
 * para un portaestudio dado a partir del registro abierto `REGISTERED_MIXERS`,
 * sin hardcodear un subconjunto fijo de modelos.
 */
export function getRegisteredMixerOptionsForRecorder(
  recorderId: MachineId
): readonly CompatibleMixerOption[] {
  return listRegisteredMixers().map((descriptor) => {
    const profile = findConnectionProfile(recorderId, descriptor.mixerId);
    const authorized = isMixerAuthorizedForRecorder(descriptor.mixerId, recorderId);
    const isPendingIntegration =
      profile?.integrationStatus === 'PENDING_DSP_INTEGRATION';
    const isFixedSystem = profile?.integrationStatus === 'FIXED_SYSTEM';
    const badgeLabel: CompatibleMixerOption['badgeLabel'] = isPendingIntegration
      ? 'PENDIENTE DSP'
      : isFixedSystem
      ? 'ACOPLADA FIJA'
      : authorized
      ? 'AUTORIZADA'
      : 'INCOMPATIBLE';
    return {
      descriptor,
      profile,
      authorized,
      isPendingIntegration,
      isFixedSystem,
      badgeLabel,
    };
  });
}

/**
 * Filtra únicamente las mixers registradas y autorizadas para el portaestudio activo.
 */
export function getSelectableMixersForRecorder(
  recorderId: MachineId
): readonly CompatibleMixerOption[] {
  return getRegisteredMixerOptionsForRecorder(recorderId).filter(
    (opt) => opt.authorized && !opt.isPendingIntegration
  );
}

/**
 * Determina si el portaestudio admite desconectar la mixer para operar de forma autónoma.
 */
export function recorderAllowsStandaloneMode(recorderId: MachineId): boolean {
  return recorderId !== 'yamaha-mt44';
}

/**
 * Calcula las reglas de distribución adaptativa del espacio de trabajo de MIXER BAY
 * en función de las dimensiones reales de cada equipo (canales, buses de grupo,
 * panel master, deck de transporte y panel trasero documentado).
 */
export function computeAdaptiveMixerBayLayout(
  recorderId: MachineId,
  activeMixerId: RegisteredMixerId | null
): AdaptiveMixerBayLayoutSpec {
  if (activeMixerId === null) {
    return {
      mode: 'standalone',
      recorderId,
      mixerId: null,
      mixerDisplayName: 'Sin mixer (modo independiente)',
      profileId: null,
      recorderPlacement: 'full',
      mixerPlacement: 'none',
      mixerPanelWidthClass: 'w-0',
      showRearPanelReference: false,
      showGroupAndAuxPanel: false,
      showR504TapeAndLoops: recorderId === 'aria-r504',
      showMt44BypassBanner: false,
      showPb44AccessoryNote: recorderId === 'yamaha-mt44',
      layoutSummary: 'Grabador autónomo · superficie completa',
      pendingNotice: null,
    };
  }

  const descriptor = getRegisteredMixer(activeMixerId);
  const profile = resolveConnectionProfile(recorderId, activeMixerId);
  const hasGroupBuses = descriptor.groupBusCount > 0;
  const isWideConsole = descriptor.inputChannelCount >= 6 || hasGroupBuses;
  const hasPendingInserts =
    descriptor.documentedInsertCount > 0 && descriptor.insertCertainty === 'PENDING';
  const pendingParts: string[] = [];
  if (hasPendingInserts) {
    pendingParts.push(`${descriptor.documentedInsertCount} INSERTS: PENDING`);
  }
  if (profile?.links.some((l) => l.id === 'mt-lvl-trim' && l.status === 'PENDING')) {
    pendingParts.push('mt-lvl-trim: PENDING');
  }
  const pendingNotice = pendingParts.length > 0 ? pendingParts.join(' · ') : null;

  if (recorderId === 'aria-r504' && isWideConsole) {
    return {
      mode: 'wide-side-by-side',
      recorderId,
      mixerId: activeMixerId,
      mixerDisplayName: descriptor.displayName,
      profileId: profile?.profileId ?? null,
      recorderPlacement: 'left',
      mixerPlacement: 'right',
      mixerPanelWidthClass: 'w-[660px] 2xl:w-[688px]',
      showRearPanelReference: activeMixerId === 'mtr-642',
      showGroupAndAuxPanel: hasGroupBuses,
      showR504TapeAndLoops: true,
      showMt44BypassBanner: false,
      showPb44AccessoryNote: false,
      layoutSummary: `2 columnas equilibradas · R504 + ${descriptor.shortName} (${descriptor.inputChannelCount} ch → ${descriptor.groupBusCount} grupos)`,
      pendingNotice,
    };
  }

  if (recorderId === 'aria-r504' && !isWideConsole) {
    return {
      mode: 'balanced-mm30-pair',
      recorderId,
      mixerId: activeMixerId,
      mixerDisplayName: descriptor.displayName,
      profileId: profile?.profileId ?? null,
      recorderPlacement: 'right-top',
      mixerPlacement: 'split',
      mixerPanelWidthClass: 'w-[512px] xl:w-[540px]',
      showRearPanelReference: false,
      showGroupAndAuxPanel: false,
      showR504TapeAndLoops: true,
      showMt44BypassBanner: false,
      showPb44AccessoryNote: false,
      layoutSummary: `2 columnas equilibradas 4→4 · ${descriptor.shortName} CH 1–4 | R504 + Master/BBD/EQ`,
      pendingNotice,
    };
  }

  if (recorderId === 'yamaha-mt44' && isWideConsole) {
    return {
      mode: 'balanced-mtr-pair',
      recorderId,
      mixerId: activeMixerId,
      mixerDisplayName: descriptor.displayName,
      profileId: profile?.profileId ?? null,
      recorderPlacement: 'left',
      mixerPlacement: 'right',
      mixerPanelWidthClass: 'w-[660px] 2xl:w-[688px]',
      showRearPanelReference: activeMixerId === 'mtr-642',
      showGroupAndAuxPanel: hasGroupBuses,
      showR504TapeAndLoops: false,
      showMt44BypassBanner: true,
      showPb44AccessoryNote: false,
      layoutSummary: `2 columnas equilibradas · deck MT44 + ${descriptor.shortName} (${descriptor.inputChannelCount}→${descriptor.groupBusCount} grupos)`,
      pendingNotice,
    };
  }

  if (recorderId === 'yamaha-mt44' && !isWideConsole) {
    return {
      mode: 'rb30-original-pair',
      recorderId,
      mixerId: activeMixerId,
      mixerDisplayName: descriptor.displayName,
      profileId: profile?.profileId ?? null,
      recorderPlacement: 'right-bottom',
      mixerPlacement: 'split',
      mixerPanelWidthClass: 'w-[540px] xl:w-[580px]',
      showRearPanelReference: false,
      showGroupAndAuxPanel: false,
      showR504TapeAndLoops: false,
      showMt44BypassBanner: false,
      showPb44AccessoryNote: Boolean(
        descriptor.complementaryAccessoryIds?.includes('yamaha-pb44')
      ),
      layoutSummary: `Composición original Producer Series RB30 · ${descriptor.shortName} CH 1–4 | Master/BBD/EQ + MT44 + PB44`,
      pendingNotice,
    };
  }

  return {
    mode: 'registered-generic',
    recorderId,
    mixerId: activeMixerId,
    mixerDisplayName: descriptor.displayName,
    profileId: profile?.profileId ?? null,
    recorderPlacement: 'top',
    mixerPlacement: 'bottom',
    mixerPanelWidthClass: 'w-full',
    showRearPanelReference: false,
    showGroupAndAuxPanel: hasGroupBuses,
    showR504TapeAndLoops: false,
    showMt44BypassBanner: false,
    showPb44AccessoryNote: false,
    layoutSummary: `Distribución registrada · ${descriptor.inputChannelCount} ch`,
    pendingNotice,
  };
}
