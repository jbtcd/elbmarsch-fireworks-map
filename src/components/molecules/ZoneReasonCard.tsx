import type { JSX } from "react";
import { ColorSwatch } from "@/components/atoms/ColorSwatch";
import { DistanceBadge } from "@/components/atoms/DistanceBadge";
import { formatTooltipDistance } from "@/config/zones.config";
import type { ZoneCategoryConfig } from "@/types/zones";

export interface ZoneReasonCardProps {
  readonly category: ZoneCategoryConfig;
  readonly compact?: boolean;
}

export function ZoneReasonCard({
  category,
  compact = false,
}: ZoneReasonCardProps): JSX.Element {
  return (
    <div
      className={`rounded-lg border border-slate-200/90 bg-slate-50/90 ${
        compact ? "p-2.5" : "p-3"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <ColorSwatch color={category.color} size={compact ? "sm" : "md"} />
          <h4 className="text-xs leading-tight font-semibold text-slate-900">
            {category.label}
          </h4>
        </div>
        <DistanceBadge
          label={formatTooltipDistance(category.bufferMeters)}
          variant="accent"
        />
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
        {category.reason}
      </p>
      <p className="mt-1 text-[11px] font-medium text-slate-500">
        {category.legalBasis}
      </p>
    </div>
  );
}
