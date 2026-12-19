import React, { useMemo, useState } from 'react';
import {
  getDefaultParamsForProcessor,
  getDefaultParamsForRoute,
  getProcessorDescriptor,
  UNIVERSAL_PROCESSOR_CATALOG,
  type UniversalProcessorDescriptor,
  type UniversalProcessorType,
} from '../../dsp/effects/UniversalProcessorCatalog';
import {
  createDefaultMtr642ChannelInserts,
  createDefaultMtr642MasterFxBus,
  createDefaultMtr642MasterInserts,
  listMtr642ChannelInsertCatalog,
  listMtr642MasterFxCatalog,
  MTR_642_CHANNEL_INSERT_STAGES,
  MTR_642_MASTER_INSERT_SLOTS,
  MTR_642_VIRTUAL_FX_TARGETS,
} from '../../machines/mtr642/Mtr642MixerUnit';
import type {
  Mtr642ChannelInsertSlotIndex,
  Mtr642MasterFxBusId,
  Mtr642MasterInsertSlotIndex,
  Mtr642SessionState,
  Mtr642VirtualFxInsertSlot,
  Mtr642VirtualFxInsertTarget,
} from '../../machines/mtr642/Mtr642Types';
import { LinearFader } from '../controls/LinearFader';
import { FxParameterPanel } from '../effects/FxParameterPanel';
import { getFxVisualIdentity } from '../effects/fxVisualRegistry';

export type Mtr642FxPanelTab = 'channel-inserts' | 'master-fx' | 'legacy';

export interface Mtr642VirtualFxPanelProps {
  state: Mtr642SessionState;
  onChangeState: (next: Mtr642SessionState) => void;
  compact?: boolean;
  activeTab?: Mtr642FxPanelTab;
  onTabChange?: (tab: Mtr642FxPanelTab) => void;
  selectedChannelIdx?: number;
  onSelectChannel?: (channelIdx: number) => void;
}

const SELECTABLE_LEGACY_PROCESSORS = UNIVERSAL_PROCESSOR_CATALOG.filter(
  (desc) => desc.type !== 'bypass'
);

function groupByCategory(
  list: UniversalProcessorDescriptor[]
): Array<[string, UniversalProcessorDescriptor[]]> {
  const groups = new Map<string, UniversalProcessorDescriptor[]>();
  for (const d of list) {
    const cat = d.category ?? 'Otros';
    const arr = groups.get(cat) ?? [];
    arr.push(d);
    groups.set(cat, arr);
  }
  return Array.from(groups.entries());
}

export const Mtr642VirtualFxPanel: React.FC<Mtr642VirtualFxPanelProps> = ({
  state,
  onChangeState,
  compact = false,
  activeTab,
  onTabChange,
  selectedChannelIdx,
  onSelectChannel,
}) => {
  const [internalTab, setInternalTab] = useState<Mtr642FxPanelTab>('channel-inserts');
  const [internalChannelIdx, setInternalChannelIdx] = useState<number>(0);
  const [editingInsertKey, setEditingInsertKey] = useState<string | null>(null);
  const [editingMasterInsert, setEditingMasterInsert] = useState<Mtr642MasterInsertSlotIndex | null>(null);
  const [editingBus, setEditingBus] = useState<Mtr642MasterFxBusId | null>(null);

  // Legacy free-form virtual FX insert controls
  const [newTarget, setNewTarget] = useState<Mtr642VirtualFxInsertTarget>('master-stereo');
  const [newType, setNewType] = useState<UniversalProcessorType>(
    SELECTABLE_LEGACY_PROCESSORS[0]?.type ?? 'plate-reverb'
  );
  const [editingSlotId, setEditingSlotId] = useState<string | null>(null);

  const tab = activeTab ?? internalTab;
  const setTab = (next: Mtr642FxPanelTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };
  const chIdx = Math.max(0, Math.min(5, selectedChannelIdx ?? internalChannelIdx));
  const setChIdx = (next: number) => {
    setInternalChannelIdx(next);
    onSelectChannel?.(next);
  };

  const monoCatalogGroups = useMemo(
    () => groupByCategory(listMtr642ChannelInsertCatalog()),
    []
  );
  const stereoCatalogGroups = useMemo(
    () => groupByCategory(listMtr642MasterFxCatalog()),
    []
  );
  const legacyCatalogGroups = useMemo(
    () => groupByCategory(SELECTABLE_LEGACY_PROCESSORS),
    []
  );

  const legacySlots = state.virtualFxInserts ?? [];
  const activeChannel = state.channels[chIdx];
  const chInserts = activeChannel.channelInserts ?? createDefaultMtr642ChannelInserts();
  const masterInserts = state.masterInserts ?? createDefaultMtr642MasterInserts();
  const masterFxA = state.masterFxA ?? createDefaultMtr642MasterFxBus('fx-a');
  const masterFxB = state.masterFxB ?? createDefaultMtr642MasterFxBus('fx-b');

  const totalLoadedChannelInserts = state.channels.reduce(
    (sum, ch) =>
      sum + (ch.channelInserts ?? []).filter((s) => s.processorType !== 'bypass').length,
    0
  );
  const totalLoadedMasterInserts = masterInserts.filter((s) => s.processorType !== 'bypass').length;
  const totalLoadedMasterBuses =
    (masterFxA.processorType !== 'bypass' ? 1 : 0) +
    (masterFxB.processorType !== 'bypass' ? 1 : 0);
  const totalLoadedMaster = totalLoadedMasterInserts + totalLoadedMasterBuses;

  const updateChannelInsert = (
    channelIdx: number,
    slotIndex: Mtr642ChannelInsertSlotIndex,
    mutator: (
      prev: NonNullable<Mtr642SessionState['channels'][number]['channelInserts']>[number]
    ) => NonNullable<Mtr642SessionState['channels'][number]['channelInserts']>[number]
  ) => {
    const next = structuredClone(state);
    const current = next.channels[channelIdx].channelInserts ?? createDefaultMtr642ChannelInserts();
    current[slotIndex] = mutator(current[slotIndex]);
    next.channels[channelIdx].channelInserts = current;
    onChangeState(next);
  };

  const updateMasterInsert = (
    slotIndex: Mtr642MasterInsertSlotIndex,
    mutator: (
      prev: NonNullable<Mtr642SessionState['masterInserts']>[number]
    ) => NonNullable<Mtr642SessionState['masterInserts']>[number]
  ) => {
    const current = structuredClone(state.masterInserts ?? createDefaultMtr642MasterInserts());
    current[slotIndex] = mutator(current[slotIndex]);
    onChangeState({ ...state, masterInserts: current });
  };

  const updateMasterBus = (
    busId: Mtr642MasterFxBusId,
    mutator: (
      prev: NonNullable<Mtr642SessionState['masterFxA']>
    ) => NonNullable<Mtr642SessionState['masterFxA']>
  ) => {
    const key = busId === 'fx-a' ? 'masterFxA' : 'masterFxB';
    const current = structuredClone(state[key] ?? createDefaultMtr642MasterFxBus(busId));
    onChangeState({ ...state, [key]: mutator(current) });
  };

  // Legacy helpers
  const updateLegacySlots = (nextSlots: Mtr642VirtualFxInsertSlot[]) => {
    onChangeState({ ...state, virtualFxInserts: nextSlots });
  };

  const handleAddLegacySlot = () => {
    const id = `mtr-vfx-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const slot: Mtr642VirtualFxInsertSlot = {
      id,
      target: newTarget,
      processorType: newType,
      bypassed: false,
      params: { ...getDefaultParamsForProcessor(newType) },
    };
    updateLegacySlots([...legacySlots, slot]);
    setEditingSlotId(id);
  };

  return (
    <div
      className={`border border-[#3a3631] bg-[#1b1a18] text-[#e8e5de] flex flex-col gap-1.5 ${
        compact ? 'p-1.5' : 'p-2'
      }`}
      data-testid="mtr-642-virtual-fx-panel"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-1 border-b border-[#34322f] pb-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-display text-[9.5px] font-bold tracking-[0.06em] text-[#e8e4db] whitespace-nowrap">
            EFECTOS VIRTUALES MTR 6-4-2
          </span>
          <span className="font-mono text-[7.5px] text-[#9ec49f] whitespace-nowrap">
            CH: {totalLoadedChannelInserts} · M.INS: {totalLoadedMasterInserts} · BUS: {totalLoadedMasterBuses} · LIBRE: {legacySlots.length}
          </span>
        </div>
        <span
          className="font-mono text-[7.5px] font-bold text-[#d89d50] whitespace-nowrap"
          title="Los 6 inserts físicos traseros TRS permanecen PENDING_HARDWARE_VERIFICATION y deshabilitados"
        >
          6 TRS traseros: PENDING
        </span>
      </div>

      {/* Mode Tabs */}
      <div className="grid grid-cols-3 gap-1">
        <button
          type="button"
          data-testid="mtr-fx-tab-channels"
          onClick={() => setTab('channel-inserts')}
          className={`border px-1.5 py-0.5 font-mono text-[8px] font-bold cursor-pointer whitespace-nowrap ${
            tab === 'channel-inserts'
              ? 'border-[#5c9e71] bg-[#23432e] text-[#e6f5ea]'
              : 'border-[#3d3a35] bg-[#151412] text-[#b3aea4]'
          }`}
        >
          INSERTOS CH ({totalLoadedChannelInserts})
        </button>
        <button
          type="button"
          data-testid="mtr-fx-tab-master"
          onClick={() => setTab('master-fx')}
          className={`border px-1.5 py-0.5 font-mono text-[8px] font-bold cursor-pointer whitespace-nowrap ${
            tab === 'master-fx'
              ? 'border-[#5a94c4] bg-[#1d3345] text-[#e0f0fc]'
              : 'border-[#3d3a35] bg-[#151412] text-[#b3aea4]'
          }`}
        >
          MASTER FX ({totalLoadedMaster})
        </button>
        <button
          type="button"
          data-testid="mtr-fx-tab-legacy"
          onClick={() => setTab('legacy')}
          className={`border px-1.5 py-0.5 font-mono text-[8px] font-bold cursor-pointer whitespace-nowrap ${
            tab === 'legacy'
              ? 'border-[#d89d50] bg-[#46361f] text-[#f7e7c8]'
              : 'border-[#3d3a35] bg-[#151412] text-[#b3aea4]'
          }`}
        >
          LIBRES ({legacySlots.length})
        </button>
      </div>

      {/* TAB 1: Per-Channel 3 Fixed Insert Slots (INSERT 1 PRE EQ, INSERT 2/3 POST EQ PRE FADER/PAN) */}
      {tab === 'channel-inserts' && (
        <div className="flex flex-col gap-1" data-testid="mtr-channel-inserts-editor">
          {/* Quick CH 1–6 Selector */}
          <div className="grid grid-cols-6 gap-1">
            {[0, 1, 2, 3, 4, 5].map((i) => {
              const c = state.channels[i];
              const count = (c.channelInserts ?? []).filter(
                (s) => s.processorType !== 'bypass'
              ).length;
              return (
                <button
                  key={i}
                  type="button"
                  data-testid={`mtr-fx-select-ch-${i + 1}`}
                  onClick={() => setChIdx(i)}
                  className={`border py-0.5 font-mono text-[8px] font-bold cursor-pointer leading-tight ${
                    i === chIdx
                      ? 'border-[#d89d50] bg-[#3f311d] text-[#f7e7c8]'
                      : 'border-[#3d3a35] bg-[#141312] text-[#c2bdb3]'
                  }`}
                >
                  CH {i + 1}
                  {count > 0 && <span className="text-[#78c98f]"> ·{count}</span>}
                </button>
              );
            })}
          </div>

          <div className="font-mono text-[7.5px] text-[#9e9991] flex items-center justify-between px-0.5">
            <span>
              CH {chIdx + 1}: PRE → INS 1 → EQ → INS 2 → INS 3 → FADER/PAN
            </span>
            <span className="tabular-nums">
              FX A {Math.round((activeChannel.fxSendA ?? 0) * 100)}% · FX B{' '}
              {Math.round((activeChannel.fxSendB ?? 0) * 100)}%
            </span>
          </div>

          <div className="flex flex-col gap-1">
            {MTR_642_CHANNEL_INSERT_STAGES.map((meta) => {
              const slot = chInserts[meta.slotIndex];
              const isEmpty = slot.processorType === 'bypass';
              const desc = isEmpty ? null : getProcessorDescriptor(slot.processorType);
              const editKey = `${chIdx}-${meta.slotIndex}`;
              const isEditing = editingInsertKey === editKey;
              return (
                <div
                  key={meta.slotIndex}
                  data-testid={`mtr-ch-${chIdx + 1}-insert-${meta.slotIndex + 1}-panel`}
                  className="border border-[#34322f] bg-[#141312] p-1 flex flex-col gap-1"
                >
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="font-mono text-[7.5px] font-bold text-[#e6e3dc] whitespace-nowrap min-w-[100px]">
                      {meta.label}{' '}
                      <span className="text-[#d89d50] font-normal">({meta.positionLabel})</span>
                    </span>

                    <select
                      aria-label={`Efecto ${meta.label} canal ${chIdx + 1}`}
                      data-testid={`mtr-ch-${chIdx + 1}-insert-${meta.slotIndex + 1}-select`}
                      value={slot.processorType}
                      onChange={(e) => {
                        const nextType = e.target.value as UniversalProcessorType;
                        updateChannelInsert(chIdx, meta.slotIndex, (prev) => ({
                          ...prev,
                          processorType: nextType,
                          bypassed: nextType === 'bypass' ? false : prev.bypassed,
                          params:
                            nextType === 'bypass'
                              ? {}
                              : { ...getDefaultParamsForRoute(nextType, 'insert') },
                        }));
                        if (nextType !== 'bypass') setEditingInsertKey(editKey);
                      }}
                      className="flex-1 min-w-[100px] border border-[#3d3a35] bg-[#1e1d1b] px-1 py-0 font-mono text-[8px] text-[#e8e5de] cursor-pointer"
                    >
                      <option value="bypass">— Vacío (Bypass) —</option>
                      {monoCatalogGroups.map(([cat, list]) => (
                        <optgroup key={cat} label={cat}>
                          {list.map((d) => (
                            <option key={d.type} value={d.type}>
                              {d.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>

                    {!isEmpty && (
                      <>
                        <button
                          type="button"
                          data-testid={`mtr-ch-${chIdx + 1}-insert-${meta.slotIndex + 1}-bypass`}
                          onClick={() =>
                            updateChannelInsert(chIdx, meta.slotIndex, (prev) => ({
                              ...prev,
                              bypassed: !prev.bypassed,
                            }))
                          }
                          className={`px-1.5 py-0 border font-mono text-[7.5px] font-bold cursor-pointer ${
                            slot.bypassed
                              ? 'border-[#b08642] bg-[#3d3019] text-[#f5dfb3]'
                              : 'border-[#5c9e71] bg-[#244d33] text-[#e9f7ed]'
                          }`}
                        >
                          {slot.bypassed ? 'BYP' : 'ON'}
                        </button>

                        {desc && desc.params.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setEditingInsertKey(isEditing ? null : editKey)}
                            className={`px-1.5 py-0 border font-mono text-[7.5px] cursor-pointer ${
                              isEditing
                                ? 'border-[#d89d50] bg-[#46361f] text-[#f7e7c8]'
                                : 'border-[#4a4946] bg-[#262421] text-[#d4d0c8]'
                            }`}
                          >
                            {isEditing ? 'OK' : 'PAR'}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            updateChannelInsert(chIdx, meta.slotIndex, (prev) => ({
                              ...prev,
                              processorType: 'bypass',
                              bypassed: false,
                              params: {},
                            }));
                            if (isEditing) setEditingInsertKey(null);
                          }}
                          className="px-1.5 py-0 border border-[#6e342d] bg-[#361b18] font-mono text-[7.5px] text-[#f2bdb6] cursor-pointer"
                          title="Quitar efecto del slot"
                        >
                          ×
                        </button>
                      </>
                    )}
                  </div>

                  {isEditing && desc && desc.params.length > 0 && (() => {
                    const fxIdentity = getFxVisualIdentity(slot.processorType);
                    return (
                      <div
                        data-fx-identity={fxIdentity.type}
                        data-finish={fxIdentity.chassis.finish}
                        style={{
                          backgroundColor: fxIdentity.chassis.chassisBg,
                          borderColor: fxIdentity.chassis.borderColor,
                          color: fxIdentity.chassis.ink,
                        }}
                        className="case-fx-hardware case-fx-surface rounded-[4px] border p-1.5 mt-0.5 max-h-[220px] overflow-y-auto"
                      >
                        <FxParameterPanel
                          descriptor={desc}
                          params={slot.params}
                          routeKind="insert"
                          variant="compact"
                          onUpdateParam={(key, v) =>
                            updateChannelInsert(chIdx, meta.slotIndex, (prev) => ({
                              ...prev,
                              params: { ...prev.params, [key]: v },
                            }))
                          }
                        />
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: Master Inserts 1/2 (stereo post-fader) + Parallel Stereo FX Return A & B */}
      {tab === 'master-fx' && (
        <div className="flex flex-col gap-1.5" data-testid="mtr-master-fx-buses-editor">
          {/* Section A: MASTER INSERT 1 & MASTER INSERT 2 */}
          <div className="flex flex-col gap-1" data-testid="mtr-master-inserts-section">
            <div className="font-mono text-[7.5px] font-bold text-[#e6c080] px-0.5 flex items-center justify-between">
              <span>MASTER INSERTS (ESTÉREO · POST-FADER)</span>
              <span className="text-[#9e9991] font-normal">
                BUS+RET → FADER → M.INS 1 → M.INS 2 → OUT
              </span>
            </div>

            {MTR_642_MASTER_INSERT_SLOTS.map((meta) => {
              const slot = masterInserts[meta.slotIndex];
              const isEmpty = slot.processorType === 'bypass';
              const desc = isEmpty ? null : getProcessorDescriptor(slot.processorType);
              const isEditing = editingMasterInsert === meta.slotIndex;
              return (
                <div
                  key={meta.slotIndex}
                  data-testid={`mtr-master-insert-${meta.slotIndex + 1}-panel`}
                  className="border border-[#473c2d] bg-[#141312] p-1 flex flex-col gap-1"
                >
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="font-mono text-[7.5px] font-bold text-[#e6c080] whitespace-nowrap min-w-[100px]">
                      {meta.label}
                    </span>

                    <select
                      aria-label={`Efecto ${meta.label}`}
                      data-testid={`mtr-master-insert-${meta.slotIndex + 1}-select`}
                      value={slot.processorType}
                      onChange={(e) => {
                        const nextType = e.target.value as UniversalProcessorType;
                        updateMasterInsert(meta.slotIndex, (prev) => ({
                          ...prev,
                          processorType: nextType,
                          bypassed: nextType === 'bypass' ? false : prev.bypassed,
                          params:
                            nextType === 'bypass'
                              ? {}
                              : { ...getDefaultParamsForRoute(nextType, 'insert') },
                        }));
                        if (nextType !== 'bypass') setEditingMasterInsert(meta.slotIndex);
                      }}
                      className="flex-1 min-w-[100px] border border-[#3d3a35] bg-[#1e1d1b] px-1 py-0 font-mono text-[8px] text-[#e8e5de] cursor-pointer"
                    >
                      <option value="bypass">— Vacío (Bypass) —</option>
                      {stereoCatalogGroups.map(([cat, list]) => (
                        <optgroup key={cat} label={cat}>
                          {list.map((d) => (
                            <option key={d.type} value={d.type}>
                              {d.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>

                    {!isEmpty && (
                      <>
                        <button
                          type="button"
                          data-testid={`mtr-master-insert-${meta.slotIndex + 1}-bypass`}
                          onClick={() =>
                            updateMasterInsert(meta.slotIndex, (prev) => ({
                              ...prev,
                              bypassed: !prev.bypassed,
                            }))
                          }
                          className={`px-1.5 py-0 border font-mono text-[7.5px] font-bold cursor-pointer ${
                            slot.bypassed
                              ? 'border-[#b08642] bg-[#3d3019] text-[#f5dfb3]'
                              : 'border-[#5c9e71] bg-[#244d33] text-[#e9f7ed]'
                          }`}
                        >
                          {slot.bypassed ? 'BYP' : 'ON'}
                        </button>

                        {desc && desc.params.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setEditingMasterInsert(isEditing ? null : meta.slotIndex)
                            }
                            className={`px-1.5 py-0 border font-mono text-[7.5px] cursor-pointer ${
                              isEditing
                                ? 'border-[#d89d50] bg-[#46361f] text-[#f7e7c8]'
                                : 'border-[#4a4946] bg-[#262421] text-[#d4d0c8]'
                            }`}
                          >
                            {isEditing ? 'OK' : 'PAR'}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            updateMasterInsert(meta.slotIndex, (prev) => ({
                              ...prev,
                              processorType: 'bypass',
                              bypassed: false,
                              params: {},
                            }));
                            if (isEditing) setEditingMasterInsert(null);
                          }}
                          className="px-1.5 py-0 border border-[#6e342d] bg-[#361b18] font-mono text-[7.5px] text-[#f2bdb6] cursor-pointer"
                          title={`Quitar efecto de ${meta.label}`}
                        >
                          ×
                        </button>
                      </>
                    )}
                  </div>

                  {isEditing && desc && desc.params.length > 0 && (() => {
                    const fxIdentity = getFxVisualIdentity(slot.processorType);
                    return (
                      <div
                        data-fx-identity={fxIdentity.type}
                        data-finish={fxIdentity.chassis.finish}
                        style={{
                          backgroundColor: fxIdentity.chassis.chassisBg,
                          borderColor: fxIdentity.chassis.borderColor,
                          color: fxIdentity.chassis.ink,
                        }}
                        className="case-fx-hardware case-fx-surface rounded-[4px] border p-1.5 mt-0.5 max-h-[220px] overflow-y-auto"
                      >
                        <FxParameterPanel
                          descriptor={desc}
                          params={slot.params}
                          routeKind="insert"
                          variant="compact"
                          onUpdateParam={(key, v) =>
                            updateMasterInsert(meta.slotIndex, (prev) => ({
                              ...prev,
                              params: { ...prev.params, [key]: v },
                            }))
                          }
                        />
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>

          {/* Section B: FX RETURN A / B — STEREO (independent from processor bypass) */}
          <div className="flex flex-col gap-1 pt-1 border-t border-[#34322f]">
            <div className="font-mono text-[7.5px] text-[#9e9991] px-0.5">
              FX RETURN A / B — ESTÉREO (100% wet, L/R independientes · ← FX SEND A/B de CH 1–6)
            </div>

            {(
              [
                { busId: 'fx-a' as const, title: 'FX RETURN A', sub: '← FX SEND A', bus: masterFxA, accent: '#5c9e71' },
                { busId: 'fx-b' as const, title: 'FX RETURN B', sub: '← FX SEND B', bus: masterFxB, accent: '#5a94c4' },
              ] as const
            ).map(({ busId, title, sub, bus, accent }) => {
              const isEmpty = bus.processorType === 'bypass';
              const isReturnMuted = Boolean(bus.returnMuted);
              const desc = isEmpty ? null : getProcessorDescriptor(bus.processorType);
              const isEditing = editingBus === busId;
              return (
                <div
                  key={busId}
                  data-testid={`mtr-master-${busId}-panel`}
                  className="border border-[#34322f] bg-[#141312] p-1.5 flex flex-col gap-1"
                >
                  <div className="flex flex-wrap items-center gap-1">
                    <span
                      className="font-mono text-[8px] font-bold whitespace-nowrap min-w-[100px]"
                      style={{ color: accent }}
                    >
                      {title} <span className="text-[#9e9991] font-normal">{sub}</span>
                    </span>

                    <select
                      aria-label={`Efecto ${title}`}
                      data-testid={`mtr-master-${busId}-select`}
                      value={bus.processorType}
                      onChange={(e) => {
                        const nextType = e.target.value as UniversalProcessorType;
                        updateMasterBus(busId, (prev) => ({
                          ...prev,
                          processorType: nextType,
                          bypassed: nextType === 'bypass' ? false : prev.bypassed,
                          params:
                            nextType === 'bypass'
                              ? {}
                              : { ...getDefaultParamsForRoute(nextType, 'parallel-fx') },
                        }));
                        if (nextType !== 'bypass') setEditingBus(busId);
                      }}
                      className="flex-1 min-w-[100px] border border-[#3d3a35] bg-[#1e1d1b] px-1 py-0 font-mono text-[8px] text-[#e8e5de] cursor-pointer"
                    >
                      <option value="bypass">— Vacío (Sin retorno) —</option>
                      {stereoCatalogGroups.map(([cat, list]) => (
                        <optgroup key={cat} label={cat}>
                          {list.map((d) => (
                            <option key={d.type} value={d.type}>
                              {d.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>

                    {!isEmpty && (
                      <>
                        <button
                          type="button"
                          data-testid={`mtr-master-${busId}-bypass`}
                          onClick={() =>
                            updateMasterBus(busId, (prev) => ({ ...prev, bypassed: !prev.bypassed }))
                          }
                          title="Bypass del procesador FX (independiente del mute del retorno)"
                          className={`px-1.5 py-0 border font-mono text-[7.5px] font-bold cursor-pointer ${
                            bus.bypassed
                              ? 'border-[#b08642] bg-[#3d3019] text-[#f5dfb3]'
                              : 'border-[#5c9e71] bg-[#244d33] text-[#e9f7ed]'
                          }`}
                        >
                          {bus.bypassed ? 'BYP' : 'ON'}
                        </button>

                        {desc && desc.params.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setEditingBus(isEditing ? null : busId)}
                            className={`px-1.5 py-0 border font-mono text-[7.5px] cursor-pointer ${
                              isEditing
                                ? 'border-[#d89d50] bg-[#46361f] text-[#f7e7c8]'
                                : 'border-[#4a4946] bg-[#262421] text-[#d4d0c8]'
                            }`}
                          >
                            {isEditing ? 'OK' : 'PAR'}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            updateMasterBus(busId, (prev) => ({
                              ...prev,
                              processorType: 'bypass',
                              bypassed: false,
                              params: {},
                            }));
                            if (isEditing) setEditingBus(null);
                          }}
                          className="px-1.5 py-0 border border-[#6e342d] bg-[#361b18] font-mono text-[7.5px] text-[#f2bdb6] cursor-pointer"
                          title={`Quitar efecto de ${title}`}
                        >
                          ×
                        </button>
                      </>
                    )}
                  </div>

                  {/* Independent Stereo Return Mute + Level */}
                  <div className="flex items-center gap-1.5 font-mono text-[7.5px] text-[#d8d3c8]">
                    <button
                      type="button"
                      data-testid={`mtr-master-${busId}-return-mute`}
                      onClick={() =>
                        updateMasterBus(busId, (prev) => ({
                          ...prev,
                          returnMuted: !prev.returnMuted,
                        }))
                      }
                      title="Activar o silenciar el retorno estéreo hacia MASTER sin alterar el efecto cargado"
                      className={`px-1.5 py-0 border font-mono text-[7px] font-bold cursor-pointer shrink-0 ${
                        isReturnMuted
                          ? 'border-[#b84c3f] bg-[#4a201b] text-[#f7d0cb]'
                          : 'border-[#5c9e71] bg-[#1e3d29] text-[#ccebd5]'
                      }`}
                    >
                      {isReturnMuted ? 'MUTE' : 'RET ON'}
                    </button>
                    <span className="shrink-0">L/R</span>
                    <div className="flex-1 min-w-0">
                      <LinearFader
                        label={`${title} nivel de retorno`}
                        ariaLabel={`${title} nivel de retorno`}
                        dataTestId={`mtr-master-${busId}-return`}
                        value={bus.returnLevel}
                        min={0}
                        max={1}
                        step={0.01}
                        defaultValue={0.8}
                        compact
                        orientation="horizontal"
                        valueDisplayMode="hidden"
                        hideLabel
                        visualStyle={{
                          hardwareClass: true,
                          accentColor: isReturnMuted ? '#b84c3f' : accent,
                          fillColor: isReturnMuted ? '#b84c3f' : accent,
                          lineColor: isReturnMuted ? '#b84c3f' : accent,
                        }}
                        onChange={(v) =>
                          updateMasterBus(busId, (prev) => ({ ...prev, returnLevel: v }))
                        }
                      />
                    </div>
                    <span className="w-[38px] text-right tabular-nums shrink-0 font-bold">
                      {isReturnMuted ? 'MUTE' : `${Math.round(bus.returnLevel * 100)}%`}
                    </span>
                  </div>

                  {isEditing && desc && desc.params.length > 0 && (() => {
                    const fxIdentity = getFxVisualIdentity(bus.processorType);
                    return (
                      <div
                        data-fx-identity={fxIdentity.type}
                        data-finish={fxIdentity.chassis.finish}
                        style={{
                          backgroundColor: fxIdentity.chassis.chassisBg,
                          borderColor: fxIdentity.chassis.borderColor,
                          color: fxIdentity.chassis.ink,
                        }}
                        className="case-fx-hardware case-fx-surface rounded-[4px] border p-1.5 mt-0.5 max-h-[220px] overflow-y-auto"
                      >
                        <FxParameterPanel
                          descriptor={desc}
                          params={bus.params}
                          routeKind="parallel-fx"
                          variant="compact"
                          onUpdateParam={(key, v) =>
                            updateMasterBus(busId, (prev) => ({
                              ...prev,
                              params: { ...prev.params, [key]: v },
                            }))
                          }
                        />
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: Legacy free-form virtual FX inserts (preserved for backward compatibility) */}
      {tab === 'legacy' && (
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1">
            <select
              aria-label="Destino de inserto virtual FX"
              data-testid="mtr-vfx-new-target"
              value={newTarget}
              onChange={(e) => setNewTarget(e.target.value as Mtr642VirtualFxInsertTarget)}
              className="border border-[#4a4640] bg-[#121110] px-1 py-0.5 font-mono text-[8.5px] text-[#e8e5de] cursor-pointer"
            >
              {MTR_642_VIRTUAL_FX_TARGETS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>

            <select
              aria-label="Procesador de inserto virtual FX"
              data-testid="mtr-vfx-new-type"
              value={newType}
              onChange={(e) => setNewType(e.target.value as UniversalProcessorType)}
              className="flex-1 min-w-[110px] border border-[#4a4640] bg-[#121110] px-1 py-0.5 font-mono text-[8.5px] text-[#e8e5de] cursor-pointer"
            >
              {legacyCatalogGroups.map(([cat, list]) => (
                <optgroup key={cat} label={cat}>
                  {list.map((d) => (
                    <option key={d.type} value={d.type}>
                      {d.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>

            <button
              type="button"
              data-testid="mtr-vfx-add-btn"
              onClick={handleAddLegacySlot}
              className="border border-[#5c9e71] bg-[#23432e] px-2 py-0.5 font-mono text-[8.5px] font-bold text-[#e6f5ea] cursor-pointer whitespace-nowrap"
            >
              + AÑADIR
            </button>
          </div>

          {legacySlots.length === 0 ? (
            <div className="font-mono text-[8px] text-[#9c978f] py-1">
              Sin insertos libres cargados. Usá INSERTOS CH para los 3 slots por canal o MASTER FX A/B para los envíos paralelos.
            </div>
          ) : (
            <div className={`flex flex-col gap-1 overflow-y-auto ${compact ? 'max-h-[120px]' : 'max-h-[190px]'}`}>
              {legacySlots.map((slot) => {
                const desc = getProcessorDescriptor(slot.processorType);
                const isEditing = editingSlotId === slot.id;
                return (
                  <div
                    key={slot.id}
                    data-testid={`mtr-vfx-slot-${slot.id}`}
                    className="border border-[#34322f] bg-[#141312] p-1 flex flex-col gap-1"
                  >
                    <div className="flex flex-wrap items-center gap-1">
                      <select
                        aria-label="Destino inserto"
                        value={slot.target}
                        onChange={(e) =>
                          updateLegacySlots(
                            legacySlots.map((s) =>
                              s.id === slot.id
                                ? { ...s, target: e.target.value as Mtr642VirtualFxInsertTarget }
                                : s
                            )
                          )
                        }
                        className="border border-[#3d3a35] bg-[#1e1d1b] px-1 py-0 font-mono text-[8px] text-[#e8e5de] cursor-pointer"
                      >
                        {MTR_642_VIRTUAL_FX_TARGETS.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.label}
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label="Efecto inserto"
                        value={slot.processorType}
                        onChange={(e) => {
                          const processorType = e.target.value as UniversalProcessorType;
                          updateLegacySlots(
                            legacySlots.map((s) =>
                              s.id === slot.id
                                ? {
                                    ...s,
                                    processorType,
                                    params: { ...getDefaultParamsForProcessor(processorType) },
                                  }
                                : s
                            )
                          );
                        }}
                        className="flex-1 min-w-[90px] border border-[#3d3a35] bg-[#1e1d1b] px-1 py-0 font-mono text-[8px] text-[#e8e5de] cursor-pointer"
                      >
                        <option value="bypass">Bypass</option>
                        {legacyCatalogGroups.map(([cat, list]) => (
                          <optgroup key={cat} label={cat}>
                            {list.map((d) => (
                              <option key={d.type} value={d.type}>
                                {d.name}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() =>
                          updateLegacySlots(
                            legacySlots.map((s) =>
                              s.id === slot.id ? { ...s, bypassed: !s.bypassed } : s
                            )
                          )
                        }
                        className={`px-1.5 py-0 border font-mono text-[7.5px] font-bold cursor-pointer ${
                          slot.bypassed
                            ? 'border-[#4a4946] bg-[#2a2927] text-[#a39e95]'
                            : 'border-[#5c9e71] bg-[#244d33] text-[#e9f7ed]'
                        }`}
                      >
                        {slot.bypassed ? 'BYP' : 'ON'}
                      </button>

                      {desc && desc.params.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setEditingSlotId(isEditing ? null : slot.id)}
                          className={`px-1.5 py-0 border font-mono text-[7.5px] cursor-pointer ${
                            isEditing
                              ? 'border-[#d89d50] bg-[#46361f] text-[#f7e7c8]'
                              : 'border-[#4a4946] bg-[#262421] text-[#d4d0c8]'
                          }`}
                        >
                          {isEditing ? 'OK' : 'PAR'}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          updateLegacySlots(legacySlots.filter((s) => s.id !== slot.id));
                          if (editingSlotId === slot.id) setEditingSlotId(null);
                        }}
                        className="px-1.5 py-0 border border-[#6e342d] bg-[#361b18] font-mono text-[7.5px] text-[#f2bdb6] cursor-pointer"
                        title="Eliminar inserto virtual"
                      >
                        ×
                      </button>
                    </div>

                    {isEditing && desc && desc.params.length > 0 && (() => {
                      const fxIdentity = getFxVisualIdentity(slot.processorType);
                      return (
                        <div
                          data-fx-identity={fxIdentity.type}
                          data-finish={fxIdentity.chassis.finish}
                          style={{
                            backgroundColor: fxIdentity.chassis.chassisBg,
                            borderColor: fxIdentity.chassis.borderColor,
                            color: fxIdentity.chassis.ink,
                          }}
                          className="case-fx-hardware case-fx-surface rounded-[4px] border p-1.5 mt-0.5 max-h-[220px] overflow-y-auto"
                        >
                          <FxParameterPanel
                            descriptor={desc}
                            params={slot.params}
                            routeKind="insert"
                            variant="compact"
                            onUpdateParam={(key, v) =>
                              updateLegacySlots(
                                legacySlots.map((s) =>
                                  s.id === slot.id
                                    ? { ...s, params: { ...s.params, [key]: v } }
                                    : s
                                )
                              )
                            }
                          />
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
