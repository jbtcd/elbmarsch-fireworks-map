import { bbox, booleanPointInPolygon, buffer, point } from "@turf/turf";
import type { RegionId } from "@/config/regions.config";
import { isZoneCategoryId, ZONE_CATEGORIES } from "@/config/zones.config";
import type {
  BoundaryFeatureCollection,
  RegionFeatureCollection,
  RegionFeatureProperties,
  ZoneCategoryConfig,
  ZoneCategoryId,
} from "@/types/zones";

export type LngLatTuple = readonly [number, number];
export type BoundingBox2D = readonly [number, number, number, number];

/**
 * Computes the [minLng, minLat, maxLng, maxLat] bounding box of a boundary collection.
 */
export function computeBoundaryBbox(
  boundary: BoundaryFeatureCollection,
): BoundingBox2D {
  const [minLng, minLat, maxLng, maxLat] = bbox(boundary);
  return [minLng, minLat, maxLng, maxLat] as const;
}

/**
 * Computes the [minLng, minLat, maxLng, maxLat] bounding box of a single Samtgemeinde region.
 */
export function computeRegionBbox(
  regions: RegionFeatureCollection | null,
  regionId: RegionId,
): BoundingBox2D | null {
  if (!regions) {
    return null;
  }
  const match = regions.features.find(
    (feature) => feature.properties?.regionId === regionId,
  );
  if (!match) {
    return null;
  }
  const [minLng, minLat, maxLng, maxLat] = bbox(match);
  return [minLng, minLat, maxLng, maxLat] as const;
}

/**
 * Expands the combined boundary by a configurable kilometer radius to calculate MapLibre `maxBounds`.
 */
export function computeMaxBounds(
  boundary: BoundaryFeatureCollection,
  paddingKm: number,
): BoundingBox2D {
  const expanded = buffer(boundary, paddingKm, { units: "kilometers" });
  const target = expanded ?? boundary;
  const [minLng, minLat, maxLng, maxLat] = bbox(target);
  return [minLng, minLat, maxLng, maxLat] as const;
}

/**
 * Checks whether a geographic coordinate lies inside the combined covered area boundary.
 */
export function isCoordinateInsideBoundary(
  coordinate: LngLatTuple,
  boundary: BoundaryFeatureCollection | null,
): boolean {
  if (!boundary || boundary.features.length === 0) {
    return false;
  }
  const pt = point([coordinate[0], coordinate[1]]);
  return boundary.features.some((feature) => booleanPointInPolygon(pt, feature));
}

/**
 * Identifies which Samtgemeinde contains the given geographic coordinate.
 */
export function resolveRegionAtCoordinate(
  coordinate: LngLatTuple,
  regions: RegionFeatureCollection | null,
): RegionFeatureProperties | null {
  if (!regions || regions.features.length === 0) {
    return null;
  }
  const pt = point([coordinate[0], coordinate[1]]);
  const match = regions.features.find((feature) =>
    booleanPointInPolygon(pt, feature),
  );
  return match?.properties ?? null;
}

/**
 * Deduplicates queried map features by `categoryId` and returns matching category configs
 * ordered according to `ZONE_CATEGORIES`.
 */
export function resolveActiveCategories(
  features: readonly { readonly properties?: Record<string, unknown> | null }[],
): readonly ZoneCategoryConfig[] {
  const matchedIds = new Set<ZoneCategoryId>();

  for (const feature of features) {
    const rawCategoryId = feature.properties?.categoryId;
    if (isZoneCategoryId(rawCategoryId)) {
      matchedIds.add(rawCategoryId);
    }
  }

  if (matchedIds.size === 0) {
    return [];
  }

  return ZONE_CATEGORIES.filter((category) => matchedIds.has(category.id));
}
