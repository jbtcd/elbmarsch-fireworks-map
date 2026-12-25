import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { Feature, GeoJsonProperties, Geometry } from "geojson";
import {
  DEFAULT_ZONE_CATEGORIES,
  isZoneCategoryId,
  type ZoneCategoryId,
} from "../src/config/rules.config";
import type { ManualZoneFileMeta } from "../src/types/zones";

export interface LoadedManualFeature {
  readonly feature: Feature<Geometry, GeoJsonProperties>;
  readonly categoryId: ZoneCategoryId;
  readonly sourceRelPath: string;
  readonly featureIndex: number;
}

export interface LoadedManualZonesResult {
  readonly byCategory: Readonly<
    Record<ZoneCategoryId, readonly LoadedManualFeature[]>
  >;
  readonly files: readonly ManualZoneFileMeta[];
  readonly totalFiles: number;
  readonly totalFeatures: number;
}

interface DiscoveredFile {
  readonly fullPath: string;
  readonly relPath: string;
}

const VALID_GEOMETRY_TYPES = new Set<string>([
  "Point",
  "MultiPoint",
  "LineString",
  "MultiLineString",
  "Polygon",
  "MultiPolygon",
  "GeometryCollection",
]);

function toPosixNormalizedPath(rootDir: string, targetPath: string): string {
  return path
    .relative(rootDir, targetPath)
    .split(path.sep)
    .join("/")
    .normalize("NFC");
}

async function walkGeoJsonFiles(
  currentDir: string,
  rootDir: string,
): Promise<readonly DiscoveredFile[]> {
  let entries;
  try {
    entries = await readdir(currentDir, { withFileTypes: true });
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error as NodeJS.ErrnoException).code === "ENOENT"
    ) {
      return [];
    }
    throw error;
  }

  const discovered: DiscoveredFile[] = [];

  for (const entry of entries) {
    // Ignore hidden dotfiles and dotfolders (.gitkeep, .DS_Store, etc.)
    if (entry.name.startsWith(".")) {
      continue;
    }

    const fullPath = path.join(currentDir, entry.name);

    if (entry.isDirectory()) {
      const nested = await walkGeoJsonFiles(fullPath, rootDir);
      discovered.push(...nested);
    } else if (entry.isFile() && /\.geojson$/i.test(entry.name)) {
      discovered.push({
        fullPath,
        relPath: toPosixNormalizedPath(rootDir, fullPath),
      });
    }
  }

  return discovered;
}

function validateGeometry(
  geometry: unknown,
  relPath: string,
  featureIndex: number,
): asserts geometry is Geometry {
  if (!geometry || typeof geometry !== "object") {
    throw new Error(
      `Invalid or missing geometry in "${relPath}" (feature index ${featureIndex}).`,
    );
  }

  const candidate = geometry as {
    readonly type?: unknown;
    readonly coordinates?: unknown;
    readonly geometries?: unknown;
  };

  if (
    typeof candidate.type !== "string" ||
    !VALID_GEOMETRY_TYPES.has(candidate.type)
  ) {
    throw new Error(
      `Unsupported geometry.type ${JSON.stringify(candidate.type)} in "${relPath}" (feature index ${featureIndex}).`,
    );
  }

  if (candidate.type === "GeometryCollection") {
    if (!Array.isArray(candidate.geometries)) {
      throw new Error(
        `Missing geometries array on GeometryCollection in "${relPath}" (feature index ${featureIndex}).`,
      );
    }
  } else if (
    !Array.isArray(candidate.coordinates) ||
    candidate.coordinates.length === 0
  ) {
    throw new Error(
      `Invalid or empty geometry.coordinates in "${relPath}" (feature index ${featureIndex}).`,
    );
  }
}

function extractRawFeatures(parsed: unknown, relPath: string): readonly unknown[] {
  if (!parsed || typeof parsed !== "object") {
    throw new Error(
      `Invalid GeoJSON root in "${relPath}": expected a FeatureCollection or Feature object.`,
    );
  }

  const root = parsed as {
    readonly type?: unknown;
    readonly features?: unknown;
  };

  if (root.type === "FeatureCollection") {
    if (!Array.isArray(root.features)) {
      throw new Error(
        `Invalid FeatureCollection in "${relPath}": "features" must be an array.`,
      );
    }
    return root.features;
  }

  if (root.type === "Feature") {
    return [parsed];
  }

  throw new Error(
    `Unsupported GeoJSON type ${JSON.stringify(root.type)} in "${relPath}": expected "FeatureCollection" or "Feature".`,
  );
}

/**
 * Recursively discovers, deterministically sorts, and strictly validates all `.geojson`
 * files under `manualZonesDir`.
 */
export async function loadManualZonesDirectory(
  manualZonesDir: string,
): Promise<LoadedManualZonesResult> {
  const byCategory = Object.fromEntries(
    DEFAULT_ZONE_CATEGORIES.map((category) => [
      category.id,
      [] as LoadedManualFeature[],
    ]),
  ) as Record<ZoneCategoryId, LoadedManualFeature[]>;

  const discovered = [...(await walkGeoJsonFiles(manualZonesDir, manualZonesDir))].sort(
    (a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0),
  );

  const fileSummaries: ManualZoneFileMeta[] = [];
  let totalFeatures = 0;

  for (const file of discovered) {
    const rawContent = await readFile(file.fullPath, "utf8");
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawContent);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Malformed JSON in manual zones file "${file.relPath}": ${detail}`,
      );
    }

    const rawFeatures = extractRawFeatures(parsed, file.relPath);
    let fileFeatureCount = 0;

    for (let index = 0; index < rawFeatures.length; index += 1) {
      const rawFeature = rawFeatures[index];
      if (
        !rawFeature ||
        typeof rawFeature !== "object" ||
        (rawFeature as { readonly type?: unknown }).type !== "Feature"
      ) {
        throw new Error(
          `Invalid GeoJSON Feature in "${file.relPath}" (feature index ${index}).`,
        );
      }

      const candidate = rawFeature as {
        readonly type: "Feature";
        readonly geometry?: unknown;
        readonly properties?: unknown;
      };

      validateGeometry(candidate.geometry, file.relPath, index);

      const props =
        candidate.properties && typeof candidate.properties === "object"
          ? (candidate.properties as Record<string, unknown>)
          : null;
      const categoryId = props?.categoryId;

      if (!isZoneCategoryId(categoryId)) {
        throw new Error(
          `Unknown or missing properties.categoryId ${JSON.stringify(
            categoryId,
          )} in "${file.relPath}" (feature index ${index}).`,
        );
      }

      const validatedFeature: Feature<Geometry, GeoJsonProperties> = {
        type: "Feature",
        properties: props,
        geometry: candidate.geometry,
      };

      byCategory[categoryId].push({
        feature: validatedFeature,
        categoryId,
        sourceRelPath: file.relPath,
        featureIndex: index,
      });

      fileFeatureCount += 1;
      totalFeatures += 1;
    }

    fileSummaries.push({
      path: file.relPath,
      featureCount: fileFeatureCount,
    });
  }

  return {
    byCategory,
    files: fileSummaries,
    totalFiles: fileSummaries.length,
    totalFeatures,
  };
}
