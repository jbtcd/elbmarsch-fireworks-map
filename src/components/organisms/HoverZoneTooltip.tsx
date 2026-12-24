"use client";

import type { JSX } from "react";
import { Icon } from "@/components/atoms/Icon";
import { ZoneReasonCard } from "@/components/molecules/ZoneReasonCard";
import { GERMAN_UI_COPY } from "@/config/zones.config";
import type { ZoneCategoryConfig } from "@/types/zones";

export interface HoverTooltipState {
  readonly x: number;
  readonly y: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly regionName: string | null;
  readonly categories: readonly ZoneCategoryConfig[];
}

export interface HoverZoneTooltipProps {
  readonly hoverState: HoverTooltipState | null;
}

const TOOLTIP_WIDTH = 328;
const CURSOR_OFFSET = 16;

export function HoverZoneTooltip({
  hoverState,
}: HoverZoneTooltipProps): JSX.Element | null {
  if (!hoverState || hoverState.categories.length === 0) {
    return null;
  }

  const placeLeft =
    hoverState.x + CURSOR_OFFSET + TOOLTIP_WIDTH >
    hoverState.viewportWidth - 16;
  const left = placeLeft
    ? Math.max(12, hoverState.x - TOOLTIP_WIDTH - CURSOR_OFFSET)
    : hoverState.x + CURSOR_OFFSET;

  const estimatedHeight = Math.min(
    440,
    72 + hoverState.categories.length * 104,
  );
  const placeAbove =
    hoverState.y + CURSOR_OFFSET + estimatedHeight >
    hoverState.viewportHeight - 16;
  const top = placeAbove
    ? Math.max(12, hoverState.y - estimatedHeight - CURSOR_OFFSET)
    : Math.max(12, hoverState.y + CURSOR_OFFSET);

  const headerLabel =
    hoverState.categories.length > 1
      ? `${GERMAN_UI_COPY.tooltipHeaderMultiple} (${hoverState.categories.length})`
      : GERMAN_UI_COPY.tooltipHeaderSingle;

  return (
    <div
      role="tooltip"
      style={{
        transform: `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`,
        width: `${TOOLTIP_WIDTH}px`,
      }}
      className="pointer-events-none fixed top-0 left-0 z-30 hidden rounded-2xl bg-white/97 p-3 shadow-xl ring-1 ring-slate-900/12 backdrop-blur-md md:block"
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-red-700">
          <Icon name="shieldAlert" className="h-4 w-4 shrink-0" />
          <span>{headerLabel}</span>
        </div>
        {hoverState.regionName && (
          <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
            {hoverState.regionName}
          </span>
        )}
      </div>
      <div className="max-h-80 space-y-2 overflow-hidden">
        {hoverState.categories.map((category) => (
          <ZoneReasonCard key={category.id} category={category} compact />
        ))}
      </div>
    </div>
  );
}
