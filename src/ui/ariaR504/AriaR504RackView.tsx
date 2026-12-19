import React, { useMemo } from 'react';
import {
  ARIA_R504_DISPLAY_NAME,
  buildAriaR504CassetteCompatibilityMatrix,
} from '../../machines/ariaR504/AriaR504Config';
import type {
  AriaR504ChannelMode,
  AriaR504MonitorSelect,
  AriaR504SystemSessionExtension,
} from '../../machines/ariaR504/AriaR504Types';
import {
  AriaConcentricOutPanKnob,
  AriaRotaryKnob,
  AriaVuMeter,
  PanelJack,
} from './AriaHardwareControls';

export interface AriaR504RackViewProps {
  state: AriaR504SystemSessionExtension;
  counterDigits?: number;
  transportLabel?: string;
  vuLevels?: readonly [number, number, number, number];
  onChangeState: (next: AriaR504SystemSessionExtension) => void;
  onTransportAction?: (action: 'rew' | 'stop' | 'play' | 'ff' | 'rec' | 'pause' | 'eject' | 'reset-counter') => void;
  onClose?: () => void;
  embedded?: boolean;
  /** Switches embedded rack to a wide 3-tier stacked layout when paired side-by-side with a mixer. */
  compactSideBySide?: boolean;
}

const TRANSPORT_BUTTONS: ReadonlyArray<{
  action: 'rec' | 'pause' | 'rew' | 'stop' | 'play' | 'ff';
  label: string;
  symbol: string;
  isRec?: boolean;
}> = [
  { action: 'rec', label: 'REC', symbol: '●', isRec: true },
  { action: 'pause', label: 'PAUSE', symbol: '❚❚' },
  { action: 'rew', label: 'REW', symbol: '◀◀' },
  { action: 'stop', label: 'STOP', symbol: '■' },
  { action: 'play', label: 'PLAY', symbol: '▶' },
  { action: 'ff', label: 'FF', symbol: '▶▶' },
];

export const AriaR504RackView: React.FC<AriaR504RackViewProps> = ({
  state,
  counterDigits = 0,
  transportLabel = 'STOP',
  vuLevels = [0, 0, 0, 0],
  onChangeState,
  onTransportAction,
  onClose,
  embedded = false,
  compactSideBySide = false,
}) => {
  const cassetteRows = useMemo(() => buildAriaR504CassetteCompatibilityMatrix(), []);
  const selectableProfiles = useMemo(
    () => cassetteRows.filter((r) => r.isSelectable),
    [cassetteRows]
  );

  const updateChannel = (
    idx: 0 | 1 | 2 | 3,
    patch: Partial<AriaR504SystemSessionExtension['channels'][number]>
  ) => {
    const next = structuredClone(state);
    next.channels[idx] = { ...next.channels[idx], ...patch };
    onChangeState(next);
  };

  const digits = String(Math.max(0, Math.min(999, Math.round(counterDigits)))).padStart(3, '0');

  return (
    <div
      className={`flex flex-col w-full bg-[#171615] text-[#e8e5de] select-none overflow-hidden ${
        embedded ? 'p-0 gap-0' : 'h-full p-3 justify-center gap-2'
      }`}
      data-testid="aria-r504-rack-view"
    >
      {/* Clean top utility strip (non-faceplate C.A.S.E. actions) */}
      {!embedded && (
        <div className="mx-auto w-full max-w-[1232px] flex items-center justify-between border border-[#34322f] bg-[#201f1d] px-3 py-1.5 gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-display text-xs font-bold tracking-[0.06em] whitespace-nowrap">
              {ARIA_R504_DISPLAY_NAME}
            </span>
            <span className="text-[10px] font-mono text-[#a39e95] whitespace-nowrap truncate">
              · 3¾ ips · 9,525 cm/s · High Bias CrO₂ 70 µs · Aria NR (Fixed Active · APPROX)
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <select
              aria-label="Perfil Compact Cassette"
              className="border border-[#4c4944] bg-[#161513] px-2 py-0.5 font-mono text-[10px] text-[#e8e5de]"
              value={state.activeCassetteProfileId}
              onChange={(e) => onChangeState({ ...state, activeCassetteProfileId: e.target.value })}
            >
              {selectableProfiles.map((row) => (
                <option key={row.profileId} value={row.profileId}>
                  {row.displayName} [{row.status === 'COMPATIBLE' ? 'REF' : 'CrO2'}]
                </option>
              ))}
            </select>
            {onClose && (
              <button
                type="button"
                className="border border-[#5c5851] bg-[#2e2c29] px-2.5 py-0.5 font-mono text-[10px] text-[#f0ede6] whitespace-nowrap cursor-pointer"
                onClick={onClose}
              >
                VOLVER
              </button>
            )}
          </div>
        </div>
      )}

      {/* Authentic 3U Rack Faceplate matching attached photo ARIA_STUDIORACK_IIII */}
      <div
        className={`mx-auto w-full ${
          embedded ? 'max-w-full' : 'max-w-[1232px]'
        } border-2 border-[#252320] bg-[#46423d] relative flex`}
      >
        {/* Left Rack Ear with mounting notches */}
        <div
          className={`${embedded ? 'w-[18px]' : 'w-[26px]'} shrink-0 bg-[#3f3c37] border-r border-[#2b2926] flex flex-col justify-between items-center py-4`}
        >
          <div className="w-3.5 h-2.5 bg-[#171615] border border-[#2b2926]" />
          <div className="w-2.5 h-2.5 rounded-full bg-[#24221f] border border-[#5e5a54]" />
          <div className="w-3.5 h-2.5 bg-[#171615] border border-[#2b2926]" />
        </div>

        {/* Main Aluminum Faceplate Area */}
        {compactSideBySide ? (
          <div className="flex-1 min-w-0 flex flex-col px-2 py-1.5 gap-1.5">
            {/* Tier 1: Brand + Cassette Door (left) | 4 Large Amber Analog VU Meters (right) */}
            <div className="grid grid-cols-[1.15fr_1.85fr] gap-2 items-stretch">
              <div className="flex flex-col justify-between gap-1 min-w-0">
                <div className="flex items-baseline gap-1.5 px-0.5 flex-wrap">
                  <span className="inline-flex items-center gap-1 font-display text-[13px] font-bold tracking-[0.05em] text-[#f2efe8] leading-none">
                    <svg viewBox="0 0 24 14" className="w-4 h-2.5 shrink-0">
                      <polygon points="1,13 8,1 13,13" fill="#f2efe8" />
                      <polygon points="10,13 15,3 22,13" fill="#d0ccc4" />
                    </svg>
                    ARIA
                  </span>
                  <span className="font-display text-[10px] font-bold tracking-[0.03em] text-[#f2efe8] leading-none whitespace-nowrap">
                    STUDIOTRACK <span className="border border-[#f2efe8] px-[2px] text-[7.5px]">IIII</span>
                  </span>
                  <span className="font-mono text-[11px] font-bold text-[#e6e2da] leading-none">R504</span>
                </div>

                <div className="flex items-stretch gap-1.5 flex-1 min-h-0">
                  <div className="flex flex-col items-center justify-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onTransportAction?.('eject')}
                      className="w-6 h-5 bg-[#b8b5ae] border border-[#22201d] active:bg-[#9c9992] cursor-pointer"
                      title="Eject cassette"
                    />
                    <span className="font-sans text-[6.5px] font-bold tracking-[0.04em] text-[#ebe8e1] leading-none">
                      EJECT
                    </span>
                  </div>
                  <div className="flex-1 min-w-0 border-2 border-[#23211f] bg-[#1b1c1c] px-1.5 py-1 flex flex-col justify-between h-[66px]">
                    <div className="flex items-center justify-between flex-1 gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-[#6f6c66] border border-[#2b2926] shrink-0" />
                      <div className="flex-1 min-w-0 flex flex-col items-center justify-center border border-[#323334] bg-[#222324] px-1.5 py-0.5 gap-0.5">
                        <div className="flex items-center justify-between w-full px-1">
                          <span className="w-5 h-5 rounded-full border-2 border-[#75726b] bg-[#131314]" />
                          <span className="flex-1 mx-1.5 h-[1.5px] bg-[#5e5c57]" />
                          <span className="w-5 h-5 rounded-full border-2 border-[#75726b] bg-[#131314]" />
                        </div>
                        <span className="font-mono text-[6.5px] text-[#d7d3cb] leading-none truncate w-full text-center">
                          9.5 cm/s · 4-CH · CrO₂ 70 µs
                        </span>
                      </div>
                      <span className="w-2 h-2 rounded-full bg-[#6f6c66] border border-[#2b2926] shrink-0" />
                    </div>
                    <div className="flex items-center justify-between px-0.5 pt-[1px]">
                      <span className="font-mono text-[6.5px] text-[#b3aea4] uppercase truncate">
                        {state.activeCassetteProfileId}
                      </span>
                      <span className="font-mono text-[7px] text-[#dcd8cf] shrink-0">──▸</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-1.5 min-w-0 items-center">
                {state.channels.map((ch, idx) => (
                  <div key={ch.channelNumber} className="flex flex-col items-center gap-0.5 min-w-0">
                    <AriaVuMeter level={vuLevels[idx] ?? 0} trackNumber={ch.channelNumber} />
                    <div className="w-full flex items-center gap-1">
                      <span className="flex-1 h-[1.5px] bg-[#eae7df]" />
                      <span className="font-mono text-[9.5px] font-bold text-[#f4f1ea] leading-none whitespace-nowrap">
                        TRK {ch.channelNumber}
                      </span>
                      <span className="flex-1 h-[1.5px] bg-[#eae7df]" />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Tier 2: Counter / Monitor / Power + 6 Big Transport Buttons (left) | Pitch / Mon / Out + Phones (right) */}
            <div className="grid grid-cols-[1.35fr_1fr] gap-2 border-t border-[#383530] pt-1.5 items-stretch">
              <div className="flex flex-col justify-between gap-1.5 min-w-0">
                <div className="flex items-center justify-between gap-1.5 min-w-0">
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        onChangeState({ ...state, memoryStopEnabled: !state.memoryStopEnabled })
                      }
                      className={`px-1.5 h-5 border border-[#1f1e1b] font-sans text-[6.5px] font-bold text-[#191816] cursor-pointer whitespace-nowrap ${
                        state.memoryStopEnabled ? 'bg-[#d89d50]' : 'bg-[#a9a59d]'
                      }`}
                      title="MEMORY STOP: detiene REW al llegar a 000"
                    >
                      MEM
                    </button>
                    <div className="bg-[#0e0d0c] border border-[#2c2a27] px-2 py-0.5 font-mono text-[13px] font-bold tracking-[0.16em] text-[#f0ede6] tabular-nums leading-none">
                      {digits}
                    </div>
                    <button
                      type="button"
                      onClick={() => onTransportAction?.('reset-counter')}
                      className="px-1.5 h-5 bg-[#9f9c95] border border-[#1e1d1a] font-sans text-[6.5px] font-bold text-[#191816] active:bg-[#7d7a74] cursor-pointer whitespace-nowrap"
                      title="Resetear contador a 000"
                    >
                      RST
                    </button>
                  </div>

                  <div className="grid grid-cols-5 gap-0.5 flex-1 min-w-0 max-w-[160px]">
                    {(['mix', 1, 2, 3, 4] as AriaR504MonitorSelect[]).map((sel) => {
                      const active = state.monitorSelect === sel;
                      return (
                        <button
                          key={String(sel)}
                          type="button"
                          onClick={() => onChangeState({ ...state, monitorSelect: sel })}
                          className={`h-5 border border-[#1f1e1b] font-mono text-[7px] font-bold text-[#191816] cursor-pointer leading-none ${
                            active ? 'bg-[#d89d50]' : 'bg-[#a9a59e]'
                          }`}
                          title={sel === 'mix' ? 'Monitorizar mezcla estéreo' : `Monitorizar pista ${sel} (mono)`}
                        >
                          {sel === 'mix' ? 'M' : sel}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-end gap-1.5 min-w-0">
                  <div className="flex flex-col items-center gap-0.5 shrink-0">
                    <span className="font-sans text-[6.5px] font-bold text-[#e6e3dc] leading-none">
                      PWR
                    </span>
                    <button
                      type="button"
                      onClick={() => onChangeState({ ...state, powerOn: !state.powerOn })}
                      className="w-6 h-6 border border-[#1d1c19] bg-[#9c9992] flex items-end justify-center p-[2px] cursor-pointer"
                      title={state.powerOn ? 'Apagar unidad' : 'Encender unidad'}
                    >
                      <span
                        className={`w-full h-1.5 ${state.powerOn ? 'bg-[#c9382c]' : 'bg-[#3c3833]'}`}
                      />
                    </button>
                  </div>

                  <div className="grid grid-cols-6 gap-1 flex-1 min-w-0">
                    {TRANSPORT_BUTTONS.map((btn) => {
                      const active = transportLabel.toUpperCase().startsWith(btn.label);
                      return (
                        <div key={btn.action} className="flex flex-col items-center gap-[1px] min-w-0">
                          <span className="font-sans text-[6.5px] font-bold text-[#e6e3dc] leading-none whitespace-nowrap">
                            {btn.label}
                          </span>
                          <button
                            type="button"
                            onClick={() => onTransportAction?.(btn.action)}
                            className={`w-full h-6 border border-[#1c1b18] cursor-pointer flex items-center justify-center font-mono text-[9px] font-bold leading-none ${
                              active
                                ? btn.isRec
                                  ? 'bg-[#b5372d] text-white'
                                  : 'bg-[#d89d50] text-[#171615]'
                                : 'bg-[#b3b0a8] text-[#1c1b18]'
                            }`}
                            title={btn.label}
                          >
                            {btn.symbol}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-around gap-1 border-l border-[#35322e] pl-2 min-w-0">
                <AriaRotaryKnob
                  label="PITCH"
                  labelClassName="text-[7px] font-bold"
                  value={state.pitchFraction}
                  min={-0.1}
                  max={0.1}
                  defaultValue={0}
                  step={0.005}
                  size={38}
                  capColor="silver"
                  centerTick
                  title={`PITCH ±10%: ${(state.pitchFraction * 100).toFixed(1)}%`}
                  onChange={(pitchFraction) => onChangeState({ ...state, pitchFraction })}
                />
                <AriaRotaryKnob
                  label="MONITOR"
                  labelClassName="text-[7px] font-bold"
                  value={state.monitorLevel}
                  min={0}
                  max={1}
                  defaultValue={0.75}
                  size={38}
                  capColor="silver"
                  title={`MONITOR / PHONES: ${Math.round(state.monitorLevel * 100)}%`}
                  onChange={(monitorLevel) => onChangeState({ ...state, monitorLevel })}
                />
                <AriaRotaryKnob
                  label="OUTPUT"
                  labelClassName="text-[7px] font-bold"
                  value={state.outputLevel}
                  min={0}
                  max={1}
                  defaultValue={0.75}
                  size={38}
                  capColor="silver"
                  title={`OUTPUT MIXDOWN: ${Math.round(state.outputLevel * 100)}%`}
                  onChange={(outputLevel) => onChangeState({ ...state, outputLevel })}
                />
                <div className="flex flex-col items-center gap-1 shrink-0">
                  <div className="flex items-center gap-1">
                    <PanelJack size="sm" title='PHONES 1 (1/4")' />
                    <PanelJack size="sm" title='PHONES 2 (1/4")' />
                  </div>
                  <span className="font-sans text-[6.5px] font-bold tracking-[0.05em] text-[#e6e3dc] leading-none">
                    PHONES
                  </span>
                </div>
              </div>
            </div>

            {/* Tier 3: 4 Wide Track Channel Strips (side-by-side INPUT & OUT·PAN concentric knobs) */}
            <div className="grid grid-cols-4 gap-1.5 border-t border-[#383530] pt-1.5">
              {state.channels.map((ch, rawIdx) => {
                const idx = rawIdx as 0 | 1 | 2 | 3;
                return (
                  <div
                    key={ch.channelNumber}
                    className="flex flex-col justify-between items-center border-x border-[#e6e3dc]/45 px-1.5 py-1 gap-1 min-w-0"
                    data-testid={`r504-channel-${ch.channelNumber}`}
                  >
                    {/* REC | PLAY | SEND slide switch */}
                    <div className="w-full flex flex-col items-center gap-[1px]">
                      <div className="grid grid-cols-3 w-full text-center font-sans text-[7px] font-bold text-[#ebe8e1] leading-none">
                        <span className={ch.mode === 'rec' ? 'text-[#f19b92]' : ''}>REC</span>
                        <span className={ch.mode === 'play' ? 'text-[#a8deb8]' : ''}>PLAY</span>
                        <span className={ch.mode === 'send' ? 'text-[#f2c879]' : ''}>SEND</span>
                      </div>
                      <div className="grid grid-cols-3 w-full bg-[#191816] border border-[#2b2926] p-[1.5px] gap-[1.5px]">
                        {(['rec', 'play', 'send'] as AriaR504ChannelMode[]).map((m) => {
                          const active = ch.mode === m;
                          return (
                            <button
                              key={m}
                              type="button"
                              onClick={() => updateChannel(idx, { mode: m })}
                              className={`h-4 cursor-pointer ${
                                active
                                  ? m === 'rec'
                                    ? 'bg-[#b5372d]'
                                    : m === 'send'
                                    ? 'bg-[#c9953e]'
                                    : 'bg-[#d0cdc5]'
                                  : 'bg-[#2a2825]'
                              }`}
                              title={`Canal ${ch.channelNumber}: ${m.toUpperCase()}`}
                            />
                          );
                        })}
                      </div>
                    </div>

                    {/* Side-by-side INPUT knob + Concentric OUT·PAN dual silver knob */}
                    <div className="w-full flex items-center justify-around gap-1">
                      <AriaRotaryKnob
                        label="INPUT"
                        labelClassName="text-[7px] font-bold"
                        value={ch.inputLevel}
                        min={0}
                        max={1}
                        defaultValue={0.72}
                        size={38}
                        capColor="silver"
                        title={`CH ${ch.channelNumber} INPUT: ${Math.round(ch.inputLevel * 100)}%`}
                        onChange={(inputLevel) => updateChannel(idx, { inputLevel })}
                      />
                      <div className="flex flex-col items-center gap-[1px]">
                        <span className="font-sans text-[6.5px] font-bold text-[#e6e3dc] leading-none whitespace-nowrap">
                          OUT · PAN
                        </span>
                        <AriaConcentricOutPanKnob
                          outValue={ch.outputLevel}
                          panValue={ch.pan}
                          panLockedCenter={ch.mode === 'send'}
                          size={50}
                          labelClassName="text-[7.5px] font-semibold"
                          onChangeOut={(outputLevel) => updateChannel(idx, { outputLevel })}
                          onChangePan={(pan) => updateChannel(idx, { pan })}
                        />
                      </div>
                    </div>

                    {/* Front MIC / LINE 1/4" jacks */}
                    <div className="w-full flex items-center justify-around">
                      <PanelJack
                        size="sm"
                        label="MIC"
                        labelClassName="text-[6.5px] font-bold"
                        active={ch.inputSource === 'mic'}
                        title={`CH ${ch.channelNumber}: entrada MIC`}
                        onClick={() => updateChannel(idx, { inputSource: 'mic' })}
                      />
                      <PanelJack
                        size="sm"
                        label="LINE"
                        labelClassName="text-[6.5px] font-bold"
                        active={ch.inputSource === 'line'}
                        title={`CH ${ch.channelNumber}: entrada LINE`}
                        onClick={() => updateChannel(idx, { inputSource: 'line' })}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
        <div className={`flex-1 min-w-0 flex flex-col ${embedded ? 'px-2 py-1.5 gap-1.5' : 'px-3.5 py-3 gap-2.5'}`}>
          {/* Top Brand + 4 Track VU Row */}
          <div
            className={`grid items-stretch ${
              embedded ? 'grid-cols-[1.25fr_1.05fr_2.1fr] gap-2' : 'grid-cols-12 gap-2.5'
            }`}
          >
            {/* Left-Center: ARIA Logo + Cassette Door + Eject */}
            <div className={`${embedded ? '' : 'col-span-4'} flex flex-col justify-between gap-1.5 min-w-0`}>
              {/* Brand silkscreen matching photo */}
              <div className={`flex items-baseline pt-0.5 px-0.5 ${embedded ? 'gap-1.5 flex-wrap' : 'gap-2'}`}>
                <span className={`inline-flex items-center gap-1 font-display font-bold tracking-[0.05em] text-[#f2efe8] leading-none ${embedded ? 'text-[15px]' : 'text-lg'}`}>
                  <svg viewBox="0 0 24 14" className={`${embedded ? 'w-4 h-3' : 'w-6 h-4'} shrink-0`}>
                    <polygon points="1,13 8,1 13,13" fill="#f2efe8" />
                    <polygon points="10,13 15,3 22,13" fill="#d0ccc4" />
                  </svg>
                  ARIA
                </span>
                <span className={`font-display font-bold tracking-[0.03em] text-[#f2efe8] leading-none whitespace-nowrap ${embedded ? 'text-[11.5px]' : 'text-base'}`}>
                  STUDIOTRACK <span className={`border border-[#f2efe8] px-[2px] ${embedded ? 'text-[8.5px]' : 'text-[11px]'}`}>IIII</span>
                </span>
                <span className={`font-mono font-bold text-[#e6e2da] leading-none ${embedded ? 'text-[13px]' : 'text-base'}`}>R504</span>
              </div>

              {/* EJECT + Smoked Cassette Bay Window */}
              <div className="flex items-start gap-1.5 flex-1 min-h-0">
                <div className="flex flex-col items-center gap-1 pt-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onTransportAction?.('eject')}
                    className={`${embedded ? 'w-6 h-5' : 'w-8 h-7'} bg-[#b8b5ae] border border-[#22201d] active:bg-[#9c9992] cursor-pointer`}
                    title="Eject cassette"
                  />
                  <span className="font-sans text-[7.5px] font-bold tracking-[0.05em] text-[#ebe8e1]">
                    EJECT
                  </span>
                </div>

                {/* Dark smoked cassette door with screws and authentic 2-note text */}
                <div className={`flex-1 min-w-0 border-2 border-[#23211f] bg-[#1b1c1c] p-1 flex flex-col justify-between ${embedded ? 'h-[116px]' : 'h-[148px]'}`}>
                  <div className="flex items-center justify-between flex-1 px-1 gap-1.5">
                    {/* Left door screw */}
                    <span className="w-2.5 h-2.5 rounded-full bg-[#6f6c66] border border-[#2b2926] shrink-0" />
                    {/* Cassette reels + printed warning silkscreen */}
                    <div className="flex-1 min-w-0 flex flex-col items-center justify-center border border-[#323334] bg-[#222324] px-2 py-1.5 gap-1.5">
                      <div className="flex items-center justify-between w-full px-2">
                        <span className="w-6 h-6 rounded-full border-2 border-[#75726b] bg-[#131314]" />
                        <span className="flex-1 mx-2 h-[1.5px] bg-[#5e5c57]" />
                        <span className="w-6 h-6 rounded-full border-2 border-[#75726b] bg-[#131314]" />
                      </div>
                      <div className="font-sans text-[7.5px] leading-[1.25] text-[#e0ddd6] text-left w-full">
                        <div>1. Tape speed 9.5cm/s. 4-channel only.</div>
                        <div>2. C-120 not recommended. Use C-60/C-90 CrO₂ (70 µs).</div>
                      </div>
                    </div>
                    {/* Right door screw */}
                    <span className="w-2.5 h-2.5 rounded-full bg-[#6f6c66] border border-[#2b2926] shrink-0" />
                  </div>
                  <div className="flex items-center justify-between px-2 pt-0.5">
                    <span className="font-mono text-[7.5px] text-[#b3aea4] uppercase">
                      {state.activeCassetteProfileId}
                    </span>
                    <span className="font-mono text-[8px] text-[#dcd8cf]">─────▸</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Center Strip: Memory Stop, Counter/Reset, Pitch Cont, Monitor Selectors */}
            <div className={`${embedded ? '' : 'col-span-2'} flex flex-col justify-between border-x border-[#35322e] ${embedded ? 'px-1.5' : 'px-2.5'} py-0.5 gap-1 min-w-0`}>
              {/* Upper row: Memory Stop + Pitch Cont */}
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex flex-col items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeState({ ...state, memoryStopEnabled: !state.memoryStopEnabled })
                    }
                    className={`w-8 h-5 border border-[#1f1e1b] cursor-pointer ${
                      state.memoryStopEnabled ? 'bg-[#d89d50]' : 'bg-[#a9a59d]'
                    }`}
                    title="MEMORY STOP: detiene REW al llegar a 000"
                  />
                  <span className="font-sans text-[7.5px] font-bold text-[#eae7df] leading-none text-center">
                    MEM STOP
                  </span>
                </div>

                <AriaRotaryKnob
                  label="PITCH CONT"
                  labelClassName="text-[7.5px] font-bold"
                  value={state.pitchFraction}
                  min={-0.1}
                  max={0.1}
                  defaultValue={0}
                  step={0.005}
                  size={embedded ? 42 : 52}
                  capColor="silver"
                  centerTick
                  title={`PITCH ±10%: ${(state.pitchFraction * 100).toFixed(1)}%`}
                  onChange={(pitchFraction) => onChangeState({ ...state, pitchFraction })}
                />
              </div>

              {/* Middle row: 3-digit Counter + Reset */}
              <div className="flex items-center justify-between gap-2 px-0.5">
                <div className="flex flex-col items-center gap-0.5">
                  <div className="bg-[#0e0d0c] border border-[#2c2a27] px-2.5 py-0.5 font-mono text-base font-bold tracking-[0.2em] text-[#f0ede6] tabular-nums leading-none">
                    {digits}
                  </div>
                  <span className="font-sans text-[7px] font-bold text-[#d7d4cc] leading-none">
                    COUNTER
                  </span>
                </div>

                <div className="flex flex-col items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => onTransportAction?.('reset-counter')}
                    className="w-7 h-4 bg-[#9f9c95] border border-[#1e1d1a] active:bg-[#7d7a74] cursor-pointer"
                    title="Resetear contador a 000"
                  />
                  <span className="font-sans text-[7px] font-bold text-[#d7d4cc] leading-none">
                    RESET
                  </span>
                </div>
              </div>

              {/* Monitor selector bracket: MIX · 1 · 2 · 3 · 4 */}
              <div className="flex flex-col items-center gap-0.5">
                <div className="w-full flex items-center gap-1">
                  <span className="flex-1 h-[1.5px] bg-[#dad7cf]" />
                  <span className="font-sans text-[7.5px] font-bold tracking-[0.06em] text-[#ece9e2]">
                    MONITOR
                  </span>
                  <span className="flex-1 h-[1.5px] bg-[#dad7cf]" />
                </div>
                <div className="grid grid-cols-5 gap-1 w-full">
                  {(['mix', 1, 2, 3, 4] as AriaR504MonitorSelect[]).map((sel) => {
                    const active = state.monitorSelect === sel;
                    return (
                      <div key={String(sel)} className="flex flex-col items-center gap-[2px]">
                        <span className="font-mono text-[8px] font-bold text-[#e5e2db] leading-none">
                          {sel === 'mix' ? 'MIX' : sel}
                        </span>
                        <button
                          type="button"
                          onClick={() => onChangeState({ ...state, monitorSelect: sel })}
                          className={`w-full h-6 border border-[#1f1e1b] cursor-pointer ${
                            active ? 'bg-[#d89d50]' : 'bg-[#a9a59e]'
                          }`}
                          title={sel === 'mix' ? 'Monitorizar mezcla estéreo' : `Monitorizar pista ${sel} (mono)`}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right Half: 4 Warm Amber Analog VU Meters + TRACK 1..4 Brackets */}
            <div className={`${embedded ? 'gap-1.5' : 'col-span-6 gap-2.5'} grid grid-cols-4 min-w-0 items-center`}>
              {state.channels.map((ch, idx) => (
                <div key={ch.channelNumber} className="flex flex-col items-center gap-1">
                  <AriaVuMeter level={vuLevels[idx] ?? 0} trackNumber={ch.channelNumber} />
                  <div className="w-full flex items-center gap-1 pt-0.5">
                    <span className="flex-1 h-[1.5px] bg-[#eae7df]" />
                    <div className="flex flex-col items-center leading-none">
                      <span className="font-sans text-[7px] font-bold tracking-[0.06em] text-[#eae7df]">
                        TRACK
                      </span>
                      <span className="font-mono text-sm font-bold text-[#f4f1ea] leading-none">
                        {ch.channelNumber}
                      </span>
                    </div>
                    <span className="flex-1 h-[1.5px] bg-[#eae7df]" />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Lower Half of Faceplate: Power/Transport | Monitor/Output/Phones | 4 Track Controls */}
          <div
            className={`grid items-stretch pt-1 border-t border-[#383530] ${
              embedded ? 'grid-cols-[1.25fr_1.05fr_2.1fr] gap-2' : 'grid-cols-12 gap-2.5'
            }`}
          >
            {/* Far Left & Under Cassette: POWER + 6 silver mechanical transport buttons */}
            <div className={`${embedded ? 'gap-1.5 px-0.5' : 'col-span-4 gap-3 px-1.5'} flex items-end justify-between pb-1 pt-1.5 min-w-0`}>
              <div className="flex flex-col items-center gap-1 shrink-0">
                <span className="font-sans text-[7.5px] font-bold text-[#e6e3dc] leading-none">
                  POWER
                </span>
                <button
                  type="button"
                  onClick={() => onChangeState({ ...state, powerOn: !state.powerOn })}
                  className={`${embedded ? 'w-7 h-7' : 'w-9 h-9'} border border-[#1d1c19] bg-[#9c9992] flex items-end justify-center p-[2.5px] cursor-pointer`}
                  title={state.powerOn ? 'Apagar unidad' : 'Encender unidad'}
                >
                  <span
                    className={`w-full h-2 ${state.powerOn ? 'bg-[#c9382c]' : 'bg-[#3c3833]'}`}
                  />
                </button>
              </div>

              <div className="flex-1 flex flex-col gap-1 min-w-0">
                <div className={`grid grid-cols-6 ${embedded ? 'gap-1' : 'gap-1.5'}`}>
                  {TRANSPORT_BUTTONS.map((btn) => {
                    const active = transportLabel.toUpperCase().startsWith(btn.label);
                    return (
                      <div key={btn.action} className="flex flex-col items-center gap-[2px] min-w-0">
                        <span
                          className={`font-sans font-bold text-[#e6e3dc] leading-none whitespace-nowrap ${
                            embedded ? 'text-[6.5px] tracking-tight' : 'text-[8.5px]'
                          }`}
                        >
                          {btn.label}
                        </span>
                        <span
                          className={`font-mono text-[8.5px] font-bold leading-none ${
                            btn.isRec ? 'text-[#e06a5f]' : 'text-[#d4d1c9]'
                          }`}
                        >
                          {btn.symbol}
                        </span>
                        <button
                          type="button"
                          onClick={() => onTransportAction?.(btn.action)}
                          className={`w-full h-7 border border-[#1c1b18] cursor-pointer ${
                            active
                              ? btn.isRec
                                ? 'bg-[#b5372d]'
                                : 'bg-[#d89d50]'
                              : 'bg-[#b3b0a8]'
                          }`}
                          title={btn.label}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Center Lower: MONITOR / OUTPUT knobs + twin PHONES jacks */}
            <div className={`${embedded ? 'px-1' : 'col-span-2 px-2.5'} flex flex-col justify-between border-x border-[#35322f] pb-1 pt-1 gap-1.5 min-w-0`}>
              <div className="flex items-center justify-around pt-0.5">
                <AriaRotaryKnob
                  label="MONITOR"
                  labelClassName="text-[8px] font-bold"
                  value={state.monitorLevel}
                  min={0}
                  max={1}
                  defaultValue={0.75}
                  size={embedded ? 44 : 52}
                  capColor="silver"
                  title={`MONITOR / PHONES: ${Math.round(state.monitorLevel * 100)}%`}
                  onChange={(monitorLevel) => onChangeState({ ...state, monitorLevel })}
                />
                <AriaRotaryKnob
                  label="OUTPUT"
                  labelClassName="text-[8px] font-bold"
                  value={state.outputLevel}
                  min={0}
                  max={1}
                  defaultValue={0.75}
                  size={embedded ? 44 : 52}
                  capColor="silver"
                  title={`OUTPUT MIXDOWN: ${Math.round(state.outputLevel * 100)}%`}
                  onChange={(outputLevel) => onChangeState({ ...state, outputLevel })}
                />
              </div>

              <div className="flex flex-col items-center gap-0.5">
                <div className="flex items-center justify-around w-full px-1">
                  <PanelJack size="md" title='PHONES 1 (1/4")' />
                  <PanelJack size="md" title='PHONES 2 (1/4")' />
                </div>
                <div className="w-full flex items-center gap-1">
                  <span className="flex-1 h-[1.5px] bg-[#dad7cf]" />
                  <span className="font-sans text-[7.5px] font-bold tracking-[0.06em] text-[#e6e3dc]">
                    PHONES
                  </span>
                  <span className="flex-1 h-[1.5px] bg-[#dad7cf]" />
                </div>
              </div>
            </div>

            {/* Right Lower: 4 Track Strips (REC/PLAY/SEND slide switch, INPUT, OUT·PAN concentric, MIC/LINE jacks) */}
            <div className={`${embedded ? 'gap-1' : 'col-span-6 gap-2.5'} grid grid-cols-4 min-w-0 pt-0.5`}>
              {state.channels.map((ch, rawIdx) => {
                const idx = rawIdx as 0 | 1 | 2 | 3;
                return (
                  <div
                    key={ch.channelNumber}
                    className={`flex flex-col justify-between items-center border-x border-[#e6e3dc]/45 pb-1 pt-0.5 ${
                      embedded ? 'px-1 gap-1.5' : 'px-2 gap-2'
                    }`}
                    data-testid={`r504-channel-${ch.channelNumber}`}
                  >
                    {/* Horizontal 3-position mechanical slide switch: REC | PLAY | SEND */}
                    <div className="w-full flex flex-col items-center gap-[2px]">
                      <div className="grid grid-cols-3 w-full text-center font-sans text-[7.5px] font-bold text-[#ebe8e1] leading-none">
                        <span className={ch.mode === 'rec' ? 'text-[#f19b92]' : ''}>REC</span>
                        <span className={ch.mode === 'play' ? 'text-[#a8deb8]' : ''}>PLAY</span>
                        <span className={ch.mode === 'send' ? 'text-[#f2c879]' : ''}>SEND</span>
                      </div>
                      <div className="grid grid-cols-3 w-full bg-[#191816] border border-[#2b2926] p-[2px] gap-[2px]">
                        {(['rec', 'play', 'send'] as AriaR504ChannelMode[]).map((m) => {
                          const active = ch.mode === m;
                          return (
                            <button
                              key={m}
                              type="button"
                              onClick={() => updateChannel(idx, { mode: m })}
                              className={`h-5 cursor-pointer ${
                                active
                                  ? m === 'rec'
                                    ? 'bg-[#b5372d]'
                                    : m === 'send'
                                    ? 'bg-[#c9953e]'
                                    : 'bg-[#d0cdc5]'
                                  : 'bg-[#2a2825]'
                              }`}
                              title={`Canal ${ch.channelNumber}: ${m.toUpperCase()}`}
                            />
                          );
                        })}
                      </div>
                    </div>

                    {/* INPUT silver knob + Concentric OUT·PAN dual silver knob */}
                    <div
                      className={`w-full flex items-center justify-around ${
                        embedded ? 'flex-col gap-1' : 'flex-row gap-1.5'
                      }`}
                    >
                      <AriaRotaryKnob
                        label="INPUT"
                        labelClassName="text-[8px] font-bold"
                        value={ch.inputLevel}
                        min={0}
                        max={1}
                        defaultValue={0.72}
                        size={embedded ? 44 : 52}
                        capColor="silver"
                        title={`CH ${ch.channelNumber} INPUT: ${Math.round(ch.inputLevel * 100)}%`}
                        onChange={(inputLevel) => updateChannel(idx, { inputLevel })}
                      />
                      <div className="flex flex-col items-center gap-[1px]">
                        <span className="font-sans text-[8px] font-bold text-[#e6e3dc] leading-none whitespace-nowrap">
                          OUT · PAN
                        </span>
                        <AriaConcentricOutPanKnob
                          outValue={ch.outputLevel}
                          panValue={ch.pan}
                          panLockedCenter={ch.mode === 'send'}
                          size={embedded ? 60 : 76}
                          labelClassName="text-[8.5px] font-semibold"
                          onChangeOut={(outputLevel) => updateChannel(idx, { outputLevel })}
                          onChangePan={(pan) => updateChannel(idx, { pan })}
                        />
                      </div>
                    </div>

                    {/* Front MIC / LINE 1/4" jacks (clickable source selector) */}
                    <div className="w-full flex items-center justify-around pt-0.5">
                      <PanelJack
                        size="md"
                        label="MIC"
                        labelClassName="text-[7.5px] font-bold"
                        active={ch.inputSource === 'mic'}
                        title={`CH ${ch.channelNumber}: entrada MIC`}
                        onClick={() => updateChannel(idx, { inputSource: 'mic' })}
                      />
                      <PanelJack
                        size="md"
                        label="LINE"
                        labelClassName="text-[7.5px] font-bold"
                        active={ch.inputSource === 'line'}
                        title={`CH ${ch.channelNumber}: entrada LINE`}
                        onClick={() => updateChannel(idx, { inputSource: 'line' })}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        )}

        {/* Right Rack Ear with mounting notches */}
        <div
          className={`${embedded ? 'w-[18px]' : 'w-[26px]'} shrink-0 bg-[#3f3c37] border-l border-[#2b2926] flex flex-col justify-between items-center py-4`}
        >
          <div className="w-3.5 h-2.5 bg-[#171615] border border-[#2b2926]" />
          <div className="w-2.5 h-2.5 rounded-full bg-[#24221f] border border-[#5e5a54]" />
          <div className="w-3.5 h-2.5 bg-[#171615] border border-[#2b2926]" />
        </div>
      </div>

      {/* Compact rear-panel controls row (U-Joint FX loops + Remote Footswitch + jack summary) */}
      {!embedded && (
        <div className="mx-auto w-full max-w-[1232px] flex items-center justify-between border border-[#34322f] bg-[#201f1d] px-3 py-1.5 gap-3">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[9.5px] font-bold text-[#c7c2b9] whitespace-nowrap">
              FX LOOPS (U-JOINT RCA):
            </span>
            {state.channels.map((ch, rawIdx) => {
              const idx = rawIdx as 0 | 1 | 2 | 3;
              return (
                <button
                  key={ch.channelNumber}
                  type="button"
                  onClick={() =>
                    updateChannel(idx, {
                      loop: { ...ch.loop, uJointBridged: !ch.loop.uJointBridged },
                    })
                  }
                  className={`px-2 py-0.5 border font-mono text-[9.5px] cursor-pointer whitespace-nowrap ${
                    ch.loop.uJointBridged
                      ? 'border-[#4b6f56] bg-[#1f3025] text-[#c5e2cd]'
                      : 'border-[#c9953e] bg-[#4c3818] text-[#f5dfb3]'
                  }`}
                >
                  CH {ch.channelNumber}: {ch.loop.uJointBridged ? 'BRIDGED' : 'INSERTED'}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onChangeState({ ...state, footswitchClosed: !state.footswitchClosed })}
              className={`px-2.5 py-0.5 border font-mono text-[9.5px] cursor-pointer whitespace-nowrap ${
                state.footswitchClosed
                  ? 'border-[#c9382c] bg-[#6e211a] text-white'
                  : 'border-[#4d4a44] bg-[#272522] text-[#d4d0c8]'
              }`}
            >
              FOOTSWITCH (NO): {state.footswitchClosed ? 'CLOSED' : 'OPEN'}
            </button>
            <span className="font-mono text-[9px] text-[#9b968e] whitespace-nowrap">
              4× LINE OUT (RCA) · SIN EQ · ARIA NR FIJO
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
