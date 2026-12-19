import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { CassetteState } from '../../cassette/Cassette';
import type { TrackSignalActivityTuple } from '../../cassette/TapeActivity';
import {
  getMonoInsertCatalog,
  getProcessorDescriptor,
  getStereoMasterCatalog,
  UniversalProcessorDescriptor,
  UniversalProcessorType,
} from '../../dsp/effects/UniversalProcessorCatalog';
import type { KernelTelemetrySnapshot } from '../../dsp/tape/TapeCoreKernel';
import {
  type AudioInputDeviceInfo,
  type EngineLiveTelemetry,
} from '../../engine/AudioEngine';
import type { RegisteredMixerId } from '../../machines/modular/MixerRegistry';
import type { Mtr642SessionState } from '../../machines/mtr642/Mtr642Types';
import {
  createDefaultMm30SessionState,
  Mm30ChannelState,
  Mm30SessionState,
} from '../../machines/yamahaMt44/Mm30MixerUnit';
import {
  createDefaultPb44SessionState,
  Pb44DestJackId,
  Pb44MixerOutSelect,
  Pb44PatchCord,
  Pb44SessionState,
  Pb44SourceJackId,
} from '../../machines/yamahaMt44/Pb44PatchbayUnit';
import {
  OnDemandProcessorSelect,
  type ProcessorLeadingOption,
} from '../controls/OnDemandProcessorSelect';
import type { YamahaMt44SystemSessionExtension } from '../../machines/yamahaMt44/YamahaMt44Types';

const LEADING_YAMAHA_MASTER_BYPASS: readonly ProcessorLeadingOption[] = [
  { value: 'bypass', label: 'Sin efecto (Bypass)' },
];
import type {
  ProcessorRackSlotConfig,
  SendInsertTap,
  UniversalReturnChannelConfig,
} from '../../routing/UniversalRoutingTypes';
import type { ChannelMixerState, LoopRangeState, TransportSnapshot } from '../../session/Session';
import type { TrackState } from '../../session/Track';
import { LinearFader } from '../controls/LinearFader';
import { useCoalescedRangeDragProps } from '../controls/UiDragCoalesceContext';
import { Mtr642GroupsAuxPanel } from '../modular/Mtr642GroupsAuxPanel';
import { Mtr642MixerView } from '../mtr642/Mtr642MixerView';
import { Mtr642RearPanel } from '../mtr642/Mtr642RearPanel';
import {
  Mm30ChannelsPanel,
  Mm30MasterSectionPanel,
} from './Mm30AuthenticConsole';
import { YamahaQuarterInchJack } from './YamahaHardwareParts';
import { YamahaMt44DeckPanel } from './YamahaMt44DeckPanel';

export interface YamahaChannelFxSendInfo {
  gain: number;
  insertTap: SendInsertTap;
}

export interface YamahaRb30RackViewProps {
  extension: YamahaMt44SystemSessionExtension;
  primaryCassette?: CassetteState | null;
  transport: TransportSnapshot;
  telemetry: KernelTelemetrySnapshot;
  subscribeLiveTelemetry?: (cb: (live: EngineLiveTelemetry) => void) => () => void;
  onUpdateExtension: (
    updater: (prev: YamahaMt44SystemSessionExtension) => YamahaMt44SystemSessionExtension
  ) => void;
  onPlay: () => void;
  onStop: () => void;
  onPause: () => void;
  onRecord: () => void;
  onRecordReady: () => void;
  onRewind: () => void;
  onFastForward: () => void;
  onZeroReturn: () => void;
  onResetCounter: () => void;
  onSetPitch: (fraction: number) => void;
  onSetZeroReturnMode: (mode: 'stop' | 'play') => void;
  onSetPhonesLevel: (level: number) => void;
  onSeekMeters?: (meters: number) => void;
  onOpenCassetteDialog?: () => void;
  onOpenFxRoutingForPoint?: (pointId: string) => void;

  // Enrutamiento de entradas físicas multicanal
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

  // Línea de tiempo, actividad de pistas y ajustes de Loop
  tracks?: readonly TrackState[];
  signalActivity?: TrackSignalActivityTuple;
  loop?: LoopRangeState;
  loopError?: string | null;
  onSetLoopIn?: (meters: number | null) => void;
  onSetLoopOut?: (meters: number | null) => void;
  onClearLoop?: () => void;
  onToggleLoop?: () => void;

  // Extensiones creativas universales C.A.S.E. (compartidas por todos los modelos)
  channelInputInsertSlotLists?: readonly (readonly ProcessorRackSlotConfig[])[];
  channelPostEqSlotLists?: readonly (readonly ProcessorRackSlotConfig[])[];
  channelFxSends?: readonly { fxA: YamahaChannelFxSendInfo; fxB: YamahaChannelFxSendInfo }[];
  channelFxCounts?: readonly number[];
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

  // Master FX A/B estéreo + Cadena de inserciones Master L/R (M1 / M2 / M3)
  masterFxASlots?: readonly ProcessorRackSlotConfig[];
  masterFxBSlots?: readonly ProcessorRackSlotConfig[];
  masterFxABusChainBypassed?: boolean;
  masterFxBBusChainBypassed?: boolean;
  masterFxAReturn?: UniversalReturnChannelConfig | null;
  masterFxBReturn?: UniversalReturnChannelConfig | null;
  onChangeMasterFxProcessor?: (
    busId: 'fx-bus-1' | 'fx-bus-2',
    processorType: UniversalProcessorType
  ) => void;
  onToggleMasterFxBypass?: (busId: 'fx-bus-1' | 'fx-bus-2') => void;
  onEditMasterFx?: (busId: 'fx-bus-1' | 'fx-bus-2') => void;
  onUpdateMasterFxReturn?: (
    returnId: 'return-1' | 'return-2',
    patch: Partial<UniversalReturnChannelConfig>
  ) => void;
  masterInsertSlots?: readonly ProcessorRackSlotConfig[];
  masterInsertChainBypassed?: boolean;
  onSelectMasterInsertProcessor?: (slotId: string, processorType: UniversalProcessorType) => void;
  onToggleMasterInsertBypass?: (slotId: string) => void;
  onEditMasterInsertSlot?: (slotId: string, slotIndex: number) => void;
  onToggleMasterChainBypass?: () => void;
  onAutomationTouch?: (target: string, touched: boolean) => void;

  // Integración dinámica C.A.S.E. MIXER BAY (MM30 original <-> MTR 6-4-2)
  activeMixerId?: RegisteredMixerId | null;
  mtr642State?: Mtr642SessionState;
  onChangeMtr642State?: (next: Mtr642SessionState) => void;
  mixerBaySlot?: React.ReactNode;
  mixerBayNotice?: string | null;
  onOpenMixerBay?: () => void;
}

const PB44_SOURCES: readonly { id: Pb44SourceJackId; label: string; group: 'MM30' | 'MT44' }[] = [
  { id: 'mm30-tape-out-1', label: 'MM30 TOUT 1', group: 'MM30' },
  { id: 'mm30-tape-out-2', label: 'MM30 TOUT 2', group: 'MM30' },
  { id: 'mm30-tape-out-3', label: 'MM30 TOUT 3', group: 'MM30' },
  { id: 'mm30-tape-out-4', label: 'MM30 TOUT 4', group: 'MM30' },
  { id: 'mm30-line-out-l', label: 'MM30 BUS L', group: 'MM30' },
  { id: 'mm30-line-out-r', label: 'MM30 BUS R', group: 'MM30' },
  { id: 'mt44-line-out-1', label: 'MT44 OUT 1', group: 'MT44' },
  { id: 'mt44-line-out-2', label: 'MT44 OUT 2', group: 'MT44' },
  { id: 'mt44-line-out-3', label: 'MT44 OUT 3', group: 'MT44' },
  { id: 'mt44-line-out-4', label: 'MT44 OUT 4', group: 'MT44' },
];

const PB44_DESTS: readonly { id: Pb44DestJackId; label: string; group: 'MT44' | 'MM30' }[] = [
  { id: 'mt44-line-in-1', label: 'MT44 IN 1', group: 'MT44' },
  { id: 'mt44-line-in-2', label: 'MT44 IN 2', group: 'MT44' },
  { id: 'mt44-line-in-3', label: 'MT44 IN 3', group: 'MT44' },
  { id: 'mt44-line-in-4', label: 'MT44 IN 4', group: 'MT44' },
  { id: 'mm30-tape-in-1', label: 'MM30 TIN 1', group: 'MM30' },
  { id: 'mm30-tape-in-2', label: 'MM30 TIN 2', group: 'MM30' },
  { id: 'mm30-tape-in-3', label: 'MM30 TIN 3', group: 'MM30' },
  { id: 'mm30-tape-in-4', label: 'MM30 TIN 4', group: 'MM30' },
];

function extractMm30State(ext: YamahaMt44SystemSessionExtension): Mm30SessionState {
  const raw = ext.mm30 as Partial<Mm30SessionState> | undefined;
  const def = createDefaultMm30SessionState();
  if (!raw || typeof raw !== 'object') return def;
  const channels =
    Array.isArray(raw.channels) && raw.channels.length === 4
      ? (raw.channels as [Mm30ChannelState, Mm30ChannelState, Mm30ChannelState, Mm30ChannelState])
      : def.channels;
  return {
    channels,
    auxInLevel: typeof raw.auxInLevel === 'number' ? raw.auxInLevel : def.auxInLevel,
    echo: raw.echo ? { ...def.echo, ...raw.echo } : def.echo,
    graphicEqEnabled:
      typeof raw.graphicEqEnabled === 'boolean' ? raw.graphicEqEnabled : def.graphicEqEnabled,
    graphicEqBandsDb:
      Array.isArray(raw.graphicEqBandsDb) && raw.graphicEqBandsDb.length === 7
        ? (raw.graphicEqBandsDb as Mm30SessionState['graphicEqBandsDb'])
        : def.graphicEqBandsDb,
    masterFader: typeof raw.masterFader === 'number' ? raw.masterFader : def.masterFader,
    phonesLevel: typeof raw.phonesLevel === 'number' ? raw.phonesLevel : def.phonesLevel,
  };
}

function extractPb44State(ext: YamahaMt44SystemSessionExtension): Pb44SessionState {
  const raw = ext.pb44 as Partial<Pb44SessionState> | undefined;
  const def = createDefaultPb44SessionState();
  if (!raw || typeof raw !== 'object') return def;
  return {
    mixerOutSelectors:
      Array.isArray(raw.mixerOutSelectors) && raw.mixerOutSelectors.length === 4
        ? (raw.mixerOutSelectors as Pb44SessionState['mixerOutSelectors'])
        : def.mixerOutSelectors,
    recAccessoryPatched:
      Array.isArray(raw.recAccessoryPatched) && raw.recAccessoryPatched.length === 4
        ? (raw.recAccessoryPatched as Pb44SessionState['recAccessoryPatched'])
        : def.recAccessoryPatched,
    replayAccessoryPatched:
      Array.isArray(raw.replayAccessoryPatched) && raw.replayAccessoryPatched.length === 4
        ? (raw.replayAccessoryPatched as Pb44SessionState['replayAccessoryPatched'])
        : def.replayAccessoryPatched,
    patchCords: Array.isArray(raw.patchCords) ? (raw.patchCords as Pb44PatchCord[]) : [],
  };
}

export const YamahaRb30RackView: React.FC<YamahaRb30RackViewProps> = React.memo(({
  extension,
  primaryCassette = null,
  transport,
  telemetry,
  subscribeLiveTelemetry,
  onUpdateExtension,
  onPlay,
  onStop,
  onPause,
  onRecord,
  onRecordReady,
  onRewind,
  onFastForward,
  onZeroReturn,
  onResetCounter,
  onSetPitch,
  onSetZeroReturnMode,
  onSetPhonesLevel,
  onSeekMeters,
  onOpenCassetteDialog,
  onOpenFxRoutingForPoint,
  channels = [],
  audioInputDevices = [],
  availablePhysicalInputs = 2,
  micConnected = false,
  inputSignalLevels = [0, 0, 0, 0],
  subscribeChannelInputSignal,
  onChannelAudioInputChange,
  onDetectAudioDevices,
  onEnsureAudioDevices,
  onTriggerSynthNote,
  tracks,
  signalActivity,
  loop,
  loopError,
  onSetLoopIn,
  onSetLoopOut,
  onClearLoop,
  onToggleLoop,
  channelInputInsertSlotLists,
  channelPostEqSlotLists,
  channelFxSends,
  channelFxCounts,
  onSelectChannelSlotProcessor,
  onToggleChannelInsertBypass,
  onEditChannelInsertSlot,
  onSwapChannelPostEqInserts,
  onChannelFxSendChange,
  onFocusChannelFx,
  onRestoreFactoryPreEq,
  masterFxASlots,
  masterFxBSlots,
  masterFxABusChainBypassed = false,
  masterFxBBusChainBypassed = false,
  masterFxAReturn = null,
  masterFxBReturn = null,
  onChangeMasterFxProcessor,
  onToggleMasterFxBypass,
  onEditMasterFx,
  onUpdateMasterFxReturn,
  masterInsertSlots,
  masterInsertChainBypassed = false,
  onSelectMasterInsertProcessor,
  onToggleMasterInsertBypass,
  onEditMasterInsertSlot,
  onToggleMasterChainBypass,
  onAutomationTouch,
  activeMixerId = 'yamaha-mm30',
  mtr642State,
  onChangeMtr642State,
  mixerBaySlot,
  mixerBayNotice,
  onOpenMixerBay,
}) => {
  const [pendingSourceJack, setPendingSourceJack] = useState<Pb44SourceJackId | null>(null);
  const [showMtrRear, setShowMtrRear] = useState(false);
  const rangeDragProps = useCoalescedRangeDragProps();
  const activeTouchTargetRef = useRef<string | null>(null);
  const onAutomationTouchRef = useRef(onAutomationTouch);
  onAutomationTouchRef.current = onAutomationTouch;

  const beginTouch = (target: string) => {
    if (activeTouchTargetRef.current && activeTouchTargetRef.current !== target) {
      onAutomationTouchRef.current?.(activeTouchTargetRef.current, false);
    }
    activeTouchTargetRef.current = target;
    onAutomationTouchRef.current?.(target, true);
  };

  const endTouch = () => {
    if (activeTouchTargetRef.current) {
      const target = activeTouchTargetRef.current;
      activeTouchTargetRef.current = null;
      onAutomationTouchRef.current?.(target, false);
    }
  };

  useEffect(() => {
    return () => endTouch();
  }, []);

  const monoInsertGroups = useMemo(() => {
    const monoCatalog = getMonoInsertCatalog();
    const cats: Array<{ key: UniversalProcessorDescriptor['category']; label: string }> = [
      { key: 'tape-saturation-color', label: 'TAPE SATURATION & COLOR' },
      { key: 'amps-speakers-sim', label: 'AMPS & SPEAKERS SIM' },
      { key: 'saturation', label: 'Distorsión, Overdrive y Fuzz' },
      { key: 'dynamics', label: 'Dinámica y Compresión' },
      { key: 'eq', label: 'Ecualización de Estudio' },
      { key: 'filter', label: 'Filtros, Auto-Wah y Ring Mod' },
      { key: 'pitch', label: 'Pitch y Octavadores' },
      { key: 'modulation', label: 'Modulación (Mono)' },
      { key: 'time', label: 'Delay y Reverb (Mono)' },
    ];
    return cats
      .map((cat) => ({
        ...cat,
        items: monoCatalog.filter((p) => p.category === cat.key && p.type !== 'bypass'),
      }))
      .filter((g) => g.items.length > 0);
  }, []);
  const stereoSendGroups = useMemo(() => {
    const stereoCatalog = getStereoMasterCatalog();
    const cats: Array<{ key: UniversalProcessorDescriptor['category']; label: string }> = [
      { key: 'time', label: 'Delay, Reverb y Rack (Estéreo)' },
      { key: 'modulation', label: 'Chorus, Flanger, Phaser y Mod (Estéreo)' },
      { key: 'spatial', label: 'Imagen Espacial (Estéreo)' },
      { key: 'tape-saturation-color', label: 'TAPE SATURATION & COLOR' },
      { key: 'amps-speakers-sim', label: 'AMPS & SPEAKERS SIM' },
      { key: 'saturation', label: 'Distorsión, Overdrive y Fuzz' },
      { key: 'pitch', label: 'Pitch y Octavadores' },
      { key: 'filter', label: 'Filtros, Auto-Wah y Ring Mod' },
      { key: 'dynamics', label: 'Compresión y Dinámica' },
      { key: 'eq', label: 'Ecualización de Estudio' },
    ];
    return cats
      .map((cat) => ({
        ...cat,
        items: stereoCatalog.filter((p) => p.category === cat.key && p.type !== 'bypass'),
      }))
      .filter((g) => g.items.length > 0);
  }, []);
  const masteringGroups = useMemo(() => {
    const stereoCatalog = getStereoMasterCatalog();
    const cats: Array<{ key: UniversalProcessorDescriptor['category']; label: string }> = [
      { key: 'eq', label: 'Ecualización y Mastering (Estéreo)' },
      { key: 'dynamics', label: 'Compresión, Limitación y Mastering' },
      { key: 'tape-saturation-color', label: 'TAPE SATURATION & COLOR' },
      { key: 'amps-speakers-sim', label: 'AMPS & SPEAKERS SIM' },
      { key: 'saturation', label: 'Saturación, Calidez y Distorsión' },
      { key: 'spatial', label: 'Imagen Espacial M/S y Profundidad (Estéreo)' },
      { key: 'time', label: 'Reverb, Delay y Rack (Estéreo)' },
      { key: 'modulation', label: 'Chorus, Flanger, Phaser y Mod (Estéreo)' },
      { key: 'filter', label: 'Filtros, Auto-Wah y Ring Mod' },
      { key: 'pitch', label: 'Pitch y Octavadores' },
    ];
    return cats
      .map((cat) => ({
        ...cat,
        items: stereoCatalog.filter((p) => p.category === cat.key && p.type !== 'bypass'),
      }))
      .filter((g) => g.items.length > 0);
  }, []);

  const mt44 = extension.mt44;
  const mm30 = useMemo(() => extractMm30State(extension), [extension]);
  const pb44 = useMemo(() => extractPb44State(extension), [extension]);

  const isMtr642Active =
    activeMixerId === 'mtr-642' && Boolean(mtr642State) && Boolean(onChangeMtr642State);

  const isFourTrack = mt44.hasReflectiveFoil;

  const patchMm30 = (mutator: (prev: Mm30SessionState) => Mm30SessionState) => {
    onUpdateExtension((prev) => ({
      ...prev,
      mm30: mutator(extractMm30State(prev)) as unknown as Record<string, unknown>,
    }));
  };

  const patchPb44 = (mutator: (prev: Pb44SessionState) => Pb44SessionState) => {
    onUpdateExtension((prev) => ({
      ...prev,
      pb44: mutator(extractPb44State(prev)) as unknown as Record<string, unknown>,
    }));
  };

  const handleMm30ChannelUpdate = (idx: number, patch: Partial<Mm30ChannelState>) => {
    patchMm30((prev) => {
      const channels = prev.channels.map((ch, i) =>
        i === idx ? { ...ch, ...patch } : ch
      ) as Mm30SessionState['channels'];
      return { ...prev, channels };
    });
  };

  const handleDestJackClick = (dest: Pb44DestJackId) => {
    if (pendingSourceJack) {
      patchPb44((prev) => {
        const filtered = prev.patchCords.filter((c) => c.to !== dest);
        return {
          ...prev,
          patchCords: [
            ...filtered,
            { id: `${pendingSourceJack}->${dest}`, from: pendingSourceJack, to: dest },
          ],
        };
      });
      setPendingSourceJack(null);
      return;
    }
    if (pb44.patchCords.some((c) => c.to === dest)) {
      patchPb44((prev) => ({
        ...prev,
        patchCords: prev.patchCords.filter((c) => c.to !== dest),
      }));
    }
  };

  return (
    <div
      data-testid="yamaha-rb30-rack"
      data-active-mixer={isMtr642Active ? 'mtr-642' : 'yamaha-mm30'}
      className="w-full bg-[#2e3238] text-[#f2f5f9] p-1 flex flex-col gap-1 select-none"
    >
      {showMtrRear && isMtr642Active && (
        <div className="fixed inset-0 z-50 bg-[#171615] overflow-hidden">
          <Mtr642RearPanel onClose={() => setShowMtrRear(false)} titleSuffix="1984" />
        </div>
      )}

      {/* ═══ PRODUCER SERIES RB30 RACK HEADER BAR ═══ */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-2 py-[2px] bg-[#22252b] border border-[#3a3f48] rounded-[2px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-display font-extrabold tracking-[0.2em] text-[10.5px] text-[#f3f5f8] whitespace-nowrap">
            YAMAHA
          </span>
          <span className="px-1.5 py-0 text-[8px] font-mono font-bold bg-[#6d9ac8] text-[#08121e] rounded-[2px] tracking-wider whitespace-nowrap leading-tight">
            {isMtr642Active
              ? 'MT44 (1983) + MTR 6-4-2 (1984)'
              : 'PERSONAL STUDIO SYSTEM · RB30 (1983)'}
          </span>
          <span className="hidden 2xl:inline text-[8.5px] font-mono text-[#c5ccd6] truncate">
            {isMtr642Active
              ? 'CONEXIÓN CRUZADA ACTIVA · MM30 & PB44 EN BYPASS'
              : 'MM30 PORTABLE MIXER + MT44 4-TRACK + PB44 PATCHBAY'}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {mixerBaySlot}
          {isMtr642Active && (
            <button
              type="button"
              onClick={() => setShowMtrRear(true)}
              className="border border-[#875831] bg-[#2e2217] px-2 py-0.5 font-mono text-[8.5px] text-[#f0dec6] cursor-pointer whitespace-nowrap"
            >
              TRASERA MTR
            </button>
          )}
          {onOpenMixerBay && (
            <button
              type="button"
              data-testid="mt44-open-mixer-bay-btn"
              onClick={onOpenMixerBay}
              className="border border-[#5a6270] bg-[#2c313a] hover:bg-[#383f4a] px-2 py-0.5 font-mono text-[8.5px] text-[#f2f5f9] cursor-pointer whitespace-nowrap"
            >
              MIXER BAY
            </button>
          )}
          <div className="hidden sm:flex items-center gap-2 text-[8.5px] font-mono tabular-nums text-[#cfd5df] whitespace-nowrap leading-none">
            <span>4.75 cm/s (1⅞ ips)</span>
            <span className="text-[#5a6270]">·</span>
            <span>CrO₂ 70 µs · BIAS 85 kHz</span>
            <span className="text-[#5a6270]">·</span>
            <span className={isFourTrack ? 'text-[#86efac] font-bold' : 'text-[#fde68a] font-bold'}>
              {isFourTrack ? 'SENSOR: 4-TRACK FOIL' : 'SENSOR: STEREO CASSETTE'}
            </span>
          </div>
        </div>
      </div>

      {mixerBayNotice && (
        <div
          className="border border-[#6c5534] bg-[#221b13] px-2.5 py-1 font-mono text-[9.5px] text-[#f2cf94]"
          data-testid="mt44-mixer-bay-notice"
        >
          {mixerBayNotice}
        </div>
      )}

      {/* ═══ MAIN ADAPTIVE CONSOLE WORKSPACE ═══ */}
      <div
        className={
          isMtr642Active
            ? 'grid grid-cols-1 xl:grid-cols-[1fr_660px] 2xl:grid-cols-[1fr_688px] gap-1.5 items-stretch'
            : 'grid grid-cols-1 lg:grid-cols-[580px_1fr] xl:grid-cols-[604px_1fr] gap-1 items-stretch'
        }
      >
        {/* ───────── LEFT ZONE (MM30 mode only): Authentic MM30 4-Channel Strips ───────── */}
        {!isMtr642Active && (
          <Mm30ChannelsPanel
            mm30={mm30}
            channelOverloadLeds={telemetry.channelOverloadLeds}
            onUpdateChannel={handleMm30ChannelUpdate}
            onAutomationTouch={onAutomationTouch}
            onRestoreFactoryPreEqFallback={() =>
              patchMm30((prev) => ({
                ...prev,
                channels: prev.channels.map((c) => ({
                  ...c,
                  preampModelId: 'yamaha-mt44',
                  eqModelId: 'yamaha-mt44',
                  trimDb: Math.max(0, Math.min(50, c.trimDb)),
                  toneDb: Math.max(-12, Math.min(12, c.toneDb)),
                  eqLowMidFreqHz: 250,
                  eqLowMidGainDb: 0,
                  eqMidHighFreqHz: 10000,
                  eqMidHighGainDb: Math.max(-12, Math.min(12, c.toneDb)),
                })) as Mm30SessionState['channels'],
              }))
            }
            hostExtensions={{
              channels,
              audioInputDevices,
              availablePhysicalInputs,
              micConnected,
              inputSignalLevels,
              subscribeChannelInputSignal,
              onChannelAudioInputChange,
              onDetectAudioDevices,
              onEnsureAudioDevices,
              onTriggerSynthNote,
              channelInputInsertSlotLists,
              channelPostEqSlotLists,
              channelFxSends,
              channelFxCounts,
              monoInsertGroups,
              onSelectChannelSlotProcessor,
              onToggleChannelInsertBypass,
              onEditChannelInsertSlot,
              onSwapChannelPostEqInserts,
              onChannelFxSendChange,
              onFocusChannelFx,
              onRestoreFactoryPreEq,
            }}
          />
        )}

        {/* ───────── RIGHT ZONE (MM30 mode) / LEFT COLUMN (MTR 6-4-2 balanced pair) ───────── */}
        <div className="flex flex-col gap-1 min-w-0 justify-between">
          {/* 1. MM30 MASTER, PEAK LEVEL, 7-BAND GRAPHIC EQ & ANALOG BBD ECHO (MM30 mode only) */}
          {!isMtr642Active && (
            <Mm30MasterSectionPanel
              mm30={mm30}
              masterMeters={telemetry.masterMeters}
              masterPreFaderMeters={telemetry.masterPreFaderMeters}
              subscribeLiveTelemetry={subscribeLiveTelemetry}
              onPatchMm30={patchMm30}
              onSetPhonesLevel={onSetPhonesLevel}
              onAutomationTouch={onAutomationTouch}
            />
          )}

          {/* 2. YAMAHA MT44 MULTITRACK CASSETTE RECORDER (shared authentic deck) */}
          <YamahaMt44DeckPanel
            extension={extension}
            primaryCassette={primaryCassette}
            transport={transport}
            telemetry={telemetry}
            subscribeLiveTelemetry={subscribeLiveTelemetry}
            onUpdateExtension={onUpdateExtension}
            onPlay={onPlay}
            onStop={onStop}
            onPause={onPause}
            onRecord={onRecord}
            onRecordReady={onRecordReady}
            onRewind={onRewind}
            onFastForward={onFastForward}
            onZeroReturn={onZeroReturn}
            onResetCounter={onResetCounter}
            onSetPitch={onSetPitch}
            onSetZeroReturnMode={onSetZeroReturnMode}
            onSeekMeters={onSeekMeters}
            onOpenCassetteDialog={onOpenCassetteDialog}
            tracks={tracks}
            signalActivity={signalActivity}
            loop={loop}
            loopError={loopError}
            onSetLoopIn={onSetLoopIn}
            onSetLoopOut={onSetLoopOut}
            onClearLoop={onClearLoop}
            onToggleLoop={onToggleLoop}
          />

          {/* MTR 6-4-2 cross-routing status + Groups/Aux controls paired beside console */}
          {isMtr642Active && mtr642State && onChangeMtr642State && (
            <div
              className="flex-1 min-h-0 flex flex-col gap-1"
              data-testid="mt44-active-mtr642-controls"
            >
              <div className="border border-[#3a3630] bg-[#1e1d1a] px-2.5 py-1 flex flex-wrap items-center justify-between gap-1.5 font-mono text-[9px]">
                <span className="text-[#aba59b] truncate">
                  MTR TAPE OUT 1–4 → MT44 IN 1–4 (-10 dB / 50 kΩ) · MT44 OUT 1–4 → MTR RET CH 3–6
                </span>
                <span className="text-[#d89d50] shrink-0 whitespace-nowrap font-bold">
                  MM30 &amp; PB44: BYPASS · mt-lvl-trim: PENDING
                </span>
              </div>
              <Mtr642GroupsAuxPanel
                state={mtr642State}
                onChangeState={onChangeMtr642State}
                title="GRUPOS & AUX MTR"
                footerNote="4 pistas físicas MT44 · mt-lvl-trim: PENDING (1.0) · D5: PENDING_HARDWARE_VERIFICATION"
              />
            </div>
          )}

          {/* 3. YAMAHA PB44 PASSIVE PATCHBAY (MM30 original system only) */}
          {!isMtr642Active && (
          <section
            aria-label="YAMAHA PB44 Passive Patchbay (1983)"
            data-testid="yamaha-pb44-module"
            className="yamaha-metal-plate rounded-[3px] flex flex-col overflow-hidden"
          >
            <div className="px-2 py-[2px] bg-[#44484e] border-b border-[#2a2e35] flex items-center justify-between gap-2">
              <div className="flex items-baseline gap-1.5 min-w-0">
                <span className="font-display font-bold text-[10px] tracking-[0.16em] text-[#f4f7fb] leading-none">
                  PB44
                </span>
                <span className="text-[7px] font-mono text-[#d5dbe4] uppercase truncate leading-none">
                  Passive Patchbay · Unity 0 dB · AUX IN / LINE OUT / STEREO OUT / PHONES
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[7.5px] font-mono tabular-nums text-[#e2e8f0] leading-none">
                  {pb44.patchCords.length} cable{pb44.patchCords.length === 1 ? '' : 's'}
                </span>
                {pb44.patchCords.length > 0 && (
                  <button
                    type="button"
                    onClick={() => patchPb44((prev) => ({ ...prev, patchCords: [] }))}
                    className="yamaha-tactile-key px-1.5 py-0 text-[7px] font-mono font-bold cursor-pointer"
                  >
                    LIMPIAR
                  </button>
                )}
              </div>
            </div>

            <div className="p-1 grid grid-cols-1 md:grid-cols-[236px_1fr] gap-1 items-stretch">
              {/* LEFT: 4 Per-Track MIXER OUT Slide Switches + Accessory Terminals */}
              <div className="grid grid-cols-4 gap-1 bg-black/15 border border-black/30 rounded-[2px] p-1">
                {([0, 1, 2, 3] as const).map((idx) => {
                  const trackNum = idx + 1;
                  const sel = pb44.mixerOutSelectors[idx];
                  const recAcc = pb44.recAccessoryPatched[idx];
                  const repAcc = pb44.replayAccessoryPatched[idx];
                  return (
                    <div key={trackNum} className="flex flex-col justify-between gap-1">
                      <span className="text-[7.5px] font-mono font-bold text-[#f2f5f9] text-center leading-none">
                        OUT {trackNum}
                      </span>
                      <div className="yamaha-slide-switch grid grid-cols-3 gap-[1px] p-[1px] rounded-[2px]">
                        {(['tape-out', 'bus-l', 'bus-r'] as const).map((opt) => {
                          const lbl = opt === 'tape-out' ? 'T' : opt === 'bus-l' ? 'L' : 'R';
                          const active = sel === opt;
                          return (
                            <button
                              key={opt}
                              type="button"
                              data-testid={`pb44-track-${trackNum}-select-${opt}`}
                              onClick={() =>
                                patchPb44((prev) => {
                                  const next = [...prev.mixerOutSelectors] as [
                                    Pb44MixerOutSelect,
                                    Pb44MixerOutSelect,
                                    Pb44MixerOutSelect,
                                    Pb44MixerOutSelect,
                                  ];
                                  next[idx] = opt;
                                  return { ...prev, mixerOutSelectors: next };
                                })
                              }
                              className={`py-[1px] text-[7px] font-mono font-bold rounded-[1px] cursor-pointer ${
                                active
                                  ? 'bg-[#6d9ac8] text-[#08121e]'
                                  : 'text-[#aeb7c4] hover:text-white'
                              }`}
                              title={`MIXER OUT ${trackNum}: ${
                                opt === 'tape-out' ? 'TAPE OUT' : opt === 'bus-l' ? 'BUS L' : 'BUS R'
                              }`}
                            >
                              {lbl}
                            </button>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          patchPb44((prev) => {
                            const next = [...prev.recAccessoryPatched] as [
                              boolean,
                              boolean,
                              boolean,
                              boolean,
                            ];
                            next[idx] = !next[idx];
                            return { ...prev, recAccessoryPatched: next };
                          });
                          if (!recAcc && onOpenFxRoutingForPoint) {
                            onOpenFxRoutingForPoint(`ch-${trackNum}:pre-record-bus`);
                          }
                        }}
                        className={`py-[1px] text-[6.5px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                          recAcc
                            ? 'bg-[#9a3412] text-[#ffedd5] border-[#fb923c]'
                            : 'bg-[#252931] text-[#cbd5e1] border-[#1a1d23]'
                        }`}
                        title="PB44 Recording System Accessory Terminal (inserción de FX C.A.S.E. hacia MT44 LINE IN)"
                      >
                        REC:{recAcc ? 'FX' : 'N'}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          patchPb44((prev) => {
                            const next = [...prev.replayAccessoryPatched] as [
                              boolean,
                              boolean,
                              boolean,
                              boolean,
                            ];
                            next[idx] = !next[idx];
                            return { ...prev, replayAccessoryPatched: next };
                          });
                          if (!repAcc && onOpenFxRoutingForPoint) {
                            onOpenFxRoutingForPoint(`tape-${trackNum}:tape-playback`);
                          }
                        }}
                        className={`py-[1px] text-[6.5px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                          repAcc
                            ? 'bg-[#1e3a5f] text-[#bae6fd] border-[#38bdf8]'
                            : 'bg-[#252931] text-[#cbd5e1] border-[#1a1d23]'
                        }`}
                        title="PB44 Replay System Accessory Terminal (inserción de FX C.A.S.E. desde MT44 LINE OUT)"
                      >
                        REP:{repAcc ? 'FX' : 'N'}
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* RIGHT: 1/4" Metal Hex-Nut Patch Jack Matrix */}
              <div className="bg-black/15 border border-black/30 rounded-[2px] p-1 flex flex-col justify-between gap-[2px]">
                <div className="flex items-center justify-between text-[6.5px] font-mono text-[#e2e8f0] leading-none">
                  <span>ORIGEN (JACKS 1/4&quot;) → CLIC EN DESTINO</span>
                  {pendingSourceJack && (
                    <span className="text-[#fde68a] font-bold">
                      CABLE: {pendingSourceJack}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-5 gap-[3px]">
                  {PB44_SOURCES.map((src) => {
                    const isSelected = pendingSourceJack === src.id;
                    const isUsed = pb44.patchCords.some((c) => c.from === src.id);
                    return (
                      <button
                        key={src.id}
                        type="button"
                        onClick={() =>
                          setPendingSourceJack((cur) => (cur === src.id ? null : src.id))
                        }
                        className={`px-1 py-[1px] text-[6.5px] font-mono font-bold border rounded-[2px] cursor-pointer flex items-center gap-1 min-w-0 leading-tight ${
                          isSelected
                            ? 'bg-[#f59e0b] text-[#140a03] border-[#fde68a]'
                            : isUsed
                            ? 'bg-[#163826] text-[#bbf7d0] border-[#22c55e]'
                            : 'bg-[#2a2e36] hover:bg-[#363c46] text-[#e2e8f0] border-[#1c2026]'
                        }`}
                        title={`Origen PB44: ${src.label}`}
                      >
                        <YamahaQuarterInchJack
                          state={isSelected ? 'selected' : isUsed ? 'used' : 'idle'}
                        />
                        <span className="truncate">{src.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-4 gap-[3px]">
                  {PB44_DESTS.map((dst) => {
                    const cord = pb44.patchCords.find((c) => c.to === dst.id);
                    return (
                      <button
                        key={dst.id}
                        type="button"
                        onClick={() => handleDestJackClick(dst.id)}
                        className={`px-1 py-[1px] text-[6.5px] font-mono font-bold border rounded-[2px] cursor-pointer flex items-center gap-1 min-w-0 leading-tight ${
                          cord
                            ? 'bg-[#7c2d12] text-[#ffedd5] border-[#fb923c]'
                            : pendingSourceJack
                            ? 'bg-[#1e293b] hover:bg-[#334155] text-[#f8fafc] border-[#f59e0b]'
                            : 'bg-[#23272e] hover:bg-[#2f3540] text-[#cbd5e1] border-[#181b21]'
                        }`}
                        title={
                          cord
                            ? `Conectado: ${cord.from} → ${cord.to} (clic para desconectar)`
                            : `Destino PB44: ${dst.label}`
                        }
                      >
                        <YamahaQuarterInchJack state={cord ? 'connected' : 'idle'} />
                        <span className="truncate">
                          {dst.label}
                          {cord ? ' ●' : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {pb44.patchCords.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5 border-t border-black/30">
                    {pb44.patchCords.map((cord) => (
                      <button
                        key={`${cord.from}->${cord.to}`}
                        type="button"
                        onClick={() =>
                          patchPb44((prev) => ({
                            ...prev,
                            patchCords: prev.patchCords.filter(
                              (c) => !(c.from === cord.from && c.to === cord.to)
                            ),
                          }))
                        }
                        className="px-1.5 py-0 text-[7px] font-mono bg-[#2a1d15] text-[#fdba74] border border-[#c2410c] rounded-[2px] cursor-pointer"
                        title="Clic para retirar cable"
                      >
                        {cord.from} → {cord.to} ×
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
          )}
        </div>

        {/* ───────── RIGHT COLUMN (MTR 6-4-2 balanced pair): Authentic wooden-cheek console ───────── */}
        {isMtr642Active && mtr642State && onChangeMtr642State && (
          <div
            className="flex flex-col min-w-0 min-h-0 justify-between overflow-hidden"
            data-testid="mt44-active-mtr642-workspace"
          >
            <Mtr642MixerView
              embedded
              state={mtr642State}
              mtr642Telemetry={telemetry.mtr642Telemetry}
              recArmedTracks={telemetry.mtr642Telemetry?.recArmedMask}
              subscribeLiveTelemetry={subscribeLiveTelemetry}
              onChangeState={onChangeMtr642State}
            />
          </div>
        )}
      </div>

      {/* ═══ EXTENSIONES CREATIVAS C.A.S.E.: MASTER FX A/B ESTÉREO + INSERT MASTER L/R (M1–M3) ═══ */}
      <div
        data-testid="yamaha-creative-master-fx-strip"
        className="yamaha-metal-plate-dark rounded-[3px] p-1 grid grid-cols-1 lg:grid-cols-[1fr_1fr_1.55fr] gap-1"
      >
        {(
          [
            {
              busId: 'fx-bus-1' as const,
              retId: 'return-1' as const,
              title: 'FX A (ESTÉREO)',
              testKey: 'fxa',
              slots: masterFxASlots ?? [],
              chainBypassed: masterFxABusChainBypassed,
              ret: masterFxAReturn,
            },
            {
              busId: 'fx-bus-2' as const,
              retId: 'return-2' as const,
              title: 'FX B (ESTÉREO)',
              testKey: 'fxb',
              slots: masterFxBSlots ?? [],
              chainBypassed: masterFxBBusChainBypassed,
              ret: masterFxBReturn,
            },
          ] as const
        ).map(({ busId, retId, title, testKey, slots, chainBypassed, ret }) => {
          const nonBypassSlots = slots.filter((s) => s.processorType !== 'bypass');
          const activeSlots = chainBypassed ? [] : nonBypassSlots.filter((s) => !s.bypassed);
          const primarySlot = activeSlots[0] ?? nonBypassSlots[0] ?? slots[0] ?? null;
          const isBypassed = activeSlots.length === 0;
          const selectedType = primarySlot?.processorType ?? 'bypass';
          const desc = getProcessorDescriptor(selectedType);
          return (
            <div
              key={busId}
              className={`yamaha-dark-bay rounded-[2px] px-1.5 py-[2px] flex flex-col justify-between gap-[2px] ${
                isBypassed ? 'opacity-85' : ''
              }`}
            >
              <div className="flex items-center gap-1">
                <span className="text-[7.5px] font-display font-bold text-[#f1f5f9] tracking-wider shrink-0">
                  {title}
                </span>
                <OnDemandProcessorSelect
                  aria-label={`Efecto estéreo Master ${testKey === 'fxa' ? 'FX A' : 'FX B'}`}
                  data-testid={`master-${testKey}-select`}
                  data-bypass={isBypassed ? 'true' : 'false'}
                  value={selectedType}
                  groups={stereoSendGroups}
                  extraLeadingOptions={LEADING_YAMAHA_MASTER_BYPASS}
                  disabled={!onChangeMasterFxProcessor}
                  onChange={(e) =>
                    onChangeMasterFxProcessor?.(busId, e.target.value as UniversalProcessorType)
                  }
                  className="case-select flex-1 min-w-0 px-1 py-0 text-[7px] font-mono cursor-pointer leading-tight"
                />
                {onEditMasterFx && primarySlot && primarySlot.processorType !== 'bypass' && (
                  <button
                    type="button"
                    data-testid={`master-${testKey}-edit-btn`}
                    onClick={() => onEditMasterFx(busId)}
                    title={`Editar ${desc.name} (${title})`}
                    className="case-drawn-btn px-1 py-0 text-[6px] font-mono font-bold cursor-pointer shrink-0"
                  >
                    Editar
                  </button>
                )}
                {onToggleMasterFxBypass &&
                  primarySlot &&
                  primarySlot.processorType !== 'bypass' && (
                    <button
                      type="button"
                      data-testid={`master-${testKey}-bypass-btn`}
                      aria-pressed={!isBypassed}
                      onClick={() => onToggleMasterFxBypass(busId)}
                      className={`px-1 py-0 text-[6px] font-mono font-bold border rounded-[2px] cursor-pointer shrink-0 ${
                        isBypassed
                          ? 'bg-[#2c3037] text-[#9aa3b2] border-[#1c2026]'
                          : 'bg-[#26a65b] text-white border-[#4ade80]'
                      }`}
                    >
                      {isBypassed ? 'BYP' : 'ON'}
                    </button>
                  )}
              </div>

              {ret && onUpdateMasterFxReturn && (
                <div className="flex items-center gap-1 text-[7px] font-mono leading-none">
                  <span className="text-[#9aa3b2] shrink-0">RTN</span>
                  <div className="flex-1 min-w-0">
                    <LinearFader
                      label="RTN"
                      hideLabel
                      orientation="horizontal"
                      compact
                      min={0}
                      max={1.4}
                      step={0.02}
                      value={ret.volume}
                      defaultValue={1}
                      ariaLabel={`Retorno estéreo Master ${testKey === 'fxa' ? 'FX A' : 'FX B'}`}
                      dataTestId={`master-${testKey}-return-slider`}
                      valueDisplayMode="hidden"
                      onTouchChange={(touched) => {
                        if (touched) beginTouch(`return:${retId}:volume`);
                        else endTouch();
                      }}
                      onChange={(nextVal) =>
                        onUpdateMasterFxReturn(retId, { volume: nextVal })
                      }
                      visualStyle={{
                        hardwareClass: true,
                        accentColor: '#6d9ac8',
                        slotBg: '#111419',
                        slotBorder: '#080a0d',
                        capBg: '#cbd5e1',
                        capBorder: '#334155',
                        lineColor: '#6d9ac8',
                      }}
                    />
                  </div>
                  <span className="text-[#9ec5eb] font-bold tabular-nums w-7 text-right shrink-0">
                    {Math.round(ret.volume * 100)}%
                  </span>
                  <button
                    type="button"
                    data-testid={`master-${testKey}-return-mute`}
                    aria-pressed={ret.mute}
                    onClick={() => onUpdateMasterFxReturn(retId, { mute: !ret.mute })}
                    className={`px-1 py-0 text-[6px] font-mono font-bold border rounded-[2px] cursor-pointer shrink-0 ${
                      ret.mute
                        ? 'bg-[#dc2626] text-white border-[#f87171]'
                        : 'bg-[#2c3037] text-[#cbd5e1] border-[#3d4452]'
                    }`}
                  >
                    M
                  </button>
                </div>
              )}
            </div>
          );
        })}

        {/* INSERT MASTER L/R (3 SLOTS ESTÉREO / MASTERING) */}
        <div className="yamaha-dark-bay rounded-[2px] px-1.5 py-[2px] flex flex-col gap-[2px]">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[7.5px] font-display font-bold text-[#f1f5f9] tracking-wider leading-none">
              INSERT MASTER L/R (ESTÉREO / MASTERING)
            </span>
            {onToggleMasterChainBypass && (
              <button
                type="button"
                data-testid="master-chain-bypass-btn"
                aria-pressed={!masterInsertChainBypassed}
                onClick={onToggleMasterChainBypass}
                className={`px-1.5 py-0 text-[6px] font-mono font-bold border rounded-[2px] cursor-pointer leading-tight ${
                  masterInsertChainBypassed
                    ? 'bg-[#2c3037] text-[#9aa3b2] border-[#1c2026]'
                    : 'bg-[#26a65b] text-white border-[#4ade80]'
                }`}
              >
                {masterInsertChainBypassed ? 'CADENA BYP' : 'CADENA ON'}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-1">
            {(
              masterInsertSlots && masterInsertSlots.length > 0
                ? masterInsertSlots.slice(0, 3)
                : ([0, 1, 2] as const).map((i) => ({
                    id: `slot-master-insert-${i + 1}`,
                    label: `Master Slot ${i + 1}`,
                    processorType: 'bypass' as UniversalProcessorType,
                    bypassed: false,
                    params: {},
                  }))
            ).map((slot, idx) => {
              const hasProc = slot.processorType !== 'bypass';
              const isBypassed = !hasProc || slot.bypassed || masterInsertChainBypassed;
              const desc = getProcessorDescriptor(slot.processorType);
              return (
                <div
                  key={slot.id}
                  data-testid={`master-slot-${idx}`}
                  className={`bg-[#090b0f] border border-[#232936] rounded-[2px] px-1 py-[1px] flex items-center gap-1 ${
                    isBypassed ? 'opacity-80' : ''
                  }`}
                >
                  <span className="text-[6.5px] font-mono font-bold text-[#9aa3b2] shrink-0">
                    M{idx + 1}
                  </span>
                  <OnDemandProcessorSelect
                    aria-label={`Slot Master ${idx + 1} Estéreo y Mastering`}
                    data-testid={`master-slot-${idx}-select`}
                    data-bypass={isBypassed ? 'true' : 'false'}
                    value={slot.processorType}
                    groups={masteringGroups}
                    extraLeadingOptions={LEADING_YAMAHA_MASTER_BYPASS}
                    disabled={!onSelectMasterInsertProcessor}
                    onChange={(e) =>
                      onSelectMasterInsertProcessor?.(
                        slot.id,
                        e.target.value as UniversalProcessorType
                      )
                    }
                    className="case-select flex-1 min-w-0 px-1 py-0 text-[6.5px] font-mono cursor-pointer leading-tight"
                  />
                  {hasProc && onEditMasterInsertSlot && (
                    <button
                      type="button"
                      data-testid={`master-slot-${idx}-edit-btn`}
                      onClick={() => onEditMasterInsertSlot(slot.id, idx)}
                      title={`Editar ${desc.name} (Master Slot ${idx + 1})`}
                      className="case-drawn-btn px-1 py-0 text-[6px] font-mono font-bold cursor-pointer shrink-0"
                    >
                      Ed.
                    </button>
                  )}
                  {hasProc && onToggleMasterInsertBypass && (
                    <button
                      type="button"
                      data-testid={`master-slot-${idx}-bypass-btn`}
                      aria-pressed={!isBypassed}
                      onClick={() => onToggleMasterInsertBypass(slot.id)}
                      className={`px-1 py-0 text-[6px] font-mono font-bold border rounded-[2px] cursor-pointer shrink-0 ${
                        isBypassed
                          ? 'bg-[#2c3037] text-[#9aa3b2] border-[#1c2026]'
                          : 'bg-[#26a65b] text-white border-[#4ade80]'
                      }`}
                    >
                      {isBypassed ? 'BYP' : 'ON'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
});
