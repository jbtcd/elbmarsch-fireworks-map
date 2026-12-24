import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  bbox,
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
} from "geojson";
import osmtogeojson from "osmtogeojson";
import { MAP_CONFIG } from "../src/config/map.config";
import { isZoneCategoryId, ZONE_CATEGORIES } from "../src/config/zones.config";
import type {
  BoundaryGeometry,
  CategoryMetaStats,
  GeodataMeta,
  ZoneCategoryConfig,
  ZoneCategoryId,
  ZoneFeature,
  ZoneFeatureCollection,
  ZoneFeatureProperties,
} from "../src/types/zones";

const OVERPASS_ENDPOINTS: readonly string[] = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
] as const;

const RETRYABLE_STATUS_CODES = new Set<number>([408, 429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 6;
const BASE_BACKOFF_MS = 1800;
const COORDINATE_PRECISION = 6;
const BUFFER_STEPS = 16;

const PROJECT_ROOT = process.cwd();
const MANUAL_ZONES_PATH = path.join(PROJECT_ROOT, "data", "manual-zones.geojson");
const OUTPUT_DIR = path.join(PROJECT_ROOT, "public", "data");

interface OverpassResponse {
  readonly elements?: readonly unknown[];
  readonly remark?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes an Overpass QL query with exponential backoff and automatic mirror rotation
 * on rate limits (429) or transient gateway errors (502/503/504).
 */
async function queryOverpass(query: string, label: string): Promise<OverpassResponse> {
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
            "elbmarsch-fireworks-map/1.0 (static geodata build pipeline)",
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

function isPolygonalFeature<P extends GeoJsonProperties>(
  feature: Feature<Geometry, P>,
): feature is Feature<BoundaryGeometry, P> {
  return (
    feature.geometry !== null &&
    (feature.geometry.type === "Polygon" ||
      feature.geometry.type === "MultiPolygon")
  );
}

function sanitizePolygon<P extends GeoJsonProperties>(
  poly: Feature<BoundaryGeometry, P>,
): Feature<BoundaryGeometry, P> | null {
  try {
    const truncated = truncate(poly, {
      precision: COORDINATE_PRECISION,
      mutate: false,
    });
    return cleanCoords(truncated, { mutate: false }) as Feature<
      BoundaryGeometry,
      P
    >;
  } catch {
    return poly;
  }
}

function unionPolygonList<P extends GeoJsonProperties>(
  polygons: readonly Feature<BoundaryGeometry, GeoJsonProperties>[],
  properties: P,
): Feature<BoundaryGeometry, P> | null {
  const cleaned = polygons
    .map((poly) => sanitizePolygon(poly))
    .filter(
      (poly): poly is Feature<BoundaryGeometry, GeoJsonProperties> =>
        poly !== null,
    );

  if (cleaned.length === 0) {
    return null;
  }

  if (cleaned.length === 1) {
    return {
      type: "Feature",
      properties,
      geometry: cleaned[0]!.geometry,
    };
  }

  try {
    const merged = union(featureCollection([...cleaned]), { properties });
    return merged ? sanitizePolygon(merged) : null;
  } catch (error) {
    console.warn(
      "Direct polygon union hit topology issue; healing geometries via 0m buffer and retrying…",
      error instanceof Error ? error.message : error,
    );
    const healed = cleaned
      .map((poly) => buffer(poly, 0, { units: "meters" }))
      .filter(
        (poly): poly is Feature<BoundaryGeometry, GeoJsonProperties> =>
          Boolean(poly),
      );

    if (healed.length === 0) {
      return null;
    }
    if (healed.length === 1) {
      return {
        type: "Feature",
        properties,
        geometry: healed[0]!.geometry,
      };
    }

    const merged = union(featureCollection(healed), { properties });
    return merged ? sanitizePolygon(merged) : null;
  }
}

/**
 * Fetches the administrative boundary of Samtgemeinde Elbmarsch (or falls back to
 * unioning Drage, Marschacht, and Tespe in Landkreis Harburg).
 */
async function fetchElbmarschBoundary(): Promise<{
  readonly feature: Feature<BoundaryGeometry, { readonly name: string }>;
  readonly sourceDescription: string;
}> {
  // Bounding box around Samtgemeinde Elbmarsch (Landkreis Harburg, Lower Saxony)
  const searchBbox = "53.30,10.15,53.52,10.58";

  const sgQuery = `
[out:json][timeout:60];
(
  relation["boundary"="administrative"]["name"="Samtgemeinde Elbmarsch"](${searchBbox});
);
out body;
>;
out skel qt;
`.trim();

  console.log("Fetching Samtgemeinde Elbmarsch administrative boundary…");
  const sgOsm = await queryOverpass(sgQuery, "Samtgemeinde Elbmarsch boundary");
  const sgGeoJson = osmtogeojson(sgOsm);
  const sgPolygons = sgGeoJson.features.filter(isPolygonalFeature);

  if (sgPolygons.length > 0) {
    const merged = unionPolygonList(sgPolygons, {
      name: "Samtgemeinde Elbmarsch",
    });
    if (merged) {
      return {
        feature: merged,
        sourceDescription: 'OSM relation "Samtgemeinde Elbmarsch"',
      };
    }
  }

  console.log(
    "Samtgemeinde relation not found directly; falling back to union of Drage, Marschacht, and Tespe…",
  );
  const municipalitiesQuery = `
[out:json][timeout:60];
(
  relation["boundary"="administrative"]["admin_level"="8"]["name"~"^(Drage|Marschacht|Tespe)$"](${searchBbox});
);
out body;
>;
out skel qt;
`.trim();

  const muniOsm = await queryOverpass(
    municipalitiesQuery,
    "Drage, Marschacht, Tespe boundaries",
  );
  const muniGeoJson = osmtogeojson(muniOsm);
  const muniPolygons = muniGeoJson.features.filter(isPolygonalFeature);

  const merged = unionPolygonList(muniPolygons, {
    name: "Samtgemeinde Elbmarsch",
  });

  if (!merged) {
    throw new Error(
      "Could not construct Samtgemeinde Elbmarsch boundary from Overpass API.",
    );
  }

  return {
    feature: merged,
    sourceDescription: "Union of OSM relations Drage, Marschacht, and Tespe",
  };
}

interface ManualFeaturesByCategory {
  readonly byCategory: Readonly<
    Record<ZoneCategoryId, readonly Feature<Geometry, GeoJsonProperties>[]>
  >;
}

async function loadManualZones(): Promise<ManualFeaturesByCategory> {
  const initial: Record<
    ZoneCategoryId,
    Feature<Geometry, GeoJsonProperties>[]
  > = {
    thatch: [],
    fuel_biogas: [],
    sensitive_facilities: [],
    church: [],
    agriculture: [],
    green_roof: [],
    nature_reserve: [],
  };

  try {
    const raw = await readFile(MANUAL_ZONES_PATH, "utf8");
    const parsed = JSON.parse(raw) as FeatureCollection<
      Geometry,
      GeoJsonProperties
    >;

    if (parsed.type !== "FeatureCollection" || !Array.isArray(parsed.features)) {
      throw new Error(
        `${MANUAL_ZONES_PATH} must be a valid GeoJSON FeatureCollection.`,
      );
    }

    for (const feature of parsed.features) {
      if (!feature || !feature.geometry) {
        continue;
      }
      const categoryId = feature.properties?.categoryId;
      if (!isZoneCategoryId(categoryId)) {
        console.warn(
          `Skipping manual feature without valid categoryId: ${JSON.stringify(
            feature.properties,
          )}`,
        );
        continue;
      }
      initial[categoryId].push(feature);
    }
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error as NodeJS.ErrnoException).code === "ENOENT"
    ) {
      console.warn(`No manual zones file found at ${MANUAL_ZONES_PATH}; continuing.`);
    } else {
      throw error;
    }
  }

  return { byCategory: initial };
}

function geometryToBufferedPolygons(
  features: readonly Feature<Geometry, GeoJsonProperties>[],
  bufferMeters: number,
): readonly Feature<BoundaryGeometry, GeoJsonProperties>[] {
  const results: Feature<BoundaryGeometry, GeoJsonProperties>[] = [];

  for (const feature of features) {
    if (!feature.geometry) {
      continue;
    }

    const alreadyBuffered = feature.properties?.alreadyBuffered === true;

    if (bufferMeters > 0 && !alreadyBuffered) {
      const buffered = buffer(feature, bufferMeters, {
        units: "meters",
        steps: BUFFER_STEPS,
      });
      if (buffered && isPolygonalFeature(buffered)) {
        results.push(buffered);
      }
    } else if (isPolygonalFeature(feature)) {
      results.push(feature);
    }
  }

  return results;
}

async function processCategory(
  category: ZoneCategoryConfig,
  overpassBboxString: string,
  boundaryFeature: Feature<BoundaryGeometry, GeoJsonProperties>,
  manualFeatures: readonly Feature<Geometry, GeoJsonProperties>[],
): Promise<{
  readonly zoneFeature: ZoneFeature | null;
  readonly stats: CategoryMetaStats;
}> {
  const selectorStatements = category.osmQueries
    .map((selector) => `  nwr${selector}(${overpassBboxString});`)
    .join("\n");

  const query = `
[out:json][timeout:90];
(
${selectorStatements}
);
out body;
>;
out skel qt;
`.trim();

  console.log(
    `Fetching category "${category.id}" (${category.label}, buffer: ${category.bufferMeters}m)…`,
  );
  const osmResponse = await queryOverpass(query, `Category ${category.id}`);
  const rawGeoJson = osmtogeojson(osmResponse);

  // Deduplicate converted features by geometry+id while filtering out relation sub-points when redundant
  const osmFeatures = rawGeoJson.features.filter(
    (f) => f.geometry !== null && f.geometry !== undefined,
  );

  const combinedInputFeatures = [...osmFeatures, ...manualFeatures];
  const bufferedPolygons = geometryToBufferedPolygons(
    combinedInputFeatures,
    category.bufferMeters,
  );

  const minimalProps: ZoneFeatureProperties = { categoryId: category.id };
  const mergedCategoryPolygon = unionPolygonList(bufferedPolygons, minimalProps);

  if (!mergedCategoryPolygon) {
    return {
      zoneFeature: null,
      stats: {
        featureCount: 0,
        rawOsmCount: osmFeatures.length,
        manualCount: manualFeatures.length,
        bufferMeters: category.bufferMeters,
      },
    };
  }

  // Clip merged ban zone to Samtgemeinde Elbmarsch boundary
  const clipped = intersect(
    featureCollection<BoundaryGeometry>([
      mergedCategoryPolygon,
      boundaryFeature,
    ]),
    { properties: minimalProps },
  );

  if (!clipped) {
    return {
      zoneFeature: null,
      stats: {
        featureCount: 0,
        rawOsmCount: osmFeatures.length,
        manualCount: manualFeatures.length,
        bufferMeters: category.bufferMeters,
      },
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
      manualCount: manualFeatures.length,
      bufferMeters: category.bufferMeters,
    },
  };
}

async function main(): Promise<void> {
  await mkdir(OUTPUT_DIR, { recursive: true });

  // 1. Fetch & save administrative boundary
  const { feature: boundaryFeature, sourceDescription } =
    await fetchElbmarschBoundary();
  const boundaryCollection: FeatureCollection<
    BoundaryGeometry,
    { readonly name: string }
  > = {
    type: "FeatureCollection",
    features: [boundaryFeature],
  };

  await writeFile(
    path.join(OUTPUT_DIR, "boundary.geojson"),
    JSON.stringify(boundaryCollection),
    "utf8",
  );
  console.log(`Saved boundary.geojson (${sourceDescription}).`);

  // 2. Build & save inverted world mask
  const maskedPolygon = mask(boundaryFeature);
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

  // 3. Compute expanded query bounding box (captures border-adjacent objects within buffer reach)
  const expandedBoundary =
    buffer(boundaryFeature, MAP_CONFIG.queryBboxBufferMeters, {
      units: "meters",
    }) ?? boundaryFeature;
  const [minLng, minLat, maxLng, maxLat] = bbox(expandedBoundary);
  // Overpass QL bbox order: (south,west,north,east)
  const overpassBboxString = [
    minLat.toFixed(6),
    minLng.toFixed(6),
    maxLat.toFixed(6),
    maxLng.toFixed(6),
  ].join(",");

  console.log(
    `Querying ban zone categories within expanded bbox (${overpassBboxString})…`,
  );

  const manualZones = await loadManualZones();

  const zoneFeatures: ZoneFeature[] = [];
  const categoryStats = {} as Record<ZoneCategoryId, CategoryMetaStats>;

  for (const category of ZONE_CATEGORIES) {
    const { zoneFeature, stats } = await processCategory(
      category,
      overpassBboxString,
      boundaryFeature,
      manualZones.byCategory[category.id],
    );

    categoryStats[category.id] = stats;
    if (zoneFeature) {
      zoneFeatures.push(zoneFeature);
    }

    console.log(
      `  -> ${category.id}: ${stats.rawOsmCount} OSM objects, ${stats.manualCount} manual -> ${stats.featureCount} clipped polygon part(s)`,
    );

    // Gentle pause between Overpass requests to respect public server limits
    await sleep(600);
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

  // 4. Write build metadata
  const meta: GeodataMeta = {
    updatedAt: new Date().toISOString(),
    sourceAttribution: "© OpenStreetMap contributors (ODbL)",
    municipalityName: "Samtgemeinde Elbmarsch",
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
