import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PROJECT_SAMPLE_RATE } from '../../audio/AudioStandard';
import { SparseTapeMedium } from '../../cassette/Cassette';
import {
  getDefaultParamsForRoute,
  getMonoInsertCatalog,
  getStereoMasterCatalog,
  UNIVERSAL_PROCESSOR_CATALOG,
} from '../../dsp/effects/UniversalProcessorCatalog';
import { Tascam244DspKernel } from '../../dsp/tape/TapeCoreKernel';
import { TransportEngine } from '../../engine/TransportEngine';
import {
  ARIA_R504_CASSETTE_FORMAT,
  ARIA_R504_HARDWARE_CONFIG,
} from '../../machines/ariaR504/AriaR504Config';
import {
  createDefaultMixerBayState,
  normalizeMixerBayState,
  normalizeMtr642State,
  selectMixerForRecorder,
} from '../../machines/modular/MixerBaySession';
import {
  createDefaultMtr642ChannelInserts,
  createDefaultMtr642MasterFxBus,
  createDefaultMtr642MasterInserts,
  createDefaultMtr642SessionState,
  listMtr642ChannelInsertCatalog,
  listMtr642MasterFxCatalog,
  MTR_642_SPEC,
  Mtr642MixerUnit,
  normalizeMtr642MasterInserts,
  type Mtr642StepInputs,
} from '../../machines/mtr642/Mtr642MixerUnit';
import { YAMAHA_MT44_FOUR_TRACK_CASSETTE_FORMAT } from '../../machines/yamahaMt44/YamahaMt44Config';
import { YAMAHA_MT44_HARDWARE_CONFIG } from '../../machines/yamahaMt44/YamahaMt44HardwareConfig';
import { Mtr642MixerView } from '../../ui/mtr642/Mtr642MixerView';
import { Mtr642VirtualFxPanel } from '../../ui/mtr642/Mtr642VirtualFxPanel';

const SR = PROJECT_SAMPLE_RATE;

function zeroInputs(): Mtr642StepInputs {
  return {
    channelInputs: [0, 0, 0, 0, 0, 0],
    tapeReturns: [0, 0, 0, 0],
    aux2ReturnIn: 0,
    twoTrackInL: 0,
    twoTrackInR: 0,
  };
}

function rms(vals: number[]): number {
  if (vals.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < vals.length; i++) sum += vals[i] * vals[i];
  return Math.sqrt(sum / vals.length);
}

function maxAbsDiff(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let m = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > m) m = d;
  }
  return m;
}

function runSignal(
  unit: Mtr642MixerUnit,
  state: ReturnType<typeof createDefaultMtr642SessionState>,
  samples: number,
  inputFn: (i: number) => Mtr642StepInputs
): { L: number[]; R: number[] } {
  unit.reset();
  unit.applyState(state, true);
  const L: number[] = [];
  const R: number[] = [];
  for (let i = 0; i < samples; i++) {
    const o = unit.processSample(inputFn(i), false);
    L.push(o.stereoOutL);
    R.push(o.stereoOutR);
  }
  return { L, R };
}

function pickNonlinearMonoType(): (typeof UNIVERSAL_PROCESSOR_CATALOG)[number]['type'] {
  const found = listMtr642ChannelInsertCatalog().find(
    (d) =>
      d.type === 'tape-saturator' ||
      d.type.includes('overdrive') ||
      d.type.includes('distortion') ||
      d.type.includes('fuzz')
  );
  if (!found) {
    throw new Error('No nonlinear mono-compatible processor found in catalog');
  }
  return found.type;
}

function pickFilterMonoType(): (typeof UNIVERSAL_PROCESSOR_CATALOG)[number]['type'] {
  const found = listMtr642ChannelInsertCatalog().find(
    (d) => d.type === 'hpf-80hz' || d.type === 'svf-filter' || d.type === 'console-3band-eq'
  );
  if (!found) {
    throw new Error('No filter/EQ mono-compatible processor found in catalog');
  }
  return found.type;
}

function pickStereoTimeFxType(): (typeof UNIVERSAL_PROCESSOR_CATALOG)[number]['type'] {
  const found = listMtr642MasterFxCatalog().find(
    (d) =>
      d.type === 'alesis-midiverb2' ||
      d.type === 'ehx-holy-grail' ||
      d.type === 'boss-rv3' ||
      d.type === 'boss-dd3' ||
      d.category === 'time'
  );
  if (!found) {
    throw new Error('No stereo reverb/delay processor found in catalog');
  }
  return found.type;
}

describe('MTR 6-4-2 — Inserts por canal (1/2/3), FX SEND A/B y Master FX A/B', () => {
  it('1. expone 3 slots independientes (PRE EQ, POST EQ 1, POST EQ 2) y FX SEND A/B en los 6 canales (estado + SSR)', () => {
    const state = createDefaultMtr642SessionState();
    expect(state.channels).toHaveLength(6);
    for (const ch of state.channels) {
      expect(ch.channelInserts).toHaveLength(3);
      expect(ch.channelInserts![0].stage).toBe('pre-eq');
      expect(ch.channelInserts![1].stage).toBe('post-eq-1');
      expect(ch.channelInserts![2].stage).toBe('post-eq-2');
      expect(ch.fxSendA).toBe(0);
      expect(ch.fxSendB).toBe(0);
      expect(ch.insertStatus).toBe('PENDING');
    }
    expect(state.masterFxA?.busId).toBe('fx-a');
    expect(state.masterFxB?.busId).toBe('fx-b');

    const html = renderToStaticMarkup(
      React.createElement(Mtr642MixerView, {
        state,
        onChangeState: () => {},
        embedded: true,
      })
    );
    for (let chNum = 1; chNum <= 6; chNum++) {
      expect(html).toContain(`data-testid="mtr-ch-${chNum}-insert-1-btn"`);
      expect(html).toContain(`data-testid="mtr-ch-${chNum}-insert-2-btn"`);
      expect(html).toContain(`data-testid="mtr-ch-${chNum}-insert-3-btn"`);
      expect(html).toContain(`data-testid="mtr-ch-${chNum}-fx-sends"`);
    }
    expect(html).toContain('data-testid="mtr-master-fx-a-btn"');
    expect(html).toContain('data-testid="mtr-master-fx-b-btn"');

    const panelChannelsHtml = renderToStaticMarkup(
      React.createElement(Mtr642VirtualFxPanel, {
        state,
        onChangeState: () => {},
        activeTab: 'channel-inserts',
        selectedChannelIdx: 2,
      })
    );
    expect(panelChannelsHtml).toContain('PRE EQ');
    expect(panelChannelsHtml).toContain('POST EQ 1');
    expect(panelChannelsHtml).toContain('POST EQ 2');
    expect(panelChannelsHtml).toContain('PENDING');

    const panelMasterHtml = renderToStaticMarkup(
      React.createElement(Mtr642VirtualFxPanel, {
        state,
        onChangeState: () => {},
        activeTab: 'master-fx',
      })
    );
    expect(panelMasterHtml).toContain('data-testid="mtr-master-fx-a-panel"');
    expect(panelMasterHtml).toContain('data-testid="mtr-master-fx-b-panel"');
  });

  it('2. respeta estrictamente el orden DSP: PRE → INSERT 1 → EQ → INSERT 2 → INSERT 3 → FADER/PAN', () => {
    const unit = new Mtr642MixerUnit({ sampleRate: SR });
    const satType = pickNonlinearMonoType();
    const filterType = pickFilterMonoType();
    const satParams = { ...getDefaultParamsForRoute(satType, 'insert') };
    if ('drive' in satParams) satParams.drive = Math.max(satParams.drive, 4.5);
    if ('mix' in satParams) satParams.mix = 1.0;

    const filterParams = { ...getDefaultParamsForRoute(filterType, 'insert') };
    if ('mix' in filterParams) filterParams.mix = 1.0;

    const makeBase = () => {
      const st = createDefaultMtr642SessionState();
      st.channels[0].inputSource = 'line';
      st.channels[0].gainDb = 32;
      st.channels[0].eqLowDb = 15;
      st.channels[0].eqHighDb = -12;
      st.channels[0].fader = 0.75;
      st.channels[0].pan = 0;
      st.stereoMasterFader = 0.75;
      return st;
    };

    const burst = (i: number): Mtr642StepInputs => {
      const inp = zeroInputs();
      inp.channelInputs = [
        0.3 * Math.sin((2 * Math.PI * 110 * i) / SR) +
          0.12 * Math.sin((2 * Math.PI * 4500 * i) / SR),
        0,
        0,
        0,
        0,
        0,
      ];
      return inp;
    };

    // INSERT 1 (PRE EQ) vs INSERT 2 (POST EQ 1) con EQ fuertemente asimétrico + saturación no lineal
    const preEqSt = makeBase();
    preEqSt.channels[0].channelInserts![0] = {
      slotIndex: 0,
      stage: 'pre-eq',
      processorType: satType,
      bypassed: false,
      params: { ...satParams },
    };
    const postEqSt = makeBase();
    postEqSt.channels[0].channelInserts![1] = {
      slotIndex: 1,
      stage: 'post-eq-1',
      processorType: satType,
      bypassed: false,
      params: { ...satParams },
    };

    const preEqOut = runSignal(unit, preEqSt, 1024, burst);
    const postEqOut = runSignal(unit, postEqSt, 1024, burst);
    expect(maxAbsDiff(preEqOut.L, postEqOut.L)).toBeGreaterThan(0.01);

    // INSERT 2 → INSERT 3 es no conmutativo (saturación → filtro != filtro → saturación)
    const orderAB = makeBase();
    orderAB.channels[0].channelInserts![1] = {
      slotIndex: 1,
      stage: 'post-eq-1',
      processorType: satType,
      bypassed: false,
      params: { ...satParams },
    };
    orderAB.channels[0].channelInserts![2] = {
      slotIndex: 2,
      stage: 'post-eq-2',
      processorType: filterType,
      bypassed: false,
      params: { ...filterParams },
    };

    const orderBA = makeBase();
    orderBA.channels[0].channelInserts![1] = {
      slotIndex: 1,
      stage: 'post-eq-1',
      processorType: filterType,
      bypassed: false,
      params: { ...filterParams },
    };
    orderBA.channels[0].channelInserts![2] = {
      slotIndex: 2,
      stage: 'post-eq-2',
      processorType: satType,
      bypassed: false,
      params: { ...satParams },
    };

    const outAB = runSignal(unit, orderAB, 1024, burst);
    const outBA = runSignal(unit, orderBA, 1024, burst);
    expect(maxAbsDiff(outAB.L, outBA.L)).toBeGreaterThan(0.005);

    unit.dispose();
  });

  it('3. mantiene 18 slots (6×3) y 2 buses Master FX con instancias y estados estrictamente independientes', () => {
    const unit = new Mtr642MixerUnit({ sampleRate: SR });
    const satType = pickNonlinearMonoType();
    const stereoFxType = pickStereoTimeFxType();
    const st = createDefaultMtr642SessionState();
    for (let ch = 0; ch < 6; ch++) {
      for (let s = 0; s < 3; s++) {
        st.channels[ch].channelInserts![s] = {
          slotIndex: s as 0 | 1 | 2,
          stage: s === 0 ? 'pre-eq' : s === 1 ? 'post-eq-1' : 'post-eq-2',
          processorType: satType,
          bypassed: false,
          params: getDefaultParamsForRoute(satType, 'insert'),
        };
      }
    }
    st.masterFxA = {
      busId: 'fx-a',
      processorType: stereoFxType,
      bypassed: false,
      returnLevel: 0.75,
      params: getDefaultParamsForRoute(stereoFxType, 'parallel-fx'),
    };
    st.masterFxB = {
      busId: 'fx-b',
      processorType: stereoFxType,
      bypassed: false,
      returnLevel: 0.75,
      params: getDefaultParamsForRoute(stereoFxType, 'parallel-fx'),
    };
    unit.applyState(st, true);

    expect(unit.getChannelInsertInstanceCount()).toBe(18);
    expect(unit.hasMasterFxAInstance()).toBe(true);
    expect(unit.hasMasterFxBInstance()).toBe(true);

    const refs = new Set<object>();
    for (let ch = 0; ch < 6; ch++) {
      for (let s = 0; s < 3; s++) {
        const ref = unit.getChannelInsertInstanceRef(ch, s as 0 | 1 | 2);
        expect(ref).not.toBeNull();
        expect(refs.has(ref!)).toBe(false);
        refs.add(ref!);
      }
    }
    const busARef = unit.getMasterFxAInstanceRef()!;
    const busBRef = unit.getMasterFxBInstanceRef()!;
    expect(refs.has(busARef)).toBe(false);
    expect(refs.has(busBRef)).toBe(false);
    expect(busARef).not.toBe(busBRef);

    // Aislamiento entre canales: mutar CH 2 no altera CH 1
    const ch1Only = createDefaultMtr642SessionState();
    ch1Only.channels[0].inputSource = 'line';
    ch1Only.channels[0].gainDb = 30;
    ch1Only.channels[0].fader = 0.75;
    ch1Only.channels[1].fader = 0;
    const ch1Base = runSignal(unit, ch1Only, 512, (i) => {
      const inp = zeroInputs();
      inp.channelInputs = [0.25 * Math.sin((2 * Math.PI * 1000 * i) / SR), 0, 0, 0, 0, 0];
      return inp;
    });
    const ch1WithCh2Modified = structuredClone(ch1Only);
    ch1WithCh2Modified.channels[1].channelInserts![0] = {
      slotIndex: 0,
      stage: 'pre-eq',
      processorType: satType,
      bypassed: false,
      params: { ...getDefaultParamsForRoute(satType, 'insert'), drive: 6 },
    };
    ch1WithCh2Modified.channels[1].fxSendA = 1;
    ch1WithCh2Modified.channels[1].fxSendB = 1;
    const ch1After = runSignal(unit, ch1WithCh2Modified, 512, (i) => {
      const inp = zeroInputs();
      inp.channelInputs = [0.25 * Math.sin((2 * Math.PI * 1000 * i) / SR), 0, 0, 0, 0, 0];
      return inp;
    });
    expect(maxAbsDiff(ch1Base.L, ch1After.L)).toBe(0);
    expect(maxAbsDiff(ch1Base.R, ch1After.R)).toBe(0);

    unit.dispose();
  });

  it('4–6. FX SEND A/B independientes en los 6 canales, alimentación simultánea, sin duplicar señal directa ni realimentación', () => {
    const unit = new Mtr642MixerUnit({ sampleRate: SR });
    const stereoFxType = pickStereoTimeFxType();
    const dryState = createDefaultMtr642SessionState();
    for (let ch = 0; ch < 6; ch++) {
      dryState.channels[ch].inputSource = ch >= 2 ? 'tape-return' : 'line';
      dryState.channels[ch].gainDb = ch >= 2 ? 0 : 30;
      dryState.channels[ch].fader = 0.75;
      dryState.channels[ch].pan = ch % 2 === 0 ? -0.5 : 0.5;
      dryState.channels[ch].assignStereoMix = true;
      dryState.channels[ch].fxSendA = 0;
      dryState.channels[ch].fxSendB = 0;
    }
    dryState.stereoMasterFader = 0.75;

    const sixChInput = (i: number): Mtr642StepInputs => {
      const s = i < 48 ? 0.35 * Math.sin((2 * Math.PI * 660 * i) / SR) : 0;
      return {
        channelInputs: [s, s * 0.8, 0, 0, 0, 0],
        tapeReturns: [s * 0.7, s * 0.6, s * 0.5, s * 0.4],
        aux2ReturnIn: 0,
        twoTrackInL: 0,
        twoTrackInR: 0,
      };
    };

    const dry = runSignal(unit, dryState, 16384, sixChInput);

    // Con FX A y FX B cargados pero envíos en 0 → bit-exact idéntico a seco (no duplica dry)
    const loadedZeroSend = structuredClone(dryState);
    loadedZeroSend.masterFxA = {
      busId: 'fx-a',
      processorType: stereoFxType,
      bypassed: false,
      returnLevel: 0.8,
      params: getDefaultParamsForRoute(stereoFxType, 'parallel-fx'),
    };
    loadedZeroSend.masterFxB = {
      busId: 'fx-b',
      processorType: stereoFxType,
      bypassed: false,
      returnLevel: 0.8,
      params: getDefaultParamsForRoute(stereoFxType, 'parallel-fx'),
    };
    const zeroSendOut = runSignal(unit, loadedZeroSend, 16384, sixChInput);
    expect(maxAbsDiff(dry.L, zeroSendOut.L)).toBe(0);
    expect(maxAbsDiff(dry.R, zeroSendOut.R)).toBe(0);

    // Sólo FX SEND A activo en los 6 canales → cola wet presente, FX B sigue en 0
    const sendAOnly = structuredClone(loadedZeroSend);
    for (let ch = 0; ch < 6; ch++) sendAOnly.channels[ch].fxSendA = 0.85;
    const sendAOut = runSignal(unit, sendAOnly, 16384, sixChInput);
    const tailDry = rms(dry.L.slice(512));
    const tailA = rms(sendAOut.L.slice(512));
    expect(tailA).toBeGreaterThan(tailDry + 0.005);

    // FX SEND A y B simultáneos en los 6 canales → mayor energía wet que A solo, sin NaN ni explosión
    const sendBoth = structuredClone(sendAOnly);
    for (let ch = 0; ch < 6; ch++) sendBoth.channels[ch].fxSendB = 0.85;
    const sendBothOut = runSignal(unit, sendBoth, 16384, sixChInput);
    expect(rms(sendBothOut.L.slice(512))).toBeGreaterThan(tailA);
    expect(Number.isFinite(sendBothOut.L[sendBothOut.L.length - 1])).toBe(true);
    expect(Math.max(...sendBothOut.L.map(Math.abs))).toBeLessThan(10);

    // Bypass de buses paralelos preserva la señal directa exacta (sin sumar dry)
    const bypassedBuses = structuredClone(sendBoth);
    bypassedBuses.masterFxA!.bypassed = true;
    bypassedBuses.masterFxB!.bypassed = true;
    const bypOut = runSignal(unit, bypassedBuses, 16384, sixChInput);
    expect(maxAbsDiff(dry.L, bypOut.L)).toBe(0);
    expect(maxAbsDiff(dry.R, bypOut.R)).toBe(0);

    // Nivel de retorno 0 también silencia la contribución paralela
    const zeroRet = structuredClone(sendBoth);
    zeroRet.masterFxA!.returnLevel = 0;
    zeroRet.masterFxB!.returnLevel = 0;
    const zeroRetOut = runSignal(unit, zeroRet, 16384, sixChInput);
    expect(maxAbsDiff(dry.L, zeroRetOut.L)).toBe(0);

    unit.dispose();
  });

  it('7–9. bypass exacto en inserts, validación de compatibilidad del catálogo y persistencia JSON completa', () => {
    const unit = new Mtr642MixerUnit({ sampleRate: SR });
    const satType = pickNonlinearMonoType();
    const stereoFxType = pickStereoTimeFxType();

    const base = createDefaultMtr642SessionState();
    base.channels[0].inputSource = 'line';
    base.channels[0].gainDb = 30;
    const sig = (i: number): Mtr642StepInputs => {
      const inp = zeroInputs();
      inp.channelInputs = [0.25 * Math.sin((2 * Math.PI * 1000 * i) / SR), 0, 0, 0, 0, 0];
      return inp;
    };
    const dryOut = runSignal(unit, base, 512, sig);

    const bypSt = structuredClone(base);
    bypSt.channels[0].channelInserts![0] = {
      slotIndex: 0,
      stage: 'pre-eq',
      processorType: satType,
      bypassed: true,
      params: getDefaultParamsForRoute(satType, 'insert'),
    };
    const bypOut = runSignal(unit, bypSt, 512, sig);
    expect(maxAbsDiff(dryOut.L, bypOut.L)).toBe(0);

    // Compatibilidad de catálogo: rechaza stereo-only en inserts mono y mono-only / desconocidos
    const stereoOnlyDesc = UNIVERSAL_PROCESSOR_CATALOG.find(
      (d) => d.channelCompatibility === 'stereo-only'
    );
    const monoOnlyDesc = UNIVERSAL_PROCESSOR_CATALOG.find(
      (d) => d.channelCompatibility === 'mono-only'
    );
    expect(getMonoInsertCatalog().length).toBeGreaterThan(5);
    expect(getStereoMasterCatalog().length).toBeGreaterThan(5);

    const hostile = createDefaultMtr642SessionState();
    hostile.channels[0].channelInserts![0] = {
      slotIndex: 0,
      stage: 'pre-eq',
      processorType: (stereoOnlyDesc?.type ?? 'efecto-falso-999') as typeof satType,
      bypassed: false,
      params: {},
    };
    hostile.channels[0].channelInserts![1] = {
      slotIndex: 1,
      stage: 'post-eq-1',
      processorType: 'efecto-inexistente-999' as typeof satType,
      bypassed: false,
      params: {},
    };
    hostile.masterFxA = {
      busId: 'fx-a',
      processorType: (monoOnlyDesc?.type ?? 'efecto-inexistente-999') as typeof satType,
      bypassed: false,
      returnLevel: 1.5, // fuera de rango -> debe acotarse a 1
      params: {},
    };
    // Intento de habilitar insert físico trasero -> debe permanecer PENDING
    (hostile.channels[0] as { insertStatus: string }).insertStatus = 'ACTIVE';

    const norm = normalizeMtr642State(hostile);
    expect(norm.channels[0].channelInserts![0].processorType).toBe('bypass');
    expect(norm.channels[0].channelInserts![1].processorType).toBe('bypass');
    expect(norm.masterFxA?.processorType).toBe('bypass');
    expect(norm.masterFxA?.returnLevel).toBe(1);
    expect(norm.channels[0].insertStatus).toBe('PENDING');

    // Persistencia completa JSON round-trip en MixerBaySession
    const bay = createDefaultMixerBayState('aria-r504');
    bay.mtr642State.channels[3].fxSendA = 0.42;
    bay.mtr642State.channels[3].fxSendB = 0.73;
    bay.mtr642State.channels[3].channelInserts = createDefaultMtr642ChannelInserts();
    bay.mtr642State.channels[3].channelInserts[2] = {
      slotIndex: 2,
      stage: 'post-eq-2',
      processorType: satType,
      bypassed: false,
      params: getDefaultParamsForRoute(satType, 'insert'),
    };
    bay.mtr642State.masterInserts = [
      {
        slotIndex: 0,
        processorType: satType,
        bypassed: false,
        params: getDefaultParamsForRoute(satType, 'insert'),
      },
      {
        slotIndex: 1,
        processorType: stereoFxType,
        bypassed: true,
        params: getDefaultParamsForRoute(stereoFxType, 'insert'),
      },
    ];
    bay.mtr642State.masterFxB = {
      ...createDefaultMtr642MasterFxBus('fx-b'),
      processorType: stereoFxType,
      returnMuted: true,
      returnLevel: 0.64,
      params: getDefaultParamsForRoute(stereoFxType, 'parallel-fx'),
    };
    const reloaded = normalizeMixerBayState(JSON.parse(JSON.stringify(bay)));
    expect(reloaded.mtr642State.channels[3].fxSendA).toBeCloseTo(0.42, 5);
    expect(reloaded.mtr642State.channels[3].fxSendB).toBeCloseTo(0.73, 5);
    expect(reloaded.mtr642State.channels[3].channelInserts![2].processorType).toBe(satType);
    expect(reloaded.mtr642State.masterInserts![0].processorType).toBe(satType);
    expect(reloaded.mtr642State.masterInserts![0].bypassed).toBe(false);
    expect(reloaded.mtr642State.masterInserts![1].processorType).toBe(stereoFxType);
    expect(reloaded.mtr642State.masterInserts![1].bypassed).toBe(true);
    expect(reloaded.mtr642State.masterFxB?.processorType).toBe(stereoFxType);
    expect(reloaded.mtr642State.masterFxB?.returnMuted).toBe(true);
    expect(reloaded.mtr642State.masterFxB?.returnLevel).toBeCloseTo(0.64, 5);
    for (const ch of reloaded.mtr642State.channels) {
      expect(ch.insertStatus).toBe('PENDING');
    }

    // Cambiar de mixer a MM30 y volver a MTR 6-4-2 conserva toda la configuración
    const switched = selectMixerForRecorder(reloaded, 'yamaha-mm30', { transportState: 'STOP' });
    expect(switched.accepted).toBe(true);
    const back = selectMixerForRecorder(switched.state, 'mtr-642', { transportState: 'STOP' });
    expect(back.accepted).toBe(true);
    expect(back.state.mtr642State.channels[3].fxSendA).toBeCloseTo(0.42, 5);
    expect(back.state.mtr642State.channels[3].channelInserts![2].processorType).toBe(satType);
    expect(back.state.mtr642State.masterInserts![0].processorType).toBe(satType);
    expect(back.state.mtr642State.masterInserts![1].processorType).toBe(stereoFxType);
    expect(back.state.mtr642State.masterFxB?.processorType).toBe(stereoFxType);
    expect(back.state.mtr642State.masterFxB?.returnMuted).toBe(true);

    unit.dispose();
  });

  it('10–12. paridad con kernels reales ARIA R504 / Yamaha MT44 y bloqueo estricto de los 6 TRS físicos', () => {
    expect(MTR_642_SPEC.insertsStatus.certainty).toBe('PENDING');

    const satType = pickNonlinearMonoType();
    const stereoFxType = pickStereoTimeFxType();

    // ARIA R504 + MTR 6-4-2
    const ariaTape = new SparseTapeMedium(85.725, 1, SR);
    const ariaTransport = new TransportEngine(
      85.725,
      ARIA_R504_HARDWARE_CONFIG.transport,
      ARIA_R504_CASSETTE_FORMAT,
      {
        hasZeroReturn: true,
        hasDualTapeSpeed: false,
        hasPitchEnableSwitch: false,
        hasMemorySearch: false,
      }
    );
    const ariaKernel = new Tascam244DspKernel(SR, ariaTape, ariaTransport, ARIA_R504_HARDWARE_CONFIG);
    const ariaBay = createDefaultMixerBayState('aria-r504');
    ariaBay.mtr642State.channels[0].channelInserts![0] = {
      slotIndex: 0,
      stage: 'pre-eq',
      processorType: satType,
      bypassed: false,
      params: getDefaultParamsForRoute(satType, 'insert'),
    };
    ariaBay.mtr642State.channels[0].fxSendA = 0.7;
    ariaBay.mtr642State.masterInserts = [
      {
        slotIndex: 0,
        processorType: stereoFxType,
        bypassed: false,
        params: getDefaultParamsForRoute(stereoFxType, 'insert'),
      },
      {
        slotIndex: 1,
        processorType: 'bypass',
        bypassed: false,
        params: {},
      },
    ];
    ariaBay.mtr642State.masterFxA = {
      busId: 'fx-a',
      processorType: stereoFxType,
      bypassed: false,
      returnMuted: false,
      returnLevel: 0.75,
      params: getDefaultParamsForRoute(stereoFxType, 'parallel-fx'),
    };
    ariaKernel.applyAriaR504MixerBayState(ariaBay, true);
    const ariaMtr = ariaKernel.getAriaR504Mtr642Mixer();
    expect(ariaMtr).not.toBeNull();
    expect(ariaMtr!.getChannelInsertInstanceCount()).toBe(1);
    expect(ariaMtr!.getMasterInsertInstanceCount()).toBe(1);
    expect(ariaMtr!.hasMasterFxAInstance()).toBe(true);

    // Yamaha MT44 + MTR 6-4-2
    const mt44Tape = new SparseTapeMedium(
      85.725,
      YAMAHA_MT44_FOUR_TRACK_CASSETTE_FORMAT.nominalSpeedMetersPerSec,
      SR
    );
    const mt44Transport = new TransportEngine(
      85.725,
      YAMAHA_MT44_HARDWARE_CONFIG.transport,
      YAMAHA_MT44_FOUR_TRACK_CASSETTE_FORMAT,
      {
        hasZeroReturn: true,
        hasDualTapeSpeed: false,
        hasPitchEnableSwitch: false,
        hasMemorySearch: false,
      }
    );
    const mt44Kernel = new Tascam244DspKernel(
      SR,
      mt44Tape,
      mt44Transport,
      YAMAHA_MT44_HARDWARE_CONFIG
    );
    const mt44Bay = selectMixerForRecorder(createDefaultMixerBayState('yamaha-mt44'), 'mtr-642', {
      transportState: 'STOP',
    }).state;
    mt44Bay.mtr642State.channels[1].channelInserts![2] = {
      slotIndex: 2,
      stage: 'post-eq-2',
      processorType: satType,
      bypassed: false,
      params: getDefaultParamsForRoute(satType, 'insert'),
    };
    mt44Bay.mtr642State.channels[1].fxSendB = 0.65;
    mt44Bay.mtr642State.masterInserts = [
      {
        slotIndex: 0,
        processorType: stereoFxType,
        bypassed: false,
        params: getDefaultParamsForRoute(stereoFxType, 'insert'),
      },
      {
        slotIndex: 1,
        processorType: stereoFxType,
        bypassed: false,
        params: getDefaultParamsForRoute(stereoFxType, 'insert'),
      },
    ];
    mt44Bay.mtr642State.masterFxB = {
      busId: 'fx-b',
      processorType: stereoFxType,
      bypassed: false,
      returnMuted: false,
      returnLevel: 0.7,
      params: getDefaultParamsForRoute(stereoFxType, 'parallel-fx'),
    };
    mt44Kernel.applyYamahaMt44MixerBayState(mt44Bay, true);
    const mt44Mtr = mt44Kernel.getYamahaMt44Mtr642Mixer();
    expect(mt44Mtr).not.toBeNull();
    expect(mt44Mtr!.getChannelInsertInstanceCount()).toBe(1);
    expect(mt44Mtr!.getMasterInsertInstanceCount()).toBe(2);
    expect(mt44Mtr!.hasMasterFxBInstance()).toBe(true);

    // No se confunden ni comparten instancias entre ARIA y MT44
    expect(ariaMtr).not.toBe(mt44Mtr);
    expect(ariaMtr!.getMasterInsertInstanceRef(0)).not.toBe(mt44Mtr!.getMasterInsertInstanceRef(0));

    // Las otras 2 combinaciones (ARIA+MM30, MT44+MM30) siguen intactas
    expect(selectMixerForRecorder(ariaBay, 'yamaha-mm30', { transportState: 'STOP' }).accepted).toBe(true);
    expect(selectMixerForRecorder(mt44Bay, 'yamaha-mm30', { transportState: 'STOP' }).accepted).toBe(true);

    ariaKernel.dispose();
    mt44Kernel.dispose();
  });

  it('13. MASTER INSERT 1 y MASTER INSERT 2: instancias estéreo independientes, bypass, orden post-fader y catálogo válido', () => {
    const stereoCatalog = listMtr642MasterFxCatalog();
    expect(stereoCatalog.length).toBeGreaterThan(0);

    // Valida rechazo estricto de IDs desconocidos y efectos mono-only en masterInserts
    const monoOnly = UNIVERSAL_PROCESSOR_CATALOG.find(
      (d) => d.type !== 'bypass' && d.supportedChannelModes === 'mono-only'
    );
    const badRaw = [
      { slotIndex: 0, processorType: monoOnly?.type ?? 'unknown-fx', bypassed: false, params: {} },
      { slotIndex: 1, processorType: 'no-existe-jamas', bypassed: false, params: {} },
    ];
    const normBad = normalizeMtr642MasterInserts(badRaw);
    expect(normBad[0].processorType).toBe('bypass');
    expect(normBad[1].processorType).toBe('bypass');

    const satType = pickNonlinearMonoType();
    const stereoTimeType = pickStereoTimeFxType();

    // Instancias independientes (separadas de los 18 inserts de canal y de los buses A/B)
    const state = createDefaultMtr642SessionState();
    state.channels[0].inputSource = 'line';
    state.channels[0].gainDb = 30;
    state.channels[0].fader = 0.75;
    state.channels[0].pan = -0.35;
    state.channels[0].fxSendA = 0.7;
    state.channels[0].channelInserts![0] = {
      slotIndex: 0,
      stage: 'pre-eq',
      processorType: satType,
      bypassed: false,
      params: getDefaultParamsForRoute(satType, 'insert'),
    };
    state.masterFxA = {
      busId: 'fx-a',
      processorType: stereoTimeType,
      bypassed: false,
      returnMuted: false,
      returnLevel: 0.7,
      params: getDefaultParamsForRoute(stereoTimeType, 'parallel-fx'),
    };
    state.masterInserts = [
      {
        slotIndex: 0,
        processorType: stereoTimeType,
        bypassed: false,
        params: { ...getDefaultParamsForRoute(stereoTimeType, 'insert'), mix: 0.6 },
      },
      {
        slotIndex: 1,
        processorType: satType,
        bypassed: false,
        params: getDefaultParamsForRoute(satType, 'insert'),
      },
    ];

    const unit = new Mtr642MixerUnit({ sampleRate: SR, initialState: state });
    expect(unit.getChannelInsertInstanceCount()).toBe(1);
    expect(unit.getMasterInsertInstanceCount()).toBe(2);
    expect(unit.getMasterInsertInstanceRef(0)).not.toBe(unit.getMasterInsertInstanceRef(1));
    expect(unit.getMasterInsertInstanceRef(0)).not.toBe(unit.getMasterFxAInstanceRef());
    expect(unit.getMasterInsertInstanceRef(1)).not.toBe(unit.getChannelInsertInstanceRef(0, 0));

    // Comparación dry vs bypass exacto de MASTER INSERT 1 y 2
    const dryState = structuredClone(state);
    dryState.masterInserts = createDefaultMtr642MasterInserts();
    const bypState = structuredClone(state);
    bypState.masterInserts![0].bypassed = true;
    bypState.masterInserts![1].bypassed = true;

    const unitDry = new Mtr642MixerUnit({ sampleRate: SR, initialState: dryState });
    const unitByp = new Mtr642MixerUnit({ sampleRate: SR, initialState: bypState });

    const drive = new Float32Array(1024);
    for (let i = 0; i < drive.length; i++) {
      drive[i] = i < 200 ? 0.35 * Math.sin((2 * Math.PI * 440 * i) / SR) : 0;
    }

    let maxDryBypDiff = 0;
    for (let i = 0; i < drive.length; i++) {
      const inp = zeroInputs();
      inp.channelInputs = [drive[i], 0, 0, 0, 0, 0];
      const oDry = unitDry.processSample(inp, false);
      const oByp = unitByp.processSample(inp, false);
      maxDryBypDiff = Math.max(
        maxDryBypDiff,
        Math.abs(oDry.stereoOutL - oByp.stereoOutL),
        Math.abs(oDry.stereoOutR - oByp.stereoOutR)
      );
    }
    expect(maxDryBypDiff).toBe(0);

    // Verifica que MASTER INSERT 1 → MASTER INSERT 2 afecta la señal y el orden no es conmutativo
    const revState = structuredClone(state);
    revState.masterInserts = [
      { ...state.masterInserts![1], slotIndex: 0 },
      { ...state.masterInserts![0], slotIndex: 1 },
    ];
    const unitRev = new Mtr642MixerUnit({ sampleRate: SR, initialState: revState });

    let maxVsDry = 0;
    let maxOrderDiff = 0;
    const unitDry2 = new Mtr642MixerUnit({ sampleRate: SR, initialState: dryState });
    for (let i = 0; i < 4096; i++) {
      const inp = zeroInputs();
      inp.channelInputs = [i < 256 ? 0.42 * Math.sin((2 * Math.PI * 520 * i) / SR) : 0, 0, 0, 0, 0, 0];
      const oFwd = unit.processSample(inp, false);
      const oRev = unitRev.processSample(inp, false);
      const oDry = unitDry2.processSample(inp, false);
      maxVsDry = Math.max(
        maxVsDry,
        Math.abs(oFwd.stereoOutL - oDry.stereoOutL),
        Math.abs(oFwd.stereoOutR - oDry.stereoOutR)
      );
      maxOrderDiff = Math.max(
        maxOrderDiff,
        Math.abs(oFwd.stereoOutL - oRev.stereoOutL),
        Math.abs(oFwd.stereoOutR - oRev.stereoOutR)
      );
    }
    expect(maxVsDry).toBeGreaterThan(1e-3);
    expect(maxOrderDiff).toBeGreaterThan(1e-4);

    // Verifica que MASTER INSERT procesa TAMBIÉN el retorno estéreo FX A/B (cadena BUS+RET → FADER → M.INS 1 → M.INS 2 → OUT)
    const fxOnlyDry = createDefaultMtr642SessionState();
    fxOnlyDry.channels[0].assignStereoMix = false;
    fxOnlyDry.channels[0].fxSendA = 0.85;
    fxOnlyDry.masterFxA = {
      busId: 'fx-a',
      processorType: stereoTimeType,
      bypassed: false,
      returnMuted: false,
      returnLevel: 0.9,
      params: getDefaultParamsForRoute(stereoTimeType, 'parallel-fx'),
    };
    const fxOnlyWithIns = structuredClone(fxOnlyDry);
    fxOnlyWithIns.masterInserts = [
      {
        slotIndex: 0,
        processorType: satType,
        bypassed: false,
        params: { ...getDefaultParamsForRoute(satType, 'insert'), drive: 0.9 },
      },
      { slotIndex: 1, processorType: 'bypass', bypassed: false, params: {} },
    ];
    const uFxDry = new Mtr642MixerUnit({ sampleRate: SR, initialState: fxOnlyDry });
    const uFxIns = new Mtr642MixerUnit({ sampleRate: SR, initialState: fxOnlyWithIns });
    let maxPostRetDiff = 0;
    for (let i = 0; i < 16384; i++) {
      const inp = zeroInputs();
      inp.channelInputs = [i < 256 ? 0.55 * Math.sin((2 * Math.PI * 660 * i) / SR) : 0, 0, 0, 0, 0, 0];
      const a = uFxDry.processSample(inp, false);
      const b = uFxIns.processSample(inp, false);
      maxPostRetDiff = Math.max(
        maxPostRetDiff,
        Math.abs(a.stereoOutL - b.stereoOutL),
        Math.abs(a.stereoOutR - b.stereoOutR)
      );
    }
    expect(maxPostRetDiff).toBeGreaterThan(1e-4);

    // UI render check
    const panelHtml = renderToStaticMarkup(
      React.createElement(Mtr642VirtualFxPanel, {
        state,
        activeTab: 'master-fx',
        onChangeState: () => {},
      })
    );
    expect(panelHtml).toContain('data-testid="mtr-master-insert-1-panel"');
    expect(panelHtml).toContain('data-testid="mtr-master-insert-2-panel"');
    expect(panelHtml).toContain('data-testid="mtr-master-insert-1-select"');
    expect(panelHtml).toContain('data-testid="mtr-master-insert-2-select"');
    expect(panelHtml).toContain('data-testid="mtr-master-fx-a-return-mute"');
    expect(panelHtml).toContain('data-testid="mtr-master-fx-b-return-mute"');

    const mixerHtml = renderToStaticMarkup(
      React.createElement(Mtr642MixerView, {
        state,
        embedded: true,
        onChangeState: () => {},
      })
    );
    expect(mixerHtml).toContain('data-testid="mtr-master-insert-1-btn"');
    expect(mixerHtml).toContain('data-testid="mtr-master-insert-2-btn"');

    unit.dispose();
    unitDry.dispose();
    unitDry2.dispose();
    unitByp.dispose();
    unitRev.dispose();
    uFxDry.dispose();
    uFxIns.dispose();
  });

  it('14. FX RETURN A y FX RETURN B: mute independiente del retorno y separación estéreo L/R real (sin colapso mono)', () => {
    const stereoTimeType = pickStereoTimeFxType();

    // A. Mute independiente del retorno: silencia wet sin alterar bypass, params ni señal seca
    const base = createDefaultMtr642SessionState();
    base.channels[0].inputSource = 'line';
    base.channels[0].gainDb = 30;
    base.channels[0].fader = 0.75;
    base.channels[0].pan = -1; // hard left
    base.channels[0].fxSendA = 0.9;
    base.channels[0].assignStereoMix = false; // isolate wet return energy
    base.masterFxA = {
      busId: 'fx-a',
      processorType: stereoTimeType,
      bypassed: false,
      returnMuted: false,
      returnLevel: 0.9,
      params: getDefaultParamsForRoute(stereoTimeType, 'parallel-fx'),
    };

    const muted = structuredClone(base);
    muted.masterFxA!.returnMuted = true;

    const uActive = new Mtr642MixerUnit({ sampleRate: SR, initialState: base });
    const uMuted = new Mtr642MixerUnit({ sampleRate: SR, initialState: muted });

    // Muting return keeps processor instance & bypassed=false intact
    expect(uMuted.hasMasterFxAInstance()).toBe(true);
    expect(uMuted.getState().masterFxA?.bypassed).toBe(false);
    expect(uMuted.getState().masterFxA?.returnMuted).toBe(true);
    expect(uMuted.getState().masterFxA?.processorType).toBe(stereoTimeType);

    let activeEnergyL = 0;
    let activeEnergyR = 0;
    let mutedPeak = 0;
    for (let i = 0; i < 16384; i++) {
      const inp = zeroInputs();
      inp.channelInputs = [i < 256 ? 0.5 * Math.sin((2 * Math.PI * 500 * i) / SR) : 0, 0, 0, 0, 0, 0];
      const oA = uActive.processSample(inp, false);
      const oM = uMuted.processSample(inp, false);
      activeEnergyL += oA.stereoOutL * oA.stereoOutL;
      activeEnergyR += oA.stereoOutR * oA.stereoOutR;
      mutedPeak = Math.max(mutedPeak, Math.abs(oM.stereoOutL), Math.abs(oM.stereoOutR));
    }
    expect(mutedPeak).toBe(0);
    // True stereo L/R separation: hard-left send keeps L strictly distinct and stronger than R (no mono collapse)
    expect(activeEnergyL).toBeGreaterThan(1e-4);
    expect(Math.abs(activeEnergyL - activeEnergyR)).toBeGreaterThan(activeEnergyL * 0.25);
    expect(activeEnergyL).toBeGreaterThan(activeEnergyR);

    // B. Con señal seca activa, mutear el retorno deja la señal directa intacta bit a bit
    const dryWithMutedReturn = structuredClone(muted);
    dryWithMutedReturn.channels[0].assignStereoMix = true;
    const pureDry = structuredClone(dryWithMutedReturn);
    pureDry.masterFxA = createDefaultMtr642MasterFxBus('fx-a');

    const uDryMuted = new Mtr642MixerUnit({ sampleRate: SR, initialState: dryWithMutedReturn });
    const uPureDry = new Mtr642MixerUnit({ sampleRate: SR, initialState: pureDry });
    let maxDryDiff = 0;
    for (let i = 0; i < 1024; i++) {
      const inp = zeroInputs();
      inp.channelInputs = [0.3 * Math.sin((2 * Math.PI * 440 * i) / SR), 0, 0, 0, 0, 0];
      const a = uDryMuted.processSample(inp, false);
      const b = uPureDry.processSample(inp, false);
      maxDryDiff = Math.max(
        maxDryDiff,
        Math.abs(a.stereoOutL - b.stereoOutL),
        Math.abs(a.stereoOutR - b.stereoOutR)
      );
    }
    expect(maxDryDiff).toBe(0);

    uActive.dispose();
    uMuted.dispose();
    uDryMuted.dispose();
    uPureDry.dispose();
  });
});
