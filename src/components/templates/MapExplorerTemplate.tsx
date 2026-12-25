"use client";

import {
  type JSX,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  AddressSearchHit,
  RegionFocusTarget,
} from "@/components/molecules/RegionQuickJump";
import { TopControlBar } from "@/components/molecules/TopControlBar";
import { CategoryLegend } from "@/components/organisms/CategoryLegend";
import {
  FireworksMap,
  type FireworksMapHandle,
} from "@/components/organisms/FireworksMap";
import {
  HoverZoneTooltip,
  type HoverTooltipState,
} from "@/components/organisms/HoverZoneTooltip";
import { InfoRulesModal } from "@/components/organisms/InfoRulesModal";
import {
  MobileZoneSheet,
  type TappedZoneState,
} from "@/components/organisms/MobileZoneSheet";
import {
  DEFAULT_ZONE_CATEGORIES,
  getCategoryBufferSummary,
  type RegionId,
  type ZoneCategoryId,
} from "@/config/rules.config";
import type { GeodataMeta, RegionsIndex } from "@/types/zones";

export function MapExplorerTemplate(): JSX.Element {
  const defaultVisibleSet = useMemo(
    () =>
      new Set<ZoneCategoryId>(
        DEFAULT_ZONE_CATEGORIES.filter(
          (c) => c.defaultVisible && getCategoryBufferSummary(c.id).enabledInAny,
        ).map((c) => c.id),
      ),
    [],
  );

  const [visibleCategoryIds, setVisibleCategoryIds] =
    useState<ReadonlySet<ZoneCategoryId>>(defaultVisibleSet);
  const [activeRegionTarget, setActiveRegionTarget] =
    useState<RegionFocusTarget>("all");
  const [activeCenterRegionId, setActiveCenterRegionId] =
    useState<RegionId | null>(null);
  const [hoverState, setHoverState] = useState<HoverTooltipState | null>(null);
  const [tappedState, setTappedState] = useState<TappedZoneState | null>(null);
  const [isInfoOpen, setIsInfoOpen] = useState<boolean>(false);
  const [meta, setMeta] = useState<GeodataMeta | null>(null);
  const [regionsIndex, setRegionsIndex] = useState<RegionsIndex | null>(null);

  const mapHandleRef = useRef<FireworksMapHandle | null>(null);

  const handleToggleCategory = useCallback((categoryId: ZoneCategoryId) => {
    setVisibleCategoryIds((prev) => {
      const next = new Set(prev);
      if (next.has(categoryId)) {
        next.delete(categoryId);
      } else {
        next.add(categoryId);
      }
      return next;
    });
  }, []);

  const handleSetAllCategories = useCallback((visible: boolean) => {
    setVisibleCategoryIds(
      visible
        ? new Set(
            DEFAULT_ZONE_CATEGORIES.filter(
              (c) => getCategoryBufferSummary(c.id).enabledInAny,
            ).map((c) => c.id),
          )
        : new Set(),
    );
  }, []);

  const handleSelectRegionTarget = useCallback((target: RegionFocusTarget) => {
    setActiveRegionTarget(target);
    mapHandleRef.current?.focusRegion(target);
  }, []);

  const handleSelectAddress = useCallback((hit: AddressSearchHit) => {
    setActiveRegionTarget("all");
    mapHandleRef.current?.flyToCoordinate(hit.lng, hit.lat);
  }, []);

  const handleResetView = useCallback(() => {
    setActiveRegionTarget("all");
    mapHandleRef.current?.resetView();
  }, []);

  const handleOpenInfo = useCallback(() => {
    setIsInfoOpen(true);
  }, []);

  const handleCloseInfo = useCallback(() => {
    setIsInfoOpen(false);
  }, []);

  const handleCloseMobileSheet = useCallback(() => {
    setTappedState(null);
  }, []);

  return (
    <main className="relative h-dvh w-screen overflow-hidden select-none">
      <FireworksMap
        mapRef={mapHandleRef}
        visibleCategoryIds={visibleCategoryIds}
        onHoverChange={setHoverState}
        onTapZone={setTappedState}
        onMetaLoaded={setMeta}
        onRegionsIndexLoaded={setRegionsIndex}
        onActiveRegionChange={setActiveCenterRegionId}
      />

      <TopControlBar
        regionsIndex={regionsIndex}
        onOpenInfo={handleOpenInfo}
        onResetView={handleResetView}
        activeRegionTarget={activeRegionTarget}
        onSelectRegionTarget={handleSelectRegionTarget}
        onSelectAddress={handleSelectAddress}
      />

      <CategoryLegend
        visibleIds={visibleCategoryIds}
        onToggleCategory={handleToggleCategory}
        onSetAllCategories={handleSetAllCategories}
      />

      <HoverZoneTooltip hoverState={hoverState} />

      <MobileZoneSheet
        tappedState={tappedState}
        onClose={handleCloseMobileSheet}
      />

      <InfoRulesModal
        isOpen={isInfoOpen}
        onClose={handleCloseInfo}
        meta={meta}
        regionsIndex={regionsIndex}
        activeCenterRegionId={activeCenterRegionId}
      />
    </main>
  );
}
