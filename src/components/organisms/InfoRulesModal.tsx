"use client";

import { type JSX, useEffect } from "react";
import { ActionButton } from "@/components/atoms/ActionButton";
import { Icon } from "@/components/atoms/Icon";
import { GERMAN_UI_COPY } from "@/config/zones.config";
import type { GeodataMeta } from "@/types/zones";

export interface InfoRulesModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly meta: GeodataMeta | null;
}

function formatGermanTimestamp(isoString: string | undefined): string {
  if (!isoString) {
    return GERMAN_UI_COPY.modalDataFallbackDate;
  }
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    return GERMAN_UI_COPY.modalDataFallbackDate;
  }
  return new Intl.DateTimeFormat("de-DE", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  }).format(parsed);
}

export function InfoRulesModal({
  isOpen,
  onClose,
  meta,
}: InfoRulesModalProps): JSX.Element | null {
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const formattedDate = formatGermanTimestamp(meta?.updatedAt);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div
        className="fixed inset-0 bg-slate-950/55 backdrop-blur-xs"
        onClick={onClose}
        aria-hidden="true"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="info-modal-title"
        className="relative z-10 flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl ring-1 ring-slate-900/10"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-red-50 text-red-600">
              <Icon name="info" className="h-4 w-4" />
            </span>
            <h2
              id="info-modal-title"
              className="text-base font-bold text-slate-900"
            >
              {GERMAN_UI_COPY.modalTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={GERMAN_UI_COPY.bottomSheetCloseLabel}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-slate-100 text-slate-600 transition-colors hover:bg-slate-200 hover:text-slate-900"
          >
            <Icon name="close" className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto px-5 py-4 text-sm text-slate-700">
          <div>
            <h3 className="mb-2.5 text-xs font-bold tracking-wide text-slate-500 uppercase">
              {GERMAN_UI_COPY.modalRulesHeading}
            </h3>
            <ul className="space-y-2.5">
              {GERMAN_UI_COPY.generalRules.map((rule) => (
                <li
                  key={rule.title}
                  className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3"
                >
                  <p className="text-xs font-bold text-slate-900">
                    {rule.title}
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-700">
                    {rule.description}
                  </p>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50/90 p-3.5">
            <h3 className="text-xs font-bold text-amber-950">
              {GERMAN_UI_COPY.modalDisclaimerHeading}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-amber-900">
              {GERMAN_UI_COPY.modalDisclaimerText}
            </p>
            <p className="mt-2 text-xs leading-relaxed text-amber-900">
              {GERMAN_UI_COPY.modalPrecautionaryNote}
            </p>
          </div>

          <div className="flex items-center gap-2.5 rounded-xl bg-slate-100/90 px-3.5 py-2.5 text-xs text-slate-600">
            <Icon name="clock" className="h-4 w-4 shrink-0 text-slate-500" />
            <span>
              {GERMAN_UI_COPY.modalDataUpdatedPrefix}{" "}
              <strong className="font-semibold text-slate-900">
                {formattedDate}
              </strong>
            </span>
          </div>
        </div>

        <div className="flex justify-end border-t border-slate-200 bg-slate-50/70 px-5 py-3">
          <ActionButton
            onClick={onClose}
            ariaLabel={GERMAN_UI_COPY.modalCloseButton}
            variant="primary"
          >
            {GERMAN_UI_COPY.modalCloseButton}
          </ActionButton>
        </div>
      </section>
    </div>
  );
}
