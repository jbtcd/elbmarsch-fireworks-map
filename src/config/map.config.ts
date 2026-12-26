import { ALL_STATE_REGION_CATALOG } from "./catalog/all-states.catalog";
import type { StateId } from "./states.config";

export interface AddressSearchConfig {
  readonly enabled: boolean;
  readonly endpoint: string;
  readonly debounceMs: number;
  readonly minQueryLength: number;
  readonly limit: number;
  /** `[minLon, minLat, maxLon, maxLat]` fallback search window for active coverage. */
  readonly bbox: readonly [number, number, number, number];
}

export interface MapConfig {
  readonly styleUrl: string;
  readonly initialCenter: readonly [number, number];
  readonly initialZoom: number;
  /**
   * Zoom ordering invariant:
   * `minZoom (5.5) <= zonesLayerMinZoom (9.5) <= locateTargetZoom (14) <= locateMaxZoom (18) <= maxZoom (18)`
   */
  readonly minZoom: number;
  readonly maxZoom: number;
  /**
   * Style-level `minzoom` at which the PMTiles `zones` fill/outline layers become
   * visible (tiles are built for z9–z14 and overzoom smoothly up to z18).
   */
  readonly zonesLayerMinZoom: number;
  readonly boundsPaddingRatio: number;
  readonly maxBoundsPaddingKm: number;
  readonly queryBboxBufferMeters: number;
  /**
   * Target zoom level when flying to a user's located position or geocoded address.
   * Must stay `>= zonesLayerMinZoom` so nearby prohibition zones render immediately.
   */
  readonly locateTargetZoom: number;
  /** Upper zoom cap when flying to a precise GPS fix. */
  readonly locateMaxZoom: number;
  /** Timeout (ms) for `navigator.geolocation.getCurrentPosition`. */
  readonly locateTimeoutMs: number;
  readonly addressSearch: AddressSearchConfig;
  readonly mask: {
    readonly fillColor: string;
    readonly fillOpacity: number;
  };
  readonly regionDivider: {
    readonly lineColor: string;
    readonly lineWidth: number;
    readonly lineOpacity: number;
    readonly lineDasharray: readonly [number, number];
  };
  readonly districtDivider: {
    readonly lineColor: string;
    readonly lineWidth: number;
    readonly lineOpacity: number;
    readonly haloColor: string;
    readonly haloWidth: number;
    readonly haloOpacity: number;
  };
  readonly stateDivider: {
    readonly lineColor: string;
    readonly lineWidth: number;
    readonly lineOpacity: number;
    readonly haloColor: string;
    readonly haloWidth: number;
    readonly haloOpacity: number;
  };
  readonly boundary: {
    readonly lineColor: string;
    readonly lineWidth: number;
    readonly lineOpacity: number;
    readonly haloColor: string;
    readonly haloWidth: number;
    readonly haloOpacity: number;
  };
  readonly zonesOutlineOpacity: number;
  readonly zonesOutlineWidth: number;
}

const DEFAULT_STYLE_URL = "https://tiles.openfreemap.org/styles/positron";

const NORTHERN_STATE_IDS: ReadonlySet<StateId> = new Set([
  "ni",
  "sh",
  "hh",
  "hb",
]);

const activeCatalogStateIds = new Set<StateId>(
  ALL_STATE_REGION_CATALOG.map((region) => region.stateId),
);

const isNorthernGermanyOnly =
  activeCatalogStateIds.size > 0 &&
  Array.from(activeCatalogStateIds).every((sid) => NORTHERN_STATE_IDS.has(sid));

export const MAP_CONFIG: MapConfig = {
  // Switchable centrally (or via NEXT_PUBLIC_MAP_STYLE_URL) if migrating to Mapbox later.
  styleUrl: process.env.NEXT_PUBLIC_MAP_STYLE_URL?.trim() || DEFAULT_STYLE_URL,
  initialCenter: isNorthernGermanyOnly
    ? ([9.95, 53.14] as const)
    : ([10.45, 51.16] as const),
  initialZoom: isNorthernGermanyOnly ? 8.5 : 6.0,
  minZoom: isNorthernGermanyOnly ? 5.5 : 5.0,
  maxZoom: 18,
  zonesLayerMinZoom: 9.5,
  boundsPaddingRatio: 0.055,
  maxBoundsPaddingKm: 12,
  queryBboxBufferMeters: 250,
  locateTargetZoom: 14,
  locateMaxZoom: 18,
  locateTimeoutMs: 10_000,
  addressSearch: {
    enabled: true,
    endpoint: "https://photon.komoot.io/api/",
    debounceMs: 350,
    minQueryLength: 3,
    limit: 5,
    bbox: isNorthernGermanyOnly
      ? ([6.5, 51.2, 11.7, 55.1] as const)
      : ([5.85, 47.25, 15.05, 55.1] as const),
  },
  mask: {
    fillColor: "#0f172a",
    fillOpacity: 0.65,
  },
  regionDivider: {
    lineColor: "#475569",
    lineWidth: 1.15,
    lineOpacity: 0.55,
    lineDasharray: [3, 3],
  },
  districtDivider: {
    lineColor: "#1e293b",
    lineWidth: 2.0,
    lineOpacity: 0.82,
    haloColor: "#f8fafc",
    haloWidth: 3.6,
    haloOpacity: 0.65,
  },
  stateDivider: {
    lineColor: "#0f172a",
    lineWidth: 2.6,
    lineOpacity: 0.9,
    haloColor: "#ffffff",
    haloWidth: 4.8,
    haloOpacity: 0.85,
  },
  boundary: {
    lineColor: "#0f172a",
    lineWidth: 2.25,
    lineOpacity: 0.92,
    haloColor: "#ffffff",
    haloWidth: 4.5,
    haloOpacity: 0.85,
  },
  zonesOutlineOpacity: 0.45,
  zonesOutlineWidth: 0.8,
} as const;
