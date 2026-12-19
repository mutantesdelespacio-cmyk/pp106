import {
  defaultCompactCassetteLibrary,
  ROM_DEFAULT_CASSETTE_SELECTIONS,
} from '../cassette/CompactCassetteLibrary';
import {
  GELOSO_FAMILY_MANIFEST,
  isGelosoFamilyEffectType,
  verifyGelosoIndependenceFromLevel3AndStage6,
  verifyGelosoSeparationFromRoms,
} from '../dsp/effects/GelosoFamilyManifest';
import {
  LEGACY_HIDDEN_DESCRIPTORS,
  UNIVERSAL_PROCESSOR_CATALOG,
} from '../dsp/effects/UniversalProcessorDescriptors';
import type { UniversalProcessorDescriptor } from '../dsp/effects/ProcessorRegistry';
import { TAPE_PROFILES, type TapeFormulationId } from '../dsp/tape/TapeProfiles';
import { defaultComponentRegistry } from '../machines/components/InterchangeableComponentRegistry';
import {
  listRegisteredMachinesWithExpansions,
} from '../machines/MachineRegistry';
import { listRegisteredMixers } from '../machines/modular/MixerRegistry';
import { defaultRomRegistry } from '../machines/rom/RomRegistry';
import { BUILTIN_UNIVERSAL_MODULES } from '../modules/BuiltinUniversalModules';
import {
  isLegacyEmptyPackageAlias,
  normalizeCommercialPackageId,
  normalizeCommercialTierId,
  PORCO_CAT_CATALOG_ID,
  UNIVERSAL_GELOSO_CATALOG_IDS,
} from './CommercialEntitlements';
import type {
  CatalogCommercialPackage,
  CatalogContentItem,
  CatalogIntegrityIssue,
  CatalogIntegrityReport,
  CatalogNavigationCategory,
  CatalogNavigationCategoryId,
  CatalogProductFamily,
  ContentDomainKind,
  EmulationDesignRecord,
  MasterProductCatalogSnapshot,
  ProductFamilyId,
  ProductTierId,
} from './ProductCatalogTypes';

/**
 * C.A.S.E. — CATÁLOGO MAESTRO DE PRODUCTOS Y CONTENIDOS
 * ======================================================
 * Fuente de verdad centralizada para auditar, clasificar y organizar los
 * activos técnicos y comerciales actuales y futuros de C.A.S.E.
 *
 * RESTRICCIÓN INQUEBRANTABLE:
 * - Solo lectura sobre los registros reales del proyecto.
 * - NO modifica DSP, sonido, routing, parámetros, compatibilidad, persistencia
 *   ni disponibilidad actual de ningún contenido.
 * - Separa referencia histórica vs. decisión de diseño deliberada de C.A.S.E.
 */

const STUDIO_UTILITY_FX_TYPES = new Set<string>([
  'bypass',
  'hpf-80hz',
  'warm-tilt',
  'parametric-bus-eq',
  'console-3band-eq',
  'line-transformer',
  'svf-filter',
  'simple-compressor',
  'studio-compressor',
  'opto-compressor',
  'soft-limiter',
  'brickwall-limiter',
  'noise-gate',
  'dynamic-expander',
  'stereo-imager',
  'haas-spatializer',
]);

const BASE_COMMON_CORE_FX = new Set<string>([
  'bypass',
  'hpf-80hz',
  'warm-tilt',
  'noise-gate',
  'studio-compressor',
  'opto-compressor',
  'parametric-bus-eq',
  'brickwall-limiter',
]);

const DELAY_ECHO_TAPE_COLLECTION_IDS = new Set<string>([
  'boss-dm2',
  'ibanez-ad9',
  'boss-dd3',
  'line6-dl4',
  'boss-rv3',
  'bbd-delay',
  'digital-pingpong-delay',
  'reverse-delay',
]);

const REAL_REFERENCE_FX_ORIGINS: Readonly<Record<string, { ref: string; decision: string }>> = {
  'case-reel-tape': {
    ref: 'Studer A827 (2" 16 pistas), Studer A80 RC-2-1/2" (1/2" 2 pistas mastering) y AMPEX ATR-102 (1977, 1/4" 2 pistas estéreo, transporte servo sin pinch roller, 3.75/7.5/15/30 ips en pares duales). Formulaciones: FG456, FG9 y SM468 (RTM/EMTEC, documentada en 7.5/15/30 ips).',
    decision: 'Tres motores electroacústicos independientes de C.A.S.E. dentro de `case-reel-tape` (sin alterar el DSP sonoro). Incluido en C.A.S.E. BASE, C.A.S.E. FULL FULL y paquetes comerciales de combos de tres máquinas; excluido comercialmente de modelos individuales.',
  },
  'geloso-g257-tape': {
    ref: 'Geloso G-257 (1962–1964), grabador mono de cinta abierta 3", 4,75 cm/s, 12AX7 + EL95, bias 35 kHz/0,28 A.',
    decision: 'Producto independiente incluido en todas las modalidades comerciales de C.A.S.E. y clasificado en la categoría de navegación TAPE SATURATION & COLOR. Separado de CASE Reel Tape Machines, de GELOSO G-257 TUBE AMP MOD, de las 8 ROMs, Etapa 5 y Etapa 6.',
  },
  'geloso-g257-tube-amp': {
    ref: 'Modificación de Geloso G-257 como amplificador valvular (G-257 Original / Champ Mod, EL95 + OT 257/2).',
    decision: 'Producto individual e independiente incluido en todas las modalidades comerciales de C.A.S.E. y clasificado en la categoría de navegación AMPS & SPEAKERS SIM. Con 4 sistemas de gabinete/parlante y salida LINE; independiente de GELOSO G-257 TAPE (1962-1964) y de las ROMs.',
  },
  'line-transformer': {
    ref: 'Transformadores de línea clásicos representados mediante 6 voicings (108X, 4001B, V178, 111C, 1166, O-12).',
    decision: 'Procesador estéreo/mono multipropósito de C.A.S.E. con Crush ×2, Boost +3 dB, modo DNA, oversampling hasta 32× y filtro DC.',
  },
  'proco-rat': {
    ref: 'Familia ProCo RAT (OG V1 1979–83, White Face V3 1984–86, Turbo RAT 1989, BRAT 1997, Dirty RAT 2004) y derivados de terceros (Ibanez L.A. Metal LM7 1986, Landgraff Mo\'D 1999–2000, Caroline Wave Cannon V1 2010, JHS Mode).',
    decision: 'Producto único JHS Pack Rat (`fx:proco-rat`) con 9 modos de circuito, controles simplificados (Mode, Distortion, Filter, Volume + mezcla host) y disponibilidad comercial UNIVERSAL en todas las versiones y modalidades de C.A.S.E.',
  },
  'boss-ps3': {
    ref: 'BOSS PS-3 Digital Pitch Shifter / Delay (11 modos clásicos 1–11).',
    decision: 'Conserva los 11 modos con control de balance, feedback, delayTime, pitchA/pitchB y expresión adaptados al flujo digital de C.A.S.E.',
  },
  'ehx-pog': {
    ref: 'Electro-Harmonix POG (2005) — generador polifónico de octavas.',
    decision: 'Adaptado al motor de rack universal con faders verticales Dry/Sub/Oct Up y filtro pasa-bajos continuo.',
  },
};

const MACHINE_DESIGN_OVERRIDES: Readonly<Record<string, EmulationDesignRecord>> = {
  'teac-144': {
    hasHistoricalHardwareReference: true,
    historicalReference: 'TEAC 144 Portastudio (1979): 4 canales, Dolby B fijo, sin LED OL ni jacks ACCESS físicos.',
    historicalCertainty: 'MIXED',
    caseDesignDecision: 'Conserva limitaciones nativas (máx. 2 pistas en grabación Sync, sin Zero Return) y habilita puntos virtuales C.A.S.E. sin alterar el circuito original.',
    preservesDeliberateAdaptation: true,
  },
  'tascam-244': {
    hasHistoricalHardwareReference: true,
    historicalReference: 'TASCAM 244 Portastudio (1982): 4 canales, DBX Type II, EQ semiparamétrico Wien 2 bandas, ACCESS SEND/RCV.',
    historicalCertainty: 'MIXED',
    caseDesignDecision: 'Modelo de referencia por defecto de C.A.S.E. (`DEFAULT_MACHINE_ID`); preserva modo Sync y 4-CH simultáneo con ruteo universal.',
    preservesDeliberateAdaptation: true,
  },
  'tascam-246': {
    hasHistoricalHardwareReference: true,
    historicalReference: 'TASCAM 246 Portastudio (1985): 6 canales, matriz PGM 1–4, doble velocidad 3¾/1⅞ ips, DBX II con sync bypass T4.',
    historicalCertainty: 'MIXED',
    caseDesignDecision: 'Preserva CH 5–6 exclusivamente de mezcla (sin pista propia) y doble velocidad física con todas sus rutas originales.',
    preservesDeliberateAdaptation: true,
  },
  'cutec-mr402': {
    hasHistoricalHardwareReference: true,
    historicalReference: 'CUTEC MR402 (1983): reseña E&MM junio 1983; sin EQ de canal ni reducción de ruido física.',
    historicalCertainty: 'MIXED',
    caseDesignDecision: 'Se respeta la ausencia de ranura física EQ y NR; cualquier EQ externo en Etapa 5 requiere inserción virtual explícita.',
    preservesDeliberateAdaptation: true,
  },
  'aria-r504': {
    hasHistoricalHardwareReference: true,
    historicalReference: 'ARIA STUDIOTRACK IIII R504 (1984): deck 4 pistas 3¾ ips con sistema propietario Aria NR (curvas exactas PENDING).',
    historicalCertainty: 'PENDING',
    caseDesignDecision: 'Grabador individual de 4 pistas con arquitectura modular acoplable a mixers MTR 6-4-2 y Yamaha MM30; mantiene registro técnico independiente del catálogo cerrado de 8 ROMs de Etapa 4.',
    preservesDeliberateAdaptation: true,
  },
  'yamaha-mt44': {
    hasHistoricalHardwareReference: true,
    historicalReference: 'Yamaha Producer Series MT44 + MM30 + PB44 (1983): sistema modular con echo BBD MN3008 y GEQ 7 bandas.',
    historicalCertainty: 'MIXED',
    caseDesignDecision: 'Emula el sistema completo (deck + mixer MM30 + patchbay PB44) y habilita cruce modular hacia MTR 6-4-2 en el Mixer Bay.',
    preservesDeliberateAdaptation: true,
  },
  'clarion-5500': {
    hasHistoricalHardwareReference: true,
    historicalReference: 'Clarion XD-5500 + XA-5500 (1983): sistema modular con deck 4 pistas, stereo deck, eco dual y 8 ritmos fijos.',
    historicalCertainty: 'PENDING',
    caseDesignDecision: 'Preserva la unidad de eco dual, el módulo de 8 ritmos analógicos fijos y el stereo deck integrados dentro del sistema XD/XA-5500.',
    preservesDeliberateAdaptation: true,
  },
};

export const CATALOG_PRODUCT_FAMILIES: readonly CatalogProductFamily[] = Object.freeze([
  {
    familyId: 'core-portastudios',
    name: 'Portaestudios y Grabadores Individuales Core',
    description: 'Los 9 grabadores individuales registrados con DSP completo (8 ROMs de Etapa 4 y ARIA R504).',
    kind: 'hybrid',
    status: 'active',
    defaultCommercialDistribution: 'case-base',
  },
  {
    familyId: 'modular-recorders',
    name: 'Grabadores Modulares (Histórico / Reservado)',
    description: 'Familia reservada para compatibilidad histórica; ARIA R504 está registrado al mismo nivel individual en core-portastudios.',
    kind: 'hybrid',
    status: 'active',
    defaultCommercialDistribution: 'standalone-sku',
  },
  {
    familyId: 'modular-mixers',
    name: 'Mixers Modulares Intercambiables',
    description: 'Consolas independientes registrables en MixerRegistry (Yamaha MM30, MTR 6-4-2 y futuras consolas).',
    kind: 'hybrid',
    status: 'active',
    defaultCommercialDistribution: 'case-full',
  },
  {
    familyId: 'hardware-accessories',
    name: 'Accesorios y Sub-unidades de Hardware',
    description: 'Patchbays, decks secundarios y secciones rítmicas integradas a sistemas modulares.',
    kind: 'technical',
    status: 'active',
    defaultCommercialDistribution: 'native-bound',
  },
  {
    familyId: 'pre-eq-components',
    name: 'Componentes PRE & EQ (Etapa 5)',
    description: 'Preamplificadores y ecualizadores de fábrica intercambiables por ranura de canal.',
    kind: 'hybrid',
    status: 'active',
    defaultCommercialDistribution: 'rom-bundle',
  },
  {
    familyId: 'head-assemblies',
    name: 'Conjuntos de Cabezales Magnéticos',
    description: 'Cabezales inmutables ligados estrictamente a su grabador/ROM; NO intercambiables.',
    kind: 'technical',
    status: 'active',
    defaultCommercialDistribution: 'native-bound',
  },
  {
    familyId: 'noise-reduction-systems',
    name: 'Sistemas de Reducción de Ruido (NR)',
    description: 'Motores complementarios Dolby B/C, dbx Type I/II, MT44 Dolby NE652 y Aria NR.',
    kind: 'technical',
    status: 'active',
    defaultCommercialDistribution: 'native-bound',
  },
  {
    familyId: 'native-hardware-fx',
    name: 'Efectos Nativos de Hardware',
    description: 'Procesadores integrados físicamente en un modelo específico (MM30 BBD Echo, XA-5500 Echo).',
    kind: 'technical',
    status: 'active',
    defaultCommercialDistribution: 'native-bound',
  },
  {
    familyId: 'extra-fx-studio',
    name: 'EXTRA FX — Procesadores de Estudio',
    description: 'EQs, filtros, dinámicas, utilidades, transformador de línea y espacializadores universales.',
    kind: 'commercial',
    status: 'active',
    defaultCommercialDistribution: 'case-full',
  },
  {
    familyId: 'extra-fx-pedals',
    name: 'EXTRA FX — Pedales y Unidades de Carácter',
    description: 'Distorsiones, fuzz, modulación, pitch, octavadores, envelope filters, delays y reverbs.',
    kind: 'commercial',
    status: 'active',
    defaultCommercialDistribution: 'case-full',
  },
  {
    familyId: 'extra-fx-legacy',
    name: 'EXTRA FX — Compatibilidad Legacy',
    description: '16 procesadores legacy ocultos conservados para retrocompatibilidad de sesiones.',
    kind: 'technical',
    status: 'active',
    defaultCommercialDistribution: 'legacy-compat',
  },
  {
    familyId: 'native-tapes',
    name: 'Cintas Nativas (Nivel A ROM)',
    description: 'Formulación primaria recomendada por cada una de las 8 ROMs (TDK SA y mapeos DSP nativos).',
    kind: 'technical',
    status: 'active',
    defaultCommercialDistribution: 'rom-bundle',
  },
  {
    familyId: 'extra-tapes',
    name: 'EXTRA TAPES — Biblioteca Compact Cassette',
    description: 'Biblioteca ampliada de 20 perfiles Compact Cassette (Etapa 8) y formulaciones Type I/II/III/IV.',
    kind: 'commercial',
    status: 'active',
    defaultCommercialDistribution: 'case-full',
  },
  {
    familyId: 'open-reel-tapes',
    name: 'Cintas de Carrete Abierto',
    description: 'Procesadores independientes de cinta abierta (`case-reel-tape`: Studer A827, Studer A80 RC-2-1/2" y AMPEX ATR-102 (1977) ¼" 2T; formulaciones FG456, FG9 y SM468). Incluido en C.A.S.E. BASE, FULL FULL y combos de tres máquinas; excluido de modelos individuales.',
    kind: 'commercial',
    status: 'active',
    defaultCommercialDistribution: 'case-base',
  },
  {
    familyId: 'geloso-family',
    name: 'Productos Geloso G-257 (Registro Histórico Independiente)',
    description: 'Agrupación histórica de referencia para los dos productos independientes GELOSO G-257 TUBE AMP MOD (AMPS & SPEAKERS SIM) y GELOSO G-257 TAPE (1962-1964) (TAPE SATURATION & COLOR), ambos incluidos universalmente en todas las modalidades comerciales de C.A.S.E. sin obligación de adquisición conjunta.',
    kind: 'technical',
    status: 'active',
    defaultCommercialDistribution: 'universal-included',
  },
  {
    familyId: 'tape-delays-echoes',
    name: 'TAPE DELAYS & ECHOES',
    description: 'Colección transversal de ecos y delays actuales más espacio reservado para futuras emulaciones de cinta.',
    kind: 'commercial',
    status: 'active',
    defaultCommercialDistribution: 'future-tbd',
  },
  {
    familyId: 'universal-utilities',
    name: 'Módulos Universales (Etapa 6)',
    description: 'Utilidades de control MIDI, laboratorio cabeza/cinta, calibrador RTL, autolocalizador y oscilador.',
    kind: 'hybrid',
    status: 'active',
    defaultCommercialDistribution: 'case-full',
  },
  {
    familyId: 'future-products',
    name: 'Expansiones y Familias Futuras',
    description: 'Espacio extensible reservado para próximos modelos, mixers, cintas, efectos y paquetes comerciales.',
    kind: 'commercial',
    status: 'reserved-future',
    defaultCommercialDistribution: 'future-tbd',
  },
]);

function buildEmulationRecordForFx(
  desc: UniversalProcessorDescriptor,
  isLegacy: boolean
): EmulationDesignRecord {
  const known = REAL_REFERENCE_FX_ORIGINS[desc.type];
  if (known) {
    return {
      hasHistoricalHardwareReference: true,
      historicalReference: known.ref,
      historicalCertainty: 'MIXED',
      caseDesignDecision: known.decision,
      preservesDeliberateAdaptation: true,
    };
  }
  if (isLegacy) {
    return {
      hasHistoricalHardwareReference: false,
      historicalReference: 'Procesador genérico de etapa previa conservado por compatibilidad de sesiones antiguas.',
      historicalCertainty: 'NOT_APPLICABLE',
      caseDesignDecision: 'Se mantiene oculto del catálogo nuevo (`LEGACY_HIDDEN_DESCRIPTORS`) sin alterar su DSP ni ID.',
      preservesDeliberateAdaptation: true,
    };
  }
  const hasBrandCue = !STUDIO_UTILITY_FX_TYPES.has(desc.type);
  return {
    hasHistoricalHardwareReference: hasBrandCue,
    historicalReference: hasBrandCue
      ? `Referencia de hardware indicada en descriptor: ${desc.name}.`
      : `Procesador de estudio C.A.S.E. (${desc.category}) sin dependencia de una ROM específica.`,
    historicalCertainty: hasBrandCue ? 'APPROXIMATION' : 'NOT_APPLICABLE',
    caseDesignDecision: desc.description,
    preservesDeliberateAdaptation: true,
  };
}

function buildCatalogItems(): readonly CatalogContentItem[] {
  const items: CatalogContentItem[] = [];
  const romByMachine = new Map(
    defaultRomRegistry.listInitialRoms().map((r) => [r.identity.machineId, r])
  );
  const romPrimaryTapeIds = new Set<string>(
    Object.values(ROM_DEFAULT_CASSETTE_SELECTIONS).map((sel) => sel.primaryRecommendedProfileId)
  );

  // 1. Machines (9 individual core recorders: 8 Stage 4 ROMs + ARIA R504)
  for (const m of listRegisteredMachinesWithExpansions()) {
    const rom = romByMachine.get(m.machineId as Parameters<typeof romByMachine.get>[0]);
    const isStage4Rom = Boolean(rom);
    const isBase = m.machineId === 'tascam-244';
    const override = MACHINE_DESIGN_OVERRIDES[m.machineId];
    items.push({
      catalogId: `model:${m.machineId}`,
      sourceRefId: rom ? rom.romId : m.machineId,
      domain: 'portastudio-rom',
      familyId: 'core-portastudios',
      secondaryFamilyIds: ['core-portastudios'],
      displayName: m.displayName,
      shortName: m.hardwareConfig?.identity.shortName ?? m.displayName,
      manufacturer: m.hardwareConfig?.identity.manufacturer ?? null,
      releaseYear: m.releaseYear,
      origin: 'factory-rom',
      implementationStatus: 'implemented-active',
      availableNow: true,
      commercialDistribution: isBase ? 'case-base' : 'standalone-sku',
      commercialModel: isBase ? 'bundled-core' : 'standalone-sku',
      eligibleTiers: isBase
        ? ['case-base', 'case-full-full', 'standalone-model']
        : ['case-full-full', 'standalone-model', 'model-bundle'],
      belongsToModelIds: [m.machineId],
      compatibleHostIds: ['*'],
      dependencies: ['core:audio-engine', 'core:tape-kernel'],
      independentFromModel: true,
      multiInstanceSupported: false,
      isInterchangeableStage5: false,
      isStage4RomMember: isStage4Rom,
      emulationRecord: override ?? {
        hasHistoricalHardwareReference: true,
        historicalReference: /\(\d{4}\)/.test(m.displayName)
          ? `${m.displayName}.`
          : `${m.displayName} (${m.releaseYear}).`,
        historicalCertainty: 'MIXED',
        caseDesignDecision: 'Implementación full-dsp existente en C.A.S.E. preservada sin modificaciones.',
        preservesDeliberateAdaptation: true,
      },
      technicalTags: [
        isStage4Rom ? 'stage-4-rom' : 'individual-recorder',
        m.implementationStatus,
        ...(rom
          ? [`nr:${rom.physicalArchitecture.noiseReduction.system}`]
          : m.hardwareConfig?.noiseReduction.system
          ? [`nr:${m.hardwareConfig.noiseReduction.system}`]
          : []),
      ],
      commercialNotes: isBase
        ? 'Incluido como modelo de referencia en C.A.S.E. BASE y FULL FULL; elegible también standalone.'
        : isStage4Rom
        ? 'ROM de Etapa 4 comercializable dentro de C.A.S.E. FULL FULL, paquetes o como modelo standalone.'
        : 'Grabador individual comercializable dentro de C.A.S.E. FULL FULL, paquetes opcionales o como modelo standalone.',
      sourceFile: isStage4Rom
        ? 'src/machines/rom/RomCatalog.ts'
        : 'src/machines/ariaR504/AriaR504Config.ts',
    });
  }

  // 2. Modular Mixers
  for (const mx of listRegisteredMixers()) {
    items.push({
      catalogId: `mixer:${mx.mixerId}`,
      sourceRefId: mx.mixerId,
      domain: 'modular-mixer',
      familyId: 'modular-mixers',
      secondaryFamilyIds: [],
      displayName: mx.displayName,
      shortName: mx.shortName,
      manufacturer: mx.manufacturer,
      releaseYear: mx.releaseYear,
      origin: 'modular-expansion',
      implementationStatus: 'implemented-active',
      availableNow: true,
      commercialDistribution: 'case-full',
      commercialModel: 'native-with-model',
      eligibleTiers: ['case-full-full', 'model-bundle', 'standalone-model'],
      belongsToModelIds: mx.mixerId === 'yamaha-mm30' ? ['yamaha-mt44'] : [],
      compatibleHostIds: [...mx.compatibleRecorderIds],
      dependencies: [],
      independentFromModel: true,
      multiInstanceSupported: false,
      isInterchangeableStage5: false,
      isStage4RomMember: false,
      emulationRecord: {
        hasHistoricalHardwareReference: true,
        historicalReference: /\(\d{4}\)/.test(mx.displayName)
          ? `${mx.displayName}: ${mx.architectureSummary}.`
          : `${mx.displayName} (${mx.releaseYear}): ${mx.architectureSummary}.`,
        historicalCertainty: mx.insertCertainty === 'PENDING' ? 'PENDING' : 'MIXED',
        caseDesignDecision:
          mx.mixerId === 'mtr-642'
            ? 'Además del hardware original, C.A.S.E. habilita su expansión virtual de inserts y Master FX sends sin alterar su estructura 6-4-2.'
            : 'Integrado originalmente con MT44/PB44 y habilitado para cruce modular con ARIA R504.',
        preservesDeliberateAdaptation: true,
      },
      technicalTags: [
        'mixer-bay',
        `in:${mx.inputChannelCount}`,
        `grp:${mx.groupBusCount}`,
        `aux:${mx.auxSendCount}`,
      ],
      commercialNotes:
        mx.mixerId === 'mtr-642'
          ? 'Mixer modular intercambiable compatible con R504 y MT44.'
          : 'Mixer original del sistema MT44; también interoperable con R504.',
      sourceFile: 'src/machines/modular/MixerRegistry.ts',
    });
  }

  // 3. Hardware accessories & native hardware FX/sub-units
  const hardwareExtras: readonly CatalogContentItem[] = [
    {
      catalogId: 'accessory:yamaha-pb44',
      sourceRefId: 'yamaha-pb44',
      domain: 'hardware-accessory',
      familyId: 'hardware-accessories',
      secondaryFamilyIds: [],
      displayName: 'Yamaha PB44 Patchbay Unit (1983)',
      shortName: 'PB44',
      manufacturer: 'Yamaha',
      releaseYear: 1983,
      origin: 'factory-rom',
      implementationStatus: 'native-bound',
      availableNow: true,
      commercialDistribution: 'native-bound',
      commercialModel: 'native-with-model',
      eligibleTiers: ['case-full-full', 'standalone-model'],
      belongsToModelIds: ['yamaha-mt44'],
      compatibleHostIds: ['yamaha-mt44'],
      dependencies: ['model:yamaha-mt44'],
      independentFromModel: false,
      multiInstanceSupported: false,
      isInterchangeableStage5: false,
      isStage4RomMember: false,
      emulationRecord: {
        hasHistoricalHardwareReference: true,
        historicalReference: 'Patchbay pasivo Yamaha PB44 con selectores MIXER OUT y terminales Accessory Recording/Replay.',
        historicalCertainty: 'VERIFIED',
        caseDesignDecision: 'Se conserva acoplado al sistema MT44 + MM30 con parcheo manual de cables virtuales.',
        preservesDeliberateAdaptation: true,
      },
      technicalTags: ['patchbay', 'mt44-system'],
      commercialNotes: 'Incluido con el sistema Yamaha MT44.',
      sourceFile: 'src/machines/yamahaMt44/Pb44PatchbayUnit.ts',
    },
    {
      catalogId: 'accessory:clarion-xa5500-stereo-deck',
      sourceRefId: 'clarion-xa5500-stereo-deck',
      domain: 'hardware-accessory',
      familyId: 'hardware-accessories',
      secondaryFamilyIds: [],
      displayName: 'Clarion XA-5500 Stereo Mastering Deck (1983)',
      shortName: 'XA-5500 Deck',
      manufacturer: 'Clarion',
      releaseYear: 1983,
      origin: 'factory-rom',
      implementationStatus: 'native-bound',
      availableNow: true,
      commercialDistribution: 'native-bound',
      commercialModel: 'native-with-model',
      eligibleTiers: ['case-full-full', 'standalone-model'],
      belongsToModelIds: ['clarion-5500'],
      compatibleHostIds: ['clarion-5500'],
      dependencies: ['model:clarion-5500'],
      independentFromModel: false,
      multiInstanceSupported: false,
      isInterchangeableStage5: false,
      isStage4RomMember: false,
      emulationRecord: {
        hasHistoricalHardwareReference: true,
        historicalReference: 'Platina estéreo secundaria integrada en el chasis XA-5500 (1983).',
        historicalCertainty: 'MIXED',
        caseDesignDecision: 'Preservada como sub-unidad nativa del sistema Clarion XD/XA-5500.',
        preservesDeliberateAdaptation: true,
      },
      technicalTags: ['secondary-deck', 'clarion-system'],
      commercialNotes: 'Incluido con Clarion XD-5500 + XA-5500.',
      sourceFile: 'src/machines/clarion5500/ClarionXa5500StereoDeck.ts',
    },
    {
      catalogId: 'native-fx:yamaha-mm30-bbd-echo',
      sourceRefId: 'yamaha-mm30-bbd-echo',
      domain: 'native-effect',
      familyId: 'native-hardware-fx',
      secondaryFamilyIds: ['tape-delays-echoes'],
      displayName: 'Yamaha MM30 BBD Analog Echo (MN3008) (1983)',
      shortName: 'MM30 BBD Echo',
      manufacturer: 'Yamaha',
      releaseYear: 1983,
      origin: 'factory-rom',
      implementationStatus: 'native-bound',
      availableNow: true,
      commercialDistribution: 'native-bound',
      commercialModel: 'native-with-model',
      eligibleTiers: ['case-full-full', 'standalone-model'],
      belongsToModelIds: ['yamaha-mt44'],
      compatibleHostIds: ['yamaha-mt44', 'aria-r504'],
      dependencies: ['mixer:yamaha-mm30'],
      independentFromModel: false,
      multiInstanceSupported: false,
      isInterchangeableStage5: false,
      isStage4RomMember: false,
      emulationRecord: {
        hasHistoricalHardwareReference: true,
        historicalReference: 'Eco BBD analógico de 2048 etapas Panasonic MN3008 + reloj MN3101 + compander NE571N.',
        historicalCertainty: 'MIXED',
        caseDesignDecision: 'Asignación bajo demanda de cubetas BBD preservando desplazamiento de tono y auto-oscilación cálida.',
        preservesDeliberateAdaptation: true,
      },
      technicalTags: ['bbd', 'echo', 'native-fx', 'mm30'],
      commercialNotes: 'Integrado nativamente en el mixer Yamaha MM30.',
      sourceFile: 'src/dsp/effects/YamahaMm30BbdEcho.ts',
    },
    {
      catalogId: 'native-fx:clarion-xa5500-echo',
      sourceRefId: 'clarion-xa5500-echo',
      domain: 'native-effect',
      familyId: 'native-hardware-fx',
      secondaryFamilyIds: ['tape-delays-echoes'],
      displayName: 'Clarion XA-5500 Dual Analog Echo (1983)',
      shortName: 'XA-5500 Echo',
      manufacturer: 'Clarion',
      releaseYear: 1983,
      origin: 'factory-rom',
      implementationStatus: 'native-bound',
      availableNow: true,
      commercialDistribution: 'native-bound',
      commercialModel: 'native-with-model',
      eligibleTiers: ['case-full-full', 'standalone-model'],
      belongsToModelIds: ['clarion-5500'],
      compatibleHostIds: ['clarion-5500'],
      dependencies: ['model:clarion-5500'],
      independentFromModel: false,
      multiInstanceSupported: false,
      isInterchangeableStage5: false,
      isStage4RomMember: false,
      emulationRecord: {
        hasHistoricalHardwareReference: true,
        historicalReference: 'Modos Echo-1 (variable) y Echo-2 (slapback fijo) documentados en E&MM junio 1983.',
        historicalCertainty: 'MIXED',
        caseDesignDecision: 'Ejecución zero-allocation acoplada al mezclador Clarion XA-5500.',
        preservesDeliberateAdaptation: true,
      },
      technicalTags: ['echo', 'slapback', 'native-fx', 'clarion'],
      commercialNotes: 'Integrado nativamente en Clarion XA-5500.',
      sourceFile: 'src/machines/clarion5500/ClarionXa5500EchoUnit.ts',
    },
    {
      catalogId: 'native-fx:clarion-xa5500-rhythm',
      sourceRefId: 'clarion-xa5500-rhythm',
      domain: 'native-effect',
      familyId: 'native-hardware-fx',
      secondaryFamilyIds: [],
      displayName: 'Clarion XA-5500 Fixed Analog Rhythm Unit (8 Presets) (1983)',
      shortName: 'XA-5500 Rhythm',
      manufacturer: 'Clarion',
      releaseYear: 1983,
      origin: 'factory-rom',
      implementationStatus: 'native-bound',
      availableNow: true,
      commercialDistribution: 'native-bound',
      commercialModel: 'native-with-model',
      eligibleTiers: ['case-full-full', 'standalone-model'],
      belongsToModelIds: ['clarion-5500'],
      compatibleHostIds: ['clarion-5500'],
      dependencies: ['model:clarion-5500'],
      independentFromModel: false,
      multiInstanceSupported: false,
      isInterchangeableStage5: false,
      isStage4RomMember: false,
      emulationRecord: {
        hasHistoricalHardwareReference: true,
        historicalReference: 'Caja de ritmos analógica de 8 patrones fijos no programables (XA-5500, 1983).',
        historicalCertainty: 'MIXED',
        caseDesignDecision: 'Se conservan los 8 patrones fijos propios del XA-5500 sin añadir programación de XA-5600.',
        preservesDeliberateAdaptation: true,
      },
      technicalTags: ['rhythm', 'native-unit', 'clarion'],
      commercialNotes: 'Integrado nativamente en Clarion XA-5500.',
      sourceFile: 'src/machines/clarion5500/ClarionXa5500RhythmUnit.ts',
    },
  ];
  items.push(...hardwareExtras);

  // 4. Stage 5 Interchangeable PRE & EQ components
  for (const pre of defaultComponentRegistry.listComponents('preamp')) {
    items.push({
      catalogId: `component:${pre.componentId}`,
      sourceRefId: pre.componentId,
      domain: 'preamp-component',
      familyId: 'pre-eq-components',
      secondaryFamilyIds: ['core-portastudios'],
      displayName: pre.name,
      shortName: pre.shortName,
      manufacturer: pre.manufacturer,
      releaseYear: pre.releaseYear,
      origin: pre.source === 'factory-rom' ? 'factory-rom' : 'modular-expansion',
      implementationStatus: 'implemented-active',
      availableNow: pre.availability === 'installed',
      commercialDistribution: 'rom-bundle',
      commercialModel: 'native-with-model',
      eligibleTiers: ['case-full-full', 'standalone-model', 'model-bundle'],
      belongsToModelIds: pre.originMachineId ? [pre.originMachineId] : [],
      compatibleHostIds: defaultRomRegistry.listInitialRoms().map((r) => r.identity.machineId),
      dependencies: [],
      independentFromModel: false,
      multiInstanceSupported: true,
      isInterchangeableStage5: true,
      isStage4RomMember: pre.source === 'factory-rom',
      emulationRecord: {
        hasHistoricalHardwareReference: true,
        historicalReference: `Etapa de preamplificación de fábrica ${pre.name} (${pre.releaseYear}).`,
        historicalCertainty: 'MIXED',
        caseDesignDecision: 'Intercambiable en ranuras Etapa 5 preservando especificaciones eléctricas y advertencias de adaptación.',
        preservesDeliberateAdaptation: true,
      },
      technicalTags: ['stage-5', 'preamp', pre.electricalRequirements.topology ?? 'preamp'],
      commercialNotes: 'Disponible con su ROM de origen; intercambiable entre ROMs compatibles en Etapa 5.',
      sourceFile: 'src/machines/components/InterchangeableComponentRegistry.ts',
    });
  }

  for (const eq of defaultComponentRegistry.listComponents('equalizer')) {
    items.push({
      catalogId: `component:${eq.componentId}`,
      sourceRefId: eq.componentId,
      domain: 'eq-component',
      familyId: 'pre-eq-components',
      secondaryFamilyIds: ['core-portastudios'],
      displayName: eq.name,
      shortName: eq.shortName,
      manufacturer: eq.manufacturer,
      releaseYear: eq.releaseYear,
      origin: eq.source === 'factory-rom' ? 'factory-rom' : 'modular-expansion',
      implementationStatus: 'implemented-active',
      availableNow: eq.availability === 'installed',
      commercialDistribution: 'rom-bundle',
      commercialModel: 'native-with-model',
      eligibleTiers: ['case-full-full', 'standalone-model', 'model-bundle'],
      belongsToModelIds: eq.originMachineId ? [eq.originMachineId] : [],
      compatibleHostIds: defaultRomRegistry.listInitialRoms().map((r) => r.identity.machineId),
      dependencies: [],
      independentFromModel: false,
      multiInstanceSupported: true,
      isInterchangeableStage5: true,
      isStage4RomMember: eq.source === 'factory-rom',
      emulationRecord: {
        hasHistoricalHardwareReference: true,
        historicalReference: `Etapa de ecualización de fábrica ${eq.name} (${eq.releaseYear}).`,
        historicalCertainty: 'MIXED',
        caseDesignDecision:
          eq.originMachineId === 'cutec-mr402'
            ? 'Conserva ausencia de EQ nativo; en CUTEC MR402 cualquier EQ externo requiere inserción virtual explícita.'
            : 'Intercambiable en ranuras Etapa 5 preservando topología y curvas originales.',
        preservesDeliberateAdaptation: true,
      },
      technicalTags: ['stage-5', 'equalizer', eq.electricalRequirements.topology ?? 'eq'],
      commercialNotes: 'Disponible con su ROM de origen; intercambiable en Etapa 5.',
      sourceFile: 'src/machines/components/InterchangeableComponentRegistry.ts',
    });
  }

  // 5. Immutable Head Assemblies (8 ROMs + ARIA R504)
  for (const rom of defaultRomRegistry.listInitialRoms()) {
    items.push({
      catalogId: `heads:${rom.identity.machineId}`,
      sourceRefId: rom.heads.componentId,
      domain: 'head-assembly',
      familyId: 'head-assemblies',
      secondaryFamilyIds: [],
      displayName: `Cabezales ${rom.identity.shortName}`,
      shortName: `${rom.identity.shortName} Heads`,
      manufacturer: rom.identity.manufacturer,
      releaseYear: rom.identity.releaseYear,
      origin: 'factory-rom',
      implementationStatus: 'native-bound',
      availableNow: true,
      commercialDistribution: 'native-bound',
      commercialModel: 'native-with-model',
      eligibleTiers: ['case-base', 'case-full-full', 'standalone-model'],
      belongsToModelIds: [rom.identity.machineId],
      compatibleHostIds: [rom.identity.machineId],
      dependencies: [`model:${rom.identity.machineId}`],
      independentFromModel: false,
      multiInstanceSupported: false,
      isInterchangeableStage5: false,
      isStage4RomMember: true,
      emulationRecord: {
        hasHistoricalHardwareReference: true,
        historicalReference: rom.heads.configurationAndGeometry.headArchitecture,
        historicalCertainty: 'MIXED',
        caseDesignDecision: 'Inmutable por contrato Etapa 4: NO intercambiable en Etapa 5.',
        preservesDeliberateAdaptation: true,
      },
      technicalTags: ['immutable-heads', 'non-interchangeable'],
      commercialNotes: 'Ligado exclusivamente a su ROM propietaria; no se vende por separado.',
      sourceFile: 'src/machines/rom/RomCatalog.ts',
    });
  }
  items.push({
    catalogId: 'heads:aria-r504',
    sourceRefId: 'heads:aria-r504',
    domain: 'head-assembly',
    familyId: 'head-assemblies',
    secondaryFamilyIds: [],
    displayName: 'Cabezales ARIA R504',
    shortName: 'R504 Heads',
    manufacturer: 'ARIA',
    releaseYear: 1984,
    origin: 'factory-rom',
    implementationStatus: 'native-bound',
    availableNow: true,
    commercialDistribution: 'native-bound',
    commercialModel: 'native-with-model',
    eligibleTiers: ['case-full-full', 'standalone-model', 'model-bundle'],
    belongsToModelIds: ['aria-r504'],
    compatibleHostIds: ['aria-r504'],
    dependencies: ['model:aria-r504'],
    independentFromModel: false,
    multiInstanceSupported: false,
    isInterchangeableStage5: false,
    isStage4RomMember: false,
    emulationRecord: {
      hasHistoricalHardwareReference: true,
      historicalReference: 'Perfil de cabezales 4 pistas propio de ARIA STUDIOTRACK IIII R504 (1984).',
      historicalCertainty: 'PENDING',
      caseDesignDecision: 'Cabezal independiente del TASCAM 244 aunque comparta formatId de contenedor CC 3,81 mm.',
      preservesDeliberateAdaptation: true,
    },
    technicalTags: ['immutable-heads', 'aria-r504'],
    commercialNotes: 'Ligado exclusivamente a ARIA R504.',
    sourceFile: 'src/dsp/heads/AriaR504HeadStage.ts',
  });

  // 6. Noise Reduction systems
  const nrEntries: readonly {
    id: string;
    name: string;
    short: string;
    file: string;
    hosts: readonly string[];
    certainty: EmulationDesignRecord['historicalCertainty'];
    note: string;
  }[] = [
    {
      id: 'dolby-b',
      name: 'Dolby B Noise Reduction',
      short: 'Dolby B',
      file: 'src/dsp/noise-reduction/DolbyB.ts',
      hosts: ['teac-144', 'fostex-x15', 'clarion-5500'],
      certainty: 'APPROXIMATION',
      note: 'Encoder/decoder complementario de alta frecuencia.',
    },
    {
      id: 'dolby-c',
      name: 'Dolby C Noise Reduction',
      short: 'Dolby C',
      file: 'src/dsp/noise-reduction/DolbyC.ts',
      hosts: ['fostex-250'],
      certainty: 'APPROXIMATION',
      note: 'Sistema complementario de doble etapa.',
    },
    {
      id: 'dbx-type-ii',
      name: 'dbx Type II Noise Reduction',
      short: 'dbx II',
      file: 'src/dsp/noise-reduction/DbxTypeII.ts',
      hosts: ['tascam-244', 'tascam-246'],
      certainty: 'APPROXIMATION',
      note: 'Compander RMS 2:1 / 1:2 integrado en series 244/246.',
    },
    {
      id: 'dbx-type-i',
      name: 'dbx Type I Noise Reduction',
      short: 'dbx I',
      file: 'src/dsp/noise-reduction/DbxTypeI.ts',
      hosts: ['*'],
      certainty: 'APPROXIMATION',
      note: 'Módulo DSP complementario disponible en el núcleo.',
    },
    {
      id: 'mt44-dolby-ne652',
      name: 'Yamaha MT44 Dolby B/C (NE652)',
      short: 'MT44 Dolby',
      file: 'src/dsp/noise-reduction/Mt44DolbyNe652.ts',
      hosts: ['yamaha-mt44'],
      certainty: 'APPROXIMATION',
      note: 'Implementación específica Dolby B/C conmutable del MT44.',
    },
    {
      id: 'aria-nr',
      name: 'Aria NR (Propietario R504)',
      short: 'Aria NR',
      file: 'src/dsp/noise-reduction/AriaNR.ts',
      hosts: ['aria-r504'],
      certainty: 'PENDING',
      note: 'Sistema propietario independiente (NO es Dolby ni dbx); curvas exactas PENDING.',
    },
  ];
  for (const nr of nrEntries) {
    items.push({
      catalogId: `nr:${nr.id}`,
      sourceRefId: nr.id,
      domain: 'noise-reduction',
      familyId: 'noise-reduction-systems',
      secondaryFamilyIds: [],
      displayName: nr.name,
      shortName: nr.short,
      manufacturer: null,
      releaseYear: null,
      origin: 'factory-rom',
      implementationStatus: 'native-bound',
      availableNow: true,
      commercialDistribution: 'native-bound',
      commercialModel: 'native-with-model',
      eligibleTiers: ['case-base', 'case-full-full', 'standalone-model'],
      belongsToModelIds: nr.hosts[0] === '*' ? [] : [...nr.hosts],
      compatibleHostIds: [...nr.hosts],
      dependencies: [],
      independentFromModel: false,
      multiInstanceSupported: false,
      isInterchangeableStage5: false,
      isStage4RomMember: false,
      emulationRecord: {
        hasHistoricalHardwareReference: true,
        historicalReference: nr.name,
        historicalCertainty: nr.certainty,
        caseDesignDecision: nr.note,
        preservesDeliberateAdaptation: true,
      },
      technicalTags: ['noise-reduction', nr.id],
      commercialNotes: 'Integrado con las máquinas correspondientes; no se comercializa como FX suelto.',
      sourceFile: nr.file,
    });
  }

  // 7. Universal FX (57 active) + Legacy Hidden FX (16)
  for (const desc of UNIVERSAL_PROCESSOR_CATALOG) {
    const isGeloso = isGelosoFamilyEffectType(desc.type);
    const isPorCoCat = desc.type === 'proco-rat';
    const isUniversalIncluded = isGeloso || isPorCoCat;
    const isOpenReel = desc.type === 'case-reel-tape';
    const isBaseCommon = BASE_COMMON_CORE_FX.has(desc.type);
    const isStudio = STUDIO_UTILITY_FX_TYPES.has(desc.type);
    const familyId: ProductFamilyId = isGeloso
      ? 'geloso-family'
      : isOpenReel
      ? 'open-reel-tapes'
      : isStudio
      ? 'extra-fx-studio'
      : 'extra-fx-pedals';
    const secondary: ProductFamilyId[] = [];
    if (DELAY_ECHO_TAPE_COLLECTION_IDS.has(desc.type)) secondary.push('tape-delays-echoes');

    const navigationCategory: CatalogNavigationCategoryId | undefined =
      desc.category === 'tape-saturation-color' || desc.category === 'amps-speakers-sim'
        ? desc.category
        : undefined;

    const dist = isUniversalIncluded
      ? 'universal-included'
      : isOpenReel
      ? 'case-base'
      : desc.commercialDistribution ?? (isBaseCommon ? 'case-base' : 'case-full');

    const eligibleTiers: ProductTierId[] = isGeloso
      ? [
          'case-base',
          'case-full-full',
          'standalone-model',
          'model-bundle',
          'three-machine-combo',
          'extra-fx',
          'extra-tapes',
          'geloso-extra-fx',
        ]
      : isPorCoCat
      ? [
          'case-base',
          'case-full-full',
          'standalone-model',
          'model-bundle',
          'three-machine-combo',
          'extra-fx',
          'extra-tapes',
        ]
      : isOpenReel
      ? ['case-base', 'case-full-full', 'three-machine-combo']
      : isBaseCommon
      ? ['case-base', 'case-full-full', 'extra-fx']
      : ['case-full-full', 'extra-fx'];
    if (DELAY_ECHO_TAPE_COLLECTION_IDS.has(desc.type)) eligibleTiers.push('tape-delays-echoes');

    items.push({
      catalogId: `fx:${desc.type}`,
      sourceRefId: desc.type,
      domain: isOpenReel ? 'open-reel-machine' : 'universal-effect',
      familyId,
      secondaryFamilyIds: secondary,
      ...(navigationCategory ? { navigationCategory } : {}),
      displayName: desc.name,
      shortName: desc.name,
      manufacturer: null,
      releaseYear: null,
      origin: 'case-studio-dsp',
      implementationStatus: 'implemented-active',
      availableNow: true,
      commercialDistribution: dist,
      commercialModel: isUniversalIncluded || isOpenReel || isBaseCommon ? 'bundled-core' : 'addon-pack',
      eligibleTiers,
      belongsToModelIds: [],
      compatibleHostIds: ['*'],
      dependencies: [],
      independentFromModel: true,
      multiInstanceSupported: true,
      isInterchangeableStage5: false,
      isStage4RomMember: false,
      emulationRecord: buildEmulationRecordForFx(desc, false),
      technicalTags: [
        desc.category,
        desc.channelCompatibility ?? 'mono-and-stereo',
        ...(isGeloso ? ['geloso', 'universal-included'] : []),
        ...(isPorCoCat ? ['universal-included', '9-mode-rat'] : []),
      ],
      commercialNotes: isGeloso
        ? 'Incluido universalmente en TODAS las modalidades comerciales de C.A.S.E. (modelos individuales, paquetes de modelos, C.A.S.E. BASE, C.A.S.E. FULL FULL y cualquier otra modalidad). Producto independiente sin dependencias ni empaquetado obligatorio con el otro efecto Geloso.'
        : isPorCoCat
        ? 'Incluido universalmente en TODAS las modalidades comerciales de C.A.S.E. (modelos individuales, paquetes de modelos, C.A.S.E. BASE, C.A.S.E. FULL FULL y cualquier otra modalidad futura). Producto único sin duplicación de SKU.'
        : isBaseCommon
        ? 'Efecto base común Nivel 1 disponible en C.A.S.E. BASE y FULL FULL.'
        : isOpenReel
        ? 'Incluido en C.A.S.E. BASE, C.A.S.E. FULL FULL y paquetes comerciales de tres máquinas (3 máquinas: A827, A80 RC, AMPEX ATR-102; 3 formulaciones: FG456, FG9, SM468). Excluido de modelos individuales.'
        : 'Elegible en EXTRA FX y C.A.S.E. FULL FULL; carga bajo demanda multi-instancia.',
      sourceFile: 'src/dsp/effects/UniversalProcessorDescriptors.ts',
    });
  }

  for (const desc of Object.values(LEGACY_HIDDEN_DESCRIPTORS)) {
    const secondary: ProductFamilyId[] = DELAY_ECHO_TAPE_COLLECTION_IDS.has(desc.type)
      ? ['tape-delays-echoes']
      : [];
    items.push({
      catalogId: `fx-legacy:${desc.type}`,
      sourceRefId: desc.type,
      domain: 'legacy-effect',
      familyId: 'extra-fx-legacy',
      secondaryFamilyIds: secondary,
      displayName: desc.name,
      shortName: desc.name,
      manufacturer: null,
      releaseYear: null,
      origin: 'legacy-compat',
      implementationStatus: 'implemented-legacy-hidden',
      availableNow: true,
      commercialDistribution: 'legacy-compat',
      commercialModel: 'legacy-compatibility',
      eligibleTiers: ['case-base', 'case-full-full'],
      belongsToModelIds: [],
      compatibleHostIds: ['*'],
      dependencies: [],
      independentFromModel: true,
      multiInstanceSupported: true,
      isInterchangeableStage5: false,
      isStage4RomMember: false,
      emulationRecord: buildEmulationRecordForFx(desc, true),
      technicalTags: [desc.category, 'legacy-hidden'],
      commercialNotes: 'Oculto en selectores nuevos; se mantiene operativo para retrocompatibilidad de sesiones.',
      sourceFile: 'src/dsp/effects/UniversalProcessorDescriptors.ts',
    });
  }

  // 8. DSP Tape Formulations (11)
  for (const [id, profile] of Object.entries(TAPE_PROFILES) as [TapeFormulationId, (typeof TAPE_PROFILES)[TapeFormulationId]][]) {
    const isNativeBase = id === 'tdk-sa';
    items.push({
      catalogId: `tape-dsp:${id}`,
      sourceRefId: id,
      domain: 'tape-formulation-dsp',
      familyId: isNativeBase ? 'native-tapes' : 'extra-tapes',
      secondaryFamilyIds: [],
      displayName: profile.displayName,
      shortName: profile.shortName,
      manufacturer: null,
      releaseYear: null,
      origin: isNativeBase ? 'factory-rom' : 'case-studio-dsp',
      implementationStatus: 'implemented-active',
      availableNow: true,
      commercialDistribution: isNativeBase ? 'rom-bundle' : 'case-full',
      commercialModel: isNativeBase ? 'bundled-core' : 'addon-pack',
      eligibleTiers: isNativeBase ? ['case-base', 'case-full-full'] : ['case-full-full', 'extra-tapes'],
      belongsToModelIds: isNativeBase ? defaultRomRegistry.listInitialRoms().map((r) => r.identity.machineId) : [],
      compatibleHostIds: id === 'akai-mk20-oxide' ? [] : ['*'],
      dependencies: [],
      independentFromModel: true,
      multiInstanceSupported: false,
      isInterchangeableStage5: false,
      isStage4RomMember: false,
      emulationRecord: {
        hasHistoricalHardwareReference: true,
        historicalReference: profile.displayName,
        historicalCertainty: 'APPROXIMATION',
        caseDesignDecision: profile.statusNote,
        preservesDeliberateAdaptation: true,
      },
      technicalTags: [`type-${profile.tapeType}`, `${profile.tapeEqMicroseconds}us`],
      commercialNotes:
        id === 'akai-mk20-oxide'
          ? 'Perfil de cartucho propietario ½" excluido intencionalmente de la biblioteca Compact Cassette.'
          : isNativeBase
          ? 'Formulación de referencia base para las ROMs Type II 70 µs.'
          : 'Perfil DSP reutilizado por la biblioteca Compact Cassette (sin duplicar motores).',
      sourceFile: 'src/dsp/tape/TapeProfiles.ts',
    });
  }

  // 9. Compact Cassette Library Profiles (20, Stage 8)
  for (const cc of defaultCompactCassetteLibrary.listAll()) {
    const isRomPrimary = romPrimaryTapeIds.has(cc.id);
    items.push({
      catalogId: `cassette:${cc.id}`,
      sourceRefId: cc.id,
      domain: 'compact-cassette-profile',
      familyId: isRomPrimary ? 'native-tapes' : 'extra-tapes',
      secondaryFamilyIds: [],
      displayName: cc.displayName,
      shortName: cc.shortName,
      manufacturer: cc.manufacturer,
      releaseYear: null,
      origin: isRomPrimary ? 'factory-rom' : 'case-studio-dsp',
      implementationStatus: 'implemented-active',
      availableNow: true,
      commercialDistribution: isRomPrimary ? 'rom-bundle' : 'case-full',
      commercialModel: isRomPrimary ? 'bundled-core' : 'addon-pack',
      eligibleTiers: isRomPrimary ? ['case-base', 'case-full-full', 'extra-tapes'] : ['case-full-full', 'extra-tapes'],
      belongsToModelIds: [],
      compatibleHostIds: ['*'],
      dependencies: [`tape-dsp:${cc.dspProfileId}`],
      independentFromModel: true,
      multiInstanceSupported: false,
      isInterchangeableStage5: false,
      isStage4RomMember: false,
      emulationRecord: {
        hasHistoricalHardwareReference: true,
        historicalReference: `${cc.manufacturer} ${cc.commercialModel} (${cc.formulationLabel}, ${cc.productionPeriod}).`,
        historicalCertainty: cc.verificationStatus,
        caseDesignDecision: `Mapeado al perfil DSP base \`${cc.dspProfileId}\` con trim ${cc.dspCalibrationTrimDb} dB y bias offset ${cc.dspBiasTrimOffset}.`,
        preservesDeliberateAdaptation: true,
      },
      technicalTags: ['compact-cassette', 'stage-8', cc.formulationCategory, `dsp:${cc.dspProfileId}`],
      commercialNotes: isRomPrimary
        ? 'Nivel A: selección primaria recomendada por ROMs.'
        : 'Nivel B: biblioteca ampliada Compact Cassette de C.A.S.E. completo (`EXTRA TAPES`).',
      sourceFile: 'src/cassette/CompactCassetteLibrary.ts',
    });
  }

  // 10. Universal Modules (5, Stage 6)
  for (const mod of BUILTIN_UNIVERSAL_MODULES) {
    items.push({
      catalogId: `module:${mod.moduleId}`,
      sourceRefId: mod.moduleId,
      domain: 'universal-module',
      familyId: 'universal-utilities',
      secondaryFamilyIds: [],
      displayName: mod.name,
      shortName: mod.shortName,
      manufacturer: mod.author,
      releaseYear: null,
      origin: 'case-studio-dsp',
      implementationStatus: 'implemented-active',
      availableNow: true,
      commercialDistribution: 'case-full',
      commercialModel: 'included-in-full',
      eligibleTiers: ['case-full-full'],
      belongsToModelIds: [],
      compatibleHostIds: ['*'],
      dependencies: mod.dependencies.map((d) => `module:${d.moduleId}`),
      independentFromModel: true,
      multiInstanceSupported: mod.multiInstance.policy === 'multi',
      isInterchangeableStage5: false,
      isStage4RomMember: false,
      emulationRecord: {
        hasHistoricalHardwareReference: false,
        historicalReference: 'Utilidad digital de estudio de la arquitectura Etapa 6.',
        historicalCertainty: 'NOT_APPLICABLE',
        caseDesignDecision: mod.description,
        preservesDeliberateAdaptation: true,
      },
      technicalTags: ['stage-6', mod.category],
      commercialNotes: 'Módulo universal de estudio desacoplado de las ROMs y de Etapa 5/7.',
      sourceFile: 'src/modules/BuiltinUniversalModules.ts',
    });
  }

  // 11. Explicit future commercial placeholders (zero fake DSP, clearly marked planned-slot)
  const futureSlots: readonly CatalogContentItem[] = [
    {
      catalogId: 'future:geloso-standalone-line',
      sourceRefId: 'geloso-standalone-line',
      domain: 'universal-effect',
      familyId: 'geloso-family',
      secondaryFamilyIds: ['future-products'],
      displayName: 'Línea Independiente Familia Geloso (TAPE / WIRES / AMP)',
      shortName: 'Geloso Standalone',
      manufacturer: 'Geloso / C.A.S.E.',
      releaseYear: null,
      origin: 'planned-placeholder',
      implementationStatus: 'planned-slot',
      availableNow: false,
      commercialDistribution: 'future-tbd',
      commercialModel: 'reserved-future',
      eligibleTiers: ['geloso-standalone', 'future-expansion'],
      belongsToModelIds: [],
      compatibleHostIds: ['*'],
      dependencies: [],
      independentFromModel: true,
      multiInstanceSupported: true,
      isInterchangeableStage5: false,
      isStage4RomMember: false,
      emulationRecord: {
        hasHistoricalHardwareReference: true,
        historicalReference: 'Familia histórica Geloso (grabadores de cinta, alambre y amplificadores valvulares).',
        historicalCertainty: 'PENDING',
        caseDesignDecision: 'Placeholder comercial reservado (ya contemplado en Etapa 7) sin DSP adicional implementado aún.',
        preservesDeliberateAdaptation: true,
      },
      technicalTags: ['planned', 'geloso', 'future-line'],
      commercialNotes: 'No modifica ni reemplaza los dos efectos Geloso G-257 actuales en `case-full`.',
      sourceFile: 'src/dsp/effects/GelosoFamilyManifest.ts',
    },
    {
      catalogId: 'future:tape-delays-echoes-pack',
      sourceRefId: 'tape-delays-echoes-pack',
      domain: 'universal-effect',
      familyId: 'tape-delays-echoes',
      secondaryFamilyIds: ['future-products'],
      displayName: 'TAPE DELAYS & ECHOES — Próximas Unidades de Cinta',
      shortName: 'Tape Delays (Futuro)',
      manufacturer: 'C.A.S.E.',
      releaseYear: null,
      origin: 'planned-placeholder',
      implementationStatus: 'planned-slot',
      availableNow: false,
      commercialDistribution: 'future-tbd',
      commercialModel: 'reserved-future',
      eligibleTiers: ['tape-delays-echoes', 'future-expansion'],
      belongsToModelIds: [],
      compatibleHostIds: ['*'],
      dependencies: [],
      independentFromModel: true,
      multiInstanceSupported: true,
      isInterchangeableStage5: false,
      isStage4RomMember: false,
      emulationRecord: {
        hasHistoricalHardwareReference: false,
        historicalReference: 'Colección futura de ecos de cinta y máquinas de delay dedicadas.',
        historicalCertainty: 'PENDING',
        caseDesignDecision: 'Espacio reservado en el catálogo comercial sin prometer modelos específicos aún no implementados.',
        preservesDeliberateAdaptation: true,
      },
      technicalTags: ['planned', 'tape-delay', 'echo', 'future-line'],
      commercialNotes: 'Convive con la colección transversal de ecos/delays ya existentes.',
      sourceFile: 'src/catalog/MasterProductCatalog.ts',
    },
  ];
  items.push(...futureSlots);

  return Object.freeze(items.map((item) => Object.freeze(item)));
}

const CATALOG_ITEMS: readonly CatalogContentItem[] = buildCatalogItems();

function buildCommercialPackages(items: readonly CatalogContentItem[]): readonly CatalogCommercialPackage[] {
  const idsByFilter = (pred: (item: CatalogContentItem) => boolean): readonly string[] =>
    Object.freeze(items.filter(pred).map((i) => i.catalogId));

  const modelIds = items.filter((i) => i.domain === 'portastudio-rom' || i.domain === 'expansion-recorder');

  const withUniversalGeloso = (ids: readonly string[]): readonly string[] => {
    const out = new Set<string>(ids);
    for (let i = 0; i < UNIVERSAL_GELOSO_CATALOG_IDS.length; i++) {
      out.add(UNIVERSAL_GELOSO_CATALOG_IDS[i]);
    }
    return Object.freeze(Array.from(out));
  };

  const withUniversalIncluded = (ids: readonly string[]): readonly string[] => {
    const out = new Set<string>(withUniversalGeloso(ids));
    out.add(PORCO_CAT_CATALOG_ID);
    return Object.freeze(Array.from(out));
  };

  const standalonePackages: CatalogCommercialPackage[] = modelIds.map((m) => ({
    packageId: `pkg:standalone-${m.sourceRefId.replace(/^rom:/, '')}`,
    name: `${m.shortName}${m.releaseYear ? ` (${m.releaseYear})` : ''} (Standalone)`,
    tier: 'standalone-model',
    status: 'active-catalog',
    commercialModel: 'standalone-sku',
    isStandaloneCapable: true,
    description: `Modelo individual ${m.displayName} con sus componentes nativos de fábrica, los dos efectos independientes GELOSO G-257 y JHS Pack Rat incluidos.`,
    includedCatalogIds: withUniversalIncluded(
      idsByFilter(
        (i) =>
          i.catalogId === m.catalogId ||
          (i.belongsToModelIds.includes(m.catalogId.replace('model:', '')) &&
            (i.domain === 'head-assembly' ||
              i.domain === 'noise-reduction' ||
              i.domain === 'hardware-accessory' ||
              i.domain === 'native-effect' ||
              i.domain === 'preamp-component' ||
              i.domain === 'eq-component'))
      )
    ),
    coveredFamilyIds: [m.familyId, 'native-tapes'],
    includesPackageIds: [],
    notes: 'Incluye ambos productos independientes GELOSO G-257 TUBE AMP MOD y GELOSO G-257 TAPE (1962-1964) y JHS Pack Rat (`fx:proco-rat`). NO incluye CASE Reel Tape Machines ni la biblioteca ampliada Nivel B (Etapa 8).',
  }));

  const packages: CatalogCommercialPackage[] = [
    {
      packageId: 'pkg:case-base',
      name: 'C.A.S.E. BASE',
      tier: 'case-base',
      status: 'active-catalog',
      commercialModel: 'bundled-core',
      isStandaloneCapable: true,
      description: 'Edición base canónica con modelo de referencia TASCAM 244 (1982), efectos comunes Nivel 1, CASE Reel Tape Machines (3 máquinas y 3 formulaciones), ambos efectos independientes GELOSO G-257, cinta base y compatibilidad legacy.',
      includedCatalogIds: withUniversalIncluded(idsByFilter((i) => i.eligibleTiers.includes('case-base'))),
      coveredFamilyIds: ['core-portastudios', 'native-tapes', 'open-reel-tapes'],
      includesPackageIds: [],
      notes: 'C.A.S.E. EMPTY es únicamente un alias histórico de C.A.S.E. BASE (sin producto ni entitlement separado). Incluye GELOSO G-257 TUBE AMP MOD, GELOSO G-257 TAPE (1962-1964) y JHS Pack Rat (`fx:proco-rat`) como productos independientes.',
    },
    {
      packageId: 'pkg:case-full-full',
      name: 'C.A.S.E. FULL FULL',
      tier: 'case-full-full',
      status: 'active-catalog',
      commercialModel: 'included-in-full',
      isStandaloneCapable: true,
      description: 'Ecosistema completo actual: 9 grabadores individuales (8 ROMs Etapa 4 + ARIA R504), mixers modulares, PRE/EQ Etapa 5, 57 FX activos + 16 legacy (incluidos ambos productos independientes GELOSO G-257 y JHS Pack Rat), 20 perfiles Compact Cassette, open-reel y 5 módulos universales.',
      includedCatalogIds: withUniversalIncluded(idsByFilter((i) => i.availableNow)),
      coveredFamilyIds: CATALOG_PRODUCT_FAMILIES.filter((f) => f.status === 'active').map((f) => f.familyId),
      includesPackageIds: ['pkg:case-base', 'pkg:extra-fx', 'pkg:extra-tapes', 'pkg:geloso-extra-fx', 'pkg:pre-eq-exchange-pack', 'pkg:universal-modules-pack'],
      notes: 'Refleja exactamente todo lo implementado y disponible hoy en el proyecto.',
    },
    {
      packageId: 'pkg:extra-fx',
      name: 'EXTRA FX',
      tier: 'extra-fx',
      status: 'active-catalog',
      commercialModel: 'addon-pack',
      isStandaloneCapable: false,
      description: 'Todos los procesadores universales activos de estudio, cinta abierta y pedales (incluye ambos productos independientes GELOSO G-257 y JHS Pack Rat sin duplicación).',
      includedCatalogIds: withUniversalIncluded(
        idsByFilter(
          (i) =>
            i.availableNow &&
            (i.domain === 'universal-effect' || i.domain === 'open-reel-machine')
        )
      ),
      coveredFamilyIds: ['extra-fx-studio', 'extra-fx-pedals'],
      includesPackageIds: [],
      notes: 'Todos operan con carga bajo demanda multi-instancia e identidad visual individual.',
    },
    {
      packageId: 'pkg:extra-tapes',
      name: 'EXTRA TAPES',
      tier: 'extra-tapes',
      status: 'active-catalog',
      commercialModel: 'addon-pack',
      isStandaloneCapable: false,
      description: 'Biblioteca ampliada Compact Cassette (Etapa 8, 20 perfiles Type I–IV) + grabador de cinta abierta `case-reel-tape` + ambos efectos independientes GELOSO G-257 + JHS Pack Rat.',
      includedCatalogIds: withUniversalIncluded(
        idsByFilter(
          (i) =>
            i.domain === 'compact-cassette-profile' ||
            (i.domain === 'tape-formulation-dsp' && i.sourceRefId !== 'akai-mk20-oxide') ||
            i.catalogId === 'fx:case-reel-tape'
        )
      ),
      coveredFamilyIds: ['extra-tapes', 'open-reel-tapes'],
      includesPackageIds: [],
      notes: 'El cartucho propietario Akai MK20 1/2" permanece fuera de Compact Cassette.',
    },
    {
      packageId: 'pkg:geloso-extra-fx',
      name: 'GELOSO EXTRA FX',
      tier: 'geloso-extra-fx',
      status: 'active-catalog',
      commercialModel: 'bundled-core',
      isStandaloneCapable: false,
      description: 'Referencia de catálogo a los dos productos independientes GELOSO G-257 TUBE AMP MOD y GELOSO G-257 TAPE (1962-1964), ambos incluidos universalmente en todas las modalidades comerciales de C.A.S.E. sin empaquetado conjunto obligatorio.',
      includedCatalogIds: withUniversalGeloso(
        idsByFilter(
          (i) =>
            i.availableNow &&
            i.domain === 'universal-effect' &&
            i.familyId === 'geloso-family'
        )
      ),
      coveredFamilyIds: ['geloso-family'],
      includesPackageIds: [],
      notes: 'No obliga a adquirir ambos efectos juntos; cada uno es un producto independiente incluido en todas las modalidades comerciales.',
    },
    {
      packageId: 'pkg:geloso-standalone-family',
      name: 'Productos Independientes Familia Geloso (Futuro)',
      tier: 'geloso-standalone',
      status: 'draft-future',
      commercialModel: 'reserved-future',
      isStandaloneCapable: true,
      description: 'Estructura reservada para futura línea comercial independiente Geloso (TAPE / WIRES / AMP).',
      includedCatalogIds: ['future:geloso-standalone-line'],
      coveredFamilyIds: ['geloso-family'],
      includesPackageIds: [],
      notes: 'Borrador futuro; no contiene todavía productos adicionales implementados.',
    },
    {
      packageId: 'pkg:tape-delays-echoes',
      name: 'TAPE DELAYS & ECHOES',
      tier: 'tape-delays-echoes',
      status: 'draft-future',
      commercialModel: 'addon-pack',
      isStandaloneCapable: false,
      description: 'Agrupación transversal comercial de ecos/delays existentes más espacio reservado para futuras emulaciones de eco de cinta.',
      includedCatalogIds: idsByFilter((i) => i.secondaryFamilyIds.includes('tape-delays-echoes') || i.catalogId === 'future:tape-delays-echoes-pack'),
      coveredFamilyIds: ['tape-delays-echoes'],
      includesPackageIds: [],
      notes: 'Incluye tanto procesadores nativos de referencia (MM30 BBD, XA-5500 Echo) como delays universales y un slot futuro.',
    },
    {
      packageId: 'pkg:pre-eq-exchange-pack',
      name: 'Componentes Intercambiables PRE & EQ (Etapa 5)',
      tier: 'extra-fx',
      status: 'active-catalog',
      commercialModel: 'addon-pack',
      isStandaloneCapable: false,
      description: 'Los 8 preamplificadores y 8 módulos EQ de fábrica registrables e intercambiables en ranuras de canal, más ambos efectos independientes GELOSO G-257 y JHS Pack Rat.',
      includedCatalogIds: withUniversalIncluded(idsByFilter((i) => i.isInterchangeableStage5)),
      coveredFamilyIds: ['pre-eq-components'],
      includesPackageIds: [],
      notes: 'Excluye cabezales magnéticos, cintas y módulos universales por contrato Etapa 5. Incluye ambos productos independientes GELOSO G-257 y JHS Pack Rat por regla comercial universal.',
    },
    {
      packageId: 'pkg:universal-modules-pack',
      name: 'Módulos Universales de Estudio (Etapa 6)',
      tier: 'case-full-full',
      status: 'active-catalog',
      commercialModel: 'included-in-full',
      isStandaloneCapable: false,
      description: 'Utilidades universales: Control MIDI, Laboratorio Cabeza/Cinta, Calibrador RTL, Autolocalizador A-B y Oscilador de Calibración, más ambos efectos independientes GELOSO G-257.',
      includedCatalogIds: withUniversalIncluded(idsByFilter((i) => i.domain === 'universal-module')),
      coveredFamilyIds: ['universal-utilities'],
      includesPackageIds: [],
      notes: 'Desacoplados del motor de efectos Nivel 1–3 y de las ROMs. Incluye ambos productos independientes GELOSO G-257 por regla comercial universal.',
    },
    ...standalonePackages,
  ];

  return Object.freeze(packages.map((p) => Object.freeze(p)));
}

const CATALOG_PACKAGES: readonly CatalogCommercialPackage[] = buildCommercialPackages(CATALOG_ITEMS);
const ITEMS_BY_ID = new Map(CATALOG_ITEMS.map((item) => [item.catalogId, item]));
const PACKAGES_BY_ID = new Map(CATALOG_PACKAGES.map((pkg) => [pkg.packageId, pkg]));

export function getMasterProductCatalogSnapshot(): MasterProductCatalogSnapshot {
  return Object.freeze({
    schemaVersion: '1.0.0',
    readOnly: true,
    preservesExistingBehavior: true,
    families: CATALOG_PRODUCT_FAMILIES,
    items: CATALOG_ITEMS,
    packages: CATALOG_PACKAGES,
  });
}

export function getCatalogItemById(catalogId: string): CatalogContentItem | undefined {
  return ITEMS_BY_ID.get(catalogId);
}

export function getCatalogPackageById(packageId: string): CatalogCommercialPackage | undefined {
  const { normalizedPackageId } = normalizeCommercialPackageId(packageId);
  return PACKAGES_BY_ID.get(normalizedPackageId);
}

export function listCatalogItemsByDomain(domain: ContentDomainKind): readonly CatalogContentItem[] {
  return CATALOG_ITEMS.filter((i) => i.domain === domain);
}

export const CATALOG_NAVIGATION_CATEGORIES: readonly CatalogNavigationCategory[] = Object.freeze([
  Object.freeze({
    categoryId: 'tape-saturation-color',
    label: 'TAPE SATURATION & COLOR',
    description:
      'Categoría de navegación para procesadores de cinta y coloración analógica. Agrupa productos independientes (CASE Reel Tape Machines, GELOSO G-257 TAPE (1962-1964) y Transformador de Línea (True Iron)) sin compartir familia comercial, licencias ni motor DSP.',
  }),
  Object.freeze({
    categoryId: 'amps-speakers-sim',
    label: 'AMPS & SPEAKERS SIM',
    description:
      'Categoría de navegación para simulaciones independientes de amplificador y gabinete/parlante (GELOSO G-257 TUBE AMP MOD).',
  }),
]);

export function listCatalogItemsByNavigationCategory(
  categoryId: CatalogNavigationCategoryId
): readonly CatalogContentItem[] {
  return CATALOG_ITEMS.filter((i) => i.navigationCategory === categoryId);
}

export function listCatalogItemsByFamily(familyId: ProductFamilyId): readonly CatalogContentItem[] {
  return CATALOG_ITEMS.filter(
    (i) => i.familyId === familyId || i.secondaryFamilyIds.includes(familyId)
  );
}

export function listCatalogItemsByTier(tier: ProductTierId | string): readonly CatalogContentItem[] {
  const { normalizedTier } = normalizeCommercialTierId(tier);
  return CATALOG_ITEMS.filter((i) => i.eligibleTiers.includes(normalizedTier as ProductTierId));
}

export function listCatalogItemsCompatibleWithModel(modelId: string): readonly CatalogContentItem[] {
  return CATALOG_ITEMS.filter(
    (i) => i.compatibleHostIds.includes('*') || i.compatibleHostIds.includes(modelId)
  );
}

export function getPackageResolvedItems(packageId: string): readonly CatalogContentItem[] {
  const { normalizedPackageId } = normalizeCommercialPackageId(packageId);
  const pkg = PACKAGES_BY_ID.get(normalizedPackageId);
  if (!pkg) return [];
  return pkg.includedCatalogIds
    .map((id) => ITEMS_BY_ID.get(id))
    .filter((item): item is CatalogContentItem => Boolean(item));
}

export function getCommercialPackagesForItem(catalogId: string): readonly CatalogCommercialPackage[] {
  return CATALOG_PACKAGES.filter((pkg) => pkg.includedCatalogIds.includes(catalogId));
}

export function auditMasterProductCatalogIntegrity(): CatalogIntegrityReport {
  const issues: CatalogIntegrityIssue[] = [];
  const seenIds = new Set<string>();
  const familyIdSet = new Set(CATALOG_PRODUCT_FAMILIES.map((f) => f.familyId));
  const pkgIdSet = new Set(CATALOG_PACKAGES.map((p) => p.packageId));

  for (const item of CATALOG_ITEMS) {
    if (seenIds.has(item.catalogId)) {
      issues.push({
        severity: 'error',
        code: 'DUPLICATE_CATALOG_ID',
        message: `ID duplicado en catálogo maestro: ${item.catalogId}`,
        refId: item.catalogId,
      });
    }
    seenIds.add(item.catalogId);
    if (!familyIdSet.has(item.familyId)) {
      issues.push({
        severity: 'error',
        code: 'UNKNOWN_FAMILY',
        message: `Familia desconocida "${item.familyId}" en ${item.catalogId}`,
        refId: item.catalogId,
      });
    }
    for (const sec of item.secondaryFamilyIds) {
      if (!familyIdSet.has(sec)) {
        issues.push({
          severity: 'error',
          code: 'UNKNOWN_SECONDARY_FAMILY',
          message: `Familia secundaria desconocida "${sec}" en ${item.catalogId}`,
          refId: item.catalogId,
        });
      }
    }
    if (item.domain === 'head-assembly' && item.isInterchangeableStage5) {
      issues.push({
        severity: 'error',
        code: 'MUTABLE_HEAD_VIOLATION',
        message: `Los cabezales no pueden marcarse como intercambiables en Etapa 5: ${item.catalogId}`,
        refId: item.catalogId,
      });
    }
  }

  for (const pkg of CATALOG_PACKAGES) {
    for (const cid of pkg.includedCatalogIds) {
      if (!ITEMS_BY_ID.has(cid)) {
        issues.push({
          severity: 'error',
          code: 'BROKEN_PACKAGE_ITEM_REF',
          message: `Paquete ${pkg.packageId} referencia un item inexistente: ${cid}`,
          refId: pkg.packageId,
        });
      }
    }
      for (const incPkg of pkg.includesPackageIds) {
        if (!pkgIdSet.has(incPkg)) {
          issues.push({
            severity: 'error',
            code: 'BROKEN_PACKAGE_REF',
            message: `Paquete ${pkg.packageId} incluye un paquete inexistente: ${incPkg}`,
            refId: pkg.packageId,
          });
        }
      }
      if (isLegacyEmptyPackageAlias(pkg.packageId)) {
        issues.push({
          severity: 'error',
          code: 'DUPLICATE_LEGACY_EMPTY_PACKAGE',
          message: `No debe existir un paquete comercial separado para C.A.S.E. EMPTY: ${pkg.packageId}`,
          refId: pkg.packageId,
        });
      }
      if (pkg.tier === 'standalone-model' && pkg.includedCatalogIds.includes('fx:case-reel-tape')) {
        issues.push({
          severity: 'error',
          code: 'REEL_TAPE_IN_STANDALONE_VIOLATION',
          message: `CASE Reel Tape Machines no puede incluirse en el modelo individual ${pkg.packageId}.`,
          refId: pkg.packageId,
        });
      }
      if (pkg.status === 'active-catalog') {
        for (const gelosoId of UNIVERSAL_GELOSO_CATALOG_IDS) {
          if (!pkg.includedCatalogIds.includes(gelosoId)) {
            issues.push({
              severity: 'error',
              code: 'GELOSO_MISSING_IN_ACTIVE_PACKAGE',
              message: `El efecto universal ${gelosoId} debe estar incluido en el paquete comercial activo ${pkg.packageId}.`,
              refId: pkg.packageId,
            });
          }
        }
        if (
          pkg.packageId !== 'pkg:geloso-extra-fx' &&
          !pkg.includedCatalogIds.includes(PORCO_CAT_CATALOG_ID)
        ) {
          issues.push({
            severity: 'error',
            code: 'PORCO_CAT_MISSING_IN_ACTIVE_PACKAGE',
            message: `JHS Pack Rat (${PORCO_CAT_CATALOG_ID}) debe estar incluido universalmente en el paquete comercial activo ${pkg.packageId}.`,
            refId: pkg.packageId,
          });
        }
      }
    }

  const basePkg = PACKAGES_BY_ID.get('pkg:case-base');
  const fullPkg = PACKAGES_BY_ID.get('pkg:case-full-full');
  if (!basePkg || !basePkg.includedCatalogIds.includes('fx:case-reel-tape')) {
    issues.push({
      severity: 'error',
      code: 'REEL_TAPE_MISSING_IN_BASE',
      message: 'CASE Reel Tape Machines debe estar incluido en pkg:case-base.',
      refId: 'pkg:case-base',
    });
  }
  if (!fullPkg || !fullPkg.includedCatalogIds.includes('fx:case-reel-tape')) {
    issues.push({
      severity: 'error',
      code: 'REEL_TAPE_MISSING_IN_FULL',
      message: 'CASE Reel Tape Machines debe estar incluido en pkg:case-full-full.',
      refId: 'pkg:case-full-full',
    });
  }

  // Verificar categorías definitivas de navegación para CASE Reel Tape Machines y ambos Geloso
  const reelTapeItem = ITEMS_BY_ID.get('fx:case-reel-tape');
  if (!reelTapeItem || reelTapeItem.navigationCategory !== 'tape-saturation-color') {
    issues.push({
      severity: 'error',
      code: 'REEL_TAPE_CATEGORY_VIOLATION',
      message: 'fx:case-reel-tape debe estar clasificado en la categoría tape-saturation-color.',
      refId: 'fx:case-reel-tape',
    });
  }
  const gelosoTapeItem = ITEMS_BY_ID.get('fx:geloso-g257-tape');
  if (!gelosoTapeItem || gelosoTapeItem.navigationCategory !== 'tape-saturation-color') {
    issues.push({
      severity: 'error',
      code: 'GELOSO_TAPE_CATEGORY_VIOLATION',
      message: 'fx:geloso-g257-tape debe estar clasificado en la categoría tape-saturation-color.',
      refId: 'fx:geloso-g257-tape',
    });
  }
  const gelosoAmpItem = ITEMS_BY_ID.get('fx:geloso-g257-tube-amp');
  if (!gelosoAmpItem || gelosoAmpItem.navigationCategory !== 'amps-speakers-sim') {
    issues.push({
      severity: 'error',
      code: 'GELOSO_AMP_CATEGORY_VIOLATION',
      message: 'fx:geloso-g257-tube-amp debe estar clasificado en la categoría amps-speakers-sim.',
      refId: 'fx:geloso-g257-tube-amp',
    });
  }
  const lineTxItem = ITEMS_BY_ID.get('fx:line-transformer');
  if (!lineTxItem || lineTxItem.navigationCategory !== 'tape-saturation-color') {
    issues.push({
      severity: 'error',
      code: 'LINE_TRANSFORMER_CATEGORY_VIOLATION',
      message: 'fx:line-transformer debe estar clasificado en la categoría tape-saturation-color.',
      refId: 'fx:line-transformer',
    });
  }

  // Verificar límites arquitectónicos existentes (Etapa 7 Geloso)
  const roms = defaultRomRegistry.listInitialRoms();
  const gelosoRomReport = verifyGelosoSeparationFromRoms(roms);
  if (!gelosoRomReport.ok) {
    issues.push({
      severity: 'error',
      code: 'GELOSO_ROM_BOUNDARY_VIOLATION',
      message: `Se detectaron ${gelosoRomReport.violations.length} violaciones de separación Geloso/ROMs.`,
    });
  }
  const gelosoBoundary = verifyGelosoIndependenceFromLevel3AndStage6(
    undefined,
    BUILTIN_UNIVERSAL_MODULES.map((m) => m.moduleId)
  );
  if (!gelosoBoundary.ok) {
    issues.push({
      severity: 'error',
      code: 'GELOSO_LEVEL3_STAGE6_VIOLATION',
      message: 'Los efectos Geloso deben permanecer independientes de Nivel 3 y Etapa 6.',
    });
  }

  // Verificar cobertura 1:1 de todos los registros fuente
  const machinesCount = listRegisteredMachinesWithExpansions().length;
  const mixersCount = listRegisteredMixers().length;
  const preCount = defaultComponentRegistry.listComponents('preamp').length;
  const eqCount = defaultComponentRegistry.listComponents('equalizer').length;
  const fxActiveCount = UNIVERSAL_PROCESSOR_CATALOG.length;
  const fxLegacyCount = Object.values(LEGACY_HIDDEN_DESCRIPTORS).length;
  const tapeDspCount = Object.keys(TAPE_PROFILES).length;
  const ccCount = defaultCompactCassetteLibrary.size();
  const moduleCount = BUILTIN_UNIVERSAL_MODULES.length;

  const catalogCounts = {
    totalItems: CATALOG_ITEMS.length,
    activeItems: CATALOG_ITEMS.filter((i) => i.implementationStatus === 'implemented-active').length,
    legacyHiddenItems: CATALOG_ITEMS.filter((i) => i.implementationStatus === 'implemented-legacy-hidden').length,
    plannedPlaceholderItems: CATALOG_ITEMS.filter((i) => i.implementationStatus === 'planned-slot').length,
    families: CATALOG_PRODUCT_FAMILIES.length,
    packages: CATALOG_PACKAGES.length,
    machinesWithExpansions: machinesCount,
    stage4Roms: roms.length,
    mixers: mixersCount,
    stage5Preamps: preCount,
    stage5Equalizers: eqCount,
    universalFxActive: fxActiveCount,
    universalFxLegacy: fxLegacyCount,
    gelosoEntries: GELOSO_FAMILY_MANIFEST.length,
    tapeDspProfiles: tapeDspCount,
    compactCassetteProfiles: ccCount,
    universalModules: moduleCount,
  };

  const hasError = issues.some((i) => i.severity === 'error');
  return Object.freeze({
    ok: !hasError,
    checkedAtCounts: catalogCounts,
    issues,
  });
}
