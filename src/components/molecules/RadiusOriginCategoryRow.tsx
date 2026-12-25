import type { JSX } from "react";
import { ColorSwatch } from "@/components/atoms/ColorSwatch";
import { DistanceBadge } from "@/components/atoms/DistanceBadge";
import {
  type EffectiveZoneRule,
  formatBufferDistance,
  formatCategorySummaryBadge,
  formatRadiusOriginDistance,
  GERMAN_UI_COPY,
  getCategoryBufferSummary,
  RADIUS_CLASSIFICATION_LABELS,
  type ZoneCategoryConfig,
} from "@/config/rules.config";

export type RadiusOriginRowMode =
  | {
      readonly kind: "all";
      readonly category: ZoneCategoryConfig;
    }
  | {
      readonly kind: "region";
      readonly rule: EffectiveZoneRule;
    };

export interface RadiusOriginCategoryRowProps {
  readonly item: RadiusOriginRowMode;
}

export function RadiusOriginCategoryRow({
  item,
}: RadiusOriginCategoryRowProps): JSX.Element {
  if (item.kind === "region") {
    const { rule } = item;
    const classificationLabel = rule.radiusClassification
      ? RADIUS_CLASSIFICATION_LABELS[rule.radiusClassification]
      : null;

    return (
      <li
        className={`rounded-xl border border-slate-200/90 p-3 ${
          rule.enabled ? "bg-slate-50/75" : "bg-slate-50/40 opacity-70"
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <ColorSwatch color={rule.color} active={rule.enabled} />
            <span className="text-xs leading-snug font-bold text-slate-900">
              {rule.label}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {rule.isOverridden && (
              <span className="inline-flex items-center rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200 ring-inset">
                {GERMAN_UI_COPY.regionOverrideBadge}
              </span>
            )}
            <DistanceBadge
              label={
                rule.enabled
                  ? formatRadiusOriginDistance(rule.bufferMeters)
                  : GERMAN_UI_COPY.categoryDisabledBadge
              }
              variant={rule.enabled ? "accent" : "neutral"}
            />
          </div>
        </div>

        {classificationLabel && (
          <div className="mt-1.5">
            <span className="inline-flex items-center rounded-md bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200 ring-inset">
              {classificationLabel}
            </span>
          </div>
        )}

        {rule.radiusOrigin && (
          <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
            {rule.radiusOrigin}
          </p>
        )}

        <p className="mt-1 text-[11px] font-medium text-slate-500">
          {rule.legalBasis}
        </p>
      </li>
    );
  }

  const { category } = item;
  const summary = getCategoryBufferSummary(category.id);
  const badgeLabel = formatCategorySummaryBadge(
    summary,
    "Originalfläche (0 m)",
  );
  const classificationLabel = category.radiusClassification
    ? RADIUS_CLASSIFICATION_LABELS[category.radiusClassification]
    : null;

  return (
    <li className="rounded-xl border border-slate-200/90 bg-slate-50/75 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <ColorSwatch color={category.color} active={summary.enabledInAny} />
          <span className="text-xs leading-snug font-bold text-slate-900">
            {category.label}
          </span>
        </div>
        <DistanceBadge
          label={badgeLabel}
          variant={summary.enabledInAny ? "accent" : "neutral"}
        />
      </div>

      {classificationLabel && (
        <div className="mt-1.5">
          <span className="inline-flex items-center rounded-md bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200 ring-inset">
            {classificationLabel}
          </span>
        </div>
      )}

      {!summary.isUniform && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {summary.valuesByRegion.map((entry) => (
            <span
              key={entry.regionId}
              className="inline-flex items-center rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200 ring-inset"
            >
              <strong className="mr-1 font-semibold">{entry.shortLabel}:</strong>
              {entry.enabled
                ? formatBufferDistance(entry.bufferMeters)
                : GERMAN_UI_COPY.categoryDisabledBadge}
            </span>
          ))}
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
