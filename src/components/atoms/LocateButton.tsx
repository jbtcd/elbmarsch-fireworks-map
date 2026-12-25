import type { JSX } from "react";
import { Icon } from "@/components/atoms/Icon";
import { GERMAN_UI_COPY } from "@/config/rules.config";

export interface LocateButtonProps {
  readonly onClick: () => void;
  readonly isLocating: boolean;
  readonly hasActiveLocation?: boolean;
  readonly disabled?: boolean;
}

export function LocateButton({
  onClick,
  isLocating,
  hasActiveLocation = false,
  disabled = false,
}: LocateButtonProps): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || isLocating}
      aria-label={GERMAN_UI_COPY.locateButtonLabel}
      aria-busy={isLocating}
      title={
        isLocating
          ? GERMAN_UI_COPY.locateLocatingLabel
          : GERMAN_UI_COPY.locateButtonTitle
      }
      className={`pointer-events-auto flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border shadow-md backdrop-blur-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:cursor-wait disabled:opacity-80 ${
        hasActiveLocation
          ? "border-sky-700/40 bg-sky-600 text-white hover:bg-sky-700"
          : "border-slate-200/80 bg-white/95 text-slate-800 hover:bg-white hover:text-slate-950"
      }`}
    >
      {isLocating ? (
        <span
          className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
          aria-hidden="true"
        />
      ) : (
        <Icon name="locate" className="h-[18px] w-[18px]" />
      )}
    </button>
  );
}
