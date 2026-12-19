/**
 * C.A.S.E. — Verification suite for ARIA STUDIOTRACK IIII R504 (1984)
 * Aria NR REC/PLAY remediation across all six AudioEngine print routes.
 *
 * Executable directly without external test runner dependencies:
 *   npx tsx src/tests/machines/AriaR504NrRemediation.test.ts
 */
import assert from 'node:assert/strict';
import {
  createCassetteState,
  getTapeMediumPhysicalSpec,
  resolveCassetteRecordedNr,
  SparseTapeMedium,
} from '../../cassette/Cassette';
import {
  decodeSerializedSparseChunk,
  parsePortableCassettePackage,
  type SerializedSparseChunk,
} from '../../cassette/CassetteLibrary';
import { PhysicalTapeHeadCoupler } from '../../dsp/heads/PhysicalTapeHeadCoupler';
import { AriaNRDecoder, AriaNREncoder } from '../../dsp/noise-reduction/AriaNR';
import { DbxTypeIIDecoder, DbxTypeIIEncoder } from '../../dsp/noise-reduction/DbxTypeII';
import { PreampAriaR504 } from '../../dsp/preamps/PreampAriaR504';
import { NOMINAL_0VU_INTERNAL } from '../../dsp/preamps/TascamPreamp';
import { Tascam244DspKernel } from '../../dsp/tape/TapeCoreKernel';
import { AudioEngine } from '../../engine/AudioEngine';
import { renderKernelOffline } from '../../engine/OfflineRenderer';
import { TransportEngine } from '../../engine/TransportEngine';
import {
  ARIA_R504_CASSETTE_FORMAT,
  ARIA_R504_HARDWARE_CONFIG,
  ARIA_R504_TAPE_CONFIG,
  createDefaultAriaR504SessionExtension,
} from '../../machines/ariaR504/AriaR504Config';
import { AriaR504System } from '../../machines/ariaR504/AriaR504System';
import {
  listRegisteredMachines,
  listRegisteredMachinesWithExpansions,
  resolveMachineHardwareConfig,
} from '../../machines/MachineRegistry';
import {
  createMachineTapePrintChannel,
  createRecordNrEncoderForSystem,
  resolveDefaultRecordNrForMachine,
} from '../../machines/MachineTapeContract';
import { generateDemoFourTrackSession } from '../../audio/demoStems';
import { createExternalStereoSupport } from '../../session/ExternalMixdown';
import { normalizeLoadedSession } from '../../session/Session';
import { TASCAM_244_HARDWARE_CONFIG } from '../../machines/tascam244/Tascam244Config';
import { DEFAULT_EXPERIMENTAL_LAB_CONFIG } from '../../cassette/TapeCompatibility';

const SR = 48000;
const BASE_VEL = ARIA_R504_TAPE_CONFIG.nominalSpeedCmPerSec.value / 100;

function rms(buf: Float32Array, start = 0, end = buf.length): number {
  let sum = 0;
  const n = Math.max(1, end - start);
  for (let i = start; i < end; i++) {
    sum += buf[i] * buf[i];
  }
  return Math.sqrt(sum / n);
}

function maxAbsDiff(a: Float32Array, b: Float32Array, start = 0, end = Math.min(a.length, b.length)): number {
  let max = 0;
  for (let i = start; i < end; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > max) max = d;
  }
  return max;
}

function makeAriaTransport(lengthMeters = 85.725): TransportEngine {
  return new TransportEngine(
    lengthMeters,
    ARIA_R504_HARDWARE_CONFIG.transport,
    ARIA_R504_CASSETTE_FORMAT,
    {
      hasZeroReturn: true,
      hasDualTapeSpeed: false,
      hasPitchEnableSwitch: false,
      hasMemorySearch: false,
    }
  );
}

function makeQuietHfTone(length: number, freqHz = 6000, amp = 0.025): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = Math.sin((2 * Math.PI * freqHz * i) / SR) * amp;
  }
  return out;
}

function printAriaReference(
  input: Float32Array,
  trackIndex: number,
  options: {
    withEncoder: boolean;
    doubleEncoder?: boolean;
    withPreamp?: boolean;
    scale?: number;
    formulationId?: 'tdk-sa' | 'maxell-xl2' | 'tdk-ad';
    biasOffset?: number;
  }
): Float32Array {
  const out = new Float32Array(input.length);
  const preamp = options.withPreamp ? new PreampAriaR504(SR, ARIA_R504_HARDWARE_CONFIG.preamp) : null;
  preamp?.setTrimDb(0, true);
  const enc1 = options.withEncoder ? new AriaNREncoder(SR) : null;
  const enc2 = options.doubleEncoder ? new AriaNREncoder(SR) : null;
  const printChannel = createMachineTapePrintChannel(SR, ARIA_R504_HARDWARE_CONFIG, trackIndex, {
    formulationId: options.formulationId ?? 'tdk-sa',
    biasOffset: options.biasOffset ?? 0.5,
    coercivityRetention: 1.0,
  });
  const scale = options.scale ?? NOMINAL_0VU_INTERNAL;
  for (let i = 0; i < input.length; i++) {
    let s = input[i] * scale;
    if (preamp) s = preamp.processSample(s, true);
    if (enc1) s = enc1.processSample(s);
    if (enc2) s = enc2.processSample(s);
    out[i] = printChannel.processSample(s);
  }
  return out;
}

let passed = 0;
function test(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

// ---------------------------------------------------------------------------
// 1. MachineTapeContract helpers
// ---------------------------------------------------------------------------
test('Contract resolves aria-nr and instantiates AriaNREncoder for aria-r504', () => {
  assert.equal(resolveDefaultRecordNrForMachine(ARIA_R504_HARDWARE_CONFIG), 'aria-nr');
  const enc = createRecordNrEncoderForSystem(SR, ARIA_R504_HARDWARE_CONFIG, 'aria-nr');
  assert.ok(enc instanceof AriaNREncoder, 'Expected AriaNREncoder instance');
  assert.equal(enc.systemId, 'aria-nr');
});

// ---------------------------------------------------------------------------
// 2. Encoder / Decoder correspondence (single encode, single decode)
// ---------------------------------------------------------------------------
test('AriaNREncoder and AriaNRDecoder are complementary on quiet HF signals', () => {
  const src = makeQuietHfTone(4096, 6000, 0.02);
  const enc = new AriaNREncoder(SR);
  const dec = new AriaNRDecoder(SR);
  const encoded = new Float32Array(src.length);
  const decoded = new Float32Array(src.length);
  const rawDecoded = new Float32Array(src.length);
  const rawDec = new AriaNRDecoder(SR);

  for (let i = 0; i < src.length; i++) {
    encoded[i] = enc.processSample(src[i]);
    decoded[i] = dec.processSample(encoded[i]);
    rawDecoded[i] = rawDec.processSample(src[i]);
  }

  const srcRms = rms(src, 1500);
  const encRms = rms(encoded, 1500);
  const decRms = rms(decoded, 1500);
  const rawDecRms = rms(rawDecoded, 1500);

  assert.ok(encRms > srcRms * 1.4, `Expected HF boost on encode (${encRms} vs ${srcRms})`);
  assert.ok(
    Math.abs(decRms - srcRms) / srcRms < 0.15,
    `Expected complementary decode RMS within 15% on quiet HF approximation (${decRms} vs ${srcRms})`
  );
  assert.ok(rawDecRms < srcRms * 0.7, `Expected attenuation on unencoded HF decode (${rawDecRms} vs ${srcRms})`);

  // Healthy signal level (near VU nominal) tracks tightly toward unity
  const loud = makeQuietHfTone(4096, 6000, 0.25);
  const loudEnc = new AriaNREncoder(SR);
  const loudDec = new AriaNRDecoder(SR);
  const loudDecoded = new Float32Array(loud.length);
  for (let i = 0; i < loud.length; i++) {
    loudDecoded[i] = loudDec.processSample(loudEnc.processSample(loud[i]));
  }
  const loudInRms = rms(loud, 1500);
  const loudOutRms = rms(loudDecoded, 1500);
  assert.ok(
    Math.abs(loudOutRms - loudInRms) / loudInRms < 0.05,
    `Expected healthy-level complementary decode within 5% (${loudOutRms} vs ${loudInRms})`
  );
});

// ---------------------------------------------------------------------------
// 3. Route 1: seedDemoCassetteContent()
// ---------------------------------------------------------------------------
test('Route 1 (seedDemoCassetteContent) prints ARIA R504 demo tracks through AriaNREncoder', () => {
  const engine = new AudioEngine();
  engine.selectMachine('aria-r504');
  (engine as unknown as { seedDemoCassetteContent: () => void }).seedDemoCassetteContent();
  const snapshot = engine.getSnapshot();
  assert.equal(engine.getHardwareConfig().identity.machineId, 'aria-r504');
  assert.equal(snapshot.cassette.recordedNrSystem, 'aria-nr');

  const tape = (engine as unknown as { tape: SparseTapeMedium }).tape;
  const stems = generateDemoFourTrackSession(SR);
  const checkLen = Math.min(8192, stems[0].length);

  const actual = new Float32Array(checkLen);
  for (let i = 0; i < checkLen; i++) actual[i] = tape.readSample(0, i);

  const refEncoded = printAriaReference(stems[0].subarray(0, checkLen), 0, {
    withEncoder: true,
    formulationId: snapshot.cassette.formulationId,
    biasOffset: 0.5,
  });
  const refBypassed = printAriaReference(stems[0].subarray(0, checkLen), 0, {
    withEncoder: false,
    formulationId: snapshot.cassette.formulationId,
    biasOffset: 0.5,
  });

  const diffToEncoded = maxAbsDiff(actual, refEncoded);
  const diffToBypassed = maxAbsDiff(actual, refBypassed);

  assert.ok(diffToEncoded < 1e-6, `Expected seedDemoCassetteContent match with AriaNREncoder (diff=${diffToEncoded})`);
  assert.ok(diffToBypassed > 1e-2, `Expected seedDemoCassetteContent to differ from unencoded tape (diff=${diffToBypassed})`);
});

// ---------------------------------------------------------------------------
// 4. Route 2: createPermanentReferenceCassetteBundle()
// ---------------------------------------------------------------------------
test('Route 2 (createPermanentReferenceCassetteBundle) encodes ARIA R504 reference with AriaNREncoder', () => {
  const engine = new AudioEngine();
  engine.selectMachine('aria-r504');
  const bundle = (
    engine as unknown as {
      createPermanentReferenceCassetteBundle: (machineId?: string) => {
        state: { recordedNrSystem: string; formulationId: 'tdk-sa' };
        sampleRate: number;
        chunks: SerializedSparseChunk[];
      };
    }
  ).createPermanentReferenceCassetteBundle('aria-r504');

  assert.equal(bundle.state.recordedNrSystem, 'aria-nr');

  const ch0Chunk = bundle.chunks.find((c) => c.trackIndex === 0 && c.chunkId === 0);
  assert.ok(ch0Chunk, 'Expected track 0 chunkId 0');
  const ch0Data = decodeSerializedSparseChunk(ch0Chunk);

  const stems = generateDemoFourTrackSession(bundle.sampleRate);
  const checkLen = Math.min(8192, ch0Data.length, stems[0].length);
  const actual = ch0Data.subarray(0, checkLen);

  const refEncoded = printAriaReference(stems[0].subarray(0, checkLen), 0, {
    withEncoder: true,
    withPreamp: true,
    formulationId: 'tdk-sa',
    biasOffset: 0.5,
  });
  const refBypassed = printAriaReference(stems[0].subarray(0, checkLen), 0, {
    withEncoder: false,
    withPreamp: true,
    formulationId: 'tdk-sa',
    biasOffset: 0.5,
  });

  const diffToEncoded = maxAbsDiff(actual, refEncoded);
  const diffToBypassed = maxAbsDiff(actual, refBypassed);

  assert.ok(diffToEncoded < 1e-6, `Expected ref cassette match with AriaNREncoder (diff=${diffToEncoded})`);
  assert.ok(diffToBypassed > 1e-2, `Expected ref cassette to differ from unencoded tape (diff=${diffToBypassed})`);
});

// ---------------------------------------------------------------------------
// 5. Route 6: importFloat32ToTrack()
// ---------------------------------------------------------------------------
test('Route 6 (importFloat32ToTrack) encodes once, preserves source buffer, and switches channel to play', () => {
  const engine = new AudioEngine();
  engine.selectMachine('aria-r504');
  const src = makeQuietHfTone(6000, 5500, 0.04);
  const srcBackup = new Float32Array(src);

  engine.importFloat32ToTrack(2, src, SR, 'HF Test Track 3', {
    replaceFullTrack: true,
    setInputSelectTape: true,
  });

  assert.equal(maxAbsDiff(src, srcBackup), 0, 'Caller Float32Array must not be mutated');
  const ariaExt = engine.getAriaR504Extension();
  assert.equal(ariaExt.channels[2].mode, 'play', 'Imported track should switch to play mode');

  const tape = (engine as unknown as { tape: SparseTapeMedium }).tape;
  const effBias = (engine as unknown as { getEffectiveCassetteBiasOffset: () => number }).getEffectiveCassetteBiasOffset();
  const formulationId = engine.getSnapshot().cassette.formulationId;

  const actual = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) actual[i] = tape.readSample(2, i);

  const refOnce = printAriaReference(src, 2, { withEncoder: true, formulationId, biasOffset: effBias });
  const refNone = printAriaReference(src, 2, { withEncoder: false, formulationId, biasOffset: effBias });
  const refDouble = printAriaReference(src, 2, {
    withEncoder: true,
    doubleEncoder: true,
    formulationId,
    biasOffset: effBias,
  });

  assert.ok(maxAbsDiff(actual, refOnce) < 1e-6, 'importFloat32ToTrack must match single AriaNREncoder pass');
  assert.ok(maxAbsDiff(actual, refNone) > 1e-3, 'importFloat32ToTrack must differ from unencoded print');
  assert.ok(maxAbsDiff(actual, refDouble) > 1e-3, 'importFloat32ToTrack must NOT double-encode');
});

// ---------------------------------------------------------------------------
// 6. Route 5: importExternalMixdownToTrackPair()
// ---------------------------------------------------------------------------
test('Route 5 (importExternalMixdownToTrackPair) encodes stereo pair once and leaves source unmutated', () => {
  const engine = new AudioEngine();
  engine.selectMachine('aria-r504');
  const left = makeQuietHfTone(4096, 4800, 0.08);
  const right = makeQuietHfTone(4096, 6200, 0.06);
  const leftBackup = new Float32Array(left);
  const rightBackup = new Float32Array(right);

  engine.importExternalMixdownToTrackPair(
    {
      id: 'ext-aria-test',
      label: 'Aria Ext Mix',
      deviceUsed: 'External Deck',
      sampleRate: SR,
      durationSeconds: left.length / SR,
      createdAtIso: new Date().toISOString(),
      leftChannel: left,
      rightChannel: right,
    },
    '1-2'
  );

  assert.equal(maxAbsDiff(left, leftBackup), 0, 'External leftChannel must not be mutated');
  assert.equal(maxAbsDiff(right, rightBackup), 0, 'External rightChannel must not be mutated');

  const tape = (engine as unknown as { tape: SparseTapeMedium }).tape;
  const effBias = (engine as unknown as { getEffectiveCassetteBiasOffset: () => number }).getEffectiveCassetteBiasOffset();
  const formulationId = engine.getSnapshot().cassette.formulationId;

  const actualL = new Float32Array(left.length);
  const actualR = new Float32Array(right.length);
  for (let i = 0; i < left.length; i++) {
    actualL[i] = tape.readSample(0, i);
    actualR[i] = tape.readSample(1, i);
  }

  const refL = printAriaReference(left, 0, {
    withEncoder: true,
    scale: 1 / 2.5,
    formulationId,
    biasOffset: effBias,
  });
  const refLNone = printAriaReference(left, 0, {
    withEncoder: false,
    scale: 1 / 2.5,
    formulationId,
    biasOffset: effBias,
  });
  const refR = printAriaReference(right, 1, {
    withEncoder: true,
    scale: 1 / 2.5,
    formulationId,
    biasOffset: effBias,
  });

  assert.ok(maxAbsDiff(actualL, refL) < 1e-6, 'Track 1 must match single AriaNREncoder pass');
  assert.ok(maxAbsDiff(actualL, refLNone) > 1e-3, 'Track 1 must differ from unencoded print');
  assert.ok(maxAbsDiff(actualR, refR) < 1e-6, 'Track 2 must match single AriaNREncoder pass');
});

// ---------------------------------------------------------------------------
// 7. Route 3: executeTapeTransfer() (analog line-out AND raw-flux compatible-tape-dub)
// ---------------------------------------------------------------------------
test('Route 3 (executeTapeTransfer) encodes once on analog transfer and avoids double-encoding on compatible-tape-dub', () => {
  const engine = new AudioEngine();
  engine.selectMachine('aria-r504');
  const src = makeQuietHfTone(8192, 5000, 0.04);
  engine.importFloat32ToTrack(0, src, SR, 'Transfer Source', {
    replaceFullTrack: true,
    setInputSelectTape: true,
  });
  const origTape = (engine as unknown as { tape: SparseTapeMedium }).tape;
  const origSnapshot = new Float32Array(2048);
  for (let i = 0; i < origSnapshot.length; i++) origSnapshot[i] = origTape.readSample(0, i);

  // 3a: Analog line-outs-direct transfer aria-r504 -> aria-r504 (decodes source, re-encodes target once)
  const analogRes = engine.executeTapeTransfer('line-outs-direct', {
    targetMachineId: 'aria-r504',
    sourceTracks: [0],
    mountResult: false,
  });
  assert.equal(analogRes.ok, true);
  assert.equal(analogRes.bundle?.state.recordedNrSystem, 'aria-nr');
  assert.equal(analogRes.provenance?.targetMachineId, 'aria-r504');
  const analogChunk = analogRes.bundle?.chunks.find((c) => c.trackIndex === 0 && c.chunkId === 0);
  assert.ok(analogChunk, 'Expected track 0 chunkId 0 in analog transfer bundle');
  const analogData = decodeSerializedSparseChunk(analogChunk);
  assert.ok(rms(analogData, 1024, 6000) > 1e-3, 'Analog transfer must produce decoded->encoded audio');

  // Verify original tape was not mutated
  const origAfterAnalog = new Float32Array(2048);
  for (let i = 0; i < origAfterAnalog.length; i++) origAfterAnalog[i] = origTape.readSample(0, i);
  assert.equal(maxAbsDiff(origSnapshot, origAfterAnalog), 0, 'Source tape must remain untouched after transfer');

  // 3b: Raw-flux compatible-tape-dub aria-r504 -> aria-r504 (MUST NOT double-encode Aria NR)
  const dubRes = engine.executeTapeTransfer('compatible-tape-dub', {
    targetMachineId: 'aria-r504',
    sourceTracks: [0],
    mountResult: false,
  });
  assert.equal(dubRes.ok, true);
  assert.equal(dubRes.bundle?.state.recordedNrSystem, 'aria-nr');
  const dubChunk = dubRes.bundle?.chunks.find((c) => c.trackIndex === 0 && c.chunkId === 0);
  assert.ok(dubChunk, 'Expected track 0 chunkId 0 in compatible-tape-dub bundle');
  const dubData = decodeSerializedSparseChunk(dubChunk);

  // Compare dub output energy against source track energy — raw dub must stay near source level (no second HF boost)
  const srcRms = rms(origSnapshot, 1000, 2048);
  const dubRms = rms(dubData, 1000, 2048);
  // Compute what a double-encoded pass of origSnapshot would have produced
  const doubleEncBuf = printAriaReference(origSnapshot, 0, {
    withEncoder: true,
    scale: 1.0,
    formulationId: engine.getSnapshot().cassette.formulationId,
    biasOffset: 0.5,
  });
  const doubleEncRms = rms(doubleEncBuf, 1000, 2048);
  assert.ok(
    Math.abs(dubRms - srcRms) < Math.abs(doubleEncRms - srcRms),
    `Raw-flux compatible-tape-dub must NOT double-encode (src=${srcRms.toFixed(4)}, dub=${dubRms.toFixed(4)}, doubleEnc=${doubleEncRms.toFixed(4)})`
  );
  // Check exact match when passing unencoded raw flux through print channel without a second AriaNREncoder
  const noReencode = printAriaReference(origSnapshot, 0, {
    withEncoder: false,
    scale: 1.0,
    formulationId: engine.getSnapshot().cassette.formulationId,
    biasOffset: 0.5,
  });
  // Slight coupling scaling from PhysicalTapeHeadCoupler may exist, so verify correlation/level proximity vs double-encode
  const noReencodeRms = rms(noReencode, 1000, 2048);
  assert.ok(
    Math.abs(dubRms - noReencodeRms) < 0.02,
    `Dub RMS should match non-reencoded raw flux path (${dubRms.toFixed(4)} vs ${noReencodeRms.toFixed(4)})`
  );
});

// ---------------------------------------------------------------------------
// 8. Route 4: bounceTracks()
// ---------------------------------------------------------------------------
test('Route 4 (bounceTracks) decodes ARIA source once and encodes target once with AriaNREncoder', () => {
  const engine = new AudioEngine();
  engine.selectMachine('aria-r504');
  const src = makeQuietHfTone(8192, 4000, 0.05);
  engine.importFloat32ToTrack(0, src, SR, 'Bounce Src', {
    replaceFullTrack: true,
    setInputSelectTape: true,
  });
  // Ensure clean destination track 3
  const tape = (engine as unknown as { tape: SparseTapeMedium }).tape;
  tape.eraseRange(3, 0, tape.totalSamplesPerTrack, 0);

  const ariaExt = engine.getAriaR504Extension();
  engine.applyAriaR504Extension({
    ...ariaExt,
    powerOn: true,
    footswitchClosed: false,
    channels: ariaExt.channels.map((ch, idx) => ({
      ...ch,
      mode: 'play' as const,
      inputLevel: idx === 3 ? 0.75 : ch.inputLevel, // unity gain = 1.0
      outputLevel: idx === 0 ? 0.75 : 0, // unity gain = 1.0
      pan: -1,
    })) as typeof ariaExt.channels,
  });

  const bounceRes = engine.bounceTracks([0], 3);
  assert.equal(bounceRes.ok, true, bounceRes.error ?? 'bounceTracks failed');

  const bounced = new Float32Array(8192);
  for (let i = 0; i < bounced.length; i++) bounced[i] = tape.readSample(3, i);
  const bouncedRms = rms(bounced, 2000, 7000);
  assert.ok(bouncedRms > 5e-3, `Expected audible bounced signal on track 3 (rms=${bouncedRms})`);

  // Reproduce standalone source playback through AriaR504System (decode once)
  const srcTransport = makeAriaTransport(engine.getSnapshot().cassette.totalLengthMeters);
  const srcSys = new AriaR504System({ sampleRate: SR, tape, transport: srcTransport });
  const effBias = (engine as unknown as { getEffectiveCassetteBiasOffset: () => number }).getEffectiveCassetteBiasOffset();
  const snapCass = engine.getSnapshot().cassette;
  srcSys.setCassetteProfile(
    snapCass.formulationId,
    effBias,
    1.0,
    snapCass.defects,
    snapCass.recordedCalibrationTrimDb ?? 0
  );
  srcSys.applyState({
    ...engine.getAriaR504Extension(),
    powerOn: true,
    footswitchClosed: false,
    outputLevel: 0.75,
    channels: engine.getAriaR504Extension().channels.map((ch, idx) => ({
      ...ch,
      mode: 'play' as const,
      outputLevel: idx === 0 ? 0.75 : 0,
      pan: -1,
    })) as typeof ariaExt.channels,
  });
  srcTransport.pressPlay();
  const decodedMono = new Float32Array(8192);
  const zeroIn = { chIn: [0, 0, 0, 0] as const };
  for (let i = 0; i < 8192; i++) {
    const st = srcSys.processSample(zeroIn, true);
    decodedMono[i] = st.mixdownOutL;
  }

  const formulationId = snapCass.formulationId;
  const expectedEncoded = printAriaReference(decodedMono, 3, {
    withEncoder: true,
    scale: 1.0,
    formulationId,
    biasOffset: 0.5,
  });
  const expectedBypassed = printAriaReference(decodedMono, 3, {
    withEncoder: false,
    scale: 1.0,
    formulationId,
    biasOffset: 0.5,
  });

  const diffEnc = maxAbsDiff(bounced, expectedEncoded, 1000, 7000);
  const diffByp = maxAbsDiff(bounced, expectedBypassed, 1000, 7000);
  assert.ok(diffEnc < 1e-4, `bounceTracks must match AriaNREncoder print of decoded source (diffEnc=${diffEnc}, diffByp=${diffByp})`);
  assert.ok(diffByp > diffEnc * 10 && diffByp > 1e-3, `bounceTracks must differ from unencoded bounce (diffByp=${diffByp}, diffEnc=${diffEnc})`);
});

// ---------------------------------------------------------------------------
// 9. Tape stability & REC monitoring isolation
// ---------------------------------------------------------------------------
test('Tape playback is deterministic with zero wear and REC monitoring is pre-NR/pre-tape', () => {
  const tape = new SparseTapeMedium(85.725, BASE_VEL, SR, 4);
  const src = makeQuietHfTone(4096, 5000, 0.04);
  const printed = printAriaReference(src, 0, { withEncoder: true, scale: 1.0 });
  tape.writeBlock(0, 0, printed, printed.length);
  const tapeBefore = new Float32Array(printed.length);
  for (let i = 0; i < printed.length; i++) tapeBefore[i] = tape.readSample(0, i);

  const runPlay = (): Float32Array => {
    const tr = makeAriaTransport();
    const sys = new AriaR504System({ sampleRate: SR, tape, transport: tr });
    const ext = createDefaultAriaR504SessionExtension();
    sys.applyState({
      ...ext,
      powerOn: true,
      footswitchClosed: false,
      outputLevel: 0.75,
      channels: ext.channels.map((ch, i) => ({
        ...ch,
        mode: 'play' as const,
        outputLevel: i === 0 ? 0.75 : 0,
        pan: 0,
      })) as typeof ext.channels,
    });
    tr.pressPlay();
    const out = new Float32Array(2048);
    for (let i = 0; i < out.length; i++) {
      out[i] = sys.processSample({ chIn: [0, 0, 0, 0] }, true).lineOut[0];
    }
    return out;
  };

  const pass1 = runPlay();
  const pass2 = runPlay();
  assert.equal(maxAbsDiff(pass1, pass2), 0, 'Sequential playback passes must be identical (zero wear)');

  const tapeAfter = new Float32Array(printed.length);
  for (let i = 0; i < printed.length; i++) tapeAfter[i] = tape.readSample(0, i);
  assert.equal(maxAbsDiff(tapeBefore, tapeAfter), 0, 'Playback must never mutate SparseTapeMedium');

  // Verify REC input monitoring is pre-NR (flat gain vs encoded tape HF boost)
  const recTape = new SparseTapeMedium(85.725, BASE_VEL, SR, 4);
  const recTr = makeAriaTransport();
  const recSys = new AriaR504System({ sampleRate: SR, tape: recTape, transport: recTr });
  const recExt = createDefaultAriaR504SessionExtension();
  recSys.applyState({
    ...recExt,
    powerOn: true,
    footswitchClosed: false,
    channels: recExt.channels.map((ch, i) => ({
      ...ch,
      mode: i === 0 ? ('rec' as const) : ('play' as const),
      inputSource: 'line' as const,
      inputLevel: 0.75,
      outputLevel: 0.75,
      loop: { uJointBridged: true },
    })) as typeof recExt.channels,
  });
  recTr.pressRecord();
  const monOut = new Float32Array(2048);
  const written = new Float32Array(2048);
  const recInput = makeQuietHfTone(2048, 6000, 0.025);
  for (let i = 0; i < recInput.length; i++) {
    const st = recSys.processSample({ chIn: [recInput[i], 0, 0, 0] }, true);
    monOut[i] = st.lineOut[0];
    written[i] = recTape.readSample(0, i);
  }
  const inRms = rms(recInput, 500);
  const monRms = rms(monOut, 500);
  const writtenRms = rms(written, 500);
  assert.ok(
    Math.abs(monRms - inRms) / inRms < 0.02,
    `REC monitor must remain unencoded dry input (${monRms} vs ${inRms})`
  );
  assert.ok(
    writtenRms > inRms * 1.1,
    `Tape write during REC must pass through AriaNREncoder (${writtenRms} vs ${inRms})`
  );
});

// ---------------------------------------------------------------------------
// 10. RT (Tascam244DspKernel.processBlock) vs Offline parity
// ---------------------------------------------------------------------------
test('RT kernel block processing matches renderKernelOffline identically for ARIA R504', () => {
  const engine = new AudioEngine();
  engine.selectMachine('aria-r504');
  (engine as unknown as { seedDemoCassetteContent: () => void }).seedDemoCassetteContent();
  const tape = (engine as unknown as { tape: SparseTapeMedium }).tape;
  const ariaExt = engine.getAriaR504Extension();
  const totalSamples = 2048;

  const runKernel = (offline: boolean): Float32Array => {
    const tr = makeAriaTransport(engine.getSnapshot().cassette.totalLengthMeters);
    const kernel = new Tascam244DspKernel(SR, tape, tr, ARIA_R504_HARDWARE_CONFIG, null);
    kernel.applyAriaR504Extension(
      {
        ...ariaExt,
        powerOn: true,
        footswitchClosed: false,
        outputLevel: 0.75,
        channels: ariaExt.channels.map((ch) => ({
          ...ch,
          mode: 'play' as const,
          outputLevel: 0.75,
        })) as typeof ariaExt.channels,
      },
      true
    );
    tr.pressPlay();
    if (offline) {
      const r = renderKernelOffline({ kernel, totalSamples, blockSize: 128, useLineOut: true });
      kernel.dispose();
      return r.left;
    }
    const out = new Float32Array(totalSamples);
    const zeroIn = new Float32Array(128);
    const lineL = new Float32Array(128);
    const lineR = new Float32Array(128);
    const outL = new Float32Array(128);
    const outR = new Float32Array(128);
    for (let off = 0; off < totalSamples; off += 128) {
      const len = Math.min(128, totalSamples - off);
      kernel.processBlock({
        inputs: [zeroIn, zeroIn, zeroIn, zeroIn],
        outputs: [outL, outR],
        lineOut: [lineL, lineR],
        blockSize: len,
      });
      out.set(lineL.subarray(0, len), off);
    }
    kernel.dispose();
    return out;
  };

  const rtLeft = runKernel(false);
  const offLeft = runKernel(true);
  assert.ok(rms(rtLeft) > 1e-3, 'Parity test must verify non-silent audio');
  assert.equal(maxAbsDiff(rtLeft, offLeft), 0, 'RT kernel and renderKernelOffline must be bit-identical');
});

// ---------------------------------------------------------------------------
// 11. Non-regression of the other 8 ROM models & session persistence
// ---------------------------------------------------------------------------
test('All 9 individual models keep unchanged NR defaults and session normalization remains valid', () => {
  const roms = listRegisteredMachines();
  const all = listRegisteredMachinesWithExpansions();
  assert.equal(roms.length, 9);
  assert.equal(all.length, 9);

  const expectedNrByModel: Record<string, string> = {
    'teac-144': 'dolby-b',
    'tascam-244': 'dbx-type-ii',
    'tascam-246': 'dbx-type-ii',
    'fostex-250': 'dolby-c',
    'fostex-x15': 'dolby-b',
    'yamaha-mt44': 'dolby-b',
    'clarion-5500': 'dolby-b',
    'cutec-mr402': 'none',
    'aria-r504': 'aria-nr',
  };

  for (const [machineId, expectedNr] of Object.entries(expectedNrByModel)) {
    const resolved = resolveMachineHardwareConfig(machineId as keyof typeof expectedNrByModel);
    assert.equal(resolved.usedFallback, false, `${machineId} should not use fallback`);
    assert.equal(
      resolveDefaultRecordNrForMachine(resolved.hardwareConfig),
      expectedNr,
      `${machineId} default NR changed unexpectedly`
    );
    const enc = createRecordNrEncoderForSystem(SR, resolved.hardwareConfig, expectedNr as never);
    if (expectedNr === 'none') {
      assert.equal(enc, null, `${machineId} should not create an NR encoder`);
    } else {
      assert.ok(enc !== null, `${machineId} should create an NR encoder for ${expectedNr}`);
    }
  }

  // Session persistence round-trip for aria-r504
  const engine = new AudioEngine();
  engine.selectMachine('aria-r504');
  const snap = engine.getSnapshot();
  assert.equal(snap.cassette.magneticState.coercivityRetention, 1.0);
  const reloaded = normalizeLoadedSession(JSON.parse(JSON.stringify(snap.session)));
  assert.equal(reloaded.machineId, 'aria-r504');
});

// ---------------------------------------------------------------------------
// 12. Finding 1: Cross-NR compatible-tape-dub (aria-r504 <-> tascam-244)
// ---------------------------------------------------------------------------
test('Finding 1: Cross-NR compatible-tape-dub decodes source NR once and encodes target NR once', () => {
  // 12a: aria-r504 -> tascam-244 (AriaNRDecoder -> DbxTypeIIEncoder)
  const engine = new AudioEngine();
  engine.selectMachine('aria-r504');
  const src = makeQuietHfTone(8192, 5000, 0.04);
  engine.importFloat32ToTrack(0, src, SR, 'Cross NR Src Aria', {
    replaceFullTrack: true,
    setInputSelectTape: true,
  });

  const origTape = (engine as unknown as { tape: SparseTapeMedium }).tape;
  const origCassette = engine.getSnapshot().cassette;
  const origBefore = new Float32Array(2048);
  for (let i = 0; i < origBefore.length; i++) origBefore[i] = origTape.readSample(0, i);

  const xferRes = engine.executeTapeTransfer('compatible-tape-dub', {
    targetMachineId: 'tascam-244',
    sourceTracks: [0],
    mountResult: false,
  });
  assert.equal(xferRes.ok, true, xferRes.error ?? 'aria-r504 -> tascam-244 failed');
  assert.equal(xferRes.bundle?.state.recordedNrSystem, 'dbx-type-ii');
  assert.ok(
    xferRes.provenance?.notes.includes('1× decode') &&
      xferRes.provenance?.notes.includes('1× encode'),
    'Provenance notes should document 1x decode and 1x encode'
  );

  // Confirm source tape remained untouched
  const origAfter = new Float32Array(2048);
  for (let i = 0; i < origAfter.length; i++) origAfter[i] = origTape.readSample(0, i);
  assert.equal(maxAbsDiff(origBefore, origAfter), 0, 'Original Aria tape must not be mutated');

  // Build exact reference: PhysicalTapeHeadCoupler -> AriaNRDecoder -> DbxTypeIIEncoder -> tascam-244 print
  const chunk = xferRes.bundle?.chunks.find((c) => c.trackIndex === 0 && c.chunkId === 0);
  assert.ok(chunk, 'Expected track 0 chunkId 0 in aria->244 dub bundle');
  const actual = decodeSerializedSparseChunk(chunk);
  const checkLen = Math.min(4096, actual.length, src.length);

  const coupler = new PhysicalTapeHeadCoupler(SR);
  coupler.configure({
    cassette: origCassette,
    hardwareConfig: ARIA_R504_HARDWARE_CONFIG,
    activeMachineSpeedMps: origCassette.recordedSpeedMetersPerSec ?? BASE_VEL,
    experimentalLab: DEFAULT_EXPERIMENTAL_LAB_CONFIG,
  });
  const recSpeedMps = origCassette.recordedSpeedMetersPerSec ?? BASE_VEL;
  const ariaDec = new AriaNRDecoder(SR);
  const dbxEnc = new DbxTypeIIEncoder(SR);
  const t244PrintTranscoded = createMachineTapePrintChannel(SR, TASCAM_244_HARDWARE_CONFIG, 0, {
    formulationId: origCassette.formulationId,
    biasOffset: 0.5,
    coercivityRetention: 1.0,
  });
  const dbxEncRaw = new DbxTypeIIEncoder(SR);
  const t244PrintNoDecode = createMachineTapePrintChannel(SR, TASCAM_244_HARDWARE_CONFIG, 0, {
    formulationId: origCassette.formulationId,
    biasOffset: 0.5,
    coercivityRetention: 1.0,
  });

  const expectedTranscoded = new Float32Array(checkLen);
  const expectedNoDecode = new Float32Array(checkLen);
  for (let i = 0; i < checkLen; i++) {
    const raw = coupler.readCoupledTrackSample(origTape, 0, (i / SR) * recSpeedMps, true);
    expectedTranscoded[i] = t244PrintTranscoded.processSample(
      dbxEnc.processSample(ariaDec.processSample(raw))
    );
    expectedNoDecode[i] = t244PrintNoDecode.processSample(dbxEncRaw.processSample(raw));
  }

  const diffTranscoded = maxAbsDiff(actual, expectedTranscoded, 0, checkLen);
  const diffNoDecode = maxAbsDiff(actual, expectedNoDecode, 0, checkLen);
  assert.ok(
    diffTranscoded < 1e-6,
    `aria-r504->tascam-244 dub must match 1x AriaNRDecoder + 1x DbxTypeIIEncoder (diff=${diffTranscoded})`
  );
  assert.ok(
    diffNoDecode > 1e-2,
    `aria-r504->tascam-244 dub must differ from raw no-decode transfer (diff=${diffNoDecode})`
  );

  // 12b: tascam-244 -> aria-r504 (DbxTypeIIDecoder -> AriaNREncoder)
  const eng244 = new AudioEngine();
  eng244.selectMachine('tascam-244');
  eng244.importFloat32ToTrack(0, src, SR, 'Cross NR Src 244', {
    replaceFullTrack: true,
    setInputSelectTape: true,
  });
  const tape244 = (eng244 as unknown as { tape: SparseTapeMedium }).tape;
  const cass244 = eng244.getSnapshot().cassette;
  const revRes = eng244.executeTapeTransfer('compatible-tape-dub', {
    targetMachineId: 'aria-r504',
    sourceTracks: [0],
    mountResult: false,
  });
  assert.equal(revRes.ok, true, revRes.error ?? 'tascam-244 -> aria-r504 failed');
  assert.equal(revRes.bundle?.state.recordedNrSystem, 'aria-nr');

  const revChunk = revRes.bundle?.chunks.find((c) => c.trackIndex === 0 && c.chunkId === 0);
  assert.ok(revChunk, 'Expected track 0 chunkId 0 in 244->aria dub bundle');
  const revActual = decodeSerializedSparseChunk(revChunk);
  const revCheckLen = Math.min(4096, revActual.length, src.length);

  const coupler244 = new PhysicalTapeHeadCoupler(SR);
  coupler244.configure({
    cassette: cass244,
    hardwareConfig: TASCAM_244_HARDWARE_CONFIG,
    activeMachineSpeedMps: cass244.recordedSpeedMetersPerSec ?? BASE_VEL,
    experimentalLab: DEFAULT_EXPERIMENTAL_LAB_CONFIG,
  });
  const dbxDec = new DbxTypeIIDecoder(SR);
  const ariaEnc = new AriaNREncoder(SR);
  const ariaPrint = createMachineTapePrintChannel(SR, ARIA_R504_HARDWARE_CONFIG, 0, {
    formulationId: cass244.formulationId,
    biasOffset: 0.5,
    coercivityRetention: 1.0,
  });
  const revExpected = new Float32Array(revCheckLen);
  for (let i = 0; i < revCheckLen; i++) {
    const raw = coupler244.readCoupledTrackSample(
      tape244,
      0,
      (i / SR) * (cass244.recordedSpeedMetersPerSec ?? BASE_VEL),
      true
    );
    revExpected[i] = ariaPrint.processSample(ariaEnc.processSample(dbxDec.processSample(raw)));
  }
  const revDiff = maxAbsDiff(revActual, revExpected, 0, revCheckLen);
  assert.ok(
    revDiff < 1e-6,
    `tascam-244->aria-r504 dub must match 1x DbxTypeIIDecoder + 1x AriaNREncoder (diff=${revDiff})`
  );
});

// ---------------------------------------------------------------------------
// 13. Finding 1 & 2: Explicit rejections & legacy unknown NR preservation
// ---------------------------------------------------------------------------
test('Finding 1 & 2: Ambiguous raw transfers are rejected explicitly and same-machine legacy NR stays undefined', () => {
  // 13a: yamaha-mt44 dolby-b-c -> aria-r504 rejected explicitly
  const yamahaEng = new AudioEngine();
  yamahaEng.selectMachine('yamaha-mt44');
  const internalYam = yamahaEng as unknown as {
    cassette: ReturnType<AudioEngine['getSnapshot']>['cassette'];
  };
  internalYam.cassette = { ...internalYam.cassette, recordedNrSystem: 'dolby-b-c' };
  const yamReject = yamahaEng.executeTapeTransfer('individual-track-transfer', {
    targetMachineId: 'aria-r504',
    sourceTracks: [0],
    mountResult: false,
  });
  assert.equal(yamReject.ok, false, 'dolby-b-c ambiguous raw transfer must be rejected');
  assert.ok(yamReject.error?.toLowerCase().includes('dolby'));

  // 13b: legacy Aria cassette without recordedNrSystem -> tascam-244 rejected explicitly
  const ariaEng = new AudioEngine();
  ariaEng.selectMachine('aria-r504');
  const internalAria = ariaEng as unknown as {
    cassette: ReturnType<AudioEngine['getSnapshot']>['cassette'];
  };
  internalAria.cassette = { ...internalAria.cassette, recordedNrSystem: undefined };
  const crossLegacyReject = ariaEng.executeTapeTransfer('compatible-tape-dub', {
    targetMachineId: 'tascam-244',
    sourceTracks: [0],
    mountResult: false,
  });
  assert.equal(
    crossLegacyReject.ok,
    false,
    'Cross-machine legacy transfer without recordedNrSystem must be rejected'
  );

  // 13c: same-machine legacy aria-r504 -> aria-r504 preserves undefined recordedNrSystem
  const sameLegacyRes = ariaEng.executeTapeTransfer('compatible-tape-dub', {
    targetMachineId: 'aria-r504',
    sourceTracks: [0],
    mountResult: false,
  });
  assert.equal(sameLegacyRes.ok, true, sameLegacyRes.error ?? 'Same-machine legacy dub should succeed');
  assert.equal(
    sameLegacyRes.bundle?.state.recordedNrSystem,
    undefined,
    'Same-machine legacy transfer must preserve undefined recordedNrSystem'
  );
});

// ---------------------------------------------------------------------------
// 14. Finding 2: Legacy cassettes without recordedNrSystem resolve to 'unknown'
// ---------------------------------------------------------------------------
test('Finding 2: Missing recordedNrSystem never defaults to dbx-type-ii from physical format', () => {
  const legacyAria = createCassetteState({
    id: 'legacy-aria-no-nr',
    label: 'Legacy Aria Cassette',
    formulationId: 'tdk-sa',
    lengthCode: 'C-60',
    hardwareConfig: ARIA_R504_HARDWARE_CONFIG,
  });
  delete legacyAria.recordedNrSystem;
  const legacySnapshot = JSON.stringify(legacyAria);

  const resolved = resolveCassetteRecordedNr(legacyAria);
  assert.equal(resolved.recordedNrSystem, 'unknown');
  assert.equal(resolved.status, 'unknown-legacy');

  const spec = getTapeMediumPhysicalSpec(legacyAria);
  assert.equal(spec.recordedNrSystem, 'unknown');
  assert.equal(spec.recordedNrSystemStatus, 'unknown-legacy');
  assert.equal(JSON.stringify(legacyAria), legacySnapshot, 'Must not mutate legacy CassetteState');

  // Compatibility analysis also preserves unknown-legacy and warns about ambiguity
  const engine = new AudioEngine();
  engine.selectMachine('aria-r504');
  const compat = engine.analyzeCassetteBundleCompatibility({
    state: legacyAria,
    sampleRate: SR,
    chunks: [],
    updatedAtMs: Date.now(),
  });
  assert.equal(compat.recordedNrSystem, 'unknown');
  assert.equal(compat.recordedNrSystemStatus, 'unknown-legacy');
  assert.ok(
    compat.consequences.some((c) => c.includes('No se infiere dbx ni Aria NR')),
    'Expected ambiguity notice in consequences for missing recordedNrSystem'
  );

  // Explicit NR stays explicit
  const explicitAria = { ...legacyAria, recordedNrSystem: 'aria-nr' as const };
  assert.deepEqual(resolveCassetteRecordedNr(explicitAria), {
    recordedNrSystem: 'aria-nr',
    status: 'explicit',
  });
});

// ---------------------------------------------------------------------------
// 15. Finding 3: RecordingRegion.nrMode === 'aria-nr' and history text
// ---------------------------------------------------------------------------
test('Finding 3: ARIA R504 commits nrMode="aria-nr" and logs "Aria NR" (never "DBX OFF") across all routes', () => {
  const engine = new AudioEngine();
  engine.selectMachine('aria-r504');
  (engine as unknown as { seedDemoCassetteContent: () => void }).seedDemoCassetteContent();
  let snap = engine.getSnapshot();
  assert.equal(snap.session.tracks[0].recordings[0]?.nrMode, 'aria-nr');
  assert.ok(
    snap.cassette.history.entries.some((e) => e.description.includes('Aria NR')),
    'seedDemoCassetteContent history must mention Aria NR'
  );
  assert.ok(
    !snap.cassette.history.entries.some((e) => e.description.includes('DBX OFF')),
    'ARIA R504 history must NEVER contain DBX OFF'
  );

  // importFloat32ToTrack
  const src = makeQuietHfTone(4096, 4200, 0.04);
  engine.importFloat32ToTrack(1, src, SR, 'Meta Check Track 2', { replaceFullTrack: true });
  snap = engine.getSnapshot();
  assert.equal(snap.session.tracks[1].recordings[0]?.nrMode, 'aria-nr');

  // importExternalMixdownToTrackPair
  const ext = createExternalStereoSupport({
    id: 'ext-meta-check',
    title: 'Meta Check Stereo',
    deviceUsed: 'External Deck',
    sourceMachineId: 'aria-r504',
    sourceCassetteId: 'cas-ext-meta',
    sampleRate: SR,
    left: src,
    right: src,
  });
  engine.importExternalMixdownToTrackPair(ext, '3-4');
  snap = engine.getSnapshot();
  assert.equal(snap.session.tracks[2].recordings[0]?.nrMode, 'aria-nr');
  assert.equal(snap.session.tracks[3].recordings[0]?.nrMode, 'aria-nr');

  // bounceTracks (clear track 3 first)
  const tape = (engine as unknown as { tape: SparseTapeMedium }).tape;
  tape.eraseRange(3, 0, tape.totalSamplesPerTrack, 0);
  (engine as unknown as { session: typeof snap.session }).session.tracks[3].recordings = [];
  const ariaExt = engine.getAriaR504Extension();
  engine.applyAriaR504Extension({
    ...ariaExt,
    powerOn: true,
    footswitchClosed: false,
    channels: ariaExt.channels.map((ch, idx) => ({
      ...ch,
      mode: 'play' as const,
      inputLevel: idx === 3 ? 0.75 : ch.inputLevel,
      outputLevel: idx === 0 ? 0.75 : 0,
      pan: -1,
    })) as typeof ariaExt.channels,
  });
  const bounceRes = engine.bounceTracks([0], 3);
  assert.equal(bounceRes.ok, true, bounceRes.error ?? 'bounce failed');
  snap = engine.getSnapshot();
  assert.equal(snap.session.tracks[3].recordings[0]?.nrMode, 'aria-nr');

  // executeTapeTransfer (mounted result)
  const mountedTransfer = engine.executeTapeTransfer('compatible-tape-dub', {
    targetMachineId: 'aria-r504',
    sourceTracks: [0],
    mountResult: true,
  });
  assert.equal(mountedTransfer.ok, true, mountedTransfer.error ?? 'mounted dub failed');
  snap = engine.getSnapshot();
  assert.equal(snap.session.tracks[0].recordings[0]?.nrMode, 'aria-nr');
  assert.ok(
    !snap.cassette.history.entries.some((e) => e.description.includes('DBX OFF')),
    'Mounted transfer history must NEVER contain DBX OFF'
  );

  // Persistence round-trip preserves nrMode='aria-nr'
  const reloaded = normalizeLoadedSession(JSON.parse(JSON.stringify(snap.session)));
  assert.equal(reloaded.tracks[0].recordings[0]?.nrMode, 'aria-nr');

  // Permanent reference mount configures nrMode='aria-nr'
  const refRecall = engine.recallPermanentReferenceCassette('aria-r504');
  assert.equal(refRecall.ok, true, refRecall.error ?? 'ref recall failed');
  snap = engine.getSnapshot();
  assert.equal(snap.session.tracks[0].recordings[0]?.nrMode, 'aria-nr');
});

// ---------------------------------------------------------------------------
// 16. Finding 4: Explicit preEncodedNrSystem flag on external imports
// ---------------------------------------------------------------------------
test('Finding 4: preEncodedNrSystem="aria-nr" skips re-encoding on Aria R504 and rejects non-Aria machines', () => {
  const engine = new AudioEngine();
  engine.selectMachine('aria-r504');
  const dry = makeQuietHfTone(4096, 6000, 0.03);
  const preEnc = new Float32Array(dry.length);
  const enc = new AriaNREncoder(SR);
  for (let i = 0; i < dry.length; i++) preEnc[i] = enc.processSample(dry[i]);

  // 16a: importFloat32ToTrack with explicit preEncodedNrSystem='aria-nr'
  const asset = engine.importFloat32ToTrack(0, preEnc, SR, 'Pre-Encoded Aria Track', {
    replaceFullTrack: true,
    preEncodedNrSystem: 'aria-nr',
  });
  assert.equal(asset.preEncodedNrSystem, 'aria-nr');
  const snapAfterMono = engine.getSnapshot();
  assert.equal(snapAfterMono.session.sourceAssets?.[asset.id]?.preEncodedNrSystem, 'aria-nr');
  assert.equal(snapAfterMono.session.tracks[0].recordings[0]?.nrMode, 'aria-nr');
  assert.ok(
    snapAfterMono.cassette.history.entries.some((e) => e.description.includes('precodificada')),
    'History must record pre-encoded Aria NR import note'
  );

  const tape = (engine as unknown as { tape: SparseTapeMedium }).tape;
  const effBias = (
    engine as unknown as { getEffectiveCassetteBiasOffset: () => number }
  ).getEffectiveCassetteBiasOffset();
  const formulationId = snapAfterMono.cassette.formulationId;
  const actualMono = new Float32Array(preEnc.length);
  for (let i = 0; i < preEnc.length; i++) actualMono[i] = tape.readSample(0, i);

  const refNoEncode = printAriaReference(preEnc, 0, {
    withEncoder: false,
    formulationId,
    biasOffset: effBias,
  });
  const refDoubleEncode = printAriaReference(preEnc, 0, {
    withEncoder: true,
    formulationId,
    biasOffset: effBias,
  });
  assert.ok(
    maxAbsDiff(actualMono, refNoEncode) < 1e-6,
    'Pre-encoded importFloat32ToTrack must skip AriaNREncoder'
  );
  assert.ok(
    maxAbsDiff(actualMono, refDoubleEncode) > 1e-3,
    'Pre-encoded importFloat32ToTrack must differ from re-encoded signal'
  );

  // 16b: importExternalMixdownToTrackPair with explicit preEncodedNrSystem='aria-nr'
  const extPreEnc = createExternalStereoSupport({
    id: 'ext-aria-pre-enc',
    title: 'Pre-Encoded Stereo Aria',
    deviceUsed: 'Aria R504 External',
    sourceMachineId: 'aria-r504',
    sourceCassetteId: 'cas-aria-pre',
    sampleRate: SR,
    left: preEnc,
    right: preEnc,
    preEncodedNrSystem: 'aria-nr',
  });
  engine.importExternalMixdownToTrackPair(extPreEnc, '1-2');
  const actualStereoL = new Float32Array(preEnc.length);
  for (let i = 0; i < preEnc.length; i++) actualStereoL[i] = tape.readSample(0, i);
  const refStereoNoEnc = printAriaReference(preEnc, 0, {
    withEncoder: false,
    scale: 1 / 2.5,
    formulationId,
    biasOffset: effBias,
  });
  const refStereoReEnc = printAriaReference(preEnc, 0, {
    withEncoder: true,
    scale: 1 / 2.5,
    formulationId,
    biasOffset: effBias,
  });
  assert.ok(
    maxAbsDiff(actualStereoL, refStereoNoEnc) < 1e-6,
    'Pre-encoded external stereo import must skip AriaNREncoder'
  );
  assert.ok(
    maxAbsDiff(actualStereoL, refStereoReEnc) > 1e-3,
    'Pre-encoded external stereo import must differ from re-encoded stereo signal'
  );
  const snapAfterStereo = engine.getSnapshot();
  assert.ok(
    snapAfterStereo.cassette.generations.some((g) =>
      g.calibrationNote.includes('precodificada en Aria NR')
    ),
    'Generation note must document pre-encoded Aria NR stereo import'
  );

  // 16c: Explicit rejection on non-Aria machine
  const eng244 = new AudioEngine();
  eng244.selectMachine('tascam-244');
  assert.throws(
    () =>
      eng244.importFloat32ToTrack(0, preEnc, SR, 'Invalid Pre-Enc', {
        preEncodedNrSystem: 'aria-nr',
      }),
    /Aria NR/
  );
  assert.throws(
    () => eng244.importExternalMixdownToTrackPair(extPreEnc, '1-2'),
    /Aria NR/
  );
});

// ---------------------------------------------------------------------------
// 17. Mounted legacy dub R504 -> R504 with recordedNrSystem: undefined
// ---------------------------------------------------------------------------
test('Legacy mounted dub aria-r504 -> aria-r504 preserves unknown NR on region and history', () => {
  const engine = new AudioEngine();
  engine.selectMachine('aria-r504');
  (engine as unknown as { seedDemoCassetteContent: () => void }).seedDemoCassetteContent();
  const internal = engine as unknown as {
    cassette: ReturnType<AudioEngine['getSnapshot']>['cassette'];
  };
  const legacyState = { ...internal.cassette };
  delete legacyState.recordedNrSystem;
  internal.cassette = legacyState;

  const dubRes = engine.executeTapeTransfer('compatible-tape-dub', {
    targetMachineId: 'aria-r504',
    sourceTracks: [0],
    mountResult: true,
  });
  assert.equal(dubRes.ok, true, dubRes.error ?? 'Legacy mounted dub failed');

  const snap = engine.getSnapshot();
  assert.equal(snap.cassette.recordedNrSystem, undefined);
  assert.deepEqual(resolveCassetteRecordedNr(snap.cassette), {
    recordedNrSystem: 'unknown',
    status: 'unknown-legacy',
  });
  assert.equal(
    snap.session.tracks[0].recordings[0]?.nrMode,
    undefined,
    'Mounted legacy region must NOT invent nrMode="aria-nr" or "off"'
  );
  const lastHist = snap.cassette.history.entries.slice(-1)[0]?.description ?? '';
  assert.ok(
    lastHist.includes('NR desconocido'),
    `Expected unknown-NR history entry, got: ${lastHist}`
  );
  assert.ok(!lastHist.includes('Aria NR ON'), 'Legacy dub history must NOT claim Aria NR ON');
  assert.ok(!lastHist.includes('DBX OFF'), 'Legacy dub history must NOT claim DBX OFF');

  // Persistence round-trip for session and portable cassette
  const reloadedSess = normalizeLoadedSession(JSON.parse(JSON.stringify(snap.session)));
  assert.equal(reloadedSess.tracks[0].recordings[0]?.nrMode, undefined);
  const parsedPkg = parsePortableCassettePackage(engine.exportPortableCassetteJson());
  assert.equal(parsedPkg.state.recordedNrSystem, undefined);
  assert.deepEqual(resolveCassetteRecordedNr(parsedPkg.state), {
    recordedNrSystem: 'unknown',
    status: 'unknown-legacy',
  });
});

// ---------------------------------------------------------------------------
// 18. Mounted confirmed dub R504 -> R504 with recordedNrSystem: 'aria-nr'
// ---------------------------------------------------------------------------
test('Confirmed mounted dub aria-r504 -> aria-r504 preserves aria-nr on cassette, region, and history', () => {
  const engine = new AudioEngine();
  engine.selectMachine('aria-r504');
  (engine as unknown as { seedDemoCassetteContent: () => void }).seedDemoCassetteContent();
  assert.equal(engine.getSnapshot().cassette.recordedNrSystem, 'aria-nr');

  const dubRes = engine.executeTapeTransfer('compatible-tape-dub', {
    targetMachineId: 'aria-r504',
    sourceTracks: [0],
    mountResult: true,
  });
  assert.equal(dubRes.ok, true, dubRes.error ?? 'Confirmed mounted dub failed');

  const snap = engine.getSnapshot();
  assert.equal(snap.cassette.recordedNrSystem, 'aria-nr');
  assert.equal(snap.session.tracks[0].recordings[0]?.nrMode, 'aria-nr');
  const lastHist = snap.cassette.history.entries.slice(-1)[0]?.description ?? '';
  assert.ok(
    lastHist.includes('Aria NR ON'),
    `Expected Aria NR ON history entry, got: ${lastHist}`
  );
  assert.ok(
    !lastHist.includes('NR desconocido'),
    'Confirmed Aria NR dub must NOT log NR desconocido'
  );
  assert.ok(!lastHist.includes('DBX OFF'), 'Confirmed Aria NR dub must NOT log DBX OFF');

  // Persistence round-trip for session and portable cassette
  const reloadedSess = normalizeLoadedSession(JSON.parse(JSON.stringify(snap.session)));
  assert.equal(reloadedSess.tracks[0].recordings[0]?.nrMode, 'aria-nr');
  const parsedPkg = parsePortableCassettePackage(engine.exportPortableCassetteJson());
  assert.equal(parsedPkg.state.recordedNrSystem, 'aria-nr');
});

console.log(`\nALL ${passed} ARIA R504 NR REMEDIATION TESTS PASSED.`);
