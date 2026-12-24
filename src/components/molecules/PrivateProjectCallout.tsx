import type { JSX } from "react";
import { Icon } from "@/components/atoms/Icon";
import { GERMAN_UI_COPY } from "@/config/zones.config";

export function PrivateProjectCallout(): JSX.Element {
  return (
    <div className="rounded-2xl border border-sky-200 bg-sky-50/85 p-3.5">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700">
          <Icon name="info" className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0">
          <h3 className="text-xs font-bold text-sky-950">
            {GERMAN_UI_COPY.privateProjectHeading}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-sky-900">
            {GERMAN_UI_COPY.privateProjectText}
          </p>
        </div>
      </div>
    </div>
  );
}
