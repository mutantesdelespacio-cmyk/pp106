import type {
  EntitlementAvailabilityStatus,
  LegacyPackageNormalizationResult,
  LegacyProductTierAlias,
  LegacyTierNormalizationResult,
  ProductTierId,
  ReelTapeEntitlementResolution,
} from './ProductCatalogTypes';

/**
 * C.A.S.E. — ENTITLEMENT MATRIX & LEGACY EMPTY → BASE NORMALIZATION
 * =================================================================
 * Separa estrictamente:
 *  1. Disponibilidad comercial.
 *  2. Licencia / entitlement.
 *  3. Compatibilidad técnica.
 *  4. Disponibilidad de recursos DSP compartidos.
 *  5. Instanciación y routing.
 *
 * REGLA OBLIGATORIA:
 * - La denominación comercial vigente y canónica es `C.A.S.E. BASE` (`case-base` / `pkg:case-base`).
 * - `C.A.S.E. EMPTY` es EXCLUSIVAMENTE un alias histórico no destructivo de `C.A.S.E. BASE`.
 * - No existe un producto, tier ni entitlement independiente para EMPTY.
 */

export const CANONICAL_BASE_TIER_ID: ProductTierId = 'case-base';
export const CANONICAL_BASE_PACKAGE_ID = 'pkg:case-base';
export const CANONICAL_BASE_DISPLAY_NAME = 'C.A.S.E. BASE';
export const CANONICAL_FULL_FULL_TIER_ID: ProductTierId = 'case-full-full';
export const CANONICAL_FULL_FULL_PACKAGE_ID = 'pkg:case-full-full';
export const CANONICAL_THREE_MACHINE_COMBO_TIER_ID: ProductTierId = 'three-machine-combo';

export const REEL_TAPE_CATALOG_ID = 'fx:case-reel-tape';
export const REEL_TAPE_RUNTIME_TYPE_ID = 'case-reel-tape';

export const REEL_TAPE_INCLUDED_MACHINES: readonly string[] = Object.freeze([
  'Studer A827 (2" 16T)',
  'Studer A80 RC-2-1/2" (½" 2T)',
  'AMPEX ATR-102 (1977, ¼" 2T)',
]);

export const REEL_TAPE_INCLUDED_FORMULATIONS: readonly string[] = Object.freeze([
  'FG456 (ref. Ampex 456)',
  'FG9 (ref. Quantegy GP9)',
  'SM468 (ref. RTM / EMTEC)',
]);

/** Alias históricos de C.A.S.E. EMPTY normalizados estrictamente a C.A.S.E. BASE. */
const LEGACY_EMPTY_TIER_ALIASES = new Set<string>([
  'case-empty',
  'case_empty',
  'c.a.s.e. empty',
  'case empty',
  'empty',
] satisfies readonly LegacyProductTierAlias[]);

const LEGACY_EMPTY_PACKAGE_ALIASES = new Set<string>([
  'pkg:case-empty',
  'pkg:case_empty',
  'pkg:empty',
  'case-empty',
  'case_empty',
  'c.a.s.e. empty',
  'case empty',
  'empty',
]);

export interface ReelTapeCommercialMatrixEntry {
  readonly modalityKey:
    | 'case-base'
    | 'case-full-full'
    | 'three-machine-combo'
    | 'standalone-model';
  readonly displayName: string;
  readonly availability: EntitlementAvailabilityStatus;
  readonly notes: string;
}

/**
 * Matriz comercial definitiva y única para CASE Reel Tape Machines.
 * No inventa combos específicos, precios, nombres comerciales ni licencias pendientes.
 */
export const REEL_TAPE_COMMERCIAL_MATRIX: readonly ReelTapeCommercialMatrixEntry[] = Object.freeze([
  Object.freeze({
    modalityKey: 'case-base',
    displayName: 'C.A.S.E. BASE',
    availability: 'included',
    notes: 'Incluye las 3 máquinas (Studer A827, Studer A80 RC, AMPEX ATR-102) y las 3 formulaciones (FG456, FG9, SM468).',
  }),
  Object.freeze({
    modalityKey: 'case-full-full',
    displayName: 'C.A.S.E. FULL FULL',
    availability: 'included',
    notes: 'Reutiliza exactamente el mismo registro y contenido técnico que C.A.S.E. BASE (sin duplicación).',
  }),
  Object.freeze({
    modalityKey: 'three-machine-combo',
    displayName: 'Paquetes comerciales de tres máquinas',
    availability: 'included-by-package',
    notes: 'Incluido según el paquete adquirido. Las definiciones particulares de combos no decididos permanecen pendientes.',
  }),
  Object.freeze({
    modalityKey: 'standalone-model',
    displayName: 'Modelos individuales',
    availability: 'excluded',
    notes: 'Excluido comercialmente (no incluido, no expansión automática, no compra vinculada, no dependencia oculta ni desbloqueable dentro del modelo individual). La compatibilidad técnica compartida se preserva.',
  }),
]);

export function isLegacyEmptyTierAlias(raw: string): boolean {
  if (typeof raw !== 'string') return false;
  return LEGACY_EMPTY_TIER_ALIASES.has(raw.trim().toLowerCase());
}

export function isLegacyEmptyPackageAlias(raw: string): boolean {
  if (typeof raw !== 'string') return false;
  return LEGACY_EMPTY_PACKAGE_ALIASES.has(raw.trim().toLowerCase());
}

/** Normaliza cualquier identificador comercial histórico de tier (`EMPTY` → `case-base`). */
export function normalizeCommercialTierId(rawTier: string): LegacyTierNormalizationResult {
  const original = typeof rawTier === 'string' ? rawTier : '';
  if (isLegacyEmptyTierAlias(original)) {
    return {
      normalizedTier: CANONICAL_BASE_TIER_ID,
      wasLegacyAlias: true,
      originalValue: original,
    };
  }
  return {
    normalizedTier: original.trim(),
    wasLegacyAlias: false,
    originalValue: original,
  };
}

/** Normaliza cualquier identificador histórico de paquete (`pkg:case-empty` → `pkg:case-base`). */
export function normalizeCommercialPackageId(rawPackageId: string): LegacyPackageNormalizationResult {
  const original = typeof rawPackageId === 'string' ? rawPackageId : '';
  if (isLegacyEmptyPackageAlias(original)) {
    return {
      normalizedPackageId: CANONICAL_BASE_PACKAGE_ID,
      wasLegacyAlias: true,
      originalValue: original,
    };
  }
  return {
    normalizedPackageId: original.trim(),
    wasLegacyAlias: false,
    originalValue: original,
  };
}

export interface PersistedEntitlementRecord {
  readonly activePackageIds: readonly string[];
  readonly activeTiers: readonly string[];
  readonly acquiredContentIds?: readonly string[];
  readonly sessionIds?: readonly string[];
  readonly legacyNormalizedCount?: number;
}

/**
 * Migración no destructiva de registros históricos de licencias/entitlements.
 * Convierte alias `EMPTY` / `case-empty` / `pkg:case-empty` a `case-base` / `pkg:case-base`,
 * deduplica entradas repetidas y preserva íntegramente el resto de licencias, contenidos y sesiones.
 */
export function normalizePersistedEntitlementRecord(
  record: PersistedEntitlementRecord
): PersistedEntitlementRecord {
  let normalizedCount = 0;

  const pkgSet = new Set<string>();
  const rawPkgs = Array.isArray(record.activePackageIds) ? record.activePackageIds : [];
  for (let i = 0; i < rawPkgs.length; i++) {
    const res = normalizeCommercialPackageId(rawPkgs[i]);
    if (res.wasLegacyAlias) normalizedCount += 1;
    if (res.normalizedPackageId.length > 0) {
      pkgSet.add(res.normalizedPackageId);
    }
  }

  const tierSet = new Set<string>();
  const rawTiers = Array.isArray(record.activeTiers) ? record.activeTiers : [];
  for (let i = 0; i < rawTiers.length; i++) {
    const res = normalizeCommercialTierId(rawTiers[i]);
    if (res.wasLegacyAlias) normalizedCount += 1;
    if (res.normalizedTier.length > 0) {
      tierSet.add(res.normalizedTier);
    }
  }

  return Object.freeze({
    activePackageIds: Object.freeze(Array.from(pkgSet)),
    activeTiers: Object.freeze(Array.from(tierSet)),
    ...(record.acquiredContentIds ? { acquiredContentIds: Object.freeze([...record.acquiredContentIds]) } : {}),
    ...(record.sessionIds ? { sessionIds: Object.freeze([...record.sessionIds]) } : {}),
    legacyNormalizedCount: normalizedCount,
  });
}

function classifyPackageIdToAvailability(
  normalizedPackageId: string
): { tier: string; availability: EntitlementAvailabilityStatus; notes: string } {
  if (normalizedPackageId === CANONICAL_BASE_PACKAGE_ID) {
    return {
      tier: CANONICAL_BASE_TIER_ID,
      availability: 'included',
      notes: 'Incluido en C.A.S.E. BASE (3 máquinas, 3 formulaciones).',
    };
  }
  if (normalizedPackageId === CANONICAL_FULL_FULL_PACKAGE_ID) {
    return {
      tier: CANONICAL_FULL_FULL_TIER_ID,
      availability: 'included',
      notes: 'Incluido en C.A.S.E. FULL FULL (mismo registro compartido con C.A.S.E. BASE).',
    };
  }
  if (
    normalizedPackageId.startsWith('pkg:combo-3-') ||
    normalizedPackageId.startsWith('pkg:three-machine-combo')
  ) {
    return {
      tier: CANONICAL_THREE_MACHINE_COMBO_TIER_ID,
      availability: 'included-by-package',
      notes: 'Incluido según paquete comercial de tres máquinas.',
    };
  }
  if (normalizedPackageId.startsWith('pkg:standalone-')) {
    return {
      tier: 'standalone-model',
      availability: 'excluded',
      notes: 'Excluido comercialmente en productos de modelos individuales (compatibilidad técnica preservada).',
    };
  }
  return {
    tier: normalizedPackageId,
    availability: 'excluded',
    notes: 'Sin entitlement comercial activo para CASE Reel Tape Machines en este paquete.',
  };
}

/**
 * Resuelve la disponibilidad comercial, entitlement y permisos técnicos para
 * `case-reel-tape` aceptando tanto un `tier` como un `packageId` (incluyendo alias históricos `EMPTY`).
 */
export function resolveCaseReelTapeEntitlement(rawTierOrPackageId: string): ReelTapeEntitlementResolution {
  const pkgNorm = normalizeCommercialPackageId(rawTierOrPackageId);
  const tierNorm = normalizeCommercialTierId(rawTierOrPackageId);
  const migratedFromLegacyAlias = pkgNorm.wasLegacyAlias || tierNorm.wasLegacyAlias;

  if (pkgNorm.normalizedPackageId.startsWith('pkg:')) {
    const info = classifyPackageIdToAvailability(pkgNorm.normalizedPackageId);
    const entitled = info.availability === 'included' || info.availability === 'included-by-package';
    return Object.freeze({
      productId: REEL_TAPE_RUNTIME_TYPE_ID,
      normalizedTier: info.tier,
      normalizedPackageId: pkgNorm.normalizedPackageId,
      migratedFromLegacyAlias,
      commercialAvailability: info.availability,
      entitled,
      technicallyCompatible: true,
      dspResourcesAvailable: true,
      routingInstantiationAllowed: entitled,
      includedMachines: REEL_TAPE_INCLUDED_MACHINES,
      includedFormulations: REEL_TAPE_INCLUDED_FORMULATIONS,
      notes: migratedFromLegacyAlias
        ? `${info.notes} (Resuelto desde alias histórico C.A.S.E. EMPTY → C.A.S.E. BASE.)`
        : info.notes,
    });
  }

  let availability: EntitlementAvailabilityStatus = 'excluded';
  let notes = 'Sin entitlement comercial activo para CASE Reel Tape Machines en este tier.';
  let normalizedPackageId: string | null = null;

  if (tierNorm.normalizedTier === CANONICAL_BASE_TIER_ID) {
    availability = 'included';
    normalizedPackageId = CANONICAL_BASE_PACKAGE_ID;
    notes = 'Incluido en C.A.S.E. BASE (3 máquinas, 3 formulaciones).';
  } else if (tierNorm.normalizedTier === CANONICAL_FULL_FULL_TIER_ID) {
    availability = 'included';
    normalizedPackageId = CANONICAL_FULL_FULL_PACKAGE_ID;
    notes = 'Incluido en C.A.S.E. FULL FULL (mismo registro compartido con C.A.S.E. BASE).';
  } else if (tierNorm.normalizedTier === CANONICAL_THREE_MACHINE_COMBO_TIER_ID) {
    availability = 'included-by-package';
    notes = 'Incluido según paquete comercial de tres máquinas.';
  } else if (tierNorm.normalizedTier === 'standalone-model') {
    availability = 'excluded';
    notes = 'Excluido comercialmente en modelos individuales (compatibilidad técnica preservada).';
  }

  const entitled = availability === 'included' || availability === 'included-by-package';
  return Object.freeze({
    productId: REEL_TAPE_RUNTIME_TYPE_ID,
    normalizedTier: tierNorm.normalizedTier,
    normalizedPackageId,
    migratedFromLegacyAlias,
    commercialAvailability: availability,
    entitled,
    technicallyCompatible: true,
    dspResourcesAvailable: true,
    routingInstantiationAllowed: entitled,
    includedMachines: REEL_TAPE_INCLUDED_MACHINES,
    includedFormulations: REEL_TAPE_INCLUDED_FORMULATIONS,
    notes: migratedFromLegacyAlias
      ? `${notes} (Resuelto desde alias histórico C.A.S.E. EMPTY → C.A.S.E. BASE.)`
      : notes,
  });
}

// ─── DISPONIBILIDAD COMERCIAL UNIVERSAL: GELOSO G-257 (SIN EXCEPCIONES) ───────

export const GELOSO_TUBE_AMP_RUNTIME_TYPE_ID = 'geloso-g257-tube-amp' as const;
export const GELOSO_TUBE_AMP_CATALOG_ID = 'fx:geloso-g257-tube-amp' as const;
export const GELOSO_TAPE_RUNTIME_TYPE_ID = 'geloso-g257-tape' as const;
export const GELOSO_TAPE_CATALOG_ID = 'fx:geloso-g257-tape' as const;

export const UNIVERSAL_GELOSO_RUNTIME_TYPE_IDS: readonly (
  | typeof GELOSO_TUBE_AMP_RUNTIME_TYPE_ID
  | typeof GELOSO_TAPE_RUNTIME_TYPE_ID
)[] = Object.freeze([
  GELOSO_TUBE_AMP_RUNTIME_TYPE_ID,
  GELOSO_TAPE_RUNTIME_TYPE_ID,
]);

export const UNIVERSAL_GELOSO_CATALOG_IDS: readonly (
  | typeof GELOSO_TUBE_AMP_CATALOG_ID
  | typeof GELOSO_TAPE_CATALOG_ID
)[] = Object.freeze([
  GELOSO_TUBE_AMP_CATALOG_ID,
  GELOSO_TAPE_CATALOG_ID,
]);

export interface GelosoUniversalCommercialMatrixEntry {
  readonly modalityKey:
    | 'standalone-model'
    | 'model-bundle'
    | 'case-base'
    | 'case-full-full'
    | 'any-other-commercial-modality';
  readonly displayName: string;
  readonly gelosoTubeAmpMod: 'included';
  readonly gelosoTape: 'included';
  readonly notes: string;
}

/**
 * Regla comercial global y sin excepciones para los dos productos independientes
 * GELOSO G-257. No modifica la matriz de CASE Reel Tape Machines.
 */
export const GELOSO_UNIVERSAL_COMMERCIAL_MATRIX: readonly GelosoUniversalCommercialMatrixEntry[] =
  Object.freeze([
    Object.freeze({
      modalityKey: 'standalone-model',
      displayName: 'Modelos individuales',
      gelosoTubeAmpMod: 'included',
      gelosoTape: 'included',
      notes: 'Ambos efectos se incluyen como productos independientes incluso al adquirir un único modelo.',
    }),
    Object.freeze({
      modalityKey: 'model-bundle',
      displayName: 'Paquetes de modelos',
      gelosoTubeAmpMod: 'included',
      gelosoTape: 'included',
      notes: 'Incluidos en todos los paquetes y combos de modelos sin excepción.',
    }),
    Object.freeze({
      modalityKey: 'case-base',
      displayName: 'C.A.S.E. BASE',
      gelosoTubeAmpMod: 'included',
      gelosoTape: 'included',
      notes: 'Incluidos en C.A.S.E. BASE (y cualquier alias histórico C.A.S.E. EMPTY normalizado).',
    }),
    Object.freeze({
      modalityKey: 'case-full-full',
      displayName: 'C.A.S.E. FULL FULL',
      gelosoTubeAmpMod: 'included',
      gelosoTape: 'included',
      notes: 'Incluidos reutilizando exactamente los mismos registros independientes.',
    }),
    Object.freeze({
      modalityKey: 'any-other-commercial-modality',
      displayName: 'Cualquier otra modalidad comercial de C.A.S.E.',
      gelosoTubeAmpMod: 'included',
      gelosoTape: 'included',
      notes: 'Sin excepciones por marca, modelo, familia, cantidad de modelos, EXTRA FX ni EXTRA TAPES.',
    }),
  ]);

/**
 * Resuelve el entitlement efectivo de cualquiera de los dos productos independientes
 * GELOSO G-257. Garantiza inclusión universal en TODAS las modalidades comerciales
 * de C.A.S.E., sin requerir adquirir el otro efecto Geloso.
 */
export function resolveGelosoEffectEntitlement(
  effectTypeOrCatalogId:
    | 'geloso-g257-tube-amp'
    | 'fx:geloso-g257-tube-amp'
    | 'geloso-g257-tape'
    | 'fx:geloso-g257-tape',
  rawTierOrPackageId: string
): import('./ProductCatalogTypes').GelosoEffectEntitlementResolution {
  const isAmp =
    effectTypeOrCatalogId === GELOSO_TUBE_AMP_RUNTIME_TYPE_ID ||
    effectTypeOrCatalogId === GELOSO_TUBE_AMP_CATALOG_ID;
  const pkgNorm = normalizeCommercialPackageId(rawTierOrPackageId);
  const tierNorm = normalizeCommercialTierId(rawTierOrPackageId);
  const migratedFromLegacyAlias = pkgNorm.wasLegacyAlias || tierNorm.wasLegacyAlias;
  const normalizedPackageId = pkgNorm.normalizedPackageId.startsWith('pkg:')
    ? pkgNorm.normalizedPackageId
    : tierNorm.normalizedTier === CANONICAL_BASE_TIER_ID
    ? CANONICAL_BASE_PACKAGE_ID
    : tierNorm.normalizedTier === CANONICAL_FULL_FULL_TIER_ID
    ? CANONICAL_FULL_FULL_PACKAGE_ID
    : null;

  return Object.freeze({
    productId: isAmp ? GELOSO_TUBE_AMP_RUNTIME_TYPE_ID : GELOSO_TAPE_RUNTIME_TYPE_ID,
    catalogId: isAmp ? GELOSO_TUBE_AMP_CATALOG_ID : GELOSO_TAPE_CATALOG_ID,
    officialName: isAmp ? 'GELOSO G-257 TUBE AMP MOD' : 'GELOSO G-257 TAPE (1962-1964)',
    navigationCategory: isAmp ? 'amps-speakers-sim' : 'tape-saturation-color',
    normalizedTier: tierNorm.normalizedTier,
    normalizedPackageId,
    migratedFromLegacyAlias,
    commercialAvailability: 'included',
    entitled: true,
    technicallyCompatible: true,
    dspResourcesAvailable: true,
    routingInstantiationAllowed: true,
    independentFromOtherGeloso: true,
    requiresOtherGelosoEffect: false,
    notes: migratedFromLegacyAlias
      ? 'Incluido universalmente en todas las modalidades comerciales de C.A.S.E. (Resuelto desde alias histórico C.A.S.E. EMPTY → C.A.S.E. BASE.)'
      : 'Incluido universalmente en todas las modalidades comerciales de C.A.S.E. como producto independiente.',
  });
}

export function isGelosoEffectEntitledInModality(
  _rawTierOrPackageId: string
): true {
  return true;
}

// ─── DISPONIBILIDAD COMERCIAL UNIVERSAL: JHS Pack Rat (SIN EXCEPCIONES) ───────

export const PORCO_CAT_RUNTIME_TYPE_ID = 'proco-rat' as const;
export const PORCO_CAT_CATALOG_ID = 'fx:proco-rat' as const;

export interface PorCoCatUniversalCommercialMatrixEntry {
  readonly modalityKey:
    | 'standalone-model'
    | 'model-bundle'
    | 'case-base'
    | 'case-full-full'
    | 'any-other-commercial-modality';
  readonly displayName: string;
  readonly porCoCat: 'included';
  readonly notes: string;
}

/**
 * Regla comercial global y sin excepciones para JHS Pack Rat (`proco-rat`).
 * No modifica la matriz de CASE Reel Tape Machines ni la de GELOSO G-257.
 */
export const PORCO_CAT_UNIVERSAL_COMMERCIAL_MATRIX: readonly PorCoCatUniversalCommercialMatrixEntry[] =
  Object.freeze([
    Object.freeze({
      modalityKey: 'standalone-model',
      displayName: 'Modelos individuales',
      porCoCat: 'included',
      notes: 'Incluido con los 9 modos de circuito incluso al adquirir un único modelo.',
    }),
    Object.freeze({
      modalityKey: 'model-bundle',
      displayName: 'Paquetes de modelos',
      porCoCat: 'included',
      notes: 'Incluido en todos los paquetes y combos de modelos sin excepción.',
    }),
    Object.freeze({
      modalityKey: 'case-base',
      displayName: 'C.A.S.E. BASE',
      porCoCat: 'included',
      notes: 'Incluido en C.A.S.E. BASE (y cualquier alias histórico C.A.S.E. EMPTY normalizado).',
    }),
    Object.freeze({
      modalityKey: 'case-full-full',
      displayName: 'C.A.S.E. FULL FULL',
      porCoCat: 'included',
      notes: 'Incluido reutilizando exactamente el mismo registro único (`fx:proco-rat`).',
    }),
    Object.freeze({
      modalityKey: 'any-other-commercial-modality',
      displayName: 'Cualquier otra modalidad comercial de C.A.S.E.',
      porCoCat: 'included',
      notes: 'Sin excepciones ni duplicación de SKU; jamás clasificado como exclusivo de EXTRA FX.',
    }),
  ]);

export function resolvePorCoCatEntitlement(rawTierOrPackageId: string) {
  const pkgNorm = normalizeCommercialPackageId(rawTierOrPackageId);
  const tierNorm = normalizeCommercialTierId(rawTierOrPackageId);
  const migratedFromLegacyAlias = pkgNorm.wasLegacyAlias || tierNorm.wasLegacyAlias;
  const normalizedPackageId = pkgNorm.normalizedPackageId.startsWith('pkg:')
    ? pkgNorm.normalizedPackageId
    : tierNorm.normalizedTier === CANONICAL_BASE_TIER_ID
    ? CANONICAL_BASE_PACKAGE_ID
    : tierNorm.normalizedTier === CANONICAL_FULL_FULL_TIER_ID
    ? CANONICAL_FULL_FULL_PACKAGE_ID
    : null;

  return Object.freeze({
    productId: PORCO_CAT_RUNTIME_TYPE_ID,
    catalogId: PORCO_CAT_CATALOG_ID,
    officialName: 'JHS Pack Rat',
    normalizedTier: tierNorm.normalizedTier,
    normalizedPackageId,
    migratedFromLegacyAlias,
    commercialAvailability: 'included' as const,
    entitled: true as const,
    technicallyCompatible: true as const,
    dspResourcesAvailable: true as const,
    routingInstantiationAllowed: true as const,
    modeCount: 9 as const,
    notes: migratedFromLegacyAlias
      ? 'Incluido universalmente en todas las modalidades comerciales de C.A.S.E. (Resuelto desde alias histórico C.A.S.E. EMPTY → C.A.S.E. BASE.)'
      : 'Incluido universalmente en todas las modalidades comerciales de C.A.S.E. como producto único sin duplicación.',
  });
}

export function isPorCoCatEntitledInModality(_rawTierOrPackageId: string): true {
  return true;
}

