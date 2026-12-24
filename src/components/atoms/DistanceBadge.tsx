import type { JSX } from "react";

export interface DistanceBadgeProps {
  readonly label: string;
  readonly variant?: "neutral" | "accent";
}

export function DistanceBadge({
  label,
  variant = "neutral",
}: DistanceBadgeProps): JSX.Element {
  const variantClasses =
    variant === "accent"
      ? "bg-red-50 text-red-700 ring-1 ring-inset ring-red-200"
      : "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200/80";

  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold tracking-tight ${variantClasses}`}
    >
      {label}
    </span>
  );
}
