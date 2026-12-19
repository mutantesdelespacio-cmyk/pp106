import React from 'react';
import {
  type AudioInputDeviceInfo,
  type EngineLiveTelemetry,
} from '../../engine/AudioEngine';
import {
  buildChannelInputSelectorModel,
  parseChannelInputSelectorValue,
} from '../../audio/AudioInputCatalog';
import {
  getProcessorDescriptor,
  type UniversalProcessorDescriptor,
  type UniversalProcessorType,
} from '../../dsp/effects/UniversalProcessorCatalog';
import type { StageMeterTelemetry } from '../../dsp/metering/ChannelMeter';
import {
  listEqualizerHardwareModules,
  listPreampHardwareModules,
  resolveEqualizerModuleConfig,
  resolvePreampModuleConfig,
} from '../../machines/HardwareModuleCatalog';
import type { MachineId } from '../../machines/Machine';
import {
  type Mm30ChannelInputSource,
  type Mm30ChannelState,
  type Mm30SessionState,
} from '../../machines/yamahaMt44/Mm30MixerUnit';
import {
  MM30_GRAPHIC_EQ_FREQUENCIES_HZ,
  YAMAHA_MM30_CONFIG,
} from '../../machines/yamahaMt44/YamahaMm30Config';
import type {
  ProcessorRackSlotConfig,
  SendInsertTap,
} from '../../routing/UniversalRoutingTypes';
import type { ChannelMixerState } from '../../session/Session';
import { LinearFader } from '../controls/LinearFader';
import {
  OnDemandProcessorSelect,
  type ProcessorLeadingOption,
} from '../controls/OnDemandProcessorSelect';
import { RotaryKnob } from '../controls/RotaryKnob';
import { ChannelInputSignalDot } from '../meters/ChannelInputSignalDot';
import { MasterOutputLedMeter } from '../meters/MasterOutputLedMeter';
import {
  YamahaPeakLevelStrip,
  YamahaVerticalBankFader,
} from './YamahaHardwareParts';

const GRAPHIC_EQ_LABELS = ['60', '150', '400', '1k', '2.4k', '6k', '15k'] as const;

const LEADING_YAMAHA_BYPASS: readonly ProcessorLeadingOption[] = [
  { value: 'bypass', label: 'Bypass' },
];

export interface Mm30ChannelFxSendViewInfo {
  gain: number;
  insertTap: SendInsertTap;
}

export interface Mm30HostChannelExtensions {
  channels?: readonly ChannelMixerState[];
  audioInputDevices?: readonly AudioInputDeviceInfo[];
  availablePhysicalInputs?: number;
  micConnected?: boolean;
  inputSignalLevels?: readonly number[];
  subscribeChannelInputSignal?: (
    channelIndex: number,
    cb: (level: number) => void
  ) => () => void;
  onChannelAudioInputChange?: (channelIndex: number, deviceId: string, inputChannel: number) => void;
  onDetectAudioDevices?: () => void;
  onEnsureAudioDevices?: () => void;
  onTriggerSynthNote?: (freq: number) => void;
  channelInputInsertSlotLists?: readonly (readonly ProcessorRackSlotConfig[])[];
  channelPostEqSlotLists?: readonly (readonly ProcessorRackSlotConfig[])[];
  channelFxSends?: readonly { fxA: Mm30ChannelFxSendViewInfo; fxB: Mm30ChannelFxSendViewInfo }[];
  channelFxCounts?: readonly number[];
  monoInsertGroups?: ReadonlyArray<{
    key: UniversalProcessorDescriptor['category'];
    label: string;
    items: readonly UniversalProcessorDescriptor[];
  }>;
  onSelectChannelSlotProcessor?: (
    channelIdx: number,
    slotId: string,
    processorType: UniversalProcessorType
  ) => void;
  onToggleChannelInsertBypass?: (slotId: string) => void;
  onEditChannelInsertSlot?: (channelIdx: number, slotId: string) => void;
  onSwapChannelPostEqInserts?: (channelIdx: number) => void;
  onChannelFxSendChange?: (
    channelIdx: number,
    busId: 'fx-bus-1' | 'fx-bus-2',
    patch: { gain?: number; insertTap?: SendInsertTap }
  ) => void;
  onFocusChannelFx?: (channelIdx: number) => void;
  onRestoreFactoryPreEq?: () => void;
}

export interface Mm30ChannelsPanelProps {
  mm30: Mm30SessionState;
  channelOverloadLeds?: readonly boolean[];
  onUpdateChannel: (idx: number, patch: Partial<Mm30ChannelState>) => void;
  onRestoreFactoryPreEqFallback?: () => void;
  onAutomationTouch?: (target: string, touched: boolean) => void;
  pairedRecorderLabel?: string;
  /**
   * Extensiones creativas del host RB30/MT44 (inserts, envíos FX, selector PRE/EQ).
   * Cuando se omite (ej. MM30 conectado a ARIA R504 o vista autónoma), se renderizan
   * exactamente los mismos controles físicos originales del MM30 sin selectores desconectados.
   */
  hostExtensions?: Mm30HostChannelExtensions;
  /** Permite mostrar los selectores PRE/EQ de MM30 aunque no se provea `hostExtensions` (p. ej. ARIA R504 + MM30 o MM30 solo). */
  allowPreEqSwap?: boolean;
}

export interface Mm30MasterSectionPanelProps {
  mm30: Mm30SessionState;
  masterMeters?: readonly [StageMeterTelemetry, StageMeterTelemetry];
  masterPreFaderMeters?: readonly [StageMeterTelemetry, StageMeterTelemetry];
  subscribeLiveTelemetry?: (cb: (live: EngineLiveTelemetry) => void) => () => void;
  onPatchMm30: (mutator: (prev: Mm30SessionState) => Mm30SessionState) => void;
  onSetPhonesLevel?: (level: number) => void;
  onAutomationTouch?: (target: string, touched: boolean) => void;
}

function computeBbdReadout(timeNorm: number): { delayMs: number; clockKhz: number } {
  const t = Math.max(0, Math.min(1, timeNorm));
  const minMs = 18;
  const maxMs = 102;
  const delayMs = minMs * Math.pow(maxMs / minMs, t);
  const clockKhz = 1024 / delayMs;
  return { delayMs, clockKhz };
}

/**
 * Panel frontal auténtico de los 4 canales del **YAMAHA MM30 Portable Mixer (1983)**.
 * Fuente visual única compartida por Yamaha MT44 + MM30, ARIA R504 + MM30 y vista autónoma MM30.
 */
export const Mm30ChannelsPanel: React.FC<Mm30ChannelsPanelProps> = React.memo(({
  mm30,
  channelOverloadLeds = [false, false, false, false],
  onUpdateChannel,
  onRestoreFactoryPreEqFallback,
  onAutomationTouch,
  pairedRecorderLabel,
  hostExtensions,
  allowPreEqSwap = false,
}) => {
  const preampCatalog = React.useMemo(() => listPreampHardwareModules(), []);
  const eqCatalog = React.useMemo(() => listEqualizerHardwareModules(), []);

  const hasHost = Boolean(hostExtensions);
  const showPreEqSwap = hasHost || Boolean(allowPreEqSwap);
  const hasCustomMm30PreOrEq = mm30.channels.some(
    (ch) =>
      (ch.preampModelId ?? 'yamaha-mt44') !== 'yamaha-mt44' ||
      (ch.eqModelId ?? 'yamaha-mt44') !== 'yamaha-mt44'
  );

  return (
    <section
      aria-label="YAMAHA MM30 4-Channel Analog Mixer (1983)"
      data-testid="yamaha-mm30-module"
      className="yamaha-metal-plate rounded-[3px] flex flex-col overflow-hidden h-full"
    >
      {/* MM30 Faceplate Header */}
      <div className="px-2 py-[2px] bg-[#44484e] border-b-[2px] border-[#6d9ac8] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-baseline gap-1.5 min-w-0">
          <span className="font-display font-extrabold text-[12px] tracking-[0.2em] text-[#f4f7fb] leading-none">
            MM30
          </span>
          <span className="text-[7.5px] font-mono font-semibold text-[#d5dbe4] tracking-wider truncate leading-none">
            PORTABLE MIXER · 4 CHANNELS
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {hasCustomMm30PreOrEq && (hostExtensions?.onRestoreFactoryPreEq || onRestoreFactoryPreEqFallback) && (
            <button
              type="button"
              aria-label="Restaurar módulos PRE y EQ originales"
              onClick={() => {
                if (hostExtensions?.onRestoreFactoryPreEq) {
                  hostExtensions.onRestoreFactoryPreEq();
                } else {
                  onRestoreFactoryPreEqFallback?.();
                }
              }}
              className="px-1.5 py-0 text-[8px] font-mono font-bold bg-[#2c3037] hover:bg-[#383d46] text-[#fde68a] border border-[#e66a17] rounded-[2px] cursor-pointer whitespace-nowrap"
              title="Restaurar módulos PRE y EQ originales de fábrica del MM30 en los 4 canales"
            >
              PRE/EQ fábrica
            </button>
          )}
          <span className="text-[8px] font-mono text-[#d5dbe4] hidden sm:inline whitespace-nowrap">
            {pairedRecorderLabel
              ? `TAPE OUT 1–4 → ${pairedRecorderLabel}`
              : 'TAPE OUT 1–4 · -10 dB'}
          </span>
        </div>
      </div>

      {/* 4 Vertical MM30 Channel Strips */}
      <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-[#2d3239] flex-1 min-h-0">
        {mm30.channels.map((ch, idx) => {
          const isMicLine = ch.inputSource === 'mic-line';
          const isOverloaded = Boolean(channelOverloadLeds[idx]);
          const resolvedPreamp = resolvePreampModuleConfig(
            ch.preampModelId ?? 'yamaha-mt44',
            YAMAHA_MM30_CONFIG.preamp
          );
          const resolvedEq = resolveEqualizerModuleConfig(
            ch.eqModelId ?? 'yamaha-mt44',
            YAMAHA_MM30_CONFIG.channelTone
          );
          const activePreampId = resolvedPreamp.modelId;
          const activeEqId = resolvedEq.modelId;
          const trimMaxDb = resolvedPreamp.config.trimRangeDb.value;
          const eqCfg = resolvedEq.config;
          const eqGainLimit = eqCfg.gainRangeDb.value;
          const eqTopo = eqCfg.topology ?? 'single-band-high-shelf';
          const isSingleTone = eqTopo === 'single-band-high-shelf';
          const isBaxandall = eqTopo === 'two-band-shelving';
          const isBassTreble = eqTopo === 'two-band-bass-treble';
          const isShelfPeak = eqTopo === 'two-band-shelf-peak';

          const inSlots = hostExtensions?.channelInputInsertSlotLists?.[idx] ?? [];
          const primaryInSlot: ProcessorRackSlotConfig = inSlots[0] ?? {
            id: `slot-ch${ch.channelNumber}-access`,
            label: `CH ${ch.channelNumber} · Insert Input`,
            processorType: 'bypass',
            bypassed: false,
            params: {},
          };
          const inHasProc = primaryInSlot.processorType !== 'bypass';
          const inDesc = getProcessorDescriptor(primaryInSlot.processorType);

          const rawPostEq = hostExtensions?.channelPostEqSlotLists?.[idx] ?? [];
          const postEqSlots: ProcessorRackSlotConfig[] = [
            rawPostEq[0] ?? {
              id: `slot-ch${ch.channelNumber}-posteq-1`,
              label: `CH ${ch.channelNumber} · Insert Post EQ 1`,
              processorType: 'bypass',
              bypassed: false,
              params: {},
            },
            rawPostEq[1] ?? {
              id: `slot-ch${ch.channelNumber}-posteq-2`,
              label: `CH ${ch.channelNumber} · Insert Post EQ 2`,
              processorType: 'bypass',
              bypassed: false,
              params: {},
            },
          ];

          const chSendA: Mm30ChannelFxSendViewInfo = hostExtensions?.channelFxSends?.[idx]?.fxA ?? {
            gain: 0,
            insertTap: 'post-fx2',
          };
          const chSendB: Mm30ChannelFxSendViewInfo = hostExtensions?.channelFxSends?.[idx]?.fxB ?? {
            gain: 0,
            insertTap: 'post-fx2',
          };
          const fxCount = hostExtensions?.channelFxCounts?.[idx] ?? 0;

          return (
            <div
              key={ch.channelNumber}
              data-testid={`mm30-channel-${ch.channelNumber}`}
              className={`px-1 flex flex-col items-center justify-between bg-black/[0.06] ${
                hasHost ? 'py-[2px] gap-[2px]' : 'py-1.5 gap-1.5'
              }`}
            >
              {/* Strip Header + FX & Overload LED */}
              <div className="w-full flex items-center justify-between border-b border-black/35 pb-[1px]">
                <span className="text-[9.5px] font-display font-bold tracking-wider text-[#f4f7fb] leading-none">
                  CH {ch.channelNumber}
                </span>
                <div className="flex items-center gap-1">
                  {hostExtensions?.onFocusChannelFx && (
                    <button
                      type="button"
                      onClick={() => hostExtensions.onFocusChannelFx?.(idx)}
                      title={`Abrir Rack FX para Canal ${ch.channelNumber}`}
                      className="px-1 py-0 text-[6.5px] font-mono font-bold bg-[#2c3037] hover:bg-[#3a404a] text-[#eef2f7] border border-[#191c22] rounded-[2px] cursor-pointer leading-tight"
                    >
                      {fxCount > 0 ? `FX(${fxCount})` : 'FX'}
                    </button>
                  )}
                  <span
                    className={`px-1 text-[6.5px] font-mono font-bold rounded-[2px] border leading-tight ${
                      isOverloaded
                        ? 'bg-[#dc2626] text-white border-[#fca5a5]'
                        : 'bg-[#1a1d24] text-[#8d96a5] border-[#2c313b]'
                    }`}
                  >
                    OL
                  </span>
                </div>
              </div>

              {/* MM30 Input Slide Switch: MIC | TAPE | OFF */}
              <div className="w-full yamaha-slide-switch grid grid-cols-3 gap-[1px] p-[1px] rounded-[2px]">
                {(['mic-line', 'tape', 'off'] as const).map((src) => {
                  const lbl = src === 'mic-line' ? 'MIC' : src === 'tape' ? 'TAPE' : 'OFF';
                  const active = ch.inputSource === src;
                  return (
                    <button
                      key={src}
                      type="button"
                      onClick={() =>
                        onUpdateChannel(idx, {
                          inputSource: src as Mm30ChannelInputSource,
                        })
                      }
                      className={`py-0 text-[6.5px] font-mono font-bold rounded-[1px] cursor-pointer leading-tight ${
                        active
                          ? src === 'off'
                            ? 'bg-[#475569] text-white'
                            : 'bg-[#6d9ac8] text-[#08121e]'
                          : 'text-[#b5becb] hover:text-white'
                      }`}
                    >
                      {lbl}
                    </button>
                  );
                })}
              </div>

              {/* Unified Physical Audio Input Channel Selector (when hosted with audio device routing) */}
              {hostExtensions && (() => {
                const mCh = hostExtensions.channels?.[idx];
                const selectorModel = buildChannelInputSelectorModel({
                  audioInputDevices: hostExtensions.audioInputDevices ?? [],
                  audioInputDeviceId: ch.audioInputDeviceId ?? mCh?.audioInputDeviceId,
                  audioInputChannel: ch.audioInputChannel ?? mCh?.audioInputChannel,
                  defaultChannelFallback: ch.channelNumber,
                  availablePhysicalInputs: hostExtensions.availablePhysicalInputs ?? 2,
                  includeTestSynth: true,
                });
                const hasSig = (hostExtensions.inputSignalLevels?.[idx] ?? 0) > 0.008;
                return (
                  <div
                    className={`w-full flex items-center gap-[2px] border-b border-black/30 pb-[2px] ${
                      isMicLine ? '' : 'opacity-70'
                    }`}
                  >
                    <ChannelInputSignalDot
                      channelIndex={idx}
                      present={hasSig}
                      subscribeChannelInputSignal={hostExtensions.subscribeChannelInputSignal}
                      activeTitle={`Señal activa en Canal ${ch.channelNumber}`}
                      idleTitle={`Sin señal física en Canal ${ch.channelNumber}`}
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      activeClassName="bg-[#22c55e]"
                      idleClassName="bg-[#2a313e]"
                    />
                    <select
                      aria-label={`Entrada de audio canal ${ch.channelNumber}`}
                      data-testid={`mm30-channel-${ch.channelNumber}-audio-input-select`}
                      value={selectorModel.selectedValue}
                      onPointerDown={hostExtensions.onEnsureAudioDevices}
                      onMouseDown={hostExtensions.onEnsureAudioDevices}
                      onFocus={hostExtensions.onEnsureAudioDevices}
                      title={
                        selectorModel.activePhysicalDescriptor?.label ??
                        `Entrada física canal ${ch.channelNumber}`
                      }
                      onChange={(e) => {
                        const parsed = parseChannelInputSelectorValue(e.target.value);
                        if (!parsed) return;
                        onUpdateChannel(idx, {
                          audioInputDeviceId: parsed.deviceId,
                          audioInputChannel: parsed.inputChannel,
                        });
                        hostExtensions.onChannelAudioInputChange?.(
                          idx,
                          parsed.deviceId,
                          parsed.inputChannel
                        );
                      }}
                      className="case-select flex-1 min-w-0 px-0.5 py-0 text-[6px] font-mono cursor-pointer leading-tight truncate"
                    >
                      {selectorModel.options.map((opt) => (
                        <option key={opt.value} value={opt.value} disabled={opt.disabled}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    {selectorModel.isVirtual && hostExtensions.onTriggerSynthNote ? (
                      <button
                        type="button"
                        onClick={() =>
                          hostExtensions.onTriggerSynthNote?.(220 * Math.pow(1.12246, idx * 2))
                        }
                        className="px-1 py-0 text-[6px] font-mono font-bold bg-[#6d9ac8] text-[#08121e] rounded-[1px] cursor-pointer shrink-0"
                        title="Disparar nota de prueba"
                      >
                        Nota
                      </button>
                    ) : !hostExtensions.micConnected &&
                      hostExtensions.onDetectAudioDevices &&
                      !selectorModel.isVirtual ? (
                      <button
                        type="button"
                        onClick={hostExtensions.onDetectAudioDevices}
                        title="Detectar / Conectar placa de audio"
                        className="px-1 py-0 text-[6px] font-mono bg-[#2c3037] text-[#dce2eb] border border-[#191c22] rounded-[1px] cursor-pointer shrink-0"
                      >
                        Det.
                      </button>
                    ) : null}
                  </div>
                );
              })()}

              {/* PREAMP MODULE SELECTOR (host / modular swap mode) + TRIM */}
              <div className="w-full flex flex-col items-center gap-[1px] border-b border-black/30 pb-[2px]">
                {showPreEqSwap && (
                  <div className="flex items-center gap-[2px] w-full">
                    <span className="text-[6px] font-mono font-bold text-[#d5dbe4] shrink-0">
                      PRE
                    </span>
                    <select
                      aria-label={`Preamplificador canal ${ch.channelNumber}`}
                      data-testid={`mm30-channel-${ch.channelNumber}-preamp-select`}
                      value={activePreampId}
                      onChange={(e) => {
                        const nextId = e.target.value as MachineId;
                        const nextPre = resolvePreampModuleConfig(nextId, YAMAHA_MM30_CONFIG.preamp);
                        onUpdateChannel(idx, {
                          preampModelId: nextPre.modelId,
                          trimDb: Math.max(
                            0,
                            Math.min(nextPre.config.trimRangeDb.value, ch.trimDb)
                          ),
                        });
                      }}
                      title={`PRE ${resolvedPreamp.shortName} · CH ${ch.channelNumber}`}
                      className="case-select flex-1 min-w-0 px-1 py-0 text-[6.5px] font-mono cursor-pointer leading-tight"
                    >
                      {preampCatalog.map((mod) => (
                        <option key={mod.modelId} value={mod.modelId}>
                          {mod.shortName} ({mod.releaseYear})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <RotaryKnob
                  label={hasHost ? `TRIM ${trimMaxDb}` : 'TRIM'}
                  value={Math.min(trimMaxDb, ch.trimDb)}
                  min={0}
                  max={trimMaxDb}
                  defaultValue={0}
                  step={1}
                  size={hasHost ? 'xs' : 'sm'}
                  capColor="dark"
                  darkPanel
                  disabled={!isMicLine}
                  formatValue={(v) => `${Math.round(v)}dB`}
                  onChange={(v) => onUpdateChannel(idx, { trimDb: v })}
                  onTouchChange={(touched) =>
                    onAutomationTouch?.(`ch:${ch.channelNumber}:trimDb`, touched)
                  }
                />
              </div>

              {/* INSERT INPUT (POST-PRE, MONO) — host mode only */}
              {hostExtensions?.monoInsertGroups && (
                <div className="w-full flex flex-col gap-[1px] border-b border-black/30 pb-[2px]">
                  <div className="flex items-center gap-[2px] w-full">
                    <span
                      title="INSERT INPUT mono individual (POST-PRE)"
                      className="text-[6px] font-mono font-bold text-[#d5dbe4] tracking-tight shrink-0"
                    >
                      INS
                    </span>
                    <OnDemandProcessorSelect
                      aria-label={`Insert Input canal ${ch.channelNumber}`}
                      data-testid={`channel-${ch.channelNumber}-insert-select`}
                      data-bypass={!inHasProc || primaryInSlot.bypassed ? 'true' : 'false'}
                      value={primaryInSlot.processorType}
                      groups={hostExtensions.monoInsertGroups}
                      extraLeadingOptions={LEADING_YAMAHA_BYPASS}
                      disabled={!hostExtensions.onSelectChannelSlotProcessor}
                      onChange={(e) =>
                        hostExtensions.onSelectChannelSlotProcessor?.(
                          idx,
                          primaryInSlot.id,
                          e.target.value as UniversalProcessorType
                        )
                      }
                      title="INSERT INPUT mono individual del canal (después de PRE y antes de EQ)"
                      className="case-select flex-1 min-w-0 px-1 py-0 text-[6.5px] font-mono cursor-pointer leading-tight"
                    />
                    {inHasProc && hostExtensions.onEditChannelInsertSlot && (
                      <button
                        type="button"
                        data-testid={`channel-${ch.channelNumber}-insert-edit-0`}
                        onClick={() => hostExtensions.onEditChannelInsertSlot?.(idx, primaryInSlot.id)}
                        title={`Editar ${inDesc.name}`}
                        className="case-drawn-btn px-1 py-0 text-[6px] font-mono font-bold cursor-pointer shrink-0"
                      >
                        Ed.
                      </button>
                    )}
                    {inHasProc && hostExtensions.onToggleChannelInsertBypass && (
                      <button
                        type="button"
                        data-testid={`channel-${ch.channelNumber}-insert-input-bypass`}
                        onClick={() => hostExtensions.onToggleChannelInsertBypass?.(primaryInSlot.id)}
                        className={`px-1 py-0 text-[6px] font-mono font-bold border rounded-[2px] cursor-pointer shrink-0 ${
                          primaryInSlot.bypassed
                            ? 'bg-[#2c3037] text-[#b4bcc8] border-[#1c2026]'
                            : 'bg-[#26a65b] text-[#f3fff8] border-[#166534]'
                        }`}
                      >
                        {primaryInSlot.bypassed ? 'BYP' : 'ON'}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* EQ MODULE SELECTOR (host / modular swap mode) + ADAPTIVE / TONE 10k KNOB */}
              <div className="w-full flex flex-col items-center gap-[1px] border-b border-black/30 pb-[2px]">
                {showPreEqSwap && (
                  <div className="flex items-center gap-[2px] w-full">
                    <span className="text-[6px] font-mono font-bold text-[#d5dbe4] shrink-0">
                      EQ
                    </span>
                    <select
                      aria-label={`Ecualizador canal ${ch.channelNumber}`}
                      data-testid={`mm30-channel-${ch.channelNumber}-eq-select`}
                      value={activeEqId}
                      onChange={(e) => {
                        const nextId = e.target.value as MachineId;
                        const nextResolved = resolveEqualizerModuleConfig(
                          nextId,
                          YAMAHA_MM30_CONFIG.channelTone
                        );
                        const nCfg = nextResolved.config;
                        const nLimit = nCfg.gainRangeDb.value;
                        const isFixed =
                          nCfg.topology === 'two-band-shelving' ||
                          nCfg.topology === 'two-band-bass-treble' ||
                          nCfg.topology === 'two-band-shelf-peak' ||
                          nCfg.topology === 'single-band-high-shelf';
                        const curHi = ch.eqMidHighGainDb ?? ch.toneDb;
                        const curLo = ch.eqLowMidGainDb ?? 0;
                        onUpdateChannel(idx, {
                          eqModelId: nextResolved.modelId,
                          toneDb: Math.max(-12, Math.min(12, curHi)),
                          eqLowMidGainDb: Math.max(-nLimit, Math.min(nLimit, curLo)),
                          eqMidHighGainDb: Math.max(-nLimit, Math.min(nLimit, curHi)),
                          eqLowMidFreqHz: isFixed
                            ? nCfg.lowShelfCornerHz?.value ?? 100
                            : Math.max(
                                nCfg.lowMidMinHz.value,
                                Math.min(nCfg.lowMidMaxHz.value, ch.eqLowMidFreqHz ?? 250)
                              ),
                          eqMidHighFreqHz: isFixed
                            ? nCfg.highPeakCenterHz?.value ?? nCfg.highShelfCornerHz?.value ?? 10000
                            : Math.max(
                                nCfg.midHighMinHz.value,
                                Math.min(nCfg.midHighMaxHz.value, ch.eqMidHighFreqHz ?? 3000)
                              ),
                        });
                      }}
                      title={`Módulo EQ CH ${ch.channelNumber}: ${
                        isSingleTone
                          ? 'TONE 10k'
                          : isShelfPeak
                          ? '300Hz/4kHz'
                          : isBassTreble
                          ? 'BASS/TREBLE'
                          : isBaxandall
                          ? 'BAXANDALL'
                          : 'PARAMÉTRICO'
                      }`}
                      className="case-select flex-1 min-w-0 px-1 py-0 text-[6.5px] font-mono cursor-pointer leading-tight"
                    >
                      {eqCatalog.map((mod) => (
                        <option key={mod.modelId} value={mod.modelId}>
                          {mod.shortName} ·{' '}
                          {mod.topology === 'single-band-high-shelf'
                            ? 'TONE 10k'
                            : mod.topology === 'two-band-shelf-peak'
                            ? '300Hz/4kHz'
                            : mod.topology === 'two-band-bass-treble'
                            ? 'Bass/Treble'
                            : mod.topology === 'two-band-shelving'
                            ? 'Baxandall'
                            : 'Paramétrico'}
                        </option>
                      ))}
                    </select>
                    <span className="text-[5.5px] font-mono font-bold text-[#9ec5eb] shrink-0 leading-none">
                      {isSingleTone
                        ? 'TONE'
                        : isShelfPeak
                        ? '300/4k'
                        : isBassTreble
                        ? 'B/T'
                        : isBaxandall
                        ? 'BAX'
                        : 'PAR'}
                    </span>
                  </div>
                )}

                {isSingleTone ? (
                  <RotaryKnob
                    label="TONE 10k"
                    value={ch.toneDb}
                    min={-12}
                    max={12}
                    defaultValue={0}
                    step={0.5}
                    size={hasHost ? 'xs' : 'sm'}
                    capColor="dark"
                    centerDetent
                    darkPanel
                    formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(0)}`}
                    onChange={(v) =>
                      onUpdateChannel(idx, { toneDb: v, eqMidHighGainDb: v })
                    }
                    onTouchChange={(touched) =>
                      onAutomationTouch?.(`ch:${ch.channelNumber}:eqMidHighGainDb`, touched)
                    }
                  />
                ) : isShelfPeak || isBaxandall || isBassTreble ? (
                  <div className="grid grid-cols-2 gap-0.5 place-items-center w-full">
                    <RotaryKnob
                      label={isShelfPeak ? 'HIGH 4k' : 'TREBLE 10k'}
                      value={Math.max(
                        -eqGainLimit,
                        Math.min(eqGainLimit, ch.eqMidHighGainDb ?? ch.toneDb)
                      )}
                      min={-eqGainLimit}
                      max={eqGainLimit}
                      defaultValue={0}
                      step={0.5}
                      size="xs"
                      capColor="dark"
                      centerDetent
                      darkPanel
                      formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(0)}`}
                      onChange={(v) =>
                        onUpdateChannel(idx, {
                          eqMidHighGainDb: v,
                          toneDb: Math.max(-12, Math.min(12, v)),
                        })
                      }
                      onTouchChange={(touched) =>
                        onAutomationTouch?.(`ch:${ch.channelNumber}:eqMidHighGainDb`, touched)
                      }
                    />
                    <RotaryKnob
                      label={isShelfPeak ? 'LOW 300' : 'BASS 100'}
                      value={Math.max(-eqGainLimit, Math.min(eqGainLimit, ch.eqLowMidGainDb ?? 0))}
                      min={-eqGainLimit}
                      max={eqGainLimit}
                      defaultValue={0}
                      step={0.5}
                      size="xs"
                      capColor="dark"
                      centerDetent
                      darkPanel
                      formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(0)}`}
                      onChange={(v) => onUpdateChannel(idx, { eqLowMidGainDb: v })}
                      onTouchChange={(touched) =>
                        onAutomationTouch?.(`ch:${ch.channelNumber}:eqLowMidGainDb`, touched)
                      }
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-0.5 place-items-center w-full">
                    <RotaryKnob
                      label="HI FREQ"
                      value={Math.max(
                        eqCfg.midHighMinHz.value,
                        Math.min(eqCfg.midHighMaxHz.value, ch.eqMidHighFreqHz ?? 3000)
                      )}
                      min={eqCfg.midHighMinHz.value}
                      max={eqCfg.midHighMaxHz.value}
                      defaultValue={3000}
                      step={50}
                      size="xs"
                      capColor="blue"
                      darkPanel
                      formatValue={(v) =>
                        v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${v.toFixed(0)}Hz`
                      }
                      onChange={(v) => onUpdateChannel(idx, { eqMidHighFreqHz: v })}
                      onTouchChange={(touched) =>
                        onAutomationTouch?.(`ch:${ch.channelNumber}:eqMidHighFreqHz`, touched)
                      }
                    />
                    <RotaryKnob
                      label={`HI ±${eqGainLimit}`}
                      value={Math.max(-eqGainLimit, Math.min(eqGainLimit, ch.eqMidHighGainDb ?? 0))}
                      min={-eqGainLimit}
                      max={eqGainLimit}
                      defaultValue={0}
                      step={0.5}
                      size="xs"
                      capColor="amber"
                      centerDetent
                      darkPanel
                      formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(0)}`}
                      onChange={(v) => onUpdateChannel(idx, { eqMidHighGainDb: v })}
                      onTouchChange={(touched) =>
                        onAutomationTouch?.(`ch:${ch.channelNumber}:eqMidHighGainDb`, touched)
                      }
                    />
                    <RotaryKnob
                      label="LO FREQ"
                      value={Math.max(
                        eqCfg.lowMidMinHz.value,
                        Math.min(eqCfg.lowMidMaxHz.value, ch.eqLowMidFreqHz ?? 250)
                      )}
                      min={eqCfg.lowMidMinHz.value}
                      max={eqCfg.lowMidMaxHz.value}
                      defaultValue={250}
                      step={10}
                      size="xs"
                      capColor="blue"
                      darkPanel
                      formatValue={(v) =>
                        v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${v.toFixed(0)}`
                      }
                      onChange={(v) => onUpdateChannel(idx, { eqLowMidFreqHz: v })}
                      onTouchChange={(touched) =>
                        onAutomationTouch?.(`ch:${ch.channelNumber}:eqLowMidFreqHz`, touched)
                      }
                    />
                    <RotaryKnob
                      label={`LO ±${eqGainLimit}`}
                      value={Math.max(-eqGainLimit, Math.min(eqGainLimit, ch.eqLowMidGainDb ?? 0))}
                      min={-eqGainLimit}
                      max={eqGainLimit}
                      defaultValue={0}
                      step={0.5}
                      size="xs"
                      capColor="amber"
                      centerDetent
                      darkPanel
                      formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(0)}`}
                      onChange={(v) => onUpdateChannel(idx, { eqLowMidGainDb: v })}
                      onTouchChange={(touched) =>
                        onAutomationTouch?.(`ch:${ch.channelNumber}:eqLowMidGainDb`, touched)
                      }
                    />
                  </div>
                )}
              </div>

              {/* INSERT POST EQ 1 & 2 (MONO) — host mode only */}
              {hostExtensions?.monoInsertGroups && (
                <div className="w-full grid grid-cols-[1fr_auto] items-center gap-[2px] border-b border-black/30 pb-[1px]">
                  <span className="sr-only">INS POST EQ 1/2</span>
                  <div className="flex flex-col gap-[1px] min-w-0">
                    {postEqSlots.map((slot, sIdx) => {
                      const slotNum = sIdx + 1;
                      const hasProc = slot.processorType !== 'bypass';
                      const desc = getProcessorDescriptor(slot.processorType);
                      return (
                        <div key={slot.id} className="flex items-center gap-[2px] w-full">
                          <span className="text-[6px] font-mono font-bold text-[#d5dbe4] w-2 text-center shrink-0">
                            {slotNum}
                          </span>
                          <OnDemandProcessorSelect
                            aria-label={`Insert Post EQ ${slotNum} canal ${ch.channelNumber}`}
                            data-testid={`channel-${ch.channelNumber}-posteq-${slotNum}-select`}
                            data-bypass={!hasProc || slot.bypassed ? 'true' : 'false'}
                            value={slot.processorType}
                            groups={hostExtensions.monoInsertGroups!}
                            extraLeadingOptions={LEADING_YAMAHA_BYPASS}
                            disabled={!hostExtensions.onSelectChannelSlotProcessor}
                            onChange={(e) =>
                              hostExtensions.onSelectChannelSlotProcessor?.(
                                idx,
                                slot.id,
                                e.target.value as UniversalProcessorType
                              )
                            }
                            className="case-select flex-1 min-w-0 px-1 py-0 text-[6.5px] font-mono cursor-pointer leading-tight"
                          />
                          {hasProc && hostExtensions.onEditChannelInsertSlot && (
                            <button
                              type="button"
                              data-testid={`channel-${ch.channelNumber}-posteq-${slotNum}-edit`}
                              onClick={() => hostExtensions.onEditChannelInsertSlot?.(idx, slot.id)}
                              title={`Editar ${desc.name}`}
                              className="case-drawn-btn px-1 py-0 text-[6px] font-mono font-bold cursor-pointer shrink-0"
                            >
                              Ed.
                            </button>
                          )}
                          {hasProc && hostExtensions.onToggleChannelInsertBypass && (
                            <button
                              type="button"
                              data-testid={`channel-${ch.channelNumber}-posteq-${slotNum}-bypass`}
                              onClick={() => hostExtensions.onToggleChannelInsertBypass?.(slot.id)}
                              className={`px-1 py-0 text-[6px] font-mono font-bold border rounded-[2px] cursor-pointer shrink-0 ${
                                slot.bypassed
                                  ? 'bg-[#2c3037] text-[#b4bcc8] border-[#1c2026]'
                                  : 'bg-[#26a65b] text-[#f3fff8] border-[#166534]'
                              }`}
                            >
                              {slot.bypassed ? 'BYP' : 'ON'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {hostExtensions.onSwapChannelPostEqInserts && (
                    <button
                      type="button"
                      data-testid={`channel-${ch.channelNumber}-posteq-swap-btn`}
                      onClick={() => hostExtensions.onSwapChannelPostEqInserts?.(idx)}
                      title="Intercambiar orden INSERT POST EQ 1 ↔ 2"
                      className="case-drawn-btn px-1 py-0.5 text-[5.5px] font-mono font-bold cursor-pointer leading-tight shrink-0"
                    >
                      1⇄2
                    </button>
                  )}
                </div>
              )}

              {/* ENVÍOS UNIVERSALES FX A / FX B — host mode only */}
              {hasHost && (
                <div className="w-full flex flex-col gap-[1px] border-b border-black/30 pb-[1px]">
                  <span className="sr-only">ENVÍOS FX A / FX B</span>
                  <div className="grid grid-cols-2 gap-1 w-full">
                    {(
                      [
                        {
                          busId: 'fx-bus-1' as const,
                          label: 'FX A',
                          testKey: 'fxa',
                          send: chSendA,
                          cap: 'amber' as const,
                        },
                        {
                          busId: 'fx-bus-2' as const,
                          label: 'FX B',
                          testKey: 'fxb',
                          send: chSendB,
                          cap: 'blue' as const,
                        },
                      ] as const
                    ).map((item) => {
                      const tapVal: 'pre-insert' | 'post-fx1' | 'post-fx2' =
                        item.send.insertTap === 'pre-insert'
                          ? 'pre-insert'
                          : item.send.insertTap === 'post-fx1'
                          ? 'post-fx1'
                          : 'post-fx2';
                      return (
                        <div key={item.busId} className="flex flex-col items-center gap-[1px]">
                          <RotaryKnob
                            label={item.label}
                            value={item.send.gain}
                            min={0}
                            max={1.2}
                            defaultValue={0}
                            step={0.02}
                            size="xs"
                            capColor={item.cap}
                            darkPanel
                            formatValue={(v) => `${Math.round(v * 100)}%`}
                            onChange={(v) =>
                              hostExtensions?.onChannelFxSendChange?.(idx, item.busId, { gain: v })
                            }
                            onTouchChange={(touched) =>
                              onAutomationTouch?.(
                                `ch:${ch.channelNumber}:${
                                  item.busId === 'fx-bus-1' ? 'fxSendA' : 'fxSendB'
                                }`,
                                touched
                              )
                            }
                          />
                          <select
                            aria-label={`Toma ${item.label} canal ${ch.channelNumber}`}
                            data-testid={`channel-${ch.channelNumber}-${item.testKey}-tap-select`}
                            value={tapVal}
                            disabled={!hostExtensions?.onChannelFxSendChange}
                            onChange={(e) =>
                              hostExtensions?.onChannelFxSendChange?.(idx, item.busId, {
                                insertTap: e.target.value as SendInsertTap,
                              })
                            }
                            className="case-select w-full px-0.5 py-0 text-[6px] font-mono text-center cursor-pointer leading-tight"
                          >
                            <option value="pre-insert">PRE FX</option>
                            <option value="post-fx1">POST FX1</option>
                            <option value="post-fx2">POST FX2</option>
                          </select>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* MM30 Native ECHO + PAN */}
              <div className="flex items-center justify-center gap-1">
                <RotaryKnob
                  label="ECHO"
                  value={ch.echoSend}
                  min={0}
                  max={1}
                  defaultValue={0}
                  step={0.01}
                  size={hasHost ? 'xs' : 'sm'}
                  capColor="dark"
                  darkPanel
                  formatValue={(v) => (v * 10).toFixed(0)}
                  onChange={(v) => onUpdateChannel(idx, { echoSend: v })}
                  onTouchChange={(touched) =>
                    onAutomationTouch?.(`ch:${ch.channelNumber}:auxGain`, touched)
                  }
                />
                <RotaryKnob
                  label="PAN"
                  value={ch.pan}
                  min={-1}
                  max={1}
                  defaultValue={0}
                  step={0.05}
                  size={hasHost ? 'xs' : 'sm'}
                  capColor="dark"
                  centerDetent
                  darkPanel
                  formatValue={(v) =>
                    Math.abs(v) < 0.04
                      ? 'C'
                      : v < 0
                      ? `L${Math.round(-v * 10)}`
                      : `R${Math.round(v * 10)}`
                  }
                  onChange={(v) => onUpdateChannel(idx, { pan: v })}
                  onTouchChange={(touched) =>
                    onAutomationTouch?.(`ch:${ch.channelNumber}:pan`, touched)
                  }
                />
              </div>

              {/* Powder-Blue MM30 Channel Fader */}
              <div className="w-full flex items-start justify-center">
                <div className="w-full max-w-[68px]">
                  <LinearFader
                    label={`CH ${ch.channelNumber}`}
                    value={ch.fader}
                    defaultValue={0.75}
                    compact
                    onChange={(v) => onUpdateChannel(idx, { fader: v })}
                    onTouchChange={(touched) =>
                      onAutomationTouch?.(`ch:${ch.channelNumber}:fader`, touched)
                    }
                  />
                </div>
              </div>

              {/* MUTE */}
              <button
                type="button"
                onClick={() => onUpdateChannel(idx, { mute: !ch.mute })}
                className={`w-full py-[1px] text-[7.5px] font-mono font-bold border rounded-[2px] cursor-pointer leading-tight ${
                  ch.mute
                    ? 'bg-[#b91c1c] text-white border-[#fca5a5]'
                    : 'yamaha-tactile-key text-[#d5dbe4]'
                }`}
              >
                {ch.mute ? 'MUTED' : 'MUTE'}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
});

/**
 * Sección Master auténtica del **YAMAHA MM30 Portable Mixer (1983)**:
 * medidor de pico horizontal, Echo BBD (MN3008 / MN3101 / NE571N),
 * Ecualizador gráfico de 7 bandas con faders verticales propios,
 * Master LED meter, Fader Master celeste, Aux In y Phones.
 */
export const Mm30MasterSectionPanel: React.FC<Mm30MasterSectionPanelProps> = React.memo(({
  mm30,
  masterMeters,
  masterPreFaderMeters,
  subscribeLiveTelemetry,
  onPatchMm30,
  onSetPhonesLevel,
  onAutomationTouch,
}) => {
  const bbdReadout = computeBbdReadout(mm30.echo.time);

  return (
    <section
      aria-label="YAMAHA MM30 Master, Equalizer y BBD Echo (1983)"
      className="yamaha-metal-plate rounded-[3px] flex flex-col overflow-hidden"
    >
      {/* Top Smoked-Glass Peak Meter Bar + MM30 Right Title */}
      <div className="px-2 py-[2px] bg-[#44484e] border-b border-[#2a2e35] grid grid-cols-1 md:grid-cols-[auto_1fr] items-center gap-2">
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="font-display font-bold text-[9.5px] tracking-[0.14em] text-[#f4f7fb]">
            MM30 MASTER SECTION
          </span>
          <span className="text-[7px] font-mono text-[#d5dbe4] hidden 2xl:inline">
            LINE OUT L/R · STEREO OUT
          </span>
        </div>
        <YamahaPeakLevelStrip
          initialMeters={masterMeters}
          subscribeLiveTelemetry={subscribeLiveTelemetry}
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-[0.9fr_1.35fr_0.9fr] divide-y md:divide-y-0 md:divide-x divide-[#2d3239]">
        {/* Analog BBD Echo (MN3008 / MN3101 / NE571N) */}
        <div
          data-testid="mm30-bbd-echo-section"
          className="p-1 flex flex-col justify-between gap-[2px] bg-black/[0.06]"
        >
          <div className="flex items-center justify-between border-b border-black/35 pb-[1px]">
            <div className="flex items-baseline gap-1 leading-tight min-w-0">
              <span className="text-[8.5px] font-display font-bold text-[#f4f7fb] tracking-wider shrink-0">
                BBD ECHO
              </span>
              <span className="text-[6px] font-mono text-[#d5dbe4] truncate">
                MN3008 · MN3101 · NE571N
              </span>
            </div>
            <button
              type="button"
              data-testid="mm30-bbd-toggle"
              onClick={() =>
                onPatchMm30((prev) => ({
                  ...prev,
                  echo: { ...prev.echo, enabled: !prev.echo.enabled },
                }))
              }
              className={`px-2 py-0.5 text-[8px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                mm30.echo.enabled
                  ? 'bg-[#26a65b] text-white border-[#86efac]'
                  : 'yamaha-tactile-key text-[#d5dbe4]'
              }`}
            >
              {mm30.echo.enabled ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-0.5 place-items-center py-0.5">
            <RotaryKnob
              label="TIME"
              value={mm30.echo.time}
              min={0}
              max={1}
              defaultValue={0.45}
              step={0.01}
              size="xs"
              capColor="dark"
              darkPanel
              formatValue={() => `${bbdReadout.delayMs.toFixed(0)}ms`}
              onChange={(v) =>
                onPatchMm30((prev) => ({ ...prev, echo: { ...prev.echo, time: v } }))
              }
              onTouchChange={(touched) => onAutomationTouch?.('master:echoTime', touched)}
            />
            <RotaryKnob
              label="REPEAT"
              value={mm30.echo.repeat}
              min={0}
              max={1}
              defaultValue={0.35}
              step={0.01}
              size="xs"
              capColor={mm30.echo.repeat >= 0.85 ? 'red' : 'dark'}
              darkPanel
              formatValue={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) =>
                onPatchMm30((prev) => ({ ...prev, echo: { ...prev.echo, repeat: v } }))
              }
              onTouchChange={(touched) => onAutomationTouch?.('master:echoRepeat', touched)}
            />
            <RotaryKnob
              label="LEVEL"
              value={mm30.echo.level}
              min={0}
              max={1}
              defaultValue={0.5}
              step={0.01}
              size="xs"
              capColor="green"
              darkPanel
              formatValue={(v) => (v * 10).toFixed(1)}
              onChange={(v) =>
                onPatchMm30((prev) => ({ ...prev, echo: { ...prev.echo, level: v } }))
              }
              onTouchChange={(touched) => onAutomationTouch?.('master:echoLevel', touched)}
            />
          </div>

          <div className="yamaha-dark-bay rounded-[2px] px-1.5 py-[2px] flex items-center justify-between text-[7px] font-mono tabular-nums">
            <span className="text-[#9aa3b2]">
              T=<strong className="text-[#f4f7fb]">{bbdReadout.delayMs.toFixed(1)}ms</strong>
            </span>
            <span className="text-[#9aa3b2]">
              f<sub>clk</sub>=
              <strong className="text-[#f4f7fb]">{bbdReadout.clockKhz.toFixed(1)}kHz</strong>
            </span>
            {mm30.echo.repeat >= 0.85 && (
              <span className="text-[#f97316] font-bold">OSC</span>
            )}
          </div>
        </div>

        {/* 7-Band Stereo Graphic Equalizer */}
        <div
          data-testid="mm30-graphic-eq-section"
          className="p-1 flex flex-col justify-between gap-[2px] bg-black/[0.06]"
        >
          <div className="flex items-center justify-between border-b border-black/35 pb-[1px]">
            <span className="text-[8.5px] font-display font-bold text-[#f4f7fb] tracking-wider">
              GRAPHIC EQUALIZER (±12 dB)
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  onPatchMm30((prev) => ({
                    ...prev,
                    graphicEqBandsDb: [0, 0, 0, 0, 0, 0, 0],
                  }))
                }
                className="yamaha-tactile-key px-1.5 py-0 text-[7px] font-mono font-bold cursor-pointer"
              >
                FLAT
              </button>
              <button
                type="button"
                data-testid="mm30-eq-toggle"
                onClick={() =>
                  onPatchMm30((prev) => ({
                    ...prev,
                    graphicEqEnabled: !prev.graphicEqEnabled,
                  }))
                }
                className={`px-1.5 py-0 text-[7px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                  mm30.graphicEqEnabled
                    ? 'bg-[#6d9ac8] text-[#08121e] border-[#9ec5eb]'
                    : 'yamaha-tactile-key text-[#cbd5e1]'
                }`}
              >
                {mm30.graphicEqEnabled ? 'EQ ON' : 'BYPASS'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-0.5 items-end">
            {MM30_GRAPHIC_EQ_FREQUENCIES_HZ.map((freq, bandIdx) => {
              const dbVal = mm30.graphicEqBandsDb[bandIdx] ?? 0;
              return (
                <YamahaVerticalBankFader
                  key={freq}
                  label={GRAPHIC_EQ_LABELS[bandIdx]}
                  ariaLabel={`Graphic EQ ${GRAPHIC_EQ_LABELS[bandIdx]} Hz`}
                  value={dbVal}
                  min={-12}
                  max={12}
                  step={1}
                  defaultValue={0}
                  displayText={dbVal > 0 ? `+${dbVal.toFixed(0)}` : dbVal.toFixed(0)}
                  onChange={(v) => {
                    onPatchMm30((prev) => {
                      const nextBands = [
                        ...prev.graphicEqBandsDb,
                      ] as Mm30SessionState['graphicEqBandsDb'];
                      nextBands[bandIdx] = v;
                      return { ...prev, graphicEqBandsDb: nextBands };
                    });
                  }}
                  onTouchChange={(touched) =>
                    onAutomationTouch?.(`master:graphicEqBand:${bandIdx}`, touched)
                  }
                />
              );
            })}
          </div>
        </div>

        {/* Master Fader (Powder-Blue) + MasterOutputLedMeter + Aux In + Phones */}
        <div className="p-1 flex items-center justify-around gap-1 bg-black/[0.06]">
          <MasterOutputLedMeter
            initialMeters={masterMeters}
            initialPreFaderMeters={masterPreFaderMeters}
            subscribeLiveTelemetry={subscribeLiveTelemetry}
            darkPanel
          />
          <div className="w-[54px] shrink-0">
            <LinearFader
              label="MASTER"
              value={mm30.masterFader}
              defaultValue={0.75}
              variant="master"
              compact
              onChange={(v) => onPatchMm30((prev) => ({ ...prev, masterFader: v }))}
              onTouchChange={(touched) => onAutomationTouch?.('master:fader', touched)}
            />
          </div>
          <div className="flex flex-col items-center justify-center gap-1">
            <RotaryKnob
              label="AUX IN"
              value={mm30.auxInLevel}
              min={0}
              max={1}
              defaultValue={0.75}
              step={0.01}
              size="xs"
              capColor="blue"
              darkPanel
              formatValue={(v) => (v * 10).toFixed(1)}
              onChange={(v) => onPatchMm30((prev) => ({ ...prev, auxInLevel: v }))}
              onTouchChange={(touched) =>
                onAutomationTouch?.('master:mm30AuxInLevel', touched)
              }
            />
            <RotaryKnob
              label="PHONES"
              value={mm30.phonesLevel}
              min={0}
              max={1}
              defaultValue={0.7}
              step={0.01}
              size="xs"
              capColor="dark"
              darkPanel
              formatValue={(v) => (v * 10).toFixed(1)}
              onChange={(v) => {
                onPatchMm30((prev) => ({ ...prev, phonesLevel: v }));
                onSetPhonesLevel?.(v);
              }}
              onTouchChange={(touched) => onAutomationTouch?.('master:phonesLevel', touched)}
            />
          </div>
        </div>
      </div>
    </section>
  );
});
