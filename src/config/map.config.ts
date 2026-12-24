export interface MapConfig {
  readonly styleUrl: string;
  readonly initialCenter: readonly [number, number];
  readonly initialZoom: number;
  readonly minZoom: number;
  readonly maxZoom: number;
  readonly boundsPaddingRatio: number;
  readonly maxBoundsPaddingKm: number;
  readonly queryBboxBufferMeters: number;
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

export const MAP_CONFIG: MapConfig = {
  // Switchable centrally (or via NEXT_PUBLIC_MAP_STYLE_URL) if migrating to Mapbox later.
  styleUrl: process.env.NEXT_PUBLIC_MAP_STYLE_URL?.trim() || DEFAULT_STYLE_URL,
  initialCenter: [10.45, 53.33] as const,
  initialZoom: 10.4,
  minZoom: 9,
  maxZoom: 18,
  boundsPaddingRatio: 0.06,
  maxBoundsPaddingKm: 5,
  queryBboxBufferMeters: 250,
  mask: {
    fillColor: "#0f172a",
    fillOpacity: 0.65,
  },
  regionDivider: {
    lineColor: "#334155",
    lineWidth: 1.5,
    lineOpacity: 0.65,
    lineDasharray: [4, 3],
  },
  boundary: {
    lineColor: "#0f172a",
    lineWidth: 2.25,
    lineOpacity: 0.92,
    haloColor: "#ffffff",
    haloWidth: 4.5,
    haloOpacity: 0.85,
  },
  zonesOutlineOpacity: 0.75,
  zonesOutlineWidth: 1,
} as const;
