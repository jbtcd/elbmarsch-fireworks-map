"use client";

import {
  type JSX,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
import { MobileZoneSheet } from "@/components/organisms/MobileZoneSheet";
import { ZONE_CATEGORIES } from "@/config/zones.config";
import { withBasePath } from "@/lib/base-path";
import type {
  GeodataMeta,
  ZoneCategoryConfig,
  ZoneCategoryId,
} from "@/types/zones";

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
  const [hoverState, setHoverState] = useState<HoverTooltipState | null>(null);
  const [tappedCategories, setTappedCategories] = useState<
    readonly ZoneCategoryConfig[] | null
  >(null);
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

  const handleResetView = useCallback(() => {
    mapHandleRef.current?.resetView();
  }, []);

  const handleOpenInfo = useCallback(() => {
    setIsInfoOpen(true);
  }, []);

  const handleCloseInfo = useCallback(() => {
    setIsInfoOpen(false);
  }, []);

  const handleCloseMobileSheet = useCallback(() => {
    setTappedCategories(null);
  }, []);

  return (
    <main className="relative h-dvh w-screen overflow-hidden select-none">
      <FireworksMap
        mapRef={mapHandleRef}
        visibleCategoryIds={visibleCategoryIds}
        onHoverChange={setHoverState}
        onTapZone={setTappedCategories}
      />

      <TopControlBar
        onOpenInfo={handleOpenInfo}
        onResetView={handleResetView}
      />

      <CategoryLegend
        visibleIds={visibleCategoryIds}
        onToggleCategory={handleToggleCategory}
        onSetAllCategories={handleSetAllCategories}
      />

      <HoverZoneTooltip hoverState={hoverState} />

      <MobileZoneSheet
        categories={tappedCategories}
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
