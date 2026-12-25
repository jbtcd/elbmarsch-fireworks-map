/**
 * Default fireworks prohibition zone category definitions, OSM tag selectors,
 * buffer distances, colors, and German baseline copy.
 */

import type { StateId } from "./states.config";

export const ZONE_CATEGORY_IDS = [
  "thatch",
  "fuel_biogas",
  "chemical_industrial",
  "sensitive_facilities",
  "church",
  "agriculture",
  "green_roof",
  "nature_reserve",
] as const;

export type ZoneCategoryId = (typeof ZONE_CATEGORY_IDS)[number];

export type RadiusClassification =
  | "municipal_notice"
  | "guideline_proximity"
  | "precautionary_buffer"
  | "original_area";

export interface StateLegalDefault {
  readonly legalBasis?: string;
  readonly reason?: string;
}

export interface ZoneCategoryConfig {
  readonly id: ZoneCategoryId;
  readonly label: string;
  readonly bufferMeters: number;
  readonly color: string;
  readonly fillOpacity: number;
  readonly reason: string;
  readonly legalBasis: string;
  readonly radiusClassification?: RadiusClassification;
  readonly radiusOrigin?: string;
  readonly osmQueries: readonly string[];
  readonly defaultVisible: boolean;
  /**
   * Optional per-state legal wording defaults (e.g., state-specific forest and
   * nature-protection statutes). Inherited below region-level `zoneOverrides`.
   */
  readonly stateLegalDefaults?: Partial<Record<StateId, StateLegalDefault>>;
}

export interface ZoneRuleOverride {
  /** Set to false to disable this category entirely within the region. */
  readonly enabled?: boolean;
  /** Override safety buffer distance in meters (0 = original polygon). */
  readonly bufferMeters?: number;
  /** Optional region-specific German UI overrides. */
  readonly label?: string;
  readonly reason?: string;
  readonly legalBasis?: string;
  readonly radiusOrigin?: string;
  /** Optional extra Overpass tag selectors applied only to this region. */
  readonly extraOsmQueries?: readonly string[];
}

export const DEFAULT_ZONE_CATEGORIES: readonly ZoneCategoryConfig[] = [
  {
    id: "thatch",
    label: "Reetdach- & Fachwerkhäuser",
    bufferMeters: 200,
    color: "#dc2626",
    fillOpacity: 0.34,
    reason:
      "Extrem hohe Brandgefahr durch Funkenflug; trockenes Reet und altes Holz entzünden sich sofort.",
    legalBasis: "§ 23 Abs. 1 1. SprengV (kommunale Bekanntmachungen beachten)",
    radiusClassification: "municipal_notice",
    radiusOrigin:
      "200-m-Schutzabstand auf Basis von § 23 Abs. 1 1. SprengV und kommunalen Bekanntmachungen (ausgehend von der SG Elbmarsch als Orientierungswert hinterlegt).",
    osmQueries: [
      '["roof:material"="thatch"]',
      '["building:architecture"="half-timbered"]',
    ],
    defaultVisible: true,
  },
  {
    id: "fuel_biogas",
    label: "Tankstellen, Gas-/Öltanks & Biogasanlagen",
    bufferMeters: 200,
    color: "#ea580c",
    fillOpacity: 0.34,
    reason:
      "Akute Brand- und Explosionsgefahr durch leicht entzündliche Gase, Dämpfe und Kraftstoffe.",
    legalBasis: "§ 23 Abs. 1 1. SprengV (kommunale Bekanntmachungen beachten)",
    radiusClassification: "municipal_notice",
    radiusOrigin:
      "200-m-Schutzabstand rund um leicht entzündliche Kraftstoff-, Flüssiggas-, Öl- und Biogasanlagen (ausgehend von kommunalen Bekanntmachungen der SG Elbmarsch als Orientierungswert hinterlegt).",
    osmQueries: [
      '["amenity"="fuel"]',
      '["plant:source"="biomass"]',
      '["man_made"="storage_tank"]',
    ],
    defaultVisible: true,
  },
  {
    id: "chemical_industrial",
    label: "Chemie- & gefahrstoffsensible Industrieanlagen",
    bufferMeters: 200,
    color: "#7c3aed",
    fillOpacity: 0.35,
    reason:
      "Vorsorglicher Sicherheitsabstand rund um besonders brand- und gefahrstoffsensible Produktions- und Lageranlagen (Risiko durch Funkenflug, Rohrleitungen und Außenlager).",
    legalBasis:
      "§ 23 Abs. 1 1. SprengV (Richtwert / vorsorglicher Sicherheitsabstand)",
    radiusClassification: "precautionary_buffer",
    radiusOrigin:
      "Vorsorglicher Orientierungsabstand ab der äußeren Werksgrenze gefahrstoffsensibler Betriebe (keine behördlich vermessene Sonderverbotszone).",
    osmQueries: [
      '["industrial"="chemical"]',
      '["man_made"="works"]["product"~"chemical",i]',
      '["man_made"="works"]["industrial"="chemical"]',
    ],
    defaultVisible: true,
  },
  {
    id: "sensitive_facilities",
    label: "Krankenhäuser, Kinder- & Altersheime",
    bufferMeters: 100,
    color: "#db2777",
    fillOpacity: 0.3,
    reason:
      "Schutz kranker, ruhebedürftiger und mobilitätseingeschränkter Personen vor Panik und Brandgefahr.",
    legalBasis: "§ 23 Abs. 1 1. SprengV",
    radiusClassification: "guideline_proximity",
    radiusOrigin:
      "Konfigurierbarer Richtwert zur Darstellung der gesetzlichen „unmittelbaren Nähe“ (§ 23 Abs. 1 1. SprengV), für die das Gesetz keine feste Meterzahl vorgibt.",
    osmQueries: [
      '["amenity"~"^(hospital|kindergarten|nursing_home|social_facility)$"]',
    ],
    defaultVisible: true,
  },
  {
    id: "church",
    label: "Kirchen",
    bufferMeters: 100,
    color: "#2563eb",
    fillOpacity: 0.3,
    reason:
      "Schutz historischer, brandempfindlicher Bausubstanz sowie Wahrung der Ruhe.",
    legalBasis: "§ 23 Abs. 1 1. SprengV",
    radiusClassification: "guideline_proximity",
    radiusOrigin:
      "Konfigurierbarer Richtwert für „unmittelbare Nähe“ (§ 23 Abs. 1 1. SprengV) zum Schutz historischer und brandempfindlicher Kirchenbauten.",
    osmQueries: ['["amenity"="place_of_worship"]'],
    defaultVisible: true,
  },
  {
    id: "agriculture",
    label: "Ställe, Scheunen & landwirtschaftliche Betriebe",
    bufferMeters: 100,
    color: "#ca8a04",
    fillOpacity: 0.28,
    reason:
      "Hohe Brandlast durch Heu und Stroh sowie Schutz von Nutz- und Weidetieren vor Panik.",
    legalBasis: "§ 23 Abs. 1 1. SprengV / Tierschutz",
    radiusClassification: "guideline_proximity",
    radiusOrigin:
      "Konfigurierbarer Richtwert für „unmittelbare Nähe“ zum Schutz von Heu-/Strohlagern sowie von Nutz- und Weidetieren.",
    osmQueries: [
      '["building"~"^(barn|farm_auxiliary|cowshed|stable)$"]',
      '["landuse"="farmyard"]',
    ],
    defaultVisible: true,
  },
  {
    id: "green_roof",
    label: "Häuser mit Gründach",
    bufferMeters: 50,
    color: "#0d9488",
    fillOpacity: 0.32,
    reason:
      "Trockene Vegetation auf dem Dach bietet eine leichte Zündfläche für Funken und Raketenreste.",
    legalBasis: "§ 23 Abs. 1 1. SprengV (brandempfindliches Gebäude)",
    radiusClassification: "guideline_proximity",
    radiusOrigin:
      "Konfigurierbarer Richtwert für „unmittelbare Nähe“ bei begrünten Dächern mit im Winter oft trockener Vegetationsschicht.",
    osmQueries: [
      '["roof:material"~"^(grass|plants)$"]',
      '["roof:green"="yes"]',
    ],
    defaultVisible: true,
  },
  {
    id: "nature_reserve",
    label: "Naturschutzgebiete, Uferzonen & Waldränder",
    bufferMeters: 0,
    color: "#16a34a",
    fillOpacity: 0.26,
    reason:
      "Schutz von Wildtieren und Rastvögeln sowie Vermeidung von Schilf- und Vegetationsbränden.",
    legalBasis: "Naturschutz- & Waldrecht",
    radiusClassification: "original_area",
    radiusOrigin:
      "Darstellung direkt anhand der in OpenStreetMap kartierten Schutzgebiets-, Ufer- und Waldflächen ohne zusätzlichen Puffer.",
    osmQueries: [
      '["boundary"="protected_area"]',
      '["leisure"="nature_reserve"]',
      '["landuse"="forest"]',
      '["natural"="wood"]',
    ],
    defaultVisible: true,
  },
] as const;

export const ZONE_CATEGORY_BY_ID: Readonly<
  Record<ZoneCategoryId, ZoneCategoryConfig>
> = DEFAULT_ZONE_CATEGORIES.reduce(
  (acc, category) => ({
    ...acc,
    [category.id]: category,
  }),
  {} as Record<ZoneCategoryId, ZoneCategoryConfig>,
);

export function isZoneCategoryId(value: unknown): value is ZoneCategoryId {
  return typeof value === "string" && Object.hasOwn(ZONE_CATEGORY_BY_ID, value);
}

export function getDefaultCategoryById(
  categoryId: ZoneCategoryId,
  categories: readonly ZoneCategoryConfig[] = DEFAULT_ZONE_CATEGORIES,
): ZoneCategoryConfig {
  const match = categories.find((c) => c.id === categoryId);
  if (!match) {
    throw new Error(`Unknown categoryId: "${categoryId}"`);
  }
  return match;
}
