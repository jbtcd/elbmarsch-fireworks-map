import type { Feature, FeatureCollection, Polygon, Position } from "geojson";
import {
  DEFAULT_ZONE_CATEGORIES,
  type DistrictId,
  type EffectiveZoneRule,
  getEffectiveZoneRule,
  getRegionById,
  isDistrictId,
  isRegionId,
  isStateId,
  isZoneCategoryId,
  type RegionId,
  type RegionRuleConfig,
  type StateId,
  type ZoneCategoryId,
} from "@/config/rules.config";
import type {
  BBoxTuple,
  RegionsIndex,
  RegionsIndexDistrictEntry,
  RegionsIndexEntry,
  RegionsIndexStateEntry,
} from "@/types/zones";

export type LngLatTuple = readonly [number, number];
export type BoundingBox2D = BBoxTuple;
export type RegionFocusTarget =
  | "all"
  | `state:${StateId}`
  | `district:${DistrictId}`
  | RegionId;

export interface ResolvedActivePointRules {
  readonly region: RegionRuleConfig;
  readonly rules: readonly EffectiveZoneRule[];
  readonly specialRegionalBanNotice?: string;
}

export function parseRegionFocusTarget(raw: string): RegionFocusTarget {
  if (raw === "all") {
    return "all";
  }
  if (raw.startsWith("state:")) {
    const candidate = raw.slice("state:".length);
    if (isStateId(candidate)) {
      return `state:${candidate}`;
    }
  }
  if (raw.startsWith("district:")) {
    const candidate = raw.slice("district:".length);
    if (isDistrictId(candidate)) {
      return `district:${candidate}`;
    }
  }
  if (isRegionId(raw)) {
    return raw;
  }
  return "all";
}

/**
 * Checks whether a 2D coordinate `[lng, lat]` lies inside `[minLng, minLat, maxLng, maxLat]`.
 */
export function isPointInBbox(
  coord: LngLatTuple,
  box: BoundingBox2D,
  marginDeg = 0,
): boolean {
  return (
    coord[0] >= box[0] - marginDeg &&
    coord[0] <= box[2] + marginDeg &&
    coord[1] >= box[1] - marginDeg &&
    coord[1] <= box[3] + marginDeg
  );
}

/**
 * Expands a 2D bounding box by a configurable kilometer radius for MapLibre `maxBounds`
 * without pulling heavy geometry libraries into the client bundle.
 */
export function expandBboxByKm(
  box: BoundingBox2D,
  paddingKm: number,
): BoundingBox2D {
  const safeKm = Math.max(0, paddingKm);
  const midLatRad = (((box[1] + box[3]) * 0.5) * Math.PI) / 180;
  const latDeg = safeKm / 111.32;
  const lonDeg = safeKm / (111.32 * Math.max(0.2, Math.cos(midLatRad)));
  return [
    box[0] - lonDeg,
    box[1] - latDeg,
    box[2] + lonDeg,
    box[3] + latDeg,
  ] as const;
}

/**
 * Lightweight geodesic circle approximation (48 segments) for the client-side
 * GPS accuracy halo, avoiding `@turf/turf` in the browser bundle.
 */
export function createUserAccuracyCircle(
  coordinate: LngLatTuple,
  accuracyMeters: number,
  steps = 48,
): Feature<Polygon> {
  const clampedMeters = Number.isFinite(accuracyMeters)
    ? Math.max(10, Math.min(accuracyMeters, 5_000))
    : 50;

  const [lng, lat] = coordinate;
  const latDegPerMeter = 1 / 111_320;
  const lonDegPerMeter =
    1 / (111_320 * Math.max(0.15, Math.cos((lat * Math.PI) / 180)));
  const radiusLat = clampedMeters * latDegPerMeter;
  const radiusLon = clampedMeters * lonDegPerMeter;

  const ring: Position[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const angle = (i / steps) * Math.PI * 2;
    ring.push([
      lng + Math.cos(angle) * radiusLon,
      lat + Math.sin(angle) * radiusLat,
    ]);
  }

  return {
    type: "Feature",
    properties: {},
    geometry: {
      type: "Polygon",
      coordinates: [ring],
    },
  };
}

/**
 * Builds a world-covering Web Mercator GeoJSON polygon with a rectangular hole
 * matching the outer bounding box of the `admin.pmtiles` `mask` layer so that
 * wide viewports and zoomed-out views stay seamlessly dimmed all the way to the
 * viewport edges without bloating `admin.pmtiles` with global high-zoom tiles.
 */
export function createOuterMaskFrame(
  innerMaskBounds: BoundingBox2D,
): FeatureCollection<Polygon> {
  const WORLD_MIN_LON = -180;
  const WORLD_MAX_LON = 180;
  const WORLD_MIN_LAT = -85;
  const WORLD_MAX_LAT = 85;

  const minLon = Math.max(
    WORLD_MIN_LON,
    Math.min(WORLD_MAX_LON, innerMaskBounds[0]),
  );
  const minLat = Math.max(
    WORLD_MIN_LAT,
    Math.min(WORLD_MAX_LAT, innerMaskBounds[1]),
  );
  const maxLon = Math.max(
    WORLD_MIN_LON,
    Math.min(WORLD_MAX_LON, innerMaskBounds[2]),
  );
  const maxLat = Math.max(
    WORLD_MIN_LAT,
    Math.min(WORLD_MAX_LAT, innerMaskBounds[3]),
  );

  if (
    !(minLon < maxLon && minLat < maxLat) ||
    (minLon <= WORLD_MIN_LON &&
      maxLon >= WORLD_MAX_LON &&
      minLat <= WORLD_MIN_LAT &&
      maxLat >= WORLD_MAX_LAT)
  ) {
    return {
      type: "FeatureCollection",
      features: [],
    };
  }

  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "Polygon",
          coordinates: [
            // Outer ring (counter-clockwise, RFC 7946)
            [
              [WORLD_MIN_LON, WORLD_MIN_LAT],
              [WORLD_MAX_LON, WORLD_MIN_LAT],
              [WORLD_MAX_LON, WORLD_MAX_LAT],
              [WORLD_MIN_LON, WORLD_MAX_LAT],
              [WORLD_MIN_LON, WORLD_MIN_LAT],
            ],
            // Inner cutout matching admin.pmtiles mask bbox (clockwise hole)
            [
              [minLon, minLat],
              [minLon, maxLat],
              [maxLon, maxLat],
              [maxLon, minLat],
              [minLon, minLat],
            ],
          ],
        },
      },
    ],
  };
}

/**
 * Fast O(N) bbox pre-check over `regions-index.json` used by `LocateButton`
 * before flying to a user's GPS coordinate.
 */
export function isCoordinateInsideAnyRegionBbox(
  coordinate: LngLatTuple,
  regionsIndex: RegionsIndex | null,
): boolean {
  if (!regionsIndex) {
    return false;
  }
  if (!isPointInBbox(coordinate, regionsIndex.bounds)) {
    return false;
  }
  return regionsIndex.regions.some((entry) =>
    isPointInBbox(coordinate, entry.bbox),
  );
}

/**
 * Looks up a target bounding box (`"all"`, `state:<id>`, `district:<id>`, or
 * `<regionId>`) directly from the compact `regions-index.json`.
 */
export function resolveFocusTargetBbox(
  target: RegionFocusTarget,
  regionsIndex: RegionsIndex | null,
): BoundingBox2D | null {
  if (!regionsIndex) {
    return null;
  }
  if (target === "all") {
    return regionsIndex.bounds;
  }
  if (target.startsWith("state:")) {
    const stateId = target.slice("state:".length);
    const match = regionsIndex.states.find((s) => s.id === stateId);
    return match?.bbox ?? null;
  }
  if (target.startsWith("district:")) {
    const districtId = target.slice("district:".length);
    const match = regionsIndex.districts.find((d) => d.id === districtId);
    return match?.bbox ?? null;
  }
  const regionMatch = regionsIndex.regions.find((r) => r.id === target);
  return regionMatch?.bbox ?? null;
}

/**
 * Resolves the active `RegionId` and deduplicated effective rules purely from
 * GPU-rendered MapLibre vector tile features (`regions-hit-layer` + `zones-fill`).
 */
export function resolveActiveRulesFromRenderedFeatures(
  regionHitFeatures: readonly {
    readonly properties?: Record<string, unknown> | null;
  }[],
  zoneHitFeatures: readonly {
    readonly properties?: Record<string, unknown> | null;
  }[],
): ResolvedActivePointRules | null {
  let activeRegionId: RegionId | null = null;

  for (const feature of regionHitFeatures) {
    const candidate = feature.properties?.regionId;
    if (isRegionId(candidate)) {
      activeRegionId = candidate;
      break;
    }
  }

  if (!activeRegionId) {
    for (const feature of zoneHitFeatures) {
      const candidate = feature.properties?.regionId;
      if (isRegionId(candidate)) {
        activeRegionId = candidate;
        break;
      }
    }
  }

  if (!activeRegionId) {
    return null;
  }

  const matchedCategoryIds = new Set<ZoneCategoryId>();
  for (const feature of zoneHitFeatures) {
    const featureRegionId = feature.properties?.regionId;
    if (
      featureRegionId !== undefined &&
      featureRegionId !== null &&
      featureRegionId !== activeRegionId
    ) {
      continue;
    }

    const rawCategoryId = feature.properties?.categoryId;
    if (isZoneCategoryId(rawCategoryId)) {
      matchedCategoryIds.add(rawCategoryId);
    }
  }

  if (matchedCategoryIds.size === 0) {
    return null;
  }

  const resolvedRules: EffectiveZoneRule[] = [];
  for (const category of DEFAULT_ZONE_CATEGORIES) {
    if (!matchedCategoryIds.has(category.id)) {
      continue;
    }
    const effective = getEffectiveZoneRule(activeRegionId, category.id);
    if (effective.enabled) {
      resolvedRules.push(effective);
    }
  }

  if (resolvedRules.length === 0) {
    return null;
  }

  const region = getRegionById(activeRegionId);
  return {
    region,
    rules: resolvedRules,
    ...(region.specialRegionalBanNotice
      ? { specialRegionalBanNotice: region.specialRegionalBanNotice }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// Fast Client-Side German Search over `regions-index.json`
// ---------------------------------------------------------------------------

export function normalizeGermanSearchText(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
}

export interface RegionSearchMatch {
  readonly entry: RegionsIndexEntry;
  readonly district: RegionsIndexDistrictEntry | undefined;
  readonly state: RegionsIndexStateEntry | undefined;
  readonly matchedMemberName?: string;
  readonly score: number;
}

export interface DistrictSearchMatch {
  readonly entry: RegionsIndexDistrictEntry;
  readonly state: RegionsIndexStateEntry | undefined;
  readonly score: number;
}

export interface StateSearchMatch {
  readonly entry: RegionsIndexStateEntry;
  readonly score: number;
}

export interface RegionsIndexSearchResult {
  readonly states: readonly StateSearchMatch[];
  readonly districts: readonly DistrictSearchMatch[];
  readonly regions: readonly RegionSearchMatch[];
  readonly totalMatches: number;
  readonly truncated: boolean;
}

function scoreFieldMatch(
  normalizedField: string,
  normalizedQuery: string,
  baseScore: number,
): number {
  if (!normalizedQuery) return baseScore;
  if (normalizedField === normalizedQuery) return baseScore + 100;
  if (normalizedField.startsWith(normalizedQuery)) return baseScore + 60;
  if (
    normalizedField.includes(` ${normalizedQuery}`) ||
    normalizedField.includes(`-${normalizedQuery}`)
  ) {
    return baseScore + 35;
  }
  if (normalizedField.includes(normalizedQuery)) return baseScore + 15;
  return 0;
}

/**
 * Searches `regions-index.json` instantaneously across states, districts,
 * regions, and member municipalities (e.g., `"Tespe"` -> `"Samtgemeinde Elbmarsch"`),
 * capping rendered results so DOM size stays small even at 600+ regions.
 */
export function searchRegionsIndex(
  index: RegionsIndex | null,
  rawQuery: string,
  options?: {
    readonly maxResults?: number;
    readonly includeStates?: boolean;
    readonly includeDistricts?: boolean;
    readonly stateFilter?: StateId | "all";
  },
): RegionsIndexSearchResult {
  if (!index) {
    return {
      states: [],
      districts: [],
      regions: [],
      totalMatches: 0,
      truncated: false,
    };
  }

  const maxResults = options?.maxResults ?? 45;
  const includeStates = options?.includeStates ?? false;
  const includeDistricts = options?.includeDistricts ?? false;
  const stateFilter = options?.stateFilter ?? "all";
  const q = normalizeGermanSearchText(rawQuery);

  const stateById = new Map(index.states.map((s) => [s.id, s]));
  const districtById = new Map(index.districts.map((d) => [d.id, d]));

  const matchedStates: StateSearchMatch[] = [];
  if (includeStates && index.states.length > 1) {
    for (const s of index.states) {
      if (stateFilter !== "all" && s.id !== stateFilter) continue;
      const score = q
        ? Math.max(
            scoreFieldMatch(normalizeGermanSearchText(s.name), q, 20),
            scoreFieldMatch(normalizeGermanSearchText(s.shortLabel), q, 20),
          )
        : 20;
      if (score > 0) {
        matchedStates.push({ entry: s, score });
      }
    }
    matchedStates.sort(
      (a, b) =>
        b.score - a.score || a.entry.name.localeCompare(b.entry.name, "de"),
    );
  }

  const matchedDistricts: DistrictSearchMatch[] = [];
  if (includeDistricts) {
    for (const d of index.districts) {
      if (stateFilter !== "all" && d.stateId !== stateFilter) continue;
      const state = stateById.get(d.stateId);
      const score = q
        ? Math.max(
            scoreFieldMatch(normalizeGermanSearchText(d.name), q, 15),
            scoreFieldMatch(normalizeGermanSearchText(d.shortLabel), q, 15),
            state
              ? scoreFieldMatch(normalizeGermanSearchText(state.name), q, 5)
              : 0,
          )
        : 15;
      if (score > 0) {
        matchedDistricts.push({ entry: d, state, score });
      }
    }
    matchedDistricts.sort(
      (a, b) =>
        b.score - a.score || a.entry.name.localeCompare(b.entry.name, "de"),
    );
  }

  const matchedRegions: RegionSearchMatch[] = [];
  for (const r of index.regions) {
    if (stateFilter !== "all" && r.stateId !== stateFilter) continue;
    const district = districtById.get(r.districtId);
    const state = stateById.get(r.stateId);

    if (!q) {
      matchedRegions.push({ entry: r, district, state, score: 10 });
      continue;
    }

    let bestScore = Math.max(
      scoreFieldMatch(normalizeGermanSearchText(r.shortLabel), q, 40),
      scoreFieldMatch(normalizeGermanSearchText(r.name), q, 35),
      district
        ? scoreFieldMatch(normalizeGermanSearchText(district.name), q, 10)
        : 0,
      district
        ? scoreFieldMatch(normalizeGermanSearchText(district.shortLabel), q, 10)
        : 0,
      state ? scoreFieldMatch(normalizeGermanSearchText(state.name), q, 5) : 0,
    );

    let matchedMemberName: string | undefined;
    if (r.memberMunicipalityNames) {
      for (const member of r.memberMunicipalityNames) {
        const memberScore = scoreFieldMatch(
          normalizeGermanSearchText(member),
          q,
          30,
        );
        if (memberScore > bestScore) {
          bestScore = memberScore;
          matchedMemberName = member;
        } else if (memberScore > 0 && !matchedMemberName) {
          matchedMemberName = member;
        }
      }
    }

    if (bestScore > 0) {
      matchedRegions.push({
        entry: r,
        district,
        state,
        ...(matchedMemberName ? { matchedMemberName } : {}),
        score: bestScore,
      });
    }
  }

  matchedRegions.sort(
    (a, b) =>
      b.score - a.score ||
      a.entry.shortLabel.localeCompare(b.entry.shortLabel, "de"),
  );

  const totalMatches =
    matchedStates.length + matchedDistricts.length + matchedRegions.length;

  let remaining = maxResults;
  const slicedStates = matchedStates.slice(0, remaining);
  remaining = Math.max(0, remaining - slicedStates.length);
  const slicedDistricts = matchedDistricts.slice(0, remaining);
  remaining = Math.max(0, remaining - slicedDistricts.length);
  const slicedRegions = matchedRegions.slice(0, remaining);

  return {
    states: slicedStates,
    districts: slicedDistricts,
    regions: slicedRegions,
    totalMatches,
    truncated:
      slicedStates.length + slicedDistricts.length + slicedRegions.length <
      totalMatches,
  };
}
