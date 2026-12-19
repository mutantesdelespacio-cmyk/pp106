import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_REEL_TAPE_PARAMS,
  REEL_TAPE_FORMULATIONS,
  REEL_TAPE_MACHINES,
} from '../../dsp/effects/ReelTapeMachinesProcessor';
import { AmpexAtr102Panel } from './AmpexAtr102Panel';
import {
  copyStageMeterTelemetry,
  createIdleStageMeterTelemetry,
  StageMeterTelemetry,
  stageMeterTelemetryEqual,
} from '../../dsp/metering/ChannelMeter';
import type { EngineLiveTelemetry } from '../../engine/AudioEngine';
import {
  REEL_TAPE_MAX_GROUPS,
  REEL_TAPE_PROCESSOR_TYPE,
} from '../../routing/ReelTapeGroupManager';
import type { ReelTapeSignalModeContract } from '../../routing/ReelTapeSignalMode';
import {
  ProcessorRackSlotConfig,
  SignalChannelFormat,
} from '../../routing/UniversalRoutingTypes';
import {
  parseBasicNumericInput,
  parsePercentToUnit,
} from '../controls/InlineNumericValue';
import { LinearFader } from '../controls/LinearFader';
import { RotaryKnob } from '../controls/RotaryKnob';
import { FxLedIndicator } from '../effects/FxHardwareControls';
import {
  buildFxFaderVisualStyle,
  buildFxKnobVisualStyle,
  getFxVisualIdentity,
} from '../effects/fxVisualRegistry';
import { VuMeter } from '../meters/VuMeter';

export interface ReelTapeMachinesEditorProps {
  slot: ProcessorRackSlotConfig;
  routeKind: 'insert' | 'parallel-fx';
  allProcessorSlots?: readonly ProcessorRackSlotConfig[];
  signalModeContract?: ReelTapeSignalModeContract;
  initialMeter?: StageMeterTelemetry;
  subscribeLiveTelemetry?: (cb: (live: EngineLiveTelemetry) => void) => () => void;
  onInspectSlot?: (slotId: string | null) => void;
  onUpdateSlotParams: (
    slotId: string,
    params: Record<string, number>,
    bypassed?: boolean
  ) => void;
  onUpdateSlotSignalMode?: (slotId: string, signalMode: SignalChannelFormat) => void;
  onAutomationTouch?: (target: string, touched: boolean) => void;
}

function getNumParam(slot: ProcessorRackSlotConfig, key: keyof typeof DEFAULT_REEL_TAPE_PARAMS): number {
  const v = slot.params[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : (DEFAULT_REEL_TAPE_PARAMS[key] ?? 0);
}

function formatDbSigned(val: number, decimals = 1): string {
  const fixed = val.toFixed(decimals);
  return val > 0 ? `+${fixed} dB` : `${fixed} dB`;
}

const REEL_TAPE_METER_THROTTLE_MS = 42;

const ReelTapeLiveVuMeter: React.FC<{
  initialMeter?: StageMeterTelemetry;
  subscribeLiveTelemetry?: (cb: (live: EngineLiveTelemetry) => void) => () => void;
  stageTag: string;
}> = React.memo(({ initialMeter, subscribeLiveTelemetry, stageTag }) => {
  const [vuMeter, setVuMeter] = useState<StageMeterTelemetry>(() =>
    initialMeter ? { ...initialMeter } : createIdleStageMeterTelemetry()
  );
  const lastCommitAtRef = useRef<number>(0);
  const pendingCommitRef = useRef<boolean>(false);

  useEffect(() => {
    if (pendingCommitRef.current) {
      pendingCommitRef.current = false;
      lastCommitAtRef.current =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
  }, [vuMeter]);

  useEffect(() => {
    if (!subscribeLiveTelemetry) return;
    return subscribeLiveTelemetry((live) => {
      const incoming = live.telemetry.reelTapeMeter;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const isCritical = incoming.clip;
      if (
        !pendingCommitRef.current &&
        !isCritical &&
        lastCommitAtRef.current !== 0 &&
        now - lastCommitAtRef.current < REEL_TAPE_METER_THROTTLE_MS
      ) {
        return;
      }
      setVuMeter((prev) => {
        if (stageMeterTelemetryEqual(prev, incoming)) return prev;
        pendingCommitRef.current = true;
        const next = createIdleStageMeterTelemetry();
        copyStageMeterTelemetry(next, incoming);
        return next;
      });
    });
  }, [subscribeLiveTelemetry]);

  return (
    <VuMeter
      label="FLUCT. VU"
      stageTag={stageTag}
      level={vuMeter.vu}
      peakLevel={vuMeter.peak}
      peak={vuMeter.clip}
      showNumericReadout
    />
  );
});
ReelTapeLiveVuMeter.displayName = 'ReelTapeLiveVuMeter';

export const ReelTapeMachinesEditor: React.FC<ReelTapeMachinesEditorProps> = React.memo(({
  slot,
  routeKind,
  allProcessorSlots,
  signalModeContract,
  initialMeter,
  subscribeLiveTelemetry,
  onInspectSlot,
  onUpdateSlotParams,
  onUpdateSlotSignalMode,
  onAutomationTouch,
}) => {
  const identity = getFxVisualIdentity(REEL_TAPE_PROCESSOR_TYPE);
  const { chassis } = identity;

  useEffect(() => {
    onInspectSlot?.(slot.id);
    return () => {
      onInspectSlot?.(null);
    };
  }, [onInspectSlot, slot.id]);

  const touch = (key: string, touched: boolean) => {
    onAutomationTouch?.(`fx:${slot.id}:${key}`, touched);
  };

  const rawMachineParam = Math.round(getNumParam(slot, 'machine'));
  const fullMachineIdx: 0 | 1 | 2 = rawMachineParam >= 2 ? 2 : rawMachineParam >= 1 ? 1 : 0;
  const machineIdx: 0 | 1 = fullMachineIdx === 1 ? 1 : 0;
  const rawTapeIdx = Math.round(getNumParam(slot, 'tapeType'));
  const tapeIdx: 0 | 1 | 2 = rawTapeIdx >= 2 ? 2 : rawTapeIdx >= 1 ? 1 : 0;
  const speedIdx = getNumParam(slot, 'speed') >= 0.5 ? 1 : 0;
  const biasIdx = Math.max(0, Math.min(2, Math.round(getNumParam(slot, 'bias'))));
  const calTypeIdx = getNumParam(slot, 'calibrationType') >= 0.5 ? 1 : 0;
  const ballisticsIdx = Math.max(0, Math.min(2, Math.round(getNumParam(slot, 'vuBallistics'))));
  const groupId = Math.max(
    0,
    Math.min(REEL_TAPE_MAX_GROUPS, Math.round(getNumParam(slot, 'groupId')))
  );

  const inputGainDb = getNumParam(slot, 'inputGainDb');
  const outputGainDb = getNumParam(slot, 'outputGainDb');
  const ioLink = getNumParam(slot, 'ioLink') >= 0.5;
  const calibrationDb = getNumParam(slot, 'calibrationDb');
  const bassAlignmentDb = getNumParam(slot, 'bassAlignmentDb');
  const wowFlutterPct = getNumParam(slot, 'wowFlutterPct');
  const noiseReductionDb = getNumParam(slot, 'noiseReductionDb');
  const hissAutomute = getNumParam(slot, 'hissAutomute') >= 0.5;
  const mixVal = Math.max(
    0,
    Math.min(1, slot.params.mix ?? (routeKind === 'parallel-fx' ? 1 : DEFAULT_REEL_TAPE_PARAMS.mix))
  );

  const machineSpec = REEL_TAPE_MACHINES[machineIdx];
  const formulationSpec = REEL_TAPE_FORMULATIONS[tapeIdx];
  const wetPct = Math.round(mixVal * 100);
  const dryPct = Math.max(0, 100 - wetPct);

  const groupMemberCounts = useMemo(() => {
    const counts = new Map<number, number>();
    if (!allProcessorSlots) return counts;
    for (let i = 0; i < allProcessorSlots.length; i++) {
      const s = allProcessorSlots[i];
      if (s.processorType !== REEL_TAPE_PROCESSOR_TYPE) continue;
      const g = Math.max(
        0,
        Math.min(REEL_TAPE_MAX_GROUPS, Math.round(s.params.groupId ?? 0))
      );
      if (g >= 1 && g <= REEL_TAPE_MAX_GROUPS) {
        counts.set(g, (counts.get(g) ?? 0) + 1);
      }
    }
    return counts;
  }, [allProcessorSlots]);

  const segBtnStyle = (active: boolean): React.CSSProperties => ({
    backgroundColor: active ? chassis.accent : chassis.wellBg,
    color: active ? chassis.accentInk : chassis.ink,
    borderColor: active ? chassis.borderColor : chassis.borderMuted,
  });

  const segBtnClass =
    'case-fx-pushbtn px-2 py-1 rounded-[3px] border text-[9.5px] font-mono font-bold cursor-pointer whitespace-nowrap flex items-center justify-center gap-1';

  const ballisticsTag = ballisticsIdx === 0 ? 'FAST' : ballisticsIdx === 2 ? 'SLOW' : 'MID';
  const faderStyle = buildFxFaderVisualStyle(identity);

  return (
    <div className="flex flex-col gap-2.5" data-testid="reel-tape-machines-editor">
      {fullMachineIdx === 2 ? (
        <>
          {/* Compact 3-Machine Switcher Bar when AMPEX ATR-102 is active */}
          <div
            style={{ backgroundColor: '#22201d', borderColor: '#4f4940' }}
            className="rounded-[4px] border p-1.5 flex flex-wrap items-center justify-between gap-2"
          >
            <span
              style={{ color: '#aba192' }}
              className="text-[8.5px] font-display font-bold tracking-wider uppercase pl-1"
            >
              CASE Reel Tape Machines (3 motores independientes)
            </span>
            <div className="grid grid-cols-3 gap-1">
              <button
                type="button"
                data-testid="reel-tape-machine-a827"
                aria-pressed={false}
                onClick={() => onUpdateSlotParams(slot.id, { machine: 0 })}
                style={segBtnStyle(false)}
                className={segBtnClass}
              >
                A827 2&quot; 16T
              </button>
              <button
                type="button"
                data-testid="reel-tape-machine-a80rc"
                aria-pressed={false}
                onClick={() => onUpdateSlotParams(slot.id, { machine: 1 })}
                style={segBtnStyle(false)}
                className={segBtnClass}
              >
                A80 RC ½&quot; 2T
              </button>
              <button
                type="button"
                data-testid="reel-tape-machine-atr102"
                aria-pressed={true}
                onClick={() => onUpdateSlotParams(slot.id, { machine: 2 })}
                style={{
                  backgroundColor: '#e5a33b',
                  color: '#1b1407',
                  borderColor: '#e5a33b',
                }}
                className={segBtnClass}
              >
                ATR-102 ¼&quot; 2T
              </button>
            </div>
          </div>
          <AmpexAtr102Panel
            slot={slot}
            routeKind={routeKind}
            signalModeContract={signalModeContract}
            initialMeter={initialMeter}
            subscribeLiveTelemetry={subscribeLiveTelemetry}
            onUpdateSlotParams={onUpdateSlotParams}
            onUpdateSlotSignalMode={onUpdateSlotSignalMode}
            onAutomationTouch={onAutomationTouch}
          />
        </>
      ) : (
        <>
      {/* Top Transport Identity & Live Studer VU Header */}
      <div
        style={{ backgroundColor: chassis.panelBg, borderColor: chassis.borderMuted }}
        className="case-fx-panel rounded-[4px] border p-2.5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3"
      >
        <div className="flex flex-col gap-2 min-w-0 flex-1">
          {/* Active Machine Identity Banner */}
          <div
            style={{ backgroundColor: chassis.wellBg, borderColor: chassis.borderColor }}
            className="case-fx-well rounded-[4px] border px-2.5 py-1.5 flex flex-col gap-0.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span
                style={{ color: chassis.accent }}
                className="text-[10px] font-display font-bold tracking-wider uppercase"
                data-testid="reel-tape-machine-badge"
              >
                {machineSpec.role.toUpperCase()} · {machineSpec.name}
              </span>
              <span
                style={{ color: chassis.accent2 }}
                className="text-[9.5px] font-mono font-bold"
                data-testid="reel-tape-formulation-badge"
              >
                {formulationSpec.id} · {formulationSpec.operatingClass}
              </span>
            </div>
            <div
              style={{ color: chassis.inkMuted }}
              className="text-[9.5px] font-mono truncate"
            >
              {machineSpec.formatLabel} · {speedIdx === 0 ? '15 ips' : '30 ips'} · {calTypeIdx === 0 ? 'NAB' : 'CCIR'} · {formulationSpec.coercivityOe} Oe / {formulationSpec.oxideThicknessUm} µm
            </div>
            {signalModeContract && (
              <div
                className="flex flex-wrap items-center justify-between gap-1.5 pt-1 mt-0.5 border-t"
                style={{ borderColor: chassis.borderMuted }}
              >
                <span
                  style={{ color: chassis.inkMuted }}
                  className="text-[8.5px] font-display font-bold tracking-wider uppercase"
                >
                  SIGNAL MODE
                </span>
                {signalModeContract.selectable ? (
                  <div
                    className="grid grid-cols-2 gap-1"
                    role="group"
                    aria-label="SIGNAL MODE"
                    data-testid="reel-tape-signal-mode-selector"
                  >
                    <button
                      type="button"
                      data-testid="reel-tape-signal-mode-stereo"
                      aria-pressed={signalModeContract.effectiveMode === 'stereo'}
                      onClick={() => onUpdateSlotSignalMode?.(slot.id, 'stereo')}
                      style={segBtnStyle(signalModeContract.effectiveMode === 'stereo')}
                      className={`${segBtnClass} !px-2 !py-0.5 text-[8.5px]`}
                      title="Procesamiento estéreo independiente (predeterminado en envíos FX e insert del máster)"
                    >
                      STEREO
                    </button>
                    <button
                      type="button"
                      data-testid="reel-tape-signal-mode-mono"
                      aria-pressed={signalModeContract.effectiveMode === 'mono'}
                      onClick={() => onUpdateSlotSignalMode?.(slot.id, 'mono')}
                      style={segBtnStyle(signalModeContract.effectiveMode === 'mono')}
                      className={`${segBtnClass} !px-2 !py-0.5 text-[8.5px]`}
                      title="Suma mono previa 0.5×(L+R) (−6 dB) sobre una única instancia DSP"
                    >
                      MONO
                    </button>
                  </div>
                ) : (
                  <span
                    data-testid="reel-tape-signal-mode-badge"
                    style={{
                      backgroundColor: chassis.panelBg,
                      color: chassis.accent,
                      borderColor: chassis.borderMuted,
                    }}
                    className="px-2 py-[1px] rounded-[2px] border text-[8.5px] font-mono font-bold tracking-wider uppercase"
                    title="Los inserts de canal individual operan exclusivamente en MONO"
                  >
                    {signalModeContract.effectiveMode === 'mono' ? 'MONO' : 'STEREO'}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Machine / Formulation / Speed / EQ Selectors */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <span
                style={{ color: chassis.inkMuted }}
                className="text-[8.5px] font-display font-bold tracking-wider uppercase"
              >
                Máquina Open-Reel
              </span>
              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  data-testid="reel-tape-machine-a827"
                  aria-pressed={machineIdx === 0}
                  onClick={() => onUpdateSlotParams(slot.id, { machine: 0 })}
                  style={segBtnStyle(machineIdx === 0)}
                  className={`${segBtnClass} !px-1 text-[8.5px]`}
                  title="Studer A827 · Multitrack 2 pulgadas / 16 pistas"
                >
                  A827 2&quot; 16T
                </button>
                <button
                  type="button"
                  data-testid="reel-tape-machine-a80rc"
                  aria-pressed={machineIdx === 1}
                  onClick={() => onUpdateSlotParams(slot.id, { machine: 1 })}
                  style={segBtnStyle(machineIdx === 1)}
                  className={`${segBtnClass} !px-1 text-[8.5px]`}
                  title="Studer A80 RC-2-1/2 pulgadas · Mastering 2 pistas"
                >
                  A80 RC ½&quot; 2T
                </button>
                <button
                  type="button"
                  data-testid="reel-tape-machine-atr102"
                  aria-pressed={false}
                  onClick={() => onUpdateSlotParams(slot.id, { machine: 2 })}
                  style={segBtnStyle(false)}
                  className={`${segBtnClass} !px-1 text-[8.5px]`}
                  title="AMPEX ATR-102 (1977) · Mastering ¼ pulgada / 2 pistas estéreo"
                >
                  ATR-102 ¼&quot;
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <span
                style={{ color: chassis.inkMuted }}
                className="text-[8.5px] font-display font-bold tracking-wider uppercase"
              >
                Formulación Cinta
              </span>
              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  data-testid="reel-tape-formulation-fg456"
                  aria-pressed={tapeIdx === 0}
                  onClick={() => onUpdateSlotParams(slot.id, { tapeType: 0 })}
                  style={segBtnStyle(tapeIdx === 0)}
                  className={`${segBtnClass} !px-1 text-[8.5px]`}
                  title="FG456 (ref. Ampex/Quantegy 456 Grand Master)"
                >
                  FG456 (+6)
                </button>
                <button
                  type="button"
                  data-testid="reel-tape-formulation-fg9"
                  aria-pressed={tapeIdx === 1}
                  onClick={() => onUpdateSlotParams(slot.id, { tapeType: 1 })}
                  style={segBtnStyle(tapeIdx === 1)}
                  className={`${segBtnClass} !px-1 text-[8.5px]`}
                  title="FG9 (ref. Quantegy GP9 alto headroom)"
                >
                  FG9 (+9)
                </button>
                <button
                  type="button"
                  data-testid="reel-tape-formulation-sm468"
                  aria-pressed={tapeIdx === 2}
                  onClick={() => onUpdateSlotParams(slot.id, { tapeType: 2 })}
                  style={segBtnStyle(tapeIdx === 2)}
                  className={`${segBtnClass} !px-1 text-[8.5px]`}
                  title="SM468 (ref. RTM / EMTEC Studio Master 468 · RLIEC 320 nWb/m)"
                >
                  SM468
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <span
                style={{ color: chassis.inkMuted }}
                className="text-[8.5px] font-display font-bold tracking-wider uppercase"
              >
                Velocidad &amp; Curva EQ
              </span>
              <div className="grid grid-cols-4 gap-1">
                <button
                  type="button"
                  data-testid="reel-tape-speed-15"
                  aria-pressed={speedIdx === 0}
                  onClick={() => onUpdateSlotParams(slot.id, { speed: 0 })}
                  style={segBtnStyle(speedIdx === 0)}
                  className={`${segBtnClass} !px-1`}
                >
                  15 ips
                </button>
                <button
                  type="button"
                  data-testid="reel-tape-speed-30"
                  aria-pressed={speedIdx === 1}
                  onClick={() => onUpdateSlotParams(slot.id, { speed: 1 })}
                  style={segBtnStyle(speedIdx === 1)}
                  className={`${segBtnClass} !px-1`}
                >
                  30 ips
                </button>
                <button
                  type="button"
                  data-testid="reel-tape-caltype-nab"
                  aria-pressed={calTypeIdx === 0}
                  onClick={() => onUpdateSlotParams(slot.id, { calibrationType: 0 })}
                  style={segBtnStyle(calTypeIdx === 0)}
                  className={`${segBtnClass} !px-1`}
                >
                  NAB
                </button>
                <button
                  type="button"
                  data-testid="reel-tape-caltype-ccir"
                  aria-pressed={calTypeIdx === 1}
                  onClick={() => onUpdateSlotParams(slot.id, { calibrationType: 1 })}
                  style={segBtnStyle(calTypeIdx === 1)}
                  className={`${segBtnClass} !px-1`}
                >
                  CCIR
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <span
                style={{ color: chassis.inkMuted }}
                className="text-[8.5px] font-display font-bold tracking-wider uppercase"
              >
                Bias Electromagnético
              </span>
              <div className="grid grid-cols-3 gap-1">
                {(['LOW', 'NORMAL', 'HIGH'] as const).map((lbl, idx) => (
                  <button
                    key={lbl}
                    type="button"
                    data-testid={`reel-tape-bias-${idx}`}
                    aria-pressed={biasIdx === idx}
                    onClick={() => onUpdateSlotParams(slot.id, { bias: idx })}
                    style={segBtnStyle(biasIdx === idx)}
                    className={`${segBtnClass} !px-1`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Visual Analog VU Meter + Ballistics */}
        <div
          style={{ backgroundColor: '#171a1f', borderColor: chassis.borderColor }}
          className="case-fx-well rounded-[4px] border p-2 flex flex-col items-center gap-1.5 shrink-0"
        >
          <ReelTapeLiveVuMeter
            initialMeter={initialMeter}
            subscribeLiveTelemetry={subscribeLiveTelemetry}
            stageTag={ballisticsTag}
          />
          <div className="grid grid-cols-3 gap-1 w-full">
            {(['FAST', 'MID', 'SLOW'] as const).map((lbl, idx) => (
              <button
                key={lbl}
                type="button"
                data-testid={`reel-tape-ballistics-${idx}`}
                aria-pressed={ballisticsIdx === idx}
                onClick={() => onUpdateSlotParams(slot.id, { vuBallistics: idx })}
                style={segBtnStyle(ballisticsIdx === idx)}
                className={`${segBtnClass} !px-1 !py-0.5 text-[8.5px]`}
                title={`Balística visual VU ${lbl} (no altera el audio)`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Gain Staging Knobs + I/O Link + Dry/Wet Fader */}
      <div
        style={{ backgroundColor: chassis.panelBg, borderColor: chassis.borderMuted }}
        className="case-fx-panel rounded-[4px] border p-2.5 flex flex-col gap-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            style={{ color: chassis.inkMuted }}
            className="text-[9px] font-display font-bold tracking-wider uppercase"
          >
            Calibración de Nivel &amp; Mezcla
          </span>
          <button
            type="button"
            data-testid="reel-tape-iolink-btn"
            aria-pressed={ioLink}
            onClick={() => onUpdateSlotParams(slot.id, { ioLink: ioLink ? 0 : 1 })}
            style={{
              backgroundColor: ioLink ? chassis.accent2 : chassis.wellBg,
              color: ioLink ? '#0d1f15' : chassis.ink,
              borderColor: ioLink ? chassis.accent2 : chassis.borderMuted,
            }}
            className="case-fx-pushbtn px-2 py-0.5 rounded-[3px] border text-[9.5px] font-mono font-bold cursor-pointer flex items-center gap-1.5"
            title="Enlaza Input y Output inversamente para compensar sonoridad"
          >
            <FxLedIndicator
              on={ioLink}
              onColor="#0d1f15"
              glowColor="rgba(110, 196, 146, 0.7)"
              offColor="#1d2f25"
              size="xs"
            />
            <span>{ioLink ? 'I/O LINK: ON' : 'I/O LINK: OFF'}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-center justify-items-center">
          <RotaryKnob
            label="Input Gain"
            ariaLabel="Input Gain dB"
            dataTestId="reel-tape-input-slider"
            valueTestId="reel-tape-input-value"
            value={inputGainDb}
            min={-24}
            max={24}
            step={0.25}
            defaultValue={DEFAULT_REEL_TAPE_PARAMS.inputGainDb}
            centerDetent
            size="md"
            valueDisplayMode="always"
            formatValue={(v) => formatDbSigned(v)}
            formatEditValue={(v) => Number(v.toFixed(2)).toString()}
            parseValue={parseBasicNumericInput}
            visualStyle={buildFxKnobVisualStyle(identity, 'inputGainDb')}
            onChange={(nextVal) => onUpdateSlotParams(slot.id, { inputGainDb: nextVal })}
            onTouchChange={(t) => touch('inputGainDb', t)}
          />

          <RotaryKnob
            label="Output Gain"
            ariaLabel="Output Gain dB"
            dataTestId="reel-tape-output-slider"
            valueTestId="reel-tape-output-value"
            value={outputGainDb}
            min={-24}
            max={24}
            step={0.25}
            defaultValue={DEFAULT_REEL_TAPE_PARAMS.outputGainDb}
            centerDetent
            size="md"
            valueDisplayMode="always"
            formatValue={(v) => formatDbSigned(v)}
            formatEditValue={(v) => Number(v.toFixed(2)).toString()}
            parseValue={parseBasicNumericInput}
            visualStyle={buildFxKnobVisualStyle(identity, 'outputGainDb')}
            onChange={(nextVal) => onUpdateSlotParams(slot.id, { outputGainDb: nextVal })}
            onTouchChange={(t) => touch('outputGainDb', t)}
          />

          <RotaryKnob
            label="Calibración"
            ariaLabel="Calibración 0 VU dB"
            dataTestId="reel-tape-calibration-slider"
            valueTestId="reel-tape-calibration-value"
            value={calibrationDb}
            min={-24}
            max={-12}
            step={0.5}
            defaultValue={DEFAULT_REEL_TAPE_PARAMS.calibrationDb}
            size="sm"
            valueDisplayMode="always"
            formatValue={(v) => `${v.toFixed(1)} dB`}
            formatEditValue={(v) => Number(v.toFixed(1)).toString()}
            parseValue={parseBasicNumericInput}
            visualStyle={buildFxKnobVisualStyle(identity, 'calibrationDb')}
            onChange={(nextVal) => onUpdateSlotParams(slot.id, { calibrationDb: nextVal })}
            onTouchChange={(t) => touch('calibrationDb', t)}
          />

          <RotaryKnob
            label="Bass Align"
            ariaLabel="Bass Alignment dB"
            dataTestId="reel-tape-bass-slider"
            valueTestId="reel-tape-bass-value"
            value={bassAlignmentDb}
            min={-6}
            max={6}
            step={0.25}
            defaultValue={DEFAULT_REEL_TAPE_PARAMS.bassAlignmentDb}
            centerDetent
            size="sm"
            valueDisplayMode="always"
            formatValue={(v) => formatDbSigned(v, 2)}
            formatEditValue={(v) => Number(v.toFixed(2)).toString()}
            parseValue={parseBasicNumericInput}
            visualStyle={buildFxKnobVisualStyle(identity, 'bassAlignmentDb')}
            onChange={(nextVal) => onUpdateSlotParams(slot.id, { bassAlignmentDb: nextVal })}
            onTouchChange={(t) => touch('bassAlignmentDb', t)}
          />

          <RotaryKnob
            label="Wow & Flutter"
            ariaLabel="Wow & Flutter porcentaje"
            dataTestId="reel-tape-wow-slider"
            valueTestId="reel-tape-wow-value"
            value={wowFlutterPct}
            min={0}
            max={100}
            step={1}
            defaultValue={DEFAULT_REEL_TAPE_PARAMS.wowFlutterPct}
            size="sm"
            valueDisplayMode="always"
            formatValue={(v) => `${Math.round(v)}%`}
            formatEditValue={(v) => String(Math.round(v))}
            parseValue={parseBasicNumericInput}
            visualStyle={buildFxKnobVisualStyle(identity, 'wowFlutterPct')}
            onChange={(nextVal) => onUpdateSlotParams(slot.id, { wowFlutterPct: nextVal })}
            onTouchChange={(t) => touch('wowFlutterPct', t)}
          />

          <RotaryKnob
            label="Noise Red."
            ariaLabel="Noise Reduction dB"
            dataTestId="reel-tape-nr-slider"
            valueTestId="reel-tape-nr-value"
            value={noiseReductionDb}
            min={-80}
            max={0}
            step={1}
            defaultValue={DEFAULT_REEL_TAPE_PARAMS.noiseReductionDb}
            size="sm"
            valueDisplayMode="always"
            formatValue={(v) => (v <= -79.5 ? 'SILENCIADO' : `${Math.round(v)} dB`)}
            formatEditValue={(v) => String(Math.round(v))}
            parseValue={parseBasicNumericInput}
            visualStyle={buildFxKnobVisualStyle(identity, 'noiseReductionDb')}
            onChange={(nextVal) => onUpdateSlotParams(slot.id, { noiseReductionDb: nextVal })}
            onTouchChange={(t) => touch('noiseReductionDb', t)}
          />
        </div>

        {/* Bottom Mix Fader + Hiss Automute */}
        <div
          style={{ borderColor: chassis.borderMuted }}
          className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2 border-t"
        >
          <div className="flex-1 min-w-0">
            <LinearFader
              label="Mezcla WET / DRY"
              ariaLabel="CASE Reel Tape Machines WET/DRY"
              dataTestId="fx-editor-wetdry-slider"
              valueTestId="fx-editor-wetdry-value"
              value={mixVal}
              min={0}
              max={1}
              step={0.02}
              defaultValue={routeKind === 'parallel-fx' ? 1 : DEFAULT_REEL_TAPE_PARAMS.mix}
              orientation="horizontal"
              valueDisplayMode="header"
              formatValue={() =>
                routeKind === 'insert' ? `${wetPct}% · ${dryPct}%` : `WET ${wetPct}%`
              }
              formatEditValue={(v) => String(Math.round(v * 100))}
              parseValue={parsePercentToUnit}
              visualStyle={faderStyle}
              onChange={(nextMix) => onUpdateSlotParams(slot.id, { mix: nextMix })}
              onTouchChange={(t) => touch('mix', t)}
            />
          </div>

          <button
            type="button"
            data-testid="reel-tape-automute-btn"
            aria-pressed={hissAutomute}
            onClick={() =>
              onUpdateSlotParams(slot.id, { hissAutomute: hissAutomute ? 0 : 1 })
            }
            style={{
              backgroundColor: hissAutomute ? chassis.accent2 : chassis.wellBg,
              color: hissAutomute ? '#0d1f15' : chassis.ink,
              borderColor: hissAutomute ? chassis.accent2 : chassis.borderMuted,
            }}
            className="case-fx-pushbtn px-2.5 py-1.5 rounded-[3px] border text-[9.5px] font-mono font-bold cursor-pointer shrink-0 flex items-center gap-1.5"
            title="Atenúa suavemente el soplido de cinta solo durante silencios (independiente por instancia)"
          >
            <FxLedIndicator
              on={hissAutomute}
              onColor="#0d1f15"
              glowColor="rgba(110, 196, 146, 0.7)"
              offColor="#1d2f25"
              size="xs"
            />
            <span>{hissAutomute ? 'HISS AUTOMUTE: ON' : 'HISS AUTOMUTE: OFF'}</span>
          </button>
        </div>
      </div>

      {/* VTM-Style 8-Group Linking Bar */}
      <div
        style={{ backgroundColor: chassis.panelBg, borderColor: chassis.borderMuted }}
        className="case-fx-panel rounded-[4px] border p-2.5 flex flex-col gap-1.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            style={{ color: chassis.inkMuted }}
            className="text-[9px] font-display font-bold tracking-wider uppercase"
          >
            Grupos de Enlace (VTM 1–8)
          </span>
          <span style={{ color: chassis.inkMuted }} className="text-[9px] font-mono">
            {groupId === 0
              ? 'Instancia independiente'
              : `Enlazada al Grupo ${groupId} (Mix, Bypass, Automute y VU son locales)`}
          </span>
        </div>
        <div className="grid grid-cols-9 gap-1">
          <button
            type="button"
            data-testid="reel-tape-group-0"
            aria-pressed={groupId === 0}
            onClick={() => onUpdateSlotParams(slot.id, { groupId: 0 })}
            style={segBtnStyle(groupId === 0)}
            className={`${segBtnClass} !px-1`}
          >
            Indep.
          </button>
          {[1, 2, 3, 4, 5, 6, 7, 8].map((g) => {
            const count = groupMemberCounts.get(g) ?? 0;
            const active = groupId === g;
            return (
              <button
                key={g}
                type="button"
                data-testid={`reel-tape-group-${g}`}
                aria-pressed={active}
                onClick={() => onUpdateSlotParams(slot.id, { groupId: g })}
                style={segBtnStyle(active)}
                className={`${segBtnClass} !px-1 gap-0.5`}
                title={
                  count > 0
                    ? `Grupo ${g} (${count} ${count === 1 ? 'instancia' : 'instancias'})`
                    : `Grupo ${g} (vacío)`
                }
              >
                <span>G{g}</span>
                {count > 0 && !active && (
                  <span style={{ color: chassis.accent }} className="text-[8px] font-bold">
                    ·{count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
        </>
      )}
    </div>
  );
});
