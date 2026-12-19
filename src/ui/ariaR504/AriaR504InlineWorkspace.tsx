import React, { useMemo } from 'react';
import type { EngineLiveTelemetry } from '../../engine/AudioEngine';
import type { KernelTelemetrySnapshot } from '../../dsp/tape/TapeCoreKernel';
import { buildAriaR504CassetteCompatibilityMatrix } from '../../machines/ariaR504/AriaR504Config';
import type {
  MixerBaySessionState,
  MixerExchangeGuardContext,
} from '../../machines/modular/MixerBaySession';
import type { RegisteredMixerId } from '../../machines/modular/MixerRegistry';
import { createDefaultMm30SessionState } from '../../machines/yamahaMt44/Mm30MixerUnit';
import { computeAdaptiveMixerBayLayout } from '../modular/mixerBayLayout';
import { MixerBaySlotSelector } from '../modular/MixerBaySlotSelector';
import { Mtr642GroupsAuxPanel } from '../modular/Mtr642GroupsAuxPanel';
import { Mtr642MixerView } from '../mtr642/Mtr642MixerView';
import { Mtr642RearPanel } from '../mtr642/Mtr642RearPanel';
import {
  Mm30ChannelsPanel,
  Mm30MasterSectionPanel,
} from '../yamahaMt44/Mm30AuthenticConsole';
import { AriaR504RackView, type AriaR504RackViewProps } from './AriaR504RackView';

export interface AriaR504InlineWorkspaceProps {
  mixerBayState: MixerBaySessionState;
  telemetry: KernelTelemetrySnapshot;
  transportLabel: string;
  transportGuard: MixerExchangeGuardContext;
  mixerBayNotice?: string | null;
  subscribeLiveTelemetry?: (cb: (live: EngineLiveTelemetry) => void) => () => void;
  onSelectMixer: (mixerId: RegisteredMixerId | null) => void;
  onChangeMixerBayState: (next: MixerBaySessionState) => void;
  onTransportAction: AriaR504RackViewProps['onTransportAction'];
  onOpenMixerBayModal: () => void;
}

/**
 * Espacio de trabajo principal en vivo para **ARIA STUDIOTRACK IIII R504 (1984)**.
 * Reemplaza la tarjeta placeholder anterior para que, al cargar o recargar la sesión
 * directamente en `aria-r504`, el usuario vea de inmediato el grabador y su mixer activa
 * (`mtr-642`, `yamaha-mm30` o modo independiente) sincronizados con el `AudioEngine`.
 */
export const AriaR504InlineWorkspace: React.FC<AriaR504InlineWorkspaceProps> = ({
  mixerBayState,
  telemetry,
  transportLabel,
  transportGuard,
  mixerBayNotice,
  subscribeLiveTelemetry,
  onSelectMixer,
  onChangeMixerBayState,
  onTransportAction,
  onOpenMixerBayModal,
}) => {
  const cassetteRows = useMemo(
    () => buildAriaR504CassetteCompatibilityMatrix().filter((r) => r.isSelectable),
    []
  );
  const activeMixerId =
    mixerBayState.activeRecorderId === 'aria-r504' ? mixerBayState.activeMixerId : null;
  const adaptiveLayout = computeAdaptiveMixerBayLayout('aria-r504', activeMixerId);
  const currentMm30 = mixerBayState.yamahaMm30State ?? createDefaultMm30SessionState();
  const ariaTel = telemetry.ariaR504Telemetry;
  const vuLevels: readonly [number, number, number, number] =
    ariaTel?.vuMeters ?? telemetry.trackLevels;
  const counterDigits = ariaTel?.counterDigits ?? 0;
  const recArmedTracks: readonly [boolean, boolean, boolean, boolean] = [
    mixerBayState.ariaR504State.channels[0].mode === 'rec',
    mixerBayState.ariaR504State.channels[1].mode === 'rec',
    mixerBayState.ariaR504State.channels[2].mode === 'rec',
    mixerBayState.ariaR504State.channels[3].mode === 'rec',
  ];

  const patchMm30State = (mutator: (prev: typeof currentMm30) => typeof currentMm30) => {
    onChangeMixerBayState({ ...mixerBayState, yamahaMm30State: mutator(currentMm30) });
  };

  const updateMm30Channel = (
    idx: number,
    patch: Partial<(typeof currentMm30)['channels'][number]>
  ) => {
    const channels = currentMm30.channels.map((ch, i) =>
      i === idx
        ? {
            ...ch,
            ...patch,
            ...(patch.toneDb !== undefined && patch.eqMidHighGainDb === undefined
              ? { eqMidHighGainDb: patch.toneDb }
              : {}),
          }
        : ch
    ) as typeof currentMm30['channels'];
    onChangeMixerBayState({
      ...mixerBayState,
      yamahaMm30State: { ...currentMm30, channels },
    });
  };

  const restoreMm30FactoryPreEq = () => {
    onChangeMixerBayState({
      ...mixerBayState,
      yamahaMm30State: {
        ...currentMm30,
        channels: currentMm30.channels.map((c) => ({
          ...c,
          preampModelId: 'yamaha-mt44',
          eqModelId: 'yamaha-mt44',
          trimDb: Math.max(0, Math.min(50, c.trimDb)),
          toneDb: Math.max(-12, Math.min(12, c.toneDb)),
          eqLowMidFreqHz: 250,
          eqLowMidGainDb: 0,
          eqMidHighFreqHz: 10000,
          eqMidHighGainDb: Math.max(-12, Math.min(12, c.toneDb)),
        })) as typeof currentMm30['channels'],
      },
    });
  };

  const r504LoopsAndCassetteCard = (
    <div className="shrink-0 flex flex-col gap-1 border border-[#34322f] bg-[#1e1d1b] p-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-display text-[10px] font-bold tracking-[0.05em] text-[#ebe7df] whitespace-nowrap">
          R504 · CINTA, LOOPS Y PEDAL
        </span>
        <select
          aria-label="Perfil Compact Cassette"
          className="border border-[#4c4944] bg-[#141312] px-2 py-0.5 font-mono text-[9.5px] text-[#e8e5de] flex-1 max-w-[320px] min-w-0"
          value={mixerBayState.ariaR504State.activeCassetteProfileId}
          onChange={(e) =>
            onChangeMixerBayState({
              ...mixerBayState,
              ariaR504State: {
                ...mixerBayState.ariaR504State,
                activeCassetteProfileId: e.target.value,
              },
            })
          }
        >
          {cassetteRows.map((row) => (
            <option key={row.profileId} value={row.profileId}>
              {row.displayName} [{row.status === 'COMPATIBLE' ? 'REF' : 'CrO2'}]
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-5 gap-1.5 items-stretch">
        {mixerBayState.ariaR504State.channels.map((ch, rawIdx) => {
          const idx = rawIdx as 0 | 1 | 2 | 3;
          return (
            <button
              key={ch.channelNumber}
              type="button"
              onClick={() => {
                const nextR504 = structuredClone(mixerBayState.ariaR504State);
                nextR504.channels[idx].loop.uJointBridged = !ch.loop.uJointBridged;
                onChangeMixerBayState({ ...mixerBayState, ariaR504State: nextR504 });
              }}
              className={`py-1 px-1.5 border font-mono text-[9.5px] cursor-pointer text-center leading-tight ${
                ch.loop.uJointBridged
                  ? 'border-[#4b6f56] bg-[#1f3025] text-[#c5e2cd]'
                  : 'border-[#c9953e] bg-[#4c3818] text-[#f5dfb3]'
              }`}
            >
              <div className="font-bold">FX {ch.channelNumber}</div>
              <div className="text-[8px] opacity-90">
                {ch.loop.uJointBridged ? 'BRIDGED' : 'INSERT'}
              </div>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() =>
            onChangeMixerBayState({
              ...mixerBayState,
              ariaR504State: {
                ...mixerBayState.ariaR504State,
                footswitchClosed: !mixerBayState.ariaR504State.footswitchClosed,
              },
            })
          }
          className={`py-1 px-1.5 border font-mono text-[9.5px] cursor-pointer text-center leading-tight ${
            mixerBayState.ariaR504State.footswitchClosed
              ? 'border-[#c9382c] bg-[#6e211a] text-white'
              : 'border-[#4d4a44] bg-[#272522] text-[#d4d0c8]'
          }`}
          title="Remote Footswitch (NO)"
        >
          <div className="font-bold">PEDAL</div>
          <div className="text-[8px] opacity-90">
            {mixerBayState.ariaR504State.footswitchClosed ? 'CLOSED' : 'OPEN'}
          </div>
        </button>
      </div>
    </div>
  );

  return (
    <div
      className="flex-1 flex flex-col min-w-0 min-h-0 p-1.5 gap-1 bg-[#171615] text-[#e8e5de] overflow-auto"
      data-testid="aria-r504-inline-workspace"
      data-active-mixer={activeMixerId ?? 'none'}
      data-layout-mode={adaptiveLayout.mode}
    >
      {/* Unified compact workspace utility header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border border-[#34322f] bg-[#201f1d] px-2 py-[3px] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-display text-[11.5px] font-bold tracking-[0.06em] whitespace-nowrap">
            ARIA STUDIOTRACK IIII R504 (1984)
            {activeMixerId ? ` + ${adaptiveLayout.mixerDisplayName}` : ' · Independiente'}
          </span>
          <span className="hidden md:inline font-mono text-[9px] text-[#a39e95] truncate">
            · aria-r504-head · CrO₂ 70 µs · Aria NR activo
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <MixerBaySlotSelector
            compact
            recorderId="aria-r504"
            activeMixerId={activeMixerId}
            activeProfileId={mixerBayState.activeConnectionProfileId}
            transportGuard={transportGuard}
            onSelectMixer={onSelectMixer}
          />
          <button
            type="button"
            onClick={onOpenMixerBayModal}
            className="border border-[#875831] bg-[#3f2c1a] px-2 py-0.5 font-mono text-[9px] text-[#f3e3d0] cursor-pointer whitespace-nowrap"
          >
            MIXER BAY
          </button>
        </div>
      </div>

      {mixerBayNotice && (
        <div
          data-testid="aria-r504-mixer-bay-notice"
          className="rounded border border-[#875831] bg-[#2a1f16] px-2 py-0.5 font-mono text-[9px] text-[#f3cfa0] shrink-0"
        >
          {mixerBayNotice}
        </div>
      )}

      {/* Active Combination View */}
      {activeMixerId === 'yamaha-mm30' ? (
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row items-stretch gap-1.5">
          <div className="w-full lg:w-[540px] xl:w-[580px] 2xl:w-[640px] shrink-0 flex flex-col min-h-0">
            <Mm30ChannelsPanel
              mm30={currentMm30}
              allowPreEqSwap
              pairedRecorderLabel="ARIA R504 LINE IN/OUT 1–4"
              onUpdateChannel={updateMm30Channel}
              onRestoreFactoryPreEqFallback={restoreMm30FactoryPreEq}
            />
          </div>
          <div className="flex-1 min-w-0 flex flex-col gap-1 min-h-0">
            <AriaR504RackView
              embedded
              state={mixerBayState.ariaR504State}
              vuLevels={vuLevels}
              counterDigits={counterDigits}
              transportLabel={transportLabel}
              onTransportAction={onTransportAction}
              onChangeState={(ariaR504State) =>
                onChangeMixerBayState({ ...mixerBayState, ariaR504State })
              }
            />
            <Mm30MasterSectionPanel
              mm30={currentMm30}
              masterMeters={telemetry.masterMeters}
              masterPreFaderMeters={telemetry.masterPreFaderMeters}
              subscribeLiveTelemetry={subscribeLiveTelemetry}
              onPatchMm30={patchMm30State}
            />
            {r504LoopsAndCassetteCard}
          </div>
        </div>
      ) : activeMixerId === 'mtr-642' ? (
        <div className="flex-1 min-h-0 w-full grid grid-cols-1 xl:grid-cols-[minmax(530px,45fr)_minmax(0,55fr)] items-stretch gap-1.5">
          <div className="min-w-0 flex flex-col gap-1 min-h-0">
            <AriaR504RackView
              embedded
              compactSideBySide
              state={mixerBayState.ariaR504State}
              vuLevels={vuLevels}
              counterDigits={counterDigits}
              transportLabel={transportLabel}
              onTransportAction={onTransportAction}
              onChangeState={(ariaR504State) =>
                onChangeMixerBayState({ ...mixerBayState, ariaR504State })
              }
            />
            {r504LoopsAndCassetteCard}
            <Mtr642GroupsAuxPanel
              state={mixerBayState.mtr642State}
              onChangeState={(mtr642State) =>
                onChangeMixerBayState({ ...mixerBayState, mtr642State })
              }
            />
          </div>
          <div className="min-w-0 w-full flex flex-col gap-1 min-h-0">
            <div className="shrink-0 w-full">
              <Mtr642RearPanel compact />
            </div>
            <div className="flex-1 min-h-0 w-full flex flex-col">
              <Mtr642MixerView
                embedded
                state={mixerBayState.mtr642State}
                mtr642Telemetry={telemetry.mtr642Telemetry}
                recArmedTracks={recArmedTracks}
                subscribeLiveTelemetry={subscribeLiveTelemetry}
                onChangeState={(mtr642State) =>
                  onChangeMixerBayState({ ...mixerBayState, mtr642State })
                }
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col justify-between gap-1.5">
          <div className="flex-1 min-h-0 flex flex-col">
            <AriaR504RackView
              embedded
              state={mixerBayState.ariaR504State}
              vuLevels={vuLevels}
              counterDigits={counterDigits}
              transportLabel={transportLabel}
              onTransportAction={onTransportAction}
              onChangeState={(ariaR504State) =>
                onChangeMixerBayState({ ...mixerBayState, ariaR504State })
              }
            />
          </div>
          {r504LoopsAndCassetteCard}
        </div>
      )}
    </div>
  );
};
