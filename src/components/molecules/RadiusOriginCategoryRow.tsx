import type { JSX } from "react";
import { ColorSwatch } from "@/components/atoms/ColorSwatch";
import { DistanceBadge } from "@/components/atoms/DistanceBadge";
import {
  formatRadiusOriginDistance,
  RADIUS_CLASSIFICATION_LABELS,
} from "@/config/zones.config";
import type { ZoneCategoryConfig } from "@/types/zones";

export interface RadiusOriginCategoryRowProps {
  readonly category: ZoneCategoryConfig;
}

export function RadiusOriginCategoryRow({
  category,
}: RadiusOriginCategoryRowProps): JSX.Element {
  const classificationLabel = category.radiusClassification
    ? RADIUS_CLASSIFICATION_LABELS[category.radiusClassification]
    : null;

  return (
    <li className="rounded-xl border border-slate-200/90 bg-slate-50/75 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <ColorSwatch color={category.color} />
          <span className="text-xs leading-snug font-bold text-slate-900">
            {category.label}
          </span>
        </div>
        <DistanceBadge
          label={formatRadiusOriginDistance(category.bufferMeters)}
          variant="accent"
        />
      </div>

      {classificationLabel && (
        <div className="mt-1.5">
          <span className="inline-flex items-center rounded-md bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200 ring-inset">
            {classificationLabel}
          </span>
        </div>
      )}

      {category.radiusOrigin && (
        <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
          {category.radiusOrigin}
        </p>
      )}

      <p className="mt-1 text-[11px] font-medium text-slate-500">
        {category.legalBasis}
      </p>
    </li>
  );
}
