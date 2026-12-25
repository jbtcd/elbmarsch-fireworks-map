"use client";

import type { JSX } from "react";
import { Icon } from "@/components/atoms/Icon";
import { ZoneReasonCard } from "@/components/molecules/ZoneReasonCard";
import {
  type EffectiveZoneRule,
  GERMAN_UI_COPY,
} from "@/config/rules.config";

export type ZoneInspectStatus = "rules" | "below_zoom";

export interface HoverTooltipState {
  readonly x: number;
  readonly y: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly regionName: string;
  readonly status: ZoneInspectStatus;
  readonly rules: readonly EffectiveZoneRule[];
  readonly specialRegionalBanNotice?: string;
}

export interface HoverZoneTooltipProps {
  readonly hoverState: HoverTooltipState | null;
}

const TOOLTIP_WIDTH = 332;
const COMPACT_TOOLTIP_WIDTH = 264;
const CURSOR_OFFSET = 16;

export function HoverZoneTooltip({
  hoverState,
}: HoverZoneTooltipProps): JSX.Element | null {
  if (!hoverState) {
    return null;
  }

  if (hoverState.status === "rules" && hoverState.rules.length === 0) {
    return null;
  }

  const isStatusOnly = hoverState.status !== "rules";
  const width = isStatusOnly ? COMPACT_TOOLTIP_WIDTH : TOOLTIP_WIDTH;

  const placeLeft =
    hoverState.x + CURSOR_OFFSET + width > hoverState.viewportWidth - 16;
  const left = placeLeft
    ? Math.max(12, hoverState.x - width - CURSOR_OFFSET)
    : hoverState.x + CURSOR_OFFSET;

  const estimatedHeight = isStatusOnly
    ? 76
    : Math.min(460, 72 + hoverState.rules.length * 104);
  const placeAbove =
    hoverState.y + CURSOR_OFFSET + estimatedHeight >
    hoverState.viewportHeight - 16;
  const top = placeAbove
    ? Math.max(12, hoverState.y - estimatedHeight - CURSOR_OFFSET)
    : Math.max(12, hoverState.y + CURSOR_OFFSET);

  if (hoverState.status === "below_zoom") {
    return (
      <div
        role="tooltip"
        style={{
          transform: `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`,
          width: `${width}px`,
        }}
        className="pointer-events-none fixed top-0 left-0 z-30 hidden rounded-2xl bg-white/97 p-3 shadow-xl ring-1 ring-slate-900/12 backdrop-blur-md md:block"
      >
        <p className="text-xs font-bold text-slate-900">
          {hoverState.regionName}
        </p>
        <p className="mt-1 flex items-center gap-1.5 text-[11px] font-medium text-slate-600">
          <Icon name="zoomIn" className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          <span>{GERMAN_UI_COPY.hoverZoomInHint}</span>
        </p>
      </div>
    );
  }

  const headerLabel =
    hoverState.rules.length > 1
      ? `${GERMAN_UI_COPY.tooltipHeaderMultiple} (${hoverState.rules.length})`
      : GERMAN_UI_COPY.tooltipHeaderSingle;

  return (
    <div
      role="tooltip"
      style={{
        transform: `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`,
        width: `${width}px`,
      }}
      className="pointer-events-none fixed top-0 left-0 z-30 hidden rounded-2xl bg-white/97 p-3 shadow-xl ring-1 ring-slate-900/12 backdrop-blur-md md:block"
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-red-700">
          <Icon name="shieldAlert" className="h-4 w-4 shrink-0" />
          <span>{headerLabel}</span>
        </div>
        <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
          {hoverState.regionName}
        </span>
      </div>
      {hoverState.specialRegionalBanNotice && (
        <div className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] leading-snug font-medium text-amber-950">
          {hoverState.specialRegionalBanNotice}
        </div>
      )}
      <div className="max-h-80 space-y-2 overflow-hidden">
        {hoverState.rules.map((rule) => (
          <ZoneReasonCard
            key={`${rule.regionId}:${rule.categoryId}`}
            rule={rule}
            compact
          />
        ))}
      </div>
    </div>
  );
}
