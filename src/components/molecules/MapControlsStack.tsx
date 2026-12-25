import type { JSX } from "react";
import { Icon } from "@/components/atoms/Icon";
import { LocateButton } from "@/components/atoms/LocateButton";

export interface MapControlsStackProps {
  readonly onLocate: () => void;
  readonly isLocating: boolean;
  readonly hasActiveLocation: boolean;
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly canZoomIn: boolean;
  readonly canZoomOut: boolean;
}

const ZOOM_IN_LABEL = "Hineinzoomen";
const ZOOM_OUT_LABEL = "Herauszoomen";

/**
 * Unified vertical stack for the bottom-right map controls:
 * `LocateButton` above the `+` / `−` zoom group with identical width (`36px`),
 * border, radius, shadow, and horizontal alignment.
 */
export function MapControlsStack({
  onLocate,
  isLocating,
  hasActiveLocation,
  onZoomIn,
  onZoomOut,
  canZoomIn,
  canZoomOut,
}: MapControlsStackProps): JSX.Element {
  return (
    <div className="pointer-events-none flex flex-col items-end gap-2">
      <LocateButton
        onClick={onLocate}
        isLocating={isLocating}
        hasActiveLocation={hasActiveLocation}
      />

      <div
        role="group"
        aria-label="Karten-Zoom"
        className="pointer-events-auto flex w-9 flex-col overflow-hidden rounded-lg border border-slate-200/80 bg-white/95 shadow-md backdrop-blur-md"
      >
        <button
          type="button"
          onClick={onZoomIn}
          disabled={!canZoomIn}
          aria-label={ZOOM_IN_LABEL}
          title={ZOOM_IN_LABEL}
          className="flex h-9 w-full cursor-pointer items-center justify-center text-slate-800 transition-colors hover:bg-slate-100/90 hover:text-slate-950 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-slate-900 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent"
        >
          <Icon name="plus" className="h-4 w-4" />
        </button>

        <span className="h-px w-full bg-slate-200/80" aria-hidden="true" />

        <button
          type="button"
          onClick={onZoomOut}
          disabled={!canZoomOut}
          aria-label={ZOOM_OUT_LABEL}
          title={ZOOM_OUT_LABEL}
          className="flex h-9 w-full cursor-pointer items-center justify-center text-slate-800 transition-colors hover:bg-slate-100/90 hover:text-slate-950 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-slate-900 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent"
        >
          <Icon name="minus" className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
