import type { EffectCommercialDistribution } from '../dsp/effects/ProcessorRegistry';

/**
 * C.A.S.E. — PRODUCT & CONTENT CATALOG TYPES
 * ==========================================
 * Capa de metadatos e inventario maestro estrictamente READ-ONLY respecto al
 * motor de audio, DSP, routing, persistencia, UI y contratos de las ROMs.
 *
 * Separa explícitamente:
 *  1. Arquitectura técnica (`ContentDomainKind`, `origin`, `compatibleHostIds`,
 *     `dependencies`, `belongsToModelIds`).
 *  2. Organización comercial (`ProductFamilyId`, `ProductTierId`,
 *     `CommercialModelKind`, `commercialDistribution`, `eligibleTiers`,
 *     `CatalogCommercialPackage`).
 *  3. Referencia histórica vs. decisión de diseño de C.A.S.E.
 *     (`EmulationDesignRecord`).
 */

export type ProductTierId =
  | 'case-base'
  | 'case-full-full'
  | 'standalone-model'
  | 'model-bundle'
  | 'three-machine-combo'
  | 'extra-fx'
  | 'extra-tapes'
  | 'geloso-extra-fx'
  | 'geloso-standalone'
  | 'tape-delays-echoes'
  | 'future-expansion';

export type LegacyProductTierAlias =
  | 'case-empty'
  | 'case_empty'
  | 'c.a.s.e. empty'
  | 'case empty'
  | 'empty';

export type EntitlementAvailabilityStatus =
  | 'included'
  | 'included-by-package'
  | 'excluded';

export interface LegacyTierNormalizationResult {
  readonly normalizedTier: ProductTierId | string;
  readonly wasLegacyAlias: boolean;
  readonly originalValue: string;
}

export interface LegacyPackageNormalizationResult {
  readonly normalizedPackageId: string;
  readonly wasLegacyAlias: boolean;
  readonly originalValue: string;
}

export interface ReelTapeEntitlementResolution {
  readonly productId: 'case-reel-tape';
  readonly normalizedTier: string;
  readonly normalizedPackageId: string | null;
  readonly migratedFromLegacyAlias: boolean;
  /** Disponibilidad comercial definitiva (independiente de compatibilidad técnica). */
  readonly commercialAvailability: EntitlementAvailabilityStatus;
  /** Licencia / entitlement efectivo para este producto o paquete. */
  readonly entitled: boolean;
  /** Compatibilidad técnica con la infraestructura compartida de C.A.S.E. */
  readonly technicallyCompatible: true;
  /** Disponibilidad del motor DSP compartido en el runtime. */
  readonly dspResourcesAvailable: true;
  /** Permiso de instanciación y enrutamiento comercial bajo esta licencia. */
  readonly routingInstantiationAllowed: boolean;
  readonly includedMachines: readonly string[];
  readonly includedFormulations: readonly string[];
  readonly notes: string;
}

export type CatalogNavigationCategoryId =
  | 'tape-saturation-color'
  | 'amps-speakers-sim';

export interface CatalogNavigationCategory {
  readonly categoryId: CatalogNavigationCategoryId;
  readonly label: string;
  readonly description: string;
}

export interface GelosoEffectEntitlementResolution {
  readonly productId: 'geloso-g257-tube-amp' | 'geloso-g257-tape';
  readonly catalogId: 'fx:geloso-g257-tube-amp' | 'fx:geloso-g257-tape';
  readonly officialName: 'GELOSO G-257 TUBE AMP MOD' | 'GELOSO G-257 TAPE (1962-1964)';
  readonly navigationCategory: CatalogNavigationCategoryId;
  readonly normalizedTier: string;
  readonly normalizedPackageId: string | null;
  readonly migratedFromLegacyAlias: boolean;
  /** Regla global sin excepciones: siempre 'included'. */
  readonly commercialAvailability: 'included';
  readonly entitled: true;
  readonly technicallyCompatible: true;
  readonly dspResourcesAvailable: true;
  readonly routingInstantiationAllowed: true;
  readonly independentFromOtherGeloso: true;
  readonly requiresOtherGelosoEffect: false;
  readonly notes: string;
}

export type CommercialModelKind =
  | 'bundled-core'
  | 'included-in-full'
  | 'standalone-sku'
  | 'bundle-pack'
  | 'addon-pack'
  | 'native-with-model'
  | 'legacy-compatibility'
  | 'reserved-future';

export type CatalogCommercialDistribution =
  | EffectCommercialDistribution
  | 'case-base'
  | 'standalone-sku'
  | 'native-bound'
  | 'legacy-compat'
  | 'future-tbd';

export type ContentDomainKind =
  | 'portastudio-rom'
  | 'expansion-recorder'
  | 'modular-mixer'
  | 'hardware-accessory'
  | 'preamp-component'
  | 'eq-component'
  | 'head-assembly'
  | 'noise-reduction'
  | 'native-effect'
  | 'universal-effect'
  | 'legacy-effect'
  | 'tape-formulation-dsp'
  | 'compact-cassette-profile'
  | 'universal-module'
  | 'open-reel-machine';

export type ProductFamilyId =
  | 'core-portastudios'
  | 'modular-recorders'
  | 'modular-mixers'
  | 'hardware-accessories'
  | 'pre-eq-components'
  | 'head-assemblies'
  | 'noise-reduction-systems'
  | 'native-hardware-fx'
  | 'extra-fx-pedals'
  | 'extra-fx-studio'
  | 'extra-fx-legacy'
  | 'native-tapes'
  | 'extra-tapes'
  | 'open-reel-tapes'
  | 'geloso-family'
  | 'tape-delays-echoes'
  | 'universal-utilities'
  | 'future-products';

export type ImplementationOrigin =
  | 'factory-rom'
  | 'modular-expansion'
  | 'case-studio-dsp'
  | 'legacy-compat'
  | 'planned-placeholder';

export type CatalogItemStatus =
  | 'implemented-active'
  | 'implemented-legacy-hidden'
  | 'native-bound'
  | 'planned-slot';

export type HistoricalCertaintySummary =
  | 'VERIFIED'
  | 'MEASURED'
  | 'APPROXIMATION'
  | 'PENDING'
  | 'NOT_APPLICABLE'
  | 'MIXED';

/**
 * Diferencia explícitamente el origen histórico del equipo frente a la
 * decisión deliberada de emulación/adaptación implementada en C.A.S.E.
 * Una diferencia respecto del hardware original NO implica un error.
 */
export interface EmulationDesignRecord {
  readonly hasHistoricalHardwareReference: boolean;
  readonly historicalReference: string;
  readonly historicalCertainty: HistoricalCertaintySummary;
  readonly caseDesignDecision: string;
  readonly preservesDeliberateAdaptation: boolean;
}

export interface CatalogContentItem {
  /** Identificador único dentro del catálogo maestro (p. ej. `model:tascam-244`, `fx:proco-rat`). */
  readonly catalogId: string;
  /** Identificador técnico real en su registro fuente. */
  readonly sourceRefId: string;
  /** Dominio técnico del activo. */
  readonly domain: ContentDomainKind;
  /** Familia principal comercial/conceptual. */
  readonly familyId: ProductFamilyId;
  /** Familias secundarias o colecciones transversales (p. ej. `tape-delays-echoes`). */
  readonly secondaryFamilyIds: readonly ProductFamilyId[];
  /** Categoría definitiva de navegación visual (ortogonal a familia comercial y licencias). */
  readonly navigationCategory?: CatalogNavigationCategoryId;
  readonly displayName: string;
  readonly shortName: string;
  readonly manufacturer: string | null;
  readonly releaseYear: number | null;
  readonly origin: ImplementationOrigin;
  readonly implementationStatus: CatalogItemStatus;
  /**
   * Disponibilidad actual real en C.A.S.E. Este catálogo NO cambia ni restringe
   * la disponibilidad de ningún contenido existente.
   */
  readonly availableNow: boolean;
  /** Clasificación comercial independiente del nivel técnico. */
  readonly commercialDistribution: CatalogCommercialDistribution;
  readonly commercialModel: CommercialModelKind;
  readonly eligibleTiers: readonly ProductTierId[];
  /** Modelos propietarios cuando el elemento es nativo o de fábrica. */
  readonly belongsToModelIds: readonly string[];
  /** Hosts/modelos compatibles (`['*']` cuando es universal). */
  readonly compatibleHostIds: readonly string[];
  readonly dependencies: readonly string[];
  readonly independentFromModel: boolean;
  readonly multiInstanceSupported: boolean;
  readonly isInterchangeableStage5: boolean;
  readonly isStage4RomMember: boolean;
  readonly emulationRecord: EmulationDesignRecord;
  readonly technicalTags: readonly string[];
  readonly commercialNotes: string;
  readonly sourceFile: string;
}

export interface CatalogProductFamily {
  readonly familyId: ProductFamilyId;
  readonly name: string;
  readonly description: string;
  readonly kind: 'technical' | 'commercial' | 'hybrid';
  readonly status: 'active' | 'reserved-future';
  readonly defaultCommercialDistribution: CatalogCommercialDistribution;
}

export interface CatalogCommercialPackage {
  readonly packageId: string;
  readonly name: string;
  readonly tier: ProductTierId;
  readonly status: 'active-catalog' | 'draft-future';
  readonly commercialModel: CommercialModelKind;
  readonly isStandaloneCapable: boolean;
  readonly description: string;
  /** IDs explícitos de `CatalogContentItem` incluidos en este paquete. */
  readonly includedCatalogIds: readonly string[];
  /** Familias cubiertas conceptualmente por este paquete (para futuras altas). */
  readonly coveredFamilyIds: readonly ProductFamilyId[];
  /** Paquetes base o alternativos que este SKU incluye. */
  readonly includesPackageIds: readonly string[];
  readonly notes: string;
}

export interface CatalogIntegrityIssue {
  readonly severity: 'error' | 'warning';
  readonly code: string;
  readonly message: string;
  readonly refId?: string;
}

export interface CatalogIntegrityReport {
  readonly ok: boolean;
  readonly checkedAtCounts: {
    readonly totalItems: number;
    readonly activeItems: number;
    readonly legacyHiddenItems: number;
    readonly plannedPlaceholderItems: number;
    readonly families: number;
    readonly packages: number;
    readonly machinesWithExpansions: number;
    readonly stage4Roms: number;
    readonly mixers: number;
    readonly stage5Preamps: number;
    readonly stage5Equalizers: number;
    readonly universalFxActive: number;
    readonly universalFxLegacy: number;
    readonly gelosoEntries: number;
    readonly tapeDspProfiles: number;
    readonly compactCassetteProfiles: number;
    readonly universalModules: number;
  };
  readonly issues: readonly CatalogIntegrityIssue[];
}

export interface MasterProductCatalogSnapshot {
  readonly schemaVersion: '1.0.0';
  readonly readOnly: true;
  readonly preservesExistingBehavior: true;
  readonly families: readonly CatalogProductFamily[];
  readonly items: readonly CatalogContentItem[];
  readonly packages: readonly CatalogCommercialPackage[];
}
