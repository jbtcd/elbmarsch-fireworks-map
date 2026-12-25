"use client";

import { type JSX, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/atoms/Icon";
import { LegendItem } from "@/components/molecules/LegendItem";
import {
  DEFAULT_ZONE_CATEGORIES,
  formatCoverageHeadline,
  formatCoverageSummary,
  GERMAN_UI_COPY,
  getCategoryBufferSummary,
  type ZoneCategoryId,
} from "@/config/rules.config";

export interface CategoryLegendProps {
  readonly visibleIds: ReadonlySet<ZoneCategoryId>;
  readonly onToggleCategory: (categoryId: ZoneCategoryId) => void;
  readonly onSetAllCategories: (visible: boolean) => void;
}

export function CategoryLegend({
  visibleIds,
  onToggleCategory,
  onSetAllCategories,
}: CategoryLegendProps): JSX.Element {
  const [isOpen, setIsOpen] = useState<boolean>(true);

  useEffect(() => {
    if (window.innerWidth < 640) {
      setIsOpen(false);
    }
  }, []);

  // Omit categories disabled in every region
  const activeCategories = useMemo(
    () =>
      DEFAULT_ZONE_CATEGORIES.filter(
        (category) => getCategoryBufferSummary(category.id).enabledInAny,
      ),
    [],
  );

  const visibleActiveCount = activeCategories.filter((c) =>
    visibleIds.has(c.id),
  ).length;
  const allSelected =
    activeCategories.length > 0 &&
    visibleActiveCount === activeCategories.length;

  const coverageSummary = formatCoverageSummary();
  const coverageHeadline = formatCoverageHeadline();

  return (
    <aside
      aria-label={GERMAN_UI_COPY.legendTitle}
      className="pointer-events-auto fixed bottom-4 left-3 z-20 w-[calc(100vw-1.5rem)] max-w-xs rounded-2xl bg-white/95 shadow-lg ring-1 ring-slate-900/10 backdrop-blur-md sm:bottom-6 sm:left-4 sm:w-80"
    >
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-label={GERMAN_UI_COPY.legendExpandAria}
        className="flex w-full cursor-pointer items-center justify-between px-3.5 py-2.5 text-left"
      >
        <span className="flex items-center gap-2">
          <Icon name="layers" className="h-4 w-4 text-slate-700" />
          <span className="text-xs font-bold tracking-tight text-slate-900 sm:text-sm">
            {GERMAN_UI_COPY.legendTitle}
          </span>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
            {visibleActiveCount}/{activeCategories.length}
          </span>
        </span>
        <Icon
          name={isOpen ? "chevronDown" : "chevronUp"}
          className="h-4 w-4 text-slate-500"
        />
      </button>

      {isOpen && (
        <div className="border-t border-slate-200/80 px-2 pt-1.5 pb-2.5">
          <div className="mb-1 flex items-center justify-between gap-2 px-2">
            <span
              className="truncate text-[10px] font-medium text-slate-500"
              title={coverageHeadline}
            >
              {coverageSummary}
            </span>
            <button
              type="button"
              onClick={() => onSetAllCategories(!allSelected)}
              className="shrink-0 cursor-pointer text-[11px] font-semibold text-slate-600 underline-offset-2 hover:text-slate-900 hover:underline"
            >
              {allSelected
                ? GERMAN_UI_COPY.legendHideAll
                : GERMAN_UI_COPY.legendShowAll}
            </button>
          </div>

          <p className="mb-1.5 truncate px-2 text-[10px] text-slate-400">
            {coverageHeadline}
          </p>

          <div className="max-h-[46vh] space-y-0.5 overflow-y-auto pr-0.5">
            {activeCategories.map((category) => (
              <LegendItem
                key={category.id}
                category={category}
                checked={visibleIds.has(category.id)}
                onToggle={onToggleCategory}
              />
            ))}
          </div>

          <p className="mt-1.5 border-t border-slate-100 px-2 pt-1.5 text-[10px] leading-snug font-medium text-slate-400">
            {GERMAN_UI_COPY.privateProjectShortNote}
          </p>
        </div>
      )}
    </aside>
  );
}
