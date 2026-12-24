"use client";

import {
  type JSX,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { RegionFocusTarget } from "@/components/molecules/RegionQuickJump";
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
import { ZONE_CATEGORIES } from "@/config/zones.config";
import { withBasePath } from "@/lib/base-path";
import type { GeodataMeta, ZoneCategoryId } from "@/types/zones";

export function MapExplorerTemplate(): JSX.Element {
  const defaultVisibleSet = useMemo(
    () =>
      new Set<ZoneCategoryId>(
        ZONE_CATEGORIES.filter((c) => c.defaultVisible).map((c) => c.id),
      ),
    [],
  );

  const [visibleCategoryIds, setVisibleCategoryIds] =
    useState<ReadonlySet<ZoneCategoryId>>(defaultVisibleSet);
  const [activeRegionTarget, setActiveRegionTarget] =
    useState<RegionFocusTarget>("all");
  const [hoverState, setHoverState] = useState<HoverTooltipState | null>(null);
  const [tappedState, setTappedState] = useState<TappedZoneState | null>(null);
  const [isInfoOpen, setIsInfoOpen] = useState<boolean>(false);
  const [meta, setMeta] = useState<GeodataMeta | null>(null);

  const mapHandleRef = useRef<FireworksMapHandle | null>(null);

  useEffect(() => {
    let active = true;
    fetch(withBasePath("/data/meta.json"))
      .then((res) => (res.ok ? (res.json() as Promise<GeodataMeta>) : null))
      .then((data) => {
        if (active && data) {
          setMeta(data);
        }
      })
      .catch(() => {
        // Non-critical metadata fetch; modal displays fallback date if absent.
      });

    return () => {
      active = false;
    };
  }, []);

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
      visible ? new Set(ZONE_CATEGORIES.map((c) => c.id)) : new Set(),
    );
  }, []);

  const handleSelectRegionTarget = useCallback((target: RegionFocusTarget) => {
    setActiveRegionTarget(target);
    mapHandleRef.current?.focusRegion(target);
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
      />

      <TopControlBar
        onOpenInfo={handleOpenInfo}
        onResetView={handleResetView}
        activeRegionTarget={activeRegionTarget}
        onSelectRegionTarget={handleSelectRegionTarget}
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
      />
    </main>
  );
}
