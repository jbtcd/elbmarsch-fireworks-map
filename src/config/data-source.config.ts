/**
 * Central configuration for Geofabrik `.osm.pbf` extracts and study-area bounds
 * used by the local/CI `osmium-tool` geodata pipeline (`scripts/build-data.ts`).
 *
 * All URLs below were verified via HTTP HEAD/GET against `download.geofabrik.de`.
 * Note: Geofabrik bundles Bremen inside `niedersachsen-latest.osm.pbf`
 * ("Niedersachsen (mit Bremen)"), so no separate Bremen extract is required.
 */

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
 * Safety bounding box `[minLon, minLat, maxLon, maxLat]` covering all 4 federal
 * states (Niedersachsen, Schleswig-Holstein, Hamburg, Bremen) including North
 * Sea & Baltic islands (Borkum, Helgoland, Sylt, Fehmarn, Neuwerk) plus border
 * padding.
 */
export const STUDY_AREA_SAFETY_BBOX: readonly [number, number, number, number] = [
  6.45, 51.15, 11.75, 55.2,
] as const;

/**
 * Geofabrik OSM PBF extracts covering NI, SH, HH, and HB (Geofabrik bundles
 * Bremen inside `niedersachsen-latest.osm.pbf`).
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
] as const;
