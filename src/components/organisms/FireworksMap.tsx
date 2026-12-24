"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import type { FeatureCollection, Polygon } from "geojson";
import maplibregl, {
  type ExpressionSpecification,
  type FilterSpecification,
  type LngLatBoundsLike,
} from "maplibre-gl";
import {
  type JSX,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import type { RegionFocusTarget } from "@/components/molecules/RegionQuickJump";
import type { HoverTooltipState } from "@/components/organisms/HoverZoneTooltip";
import type { TappedZoneState } from "@/components/organisms/MobileZoneSheet";
import { MAP_CONFIG } from "@/config/map.config";
import { GERMAN_UI_COPY, ZONE_CATEGORIES } from "@/config/zones.config";
import { withBasePath } from "@/lib/base-path";
import {
  type BoundingBox2D,
  computeBoundaryBbox,
  computeMaxBounds,
  computeRegionBbox,
  isCoordinateInsideBoundary,
  resolveActiveCategories,
  resolveRegionAtCoordinate,
} from "@/lib/geo-queries";
import type {
  BoundaryFeatureCollection,
  RegionFeatureCollection,
  ZoneCategoryId,
  ZoneFeatureCollection,
} from "@/types/zones";

export interface FireworksMapHandle {
  readonly resetView: () => void;
  readonly focusRegion: (target: RegionFocusTarget) => void;
}

export interface FireworksMapProps {
  readonly visibleCategoryIds: ReadonlySet<ZoneCategoryId>;
  readonly onHoverChange: (state: HoverTooltipState | null) => void;
  readonly onTapZone: (state: TappedZoneState | null) => void;
  readonly mapRef?: Ref<FireworksMapHandle>;
}

const ZONES_SOURCE_ID = "zones-source";
const ZONES_FILL_LAYER_ID = "zones-fill";
const ZONES_OUTLINE_LAYER_ID = "zones-outline";
const REGIONS_SOURCE_ID = "regions-source";
const REGIONS_DIVIDER_LAYER_ID = "regions-divider-line";
const MASK_SOURCE_ID = "mask-source";
const MASK_FILL_LAYER_ID = "mask-fill";
const BOUNDARY_SOURCE_ID = "boundary-source";
const BOUNDARY_HALO_LAYER_ID = "boundary-halo";
const BOUNDARY_LINE_LAYER_ID = "boundary-line";

function buildCategoryColorExpression(): ExpressionSpecification {
  const args: unknown[] = ["match", ["get", "categoryId"]];
  for (const category of ZONE_CATEGORIES) {
    args.push(category.id, category.color);
  }
  args.push("#dc2626");
  return args as ExpressionSpecification;
}

function buildCategoryOpacityExpression(): ExpressionSpecification {
  const args: unknown[] = ["match", ["get", "categoryId"]];
  for (const category of ZONE_CATEGORIES) {
    args.push(category.id, category.fillOpacity);
  }
  args.push(0.3);
  return args as ExpressionSpecification;
}

function buildCategorySortKeyExpression(): ExpressionSpecification {
  const args: unknown[] = ["match", ["get", "categoryId"]];
  const total = ZONE_CATEGORIES.length;
  ZONE_CATEGORIES.forEach((category, index) => {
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

export function FireworksMap({
  visibleCategoryIds,
  onHoverChange,
  onTapZone,
  mapRef,
}: FireworksMapProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<maplibregl.Map | null>(null);
  const boundaryDataRef = useRef<BoundaryFeatureCollection | null>(null);
  const regionsDataRef = useRef<RegionFeatureCollection | null>(null);
  const boundaryBboxRef = useRef<BoundingBox2D | null>(null);
  const layersReadyRef = useRef<boolean>(false);
  const initialVisibleRef =
    useRef<ReadonlySet<ZoneCategoryId>>(visibleCategoryIds);
  initialVisibleRef.current = visibleCategoryIds;

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<boolean>(false);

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
          top: Math.max(96, padY),
          bottom: Math.max(56, padY),
          left: Math.max(24, padX),
          right: Math.max(24, padX),
        },
        duration: animate ? 650 : 0,
      });
    },
    [],
  );

  const focusRegion = useCallback(
    (target: RegionFocusTarget, animate = true): void => {
      if (target === "all") {
        if (boundaryBboxRef.current) {
          fitToBbox(boundaryBboxRef.current, animate);
        }
        return;
      }

      const regionBbox = computeRegionBbox(regionsDataRef.current, target);
      if (regionBbox) {
        fitToBbox(regionBbox, animate);
      }
    },
    [fitToBbox],
  );

  useImperativeHandle(
    mapRef,
    () => ({
      resetView: () => focusRegion("all", true),
      focusRegion: (target: RegionFocusTarget) => focusRegion(target, true),
    }),
    [focusRegion],
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    let isCancelled = false;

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

    map.addControl(
      new maplibregl.AttributionControl({ compact: true }),
      "bottom-right",
    );
    map.addControl(
      new maplibregl.NavigationControl({ showCompass: false }),
      "bottom-right",
    );

    mapInstanceRef.current = map;

    const geodataPromise = Promise.all([
      fetch(withBasePath("/data/boundary.geojson")).then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<BoundaryFeatureCollection>;
      }),
      fetch(withBasePath("/data/regions.geojson")).then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<RegionFeatureCollection>;
      }),
      fetch(withBasePath("/data/mask.geojson")).then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<FeatureCollection<Polygon>>;
      }),
      fetch(withBasePath("/data/zones.geojson")).then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<ZoneFeatureCollection>;
      }),
    ]);

    const styleLoadPromise = new Promise<void>((resolve) => {
      if (map.isStyleLoaded()) {
        resolve();
      } else {
        map.once("load", () => resolve());
      }
    });

    Promise.all([geodataPromise, styleLoadPromise])
      .then(([[boundary, regions, maskData, zones]]) => {
        if (isCancelled) {
          return;
        }

        boundaryDataRef.current = boundary;
        regionsDataRef.current = regions;

        const boundaryBbox = computeBoundaryBbox(boundary);
        boundaryBboxRef.current = boundaryBbox;

        // Fit map cleanly to the combined 3-Samtgemeinde boundary first, then lock maxBounds
        fitToBbox(boundaryBbox, false);

        const paddedGeoBounds = computeMaxBounds(
          boundary,
          MAP_CONFIG.maxBoundsPaddingKm,
        );
        const fitted = map.getBounds();
        const combinedMaxBounds: LngLatBoundsLike = [
          [
            Math.min(paddedGeoBounds[0], fitted.getWest() - 0.015),
            Math.min(paddedGeoBounds[1], fitted.getSouth() - 0.015),
          ],
          [
            Math.max(paddedGeoBounds[2], fitted.getEast() + 0.015),
            Math.max(paddedGeoBounds[3], fitted.getNorth() + 0.015),
          ],
        ];
        map.setMaxBounds(combinedMaxBounds);

        const initialFilter = buildCategoryFilter(initialVisibleRef.current);
        const colorExpr = buildCategoryColorExpression();

        // Layer 2 (above base map): Ban zones fill + outline
        map.addSource(ZONES_SOURCE_ID, {
          type: "geojson",
          data: zones,
        });

        map.addLayer({
          id: ZONES_FILL_LAYER_ID,
          type: "fill",
          source: ZONES_SOURCE_ID,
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
          filter: initialFilter,
          paint: {
            "line-color": colorExpr,
            "line-width": MAP_CONFIG.zonesOutlineWidth,
            "line-opacity": MAP_CONFIG.zonesOutlineOpacity,
          },
        });

        // Layer 3 (above ban zones): Subtle internal Samtgemeinde divider lines
        map.addSource(REGIONS_SOURCE_ID, {
          type: "geojson",
          data: regions,
        });

        map.addLayer({
          id: REGIONS_DIVIDER_LAYER_ID,
          type: "line",
          source: REGIONS_SOURCE_ID,
          paint: {
            "line-color": MAP_CONFIG.regionDivider.lineColor,
            "line-width": MAP_CONFIG.regionDivider.lineWidth,
            "line-opacity": MAP_CONFIG.regionDivider.lineOpacity,
            "line-dasharray": [...MAP_CONFIG.regionDivider.lineDasharray],
          },
        });

        // Layer 4 (above internal dividers): Inverted mask greying out outside areas
        map.addSource(MASK_SOURCE_ID, {
          type: "geojson",
          data: maskData,
        });

        map.addLayer({
          id: MASK_FILL_LAYER_ID,
          type: "fill",
          source: MASK_SOURCE_ID,
          paint: {
            "fill-color": MAP_CONFIG.mask.fillColor,
            "fill-opacity": MAP_CONFIG.mask.fillOpacity,
          },
        });

        // Layer 5 (topmost): Crisp outer boundary outline of the combined area
        map.addSource(BOUNDARY_SOURCE_ID, {
          type: "geojson",
          data: boundary,
        });

        map.addLayer({
          id: BOUNDARY_HALO_LAYER_ID,
          type: "line",
          source: BOUNDARY_SOURCE_ID,
          paint: {
            "line-color": MAP_CONFIG.boundary.haloColor,
            "line-width": MAP_CONFIG.boundary.haloWidth,
            "line-opacity": MAP_CONFIG.boundary.haloOpacity,
          },
        });

        map.addLayer({
          id: BOUNDARY_LINE_LAYER_ID,
          type: "line",
          source: BOUNDARY_SOURCE_ID,
          paint: {
            "line-color": MAP_CONFIG.boundary.lineColor,
            "line-width": MAP_CONFIG.boundary.lineWidth,
            "line-opacity": MAP_CONFIG.boundary.lineOpacity,
          },
        });

        layersReadyRef.current = true;
        setIsLoading(false);
      })
      .catch((error: unknown) => {
        if (!isCancelled) {
          console.error("Failed to initialize map data:", error);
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

      const coord = [event.lngLat.lng, event.lngLat.lat] as const;
      if (!isCoordinateInsideBoundary(coord, boundaryDataRef.current)) {
        map.getCanvas().style.cursor = "";
        onHoverChange(null);
        return;
      }

      const features = map.queryRenderedFeatures(event.point, {
        layers: [ZONES_FILL_LAYER_ID],
      });
      const categories = resolveActiveCategories(features);

      if (categories.length === 0) {
        map.getCanvas().style.cursor = "";
        onHoverChange(null);
        return;
      }

      const regionProps = resolveRegionAtCoordinate(
        coord,
        regionsDataRef.current,
      );

      map.getCanvas().style.cursor = "pointer";
      onHoverChange({
        x: event.point.x,
        y: event.point.y,
        viewportWidth: container.clientWidth,
        viewportHeight: container.clientHeight,
        regionName: regionProps?.name ?? null,
        categories,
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

      const coord = [event.lngLat.lng, event.lngLat.lat] as const;
      if (!isCoordinateInsideBoundary(coord, boundaryDataRef.current)) {
        onTapZone(null);
        return;
      }

      const features = map.queryRenderedFeatures(event.point, {
        layers: [ZONES_FILL_LAYER_ID],
      });
      const categories = resolveActiveCategories(features);
      if (categories.length === 0) {
        onTapZone(null);
        return;
      }

      const regionProps = resolveRegionAtCoordinate(
        coord,
        regionsDataRef.current,
      );
      onTapZone({
        regionName: regionProps?.name ?? null,
        categories,
      });
    };

    map.on("mousemove", handleMouseMove);
    map.getCanvas().addEventListener("mouseleave", handleMouseLeave);
    map.on("click", handleClick);

    return () => {
      isCancelled = true;
      layersReadyRef.current = false;
      map.getCanvas().removeEventListener("mouseleave", handleMouseLeave);
      map.remove();
      mapInstanceRef.current = null;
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

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />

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
