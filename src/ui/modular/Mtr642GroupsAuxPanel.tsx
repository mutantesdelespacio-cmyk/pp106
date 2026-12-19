import React from 'react';
import type { Mtr642SessionState } from '../../machines/mtr642/Mtr642Types';
import { AriaRotaryKnob } from '../ariaR504/AriaHardwareControls';

export interface Mtr642GroupsAuxPanelProps {
  state: Mtr642SessionState;
  onChangeState: (next: Mtr642SessionState) => void;
  title?: string;
  footerNote?: string;
}

/**
 * Panel compartido de controles de grupos (TAPE LINE OUT 1–4) y auxiliares
 * de la consola **MTR 6-4-2**, reutilizado en las composiciones equilibradas
 * `ARIA R504 + MTR 6-4-2` y `Yamaha MT44 + MTR 6-4-2`.
 */
const AUX_ITEMS: ReadonlyArray<{
  key: 'aux1MasterLevel' | 'aux2SendMasterLevel' | 'monitorLevel' | 'phonesAux1Level';
  label: string;
  sub: string;
  capColor: 'green' | 'blue' | 'white' | 'red';
}> = [
  { key: 'aux1MasterLevel', label: 'AUX 1', sub: 'FOLD / CUE', capColor: 'green' },
  { key: 'aux2SendMasterLevel', label: 'AUX 2 SND', sub: 'POST FX', capColor: 'blue' },
  { key: 'monitorLevel', label: 'MONITOR', sub: 'CONTROL RM', capColor: 'white' },
  { key: 'phonesAux1Level', label: 'HP AUX 1', sub: 'PHONES MONO', capColor: 'red' },
];

export const Mtr642GroupsAuxPanel: React.FC<Mtr642GroupsAuxPanelProps> = ({
  state,
  onChangeState,
  title = 'MTR 6-4-2 · GRUPOS Y AUXILIARES',
  footerNote,
}) => (
  <div
    className="flex-1 min-h-0 flex flex-col justify-between gap-1.5 border border-[#34322f] bg-[#1e1d1b] p-2 overflow-hidden"
    data-testid="mtr642-groups-aux-panel"
  >
    <div className="flex items-center justify-between gap-2 border-b border-[#302e2a] pb-1 shrink-0">
      <span className="font-display text-[10.5px] font-bold tracking-[0.05em] text-[#ebe7df] truncate">
        {title}
      </span>
      <span className="font-mono text-[8.5px] font-bold text-[#d89d50] shrink-0 whitespace-nowrap">
        6 INSERTS: PENDING
      </span>
    </div>

    <div className="grid grid-cols-4 gap-1.5 flex-1 min-h-0 items-stretch">
      {([0, 1, 2, 3] as const).map((g) => {
        const val = state.groupFaders[g];
        return (
          <div
            key={g}
            className="flex flex-col items-center justify-center gap-0.5 border border-[#2f2d29] bg-[#171614] h-full px-1.5 py-1.5"
          >
            <AriaRotaryKnob
              label={`GRP ${g + 1}`}
              labelClassName="text-[9px] font-bold"
              value={val}
              min={0}
              max={1}
              defaultValue={0.75}
              size={46}
              capColor="silver"
              title={`TAPE LINE OUT ${g + 1}: ${Math.round(val * 100)}%`}
              onChange={(nextVal) => {
                const nextMtr = structuredClone(state);
                nextMtr.groupFaders[g] = nextVal;
                onChangeState(nextMtr);
              }}
            />
            <span className="font-mono text-[10px] font-bold text-[#f0ede6] tabular-nums leading-none">
              {Math.round(val * 100)}%
            </span>
            <span className="font-mono text-[7.5px] text-[#9e9991] tracking-[0.05em] leading-none">
              TAPE OUT {g + 1}
            </span>
          </div>
        );
      })}
    </div>

    <div className="grid grid-cols-4 gap-1.5 flex-1 min-h-0 items-stretch">
      {AUX_ITEMS.map((item) => {
        const val = state[item.key];
        return (
          <div
            key={item.key}
            className="flex flex-col items-center justify-center gap-0.5 border border-[#2f2d29] bg-[#171614] h-full px-1.5 py-1.5"
          >
            <AriaRotaryKnob
              label={item.label}
              labelClassName="text-[9px] font-bold"
              value={val}
              min={0}
              max={1}
              defaultValue={0.75}
              size={44}
              capColor={item.capColor}
              title={`${item.label} (${item.sub}): ${Math.round(val * 100)}%`}
              onChange={(nextVal) => onChangeState({ ...state, [item.key]: nextVal })}
            />
            <span className="font-mono text-[10px] font-bold text-[#f0ede6] tabular-nums leading-none">
              {Math.round(val * 100)}%
            </span>
            <span className="font-mono text-[7.5px] text-[#9e9991] tracking-[0.05em] leading-none">
              {item.sub}
            </span>
          </div>
        );
      })}
    </div>

    {footerNote && (
      <div className="border-t border-[#302e2a] pt-1 font-mono text-[8.5px] text-[#a39e95] shrink-0">
        {footerNote}
      </div>
    )}
  </div>
);
