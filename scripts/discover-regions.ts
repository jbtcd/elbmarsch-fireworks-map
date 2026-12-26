/**
 * Pure TypeScript/Bun discovery CLI for administrative regions across
 * Hamburg (hh), Bremen (hb), Schleswig-Holstein (sh), and Niedersachsen (ni).
 *
 * Reads locally cached Geofabrik `.osm.pbf` extracts via `osmium-tool`
 * (zero Overpass API calls, zero Python dependencies), streams `geojsonseq`
 * line-by-line, resolves districts/regions/member municipalities via German
 * ARS (`de:regionalschluessel`) + spatial containment verification, checks
 * coastal-water & unincorporated residual gaps, and emits modular catalogs
 * under `src/config/catalog/<state>.generated.json`.
 */

import { createReadStream, existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import {
  area,
  bbox,
  booleanPointInPolygon,
  featureCollection,
  intersect,
  point,
  pointOnFeature,
  union,
} from "@turf/turf";
import type { Feature, GeoJsonProperties } from "geojson";
import {
  NI_INITIAL_DISTRICTS,
  NI_INITIAL_REGION_CATALOG,
  type OsmAdminLevel,
  type RegionKind,
} from "../src/config/catalog/ni-initial.catalog";
import {
  DEFAULT_GEOFABRIK_CACHE_DIR_RELATIVE,
  GEOFABRIK_EXTRACT_BY_ID,
  PRIMARY_EXTRACT_ID_BY_STATE,
} from "../src/config/data-source.config";
import {
  getStateById,
  isStateId,
  STATE_IDS,
  type StateId,
} from "../src/config/states.config";
import type { BoundaryGeometry } from "../src/types/zones";
import {
  readOsmPbfTimestamp,
  runOsmiumCommand,
  verifyOsmiumInstalled,
} from "./lib/geofabrik";
import { parseGeoJsonSeqLine } from "./lib/osm-selector";
import {
  assignCollisionFreeSlugs,
  bboxesOverlap2D,
  classifyDistrictKind,
  classifyRegionKind,
  filterCityStateBezirke,
  formatDistrictShortLabel,
  formatRegionDisplayName,
  type GeneratedRegionCatalogEntry,
  type GeneratedStateCatalog,
  parseGermanArs,
  type SlugCandidate,
  type SpatialAdminCandidate,
  toAsciiSlug,
} from "./lib/region-discovery";

const PROJECT_ROOT = process.cwd();
const CATALOG_OUTPUT_DIR = path.join(PROJECT_ROOT, "src", "config", "catalog");
const GEOFABRIK_CACHE_DIR = process.env.GEOFABRIK_CACHE_DIR?.trim()
  ? path.resolve(process.env.GEOFABRIK_CACHE_DIR.trim())
  : path.join(PROJECT_ROOT, DEFAULT_GEOFABRIK_CACHE_DIR_RELATIVE);

const HAMBURG_STATE_RELATION_ID = 62782;
const BERLIN_STATE_RELATION_ID = 62422;
/** Neuwerk island coordinate [lng, lat] — must be inside Hamburg-Mitte (r28971). */
const NEUWERK_PROBE: readonly [number, number] = [8.4992, 53.9219];
/** Berlin-Mitte coordinate [lng, lat] — must be inside Bezirk Mitte. */
const BERLIN_MITTE_PROBE: readonly [number, number] = [13.405, 52.52];

function getExtractFilenameForState(stateId: StateId): string {
  const extractId = PRIMARY_EXTRACT_ID_BY_STATE[stateId];
  const extract = GEOFABRIK_EXTRACT_BY_ID[extractId];
  if (!extract) {
    throw new Error(
      `No Geofabrik extract configured for state "${stateId}" (extractId="${extractId}").`,
    );
  }
  return extract.filename;
}

/**
 * Known coastal districts along the North Sea / Baltic Sea whose OSM
 * `admin_level=6` boundary relations may include territorial/coastal water
 * polygons (12-Seemeilen / Wattenmeer / Bodden / Ostsee) beyond land-based
 * `admin_level=8` municipalities.
 */
const KNOWN_COASTAL_DISTRICT_ARS: ReadonlySet<string> = new Set([
  // Schleswig-Holstein North Sea & Baltic Sea districts
  "01001", // Flensburg
  "01002", // Kiel
  "01003", // Lübeck
  "01051", // Kreis Dithmarschen
  "01054", // Kreis Nordfriesland
  "01055", // Kreis Ostholstein
  "01056", // Kreis Pinneberg (Helgoland + Elbe estuary)
  "01057", // Kreis Plön
  "01058", // Kreis Rendsburg-Eckernförde
  "01059", // Kreis Schleswig-Flensburg
  "01061", // Kreis Steinburg
  // Niedersachsen North Sea / Elbe / Weser / Jade / Ems coastal districts
  "03352", // Landkreis Cuxhaven
  "03359", // Landkreis Stade
  "03402", // Emden
  "03405", // Wilhelmshaven
  "03452", // Landkreis Aurich
  "03455", // Landkreis Friesland
  "03457", // Landkreis Leer
  "03461", // Landkreis Wesermarsch
  "03462", // Landkreis Wittmund
  // Mecklenburg-Vorpommern Baltic Sea / Bodden coastal districts
  "13003", // Rostock
  "13072", // Landkreis Rostock
  "13073", // Landkreis Vorpommern-Rügen
  "13074", // Landkreis Nordwestmecklenburg
  "13075", // Landkreis Vorpommern-Greifswald
]);

/**
 * Fallback official names for German Kreise/Landkreise whose `admin_level=6`
 * relation may be clipped at a Geofabrik single-state PBF border or lack an
 * explicit `de:regionalschluessel` tag in OSM while their child municipalities
 * carry the valid 5-digit ARS prefix.
 */
const KNOWN_DISTRICT_FALLBACK_NAMES: Readonly<Record<string, string>> = {
  "15084": "Burgenlandkreis",
} as const;

const VALID_ADMIN_LEVELS = new Set<OsmAdminLevel>(["4", "6", "7", "8", "9"]);

interface DistrictCompletenessDiagnostic {
  readonly stateId: StateId;
  readonly districtId: string;
  readonly districtName: string;
  readonly districtArs: string | null;
  readonly regionCount: number;
  readonly districtAreaKm2: number;
  readonly coveredAreaKm2: number;
  readonly coveragePct: number;
  readonly residualGapKm2: number;
  readonly isCoastalWaterSuspect: boolean;
  readonly note: string;
}

interface OverlapDiagnostic {
  readonly level7Name: string;
  readonly level7RelationId: number;
  readonly level7DistrictName: string;
  readonly level8Name: string;
  readonly level8RelationId: number;
  readonly level8DistrictName: string;
  readonly overlapAreaKm2: number;
}

interface StateCoastalWaterDiagnostic {
  readonly stateRelationId: number;
  readonly stateLevel4AreaKm2: number;
  readonly sumDistrictsAreaKm2: number;
  readonly coastalWaterAreaKm2: number;
}

interface StateDiscoveryResult {
  readonly catalog: GeneratedStateCatalog;
  readonly diagnostics: readonly DistrictCompletenessDiagnostic[];
  readonly coastalWaterSummary?: StateCoastalWaterDiagnostic;
  readonly overlaps: readonly OverlapDiagnostic[];
  readonly warnings: readonly string[];
  readonly neuwerkVerified?: boolean;
}

function readExistingCatalog(stateId: StateId): GeneratedStateCatalog | null {
  const catalogPath = path.join(CATALOG_OUTPUT_DIR, `${stateId}.generated.json`);
  if (!existsSync(catalogPath)) {
    return null;
  }
  try {
    return JSON.parse(readFileSync(catalogPath, "utf8")) as GeneratedStateCatalog;
  } catch {
    return null;
  }
}

function parseTargetStatesFromArgv(argv: readonly string[]): readonly StateId[] {
  const stateArg = argv.find((a) => a.startsWith("--state="));
  if (!stateArg) {
    return ["hh", "hb", "sh", "ni"];
  }

  const rawArg = stateArg.slice("--state=".length).trim().toLowerCase();
  if (rawArg === "all") {
    return [...STATE_IDS];
  }
  if (rawArg === "missing") {
    return STATE_IDS.filter((sid) => {
      const existing = readExistingCatalog(sid);
      return !existing || existing.regions.length === 0;
    });
  }

  const rawValues = rawArg
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  if (rawValues.length === 0) {
    throw new Error(
      `Invalid --state argument. Expected "all", "missing", or one or more of: ${STATE_IDS.join(", ")}`,
    );
  }

  const resolved: StateId[] = [];
  for (const val of rawValues) {
    if (!isStateId(val)) {
      throw new Error(
        `Unknown state "${val}". Valid values: all, missing, ${STATE_IDS.join(", ")}`,
      );
    }
    if (!resolved.includes(val)) {
      resolved.push(val);
    }
  }
  return resolved;
}

function isPolygonal(
  feature: Feature,
): feature is Feature<BoundaryGeometry, GeoJsonProperties> {
  return (
    feature.geometry !== null &&
    (feature.geometry.type === "Polygon" ||
      feature.geometry.type === "MultiPolygon")
  );
}

interface StreamedAdminRelations {
  readonly osmTimestamp: string | null;
  readonly byLevel: Readonly<Record<OsmAdminLevel, readonly SpatialAdminCandidate[]>>;
}

async function extractAdminRelationsFromPbf(
  pbfFilename: string,
  allowedArsPrefixes: ReadonlySet<string>,
  includeHamburgLevel9: boolean,
  tempDir: string,
): Promise<StreamedAdminRelations> {
  const pbfPath = path.join(GEOFABRIK_CACHE_DIR, pbfFilename);
  try {
    await stat(pbfPath);
  } catch {
    throw new Error(
      `Cached Geofabrik extract not found: ${pbfPath}\nEnsure .cache/geofabrik/ is populated (or set GEOFABRIK_CACHE_DIR).`,
    );
  }

  const osmTimestamp = await readOsmPbfTimestamp(pbfPath);
  const safeBase = pbfFilename.replace(/[^a-z0-9]/gi, "_");
  const filteredPbf = path.join(tempDir, `${safeBase}-admin.osm.pbf`);
  const exportConfig = path.join(tempDir, `${safeBase}-export.json`);
  const geojsonSeq = path.join(tempDir, `${safeBase}-admin.geojsonseq`);

  await runOsmiumCommand(
    [
      "tags-filter",
      "--no-progress",
      "-O",
      pbfPath,
      "r/boundary=administrative",
      "-o",
      filteredPbf,
    ],
    `tags-filter admin (${pbfFilename})`,
  );

  await writeFile(
    exportConfig,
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

  await runOsmiumCommand(
    [
      "export",
      filteredPbf,
      "-c",
      exportConfig,
      "-f",
      "geojsonseq",
      "--attributes=type,id",
      "--no-progress",
      "-O",
      "-o",
      geojsonSeq,
    ],
    `export admin geojsonseq (${pbfFilename})`,
  );

  await rm(filteredPbf, { force: true });

  const maps: Record<OsmAdminLevel, Map<number, SpatialAdminCandidate>> = {
    "4": new Map(),
    "6": new Map(),
    "7": new Map(),
    "8": new Map(),
    "9": new Map(),
  };

  const rl = readline.createInterface({
    input: createReadStream(geojsonSeq, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const parsed = parseGeoJsonSeqLine(line);
    if (!parsed || parsed.osmType !== "relation" || parsed.osmId === null) {
      continue;
    }
    if (!isPolygonal(parsed.feature)) {
      continue;
    }

    const props = parsed.properties;
    if (props.boundary !== "administrative") {
      continue;
    }

    const rawLevel =
      typeof props.admin_level === "string" ? props.admin_level.trim() : "";
    if (!VALID_ADMIN_LEVELS.has(rawLevel as OsmAdminLevel)) {
      continue;
    }
    const adminLevel = rawLevel as OsmAdminLevel;

    const rawName = typeof props.name === "string" ? props.name.trim() : "";
    if (rawName.length === 0) {
      continue;
    }

    const rawArs =
      typeof props["de:regionalschluessel"] === "string" &&
      props["de:regionalschluessel"].trim().length > 0
        ? props["de:regionalschluessel"].trim()
        : typeof props["de:amtlicher_gemeindeschluessel"] === "string" &&
            props["de:amtlicher_gemeindeschluessel"].trim().length > 0
          ? props["de:amtlicher_gemeindeschluessel"].trim()
          : null;
    const arsPrefix = rawArs && rawArs.length >= 2 ? rawArs.slice(0, 2) : null;

    const namePrefix =
      typeof props["name:prefix"] === "string"
        ? props["name:prefix"].trim()
        : null;
    const isUnincorporatedHint =
      adminLevel === "8" &&
      rawArs === null &&
      /gemeindefrei|gutsbezirk|forst/i.test(`${namePrefix ?? ""} ${rawName}`);

    // Early streaming filter so unrelated bordering states/countries are never retained in RAM.
    // Keep all admin_level=6 relations (tiny count per PBF) and untagged unincorporated
    // admin_level=8 candidates so spatial containment can recover missing ARS tags.
    const keepByArs = arsPrefix !== null && allowedArsPrefixes.has(arsPrefix);
    const keepByCityStateLevel9 = includeHamburgLevel9 && adminLevel === "9";
    const keepUntaggedDistrict = adminLevel === "6" && rawArs === null;
    if (
      !keepByArs &&
      !keepByCityStateLevel9 &&
      !keepUntaggedDistrict &&
      !isUnincorporatedHint
    ) {
      continue;
    }

    if (maps[adminLevel].has(parsed.osmId)) {
      continue;
    }

    maps[adminLevel].set(parsed.osmId, {
      osmRelationId: parsed.osmId,
      adminLevel,
      name: rawName,
      namePrefix: namePrefix && namePrefix.length > 0 ? namePrefix : null,
      ars: rawArs && rawArs.length > 0 ? rawArs : null,
      feature: parsed.feature,
      featureBbox: bbox(parsed.feature),
    });
  }

  await rm(geojsonSeq, { force: true });
  await rm(exportConfig, { force: true });

  return {
    osmTimestamp,
    byLevel: {
      "4": Array.from(maps["4"].values()),
      "6": Array.from(maps["6"].values()),
      "7": Array.from(maps["7"].values()),
      "8": Array.from(maps["8"].values()),
      "9": Array.from(maps["9"].values()),
    },
  };
}

function safeUnionGeometries(
  features: readonly Feature<BoundaryGeometry, GeoJsonProperties>[],
): Feature<BoundaryGeometry, GeoJsonProperties> | null {
  if (features.length === 0) {
    return null;
  }
  if (features.length === 1) {
    return features[0]!;
  }
  try {
    const merged = union(featureCollection([...features]));
    if (merged) {
      return merged;
    }
  } catch {
    // Fall back to pairwise union
  }

  let acc: Feature<BoundaryGeometry, GeoJsonProperties> | null = null;
  for (const feat of features) {
    if (!acc) {
      acc = feat;
      continue;
    }
    try {
      const next: Feature<BoundaryGeometry, GeoJsonProperties> | null = union(
        featureCollection([acc, feat]),
      );
      if (next) {
        acc = next;
      }
    } catch {
      // Skip degenerate pair in diagnostic computation
    }
  }
  return acc;
}

function computeDistrictCompleteness(params: {
  readonly stateId: StateId;
  readonly districtId: string;
  readonly districtName: string;
  readonly districtArs: string | null;
  readonly districtFeature: Feature<BoundaryGeometry, GeoJsonProperties>;
  readonly regionFeatures: readonly Feature<BoundaryGeometry, GeoJsonProperties>[];
}): DistrictCompletenessDiagnostic {
  const districtAreaKm2 = area(params.districtFeature) / 1_000_000;
  // Fast path: if regions are disjoint (partition), summing individual areas is accurate
  // within ~0.1%; only run heavier union+intersect when raw sum deviates or exceeds 100.5%.
  const sumRegionAreaKm2 = params.regionFeatures.reduce(
    (sum, feat) => sum + area(feat) / 1_000_000,
    0,
  );

  let coveredAreaKm2 = Math.min(districtAreaKm2, sumRegionAreaKm2);
  const rawPct =
    districtAreaKm2 > 0 ? (sumRegionAreaKm2 / districtAreaKm2) * 100 : 100;

  if (params.regionFeatures.length === 1 && Math.abs(rawPct - 100) < 0.05) {
    coveredAreaKm2 = districtAreaKm2;
  } else if (rawPct < 99.5 || rawPct > 100.5) {
    const merged = safeUnionGeometries(params.regionFeatures);
    if (merged) {
      try {
        const clipped = intersect(
          featureCollection<BoundaryGeometry>([merged, params.districtFeature]),
        );
        if (clipped) {
          coveredAreaKm2 = area(clipped) / 1_000_000;
        }
      } catch {
        // Keep area-sum approximation when intersect throws on complex coastlines
      }
    }
  }

  const coveragePct =
    districtAreaKm2 > 0 ? (coveredAreaKm2 / districtAreaKm2) * 100 : 0;
  const residualGapKm2 = Math.max(0, districtAreaKm2 - coveredAreaKm2);
  const districtPrefix5 = params.districtArs?.slice(0, 5) ?? "";
  const isCoastal = KNOWN_COASTAL_DISTRICT_ARS.has(districtPrefix5);
  const isCoastalWaterSuspect = isCoastal && residualGapKm2 >= 0.5;

  let note = "complete";
  if (isCoastalWaterSuspect) {
    note =
      "coastal admin_level=6 includes sea/tidal waters (Wattenmeer / 12-Seemeilen) beyond land municipalities";
  } else if (residualGapKm2 >= 0.5) {
    note =
      "inland residual gap (check unincorporated areas / Gutsbezirke such as Sachsenwald or Buchholz)";
  }

  return {
    stateId: params.stateId,
    districtId: params.districtId,
    districtName: params.districtName,
    districtArs: params.districtArs,
    regionCount: params.regionFeatures.length,
    districtAreaKm2,
    coveredAreaKm2,
    coveragePct,
    residualGapKm2,
    isCoastalWaterSuspect,
    note,
  };
}

function discoverHamburg(
  streamed: StreamedAdminRelations,
  reservedSlugs: ReadonlySet<string>,
): StateDiscoveryResult {
  const warnings: string[] = [];
  const hhState =
    streamed.byLevel["4"].find(
      (c) => c.osmRelationId === HAMBURG_STATE_RELATION_ID,
    ) ??
    streamed.byLevel["4"].find((c) => c.ars?.startsWith("02"));

  if (!hhState) {
    throw new Error(
      `Could not find Hamburg admin_level=4 relation (r${HAMBURG_STATE_RELATION_ID}) in hamburg-latest.osm.pbf.`,
    );
  }

  const bezirke = filterCityStateBezirke(streamed.byLevel["9"], hhState.feature);
  const excludedLevel9Count = streamed.byLevel["9"].length - bezirke.length;

  if (bezirke.length !== 7) {
    warnings.push(
      `Expected 7 Hamburg Bezirke inside r${hhState.osmRelationId}, found ${bezirke.length}.`,
    );
  }

  // Verify Neuwerk exclave lies inside Hamburg-Mitte
  const hhMitte = bezirke.find((b) => b.name === "Hamburg-Mitte");
  const neuwerkVerified = hhMitte
    ? booleanPointInPolygon(
        point([NEUWERK_PROBE[0], NEUWERK_PROBE[1]]),
        hhMitte.feature,
      )
    : false;
  if (!neuwerkVerified) {
    warnings.push(
      "Neuwerk probe [8.4992, 53.9219] was NOT detected inside Hamburg-Mitte geometry.",
    );
  }

  // Disambiguate HH Bezirke cleanly against NI slugs (notably Bezirk Harburg vs LK Harburg)
  const preservedHh = new Map<number, string>();
  const candidates: SlugCandidate[] = bezirke.map((b) => ({
    osmRelationId: b.osmRelationId,
    rawBaseName: b.name,
    districtSlug: "hh",
    stateId: "hh",
  }));

  const slugMap = assignCollisionFreeSlugs(candidates, preservedHh, reservedSlugs);

  const regions: GeneratedRegionCatalogEntry[] = bezirke.map((bezirk) => {
    const { name, shortLabel } = formatRegionDisplayName({
      rawName: bezirk.name,
      namePrefix: bezirk.namePrefix,
      kind: "bezirk",
    });
    return {
      id: slugMap.get(bezirk.osmRelationId)!,
      stateId: "hh",
      districtId: "hamburg",
      districtKind: "stadtstaat",
      districtName: "Freie und Hansestadt Hamburg",
      districtShortLabel: "Hamburg",
      kind: "bezirk",
      name,
      shortLabel,
      osmRelationId: bezirk.osmRelationId,
      osmAdminLevel: "9",
    };
  });

  const diag = computeDistrictCompleteness({
    stateId: "hh",
    districtId: "hamburg",
    districtName: "Freie und Hansestadt Hamburg",
    districtArs: hhState.ars,
    districtFeature: hhState.feature,
    regionFeatures: bezirke.map((b) => b.feature),
  });

  if (excludedLevel9Count > 0) {
    warnings.push(
      `Excluded ${excludedLevel9Count} non-Hamburg admin_level=9 relation(s) outside r${hhState.osmRelationId}.`,
    );
  }

  const stateCfg = getStateById("hh");
  const hhAreaKm2 = area(hhState.feature) / 1_000_000;
  return {
    catalog: {
      stateId: "hh",
      stateName: stateCfg.name,
      arsPrefix: stateCfg.arsPrefix,
      osmExtractFilename: getExtractFilenameForState("hh"),
      osmTimestamp: streamed.osmTimestamp,
      districtCount: 1,
      regionCount: regions.length,
      regions,
    },
    diagnostics: [diag],
    coastalWaterSummary: {
      stateRelationId: hhState.osmRelationId,
      stateLevel4AreaKm2: hhAreaKm2,
      sumDistrictsAreaKm2: diag.coveredAreaKm2,
      // Hamburg r62782 & Hamburg-Mitte r28971 both include ~221 km² of Nationalpark Hamburgisches Wattenmeer around Neuwerk
      coastalWaterAreaKm2: Math.max(0, hhAreaKm2 - 755.1),
    },
    overlaps: [],
    warnings,
    neuwerkVerified,
  };
}

function discoverBerlin(
  streamed: StreamedAdminRelations,
  reservedSlugs: ReadonlySet<string>,
): StateDiscoveryResult {
  const warnings: string[] = [];
  const beState =
    streamed.byLevel["4"].find(
      (c) => c.osmRelationId === BERLIN_STATE_RELATION_ID,
    ) ??
    streamed.byLevel["4"].find((c) => c.ars?.startsWith("11"));

  if (!beState) {
    throw new Error(
      `Could not find Berlin admin_level=4 relation (r${BERLIN_STATE_RELATION_ID}) in berlin-latest.osm.pbf.`,
    );
  }

  const bezirke = filterCityStateBezirke(streamed.byLevel["9"], beState.feature);
  const excludedLevel9Count = streamed.byLevel["9"].length - bezirke.length;

  if (bezirke.length !== 12) {
    warnings.push(
      `Expected 12 Berlin Bezirke inside r${beState.osmRelationId}, found ${bezirke.length}.`,
    );
  }

  const beMitte = bezirke.find((b) => b.name === "Mitte");
  const mitteVerified = beMitte
    ? booleanPointInPolygon(
        point([BERLIN_MITTE_PROBE[0], BERLIN_MITTE_PROBE[1]]),
        beMitte.feature,
      )
    : false;
  if (!mitteVerified) {
    warnings.push(
      "Berlin-Mitte probe [13.405, 52.52] was NOT detected inside Bezirk Mitte geometry.",
    );
  }

  const candidates: SlugCandidate[] = bezirke.map((b) => ({
    osmRelationId: b.osmRelationId,
    rawBaseName: b.name,
    districtSlug: "be",
    stateId: "be",
  }));

  const slugMap = assignCollisionFreeSlugs(candidates, new Map(), reservedSlugs);

  const regions: GeneratedRegionCatalogEntry[] = bezirke.map((bezirk) => {
    const { name, shortLabel } = formatRegionDisplayName({
      rawName: bezirk.name,
      namePrefix: bezirk.namePrefix,
      kind: "bezirk",
    });
    return {
      id: slugMap.get(bezirk.osmRelationId)!,
      stateId: "be",
      districtId: "berlin",
      districtKind: "stadtstaat",
      districtName: "Berlin",
      districtShortLabel: "Berlin",
      kind: "bezirk",
      name,
      shortLabel,
      osmRelationId: bezirk.osmRelationId,
      osmAdminLevel: "9",
    };
  });

  const diag = computeDistrictCompleteness({
    stateId: "be",
    districtId: "berlin",
    districtName: "Berlin",
    districtArs: beState.ars,
    districtFeature: beState.feature,
    regionFeatures: bezirke.map((b) => b.feature),
  });

  if (excludedLevel9Count > 0) {
    warnings.push(
      `Excluded ${excludedLevel9Count} non-Berlin admin_level=9 relation(s) outside r${beState.osmRelationId}.`,
    );
  }

  const stateCfg = getStateById("be");
  return {
    catalog: {
      stateId: "be",
      stateName: stateCfg.name,
      arsPrefix: stateCfg.arsPrefix,
      osmExtractFilename: getExtractFilenameForState("be"),
      osmTimestamp: streamed.osmTimestamp,
      districtCount: 1,
      regionCount: regions.length,
      regions,
    },
    diagnostics: [diag],
    overlaps: [],
    warnings,
  };
}

function discoverBremen(
  streamed: StreamedAdminRelations,
  reservedSlugs: ReadonlySet<string>,
): StateDiscoveryResult {
  const warnings: string[] = [];
  const hbCities = streamed.byLevel["6"]
    .filter((c) => c.ars?.startsWith("04"))
    .sort((a, b) => a.name.localeCompare(b.name, "de"));

  if (hbCities.length !== 2) {
    warnings.push(
      `Expected 2 Bremen cities (ARS 04, admin_level=6), found ${hbCities.length}.`,
    );
  }

  const slugCandidates: SlugCandidate[] = hbCities.map((city) => ({
    osmRelationId: city.osmRelationId,
    rawBaseName: city.name,
    districtSlug: toAsciiSlug(city.name),
    stateId: "hb",
  }));
  const slugMap = assignCollisionFreeSlugs(
    slugCandidates,
    new Map(),
    reservedSlugs,
  );

  const regions: GeneratedRegionCatalogEntry[] = [];
  const diagnostics: DistrictCompletenessDiagnostic[] = [];

  for (const city of hbCities) {
    const id = slugMap.get(city.osmRelationId)!;
    const { name, shortLabel } = formatRegionDisplayName({
      rawName: city.name,
      namePrefix: city.namePrefix,
      kind: "kreisfreie_stadt",
    });

    regions.push({
      id,
      stateId: "hb",
      districtId: id,
      districtKind: "kreisfreie_stadt",
      districtName: name,
      districtShortLabel: shortLabel,
      kind: "kreisfreie_stadt",
      name,
      shortLabel,
      osmRelationId: city.osmRelationId,
      osmAdminLevel: "6",
      ...(city.ars ? { ars: city.ars } : {}),
    });

    diagnostics.push(
      computeDistrictCompleteness({
        stateId: "hb",
        districtId: id,
        districtName: name,
        districtArs: city.ars,
        districtFeature: city.feature,
        regionFeatures: [city.feature],
      }),
    );
  }

  const stateCfg = getStateById("hb");
  return {
    catalog: {
      stateId: "hb",
      stateName: stateCfg.name,
      arsPrefix: stateCfg.arsPrefix,
      osmExtractFilename: getExtractFilenameForState("hb"),
      osmTimestamp: streamed.osmTimestamp,
      districtCount: hbCities.length,
      regionCount: regions.length,
      regions,
    },
    diagnostics,
    overlaps: [],
    warnings,
  };
}

function discoverTerritorialState(params: {
  readonly stateId: Exclude<StateId, "hh" | "hb" | "be">;
  readonly streamed: StreamedAdminRelations;
  readonly preservedDistrictSlugs: ReadonlyMap<number, string>;
  readonly preservedRegionSlugs: ReadonlyMap<number, string>;
  readonly preservedRegionMeta: ReadonlyMap<
    number,
    { readonly name: string; readonly shortLabel: string; readonly kind: RegionKind }
  >;
  readonly reservedSlugs: ReadonlySet<string>;
}): StateDiscoveryResult {
  const {
    stateId,
    streamed,
    preservedDistrictSlugs,
    preservedRegionSlugs,
    preservedRegionMeta,
    reservedSlugs,
  } = params;
  const stateCfg = getStateById(stateId);
  const prefix = stateCfg.arsPrefix;
  const warnings: string[] = [];

  const stateLevel4ForFilter = streamed.byLevel["4"].find(
    (c) => c.ars === prefix || c.ars?.startsWith(prefix),
  );

  const level7 = streamed.byLevel["7"]
    .filter((c) => c.ars?.startsWith(prefix))
    .sort((a, b) => a.name.localeCompare(b.name, "de"));
  const level8 = streamed.byLevel["8"]
    .filter((c) => c.ars?.startsWith(prefix))
    .sort((a, b) => a.name.localeCompare(b.name, "de"));

  // Recover any admin_level=6 district inside the state whose OSM relation lacked an ARS tag
  // by inferring its 5-digit ARS prefix from the admin_level=7/8 children contained inside it.
  const taggedLevel6 = streamed.byLevel["6"].filter((c) =>
    c.ars?.startsWith(prefix),
  );
  const taggedArs5 = new Set(
    taggedLevel6
      .map((d) => parseGermanArs(d.ars)?.districtPrefix)
      .filter((x): x is string => Boolean(x)),
  );
  const recoveredLevel6: SpatialAdminCandidate[] = [];

  for (const untagged of streamed.byLevel["6"].filter((c) => c.ars === null)) {
    if (
      stateLevel4ForFilter &&
      (!bboxesOverlap2D(untagged.featureBbox, stateLevel4ForFilter.featureBbox) ||
        !booleanPointInPolygon(
          pointOnFeature(untagged.feature),
          stateLevel4ForFilter.feature,
        ))
    ) {
      continue;
    }
    const childArsCounts = new Map<string, number>();
    for (const child of [...level7, ...level8]) {
      if (!bboxesOverlap2D(child.featureBbox, untagged.featureBbox)) continue;
      if (booleanPointInPolygon(pointOnFeature(child.feature), untagged.feature)) {
        const a5 = parseGermanArs(child.ars)?.districtPrefix;
        if (a5 && !taggedArs5.has(a5)) {
          childArsCounts.set(a5, (childArsCounts.get(a5) ?? 0) + 1);
        }
      }
    }
    let bestArs5: string | null = null;
    let bestCount = 0;
    for (const [a5, count] of childArsCounts.entries()) {
      if (count > bestCount) {
        bestArs5 = a5;
        bestCount = count;
      }
    }
    if (bestArs5) {
      taggedArs5.add(bestArs5);
      recoveredLevel6.push({ ...untagged, ars: bestArs5 });
      warnings.push(
        `Recovered untagged admin_level=6 relation/${untagged.osmRelationId} ("${untagged.name}") as ARS ${bestArs5} from ${bestCount} contained child region(s).`,
      );
    }
  }

  // Synthesize a district if its admin_level=6 relation was clipped/missing from the PBF
  // while its child admin_level=7/8 relations are present (e.g., border districts like Burgenlandkreis).
  const childByMissingArs5 = new Map<string, SpatialAdminCandidate[]>();
  for (const child of [...level7, ...level8]) {
    const a5 = parseGermanArs(child.ars)?.districtPrefix;
    if (a5 && !taggedArs5.has(a5)) {
      const list = childByMissingArs5.get(a5) ?? [];
      list.push(child);
      childByMissingArs5.set(a5, list);
    }
  }
  for (const [missingArs5, children] of childByMissingArs5.entries()) {
    const unioned = safeUnionGeometries(children.map((c) => c.feature));
    if (!unioned) continue;
    const fallbackName =
      KNOWN_DISTRICT_FALLBACK_NAMES[missingArs5] ??
      `Landkreis (ARS ${missingArs5})`;
    const syntheticRelId = -Number(missingArs5);
    taggedArs5.add(missingArs5);
    recoveredLevel6.push({
      osmRelationId: syntheticRelId,
      adminLevel: "6",
      name: fallbackName,
      namePrefix: null,
      ars: missingArs5,
      feature: unioned,
      featureBbox: bbox(unioned),
    });
    warnings.push(
      `Synthesized missing admin_level=6 district "${fallbackName}" (ARS ${missingArs5}) from ${children.length} child relation(s) because its boundary relation was absent from the PBF.`,
    );
  }

  const level6 = [...taggedLevel6, ...recoveredLevel6].sort((a, b) =>
    a.name.localeCompare(b.name, "de"),
  );

  // Build district registry indexed by 5-digit ARS prefix
  const districtSlugCandidates: SlugCandidate[] = level6.map((d) => ({
    osmRelationId: d.osmRelationId,
    rawBaseName: d.name,
    districtSlug: stateId,
    stateId,
  }));
  const districtSlugByRelId = assignCollisionFreeSlugs(
    districtSlugCandidates,
    preservedDistrictSlugs,
  );

  interface ResolvedDistrict {
    readonly id: string;
    readonly ars5: string;
    readonly kind: ReturnType<typeof classifyDistrictKind>;
    readonly name: string;
    readonly shortLabel: string;
    readonly candidate: SpatialAdminCandidate;
  }

  const districtByArs5 = new Map<string, ResolvedDistrict>();
  const resolvedDistricts: ResolvedDistrict[] = [];

  for (const d of level6) {
    const parsedArs = parseGermanArs(d.ars);
    const ars5 = parsedArs?.districtPrefix;
    if (!ars5) {
      warnings.push(
        `Skipping admin_level=6 relation/${d.osmRelationId} ("${d.name}") with invalid ARS "${d.ars}".`,
      );
      continue;
    }

    const districtKind = classifyDistrictKind({
      stateId,
      name: d.name,
      ars: parsedArs,
      adminLevel: "6",
    });

    const preservedDist = NI_INITIAL_DISTRICTS.find(
      (x) => x.osmRelationId === d.osmRelationId,
    );
    const name = preservedDist?.name ?? d.name;
    const shortLabel =
      preservedDist?.shortLabel ?? formatDistrictShortLabel(name, districtKind);
    const id = districtSlugByRelId.get(d.osmRelationId)!;

    const entry: ResolvedDistrict = {
      id,
      ars5,
      kind: districtKind,
      name,
      shortLabel,
      candidate: d,
    };
    districtByArs5.set(ars5, entry);
    resolvedDistricts.push(entry);
  }

  // Group admin_level=8 member municipalities by 9-digit Gemeindeverband ARS
  const level7ByArs9 = new Map<string, SpatialAdminCandidate>();
  for (const v of level7) {
    const parsedArs = parseGermanArs(v.ars);
    if (parsedArs?.gemeindeverbandPrefix) {
      level7ByArs9.set(parsedArs.gemeindeverbandPrefix, v);
    } else {
      warnings.push(
        `admin_level=7 relation/${v.osmRelationId} ("${v.name}") has missing/short ARS "${v.ars}".`,
      );
    }
  }

  const membersByArs9 = new Map<string, string[]>();
  const standaloneLevel8: SpatialAdminCandidate[] = [];

  for (const m of level8) {
    const parsedArs = parseGermanArs(m.ars);
    const ars9 = parsedArs?.gemeindeverbandPrefix;
    if (ars9 && level7ByArs9.has(ars9)) {
      const list = membersByArs9.get(ars9) ?? [];
      list.push(m.name);
      membersByArs9.set(ars9, list);
    } else {
      standaloneLevel8.push(m);
    }
  }

  // Kreisfreie Städte exist at admin_level=6 and are NOT duplicated at admin_level=8
  const level8ArsSet = new Set(level8.map((m) => m.ars).filter(Boolean));
  const kreisfreieLevel6 = resolvedDistricts.filter(
    (d) =>
      d.kind === "kreisfreie_stadt" &&
      (!d.candidate.ars || !level8ArsSet.has(d.candidate.ars)),
  );

  interface PendingRegion {
    readonly district: ResolvedDistrict;
    readonly candidate: SpatialAdminCandidate;
    readonly kind: RegionKind;
    readonly name: string;
    readonly shortLabel: string;
    readonly memberMunicipalityNames?: readonly string[];
  }

  const pendingRegions: PendingRegion[] = [];

  // 1. Kreisfreie Städte (admin_level=6)
  for (const kf of kreisfreieLevel6) {
    const { name, shortLabel } = formatRegionDisplayName({
      rawName: kf.candidate.name,
      namePrefix: kf.candidate.namePrefix,
      kind: "kreisfreie_stadt",
    });
    pendingRegions.push({
      district: kf,
      candidate: kf.candidate,
      kind: "kreisfreie_stadt",
      name,
      shortLabel,
    });
  }

  // 2. Samtgemeinden (NI) & Ämter (SH) (admin_level=7)
  for (const v of level7) {
    const parsedArs = parseGermanArs(v.ars);
    const ars5 = parsedArs?.districtPrefix;
    let parentDistrict = ars5 ? districtByArs5.get(ars5) : undefined;

    if (!parentDistrict) {
      // Spatial fallback if ARS district prefix didn't match
      const probe = pointOnFeature(v.feature);
      parentDistrict = resolvedDistricts.find(
        (d) =>
          bboxesOverlap2D(v.featureBbox, d.candidate.featureBbox) &&
          booleanPointInPolygon(probe, d.candidate.feature),
      );
    }

    if (!parentDistrict) {
      warnings.push(
        `Could not resolve parent district for admin_level=7 relation/${v.osmRelationId} ("${v.name}", ARS=${v.ars}).`,
      );
      continue;
    }

    const legacy = preservedRegionMeta.get(v.osmRelationId);
    const kind =
      legacy?.kind ??
      classifyRegionKind({
        stateId,
        adminLevel: "7",
        rawName: v.name,
        namePrefix: v.namePrefix,
        ars: parsedArs,
      });
    const formatted = formatRegionDisplayName({
      rawName: v.name,
      namePrefix: v.namePrefix,
      kind,
    });

    const ars9 = parsedArs?.gemeindeverbandPrefix;
    const members = ars9
      ? Array.from(new Set(membersByArs9.get(ars9) ?? [])).sort((a, b) =>
          a.localeCompare(b, "de"),
        )
      : [];

    if (members.length === 0) {
      warnings.push(
        `admin_level=7 relation/${v.osmRelationId} ("${v.name}", ARS=${v.ars}) matched 0 admin_level=8 member municipalities.`,
      );
    }

    pendingRegions.push({
      district: parentDistrict,
      candidate: v,
      kind,
      name: legacy?.name ?? formatted.name,
      shortLabel: legacy?.shortLabel ?? formatted.shortLabel,
      memberMunicipalityNames: members,
    });
  }

  // 3. Standalone admin_level=8 municipalities, cities & unincorporated areas
  for (const m of standaloneLevel8) {
    const parsedArs = parseGermanArs(m.ars);
    const ars5 = parsedArs?.districtPrefix;
    let parentDistrict = ars5 ? districtByArs5.get(ars5) : undefined;

    if (!parentDistrict) {
      const probe = pointOnFeature(m.feature);
      parentDistrict = resolvedDistricts.find(
        (d) =>
          bboxesOverlap2D(m.featureBbox, d.candidate.featureBbox) &&
          booleanPointInPolygon(probe, d.candidate.feature),
      );
    }

    if (!parentDistrict) {
      warnings.push(
        `Could not resolve parent district for standalone admin_level=8 relation/${m.osmRelationId} ("${m.name}", ARS=${m.ars}).`,
      );
      continue;
    }

    const legacy = preservedRegionMeta.get(m.osmRelationId);
    const kind =
      legacy?.kind ??
      classifyRegionKind({
        stateId,
        adminLevel: "8",
        rawName: m.name,
        namePrefix: m.namePrefix,
        ars: parsedArs,
      });
    const formatted = formatRegionDisplayName({
      rawName: m.name,
      namePrefix: m.namePrefix,
      kind,
    });

    pendingRegions.push({
      district: parentDistrict,
      candidate: m,
      kind,
      name: legacy?.name ?? formatted.name,
      shortLabel: legacy?.shortLabel ?? formatted.shortLabel,
    });
  }

  // Assign collision-free slugs preserving all existing NI legacy slugs
  const regionSlugCandidates: SlugCandidate[] = pendingRegions.map((p) => ({
    osmRelationId: p.candidate.osmRelationId,
    rawBaseName: p.shortLabel,
    districtSlug: p.district.id,
    stateId,
  }));
  const slugByRelId = assignCollisionFreeSlugs(
    regionSlugCandidates,
    preservedRegionSlugs,
    reservedSlugs,
  );

  // Sort deterministically by districtName, then region shortLabel
  const sortedPending = [...pendingRegions].sort((a, b) => {
    const dCmp = a.district.name.localeCompare(b.district.name, "de");
    if (dCmp !== 0) return dCmp;
    const sCmp = a.shortLabel.localeCompare(b.shortLabel, "de");
    if (sCmp !== 0) return sCmp;
    return a.candidate.osmRelationId - b.candidate.osmRelationId;
  });

  const regions: GeneratedRegionCatalogEntry[] = sortedPending.map((item) => ({
    id: slugByRelId.get(item.candidate.osmRelationId)!,
    stateId,
    districtId: item.district.id,
    districtKind: item.district.kind,
    districtName: item.district.name,
    districtShortLabel: item.district.shortLabel,
    kind: item.kind,
    name: item.name,
    shortLabel: item.shortLabel,
    osmRelationId: item.candidate.osmRelationId,
    osmAdminLevel: item.candidate.adminLevel,
    ...(item.candidate.ars ? { ars: item.candidate.ars } : {}),
    ...(item.memberMunicipalityNames
      ? { memberMunicipalityNames: item.memberMunicipalityNames }
      : {}),
  }));

  // Per-district completeness & coastal-water / Gutsbezirk gap check
  const featuresByDistrictId = new Map<
    string,
    Feature<BoundaryGeometry, GeoJsonProperties>[]
  >();
  for (const item of sortedPending) {
    const list = featuresByDistrictId.get(item.district.id) ?? [];
    list.push(item.candidate.feature);
    featuresByDistrictId.set(item.district.id, list);
  }

  const diagnostics: DistrictCompletenessDiagnostic[] = resolvedDistricts.map(
    (d) =>
      computeDistrictCompleteness({
        stateId,
        districtId: d.id,
        districtName: d.name,
        districtArs: d.candidate.ars,
        districtFeature: d.candidate.feature,
        regionFeatures: featuresByDistrictId.get(d.id) ?? [],
      }),
  );

  // Detect any geometric overlaps between admin_level=7 (Samtgemeinden/Ämter)
  // and standalone admin_level=8 municipalities (e.g., cross-district SH Amt
  // memberships like Bosau / Tangstedt or missing enclave holes like Bargteheide).
  const overlaps: OverlapDiagnostic[] = [];
  const level7Pending = sortedPending.filter(
    (p) => p.candidate.adminLevel === "7",
  );
  const standalone8Pending = sortedPending.filter(
    (p) => p.candidate.adminLevel === "8",
  );

  for (const a7 of level7Pending) {
    for (const s8 of standalone8Pending) {
      if (!bboxesOverlap2D(a7.candidate.featureBbox, s8.candidate.featureBbox)) {
        continue;
      }
      try {
        const ov = intersect(
          featureCollection<BoundaryGeometry>([
            a7.candidate.feature,
            s8.candidate.feature,
          ]),
        );
        if (ov) {
          const ovKm2 = area(ov) / 1_000_000;
          if (ovKm2 >= 0.5) {
            overlaps.push({
              level7Name: a7.name,
              level7RelationId: a7.candidate.osmRelationId,
              level7DistrictName: a7.district.name,
              level8Name: s8.name,
              level8RelationId: s8.candidate.osmRelationId,
              level8DistrictName: s8.district.name,
              overlapAreaKm2: ovKm2,
            });
          }
        }
      } catch {
        // Ignore degenerate overlap check
      }
    }
  }

  // Compare state admin_level=4 area against sum of land-based admin_level=6 districts
  // to quantify coastal/territorial water polygons (12-Seemeilen / Wattenmeer / Ostsee).
  const stateLevel4 = streamed.byLevel["4"].find((c) => c.ars === prefix);
  const sumDistrictsAreaKm2 = diagnostics.reduce(
    (sum, d) => sum + d.districtAreaKm2,
    0,
  );
  const coastalWaterSummary: StateCoastalWaterDiagnostic | undefined =
    stateLevel4
      ? (() => {
          const stateAreaKm2 = area(stateLevel4.feature) / 1_000_000;
          return {
            stateRelationId: stateLevel4.osmRelationId,
            stateLevel4AreaKm2: stateAreaKm2,
            sumDistrictsAreaKm2,
            coastalWaterAreaKm2: Math.max(0, stateAreaKm2 - sumDistrictsAreaKm2),
          };
        })()
      : undefined;

  return {
    catalog: {
      stateId,
      stateName: stateCfg.name,
      arsPrefix: stateCfg.arsPrefix,
      osmExtractFilename: getExtractFilenameForState(stateId),
      osmTimestamp: streamed.osmTimestamp,
      districtCount: resolvedDistricts.length,
      regionCount: regions.length,
      regions,
    },
    diagnostics,
    ...(coastalWaterSummary ? { coastalWaterSummary } : {}),
    overlaps,
    warnings,
  };
}

function printStateSummary(
  result: StateDiscoveryResult,
  fileSizeBytes: number,
): void {
  const { catalog, diagnostics, coastalWaterSummary, overlaps, warnings } =
    result;
  const countsByKind = new Map<RegionKind, number>();
  for (const r of catalog.regions) {
    countsByKind.set(r.kind, (countsByKind.get(r.kind) ?? 0) + 1);
  }
  const kindSummary = Array.from(countsByKind.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${k}=${n}`)
    .join(", ");

  console.log(
    `\n=== ${catalog.stateId.toUpperCase()} — ${catalog.stateName} (ARS ${catalog.arsPrefix}) ===`,
  );
  console.log(
    `  Extract: ${catalog.osmExtractFilename} (OSM timestamp: ${catalog.osmTimestamp ?? "unknown"})`,
  );
  console.log(
    `  Output:  src/config/catalog/${catalog.stateId}.generated.json (${(fileSizeBytes / 1024).toFixed(1)} KB)`,
  );
  console.log(
    `  Counts:  ${catalog.districtCount} district(s), ${catalog.regionCount} region(s) [${kindSummary}]`,
  );

  if (result.neuwerkVerified !== undefined) {
    console.log(
      `  Neuwerk exclave inside Hamburg-Mitte: ${result.neuwerkVerified ? "VERIFIED" : "MISSING!"}`,
    );
  }

  if (coastalWaterSummary && coastalWaterSummary.coastalWaterAreaKm2 >= 10) {
    if (catalog.stateId === "hh") {
      console.log(
        `  Coastal water note: r${coastalWaterSummary.stateRelationId} (${coastalWaterSummary.stateLevel4AreaKm2.toFixed(1)} km²) and Bezirk Hamburg-Mitte include ~${coastalWaterSummary.coastalWaterAreaKm2.toFixed(0)} km² of North Sea Wattenmeer around Neuwerk.`,
      );
    } else {
      console.log(
        `  Coastal water flag (admin_level=4 vs admin_level=6): state r${coastalWaterSummary.stateRelationId} = ${coastalWaterSummary.stateLevel4AreaKm2.toFixed(1)} km² vs. sum(admin_level=6) = ${coastalWaterSummary.sumDistrictsAreaKm2.toFixed(1)} km² (+${coastalWaterSummary.coastalWaterAreaKm2.toFixed(1)} km² coastal/territorial waters on admin_level=4 — run Prompt 5 completeness against admin_level=6, not admin_level=4).`,
      );
    }
  }

  const coastalFlags = diagnostics.filter((d) => d.isCoastalWaterSuspect);
  const inlandGaps = diagnostics.filter(
    (d) => !d.isCoastalWaterSuspect && d.residualGapKm2 >= 0.5,
  );

  if (coastalFlags.length > 0) {
    console.log(
      `  District-level coastal water flags (${coastalFlags.length}):`,
    );
    for (const c of coastalFlags) {
      console.log(
        `    - ${c.districtName.padEnd(28)} : land ${c.coveredAreaKm2.toFixed(1).padStart(7)} / ${c.districtAreaKm2.toFixed(1).padStart(7)} km² (${c.coveragePct.toFixed(2)}%, gap ${c.residualGapKm2.toFixed(1)} km²)`,
      );
    }
  }

  if (inlandGaps.length > 0) {
    console.log(
      `  Inland residual gaps (${inlandGaps.length} district(s) >= 0.5 km²):`,
    );
    for (const g of inlandGaps) {
      console.log(
        `    - ${g.districtName.padEnd(28)} : covered ${g.coveredAreaKm2.toFixed(1).padStart(7)} / ${g.districtAreaKm2.toFixed(1).padStart(7)} km² (${g.coveragePct.toFixed(2)}%, residual gap ${g.residualGapKm2.toFixed(2)} km²) — ${g.note}`,
      );
    }
  } else {
    console.log("  District completeness gaps (>= 0.5 km²): none (100% land coverage against admin_level=6/4).");
  }

  if (overlaps.length > 0) {
    console.log(
      `  Admin level 7 vs. standalone level 8 overlaps (${overlaps.length} — clip in Prompt 3/5 to prevent duplicate zone coverage):`,
    );
    for (const ov of overlaps) {
      console.log(
        `    - ${ov.level7Name} (r${ov.level7RelationId}, ${ov.level7DistrictName}) overlaps ${ov.level8Name} (r${ov.level8RelationId}, ${ov.level8DistrictName}) by ${ov.overlapAreaKm2.toFixed(2)} km²`,
      );
    }
  }

  if (warnings.length > 0) {
    console.log("  Notes / warnings:");
    for (const w of warnings) {
      console.log(`    * ${w}`);
    }
  }
}

async function main(): Promise<void> {
  const startedAt = Date.now();
  const osmiumVersion = await verifyOsmiumInstalled();
  const targetStates = parseTargetStatesFromArgv(process.argv.slice(2));
  if (targetStates.length === 0) {
    console.log("No target states to discover (all catalogs are already populated).");
    return;
  }

  console.log(`Region discovery via ${osmiumVersion}`);
  console.log(`Cache dir: ${GEOFABRIK_CACHE_DIR}`);
  console.log(`Target states: ${targetStates.join(", ")}`);

  await mkdir(CATALOG_OUTPUT_DIR, { recursive: true });

  // Preserved legacy NI slugs so all 48 existing regions & 4 districts match identically
  const preservedNiDistrictSlugs = new Map<number, string>(
    NI_INITIAL_DISTRICTS.filter((d) => d.osmRelationId !== undefined).map(
      (d) => [d.osmRelationId!, d.id],
    ),
  );
  const preservedNiRegionSlugs = new Map<number, string>(
    NI_INITIAL_REGION_CATALOG.filter((r) => r.osmRelationId !== undefined).map(
      (r) => [r.osmRelationId!, r.id],
    ),
  );
  const preservedNiRegionMeta = new Map<
    number,
    { readonly name: string; readonly shortLabel: string; readonly kind: RegionKind }
  >(
    NI_INITIAL_REGION_CATALOG.filter((r) => r.osmRelationId !== undefined).map(
      (r) => [
        r.osmRelationId!,
        { name: r.name, shortLabel: r.shortLabel, kind: r.kind },
      ],
    ),
  );

  // Reserve NI's 48 active region slugs AND 4 active district IDs (e.g., "harburg")
  // PLUS all already-populated slugs from states NOT being regenerated right now
  // so incremental partial runs (`--state=be,mv,bb`) never collide with existing catalogs.
  const globalUsedSlugs = new Set<string>([
    ...NI_INITIAL_REGION_CATALOG.map((r) => r.id),
    ...NI_INITIAL_DISTRICTS.map((d) => d.id),
  ]);
  for (const stateId of STATE_IDS) {
    if (targetStates.includes(stateId)) continue;
    const existing = readExistingCatalog(stateId);
    if (!existing) continue;
    for (const r of existing.regions) {
      globalUsedSlugs.add(r.id);
    }
  }

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "discover-regions-"));
  const pbfCache = new Map<string, StreamedAdminRelations>();
  const results = new Map<StateId, StateDiscoveryResult>();

  try {
    // Group states by source PBF so niedersachsen-latest.osm.pbf is only processed once for NI + HB
    const pbfRequirements = new Map<
      string,
      { readonly prefixes: Set<string>; includeCityState9: boolean }
    >();

    for (const stateId of targetStates) {
      const pbf = getExtractFilenameForState(stateId);
      const existing = pbfRequirements.get(pbf) ?? {
        prefixes: new Set<string>(),
        includeCityState9: false,
      };
      existing.prefixes.add(getStateById(stateId).arsPrefix);
      if (stateId === "hh" || stateId === "be") {
        existing.includeCityState9 = true;
      }
      pbfRequirements.set(pbf, existing);
    }

    for (const [pbf, req] of pbfRequirements.entries()) {
      console.log(
        `\nExtracting administrative relations from ${pbf} (ARS prefixes: ${Array.from(req.prefixes).join(", ")})…`,
      );
      const streamed = await extractAdminRelationsFromPbf(
        pbf,
        req.prefixes,
        req.includeCityState9,
        tempDir,
      );
      pbfCache.set(pbf, streamed);
    }

    // Run NI first if included so its slugs lock in before smaller states disambiguate
    const executionOrder: readonly StateId[] = [
      ...targetStates.filter((s) => s === "ni"),
      ...targetStates.filter((s) => s !== "ni"),
    ];

    for (const stateId of executionOrder) {
      const streamed = pbfCache.get(getExtractFilenameForState(stateId))!;
      let result: StateDiscoveryResult;

      if (stateId === "hh") {
        result = discoverHamburg(streamed, globalUsedSlugs);
      } else if (stateId === "be") {
        result = discoverBerlin(streamed, globalUsedSlugs);
      } else if (stateId === "hb") {
        result = discoverBremen(streamed, globalUsedSlugs);
      } else if (stateId === "ni") {
        // For NI, pass empty reservedSlugs for NI's own 48 preserved slugs so they stay intact
        const reservedOutsideNi = new Set<string>(
          Array.from(globalUsedSlugs).filter(
            (slug) => !NI_INITIAL_REGION_CATALOG.some((r) => r.id === slug),
          ),
        );
        result = discoverTerritorialState({
          stateId: "ni",
          streamed,
          preservedDistrictSlugs: preservedNiDistrictSlugs,
          preservedRegionSlugs: preservedNiRegionSlugs,
          preservedRegionMeta: preservedNiRegionMeta,
          reservedSlugs: reservedOutsideNi,
        });
      } else {
        result = discoverTerritorialState({
          stateId,
          streamed,
          preservedDistrictSlugs: new Map(),
          preservedRegionSlugs: new Map(),
          preservedRegionMeta: new Map(),
          reservedSlugs: globalUsedSlugs,
        });
      }

      for (const region of result.catalog.regions) {
        globalUsedSlugs.add(region.id);
      }
      results.set(stateId, result);
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }

  // Global duplicate slug & preserved NI slug verification
  const seenGlobalIds = new Set<string>();
  const duplicateIds: string[] = [];

  for (const stateId of targetStates) {
    const result = results.get(stateId)!;
    for (const r of result.catalog.regions) {
      if (seenGlobalIds.has(r.id)) {
        duplicateIds.push(`${stateId}:${r.id}`);
      }
      seenGlobalIds.add(r.id);
    }
  }

  if (duplicateIds.length > 0) {
    throw new Error(
      `Global slug collision detected across generated catalogs: ${duplicateIds.join(", ")}`,
    );
  }

  const niResult = results.get("ni");
  if (niResult) {
    const generatedNiById = new Map(
      niResult.catalog.regions.map((r) => [r.id, r]),
    );
    const missingLegacy: string[] = [];
    for (const legacy of NI_INITIAL_REGION_CATALOG) {
      const match = generatedNiById.get(legacy.id);
      if (!match || match.osmRelationId !== legacy.osmRelationId) {
        missingLegacy.push(
          `${legacy.id} (expected r${legacy.osmRelationId}, got ${match ? `r${match.osmRelationId}` : "missing"})`,
        );
      }
    }
    if (missingLegacy.length > 0) {
      throw new Error(
        `Preserved NI slug parity failure: ${missingLegacy.join(", ")}`,
      );
    }
  }

  // Write JSON catalogs and report summary
  for (const stateId of targetStates) {
    const result = results.get(stateId)!;
    const outPath = path.join(CATALOG_OUTPUT_DIR, `${stateId}.generated.json`);
    const json = `${JSON.stringify(result.catalog, null, 2)}\n`;
    await writeFile(outPath, json, "utf8");
    printStateSummary(result, Buffer.byteLength(json, "utf8"));
  }

  const totalRegions = targetStates.reduce(
    (sum, s) => sum + (results.get(s)?.catalog.regionCount ?? 0),
    0,
  );
  const totalDistricts = targetStates.reduce(
    (sum, s) => sum + (results.get(s)?.catalog.districtCount ?? 0),
    0,
  );
  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);

  console.log("\n=== Global Discovery Summary ===");
  console.log(
    `  Total: ${totalDistricts} district(s), ${totalRegions} region(s) across ${targetStates.length} state(s) in ${elapsedSec}s`,
  );
  console.log("  Global slug collisions: 0");
  if (niResult) {
    console.log(
      `  Legacy NI slug parity: all ${NI_INITIAL_REGION_CATALOG.length}/${NI_INITIAL_REGION_CATALOG.length} active slugs preserved identically.`,
    );
  }
}

main().catch((error: unknown) => {
  console.error("Region discovery failed:", error);
  process.exit(1);
});
