import React, { useEffect, useRef, useState } from 'react';
import {
  AMPEX_ATR102_CANONICAL_NAME,
  AMPEX_ATR102_CATEGORY,
  ATR102_CALIBRATION_LEVELS,
  ATR102_EQ_STANDARDS,
  ATR102_FORMULATIONS,
  ATR102_SPEED_PAIRS,
  AmpexAtr102Params,
  DEFAULT_ATR102_PARAMS,
  resolveAtr102EqStandard,
  resolveAtr102SpeedIps,
} from '../../dsp/effects/AmpexAtr102Spec';
import {
  copyStageMeterTelemetry,
  createIdleStageMeterTelemetry,
  StageMeterTelemetry,
  stageMeterTelemetryEqual,
} from '../../dsp/metering/ChannelMeter';
import type { EngineLiveTelemetry } from '../../engine/AudioEngine';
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
import { VuMeter } from '../meters/VuMeter';

export interface AmpexAtr102PanelProps {
  slot: ProcessorRackSlotConfig;
  routeKind: 'insert' | 'parallel-fx';
  signalModeContract?: ReelTapeSignalModeContract;
  initialMeter?: StageMeterTelemetry;
  subscribeLiveTelemetry?: (cb: (live: EngineLiveTelemetry) => void) => () => void;
  onUpdateSlotParams: (
    slotId: string,
    params: Record<string, number>,
    bypassed?: boolean
  ) => void;
  onUpdateSlotSignalMode?: (slotId: string, signalMode: SignalChannelFormat) => void;
  onAutomationTouch?: (target: string, touched: boolean) => void;
}

function getAtrNum<K extends keyof AmpexAtr102Params>(
  slot: ProcessorRackSlotConfig,
  key: K
): number {
  const v = slot.params[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : DEFAULT_ATR102_PARAMS[key];
}

function formatDbSigned(val: number, decimals = 1): string {
  const fixed = val.toFixed(decimals);
  return val > 0 ? `+${fixed} dB` : `${fixed} dB`;
}

const AMPEX_THEME = {
  bezelBg: '#2e2b27',
  panelBg: '#22201d',
  wellBg: '#161412',
  border: '#4f4940',
  borderMuted: '#3b3730',
  ink: '#efe9dc',
  inkMuted: '#aba192',
  accentAmber: '#e5a33b',
  accentAmberInk: '#1b1407',
  recRed: '#d9483b',
  reproGreen: '#4dbf8a',
  syncBlue: '#64a8e8',
  thruGrey: '#9a958d',
  knobBg: '#262320',
  knobCap: '#332f2a',
  knobPtr: '#f2eadc',
};

const Atr102LiveVuMeter: React.FC<{
  initialMeter?: StageMeterTelemetry;
  subscribeLiveTelemetry?: (cb: (live: EngineLiveTelemetry) => void) => () => void;
  activePathLabel: string;
}> = React.memo(({ initialMeter, subscribeLiveTelemetry, activePathLabel }) => {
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
      if (
        !pendingCommitRef.current &&
        !incoming.clip &&
        lastCommitAtRef.current !== 0 &&
        now - lastCommitAtRef.current < 42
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
      label="AMPEX VU"
      stageTag={activePathLabel}
      level={vuMeter.vu}
      peakLevel={vuMeter.peak}
      peak={vuMeter.clip}
      showNumericReadout
    />
  );
});
Atr102LiveVuMeter.displayName = 'Atr102LiveVuMeter';

const KNOB_STYLE_BASE = {
  ringBg: '#23201c',
  ringBorder: '#453f37',
  capBg: AMPEX_THEME.knobCap,
  capBorder: AMPEX_THEME.border,
  pointerColor: AMPEX_THEME.knobPtr,
  tickColor: '#575046',
  tickActiveColor: AMPEX_THEME.accentAmber,
  labelColor: AMPEX_THEME.inkMuted,
  valueColor: AMPEX_THEME.ink,
  capShape: 'metal' as const,
};

const FADER_STYLE_AMPEX = {
  slotBg: '#151311',
  slotBorder: AMPEX_THEME.borderMuted,
  fillColor: AMPEX_THEME.accentAmber,
  capBg: '#3e3932',
  capBorder: '#6f6659',
  lineColor: '#f2eadc',
  accentColor: AMPEX_THEME.accentAmber,
  labelColor: AMPEX_THEME.inkMuted,
  valueColor: AMPEX_THEME.ink,
};

export const AmpexAtr102Panel: React.FC<AmpexAtr102PanelProps> = React.memo(({
  slot,
  routeKind,
  signalModeContract,
  initialMeter,
  subscribeLiveTelemetry,
  onUpdateSlotParams,
  onUpdateSlotSignalMode,
  onAutomationTouch,
}) => {
  const touch = (key: string, touched: boolean) => {
    onAutomationTouch?.(`fx:${slot.id}:${key}`, touched);
  };

  const atrPath = Math.max(0, Math.min(3, Math.round(getAtrNum(slot, 'atrPath'))));
  const atrSpeedPair = Math.max(0, Math.min(2, Math.round(getAtrNum(slot, 'atrSpeedPair'))));
  const atrSpeedSelect = getAtrNum(slot, 'atrSpeedSelect') >= 0.5 ? 1 : 0;
  const atrEqFamily = getAtrNum(slot, 'atrEqFamily') >= 0.5 ? 1 : 0;
  const atrIoMode = getAtrNum(slot, 'atrIoMode') >= 0.5 ? 1 : 0;
  const atrTapeType = Math.max(0, Math.min(2, Math.round(getAtrNum(slot, 'atrTapeType'))));
  const atrCalFluxId = Math.max(0, Math.min(3, Math.round(getAtrNum(slot, 'atrCalFluxId'))));
  const atrCalDb = getAtrNum(slot, 'atrCalDb');
  const atrRecLevelDb = getAtrNum(slot, 'atrRecLevelDb');
  const atrReproLevelDb = getAtrNum(slot, 'atrReproLevelDb');
  const atrBias = Math.max(0, Math.min(2, Math.round(getAtrNum(slot, 'atrBias'))));
  const atrRecHfDb = getAtrNum(slot, 'atrRecHfDb');
  const atrRecShelfDb = getAtrNum(slot, 'atrRecShelfDb');
  const atrReproHfDb = getAtrNum(slot, 'atrReproHfDb');
  const atrReproLfDb = getAtrNum(slot, 'atrReproLfDb');
  const atrWowFlutterPct = getAtrNum(slot, 'atrWowFlutterPct');
  const atrScrapePct = getAtrNum(slot, 'atrScrapePct');
  const atrCrosstalkPct = getAtrNum(slot, 'atrCrosstalkPct');
  const atrNoiseReductionDb = getAtrNum(slot, 'atrNoiseReductionDb');
  const atrHumMode = Math.max(0, Math.min(2, Math.round(getAtrNum(slot, 'atrHumMode'))));
  const atrTransportState = Math.max(0, Math.min(5, Math.round(getAtrNum(slot, 'atrTransportState'))));
  const mixVal = Math.max(0, Math.min(1, getAtrNum(slot, 'mix')));

  const speedPairSpec = ATR102_SPEED_PAIRS[atrSpeedPair];
  const activeSpeedIps = resolveAtr102SpeedIps(atrSpeedPair, atrSpeedSelect);
  const eqStdId = resolveAtr102EqStandard(activeSpeedIps, atrEqFamily === 1 ? 'IEC' : 'NAB');
  const eqSpec = ATR102_EQ_STANDARDS[eqStdId];
  const calSpec = ATR102_CALIBRATION_LEVELS[atrCalFluxId];
  const tapeSpec = ATR102_FORMULATIONS[atrTapeType];

  const pathLabels = ['INPUT', 'SYNC', 'REPRO', 'THRU'] as const;
  const activePathLabel = pathLabels[atrPath];
  const liftersUp = atrTransportState === 3 || atrTransportState === 4 || atrTransportState === 5;
  const isRunning = atrTransportState === 1 || atrTransportState === 2;
  const isRecording = atrTransportState === 2;
  const wetPct = Math.round(mixVal * 100);
  const dryPct = Math.max(0, 100 - wetPct);

  const btnStyle = (active: boolean, activeBg = AMPEX_THEME.accentAmber, activeInk = AMPEX_THEME.accentAmberInk): React.CSSProperties => ({
    backgroundColor: active ? activeBg : AMPEX_THEME.wellBg,
    color: active ? activeInk : AMPEX_THEME.ink,
    borderColor: active ? activeBg : AMPEX_THEME.borderMuted,
  });

  const btnCls =
    'px-2 py-1 rounded-[3px] border text-[9.5px] font-mono font-bold cursor-pointer whitespace-nowrap flex items-center justify-center gap-1 transition-colors';

  const eraseActive = isRecording && atrPath !== 0 && atrPath !== 3;
  const recHeadActive = isRunning && !liftersUp && (atrPath === 1 || atrPath === 2);
  const idlerActive = isRunning && !liftersUp && atrPath === 2;
  const reproHeadActive = isRunning && !liftersUp && atrPath === 2;

  return (
    <div
      className="flex flex-col gap-2.5"
      data-testid="ampex-atr102-panel"
      style={{ color: AMPEX_THEME.ink }}
    >
      {/* Top Ampex Identity Header + Head Stack Status + Stereo VU */}
      <div
        style={{ backgroundColor: AMPEX_THEME.bezelBg, borderColor: AMPEX_THEME.border }}
        className="rounded-[4px] border p-2.5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3"
      >
        <div className="flex flex-col gap-2 flex-1 min-w-0">
          {/* Canonical Identity Plate */}
          <div
            style={{ backgroundColor: AMPEX_THEME.wellBg, borderColor: AMPEX_THEME.border }}
            className="rounded-[4px] border px-2.5 py-1.5 flex flex-col gap-0.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span
                style={{ color: AMPEX_THEME.accentAmber }}
                className="text-[10.5px] font-display font-bold tracking-wider uppercase"
                data-testid="atr102-identity-badge"
              >
                {AMPEX_ATR102_CANONICAL_NAME}
              </span>
              <span
                style={{ color: AMPEX_THEME.reproGreen }}
                className="text-[9px] font-mono font-bold"
              >
                ¼&quot; · 2 PISTAS ESTÉREO · NAB/EIA 14&quot;
              </span>
            </div>
            <div
              style={{ color: AMPEX_THEME.inkMuted }}
              className="text-[9px] font-mono truncate"
              data-testid="atr102-spec-summary"
            >
              {AMPEX_ATR102_CATEGORY} · {activeSpeedIps} ips · {eqSpec.label} · {calSpec.label}
            </div>
            {signalModeContract && (
              <div
                className="flex flex-wrap items-center justify-between gap-1.5 pt-1 mt-0.5 border-t"
                style={{ borderColor: AMPEX_THEME.borderMuted }}
              >
                <span
                  style={{ color: AMPEX_THEME.inkMuted }}
                  className="text-[8.5px] font-display font-bold tracking-wider uppercase"
                >
                  SIGNAL MODE
                </span>
                {signalModeContract.selectable ? (
                  <div
                    className="grid grid-cols-2 gap-1"
                    role="group"
                    aria-label="SIGNAL MODE"
                    data-testid="atr102-signal-mode-selector"
                  >
                    <button
                      type="button"
                      data-testid="atr102-signal-mode-stereo"
                      aria-pressed={signalModeContract.effectiveMode === 'stereo'}
                      onClick={() => onUpdateSlotSignalMode?.(slot.id, 'stereo')}
                      style={btnStyle(signalModeContract.effectiveMode === 'stereo')}
                      className={`${btnCls} !px-2 !py-0.5 text-[8.5px]`}
                      title="Procesamiento estéreo independiente (predeterminado en envíos FX e insert del máster)"
                    >
                      STEREO
                    </button>
                    <button
                      type="button"
                      data-testid="atr102-signal-mode-mono"
                      aria-pressed={signalModeContract.effectiveMode === 'mono'}
                      onClick={() => onUpdateSlotSignalMode?.(slot.id, 'mono')}
                      style={btnStyle(signalModeContract.effectiveMode === 'mono')}
                      className={`${btnCls} !px-2 !py-0.5 text-[8.5px]`}
                      title="Suma mono previa 0.5×(L+R) (−6 dB) sobre una única instancia DSP"
                    >
                      MONO
                    </button>
                  </div>
                ) : (
                  <span
                    data-testid="atr102-signal-mode-badge"
                    style={{
                      backgroundColor: AMPEX_THEME.panelBg,
                      color: AMPEX_THEME.accentAmber,
                      borderColor: AMPEX_THEME.borderMuted,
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

          {/* Head Stack & Servo Status Schematic */}
          <div
            style={{ backgroundColor: AMPEX_THEME.panelBg, borderColor: AMPEX_THEME.borderMuted }}
            className="rounded-[3px] border px-2 py-1.5 flex flex-wrap items-center justify-between gap-1.5"
          >
            <div className="flex items-center gap-1.5 flex-wrap">
              {[
                { label: 'ERASE', active: eraseActive, color: AMPEX_THEME.recRed, testId: 'atr102-head-erase' },
                { label: 'RECORD', active: recHeadActive, color: AMPEX_THEME.syncBlue, testId: 'atr102-head-rec' },
                { label: 'IDLER', active: idlerActive, color: AMPEX_THEME.accentAmber, testId: 'atr102-head-idler' },
                { label: 'REPRO', active: reproHeadActive, color: AMPEX_THEME.reproGreen, testId: 'atr102-head-repro' },
              ].map((h, i) => (
                <React.Fragment key={h.label}>
                  {i > 0 && (
                    <span style={{ color: AMPEX_THEME.border }} className="text-[9px] font-mono">
                      →
                    </span>
                  )}
                  <span
                    data-testid={h.testId}
                    style={{
                      borderColor: h.active ? h.color : AMPEX_THEME.borderMuted,
                      color: h.active ? h.color : AMPEX_THEME.inkMuted,
                      backgroundColor: AMPEX_THEME.wellBg,
                    }}
                    className="px-1.5 py-[1px] rounded-[2px] border text-[8.5px] font-mono font-bold flex items-center gap-1"
                  >
                    <FxLedIndicator
                      on={h.active}
                      onColor={h.color}
                      glowColor={h.color}
                      offColor="#2a2722"
                      size="xs"
                    />
                    {h.label}
                  </span>
                </React.Fragment>
              ))}
            </div>
            <div className="flex items-center gap-2 text-[8.5px] font-mono">
              <span style={{ color: !liftersUp && isRunning ? AMPEX_THEME.accentAmber : AMPEX_THEME.inkMuted }}>
                {!liftersUp && isRunning ? 'SERVO LOCK' : 'SERVO STANDBY'}
              </span>
              <span style={{ color: liftersUp ? AMPEX_THEME.recRed : AMPEX_THEME.inkMuted }}>
                {liftersUp ? 'LIFTERS UP' : 'LIFTERS DOWN'}
              </span>
              <span style={{ color: AMPEX_THEME.inkMuted }}>NO PINCH</span>
            </div>
          </div>

          {/* Signal Path Selector (INPUT / SYNC / REPRO / THRU) */}
          <div className="grid grid-cols-4 gap-1">
            {[
              { id: 0, label: 'INPUT', bg: AMPEX_THEME.accentAmber, ink: '#1a1306', title: 'Electrónica de máquina sin cinta ni cabezales' },
              { id: 1, label: 'SYNC', bg: AMPEX_THEME.syncBlue, ink: '#0a1826', title: 'Monitorización mediante cabezal RECORD (gap 7.2 µm)' },
              { id: 2, label: 'REPRO', bg: AMPEX_THEME.reproGreen, ink: '#081f14', title: 'Reproducción mediante cabezal REPRODUCE (gap 1.8 µm)' },
              { id: 3, label: 'THRU', bg: AMPEX_THEME.thruGrey, ink: '#141412', title: 'Bypass real sin procesamiento DSP' },
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                data-testid={`atr102-path-${p.label.toLowerCase()}`}
                aria-pressed={atrPath === p.id}
                title={p.title}
                onClick={() => onUpdateSlotParams(slot.id, { atrPath: p.id })}
                style={btnStyle(atrPath === p.id, p.bg, p.ink)}
                className={btnCls}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {/* Ampex VU Meter */}
        <div
          style={{ backgroundColor: '#151311', borderColor: AMPEX_THEME.border }}
          className="rounded-[4px] border p-2 flex flex-col items-center justify-center gap-1 shrink-0"
        >
          <Atr102LiveVuMeter
            initialMeter={initialMeter}
            subscribeLiveTelemetry={subscribeLiveTelemetry}
            activePathLabel={activePathLabel}
          />
          <span
            style={{ color: AMPEX_THEME.inkMuted }}
            className="text-[8px] font-mono tracking-wider uppercase"
          >
            {atrIoMode === 1 ? 'BAL. XFMR MOD' : 'UNBAL. 1977 STD'}
          </span>
        </div>
      </div>

      {/* Closed-Loop Servo Transport Control Bar */}
      <div
        style={{ backgroundColor: AMPEX_THEME.panelBg, borderColor: AMPEX_THEME.borderMuted }}
        className="rounded-[4px] border p-2 flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex items-center gap-1 flex-wrap">
          <span
            style={{ color: AMPEX_THEME.inkMuted }}
            className="text-[8.5px] font-display font-bold uppercase tracking-wider mr-1"
          >
            Transporte Servo
          </span>
          {[
            { id: 0, label: 'STOP', bg: AMPEX_THEME.thruGrey, ink: '#141412' },
            { id: 1, label: 'PLAY', bg: AMPEX_THEME.reproGreen, ink: '#081f14' },
            { id: 2, label: 'REC', bg: AMPEX_THEME.recRed, ink: '#240907' },
            { id: 3, label: 'FF', bg: AMPEX_THEME.accentAmber, ink: '#1a1306' },
            { id: 4, label: 'RW', bg: AMPEX_THEME.accentAmber, ink: '#1a1306' },
            { id: 5, label: 'SPOOL', bg: AMPEX_THEME.accentAmber, ink: '#1a1306' },
          ].map((t) => (
            <button
              key={t.label}
              type="button"
              data-testid={`atr102-transport-${t.label.toLowerCase()}`}
              aria-pressed={atrTransportState === t.id}
              onClick={() => onUpdateSlotParams(slot.id, { atrTransportState: t.id })}
              style={btnStyle(atrTransportState === t.id, t.bg, t.ink)}
              className={`${btnCls} !px-2 !py-0.5 text-[8.5px]`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <span
          style={{ color: AMPEX_THEME.inkMuted }}
          className="text-[8.5px] font-mono"
        >
          Brazos tensión constante · Timer wheel · {activeSpeedIps} ips
        </span>
      </div>

      {/* Speed Pair (2-speed historical constraint), EQ, I/O Module, Tape & Flux */}
      <div
        style={{ backgroundColor: AMPEX_THEME.panelBg, borderColor: AMPEX_THEME.borderMuted }}
        className="rounded-[4px] border p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5"
      >
        {/* Two-Speed Pair & Active Speed */}
        <div className="flex flex-col gap-1">
          <span
            style={{ color: AMPEX_THEME.inkMuted }}
            className="text-[8.5px] font-display font-bold tracking-wider uppercase"
          >
            Par de Velocidades (2 simultáneas en ATR-100)
          </span>
          <div className="grid grid-cols-3 gap-1">
            {ATR102_SPEED_PAIRS.map((pair) => (
              <button
                key={pair.id}
                type="button"
                data-testid={`atr102-pair-${pair.id}`}
                aria-pressed={atrSpeedPair === pair.id}
                onClick={() => onUpdateSlotParams(slot.id, { atrSpeedPair: pair.id })}
                style={btnStyle(atrSpeedPair === pair.id)}
                className={`${btnCls} !px-1 text-[8.5px]`}
              >
                {pair.lowSpeedIps}/{pair.highSpeedIps}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1 mt-0.5">
            <button
              type="button"
              data-testid="atr102-speed-low"
              aria-pressed={atrSpeedSelect === 0}
              onClick={() => onUpdateSlotParams(slot.id, { atrSpeedSelect: 0 })}
              style={btnStyle(atrSpeedSelect === 0)}
              className={`${btnCls} text-[9px]`}
            >
              LOW: {speedPairSpec.lowSpeedIps} ips
            </button>
            <button
              type="button"
              data-testid="atr102-speed-high"
              aria-pressed={atrSpeedSelect === 1}
              onClick={() => onUpdateSlotParams(slot.id, { atrSpeedSelect: 1 })}
              style={btnStyle(atrSpeedSelect === 1)}
              className={`${btnCls} text-[9px]`}
            >
              HIGH: {speedPairSpec.highSpeedIps} ips
            </button>
          </div>
        </div>

        {/* EQ Standard & I/O Accessory Module */}
        <div className="flex flex-col gap-1">
          <span
            style={{ color: AMPEX_THEME.inkMuted }}
            className="text-[8.5px] font-display font-bold tracking-wider uppercase"
          >
            Ecualización &amp; Módulo I/O
          </span>
          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              data-testid="atr102-eq-nab"
              aria-pressed={atrEqFamily === 0}
              onClick={() => onUpdateSlotParams(slot.id, { atrEqFamily: 0 })}
              style={btnStyle(atrEqFamily === 0)}
              className={`${btnCls} text-[9px]`}
            >
              NAB {activeSpeedIps === 30 ? '(→IEC2)' : ''}
            </button>
            <button
              type="button"
              data-testid="atr102-eq-iec"
              aria-pressed={atrEqFamily === 1}
              onClick={() => onUpdateSlotParams(slot.id, { atrEqFamily: 1 })}
              style={btnStyle(atrEqFamily === 1)}
              className={`${btnCls} text-[9px]`}
            >
              IEC {activeSpeedIps === 30 ? '(IEC2/AES)' : ''}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1 mt-0.5">
            <button
              type="button"
              data-testid="atr102-io-unbal"
              aria-pressed={atrIoMode === 0}
              onClick={() => onUpdateSlotParams(slot.id, { atrIoMode: 0 })}
              style={btnStyle(atrIoMode === 0, AMPEX_THEME.thruGrey, '#141412')}
              className={`${btnCls} text-[8.5px]`}
              title="Línea desbalanceada estándar de fábrica (1977)"
            >
              Desbal. 1977
            </button>
            <button
              type="button"
              data-testid="atr102-io-bal"
              aria-pressed={atrIoMode === 1}
              onClick={() => onUpdateSlotParams(slot.id, { atrIoMode: 1 })}
              style={btnStyle(atrIoMode === 1, AMPEX_THEME.syncBlue, '#091624')}
              className={`${btnCls} text-[8.5px]`}
              title="Módulo I/O accesorio balanceado con transformador"
            >
              Bal. Transf.
            </button>
          </div>
        </div>

        {/* Formulation & Flux Calibration */}
        <div className="flex flex-col gap-1 sm:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span
              style={{ color: AMPEX_THEME.inkMuted }}
              className="text-[8.5px] font-display font-bold tracking-wider uppercase"
            >
              Formulación &amp; Nivel de Flujo (ref. 370 nWb/m = 0 VU)
            </span>
            <span style={{ color: atrTapeType === 2 && activeSpeedIps === 3.75 ? '#e5a33b' : AMPEX_THEME.inkMuted }} className="text-[8.5px] font-mono">
              {atrTapeType === 2 && activeSpeedIps === 3.75
                ? 'SM468 NO documentado a 3.75 ips (PENDING — usar 7.5/15/30 ips)'
                : `${tapeSpec.compatRef} · ${calSpec.typicalTapes}`}
            </span>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-7 gap-1">
            {ATR102_FORMULATIONS.map((f) => (
              <button
                key={f.id}
                type="button"
                data-testid={`atr102-tape-${f.id}`}
                aria-pressed={atrTapeType === f.id}
                onClick={() => onUpdateSlotParams(slot.id, { atrTapeType: f.id })}
                style={btnStyle(atrTapeType === f.id)}
                className={`${btnCls} !px-1 text-[8.5px]`}
                title={f.notes}
              >
                {f.id === 0 ? 'Ampex 456' : f.id === 1 ? 'HO +9' : 'SM468'}
              </button>
            ))}
            {ATR102_CALIBRATION_LEVELS.map((cal) => (
              <button
                key={cal.id}
                type="button"
                data-testid={`atr102-flux-${cal.id}`}
                aria-pressed={atrCalFluxId === cal.id}
                onClick={() => onUpdateSlotParams(slot.id, { atrCalFluxId: cal.id })}
                style={btnStyle(atrCalFluxId === cal.id, AMPEX_THEME.reproGreen, '#081f14')}
                className={`${btnCls} !px-1 text-[8.5px]`}
                title={`${cal.label} (${cal.typicalTapes})`}
              >
                {cal.shortLabel.replace(' VU', '')} ({cal.displayFluxNwbPerM})
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Record / Reproduce / Bias / EQ Calibration Knobs */}
      <div
        style={{ backgroundColor: AMPEX_THEME.panelBg, borderColor: AMPEX_THEME.borderMuted }}
        className="rounded-[4px] border p-2.5 flex flex-col gap-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            style={{ color: AMPEX_THEME.inkMuted }}
            className="text-[9px] font-display font-bold tracking-wider uppercase"
          >
            Calibración Electrónica REC / REPRO &amp; Bias
          </span>
          <div className="flex items-center gap-1">
            <span style={{ color: AMPEX_THEME.inkMuted }} className="text-[8.5px] font-mono mr-1">
              BIAS:
            </span>
            {(['LOW', 'NORMAL', 'HIGH'] as const).map((lbl, idx) => (
              <button
                key={lbl}
                type="button"
                data-testid={`atr102-bias-${idx}`}
                aria-pressed={atrBias === idx}
                onClick={() => onUpdateSlotParams(slot.id, { atrBias: idx })}
                style={btnStyle(atrBias === idx)}
                className={`${btnCls} !px-1.5 !py-0.5 text-[8.5px]`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-7 gap-2 items-center justify-items-center">
          <RotaryKnob
            label="Rec Level"
            ariaLabel="ATR Record Level dB"
            dataTestId="atr102-rec-level"
            value={atrRecLevelDb}
            min={-24}
            max={24}
            step={0.25}
            defaultValue={0}
            centerDetent
            size="md"
            valueDisplayMode="always"
            formatValue={(v) => formatDbSigned(v)}
            formatEditValue={(v) => String(Number(v.toFixed(2)))}
            parseValue={parseBasicNumericInput}
            visualStyle={{ ...KNOB_STYLE_BASE, tickActiveColor: AMPEX_THEME.recRed }}
            onChange={(v) => onUpdateSlotParams(slot.id, { atrRecLevelDb: v })}
            onTouchChange={(t) => touch('atrRecLevelDb', t)}
          />
          <RotaryKnob
            label="Repro Level"
            ariaLabel="ATR Reproduce Level dB"
            dataTestId="atr102-repro-level"
            value={atrReproLevelDb}
            min={-24}
            max={24}
            step={0.25}
            defaultValue={0}
            centerDetent
            size="md"
            valueDisplayMode="always"
            formatValue={(v) => formatDbSigned(v)}
            formatEditValue={(v) => String(Number(v.toFixed(2)))}
            parseValue={parseBasicNumericInput}
            visualStyle={{ ...KNOB_STYLE_BASE, tickActiveColor: AMPEX_THEME.reproGreen }}
            onChange={(v) => onUpdateSlotParams(slot.id, { atrReproLevelDb: v })}
            onTouchChange={(t) => touch('atrReproLevelDb', t)}
          />
          <RotaryKnob
            label="Cal. Trim"
            ariaLabel="ATR Calibration Trim dB"
            dataTestId="atr102-cal-trim"
            value={atrCalDb}
            min={-24}
            max={-12}
            step={0.5}
            defaultValue={-18}
            size="sm"
            valueDisplayMode="always"
            formatValue={(v) => `${v.toFixed(1)} dB`}
            formatEditValue={(v) => String(Number(v.toFixed(1)))}
            parseValue={parseBasicNumericInput}
            visualStyle={KNOB_STYLE_BASE}
            onChange={(v) => onUpdateSlotParams(slot.id, { atrCalDb: v })}
            onTouchChange={(t) => touch('atrCalDb', t)}
          />
          <RotaryKnob
            label="Rec HF"
            ariaLabel="ATR Record HF dB"
            dataTestId="atr102-rec-hf"
            value={atrRecHfDb}
            min={-6}
            max={6}
            step={0.25}
            defaultValue={0}
            centerDetent
            size="sm"
            valueDisplayMode="always"
            formatValue={(v) => formatDbSigned(v, 2)}
            formatEditValue={(v) => String(Number(v.toFixed(2)))}
            parseValue={parseBasicNumericInput}
            visualStyle={{ ...KNOB_STYLE_BASE, tickActiveColor: AMPEX_THEME.recRed }}
            onChange={(v) => onUpdateSlotParams(slot.id, { atrRecHfDb: v })}
            onTouchChange={(t) => touch('atrRecHfDb', t)}
          />
          <RotaryKnob
            label="Rec Shelf"
            ariaLabel="ATR Record Shelf dB"
            dataTestId="atr102-rec-shelf"
            value={atrRecShelfDb}
            min={-6}
            max={6}
            step={0.25}
            defaultValue={0}
            centerDetent
            size="sm"
            valueDisplayMode="always"
            formatValue={(v) => formatDbSigned(v, 2)}
            formatEditValue={(v) => String(Number(v.toFixed(2)))}
            parseValue={parseBasicNumericInput}
            visualStyle={{ ...KNOB_STYLE_BASE, tickActiveColor: AMPEX_THEME.recRed }}
            onChange={(v) => onUpdateSlotParams(slot.id, { atrRecShelfDb: v })}
            onTouchChange={(t) => touch('atrRecShelfDb', t)}
          />
          <RotaryKnob
            label="Repro HF"
            ariaLabel="ATR Reproduce HF dB"
            dataTestId="atr102-repro-hf"
            value={atrReproHfDb}
            min={-6}
            max={6}
            step={0.25}
            defaultValue={0}
            centerDetent
            size="sm"
            valueDisplayMode="always"
            formatValue={(v) => formatDbSigned(v, 2)}
            formatEditValue={(v) => String(Number(v.toFixed(2)))}
            parseValue={parseBasicNumericInput}
            visualStyle={{ ...KNOB_STYLE_BASE, tickActiveColor: AMPEX_THEME.reproGreen }}
            onChange={(v) => onUpdateSlotParams(slot.id, { atrReproHfDb: v })}
            onTouchChange={(t) => touch('atrReproHfDb', t)}
          />
          <RotaryKnob
            label="Repro LF"
            ariaLabel="ATR Reproduce LF dB"
            dataTestId="atr102-repro-lf"
            value={atrReproLfDb}
            min={-6}
            max={6}
            step={0.25}
            defaultValue={0}
            centerDetent
            size="sm"
            valueDisplayMode="always"
            formatValue={(v) => formatDbSigned(v, 2)}
            formatEditValue={(v) => String(Number(v.toFixed(2)))}
            parseValue={parseBasicNumericInput}
            visualStyle={{ ...KNOB_STYLE_BASE, tickActiveColor: AMPEX_THEME.reproGreen }}
            onChange={(v) => onUpdateSlotParams(slot.id, { atrReproLfDb: v })}
            onTouchChange={(t) => touch('atrReproLfDb', t)}
          />
        </div>
      </div>

      {/* Mechanics, Scrape Idler, Noise, Hum, Crosstalk & Mix */}
      <div
        style={{ backgroundColor: AMPEX_THEME.panelBg, borderColor: AMPEX_THEME.borderMuted }}
        className="rounded-[4px] border p-2.5 flex flex-col gap-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            style={{ color: AMPEX_THEME.inkMuted }}
            className="text-[9px] font-display font-bold tracking-wider uppercase"
          >
            Mecánica, Scrape Idler, Ruido &amp; Diafonía
          </span>
          <div className="flex items-center gap-1">
            <span style={{ color: AMPEX_THEME.inkMuted }} className="text-[8.5px] font-mono mr-1">
              HUM:
            </span>
            {(['OFF', '50 Hz', '60 Hz'] as const).map((lbl, idx) => (
              <button
                key={lbl}
                type="button"
                data-testid={`atr102-hum-${idx}`}
                aria-pressed={atrHumMode === idx}
                onClick={() => onUpdateSlotParams(slot.id, { atrHumMode: idx })}
                style={btnStyle(atrHumMode === idx)}
                className={`${btnCls} !px-1.5 !py-0.5 text-[8.5px]`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center justify-items-center">
          <RotaryKnob
            label="Wow/Flutter"
            ariaLabel="ATR Servo Wow and Flutter"
            dataTestId="atr102-wow"
            value={atrWowFlutterPct}
            min={0}
            max={100}
            step={1}
            defaultValue={DEFAULT_ATR102_PARAMS.atrWowFlutterPct}
            size="sm"
            valueDisplayMode="always"
            formatValue={(v) => `${Math.round(v)}%`}
            formatEditValue={(v) => String(Math.round(v))}
            parseValue={parseBasicNumericInput}
            visualStyle={KNOB_STYLE_BASE}
            onChange={(v) => onUpdateSlotParams(slot.id, { atrWowFlutterPct: v })}
            onTouchChange={(t) => touch('atrWowFlutterPct', t)}
          />
          <RotaryKnob
            label="Scrape Idler"
            ariaLabel="ATR Scrape Flutter Idler"
            dataTestId="atr102-scrape"
            value={atrScrapePct}
            min={0}
            max={100}
            step={1}
            defaultValue={DEFAULT_ATR102_PARAMS.atrScrapePct}
            size="sm"
            valueDisplayMode="always"
            formatValue={(v) => `${Math.round(v)}%`}
            formatEditValue={(v) => String(Math.round(v))}
            parseValue={parseBasicNumericInput}
            visualStyle={KNOB_STYLE_BASE}
            onChange={(v) => onUpdateSlotParams(slot.id, { atrScrapePct: v })}
            onTouchChange={(t) => touch('atrScrapePct', t)}
          />
          <RotaryKnob
            label="Crosstalk"
            ariaLabel="ATR Quarter Inch Crosstalk"
            dataTestId="atr102-crosstalk"
            value={atrCrosstalkPct}
            min={0}
            max={100}
            step={1}
            defaultValue={DEFAULT_ATR102_PARAMS.atrCrosstalkPct}
            size="sm"
            valueDisplayMode="always"
            formatValue={(v) => `${Math.round(v)}%`}
            formatEditValue={(v) => String(Math.round(v))}
            parseValue={parseBasicNumericInput}
            visualStyle={KNOB_STYLE_BASE}
            onChange={(v) => onUpdateSlotParams(slot.id, { atrCrosstalkPct: v })}
            onTouchChange={(t) => touch('atrCrosstalkPct', t)}
          />
          <RotaryKnob
            label="Noise Red."
            ariaLabel="ATR Noise Reduction dB"
            dataTestId="atr102-nr"
            value={atrNoiseReductionDb}
            min={-80}
            max={0}
            step={1}
            defaultValue={DEFAULT_ATR102_PARAMS.atrNoiseReductionDb}
            size="sm"
            valueDisplayMode="always"
            formatValue={(v) => (v <= -79.5 ? 'SILENC.' : `${Math.round(v)} dB`)}
            formatEditValue={(v) => String(Math.round(v))}
            parseValue={parseBasicNumericInput}
            visualStyle={KNOB_STYLE_BASE}
            onChange={(v) => onUpdateSlotParams(slot.id, { atrNoiseReductionDb: v })}
            onTouchChange={(t) => touch('atrNoiseReductionDb', t)}
          />
        </div>

        <div
          style={{ borderColor: AMPEX_THEME.borderMuted }}
          className="pt-2 border-t"
        >
          <LinearFader
            label="Mezcla WET / DRY"
            ariaLabel="AMPEX ATR-102 WET/DRY"
            dataTestId="fx-editor-wetdry-slider"
            valueTestId="fx-editor-wetdry-value"
            value={mixVal}
            min={0}
            max={1}
            step={0.02}
            defaultValue={routeKind === 'parallel-fx' ? 1 : 1}
            orientation="horizontal"
            valueDisplayMode="header"
            formatValue={() =>
              routeKind === 'insert' ? `${wetPct}% · ${dryPct}%` : `WET ${wetPct}%`
            }
            formatEditValue={(v) => String(Math.round(v * 100))}
            parseValue={parsePercentToUnit}
            visualStyle={FADER_STYLE_AMPEX}
            onChange={(nextMix) => onUpdateSlotParams(slot.id, { mix: nextMix })}
            onTouchChange={(t) => touch('mix', t)}
          />
        </div>
      </div>
    </div>
  );
});
AmpexAtr102Panel.displayName = 'AmpexAtr102Panel';
