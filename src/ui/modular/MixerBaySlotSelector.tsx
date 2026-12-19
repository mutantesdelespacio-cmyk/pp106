import React from 'react';
import type { MachineId } from '../../machines/Machine';
import {
  evaluateMixerExchangeSafety,
  type MixerExchangeGuardContext,
} from '../../machines/modular/MixerBaySession';
import {
  getRegisteredMixer,
  isRegisteredMixerId,
  type RegisteredMixerId,
} from '../../machines/modular/MixerRegistry';
import {
  getRegisteredMixerOptionsForRecorder,
  recorderAllowsStandaloneMode,
} from './mixerBayLayout';

export interface MixerBaySlotSelectorProps {
  recorderId: MachineId;
  activeMixerId: RegisteredMixerId | null;
  activeProfileId?: string | null;
  transportGuard?: MixerExchangeGuardContext;
  onSelectMixer: (mixerId: RegisteredMixerId | null) => void;
  compact?: boolean;
  label?: string;
}

const STANDALONE_OPTION_VALUE = '__standalone__';

/**
 * Slot dinámico de selección de mixer para MIXER BAY.
 * Construye sus opciones exclusivamente a partir del registro abierto `REGISTERED_MIXERS`
 * (vía `getRegisteredMixerOptionsForRecorder`), sin listas fijas de dos modelos.
 * Respeta bloqueos de transporte (`PLAY`, `RECORD`, `PUNCH`, mixdown) y preserva la
 * restricción de los portaestudios que requieren mixer externa (ej. Yamaha MT44).
 */
export const MixerBaySlotSelector: React.FC<MixerBaySlotSelectorProps> = ({
  recorderId,
  activeMixerId,
  activeProfileId,
  transportGuard,
  onSelectMixer,
  compact = false,
  label = 'MIXER SLOT',
}) => {
  const options = getRegisteredMixerOptionsForRecorder(recorderId);
  const allowsStandalone = recorderAllowsStandaloneMode(recorderId);
  const safety = transportGuard
    ? evaluateMixerExchangeSafety(transportGuard)
    : { allowed: true as const, code: 'ALLOWED' as const, reason: '' };

  const activeDescriptor = activeMixerId ? getRegisteredMixer(activeMixerId) : null;
  const activeOption = activeMixerId
    ? options.find((opt) => opt.descriptor.mixerId === activeMixerId) ?? null
    : null;
  const selectValue = activeMixerId ?? STANDALONE_OPTION_VALUE;

  const badgeText = activeOption
    ? activeOption.badgeLabel
    : activeMixerId === null
    ? 'AUTÓNOMA'
    : 'SIN PERFIL';

  const badgeTone =
    activeOption?.isFixedSystem
      ? 'border-[#6ea5d8] bg-[#1e3244] text-[#cfe4f8]'
      : activeOption?.authorized
      ? 'border-[#5a9e6f] bg-[#1e3425] text-[#bfe5ca]'
      : activeMixerId === null
      ? 'border-[#6b655c] bg-[#24221f] text-[#d6d0c7]'
      : 'border-[#9c6e2f] bg-[#362614] text-[#f2cf94]';

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const raw = e.target.value;
    if (raw === STANDALONE_OPTION_VALUE) {
      onSelectMixer(null);
      return;
    }
    if (isRegisteredMixerId(raw)) {
      onSelectMixer(raw);
    }
  };

  return (
    <div
      className={`flex items-center gap-1.5 border border-[#4a4339] bg-[#151412] shrink-0 ${
        compact ? 'px-1.5 py-0.5' : 'px-2 py-1'
      }`}
      data-testid="mixer-bay-dynamic-slot"
      data-active-mixer={activeMixerId ?? 'none'}
      data-recorder-id={recorderId}
      title={
        !safety.allowed
          ? safety.reason
          : activeProfileId
          ? `Perfil activo: ${activeProfileId}`
          : 'Seleccioná cualquier mixer registrada y compatible con este portaestudio'
      }
    >
      <span className="font-mono text-[8.5px] font-bold tracking-[0.06em] text-[#d89d50] whitespace-nowrap">
        {label}
      </span>
      <select
        aria-label="Seleccionar mixer compatible en Mixer Bay"
        data-testid="mixer-bay-slot-select"
        value={selectValue}
        disabled={!safety.allowed}
        onChange={handleChange}
        className={`border border-[#5a5348] bg-[#22201d] font-mono text-[#f4efe6] cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed ${
          compact
            ? 'px-1.5 py-0.5 text-[9.5px] max-w-[210px]'
            : 'px-2 py-0.5 text-[10px] max-w-[260px]'
        }`}
      >
        {allowsStandalone && (
          <option value={STANDALONE_OPTION_VALUE}>
            Ninguna (modo independiente)
          </option>
        )}
        {options.map((opt) => {
          const disabledOption = !opt.authorized || opt.isPendingIntegration;
          const suffix = opt.isPendingIntegration
            ? ' [PENDIENTE DSP]'
            : !opt.authorized
            ? ' [INCOMPATIBLE]'
            : opt.isFixedSystem
            ? ' [ORIGINAL]'
            : '';
          return (
            <option
              key={opt.descriptor.mixerId}
              value={opt.descriptor.mixerId}
              disabled={disabledOption}
            >
              {opt.descriptor.displayName} ({opt.descriptor.shortName}){suffix}
            </option>
          );
        })}
      </select>
      {!compact && activeDescriptor && (
        <span
          className="font-mono text-[9px] text-[#bdb6aa] whitespace-nowrap hidden xl:inline"
          data-testid="mixer-bay-slot-selected-name"
        >
          {activeDescriptor.inputChannelCount}ch
          {activeDescriptor.groupBusCount > 0 ? `→${activeDescriptor.groupBusCount}g` : ' directo'}
        </span>
      )}
      <span
        className={`border px-1 py-[1px] font-mono text-[8px] font-bold tracking-[0.04em] whitespace-nowrap ${badgeTone}`}
        data-testid="mixer-bay-slot-badge"
      >
        {!safety.allowed ? 'BLOQ. TRANSP.' : badgeText}
      </span>
    </div>
  );
};
