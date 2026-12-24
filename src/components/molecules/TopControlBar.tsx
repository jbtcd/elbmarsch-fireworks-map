import type { JSX } from "react";
import { ActionButton } from "@/components/atoms/ActionButton";
import { Icon } from "@/components/atoms/Icon";
import { GERMAN_UI_COPY } from "@/config/zones.config";

export interface TopControlBarProps {
  readonly onOpenInfo: () => void;
  readonly onResetView: () => void;
}

export function TopControlBar({
  onOpenInfo,
  onResetView,
}: TopControlBarProps): JSX.Element {
  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-20 flex flex-wrap items-start justify-between gap-2 p-3 sm:p-4">
      <div className="pointer-events-auto flex items-center gap-2.5 rounded-2xl bg-white/95 px-3.5 py-2.5 shadow-md ring-1 ring-slate-900/10 backdrop-blur-md">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-red-600 text-white shadow-xs">
          <Icon name="shieldAlert" className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <h1 className="truncate text-xs leading-tight font-bold text-slate-900 sm:text-sm">
            {GERMAN_UI_COPY.siteTitle}
          </h1>
          <p className="text-[11px] leading-tight font-medium text-slate-500">
            {GERMAN_UI_COPY.siteSubtitle}
          </p>
        </div>
      </div>

      <div className="pointer-events-auto flex items-center gap-2">
        <ActionButton
          onClick={onResetView}
          ariaLabel={GERMAN_UI_COPY.resetViewLabel}
          className="px-2.5 py-2"
        >
          <Icon name="compass" className="h-4 w-4 text-slate-700" />
          <span className="hidden sm:inline">
            {GERMAN_UI_COPY.resetViewLabel}
          </span>
        </ActionButton>

        <ActionButton
          onClick={onOpenInfo}
          ariaLabel={GERMAN_UI_COPY.infoButtonLabel}
        >
          <Icon name="info" className="h-4 w-4 text-red-600" />
          <span>{GERMAN_UI_COPY.infoButtonLabel}</span>
        </ActionButton>
      </div>
    </header>
  );
}
