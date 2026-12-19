import type { UniversalProcessorDescriptor } from '../dsp/effects/ProcessorRegistry';

/**
 * C.A.S.E. — TAXONOMÍA OFICIAL UNIFICADA DE EFECTOS (ORGANIZACIÓN VISUAL)
 * ========================================================================
 * Fuente única de verdad para agrupar y etiquetar los procesadores universales
 * activos en los selectores de C.A.S.E. FULL FULL, reutilizando exclusivamente
 * las categorías especializadas y subcategorías funcionales ya aprobadas en el
 * catálogo maestro (`ProcessorRegistry.ts`, `MasterProductCatalog.ts`,
 * `docs/CASE_PRODUCT_AND_CONTENT_CATALOG.md` y
 * `docs/CASE_FX_CONTENT_CLASSIFICATION_INVENTORY.md`).
 *
 * SEPARACIÓN ESTRICTA:
 * - NO modifica IDs técnicos, DSP, parámetros, routing ni persistencia.
 * - NO filtra ni oculta efectos por entitlements o reglas comerciales:
 *   C.A.S.E. FULL FULL muestra todos los efectos ensamblados.
 * - NO crea subcategorías inventadas (no existe OVERDRIVE, DIST, FUZZ, MODS,
 *   DELAYS ni REVERBS aislados).
 * - NO duplica efectos entre categorías: las categorías especializadas
 *   (`TAPE SATURATION & COLOR` y `AMPS & SPEAKERS SIM`) conservan sus
 *   efectos propios y no se repiten dentro de `EXTRA FX`.
 */

export type FxTaxonomyContext = 'mono' | 'stereo' | 'mastering';

export type FxPrincipalCategoryId =
  | 'tape-saturation-color'
  | 'amps-speakers-sim'
  | 'extra-fx';

export type FxSubcategoryId = UniversalProcessorDescriptor['category'];

export interface OfficialFxPrincipalCategory {
  readonly id: FxPrincipalCategoryId;
  readonly label: string;
  readonly description: string;
  readonly isSpecialized: boolean;
}

export interface OfficialFxSubcategory {
  readonly key: Exclude<FxSubcategoryId, 'utility' | 'tape-saturation-color' | 'amps-speakers-sim'>;
  readonly catalogFamilyId: 'extra-fx-studio' | 'extra-fx-pedals';
  readonly baseLabel: string;
  readonly labelsByContext: Readonly<Record<FxTaxonomyContext, string>>;
}

export interface GroupedFxCatalogSection<
  T extends UniversalProcessorDescriptor = UniversalProcessorDescriptor
> {
  readonly key: string;
  readonly principalCategory: FxPrincipalCategoryId | null;
  readonly subcategory: FxSubcategoryId;
  readonly label: string;
  readonly shortLabel: string;
  readonly items: readonly T[];
}

export const EXTRA_FX_PRINCIPAL_CATEGORY_ID = 'extra-fx' as const;
export const EXTRA_FX_PRINCIPAL_CATEGORY_LABEL = 'EXTRA FX' as const;

export const OFFICIAL_FX_PRINCIPAL_CATEGORIES: readonly OfficialFxPrincipalCategory[] =
  Object.freeze([
    Object.freeze({
      id: 'tape-saturation-color',
      label: 'TAPE SATURATION & COLOR',
      description:
        'Categoría especializada de cintas y coloración analógica (CASE Reel Tape Machines, GELOSO G-257 TAPE (1962-1964) y Transformador de Línea (True Iron)).',
      isSpecialized: true,
    }),
    Object.freeze({
      id: 'amps-speakers-sim',
      label: 'AMPS & SPEAKERS SIM',
      description:
        'Categoría especializada de simulación independiente de amplificador y gabinete/parlante (GELOSO G-257 TUBE AMP MOD).',
      isSpecialized: true,
    }),
    Object.freeze({
      id: 'extra-fx',
      label: 'EXTRA FX',
      description:
        'Categoría principal de biblioteca que agrupa los efectos mediante las subcategorías funcionales oficiales existentes del catálogo general.',
      isSpecialized: false,
    }),
  ]);

/**
 * Únicas 8 subcategorías funcionales oficiales dentro de `EXTRA FX`,
 * alineadas literalmente con `UniversalProcessorDescriptor['category']` y
 * `docs/CASE_FX_CONTENT_CLASSIFICATION_INVENTORY.md`.
 */
export const OFFICIAL_FX_SUBCATEGORIES: readonly OfficialFxSubcategory[] = Object.freeze([
  Object.freeze({
    key: 'eq',
    catalogFamilyId: 'extra-fx-studio',
    baseLabel: 'Ecualización de Estudio',
    labelsByContext: Object.freeze({
      mono: 'Ecualizadores de Estudio (Mono)',
      stereo: 'Ecualización de Estudio',
      mastering: 'Ecualización y Mastering (Estéreo)',
    }),
  }),
  Object.freeze({
    key: 'dynamics',
    catalogFamilyId: 'extra-fx-studio',
    baseLabel: 'Compresión y Dinámica',
    labelsByContext: Object.freeze({
      mono: 'Compresión y Dinámica (Mono)',
      stereo: 'Compresión y Dinámica',
      mastering: 'Compresión, Limitación y Mastering',
    }),
  }),
  Object.freeze({
    key: 'saturation',
    catalogFamilyId: 'extra-fx-pedals',
    baseLabel: 'Distorsión, Overdrive y Fuzz',
    labelsByContext: Object.freeze({
      mono: 'Distorsión, Overdrive y Fuzz (Mono)',
      stereo: 'Distorsión, Overdrive y Fuzz',
      mastering: 'Saturación, Calidez y Distorsión',
    }),
  }),
  Object.freeze({
    key: 'modulation',
    catalogFamilyId: 'extra-fx-pedals',
    baseLabel: 'Chorus, Flanger, Phaser y Mod',
    labelsByContext: Object.freeze({
      mono: 'Chorus, Flanger, Phaser y Mod (Mono)',
      stereo: 'Chorus, Flanger, Phaser y Mod (Estéreo)',
      mastering: 'Chorus, Flanger, Phaser y Mod (Estéreo)',
    }),
  }),
  Object.freeze({
    key: 'time',
    catalogFamilyId: 'extra-fx-pedals',
    baseLabel: 'Delay, Reverb y Rack',
    labelsByContext: Object.freeze({
      mono: 'Delay y Echo (Mono)',
      stereo: 'Delay, Reverb y Rack (Estéreo)',
      mastering: 'Reverb, Delay y Rack (Estéreo)',
    }),
  }),
  Object.freeze({
    key: 'pitch',
    catalogFamilyId: 'extra-fx-pedals',
    baseLabel: 'Pitch y Octavadores',
    labelsByContext: Object.freeze({
      mono: 'Pitch y Octavadores (Mono)',
      stereo: 'Pitch y Octavadores',
      mastering: 'Pitch y Octavadores',
    }),
  }),
  Object.freeze({
    key: 'filter',
    catalogFamilyId: 'extra-fx-studio',
    baseLabel: 'Filtros, Auto-Wah y Ring Mod',
    labelsByContext: Object.freeze({
      mono: 'Filtros, Auto-Wah y Ring Mod (Mono)',
      stereo: 'Filtros, Auto-Wah y Ring Mod',
      mastering: 'Filtros, Auto-Wah y Ring Mod',
    }),
  }),
  Object.freeze({
    key: 'spatial',
    catalogFamilyId: 'extra-fx-studio',
    baseLabel: 'Imagen Espacial',
    labelsByContext: Object.freeze({
      mono: 'Imagen Espacial',
      stereo: 'Imagen Espacial (Estéreo)',
      mastering: 'Imagen Espacial M/S y Profundidad (Estéreo)',
    }),
  }),
]);

const SUBCATEGORY_MAP = new Map<string, OfficialFxSubcategory>(
  OFFICIAL_FX_SUBCATEGORIES.map((s) => [s.key, s])
);

const SECTION_ORDER_BY_CONTEXT: Readonly<
  Record<FxTaxonomyContext, readonly FxSubcategoryId[]>
> = Object.freeze({
  mono: Object.freeze<readonly FxSubcategoryId[]>([
    'tape-saturation-color',
    'amps-speakers-sim',
    'saturation',
    'modulation',
    'time',
    'pitch',
    'filter',
    'dynamics',
    'eq',
  ]),
  stereo: Object.freeze<readonly FxSubcategoryId[]>([
    'tape-saturation-color',
    'amps-speakers-sim',
    'time',
    'modulation',
    'spatial',
    'saturation',
    'pitch',
    'filter',
    'dynamics',
    'eq',
  ]),
  mastering: Object.freeze<readonly FxSubcategoryId[]>([
    'tape-saturation-color',
    'amps-speakers-sim',
    'eq',
    'dynamics',
    'saturation',
    'spatial',
    'time',
    'modulation',
    'filter',
    'pitch',
  ]),
});

/**
 * Verifica si una categoría pertenece explícitamente a las 8 subcategorías
 * funcionales oficiales de `EXTRA FX`.
 */
export function isOfficialExtraFxSubcategory(
  category: string | undefined | null
): category is OfficialFxSubcategory['key'] {
  return typeof category === 'string' && SUBCATEGORY_MAP.has(category);
}

/**
 * Determina la categoría principal oficial de un procesador a partir únicamente
 * de su categoría funcional explícita (nunca desde `commercialDistribution`,
 * `eligibleTiers`, `familyId` ni pertenencia a paquetes).
 *
 * Devuelve `null` para `utility` (`bypass`) y para cualquier categoría ausente
 * o no reconocida: JAMÁS asigna `'extra-fx'` por defecto.
 */
export function getFxPrincipalCategoryForCategory(
  category: FxSubcategoryId | string | undefined | null
): FxPrincipalCategoryId | null {
  if (!category || category === 'utility') return null;
  if (category === 'tape-saturation-color') return 'tape-saturation-color';
  if (category === 'amps-speakers-sim') return 'amps-speakers-sim';
  if (isOfficialExtraFxSubcategory(category)) return 'extra-fx';
  return null;
}

export function getFxPrincipalCategoryForDescriptor(
  desc: Pick<UniversalProcessorDescriptor, 'category'>
): FxPrincipalCategoryId | null {
  return getFxPrincipalCategoryForCategory(desc.category);
}

/**
 * Devuelve la etiqueta oficial de una categoría/subcategoría.
 * Cuando `includePrincipalPrefix` es true, las subcategorías oficiales de
 * `EXTRA FX` incluyen el prefijo `"EXTRA FX — "` para exponer la jerarquía
 * oficial en controles nativos `<select>/<optgroup>` (que no soportan anidación).
 *
 * Nunca antepone `"EXTRA FX — "` a categorías ausentes o no reconocidas.
 */
export function getFxTaxonomyLabel(
  category: FxSubcategoryId | string | undefined | null,
  context: FxTaxonomyContext = 'stereo',
  includePrincipalPrefix = true
): string {
  if (!category) return 'Sin clasificar';
  if (category === 'utility') return 'Utilidad';
  if (category === 'tape-saturation-color') return 'TAPE SATURATION & COLOR';
  if (category === 'amps-speakers-sim') return 'AMPS & SPEAKERS SIM';
  const sub = SUBCATEGORY_MAP.get(category);
  if (!sub) return category;
  const label = sub.labelsByContext[context];
  return includePrincipalPrefix ? `${EXTRA_FX_PRINCIPAL_CATEGORY_LABEL} — ${label}` : label;
}

/**
 * Etiqueta compacta oficial (para badges en tarjetas y búsqueda).
 * Nunca antepone `"EXTRA FX — "` a categorías ausentes o no reconocidas.
 */
export function getFxCatalogBadgeLabel(
  category: FxSubcategoryId | string | undefined | null
): string {
  if (!category) return 'Sin clasificar';
  if (category === 'utility') return 'Utilidad';
  if (category === 'tape-saturation-color') return 'TAPE SATURATION & COLOR';
  if (category === 'amps-speakers-sim') return 'AMPS & SPEAKERS SIM';
  const sub = SUBCATEGORY_MAP.get(category);
  if (!sub) return category;
  return `${EXTRA_FX_PRINCIPAL_CATEGORY_LABEL} — ${sub.baseLabel}`;
}

/**
 * Agrupa cualquier lista de procesadores según la taxonomía oficial vigente,
 * preservando orden por contexto, evitando duplicados y manteniendo visibles
 * todos los efectos ensamblados en C.A.S.E. FULL FULL.
 *
 * Excluye `bypass` (`utility`), que debe renderizarse como opción líder fija.
 * Nunca asigna `'extra-fx'` por defecto a categorías ausentes o desconocidas.
 */
export function buildGroupedFxCatalog<T extends UniversalProcessorDescriptor>(
  catalog: readonly T[],
  context: FxTaxonomyContext
): GroupedFxCatalogSection<T>[] {
  const buckets = new Map<FxSubcategoryId, T[]>();
  const seenTypes = new Set<string>();

  for (let i = 0; i < catalog.length; i++) {
    const item = catalog[i];
    if (item.type === 'bypass' || item.category === 'utility') continue;
    if (seenTypes.has(item.type)) continue;
    seenTypes.add(item.type);
    const list = buckets.get(item.category);
    if (list) {
      list.push(item);
    } else {
      buckets.set(item.category, [item]);
    }
  }

  const order = SECTION_ORDER_BY_CONTEXT[context];
  const sections: GroupedFxCatalogSection<T>[] = [];
  const emittedCategories = new Set<FxSubcategoryId>();

  for (let i = 0; i < order.length; i++) {
    const cat = order[i];
    const items = buckets.get(cat);
    if (!items || items.length === 0) continue;
    emittedCategories.add(cat);
    const principalCategory = getFxPrincipalCategoryForCategory(cat);
    const sectionKey = principalCategory ? `${principalCategory}:${cat}` : `unclassified:${cat}`;
    sections.push({
      key: sectionKey,
      principalCategory,
      subcategory: cat,
      label: getFxTaxonomyLabel(cat, context, principalCategory === 'extra-fx'),
      shortLabel: getFxTaxonomyLabel(cat, context, false),
      items,
    });
  }

  // Preservar sin pérdida cualquier categoría registrada no contemplada en el orden
  // del contexto, SIN forzarla bajo `EXTRA FX`.
  for (const [cat, items] of buckets.entries()) {
    if (emittedCategories.has(cat) || items.length === 0) continue;
    const principalCategory = getFxPrincipalCategoryForCategory(cat);
    const sectionKey = principalCategory
      ? `${principalCategory}:${cat}`
      : `unclassified:${cat || 'missing'}`;
    sections.push({
      key: sectionKey,
      principalCategory,
      subcategory: cat,
      label: getFxTaxonomyLabel(cat, context, principalCategory === 'extra-fx'),
      shortLabel: getFxTaxonomyLabel(cat, context, false),
      items,
    });
  }

  return sections;
}

export interface FxTaxonomySummary {
  readonly totalActive: number;
  readonly utilityCount: number;
  readonly unclassifiedCount: number;
  readonly byPrincipal: Readonly<Record<FxPrincipalCategoryId, number>>;
  readonly bySubcategory: Readonly<Record<FxSubcategoryId, number>>;
}

export function summarizeFxCatalogTaxonomy(
  catalog: readonly UniversalProcessorDescriptor[]
): FxTaxonomySummary {
  const byPrincipal: Record<FxPrincipalCategoryId, number> = {
    'tape-saturation-color': 0,
    'amps-speakers-sim': 0,
    'extra-fx': 0,
  };
  const bySubcategory: Record<FxSubcategoryId, number> = {
    utility: 0,
    eq: 0,
    filter: 0,
    dynamics: 0,
    'tape-saturation-color': 0,
    'amps-speakers-sim': 0,
    saturation: 0,
    time: 0,
    modulation: 0,
    pitch: 0,
    spatial: 0,
  };
  let utilityCount = 0;
  let unclassifiedCount = 0;
  const seen = new Set<string>();

  for (let i = 0; i < catalog.length; i++) {
    const item = catalog[i];
    if (seen.has(item.type)) continue;
    seen.add(item.type);
    if (item.category) {
      bySubcategory[item.category] = (bySubcategory[item.category] ?? 0) + 1;
    }
    if (item.category === 'utility') {
      utilityCount += 1;
      continue;
    }
    const principal = getFxPrincipalCategoryForCategory(item.category);
    if (principal === null) {
      unclassifiedCount += 1;
    } else {
      byPrincipal[principal] += 1;
    }
  }

  return Object.freeze({
    totalActive: seen.size,
    utilityCount,
    unclassifiedCount,
    byPrincipal: Object.freeze(byPrincipal),
    bySubcategory: Object.freeze(bySubcategory),
  });
}
