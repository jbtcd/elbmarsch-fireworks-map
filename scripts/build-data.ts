import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  bbox,
  booleanIntersects,
  buffer,
  cleanCoords,
  featureCollection,
  intersect,
  mask,
  truncate,
  union,
} from "@turf/turf";
import type {
  Feature,
  FeatureCollection,
  GeoJsonProperties,
  Geometry,
  Polygon,
  Position,
} from "geojson";
import osmtogeojson from "osmtogeojson";
import { MAP_CONFIG } from "../src/config/map.config";
import {
  COMBINED_REGIONS_FULL_LABEL,
  type RegionConfig,
  REGIONS,
} from "../src/config/regions.config";
import { ZONE_CATEGORIES } from "../src/config/zones.config";
import type {
  BoundaryGeometry,
  CategoryMetaStats,
  GeodataMeta,
  RegionFeature,
  RegionFeatureCollection,
  RegionFeatureProperties,
  RegionMetaEntry,
  ZoneCategoryConfig,
  ZoneCategoryId,
  ZoneFeature,
  ZoneFeatureCollection,
  ZoneFeatureProperties,
} from "../src/types/zones";
import {
  type LoadedManualFeature,
  loadManualZonesDirectory,
} from "./manual-zones-loader";

const OVERPASS_ENDPOINTS: readonly string[] = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
] as const;

const RETRYABLE_STATUS_CODES = new Set<number>([408, 429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 6;
const BASE_BACKOFF_MS = 1800;
const COORDINATE_PRECISION = 5;
const BUFFER_STEPS = 16;
const UNION_BATCH_SIZE = 40;

const PROJECT_ROOT = process.cwd();
const MANUAL_ZONES_DIR = path.join(PROJECT_ROOT, "data", "manual-zones");
const OUTPUT_DIR = path.join(PROJECT_ROOT, "public", "data");

interface OverpassElement {
  readonly type: string;
  readonly id: number;
  readonly tags?: Readonly<Record<string, string>>;
  readonly [key: string]: unknown;
}

interface OverpassResponse {
  readonly elements?: readonly OverpassElement[];
  readonly remark?: string;
}

interface UnionDiagnostics {
  repairedCount: number;
  skippedCount: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes an Overpass QL query with exponential backoff and automatic mirror rotation
 * on rate limits (429) or transient gateway errors (502/503/504).
 */
async function queryOverpass(
  query: string,
  label: string,
): Promise<OverpassResponse> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const endpoint = OVERPASS_ENDPOINTS[attempt % OVERPASS_ENDPOINTS.length]!;

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          Accept: "application/json",
          "User-Agent":
            "elbmarsch-fireworks-map/2.0 (static multi-region geodata build pipeline)",
        },
        body: `data=${encodeURIComponent(query)}`,
      });

      if (!response.ok) {
        const status = response.status;
        const snippet = (await response.text()).slice(0, 200);
        const err = new Error(
          `Overpass HTTP ${status} from ${endpoint} for "${label}": ${snippet}`,
        );

        if (RETRYABLE_STATUS_CODES.has(status) && attempt < MAX_ATTEMPTS - 1) {
          const delayMs = BASE_BACKOFF_MS * 2 ** Math.min(attempt, 4);
          console.warn(
            `[Retry ${attempt + 1}/${MAX_ATTEMPTS}] ${label} hit HTTP ${status} on ${endpoint}. Waiting ${delayMs}ms…`,
          );
          await sleep(delayMs);
          lastError = err;
          continue;
        }
        throw err;
      }

      const json = (await response.json()) as OverpassResponse;
      if (json.remark && json.remark.toLowerCase().includes("timed out")) {
        throw new Error(`Overpass runtime remark for "${label}": ${json.remark}`);
      }

      return json;
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      lastError = err;

      if (attempt < MAX_ATTEMPTS - 1) {
        const delayMs = BASE_BACKOFF_MS * 2 ** Math.min(attempt, 4);
        console.warn(
          `[Retry ${attempt + 1}/${MAX_ATTEMPTS}] ${label} error (${err.message}). Waiting ${delayMs}ms…`,
        );
        await sleep(delayMs);
        continue;
      }
    }
  }

  throw lastError ?? new Error(`Failed Overpass query for "${label}"`);
}

function deduplicateOverpassElements(
  elements: readonly OverpassElement[],
): readonly OverpassElement[] {
  const seen = new Map<string, OverpassElement>();
  for (const element of elements) {
    const key = `${element.type}/${element.id}`;
    if (!seen.has(key)) {
      seen.set(key, element);
    }
  }
  return Array.from(seen.values());
}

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
): Feature<BoundaryGeometry, P> | null {
  try {
    const truncated = truncate(poly, {
      precision: COORDINATE_PRECISION,
      mutate: false,
    });
    const cleaned = cleanCoords(truncated, { mutate: false }) as Feature<
      BoundaryGeometry,
      P
    >;
    if (hasValidPolygonCoordinates(cleaned.geometry)) {
      return cleaned;
    }
  } catch {
    // Fall through to 0m buffer healing below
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
      const truncatedHealed = truncate(healed, {
        precision: COORDINATE_PRECISION,
        mutate: false,
      });
      return {
        type: "Feature",
        properties: poly.properties,
        geometry: truncatedHealed.geometry,
      };
    }
  } catch {
    // Unable to heal degenerate polygon
  }

  if (diagnostics) {
    diagnostics.skippedCount += 1;
  }
  return null;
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
    // Isolate any malformed geometry via pairwise reduction with 0m buffer healing
    let accumulator: Feature<BoundaryGeometry, GeoJsonProperties> | null = null;

    for (const candidate of batch) {
      const healedCandidate = buffer(candidate, 0, { units: "meters" });
      if (!healedCandidate || !isPolygonalFeature(healedCandidate)) {
        diagnostics.skippedCount += 1;
        continue;
      }
      diagnostics.repairedCount += 1;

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

/**
 * Tree-reduces arbitrarily large polygon lists in chunks so Turf v7 (`polyclip-ts`)
 * remains fast and resilient across hundreds of polygons per category.
 */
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

  if (diagnostics.repairedCount > 0 || diagnostics.skippedCount > 0) {
    console.log(
      `  [${label}] Geometry diagnostics: repaired=${diagnostics.repairedCount}, skipped=${diagnostics.skippedCount}`,
    );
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

interface ResolvedRegionBoundary {
  readonly region: RegionConfig;
  readonly feature: RegionFeature;
  readonly meta: RegionMetaEntry;
  readonly overpassBboxString: string;
}

async function fetchRegionBoundary(
  region: RegionConfig,
): Promise<ResolvedRegionBoundary> {
  const searchBbox = region.searchBbox.join(",");

  const sgQuery = `
[out:json][timeout:60];
(
  relation["boundary"="administrative"]["admin_level"="${region.osmAdminLevel}"]["name"="${region.osmName}"](${searchBbox});
);
out body;
>;
out skel qt;
`.trim();

  console.log(`Fetching administrative boundary for ${region.name}…`);
  const sgOsm = await queryOverpass(sgQuery, `${region.name} boundary`);
  const relationElement = (sgOsm.elements ?? []).find(
    (el) =>
      el.type === "relation" &&
      el.tags?.boundary === "administrative" &&
      el.tags?.name === region.osmName,
  );

  const osmRelationId = relationElement
    ? `relation/${relationElement.id}`
    : null;
  const regionalKeyPrefix =
    relationElement?.tags?.["de:regionalschluessel"]?.slice(0, 9) ?? null;

  const regionProps: RegionFeatureProperties = {
    regionId: region.id,
    name: region.name,
    district: region.district,
  };

  let boundaryFeature: RegionFeature | null = null;
  if (sgOsm.elements && sgOsm.elements.length > 0) {
    const sgGeoJson = osmtogeojson(sgOsm);
    const sgPolygons = sgGeoJson.features.filter(isPolygonalFeature);
    boundaryFeature = chunkedUnionPolygons(
      sgPolygons,
      regionProps,
      `${region.id}-boundary`,
    );
  }

  // Resolve verified member municipalities (admin_level=8) from Overpass via de:regionalschluessel
  let memberMunicipalities: readonly string[] = region.fallbackMunicipalities;
  if (regionalKeyPrefix) {
    const muniTagQuery = `
[out:json][timeout:45];
relation["boundary"="administrative"]["admin_level"="8"]["de:regionalschluessel"~"^${regionalKeyPrefix}"](${searchBbox});
out tags;
`.trim();
    const muniRes = await queryOverpass(
      muniTagQuery,
      `${region.name} member municipalities`,
    );
    const resolvedNames = (muniRes.elements ?? [])
      .map((el) => el.tags?.name)
      .filter((n): n is string => Boolean(n))
      .sort((a, b) => a.localeCompare(b, "de"));

    if (resolvedNames.length > 0) {
      memberMunicipalities = resolvedNames;
    }
  }

  if (!boundaryFeature) {
    console.warn(
      `${region.name} relation geometry missing; falling back to union of member municipalities…`,
    );
    const escapedNames = region.fallbackMunicipalities
      .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|");
    const fallbackQuery = `
[out:json][timeout:60];
(
  relation["boundary"="administrative"]["admin_level"="8"]["name"~"^(${escapedNames})$"](${searchBbox});
);
out body;
>;
out skel qt;
`.trim();

    const fallbackOsm = await queryOverpass(
      fallbackQuery,
      `${region.name} fallback municipalities`,
    );
    const fallbackPolygons =
      osmtogeojson(fallbackOsm).features.filter(isPolygonalFeature);
    boundaryFeature = chunkedUnionPolygons(
      fallbackPolygons,
      regionProps,
      `${region.id}-fallback-boundary`,
    );
  }

  if (!boundaryFeature) {
    throw new Error(`Could not construct boundary polygon for ${region.name}.`);
  }

  // Compute tight per-region Overpass bbox expanded by queryBboxBufferMeters (default 250 m)
  const expandedRegion =
    buffer(boundaryFeature, MAP_CONFIG.queryBboxBufferMeters, {
      units: "meters",
    }) ?? boundaryFeature;
  const [minLng, minLat, maxLng, maxLat] = bbox(expandedRegion);
  const overpassBboxString = [
    minLat.toFixed(6),
    minLng.toFixed(6),
    maxLat.toFixed(6),
    maxLng.toFixed(6),
  ].join(",");

  console.log(
    `  -> Resolved ${region.name} (${osmRelationId ?? "fallback-union"}, ${region.district}): [${memberMunicipalities.join(", ")}]`,
  );

  return {
    region,
    feature: boundaryFeature,
    meta: {
      id: region.id,
      name: region.name,
      district: region.district,
      osmRelationId,
      memberMunicipalities,
    },
    overpassBboxString,
  };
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

async function fetchCategoryAcrossRegions(
  category: ZoneCategoryConfig,
  regions: readonly ResolvedRegionBoundary[],
): Promise<readonly Feature<Geometry, GeoJsonProperties>[]> {
  // Build per-region tight bbox statements inside one Overpass union to avoid
  // pulling neighboring cities (Winsen, Geesthacht, Lüneburg) while keeping request counts low.
  const combinedStatements: string[] = [];
  for (const resolvedRegion of regions) {
    for (const selector of category.osmQueries) {
      combinedStatements.push(
        `  nwr${selector}(${resolvedRegion.overpassBboxString});`,
      );
    }
  }

  const combinedQuery = `
[out:json][timeout:120];
(
${combinedStatements.join("\n")}
);
out body;
>;
out skel qt;
`.trim();

  try {
    const response = await queryOverpass(
      combinedQuery,
      `Category ${category.id} (3-region bboxes)`,
    );
    const dedupedElements = deduplicateOverpassElements(
      response.elements ?? [],
    );
    const converted = osmtogeojson({ elements: dedupedElements });
    return converted.features.filter(
      (f) => f.geometry !== null && f.geometry !== undefined,
    );
  } catch (error) {
    console.warn(
      `Combined region query for "${category.id}" failed (${
        error instanceof Error ? error.message : error
      }); falling back to individual per-region queries…`,
    );

    const allElements: OverpassElement[] = [];
    for (const resolvedRegion of regions) {
      const regionStatements = category.osmQueries
        .map((selector) => `  nwr${selector}(${resolvedRegion.overpassBboxString});`)
        .join("\n");
      const regionQuery = `
[out:json][timeout:90];
(
${regionStatements}
);
out body;
>;
out skel qt;
`.trim();
      const regionRes = await queryOverpass(
        regionQuery,
        `Category ${category.id} (${resolvedRegion.region.id})`,
      );
      if (regionRes.elements) {
        allElements.push(...regionRes.elements);
      }
      await sleep(500);
    }

    const dedupedElements = deduplicateOverpassElements(allElements);
    const converted = osmtogeojson({ elements: dedupedElements });
    return converted.features.filter(
      (f) => f.geometry !== null && f.geometry !== undefined,
    );
  }
}

async function processCategory(
  category: ZoneCategoryConfig,
  regions: readonly ResolvedRegionBoundary[],
  mergedBoundaryFeature: Feature<BoundaryGeometry, GeoJsonProperties>,
  manualEntries: readonly LoadedManualFeature[],
): Promise<{
  readonly zoneFeature: ZoneFeature | null;
  readonly stats: CategoryMetaStats;
  readonly outOfBoundsManualCount: number;
}> {
  console.log(
    `Fetching category "${category.id}" (${category.label}, buffer: ${category.bufferMeters}m)…`,
  );
  const osmFeatures = await fetchCategoryAcrossRegions(category, regions);

  if (category.id === "chemical_industrial" && osmFeatures.length > 0) {
    for (const match of osmFeatures) {
      console.log(
        `  [chemical_industrial OSM match] id=${String(match.id ?? "unknown")} name=${JSON.stringify(match.properties?.name ?? null)} tags=${JSON.stringify(match.properties)}`,
      );
    }
  }

  const bufferedPolygons: Feature<BoundaryGeometry, GeoJsonProperties>[] = [];
  for (const osmFeature of osmFeatures) {
    const poly = featureToBufferedPolygon(osmFeature, category.bufferMeters);
    if (poly) {
      bufferedPolygons.push(poly);
    }
  }

  let outOfBoundsManualCount = 0;
  for (const manualEntry of manualEntries) {
    const poly = featureToBufferedPolygon(
      manualEntry.feature,
      category.bufferMeters,
    );
    if (!poly) {
      continue;
    }

    const intersectsCombinedBoundary = booleanIntersects(
      poly,
      mergedBoundaryFeature,
    );
    if (!intersectsCombinedBoundary) {
      outOfBoundsManualCount += 1;
      console.warn(
        `  [WARN] Manual zone feature #${manualEntry.featureIndex} (category "${category.id}") in "${manualEntry.sourceRelPath}" falls completely outside the combined region boundary after buffering.`,
      );
      continue;
    }

    bufferedPolygons.push(poly);
  }

  const minimalProps: ZoneFeatureProperties = { categoryId: category.id };
  const mergedCategoryPolygon = chunkedUnionPolygons(
    bufferedPolygons,
    minimalProps,
    category.id,
  );

  if (!mergedCategoryPolygon) {
    return {
      zoneFeature: null,
      stats: {
        featureCount: 0,
        rawOsmCount: osmFeatures.length,
        manualCount: manualEntries.length,
        bufferMeters: category.bufferMeters,
      },
      outOfBoundsManualCount,
    };
  }

  const clipped = intersect(
    featureCollection<BoundaryGeometry>([
      mergedCategoryPolygon,
      mergedBoundaryFeature,
    ]),
    { properties: minimalProps },
  );

  if (!clipped) {
    return {
      zoneFeature: null,
      stats: {
        featureCount: 0,
        rawOsmCount: osmFeatures.length,
        manualCount: manualEntries.length,
        bufferMeters: category.bufferMeters,
      },
      outOfBoundsManualCount,
    };
  }

  const sanitizedClipped = sanitizePolygon(clipped);
  const finalZoneFeature: ZoneFeature | null = sanitizedClipped
    ? {
        type: "Feature",
        properties: minimalProps,
        geometry: sanitizedClipped.geometry,
      }
    : null;

  const polygonPartCount = finalZoneFeature
    ? finalZoneFeature.geometry.type === "MultiPolygon"
      ? finalZoneFeature.geometry.coordinates.length
      : 1
    : 0;

  return {
    zoneFeature: finalZoneFeature,
    stats: {
      featureCount: polygonPartCount,
      rawOsmCount: osmFeatures.length,
      manualCount: manualEntries.length,
      bufferMeters: category.bufferMeters,
    },
    outOfBoundsManualCount,
  };
}

async function main(): Promise<void> {
  await mkdir(OUTPUT_DIR, { recursive: true });

  // 1. Fetch individual Samtgemeinde boundaries
  const resolvedRegions: ResolvedRegionBoundary[] = [];
  for (const region of REGIONS) {
    const resolved = await fetchRegionBoundary(region);
    resolvedRegions.push(resolved);
    await sleep(400);
  }

  const regionsCollection: RegionFeatureCollection = {
    type: "FeatureCollection",
    features: resolvedRegions.map((r) => r.feature),
  };

  await writeFile(
    path.join(OUTPUT_DIR, "regions.geojson"),
    JSON.stringify(regionsCollection),
    "utf8",
  );
  console.log(
    `Saved regions.geojson (${regionsCollection.features.length} regions).`,
  );

  // 2. Merge into unified outer boundary
  const mergedBoundaryFeature = chunkedUnionPolygons(
    resolvedRegions.map((r) => r.feature),
    { name: COMBINED_REGIONS_FULL_LABEL },
    "merged-outer-boundary",
  );

  if (!mergedBoundaryFeature) {
    throw new Error("Failed to union combined Samtgemeinden outer boundary.");
  }

  const outerGeom = mergedBoundaryFeature.geometry;
  const ringSummary =
    outerGeom.type === "Polygon"
      ? `Polygon (${outerGeom.coordinates.length} ring(s), ${outerGeom.coordinates.length - 1} hole(s))`
      : `MultiPolygon (${outerGeom.coordinates.length} part(s))`;
  console.log(`Merged outer boundary geometry: ${ringSummary}`);

  const boundaryCollection: FeatureCollection<
    BoundaryGeometry,
    { readonly name: string }
  > = {
    type: "FeatureCollection",
    features: [mergedBoundaryFeature],
  };

  await writeFile(
    path.join(OUTPUT_DIR, "boundary.geojson"),
    JSON.stringify(boundaryCollection),
    "utf8",
  );
  console.log("Saved boundary.geojson.");

  // 3. Build & save combined inverted world mask
  const maskedPolygon = mask(mergedBoundaryFeature);
  const truncatedMask = truncate(maskedPolygon, {
    precision: COORDINATE_PRECISION,
    mutate: false,
  });
  const maskCollection: FeatureCollection<Polygon> = {
    type: "FeatureCollection",
    features: [truncatedMask],
  };

  await writeFile(
    path.join(OUTPUT_DIR, "mask.geojson"),
    JSON.stringify(maskCollection),
    "utf8",
  );
  console.log("Saved mask.geojson.");

  // 4. Load recursive static/manual zones directory
  const manualZones = await loadManualZonesDirectory(MANUAL_ZONES_DIR);
  console.log(
    `Loaded manual zones from data/manual-zones/: ${manualZones.totalFiles} file(s), ${manualZones.totalFeatures} feature(s).`,
  );
  for (const fileInfo of manualZones.files) {
    console.log(`  - ${fileInfo.path} (${fileInfo.featureCount} feature(s))`);
  }

  // 5. Process all ban-zone categories
  const zoneFeatures: ZoneFeature[] = [];
  const categoryStats = {} as Record<ZoneCategoryId, CategoryMetaStats>;
  let totalOutOfBoundsManual = 0;

  for (const category of ZONE_CATEGORIES) {
    const { zoneFeature, stats, outOfBoundsManualCount } =
      await processCategory(
        category,
        resolvedRegions,
        mergedBoundaryFeature,
        manualZones.byCategory[category.id],
      );

    categoryStats[category.id] = stats;
    totalOutOfBoundsManual += outOfBoundsManualCount;

    if (zoneFeature) {
      zoneFeatures.push(zoneFeature);
    }

    console.log(
      `  -> ${category.id}: ${stats.rawOsmCount} OSM objects, ${stats.manualCount} manual -> ${stats.featureCount} clipped polygon part(s)`,
    );

    await sleep(650);
  }

  const zonesCollection: ZoneFeatureCollection = {
    type: "FeatureCollection",
    features: zoneFeatures,
  };

  await writeFile(
    path.join(OUTPUT_DIR, "zones.geojson"),
    JSON.stringify(zonesCollection),
    "utf8",
  );
  console.log(`Saved zones.geojson (${zoneFeatures.length} category layers).`);

  // 6. Write extended build metadata
  const meta: GeodataMeta = {
    updatedAt: new Date().toISOString(),
    sourceAttribution: "© OpenStreetMap contributors (ODbL)",
    municipalityName: COMBINED_REGIONS_FULL_LABEL,
    regions: resolvedRegions.map((r) => r.meta),
    manualZones: {
      fileCount: manualZones.totalFiles,
      featureCount: manualZones.totalFeatures,
      outOfBoundsCount: totalOutOfBoundsManual,
      files: manualZones.files,
    },
    categories: categoryStats,
  };

  await writeFile(
    path.join(OUTPUT_DIR, "meta.json"),
    `${JSON.stringify(meta, null, 2)}\n`,
    "utf8",
  );
  console.log(`Saved meta.json (updatedAt: ${meta.updatedAt}).`);
}

main().catch((error: unknown) => {
  console.error("Failed to build geodata:", error);
  process.exit(1);
});
