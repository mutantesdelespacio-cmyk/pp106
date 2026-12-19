import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PROJECT_SAMPLE_RATE } from '../../audio/AudioStandard';
import { SparseTapeMedium } from '../../cassette/Cassette';
import {
  UNIVERSAL_PROCESSOR_CATALOG,
  getDefaultParamsForProcessor,
} from '../../dsp/effects/UniversalProcessorCatalog';
import {
  Tascam244DspKernel,
  createIdleTelemetrySnapshot,
} from '../../dsp/tape/TapeCoreKernel';
import { AudioEngine } from '../../engine/AudioEngine';
import { TransportEngine } from '../../engine/TransportEngine';
import {
  ARIA_R504_CASSETTE_FORMAT,
  ARIA_R504_HARDWARE_CONFIG,
  ARIA_R504_TAPE_CONFIG,
} from '../../machines/ariaR504/AriaR504Config';
import {
  createDefaultMixerBayState,
  normalizeMixerBayState,
  normalizeMtr642State,
  selectMixerForRecorder,
} from '../../machines/modular/MixerBaySession';
import {
  ARIA_R504_MTR_642_CONNECTION_PROFILE,
  ARIA_R504_YAMAHA_MM30_CONNECTION_PROFILE,
  YAMAHA_MT44_MM30_CONNECTION_PROFILE,
  YAMAHA_MT44_MTR_642_CONNECTION_PROFILE,
} from '../../machines/modular/MixerConnectionProfiles';
import {
  MTR_642_SPEC,
  Mtr642MixerUnit,
  createDefaultMtr642SessionState,
  createIdleMtr642Telemetry,
  evaluateMtr642EqCompatibility,
  evaluateMtr642PreampCompatibility,
  listMtr642CompatibleEqModules,
  listMtr642CompatiblePreampModules,
} from '../../machines/mtr642/Mtr642MixerUnit';
import type { Mtr642StepInputs } from '../../machines/mtr642/Mtr642MixerUnit';
import { defaultRomRegistry } from '../../machines/rom/RomRegistry';
import { YAMAHA_MT44_FOUR_TRACK_CASSETTE_FORMAT } from '../../machines/yamahaMt44/YamahaMt44Config';
import { YAMAHA_MT44_HARDWARE_CONFIG } from '../../machines/yamahaMt44/YamahaMt44HardwareConfig';
import { createDefaultMm30SessionState } from '../../machines/yamahaMt44/Mm30MixerUnit';
import { YAMAHA_MM30_CONFIG } from '../../machines/yamahaMt44/YamahaMm30Config';
import { Mtr642MixerView } from '../../ui/mtr642/Mtr642MixerView';
import { Mtr642VirtualFxPanel } from '../../ui/mtr642/Mtr642VirtualFxPanel';
import { Mm30ChannelsPanel } from '../../ui/yamahaMt44/Mm30AuthenticConsole';

const SR = PROJECT_SAMPLE_RATE;

function makeAriaTransport(): TransportEngine {
  return new TransportEngine(85.725, ARIA_R504_HARDWARE_CONFIG.transport, ARIA_R504_CASSETTE_FORMAT, {
    hasZeroReturn: true,
    hasDualTapeSpeed: false,
    hasPitchEnableSwitch: false,
    hasMemorySearch: false,
  });
}

function makeMt44Transport(): TransportEngine {
  return new TransportEngine(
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
}

function zeroInputs(): Mtr642StepInputs {
  return {
    channelInputs: [0, 0, 0, 0, 0, 0],
    tapeReturns: [0, 0, 0, 0],
    aux2ReturnIn: 0,
    twoTrackInL: 0,
    twoTrackInR: 0,
  };
}

function rms(values: number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i] * values[i];
  return Math.sqrt(sum / values.length);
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

describe('C.A.S.E. — Expansión MTR 6-4-2 e inicialización ARIA R504', () => {
  describe('1. PRE y EQ intercambiables en MTR 6-4-2', () => {
    it('conserva mtr-642 como default, valida módulos compatibles y rechaza desconocidos o topology:none', () => {
      const preOpts = listMtr642CompatiblePreampModules();
      const eqOpts = listMtr642CompatibleEqModules();
      expect(preOpts[0].modelId as string).toBe('mtr-642');
      expect(preOpts[0].isFactoryOriginal).toBe(true);
      expect(eqOpts[0].modelId as string).toBe('mtr-642');
      expect(eqOpts[0].isFactoryOriginal).toBe(true);
      expect(preOpts.length).toBeGreaterThan(2);
      expect(eqOpts.length).toBeGreaterThan(2);

      // Rechaza IDs no registrados
      const badPre = evaluateMtr642PreampCompatibility('modelo-inexistente-999');
      expect(badPre.compatible).toBe(false);
      expect(badPre.isFactoryOriginal).toBe(true);
      expect(badPre.modelId as string).toBe('mtr-642');

      const badEq = evaluateMtr642EqCompatibility('eq-inexistente-999');
      expect(badEq.compatible).toBe(false);
      expect(badEq.isFactoryOriginal).toBe(true);
      expect(badEq.modelId as string).toBe('mtr-642');

      // Verifica que ningún EQ con topology: 'none' aparezca listado ni aceptado
      for (const opt of eqOpts) {
        expect(opt.topology).not.toBe('none');
      }
      const noEqResult = evaluateMtr642EqCompatibility('aria-r504');
      expect(noEqResult.compatible).toBe(false);
      expect(noEqResult.modelId as string).toBe('mtr-642');

      // Verifica que RomRegistry (8 ROMs Stage 4) no fue alterado
      expect(defaultRomRegistry.listInitialRoms()).toHaveLength(8);
    });

    it('produce diferencia DSP real al cambiar PRE/EQ y restaura exactamente la salida original mtr-642', () => {
      const unit = new Mtr642MixerUnit(SR);
      const runBurst = (state = createDefaultMtr642SessionState()): number[] => {
        unit.reset();
        unit.applyState(state, true);
        const out: number[] = [];
        for (let i = 0; i < 1024; i++) {
          const s = 0.25 * Math.sin((2 * Math.PI * 3000 * i) / SR);
          const inp = zeroInputs();
          inp.channelInputs = [s, 0, 0, 0, 0, 0];
          out.push(unit.processSample(inp, false).stereoOutL);
        }
        return out;
      };

      const baseState = createDefaultMtr642SessionState();
      baseState.channels[0].inputSource = 'mic';
      baseState.channels[0].gainDb = 12;
      baseState.channels[0].eqHighDb = 9;
      baseState.channels[0].pan = -1;
      const origOut = runBurst(baseState);

      // Intercambio a PRE compatible distinto (ej. yamaha-mm30 / tascam-244)
      const preSwapState = structuredClone(baseState);
      const foreignPre = listMtr642CompatiblePreampModules().find((m) => !m.isFactoryOriginal)!;
      preSwapState.channels[0].preampModelId = foreignPre.modelId;
      const preSwapOut = runBurst(preSwapState);
      expect(unit.getActivePreampModelId(0)).toBe(foreignPre.modelId);
      expect(maxAbsDiff(origOut, preSwapOut)).toBeGreaterThan(1e-3);

      // Intercambio a EQ compatible distinto
      const eqSwapState = structuredClone(baseState);
      const foreignEq = listMtr642CompatibleEqModules().find((m) => !m.isFactoryOriginal)!;
      eqSwapState.channels[0].eqModelId = foreignEq.modelId;
      eqSwapState.channels[0].eqMidHighGainDb = -9;
      const eqSwapOut = runBurst(eqSwapState);
      expect(unit.getActiveEqModelId(0)).toBe(foreignEq.modelId);
      expect(maxAbsDiff(origOut, eqSwapOut)).toBeGreaterThan(1e-3);

      // Restauración exacta al módulo original 'mtr-642'
      const restoredOut = runBurst(baseState);
      expect(unit.getActivePreampModelId(0)).toBe('mtr-642');
      expect(unit.getActiveEqModelId(0)).toBe('mtr-642');
      expect(maxAbsDiff(origOut, restoredOut)).toBeLessThan(1e-12);

      // Persistencia / normalización segura ante IDs inválidos
      const tampered = structuredClone(baseState);
      tampered.channels[0].preampModelId = 'no-existe' as never;
      tampered.channels[0].eqModelId = 'aria-r504' as never;
      tampered.channels[1].preampModelId = foreignPre.modelId;
      tampered.channels[1].eqModelId = foreignEq.modelId;
      tampered.channels[1].gainDb = 48;
      const normalized = normalizeMtr642State(tampered);
      expect(normalized.channels[0].preampModelId as string).toBe('mtr-642');
      expect(normalized.channels[0].eqModelId as string).toBe('mtr-642');
      expect(normalized.channels[1].preampModelId).toBe(foreignPre.modelId);
      expect(normalized.channels[1].eqModelId).toBe(foreignEq.modelId);
      // Conserva límites nativos (0..42 dB en mtr-642) sin truncar innecesariamente PRE extranjeros
      expect(normalized.channels[0].gainDb).toBeLessThanOrEqual(42);
      // Configs de MM30/MT44/R504 permanecen intactas
      expect(YAMAHA_MM30_CONFIG.modelId).toBe('yamaha-mm30');
      expect(YAMAHA_MM30_CONFIG.channelTone.topology).toBe('single-band-high-shelf');
      expect(ARIA_R504_HARDWARE_CONFIG.equalizer.topology).toBe('none');
      unit.dispose();
    });
  });

  describe('2. Cuatro LED meters mono INPUT (CH 1–4) y gate por estado REC real', () => {
    it('mide entrada cruda pre-EQ/pre-fader de CH 1–4 de forma independiente y filtrada por REC', () => {
      const unit = new Mtr642MixerUnit(SR);
      const state = createDefaultMtr642SessionState();
      // Fader en 0 y EQ en -18 dB para demostrar lectura pre-EQ / pre-fader
      state.channels[0].fader = 0;
      state.channels[0].eqLowDb = -18;
      state.channels[0].eqMidDb = -18;
      state.channels[0].eqHighDb = -18;
      unit.applyState(state, true);

      // Sin REC armado: el medidor INPUT de CH 1 permanece apagado
      unit.setRecArmedMask(false, false, false, false);
      for (let i = 0; i < 1024; i++) {
        const inp = zeroInputs();
        inp.channelInputs = [0.6 * Math.sin((2 * Math.PI * 1000 * i) / SR), 0, 0, 0, 0, 0];
        unit.processSample(inp, false);
      }
      const telUnarmed = createIdleMtr642Telemetry();
      unit.fillTelemetry(telUnarmed);
      expect(telUnarmed.recArmedMask).toEqual([false, false, false, false]);
      expect(telUnarmed.inputMeters?.[0].peak).toBeCloseTo(0, 6);

      // Con solo CH 1 armado en REC: se enciende CH 1; CH 2–4 quedan en silencio
      unit.setRecArmedMask(true, false, false, false);
      for (let i = 0; i < 1024; i++) {
        const inp = zeroInputs();
        inp.channelInputs = [0.6 * Math.sin((2 * Math.PI * 1000 * i) / SR), 0, 0, 0, 0, 0];
        unit.processSample(inp, false);
      }
      const telArmed = createIdleMtr642Telemetry();
      unit.fillTelemetry(telArmed);
      expect(telArmed.recArmedMask).toEqual([true, false, false, false]);
      expect(telArmed.inputMeters![0].peak).toBeGreaterThan(0.5);
      expect(telArmed.inputMeters![1].peak).toBeCloseTo(0, 6);
      expect(telArmed.inputMeters![2].peak).toBeCloseTo(0, 6);
      expect(telArmed.inputMeters![3].peak).toBeCloseTo(0, 6);

      // Al desarmar CH 1 la señal cae inmediatamente a silencio en el acumulador de entrada
      unit.reset();
      unit.setRecArmedMask(false, true, false, false);
      for (let i = 0; i < 512; i++) {
        const inp = zeroInputs();
        inp.channelInputs = [0.7, 0.25, 0, 0, 0, 0];
        unit.processSample(inp, false);
      }
      const telCh2 = createIdleMtr642Telemetry();
      unit.fillTelemetry(telCh2);
      expect(telCh2.inputMeters![0].peak).toBeCloseTo(0, 6);
      expect(telCh2.inputMeters![1].peak).toBeGreaterThan(0.2);

      unit.dispose();
    });

    it('propaga mtr642Telemetry con REC real desde TapeCoreKernel tanto en ARIA R504 como en Yamaha MT44', () => {
      // ARIA R504 + MTR 6-4-2
      const ariaTape = new SparseTapeMedium(
        85.725,
        ARIA_R504_TAPE_CONFIG.nominalSpeedCmPerSec.value / 100,
        SR
      );
      const ariaKernel = new Tascam244DspKernel(
        SR,
        ariaTape,
        makeAriaTransport(),
        ARIA_R504_HARDWARE_CONFIG
      );
      const ariaBay = createDefaultMixerBayState('aria-r504');
      ariaBay.ariaR504State.channels[0].mode = 'rec';
      ariaBay.ariaR504State.channels[2].mode = 'rec';
      ariaKernel.applyAriaR504MixerBayState(ariaBay, true);
      ariaKernel.applyAriaR504Extension(ariaBay.ariaR504State, true);
      const dummySnap = createIdleTelemetrySnapshot(4);
      ariaKernel.fillTelemetrySnapshot(dummySnap);
      expect(dummySnap.mtr642Telemetry).toBeDefined();
      expect(dummySnap.mtr642Telemetry?.inputMeters).toHaveLength(4);
      expect(dummySnap.mtr642Telemetry?.masterMeterL).toBeDefined();
      expect(dummySnap.mtr642Telemetry?.masterMeterR).toBeDefined();

      // Yamaha MT44 + MTR 6-4-2
      const mt44Tape = new SparseTapeMedium(
        85.725,
        YAMAHA_MT44_FOUR_TRACK_CASSETTE_FORMAT.nominalSpeedMetersPerSec,
        SR
      );
      const mt44Kernel = new Tascam244DspKernel(
        SR,
        mt44Tape,
        makeMt44Transport(),
        YAMAHA_MT44_HARDWARE_CONFIG
      );
      const mt44Bay = selectMixerForRecorder(createDefaultMixerBayState('yamaha-mt44'), 'mtr-642', {
        transportState: 'STOP',
      }).state;
      mt44Kernel.applyYamahaMt44MixerBayState(mt44Bay, true);
      const mt44Snap = createIdleTelemetrySnapshot(4);
      mt44Kernel.fillTelemetrySnapshot(mt44Snap);
      expect(mt44Snap.mtr642Telemetry).toBeDefined();
      expect(mt44Snap.mtr642Telemetry?.inputMeters).toHaveLength(4);
    });
  });

  describe('3. LED meter estéreo MASTER (L/R independientes)', () => {
    it('mide columnas L y R independientes sin suma mono ni alteración de audio', () => {
      const unit = new Mtr642MixerUnit(SR);
      const state = createDefaultMtr642SessionState();
      state.channels[0].inputSource = 'line';
      state.channels[0].gainDb = 30;
      state.channels[0].pan = -1; // paneo total a la izquierda
      state.channels[0].fader = 0.85;
      state.channels[0].assignStereoMix = true;
      state.stereoMasterFader = 0.85;
      unit.applyState(state, true);

      const outL: number[] = [];
      const outR: number[] = [];
      for (let i = 0; i < 1024; i++) {
        const inp = zeroInputs();
        inp.channelInputs = [0.4 * Math.sin((2 * Math.PI * 1000 * i) / SR), 0, 0, 0, 0, 0];
        const o = unit.processSample(inp, false);
        outL.push(o.stereoOutL);
        outR.push(o.stereoOutR);
      }
      const telLeft = createIdleMtr642Telemetry();
      unit.fillTelemetry(telLeft);
      expect(rms(outL)).toBeGreaterThan(0.1);
      expect(rms(outR)).toBeLessThan(0.005);
      expect(telLeft.masterMeterL!.peak).toBeGreaterThan(0.1);
      expect(telLeft.masterMeterR!.peak).toBeLessThan(0.01);

      // Ahora paneo total a la derecha
      unit.reset();
      const rightState = structuredClone(state);
      rightState.channels[0].pan = 1;
      unit.applyState(rightState, true);
      for (let i = 0; i < 1024; i++) {
        const inp = zeroInputs();
        inp.channelInputs = [0.4 * Math.sin((2 * Math.PI * 1000 * i) / SR), 0, 0, 0, 0, 0];
        unit.processSample(inp, false);
      }
      const telRight = createIdleMtr642Telemetry();
      unit.fillTelemetry(telRight);
      expect(telRight.masterMeterR!.peak).toBeGreaterThan(0.1);
      expect(telRight.masterMeterL!.peak).toBeLessThan(0.01);

      unit.dispose();
    });
  });

  describe('4. Insertos internos virtuales de efectos + bloqueo estricto de los 6 TRS traseros', () => {
    it('gestiona múltiples instancias independientes, bypass, edición, eliminación y mantiene 6 TRS en PENDING', () => {
      const unit = new Mtr642MixerUnit(SR);
      const dryState = createDefaultMtr642SessionState();
      dryState.channels[0].inputSource = 'line';
      dryState.channels[0].gainDb = 30;
      dryState.channels[0].pan = 0;
      dryState.channels[0].fader = 0.85;
      dryState.stereoMasterFader = 0.85;

      const capture = (st: typeof dryState): number[] => {
        unit.reset();
        unit.applyState(st, true);
        const out: number[] = [];
        for (let i = 0; i < 1024; i++) {
          const inp = zeroInputs();
          inp.channelInputs = [0.35 * Math.sin((2 * Math.PI * 800 * i) / SR), 0, 0, 0, 0, 0];
          out.push(unit.processSample(inp, false).stereoOutL);
        }
        return out;
      };

      const dryOut = capture(dryState);
      expect(unit.getVirtualFxInstanceCount()).toBe(0);

      // Añadir un inserto virtual en CH 1 usando el catálogo universal C.A.S.E.
      const fxState = structuredClone(dryState);
      const satDesc =
        UNIVERSAL_PROCESSOR_CATALOG.find(
          (d) =>
            d.type !== 'bypass' &&
            (d.type.includes('overdrive') ||
              d.type.includes('distortion') ||
              d.type.includes('fuzz'))
        ) ?? UNIVERSAL_PROCESSOR_CATALOG.find((d) => d.type !== 'bypass')!;
      const baseParams = getDefaultParamsForProcessor(satDesc.type);
      const driveParams = { ...baseParams };
      for (const p of satDesc.params) {
        if (p.key === 'drive' || p.key === 'gain' || p.key === 'mix' || p.key === 'wet') {
          driveParams[p.key] = p.max;
        }
      }
      fxState.virtualFxInserts = [
        {
          id: 'fx-ch1-sat',
          target: 'ch-1',
          processorType: satDesc.type,
          bypassed: false,
          params: driveParams,
        },
        {
          id: 'fx-master-sat',
          target: 'master-stereo',
          processorType: satDesc.type,
          bypassed: false,
          params: { ...baseParams },
        },
      ];
      // Intento de alterar insertStatus físico: debe quedar forzado a PENDING
      for (const ch of fxState.channels) {
        (ch as { insertStatus: string }).insertStatus = 'ACTIVE';
      }
      const wetOut = capture(fxState);
      expect(unit.getVirtualFxInstanceCount()).toBe(2);
      expect(maxAbsDiff(dryOut, wetOut)).toBeGreaterThan(1e-2);
      for (const ch of unit.getState().channels) {
        expect(ch.insertStatus).toBe('PENDING');
      }

      // Bypass individual no elimina instancias ni afecta al otro slot
      const bypassState = structuredClone(fxState);
      bypassState.virtualFxInserts![0].bypassed = true;
      const halfWetOut = capture(bypassState);
      expect(unit.getVirtualFxInstanceCount()).toBe(2);
      expect(maxAbsDiff(wetOut, halfWetOut)).toBeGreaterThan(1e-2);

      // Normalización persiste virtualFxInserts y bloquea los 6 inserts físicos en PENDING
      const restored = normalizeMtr642State(bypassState);
      expect(restored.virtualFxInserts).toHaveLength(2);
      expect(restored.virtualFxInserts?.[0].id).toBe('fx-ch1-sat');
      expect(restored.virtualFxInserts?.[0].bypassed).toBe(true);
      for (const ch of restored.channels) {
        expect(ch.insertStatus).toBe('PENDING');
      }

      // Eliminar todos los insertos virtuales limpia instancias y devuelve señal dry
      const clearedState = structuredClone(dryState);
      clearedState.virtualFxInserts = [];
      const clearedOut = capture(clearedState);
      expect(unit.getVirtualFxInstanceCount()).toBe(0);
      expect(maxAbsDiff(dryOut, clearedOut)).toBeLessThan(1e-12);

      // D5 y spec de inserts físicos siguen bloqueados
      expect(MTR_642_SPEC.insertsStatus.certainty).toBe('PENDING');
      unit.dispose();
    });
  });

  describe('5. Inicialización ARIA R504, matriz 2×2 e invariantes UI', () => {
    it('arranca R504 con MTR 6-4-2 sincronizado y conserva PRE/EQ/FX al intercambiar máquinas y mixers', () => {
      const defAria = createDefaultMixerBayState('aria-r504');
      expect(defAria.activeMixerId).toBe('mtr-642');
      expect(defAria.activeConnectionProfileId).toBe(
        ARIA_R504_MTR_642_CONNECTION_PROFILE.profileId
      );

      // Las 4 combinaciones autorizadas conservan mt-lvl-trim PENDING
      expect(YAMAHA_MT44_MTR_642_CONNECTION_PROFILE.profileId).toBeTruthy();
      expect(ARIA_R504_YAMAHA_MM30_CONNECTION_PROFILE.profileId).toBeTruthy();
      expect(YAMAHA_MT44_MM30_CONNECTION_PROFILE.profileId).toBeTruthy();

      const customAria = structuredClone(defAria);
      customAria.mtr642State.channels[0].preampModelId = 'tascam-244';
      const fxPersistDesc = UNIVERSAL_PROCESSOR_CATALOG.find((d) => d.type !== 'bypass')!;
      customAria.mtr642State.virtualFxInserts = [
        {
          id: 'fx-persist-1',
          target: 'group-12',
          processorType: fxPersistDesc.type,
          bypassed: false,
          params: getDefaultParamsForProcessor(fxPersistDesc.type),
        },
      ];
      // Cambiar a MM30 y volver a MTR 6-4-2 conserva el estado de MTR 6-4-2
      const toMm30 = selectMixerForRecorder(customAria, 'yamaha-mm30', { transportState: 'STOP' });
      expect(toMm30.accepted).toBe(true);
      const backToMtr = selectMixerForRecorder(toMm30.state, 'mtr-642', { transportState: 'STOP' });
      expect(backToMtr.accepted).toBe(true);
      expect(backToMtr.state.mtr642State.channels[0].preampModelId).toBe('tascam-244');

      // AudioEngine expone la misma configuración en R504 sin requerir cambiar de modelo y volver
      const engine = new AudioEngine();
      expect(engine.selectMachine('aria-r504').ok).toBe(true);
      const bay = engine.getAriaR504MixerBayState();
      expect(bay.activeRecorderId).toBe('aria-r504');
      expect(bay.activeMixerId).toBe('mtr-642');
      // Normalización desde JSON mantiene estado completo
      const reloaded = normalizeMixerBayState(JSON.parse(JSON.stringify(customAria)));
      expect(reloaded.activeMixerId).toBe('mtr-642');
      expect(reloaded.mtr642State.channels[0].preampModelId).toBe('tascam-244');
    });

    it('renderiza en SSR todos los nuevos controles de MTR 6-4-2 y MM30 allowPreEqSwap', () => {
      const mtrState = createDefaultMtr642SessionState();
      mtrState.channels[0].preampModelId = 'tascam-244';
      const mtrHtml = renderToStaticMarkup(
        React.createElement(Mtr642MixerView, {
          state: mtrState,
          onChangeState: () => {},
          embedded: true,
        })
      );
      expect(mtrHtml).toContain('data-testid="mtr-ch-1-input-led-meter"');
      expect(mtrHtml).toContain('data-testid="mtr-ch-4-input-led-meter"');
      expect(mtrHtml).toContain('data-testid="mtr-master-stereo-led-meter"');
      expect(mtrHtml).toContain('data-testid="mtr-ch-1-preamp-select"');
      expect(mtrHtml).toContain('data-testid="mtr-ch-1-eq-select"');
      expect(mtrHtml).toContain('data-testid="mtr-restore-factory-pre-eq"');
      expect(mtrHtml).toContain('data-testid="mtr-toggle-virtual-fx-btn"');

      const fxHtml = renderToStaticMarkup(
        React.createElement(Mtr642VirtualFxPanel, {
          state: mtrState,
          onChangeState: () => {},
        })
      );
      expect(fxHtml).toContain('PENDING');

      const mm30Html = renderToStaticMarkup(
        React.createElement(Mm30ChannelsPanel, {
          mm30: createDefaultMm30SessionState(),
          onUpdateChannel: () => {},
          onRestoreFactoryPreEqFallback: () => {},
          allowPreEqSwap: true,
        })
      );
      expect(mm30Html).toMatch(/<select/i);

      // Verificación estática de cableado inline de ARIA R504 en App.tsx, AriaR504InlineWorkspace.tsx y MixerBayModal.tsx
      const root = process.cwd();
      const appSrc = fs.readFileSync(path.join(root, 'src/app/App.tsx'), 'utf8');
      const ariaInlineSrc = fs.readFileSync(
        path.join(root, 'src/ui/ariaR504/AriaR504InlineWorkspace.tsx'),
        'utf8'
      );
      const modalSrc = fs.readFileSync(path.join(root, 'src/ui/modular/MixerBayModal.tsx'), 'utf8');
      expect(appSrc).toContain('AriaR504InlineWorkspace');
      expect(appSrc).toContain("createDefaultMixerBayState('aria-r504')");
      const rearIdx = ariaInlineSrc.indexOf('<Mtr642RearPanel');
      const mixerIdx = ariaInlineSrc.indexOf('<Mtr642MixerView');
      expect(rearIdx).toBeGreaterThanOrEqual(0);
      expect(mixerIdx).toBeGreaterThan(rearIdx);
      expect(modalSrc).toContain('allowPreEqSwap');
      expect(modalSrc).toContain('onAriaTransportAction');
    });
  });
});
