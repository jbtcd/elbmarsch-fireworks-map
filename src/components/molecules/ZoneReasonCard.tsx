import type { JSX } from "react";
import { ColorSwatch } from "@/components/atoms/ColorSwatch";
import { DistanceBadge } from "@/components/atoms/DistanceBadge";
import {
  type EffectiveZoneRule,
  formatTooltipDistance,
  GERMAN_UI_COPY,
} from "@/config/rules.config";

export interface ZoneReasonCardProps {
  readonly rule: EffectiveZoneRule;
  readonly compact?: boolean;
}

export function ZoneReasonCard({
  rule,
  compact = false,
}: ZoneReasonCardProps): JSX.Element {
  return (
    <div
      className={`rounded-lg border border-slate-200/90 bg-slate-50/90 ${
        compact ? "p-2.5" : "p-3"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <ColorSwatch color={rule.color} size={compact ? "sm" : "md"} />
          <h4 className="text-xs leading-tight font-semibold text-slate-900">
            {rule.label}
          </h4>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {rule.isOverridden && (
            <span className="inline-flex items-center rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200 ring-inset">
              {GERMAN_UI_COPY.regionOverrideBadge}
            </span>
          )}
          <DistanceBadge
            label={formatTooltipDistance(rule.bufferMeters)}
            variant="accent"
          />
        </div>
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
        {rule.reason}
      </p>
      <p className="mt-1 text-[11px] font-medium text-slate-500">
        {rule.legalBasis}
      </p>
    </div>
  );
}
