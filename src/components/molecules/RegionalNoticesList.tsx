"use client";

import { type JSX, useMemo, useState } from "react";
import { Icon } from "@/components/atoms/Icon";
import {
  GERMAN_UI_COPY,
  getRegionById,
  REGIONS,
  type RegionRuleConfig,
  type StateId,
} from "@/config/rules.config";
import { searchRegionsIndex } from "@/lib/geo-queries";
import type { RegionsIndex } from "@/types/zones";

export interface RegionalNoticesListProps {
  readonly regionsIndex: RegionsIndex | null;
}

const PAGE_SIZE = 20;

function NoticeCard({ region }: { readonly region: RegionRuleConfig }): JSX.Element {
  const { legalNotice } = region;

  return (
    <li className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <p className="text-xs font-bold text-slate-900">{region.name}</p>
        {!legalNotice.usesBaselineRules && (
          <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
            Kommunaler Hinweis
          </span>
        )}
      </div>

      <p className="mt-0.5 text-[11px] font-medium text-slate-600">
        {legalNotice.authorityName} · {region.district}
      </p>

      {region.specialRegionalBanNotice && (
        <p className="mt-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-xs leading-relaxed font-medium text-amber-950">
          {region.specialRegionalBanNotice}
        </p>
      )}

      {legalNotice.noticeTitle && (
        <p className="mt-1 text-xs font-semibold text-slate-800">
          {legalNotice.noticeTitle}
        </p>
      )}

      {legalNotice.fineInfo && (
        <p className="mt-1 text-xs leading-relaxed text-slate-700">
          {legalNotice.fineInfo}
        </p>
      )}

      {legalNotice.usesBaselineRules && !legalNotice.fineInfo && (
        <p className="mt-1 text-xs leading-relaxed text-slate-600">
          {GERMAN_UI_COPY.regionalBaselineNote}
        </p>
      )}

      {legalNotice.noticeUrl && (
        <div className="mt-2">
          <a
            href={legalNotice.noticeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-900 underline underline-offset-2 hover:text-slate-700"
          >
            <span>{GERMAN_UI_COPY.regionalNoticeLinkLabel}</span>
            <Icon name="externalLink" className="h-3 w-3" />
          </a>
        </div>
      )}
    </li>
  );
}

export function RegionalNoticesList({
  regionsIndex,
}: RegionalNoticesListProps): JSX.Element {
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [stateFilter, setStateFilter] = useState<StateId | "all">("all");
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);

  // Section 1: Always highlight curated/verified local ordinances & special bans
  const highlightedRegions = useMemo(
    () =>
      REGIONS.filter(
        (r) =>
          !r.legalNotice.usesBaselineRules ||
          Boolean(r.specialRegionalBanNotice),
      ),
    [],
  );
  const highlightedIds = useMemo(
    () => new Set(highlightedRegions.map((r) => r.id)),
    [highlightedRegions],
  );

  // Section 2: Scalable search & pagination across baseline regions (never mounts 600 DOM nodes)
  const filteredBaselineRegions = useMemo(() => {
    if (regionsIndex) {
      const result = searchRegionsIndex(regionsIndex, searchQuery, {
        maxResults: regionsIndex.regions.length,
        stateFilter,
      });
      return result.regions
        .filter((m) => !highlightedIds.has(m.entry.id))
        .map((m) => getRegionById(m.entry.id));
    }

    const q = searchQuery.trim().toLowerCase();
    return REGIONS.filter((r) => {
      if (highlightedIds.has(r.id)) return false;
      if (stateFilter !== "all" && r.stateId !== stateFilter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.district.toLowerCase().includes(q)
      );
    });
  }, [highlightedIds, regionsIndex, searchQuery, stateFilter]);

  const visibleBaseline = filteredBaselineRegions.slice(0, visibleCount);
  const remainingCount = Math.max(
    0,
    filteredBaselineRegions.length - visibleBaseline.length,
  );
  const states = regionsIndex?.states ?? [];

  return (
    <div className="space-y-3">
      <div>
        <h3 className="mb-1 text-xs font-bold tracking-wide text-slate-500 uppercase">
          {GERMAN_UI_COPY.regionalNoticesHeading}
        </h3>
        <p className="text-xs leading-relaxed text-slate-600">
          {GERMAN_UI_COPY.regionalNoticesScopeNote}
        </p>
      </div>

      {highlightedRegions.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-bold tracking-wide text-amber-800 uppercase">
            Hinterlegte örtliche Bekanntmachungen ({highlightedRegions.length})
          </p>
          <ul className="space-y-2">
            {highlightedRegions.map((region) => (
              <NoticeCard key={region.id} region={region} />
            ))}
          </ul>
        </div>
      )}

      <div className="space-y-2 rounded-2xl border border-slate-200/90 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] font-bold tracking-wide text-slate-600 uppercase">
            Weitere Kommunen ({filteredBaselineRegions.length})
          </p>
          {states.length > 1 && (
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => {
                  setStateFilter("all");
                  setVisibleCount(PAGE_SIZE);
                }}
                className={`cursor-pointer rounded-full px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                  stateFilter === "all"
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                Alle
              </button>
              {states.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => {
                    setStateFilter(st.id);
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className={`cursor-pointer rounded-full px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                    stateFilter === st.id
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {st.shortLabel}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="relative">
          <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-slate-400">
            <Icon name="search" className="h-3.5 w-3.5" />
          </span>
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setVisibleCount(PAGE_SIZE);
            }}
            placeholder={GERMAN_UI_COPY.regionFilterPlaceholder}
            aria-label={GERMAN_UI_COPY.regionFilterPlaceholder}
            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-1.5 pr-3 pl-8 text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:border-slate-400 focus:bg-white focus:outline-none"
          />
        </div>

        {visibleBaseline.length === 0 ? (
          <p className="py-2 text-xs text-slate-500">
            {GERMAN_UI_COPY.regionSearchNoResults}
          </p>
        ) : (
          <ul className="space-y-2">
            {visibleBaseline.map((region) => (
              <NoticeCard key={region.id} region={region} />
            ))}
          </ul>
        )}

        {remainingCount > 0 && (
          <button
            type="button"
            onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
            className="w-full cursor-pointer rounded-xl border border-slate-200 bg-slate-50 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100"
          >
            Mehr anzeigen ({remainingCount} weitere)
          </button>
        )}
      </div>
    </div>
  );
}
