"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import type { FeatureCollection, Point, Polygon } from "geojson";
import maplibregl, {
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  type IControl,
  type LngLatBoundsLike,
} from "maplibre-gl";
import { PMTiles, Protocol } from "pmtiles";
import {
  type JSX,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/atoms/Icon";
import { MapControlsStack } from "@/components/molecules/MapControlsStack";
import type { HoverTooltipState } from "@/components/organisms/HoverZoneTooltip";
import type { TappedZoneState } from "@/components/organisms/MobileZoneSheet";
import { MAP_CONFIG } from "@/config/map.config";
import {
  DEFAULT_ZONE_CATEGORIES,
  GERMAN_UI_COPY,
  getRegionById,
  isRegionId,
  type RegionId,
  type ZoneCategoryId,
} from "@/config/rules.config";
import { toAbsoluteBrowserUrl, withDataBaseUrl } from "@/config/site.config";
import {
  type BoundingBox2D,
  createOuterMaskFrame,
  createUserAccuracyCircle,
  expandBboxByKm,
  isCoordinateInsideAnyRegionBbox,
  type RegionFocusTarget,
  resolveActiveRulesFromRenderedFeatures,
  resolveFocusTargetBbox,
} from "@/lib/geo-queries";
import type { GeodataMeta, RegionsIndex } from "@/types/zones";

export interface FireworksMapHandle {
  readonly resetView: () => void;
  readonly focusRegion: (target: RegionFocusTarget) => void;
  readonly flyToCoordinate: (lng: number, lat: number, zoom?: number) => void;
}

export interface FireworksMapProps {
  readonly visibleCategoryIds: ReadonlySet<ZoneCategoryId>;
  readonly onHoverChange: (state: HoverTooltipState | null) => void;
  readonly onTapZone: (state: TappedZoneState | null) => void;
  readonly onMetaLoaded?: (meta: GeodataMeta) => void;
  readonly onRegionsIndexLoaded?: (index: RegionsIndex) => void;
  readonly onActiveRegionChange?: (regionId: RegionId | null) => void;
  readonly mapRef?: Ref<FireworksMapHandle>;
}

const ADMIN_SOURCE_ID = "admin-pmtiles-source";
const ZONES_SOURCE_ID = "zones-pmtiles-source";
const MASK_OUTER_SOURCE_ID = "mask-outer-source";

const REGIONS_HIT_LAYER_ID = "regions-hit-layer";
const ZONES_FILL_LAYER_ID = "zones-fill";
const ZONES_OUTLINE_LAYER_ID = "zones-outline";
const REGION_BORDERS_LAYER_ID = "region-borders-line";
const DISTRICT_BORDERS_HALO_LAYER_ID = "district-borders-halo";
const DISTRICT_BORDERS_LINE_LAYER_ID = "district-borders-line";
const STATE_BORDERS_HALO_LAYER_ID = "state-borders-halo";
const STATE_BORDERS_LINE_LAYER_ID = "state-borders-line";
const MASK_OUTER_FILL_LAYER_ID = "mask-outer-fill";
const MASK_FILL_LAYER_ID = "mask-fill";
const BOUNDARY_HALO_LAYER_ID = "boundary-halo";
const BOUNDARY_LINE_LAYER_ID = "boundary-line";

const USER_ACCURACY_SOURCE_ID = "user-location-accuracy-source";
const USER_ACCURACY_FILL_LAYER_ID = "user-location-accuracy-fill";
const USER_ACCURACY_OUTLINE_LAYER_ID = "user-location-accuracy-outline";
const USER_POINT_SOURCE_ID = "user-location-point-source";
const USER_POINT_HALO_LAYER_ID = "user-location-point-halo";
const USER_POINT_DOT_LAYER_ID = "user-location-point-dot";

const EMPTY_POLYGON_COLLECTION: FeatureCollection<Polygon> = {
  type: "FeatureCollection",
  features: [],
};

const EMPTY_POINT_COLLECTION: FeatureCollection<Point> = {
  type: "FeatureCollection",
  features: [],
};

interface LocateNoticeState {
  readonly tone: "info" | "error";
  readonly message: string;
}

// Module-level ref-counted PMTiles protocol registration safe under React Strict Mode
let sharedPmTilesProtocol: Protocol | null = null;
let protocolMountCount = 0;

function retainPmTilesProtocol(): Protocol {
  if (!sharedPmTilesProtocol) {
    sharedPmTilesProtocol = new Protocol();
    maplibregl.addProtocol("pmtiles", sharedPmTilesProtocol.tile);
  }
  protocolMountCount += 1;
  return sharedPmTilesProtocol;
}

function releasePmTilesProtocol(): void {
  protocolMountCount = Math.max(0, protocolMountCount - 1);
  if (protocolMountCount === 0 && sharedPmTilesProtocol) {
    maplibregl.removeProtocol("pmtiles");
    sharedPmTilesProtocol = null;
  }
}

function buildCategoryColorExpression(): ExpressionSpecification {
  const args: unknown[] = ["match", ["get", "categoryId"]];
  for (const category of DEFAULT_ZONE_CATEGORIES) {
    args.push(category.id, category.color);
  }
  args.push("#dc2626");
  return args as ExpressionSpecification;
}

function buildCategoryOpacityExpression(): ExpressionSpecification {
  const args: unknown[] = ["match", ["get", "categoryId"]];
  for (const category of DEFAULT_ZONE_CATEGORIES) {
    args.push(category.id, category.fillOpacity);
  }
  args.push(0.3);
  return args as ExpressionSpecification;
}

function buildCategorySortKeyExpression(): ExpressionSpecification {
  const args: unknown[] = ["match", ["get", "categoryId"]];
  const total = DEFAULT_ZONE_CATEGORIES.length;
  DEFAULT_ZONE_CATEGORIES.forEach((category, index) => {
    args.push(category.id, total - index);
  });
  args.push(0);
  return args as ExpressionSpecification;
}

function buildCategoryFilter(
  visibleIds: ReadonlySet<ZoneCategoryId>,
): FilterSpecification {
  return ["in", ["get", "categoryId"], ["literal", Array.from(visibleIds)]];
}

function toBoundsLike(bboxTuple: BoundingBox2D): LngLatBoundsLike {
  return [
    [bboxTuple[0], bboxTuple[1]],
    [bboxTuple[2], bboxTuple[3]],
  ];
}

function mapGeolocationErrorToGermanMessage(
  error: GeolocationPositionError,
): string {
  switch (error.code) {
    case error.PERMISSION_DENIED:
      return GERMAN_UI_COPY.locateErrorPermissionDenied;
    case error.POSITION_UNAVAILABLE:
      return GERMAN_UI_COPY.locateErrorPositionUnavailable;
    case error.TIMEOUT:
      return GERMAN_UI_COPY.locateErrorTimeout;
    default:
      return GERMAN_UI_COPY.locateErrorGeneric;
  }
}

function resolveRegionNameFromHitFeatures(
  regionHits: readonly { readonly properties?: Record<string, unknown> | null }[],
  regionsIndex: RegionsIndex | null,
): { readonly regionId: RegionId; readonly name: string } | null {
  for (const feature of regionHits) {
    const candidate = feature.properties?.regionId;
    if (isRegionId(candidate)) {
      const fromIndex = regionsIndex?.regions.find((r) => r.id === candidate);
      return {
        regionId: candidate,
        name: fromIndex?.name ?? getRegionById(candidate).name,
      };
    }
  }
  return null;
}

export function FireworksMap({
  visibleCategoryIds,
  onHoverChange,
  onTapZone,
  onMetaLoaded,
  onRegionsIndexLoaded,
  onActiveRegionChange,
  mapRef,
}: FireworksMapProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<maplibregl.Map | null>(null);
  const regionsIndexRef = useRef<RegionsIndex | null>(null);
  const layersReadyRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const initialVisibleRef =
    useRef<ReadonlySet<ZoneCategoryId>>(visibleCategoryIds);
  initialVisibleRef.current = visibleCategoryIds;

  const onMetaLoadedRef = useRef(onMetaLoaded);
  onMetaLoadedRef.current = onMetaLoaded;

  const onRegionsIndexLoadedRef = useRef(onRegionsIndexLoaded);
  onRegionsIndexLoadedRef.current = onRegionsIndexLoaded;

  const onActiveRegionChangeRef = useRef(onActiveRegionChange);
  onActiveRegionChangeRef.current = onActiveRegionChange;

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [controlsPortalHost, setControlsPortalHost] =
    useState<HTMLDivElement | null>(null);
  const [currentZoom, setCurrentZoom] = useState<number>(
    MAP_CONFIG.initialZoom,
  );
  const [loadError, setLoadError] = useState<boolean>(false);
  const [isLocating, setIsLocating] = useState<boolean>(false);
  const [hasActiveLocation, setHasActiveLocation] = useState<boolean>(false);
  const [locateNotice, setLocateNotice] = useState<LocateNoticeState | null>(
    null,
  );

  const showLocateNotice = useCallback((notice: LocateNoticeState): void => {
    if (noticeTimerRef.current !== null) {
      clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    setLocateNotice(notice);
    noticeTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) {
        setLocateNotice(null);
      }
      noticeTimerRef.current = null;
    }, 9_000);
  }, []);

  const dismissLocateNotice = useCallback((): void => {
    if (noticeTimerRef.current !== null) {
      clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    setLocateNotice(null);
  }, []);

  const fitToBbox = useCallback(
    (bboxTuple: BoundingBox2D, animate: boolean): void => {
      const map = mapInstanceRef.current;
      const container = containerRef.current;
      if (!map || !container) {
        return;
      }

      const padX = Math.round(
        container.clientWidth * MAP_CONFIG.boundsPaddingRatio,
      );
      const padY = Math.round(
        container.clientHeight * MAP_CONFIG.boundsPaddingRatio,
      );

      map.fitBounds(toBoundsLike(bboxTuple), {
        padding: {
          top: Math.max(104, padY),
          bottom: Math.max(56, padY),
          left: Math.max(24, padX),
          right: Math.max(24, padX),
        },
        duration: animate ? 650 : 0,
      });
    },
    [],
  );

  const updateUserLocationOverlay = useCallback(
    (lng: number, lat: number, accuracyMeters: number): void => {
      const map = mapInstanceRef.current;
      if (!map || !layersReadyRef.current) {
        return;
      }

      const accuracySource = map.getSource(USER_ACCURACY_SOURCE_ID) as
        | GeoJSONSource
        | undefined;
      const pointSource = map.getSource(USER_POINT_SOURCE_ID) as
        | GeoJSONSource
        | undefined;

      if (accuracySource) {
        const circleFeature = createUserAccuracyCircle(
          [lng, lat],
          accuracyMeters,
        );
        accuracySource.setData({
          type: "FeatureCollection",
          features: [circleFeature],
        });
      }

      if (pointSource) {
        pointSource.setData({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "Point",
                coordinates: [lng, lat],
              },
            },
          ],
        });
      }
    },
    [],
  );

  const focusRegion = useCallback(
    (target: RegionFocusTarget, animate = true): void => {
      const bboxTuple = resolveFocusTargetBbox(target, regionsIndexRef.current);
      if (bboxTuple) {
        fitToBbox(bboxTuple, animate);
      }
    },
    [fitToBbox],
  );

  const flyToCoordinate = useCallback(
    (lng: number, lat: number, zoom = MAP_CONFIG.locateTargetZoom): void => {
      const map = mapInstanceRef.current;
      if (!map) {
        return;
      }
      updateUserLocationOverlay(lng, lat, 35);
      map.flyTo({
        center: [lng, lat],
        zoom: Math.min(MAP_CONFIG.locateMaxZoom, Math.max(map.getZoom(), zoom)),
        duration: 800,
      });
    },
    [updateUserLocationOverlay],
  );

  const handleZoomToZonesThreshold = useCallback((): void => {
    const map = mapInstanceRef.current;
    if (!map) {
      return;
    }
    const center = map.getCenter();
    map.easeTo({
      center: [center.lng, center.lat],
      zoom: Math.max(map.getZoom(), MAP_CONFIG.zonesLayerMinZoom + 0.15),
      duration: 500,
    });
  }, []);

  const handleZoomIn = useCallback((): void => {
    mapInstanceRef.current?.zoomIn({ duration: 250 });
  }, []);

  const handleZoomOut = useCallback((): void => {
    mapInstanceRef.current?.zoomOut({ duration: 250 });
  }, []);

  const handleLocateMe = useCallback((): void => {
    if (isLocating) {
      return;
    }

    dismissLocateNotice();

    if (
      typeof window === "undefined" ||
      !window.isSecureContext ||
      !("geolocation" in navigator)
    ) {
      showLocateNotice({
        tone: "error",
        message: GERMAN_UI_COPY.locateUnsupportedNotice,
      });
      return;
    }

    setIsLocating(true);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!isMountedRef.current) {
          return;
        }
        setIsLocating(false);

        const lng = position.coords.longitude;
        const lat = position.coords.latitude;
        const accuracy = position.coords.accuracy;

        updateUserLocationOverlay(lng, lat, accuracy);
        setHasActiveLocation(true);

        const inside = isCoordinateInsideAnyRegionBbox(
          [lng, lat],
          regionsIndexRef.current,
        );

        if (!inside) {
          showLocateNotice({
            tone: "info",
            message: GERMAN_UI_COPY.locateOutsideBoundsNotice,
          });
          return;
        }

        const map = mapInstanceRef.current;
        if (map) {
          const targetZoom = Math.min(
            MAP_CONFIG.locateMaxZoom,
            Math.max(map.getZoom(), MAP_CONFIG.locateTargetZoom),
          );
          map.flyTo({
            center: [lng, lat],
            zoom: targetZoom,
            duration: 900,
          });
        }
      },
      (error) => {
        if (!isMountedRef.current) {
          return;
        }
        setIsLocating(false);
        showLocateNotice({
          tone: "error",
          message: mapGeolocationErrorToGermanMessage(error),
        });
      },
      {
        enableHighAccuracy: true,
        timeout: MAP_CONFIG.locateTimeoutMs,
        maximumAge: 30_000,
      },
    );
  }, [
    dismissLocateNotice,
    isLocating,
    showLocateNotice,
    updateUserLocationOverlay,
  ]);

  useImperativeHandle(
    mapRef,
    () => ({
      resetView: () => focusRegion("all", true),
      focusRegion: (target: RegionFocusTarget) => focusRegion(target, true),
      flyToCoordinate,
    }),
    [flyToCoordinate, focusRegion],
  );

  useEffect(() => {
    isMountedRef.current = true;
    const container = containerRef.current;
    if (!container) {
      return;
    }

    let isCancelled = false;
    const pmTilesProtocol = retainPmTilesProtocol();

    const map = new maplibregl.Map({
      container,
      style: MAP_CONFIG.styleUrl,
      center: [MAP_CONFIG.initialCenter[0], MAP_CONFIG.initialCenter[1]],
      zoom: MAP_CONFIG.initialZoom,
      minZoom: MAP_CONFIG.minZoom,
      maxZoom: MAP_CONFIG.maxZoom,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
    });

    // Register AttributionControl first so our unified Locate + +/- stack sits
    // directly above the compact `i` icon in MapLibre's bottom-right flex column.
    map.addControl(
      new maplibregl.AttributionControl({ compact: true }),
      "bottom-right",
    );

    const portalContainer = document.createElement("div");
    portalContainer.className = "maplibregl-ctrl pointer-events-none";
    const reactStackControl: IControl = {
      onAdd: () => portalContainer,
      onRemove: () => {
        portalContainer.remove();
      },
    };

    map.addControl(reactStackControl, "bottom-right");
    setControlsPortalHost(portalContainer);

    const syncCenterRegion = (): void => {
      if (!layersReadyRef.current || !map.getLayer(REGIONS_HIT_LAYER_ID)) {
        return;
      }
      const centerPt: [number, number] = [
        container.clientWidth * 0.5,
        container.clientHeight * 0.5,
      ];
      const hits = map.queryRenderedFeatures(centerPt, {
        layers: [REGIONS_HIT_LAYER_ID],
      });
      const resolved = resolveRegionNameFromHitFeatures(
        hits,
        regionsIndexRef.current,
      );
      onActiveRegionChangeRef.current?.(resolved?.regionId ?? null);
    };

    const handleZoomSync = (): void => {
      setCurrentZoom(map.getZoom());
    };
    map.on("zoom", handleZoomSync);
    map.on("zoomend", handleZoomSync);
    map.on("moveend", syncCenterRegion);
    setCurrentZoom(map.getZoom());

    mapInstanceRef.current = map;

    const adminPmTilesUrl = toAbsoluteBrowserUrl(
      withDataBaseUrl("admin.pmtiles"),
    );
    const zonesPmTilesUrl = toAbsoluteBrowserUrl(
      withDataBaseUrl("zones.pmtiles"),
    );

    let adminArchive = pmTilesProtocol.get(adminPmTilesUrl);
    if (!adminArchive) {
      adminArchive = new PMTiles(adminPmTilesUrl);
      pmTilesProtocol.add(adminArchive);
    }

    // Fetch only compact metadata (`regions-index.json` ~3 KB gz + `meta.json` ~7 KB gz)
    // plus the tiny PMTiles header (reused by the registered Protocol instance) to align
    // the outer world backdrop seamlessly with the `admin.pmtiles` `mask` layer bounds.
    const initialDataPromise = Promise.all([
      fetch(withDataBaseUrl("regions-index.json")).then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status} regions-index.json`);
        return res.json() as Promise<RegionsIndex>;
      }),
      fetch(withDataBaseUrl("meta.json"))
        .then((res) => (res.ok ? (res.json() as Promise<GeodataMeta>) : null))
        .catch(() => null),
      adminArchive.getHeader().catch(() => null),
    ]);

    const styleLoadPromise = new Promise<void>((resolve) => {
      if (map.isStyleLoaded()) {
        resolve();
      } else {
        map.once("load", () => resolve());
      }
    });

    Promise.all([initialDataPromise, styleLoadPromise])
      .then(([[regionsIndex, metaData, adminHeader]]) => {
        if (isCancelled) {
          return;
        }

        regionsIndexRef.current = regionsIndex;
        onRegionsIndexLoadedRef.current?.(regionsIndex);
        if (metaData) {
          onMetaLoadedRef.current?.(metaData);
        }

        fitToBbox(regionsIndex.bounds, false);

        const paddedGeoBounds = expandBboxByKm(
          regionsIndex.bounds,
          MAP_CONFIG.maxBoundsPaddingKm,
        );
        const fitted = map.getBounds();
        const combinedMaxBounds: LngLatBoundsLike = [
          [
            Math.min(paddedGeoBounds[0], fitted.getWest() - 0.03),
            Math.min(paddedGeoBounds[1], fitted.getSouth() - 0.03),
          ],
          [
            Math.max(paddedGeoBounds[2], fitted.getEast() + 0.03),
            Math.max(paddedGeoBounds[3], fitted.getNorth() + 0.03),
          ],
        ];
        map.setMaxBounds(combinedMaxBounds);

        map.addSource(ADMIN_SOURCE_ID, {
          type: "vector",
          url: `pmtiles://${adminPmTilesUrl}`,
        });

        map.addSource(ZONES_SOURCE_ID, {
          type: "vector",
          url: `pmtiles://${zonesPmTilesUrl}`,
        });

        const initialFilter = buildCategoryFilter(initialVisibleRef.current);
        const colorExpr = buildCategoryColorExpression();

        // Layer 1 (invisible GPU hit target): instant O(1) region lookup on hover/tap/center
        map.addLayer({
          id: REGIONS_HIT_LAYER_ID,
          type: "fill",
          source: ADMIN_SOURCE_ID,
          "source-layer": "regions",
          paint: {
            "fill-color": "#000000",
            "fill-opacity": 0,
          },
        });

        // Layer 2: Fireworks prohibition zones (native PMTiles z9–z14, overzooming to z18)
        map.addLayer({
          id: ZONES_FILL_LAYER_ID,
          type: "fill",
          source: ZONES_SOURCE_ID,
          "source-layer": "zones",
          minzoom: MAP_CONFIG.zonesLayerMinZoom,
          filter: initialFilter,
          layout: {
            "fill-sort-key": buildCategorySortKeyExpression(),
          },
          paint: {
            "fill-color": colorExpr,
            "fill-opacity": buildCategoryOpacityExpression(),
          },
        });

        map.addLayer({
          id: ZONES_OUTLINE_LAYER_ID,
          type: "line",
          source: ZONES_SOURCE_ID,
          "source-layer": "zones",
          minzoom: MAP_CONFIG.zonesLayerMinZoom,
          filter: initialFilter,
          paint: {
            "line-color": colorExpr,
            "line-width": MAP_CONFIG.zonesOutlineWidth,
            "line-opacity": MAP_CONFIG.zonesOutlineOpacity,
          },
        });

        // Layer 3a: Precomputed region dividers (same district)
        map.addLayer({
          id: REGION_BORDERS_LAYER_ID,
          type: "line",
          source: ADMIN_SOURCE_ID,
          "source-layer": "region_borders",
          paint: {
            "line-color": MAP_CONFIG.regionDivider.lineColor,
            "line-width": MAP_CONFIG.regionDivider.lineWidth,
            "line-opacity": MAP_CONFIG.regionDivider.lineOpacity,
            "line-dasharray": [...MAP_CONFIG.regionDivider.lineDasharray],
          },
        });

        // Layer 3b: Precomputed district dividers (between districts in same state)
        map.addLayer({
          id: DISTRICT_BORDERS_HALO_LAYER_ID,
          type: "line",
          source: ADMIN_SOURCE_ID,
          "source-layer": "district_borders",
          layout: {
            "line-cap": "round",
            "line-join": "round",
          },
          paint: {
            "line-color": MAP_CONFIG.districtDivider.haloColor,
            "line-width": MAP_CONFIG.districtDivider.haloWidth,
            "line-opacity": MAP_CONFIG.districtDivider.haloOpacity,
          },
        });

        map.addLayer({
          id: DISTRICT_BORDERS_LINE_LAYER_ID,
          type: "line",
          source: ADMIN_SOURCE_ID,
          "source-layer": "district_borders",
          layout: {
            "line-cap": "round",
            "line-join": "round",
          },
          paint: {
            "line-color": MAP_CONFIG.districtDivider.lineColor,
            "line-width": MAP_CONFIG.districtDivider.lineWidth,
            "line-opacity": MAP_CONFIG.districtDivider.lineOpacity,
          },
        });

        // Layer 3c: Precomputed state dividers (ready for NI / SH / HH / HB)
        map.addLayer({
          id: STATE_BORDERS_HALO_LAYER_ID,
          type: "line",
          source: ADMIN_SOURCE_ID,
          "source-layer": "state_borders",
          layout: {
            "line-cap": "round",
            "line-join": "round",
          },
          paint: {
            "line-color": MAP_CONFIG.stateDivider.haloColor,
            "line-width": MAP_CONFIG.stateDivider.haloWidth,
            "line-opacity": MAP_CONFIG.stateDivider.haloOpacity,
          },
        });

        map.addLayer({
          id: STATE_BORDERS_LINE_LAYER_ID,
          type: "line",
          source: ADMIN_SOURCE_ID,
          "source-layer": "state_borders",
          layout: {
            "line-cap": "round",
            "line-join": "round",
          },
          paint: {
            "line-color": MAP_CONFIG.stateDivider.lineColor,
            "line-width": MAP_CONFIG.stateDivider.lineWidth,
            "line-opacity": MAP_CONFIG.stateDivider.lineOpacity,
          },
        });

        // Layer 4a: Outer backdrop frame extending the mask beyond admin.pmtiles' ±2° box
        const hasValidHeaderBounds =
          adminHeader !== null &&
          Number.isFinite(adminHeader.minLon) &&
          Number.isFinite(adminHeader.minLat) &&
          Number.isFinite(adminHeader.maxLon) &&
          Number.isFinite(adminHeader.maxLat) &&
          adminHeader.minLon < adminHeader.maxLon &&
          adminHeader.minLat < adminHeader.maxLat;

        const maskHoleBounds: BoundingBox2D = hasValidHeaderBounds
          ? [
              adminHeader.minLon,
              adminHeader.minLat,
              adminHeader.maxLon,
              adminHeader.maxLat,
            ]
          : [
              Math.max(-179.9, regionsIndex.bounds[0] - 2),
              Math.max(-84.9, regionsIndex.bounds[1] - 2),
              Math.min(179.9, regionsIndex.bounds[2] + 2),
              Math.min(84.9, regionsIndex.bounds[3] + 2),
            ];

        const maskMaxZoom =
          adminHeader !== null &&
          Number.isFinite(adminHeader.maxZoom) &&
          adminHeader.maxZoom >= 4
            ? adminHeader.maxZoom
            : 12;

        map.addSource(MASK_OUTER_SOURCE_ID, {
          type: "geojson",
          data: createOuterMaskFrame(maskHoleBounds),
          maxzoom: maskMaxZoom,
          tolerance: 0,
        });

        map.addLayer({
          id: MASK_OUTER_FILL_LAYER_ID,
          type: "fill",
          source: MASK_OUTER_SOURCE_ID,
          paint: {
            "fill-color": MAP_CONFIG.mask.fillColor,
            "fill-opacity": MAP_CONFIG.mask.fillOpacity,
            "fill-antialias": false,
          },
        });

        // Layer 4b: Inverted backdrop mask outside coverage
        map.addLayer({
          id: MASK_FILL_LAYER_ID,
          type: "fill",
          source: ADMIN_SOURCE_ID,
          "source-layer": "mask",
          paint: {
            "fill-color": MAP_CONFIG.mask.fillColor,
            "fill-opacity": MAP_CONFIG.mask.fillOpacity,
            "fill-antialias": false,
          },
        });

        // Layer 5: Crisp outer coverage boundary outline
        map.addLayer({
          id: BOUNDARY_HALO_LAYER_ID,
          type: "line",
          source: ADMIN_SOURCE_ID,
          "source-layer": "boundary",
          paint: {
            "line-color": MAP_CONFIG.boundary.haloColor,
            "line-width": MAP_CONFIG.boundary.haloWidth,
            "line-opacity": MAP_CONFIG.boundary.haloOpacity,
          },
        });

        map.addLayer({
          id: BOUNDARY_LINE_LAYER_ID,
          type: "line",
          source: ADMIN_SOURCE_ID,
          "source-layer": "boundary",
          paint: {
            "line-color": MAP_CONFIG.boundary.lineColor,
            "line-width": MAP_CONFIG.boundary.lineWidth,
            "line-opacity": MAP_CONFIG.boundary.lineOpacity,
          },
        });

        // Layer 6: Client-side user geolocation accuracy circle & blue dot
        map.addSource(USER_ACCURACY_SOURCE_ID, {
          type: "geojson",
          data: EMPTY_POLYGON_COLLECTION,
        });

        map.addLayer({
          id: USER_ACCURACY_FILL_LAYER_ID,
          type: "fill",
          source: USER_ACCURACY_SOURCE_ID,
          paint: {
            "fill-color": "#0284c7",
            "fill-opacity": 0.14,
          },
        });

        map.addLayer({
          id: USER_ACCURACY_OUTLINE_LAYER_ID,
          type: "line",
          source: USER_ACCURACY_SOURCE_ID,
          paint: {
            "line-color": "#0284c7",
            "line-width": 1.25,
            "line-opacity": 0.45,
          },
        });

        map.addSource(USER_POINT_SOURCE_ID, {
          type: "geojson",
          data: EMPTY_POINT_COLLECTION,
        });

        map.addLayer({
          id: USER_POINT_HALO_LAYER_ID,
          type: "circle",
          source: USER_POINT_SOURCE_ID,
          paint: {
            "circle-radius": 9.5,
            "circle-color": "#ffffff",
            "circle-opacity": 0.95,
          },
        });

        map.addLayer({
          id: USER_POINT_DOT_LAYER_ID,
          type: "circle",
          source: USER_POINT_SOURCE_ID,
          paint: {
            "circle-radius": 6,
            "circle-color": "#0284c7",
            "circle-stroke-width": 2,
            "circle-stroke-color": "#ffffff",
          },
        });

        layersReadyRef.current = true;
        setCurrentZoom(map.getZoom());
        setIsLoading(false);
        map.once("idle", syncCenterRegion);
      })
      .catch((error: unknown) => {
        if (!isCancelled) {
          console.error("Failed to initialize PMTiles map data:", error);
          setLoadError(true);
          setIsLoading(false);
        }
      });

    const handleMouseMove = (event: maplibregl.MapMouseEvent): void => {
      if (!layersReadyRef.current) {
        return;
      }

      const supportsHover = window.matchMedia(
        "(hover: hover) and (pointer: fine)",
      ).matches;
      if (!supportsHover || window.innerWidth < 768) {
        return;
      }

      const regionHits = map.queryRenderedFeatures(event.point, {
        layers: [REGIONS_HIT_LAYER_ID],
      });
      const hitRegion = resolveRegionNameFromHitFeatures(
        regionHits,
        regionsIndexRef.current,
      );

      if (!hitRegion) {
        map.getCanvas().style.cursor = "";
        onHoverChange(null);
        return;
      }

      if (map.getZoom() < MAP_CONFIG.zonesLayerMinZoom) {
        map.getCanvas().style.cursor = "";
        onHoverChange({
          x: event.point.x,
          y: event.point.y,
          viewportWidth: container.clientWidth,
          viewportHeight: container.clientHeight,
          regionName: hitRegion.name,
          status: "below_zoom",
          rules: [],
        });
        return;
      }

      const zoneHits = map.queryRenderedFeatures(event.point, {
        layers: [ZONES_FILL_LAYER_ID],
      });
      const resolved = resolveActiveRulesFromRenderedFeatures(
        regionHits,
        zoneHits,
      );

      if (!resolved) {
        map.getCanvas().style.cursor = "";
        onHoverChange(null);
        return;
      }

      map.getCanvas().style.cursor = "pointer";
      onHoverChange({
        x: event.point.x,
        y: event.point.y,
        viewportWidth: container.clientWidth,
        viewportHeight: container.clientHeight,
        regionName: resolved.region.name,
        status: "rules",
        rules: resolved.rules,
        ...(resolved.specialRegionalBanNotice
          ? { specialRegionalBanNotice: resolved.specialRegionalBanNotice }
          : {}),
      });
    };

    const handleMouseLeave = (): void => {
      map.getCanvas().style.cursor = "";
      onHoverChange(null);
    };

    const handleClick = (event: maplibregl.MapMouseEvent): void => {
      if (!layersReadyRef.current) {
        return;
      }

      const isMobileOrTouch =
        window.innerWidth < 768 ||
        window.matchMedia("(hover: none), (pointer: coarse)").matches;

      if (!isMobileOrTouch) {
        return;
      }

      const regionHits = map.queryRenderedFeatures(event.point, {
        layers: [REGIONS_HIT_LAYER_ID],
      });
      const hitRegion = resolveRegionNameFromHitFeatures(
        regionHits,
        regionsIndexRef.current,
      );

      if (!hitRegion) {
        onTapZone(null);
        return;
      }

      if (map.getZoom() < MAP_CONFIG.zonesLayerMinZoom) {
        onTapZone({
          regionName: hitRegion.name,
          status: "below_zoom",
          rules: [],
        });
        return;
      }

      const zoneHits = map.queryRenderedFeatures(event.point, {
        layers: [ZONES_FILL_LAYER_ID],
      });
      const resolved = resolveActiveRulesFromRenderedFeatures(
        regionHits,
        zoneHits,
      );

      if (!resolved) {
        onTapZone(null);
        return;
      }

      onTapZone({
        regionName: resolved.region.name,
        status: "rules",
        rules: resolved.rules,
        ...(resolved.specialRegionalBanNotice
          ? { specialRegionalBanNotice: resolved.specialRegionalBanNotice }
          : {}),
      });
    };

    map.on("mousemove", handleMouseMove);
    map.getCanvas().addEventListener("mouseleave", handleMouseLeave);
    map.on("click", handleClick);

    return () => {
      isCancelled = true;
      isMountedRef.current = false;
      layersReadyRef.current = false;
      setControlsPortalHost(null);
      if (noticeTimerRef.current !== null) {
        clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
      map.off("zoom", handleZoomSync);
      map.off("zoomend", handleZoomSync);
      map.off("moveend", syncCenterRegion);
      map.getCanvas().removeEventListener("mouseleave", handleMouseLeave);
      map.remove();
      mapInstanceRef.current = null;
      releasePmTilesProtocol();
    };
  }, [fitToBbox, onHoverChange, onTapZone]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !layersReadyRef.current) {
      return;
    }

    const filter = buildCategoryFilter(visibleCategoryIds);
    if (map.getLayer(ZONES_FILL_LAYER_ID)) {
      map.setFilter(ZONES_FILL_LAYER_ID, filter);
    }
    if (map.getLayer(ZONES_OUTLINE_LAYER_ID)) {
      map.setFilter(ZONES_OUTLINE_LAYER_ID, filter);
    }
    onHoverChange(null);
  }, [visibleCategoryIds, onHoverChange]);

  const isBelowZonesMinZoom = currentZoom < MAP_CONFIG.zonesLayerMinZoom;
  const canZoomIn = currentZoom < MAP_CONFIG.maxZoom - 0.01;
  const canZoomOut = currentZoom > MAP_CONFIG.minZoom + 0.01;

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />

      {!isLoading &&
        controlsPortalHost &&
        createPortal(
          <MapControlsStack
            onLocate={handleLocateMe}
            isLocating={isLocating}
            hasActiveLocation={hasActiveLocation}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            canZoomIn={canZoomIn}
            canZoomOut={canZoomOut}
          />,
          controlsPortalHost,
        )}

      {isLoading && (
        <div
          role="status"
          className="pointer-events-none fixed inset-0 z-10 flex items-center justify-center bg-slate-900/20 backdrop-blur-[2px]"
        >
          <div className="rounded-2xl bg-white/95 px-4 py-2.5 text-xs font-semibold text-slate-800 shadow-lg ring-1 ring-slate-900/10">
            {GERMAN_UI_COPY.loadingLabel}
          </div>
        </div>
      )}

      {/* Gentle zoom hint pill only when strictly below zonesLayerMinZoom */}
      {!isLoading && isBelowZonesMinZoom && (
        <div className="pointer-events-none fixed right-14 bottom-16 left-3 z-20 flex justify-start md:inset-x-3 md:top-[116px] md:bottom-auto md:justify-center lg:top-auto lg:bottom-5">
          <button
            type="button"
            onClick={handleZoomToZonesThreshold}
            aria-label={GERMAN_UI_COPY.zoomInHintButtonAria(
              MAP_CONFIG.zonesLayerMinZoom,
            )}
            className="pointer-events-auto inline-flex max-w-full cursor-pointer items-center gap-2 rounded-full bg-slate-900/88 px-3.5 py-2 text-[11px] font-semibold text-white shadow-lg ring-1 ring-white/15 backdrop-blur-md transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:text-xs"
          >
            <Icon name="zoomIn" className="h-3.5 w-3.5 shrink-0 text-sky-300" />
            <span className="truncate">{GERMAN_UI_COPY.zoomInHintText}</span>
          </button>
        </div>
      )}

      {locateNotice && (
        <div
          role={locateNotice.tone === "error" ? "alert" : "status"}
          aria-live="polite"
          className="fixed inset-x-4 top-28 z-30 mx-auto flex max-w-md items-start justify-between gap-2.5 rounded-2xl border px-3.5 py-2.5 text-xs font-medium shadow-lg backdrop-blur-md sm:top-24"
          style={{
            backgroundColor:
              locateNotice.tone === "error"
                ? "rgba(254, 242, 242, 0.96)"
                : "rgba(240, 249, 255, 0.96)",
            borderColor:
              locateNotice.tone === "error"
                ? "rgb(254, 202, 202)"
                : "rgb(186, 230, 253)",
            color:
              locateNotice.tone === "error"
                ? "rgb(153, 27, 27)"
                : "rgb(12, 74, 110)",
          }}
        >
          <span className="leading-relaxed">{locateNotice.message}</span>
          <button
            type="button"
            onClick={dismissLocateNotice}
            aria-label={GERMAN_UI_COPY.dismissNoticeLabel}
            className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full bg-black/5 transition-colors hover:bg-black/10"
          >
            <Icon name="close" className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          className="fixed inset-x-4 top-24 z-30 mx-auto max-w-md rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-center text-xs font-semibold text-red-800 shadow-lg"
        >
          {GERMAN_UI_COPY.errorLabel}
        </div>
      )}
    </div>
  );
}
