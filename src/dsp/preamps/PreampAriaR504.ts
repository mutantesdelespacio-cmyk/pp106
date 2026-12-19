import { scaleExpAlphaFrom48k } from '../../audio/AudioStandard';
import { param } from '../../machines/Machine';
import type { PreampHardwareConfig } from '../../machines/MachineHardwareConfig';
import { ChannelPreamp, NOMINAL_0VU_INTERNAL } from './ChannelPreamp';

export type AriaR504PreampInputMode = 'mic' | 'line';

/**
 * Configuración de referencia de la etapa de entrada MIC/LINE del
 * ARIA STUDIOTRACK IIII R504 (1984).
 *
 * Estado documental honesto (`PARTIAL_DOCUMENTATION_NO_SERVICE_MANUAL`):
 * - No se localizó esquema eléctrico, lista de piezas ni tabla de sensibilidades
 *   de fábrica para la etapa de entrada del R504.
 * - Topología discreta/IC, impedancias exactas, niveles nominales verificados,
 *   rango de ganancia y techo eléctrico real permanecen en PENDING / APPROXIMATION.
 * - NO se atribuyen componentes ni circuitos de TASCAM 244 u otros modelos.
 */
export const ARIA_R504_PREAMP_HARDWARE_CONFIG: PreampHardwareConfig = {
  topology: 'aria-r504-mic-line',
  circuitModel: 'aria-r504',
  hasOverloadLed: false,
  micInputImpedanceClass: param(
    'low-z',
    'VERIFIED',
    'One Two Testing (abril 1984, #6517): entrada MIC de baja impedancia ("mic input (low impedance)")'
  ),
  micInputImpedanceOhms: param(
    null,
    'PENDING',
    'Valor exacto en Ω de entrada MIC (baja impedancia) pendiente de esquema de servicio o medición física'
  ),
  lineInputImpedanceOhms: param(
    null,
    'PENDING',
    'Impedancia exacta en Ω de entrada LINE del Aria R504 pendiente de esquema de servicio (no atribuir 50 kΩ de la MTR 6-4-2)'
  ),
  micNominalVolts: param(
    0.001,
    'APPROXIMATION',
    'Sensibilidad operativa MIC aproximada (sin hoja de especificaciones de fábrica)'
  ),
  lineNominalVolts: param(
    0.316,
    'APPROXIMATION',
    'Sensibilidad operativa LINE aproximada (~-10 dBV; no confirmada en manual de servicio)'
  ),
  maxInputVolts: param(
    3.16,
    'APPROXIMATION',
    'Techo operativo interno aproximado para estabilidad DSP; margen eléctrico real PENDING'
  ),
  trimRangeDb: param(
    40,
    'PENDING',
    'Rango físico del control INPUT PENDING (sin especificación publicada); 40 dB es solo cota interna de clamp y NO se aplica como ganancia MIC efectiva (DSP opera en 0 dB)'
  ),
  overloadLedAboveNominalDb: param(
    12,
    'NOT_APPLICABLE',
    'El R504 no posee LED OVERLOAD separado por canal; la referencia visual está en los 4 VU meters'
  ),
  harmonicColor: param(
    0.008,
    'APPROXIMATION',
    'Coloración armónica suave operativa (topología electrónica real PENDING)'
  ),
  electronicNoiseInternal: param(
    0.000018,
    'APPROXIMATION',
    'Piso de ruido electrónico operativo aproximado (esquema eléctrico PENDING)'
  ),
  inputReferredNoiseInternal: param(
    0.00000018,
    'APPROXIMATION',
    'Ruido referido a entrada operativo aproximado (esquema eléctrico PENDING)'
  ),
};

/**
 * Etapa de entrada dedicada del ARIA STUDIOTRACK IIII R504 (1984).
 *
 * - Completamente independiente de `Preamp244` y de las 8 ROMs cerradas.
 * - Implementa únicamente acoplamiento AC, ganancia suavizada, piso de ruido
 *   operativo y limitación suave transparente marcada como APPROXIMATION.
 * - No atribuye topologías de circuito integrado ni transistores no documentados.
 * - Cero asignaciones de memoria en `processSample()`.
 */
export class PreampAriaR504 implements ChannelPreamp {
  public readonly topology = 'aria-r504-mic-line' as const;
  public readonly circuitModel = 'aria-r504' as const;

  private readonly sampleRate: number;
  private readonly gainSmoothCoeff: number;
  private readonly trimRangeDb: number;
  private readonly railLimit: number;
  private readonly harmonicColor: number;
  private readonly postStageNoiseRms: number;
  private readonly inputReferredNoiseRms: number;

  private inputMode: AriaR504PreampInputMode = 'line';
  private trimDb = 0;
  private gainLinear = 1.0;
  private targetGainLinear = 1.0;
  private noiseSeed: number;

  // Acoplamiento AC neutro (~1.2 Hz entrada y salida) — APPROXIMATION
  private readonly hpfB0: number;
  private readonly hpfB1: number;
  private readonly hpfA1: number;
  private inX1 = 0;
  private inY1 = 0;
  private outX1 = 0;
  private outY1 = 0;

  constructor(
    sampleRate: number,
    preampConfig: PreampHardwareConfig = ARIA_R504_PREAMP_HARDWARE_CONFIG,
    channelIndex = 0
  ) {
    this.sampleRate = Math.max(8000, sampleRate);
    // Channel 0 preserves the legacy 1984504 seed; channels 1..3 use uncorrelated deterministic seeds.
    // reset() intentionally does not rewind noiseSeed so sequences never re-synchronize.
    const chIdx = Number.isFinite(channelIndex) ? Math.max(0, Math.floor(channelIndex)) : 0;
    this.noiseSeed = chIdx === 0 ? 1984504 : (1984504 + chIdx * 2654435761) >>> 0;
    this.gainSmoothCoeff = scaleExpAlphaFrom48k(0.015, this.sampleRate);
    this.trimRangeDb = Math.max(0, preampConfig.trimRangeDb?.value ?? 40);

    const lineToMaxRatio =
      (preampConfig.maxInputVolts?.value ?? 3.16) /
      Math.max(1e-6, preampConfig.lineNominalVolts?.value ?? 0.316);
    this.railLimit = NOMINAL_0VU_INTERNAL * Math.max(6, lineToMaxRatio);

    this.harmonicColor = Math.max(0, preampConfig.harmonicColor?.value ?? 0.008);
    this.postStageNoiseRms = Math.max(0, preampConfig.electronicNoiseInternal?.value ?? 0.000018);
    this.inputReferredNoiseRms = Math.max(
      0,
      preampConfig.inputReferredNoiseInternal?.value ?? 0.00000018
    );

    const safeFc = Math.max(0.2, Math.min(this.sampleRate * 0.45, 1.2));
    const k = Math.tan((Math.PI * safeFc) / this.sampleRate);
    const norm = 1 / (1 + k);
    this.hpfB0 = norm;
    this.hpfB1 = -norm;
    this.hpfA1 = (k - 1) * norm;
  }

  public setInputMode(mode: AriaR504PreampInputMode): void {
    this.inputMode = mode;
  }

  public getInputMode(): AriaR504PreampInputMode {
    return this.inputMode;
  }

  public setTrimDb(trimDb: number, immediate = false): void {
    const clampedDb = Math.max(
      0,
      Math.min(this.trimRangeDb, Number.isFinite(trimDb) ? trimDb : 0)
    );
    this.trimDb = clampedDb;
    this.targetGainLinear = Math.pow(10, clampedDb / 20);
    if (immediate) {
      this.gainLinear = this.targetGainLinear;
    }
  }

  public getTrimDb(): number {
    return this.trimDb;
  }

  public hasHardwareOverloadLed(): boolean {
    return false;
  }

  public isOverloadLedLit(): boolean {
    return false;
  }

  public reset(): void {
    this.inX1 = 0;
    this.inY1 = 0;
    this.outX1 = 0;
    this.outY1 = 0;
  }

  private nextNoise(): number {
    this.noiseSeed = (this.noiseSeed * 1664525 + 1013904223) >>> 0;
    return (this.noiseSeed / 0xffffffff) * 2 - 1;
  }

  public processSample(inputSample: number, applyTrim = true): number {
    if (!Number.isFinite(inputSample)) return 0;
    if (!applyTrim) return inputSample;

    if (this.gainLinear !== this.targetGainLinear) {
      const diff = this.targetGainLinear - this.gainLinear;
      if (Math.abs(diff) < 1e-12) {
        this.gainLinear = this.targetGainLinear;
      } else {
        this.gainLinear += diff * this.gainSmoothCoeff;
      }
    }

    const inCoupled =
      this.hpfB0 * inputSample + this.hpfB1 * this.inX1 - this.hpfA1 * this.inY1;
    this.inX1 = inputSample;
    this.inY1 = inCoupled;

    const inNoise = this.nextNoise() * this.inputReferredNoiseRms;
    const postNoise = this.nextNoise() * this.postStageNoiseRms;
    const gained = (inCoupled + inNoise) * this.gainLinear + postNoise;

    const norm = gained / this.railLimit;
    const colored =
      this.harmonicColor > 0 && gained !== 0
        ? gained + this.harmonicColor * (0.08 * norm * norm * this.railLimit - 0.09 * norm * norm * gained)
        : gained;

    const knee = this.railLimit * 0.8;
    let limited = colored;
    if (Math.abs(colored) > knee) {
      const ceil = this.railLimit * 0.98;
      const span = Math.max(1e-6, ceil - knee);
      const sign = colored < 0 ? -1 : 1;
      limited = sign * (knee + span * Math.tanh((Math.abs(colored) - knee) / span));
    }

    const out = this.hpfB0 * limited + this.hpfB1 * this.outX1 - this.hpfA1 * this.outY1;
    this.outX1 = limited;
    this.outY1 = out;
    return out;
  }
}
