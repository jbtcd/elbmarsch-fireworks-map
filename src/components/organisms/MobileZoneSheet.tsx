"use client";

import { type JSX, useEffect } from "react";
import { Icon } from "@/components/atoms/Icon";
import { ZoneReasonCard } from "@/components/molecules/ZoneReasonCard";
import { GERMAN_UI_COPY } from "@/config/zones.config";
import type { ZoneCategoryConfig } from "@/types/zones";

export interface TappedZoneState {
  readonly regionName: string | null;
  readonly categories: readonly ZoneCategoryConfig[];
}

export interface MobileZoneSheetProps {
  readonly tappedState: TappedZoneState | null;
  readonly onClose: () => void;
}

export function MobileZoneSheet({
  tappedState,
  onClose,
}: MobileZoneSheetProps): JSX.Element | null {
  useEffect(() => {
    if (!tappedState || tappedState.categories.length === 0) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [tappedState, onClose]);

  if (!tappedState || tappedState.categories.length === 0) {
    return null;
  }

  const headerLabel =
    tappedState.categories.length > 1
      ? `${GERMAN_UI_COPY.tooltipHeaderMultiple} (${tappedState.categories.length})`
      : GERMAN_UI_COPY.tooltipHeaderSingle;

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center">
      <div
        className="fixed inset-0 bg-slate-950/30 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={headerLabel}
        className="relative z-10 w-full max-w-lg rounded-t-3xl bg-white p-4 pb-6 shadow-2xl ring-1 ring-slate-900/10"
      >
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-300" />
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-bold text-red-700">
              <Icon name="shieldAlert" className="h-4 w-4 shrink-0" />
              <span>{headerLabel}</span>
            </div>
            {tappedState.regionName && (
              <p className="mt-0.5 text-xs font-medium text-slate-500">
                {tappedState.regionName}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={GERMAN_UI_COPY.bottomSheetCloseLabel}
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-slate-100 text-slate-600 transition-colors hover:bg-slate-200 hover:text-slate-900"
          >
            <Icon name="close" className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[55vh] space-y-2.5 overflow-y-auto pr-1">
          {tappedState.categories.map((category) => (
            <ZoneReasonCard key={category.id} category={category} />
          ))}
        </div>
      </section>
    </div>
  );
}
