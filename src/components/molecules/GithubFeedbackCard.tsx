import type { JSX } from "react";
import { Icon } from "@/components/atoms/Icon";
import { SITE_CONFIG } from "@/config/site.config";
import { GERMAN_UI_COPY } from "@/config/rules.config";

export interface GithubFeedbackCardProps {
  readonly compact?: boolean;
}

export function GithubFeedbackCard({
  compact = false,
}: GithubFeedbackCardProps): JSX.Element {
  if (compact) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5">
        <span className="text-xs font-medium text-slate-700">
          {GERMAN_UI_COPY.feedbackCompactText}
        </span>
        <a
          href={SITE_CONFIG.issuesChooserUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
        >
          <span>{GERMAN_UI_COPY.feedbackButtonLabel}</span>
          <Icon name="externalLink" className="h-3.5 w-3.5" />
        </a>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50/90 p-3.5">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-200/80 text-slate-700">
          <Icon name="messageSquarePlus" className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-xs font-bold text-slate-900">
            {GERMAN_UI_COPY.feedbackHeading}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            {GERMAN_UI_COPY.feedbackDescription}
          </p>
          <div className="mt-2.5">
            <a
              href={SITE_CONFIG.issuesChooserUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
            >
              <span>{GERMAN_UI_COPY.feedbackButtonLabel}</span>
              <Icon name="externalLink" className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
