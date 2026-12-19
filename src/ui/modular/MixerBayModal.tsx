import React, { useState } from 'react';
import type { MachineId } from '../../machines/Machine';
import {
  findConnectionProfile,
  listAuthorizedProfilesForRecorder,
  listDocumentedProfilesForRecorder,
  resolveConnectionProfile,
} from '../../machines/modular/MixerConnectionProfiles';
import {
  evaluateMixerExchangeSafety,
  type MixerBaySessionState,
  type MixerExchangeGuardContext,
  type MixerSwitchResult,
  selectMixerForRecorder,
} from '../../machines/modular/MixerBaySession';
import {
  isMixerAuthorizedForRecorder,
  type RegisteredMixerId,
} from '../../machines/modular/MixerRegistry';
import { buildAriaR504CassetteCompatibilityMatrix } from '../../machines/ariaR504/AriaR504Config';
import { createDefaultMm30SessionState } from '../../machines/yamahaMt44/Mm30MixerUnit';
import type { EngineLiveTelemetry } from '../../engine/AudioEngine';
import type { KernelTelemetrySnapshot } from '../../dsp/tape/TapeCoreKernel';
import { AriaR504RackView, type AriaR504RackViewProps } from '../ariaR504/AriaR504RackView';
import { Mtr642MixerView } from '../mtr642/Mtr642MixerView';
import { Mtr642RearPanel } from '../mtr642/Mtr642RearPanel';
import {
  Mm30ChannelsPanel,
  Mm30MasterSectionPanel,
} from '../yamahaMt44/Mm30AuthenticConsole';
import { Mm30StandaloneMixerView } from '../yamahaMt44/Mm30StandaloneMixerView';
import {
  YamahaMt44DeckPanel,
  type YamahaMt44DeckPanelProps,
} from '../yamahaMt44/YamahaMt44DeckPanel';
import { MixerBaySlotSelector } from './MixerBaySlotSelector';
import { Mtr642GroupsAuxPanel } from './Mtr642GroupsAuxPanel';
import {
  computeAdaptiveMixerBayLayout,
  getRegisteredMixerOptionsForRecorder,
} from './mixerBayLayout';

type BayViewMode = 'bay' | 'r504' | 'mtr642' | 'mm30' | 'mtr-rear' | 'dual';

export interface MixerBayModalProps {
  state: MixerBaySessionState;
  initialView?: BayViewMode;
  transportGuard?: MixerExchangeGuardContext;
  yamahaDeckProps?: YamahaMt44DeckPanelProps | null;
  telemetry?: KernelTelemetrySnapshot;
  transportLabel?: string;
  subscribeLiveTelemetry?: (cb: (live: EngineLiveTelemetry) => void) => () => void;
  onAriaTransportAction?: AriaR504RackViewProps['onTransportAction'];
  onSelectRecorder?: (recorderId: MachineId) => void;
  onChangeState: (next: MixerBaySessionState) => MixerSwitchResult | void;
  onClose: () => void;
}

const SUPPORTED_MODULAR_RECORDERS: ReadonlyArray<{ id: MachineId; label: string }> = [
  { id: 'aria-r504', label: 'ARIA STUDIOTRACK IIII R504 (1984)' },
  { id: 'yamaha-mt44', label: 'Yamaha MT44 (1983)' },
];

export const MixerBayModal: React.FC<MixerBayModalProps> = ({
  state,
  initialView = 'bay',
  transportGuard,
  yamahaDeckProps = null,
  telemetry,
  transportLabel,
  subscribeLiveTelemetry,
  onAriaTransportAction,
  onSelectRecorder,
  onChangeState,
  onClose,
}) => {
  const ariaRecArmedMask: readonly [boolean, boolean, boolean, boolean] = [
    state.ariaR504State.channels[0].mode === 'rec',
    state.ariaR504State.channels[1].mode === 'rec',
    state.ariaR504State.channels[2].mode === 'rec',
    state.ariaR504State.channels[3].mode === 'rec',
  ];
  const activeRecArmedMask =
    state.activeRecorderId === 'aria-r504'
      ? ariaRecArmedMask
      : telemetry?.mtr642Telemetry?.recArmedMask;
  const ariaVuLevels = telemetry?.ariaR504Telemetry?.vuMeters ?? telemetry?.trackLevels;
  const ariaCounterDigits = telemetry?.ariaR504Telemetry?.counterDigits ?? 0;
  const [subView, setSubView] = useState<BayViewMode>(initialView);
  const [notice, setNotice] = useState<string | null>(null);
  const [inspectedMixerId, setInspectedMixerId] = useState<RegisteredMixerId | null>(null);

  const mixerOptions = getRegisteredMixerOptionsForRecorder(state.activeRecorderId);
  const safety = transportGuard
    ? evaluateMixerExchangeSafety(transportGuard)
    : { allowed: true as const, code: 'ALLOWED' as const, reason: '' };
  const activeProfile = state.activeMixerId
    ? resolveConnectionProfile(state.activeRecorderId, state.activeMixerId)
    : null;
  const adaptiveLayout = computeAdaptiveMixerBayLayout(
    state.activeRecorderId,
    state.activeMixerId
  );
  const inspectedProfile =
    inspectedMixerId !== null
      ? findConnectionProfile(state.activeRecorderId, inspectedMixerId)
      : activeProfile;
  const authorizedForRecorder = listAuthorizedProfilesForRecorder(state.activeRecorderId);
  const documentedForRecorder = listDocumentedProfilesForRecorder(state.activeRecorderId);
  const isYamahaMt44Selected = state.activeRecorderId === 'yamaha-mt44';

  const handleRecorderChange = (recorderId: MachineId) => {
    if (!safety.allowed) {
      setNotice(safety.reason);
      return;
    }
    if (onSelectRecorder) {
      onSelectRecorder(recorderId);
      setInspectedMixerId(null);
      setNotice(`Grabador activo: ${recorderId}.`);
      return;
    }
    const allowedMixers = listAuthorizedProfilesForRecorder(recorderId);
    let keepMixer: RegisteredMixerId | null =
      state.activeMixerId && isMixerAuthorizedForRecorder(state.activeMixerId, recorderId)
        ? state.activeMixerId
        : null;
    // Yamaha MT44 cannot be detached from a console; default to its original MM30.
    if (recorderId === 'yamaha-mt44' && keepMixer === null) {
      keepMixer = 'yamaha-mm30';
    }
    const nextProfile = keepMixer ? resolveConnectionProfile(recorderId, keepMixer) : null;
    const nextState: MixerBaySessionState = {
      ...state,
      activeRecorderId: recorderId,
      activeMixerId: keepMixer,
      activeConnectionProfileId: nextProfile?.profileId ?? null,
      unresolvedMixerId: null,
      resolutionStatus: nextProfile ? 'ok' : 'detached',
      resolutionMessage: null,
    };
    const res = onChangeState(nextState);
    setInspectedMixerId(null);
    if (res && !res.accepted) {
      setNotice(res.reason);
      return;
    }
    setNotice(
      allowedMixers.length > 0
        ? `Grabador activo: ${recorderId}. Perfiles autorizados: ${allowedMixers.map((p) => p.displayName).join(', ')}.`
        : 'Sin perfiles autorizados.'
    );
  };

  const handleSelectMixer = (mixerId: RegisteredMixerId | null) => {
    setInspectedMixerId(mixerId);
    const res = selectMixerForRecorder(state, mixerId, transportGuard);
    if (!res.accepted) {
      setNotice(res.reason);
      return;
    }
    const applied = onChangeState(res.state);
    if (applied && !applied.accepted) {
      setNotice(applied.reason);
      return;
    }
    setNotice(res.reason);
  };

  const handleSelectMixerFromSlot = (
    mixerId: RegisteredMixerId | null,
    contextView: BayViewMode
  ) => {
    setInspectedMixerId(mixerId);
    const res = selectMixerForRecorder(state, mixerId, transportGuard);
    if (!res.accepted) {
      setNotice(res.reason);
      return;
    }
    const applied = onChangeState(res.state);
    if (applied && !applied.accepted) {
      setNotice(applied.reason);
      return;
    }
    setNotice(res.reason);
    if (contextView === 'mtr642' || contextView === 'mm30') {
      if (mixerId === 'mtr-642') {
        setSubView('mtr642');
      } else if (mixerId === 'yamaha-mm30') {
        setSubView('mm30');
      } else if (mixerId === null) {
        setSubView(state.activeRecorderId === 'aria-r504' ? 'r504' : 'bay');
      } else {
        setSubView('dual');
      }
    }
  };

  if (subView === 'r504') {
    return (
      <div className="fixed inset-0 z-50 bg-[#171615] overflow-hidden">
        <AriaR504RackView
          state={state.ariaR504State}
          vuLevels={ariaVuLevels}
          counterDigits={ariaCounterDigits}
          transportLabel={transportLabel}
          onTransportAction={onAriaTransportAction}
          onChangeState={(ariaR504State) => onChangeState({ ...state, ariaR504State })}
          onClose={() => setSubView('bay')}
        />
      </div>
    );
  }

  if (subView === 'mtr642') {
    return (
      <div className="fixed inset-0 z-50 bg-[#171615] overflow-hidden">
        <Mtr642MixerView
          state={state.mtr642State}
          mtr642Telemetry={telemetry?.mtr642Telemetry}
          recArmedTracks={activeRecArmedMask}
          subscribeLiveTelemetry={subscribeLiveTelemetry}
          onChangeState={(mtr642State) => onChangeState({ ...state, mtr642State })}
          onClose={() => setSubView('bay')}
          mixerBaySlot={
            <MixerBaySlotSelector
              compact
              recorderId={state.activeRecorderId}
              activeMixerId={state.activeMixerId}
              activeProfileId={state.activeConnectionProfileId}
              transportGuard={transportGuard}
              onSelectMixer={(id) => handleSelectMixerFromSlot(id, 'mtr642')}
            />
          }
        />
      </div>
    );
  }

  if (subView === 'mm30') {
    const currentMm30 = state.yamahaMm30State ?? createDefaultMm30SessionState();
    return (
      <div className="fixed inset-0 z-50 bg-[#171615] overflow-hidden">
        <Mm30StandaloneMixerView
          state={currentMm30}
          pairedRecorderLabel={
            state.activeRecorderId === 'aria-r504'
              ? 'ARIA STUDIOTRACK IIII R504'
              : 'Yamaha MT44'
          }
          onChangeState={(yamahaMm30State) => onChangeState({ ...state, yamahaMm30State })}
          onClose={() => setSubView('bay')}
          mixerBaySlot={
            <MixerBaySlotSelector
              compact
              recorderId={state.activeRecorderId}
              activeMixerId={state.activeMixerId}
              activeProfileId={state.activeConnectionProfileId}
              transportGuard={transportGuard}
              onSelectMixer={(id) => handleSelectMixerFromSlot(id, 'mm30')}
            />
          }
        />
      </div>
    );
  }

  if (subView === 'mtr-rear') {
    return (
      <div className="fixed inset-0 z-50 bg-[#171615] overflow-hidden">
        <Mtr642RearPanel onClose={() => setSubView('dual')} titleSuffix="1984" />
      </div>
    );
  }

  if (subView === 'dual') {
    const cassetteRows = buildAriaR504CassetteCompatibilityMatrix().filter((r) => r.isSelectable);
    const currentMm30 = state.yamahaMm30State ?? createDefaultMm30SessionState();

    const slotSelector = (
      <MixerBaySlotSelector
        compact
        recorderId={state.activeRecorderId}
        activeMixerId={state.activeMixerId}
        activeProfileId={state.activeConnectionProfileId}
        transportGuard={transportGuard}
        onSelectMixer={(id) => handleSelectMixerFromSlot(id, 'dual')}
      />
    );

    const patchMm30State = (mutator: (prev: typeof currentMm30) => typeof currentMm30) => {
      onChangeState({ ...state, yamahaMm30State: mutator(currentMm30) });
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
      onChangeState({ ...state, yamahaMm30State: { ...currentMm30, channels } });
    };

    const restoreMm30FactoryPreEq = () => {
      onChangeState({
        ...state,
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

    // Combination B: ARIA R504 + Yamaha MM30 (balanced 2-column authentic composition)
    if (adaptiveLayout.mode === 'balanced-mm30-pair') {
      return (
        <div
          className="fixed inset-0 z-50 bg-[#171615] text-[#e8e5de] flex flex-col p-2 gap-1.5 overflow-hidden"
          data-testid="aria-r504-mm30-dual-view"
          data-layout-mode={adaptiveLayout.mode}
          data-active-mixer={state.activeMixerId ?? 'none'}
        >
          <div className="flex items-center justify-between border border-[#34322f] bg-[#201f1d] px-3 py-1 shrink-0 gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-display text-xs font-bold tracking-[0.06em] whitespace-nowrap">
                ARIA STUDIOTRACK IIII R504 + {adaptiveLayout.mixerDisplayName}
              </span>
              <span className="font-mono text-[9.5px] text-[#a39e95] whitespace-nowrap truncate">
                · {adaptiveLayout.layoutSummary} · R504 LINE IN Z: PENDING
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {slotSelector}
              <button
                type="button"
                onClick={() => setSubView('r504')}
                className="border border-[#4d4a44] bg-[#272522] px-2 py-0.5 font-mono text-[9.5px] cursor-pointer whitespace-nowrap"
              >
                SOLO R504
              </button>
              <button
                type="button"
                onClick={() => setSubView('mm30')}
                className="border border-[#4d4a44] bg-[#272522] px-2 py-0.5 font-mono text-[9.5px] cursor-pointer whitespace-nowrap"
              >
                SOLO MM30
              </button>
              <button
                type="button"
                onClick={() => setSubView('bay')}
                className="border border-[#875831] bg-[#3f2c1a] px-2.5 py-0.5 font-mono text-[9.5px] text-[#f3e3d0] cursor-pointer whitespace-nowrap"
              >
                MIXER BAY
              </button>
              <button
                type="button"
                onClick={onClose}
                className="border border-[#5c5851] bg-[#2e2c29] px-2.5 py-0.5 font-mono text-[9.5px] cursor-pointer whitespace-nowrap"
              >
                CERRAR
              </button>
            </div>
          </div>
          {notice && (
            <div className="border border-[#4c4842] bg-[#161513] px-2.5 py-1 font-mono text-[9.5px] text-[#d89d50] shrink-0">
              {notice}
            </div>
          )}
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row items-stretch gap-2 overflow-auto">
            {/* Left column: Authentic MM30 4-Channel Strips (identical component used with MT44) */}
            <div className="w-full lg:w-[512px] xl:w-[540px] shrink-0 flex flex-col min-h-0">
              <Mm30ChannelsPanel
                mm30={currentMm30}
                allowPreEqSwap
                pairedRecorderLabel="ARIA R504 LINE IN/OUT 1–4"
                onUpdateChannel={updateMm30Channel}
                onRestoreFactoryPreEqFallback={restoreMm30FactoryPreEq}
              />
            </div>

            {/* Right column: Authentic 3U ARIA R504 Rack + MM30 Master/BBD/EQ + Tape/Loops */}
            <div className="flex-1 min-w-0 flex flex-col justify-between gap-2 min-h-0">
              <div className="shrink-0">
                <AriaR504RackView
                  embedded
                  state={state.ariaR504State}
                  vuLevels={ariaVuLevels}
                  counterDigits={ariaCounterDigits}
                  transportLabel={transportLabel}
                  onTransportAction={onAriaTransportAction}
                  onChangeState={(ariaR504State) => onChangeState({ ...state, ariaR504State })}
                />
              </div>

              <div className="shrink-0">
                <Mm30MasterSectionPanel
                  mm30={currentMm30}
                  masterMeters={telemetry?.masterMeters}
                  masterPreFaderMeters={telemetry?.masterPreFaderMeters}
                  subscribeLiveTelemetry={subscribeLiveTelemetry}
                  onPatchMm30={patchMm30State}
                />
              </div>

              <div className="flex-1 min-h-0 flex flex-col justify-between gap-1.5 border border-[#34322f] bg-[#1e1d1b] p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-[10.5px] font-bold tracking-[0.04em] text-[#ebe7df] whitespace-nowrap">
                    R504 · CINTA, LOOPS Y PEDAL
                  </span>
                  <select
                    aria-label="Perfil Compact Cassette"
                    className="border border-[#4c4944] bg-[#141312] px-2 py-0.5 font-mono text-[9.5px] text-[#e8e5de] flex-1 max-w-[280px] min-w-0"
                    value={state.ariaR504State.activeCassetteProfileId}
                    onChange={(e) =>
                      onChangeState({
                        ...state,
                        ariaR504State: {
                          ...state.ariaR504State,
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
                  {state.ariaR504State.channels.map((ch, rawIdx) => {
                    const idx = rawIdx as 0 | 1 | 2 | 3;
                    return (
                      <button
                        key={ch.channelNumber}
                        type="button"
                        onClick={() => {
                          const nextR504 = structuredClone(state.ariaR504State);
                          nextR504.channels[idx].loop.uJointBridged = !ch.loop.uJointBridged;
                          onChangeState({ ...state, ariaR504State: nextR504 });
                        }}
                        className={`py-1 px-1 border font-mono text-[9px] cursor-pointer text-center leading-tight ${
                          ch.loop.uJointBridged
                            ? 'border-[#4b6f56] bg-[#1f3025] text-[#c5e2cd]'
                            : 'border-[#c9953e] bg-[#4c3818] text-[#f5dfb3]'
                        }`}
                      >
                        <div className="font-bold">FX {ch.channelNumber}</div>
                        <div className="text-[7.5px] opacity-85">
                          {ch.loop.uJointBridged ? 'BRIDGED' : 'INSERT'}
                        </div>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() =>
                      onChangeState({
                        ...state,
                        ariaR504State: {
                          ...state.ariaR504State,
                          footswitchClosed: !state.ariaR504State.footswitchClosed,
                        },
                      })
                    }
                    className={`py-1 px-1 border font-mono text-[8.5px] cursor-pointer text-center leading-tight ${
                      state.ariaR504State.footswitchClosed
                        ? 'border-[#c9382c] bg-[#6e211a] text-white'
                        : 'border-[#4d4a44] bg-[#272522] text-[#d4d0c8]'
                    }`}
                    title="Remote Footswitch (NO)"
                  >
                    <div className="font-bold">PEDAL</div>
                    <div className="text-[7.5px] opacity-85">
                      {state.ariaR504State.footswitchClosed ? 'CLOSED' : 'OPEN'}
                    </div>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#302e2a] pt-1 font-mono text-[8.5px] text-[#b4afa6]">
                  <span className="truncate">
                    MM30 TAPE OUT 1–4 (-10 dB) ↔ R504 LINE IN/OUT 1–4 (4→4 directo)
                  </span>
                  <span className="text-[#d89d50] shrink-0 whitespace-nowrap font-bold">
                    R504 LINE IN Z: PENDING · BBD bench: PENDING
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      );
    }

    // Combination C: Yamaha MT44 + MTR 6-4-2 (balanced 2-column authentic composition)
    if (adaptiveLayout.mode === 'balanced-mtr-pair') {
      return (
        <div
          className="fixed inset-0 z-50 bg-[#171615] text-[#e8e5de] flex flex-col p-2 gap-1.5 overflow-hidden"
          data-testid="yamaha-mt44-mtr642-dual-view"
          data-layout-mode={adaptiveLayout.mode}
          data-active-mixer={state.activeMixerId ?? 'none'}
        >
          <div className="flex items-center justify-between border border-[#34322f] bg-[#201f1d] px-3 py-1 shrink-0 gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-display text-xs font-bold tracking-[0.06em] whitespace-nowrap">
                Yamaha MT44 (1983) + {adaptiveLayout.mixerDisplayName}
              </span>
              <span className="font-mono text-[9.5px] text-[#a39e95] whitespace-nowrap truncate">
                · {adaptiveLayout.layoutSummary}
                {adaptiveLayout.pendingNotice ? ` · ${adaptiveLayout.pendingNotice}` : ''}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {slotSelector}
              <button
                type="button"
                onClick={() => setSubView('mtr642')}
                className="border border-[#4d4a44] bg-[#272522] px-2 py-0.5 font-mono text-[9.5px] cursor-pointer whitespace-nowrap"
              >
                SOLO MTR 6-4-2
              </button>
              <button
                type="button"
                onClick={() => setSubView('mtr-rear')}
                className="border border-[#875831] bg-[#2e2217] px-2 py-0.5 font-mono text-[9.5px] text-[#f0dec6] cursor-pointer whitespace-nowrap"
              >
                TRASERA MTR
              </button>
              <button
                type="button"
                onClick={() => setSubView('bay')}
                className="border border-[#875831] bg-[#3f2c1a] px-2.5 py-0.5 font-mono text-[9.5px] text-[#f3e3d0] cursor-pointer whitespace-nowrap"
              >
                MIXER BAY
              </button>
              <button
                type="button"
                onClick={onClose}
                className="border border-[#5c5851] bg-[#2e2c29] px-2.5 py-0.5 font-mono text-[9.5px] cursor-pointer whitespace-nowrap"
              >
                CERRAR
              </button>
            </div>
          </div>
          {notice && (
            <div className="border border-[#4c4842] bg-[#161513] px-2.5 py-1 font-mono text-[9.5px] text-[#d89d50] shrink-0">
              {notice}
            </div>
          )}
          <div className="flex-1 min-h-0 w-full grid grid-cols-1 xl:grid-cols-[minmax(460px,42fr)_minmax(0,58fr)] items-stretch gap-2 overflow-auto">
            {/* Left column: Real MT44 Deck + Cross-routing Status + Shared Groups & Aux MTR */}
            <div className="min-w-0 flex flex-col justify-between gap-1.5 min-h-0">
              {yamahaDeckProps ? (
                <div className="shrink-0">
                  <YamahaMt44DeckPanel {...yamahaDeckProps} compact />
                </div>
              ) : (
                <div className="shrink-0 border border-[#3a3630] bg-[#1e1d1a] px-3 py-2 flex flex-col gap-0.5 font-mono text-[10px]">
                  <span className="font-display text-xs font-bold text-[#e6c086]">
                    YAMAHA MT44 · TRANSPORT &amp; 4-TRACK DECK (Dolby B/C preservado)
                  </span>
                  <span className="text-[#aba59b]">
                    Seleccioná Yamaha MT44 como máquina activa para controlar el deck de transporte en vivo.
                  </span>
                </div>
              )}

              <div className="shrink-0 border border-[#3a3630] bg-[#1e1d1a] px-2.5 py-1 flex flex-wrap items-center justify-between gap-2 font-mono text-[9px]">
                <span className="text-[#aba59b] truncate">
                  MTR TAPE OUT 1–4 → MT44 IN 1–4 (-10 dB / 50 kΩ) · MT44 OUT 1–4 → MTR RET CH 3–6
                </span>
                <span className="text-[#d89d50] shrink-0 whitespace-nowrap font-bold">
                  MM30 &amp; PB44 en BYPASS total
                </span>
              </div>

              {adaptiveLayout.showGroupAndAuxPanel && (
                <Mtr642GroupsAuxPanel
                  state={state.mtr642State}
                  onChangeState={(mtr642State) => onChangeState({ ...state, mtr642State })}
                  title="GRUPOS & AUX MTR"
                  footerNote="4 pistas físicas MT44 · mt-lvl-trim: PENDING (1.0) · D5: PENDING_HARDWARE_VERIFICATION"
                />
              )}
            </div>

            {/* Right column: Authentic wooden-cheek MTR 6-4-2 console (fills full remaining width) */}
            <div className="min-w-0 w-full flex flex-col gap-1.5 min-h-0 overflow-y-auto">
              <Mtr642MixerView
                embedded
                state={state.mtr642State}
                mtr642Telemetry={telemetry?.mtr642Telemetry}
                recArmedTracks={activeRecArmedMask}
                subscribeLiveTelemetry={subscribeLiveTelemetry}
                onChangeState={(mtr642State) => onChangeState({ ...state, mtr642State })}
              />
            </div>
          </div>
        </div>
      );
    }

    // Combination D: Yamaha MT44 + Yamaha MM30 (original Producer Series RB30 2-column composition)
    if (adaptiveLayout.mode === 'rb30-original-pair') {
      return (
        <div
          className="fixed inset-0 z-50 bg-[#171615] text-[#e8e5de] flex flex-col p-2 gap-1.5 overflow-hidden"
          data-testid="yamaha-mt44-mm30-dual-view"
          data-layout-mode={adaptiveLayout.mode}
          data-active-mixer={state.activeMixerId ?? 'none'}
        >
          <div className="flex items-center justify-between border border-[#34322f] bg-[#201f1d] px-3 py-1 shrink-0 gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-display text-xs font-bold tracking-[0.06em] whitespace-nowrap">
                Yamaha MT44 (1983) + {adaptiveLayout.mixerDisplayName}
              </span>
              <span className="font-mono text-[9.5px] text-[#a39e95] whitespace-nowrap truncate">
                · {adaptiveLayout.layoutSummary}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {slotSelector}
              <button
                type="button"
                onClick={() => setSubView('mm30')}
                className="border border-[#4d4a44] bg-[#272522] px-2 py-0.5 font-mono text-[9.5px] cursor-pointer whitespace-nowrap"
              >
                SOLO MM30
              </button>
              <button
                type="button"
                onClick={() => setSubView('bay')}
                className="border border-[#875831] bg-[#3f2c1a] px-2.5 py-0.5 font-mono text-[9.5px] text-[#f3e3d0] cursor-pointer whitespace-nowrap"
              >
                MIXER BAY
              </button>
              <button
                type="button"
                onClick={onClose}
                className="border border-[#5c5851] bg-[#2e2c29] px-2.5 py-0.5 font-mono text-[9.5px] cursor-pointer whitespace-nowrap"
              >
                CERRAR
              </button>
            </div>
          </div>
          {notice && (
            <div className="border border-[#4c4842] bg-[#161513] px-2.5 py-1 font-mono text-[9.5px] text-[#d89d50] shrink-0">
              {notice}
            </div>
          )}
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row items-stretch gap-2 overflow-auto">
            {/* Left column: Original MM30 4-Channel Strips */}
            <div className="w-full lg:w-[540px] xl:w-[580px] shrink-0 flex flex-col min-h-0">
              <Mm30ChannelsPanel
                mm30={currentMm30}
                allowPreEqSwap
                pairedRecorderLabel="Yamaha MT44 (Sistema original + PB44)"
                onUpdateChannel={updateMm30Channel}
                onRestoreFactoryPreEqFallback={restoreMm30FactoryPreEq}
              />
            </div>

            {/* Right column: MM30 Master/BBD/EQ + Real MT44 Deck + PB44 accessory note */}
            <div className="flex-1 min-w-0 flex flex-col justify-between gap-1.5 min-h-0">
              <div className="shrink-0">
                <Mm30MasterSectionPanel
                  mm30={currentMm30}
                  masterMeters={telemetry?.masterMeters}
                  masterPreFaderMeters={telemetry?.masterPreFaderMeters}
                  subscribeLiveTelemetry={subscribeLiveTelemetry}
                  onPatchMm30={patchMm30State}
                />
              </div>

              {yamahaDeckProps ? (
                <div className="shrink-0">
                  <YamahaMt44DeckPanel {...yamahaDeckProps} compact />
                </div>
              ) : (
                <div className="flex-1 flex flex-col justify-center border border-[#3a3630] bg-[#1e1d1a] px-3 py-2 font-mono text-[10px] gap-0.5">
                  <span className="font-display text-xs font-bold text-[#e6c086]">
                    YAMAHA MT44 (1983) · SISTEMA ORIGINAL PRODUCER SERIES (Dolby B/C preservado)
                  </span>
                  <span className="text-[#aba59b]">
                    MM30 TAPE OUT 1–4 → MT44 LINE IN 1–4 · MT44 LINE OUT 1–4 → MM30 TAPE IN 1–4
                  </span>
                </div>
              )}

              {adaptiveLayout.showPb44AccessoryNote && (
                <div className="shrink-0 border border-[#3a3630] bg-[#1e1d1a] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[9.5px]">
                  <span className="text-[#b4afa6]">
                    MM30 TAPE OUT 1–4 → MT44 IN 1–4 · MT44 OUT 1–4 → MM30 TAPE IN 1–4
                  </span>
                  <span className="text-[#9bd3aa] shrink-0 whitespace-nowrap font-bold">
                    Yamaha PB44 Patchbay pasivo integrado (1983)
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      );
    }

    // Standalone recorder mode (e.g., ARIA R504 with activeMixerId === null)
    if (adaptiveLayout.mode === 'standalone') {
      return (
        <div
          className="fixed inset-0 z-50 bg-[#171615] text-[#e8e5de] flex flex-col p-2 gap-1.5 overflow-hidden"
          data-testid="mixer-bay-standalone-dual-view"
          data-layout-mode={adaptiveLayout.mode}
          data-active-mixer="none"
        >
          <div className="flex items-center justify-between border border-[#34322f] bg-[#201f1d] px-3 py-1 shrink-0 gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-display text-xs font-bold tracking-[0.06em] whitespace-nowrap">
                {state.activeRecorderId === 'aria-r504'
                  ? 'ARIA STUDIOTRACK IIII R504'
                  : state.activeRecorderId}{' '}
                · Modo independiente
              </span>
              <span className="font-mono text-[9.5px] text-[#a39e95] whitespace-nowrap truncate">
                · {adaptiveLayout.layoutSummary}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {slotSelector}
              <button
                type="button"
                onClick={() => setSubView('bay')}
                className="border border-[#875831] bg-[#3f2c1a] px-2.5 py-0.5 font-mono text-[9.5px] text-[#f3e3d0] cursor-pointer whitespace-nowrap"
              >
                MIXER BAY
              </button>
              <button
                type="button"
                onClick={onClose}
                className="border border-[#5c5851] bg-[#2e2c29] px-2.5 py-0.5 font-mono text-[9.5px] cursor-pointer whitespace-nowrap"
              >
                CERRAR
              </button>
            </div>
          </div>
          {notice && (
            <div className="border border-[#4c4842] bg-[#161513] px-2.5 py-1 font-mono text-[9.5px] text-[#d89d50] shrink-0">
              {notice}
            </div>
          )}
          <div className="flex-1 min-h-0 overflow-hidden">
            {state.activeRecorderId === 'aria-r504' ? (
              <AriaR504RackView
                state={state.ariaR504State}
                onChangeState={(ariaR504State) => onChangeState({ ...state, ariaR504State })}
              />
            ) : (
              <div className="h-full flex items-center justify-center border border-[#34322f] bg-[#1d1c19] font-mono text-xs text-[#b4afa6]">
                Seleccioná una mixer compatible desde el slot superior.
              </div>
            )}
          </div>
        </div>
      );
    }

    // Future registered mixer adaptive host (no bespoke view yet; never falls back to MTR 6-4-2)
    if (adaptiveLayout.mode === 'registered-generic') {
      return (
        <div
          className="fixed inset-0 z-50 bg-[#171615] text-[#e8e5de] flex flex-col p-2 gap-1.5 overflow-hidden"
          data-testid="mixer-bay-generic-dual-view"
          data-layout-mode={adaptiveLayout.mode}
          data-active-mixer={state.activeMixerId ?? 'none'}
        >
          <div className="flex items-center justify-between border border-[#34322f] bg-[#201f1d] px-3 py-1 shrink-0 gap-2">
            <span className="font-display text-xs font-bold tracking-[0.06em] whitespace-nowrap">
              {state.activeRecorderId} + {adaptiveLayout.mixerDisplayName}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              {slotSelector}
              <button
                type="button"
                onClick={() => setSubView('bay')}
                className="border border-[#875831] bg-[#3f2c1a] px-2.5 py-0.5 font-mono text-[9.5px] text-[#f3e3d0] cursor-pointer whitespace-nowrap"
              >
                MIXER BAY
              </button>
              <button
                type="button"
                onClick={onClose}
                className="border border-[#5c5851] bg-[#2e2c29] px-2.5 py-0.5 font-mono text-[9.5px] cursor-pointer whitespace-nowrap"
              >
                CERRAR
              </button>
            </div>
          </div>
          {notice && (
            <div className="border border-[#4c4842] bg-[#161513] px-2.5 py-1 font-mono text-[9.5px] text-[#d89d50] shrink-0">
              {notice}
            </div>
          )}
          <div className="flex-1 min-h-0 flex flex-col gap-2 border border-[#34322f] bg-[#1e1d1b] p-4 font-mono text-xs text-[#cfc9be]">
            <div className="font-display text-sm font-bold text-[#e6c086]">
              {adaptiveLayout.mixerDisplayName}
            </div>
            <div>{adaptiveLayout.layoutSummary}</div>
            {activeProfile && (
              <div className="grid grid-cols-1 gap-1 pt-2">
                {activeProfile.links.map((lk) => (
                  <div
                    key={lk.id}
                    className="flex justify-between border border-[#34322f] bg-[#161513] px-2.5 py-1 text-[10px]"
                  >
                    <span>
                      {lk.sourceEndpoint} → {lk.targetEndpoint}
                    </span>
                    <span className={lk.status === 'ACTIVE' ? 'text-[#9bd3aa]' : 'text-[#e0ad63]'}>
                      {lk.status} ({lk.certainty})
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      );
    }

    const activeLabel = adaptiveLayout.mixerDisplayName;

    return (
      <div
        className="fixed inset-0 z-50 bg-[#171615] text-[#e8e5de] flex flex-col p-2 gap-1.5 overflow-hidden"
        data-testid="aria-r504-mtr642-dual-view"
        data-layout-mode={adaptiveLayout.mode}
        data-active-mixer={state.activeMixerId ?? 'none'}
      >
        {/* Single compact top bar inside 1280x720 */}
        <div className="flex items-center justify-between border border-[#34322f] bg-[#201f1d] px-3 py-1 shrink-0 gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-display text-xs font-bold tracking-[0.06em] whitespace-nowrap">
              ARIA STUDIOTRACK IIII R504 + {activeLabel}
            </span>
            <span className="font-mono text-[9.5px] text-[#a39e95] whitespace-nowrap truncate">
              · {adaptiveLayout.layoutSummary}
              {adaptiveLayout.pendingNotice ? ` · ${adaptiveLayout.pendingNotice}` : ''}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {slotSelector}
            <button
              type="button"
              onClick={() => setSubView('r504')}
              className="border border-[#4d4a44] bg-[#272522] px-2 py-0.5 font-mono text-[9.5px] cursor-pointer whitespace-nowrap"
            >
              SOLO R504
            </button>
            <button
              type="button"
              onClick={() => setSubView('mtr642')}
              className="border border-[#4d4a44] bg-[#272522] px-2 py-0.5 font-mono text-[9.5px] cursor-pointer whitespace-nowrap"
            >
              SOLO MTR 6-4-2
            </button>
            <button
              type="button"
              onClick={() => setSubView('mtr-rear')}
              className="border border-[#875831] bg-[#2e2217] px-2 py-0.5 font-mono text-[9.5px] text-[#f0dec6] cursor-pointer whitespace-nowrap"
            >
              TRASERA MTR
            </button>
            <button
              type="button"
              onClick={() => setSubView('bay')}
              className="border border-[#875831] bg-[#3f2c1a] px-2.5 py-0.5 font-mono text-[9.5px] text-[#f3e3d0] cursor-pointer whitespace-nowrap"
            >
              MIXER BAY
            </button>
            <button
              type="button"
              onClick={onClose}
              className="border border-[#5c5851] bg-[#2e2c29] px-2.5 py-0.5 font-mono text-[9.5px] cursor-pointer whitespace-nowrap"
            >
              CERRAR
            </button>
          </div>
        </div>
        {notice && (
          <div className="border border-[#4c4842] bg-[#161513] px-2.5 py-1 font-mono text-[9.5px] text-[#d89d50] shrink-0">
            {notice}
          </div>
        )}

        {/* Main 1280x720+ Studio Pair: Full-bleed fluid 45/55 split — Left 3-tier R504 Rack + Stacked Controls | Right MTR Rear + Front Console */}
        <div className="flex-1 min-h-0 w-full grid grid-cols-1 xl:grid-cols-[minmax(530px,45fr)_minmax(0,55fr)] items-stretch gap-2 overflow-hidden">
          {/* Left column: 3-tier compactSideBySide R504 Rack + stacked Tape/Loops & MTR Group/Aux cards filling height */}
          <div className="min-w-0 flex flex-col gap-1.5 overflow-hidden min-h-0">
            <div className="shrink-0">
              <AriaR504RackView
                embedded
                compactSideBySide
                state={state.ariaR504State}
                vuLevels={ariaVuLevels}
                counterDigits={ariaCounterDigits}
                transportLabel={transportLabel}
                onTransportAction={onAriaTransportAction}
                onChangeState={(ariaR504State) => onChangeState({ ...state, ariaR504State })}
              />
            </div>

            {/* R504 Tape, FX Loops & Footswitch */}
            <div className="shrink-0 flex flex-col gap-2 border border-[#34322f] bg-[#1e1d1b] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-[11px] font-bold tracking-[0.04em] text-[#ebe7df] whitespace-nowrap">
                  R504 · CINTA, LOOPS Y PEDAL
                </span>
                <select
                  aria-label="Perfil Compact Cassette"
                  className="border border-[#4c4944] bg-[#141312] px-2 py-0.5 font-mono text-[9.5px] text-[#e8e5de] flex-1 max-w-[280px] min-w-0"
                  value={state.ariaR504State.activeCassetteProfileId}
                  onChange={(e) =>
                    onChangeState({
                      ...state,
                      ariaR504State: {
                        ...state.ariaR504State,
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
                {state.ariaR504State.channels.map((ch, rawIdx) => {
                  const idx = rawIdx as 0 | 1 | 2 | 3;
                  return (
                    <button
                      key={ch.channelNumber}
                      type="button"
                      onClick={() => {
                        const nextR504 = structuredClone(state.ariaR504State);
                        nextR504.channels[idx].loop.uJointBridged = !ch.loop.uJointBridged;
                        onChangeState({ ...state, ariaR504State: nextR504 });
                      }}
                      className={`py-1.5 px-1 border font-mono text-[9px] cursor-pointer text-center leading-tight ${
                        ch.loop.uJointBridged
                          ? 'border-[#4b6f56] bg-[#1f3025] text-[#c5e2cd]'
                          : 'border-[#c9953e] bg-[#4c3818] text-[#f5dfb3]'
                      }`}
                    >
                      <div className="font-bold">FX {ch.channelNumber}</div>
                      <div className="text-[7.5px] opacity-85">
                        {ch.loop.uJointBridged ? 'BRIDGED' : 'INSERT'}
                      </div>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() =>
                    onChangeState({
                      ...state,
                      ariaR504State: {
                        ...state.ariaR504State,
                        footswitchClosed: !state.ariaR504State.footswitchClosed,
                      },
                    })
                  }
                  className={`py-1.5 px-1 border font-mono text-[8.5px] cursor-pointer text-center leading-tight ${
                    state.ariaR504State.footswitchClosed
                      ? 'border-[#c9382c] bg-[#6e211a] text-white'
                      : 'border-[#4d4a44] bg-[#272522] text-[#d4d0c8]'
                  }`}
                  title="Remote Footswitch (NO)"
                >
                  <div className="font-bold">PEDAL</div>
                  <div className="text-[7.5px] opacity-85">
                    {state.ariaR504State.footswitchClosed ? 'CLOSED' : 'OPEN'}
                  </div>
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-[#302e2a] pt-1.5 font-mono text-[8.5px] text-[#b4afa6]">
                <span className="truncate">
                  MTR TAPE LINE OUT 1–4 ↔ R504 LINE IN/OUT 1–4
                </span>
                <span className="text-[#9e9991] shrink-0 whitespace-nowrap">
                  Type I, III, IV y PENDING bloqueados
                </span>
              </div>
            </div>

            {/* MTR 6-4-2 Groups & Auxiliary Master Knobs (shared panel) */}
            <Mtr642GroupsAuxPanel
              state={state.mtr642State}
              onChangeState={(mtr642State) => onChangeState({ ...state, mtr642State })}
            />
          </div>

          {/* Right column: Full-width MTR 6-4-2 Rear Panel directly above matching Front Console */}
          <div className="min-w-0 w-full flex flex-col gap-1 min-h-0 overflow-y-auto">
            <div className="shrink-0">
              <Mtr642RearPanel compact />
            </div>
            <div className="flex-1 min-h-0 flex flex-col">
              <Mtr642MixerView
                embedded
                state={state.mtr642State}
                mtr642Telemetry={telemetry?.mtr642Telemetry}
                recArmedTracks={activeRecArmedMask}
                subscribeLiveTelemetry={subscribeLiveTelemetry}
                onChangeState={(mtr642State) => onChangeState({ ...state, mtr642State })}
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#121110] p-3 overflow-hidden"
      data-testid="case-mixer-bay-modal"
    >
      <div className="flex h-full max-h-[690px] w-full max-w-[1232px] flex-col border border-[#3e3b36] bg-[#1b1a18] text-[#e8e5de] p-3 gap-2 overflow-hidden">
        {/* Top bar */}
        <div className="flex items-center justify-between border border-[#34322f] bg-[#22211f] px-3 py-1.5 shrink-0">
          <div className="flex items-center gap-3">
            <span className="font-display text-sm font-bold tracking-[0.06em]">
              C.A.S.E. MIXER BAY
            </span>
            <span className="font-mono text-[10px] text-[#9e9991]">
              Grabadores y mixers independientes · Perfiles explícitos verificados
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="border border-[#504d47] bg-[#2b2926] px-2.5 py-0.5 font-mono text-[10px] cursor-pointer whitespace-nowrap"
              onClick={() => setSubView('r504')}
            >
              ABRIR R504
            </button>
            <button
              type="button"
              className="border border-[#504d47] bg-[#2b2926] px-2.5 py-0.5 font-mono text-[10px] cursor-pointer whitespace-nowrap"
              onClick={() => setSubView('mtr642')}
            >
              ABRIR MTR 6-4-2
            </button>
            <button
              type="button"
              className="border border-[#504d47] bg-[#2b2926] px-2.5 py-0.5 font-mono text-[10px] cursor-pointer whitespace-nowrap"
              onClick={() => setSubView('mm30')}
            >
              ABRIR MM30
            </button>
            <button
              type="button"
              className="border border-[#875831] bg-[#3f2c1a] px-2.5 py-0.5 font-mono text-[10px] text-[#f3e3d0] cursor-pointer whitespace-nowrap"
              onClick={() => setSubView('dual')}
            >
              VISTA DUAL
            </button>
            <button
              type="button"
              className="border border-[#66615a] bg-[#33312d] px-2.5 py-0.5 font-mono text-[10px] cursor-pointer whitespace-nowrap"
              onClick={onClose}
            >
              CERRAR
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="grid flex-1 min-h-0 grid-cols-12 gap-2.5">
          {/* Left: Recorder & Mixer selectors + Authentic hardware mini-preview */}
          <div className="col-span-5 flex flex-col gap-2 min-h-0">
            <div className="border border-[#34322f] bg-[#22211f] p-2.5 flex flex-col gap-1.5">
              <span className="font-display text-xs font-bold tracking-[0.04em]">
                1. Grabador compatible
              </span>
              {SUPPORTED_MODULAR_RECORDERS.map((rec) => (
                <button
                  key={rec.id}
                  type="button"
                  disabled={!safety.allowed && state.activeRecorderId !== rec.id}
                  className={`text-left px-2.5 py-1.5 font-mono text-[10.5px] border ${
                    state.activeRecorderId === rec.id
                      ? 'border-[#d89d50] bg-[#46361f] text-white cursor-pointer'
                      : !safety.allowed
                      ? 'border-[#2c2a27] bg-[#171614] text-[#6d6962] cursor-not-allowed'
                      : 'border-[#34322f] bg-[#1a1917] text-[#bab5ac] cursor-pointer'
                  }`}
                  onClick={() => handleRecorderChange(rec.id)}
                >
                  {rec.label}
                </button>
              ))}
              {isYamahaMt44Selected && (
                <div
                  className="border border-[#3d3933] bg-[#171614] px-2.5 py-1.5 font-mono text-[9.5px] text-[#a39e95]"
                  data-testid="yamaha-pb44-companion-note"
                >
                  Unidad complementaria del sistema MT44: <span className="text-[#e8e5de]">Yamaha PB44 Patchbay (1983)</span> — patchbay pasivo (no es un grabador independiente).
                </div>
              )}
            </div>

            <div className="border border-[#34322f] bg-[#22211f] p-2.5 flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-display text-xs font-bold tracking-[0.04em]">
                  2. Mixer independiente
                </span>
                <MixerBaySlotSelector
                  compact
                  label="SLOT"
                  recorderId={state.activeRecorderId}
                  activeMixerId={state.activeMixerId}
                  activeProfileId={state.activeConnectionProfileId}
                  transportGuard={transportGuard}
                  onSelectMixer={handleSelectMixer}
                />
              </div>
              {!safety.allowed && (
                <div
                  className="border border-[#8c4338] bg-[#361c18] px-2 py-1 font-mono text-[9.5px] text-[#f4c0b8]"
                  data-testid="mixer-bay-transport-lock"
                >
                  {safety.reason}
                </div>
              )}
              {state.resolutionStatus &&
                state.resolutionStatus !== 'ok' &&
                state.resolutionStatus !== 'detached' && (
                  <div
                    className="border border-[#9c6e2f] bg-[#362614] px-2 py-1 font-mono text-[9.5px] text-[#f2cf94]"
                    data-testid="mixer-bay-resolution-warning"
                  >
                    {state.resolutionMessage ??
                      `Resolución pendiente (${state.resolutionStatus}): ${state.unresolvedMixerId ?? 'desconocida'}.`}
                  </div>
                )}
              <button
                type="button"
                disabled={isYamahaMt44Selected || (!safety.allowed && state.activeMixerId !== null)}
                className={`text-left px-2.5 py-1.5 font-mono text-[10.5px] border ${
                  state.activeMixerId === null
                    ? 'border-[#6ea5d8] bg-[#22394f] text-white cursor-pointer'
                    : isYamahaMt44Selected || !safety.allowed
                    ? 'border-[#2c2a27] bg-[#171614] text-[#6d6962] cursor-not-allowed'
                    : 'border-[#34322f] bg-[#1a1917] text-[#bab5ac] cursor-pointer'
                }`}
                onClick={() => handleSelectMixer(null)}
              >
                Ninguna (grabador independiente)
              </button>
              {mixerOptions.map((opt) => {
                const { descriptor: mx, profile: docProfile, authorized, isPendingIntegration, badgeLabel } = opt;
                const selected = state.activeMixerId === mx.mixerId;
                const lockedByTransport = !safety.allowed && !selected;
                const isDisabled = !authorized || isPendingIntegration || lockedByTransport;
                return (
                  <button
                    key={mx.mixerId}
                    type="button"
                    disabled={isDisabled}
                    data-testid={`mixer-option-${mx.mixerId}`}
                    className={`text-left px-2.5 py-1.5 font-mono text-[10.5px] border ${
                      selected
                        ? 'border-[#5a9e6f] bg-[#23432e] text-white cursor-pointer'
                        : isPendingIntegration
                        ? 'border-[#6c4f24] bg-[#221b12] text-[#b89763] cursor-not-allowed'
                        : authorized && !lockedByTransport
                        ? 'border-[#34322f] bg-[#1a1917] text-[#e8e5de] cursor-pointer'
                        : 'border-[#2c2a27] bg-[#171614] text-[#6d6962] cursor-not-allowed'
                    }`}
                    onClick={() => handleSelectMixer(mx.mixerId)}
                  >
                    <div className="flex justify-between gap-2">
                      <span className="font-bold">{mx.displayName}</span>
                      <span className="text-[9px] shrink-0">{badgeLabel}</span>
                    </div>
                    <div className="text-[9px] text-[#a39e95]">{mx.architectureSummary}</div>
                    {isPendingIntegration && docProfile?.unavailableReason && (
                      <div className="text-[8.5px] text-[#d89d50] mt-0.5">
                        {docProfile.unavailableReason}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {notice && (
              <div className="border border-[#4c4842] bg-[#161513] px-2.5 py-1.5 font-mono text-[10px] text-[#d89d50]">
                {notice}
              </div>
            )}

            {/* Quick unit visual summary */}
            <div className="mt-auto border border-[#34322f] bg-[#22211f] px-2.5 py-2 font-mono text-[9.5px] text-[#a8a39a] flex justify-between items-center">
              <span>R504: 3U rack · CrO₂ 70 µs · Aria NR</span>
              <span>MTR: 6-4-2 · madera · inserts PENDING</span>
            </div>
          </div>

          {/* Right: Active connection profile map */}
          <div className="col-span-7 border border-[#34322f] bg-[#22211f] p-2.5 flex flex-col gap-2 min-h-0">
            <div className="flex items-center justify-between border-b border-[#34322f] pb-1.5">
              <span className="font-display text-xs font-bold tracking-[0.04em]">
                3. Perfil de conexión activo
              </span>
              <span className="font-mono text-[10px] text-[#a39e95]">
                {inspectedProfile
                  ? `${inspectedProfile.profileId}${!inspectedProfile.authorized ? ' (PENDIENTE / NO AUTORIZADO)' : ''}`
                  : 'DESCONECTADO'}
              </span>
            </div>

            {!inspectedProfile ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-1.5 font-mono text-xs text-[#948f87] text-center px-4">
                <div>
                  El grabador opera en modo independiente. Perfiles autorizados:{' '}
                  {authorizedForRecorder.length > 0
                    ? authorizedForRecorder.map((p) => p.displayName).join(', ')
                    : 'ninguno'}.
                </div>
                {documentedForRecorder.some((p) => !p.authorized) && (
                  <div className="text-[10px] text-[#d89d50]">
                    Perfiles documentados pendientes:{' '}
                    {documentedForRecorder
                      .filter((p) => !p.authorized)
                      .map((p) => p.displayName)
                      .join(', ')}.
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="font-mono text-[10px] text-[#b4afa6]">
                  Fuente: {inspectedProfile.documentationSource}
                </div>
                {inspectedProfile.unavailableReason && (
                  <div className="border border-[#6c4f24] bg-[#221b12] px-2.5 py-1.5 font-mono text-[9.5px] text-[#e0ad63]">
                    {inspectedProfile.unavailableReason}
                  </div>
                )}
                <div className="grid grid-cols-1 gap-1.5">
                  {inspectedProfile.links.map((lk) => (
                    <div
                      key={lk.id}
                      className="flex items-center justify-between border border-[#34322f] bg-[#181715] px-2.5 py-1.5 font-mono text-[10px]"
                    >
                      <span className="text-[#e8e5de]">{lk.sourceEndpoint}</span>
                      <span className="text-[#948f87]">→</span>
                      <span className="text-[#e8e5de]">{lk.targetEndpoint}</span>
                      <span
                        className={`text-[9px] font-bold ${
                          lk.status === 'ACTIVE' ? 'text-[#9bd3aa]' : 'text-[#e0ad63]'
                        }`}
                      >
                        {lk.status} ({lk.certainty})
                      </span>
                    </div>
                  ))}
                </div>
                {inspectedProfile.pendingNotes.length > 0 && (
                  <div className="mt-auto border-t border-[#34322f] pt-1.5 font-mono text-[9.5px] text-[#d89d50] flex flex-col gap-0.5">
                    {inspectedProfile.pendingNotes.map((n, i) => (
                      <div key={i}>• {n}</div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
