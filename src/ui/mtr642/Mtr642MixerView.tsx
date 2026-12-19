import React, { useEffect, useMemo, useState } from 'react';
import {
  createIdleStageMeterTelemetry,
  type StageMeterTelemetry,
} from '../../dsp/metering/ChannelMeter';
import type { EngineLiveTelemetry } from '../../engine/AudioEngine';
import type { MachineId } from '../../machines/Machine';
import { getProcessorDescriptor } from '../../dsp/effects/UniversalProcessorCatalog';
import {
  createDefaultMtr642ChannelInserts,
  createDefaultMtr642MasterFxBus,
  createDefaultMtr642MasterInserts,
  evaluateMtr642EqCompatibility,
  evaluateMtr642PreampCompatibility,
  listMtr642CompatibleEqModules,
  listMtr642CompatiblePreampModules,
  MTR_642_DISPLAY_NAME,
  MTR_642_MIXER_ID,
} from '../../machines/mtr642/Mtr642MixerUnit';
import type {
  Mtr642ChannelState,
  Mtr642SessionState,
  Mtr642TelemetryData,
} from '../../machines/mtr642/Mtr642Types';
import { AriaRotaryKnob, MtrLadderFader, PanelJack } from '../ariaR504/AriaHardwareControls';
import { computeLedMeterState } from '../meters/ChannelInputLedMeter';
import { Mtr642RearPanel } from './Mtr642RearPanel';
import { Mtr642VirtualFxPanel, type Mtr642FxPanelTab } from './Mtr642VirtualFxPanel';

export interface Mtr642MixerViewProps {
  state: Mtr642SessionState;
  ppiLeds?: readonly [boolean, boolean, boolean, boolean, boolean, boolean];
  mtr642Telemetry?: Mtr642TelemetryData;
  recArmedTracks?: readonly [boolean, boolean, boolean, boolean];
  subscribeLiveTelemetry?: (cb: (live: EngineLiveTelemetry) => void) => () => void;
  onChangeState: (next: Mtr642SessionState) => void;
  onClose?: () => void;
  embedded?: boolean;
  mixerBaySlot?: React.ReactNode;
}

const REAR_JACK_ROWS: ReadonlyArray<ReadonlyArray<string>> = [
  ['MIC 1', 'MIC 2', 'MIC 3', 'MIC 4', 'MIC 5', 'MIC 6'],
  ['LINE 1', 'LINE 2', 'RET 1', 'RET 2', 'RET 3', 'RET 4'],
  ['GRP 1', 'GRP 2', 'GRP 3', 'GRP 4', 'ST L', 'ST R'],
  ['AUX 1', 'AUX 2S', 'AUX 2R', 'MON L', 'MON R', '2-TRK'],
];

const IDLE_METER = createIdleStageMeterTelemetry();
const IDLE_INPUT_METERS: readonly [
  StageMeterTelemetry,
  StageMeterTelemetry,
  StageMeterTelemetry,
  StageMeterTelemetry,
] = [IDLE_METER, IDLE_METER, IDLE_METER, IDLE_METER];

const CompactMonoInputLedMeter: React.FC<{
  channelNumber: 1 | 2 | 3 | 4;
  meter: StageMeterTelemetry;
  recArmed: boolean;
}> = React.memo(({ channelNumber, meter, recArmed }) => {
  const effectiveMeter = recArmed ? meter : IDLE_METER;
  const computed = computeLedMeterState(effectiveMeter);
  // Display low -> high horizontally (bottom segment = index length-1, top OL = index 0)
  const ordered = computed.segments.slice().reverse();
  return (
    <div
      className="w-full flex flex-col items-center gap-[1px] px-[2px]"
      data-testid={`mtr-ch-${channelNumber}-input-led-meter`}
      data-rec-armed={recArmed ? 'true' : 'false'}
      title={`CH ${channelNumber} INPUT LED (C.A.S.E. virtual, pre-EQ/pre-fader · ${
        recArmed ? 'REC armado: midiendo entrada' : 'REC desactivado: sin entrada armada'
      })`}
    >
      <div className="w-full flex items-center justify-between leading-none">
        <span className="font-mono text-[7px] font-bold tracking-wider text-[#d8ddd6]">
          INPUT
        </span>
        <span
          className={`w-2 h-2 rounded-full border border-[#0e0e0d] ${
            recArmed ? 'bg-[#e33d2d]' : 'bg-[#3d2522]'
          }`}
          title={recArmed ? 'REC activo' : 'REC inactivo'}
        />
      </div>
      <div className="w-full flex items-center gap-[1px] bg-[#121210] border border-[#3a3a37] p-[1px] h-[8px]">
        {ordered.map((seg) => (
          <span
            key={seg.id}
            data-lit={seg.lit ? 'true' : 'false'}
            className="flex-1 h-full"
            style={{ backgroundColor: seg.lit ? seg.litColor : seg.dimColor }}
          />
        ))}
      </div>
    </div>
  );
});

const CompactStereoMasterLedMeter: React.FC<{
  leftMeter: StageMeterTelemetry;
  rightMeter: StageMeterTelemetry;
}> = React.memo(({ leftMeter, rightMeter }) => {
  const left = computeLedMeterState(leftMeter);
  const right = computeLedMeterState(rightMeter);
  return (
    <div
      className="w-full flex flex-col items-center gap-[2px] border border-[#3a3a37] bg-[#141412] px-1.5 py-1"
      data-testid="mtr-master-stereo-led-meter"
      title="LED meter estéreo MASTER (L/R independientes · adaptación virtual C.A.S.E.)"
    >
      <span className="font-mono text-[7.5px] font-bold tracking-[0.14em] text-[#e8e5de] leading-none">
        MASTER
      </span>
      <div className="flex items-stretch justify-center gap-2.5 w-full">
        {(
          [
            { id: 'L', data: left, testId: 'mtr-master-led-left' },
            { id: 'R', data: right, testId: 'mtr-master-led-right' },
          ] as const
        ).map((col) => (
          <div key={col.id} className="flex flex-col items-center gap-[1px]" data-testid={col.testId}>
            <div className="flex flex-col gap-[1.5px] w-[16px]">
              {col.data.segments.map((seg) => (
                <span
                  key={seg.id}
                  data-lit={seg.lit ? 'true' : 'false'}
                  className="w-full h-[3.5px]"
                  style={{ backgroundColor: seg.lit ? seg.litColor : seg.dimColor }}
                />
              ))}
            </div>
            <span className="font-mono text-[7.5px] font-bold text-[#d4d0c8] leading-none">
              {col.id}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
});

export const Mtr642MixerView: React.FC<Mtr642MixerViewProps> = ({
  state,
  ppiLeds = [false, false, false, false, false, false],
  mtr642Telemetry,
  recArmedTracks,
  subscribeLiveTelemetry,
  onChangeState,
  onClose,
  embedded = false,
  mixerBaySlot,
}) => {
  const [showRear, setShowRear] = useState(false);
  const [showFxDrawer, setShowFxDrawer] = useState(false);
  const [fxPanelTab, setFxPanelTab] = useState<Mtr642FxPanelTab>('channel-inserts');
  const [fxChannelIdx, setFxChannelIdx] = useState<number>(0);
  const [liveTel, setLiveTel] = useState<Mtr642TelemetryData | undefined>(mtr642Telemetry);

  const openChannelInsertEditor = (channelIdx: number) => {
    setFxChannelIdx(channelIdx);
    setFxPanelTab('channel-inserts');
    setShowFxDrawer(true);
  };

  const openMasterFxEditor = () => {
    setFxPanelTab('master-fx');
    setShowFxDrawer(true);
  };

  useEffect(() => {
    setLiveTel(mtr642Telemetry);
  }, [mtr642Telemetry]);

  useEffect(() => {
    if (!subscribeLiveTelemetry) return;
    let rafId: number | null = null;
    let pending: Mtr642TelemetryData | undefined;
    const unsub = subscribeLiveTelemetry((live) => {
      pending = live.telemetry.mtr642Telemetry;
      if (rafId !== null) return;
      if (typeof requestAnimationFrame !== 'undefined') {
        rafId = requestAnimationFrame(() => {
          rafId = null;
          setLiveTel(pending);
        });
      } else {
        setLiveTel(pending);
      }
    });
    return () => {
      unsub();
      if (rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(rafId);
      }
    };
  }, [subscribeLiveTelemetry]);

  const preampCatalog = useMemo(() => listMtr642CompatiblePreampModules(), []);
  const eqCatalog = useMemo(() => listMtr642CompatibleEqModules(), []);

  const hasCustomPreOrEq = state.channels.some(
    (ch) =>
      (ch.preampModelId ?? MTR_642_MIXER_ID) !== MTR_642_MIXER_ID ||
      (ch.eqModelId ?? MTR_642_MIXER_ID) !== MTR_642_MIXER_ID
  );

  const effectivePpiLeds = liveTel?.ppiPeakLeds ?? ppiLeds;
  const effectiveInputMeters = liveTel?.inputMeters ?? IDLE_INPUT_METERS;
  const effectiveRecMask: readonly [boolean, boolean, boolean, boolean] =
    recArmedTracks ?? liveTel?.recArmedMask ?? [false, false, false, false];
  const effectiveMasterL = liveTel?.masterMeterL ?? IDLE_METER;
  const effectiveMasterR = liveTel?.masterMeterR ?? IDLE_METER;
  const masterInserts = state.masterInserts ?? createDefaultMtr642MasterInserts();
  const masterFxA = state.masterFxA ?? createDefaultMtr642MasterFxBus('fx-a');
  const masterFxB = state.masterFxB ?? createDefaultMtr642MasterFxBus('fx-b');
  const channelFxCount = state.channels.reduce(
    (sum, ch) =>
      sum + (ch.channelInserts ?? []).filter((s) => s.processorType !== 'bypass').length,
    0
  );
  const masterInsertFxCount = masterInserts.filter((s) => s.processorType !== 'bypass').length;
  const masterBusFxCount =
    (masterFxA.processorType !== 'bypass' ? 1 : 0) +
    (masterFxB.processorType !== 'bypass' ? 1 : 0);
  const fxCount =
    (state.virtualFxInserts ?? []).length +
    channelFxCount +
    masterInsertFxCount +
    masterBusFxCount;

  const updateCh = (idx: number, patch: Partial<Mtr642ChannelState>) => {
    const next = structuredClone(state);
    next.channels[idx] = { ...next.channels[idx], ...patch };
    onChangeState(next);
  };

  const handleRestoreFactoryPreEq = () => {
    const next = structuredClone(state);
    for (let i = 0; i < 6; i++) {
      const ch = next.channels[i];
      ch.preampModelId = MTR_642_MIXER_ID as unknown as MachineId;
      ch.eqModelId = MTR_642_MIXER_ID as unknown as MachineId;
      ch.preampBypassed = false;
      ch.eqBypassed = false;
      ch.gainDb = Math.max(0, Math.min(42, ch.gainDb));
      ch.eqLowDb = Math.max(-18, Math.min(18, ch.eqLowDb));
      ch.eqMidDb = Math.max(-18, Math.min(18, ch.eqMidDb));
      ch.eqHighDb = Math.max(-18, Math.min(18, ch.eqHighDb));
      ch.eqLowMidFreqHz = 80;
      ch.eqLowMidGainDb = 0;
      ch.eqMidHighFreqHz = 12000;
      ch.eqMidHighGainDb = 0;
    }
    onChangeState(next);
  };

  if (showRear && !embedded) {
    return (
      <div className="h-full w-full bg-[#171615]" data-testid="mtr-642-mixer-view">
        <Mtr642RearPanel onClose={() => setShowRear(false)} titleSuffix="1984" />
      </div>
    );
  }

  return (
    <div
      className={`flex flex-col w-full bg-[#171615] text-[#e8e5de] select-none ${
        embedded ? 'flex-1 min-h-0 p-0 gap-1 overflow-visible' : 'h-full p-2.5 gap-2 overflow-hidden'
      }`}
      data-testid="mtr-642-mixer-view"
    >
      {/* Top bar (non-faceplate) */}
      {!embedded && (
        <div className="mx-auto w-full max-w-[1260px] flex items-center justify-between border border-[#34322f] bg-[#201f1d] px-3 py-1 gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-display text-xs font-bold tracking-[0.06em] whitespace-nowrap">
              {MTR_642_DISPLAY_NAME}
            </span>
            <span className="font-mono text-[10px] text-[#a39e95] whitespace-nowrap truncate">
              · 6 INPUT → 4 TRACK GROUPS + STEREO MIX · PRE/EQ modulares · 6 TRS traseros: PENDING
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {hasCustomPreOrEq && (
              <button
                type="button"
                data-testid="mtr-restore-factory-pre-eq"
                onClick={handleRestoreFactoryPreEq}
                className="border border-[#5c9e71] bg-[#23432e] px-2 py-0.5 font-mono text-[9.5px] text-[#e6f5ea] cursor-pointer whitespace-nowrap"
              >
                REST. MTR
              </button>
            )}
            {mixerBaySlot}
            <button
              type="button"
              onClick={() => setShowRear(true)}
              className="border border-[#875831] bg-[#3f2c1a] px-2.5 py-0.5 font-mono text-[10px] text-[#f3e3d0] cursor-pointer whitespace-nowrap"
            >
              PANEL TRASERO
            </button>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="border border-[#5c5851] bg-[#2e2c29] px-2.5 py-0.5 font-mono text-[10px] text-[#f0ede6] cursor-pointer whitespace-nowrap"
              >
                VOLVER
              </button>
            )}
          </div>
        </div>
      )}

      {/* Embedded utility strip for FX drawer + factory restore */}
      {embedded && (
        <div className="w-full flex items-center justify-between gap-2 px-2 py-[2px] border border-[#34322f] bg-[#1e1d1b] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-mono text-[8.5px] text-[#d2cdc3] truncate">
              MTR 6-4-2 · PRE/EQ intercambiables · INPUT CH 1–4 + MASTER L/R · 6 TRS: PENDING
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {hasCustomPreOrEq && (
              <button
                type="button"
                data-testid="mtr-restore-factory-pre-eq"
                onClick={handleRestoreFactoryPreEq}
                className="border border-[#5c9e71] bg-[#23432e] px-2 py-[2px] font-mono text-[8.5px] font-bold text-[#e6f5ea] cursor-pointer whitespace-nowrap"
              >
                REST. MTR
              </button>
            )}
            <button
              type="button"
              data-testid="mtr-toggle-virtual-fx-btn"
              onClick={() => setShowFxDrawer((prev) => !prev)}
              className={`border px-2 py-[2px] font-mono text-[8.5px] font-bold cursor-pointer whitespace-nowrap ${
                showFxDrawer || fxCount > 0
                  ? 'border-[#d89d50] bg-[#46361f] text-[#f7e7c8]'
                  : 'border-[#4a4640] bg-[#272522] text-[#d4d0c8]'
              }`}
            >
              FX VIRT. ({fxCount})
            </button>
          </div>
        </div>
      )}

      {/* Expandable Virtual FX Insert drawer in embedded mode */}
      {embedded && showFxDrawer && (
        <div className="w-full shrink-0">
          <Mtr642VirtualFxPanel
            state={state}
            onChangeState={onChangeState}
            compact
            activeTab={fxPanelTab}
            onTabChange={setFxPanelTab}
            selectedChannelIdx={fxChannelIdx}
            onSelectChannel={setFxChannelIdx}
          />
        </div>
      )}

      {/* Main Landscape Workspace */}
      <div
        className={`mx-auto w-full flex-1 min-h-0 flex items-stretch justify-center gap-2 ${
          embedded ? 'max-w-full' : 'max-w-[1260px]'
        }`}
      >
        {/* Left: Compact Rear Panel Bay Silhouette (NO active physical TRS insert jacks!) */}
        {!embedded && (
          <div className="w-[200px] shrink-0 flex flex-col justify-between border border-[#34322f] bg-[#201f1d] p-2 gap-1.5">
            <div className="border-b border-[#34322f] pb-1">
              <div className="font-display text-[11px] font-bold tracking-[0.06em] text-[#e8e4db]">
                PANEL TRASERO
              </div>
              <div className="font-mono text-[8.5px] text-[#9c978f]">
                Referencia de conexiones reales
              </div>
            </div>

            <div className="border border-[#47331f] bg-[#2a2927] p-2 flex flex-col gap-2">
              {REAR_JACK_ROWS.map((row, ri) => (
                <div key={ri} className="grid grid-cols-6 gap-1">
                  {row.map((lbl) => (
                    <div key={lbl} className="flex flex-col items-center gap-[2px]">
                      <PanelJack />
                      <span className="font-mono text-[5.5px] text-[#bdb8ae] leading-none whitespace-nowrap">
                        {lbl}
                      </span>
                    </div>
                  ))}
                </div>
              ))}
            </div>

            <div className="border border-[#3d3934] bg-[#191816] p-2 font-mono text-[8.5px] text-[#b4afa6] flex flex-col gap-1">
              <div className="text-[#d89d50] font-bold">6 INSERTS TRS: PENDING</div>
              <div>No instanciados ni incluidos en el flujo DSP hasta verificación primaria. Los insertos FX virtuales C.A.S.E. son independientes.</div>
            </div>

            <div className="border-t border-[#34322f] pt-1 font-mono text-[8.5px] text-[#9c978f] flex flex-col gap-0.5">
              <span>• Entrada 50 kΩ · Línea -30 dB (CH 1–2)</span>
              <span>• Físico: LED PPI post-EQ (sin VU meters)</span>
              <span>• Virtual C.A.S.E.: 4 LED INPUT + MASTER L/R</span>
            </div>
          </div>
        )}

        {/* Center: Authentic Wooden-Cheek MTR 6-4-2 Console */}
        <div
          className={`flex items-stretch bg-[#1c1b19] ${
            embedded
              ? 'w-full border-2 border-[#22180f]'
              : 'border border-[#231910] shrink-0'
          }`}
        >
          {/* Left Oak/Walnut Wooden Cheek */}
          <div
            className={`${embedded ? 'w-[14px]' : 'w-[20px]'} shrink-0 bg-[#875831] border-r-2 border-[#4f321a]`}
            aria-hidden="true"
          >
            <div className="w-full h-full flex justify-around opacity-25">
              <span className="w-[1px] h-full bg-[#3f2511]" />
              <span className="w-[1px] h-full bg-[#c48d57]" />
              <span className="w-[1px] h-full bg-[#3f2511]" />
            </div>
          </div>

          {/* Dark Matte Steel Faceplate */}
          <div className={`bg-[#272726] flex flex-col flex-1 min-w-0 ${embedded ? 'px-1 pb-0.5 pt-0.5' : 'px-1.5 pb-1.5 pt-1'}`}>
            {/* Top jack barrels row */}
            <div className={`grid grid-cols-7 gap-1 border-b border-[#3a3a38] ${embedded ? 'pb-[2px] mb-[2px]' : 'pb-1 mb-1'}`}>
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div key={n} className="flex justify-center">
                  <span className="w-3.5 h-1.5 bg-[#121211] border border-[#444441]" />
                </div>
              ))}
              <div className="flex justify-center gap-1">
                <span className="w-3.5 h-1.5 bg-[#121211] border border-[#444441]" />
                <span className="w-3.5 h-1.5 bg-[#121211] border border-[#444441]" />
              </div>
            </div>

            {/* 6 Channel Strips + Master Column (2-controls-per-row hardware grid) */}
            <div className="flex flex-1 min-h-0">
              {state.channels.map((ch, i) => {
                const isTapeCh = ch.channelNumber >= 3;
                const knobSz = embedded ? 34 : 40;
                const fxKnobSz = embedded ? 28 : 32;
                const faderH = embedded ? 82 : 128;
                const knobLabelCls = embedded ? 'text-[7.5px] font-bold' : 'text-[8.5px] font-bold';
                const chInserts = ch.channelInserts ?? createDefaultMtr642ChannelInserts();
                const insBadgeClass = (idx: 0 | 1 | 2) => {
                  const slot = chInserts[idx];
                  if (slot.processorType === 'bypass') {
                    return 'border-[#4a4843] bg-[#1a1917] text-[#9c978f] hover:border-[#78746c]';
                  }
                  if (slot.bypassed) {
                    return 'border-[#b08642] bg-[#3d3019] text-[#f5dfb3]';
                  }
                  return 'border-[#5c9e71] bg-[#244d33] text-[#e9f7ed]';
                };
                const insTitle = (idx: 0 | 1 | 2, stageName: string) => {
                  const slot = chInserts[idx];
                  if (slot.processorType === 'bypass') {
                    return `CH ${ch.channelNumber} INSERT ${idx + 1} (${stageName}): vacío — clic para cargar`;
                  }
                  const desc = getProcessorDescriptor(slot.processorType);
                  return `CH ${ch.channelNumber} INSERT ${idx + 1} (${stageName}): ${desc?.name ?? slot.processorType}${slot.bypassed ? ' [BYP]' : ' [ON]'}`;
                };
                const activePreId = ch.preampModelId ?? MTR_642_MIXER_ID;
                const preEval = evaluateMtr642PreampCompatibility(activePreId);
                const preMaxGain = preEval.config ? preEval.config.trimRangeDb.value : 42;
                const activeEqId = ch.eqModelId ?? MTR_642_MIXER_ID;
                const eqEval = evaluateMtr642EqCompatibility(activeEqId);
                const isFactoryEq = eqEval.isFactoryOriginal || !eqEval.config;
                const foreignEqCfg = eqEval.config;
                const foreignEqLimit = foreignEqCfg?.gainRangeDb.value ?? 18;
                const foreignEqIsSingleTone = foreignEqCfg?.topology === 'single-band-high-shelf';
                const foreignEqIsParametric = foreignEqCfg?.topology === 'two-band-parametric';

                const insert23Stack = (
                  <div className="w-full flex flex-col justify-center gap-[3px]">
                    <button
                      type="button"
                      data-testid={`mtr-ch-${ch.channelNumber}-insert-2-btn`}
                      onClick={() => openChannelInsertEditor(i)}
                      title={insTitle(1, 'POST EQ 1')}
                      className={`w-full border font-mono font-bold leading-none cursor-pointer truncate ${
                        embedded ? 'py-[4px] text-[7px]' : 'py-[5px] text-[7.5px]'
                      } ${insBadgeClass(1)}`}
                    >
                      INS 2
                    </button>
                    <button
                      type="button"
                      data-testid={`mtr-ch-${ch.channelNumber}-insert-3-btn`}
                      onClick={() => openChannelInsertEditor(i)}
                      title={insTitle(2, 'POST EQ 2')}
                      className={`w-full border font-mono font-bold leading-none cursor-pointer truncate ${
                        embedded ? 'py-[4px] text-[7px]' : 'py-[5px] text-[7.5px]'
                      } ${insBadgeClass(2)}`}
                    >
                      INS 3
                    </button>
                  </div>
                );

                return (
                  <div
                    key={ch.channelNumber}
                    data-testid={`mtr-ch-${ch.channelNumber}`}
                    className={`flex flex-col items-center justify-between border-r border-[#d9d6ce]/65 ${
                      embedded
                        ? 'flex-1 min-w-[78px] px-0.5 gap-[2px] py-[2px]'
                        : 'w-[100px] px-1.5 gap-1.5 py-1.5'
                    }`}
                  >
                    {/* 1. Source push button + CH 1–4 INPUT LED meter */}
                    <div className={`w-full flex flex-col items-center ${embedded ? 'gap-[1px]' : 'gap-1'}`}>
                      <div className="flex items-center justify-between w-full px-0.5">
                        <span className={`font-sans font-bold leading-tight text-[#ebe8e0] ${embedded ? 'text-[9.5px]' : 'text-[10px]'}`}>
                          {isTapeCh ? `Tape ${ch.channelNumber - 2}` : 'Line'}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateCh(i, {
                              inputSource: isTapeCh
                                ? ch.inputSource === 'tape-return'
                                  ? 'mic'
                                  : 'tape-return'
                                : ch.inputSource === 'line'
                                ? 'mic'
                                : 'line',
                            })
                          }
                          className="w-5 h-5 rounded-full border border-[#141414] cursor-pointer shrink-0"
                          style={{
                            backgroundColor: ch.inputSource !== 'mic' ? '#d0cec8' : '#73726e',
                          }}
                          title={
                            isTapeCh
                              ? `CH ${ch.channelNumber}: ${ch.inputSource === 'tape-return' ? `TAPE ${ch.channelNumber - 2}` : 'MIC'}`
                              : `CH ${ch.channelNumber}: ${ch.inputSource === 'line' ? 'LINE -30dB' : 'MIC 50k'}`
                          }
                        />
                      </div>

                      {/* 4 mono INPUT LED meters (CH 1–4, REC-gated) */}
                      <div className="w-full min-h-[16px] flex items-center">
                        {ch.channelNumber <= 4 && (
                          <CompactMonoInputLedMeter
                            channelNumber={ch.channelNumber as 1 | 2 | 3 | 4}
                            meter={effectiveInputMeters[ch.channelNumber - 1]}
                            recArmed={effectiveRecMask[ch.channelNumber - 1]}
                          />
                        )}
                      </div>
                    </div>

                    {/* 2. PRE module selector + 2-up: RED GAIN | INS 1 · PRE + Pre/Post or T.Cue */}
                    <div className={`w-full flex flex-col items-center ${embedded ? 'gap-[2px]' : 'gap-1'}`}>
                      <select
                        aria-label={`Preamplificador MTR canal ${ch.channelNumber}`}
                        data-testid={`mtr-ch-${ch.channelNumber}-preamp-select`}
                        value={preEval.modelId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          const nextEval = evaluateMtr642PreampCompatibility(nextId);
                          const nextMax = nextEval.config ? nextEval.config.trimRangeDb.value : 42;
                          updateCh(i, {
                            preampModelId: nextEval.modelId,
                            gainDb: Math.max(0, Math.min(nextMax, ch.gainDb)),
                          });
                        }}
                        title={`Módulo PRE CH ${ch.channelNumber}: ${preEval.shortName}`}
                        className={`w-full border border-[#4a4843] bg-[#171614] px-0.5 font-mono font-bold text-[#edeae2] cursor-pointer leading-tight ${
                          embedded ? 'py-[1px] text-[7px]' : 'px-1 py-0.5 text-[8px]'
                        }`}
                      >
                        {preampCatalog.map((mod) => (
                          <option key={mod.modelId} value={mod.modelId}>
                            PRE: {mod.shortName}
                          </option>
                        ))}
                      </select>

                      <div className="w-full grid grid-cols-2 items-center gap-[3px]">
                        <div className="flex justify-center">
                          <AriaRotaryKnob
                            label="GAIN"
                            labelClassName={knobLabelCls}
                            labelPosition="bottom"
                            value={Math.min(preMaxGain, ch.gainDb)}
                            min={0}
                            max={preMaxGain}
                            defaultValue={isTapeCh ? 0 : Math.min(preMaxGain, 30)}
                            step={1}
                            size={knobSz}
                            capColor="red"
                            title={`CH ${ch.channelNumber} GAIN (${preEval.shortName}): ${Math.round(ch.gainDb)} dB`}
                            onChange={(gainDb) => updateCh(i, { gainDb })}
                          />
                        </div>
                        <div className="flex flex-col items-center justify-center gap-[3px] min-w-0">
                          <button
                            type="button"
                            data-testid={`mtr-ch-${ch.channelNumber}-insert-1-btn`}
                            onClick={() => openChannelInsertEditor(i)}
                            title={insTitle(0, 'PRE EQ')}
                            className={`w-full border font-mono font-bold leading-none cursor-pointer truncate ${
                              embedded ? 'py-[3.5px] text-[6.5px]' : 'py-1 text-[7px]'
                            } ${insBadgeClass(0)}`}
                          >
                            INS 1
                          </button>
                          <div className="flex items-center justify-center gap-1 w-full">
                            <button
                              type="button"
                              onClick={() =>
                                isTapeCh
                                  ? updateCh(i, { tapeCueEnabled: !ch.tapeCueEnabled })
                                  : updateCh(i, {
                                      aux1PrePost: ch.aux1PrePost === 'pre' ? 'post' : 'pre',
                                    })
                              }
                              className={`${embedded ? 'w-[18px] h-[18px] 2xl:w-5 2xl:h-5' : 'w-5 h-5'} rounded-full border border-[#141414] cursor-pointer shrink-0`}
                              style={{
                                backgroundColor: isTapeCh
                                  ? ch.tapeCueEnabled
                                    ? '#d0cec8'
                                    : '#666560'
                                  : ch.aux1PrePost === 'pre'
                                  ? '#d0cec8'
                                  : '#666560',
                              }}
                              title={isTapeCh ? 'TAPE CUE (on/off)' : 'AUX 1 PRE / POST'}
                            />
                            <span className="font-sans text-[7px] font-bold text-[#ebe8e0] leading-none whitespace-nowrap">
                              {isTapeCh ? 'Cue' : ch.aux1PrePost === 'pre' ? 'Pre' : 'Pst'}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* 3. EQ module selector + 2-up EQ knobs paired with INS 2 / INS 3 */}
                    <div className={`w-full flex flex-col items-center ${embedded ? 'gap-[2px]' : 'gap-1'}`}>
                      <select
                        aria-label={`Ecualizador MTR canal ${ch.channelNumber}`}
                        data-testid={`mtr-ch-${ch.channelNumber}-eq-select`}
                        value={eqEval.modelId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          const nextEval = evaluateMtr642EqCompatibility(nextId);
                          if (nextEval.isFactoryOriginal || !nextEval.config) {
                            updateCh(i, { eqModelId: MTR_642_MIXER_ID as unknown as MachineId });
                          } else {
                            const cfg = nextEval.config;
                            const lim = cfg.gainRangeDb.value;
                            updateCh(i, {
                              eqModelId: nextEval.modelId,
                              eqLowMidGainDb: Math.max(-lim, Math.min(lim, ch.eqLowMidGainDb ?? ch.eqLowDb)),
                              eqMidHighGainDb: Math.max(-lim, Math.min(lim, ch.eqMidHighGainDb ?? ch.eqHighDb)),
                              eqLowMidFreqHz: cfg.lowShelfCornerHz?.value ?? Math.max(cfg.lowMidMinHz.value, Math.min(cfg.lowMidMaxHz.value, ch.eqLowMidFreqHz ?? 250)),
                              eqMidHighFreqHz: cfg.highPeakCenterHz?.value ?? cfg.highShelfCornerHz?.value ?? Math.max(cfg.midHighMinHz.value, Math.min(cfg.midHighMaxHz.value, ch.eqMidHighFreqHz ?? 3000)),
                            });
                          }
                        }}
                        title={`Módulo EQ CH ${ch.channelNumber}: ${eqEval.shortName}`}
                        className={`w-full border border-[#4a4843] bg-[#171614] px-0.5 font-mono font-bold text-[#edeae2] cursor-pointer leading-tight ${
                          embedded ? 'py-[1px] text-[7px]' : 'px-1 py-0.5 text-[8px]'
                        }`}
                      >
                        {eqCatalog.map((mod) => (
                          <option key={mod.modelId} value={mod.modelId}>
                            EQ: {mod.shortName}
                          </option>
                        ))}
                      </select>

                      {isFactoryEq ? (
                        <div className="w-full flex flex-col gap-[2px]">
                          <div className="w-full grid grid-cols-2 items-center gap-[3px]">
                            <div className="flex justify-center">
                              <AriaRotaryKnob
                                label="HI"
                                labelClassName={knobLabelCls}
                                labelPosition="bottom"
                                value={ch.eqHighDb}
                                min={-18}
                                max={18}
                                defaultValue={0}
                                step={0.5}
                                size={knobSz}
                                capColor="black"
                                centerTick
                                title={`HI 12 kHz: ${ch.eqHighDb.toFixed(1)} dB`}
                                onChange={(eqHighDb) => updateCh(i, { eqHighDb })}
                              />
                            </div>
                            <div className="flex justify-center">
                              <AriaRotaryKnob
                                label="MID"
                                labelClassName={knobLabelCls}
                                labelPosition="bottom"
                                value={ch.eqMidDb}
                                min={-18}
                                max={18}
                                defaultValue={0}
                                step={0.5}
                                size={knobSz}
                                capColor="black"
                                centerTick
                                title={`MID 2 kHz: ${ch.eqMidDb.toFixed(1)} dB`}
                                onChange={(eqMidDb) => updateCh(i, { eqMidDb })}
                              />
                            </div>
                          </div>
                          <div className="w-full grid grid-cols-2 items-center gap-[3px]">
                            <div className="flex justify-center">
                              <AriaRotaryKnob
                                label="LO"
                                labelClassName={knobLabelCls}
                                labelPosition="bottom"
                                value={ch.eqLowDb}
                                min={-18}
                                max={18}
                                defaultValue={0}
                                step={0.5}
                                size={knobSz}
                                capColor="black"
                                centerTick
                                title={`LO 80 Hz: ${ch.eqLowDb.toFixed(1)} dB`}
                                onChange={(eqLowDb) => updateCh(i, { eqLowDb })}
                              />
                            </div>
                            {insert23Stack}
                          </div>
                        </div>
                      ) : foreignEqIsSingleTone ? (
                        <div className="w-full grid grid-cols-2 items-center gap-[3px]">
                          <div className="flex justify-center">
                            <AriaRotaryKnob
                              label="TONE"
                              labelClassName={knobLabelCls}
                              labelPosition="bottom"
                              value={ch.eqMidHighGainDb ?? ch.eqHighDb}
                              min={-foreignEqLimit}
                              max={foreignEqLimit}
                              defaultValue={0}
                              step={0.5}
                              size={knobSz}
                              capColor="black"
                              centerTick
                              title={`${eqEval.shortName} TONE: ${(ch.eqMidHighGainDb ?? ch.eqHighDb).toFixed(1)} dB`}
                              onChange={(eqMidHighGainDb) => updateCh(i, { eqMidHighGainDb })}
                            />
                          </div>
                          {insert23Stack}
                        </div>
                      ) : (
                        <div className="w-full flex flex-col gap-[2px]">
                          <div className="w-full grid grid-cols-2 items-center gap-[3px]">
                            <div className="flex justify-center">
                              <AriaRotaryKnob
                                label="HI"
                                labelClassName={knobLabelCls}
                                labelPosition="bottom"
                                value={ch.eqMidHighGainDb ?? ch.eqHighDb}
                                min={-foreignEqLimit}
                                max={foreignEqLimit}
                                defaultValue={0}
                                step={0.5}
                                size={knobSz}
                                capColor="black"
                                centerTick
                                title={`${eqEval.shortName} HI: ${(ch.eqMidHighGainDb ?? ch.eqHighDb).toFixed(1)} dB`}
                                onChange={(eqMidHighGainDb) => updateCh(i, { eqMidHighGainDb })}
                              />
                            </div>
                            <div className="flex justify-center">
                              <AriaRotaryKnob
                                label="LO"
                                labelClassName={knobLabelCls}
                                labelPosition="bottom"
                                value={ch.eqLowMidGainDb ?? ch.eqLowDb}
                                min={-foreignEqLimit}
                                max={foreignEqLimit}
                                defaultValue={0}
                                step={0.5}
                                size={knobSz}
                                capColor="black"
                                centerTick
                                title={`${eqEval.shortName} LO: ${(ch.eqLowMidGainDb ?? ch.eqLowDb).toFixed(1)} dB`}
                                onChange={(eqLowMidGainDb) => updateCh(i, { eqLowMidGainDb })}
                              />
                            </div>
                          </div>
                          <div className="w-full grid grid-cols-2 items-center gap-[3px]">
                            <div className="flex justify-center">
                              {foreignEqIsParametric && foreignEqCfg ? (
                                <AriaRotaryKnob
                                  label="MID Hz"
                                  labelClassName={knobLabelCls}
                                  labelPosition="bottom"
                                  value={ch.eqMidHighFreqHz ?? foreignEqCfg.midHighMinHz.value}
                                  min={foreignEqCfg.midHighMinHz.value}
                                  max={foreignEqCfg.midHighMaxHz.value}
                                  defaultValue={3000}
                                  step={50}
                                  size={knobSz}
                                  capColor="silver"
                                  title={`HI Freq: ${Math.round(ch.eqMidHighFreqHz ?? 3000)} Hz`}
                                  onChange={(eqMidHighFreqHz) => updateCh(i, { eqMidHighFreqHz })}
                                />
                              ) : (
                                <span className="text-[7px] font-mono text-[#7c7870]">2-BAND</span>
                              )}
                            </div>
                            {insert23Stack}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 4. 2-up: GREEN AUX 1 | BLUE AUX 2 */}
                    <div className="w-full grid grid-cols-2 items-center gap-[3px]">
                      <div className="flex justify-center">
                        <AriaRotaryKnob
                          label="AUX 1"
                          labelClassName={knobLabelCls}
                          labelPosition="bottom"
                          value={ch.aux1Send}
                          min={0}
                          max={1}
                          defaultValue={0}
                          size={knobSz}
                          capColor="green"
                          title={
                            isTapeCh
                              ? `TAPE CUE / AUX 1: ${Math.round(ch.aux1Send * 100)}%`
                              : `AUX 1 (${ch.aux1PrePost.toUpperCase()}): ${Math.round(ch.aux1Send * 100)}%`
                          }
                          onChange={(aux1Send) => updateCh(i, { aux1Send })}
                        />
                      </div>
                      <div className="flex justify-center">
                        <AriaRotaryKnob
                          label="AUX 2"
                          labelClassName={knobLabelCls}
                          labelPosition="bottom"
                          value={ch.aux2Send}
                          min={0}
                          max={1}
                          defaultValue={0}
                          size={knobSz}
                          capColor="blue"
                          title={`AUX 2 (POST): ${Math.round(ch.aux2Send * 100)}%`}
                          onChange={(aux2Send) => updateCh(i, { aux2Send })}
                        />
                      </div>
                    </div>

                    {/* 5. 2-up: Independent parallel FX SEND A & FX SEND B → MASTER FX A / B */}
                    <div
                      className="w-full grid grid-cols-2 items-center gap-[3px]"
                      data-testid={`mtr-ch-${ch.channelNumber}-fx-sends`}
                    >
                      <div className="flex justify-center">
                        <AriaRotaryKnob
                          label="FX A"
                          labelClassName={embedded ? 'text-[7px] font-bold text-[#9bd3aa]' : 'text-[8px] font-bold text-[#9bd3aa]'}
                          labelPosition="bottom"
                          value={ch.fxSendA ?? 0}
                          min={0}
                          max={1}
                          defaultValue={0}
                          size={fxKnobSz}
                          capColor="green"
                          title={`CH ${ch.channelNumber} FX SEND A → MASTER FX A: ${Math.round((ch.fxSendA ?? 0) * 100)}%`}
                          onChange={(fxSendA) => updateCh(i, { fxSendA })}
                        />
                      </div>
                      <div className="flex justify-center">
                        <AriaRotaryKnob
                          label="FX B"
                          labelClassName={embedded ? 'text-[7px] font-bold text-[#8fc0eb]' : 'text-[8px] font-bold text-[#8fc0eb]'}
                          labelPosition="bottom"
                          value={ch.fxSendB ?? 0}
                          min={0}
                          max={1}
                          defaultValue={0}
                          size={fxKnobSz}
                          capColor="blue"
                          title={`CH ${ch.channelNumber} FX SEND B → MASTER FX B: ${Math.round((ch.fxSendB ?? 0) * 100)}%`}
                          onChange={(fxSendB) => updateCh(i, { fxSendB })}
                        />
                      </div>
                    </div>

                    {/* 6. 2-up: BLACK MONITOR PAN (CH 3–6) | WHITE PAN */}
                    <div className="w-full grid grid-cols-2 items-center gap-[3px]">
                      <div className="flex justify-center items-center" style={{ minHeight: knobSz }}>
                        {isTapeCh ? (
                          <AriaRotaryKnob
                            label="MON"
                            labelClassName={knobLabelCls}
                            labelPosition="bottom"
                            value={ch.monitorPan}
                            min={-1}
                            max={1}
                            defaultValue={0}
                            step={0.05}
                            size={knobSz}
                            capColor="black"
                            centerTick
                            title={`MONITOR PAN: ${ch.monitorPan.toFixed(2)}`}
                            onChange={(monitorPan) => updateCh(i, { monitorPan })}
                          />
                        ) : (
                          <span className="font-mono text-[6.5px] font-bold text-[#7c7870] border border-[#3a3936] px-1 py-0.5 leading-none">
                            EXT
                          </span>
                        )}
                      </div>
                      <div className="flex justify-center">
                        <AriaRotaryKnob
                          label="PAN"
                          labelClassName={knobLabelCls}
                          labelPosition="bottom"
                          value={ch.pan}
                          min={-1}
                          max={1}
                          defaultValue={0}
                          step={0.05}
                          size={knobSz}
                          capColor="white"
                          centerTick
                          title={`PAN: ${ch.pan.toFixed(2)}`}
                          onChange={(pan) => updateCh(i, { pan })}
                        />
                      </div>
                    </div>

                    {/* 7. CH # + PPI Red Peak LED + Routing Push Buttons 1-2 / 3-4 (16px) / ST */}
                    <div className="w-full flex items-center justify-between gap-0.5 px-0.5">
                      <div className="flex flex-col items-center gap-[2px] shrink-0">
                        <span className={`font-mono font-bold text-[#f0ede6] leading-none ${embedded ? 'text-[11px]' : 'text-xs'}`}>
                          {ch.channelNumber}
                        </span>
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-[#141414]"
                          style={{
                            backgroundColor: effectivePpiLeds[i] ? '#e33d2d' : '#451d19',
                          }}
                          title="PPI Peak LED (post-EQ)"
                        />
                      </div>

                      <div className="flex flex-col gap-[2px]">
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => updateCh(i, { assignGroup12: !ch.assignGroup12 })}
                            className="w-3.5 h-3.5 2xl:w-4 2xl:h-4 rounded-full border border-[#141414] cursor-pointer shrink-0"
                            style={{
                              backgroundColor: ch.assignGroup12 ? '#d4b06a' : '#6f6e6a',
                            }}
                            title="Asignar a grupos 1-2"
                          />
                          <span className="font-mono text-[6.5px] 2xl:text-[7.5px] font-bold text-[#e6e3dc] leading-none">1-2</span>
                        </div>
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => updateCh(i, { assignGroup34: !ch.assignGroup34 })}
                            className="w-3.5 h-3.5 2xl:w-4 2xl:h-4 rounded-full border border-[#141414] cursor-pointer shrink-0"
                            style={{
                              backgroundColor: ch.assignGroup34 ? '#d4b06a' : '#6f6e6a',
                            }}
                            title="Asignar a grupos 3-4"
                          />
                          <span className="font-mono text-[6.5px] 2xl:text-[7.5px] font-bold text-[#e6e3dc] leading-none">3-4</span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => updateCh(i, { assignStereoMix: !ch.assignStereoMix })}
                        className={`px-1 2xl:px-1.5 py-2 border font-mono text-[7px] 2xl:text-[7.5px] font-bold cursor-pointer leading-none shrink-0 ${
                          ch.assignStereoMix
                            ? 'border-[#5c9e71] bg-[#2a5438] text-white'
                            : 'border-[#4a4946] bg-[#1e1e1d] text-[#9b9890]'
                        }`}
                        title="Asignar a bus estéreo (conveniencia UX; OTT mayo 1985 describe salida simultánea)"
                      >
                        ST
                      </button>
                    </div>

                    {/* 8. Vertical 105mm-style white ladder fader */}
                    <MtrLadderFader
                      label={`FADER CH ${ch.channelNumber}`}
                      value={ch.fader}
                      heightPx={faderH}
                      wide
                      valueClassName="text-[8.5px] font-bold"
                      onChange={(fader) => updateCh(i, { fader })}
                    />
                  </div>
                );
              })}

              {/* Master Section Column (2-up large knobs) */}
              <div
                className={`flex flex-col items-center justify-between shrink-0 ${
                  embedded ? 'w-[138px] 2xl:w-[152px] px-1.5 gap-[3px] py-1' : 'w-[148px] px-2 gap-1.5 py-1.5'
                }`}
              >
                {/* MTR vintage outlined logo + power LED */}
                <div className="flex flex-col items-center gap-0.5">
                  <div className={`border-2 border-[#e8e5de] font-display font-bold tracking-[0.14em] text-[#f0ede6] leading-none ${embedded ? 'px-3 py-0.5 text-sm' : 'px-3 py-1 text-base'}`}>
                    MTR
                  </div>
                  <div className="font-mono text-[6.5px] font-bold tracking-[0.12em] text-[#d0cdc5]">
                    SIX · FOUR · TWO
                  </div>
                  <button
                    type="button"
                    onClick={() => onChangeState({ ...state, powerOn: !state.powerOn })}
                    className="w-3.5 h-3.5 rounded-full border border-[#141414] cursor-pointer"
                    style={{ backgroundColor: state.powerOn ? '#d9392b' : '#451d19' }}
                    title={state.powerOn ? 'Power ON' : 'Power OFF'}
                  />
                </div>

                {/* 2-up: Red PHONES | Blue AUX 2 RETURN */}
                <div className="w-full grid grid-cols-2 items-center gap-1">
                  <div className="flex justify-center">
                    <AriaRotaryKnob
                      label="PHONES"
                      labelPosition="bottom"
                      labelClassName={embedded ? 'text-[7.5px] font-bold' : 'text-[8.5px] font-bold'}
                      value={state.phonesLevel}
                      min={0}
                      max={1}
                      defaultValue={0.75}
                      size={embedded ? 44 : 48}
                      capColor="red"
                      title={`PHONES: ${Math.round(state.phonesLevel * 100)}%`}
                      onChange={(phonesLevel) => onChangeState({ ...state, phonesLevel })}
                    />
                  </div>
                  <div className="flex justify-center">
                    <AriaRotaryKnob
                      label="AUX2 RET"
                      labelPosition="bottom"
                      labelClassName={embedded ? 'text-[7.5px] font-bold' : 'text-[8.5px] font-bold'}
                      value={state.aux2Return.level}
                      min={0}
                      max={1}
                      defaultValue={0.75}
                      size={embedded ? 44 : 48}
                      capColor="blue"
                      title={`AUX 2 RETURN: ${Math.round(state.aux2Return.level * 100)}%`}
                      onChange={(level) =>
                        onChangeState({ ...state, aux2Return: { ...state.aux2Return, level } })
                      }
                    />
                  </div>
                </div>

                {/* 2-up: White AUX 2 PAN | MIX / PLAYBACK switch */}
                <div className="w-full grid grid-cols-2 items-center gap-1">
                  <div className="flex justify-center">
                    <AriaRotaryKnob
                      label="AUX2 PAN"
                      labelPosition="bottom"
                      labelClassName={embedded ? 'text-[7.5px] font-bold' : 'text-[8.5px] font-bold'}
                      value={state.aux2Return.pan}
                      min={-1}
                      max={1}
                      defaultValue={0}
                      step={0.05}
                      size={embedded ? 44 : 48}
                      capColor="white"
                      centerTick
                      title={`AUX 2 RETURN PAN: ${state.aux2Return.pan.toFixed(2)}`}
                      onChange={(pan) =>
                        onChangeState({ ...state, aux2Return: { ...state.aux2Return, pan } })
                      }
                    />
                  </div>
                  <div className="flex flex-col items-center justify-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        onChangeState({
                          ...state,
                          monitorPlayback2Track: !state.monitorPlayback2Track,
                        })
                      }
                      className="w-[22px] h-[22px] rounded-full border border-[#141414] cursor-pointer"
                      style={{
                        backgroundColor: state.monitorPlayback2Track ? '#6ea5d8' : '#d0cec8',
                      }}
                      title="Switch MIX / PLAYBACK (2 TRACK IN)"
                    />
                    <span className="font-sans text-[8px] font-bold text-[#ebe8e0] leading-none">
                      {state.monitorPlayback2Track ? 'PLAYBK' : 'MIX'}
                    </span>
                  </div>
                </div>

                {/* AUX 2 RETURN routing buttons */}
                <div className="w-full flex flex-col items-center gap-1">
                  <div className="flex items-center justify-around w-full">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          onChangeState({
                            ...state,
                            aux2Return: {
                              ...state.aux2Return,
                              assignGroup12: !state.aux2Return.assignGroup12,
                            },
                          })
                        }
                        className="w-4 h-4 rounded-full border border-[#141414] cursor-pointer"
                        style={{ backgroundColor: state.aux2Return.assignGroup12 ? '#d4b06a' : '#6f6e6a' }}
                        title="AUX 2 RET → Grupos 1-2"
                      />
                      <span className="font-mono text-[8px] font-bold text-[#e6e3dc]">1-2</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          onChangeState({
                            ...state,
                            aux2Return: {
                              ...state.aux2Return,
                              assignGroup34: !state.aux2Return.assignGroup34,
                            },
                          })
                        }
                        className="w-4 h-4 rounded-full border border-[#141414] cursor-pointer"
                        style={{ backgroundColor: state.aux2Return.assignGroup34 ? '#d4b06a' : '#6f6e6a' }}
                        title="AUX 2 RET → Grupos 3-4"
                      />
                      <span className="font-mono text-[8px] font-bold text-[#e6e3dc]">3-4</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeState({
                        ...state,
                        aux2Return: {
                          ...state.aux2Return,
                          assignStereoMix: !state.aux2Return.assignStereoMix,
                        },
                      })
                    }
                    className={`w-full py-1 border font-mono text-[8.5px] font-bold cursor-pointer leading-none ${
                      state.aux2Return.assignStereoMix
                        ? 'border-[#5c9e71] bg-[#2a5438] text-white'
                        : 'border-[#4a4946] bg-[#1e1e1d] text-[#9b9890]'
                    }`}
                  >
                    RET→ST
                  </button>
                </div>

                {/* Master Inserts 1/2 + FX Return A/B stereo quick access */}
                <div className="w-full grid grid-cols-2 gap-[3px]">
                  <button
                    type="button"
                    data-testid="mtr-master-insert-1-btn"
                    onClick={openMasterFxEditor}
                    title={`MASTER INSERT 1 (estéreo post-fader): ${masterInserts[0].processorType === 'bypass' ? 'vacío' : masterInserts[0].processorType}${masterInserts[0].bypassed ? ' (BYP)' : ''}`}
                    className={`border py-[2.5px] font-mono text-[7px] font-bold cursor-pointer leading-none truncate ${
                      masterInserts[0].processorType === 'bypass'
                        ? 'border-[#4a4843] bg-[#1a1917] text-[#9c978f]'
                        : masterInserts[0].bypassed
                        ? 'border-[#b08642] bg-[#3d3019] text-[#f5dfb3]'
                        : 'border-[#d89d50] bg-[#46361f] text-[#f7e7c8]'
                    }`}
                  >
                    M.INS 1
                  </button>
                  <button
                    type="button"
                    data-testid="mtr-master-insert-2-btn"
                    onClick={openMasterFxEditor}
                    title={`MASTER INSERT 2 (estéreo post-fader): ${masterInserts[1].processorType === 'bypass' ? 'vacío' : masterInserts[1].processorType}${masterInserts[1].bypassed ? ' (BYP)' : ''}`}
                    className={`border py-[2.5px] font-mono text-[7px] font-bold cursor-pointer leading-none truncate ${
                      masterInserts[1].processorType === 'bypass'
                        ? 'border-[#4a4843] bg-[#1a1917] text-[#9c978f]'
                        : masterInserts[1].bypassed
                        ? 'border-[#b08642] bg-[#3d3019] text-[#f5dfb3]'
                        : 'border-[#d89d50] bg-[#46361f] text-[#f7e7c8]'
                    }`}
                  >
                    M.INS 2
                  </button>
                  <button
                    type="button"
                    data-testid="mtr-master-fx-a-btn"
                    onClick={openMasterFxEditor}
                    title={`FX RETURN A ESTÉREO (← FX SEND A): ${masterFxA.processorType === 'bypass' ? 'vacío' : masterFxA.processorType} · Retorno ${masterFxA.returnMuted ? 'MUTE' : `${Math.round(masterFxA.returnLevel * 100)}%`}`}
                    className={`border py-[2.5px] font-mono text-[7px] font-bold cursor-pointer leading-none truncate ${
                      masterFxA.returnMuted
                        ? 'border-[#b84c3f] bg-[#4a201b] text-[#f7d0cb]'
                        : masterFxA.processorType === 'bypass'
                        ? 'border-[#4a4843] bg-[#1a1917] text-[#9c978f]'
                        : masterFxA.bypassed
                        ? 'border-[#b08642] bg-[#3d3019] text-[#f5dfb3]'
                        : 'border-[#5c9e71] bg-[#244d33] text-[#e9f7ed]'
                    }`}
                  >
                    {masterFxA.returnMuted ? 'FX A MUT' : `FX A ${Math.round(masterFxA.returnLevel * 100)}%`}
                  </button>
                  <button
                    type="button"
                    data-testid="mtr-master-fx-b-btn"
                    onClick={openMasterFxEditor}
                    title={`FX RETURN B ESTÉREO (← FX SEND B): ${masterFxB.processorType === 'bypass' ? 'vacío' : masterFxB.processorType} · Retorno ${masterFxB.returnMuted ? 'MUTE' : `${Math.round(masterFxB.returnLevel * 100)}%`}`}
                    className={`border py-[2.5px] font-mono text-[7px] font-bold cursor-pointer leading-none truncate ${
                      masterFxB.returnMuted
                        ? 'border-[#b84c3f] bg-[#4a201b] text-[#f7d0cb]'
                        : masterFxB.processorType === 'bypass'
                        ? 'border-[#4a4843] bg-[#1a1917] text-[#9c978f]'
                        : masterFxB.bypassed
                        ? 'border-[#b08642] bg-[#3d3019] text-[#f5dfb3]'
                        : 'border-[#5a94c4] bg-[#1d3345] text-[#e0f0fc]'
                    }`}
                  >
                    {masterFxB.returnMuted ? 'FX B MUT' : `FX B ${Math.round(masterFxB.returnLevel * 100)}%`}
                  </button>
                </div>

                {/* Stereo MASTER LED meter (two independent columns L / R) */}
                <CompactStereoMasterLedMeter
                  leftMeter={effectiveMasterL}
                  rightMeter={effectiveMasterR}
                />

                {/* Dual Stereo Master Fader (L / R) */}
                <div className="flex flex-col items-center gap-[1px]">
                  <div className="flex gap-5 font-mono text-[8px] font-bold text-[#e6e3dc] leading-none">
                    <span>L</span>
                    <span>R</span>
                  </div>
                  <MtrLadderFader
                    label="STEREO MASTER L/R"
                    value={state.stereoMasterFader}
                    dualCap
                    wide
                    valueClassName="text-[8.5px] font-bold"
                    heightPx={embedded ? 82 : 128}
                    onChange={(stereoMasterFader) =>
                      onChangeState({ ...state, stereoMasterFader })
                    }
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Right Oak/Walnut Wooden Cheek */}
          <div
            className={`${embedded ? 'w-[14px]' : 'w-[20px]'} shrink-0 bg-[#875831] border-l-2 border-[#4f321a]`}
            aria-hidden="true"
          >
            <div className="w-full h-full flex justify-around opacity-25">
              <span className="w-[1px] h-full bg-[#3f2511]" />
              <span className="w-[1px] h-full bg-[#c48d57]" />
              <span className="w-[1px] h-full bg-[#3f2511]" />
            </div>
          </div>
        </div>

        {/* Right: Auxiliary, Group Masters & Virtual FX Inserts (standalone / full view) */}
        {!embedded && (
          <div className="w-[228px] shrink-0 flex flex-col justify-between border border-[#34322f] bg-[#201f1d] p-2 gap-2 overflow-y-auto">
            <div className="flex flex-col gap-1.5">
              <div className="border-b border-[#34322f] pb-1 font-display text-xs font-bold tracking-[0.06em] text-[#e8e4db]">
                GRUPOS (TAPE LINE OUT)
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {([0, 1, 2, 3] as const).map((g) => (
                  <div key={g} className="flex flex-col items-center border border-[#302e2a] bg-[#191816] py-2 gap-1">
                    <AriaRotaryKnob
                      label={`GRP ${g + 1}`}
                      labelClassName="text-[9.5px] font-bold"
                      value={state.groupFaders[g]}
                      min={0}
                      max={1}
                      defaultValue={0.75}
                      size={52}
                      capColor="silver"
                      title={`TAPE LINE OUT ${g + 1}: ${Math.round(state.groupFaders[g] * 100)}%`}
                      onChange={(val) => {
                        const next = structuredClone(state);
                        next.groupFaders[g] = val;
                        onChangeState(next);
                      }}
                    />
                    <span className="font-mono text-[9.5px] font-bold text-[#e8e5de] tabular-nums leading-none">
                      {Math.round(state.groupFaders[g] * 100)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5 border-t border-[#34322f] pt-1.5">
              <div className="font-display text-xs font-bold tracking-[0.06em] text-[#e8e4db]">
                AUX &amp; MONITOR
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <div className="flex flex-col items-center border border-[#302e2a] bg-[#191816] py-2 gap-1">
                  <AriaRotaryKnob
                    label="AUX 1 OUT"
                    labelClassName="text-[9px] font-bold"
                    value={state.aux1MasterLevel}
                    min={0}
                    max={1}
                    defaultValue={0.75}
                    size={48}
                    capColor="green"
                    onChange={(aux1MasterLevel) => onChangeState({ ...state, aux1MasterLevel })}
                  />
                  <span className="font-mono text-[9px] font-bold text-[#e8e5de] tabular-nums leading-none">
                    {Math.round(state.aux1MasterLevel * 100)}%
                  </span>
                </div>
                <div className="flex flex-col items-center border border-[#302e2a] bg-[#191816] py-2 gap-1">
                  <AriaRotaryKnob
                    label="AUX 2 SND"
                    labelClassName="text-[9px] font-bold"
                    value={state.aux2SendMasterLevel}
                    min={0}
                    max={1}
                    defaultValue={0.75}
                    size={48}
                    capColor="blue"
                    onChange={(aux2SendMasterLevel) =>
                      onChangeState({ ...state, aux2SendMasterLevel })
                    }
                  />
                  <span className="font-mono text-[9px] font-bold text-[#e8e5de] tabular-nums leading-none">
                    {Math.round(state.aux2SendMasterLevel * 100)}%
                  </span>
                </div>
                <div className="flex flex-col items-center border border-[#302e2a] bg-[#191816] py-2 gap-1">
                  <AriaRotaryKnob
                    label="MONITOR"
                    labelClassName="text-[9px] font-bold"
                    value={state.monitorLevel}
                    min={0}
                    max={1}
                    defaultValue={0.75}
                    size={48}
                    capColor="white"
                    onChange={(monitorLevel) => onChangeState({ ...state, monitorLevel })}
                  />
                  <span className="font-mono text-[9px] font-bold text-[#e8e5de] tabular-nums leading-none">
                    {Math.round(state.monitorLevel * 100)}%
                  </span>
                </div>
                <div className="flex flex-col items-center border border-[#302e2a] bg-[#191816] py-2 gap-1">
                  <AriaRotaryKnob
                    label="HP AUX 1"
                    labelClassName="text-[9px] font-bold"
                    value={state.phonesAux1Level}
                    min={0}
                    max={1}
                    defaultValue={0.75}
                    size={48}
                    capColor="red"
                    onChange={(phonesAux1Level) => onChangeState({ ...state, phonesAux1Level })}
                  />
                  <span className="font-mono text-[9px] font-bold text-[#e8e5de] tabular-nums leading-none">
                    {Math.round(state.phonesAux1Level * 100)}%
                  </span>
                </div>
              </div>
            </div>

            <Mtr642VirtualFxPanel
              state={state}
              onChangeState={onChangeState}
              compact
              activeTab={fxPanelTab}
              onTabChange={setFxPanelTab}
              selectedChannelIdx={fxChannelIdx}
              onSelectChannel={setFxChannelIdx}
            />
          </div>
        )}
      </div>
    </div>
  );
};
