import type { JSX } from "react";

export interface ColorSwatchProps {
  readonly color: string;
  readonly active?: boolean;
  readonly size?: "sm" | "md";
}

export function ColorSwatch({
  color,
  active = true,
  size = "md",
}: ColorSwatchProps): JSX.Element {
  const dimensionClass = size === "sm" ? "h-3 w-3" : "h-3.5 w-3.5";

  return (
    <span
      className={`inline-block shrink-0 rounded-sm border transition-opacity ${dimensionClass} ${
        active ? "opacity-100" : "opacity-35"
      }`}
      style={{
        backgroundColor: color,
        borderColor: color,
      }}
      aria-hidden="true"
    />
  );
}
