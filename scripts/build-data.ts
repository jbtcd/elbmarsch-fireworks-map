/**
 * Pure TypeScript/Bun + `osmium-tool` + `tippecanoe` Hybrid PMTiles geodata
 * pipeline (`scripts/build-data.ts`).
 *
 * Architecture:
 *   1. Verifies both `osmium-tool` and `tippecanoe` upfront.
 *   2. Downloads/verifies Geofabrik `.osm.pbf` extracts (or reuses cache with `--offline`).
 *   3. Extracts lightweight administrative boundaries (`r/boundary=administrative`)
 *      and verifies district completeness + `STUDY_AREA_SAFETY_BBOX`.
 *   4. Slices Stage-1 filtered OSM objects per district via C++ `osmium extract`,
 *      indexes each district locally with `GridSpatialIndex`, skips redundant unions
 *      for `bufferMeters === 0` categories (`nature_reserve`), uses connected-component
 *      grouping (`groupIntersectingComponents`) for buffered categories, and streams
 *      minimal `{ regionId, categoryId }` GeoJSONSeq features directly to
 *      `.cache/build-shards/<state>/` (never accumulating all polygons in RAM).
 *   5. Merges state shards (`--merge-only` supported for parallel CI matrix jobs)
 *      via `tippecanoe` into:
 *        - `public/data/zones.pmtiles` (layer `zones`, z8–z14, overzoomed to z18)
 *        - `public/data/admin.pmtiles` (6 layers: `regions`, `region_borders`,
 *          `district_borders`, `state_borders`, `boundary`, `mask`)
 *        - `public/data/regions-index.json` (compact search & focus index)
 *        - `public/data/meta.json` (stats, runtime, artifact byte sizes)
 */

import { createReadStream, createWriteStream } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import {
  area,
  bbox,
  booleanIntersects,
  booleanPointInPolygon,
  buffer,
  cleanCoords,
  difference,
  featureCollection,
  intersect,
  mask,
  point,
  pointOnFeature,
  polygon,
  simplify,
  truncate,
  union,
} from "@turf/turf";
import type {
  BBox,
  Feature,
  FeatureCollection,
  GeoJsonProperties,
  Geometry,
  MultiPolygon,
  Position,
} from "geojson";
import {
  DATA_SOURCE_ID,
  DEFAULT_BUILD_SHARDS_DIR_RELATIVE,
  DEFAULT_GEOFABRIK_CACHE_DIR_RELATIVE,
  GEOFABRIK_EXTRACTS,
  resolveExtractIdsForState,
  STATE_BUILD_EXTRACT_CONFIG,
  STUDY_AREA_SAFETY_BBOX,
} from "../src/config/data-source.config";
import { MAP_CONFIG } from "../src/config/map.config";
import {
  DEFAULT_ZONE_CATEGORIES,
  type DistrictConfig,
  type DistrictId,
  DISTRICTS,
  formatBufferDistance,
  formatCoverageSummary,
  getEffectiveZoneRule,
  getMaxBufferMeters,
  getStateById,
  isStateId,
  type RegionId,
  type RegionRuleConfig,
  REGIONS,
  STATE_IDS,
  type StateId,
  type ZoneCategoryConfig,
  type ZoneCategoryId,
} from "../src/config/rules.config";
import type {
  BBoxTuple,
  BoundaryGeometry,
  CategoryMetaStats,
  DistrictMetaEntry,
  GeodataArtifactsMeta,
  GeodataExtractMeta,
  GeodataMeta,
  ManualZonesMetaSummary,
  RegionCategoryRuleMeta,
  RegionFeature,
  RegionFeatureProperties,
  RegionMetaEntry,
  RegionsIndex,
  RegionsIndexDistrictEntry,
  RegionsIndexEntry,
  RegionsIndexStateEntry,
  ZoneFeature,
  ZoneFeatureProperties,
} from "../src/types/zones";
import {
  ensureGeofabrikExtracts,
  type ResolvedGeofabrikExtract,
  runOsmiumCommand,
  verifyOsmiumInstalled,
} from "./lib/geofabrik";
import {
  compileOsmSelector,
  deriveOsmiumTagsFilterArgs,
  type OsmGeoJsonSeqFeature,
  type OsmTagPredicate,
  parseGeoJsonSeqLine,
} from "./lib/osm-selector";
import {
  bboxesOverlap2D,
  type BorderExtractionRegionInput,
  createRegionClipAccelerator,
  extractAdminBorderLines,
  GridSpatialIndex,
  groupIntersectingComponents,
} from "./lib/spatial-utils";
import {
  buildAdminPmTiles,
  buildZonesPmTiles,
  inspectPmTilesArchive,
  verifyTippecanoeInstalled,
} from "./lib/tippecanoe";
import {
  type LoadedManualFeature,
  loadManualZonesDirectory,
} from "./manual-zones-loader";

const COORDINATE_PRECISION = 5;
const ZONE_SIMPLIFY_TOLERANCE_DEG = 0.000035;
const BOUNDARY_SIMPLIFY_TOLERANCE_DEG = 0.00003;
const BUFFER_STEPS = 16;
const UNION_BATCH_SIZE = 40;
const BBOX_PREFILTER_MARGIN_METERS = 60;
const DISTRICT_CLIP_EXTRA_METERS = 300;
const ADMIN_BOUNDARY_FILTER_EXPRESSION = "r/boundary=administrative";

/**
 * Computes dynamic PMTiles size guardrails that stay tight for the initial
 * 4-state Northern Germany footprint (80 MB soft / 150 MB hard) while scaling
 * smoothly up to full 16-state Germany (~550 MB soft / 900 MB hard).
 * Override explicitly via `ZONES_PMTILES_MAX_MB` if needed.
 */
function getZonesPmTilesSizeGuardrails(stateCount: number): {
  readonly softWarnBytes: number;
  readonly hardLimitBytes: number;
} {
  const envHardMb = Number(process.env.ZONES_PMTILES_MAX_MB ?? "");
  const defaultHardMb =
    stateCount <= 4
      ? 150
      : Math.min(900, Math.round(150 + (stateCount - 4) * 62.5));
  const hardMb =
    Number.isFinite(envHardMb) && envHardMb > 0 ? envHardMb : defaultHardMb;
  const softMb = stateCount <= 4 ? 80 : Math.round(hardMb * 0.65);
  return {
    softWarnBytes: softMb * 1024 * 1024,
    hardLimitBytes: hardMb * 1024 * 1024,
  };
}

const PROJECT_ROOT = process.cwd();
const MANUAL_ZONES_DIR = path.join(PROJECT_ROOT, "data", "manual-zones");
const OUTPUT_DIR = path.join(PROJECT_ROOT, "public", "data");
const ZONES_LEGACY_DIR = path.join(OUTPUT_DIR, "zones");
const BUILD_SHARDS_DIR = path.join(
  PROJECT_ROOT,
  DEFAULT_BUILD_SHARDS_DIR_RELATIVE,
);

const CLI_ARGS = process.argv.slice(2);
const CLI_OFFLINE =
  CLI_ARGS.includes("--offline") || CLI_ARGS.includes("--no-download");
const CLI_FORCE_DOWNLOAD = CLI_ARGS.includes("--force-download");
const CLI_MERGE_ONLY = CLI_ARGS.includes("--merge-only");
const CLI_NO_MERGE = CLI_ARGS.includes("--no-merge");
const CLI_CLEAN_LEGACY = CLI_ARGS.includes("--clean-legacy");
const CLI_CLEANUP_PBF = CLI_ARGS.includes("--cleanup-pbf");
const CLI_DISTRICT_WORKER = CLI_ARGS.includes("--district-worker");
const KEEP_TEMP_DIR =
  CLI_ARGS.includes("--keep-temp") ||
  process.env.GEOFABRIK_KEEP_TEMP === "1" ||
  process.env.GEOFABRIK_KEEP_TEMP === "true";
const GEOFABRIK_CACHE_DIR = process.env.GEOFABRIK_CACHE_DIR?.trim()
  ? path.resolve(process.env.GEOFABRIK_CACHE_DIR.trim())
  : path.join(PROJECT_ROOT, DEFAULT_GEOFABRIK_CACHE_DIR_RELATIVE);

const DISTRICT_WORKER_CONCURRENCY = Math.min(
  4,
  Math.max(1, os.cpus().length - 1),
);

/**
 * Automated INSIDE coverage verification probes across all 16 German states.
 * Every point belonging to an active merged state MUST lie inside `boundary`
 * and outside `mask` (catching enclaves, islands, and missing districts).
 */
const INSIDE_COVERAGE_PROBES: readonly {
  readonly stateId: StateId;
  readonly name: string;
  readonly coordinates: readonly [number, number];
}[] = [
  // Hamburg (HH)
  { stateId: "hh", name: "Hamburg-Mitte", coordinates: [9.9937, 53.5511] },
  { stateId: "hh", name: "Neuwerk", coordinates: [8.4992, 53.9219] },
  { stateId: "hh", name: "Altona", coordinates: [9.9355, 53.5503] },
  { stateId: "hh", name: "Harburg", coordinates: [9.9822, 53.4606] },
  // Bremen (HB)
  { stateId: "hb", name: "Bremen", coordinates: [8.8017, 53.0793] },
  { stateId: "hb", name: "Bremerhaven", coordinates: [8.5809, 53.5396] },
  // Schleswig-Holstein (SH)
  { stateId: "sh", name: "Kiel", coordinates: [10.1228, 54.3233] },
  { stateId: "sh", name: "Lübeck", coordinates: [10.6866, 53.8655] },
  { stateId: "sh", name: "Flensburg", coordinates: [9.4469, 54.7937] },
  { stateId: "sh", name: "Neumünster", coordinates: [9.9839, 54.0714] },
  { stateId: "sh", name: "Sylt", coordinates: [8.3081, 54.9079] },
  { stateId: "sh", name: "Föhr", coordinates: [8.5675, 54.6914] },
  { stateId: "sh", name: "Amrum", coordinates: [8.3526, 54.6512] },
  { stateId: "sh", name: "Fehmarn", coordinates: [11.1965, 54.4378] },
  { stateId: "sh", name: "Helgoland", coordinates: [7.8878, 54.1816] },
  // Niedersachsen (NI)
  { stateId: "ni", name: "Hannover", coordinates: [9.732, 52.3759] },
  { stateId: "ni", name: "Braunschweig", coordinates: [10.5268, 52.2689] },
  { stateId: "ni", name: "Oldenburg", coordinates: [8.2146, 53.1435] },
  { stateId: "ni", name: "Osnabrück", coordinates: [8.0472, 52.2799] },
  { stateId: "ni", name: "Göttingen", coordinates: [9.9355, 51.5328] },
  { stateId: "ni", name: "Emden", coordinates: [7.206, 53.3675] },
  { stateId: "ni", name: "Borkum", coordinates: [6.6745, 53.5889] },
  { stateId: "ni", name: "Norderney", coordinates: [7.147, 53.7073] },
  { stateId: "ni", name: "Lüneburg", coordinates: [10.4089, 53.2464] },
  { stateId: "ni", name: "Winsen (Luhe)", coordinates: [10.209, 53.3525] },
  { stateId: "ni", name: "Soltau", coordinates: [9.8449, 53.0038] },
  { stateId: "ni", name: "Rotenburg (Wümme)", coordinates: [9.371, 53.122] },
  { stateId: "ni", name: "Tespe", coordinates: [10.4227, 53.3951] },
  // Berlin (BE)
  { stateId: "be", name: "Berlin-Mitte", coordinates: [13.405, 52.52] },
  { stateId: "be", name: "Berlin-Spandau", coordinates: [13.2003, 52.5351] },
  // Brandenburg (BB)
  { stateId: "bb", name: "Potsdam", coordinates: [13.0645, 52.3906] },
  { stateId: "bb", name: "Cottbus", coordinates: [14.3329, 51.7563] },
  // Mecklenburg-Vorpommern (MV)
  { stateId: "mv", name: "Schwerin", coordinates: [11.4012, 53.6355] },
  { stateId: "mv", name: "Rostock", coordinates: [12.0991, 54.0924] },
  { stateId: "mv", name: "Bergen auf Rügen", coordinates: [13.4316, 54.4167] },
  // Sachsen-Anhalt (ST)
  { stateId: "st", name: "Magdeburg", coordinates: [11.6276, 52.1205] },
  { stateId: "st", name: "Halle (Saale)", coordinates: [11.9688, 51.4828] },
  // Sachsen (SN)
  { stateId: "sn", name: "Dresden", coordinates: [13.7373, 51.0504] },
  { stateId: "sn", name: "Leipzig", coordinates: [12.3731, 51.3397] },
  // Thüringen (TH)
  { stateId: "th", name: "Erfurt", coordinates: [11.0299, 50.9848] },
  { stateId: "th", name: "Jena", coordinates: [11.5892, 50.9271] },
  // Nordrhein-Westfalen (NW)
  { stateId: "nw", name: "Düsseldorf", coordinates: [6.7735, 51.2277] },
  { stateId: "nw", name: "Köln", coordinates: [6.9603, 50.9375] },
  { stateId: "nw", name: "Münster", coordinates: [7.6261, 51.9607] },
  // Hessen (HE)
  { stateId: "he", name: "Frankfurt am Main", coordinates: [8.6821, 50.1109] },
  { stateId: "he", name: "Kassel", coordinates: [9.4797, 51.3127] },
  // Rheinland-Pfalz (RP)
  { stateId: "rp", name: "Mainz", coordinates: [8.2473, 49.9929] },
  { stateId: "rp", name: "Trier", coordinates: [6.6371, 49.7499] },
  // Saarland (SL)
  { stateId: "sl", name: "Saarbrücken", coordinates: [6.9969, 49.2402] },
  // Baden-Württemberg (BW)
  { stateId: "bw", name: "Stuttgart", coordinates: [9.1829, 48.7758] },
  { stateId: "bw", name: "Freiburg im Breisgau", coordinates: [7.8421, 47.999] },
  // Bayern (BY)
  { stateId: "by", name: "München", coordinates: [11.582, 48.1351] },
  { stateId: "by", name: "Nürnberg", coordinates: [11.0767, 49.4521] },
] as const;

/**
 * Automated OUTSIDE coverage verification probes beyond the active perimeter.
 * International points are always outside Germany; domestic border cities are
 * checked as outside only while their respective federal state is not active.
 */
const OUTSIDE_COVERAGE_PROBES: readonly {
  readonly name: string;
  readonly coordinates: readonly [number, number];
  readonly excludedWhenStateActive?: StateId;
}[] = [
  { name: "Padborg (Dänemark)", coordinates: [9.3583, 54.826] },
  { name: "Groningen (Niederlande)", coordinates: [6.5665, 53.2194] },
  { name: "Szczecin (Polen)", coordinates: [14.5528, 53.4285] },
  { name: "Liberec (Tschechien)", coordinates: [15.0543, 50.7663] },
  { name: "Salzburg (Österreich)", coordinates: [13.055, 47.8095] },
  { name: "Basel (Schweiz)", coordinates: [7.5886, 47.5596] },
  { name: "Strasbourg (Frankreich)", coordinates: [7.7521, 48.5734] },
  { name: "Luxembourg (Luxemburg)", coordinates: [6.1319, 49.6116] },
  { name: "Liège (Belgien)", coordinates: [5.5797, 50.6326] },
  {
    name: "Schwerin (Mecklenburg-Vorpommern)",
    coordinates: [11.4012, 53.6355],
    excludedWhenStateActive: "mv",
  },
  {
    name: "Magdeburg (Sachsen-Anhalt)",
    coordinates: [11.6276, 52.1205],
    excludedWhenStateActive: "st",
  },
  {
    name: "Kassel (Hessen)",
    coordinates: [9.4797, 51.3127],
    excludedWhenStateActive: "he",
  },
  {
    name: "Münster (NRW)",
    coordinates: [7.6261, 51.9607],
    excludedWhenStateActive: "nw",
  },
] as const;

interface UnionDiagnostics {
  repairedCount: number;
  skippedCount: number;
}

interface ChemicalMatchRecord {
  readonly osmId: string;
  readonly name: string;
  readonly regionId: RegionId;
  readonly regionName: string;
  readonly district: string;
  readonly tagsSummary: string;
}

interface IndexedOsmZoneFeature {
  readonly osmKey: string;
  readonly feature: Feature<Geometry, GeoJsonProperties>;
  readonly featureBbox: BBox;
  readonly matchedSelectors: ReadonlySet<string>;
}

interface AdminBoundaryCandidate {
  readonly osmKey: string;
  readonly osmType: "node" | "way" | "relation" | null;
  readonly osmId: number | null;
  readonly adminLevel: string;
  readonly name: string | null;
  readonly ars: string | null;
  readonly feature: Feature<BoundaryGeometry, GeoJsonProperties>;
  readonly featureBbox: BBox;
}

interface AdminBoundaryDataset {
  readonly adminLevel4: readonly AdminBoundaryCandidate[];
  readonly adminLevel6: readonly AdminBoundaryCandidate[];
  readonly adminLevel7: readonly AdminBoundaryCandidate[];
  readonly adminLevel8: readonly AdminBoundaryCandidate[];
  readonly adminLevel9: readonly AdminBoundaryCandidate[];
}

interface ResolvedRegionBoundary {
  readonly region: RegionRuleConfig;
  readonly feature: RegionFeature;
  readonly bbox: BBoxTuple;
  readonly osmRelationId: string | null;
  readonly memberMunicipalities: readonly string[];
}

interface ManualFeatureWithBbox {
  readonly entry: LoadedManualFeature;
  readonly featureBbox: BBox;
}

interface StateCompletenessSummary {
  readonly districtCount: number;
  readonly regionCount: number;
  readonly coveredLandKm2: number;
  readonly districtLandKm2: number;
  readonly landCoveragePct: number;
  readonly stateAdmin4Km2: number | null;
  readonly coastalWaterDeltaKm2: number | null;
}

interface StateShardMeta {
  readonly stateId: StateId;
  readonly buildDurationSec: number;
  readonly completeness: StateCompletenessSummary;
  readonly extracts: readonly GeodataExtractMeta[];
  readonly regions: readonly RegionMetaEntry[];
  readonly seenOsmCountByCategory: Readonly<Record<ZoneCategoryId, number>>;
  readonly clippedPartsByCategory: Readonly<Record<ZoneCategoryId, number>>;
  readonly manualZones: ManualZonesMetaSummary;
  readonly chemicalMatches: readonly ChemicalMatchRecord[];
  readonly zoneFeatureCount: number;
  readonly zonesSeqBytes: number;
  readonly peakTempBytes: number;
}

interface DistrictWorkerOutput {
  readonly districtId: DistrictId;
  readonly uniqueOsmCount: number;
  readonly districtParts: number;
  readonly emittedFeatureCount: number;
  readonly regionMetaEntries: readonly RegionMetaEntry[];
  readonly seenOsmIdsByCategory: Readonly<Record<ZoneCategoryId, readonly string[]>>;
  readonly clippedPartsByCategory: Readonly<Record<ZoneCategoryId, number>>;
  readonly chemicalMatches: readonly ChemicalMatchRecord[];
  readonly peakRssBytes: number;
  readonly durationSec: number;
}

const totalGeometryDiagnostics: UnionDiagnostics = {
  repairedCount: 0,
  skippedCount: 0,
};

let peakRssBytes = process.memoryUsage().rss;

function samplePeakRss(): void {
  const current = process.memoryUsage().rss;
  if (current > peakRssBytes) {
    peakRssBytes = current;
  }
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function parseTargetStates(argv: readonly string[]): readonly StateId[] {
  const activeStates = Array.from(new Set(REGIONS.map((r) => r.stateId)));
  const stateFlags = argv.filter((a) => a.startsWith("--state="));
  if (stateFlags.length === 0 || argv.includes("--all")) {
    return activeStates;
  }

  const requested: StateId[] = [];
  for (const flag of stateFlags) {
    const raw = flag.slice("--state=".length);
    for (const part of raw.split(",")) {
      const normalized = part.trim().toLowerCase();
      if (!normalized) continue;
      if (!isStateId(normalized)) {
        throw new Error(
          `Unknown --state value "${normalized}". Valid states: ${STATE_IDS.join(", ")}`,
        );
      }
      if (!activeStates.includes(normalized)) {
        throw new Error(
          `State "${normalized}" has no active regions in REGIONS (active states: ${activeStates.join(", ")}).`,
        );
      }
      if (!requested.includes(normalized)) {
        requested.push(normalized);
      }
    }
  }
  return requested.length > 0 ? requested : activeStates;
}

async function measureDirectoryBytes(dirPath: string): Promise<number> {
  try {
    const entries = await readdir(dirPath, { withFileTypes: true });
    let total = 0;
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isFile()) {
        const info = await stat(fullPath);
        total += info.size;
      } else if (entry.isDirectory()) {
        total += await measureDirectoryBytes(fullPath);
      }
    }
    return total;
  } catch {
    return 0;
  }
}

function logEffectiveRulesSummary(
  osmiumVersion: string,
  tippecanoeVersion: string,
  targetStates: readonly StateId[],
): void {
  const overriddenRegions = REGIONS.filter(
    (r) => r.zoneOverrides && Object.keys(r.zoneOverrides).length > 0,
  );
  console.log(
    `\nGeodata pipeline: Geofabrik .osm.pbf + ${osmiumVersion} + ${tippecanoeVersion} (Hybrid PMTiles)`,
  );
  console.log(
    `Coverage: ${formatCoverageSummary()} | Target state(s): ${targetStates.join(", ")}`,
  );
  console.log("Default Zone Categories:");
  for (const cat of DEFAULT_ZONE_CATEGORIES) {
    console.log(
      `  - ${cat.id.padEnd(22)} : ${formatBufferDistance(cat.bufferMeters, "0 m (area)").padEnd(12)} (${cat.osmQueries.length} selector(s))`,
    );
  }
  if (overriddenRegions.length === 0) {
    console.log(
      `Per-region overrides: none (all ${REGIONS.length} administrative units inherit DEFAULT_ZONE_CATEGORIES).`,
    );
  } else {
    console.log(
      `Per-region overrides active in ${overriddenRegions.length} region(s): ${overriddenRegions.map((r) => r.id).join(", ")}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Polygon Geometry Validation, Simplification, Unioning & Multi-Island Masking
// ---------------------------------------------------------------------------

function isPolygonalFeature<P extends GeoJsonProperties>(
  feature: Feature<Geometry, P>,
): feature is Feature<BoundaryGeometry, P> {
  return (
    feature.geometry !== null &&
    (feature.geometry.type === "Polygon" ||
      feature.geometry.type === "MultiPolygon")
  );
}

function hasValidLinearRings(rings: readonly (readonly Position[])[]): boolean {
  if (rings.length === 0) {
    return false;
  }
  return rings.every(
    (ring) =>
      Array.isArray(ring) &&
      ring.length >= 4 &&
      ring.every(
        (pos) =>
          Array.isArray(pos) &&
          pos.length >= 2 &&
          Number.isFinite(pos[0]) &&
          Number.isFinite(pos[1]),
      ),
  );
}

function hasValidPolygonCoordinates(geom: BoundaryGeometry): boolean {
  if (geom.type === "Polygon") {
    return hasValidLinearRings(geom.coordinates);
  }
  return (
    geom.coordinates.length > 0 &&
    geom.coordinates.every((polyRings) => hasValidLinearRings(polyRings))
  );
}

function sanitizePolygon<P extends GeoJsonProperties>(
  poly: Feature<BoundaryGeometry, P>,
  diagnostics?: UnionDiagnostics,
  roundToOutputPrecision = false,
): Feature<BoundaryGeometry, P> | null {
  try {
    const base = roundToOutputPrecision
      ? truncate(poly, {
          precision: COORDINATE_PRECISION,
          mutate: false,
        })
      : poly;
    const cleaned = cleanCoords(base, { mutate: false }) as Feature<
      BoundaryGeometry,
      P
    >;
    if (hasValidPolygonCoordinates(cleaned.geometry)) {
      return cleaned;
    }
  } catch {
    // Fall through to 0m buffer healing
  }

  try {
    const healed = buffer(poly, 0, { units: "meters" });
    if (
      healed &&
      isPolygonalFeature(healed) &&
      hasValidPolygonCoordinates(healed.geometry)
    ) {
      if (diagnostics) {
        diagnostics.repairedCount += 1;
      }
      totalGeometryDiagnostics.repairedCount += 1;
      const finalHealed = roundToOutputPrecision
        ? truncate(healed, {
            precision: COORDINATE_PRECISION,
            mutate: false,
          })
        : healed;
      return {
        type: "Feature",
        properties: poly.properties,
        geometry: finalHealed.geometry,
      };
    }
  } catch {
    // Unable to heal degenerate polygon
  }

  if (diagnostics) {
    diagnostics.skippedCount += 1;
  }
  totalGeometryDiagnostics.skippedCount += 1;
  return null;
}

function simplifyAndSanitizePolygon<P extends GeoJsonProperties>(
  poly: Feature<BoundaryGeometry, P>,
  toleranceDeg: number,
): Feature<BoundaryGeometry, P> {
  try {
    const simplified = simplify(poly, {
      tolerance: toleranceDeg,
      highQuality: true,
      mutate: false,
    }) as Feature<BoundaryGeometry, P>;

    const sanitized = sanitizePolygon(simplified, undefined, true);
    if (sanitized && hasValidPolygonCoordinates(sanitized.geometry)) {
      return sanitized;
    }
  } catch {
    // Fall back to unsimplified sanitized polygon
  }
  return sanitizePolygon(poly, undefined, true) ?? poly;
}

function unionSmallBatch<P extends GeoJsonProperties>(
  batch: readonly Feature<BoundaryGeometry, GeoJsonProperties>[],
  properties: P,
  diagnostics: UnionDiagnostics,
): Feature<BoundaryGeometry, P> | null {
  if (batch.length === 0) {
    return null;
  }
  if (batch.length === 1) {
    return {
      type: "Feature",
      properties,
      geometry: batch[0]!.geometry,
    };
  }

  try {
    const merged = union(featureCollection([...batch]), { properties });
    return merged ? sanitizePolygon(merged, diagnostics) : null;
  } catch {
    let accumulator: Feature<BoundaryGeometry, GeoJsonProperties> | null = null;

    for (const candidate of batch) {
      const healedCandidate = buffer(candidate, 0, { units: "meters" });
      if (!healedCandidate || !isPolygonalFeature(healedCandidate)) {
        diagnostics.skippedCount += 1;
        totalGeometryDiagnostics.skippedCount += 1;
        continue;
      }
      diagnostics.repairedCount += 1;
      totalGeometryDiagnostics.repairedCount += 1;

      if (!accumulator) {
        accumulator = healedCandidate;
        continue;
      }

      try {
        const pairMerged: Feature<BoundaryGeometry, GeoJsonProperties> | null =
          union(featureCollection([accumulator, healedCandidate]));
        if (pairMerged) {
          accumulator = pairMerged;
        }
      } catch {
        diagnostics.skippedCount += 1;
        totalGeometryDiagnostics.skippedCount += 1;
      }
    }

    if (!accumulator) {
      return null;
    }

    return sanitizePolygon(
      {
        type: "Feature",
        properties,
        geometry: accumulator.geometry,
      },
      diagnostics,
    );
  }
}

function chunkedUnionPolygons<P extends GeoJsonProperties>(
  polygons: readonly Feature<BoundaryGeometry, GeoJsonProperties>[],
  properties: P,
  label: string,
): Feature<BoundaryGeometry, P> | null {
  const diagnostics: UnionDiagnostics = { repairedCount: 0, skippedCount: 0 };

  let currentLevel: Feature<BoundaryGeometry, GeoJsonProperties>[] = [];
  for (const poly of polygons) {
    const cleaned = sanitizePolygon(poly, diagnostics);
    if (cleaned) {
      currentLevel.push(cleaned);
    }
  }

  if (currentLevel.length === 0) {
    if (diagnostics.skippedCount > 0) {
      console.warn(
        `  [${label}] Skipped ${diagnostics.skippedCount} degenerate polygon(s).`,
      );
    }
    return null;
  }

  while (currentLevel.length > 1) {
    const nextLevel: Feature<BoundaryGeometry, GeoJsonProperties>[] = [];
    for (let i = 0; i < currentLevel.length; i += UNION_BATCH_SIZE) {
      const slice = currentLevel.slice(i, i + UNION_BATCH_SIZE);
      const mergedSlice = unionSmallBatch(slice, properties, diagnostics);
      if (mergedSlice) {
        nextLevel.push(mergedSlice);
      }
    }
    currentLevel = nextLevel;
  }

  const single = currentLevel[0];
  if (!single) {
    return null;
  }

  return {
    type: "Feature",
    properties,
    geometry: single.geometry,
  };
}

function ensureCounterClockwise(ring: readonly Position[]): Position[] {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const p1 = ring[i]!;
    const p2 = ring[i + 1]!;
    sum += ((p2[0] ?? 0) - (p1[0] ?? 0)) * ((p2[1] ?? 0) + (p1[1] ?? 0));
  }
  return sum > 0 ? [...ring].reverse() : [...ring];
}

function ensureClockwise(ring: readonly Position[]): Position[] {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const p1 = ring[i]!;
    const p2 = ring[i + 1]!;
    sum += ((p2[0] ?? 0) - (p1[0] ?? 0)) * ((p2[1] ?? 0) + (p1[1] ?? 0));
  }
  return sum < 0 ? [...ring].reverse() : [...ring];
}

const MASK_BACKDROP_PAD_DEG = 2.0;

function buildMultiIslandMask(
  mergedBoundary: Feature<BoundaryGeometry, GeoJsonProperties>,
): Feature<MultiPolygon, GeoJsonProperties> {
  const rawPolygons =
    mergedBoundary.geometry.type === "Polygon"
      ? [mergedBoundary.geometry.coordinates]
      : mergedBoundary.geometry.coordinates;

  const outerRings = rawPolygons.map((rings) => rings[0]!);
  const interiorHoleRings = rawPolygons.flatMap((rings) => rings.slice(1));

  const holePolys = interiorHoleRings.map((ring) =>
    polygon([ensureCounterClockwise(ring)]),
  );

  const topLevelOuters: Position[][] = [];
  const enclaveCutoutsByHole: Position[][][] = interiorHoleRings.map(() => []);

  for (const outer of outerRings) {
    const outerPoly = polygon([ensureCounterClockwise(outer)]);
    const interiorProbe = pointOnFeature(outerPoly);

    let enclosingHoleIndex = -1;
    for (let h = 0; h < holePolys.length; h += 1) {
      if (
        booleanPointInPolygon(interiorProbe, holePolys[h]!, {
          ignoreBoundary: true,
        })
      ) {
        enclosingHoleIndex = h;
        break;
      }
    }

    if (enclosingHoleIndex >= 0) {
      enclaveCutoutsByHole[enclosingHoleIndex]!.push(ensureClockwise(outer));
    } else {
      topLevelOuters.push(ensureCounterClockwise(outer));
    }
  }

  const topLevelBoundary: Feature<MultiPolygon> = {
    type: "Feature",
    properties: {},
    geometry: {
      type: "MultiPolygon",
      coordinates: topLevelOuters.map((ring) => [ring]),
    },
  };

  // Use a generous regional backdrop (±2° ≈ 140–220 km beyond coverage, far wider
  // than MapLibre maxBounds) instead of [-180,-85,180,85] so tippecanoe doesn't
  // generate millions of empty global ocean tiles at zoom 12.
  const [bMinLon, bMinLat, bMaxLon, bMaxLat] = bbox(topLevelBoundary);
  const mMinLon = Math.max(-179.9, bMinLon - MASK_BACKDROP_PAD_DEG);
  const mMinLat = Math.max(-84.9, bMinLat - MASK_BACKDROP_PAD_DEG);
  const mMaxLon = Math.min(179.9, bMaxLon + MASK_BACKDROP_PAD_DEG);
  const mMaxLat = Math.min(84.9, bMaxLat + MASK_BACKDROP_PAD_DEG);
  const regionalBackdrop = polygon([
    [
      [mMinLon, mMinLat],
      [mMaxLon, mMinLat],
      [mMaxLon, mMaxLat],
      [mMinLon, mMaxLat],
      [mMinLon, mMinLat],
    ],
  ]);

  const regionalMaskPolygon = mask(topLevelBoundary, regionalBackdrop);

  const maskMultiCoordinates: Position[][][] = [
    regionalMaskPolygon.geometry.coordinates,
  ];

  for (let h = 0; h < interiorHoleRings.length; h += 1) {
    maskMultiCoordinates.push([
      ensureCounterClockwise(interiorHoleRings[h]!),
      ...enclaveCutoutsByHole[h]!,
    ]);
  }

  const rawMask: Feature<MultiPolygon, GeoJsonProperties> = {
    type: "Feature",
    properties: {},
    geometry: {
      type: "MultiPolygon",
      coordinates: maskMultiCoordinates,
    },
  };

  return truncate(rawMask, {
    precision: COORDINATE_PRECISION,
    mutate: false,
  });
}

function verifyMaskAndBoundaryIntegrity(
  mergedBoundary: Feature<BoundaryGeometry, GeoJsonProperties>,
  maskFeature: Feature<BoundaryGeometry, GeoJsonProperties>,
  regionFeatures: readonly RegionFeature[],
  activeStates: ReadonlySet<StateId>,
): void {
  const polyCount =
    mergedBoundary.geometry.type === "MultiPolygon"
      ? mergedBoundary.geometry.coordinates.length
      : 1;
  const interiorHoleCount =
    mergedBoundary.geometry.type === "MultiPolygon"
      ? mergedBoundary.geometry.coordinates.reduce(
          (acc, rings) => acc + Math.max(0, rings.length - 1),
          0,
        )
      : Math.max(0, mergedBoundary.geometry.coordinates.length - 1);

  console.log(
    `Verifying boundary & mask topology (${polyCount} connected island(s), ${interiorHoleCount} enclosed hole(s))…`,
  );

  for (const feat of regionFeatures) {
    const sampleInside = pointOnFeature(feat);
    if (!booleanPointInPolygon(sampleInside, mergedBoundary)) {
      throw new Error(
        `Integrity failure: interior point of ${feat.properties.name} lies outside boundary!`,
      );
    }
    if (
      booleanPointInPolygon(sampleInside, maskFeature, {
        ignoreBoundary: true,
      })
    ) {
      throw new Error(
        `Integrity failure: interior point of ${feat.properties.name} is covered by mask!`,
      );
    }
  }

  const activeProbes = INSIDE_COVERAGE_PROBES.filter((p) =>
    activeStates.has(p.stateId),
  );
  for (const probe of activeProbes) {
    const pt = point([probe.coordinates[0], probe.coordinates[1]]);
    if (!booleanPointInPolygon(pt, mergedBoundary)) {
      throw new Error(
        `Completeness failure: inside probe "${probe.name}" (${probe.stateId.toUpperCase()}) lies outside boundary!`,
      );
    }
    if (booleanPointInPolygon(pt, maskFeature, { ignoreBoundary: true })) {
      throw new Error(
        `Mask failure: inside probe "${probe.name}" (${probe.stateId.toUpperCase()}) is covered by mask!`,
      );
    }
  }

  const activeOutsideProbes = OUTSIDE_COVERAGE_PROBES.filter(
    (probe) =>
      !probe.excludedWhenStateActive ||
      !activeStates.has(probe.excludedWhenStateActive),
  );

  for (const probe of activeOutsideProbes) {
    const pt = point([probe.coordinates[0], probe.coordinates[1]]);
    if (
      booleanPointInPolygon(pt, mergedBoundary, {
        ignoreBoundary: true,
      })
    ) {
      throw new Error(
        `Mask leak detected: outside probe "${probe.name}" lies inside boundary!`,
      );
    }
    // Check that the outside probe is either inside the regional mask polygon
    // or strictly beyond the mask backdrop (which covers ±2° beyond coverage)
    const [mMinLon, mMinLat, mMaxLon, mMaxLat] = bbox(maskFeature);
    const insideBackdrop =
      probe.coordinates[0] >= mMinLon &&
      probe.coordinates[0] <= mMaxLon &&
      probe.coordinates[1] >= mMinLat &&
      probe.coordinates[1] <= mMaxLat;
    if (insideBackdrop && !booleanPointInPolygon(pt, maskFeature)) {
      throw new Error(
        `Mask hole failure: outside probe "${probe.name}" is NOT covered by mask!`,
      );
    }
  }

  console.log(
    `  -> Verified ${regionFeatures.length} covered regions, ${activeProbes.length} INSIDE probe(s) & ${activeOutsideProbes.length} OUTSIDE probe(s) (100% PASS).`,
  );
}

// ---------------------------------------------------------------------------
// Osmium Export Helpers & Buffered NDJSON / GeoJSONSeq Writer
// ---------------------------------------------------------------------------

function collectAllConfiguredSelectors(
  targetRegions: readonly RegionRuleConfig[],
): readonly string[] {
  const unique = new Set<string>();
  for (const category of DEFAULT_ZONE_CATEGORIES) {
    for (const selector of category.osmQueries) {
      unique.add(selector);
    }
  }
  for (const region of targetRegions) {
    if (!region.zoneOverrides) {
      continue;
    }
    for (const override of Object.values(region.zoneOverrides)) {
      if (!override?.extraOsmQueries) {
        continue;
      }
      for (const selector of override.extraOsmQueries) {
        unique.add(selector);
      }
    }
  }
  return Array.from(unique);
}

async function writeOsmiumExportConfig(configPath: string): Promise<void> {
  await writeFile(
    configPath,
    `${JSON.stringify(
      {
        attributes: {
          type: true,
          id: true,
          version: false,
          changeset: false,
          timestamp: false,
          uid: false,
          user: false,
          way_nodes: false,
        },
        format_options: {},
        linear_tags: false,
        area_tags: true,
        exclude_tags: [],
        include_tags: [],
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
}

async function createNdjsonWriter(filePath: string): Promise<{
  readonly writeLine: (obj: unknown) => Promise<number>;
  readonly close: () => Promise<number>;
}> {
  const stream = createWriteStream(filePath, { encoding: "utf8" });
  let bytesWritten = 0;

  return {
    async writeLine(obj: unknown): Promise<number> {
      const line = `${JSON.stringify(obj)}\n`;
      const lineBytes = Buffer.byteLength(line, "utf8");
      bytesWritten += lineBytes;
      if (!stream.write(line)) {
        await new Promise<void>((resolve, reject) => {
          const onDrain = (): void => {
            stream.off("error", onError);
            resolve();
          };
          const onError = (err: Error): void => {
            stream.off("drain", onDrain);
            reject(err);
          };
          stream.once("drain", onDrain);
          stream.once("error", onError);
        });
      }
      return lineBytes;
    },
    async close(): Promise<number> {
      await new Promise<void>((resolve, reject) => {
        stream.end((err?: Error | null) => {
          if (err) reject(err);
          else resolve();
        });
      });
      return bytesWritten;
    },
  };
}

function shouldReplaceExistingFeature(
  existing: Feature<Geometry, GeoJsonProperties>,
  incoming: Feature<Geometry, GeoJsonProperties>,
): boolean {
  return !isPolygonalFeature(existing) && isPolygonalFeature(incoming);
}

async function extractAdminBoundaryDataset(
  mergedPbfPath: string,
  exportConfigPath: string,
  tempDir: string,
): Promise<AdminBoundaryDataset> {
  const adminPbfPath = path.join(tempDir, "admin-only.osm.pbf");
  const adminSeqPath = path.join(tempDir, "admin-only.geojsonseq");

  await runOsmiumCommand(
    [
      "tags-filter",
      "--no-progress",
      "-O",
      mergedPbfPath,
      ADMIN_BOUNDARY_FILTER_EXPRESSION,
      "-o",
      adminPbfPath,
    ],
    "tags-filter admin boundaries",
  );

  await runOsmiumCommand(
    [
      "export",
      adminPbfPath,
      "-c",
      exportConfigPath,
      "-f",
      "geojsonseq",
      "--attributes=type,id",
      "--no-progress",
      "-O",
      "-o",
      adminSeqPath,
    ],
    "export admin boundaries",
  );

  if (!KEEP_TEMP_DIR) {
    await rm(adminPbfPath, { force: true });
  }

  const level4 = new Map<string, AdminBoundaryCandidate>();
  const level6 = new Map<string, AdminBoundaryCandidate>();
  const level7 = new Map<string, AdminBoundaryCandidate>();
  const level8 = new Map<string, AdminBoundaryCandidate>();
  const level9 = new Map<string, AdminBoundaryCandidate>();

  const rl = readline.createInterface({
    input: createReadStream(adminSeqPath, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const parsed = parseGeoJsonSeqLine(line);
    if (!parsed || !isPolygonalFeature(parsed.feature)) {
      continue;
    }
    const props = parsed.properties;
    if (props.boundary !== "administrative") {
      continue;
    }
    const adminLevel =
      typeof props.admin_level === "string" ? props.admin_level.trim() : "";
    const targetMap =
      adminLevel === "4"
        ? level4
        : adminLevel === "6"
          ? level6
          : adminLevel === "7"
            ? level7
            : adminLevel === "8"
              ? level8
              : adminLevel === "9"
                ? level9
                : null;
    if (!targetMap) {
      continue;
    }

    const osmKey = parsed.osmKey ?? `anon/${targetMap.size + 1}`;
    if (!targetMap.has(osmKey)) {
      targetMap.set(osmKey, {
        osmKey,
        osmType: parsed.osmType,
        osmId: parsed.osmId,
        adminLevel,
        name: typeof props.name === "string" ? props.name : null,
        ars:
          typeof props["de:regionalschluessel"] === "string" &&
          props["de:regionalschluessel"].trim().length > 0
            ? props["de:regionalschluessel"].trim()
            : typeof props["de:amtlicher_gemeindeschluessel"] === "string" &&
                props["de:amtlicher_gemeindeschluessel"].trim().length > 0
              ? props["de:amtlicher_gemeindeschluessel"].trim()
              : null,
        feature: parsed.feature,
        featureBbox: bbox(parsed.feature),
      });
    }
  }

  if (!KEEP_TEMP_DIR) {
    await rm(adminSeqPath, { force: true });
  }

  console.log(
    `  -> Loaded admin boundaries: l4=${level4.size}, l6=${level6.size}, l7=${level7.size}, l8=${level8.size}, l9=${level9.size}`,
  );

  return {
    adminLevel4: Array.from(level4.values()),
    adminLevel6: Array.from(level6.values()),
    adminLevel7: Array.from(level7.values()),
    adminLevel8: Array.from(level8.values()),
    adminLevel9: Array.from(level9.values()),
  };
}

async function streamDistrictZoneIndex(
  districtGeoJsonSeqPath: string,
  compiledSelectors: readonly {
    readonly raw: string;
    readonly predicate: OsmTagPredicate;
  }[],
): Promise<{
  readonly index: GridSpatialIndex<IndexedOsmZoneFeature>;
  readonly uniqueCount: number;
  readonly linesParsed: number;
}> {
  const byKey = new Map<string, IndexedOsmZoneFeature>();
  let linesParsed = 0;
  let syntheticId = 0;

  const rl = readline.createInterface({
    input: createReadStream(districtGeoJsonSeqPath, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const parsed: OsmGeoJsonSeqFeature | null = parseGeoJsonSeqLine(line);
    if (!parsed) {
      continue;
    }
    linesParsed += 1;

    const props = parsed.properties;
    const matchedSelectors = new Set<string>();
    for (let i = 0; i < compiledSelectors.length; i += 1) {
      const sel = compiledSelectors[i]!;
      if (sel.predicate(props)) {
        matchedSelectors.add(sel.raw);
      }
    }

    if (matchedSelectors.size === 0) {
      continue;
    }

    const osmKey = parsed.osmKey ?? `anon/${(syntheticId += 1)}`;
    const existing = byKey.get(osmKey);
    if (!existing) {
      byKey.set(osmKey, {
        osmKey,
        feature: parsed.feature,
        featureBbox: bbox(parsed.feature),
        matchedSelectors,
      });
    } else {
      const merged = new Set<string>(existing.matchedSelectors);
      for (const s of matchedSelectors) {
        merged.add(s);
      }
      const useIncoming = shouldReplaceExistingFeature(
        existing.feature,
        parsed.feature,
      );
      byKey.set(osmKey, {
        osmKey,
        feature: useIncoming ? parsed.feature : existing.feature,
        featureBbox: useIncoming ? bbox(parsed.feature) : existing.featureBbox,
        matchedSelectors: merged,
      });
    }
  }

  const index = new GridSpatialIndex<IndexedOsmZoneFeature>(0.02);
  for (const item of byKey.values()) {
    index.insert(item, item.featureBbox);
  }

  samplePeakRss();

  return {
    index,
    uniqueCount: byKey.size,
    linesParsed,
  };
}

// ---------------------------------------------------------------------------
// Boundary Resolution & District Completeness Audit
// ---------------------------------------------------------------------------

function searchBboxToTurfBbox(
  searchBbox: readonly [number, number, number, number],
): BBox {
  return [searchBbox[1], searchBbox[0], searchBbox[3], searchBbox[2]];
}

function roundBboxTuple(rawBbox: BBox): BBoxTuple {
  const round = (n: number): number =>
    Number(n.toFixed(COORDINATE_PRECISION));
  return [
    round(rawBbox[0]),
    round(rawBbox[1]),
    round(rawBbox[2]),
    round(rawBbox[3]),
  ] as const;
}

function mergeBboxTuples(bboxes: readonly BBoxTuple[]): BBoxTuple {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const b of bboxes) {
    if (b[0] < minLon) minLon = b[0];
    if (b[1] < minLat) minLat = b[1];
    if (b[2] > maxLon) maxLon = b[2];
    if (b[3] > maxLat) maxLat = b[3];
  }
  return roundBboxTuple([minLon, minLat, maxLon, maxLat]);
}

function resolveDistrictBoundaries(
  adminDataset: AdminBoundaryDataset,
  targetDistricts: readonly DistrictConfig[],
  resolvedRegions: readonly ResolvedRegionBoundary[] = [],
): ReadonlyMap<DistrictId, Feature<BoundaryGeometry, GeoJsonProperties>> {
  const resolved = new Map<
    DistrictId,
    Feature<BoundaryGeometry, GeoJsonProperties>
  >();
  const combinedPool = [
    ...adminDataset.adminLevel6,
    ...adminDataset.adminLevel4,
  ];

  for (const district of targetDistricts) {
    const byId =
      district.osmRelationId !== undefined && district.osmRelationId > 0
        ? combinedPool.find(
            (candidate) =>
              candidate.osmType === "relation" &&
              candidate.osmId === district.osmRelationId,
          )
        : undefined;

    const arsPrefix = district.arsPrefix;
    const byArs =
      byId ??
      (arsPrefix !== undefined
        ? adminDataset.adminLevel6.find(
            (candidate) =>
              candidate.ars === arsPrefix ||
              candidate.ars === `${arsPrefix}0000000` ||
              (candidate.ars !== null && candidate.ars.startsWith(arsPrefix)),
          )
        : undefined);

    const match =
      byArs ??
      combinedPool.find((candidate) => candidate.name === district.osmName);

    let districtPoly: Feature<BoundaryGeometry, GeoJsonProperties> | null =
      match ? sanitizePolygon(match.feature) : null;

    if (!districtPoly && resolvedRegions.length > 0) {
      const childPolys = resolvedRegions
        .filter((r) => r.region.districtId === district.id)
        .map((r) => r.feature);
      if (childPolys.length > 0) {
        const synthesized = chunkedUnionPolygons(
          childPolys,
          { districtId: district.id },
          `district-fallback-${district.id}`,
        );
        if (synthesized) {
          districtPoly = sanitizePolygon(synthesized);
          console.warn(
            `  [WARN] Synthesized boundary for district "${district.name}" from ${childPolys.length} resolved region(s) (admin_level=6 relation absent in clipped PBF).`,
          );
        }
      }
    }

    if (!districtPoly) {
      throw new Error(
        `Could not resolve district boundary for "${district.name}" (osmRelationId=${district.osmRelationId}, arsPrefix=${district.arsPrefix}, osmName="${district.osmName}").`,
      );
    }

    resolved.set(district.id, districtPoly);
  }

  return resolved;
}

function verifyStudyAreaSafetyBbox(
  districtBoundaries: ReadonlyMap<
    DistrictId,
    Feature<BoundaryGeometry, GeoJsonProperties>
  >,
  targetDistricts: readonly DistrictConfig[],
  stateClipBbox: readonly [number, number, number, number],
): void {
  const requiredPaddingMeters = Math.max(
    MAP_CONFIG.queryBboxBufferMeters,
    getMaxBufferMeters(),
  );
  const [safeMinLon, safeMinLat, safeMaxLon, safeMaxLat] =
    STUDY_AREA_SAFETY_BBOX;
  const [clipMinLon, clipMinLat, clipMaxLon, clipMaxLat] = stateClipBbox;

  let actualMinLon = Infinity;
  let actualMinLat = Infinity;
  let actualMaxLon = -Infinity;
  let actualMaxLat = -Infinity;

  for (const district of targetDistricts) {
    const poly = districtBoundaries.get(district.id);
    if (!poly) continue;
    const expanded =
      buffer(poly, requiredPaddingMeters + 200, { units: "meters" }) ?? poly;
    const [minLon, minLat, maxLon, maxLat] = bbox(expanded);
    actualMinLon = Math.min(actualMinLon, minLon);
    actualMinLat = Math.min(actualMinLat, minLat);
    actualMaxLon = Math.max(actualMaxLon, maxLon);
    actualMaxLat = Math.max(actualMaxLat, maxLat);
  }

  if (
    actualMinLon < safeMinLon ||
    actualMinLat < safeMinLat ||
    actualMaxLon > safeMaxLon ||
    actualMaxLat > safeMaxLat
  ) {
    throw new Error(
      `STUDY_AREA_SAFETY_BBOX [${STUDY_AREA_SAFETY_BBOX.join(", ")}] is too tight for active districts + ${requiredPaddingMeters}m buffer (required: [${actualMinLon.toFixed(4)}, ${actualMinLat.toFixed(4)}, ${actualMaxLon.toFixed(4)}, ${actualMaxLat.toFixed(4)}]).`,
    );
  }

  if (
    actualMinLon < clipMinLon ||
    actualMinLat < clipMinLat ||
    actualMaxLon > clipMaxLon ||
    actualMaxLat > clipMaxLat
  ) {
    throw new Error(
      `State clipBbox [${stateClipBbox.join(", ")}] is too tight for active districts + ${requiredPaddingMeters}m buffer (required: [${actualMinLon.toFixed(4)}, ${actualMinLat.toFixed(4)}, ${actualMaxLon.toFixed(4)}, ${actualMaxLat.toFixed(4)}]).`,
    );
  }

  console.log(
    `\nVerified dynamic bbox [+${requiredPaddingMeters}m]: ` +
      `[${actualMinLon.toFixed(4)}, ${actualMinLat.toFixed(4)}, ${actualMaxLon.toFixed(4)}, ${actualMaxLat.toFixed(4)}] ` +
      `fits inside state clipBbox & STUDY_AREA_SAFETY_BBOX.`,
  );
}

function resolveRegionBoundaries(
  adminDataset: AdminBoundaryDataset,
  targetRegions: readonly RegionRuleConfig[],
): readonly ResolvedRegionBoundary[] {
  const muniGrid = new GridSpatialIndex<{
    readonly candidate: AdminBoundaryCandidate;
    readonly name: string;
    readonly muniArea: number;
    readonly probe: ReturnType<typeof pointOnFeature>;
  }>(0.1);

  for (const muni of adminDataset.adminLevel8) {
    if (!muni.name) continue;
    const muniArea = area(muni.feature);
    if (muniArea <= 0) continue;
    muniGrid.insert(
      {
        candidate: muni,
        name: muni.name,
        muniArea,
        probe: pointOnFeature(muni.feature),
      },
      muni.featureBbox,
    );
  }

  const rawResolved: {
    readonly region: RegionRuleConfig;
    feature: RegionFeature;
    bbox: BBoxTuple;
    readonly osmRelationId: string | null;
  }[] = [];

  for (const region of targetRegions) {
    const regionSearchTurfBbox = region.searchBbox
      ? searchBboxToTurfBbox(region.searchBbox)
      : null;
    const candidatePool =
      region.osmAdminLevel === "4"
        ? adminDataset.adminLevel4
        : region.osmAdminLevel === "6"
          ? adminDataset.adminLevel6
          : region.osmAdminLevel === "7"
            ? adminDataset.adminLevel7
            : region.osmAdminLevel === "9"
              ? adminDataset.adminLevel9
              : adminDataset.adminLevel8;

    const byRelId =
      region.osmRelationId !== undefined
        ? candidatePool.find(
            (c) =>
              c.osmType === "relation" && c.osmId === region.osmRelationId,
          )
        : undefined;

    const byName =
      byRelId ??
      (regionSearchTurfBbox
        ? candidatePool.find(
            (c) =>
              c.name === region.osmName &&
              bboxesOverlap2D(c.featureBbox, regionSearchTurfBbox),
          )
        : undefined) ??
      candidatePool.find((c) => c.name === region.osmName);

    const baseProps: RegionFeatureProperties = {
      regionId: region.id,
      districtId: region.districtId,
      kind: region.kind,
      name: region.name,
      shortLabel: region.shortLabel,
      district: region.district,
    };

    let boundaryFeature: RegionFeature | null = null;
    let osmRelationId: string | null = null;

    if (byName) {
      osmRelationId = byName.osmKey;
      boundaryFeature = chunkedUnionPolygons(
        [byName.feature],
        baseProps,
        `${region.id}-boundary`,
      );
    }

    if (
      !boundaryFeature &&
      region.osmAdminLevel === "7" &&
      region.fallbackMunicipalities.length > 0
    ) {
      const expectedNames = new Set(region.fallbackMunicipalities);
      const fallbackPolys = adminDataset.adminLevel8
        .filter(
          (c) =>
            c.name !== null &&
            expectedNames.has(c.name) &&
            (!regionSearchTurfBbox ||
              bboxesOverlap2D(c.featureBbox, regionSearchTurfBbox)),
        )
        .map((c) => c.feature);

      boundaryFeature = chunkedUnionPolygons(
        fallbackPolys,
        baseProps,
        `${region.id}-fallback-boundary`,
      );
    }

    if (!boundaryFeature) {
      throw new Error(
        `Could not resolve boundary polygon for ${region.name} (${region.id}, admin_level=${region.osmAdminLevel}).`,
      );
    }

    const regionBbox = bbox(boundaryFeature);
    const roundedBbox = roundBboxTuple(regionBbox);
    rawResolved.push({
      region,
      feature: {
        type: "Feature",
        properties: {
          ...baseProps,
          bbox: roundedBbox,
        },
        geometry: boundaryFeature.geometry,
      },
      bbox: roundedBbox,
      osmRelationId,
    });
  }

  // Clip overlapping standalone `admin_level=8` regions out of `admin_level=7`
  // (`amt` / `samtgemeinde`) polygons so the regional partition is 100% disjoint
  // (e.g., SH cross-Kreis Ämter & Bargteheide enclave inside Amt Bargteheide-Land).
  const standaloneLevel8 = rawResolved.filter(
    (r) => r.region.osmAdminLevel === "8",
  );
  const level7Regions = rawResolved.filter(
    (r) => r.region.osmAdminLevel === "7",
  );
  let clippedOverlapCount = 0;

  for (const l7 of level7Regions) {
    let currentFeature = l7.feature;
    let currentBbox: BBox = [...l7.bbox];

    for (const l8 of standaloneLevel8) {
      if (!bboxesOverlap2D(currentBbox, [...l8.bbox])) {
        continue;
      }
      try {
        const overlap = intersect(
          featureCollection<BoundaryGeometry>([currentFeature, l8.feature]),
        );
        const overlapAreaM2 = overlap ? area(overlap) : 0;
        if (overlapAreaM2 <= 10_000) {
          continue;
        }
        const subtracted = difference(
          featureCollection<BoundaryGeometry>([currentFeature, l8.feature]),
        );
        if (
          subtracted &&
          isPolygonalFeature(subtracted) &&
          hasValidPolygonCoordinates(subtracted.geometry)
        ) {
          const nextBbox = roundBboxTuple(bbox(subtracted));
          currentFeature = {
            type: "Feature",
            properties: {
              ...currentFeature.properties,
              bbox: nextBbox,
            },
            geometry: subtracted.geometry,
          };
          currentBbox = [...nextBbox];
          clippedOverlapCount += 1;
          console.log(
            `  [Overlap Clip] Subtracted "${l8.region.name}" from "${l7.region.name}" (${(overlapAreaM2 / 1_000_000).toFixed(2)} km²).`,
          );
        }
      } catch {
        // Ignore degenerate sliver intersections
      }
    }

    l7.feature = currentFeature;
    l7.bbox = roundBboxTuple(currentBbox);
  }

  if (clippedOverlapCount > 0) {
    console.log(
      `  -> Clipped ${clippedOverlapCount} level-7/level-8 overlap(s) for 100% disjoint coverage.`,
    );
  }

  const resolvedRegions: ResolvedRegionBoundary[] = [];
  for (const item of rawResolved) {
    let memberMunicipalities: readonly string[] = [];
    if (item.region.kind === "samtgemeinde" || item.region.kind === "amt") {
      const geometricMunicipalities = new Set<string>();
      const localMunis = muniGrid.query([...item.bbox]);
      for (const muni of localMunis) {
        let isMember = false;
        try {
          const overlap = intersect(
            featureCollection<BoundaryGeometry>([
              muni.candidate.feature,
              item.feature,
            ]),
          );
          if (overlap && area(overlap) / muni.muniArea > 0.5) {
            isMember = true;
          }
        } catch {
          if (
            booleanPointInPolygon(muni.probe, item.feature, {
              ignoreBoundary: true,
            })
          ) {
            isMember = true;
          }
        }
        if (isMember) {
          geometricMunicipalities.add(muni.name);
        }
      }

      memberMunicipalities =
        geometricMunicipalities.size > 0
          ? Array.from(geometricMunicipalities).sort((a, b) =>
              a.localeCompare(b, "de"),
            )
          : item.region.fallbackMunicipalities;
    }

    resolvedRegions.push({
      region: item.region,
      feature: item.feature,
      bbox: item.bbox,
      osmRelationId: item.osmRelationId,
      memberMunicipalities,
    });
  }

  return resolvedRegions;
}

function runDistrictCompletenessCheck(
  stateId: StateId,
  adminDataset: AdminBoundaryDataset,
  districtBoundaries: ReadonlyMap<
    DistrictId,
    Feature<BoundaryGeometry, GeoJsonProperties>
  >,
  resolvedRegions: readonly ResolvedRegionBoundary[],
  targetDistricts: readonly DistrictConfig[],
): StateCompletenessSummary {
  console.log(`\n=== [${stateId.toUpperCase()}] District Completeness Check ===`);
  let grandDistrictKm2 = 0;
  let grandCoveredKm2 = 0;

  for (const district of targetDistricts) {
    const districtPoly = districtBoundaries.get(district.id);
    if (!districtPoly) {
      throw new Error(`Missing district polygon for ${district.id}`);
    }

    const districtRegions = resolvedRegions.filter(
      (r) => r.region.districtId === district.id,
    );
    const unionRegions = chunkedUnionPolygons(
      districtRegions.map((r) => r.feature),
      { districtId: district.id },
      `completeness-${district.id}`,
    );

    if (!unionRegions) {
      throw new Error(
        `Failed to union regions for district completeness check: ${district.name}`,
      );
    }

    const districtKm2 = area(districtPoly) / 1_000_000;
    const intersected = intersect(
      featureCollection<BoundaryGeometry>([unionRegions, districtPoly]),
    );
    const coveredKm2 = intersected ? area(intersected) / 1_000_000 : 0;
    const coveragePct = districtKm2 > 0 ? (coveredKm2 / districtKm2) * 100 : 0;
    const gapKm2 = Math.max(0, districtKm2 - coveredKm2);

    grandDistrictKm2 += districtKm2;
    grandCoveredKm2 += coveredKm2;

    console.log(
      `  - ${district.name.padEnd(32)} : ${String(districtRegions.length).padStart(2)} units | ` +
        `covered ${coveredKm2.toFixed(2).padStart(7)} / ${districtKm2.toFixed(2).padStart(7)} km² ` +
        `(${coveragePct.toFixed(3).padStart(7)}%, gap: ${gapKm2.toFixed(4)} km²)`,
    );

    const minCoveragePct =
      district.arsPrefix &&
      [
        "01001",
        "01002",
        "01003",
        "01051",
        "01054",
        "01055",
        "01056",
        "01057",
        "01058",
        "01059",
        "01061",
        "03352",
        "03359",
        "03402",
        "03405",
        "03452",
        "03455",
        "03457",
        "03461",
        "03462",
        "13003",
        "13072",
        "13073",
        "13074",
        "13075",
      ].includes(district.arsPrefix)
        ? 90.0
        : 95.0;

    if (coveragePct < minCoveragePct) {
      throw new Error(
        `District completeness failure for ${district.name}: coverage is only ${coveragePct.toFixed(2)}% (gap ${gapKm2.toFixed(2)} km², threshold ${minCoveragePct}%).`,
      );
    }
    if (coveragePct < 99.5) {
      console.warn(
        `  [WARN] ${district.name}: land coverage ${coveragePct.toFixed(2)}% (gap ${gapKm2.toFixed(2)} km² — coastal waters or untagged unincorporated area).`,
      );
    }
  }

  const grandPct =
    grandDistrictKm2 > 0 ? (grandCoveredKm2 / grandDistrictKm2) * 100 : 0;

  // Compare land-only admin_level=6 total against admin_level=4 (which includes
  // 12-NM coastal / territorial waters in SH and NI)
  const stateArsPrefix = getStateById(stateId).arsPrefix;
  const admin4Match = adminDataset.adminLevel4.find(
    (c) =>
      c.ars === stateArsPrefix ||
      c.ars === `${stateArsPrefix}0000000000` ||
      (c.ars !== null && c.ars.startsWith(stateArsPrefix)),
  );
  const stateAdmin4Km2 = admin4Match ? area(admin4Match.feature) / 1_000_000 : null;
  const coastalWaterDeltaKm2 =
    stateAdmin4Km2 !== null
      ? Math.max(0, Number((stateAdmin4Km2 - grandDistrictKm2).toFixed(2)))
      : null;

  console.log(
    `  - ${"LAND TOTAL (admin_level=6)".padEnd(32)} : ${String(resolvedRegions.length).padStart(3)} units | ` +
      `covered ${grandCoveredKm2.toFixed(2).padStart(8)} / ${grandDistrictKm2.toFixed(2).padStart(8)} km² (${grandPct.toFixed(3)}%)`,
  );
  if (stateAdmin4Km2 !== null && coastalWaterDeltaKm2 !== null && coastalWaterDeltaKm2 > 1) {
    console.log(
      `  - ${"COASTAL / SEA WATERS (l4 vs l6)".padEnd(32)} : admin_level=4 = ${stateAdmin4Km2.toFixed(2)} km² ` +
        `(+${coastalWaterDeltaKm2.toFixed(2)} km² territorial/tidal waters excluded from land districts)`,
    );
  }

  return {
    districtCount: targetDistricts.length,
    regionCount: resolvedRegions.length,
    coveredLandKm2: Number(grandCoveredKm2.toFixed(2)),
    districtLandKm2: Number(grandDistrictKm2.toFixed(2)),
    landCoveragePct: Number(grandPct.toFixed(3)),
    stateAdmin4Km2: stateAdmin4Km2 !== null ? Number(stateAdmin4Km2.toFixed(2)) : null,
    coastalWaterDeltaKm2,
  };
}

// ---------------------------------------------------------------------------
// Per-Region Zone Processing (Memory-Safe Streaming Output)
// ---------------------------------------------------------------------------

function expandBboxByMeters(rawBbox: BBox, meters: number): BBox {
  const safeMeters = Math.max(0, meters);
  if (safeMeters === 0) {
    return rawBbox;
  }
  const midLatRad = (((rawBbox[1] + rawBbox[3]) * 0.5) * Math.PI) / 180;
  const latDeg = safeMeters / 111_320;
  const lonDeg = safeMeters / (111_320 * Math.max(0.2, Math.cos(midLatRad)));
  return [
    rawBbox[0] - lonDeg,
    rawBbox[1] - latDeg,
    rawBbox[2] + lonDeg,
    rawBbox[3] + latDeg,
  ];
}

function featureToBufferedPolygon(
  feature: Feature<Geometry, GeoJsonProperties>,
  bufferMeters: number,
): Feature<BoundaryGeometry, GeoJsonProperties> | null {
  if (!feature.geometry) {
    return null;
  }

  const alreadyBuffered = feature.properties?.alreadyBuffered === true;

  if (bufferMeters > 0 && !alreadyBuffered) {
    const buffered = buffer(feature, bufferMeters, {
      units: "meters",
      steps: BUFFER_STEPS,
    });
    if (buffered && isPolygonalFeature(buffered)) {
      return buffered;
    }
    return null;
  }

  if (isPolygonalFeature(feature)) {
    return feature;
  }

  return null;
}

function countPolygonParts(geom: BoundaryGeometry): number {
  return geom.type === "MultiPolygon" ? geom.coordinates.length : 1;
}

interface EffectiveRegionCategoryPlan {
  readonly category: ZoneCategoryConfig;
  readonly enabled: boolean;
  readonly bufferMeters: number;
  readonly isOverridden: boolean;
  readonly osmQueries: readonly string[];
}

function countPolygonVertices(geom: BoundaryGeometry): number {
  if (geom.type === "Polygon") {
    let total = 0;
    for (let i = 0; i < geom.coordinates.length; i += 1) {
      total += geom.coordinates[i]!.length;
    }
    return total;
  }
  let total = 0;
  for (let p = 0; p < geom.coordinates.length; p += 1) {
    const rings = geom.coordinates[p]!;
    for (let r = 0; r < rings.length; r += 1) {
      total += rings[r]!.length;
    }
  }
  return total;
}

function fastSimplifyOrRoundPolygon<P extends GeoJsonProperties>(
  poly: Feature<BoundaryGeometry, P>,
  toleranceDeg: number,
): Feature<BoundaryGeometry, P> {
  // Tiny rectangles / simple 5-vertex footprints don't benefit from Douglas-Peucker simplification
  if (countPolygonVertices(poly.geometry) <= 8) {
    return truncate(poly, {
      precision: COORDINATE_PRECISION,
      mutate: false,
    });
  }
  return simplifyAndSanitizePolygon(poly, toleranceDeg);
}

function clipPolygonToRegionFast(
  poly: Feature<BoundaryGeometry, GeoJsonProperties>,
  polyBbox: BBox,
  clipAccelerator: ReturnType<typeof createRegionClipAccelerator>,
  minimalProps: ZoneFeatureProperties,
): Feature<BoundaryGeometry, ZoneFeatureProperties> | null {
  const relation = clipAccelerator.classify(poly, polyBbox);
  if (relation === "outside") {
    return null;
  }
  if (relation === "inside") {
    return {
      type: "Feature",
      properties: minimalProps,
      geometry: poly.geometry,
    };
  }

  // Only polygons actually straddling a region border segment invoke `@turf/intersect`
  let clipped: Feature<BoundaryGeometry, ZoneFeatureProperties> | null = null;
  try {
    clipped = intersect(
      featureCollection<BoundaryGeometry>([
        poly,
        clipAccelerator.regionFeature,
      ]),
      { properties: minimalProps },
    );
  } catch {
    const healed = sanitizePolygon(poly);
    if (healed) {
      try {
        clipped = intersect(
          featureCollection<BoundaryGeometry>([
            healed,
            clipAccelerator.regionFeature,
          ]),
          { properties: minimalProps },
        );
      } catch {
        clipped = null;
      }
    }
  }

  return clipped && hasValidPolygonCoordinates(clipped.geometry)
    ? clipped
    : null;
}

async function processSingleRegionStreaming(params: {
  readonly resolvedRegion: ResolvedRegionBoundary;
  readonly districtZoneIndex: GridSpatialIndex<IndexedOsmZoneFeature>;
  readonly inBoundsManualByCategory: Readonly<
    Record<ZoneCategoryId, readonly ManualFeatureWithBbox[]>
  >;
  readonly seenOsmIdsByCategory: Readonly<Record<ZoneCategoryId, Set<string>>>;
  readonly chemicalMatchesByOsmId: Map<string, ChemicalMatchRecord>;
  readonly writeZoneFeature: (feat: ZoneFeature) => Promise<number>;
}): Promise<{
  readonly metaEntry: RegionMetaEntry;
  readonly categoryClippedParts: Readonly<Record<ZoneCategoryId, number>>;
  readonly emittedFeatureCount: number;
}> {
  const {
    resolvedRegion,
    districtZoneIndex,
    inBoundsManualByCategory,
    seenOsmIdsByCategory,
    chemicalMatchesByOsmId,
    writeZoneFeature,
  } = params;

  const region = resolvedRegion.region;
  const regionId = region.id;
  const regionBbox: BBox = [...resolvedRegion.bbox];
  const clipAccelerator = createRegionClipAccelerator(
    resolvedRegion.feature,
    regionBbox,
  );

  const plans: readonly EffectiveRegionCategoryPlan[] =
    DEFAULT_ZONE_CATEGORIES.map((category) => {
      const rule = getEffectiveZoneRule(regionId, category.id);
      return {
        category,
        enabled: rule.enabled,
        bufferMeters: rule.bufferMeters,
        isOverridden: rule.isOverridden,
        osmQueries: rule.osmQueries,
      };
    });

  const regionMaxBufferMeters = Math.max(
    MAP_CONFIG.queryBboxBufferMeters,
    getMaxBufferMeters(regionId),
  );
  const regionOuterBbox = expandBboxByMeters(
    regionBbox,
    regionMaxBufferMeters + BBOX_PREFILTER_MARGIN_METERS,
  );

  // Fast spatial query against only this district's GridSpatialIndex
  const nearbyOsmFeatures = districtZoneIndex.query(regionOuterBbox);

  const effectiveRulesMeta = {} as Record<
    ZoneCategoryId,
    RegionCategoryRuleMeta
  >;
  const categoryClippedParts = {} as Record<ZoneCategoryId, number>;
  let regionTotalParts = 0;
  let regionEmittedFeatures = 0;
  let regionEmittedBytes = 0;

  for (const plan of plans) {
    const categoryId = plan.category.id;

    if (!plan.enabled) {
      effectiveRulesMeta[categoryId] = {
        enabled: false,
        bufferMeters: plan.bufferMeters,
        isOverridden: plan.isOverridden,
        rawInputCount: 0,
        featureCount: 0,
      };
      categoryClippedParts[categoryId] = 0;
      continue;
    }

    const regionExpandedBbox = expandBboxByMeters(
      regionBbox,
      plan.bufferMeters + BBOX_PREFILTER_MARGIN_METERS,
    );

    const candidateFeatures: {
      readonly feature: Feature<Geometry, GeoJsonProperties>;
      readonly featureBbox: BBox;
    }[] = [];

    for (let i = 0; i < nearbyOsmFeatures.length; i += 1) {
      const item = nearbyOsmFeatures[i]!;
      if (!bboxesOverlap2D(item.featureBbox, regionExpandedBbox)) {
        continue;
      }
      const matchesCategory = plan.osmQueries.some((q) =>
        item.matchedSelectors.has(q),
      );
      if (!matchesCategory) {
        continue;
      }

      seenOsmIdsByCategory[categoryId].add(item.osmKey);
      candidateFeatures.push({
        feature: item.feature,
        featureBbox: item.featureBbox,
      });

      if (categoryId === "chemical_industrial") {
        const checkBuffered = featureToBufferedPolygon(
          item.feature,
          plan.bufferMeters,
        );
        if (
          checkBuffered &&
          booleanIntersects(checkBuffered, resolvedRegion.feature) &&
          !chemicalMatchesByOsmId.has(`${regionId}:${item.osmKey}`)
        ) {
          const p = item.feature.properties ?? {};
          const tagPairs = [
            "name",
            "operator",
            "industrial",
            "man_made",
            "product",
          ]
            .filter((k) => typeof p[k] === "string")
            .map((k) => `${k}="${String(p[k])}"`)
            .join(", ");
          chemicalMatchesByOsmId.set(`${regionId}:${item.osmKey}`, {
            osmId: item.osmKey,
            name: typeof p.name === "string" ? p.name : "(unnamed)",
            regionId,
            regionName: region.name,
            district: region.district,
            tagsSummary: tagPairs || "targeted chemical tag",
          });
        }
      }
    }

    for (const manualItem of inBoundsManualByCategory[categoryId]) {
      if (bboxesOverlap2D(manualItem.featureBbox, regionExpandedBbox)) {
        candidateFeatures.push({
          feature: manualItem.entry.feature,
          featureBbox: manualItem.featureBbox,
        });
      }
    }

    if (candidateFeatures.length === 0) {
      effectiveRulesMeta[categoryId] = {
        enabled: true,
        bufferMeters: plan.bufferMeters,
        isOverridden: plan.isOverridden,
        rawInputCount: 0,
        featureCount: 0,
      };
      categoryClippedParts[categoryId] = 0;
      continue;
    }

    const minimalProps: ZoneFeatureProperties = {
      regionId,
      categoryId,
    };

    let categoryParts = 0;

    if (plan.bufferMeters === 0) {
      // Zero-buffer fast path (notably `nature_reserve`, ~73% of vertices):
      // Skip expensive global same-category `@turf/union` AND bypass `@turf/intersect`
      // for strictly interior polygons via `RegionClipAccelerator`.
      for (let i = 0; i < candidateFeatures.length; i += 1) {
        const entry = candidateFeatures[i]!;
        if (!isPolygonalFeature(entry.feature)) {
          continue;
        }
        const clipped = clipPolygonToRegionFast(
          entry.feature,
          entry.featureBbox,
          clipAccelerator,
          minimalProps,
        );
        if (!clipped) {
          continue;
        }

        const simplified = fastSimplifyOrRoundPolygon(
          clipped,
          ZONE_SIMPLIFY_TOLERANCE_DEG,
        );
        const zoneFeat: ZoneFeature = {
          type: "Feature",
          properties: minimalProps,
          geometry: simplified.geometry,
        };
        regionEmittedBytes += await writeZoneFeature(zoneFeat);
        categoryParts += countPolygonParts(zoneFeat.geometry);
        regionEmittedFeatures += 1;
      }
    } else {
      // Buffered categories: buffer each feature, group overlapping bboxes into
      // connected components (skipping `@turf/union` for singletons!), clip via
      // `RegionClipAccelerator`, simplify, and stream to GeoJSONSeq.
      const boundedBuffered: {
        readonly item: Feature<BoundaryGeometry, GeoJsonProperties>;
        readonly bbox: BBox;
      }[] = [];

      for (let i = 0; i < candidateFeatures.length; i += 1) {
        const poly = featureToBufferedPolygon(
          candidateFeatures[i]!.feature,
          plan.bufferMeters,
        );
        if (!poly) continue;
        const polyBbox = bbox(poly);
        if (!bboxesOverlap2D(polyBbox, regionBbox)) {
          continue;
        }
        boundedBuffered.push({ item: poly, bbox: polyBbox });
      }

      const components = groupIntersectingComponents(boundedBuffered, 0.01);

      for (let c = 0; c < components.length; c += 1) {
        const component = components[c]!;
        const mergedComponent =
          component.length === 1
            ? {
                type: "Feature" as const,
                properties: minimalProps,
                geometry: component[0]!.geometry,
              }
            : chunkedUnionPolygons(
                component,
                minimalProps,
                `${regionId}:${categoryId}`,
              );

        if (!mergedComponent) {
          continue;
        }

        const mergedBbox = bbox(mergedComponent);
        const clipped = clipPolygonToRegionFast(
          mergedComponent,
          mergedBbox,
          clipAccelerator,
          minimalProps,
        );
        if (!clipped) {
          continue;
        }

        const simplified = fastSimplifyOrRoundPolygon(
          clipped,
          ZONE_SIMPLIFY_TOLERANCE_DEG,
        );
        const zoneFeat: ZoneFeature = {
          type: "Feature",
          properties: minimalProps,
          geometry: simplified.geometry,
        };
        regionEmittedBytes += await writeZoneFeature(zoneFeat);
        categoryParts += countPolygonParts(zoneFeat.geometry);
        regionEmittedFeatures += 1;
      }
    }

    regionTotalParts += categoryParts;
    categoryClippedParts[categoryId] = categoryParts;
    effectiveRulesMeta[categoryId] = {
      enabled: true,
      bufferMeters: plan.bufferMeters,
      isOverridden: plan.isOverridden,
      rawInputCount: candidateFeatures.length,
      featureCount: categoryParts,
    };
  }

  return {
    metaEntry: {
      id: regionId,
      districtId: region.districtId,
      kind: region.kind,
      district: region.district,
      name: region.name,
      shortLabel: region.shortLabel,
      osmRelationId: resolvedRegion.osmRelationId,
      bbox: resolvedRegion.bbox,
      memberMunicipalities: resolvedRegion.memberMunicipalities,
      zonesFile: "/data/zones.pmtiles",
      fileSizeBytes: regionEmittedBytes,
      featureCount: regionTotalParts,
      effectiveRules: effectiveRulesMeta,
    },
    categoryClippedParts,
    emittedFeatureCount: regionEmittedFeatures,
  };
}

// ---------------------------------------------------------------------------
// District Worker (Isolated Subprocess for Bounded RSS & Multi-Core Speed)
// ---------------------------------------------------------------------------

interface DistrictWorkerConfig {
  readonly stateId: StateId;
  readonly districtId: DistrictId;
  readonly districtBboxArg: string;
  readonly stage1PbfPath: string;
  readonly exportConfigPath: string;
  readonly districtRegionsPath: string;
  readonly manualPath: string;
  readonly outZonesPath: string;
  readonly outResultPath: string;
  readonly workDir: string;
}

async function processSingleDistrict(params: {
  readonly stateId: StateId;
  readonly districtId: DistrictId;
  readonly districtBboxArg: string;
  readonly stage1PbfPath: string;
  readonly exportConfigPath: string;
  readonly districtRegions: readonly ResolvedRegionBoundary[];
  readonly compiledSelectors: readonly {
    readonly raw: string;
    readonly predicate: OsmTagPredicate;
  }[];
  readonly inBoundsManualByCategory: Readonly<
    Record<ZoneCategoryId, readonly ManualFeatureWithBbox[]>
  >;
  readonly outZonesPath: string;
  readonly workDir: string;
}): Promise<DistrictWorkerOutput> {
  const {
    districtId,
    districtBboxArg,
    stage1PbfPath,
    exportConfigPath,
    districtRegions,
    compiledSelectors,
    inBoundsManualByCategory,
    outZonesPath,
    workDir,
  } = params;

  const distStart = Date.now();
  const distPbfPath = path.join(workDir, `dist-${districtId}.osm.pbf`);
  const distSeqPath = path.join(workDir, `dist-${districtId}.geojsonseq`);

  await runOsmiumCommand(
    [
      "extract",
      `--bbox=${districtBboxArg}`,
      "--strategy=smart",
      "-S",
      "types=multipolygon,boundary",
      "--no-progress",
      "-O",
      stage1PbfPath,
      "-o",
      distPbfPath,
    ],
    `extract district ${districtId}`,
  );

  await runOsmiumCommand(
    [
      "export",
      distPbfPath,
      "-c",
      exportConfigPath,
      "-f",
      "geojsonseq",
      "--attributes=type,id",
      "--no-progress",
      "-O",
      "-o",
      distSeqPath,
    ],
    `export district ${districtId}`,
  );

  if (!KEEP_TEMP_DIR) {
    await rm(distPbfPath, { force: true });
  }

  const { index: districtZoneIndex, uniqueCount } =
    await streamDistrictZoneIndex(distSeqPath, compiledSelectors);

  if (!KEEP_TEMP_DIR) {
    await rm(distSeqPath, { force: true });
  }

  const zoneWriter = await createNdjsonWriter(outZonesPath);
  const seenOsmIdsByCategory = Object.fromEntries(
    DEFAULT_ZONE_CATEGORIES.map((c) => [c.id, new Set<string>()]),
  ) as Record<ZoneCategoryId, Set<string>>;
  const clippedPartsByCategory = Object.fromEntries(
    DEFAULT_ZONE_CATEGORIES.map((c) => [c.id, 0]),
  ) as Record<ZoneCategoryId, number>;
  const chemicalMatchesByOsmId = new Map<string, ChemicalMatchRecord>();
  const regionMetaEntries: RegionMetaEntry[] = [];
  let districtParts = 0;
  let emittedFeatureCount = 0;

  for (const resolvedRegion of districtRegions) {
    const result = await processSingleRegionStreaming({
      resolvedRegion,
      districtZoneIndex,
      inBoundsManualByCategory,
      seenOsmIdsByCategory,
      chemicalMatchesByOsmId,
      writeZoneFeature: zoneWriter.writeLine,
    });
    regionMetaEntries.push(result.metaEntry);
    emittedFeatureCount += result.emittedFeatureCount;
    for (const cat of DEFAULT_ZONE_CATEGORIES) {
      const parts = result.categoryClippedParts[cat.id];
      clippedPartsByCategory[cat.id] += parts;
      districtParts += parts;
    }
  }

  await zoneWriter.close();
  samplePeakRss();

  const seenArrays = {} as Record<ZoneCategoryId, readonly string[]>;
  for (const cat of DEFAULT_ZONE_CATEGORIES) {
    seenArrays[cat.id] = Array.from(seenOsmIdsByCategory[cat.id]);
  }

  return {
    districtId,
    uniqueOsmCount: uniqueCount,
    districtParts,
    emittedFeatureCount,
    regionMetaEntries,
    seenOsmIdsByCategory: seenArrays,
    clippedPartsByCategory,
    chemicalMatches: Array.from(chemicalMatchesByOsmId.values()),
    peakRssBytes,
    durationSec: Number(((Date.now() - distStart) / 1000).toFixed(1)),
  };
}

async function runDistrictWorkerCli(): Promise<void> {
  const cfgFlag = CLI_ARGS.find((a) => a.startsWith("--worker-config="));
  if (!cfgFlag) {
    throw new Error("--district-worker requires --worker-config=<path>");
  }
  const cfgPath = cfgFlag.slice("--worker-config=".length);
  const cfg = JSON.parse(await readFile(cfgPath, "utf8")) as DistrictWorkerConfig;

  const districtRegions = JSON.parse(
    await readFile(cfg.districtRegionsPath, "utf8"),
  ) as readonly ResolvedRegionBoundary[];
  const inBoundsManualByCategory = JSON.parse(
    await readFile(cfg.manualPath, "utf8"),
  ) as Readonly<Record<ZoneCategoryId, readonly ManualFeatureWithBbox[]>>;

  const stateRegions = REGIONS.filter((r) => r.stateId === cfg.stateId);
  const allSelectors = collectAllConfiguredSelectors(stateRegions);
  const compiledSelectors = allSelectors.map((raw) => ({
    raw,
    predicate: compileOsmSelector(raw),
  }));

  const output = await processSingleDistrict({
    stateId: cfg.stateId,
    districtId: cfg.districtId,
    districtBboxArg: cfg.districtBboxArg,
    stage1PbfPath: cfg.stage1PbfPath,
    exportConfigPath: cfg.exportConfigPath,
    districtRegions,
    compiledSelectors,
    inBoundsManualByCategory,
    outZonesPath: cfg.outZonesPath,
    workDir: cfg.workDir,
  });

  await writeFile(cfg.outResultPath, JSON.stringify(output), "utf8");
}

async function runDistrictInSubprocess(
  cfg: DistrictWorkerConfig,
): Promise<DistrictWorkerOutput> {
  const cfgPath = path.join(cfg.workDir, `worker-cfg-${cfg.districtId}.json`);
  await writeFile(cfgPath, JSON.stringify(cfg), "utf8");

  const proc = Bun.spawn(
    [
      process.execPath,
      path.join(PROJECT_ROOT, "scripts", "build-data.ts"),
      "--district-worker",
      `--worker-config=${cfgPath}`,
      ...(KEEP_TEMP_DIR ? ["--keep-temp"] : []),
    ],
    {
      cwd: PROJECT_ROOT,
      stdout: "pipe",
      stderr: "pipe",
    },
  );

  const [exitCode, stdoutText, stderrText] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);

  if (!KEEP_TEMP_DIR) {
    await rm(cfgPath, { force: true });
  }

  if (exitCode !== 0) {
    throw new Error(
      `District worker "${cfg.districtId}" failed (exit ${exitCode}): ${stderrText.trim() || stdoutText.trim()}`,
    );
  }

  const rawResult = await readFile(cfg.outResultPath, "utf8");
  if (!KEEP_TEMP_DIR) {
    await rm(cfg.outResultPath, { force: true });
  }
  return JSON.parse(rawResult) as DistrictWorkerOutput;
}

async function appendFileToStream(
  srcPath: string,
  destStream: ReturnType<typeof createWriteStream>,
): Promise<number> {
  let bytes = 0;
  await new Promise<void>((resolve, reject) => {
    const reader = createReadStream(srcPath);
    reader.on("data", (chunk: Buffer | string) => {
      bytes += typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length;
    });
    reader.on("error", reject);
    reader.on("end", resolve);
    reader.pipe(destStream, { end: false });
  });
  return bytes;
}

// ---------------------------------------------------------------------------
// State Shard Builder (District-by-District C++ Slicing -> `.cache/build-shards/<state>/`)
// ---------------------------------------------------------------------------

async function buildStateShard(
  stateId: StateId,
  extracts: readonly ResolvedGeofabrikExtract[],
  manualZones: Awaited<ReturnType<typeof loadManualZonesDirectory>>,
): Promise<StateShardMeta> {
  const shardStart = Date.now();
  const stateRegions = REGIONS.filter((r) => r.stateId === stateId);
  const stateDistricts = DISTRICTS.filter((d) => d.stateId === stateId);
  const stateShardDir = path.join(BUILD_SHARDS_DIR, stateId);
  await mkdir(stateShardDir, { recursive: true });

  const activeStates = Array.from(new Set(REGIONS.map((r) => r.stateId)));
  const stateCfg = STATE_BUILD_EXTRACT_CONFIG[stateId];
  const stateExtractIds = resolveExtractIdsForState(stateId, activeStates);
  const stateExtracts = extracts.filter((e) =>
    stateExtractIds.includes(e.config.id),
  );
  if (stateExtracts.length === 0) {
    throw new Error(`No matching Geofabrik extracts configured for state "${stateId}".`);
  }

  const allSelectors = collectAllConfiguredSelectors(stateRegions);
  const compiledSelectors = allSelectors.map((raw) => ({
    raw,
    predicate: compileOsmSelector(raw),
  }));

  const tempDir = await mkdtemp(
    path.join(os.tmpdir(), `elbmarsch-shard-${stateId}-`),
  );
  let peakTempBytes = 0;

  const updatePeakTemp = async (): Promise<void> => {
    const current = await measureDirectoryBytes(tempDir);
    if (current > peakTempBytes) {
      peakTempBytes = current;
    }
  };

  try {
    const exportConfigPath = path.join(tempDir, "osmium-export-config.json");
    await writeOsmiumExportConfig(exportConfigPath);

    // Step A: Clip each needed extract to state clipBbox & merge
    const bboxArg = stateCfg.clipBbox.join(",");
    console.log(
      `\n[${stateId}] Step A: Extracting state bbox (${bboxArg}) from ${stateExtracts.length} PBF extract(s)…`,
    );
    const clippedPaths: string[] = [];
    for (const extract of stateExtracts) {
      const stepStart = Date.now();
      const clippedPath = path.join(
        tempDir,
        `clipped-${extract.config.id}.osm.pbf`,
      );
      await runOsmiumCommand(
        [
          "extract",
          `--bbox=${bboxArg}`,
          "--strategy=smart",
          "-S",
          "types=multipolygon,boundary",
          "--no-progress",
          "-O",
          extract.filePath,
          "-o",
          clippedPath,
        ],
        `extract ${extract.config.id}`,
      );
      clippedPaths.push(clippedPath);
      const clippedStat = await stat(clippedPath);
      console.log(
        `  -> clipped ${extract.config.id.padEnd(18)} : ${formatMegabytes(clippedStat.size).padStart(8)} (${((Date.now() - stepStart) / 1000).toFixed(1)}s)`,
      );
    }
    await updatePeakTemp();

    let mergedPath = clippedPaths[0]!;
    if (clippedPaths.length > 1) {
      mergedPath = path.join(tempDir, "merged.osm.pbf");
      await runOsmiumCommand(
        ["merge", "--no-progress", "-O", ...clippedPaths, "-o", mergedPath],
        "merge clipped extracts",
      );
      await updatePeakTemp();

      if (!KEEP_TEMP_DIR) {
        for (const clippedPath of clippedPaths) {
          await rm(clippedPath, { force: true });
        }
      }
    }

    if (!KEEP_TEMP_DIR && CLI_CLEANUP_PBF) {
      for (const extract of stateExtracts) {
        await rm(extract.filePath, { force: true });
      }
      console.log(
        `  -> [--cleanup-pbf] Removed ${stateExtracts.length} raw PBF extract(s) from cache to conserve runner disk space.`,
      );
    }

    // Step B: Extract admin boundaries ONLY first (low memory)
    console.log(`\n[${stateId}] Step B: Resolving administrative boundaries…`);
    const adminDataset = await extractAdminBoundaryDataset(
      mergedPath,
      exportConfigPath,
      tempDir,
    );
    const resolvedRegions = resolveRegionBoundaries(adminDataset, stateRegions);
    const districtBoundaries = resolveDistrictBoundaries(
      adminDataset,
      stateDistricts,
      resolvedRegions,
    );
    verifyStudyAreaSafetyBbox(
      districtBoundaries,
      stateDistricts,
      stateCfg.clipBbox,
    );

    const completeness = runDistrictCompletenessCheck(
      stateId,
      adminDataset,
      districtBoundaries,
      resolvedRegions,
      stateDistricts,
    );

    // Union full-precision region polygons BEFORE per-region simplification so
    // the combined state boundary has zero micro-sliver holes along shared borders.
    const rawStateBoundary = chunkedUnionPolygons(
      resolvedRegions.map((r) => r.feature),
      { stateId },
      `${stateId}-boundary`,
    );
    if (!rawStateBoundary) {
      throw new Error(`Failed to build outer boundary for state "${stateId}".`);
    }
    await writeFile(
      path.join(stateShardDir, "boundary.geojson"),
      JSON.stringify(rawStateBoundary),
      "utf8",
    );

    // Write simplified region polygons to state shard `regions.geojsonseq`
    const regionsSeqPath = path.join(stateShardDir, "regions.geojsonseq");
    const regionWriter = await createNdjsonWriter(regionsSeqPath);
    for (const resolved of resolvedRegions) {
      const simplified = simplifyAndSanitizePolygon(
        resolved.feature,
        BOUNDARY_SIMPLIFY_TOLERANCE_DEG,
      );
      await regionWriter.writeLine({
        type: "Feature",
        properties: {
          ...simplified.properties,
          stateId: resolved.region.stateId,
        },
        geometry: simplified.geometry,
      });
    }
    await regionWriter.close();

    // Fast manual-zones filter via GridSpatialIndex on this state's region bboxes
    // (Global OOB check happens during merge against the full multi-state boundary!)
    const regionIndex = new GridSpatialIndex<ResolvedRegionBoundary>(0.15);
    for (const r of resolvedRegions) {
      regionIndex.insert(r, [...r.bbox]);
    }

    const inBoundsManualByCategory = Object.fromEntries(
      DEFAULT_ZONE_CATEGORIES.map((c) => [
        c.id,
        [] as ManualFeatureWithBbox[],
      ]),
    ) as Record<ZoneCategoryId, ManualFeatureWithBbox[]>;

    for (const category of DEFAULT_ZONE_CATEGORIES) {
      const maxBuf = Math.max(
        category.bufferMeters,
        ...stateRegions.map(
          (r) => getEffectiveZoneRule(r.id, category.id).bufferMeters,
        ),
      );
      for (const manualEntry of manualZones.byCategory[category.id]) {
        const checkPoly = featureToBufferedPolygon(manualEntry.feature, maxBuf);
        if (!checkPoly) continue;
        const checkBbox = bbox(checkPoly);
        const candidateRegions = regionIndex.query(checkBbox);
        const intersectsAny = candidateRegions.some((r) =>
          booleanIntersects(checkPoly, r.feature),
        );
        if (!intersectsAny) continue;
        inBoundsManualByCategory[category.id].push({
          entry: manualEntry,
          featureBbox: bbox(manualEntry.feature),
        });
      }
    }

    // Step C: Stage-1 `osmium tags-filter` once over merged state PBF
    const stage1FilterArgs = deriveOsmiumTagsFilterArgs(allSelectors);
    const stage1PbfPath = path.join(tempDir, "stage1-zones.osm.pbf");
    console.log(
      `\n[${stateId}] Step C: Stage-1 osmium tags-filter (${stage1FilterArgs.length} expressions)…`,
    );
    const filterStart = Date.now();
    await runOsmiumCommand(
      [
        "tags-filter",
        "--no-progress",
        "-O",
        mergedPath,
        ...stage1FilterArgs,
        "-o",
        stage1PbfPath,
      ],
      "stage-1 zone tags-filter",
    );
    const stage1Stat = await stat(stage1PbfPath);
    console.log(
      `  -> stage1-zones.osm.pbf : ${formatMegabytes(stage1Stat.size).padStart(8)} (${((Date.now() - filterStart) / 1000).toFixed(1)}s)`,
    );
    await updatePeakTemp();

    if (!KEEP_TEMP_DIR) {
      await rm(mergedPath, { force: true });
    }

    // Step D: Slice & process district-by-district (parallel subprocess pool for > 2 districts)
    const useWorkers = stateDistricts.length > 2 && DISTRICT_WORKER_CONCURRENCY > 1;
    console.log(
      `\n[${stateId}] Step D: Processing ${stateDistricts.length} district(s) (${resolvedRegions.length} regions) ` +
        `[${useWorkers ? `parallel workers x${DISTRICT_WORKER_CONCURRENCY}` : "in-process"}]…`,
    );

    const globalMaxBuffer = Math.max(
      MAP_CONFIG.queryBboxBufferMeters,
      getMaxBufferMeters(),
    );

    const districtOutputs = new Map<DistrictId, DistrictWorkerOutput>();
    const districtZonesPaths = new Map<DistrictId, string>();

    if (useWorkers) {
      const manualPath = path.join(tempDir, "manual-inbounds.json");
      await writeFile(manualPath, JSON.stringify(inBoundsManualByCategory), "utf8");

      const tasks: {
        readonly district: DistrictConfig;
        readonly regionCount: number;
        readonly cfg: DistrictWorkerConfig;
      }[] = [];

      for (const district of stateDistricts) {
        const districtPoly = districtBoundaries.get(district.id)!;
        const distPaddedBbox = expandBboxByMeters(
          bbox(districtPoly),
          globalMaxBuffer + DISTRICT_CLIP_EXTRA_METERS,
        );
        const distBboxArg = distPaddedBbox.map((n) => n.toFixed(5)).join(",");
        const districtRegions = resolvedRegions.filter(
          (r) => r.region.districtId === district.id,
        );
        const districtRegionsPath = path.join(
          tempDir,
          `regions-${district.id}.json`,
        );
        await writeFile(
          districtRegionsPath,
          JSON.stringify(districtRegions),
          "utf8",
        );

        const outZonesPath = path.join(
          tempDir,
          `out-zones-${district.id}.geojsonseq`,
        );
        const outResultPath = path.join(
          tempDir,
          `out-result-${district.id}.json`,
        );
        districtZonesPaths.set(district.id, outZonesPath);

        tasks.push({
          district,
          regionCount: districtRegions.length,
          cfg: {
            stateId,
            districtId: district.id,
            districtBboxArg: distBboxArg,
            stage1PbfPath,
            exportConfigPath,
            districtRegionsPath,
            manualPath,
            outZonesPath,
            outResultPath,
            workDir: tempDir,
          },
        });
      }

      let nextIndex = 0;
      let completedCount = 0;
      const runNext = async (): Promise<void> => {
        while (nextIndex < tasks.length) {
          const task = tasks[nextIndex]!;
          nextIndex += 1;
          const out = await runDistrictInSubprocess(task.cfg);
          districtOutputs.set(task.district.id, out);
          if (!KEEP_TEMP_DIR) {
            await rm(task.cfg.districtRegionsPath, { force: true });
          }
          if (out.peakRssBytes > peakRssBytes) {
            peakRssBytes = out.peakRssBytes;
          }
          completedCount += 1;
          console.log(
            `  [${String(completedCount).padStart(2)}/${String(tasks.length).padStart(2)}] ${task.district.shortLabel.padEnd(22)} ` +
              `${String(task.regionCount).padStart(2)} reg | ${String(out.uniqueOsmCount).padStart(6)} OSM -> ` +
              `${String(out.districtParts).padStart(5)} parts (${out.durationSec.toFixed(1)}s, RSS=${formatMegabytes(out.peakRssBytes)})`,
          );
        }
      };

      await Promise.all(
        Array.from(
          { length: Math.min(DISTRICT_WORKER_CONCURRENCY, tasks.length) },
          () => runNext(),
        ),
      );
      await updatePeakTemp();
    } else {
      for (const district of stateDistricts) {
        const districtPoly = districtBoundaries.get(district.id)!;
        const distPaddedBbox = expandBboxByMeters(
          bbox(districtPoly),
          globalMaxBuffer + DISTRICT_CLIP_EXTRA_METERS,
        );
        const distBboxArg = distPaddedBbox.map((n) => n.toFixed(5)).join(",");
        const districtRegions = resolvedRegions.filter(
          (r) => r.region.districtId === district.id,
        );
        const outZonesPath = path.join(
          tempDir,
          `out-zones-${district.id}.geojsonseq`,
        );
        districtZonesPaths.set(district.id, outZonesPath);

        const out = await processSingleDistrict({
          stateId,
          districtId: district.id,
          districtBboxArg: distBboxArg,
          stage1PbfPath,
          exportConfigPath,
          districtRegions,
          compiledSelectors,
          inBoundsManualByCategory,
          outZonesPath,
          workDir: tempDir,
        });
        districtOutputs.set(district.id, out);
        console.log(
          `  [${district.shortLabel.padEnd(22)}] ${String(districtRegions.length).padStart(2)} reg | ` +
            `${String(out.uniqueOsmCount).padStart(6)} OSM -> ${String(out.districtParts).padStart(5)} parts ` +
            `(${out.durationSec.toFixed(1)}s, RSS=${formatMegabytes(out.peakRssBytes)})`,
        );
      }
      await updatePeakTemp();
    }

    // Concatenate per-district zone shards in deterministic district order
    const zonesSeqPath = path.join(stateShardDir, "zones.geojsonseq");
    const destStream = createWriteStream(zonesSeqPath);
    let zonesSeqBytes = 0;

    const seenOsmIdsByCategory = Object.fromEntries(
      DEFAULT_ZONE_CATEGORIES.map((c) => [c.id, new Set<string>()]),
    ) as Record<ZoneCategoryId, Set<string>>;
    const clippedPartsByCategory = Object.fromEntries(
      DEFAULT_ZONE_CATEGORIES.map((c) => [c.id, 0]),
    ) as Record<ZoneCategoryId, number>;
    const chemicalMatchesByOsmId = new Map<string, ChemicalMatchRecord>();
    const regionMetaEntries: RegionMetaEntry[] = [];
    let totalEmittedFeatures = 0;

    for (const district of stateDistricts) {
      const distOut = districtOutputs.get(district.id)!;
      const distZonesPath = districtZonesPaths.get(district.id)!;
      zonesSeqBytes += await appendFileToStream(distZonesPath, destStream);
      if (!KEEP_TEMP_DIR) {
        await rm(distZonesPath, { force: true });
      }
      regionMetaEntries.push(...distOut.regionMetaEntries);
      totalEmittedFeatures += distOut.emittedFeatureCount;
      for (const cat of DEFAULT_ZONE_CATEGORIES) {
        for (const osmId of distOut.seenOsmIdsByCategory[cat.id]) {
          seenOsmIdsByCategory[cat.id].add(osmId);
        }
        clippedPartsByCategory[cat.id] += distOut.clippedPartsByCategory[cat.id];
      }
      for (const chem of distOut.chemicalMatches) {
        chemicalMatchesByOsmId.set(`${chem.regionId}:${chem.osmId}`, chem);
      }
    }

    await new Promise<void>((resolve, reject) => {
      destStream.end((err?: Error | null) => {
        if (err) reject(err);
        else resolve();
      });
    });

    if (!KEEP_TEMP_DIR) {
      await rm(stage1PbfPath, { force: true });
    }

    const seenOsmCountByCategory = Object.fromEntries(
      DEFAULT_ZONE_CATEGORIES.map((c) => [
        c.id,
        seenOsmIdsByCategory[c.id].size,
      ]),
    ) as Record<ZoneCategoryId, number>;

    const shardDurationSec = Number(
      ((Date.now() - shardStart) / 1000).toFixed(1),
    );

    const shardMeta: StateShardMeta = {
      stateId,
      buildDurationSec: shardDurationSec,
      completeness,
      extracts: stateExtracts.map((e) => ({
        id: e.config.id,
        name: e.config.name,
        url: e.config.url,
        osmTimestamp: e.osmTimestamp,
        fileSizeBytes: e.fileSizeBytes,
      })),
      regions: regionMetaEntries,
      seenOsmCountByCategory,
      clippedPartsByCategory,
      manualZones: {
        fileCount: manualZones.totalFiles,
        featureCount: manualZones.totalFeatures,
        outOfBoundsCount: 0,
        files: manualZones.files,
      },
      chemicalMatches: Array.from(chemicalMatchesByOsmId.values()),
      zoneFeatureCount: totalEmittedFeatures,
      zonesSeqBytes,
      peakTempBytes,
    };

    await writeFile(
      path.join(stateShardDir, "shard-meta.json"),
      `${JSON.stringify(shardMeta, null, 2)}\n`,
      "utf8",
    );

    console.log(
      `[${stateId}] Shard complete in ${shardDurationSec.toFixed(1)}s: ${regionMetaEntries.length} regions, ` +
        `${totalEmittedFeatures} zone features (${formatMegabytes(zonesSeqBytes)} NDJSON).`,
    );

    return shardMeta;
  } finally {
    if (KEEP_TEMP_DIR) {
      console.log(`[keep-temp] Preserved temporary directory: ${tempDir}`);
    } else {
      await rm(tempDir, { recursive: true, force: true });
    }
  }
}

// ---------------------------------------------------------------------------
// Merge Shards -> Hybrid PMTiles (`zones.pmtiles`, `admin.pmtiles`), Index & Meta
// ---------------------------------------------------------------------------

async function loadStateShard(stateId: StateId): Promise<{
  readonly meta: StateShardMeta;
  readonly zonesSeqPath: string;
  readonly regionsSeqPath: string;
  readonly boundaryPath: string | null;
}> {
  const shardDir = path.join(BUILD_SHARDS_DIR, stateId);
  const metaPath = path.join(shardDir, "shard-meta.json");
  const zonesSeqPath = path.join(shardDir, "zones.geojsonseq");
  const regionsSeqPath = path.join(shardDir, "regions.geojsonseq");
  const candidateBoundaryPath = path.join(shardDir, "boundary.geojson");

  const rawMeta = await readFile(metaPath, "utf8");
  const meta = JSON.parse(rawMeta) as StateShardMeta;
  await stat(zonesSeqPath);
  await stat(regionsSeqPath);

  let boundaryPath: string | null = null;
  try {
    await stat(candidateBoundaryPath);
    boundaryPath = candidateBoundaryPath;
  } catch {
    boundaryPath = null;
  }

  return { meta, zonesSeqPath, regionsSeqPath, boundaryPath };
}

async function readRegionFeaturesFromSeq(
  seqPaths: readonly string[],
): Promise<readonly (RegionFeature & { readonly properties: RegionFeatureProperties & { readonly stateId: StateId } })[]> {
  const features: (RegionFeature & {
    readonly properties: RegionFeatureProperties & { readonly stateId: StateId };
  })[] = [];

  for (const seqPath of seqPaths) {
    const rl = readline.createInterface({
      input: createReadStream(seqPath, { encoding: "utf8" }),
      crlfDelay: Infinity,
    });
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      features.push(
        JSON.parse(trimmed) as RegionFeature & {
          readonly properties: RegionFeatureProperties & {
            readonly stateId: StateId;
          };
        },
      );
    }
  }
  return features;
}

async function mergeShardsToHybridPmTiles(
  targetStates: readonly StateId[],
  startedAt: number,
): Promise<void> {
  await mkdir(OUTPUT_DIR, { recursive: true });

  const loadedShards = await Promise.all(
    targetStates.map((s) => loadStateShard(s)),
  );

  const regionFeatures = await readRegionFeaturesFromSeq(
    loadedShards.map((s) => s.regionsSeqPath),
  );

  const mergeTempDir = await mkdtemp(
    path.join(os.tmpdir(), "elbmarsch-pmtiles-merge-"),
  );

  try {
    console.log(
      `\n[Merge] Building combined outer boundary, inverted mask & precomputed admin borders for ${regionFeatures.length} regions…`,
    );

    const mergedRegionsSubset = REGIONS.filter((r) =>
      targetStates.includes(r.stateId),
    );
    const coverageLabel = formatCoverageSummary(mergedRegionsSubset);
    const stateBoundaryPolys: Feature<BoundaryGeometry, GeoJsonProperties>[] =
      [];
    for (const shard of loadedShards) {
      if (shard.boundaryPath) {
        const raw = await readFile(shard.boundaryPath, "utf8");
        stateBoundaryPolys.push(
          JSON.parse(raw) as Feature<BoundaryGeometry, GeoJsonProperties>,
        );
      }
    }

    const rawMergedBoundary = chunkedUnionPolygons(
      stateBoundaryPolys.length === loadedShards.length
        ? stateBoundaryPolys
        : regionFeatures,
      { name: coverageLabel },
      "merged-outer-boundary",
    );
    if (!rawMergedBoundary) {
      throw new Error("Failed to union combined outer boundary.");
    }

    const simplifiedBoundary = simplifyAndSanitizePolygon(
      rawMergedBoundary,
      BOUNDARY_SIMPLIFY_TOLERANCE_DEG,
    );
    const maskFeature = buildMultiIslandMask(simplifiedBoundary);

    verifyMaskAndBoundaryIntegrity(
      simplifiedBoundary,
      maskFeature,
      regionFeatures,
      new Set(targetStates),
    );

    // Persist merged boundary & mask in gitignored `.cache/build-shards/_merged/`
    // so automated verification tests can run independent inside/outside probes.
    const mergedCacheDir = path.join(BUILD_SHARDS_DIR, "_merged");
    await mkdir(mergedCacheDir, { recursive: true });
    await Promise.all([
      writeFile(
        path.join(mergedCacheDir, "boundary.geojson"),
        JSON.stringify(simplifiedBoundary),
        "utf8",
      ),
      writeFile(
        path.join(mergedCacheDir, "mask.geojson"),
        JSON.stringify(maskFeature),
        "utf8",
      ),
    ]);

    // Precompute shared border lines at build time (zero client-side O(N²) work!)
    const borderInputs: BorderExtractionRegionInput[] = regionFeatures.map(
      (feat) => ({
        regionId: feat.properties.regionId,
        districtId: feat.properties.districtId,
        stateId: feat.properties.stateId,
        geometry: feat.geometry,
        bbox: feat.properties.bbox ? [...feat.properties.bbox] : bbox(feat),
      }),
    );
    const bordersStart = Date.now();
    const borders = extractAdminBorderLines(borderInputs);
    console.log(
      `  -> Precomputed admin borders in ${((Date.now() - bordersStart) / 1000).toFixed(2)}s: ` +
        `region_borders=${borders.regionBorders.features.length}, ` +
        `district_borders=${borders.districtBorders.features.length}, ` +
        `state_borders=${borders.stateBorders.features.length}`,
    );

    // Write admin vector layers to temp files for `tippecanoe`
    const regionsLayerPath = path.join(mergeTempDir, "regions.geojson");
    const regionBordersPath = path.join(mergeTempDir, "region_borders.geojson");
    const districtBordersPath = path.join(
      mergeTempDir,
      "district_borders.geojson",
    );
    const stateBordersPath = path.join(mergeTempDir, "state_borders.geojson");
    const boundaryLayerPath = path.join(mergeTempDir, "boundary.geojson");
    const maskLayerPath = path.join(mergeTempDir, "mask.geojson");

    const slimRegionsFc: FeatureCollection<
      BoundaryGeometry,
      {
        readonly regionId: RegionId;
        readonly districtId: DistrictId;
        readonly stateId: StateId;
        readonly kind: RegionFeatureProperties["kind"];
      }
    > = {
      type: "FeatureCollection",
      features: regionFeatures.map((f) => ({
        type: "Feature",
        properties: {
          regionId: f.properties.regionId,
          districtId: f.properties.districtId,
          stateId: f.properties.stateId,
          kind: f.properties.kind,
        },
        geometry: f.geometry,
      })),
    };

    await Promise.all([
      writeFile(regionsLayerPath, JSON.stringify(slimRegionsFc), "utf8"),
      writeFile(
        regionBordersPath,
        JSON.stringify(borders.regionBorders),
        "utf8",
      ),
      writeFile(
        districtBordersPath,
        JSON.stringify(borders.districtBorders),
        "utf8",
      ),
      writeFile(stateBordersPath, JSON.stringify(borders.stateBorders), "utf8"),
      writeFile(
        boundaryLayerPath,
        JSON.stringify({
          type: "FeatureCollection",
          features: [simplifiedBoundary],
        }),
        "utf8",
      ),
      writeFile(
        maskLayerPath,
        JSON.stringify({
          type: "FeatureCollection",
          features: [maskFeature],
        }),
        "utf8",
      ),
    ]);

    // 1. Build `public/data/zones.pmtiles`
    const zonesPmTilesPath = path.join(OUTPUT_DIR, "zones.pmtiles");
    console.log(
      `\n[Merge] Running tippecanoe -> public/data/zones.pmtiles (z9–z14)…`,
    );
    const zonesTileStart = Date.now();
    const zonesPmTilesRes = await buildZonesPmTiles({
      inputGeoJsonSeqPaths: loadedShards.map((s) => s.zonesSeqPath),
      outputPmTilesPath: zonesPmTilesPath,
      minZoom: 9,
      maxZoom: 14,
    });
    console.log(
      `  -> zones.pmtiles : ${(zonesPmTilesRes.outputBytes / 1024).toFixed(1)} KB (${((Date.now() - zonesTileStart) / 1000).toFixed(1)}s)`,
    );

    const { softWarnBytes, hardLimitBytes } = getZonesPmTilesSizeGuardrails(
      targetStates.length,
    );
    if (zonesPmTilesRes.outputBytes > hardLimitBytes) {
      throw new Error(
        `zones.pmtiles (${formatMegabytes(zonesPmTilesRes.outputBytes)}) exceeded hard guardrail of ${formatMegabytes(hardLimitBytes)}!`,
      );
    }
    if (zonesPmTilesRes.outputBytes > softWarnBytes) {
      console.warn(
        `  [WARN] zones.pmtiles (${formatMegabytes(zonesPmTilesRes.outputBytes)}) exceeded soft warning threshold of ${formatMegabytes(softWarnBytes)}.`,
      );
    }

    // 2. Build `public/data/admin.pmtiles`
    const adminPmTilesPath = path.join(OUTPUT_DIR, "admin.pmtiles");
    console.log(
      `[Merge] Running tippecanoe -> public/data/admin.pmtiles (z4–z12, 6 layers)…`,
    );
    const adminTileStart = Date.now();
    const adminPmTilesRes = await buildAdminPmTiles({
      outputPmTilesPath: adminPmTilesPath,
      minZoom: 4,
      maxZoom: 12,
      layers: [
        { layerName: "regions", geoJsonPath: regionsLayerPath },
        { layerName: "region_borders", geoJsonPath: regionBordersPath },
        { layerName: "district_borders", geoJsonPath: districtBordersPath },
        { layerName: "state_borders", geoJsonPath: stateBordersPath },
        { layerName: "boundary", geoJsonPath: boundaryLayerPath },
        { layerName: "mask", geoJsonPath: maskLayerPath },
      ],
    });
    console.log(
      `  -> admin.pmtiles : ${(adminPmTilesRes.outputBytes / 1024).toFixed(1)} KB (${((Date.now() - adminTileStart) / 1000).toFixed(1)}s)`,
    );

    // 3. Verify PMTiles v3 headers & attribute integrity
    const [zonesInspect, adminInspect] = await Promise.all([
      inspectPmTilesArchive(zonesPmTilesPath),
      inspectPmTilesArchive(adminPmTilesPath),
    ]);
    const zonesLayerStat = zonesInspect.metadata.tilestats?.layers.find(
      (l) => l.layer === "zones",
    );
    const categoryAttr = zonesLayerStat?.attributes?.find(
      (a) => a.attribute === "categoryId",
    );
    const regionAttr = zonesLayerStat?.attributes?.find(
      (a) => a.attribute === "regionId",
    );
    console.log(
      `  -> PMTiles verify: zones.pmtiles z${zonesInspect.minZoom}–z${zonesInspect.maxZoom} ` +
        `(${zonesInspect.addressedTilesCount} tiles, ${zonesInspect.tileContentsCount} unique), ` +
        `categoryId values=${categoryAttr?.count ?? 0}, regionId values=${regionAttr?.count ?? 0}`,
    );
    console.log(
      `  -> PMTiles verify: admin.pmtiles z${adminInspect.minZoom}–z${adminInspect.maxZoom} ` +
        `(${adminInspect.addressedTilesCount} tiles, layers=${adminInspect.metadata.vector_layers?.map((l) => l.id).join(",") ?? "unknown"})`,
    );

    // 4. Write compact `public/data/regions-index.json`
    const allRegionMetaEntries = loadedShards.flatMap((s) => s.meta.regions);
    const regionMetaById = new Map(
      allRegionMetaEntries.map((r) => [r.id, r]),
    );
    const updatedAt = new Date().toISOString();

    const indexRegions: RegionsIndexEntry[] = REGIONS.filter((r) =>
      regionMetaById.has(r.id),
    ).map((r) => {
      const m = regionMetaById.get(r.id)!;
      const hasOverrides = Boolean(
        r.zoneOverrides && Object.keys(r.zoneOverrides).length > 0,
      );
      return {
        id: r.id,
        stateId: r.stateId,
        districtId: r.districtId,
        kind: r.kind,
        name: r.name,
        shortLabel: r.shortLabel,
        bbox: m.bbox,
        ...(m.memberMunicipalities.length > 0
          ? { memberMunicipalityNames: m.memberMunicipalities }
          : {}),
        hasOverrides,
        usesBaselineRules: r.legalNotice.usesBaselineRules,
      };
    });

    const indexDistricts: RegionsIndexDistrictEntry[] = DISTRICTS.filter((d) =>
      indexRegions.some((r) => r.districtId === d.id),
    ).map((d) => {
      const dRegions = indexRegions.filter((r) => r.districtId === d.id);
      return {
        id: d.id,
        stateId: d.stateId,
        districtKind: d.districtKind,
        name: d.name,
        shortLabel: d.shortLabel,
        regionCount: dRegions.length,
        bbox: mergeBboxTuples(dRegions.map((r) => r.bbox)),
      };
    });

    const indexStates: RegionsIndexStateEntry[] = targetStates.map((sid) => {
      const sCfg = getStateById(sid);
      const sDistricts = indexDistricts.filter((d) => d.stateId === sid);
      const sRegions = indexRegions.filter((r) => r.stateId === sid);
      return {
        id: sid,
        name: sCfg.name,
        shortLabel: sCfg.shortLabel,
        districtCount: sDistricts.length,
        regionCount: sRegions.length,
        bbox: mergeBboxTuples(sRegions.map((r) => r.bbox)),
      };
    });

    const regionsIndex: RegionsIndex = {
      updatedAt,
      coverageSummary: coverageLabel,
      bounds: roundBboxTuple(bbox(simplifiedBoundary)),
      states: indexStates,
      districts: indexDistricts,
      regions: indexRegions,
    };

    const regionsIndexJson = JSON.stringify(regionsIndex);
    const regionsIndexPath = path.join(OUTPUT_DIR, "regions-index.json");
    await writeFile(regionsIndexPath, regionsIndexJson, "utf8");
    const regionsIndexBytes = Buffer.byteLength(regionsIndexJson, "utf8");

    // 5. Aggregate shard stats & write `public/data/meta.json`
    const extractById = new Map<string, GeodataExtractMeta>();
    for (const s of loadedShards) {
      for (const e of s.meta.extracts) {
        extractById.set(e.id, e);
      }
    }

    const categoryStats = {} as Record<ZoneCategoryId, CategoryMetaStats>;
    let totalRawOsmCount = 0;
    let totalZoneFeatures = 0;
    const manualSummary = loadedShards[0]?.meta.manualZones ?? {
      fileCount: 0,
      featureCount: 0,
      outOfBoundsCount: 0,
      files: [],
    };
    const manualCountByCategory = new Map<ZoneCategoryId, number>();
    for (const cat of DEFAULT_ZONE_CATEGORIES) {
      manualCountByCategory.set(cat.id, 0);
    }
    const loadedManual = await loadManualZonesDirectory(MANUAL_ZONES_DIR);
    let globalOutOfBoundsManualCount = 0;
    for (const cat of DEFAULT_ZONE_CATEGORIES) {
      manualCountByCategory.set(cat.id, loadedManual.byCategory[cat.id].length);
      const maxBuf = Math.max(
        cat.bufferMeters,
        ...mergedRegionsSubset.map(
          (r) => getEffectiveZoneRule(r.id, cat.id).bufferMeters,
        ),
      );
      for (const manualEntry of loadedManual.byCategory[cat.id]) {
        const checkPoly = featureToBufferedPolygon(manualEntry.feature, maxBuf);
        if (!checkPoly || !booleanIntersects(checkPoly, simplifiedBoundary)) {
          globalOutOfBoundsManualCount += 1;
          if (targetStates.length === STATE_IDS.length) {
            console.warn(
              `  [WARN] Manual zone #${manualEntry.featureIndex} ("${cat.id}") in "${manualEntry.sourceRelPath}" falls outside merged coverage!`,
            );
          }
        }
      }
    }

    for (const cat of DEFAULT_ZONE_CATEGORIES) {
      const rawOsmCount = loadedShards.reduce(
        (sum, s) => sum + (s.meta.seenOsmCountByCategory[cat.id] ?? 0),
        0,
      );
      const clippedCount = loadedShards.reduce(
        (sum, s) => sum + (s.meta.clippedPartsByCategory[cat.id] ?? 0),
        0,
      );
      totalRawOsmCount += rawOsmCount;
      totalZoneFeatures += clippedCount;
      categoryStats[cat.id] = {
        featureCount: clippedCount,
        rawOsmCount,
        manualCount: manualCountByCategory.get(cat.id) ?? 0,
        bufferMeters: cat.bufferMeters,
      };
    }

    const districtMetaEntries: DistrictMetaEntry[] = DISTRICTS.filter((d) =>
      allRegionMetaEntries.some((r) => r.districtId === d.id),
    ).map((d) => {
      const matching = allRegionMetaEntries.filter(
        (r) => r.districtId === d.id,
      );
      return {
        id: d.id,
        name: d.name,
        shortLabel: d.shortLabel,
        regionCount: matching.length,
        featureCount: matching.reduce((acc, r) => acc + r.featureCount, 0),
        fileSizeBytes: matching.reduce((acc, r) => acc + r.fileSizeBytes, 0),
      };
    });

    const totalZonesBytes = zonesPmTilesRes.outputBytes;
    const buildDurationSec = Number(
      ((Date.now() - startedAt) / 1000).toFixed(1),
    );

    const metaBase: Omit<GeodataMeta, "artifacts"> = {
      updatedAt,
      dataSource: DATA_SOURCE_ID,
      sourceAttribution: "© OpenStreetMap contributors (ODbL)",
      coverageSummary: coverageLabel,
      buildDurationSec,
      extracts: Array.from(extractById.values()),
      districts: districtMetaEntries,
      regions: allRegionMetaEntries,
      totals: {
        districtCount: districtMetaEntries.length,
        regionCount: allRegionMetaEntries.length,
        totalZoneFeatures,
        totalRawOsmCount,
        totalManualCount: loadedManual.totalFeatures,
        totalZonesBytes,
      },
      manualZones: {
        fileCount: loadedManual.totalFiles,
        featureCount: loadedManual.totalFeatures,
        outOfBoundsCount: globalOutOfBoundsManualCount,
        files: loadedManual.files,
      },
      categories: categoryStats,
    };

    const metaPath = path.join(OUTPUT_DIR, "meta.json");
    const draftArtifacts: GeodataArtifactsMeta = {
      zonesPmTilesBytes: zonesPmTilesRes.outputBytes,
      adminPmTilesBytes: adminPmTilesRes.outputBytes,
      regionsIndexBytes,
      metaBytes: 0,
    };
    const draftJson = `${JSON.stringify({ ...metaBase, artifacts: draftArtifacts }, null, 2)}\n`;
    const finalArtifacts: GeodataArtifactsMeta = {
      ...draftArtifacts,
      metaBytes: Buffer.byteLength(draftJson, "utf8"),
    };
    const finalMetaJson = `${JSON.stringify({ ...metaBase, artifacts: finalArtifacts }, null, 2)}\n`;
    // Stabilize metaBytes accurately
    const stabilizedArtifacts: GeodataArtifactsMeta = {
      ...draftArtifacts,
      metaBytes: Buffer.byteLength(finalMetaJson, "utf8"),
    };
    const finalMeta: GeodataMeta = {
      ...metaBase,
      artifacts: stabilizedArtifacts,
    };
    const stabilizedMetaJson = `${JSON.stringify(finalMeta, null, 2)}\n`;
    await writeFile(metaPath, stabilizedMetaJson, "utf8");

    if (CLI_CLEAN_LEGACY) {
      await rm(ZONES_LEGACY_DIR, { recursive: true, force: true });
      await rm(path.join(OUTPUT_DIR, "regions.geojson"), { force: true });
      await rm(path.join(OUTPUT_DIR, "boundary.geojson"), { force: true });
      await rm(path.join(OUTPUT_DIR, "mask.geojson"), { force: true });
      console.log("Removed legacy GeoJSON outputs (--clean-legacy).");
    }

    // Print chemical_industrial audit report
    const allChemical = loadedShards.flatMap((s) => s.meta.chemicalMatches);
    console.log("\n=== Read-Only chemical_industrial OSM Match Report ===");
    if (allChemical.length === 0) {
      console.log(
        `  No OpenStreetMap elements matched targeted chemical_industrial selectors (only verified manual-zones entries apply; ${manualSummary.featureCount} manual feature(s)).`,
      );
    } else {
      for (const m of allChemical) {
        console.log(
          `  - [${m.district} / ${m.regionName}] ${m.osmId} "${m.name}" (${m.tagsSummary})`,
        );
      }
    }

    samplePeakRss();
    const totalHybridBytes =
      stabilizedArtifacts.zonesPmTilesBytes +
      stabilizedArtifacts.adminPmTilesBytes +
      stabilizedArtifacts.regionsIndexBytes +
      stabilizedArtifacts.metaBytes;

    console.log(
      `\nHybrid PMTiles build completed in ${buildDurationSec.toFixed(1)}s!`,
    );
    console.log(
      `  zones.pmtiles      : ${(stabilizedArtifacts.zonesPmTilesBytes / 1024).toFixed(1).padStart(8)} KB`,
    );
    console.log(
      `  admin.pmtiles      : ${(stabilizedArtifacts.adminPmTilesBytes / 1024).toFixed(1).padStart(8)} KB`,
    );
    console.log(
      `  regions-index.json : ${(stabilizedArtifacts.regionsIndexBytes / 1024).toFixed(1).padStart(8)} KB`,
    );
    console.log(
      `  meta.json          : ${(stabilizedArtifacts.metaBytes / 1024).toFixed(1).padStart(8)} KB`,
    );
    console.log(
      `  TOTAL Hybrid Data  : ${(totalHybridBytes / 1024).toFixed(1).padStart(8)} KB (${(totalHybridBytes / (1024 * 1024)).toFixed(2)} MB)`,
    );
    console.log(
      `  Peak Process RSS   : ${formatMegabytes(peakRssBytes)} | Geometry repaired=${totalGeometryDiagnostics.repairedCount}, skipped=${totalGeometryDiagnostics.skippedCount}`,
    );
  } finally {
    if (KEEP_TEMP_DIR) {
      console.log(`[keep-temp] Preserved merge temp directory: ${mergeTempDir}`);
    } else {
      await rm(mergeTempDir, { recursive: true, force: true });
    }
  }
}

async function main(): Promise<void> {
  if (CLI_DISTRICT_WORKER) {
    await runDistrictWorkerCli();
    return;
  }

  const startedAt = Date.now();

  const osmiumVersion = CLI_MERGE_ONLY
    ? "osmium (skipped for --merge-only)"
    : await verifyOsmiumInstalled();
  const tippecanoeVersion = CLI_NO_MERGE
    ? "tippecanoe (skipped for --no-merge)"
    : await verifyTippecanoeInstalled();

  const targetStates = parseTargetStates(CLI_ARGS);
  logEffectiveRulesSummary(osmiumVersion, tippecanoeVersion, targetStates);

  if (CLI_MERGE_ONLY) {
    console.log(
      `\n[--merge-only] Merging existing state shards (${targetStates.join(", ")}) from ${BUILD_SHARDS_DIR}…`,
    );
    await mergeShardsToHybridPmTiles(targetStates, startedAt);
    return;
  }

  const activeStates = Array.from(new Set(REGIONS.map((r) => r.stateId)));
  const neededExtractIds = new Set<string>(
    targetStates.flatMap((sid) => resolveExtractIdsForState(sid, activeStates)),
  );
  const requiredExtracts = GEOFABRIK_EXTRACTS.filter((e) =>
    neededExtractIds.has(e.id),
  );

  const extracts = await ensureGeofabrikExtracts(requiredExtracts, {
    cacheDir: GEOFABRIK_CACHE_DIR,
    offline: CLI_OFFLINE,
    forceDownload: CLI_FORCE_DOWNLOAD,
  });

  const manualZones = await loadManualZonesDirectory(MANUAL_ZONES_DIR);
  console.log(
    `\nLoaded manual zones from data/manual-zones/: ${manualZones.totalFiles} file(s), ${manualZones.totalFeatures} feature(s).`,
  );

  for (const stateId of targetStates) {
    await buildStateShard(stateId, extracts, manualZones);
  }

  if (CLI_NO_MERGE) {
    console.log(
      `\n[--no-merge] Skipping PMTiles merge after building state shard(s): ${targetStates.join(", ")}.`,
    );
    return;
  }

  // Merge all target shards into final `public/data/` Hybrid PMTiles artifacts
  await mergeShardsToHybridPmTiles(targetStates, startedAt);
}

main().catch((error: unknown) => {
  console.error("Failed to build geodata:", error);
  process.exit(1);
});
