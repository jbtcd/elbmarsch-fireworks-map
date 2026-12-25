import type { JSX } from "react";
import { ColorSwatch } from "@/components/atoms/ColorSwatch";
import { DistanceBadge } from "@/components/atoms/DistanceBadge";
import { Icon } from "@/components/atoms/Icon";
import {
  formatCategorySummaryBadge,
  getCategoryBufferSummary,
  type ZoneCategoryConfig,
  type ZoneCategoryId,
} from "@/config/rules.config";

export interface LegendItemProps {
  readonly category: ZoneCategoryConfig;
  readonly checked: boolean;
  readonly onToggle: (categoryId: ZoneCategoryId) => void;
}

export function LegendItem({
  category,
  checked,
  onToggle,
}: LegendItemProps): JSX.Element {
  const inputId = `legend-toggle-${category.id}`;
  const summary = getCategoryBufferSummary(category.id);
  const badgeLabel = formatCategorySummaryBadge(summary);

  return (
    <label
      htmlFor={inputId}
      className="group flex cursor-pointer items-center justify-between gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-slate-100/80"
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <span className="relative flex h-4 w-4 shrink-0 items-center justify-center">
          <input
            id={inputId}
            type="checkbox"
            checked={checked}
            onChange={() => onToggle(category.id)}
            className="peer sr-only"
          />
          <span
            className={`flex h-4 w-4 items-center justify-center rounded border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-slate-900 peer-focus-visible:ring-offset-1 ${
              checked
                ? "border-slate-900 bg-slate-900 text-white"
                : "border-slate-300 bg-white text-transparent group-hover:border-slate-400"
            }`}
          >
            <Icon name="check" className="h-3 w-3" />
          </span>
        </span>
        <ColorSwatch color={category.color} active={checked} />
        <span
          className={`truncate text-xs leading-snug font-medium transition-colors ${
            checked ? "text-slate-800" : "text-slate-400"
          }`}
          title={category.label}
        >
          {category.label}
        </span>
      </span>
      <DistanceBadge label={badgeLabel} />
    </label>
  );
}
