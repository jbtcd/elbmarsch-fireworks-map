/**
 * Central configuration for Geofabrik `.osm.pbf` extracts and study-area bounds
 * used by the local/CI `osmium-tool` geodata pipeline (`scripts/build-data.ts`)
 * and region discovery CLI (`scripts/discover-regions.ts`).
 *
 * Note: Geofabrik bundles Bremen inside `niedersachsen-latest.osm.pbf`
 * ("Niedersachsen (mit Bremen)"), so 15 extracts cover all 16 German states.
 */

import type { StateId } from "./states.config";

export type GeofabrikExtractRole = "primary" | "border";

export interface GeofabrikExtractConfig {
  readonly id: string;
  readonly name: string;
  readonly role: GeofabrikExtractRole;
  readonly filename: string;
  readonly url: string;
  readonly md5Url: string;
}

export const DATA_SOURCE_ID = "geofabrik-osmium-pmtiles" as const;

export const DEFAULT_GEOFABRIK_CACHE_DIR_RELATIVE = ".cache/geofabrik" as const;

export const DEFAULT_BUILD_SHARDS_DIR_RELATIVE = ".cache/build-shards" as const;

/**
 * Safety bounding box `[minLon, minLat, maxLon, maxLat]` covering all 16 German
 * federal states (including North Sea & Baltic islands, Helgoland, Neuwerk,
 * Rügen, Usedom, Alpine border & Büsingen am Hochrhein) plus border padding.
 */
export const STUDY_AREA_SAFETY_BBOX: readonly [number, number, number, number] = [
  5.75, 47.15, 15.15, 55.2,
] as const;

/**
 * Geofabrik OSM PBF extracts covering all 16 German federal states
 * (Bremen is bundled inside `niedersachsen-latest.osm.pbf`).
 */
export const GEOFABRIK_EXTRACTS: readonly GeofabrikExtractConfig[] = [
  {
    id: "niedersachsen",
    name: "Niedersachsen (inkl. Bremen)",
    role: "primary",
    filename: "niedersachsen-latest.osm.pbf",
    url: "https://download.geofabrik.de/europe/germany/niedersachsen/niedersachsen-latest.osm.pbf",
    md5Url:
      "https://download.geofabrik.de/europe/germany/niedersachsen/niedersachsen-latest.osm.pbf.md5",
  },
  {
    id: "hamburg",
    name: "Freie und Hansestadt Hamburg",
    role: "primary",
    filename: "hamburg-latest.osm.pbf",
    url: "https://download.geofabrik.de/europe/germany/hamburg/hamburg-latest.osm.pbf",
    md5Url:
      "https://download.geofabrik.de/europe/germany/hamburg/hamburg-latest.osm.pbf.md5",
  },
  {
    id: "schleswig-holstein",
    name: "Schleswig-Holstein",
    role: "primary",
    filename: "schleswig-holstein-latest.osm.pbf",
    url: "https://download.geofabrik.de/europe/germany/schleswig-holstein/schleswig-holstein-latest.osm.pbf",
    md5Url:
      "https://download.geofabrik.de/europe/germany/schleswig-holstein/schleswig-holstein-latest.osm.pbf.md5",
  },
  {
    id: "nordrhein-westfalen",
    name: "Nordrhein-Westfalen",
    role: "primary",
    filename: "nordrhein-westfalen-latest.osm.pbf",
    url: "https://download.geofabrik.de/europe/germany/nordrhein-westfalen-latest.osm.pbf",
    md5Url:
      "https://download.geofabrik.de/europe/germany/nordrhein-westfalen-latest.osm.pbf.md5",
  },
  {
    id: "hessen",
    name: "Hessen",
    role: "primary",
    filename: "hessen-latest.osm.pbf",
    url: "https://download.geofabrik.de/europe/germany/hessen-latest.osm.pbf",
    md5Url:
      "https://download.geofabrik.de/europe/germany/hessen-latest.osm.pbf.md5",
  },
  {
    id: "rheinland-pfalz",
    name: "Rheinland-Pfalz",
    role: "primary",
    filename: "rheinland-pfalz-latest.osm.pbf",
    url: "https://download.geofabrik.de/europe/germany/rheinland-pfalz-latest.osm.pbf",
    md5Url:
      "https://download.geofabrik.de/europe/germany/rheinland-pfalz-latest.osm.pbf.md5",
  },
  {
    id: "baden-wuerttemberg",
    name: "Baden-Württemberg",
    role: "primary",
    filename: "baden-wuerttemberg-latest.osm.pbf",
    url: "https://download.geofabrik.de/europe/germany/baden-wuerttemberg-latest.osm.pbf",
    md5Url:
      "https://download.geofabrik.de/europe/germany/baden-wuerttemberg-latest.osm.pbf.md5",
  },
  {
    id: "bayern",
    name: "Freistaat Bayern",
    role: "primary",
    filename: "bayern-latest.osm.pbf",
    url: "https://download.geofabrik.de/europe/germany/bayern-latest.osm.pbf",
    md5Url:
      "https://download.geofabrik.de/europe/germany/bayern-latest.osm.pbf.md5",
  },
  {
    id: "saarland",
    name: "Saarland",
    role: "primary",
    filename: "saarland-latest.osm.pbf",
    url: "https://download.geofabrik.de/europe/germany/saarland-latest.osm.pbf",
    md5Url:
      "https://download.geofabrik.de/europe/germany/saarland-latest.osm.pbf.md5",
  },
  {
    id: "berlin",
    name: "Berlin",
    role: "primary",
    filename: "berlin-latest.osm.pbf",
    url: "https://download.geofabrik.de/europe/germany/berlin-latest.osm.pbf",
    md5Url:
      "https://download.geofabrik.de/europe/germany/berlin-latest.osm.pbf.md5",
  },
  {
    id: "brandenburg",
    name: "Brandenburg",
    role: "primary",
    filename: "brandenburg-latest.osm.pbf",
    url: "https://download.geofabrik.de/europe/germany/brandenburg-latest.osm.pbf",
    md5Url:
      "https://download.geofabrik.de/europe/germany/brandenburg-latest.osm.pbf.md5",
  },
  {
    id: "mecklenburg-vorpommern",
    name: "Mecklenburg-Vorpommern",
    role: "primary",
    filename: "mecklenburg-vorpommern-latest.osm.pbf",
    url: "https://download.geofabrik.de/europe/germany/mecklenburg-vorpommern-latest.osm.pbf",
    md5Url:
      "https://download.geofabrik.de/europe/germany/mecklenburg-vorpommern-latest.osm.pbf.md5",
  },
  {
    id: "sachsen",
    name: "Freistaat Sachsen",
    role: "primary",
    filename: "sachsen-latest.osm.pbf",
    url: "https://download.geofabrik.de/europe/germany/sachsen-latest.osm.pbf",
    md5Url:
      "https://download.geofabrik.de/europe/germany/sachsen-latest.osm.pbf.md5",
  },
  {
    id: "sachsen-anhalt",
    name: "Sachsen-Anhalt",
    role: "primary",
    filename: "sachsen-anhalt-latest.osm.pbf",
    url: "https://download.geofabrik.de/europe/germany/sachsen-anhalt-latest.osm.pbf",
    md5Url:
      "https://download.geofabrik.de/europe/germany/sachsen-anhalt-latest.osm.pbf.md5",
  },
  {
    id: "thueringen",
    name: "Freistaat Thüringen",
    role: "primary",
    filename: "thueringen-latest.osm.pbf",
    url: "https://download.geofabrik.de/europe/germany/thueringen-latest.osm.pbf",
    md5Url:
      "https://download.geofabrik.de/europe/germany/thueringen-latest.osm.pbf.md5",
  },
] as const;

export const GEOFABRIK_EXTRACT_BY_ID: Readonly<
  Record<string, GeofabrikExtractConfig>
> = GEOFABRIK_EXTRACTS.reduce(
  (acc, extract) => ({
    ...acc,
    [extract.id]: extract,
  }),
  {} as Record<string, GeofabrikExtractConfig>,
);

/**
 * Primary Geofabrik extract ID containing each federal state's administrative
 * boundaries (used by `discover-regions.ts` and CI workflows).
 */
export const PRIMARY_EXTRACT_ID_BY_STATE: Readonly<Record<StateId, string>> = {
  ni: "niedersachsen",
  sh: "schleswig-holstein",
  hh: "hamburg",
  hb: "niedersachsen",
  nw: "nordrhein-westfalen",
  he: "hessen",
  rp: "rheinland-pfalz",
  bw: "baden-wuerttemberg",
  by: "bayern",
  sl: "saarland",
  be: "berlin",
  bb: "brandenburg",
  mv: "mecklenburg-vorpommern",
  sn: "sachsen",
  st: "sachsen-anhalt",
  th: "thueringen",
} as const;

/**
 * Per-state Geofabrik extract dependencies (primary + domestic neighbors for
 * cross-border 200 m buffers) and clip bounding boxes `[minLon, minLat, maxLon, maxLat]`.
 *
 * When building only a subset of states (e.g., Northern Germany), `build-data.ts`
 * and CI intersect `extractIds` with the active/available extracts so inactive
 * neighboring states do not need to be downloaded prematurely.
 */
export interface StateBuildExtractConfig {
  readonly primaryExtractId: string;
  readonly neighborExtractIds: readonly string[];
  readonly clipBbox: readonly [number, number, number, number];
}

export const STATE_BUILD_EXTRACT_CONFIG: Readonly<
  Record<StateId, StateBuildExtractConfig>
> = {
  hh: {
    primaryExtractId: "hamburg",
    neighborExtractIds: ["niedersachsen", "schleswig-holstein"],
    clipBbox: [8.0, 53.32, 10.42, 54.08],
  },
  hb: {
    primaryExtractId: "niedersachsen",
    neighborExtractIds: [],
    clipBbox: [8.38, 52.95, 9.1, 53.68],
  },
  sh: {
    primaryExtractId: "schleswig-holstein",
    neighborExtractIds: ["hamburg", "niedersachsen", "mecklenburg-vorpommern"],
    clipBbox: [7.72, 53.3, 11.45, 55.15],
  },
  ni: {
    primaryExtractId: "niedersachsen",
    neighborExtractIds: [
      "hamburg",
      "schleswig-holstein",
      "mecklenburg-vorpommern",
      "brandenburg",
      "sachsen-anhalt",
      "thueringen",
      "hessen",
      "nordrhein-westfalen",
    ],
    clipBbox: [6.45, 51.15, 11.75, 54.1],
  },
  nw: {
    primaryExtractId: "nordrhein-westfalen",
    neighborExtractIds: ["niedersachsen", "hessen", "rheinland-pfalz"],
    clipBbox: [5.8, 50.25, 9.55, 52.6],
  },
  he: {
    primaryExtractId: "hessen",
    neighborExtractIds: [
      "nordrhein-westfalen",
      "niedersachsen",
      "thueringen",
      "bayern",
      "baden-wuerttemberg",
      "rheinland-pfalz",
    ],
    clipBbox: [7.7, 49.32, 10.32, 51.72],
  },
  rp: {
    primaryExtractId: "rheinland-pfalz",
    neighborExtractIds: [
      "nordrhein-westfalen",
      "hessen",
      "baden-wuerttemberg",
      "saarland",
    ],
    clipBbox: [6.02, 48.88, 8.62, 51.02],
  },
  bw: {
    primaryExtractId: "baden-wuerttemberg",
    neighborExtractIds: ["rheinland-pfalz", "hessen", "bayern"],
    clipBbox: [7.42, 47.44, 10.6, 49.88],
  },
  by: {
    primaryExtractId: "bayern",
    neighborExtractIds: [
      "baden-wuerttemberg",
      "hessen",
      "thueringen",
      "sachsen",
    ],
    clipBbox: [8.88, 47.18, 13.94, 50.66],
  },
  sl: {
    primaryExtractId: "saarland",
    neighborExtractIds: ["rheinland-pfalz"],
    clipBbox: [6.28, 49.05, 7.5, 49.72],
  },
  be: {
    primaryExtractId: "berlin",
    neighborExtractIds: ["brandenburg"],
    clipBbox: [13.0, 52.28, 13.84, 52.74],
  },
  bb: {
    primaryExtractId: "brandenburg",
    neighborExtractIds: [
      "berlin",
      "mecklenburg-vorpommern",
      "niedersachsen",
      "sachsen-anhalt",
      "sachsen",
    ],
    clipBbox: [11.18, 51.3, 14.84, 53.62],
  },
  mv: {
    primaryExtractId: "mecklenburg-vorpommern",
    neighborExtractIds: ["schleswig-holstein", "niedersachsen", "brandenburg"],
    clipBbox: [10.5, 53.05, 14.55, 55.02],
  },
  sn: {
    primaryExtractId: "sachsen",
    neighborExtractIds: ["brandenburg", "sachsen-anhalt", "thueringen", "bayern"],
    clipBbox: [11.78, 50.1, 15.14, 51.78],
  },
  st: {
    primaryExtractId: "sachsen-anhalt",
    neighborExtractIds: [
      "niedersachsen",
      "brandenburg",
      "sachsen",
      "thueringen",
    ],
    clipBbox: [10.48, 50.86, 13.28, 53.12],
  },
  th: {
    primaryExtractId: "thueringen",
    neighborExtractIds: [
      "niedersachsen",
      "sachsen-anhalt",
      "sachsen",
      "bayern",
      "hessen",
    ],
    clipBbox: [9.82, 50.15, 12.72, 51.72],
  },
} as const;

/**
 * Resolves the Geofabrik extract IDs needed to build `stateId` given the set of
 * currently active states. Always includes `primaryExtractId` and any neighboring
 * extract that belongs to another active state (so cross-border 200 m buffers
 * remain seamless without forcing downloads of inactive states).
 */
export function resolveExtractIdsForState(
  stateId: StateId,
  activeStates: readonly StateId[],
): readonly string[] {
  const cfg = STATE_BUILD_EXTRACT_CONFIG[stateId];
  const activePrimaryExtractIds = new Set(
    activeStates.map((sid) => PRIMARY_EXTRACT_ID_BY_STATE[sid]),
  );
  const result: string[] = [cfg.primaryExtractId];
  for (const neighborId of cfg.neighborExtractIds) {
    if (
      activePrimaryExtractIds.has(neighborId) &&
      !result.includes(neighborId)
    ) {
      result.push(neighborId);
    }
  }
  return result;
}
