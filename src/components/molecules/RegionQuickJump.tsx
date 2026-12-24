"use client";

import type { JSX } from "react";
import { REGIONS, type RegionId } from "@/config/regions.config";
import { GERMAN_UI_COPY } from "@/config/zones.config";

export type RegionFocusTarget = RegionId | "all";

export interface RegionQuickJumpProps {
  readonly activeTarget: RegionFocusTarget;
  readonly onSelectTarget: (target: RegionFocusTarget) => void;
}

export function RegionQuickJump({
  activeTarget,
  onSelectTarget,
}: RegionQuickJumpProps): JSX.Element {
  return (
    <nav
      aria-label={GERMAN_UI_COPY.regionJumpAriaLabel}
      className="pointer-events-auto inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-xl bg-white/95 p-1 shadow-md ring-1 ring-slate-900/10 backdrop-blur-md"
    >
      <button
        type="button"
        onClick={() => onSelectTarget("all")}
        aria-pressed={activeTarget === "all"}
        className={`shrink-0 cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-slate-900 ${
          activeTarget === "all"
            ? "bg-slate-900 text-white shadow-2xs"
            : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        }`}
      >
        {GERMAN_UI_COPY.regionJumpAllLabel}
      </button>

      {REGIONS.map((region) => {
        const isSelected = activeTarget === region.id;
        return (
          <button
            key={region.id}
            type="button"
            onClick={() => onSelectTarget(region.id)}
            aria-pressed={isSelected}
            title={region.name}
            className={`shrink-0 cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-slate-900 ${
              isSelected
                ? "bg-slate-900 text-white shadow-2xs"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            {region.shortLabel}
          </button>
        );
      })}
    </nav>
  );
}
