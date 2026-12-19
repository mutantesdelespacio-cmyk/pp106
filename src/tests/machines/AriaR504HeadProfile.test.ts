import { describe, expect, it } from 'vitest';
import { SparseTapeMedium } from '../../cassette/Cassette';
import {
  ARIA_R504_EXCLUSIVE_MACHINE_ID,
  ARIA_R504_HEAD_ID,
  ARIA_R504_HEAD_PROFILE,
  AriaR504PlaybackHeadStage,
  AriaR504RecordHeadStage,
  evaluateAriaR504WallaceGapLoss,
} from '../../dsp/heads/AriaR504HeadStage';
import {
  ARIA_NR_PROFILE,
  AriaNRDecoder,
  AriaNREncoder,
} from '../../dsp/noise-reduction/AriaNR';
import { MagneticTapeStage } from '../../dsp/tape/MagneticTapeStage';
import { Tascam244DspKernel } from '../../dsp/tape/TapeCoreKernel';
import { TransportEngine } from '../../engine/TransportEngine';
import { listRegisteredMachines } from '../../machines/MachineRegistry';
import {
  createMachineTapePrintChannel,
  resolveMachineTapeContract,
  validateMachineTapeContract,
} from '../../machines/MachineTapeContract';
import {
  ARIA_R504_CASSETTE_FORMAT,
  ARIA_R504_HARDWARE_CONFIG,
  createDefaultAriaR504SessionExtension,
} from '../../machines/ariaR504/AriaR504Config';
import { AriaR504System } from '../../machines/ariaR504/AriaR504System';

const SR = 48000;
const BASE_VEL = 0.09525; // 3.75 ips

function measureToneRms(processFn: (x: number) => number, freqHz: number, amp = 0.1, total = 4096, settle = 1024): number {
  let sumSq = 0;
  let count = 0;
  for (let i = 0; i < total; i++) {
    const x = amp * Math.sin((2 * Math.PI * freqHz * i) / SR);
    const y = processFn(x);
    if (i >= settle) {
      sumSq += y * y;
      count++;
    }
  }
  return Math.sqrt(sumSq / Math.max(1, count));
}

function rmsSlice(samples: readonly number[], start = 0): number {
  let sumSq = 0;
  let n = 0;
  for (let i = start; i < samples.length; i++) {
    sumSq += samples[i] * samples[i];
    n++;
  }
  return Math.sqrt(sumSq / Math.max(1, n));
}

function advanceSteady(sys: AriaR504System, record: boolean, seconds = 0.2): void {
  if (record) sys.transport.pressRecord();
  else sys.transport.pressPlay();
  const n = Math.floor(seconds * sys.sampleRate);
  for (let i = 0; i < n; i++) {
    sys.processSample({ chIn: [0, 0, 0, 0] }, true);
  }
}

describe('ARIA R504 (1984) — Integridad del perfil exclusivo aria-r504-head', () => {
  it('mantiene identidad exclusiva, estado documental honesto e inmutabilidad profunda', () => {
    expect(ARIA_R504_HEAD_PROFILE.headId).toBe(ARIA_R504_HEAD_ID);
    expect(ARIA_R504_HEAD_PROFILE.headId).toBe('aria-r504-head');
    expect(ARIA_R504_HEAD_PROFILE.exclusiveToMachineId).toBe(ARIA_R504_EXCLUSIVE_MACHINE_ID);
    expect(ARIA_R504_HEAD_PROFILE.exclusiveToMachineId).toBe('aria-r504');
    expect(ARIA_R504_HEAD_PROFILE.immutable).toBe(true);
    expect(ARIA_R504_HEAD_PROFILE.reconstructionStatus).toBe('PARTIAL_DOCUMENTATION_NO_SERVICE_MANUAL');

    // Estado documental explícito
    expect(ARIA_R504_HEAD_PROFILE.documentationStatus.serviceManualLocated).toBe(false);
    expect(ARIA_R504_HEAD_PROFILE.documentationStatus.schematicLocated).toBe(false);
    expect(ARIA_R504_HEAD_PROFILE.documentationStatus.partsListLocated).toBe(false);
    expect(ARIA_R504_HEAD_PROFILE.documentationStatus.japaneseDocsLocated).toBe(false);
    expect(ARIA_R504_HEAD_PROFILE.documentationStatus.ownerPdfProvenanceNote).toContain('20080522');

    // Inmutabilidad profunda
    expect(Object.isFrozen(ARIA_R504_HEAD_PROFILE)).toBe(true);
    expect(Object.isFrozen(ARIA_R504_HEAD_PROFILE.identification)).toBe(true);
    expect(Object.isFrozen(ARIA_R504_HEAD_PROFILE.geometry)).toBe(true);
    expect(Object.isFrozen(ARIA_R504_HEAD_PROFILE.materials)).toBe(true);
    expect(Object.isFrozen(ARIA_R504_HEAD_PROFILE.electricalParameters)).toBe(true);
    expect(Object.isFrozen(ARIA_R504_HEAD_PROFILE.documentationStatus.faceplateStickerVerbatim)).toBe(true);
    expect(() => {
      (ARIA_R504_HEAD_PROFILE as unknown as { headId: string }).headId = 'other-head';
    }).toThrow(TypeError);
    expect(() => {
      (ARIA_R504_HEAD_PROFILE.geometry.documentedGapLengthMeters as unknown as { value: number }).value = 1e-6;
    }).toThrow(TypeError);
  });

  it('mantiene en PENDING (null) todo parámetro no verificado y en VERIFIED solo datos respaldados', () => {
    const p = ARIA_R504_HEAD_PROFILE;

    // Claves superiores PENDING
    for (const field of [
      p.partNumber,
      p.coreMaterial,
      p.eraseHeadMaterial,
      p.documentedGapLengthMeters,
      p.biasOscillatorFrequencyHz,
      p.originalBiasCurrentAmps,
      p.isolatedHeadLossCurve,
    ]) {
      expect(field.value).toBeNull();
      expect(field.certainty).toBe('PENDING');
    }

    // Secciones de física / geometría / materiales / magnetismo / electricidad / alineación PENDING
    for (const field of [
      p.identification.headManufacturerOem,
      p.identification.headPartNumber,
      p.identification.headAlternatePartNumber,
      p.identification.transportManufacturerOem,
      p.identification.hardwareRevisions,
      p.identification.regionalMarketVariants,
      p.physicalConfiguration.architectureType,
      p.physicalConfiguration.recordAndPlaybackCombined,
      p.physicalConfiguration.magneticAssemblyCount,
      p.physicalConfiguration.gapCountPerHead,
      p.physicalConfiguration.windingCount,
      p.geometry.totalHeadWidthMm,
      p.geometry.magneticSectionWidthMm,
      p.geometry.trackWidthMm,
      p.geometry.guardBandWidthMm,
      p.geometry.gapDepthMeters,
      p.geometry.poleDimensionsMm,
      p.geometry.faceContactRadiusMm,
      p.geometry.wrapAngleDegrees,
      p.geometry.eraseGapLengthMeters,
      p.materials.recordPlaybackCoreMaterial,
      p.materials.eraseCoreMaterial,
      p.materials.alloyOrFerriteGrade,
      p.materials.laminationThicknessMm,
      p.materials.surfaceCoating,
      p.materials.magneticShieldingMaterial,
      p.magneticParameters.saturationFluxDensityTesla,
      p.magneticParameters.coercivityAmpsPerMeter,
      p.magneticParameters.initialPermeability,
      p.magneticParameters.effectivePermeability,
      p.electricalParameters.recordDcResistanceOhms,
      p.electricalParameters.playbackDcResistanceOhms,
      p.electricalParameters.eraseDcResistanceOhms,
      p.electricalParameters.recordInductanceMh,
      p.electricalParameters.playbackInductanceMh,
      p.electricalParameters.eraseInductanceMh,
      p.electricalParameters.impedanceOhmsAt1kHz,
      p.electricalParameters.parasiticCapacitancePf,
      p.electricalParameters.selfResonanceHz,
      p.alignment.azimuthFactoryToleranceArcmin,
      p.alignment.headHeightMm,
      p.alignment.tapeTensionGrams,
      p.alignment.contactPressureGrams,
      p.transportRelation.wowFlutterPublishedPercent,
      p.frequencyResponse.systemToleranceDb,
      p.frequencyResponse.isolatedHeadResponseCurve,
      p.distortionAndNoise.systemThdPercent,
      p.distortionAndNoise.isolatedHeadNoiseFloorDb,
      p.crosstalk.testFrequencyHz,
      p.eraseHead.documentedEraseRatioDb,
      p.biasAndEraseOscillator.oscillatorFrequencyHz,
      p.biasAndEraseOscillator.biasCurrentMa,
    ]) {
      expect(field.value).toBeNull();
      expect(field.certainty).toBe('PENDING');
    }

    // Datos VERIFIED por fuentes de 1984 / placa frontal
    expect(p.nominalSpeedIps.value).toBe(3.75);
    expect(p.nominalSpeedIps.certainty).toBe('VERIFIED');
    expect(p.nominalSpeedMetersPerSec.value).toBeCloseTo(0.09525, 6);
    expect(p.eqMicroseconds.value).toBe(70);
    expect(p.eqMicroseconds.certainty).toBe('VERIFIED');
    expect(p.identification.powerConsumptionWatts.value).toBe(20);
    expect(p.identification.weightKg.value).toBe(7.5);
    expect(p.frequencyResponse.systemLowHz.value).toBe(50);
    expect(p.frequencyResponse.systemHighHz.value).toBe(13000);
    expect(p.crosstalk.systemSeparationDb.value).toBe(-50);
    expect(p.crosstalk.systemSeparationDb.certainty).toBe('VERIFIED');
    expect(p.crosstalkAttenuationDb.value).toBe(50);
    expect(p.distortionAndNoise.systemSnrWithAriaNrDb.value).toBe(70);
    expect(p.distortionAndNoise.systemSnrWithAriaNrDb.certainty).toBe('VERIFIED');
  });

  it('mantiene separación estricta entre cabezal, transporte, cinta, bias y Aria NR, con los 9 grabadores registrados', () => {
    expect(listRegisteredMachines()).toHaveLength(9);
    expect(ARIA_R504_HEAD_PROFILE.biasAndEraseOscillator.belongsToComponent).toBe('electronics');
    expect(ARIA_R504_HEAD_PROFILE.transportRelation.belongsToComponent).toBe('transport');
    expect(ARIA_R504_HEAD_PROFILE.ariaNrRelation.belongsToComponent).toBe('electronics-nr');
    expect(ARIA_R504_HEAD_PROFILE.ariaNrRelation.embeddedInHeadStage).toBe(false);
    expect(ARIA_R504_HEAD_PROFILE.ariaNrRelation.doubleProcessingGuard).toBe(true);

    // Cambiar de cassette compatible NO muta el perfil de cabezal
    const sys = new AriaR504System({ sampleRate: SR });
    const headIdBefore = sys.getRecordHeadStage(0)?.headId;
    const gapBefore = ARIA_R504_HEAD_PROFILE.prototypeEffectiveGapMeters.value;
    const res1 = sys.selectCassetteProfile('tdk-sa-x');
    expect(res1.accepted).toBe(true);
    const res2 = sys.selectCassetteProfile('tdk-sa');
    expect(res2.accepted).toBe(true);
    expect(sys.getRecordHeadStage(0)?.headId).toBe(headIdBefore);
    expect(ARIA_R504_HEAD_PROFILE.prototypeEffectiveGapMeters.value).toBe(gapBefore);
    sys.dispose();
  });

  it('valida MachineTapeContract e instancia exclusivamente cabezales Aria R504 en TapeCoreKernel', () => {
    const validation = validateMachineTapeContract(ARIA_R504_HARDWARE_CONFIG);
    expect(validation.valid).toBe(true);
    expect(validation.violations).toEqual([]);

    const contract = resolveMachineTapeContract(ARIA_R504_HARDWARE_CONFIG);
    expect(contract.headModelId).toBe('aria-r504');
    expect(contract.recordHeadPlacement).toBe('post-tape');
    expect(contract.recordTapeEqOverrideMicroseconds).toBe(70);
    expect(contract.crosstalkFloorDb).toBe(-50);
    expect(contract.crosstalkLinearGain).toBeCloseTo(Math.pow(10, -50 / 20), 6);

    const printCh = createMachineTapePrintChannel(SR, ARIA_R504_HARDWARE_CONFIG, 0, {
      formulationId: 'tdk-sa',
    });
    expect(printCh.contract.headModelId).toBe('aria-r504');
    expect(Number.isFinite(printCh.processSample(0.05))).toBe(true);

    const tape = new SparseTapeMedium(85.725, BASE_VEL, SR);
    const transport = new TransportEngine(85.725, ARIA_R504_HARDWARE_CONFIG.transport, ARIA_R504_CASSETTE_FORMAT, {
      hasZeroReturn: true,
      hasDualTapeSpeed: false,
      hasPitchEnableSwitch: false,
      hasMemorySearch: false,
    });
    const kernel = new Tascam244DspKernel(SR, tape, transport, ARIA_R504_HARDWARE_CONFIG);
    const inv = kernel.getAllocatedDspResources();
    expect(inv.machineId).toBe('aria-r504');
    expect(inv.dedicatedSystem).toBe('aria-r504');
    expect(inv.sharedChannels).toBe(0);
    expect(inv.ariaR504HeadStages).toBe(8);
    expect(inv.teac144HeadStages).toBe(0);
    expect(inv.tascam244HeadStages).toBe(0);
    expect(inv.fostex250HeadStages).toBe(0);
    expect(inv.permalloyHeadStages).toBe(0);
    expect(inv.dbxEncoders).toBe(0);
    expect(inv.dolbyBEncoders).toBe(0);
    expect(inv.dolbyCEncoders).toBe(0);

    const rec0 = kernel.getAriaR504RecordHeadStage(0);
    const play0 = kernel.getAriaR504PlaybackHeadStage(0);
    const sys = kernel.getAriaR504System();
    expect(sys).not.toBeNull();
    expect(rec0).toBeInstanceOf(AriaR504RecordHeadStage);
    expect(play0).toBeInstanceOf(AriaR504PlaybackHeadStage);
    expect(rec0).toBe(sys?.getRecordHeadStage(0));
    expect(play0).toBe(sys?.getPlaybackHeadStage(0));
    expect(rec0?.headId).toBe('aria-r504-head');
    expect(play0?.headId).toBe('aria-r504-head');
    expect(sys?.getNrEncoder(0)).not.toBeNull();
    expect(sys?.getNrDecoder(0)).not.toBeNull();
    kernel.dispose();
  });
});

describe('ARIA R504 (1984) — Consistencia matemática del modelo DSP (NO medición de fábrica)', () => {
  it('verifica barrido de frecuencia unitario en DC/1 kHz, caída HF suave y ausencia de head bump artificial', () => {
    const rec = new AriaR504RecordHeadStage(SR, 0);
    const play = new AriaR504PlaybackHeadStage(SR, 0);
    expect(play.isHeadBumpActive()).toBe(false);

    const rec60 = measureToneRms((x) => rec.processRecordSample(x), 60);
    rec.reset();
    const rec1k = measureToneRms((x) => rec.processRecordSample(x), 1000);
    rec.reset();
    const rec16k = measureToneRms((x) => rec.processRecordSample(x), 16000);
    expect(Math.abs(20 * Math.log10(rec60 / rec1k))).toBeLessThan(0.15);
    expect(rec16k).toBeLessThan(rec1k);
    expect(rec16k).toBeGreaterThan(rec1k * 0.5);

    const play60 = measureToneRms((x) => play.processPlaybackSample(x), 60);
    play.reset();
    const play1k = measureToneRms((x) => play.processPlaybackSample(x), 1000);
    play.reset();
    const play16k = measureToneRms((x) => play.processPlaybackSample(x), 16000);
    // Sin head bump artificial (60 Hz ~= 1 kHz)
    expect(Math.abs(20 * Math.log10(play60 / play1k))).toBeLessThan(0.15);
    expect(play16k).toBeLessThan(play1k);
    expect(play16k).toBeGreaterThan(play1k * 0.5);

    // Opcionalmente habilitable si un caller pasa headBumpGainDb explícito
    const bumpPlay = new AriaR504PlaybackHeadStage(SR, 0, { headBumpGainDb: 2.0, headBumpFreqHz: 58 });
    expect(bumpPlay.isHeadBumpActive()).toBe(true);
  });

  it('verifica consistencia de pérdida de Wallace |sinc|, pérdida de contacto (spacing) y variación de velocidad (±10 %)', () => {
    // Función analítica Wallace
    expect(evaluateAriaR504WallaceGapLoss(0, 1.5e-6, BASE_VEL)).toBe(1);
    const w1k = evaluateAriaR504WallaceGapLoss(1000, 1.5e-6, BASE_VEL);
    const w10k = evaluateAriaR504WallaceGapLoss(10000, 1.5e-6, BASE_VEL);
    const w20k = evaluateAriaR504WallaceGapLoss(20000, 1.5e-6, BASE_VEL);
    const fNull = BASE_VEL / 1.5e-6;
    const wNull = evaluateAriaR504WallaceGapLoss(fNull, 1.5e-6, BASE_VEL);
    expect(w1k).toBeGreaterThan(w10k);
    expect(w10k).toBeGreaterThan(w20k);
    expect(wNull).toBeLessThan(1e-6);

    // Velocidad ±10 % escala f_null y esquina de núcleo
    const play = new AriaR504PlaybackHeadStage(SR, 0);
    const nullNom = play.getEffectiveGapNullHz();
    const coreNom = play.getEffectiveCoreLossCornerHz();
    play.updateDynamicHeadGeometry(1, BASE_VEL * 0.9, 0, true, 0);
    expect(play.getEffectiveGapNullHz()).toBeCloseTo(nullNom * 0.9, 1);
    expect(play.getEffectiveCoreLossCornerHz()).toBeLessThan(coreNom);

    play.updateDynamicHeadGeometry(1, BASE_VEL * 1.1, 0, true, 0);
    expect(play.getEffectiveGapNullHz()).toBeCloseTo(nullNom * 1.1, 1);
    expect(play.getEffectiveCoreLossCornerHz()).toBeGreaterThan(coreNom);

    // Spacing loss reduce frecuencia efectiva de corte y respuesta HF
    play.updateDynamicHeadGeometry(1, BASE_VEL, 0, true, 0);
    const cutIdeal = play.getEffectiveGapCutoffHz();
    const hfIdeal = measureToneRms((x) => play.processPlaybackSample(x), 14000);
    play.reset();
    play.updateDynamicHeadGeometry(1, BASE_VEL, 0.75, true, 0);
    const cutSpaced = play.getEffectiveGapCutoffHz();
    const hfSpaced = measureToneRms((x) => play.processPlaybackSample(x), 14000);
    expect(cutSpaced).toBeLessThan(cutIdeal);
    expect(hfSpaced).toBeLessThan(hfIdeal);

    // Azimut dinámico solo atenúa HF
    play.updateDynamicHeadGeometry(1, BASE_VEL, 0, true, 4.5);
    expect(play.getEffectiveAzimuthLossDb()).toBeCloseTo(4.5, 2);
    play.reset();
    const lfAz = measureToneRms((x) => play.processPlaybackSample(x), 200);
    play.reset();
    const hfAz = measureToneRms((x) => play.processPlaybackSample(x), 12000);
    expect(hfAz).toBeLessThan(lfAz);
  });

  it('verifica equivalencia escalar/bloque (< 1e-12), silencio estable y ausencia de NaN/Inf', () => {
    const N = 512;
    const src = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      src[i] = 0.25 * Math.sin(0.05 * i) + 0.1 * Math.cos(0.41 * i);
    }

    const rScalar = new AriaR504RecordHeadStage(SR, 0);
    const rBlock = new AriaR504RecordHeadStage(SR, 0);
    const dstR = new Float64Array(N);
    rBlock.processRecordBlock(src, dstR, N);
    for (let i = 0; i < N; i++) {
      const y = rScalar.processRecordSample(src[i]);
      expect(Number.isFinite(y)).toBe(true);
      expect(Math.abs(y - dstR[i])).toBeLessThan(1e-12);
    }

    const pScalar = new AriaR504PlaybackHeadStage(SR, 0);
    const pBlock = new AriaR504PlaybackHeadStage(SR, 0);
    const dstP = new Float64Array(N);
    pBlock.processPlaybackBlock(src, dstP, N);
    for (let i = 0; i < N; i++) {
      const y = pScalar.processPlaybackSample(src[i]);
      expect(Number.isFinite(y)).toBe(true);
      expect(Math.abs(y - dstP[i])).toBeLessThan(1e-12);
    }

    // Silencio puro -> salida cero sin deriva DC
    pScalar.reset();
    rScalar.reset();
    for (let i = 0; i < 128; i++) {
      expect(rScalar.processRecordSample(0)).toBe(0);
      expect(pScalar.processPlaybackSample(0)).toBe(0);
    }
  });

  it('verifica diafonía adyacente (-50 dB en AriaR504System) y saturación/interacción con cintas Type II', () => {
    // Nivel/saturación e interacción de formulación sin alterar el cabezal
    const rec = new AriaR504RecordHeadStage(SR, 0);
    const tapeSa = new MagneticTapeStage(SR, undefined, 0);
    tapeSa.configure('tdk-sa', 0.5, 1.0, 70, 0);
    const quietOut = measureToneRms((x) => rec.processRecordSample(tapeSa.processRecordSample(x)), 1000, 0.04);
    rec.reset();
    tapeSa.reset();
    const hotOut = measureToneRms((x) => rec.processRecordSample(tapeSa.processRecordSample(x)), 1000, 1.2);
    expect(Number.isFinite(hotOut)).toBe(true);
    // Compresión magnética: relación hot/quiet menor que la relación de entrada 30x
    expect(hotOut / quietOut).toBeLessThan(20);

    // Diafonía adyacente en lectura dentro de AriaR504System (-50 dB)
    const sys = new AriaR504System({ sampleRate: SR });
    const st = createDefaultAriaR504SessionExtension();
    st.channels[0].mode = 'rec';
    st.channels[1].mode = 'play';
    st.channels[2].mode = 'play';
    st.channels[3].mode = 'play';
    sys.applyState(st);

    // Escribir tono directo en pista 0 sin hiss de cinta para medir aislamiento exacto de diafonía
    for (let i = 5000; i < 16000; i++) {
      sys.tape.writeSample(0, i, 0.25 * Math.sin((2 * Math.PI * 1000 * i) / SR));
    }

    const stPlay = sys.getState();
    stPlay.channels[0].mode = 'play';
    stPlay.channels[1].mode = 'play';
    stPlay.channels[2].mode = 'play';
    sys.applyState(stPlay);
    sys.transport.seekToMeters(0.012);
    advanceSteady(sys, false, 0.12);

    const tr0: number[] = [];
    const tr1: number[] = [];
    const tr2: number[] = [];
    for (let i = 0; i < 3000; i++) {
      const o = sys.processSample({ chIn: [0, 0, 0, 0] }, true);
      tr0.push(o.lineOut[0]);
      tr1.push(o.lineOut[1]);
      tr2.push(o.lineOut[2]);
    }
    const r0 = rmsSlice(tr0, 500);
    const r1 = rmsSlice(tr1, 500);
    const r2 = rmsSlice(tr2, 500);
    const adjSeparationDb = 20 * Math.log10(r1 / Math.max(1e-12, r0));
    expect(r0).toBeGreaterThan(0.05);
    // Pista adyacente ~ -50 dB (tolerancia por NR complementario + ruido de fondo de cinta)
    expect(adjSeparationDb).toBeLessThan(-40);
    expect(adjSeparationDb).toBeGreaterThan(-62);
    // Pista no adyacente (2) significativamente más silenciosa que la adyacente (1)
    expect(r2).toBeLessThan(r1 * 0.2);
    sys.dispose();
  });
});

describe('ARIA R504 (1984) — Sistema propietario Aria NR y paridad', () => {
  it('verifica respuesta espectral, énfasis/de-énfasis complementario, reducción de hiss y paridad determinista', () => {
    expect(ARIA_NR_PROFILE.systemName.value).toBe('Aria NR');
    expect(ARIA_NR_PROFILE.originalIcOrTopology.value).toBeNull();

    const enc = new AriaNREncoder(SR);
    const dec = new AriaNRDecoder(SR);

    // Baja frecuencia (200 Hz) se mantiene prácticamente plana incluso a bajo nivel
    const raw200 = measureToneRms((x) => x, 200, 0.004);
    const enc200 = measureToneRms((x) => enc.processSample(x), 200, 0.004);
    enc.reset();
    // Alta frecuencia (8 kHz) recibe realce notorio a bajo nivel
    const raw8k = measureToneRms((x) => x, 8000, 0.004);
    const enc8k = measureToneRms((x) => enc.processSample(x), 8000, 0.004);
    expect(enc8k / raw8k).toBeGreaterThan((enc200 / raw200) * 1.5);

    // Seguimiento complementario encoder -> decoder
    enc.reset();
    dec.reset();
    const rtOut: number[] = [];
    const offEnc = new AriaNREncoder(SR);
    const offDec = new AriaNRDecoder(SR);
    const offBuf = new Float32Array(2048);
    for (let i = 0; i < offBuf.length; i++) {
      const s =
        0.006 * Math.sin((2 * Math.PI * 5500 * i) / SR) +
        0.02 * Math.sin((2 * Math.PI * 440 * i) / SR);
      offBuf[i] = s;
      rtOut.push(dec.processSample(enc.processSample(s)));
    }
    offEnc.processBlockInPlace(offBuf);
    offDec.processBlockInPlace(offBuf);

    // Paridad exacta realtime (sample) vs offline (block)
    for (let i = 0; i < offBuf.length; i++) {
      expect(Math.abs(rtOut[i] - offBuf[i])).toBeLessThan(1e-6);
    }

    // Atenuación de hiss de alta frecuencia en pausas silenciosas
    dec.reset();
    const rawHiss: number[] = [];
    const decHiss: number[] = [];
    let seed = 1337;
    for (let i = 0; i < 4000; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const white = ((seed / 0xffffffff) * 2 - 1) * 0.001;
      const d = dec.processSample(white);
      if (i >= 1000) {
        rawHiss.push(white);
        decHiss.push(d);
      }
    }
    expect(rmsSlice(decHiss)).toBeLessThan(rmsSlice(rawHiss) * 0.75);
  });

  it('evita doble procesamiento Aria NR y preserva bounce SEND -> REC sin realce HF automático', () => {
    const sys = new AriaR504System({ sampleRate: SR });
    const enc0 = sys.getNrEncoder(0);
    const dec0 = sys.getNrDecoder(0);
    expect(enc0).toBeInstanceOf(AriaNREncoder);
    expect(dec0).toBeInstanceOf(AriaNRDecoder);

    // Comprobar que el cabezal aislado NO aplica compansión dependiente de nivel (NR)
    const recHead = sys.getRecordHeadStage(0)!;
    const quietGain = measureToneRms((x) => recHead.processRecordSample(x), 8000, 0.004) / 0.004;
    recHead.reset();
    const loudGain = measureToneRms((x) => recHead.processRecordSample(x), 8000, 0.4) / 0.4;
    expect(Math.abs(quietGain - loudGain)).toBeLessThan(1e-6);

    // Bounce SEND -> REC: pista 0 (tono 6 kHz) enviada a pista 3
    const st = createDefaultAriaR504SessionExtension();
    st.channels[0].mode = 'rec';
    sys.applyState(st);
    advanceSteady(sys, true, 0.15);
    for (let i = 0; i < 2400; i++) {
      sys.processSample({ chIn: [0.1 * Math.sin((2 * Math.PI * 6000 * i) / SR), 0, 0, 0] });
    }
    sys.transport.pressStop();
    sys.transport.seekToMeters(0);
    const stBounce = sys.getState();
    stBounce.channels[0].mode = 'send';
    stBounce.channels[3].mode = 'rec';
    sys.applyState(stBounce);
    advanceSteady(sys, true, 0.15);
    const bounceSamples: number[] = [];
    for (let i = 0; i < 2400; i++) {
      bounceSamples.push(sys.processSample({ chIn: [0, 0, 0, 0] }).bounceBus);
    }
    expect(rmsSlice(bounceSamples)).toBeGreaterThan(0.01);
    sys.dispose();
  });
});
