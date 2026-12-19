import React from 'react';
import type { CassetteState } from '../../cassette/Cassette';
import type { TrackSignalActivityTuple } from '../../cassette/TapeActivity';
import type { KernelTelemetrySnapshot } from '../../dsp/tape/TapeCoreKernel';
import type { EngineLiveTelemetry } from '../../engine/AudioEngine';
import { YAMAHA_MT44_CONFIG } from '../../machines/yamahaMt44/YamahaMt44Config';
import type {
  Mt44DolbyMode,
  Mt44TrackIndex,
  YamahaMt44SystemSessionExtension,
} from '../../machines/yamahaMt44/YamahaMt44Types';
import type { LoopRangeState, TransportSnapshot } from '../../session/Session';
import type { TrackState } from '../../session/Track';
import { RotaryKnob } from '../controls/RotaryKnob';
import { useCoalescedRangeDragProps } from '../controls/UiDragCoalesceContext';
import { TapeTimelinePanel } from '../transport/TapeTimelinePanel';
import { YamahaCassetteWindow } from './YamahaHardwareParts';

const LED_SEGMENTS = YAMAHA_MT44_CONFIG.metering.segmentThresholdsDb.value;

function computeMechanicalCounter3Digits(posMeters: number, zeroRefMeters: number): string {
  const hubR = 0.011;
  const thickness = 0.000015;
  const turns = (m: number) => {
    const r = Math.sqrt(hubR * hubR + (Math.max(0, m) * thickness) / Math.PI);
    return (r - hubR) / thickness;
  };
  const counts = Math.round((turns(posMeters) - turns(zeroRefMeters)) / 1.12);
  const wrapped = ((counts % 1000) + 1000) % 1000;
  return String(wrapped).padStart(3, '0');
}

function vuToDbApprox(vu: number): number {
  if (!Number.isFinite(vu) || vu <= 1e-4) return -60;
  return Math.max(-60, Math.min(12, 20 * Math.log10(vu)));
}

function computeFastLedMask(db: number): number {
  let mask = 0;
  for (let i = 0; i < LED_SEGMENTS.length; i++) {
    if (db >= LED_SEGMENTS[i]) mask |= 1 << i;
  }
  return mask;
}

const FastLedBargraphBars = React.memo<{ mask: number }>(({ mask }) => (
  <>
    {LED_SEGMENTS.map((thresh, i) => {
      const isRed = thresh >= 0;
      const lit = (mask & (1 << i)) !== 0;
      const bg = lit
        ? isRed
          ? 'bg-[#ef3b2d]'
          : 'bg-[#22c55e]'
        : isRed
        ? 'bg-[#321517]'
        : 'bg-[#12291a]';
      return (
        <div
          key={thresh}
          title={`${thresh > 0 ? `+${thresh}` : thresh} dB`}
          className={`h-[3.5px] w-full rounded-[1px] ${bg}`}
        />
      );
    })}
  </>
));

const FastLedBargraph: React.FC<{ label: string; db: number }> = React.memo(({ label, db }) => {
  const mask = computeFastLedMask(db);
  const ariaLabelText = `${label} ${db > -55 ? `${db.toFixed(1)} dB` : '-∞ dB'}`;
  return (
    <div className="flex flex-col items-center gap-[2px] select-none w-full">
      <div
        style={{ contain: 'layout style paint' }}
        className="w-full max-w-[22px] flex flex-col-reverse gap-[2px] bg-[#080a0e] border border-[#2a313e] rounded-[2px] p-[2.5px]"
        aria-label={ariaLabelText}
      >
        <FastLedBargraphBars mask={mask} />
      </div>
    </div>
  );
});

export interface YamahaMt44DeckPanelProps {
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
  onSeekMeters?: (meters: number) => void;
  onOpenCassetteDialog?: () => void;
  tracks?: readonly TrackState[];
  signalActivity?: TrackSignalActivityTuple;
  loop?: LoopRangeState;
  loopError?: string | null;
  onSetLoopIn?: (meters: number | null) => void;
  onSetLoopOut?: (meters: number | null) => void;
  onClearLoop?: () => void;
  onToggleLoop?: () => void;
  compact?: boolean;
}

/**
 * Deck físico auténtico **YAMAHA MT44 Multitrack Cassette Recorder (1983)**.
 * Reutilizado sin duplicación ni variantes visuales tanto en la vista principal
 * `YamahaRb30RackView` (MM30 y MTR 6-4-2) como dentro de `MixerBayModal`.
 */
export const YamahaMt44DeckPanel: React.FC<YamahaMt44DeckPanelProps> = React.memo(({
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
  onSeekMeters,
  onOpenCassetteDialog,
  tracks,
  signalActivity,
  loop,
  loopError,
  onSetLoopIn,
  onSetLoopOut,
  onClearLoop,
  onToggleLoop,
  compact = false,
}) => {
  const rangeDragProps = useCoalescedRangeDragProps();
  const mt44 = extension.mt44;
  const isFourTrack = mt44.hasReflectiveFoil;
  const isRecordingState =
    transport.state === 'RECORD' ||
    transport.state === 'RECORD_PAUSE' ||
    transport.state === 'RECORD_READY';
  const pitchLockedByStereoRecord = !isFourTrack && isRecordingState;
  const counterDigits = computeMechanicalCounter3Digits(
    transport.positionMeters,
    transport.zeroReferenceMeters
  );

  const patchMt44 = (
    mutator: (
      prev: YamahaMt44SystemSessionExtension['mt44']
    ) => YamahaMt44SystemSessionExtension['mt44']
  ) => {
    onUpdateExtension((prev) => ({
      ...prev,
      mt44: mutator(prev.mt44),
    }));
  };

  const handleTrackModeToggle = (idx: Mt44TrackIndex) => {
    if (!isFourTrack && idx >= 2) return;
    patchMt44((prev) => {
      const nextTracks = prev.tracks.map((tr, i) =>
        i === idx ? { ...tr, mode: tr.mode === 'rec' ? ('play' as const) : ('rec' as const) } : tr
      ) as YamahaMt44SystemSessionExtension['mt44']['tracks'];
      return { ...prev, tracks: nextTracks };
    });
  };

  const handleTrackDolby = (idx: Mt44TrackIndex, mode: Mt44DolbyMode) => {
    patchMt44((prev) => {
      const nextTracks = prev.tracks.map((tr, i) =>
        i === idx ? { ...tr, dolbyMode: mode } : tr
      ) as YamahaMt44SystemSessionExtension['mt44']['tracks'];
      return { ...prev, tracks: nextTracks };
    });
  };

  const handleTrackRecLevel = (idx: Mt44TrackIndex, val: number) => {
    patchMt44((prev) => {
      const nextTracks = prev.tracks.map((tr, i) =>
        i === idx ? { ...tr, recLevel: val } : tr
      ) as YamahaMt44SystemSessionExtension['mt44']['tracks'];
      return { ...prev, tracks: nextTracks };
    });
  };

  return (
    <section
      aria-label="YAMAHA MT44 Multitrack Cassette Recorder (1983)"
      data-testid="yamaha-mt44-module"
      className="yamaha-metal-plate-dark rounded-[3px] flex flex-col overflow-hidden"
    >
      {/* MT44 Faceplate Header */}
      <div className="px-2 py-[2px] bg-[#3a3e45] border-b-[2px] border-[#e66a17] flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-1.5 min-w-0">
          <span className="font-display font-extrabold text-[11px] tracking-[0.18em] text-[#f4f7fb] leading-none">
            MT44
          </span>
          <span className="text-[7.5px] font-mono text-[#d5dbe4] uppercase truncate leading-none">
            Multitrack Cassette Recorder · CM270A · Dolby B·C NR
          </span>
        </div>
        <button
          type="button"
          data-testid="mt44-optical-sensor-toggle"
          onClick={() =>
            patchMt44((prev) => ({ ...prev, hasReflectiveFoil: !prev.hasReflectiveFoil }))
          }
          className={`px-1.5 py-0 text-[7.5px] font-mono font-bold border rounded-[2px] cursor-pointer whitespace-nowrap leading-tight ${
            isFourTrack
              ? 'bg-[#123320] border-[#22c55e] text-[#86efac]'
              : 'bg-[#3b290d] border-[#f59e0b] text-[#fde68a]'
          }`}
          title="Sensor óptico de lámina reflectante del MT44: alterna entre cassette 4 pistas y cassette estéreo convencional"
        >
          {isFourTrack ? '4-TRACK (FOIL)' : 'STEREO CASSETTE'}
        </button>
      </div>

      <div
        className={`p-1 grid grid-cols-1 gap-1 items-stretch ${
          compact
            ? 'sm:grid-cols-[1.15fr_0.95fr_0.9fr]'
            : 'md:grid-cols-[1.2fr_1.05fr_0.95fr]'
        }`}
      >
        {/* LEFT: 4-Track Smoked-Glass Peak Meter + PLAY/REC + REC LEVEL + DOLBY B/C */}
        <div className="flex flex-col justify-between gap-1 bg-black/15 border border-black/35 rounded-[2px] p-1">
          {/* Dark Acrylic 4-Track LED Peak Meter Window */}
          <div className="yamaha-dark-bay rounded-[2px] px-1.5 py-[2px] flex items-stretch gap-1.5">
            <div className="flex flex-col justify-between text-[6px] font-mono text-[#9aa3b2] leading-none py-[2px] text-right w-4 shrink-0">
              <span className="text-[#f87171] font-bold">+6</span>
              <span className="text-[#f87171]">+3</span>
              <span className="text-[#f8fafc]">0</span>
              <span>-3</span>
              <span>-6</span>
              <span>-10</span>
              <span>-20</span>
            </div>
            <div className="flex-1 grid grid-cols-4 gap-1">
              {mt44.tracks.map((tr, i) => {
                const idx = i as Mt44TrackIndex;
                const trkDb = vuToDbApprox(telemetry.trackLevels[idx] ?? 0);
                return (
                  <div key={tr.trackNumber} className="flex flex-col items-center gap-[2px]">
                    <FastLedBargraph label={`LED ${tr.trackNumber}`} db={trkDb} />
                    <span className="text-[7px] font-mono font-bold text-[#d5dbe4] leading-none">
                      {tr.trackNumber}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 4 Track Strips: PLAY/REC + REC LEVEL + DOLBY NR */}
          <div className="grid grid-cols-4 gap-1">
            {mt44.tracks.map((tr, i) => {
              const idx = i as Mt44TrackIndex;
              const activeInFmt = isFourTrack || idx < 2;
              const isRec = tr.mode === 'rec' && activeInFmt;

              return (
                <div
                  key={tr.trackNumber}
                  data-testid={`mt44-track-${tr.trackNumber}`}
                  className={`flex flex-col items-center gap-1 ${
                    activeInFmt ? '' : 'opacity-50'
                  }`}
                >
                  <button
                    type="button"
                    disabled={!activeInFmt}
                    data-testid={`mt44-track-${tr.trackNumber}-mode`}
                    onClick={() => handleTrackModeToggle(idx)}
                    className={`w-full py-[2px] px-0.5 text-[7.5px] font-mono font-bold border rounded-[2px] cursor-pointer disabled:cursor-not-allowed flex items-center justify-center gap-1 ${
                      !activeInFmt
                        ? 'bg-[#22252b] text-[#78808e] border-[#313640]'
                        : isRec
                        ? 'bg-[#b91c1c] text-white border-[#fca5a5]'
                        : 'bg-[#174e2c] text-[#d1fae5] border-[#22c55e]'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        !activeInFmt
                          ? 'bg-[#475569]'
                          : isRec
                          ? 'bg-[#fca5a5]'
                          : 'bg-[#4ade80]'
                      }`}
                    />
                    {!activeInFmt ? 'OFF' : isRec ? 'REC' : 'PLAY'}
                  </button>

                  <RotaryKnob
                    label="REC LVL"
                    value={tr.recLevel}
                    min={0}
                    max={1}
                    defaultValue={0.75}
                    step={0.01}
                    size="xs"
                    capColor="dark"
                    darkPanel
                    disabled={!activeInFmt}
                    formatValue={(v) => (v * 10).toFixed(1)}
                    onChange={(v) => handleTrackRecLevel(idx, v)}
                  />

                  <div className="w-full grid grid-cols-3 gap-[1.5px]">
                    {(['off', 'dolby-b', 'dolby-c'] as const).map((mode) => {
                      const label = mode === 'off' ? 'OFF' : mode === 'dolby-b' ? 'B' : 'C';
                      const selected = tr.dolbyMode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          disabled={!activeInFmt}
                          data-testid={`mt44-track-${tr.trackNumber}-dolby-${label.toLowerCase()}`}
                          onClick={() => handleTrackDolby(idx, mode)}
                          className={`py-[1px] text-[7px] font-mono font-bold border rounded-[1px] cursor-pointer ${
                            selected
                              ? mode === 'off'
                                ? 'bg-[#475569] text-white border-[#94a3b8]'
                                : 'bg-[#e66a17] text-[#140a03] border-[#fdba74]'
                              : 'bg-[#22262e] text-[#a5afbe] border-[#313744]'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* CENTER: MT44 Smoked-Acrylic Cassette Window + Pitch Control */}
        <div className="flex flex-col justify-between gap-1">
          <YamahaCassetteWindow
            cassette={primaryCassette}
            positionMeters={transport.positionMeters}
            transportState={transport.state}
            isFourTrack={isFourTrack}
            onDoorClick={onOpenCassetteDialog}
          />

          {/* PITCH ±10% Control */}
          <div className="yamaha-dark-bay rounded-[2px] px-1.5 py-[2px] flex items-center gap-1.5">
            <span className="text-[7px] font-mono font-bold text-[#d5dbe4] shrink-0">
              PITCH
            </span>
            <input
              type="range"
              aria-label="MT44 Pitch Control"
              min={-10}
              max={10}
              step={0.5}
              disabled={pitchLockedByStereoRecord}
              value={Number((mt44.requestedPitchFraction * 100).toFixed(1))}
              {...rangeDragProps}
              onChange={(e) => {
                const frac = Number(e.target.value) / 100;
                patchMt44((prev) => ({ ...prev, requestedPitchFraction: frac }));
                onSetPitch(frac);
              }}
              className="flex-1 min-w-0 accent-[#e66a17] cursor-pointer disabled:opacity-40 h-2.5"
            />
            <span
              className={`text-[7px] font-mono tabular-nums font-bold shrink-0 ${
                pitchLockedByStereoRecord ? 'text-[#f59e0b]' : 'text-[#f4f7fb]'
              }`}
            >
              {pitchLockedByStereoRecord
                ? 'LOCKED'
                : `${mt44.requestedPitchFraction >= 0 ? '+' : ''}${(
                    mt44.requestedPitchFraction * 100
                  ).toFixed(1)}%`}
            </span>
          </div>
        </div>

        {/* RIGHT: Drum Counter Bay + Diamond Feather-Touch Transport Pad */}
        <div className="flex flex-col justify-between gap-1">
          {/* Counter + Zero Play / Zero Stop Bay */}
          <div className="yamaha-dark-bay rounded-[2px] p-1 flex flex-col gap-[2px]">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1">
                <span className="text-[6.5px] font-mono text-[#9aa3b2] uppercase">COUNTER</span>
                <div
                  data-testid="mt44-mechanical-counter"
                  className="yamaha-drum-counter px-1.5 py-[1px] rounded-[2px] font-mono tabular-nums text-[13px] font-bold tracking-[0.2em] text-[#f8fafc] leading-none"
                >
                  {counterDigits}
                </div>
              </div>
              <button
                type="button"
                onClick={onResetCounter}
                className="yamaha-tactile-key px-1.5 py-0 text-[7px] font-mono font-bold uppercase cursor-pointer"
              >
                RESET
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => {
                  const nextMode = mt44.zeroReturnMode === 'stop' ? 'play' : 'stop';
                  patchMt44((prev) => ({ ...prev, zeroReturnMode: nextMode }));
                  onSetZeroReturnMode(nextMode);
                }}
                className="yamaha-tactile-key py-[1px] text-[7px] font-mono font-bold cursor-pointer"
              >
                {mt44.zeroReturnMode === 'play' ? 'ZERO PLAY' : 'ZERO STOP'}
              </button>
              <button
                type="button"
                onClick={onZeroReturn}
                className="yamaha-tactile-key py-[1px] text-[7px] font-mono font-bold cursor-pointer"
              >
                RTZ
              </button>
            </div>
          </div>

          {/* Signature MT44 Cross/Diamond Feather-Touch Transport Pad + REC/PAUSE & REC MUTE */}
          <div className="yamaha-dark-bay rounded-[2px] p-1 grid grid-cols-[1.25fr_0.85fr] gap-1 items-stretch flex-1">
            {/* Black Square Cross Transport Pad */}
            <div className="bg-[#0b0d11] border border-[#2a303b] rounded-[2px] p-1 grid grid-cols-3 grid-rows-3 gap-[2px]">
              <div />
              <button
                type="button"
                onClick={onPlay}
                className={`rounded-[2px] text-[8px] font-mono font-bold cursor-pointer flex items-center justify-center ${
                  transport.state === 'PLAY'
                    ? 'bg-[#16a34a] text-white'
                    : 'bg-[#1b2029] hover:bg-[#272e3a] text-[#e2e8f0]'
                }`}
                title="PLAY"
              >
                ▶ PLAY
              </button>
              <div />

              <button
                type="button"
                onClick={onRewind}
                className={`rounded-[2px] text-[8px] font-mono font-bold cursor-pointer flex items-center justify-center ${
                  transport.state === 'REWIND'
                    ? 'bg-[#e66a17] text-[#140a03]'
                    : 'bg-[#1b2029] hover:bg-[#272e3a] text-[#e2e8f0]'
                }`}
                title="REWIND"
              >
                ◀◀ REW
              </button>
              <div className="flex items-center justify-center">
                <span className="w-1.5 h-1.5 rounded-full bg-[#3a4252]" />
              </div>
              <button
                type="button"
                onClick={onFastForward}
                className={`rounded-[2px] text-[8px] font-mono font-bold cursor-pointer flex items-center justify-center ${
                  transport.state === 'FAST_FORWARD'
                    ? 'bg-[#e66a17] text-[#140a03]'
                    : 'bg-[#1b2029] hover:bg-[#272e3a] text-[#e2e8f0]'
                }`}
                title="FAST FORWARD"
              >
                FF ▶▶
              </button>

              <div />
              <button
                type="button"
                onClick={onStop}
                className={`rounded-[2px] text-[8px] font-mono font-bold cursor-pointer flex items-center justify-center ${
                  transport.state === 'STOP'
                    ? 'bg-[#475569] text-white'
                    : 'bg-[#1b2029] hover:bg-[#272e3a] text-[#e2e8f0]'
                }`}
                title="STOP"
              >
                ■ STOP
              </button>
              <div />
            </div>

            {/* Right Side Keys: REC / PAUSE, REC, REC MUTE */}
            <div className="flex flex-col justify-between gap-1">
              <button
                type="button"
                onClick={onPause}
                className={`flex-1 py-1 text-[7.5px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                  transport.state === 'PAUSE' || transport.state === 'RECORD_PAUSE'
                    ? 'bg-[#d97706] text-[#140a03] border-[#fbbf24]'
                    : 'yamaha-tactile-key text-[#e2e8f0]'
                }`}
              >
                REC/PAUSE
              </button>
              <button
                type="button"
                onClick={onRecord}
                className={`flex-1 py-1 text-[7.5px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                  transport.state === 'RECORD'
                    ? 'bg-[#dc2626] text-white border-[#fca5a5]'
                    : 'bg-[#441e22] hover:bg-[#59242a] text-[#fecaca] border-[#7f1d1d]'
                }`}
              >
                ● REC
              </button>
              <button
                type="button"
                data-testid="mt44-rec-mute-btn"
                onClick={() => {
                  if (transport.state !== 'RECORD') {
                    onRecordReady();
                  }
                  patchMt44((prev) => ({ ...prev, recMuteActive: !prev.recMuteActive }));
                }}
                className={`flex-1 py-1 text-[7.5px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                  mt44.recMuteActive
                    ? 'bg-[#b91c1c] text-white border-[#fca5a5]'
                    : 'yamaha-tactile-key text-[#cbd5e1]'
                }`}
                title="REC MUTE físico: borra y graba silencio magnético con ruido CrO2/bias sin ceros digitales"
              >
                {mt44.recMuteActive ? 'MUTE: ON' : 'REC MUTE'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ─── LÍNEA VISUAL DE TRANSPORTE, PISTAS Y AJUSTES DE LOOP (MT44) ─── */}
      {!compact && (
        <div className="px-1 pb-1">
          <TapeTimelinePanel
            cassette={primaryCassette}
            transport={transport}
            subscribeLiveTelemetry={subscribeLiveTelemetry}
            tracks={tracks}
            signalActivity={signalActivity}
            loop={loop}
            loopError={loopError}
            nominalSpeedMetersPerSec={YAMAHA_MT44_CONFIG.tapeSpeed.nominalSpeedMetersPerSec}
            counterDigits={3}
            counterTextOverride={counterDigits}
            onSeekMeters={onSeekMeters}
            onSetLoopIn={onSetLoopIn}
            onSetLoopOut={onSetLoopOut}
            onClearLoop={onClearLoop}
            onToggleLoop={onToggleLoop}
            variant="yamaha"
          />
        </div>
      )}
    </section>
  );
});
