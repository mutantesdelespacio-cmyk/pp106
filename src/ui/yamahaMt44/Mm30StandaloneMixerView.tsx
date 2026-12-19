import React from 'react';
import type { EngineLiveTelemetry } from '../../engine/AudioEngine';
import type { StageMeterTelemetry } from '../../dsp/metering/ChannelMeter';
import {
  type Mm30ChannelState,
  type Mm30SessionState,
} from '../../machines/yamahaMt44/Mm30MixerUnit';
import {
  Mm30ChannelsPanel,
  Mm30MasterSectionPanel,
} from './Mm30AuthenticConsole';

export interface Mm30StandaloneMixerViewProps {
  state: Mm30SessionState;
  onChangeState: (next: Mm30SessionState) => void;
  embedded?: boolean;
  onClose?: () => void;
  pairedRecorderLabel?: string;
  mixerBaySlot?: React.ReactNode;
  masterMeters?: readonly [StageMeterTelemetry, StageMeterTelemetry];
  masterPreFaderMeters?: readonly [StageMeterTelemetry, StageMeterTelemetry];
  channelOverloadLeds?: readonly boolean[];
  subscribeLiveTelemetry?: (cb: (live: EngineLiveTelemetry) => void) => () => void;
  onSetPhonesLevel?: (level: number) => void;
  onAutomationTouch?: (target: string, touched: boolean) => void;
}

/**
 * Vista compartida del **YAMAHA MM30 Portable Mixer (1983)**.
 * Reutiliza exactamente los paneles físicos auténticos (`Mm30ChannelsPanel` y
 * `Mm30MasterSectionPanel`) desarrollados originalmente para Yamaha MT44, sin
 * controles genéricos ni versiones visuales duplicadas.
 */
export const Mm30StandaloneMixerView: React.FC<Mm30StandaloneMixerViewProps> = ({
  state,
  onChangeState,
  embedded = false,
  onClose,
  pairedRecorderLabel,
  mixerBaySlot,
  masterMeters,
  masterPreFaderMeters,
  channelOverloadLeds,
  subscribeLiveTelemetry,
  onSetPhonesLevel,
  onAutomationTouch,
}) => {
  const handleUpdateChannel = (idx: number, patch: Partial<Mm30ChannelState>) => {
    const channels = state.channels.map((ch, i) =>
      i === idx
        ? {
            ...ch,
            ...patch,
            ...(patch.toneDb !== undefined && patch.eqMidHighGainDb === undefined
              ? { eqMidHighGainDb: patch.toneDb }
              : {}),
          }
        : ch
    ) as Mm30SessionState['channels'];
    onChangeState({ ...state, channels });
  };

  const handlePatchMm30 = (mutator: (prev: Mm30SessionState) => Mm30SessionState) => {
    onChangeState(mutator(state));
  };

  const handleRestoreFactoryPreEq = () => {
    onChangeState({
      ...state,
      channels: state.channels.map((c) => ({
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
    });
  };

  const content = (
    <div
      className={`flex flex-col bg-[#2e3238] text-[#f2f5f9] select-none min-h-0 ${
        embedded
          ? 'h-full w-full p-1 gap-1 overflow-auto'
          : 'w-full h-full max-w-[1232px] max-h-[688px] border border-[#3a3f48] p-1.5 gap-1.5 overflow-auto'
      }`}
      data-testid="yamaha-mm30-standalone-view"
    >
      {/* Non-faceplate RB30-style utility header (only when not embedded) */}
      {!embedded && (
        <div className="flex flex-wrap items-center justify-between gap-1.5 px-2 py-[3px] bg-[#22252b] border border-[#3a3f48] rounded-[2px] shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-display font-extrabold tracking-[0.2em] text-[10.5px] text-[#f3f5f8] whitespace-nowrap">
              YAMAHA
            </span>
            <span className="px-1.5 py-0 text-[8px] font-mono font-bold bg-[#6d9ac8] text-[#08121e] rounded-[2px] tracking-wider whitespace-nowrap leading-tight">
              MM30 PORTABLE MIXER (1983)
            </span>
            <span className="hidden md:inline text-[8.5px] font-mono text-[#c5ccd6] truncate">
              4 CH · TONE 10 kHz · BBD Echo MN3008 / MN3101 / NE571N · 7-Band Graphic EQ
              {pairedRecorderLabel ? ` · → ${pairedRecorderLabel}` : ''}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {mixerBaySlot}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="border border-[#5c5851] bg-[#2e2c29] px-2.5 py-0.5 font-mono text-[9.5px] text-[#f0ede6] cursor-pointer whitespace-nowrap"
              >
                VOLVER
              </button>
            )}
          </div>
        </div>
      )}

      {/* Authentic MM30 2-zone console layout matching Yamaha MT44 RB30 */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[540px_1fr] xl:grid-cols-[580px_1fr] gap-1 items-stretch">
        <div className="min-w-0 flex flex-col">
          <Mm30ChannelsPanel
            mm30={state}
            allowPreEqSwap
            channelOverloadLeds={channelOverloadLeds}
            onUpdateChannel={handleUpdateChannel}
            onRestoreFactoryPreEqFallback={handleRestoreFactoryPreEq}
            onAutomationTouch={onAutomationTouch}
            pairedRecorderLabel={pairedRecorderLabel}
          />
        </div>

        <div className="min-w-0 flex flex-col justify-between gap-1">
          <Mm30MasterSectionPanel
            mm30={state}
            masterMeters={masterMeters}
            masterPreFaderMeters={masterPreFaderMeters}
            subscribeLiveTelemetry={subscribeLiveTelemetry}
            onPatchMm30={handlePatchMm30}
            onSetPhonesLevel={onSetPhonesLevel}
            onAutomationTouch={onAutomationTouch}
          />

          <div className="yamaha-metal-plate-dark rounded-[3px] px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[8.5px] font-mono text-[#cfd5df]">
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="font-display text-[9.5px] font-bold tracking-[0.12em] text-[#f4f7fb]">
                CONEXIÓN MM30 · 4→4 DIRECTO (SIN BUSES DE GRUPO)
              </span>
              <span className="text-[#b5becb] truncate">
                {pairedRecorderLabel
                  ? `TAPE OUT 1–4 (-10 dB) → ${pairedRecorderLabel} · TAPE IN 1–4 ← ${pairedRecorderLabel}`
                  : 'TAPE OUT 1–4 pre-fader -10 dB · TAPE IN 1–4'}
              </span>
            </div>
            <span className="text-[#fde68a] shrink-0 whitespace-nowrap font-bold">
              BBD bench: PENDING
            </span>
          </div>
        </div>
      </div>
    </div>
  );

  if (embedded) {
    return content;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#121110] p-2.5 overflow-hidden">
      {content}
    </div>
  );
};
