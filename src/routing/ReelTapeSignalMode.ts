import {
  DspProcessorInstance,
  StereoSamplePair,
} from '../dsp/effects/ProcessorRegistry';
import { REEL_TAPE_PROCESSOR_TYPE } from './ReelTapeGroupManager';
import {
  ProcessorRackSlotConfig,
  SignalChannelFormat,
  UniversalRoutingGraphConfig,
} from './UniversalRoutingTypes';

/**
 * C.A.S.E. — CASE REEL TAPE MACHINES: CONTRATOS DE ROUTING MONO / ESTÉREO
 * =========================================================================
 * Capa de routing y adaptador de formato estrictamente EXTERNA al núcleo DSP
 * de las máquinas (Studer A827, Studer A80 RC, AMPEX ATR-102) y formulaciones
 * (FG456, FG9, SM468).
 *
 * Contratos obligatorios por punto de inserción:
 *  - Canales individuales (`channel-insert`): MONO obligatorio (no seleccionable).
 *  - Envíos de efectos (`fx-send`): ESTÉREO predeterminado, MONO opcional.
 *  - Insert del máster (`master-insert`): ESTÉREO predeterminado, MONO opcional.
 *
 * Conversión mono:
 *  - Suma explícita previa al procesamiento con compensación de ganancia (-6 dB):
 *      monoIn = 0.5 * (inL + inR)
 *  - Preserva polaridad, evita aumentos inesperados de nivel y clipping adicional,
 *    y reutiliza la ÚNICA instancia DSP existente en el pool (cero duplicación).
 *  - Cuando el modo efectivo es ESTÉREO en puntos estéreo, se ejecuta la instancia
 *    cruda sin envolver -> salida 100% bit-exacta respecto a la implementación previa.
 */

export type ReelTapeInsertionContext =
  | 'channel-insert'
  | 'fx-send'
  | 'master-insert'
  | 'other';

export interface ReelTapeSignalModeContract {
  readonly context: ReelTapeInsertionContext;
  readonly defaultMode: SignalChannelFormat;
  readonly effectiveMode: SignalChannelFormat;
  readonly selectable: boolean;
}

/** Determina el contexto de inserción de un slot dentro del grafo universal. */
export function resolveReelTapeInsertionContext(
  config: UniversalRoutingGraphConfig,
  slotId: string
): ReelTapeInsertionContext {
  // 1. Conexiones de inserción explícitas (canales individuales / master / buses de máquina)
  for (let i = 0; i < config.connections.length; i++) {
    const conn = config.connections[i];
    if (conn.type !== 'insert') continue;
    const slotIds = conn.processorSlotIds;
    if (!slotIds || !slotIds.includes(slotId)) continue;

    if (
      conn.sourceNodeId === 'master-bus' ||
      conn.destinationNodeId === 'master-bus' ||
      conn.sourceNodeId === 'master:master-bus' ||
      conn.destinationNodeId === 'master:master-bus' ||
      conn.sourceNodeId.startsWith('master:') ||
      conn.destinationNodeId.startsWith('master:') ||
      conn.id === 'insert-master' ||
      conn.id === 'conn-insert-master'
    ) {
      return 'master-insert';
    }

    if (
      conn.channelFormat === 'mono' ||
      conn.sourceNodeId.startsWith('ch-') ||
      conn.sourceNodeId.startsWith('tape-')
    ) {
      return 'channel-insert';
    }

    if (
      conn.sourceNodeId.startsWith('fx-bus-') ||
      conn.destinationNodeId.startsWith('fx-bus-') ||
      conn.sourceNodeId.includes('fx-bus') ||
      conn.destinationNodeId.includes('fx-bus')
    ) {
      return 'fx-send';
    }

    return 'other';
  }

  // 2. Buses FX / auxiliares / subgrupos
  for (let i = 0; i < config.buses.length; i++) {
    const bus = config.buses[i];
    if (!bus.insertSlotIds.includes(slotId)) continue;
    if (bus.category === 'fx' || bus.category === 'auxiliary' || bus.id.startsWith('fx-bus-')) {
      return 'fx-send';
    }
    if (bus.channelFormat === 'mono') {
      return 'channel-insert';
    }
    return 'fx-send';
  }

  // 3. Retornos FX
  for (let i = 0; i < config.returns.length; i++) {
    const ret = config.returns[i];
    if (ret.insertSlotIds.includes(slotId)) {
      return 'fx-send';
    }
  }

  // 4. Heurística segura por ID canónico si el slot aún no está conectado
  if (slotId.startsWith('slot-ch') || slotId.startsWith('slot-tape')) {
    return 'channel-insert';
  }
  if (slotId.startsWith('slot-fx') || slotId.startsWith('slot-ret')) {
    return 'fx-send';
  }
  if (slotId.startsWith('slot-master')) {
    return 'master-insert';
  }
  return 'other';
}

export function getDefaultReelTapeSignalMode(
  context: ReelTapeInsertionContext
): SignalChannelFormat {
  return context === 'channel-insert' ? 'mono' : 'stereo';
}

export function isReelTapeSignalModeSelectable(
  context: ReelTapeInsertionContext
): boolean {
  return context === 'fx-send' || context === 'master-insert';
}

export function resolveEffectiveReelTapeSignalMode(
  slot: Pick<ProcessorRackSlotConfig, 'signalMode'>,
  context: ReelTapeInsertionContext
): SignalChannelFormat {
  if (context === 'channel-insert') {
    return 'mono';
  }
  if (slot.signalMode === 'mono' || slot.signalMode === 'stereo') {
    return slot.signalMode;
  }
  return getDefaultReelTapeSignalMode(context);
}

export function getReelTapeSignalModeContract(
  config: UniversalRoutingGraphConfig,
  slotId: string
): ReelTapeSignalModeContract {
  const context = resolveReelTapeInsertionContext(config, slotId);
  const slot = config.processorSlots.find((s) => s.id === slotId);
  const defaultMode = getDefaultReelTapeSignalMode(context);
  const effectiveMode = slot ? resolveEffectiveReelTapeSignalMode(slot, context) : defaultMode;
  return {
    context,
    defaultMode,
    effectiveMode,
    selectable: isReelTapeSignalModeSelectable(context),
  };
}

/**
 * Migración no destructiva: rellena `signalMode` ausente en slots `case-reel-tape`
 * según su punto de inserción y fuerza `'mono'` en canales individuales.
 * No toca ningún otro efecto ni ningún parámetro sonoro/DSP.
 */
export function normalizeReelTapeSlotSignalModes(config: UniversalRoutingGraphConfig): number {
  let updated = 0;
  for (let i = 0; i < config.processorSlots.length; i++) {
    const slot = config.processorSlots[i];
    if (slot.processorType !== REEL_TAPE_PROCESSOR_TYPE) continue;
    const context = resolveReelTapeInsertionContext(config, slot.id);
    const effective = resolveEffectiveReelTapeSignalMode(slot, context);
    if (slot.signalMode !== effective) {
      slot.signalMode = effective;
      updated += 1;
    }
  }
  return updated;
}

/**
 * Adaptador de formato zero-allocation para ejecutar una ÚNICA instancia existente
 * de `case-reel-tape` en modo MONO dentro de un punto de inserción ESTÉREO
 * (envío FX o insert del máster).
 *
 * - No duplica instancias DSP ni altera el núcleo magnético.
 * - Suma explícita con compensación de ganancia (-6 dB): `0.5 * (inL + inR)`.
 * - Preserva polaridad y evita clipping adicional por suma correlacionada.
 * - Cuando `effectiveMode === 'stereo'`, el motor NO usa este adaptador y llama
 *   directamente a la instancia original (100% bit-exacto).
 */
export class ReelTapeMonoSumAdapter implements DspProcessorInstance {
  private readonly inner: DspProcessorInstance;
  private readonly monoPairScratch: StereoSamplePair = { left: 0, right: 0 };

  constructor(inner: DspProcessorInstance) {
    this.inner = inner;
  }

  public get sampleRate(): number {
    return this.inner.sampleRate;
  }

  public getInner(): DspProcessorInstance {
    return this.inner;
  }

  public getType(): string {
    return this.inner.getType();
  }

  public configure(
    type: string,
    params: Record<string, number>,
    bypassed: boolean,
    immediate?: boolean
  ): void {
    this.inner.configure(type, params, bypassed, immediate);
  }

  public applyAutomatedParam?(paramKey: string, value: number): void {
    this.inner.applyAutomatedParam?.(paramKey, value);
  }

  public setOversamplingCeiling(maxFactor: number): void {
    this.inner.setOversamplingCeiling?.(maxFactor);
  }

  public setParallelWetOnly(wetOnly: boolean): void {
    this.inner.setParallelWetOnly?.(wetOnly);
  }

  public setDeterministicSlotKey(slotId: string): void {
    this.inner.setDeterministicSlotKey?.(slotId);
  }

  public reset(): void {
    this.inner.reset();
  }

  public dispose(): void {
    (this.inner as { dispose?: () => void }).dispose?.();
  }

  public getLatencySamples(): number {
    return this.inner.getLatencySamples();
  }

  public isLinearChain(): boolean {
    return this.inner.isLinearChain ? this.inner.isLinearChain() : false;
  }

  public isNoiseFloorSilent(): boolean {
    const maybe = this.inner as { isNoiseFloorSilent?: () => boolean };
    return typeof maybe.isNoiseFloorSilent === 'function' ? maybe.isNoiseFloorSilent() : true;
  }

  public canIdleGate(): boolean {
    return this.inner.canIdleGate ? this.inner.canIdleGate() : true;
  }

  public fillVuTelemetry(target: import('../dsp/metering/ChannelMeter').StageMeterTelemetry): boolean {
    const maybe = this.inner as {
      fillVuTelemetry?: (t: import('../dsp/metering/ChannelMeter').StageMeterTelemetry) => boolean;
    };
    return typeof maybe.fillVuTelemetry === 'function' ? maybe.fillVuTelemetry(target) : false;
  }

  public processMono(sample: number): number {
    if (this.inner.processMono) {
      return this.inner.processMono(sample);
    }
    this.inner.processStereo(sample, sample, this.monoPairScratch);
    return 0.5 * (this.monoPairScratch.left + this.monoPairScratch.right);
  }

  public processMonoBlock(
    buf: Float32Array | Float64Array,
    count: number,
    offset = 0
  ): void {
    if (this.inner.processMonoBlock) {
      this.inner.processMonoBlock(buf, count, offset);
      return;
    }
    const end = offset + count;
    for (let i = offset; i < end; i++) {
      buf[i] = this.processMono(buf[i]);
    }
  }

  public processStereo(inL: number, inR: number, out: StereoSamplePair): void {
    const monoIn = 0.5 * (inL + inR);
    const monoOut = this.processMono(monoIn);
    out.left = monoOut;
    out.right = monoOut;
  }

  public processStereoBlock(
    bufL: Float32Array | Float64Array,
    bufR: Float32Array | Float64Array,
    count: number,
    offset = 0
  ): void {
    const end = offset + count;
    if (this.inner.processMono) {
      for (let i = offset; i < end; i++) {
        const monoOut = this.inner.processMono(0.5 * (bufL[i] + bufR[i]));
        bufL[i] = monoOut;
        bufR[i] = monoOut;
      }
      return;
    }
    for (let i = offset; i < end; i++) {
      this.processStereo(bufL[i], bufR[i], this.monoPairScratch);
      bufL[i] = this.monoPairScratch.left;
      bufR[i] = this.monoPairScratch.right;
    }
  }
}
