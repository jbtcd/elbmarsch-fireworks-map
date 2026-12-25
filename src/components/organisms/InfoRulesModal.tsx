"use client";

import {
  type JSX,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { ActionButton } from "@/components/atoms/ActionButton";
import { Icon } from "@/components/atoms/Icon";
import { GithubFeedbackCard } from "@/components/molecules/GithubFeedbackCard";
import {
  type ModalTabDefinition,
  ModalTabs,
} from "@/components/molecules/ModalTabs";
import { PrivateProjectCallout } from "@/components/molecules/PrivateProjectCallout";
import { RadiusOriginCategoryRow } from "@/components/molecules/RadiusOriginCategoryRow";
import { RegionCombobox } from "@/components/molecules/RegionCombobox";
import { RegionalNoticesList } from "@/components/molecules/RegionalNoticesList";
import { MAP_CONFIG } from "@/config/map.config";
import {
  DEFAULT_ZONE_CATEGORIES,
  GERMAN_UI_COPY,
  getEffectiveZoneRulesForRegion,
  isRegionId,
  type RegionId,
} from "@/config/rules.config";
import type { RegionFocusTarget } from "@/lib/geo-queries";
import type { GeodataMeta, RegionsIndex } from "@/types/zones";

export interface InfoRulesModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly meta: GeodataMeta | null;
  readonly regionsIndex: RegionsIndex | null;
  readonly activeCenterRegionId: RegionId | null;
}

type InfoModalTabId = "general" | "radii";
type RadiiRegionSelection = RegionId | "all";

const MODAL_TABS: readonly ModalTabDefinition<InfoModalTabId>[] = [
  { id: "general", label: GERMAN_UI_COPY.modalTabGeneral },
  { id: "radii", label: GERMAN_UI_COPY.modalTabRadii },
] as const;

const MODAL_ID_PREFIX = "info-rules";
const RADII_COMBOBOX_ID = "radii-region-combobox";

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
  regionsIndex,
  activeCenterRegionId,
}: InfoRulesModalProps): JSX.Element | null {
  const [activeTab, setActiveTab] = useState<InfoModalTabId>("general");
  const [selectedRadiiRegion, setSelectedRadiiRegion] =
    useState<RadiiRegionSelection>("all");
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  // Pre-select the region currently under the map center/located position when opening
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setSelectedRadiiRegion(activeCenterRegionId ?? "all");

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeCenterRegionId, isOpen, onClose]);

  const handleSelectTab = useCallback((tabId: InfoModalTabId): void => {
    setActiveTab(tabId);
    scrollBodyRef.current?.scrollTo({ top: 0 });
  }, []);

  const handleSelectRadiiTarget = useCallback(
    (target: RegionFocusTarget): void => {
      setSelectedRadiiRegion(isRegionId(target) ? target : "all");
    },
    [],
  );

  if (!isOpen) {
    return null;
  }

  const formattedDate = formatGermanTimestamp(meta?.updatedAt);
  const selectedRegionRules =
    selectedRadiiRegion === "all"
      ? null
      : getEffectiveZoneRulesForRegion(selectedRadiiRegion);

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
        <div className="flex shrink-0 items-center justify-between px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600">
              <Icon name="info" className="h-4 w-4" />
            </span>
            <h2
              id="info-modal-title"
              className="text-sm font-bold text-slate-900 sm:text-base"
            >
              {GERMAN_UI_COPY.modalTitle}
            </h2>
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

        <ModalTabs
          tabs={MODAL_TABS}
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          ariaLabel={GERMAN_UI_COPY.modalTabListAriaLabel}
          idPrefix={MODAL_ID_PREFIX}
        />

        <div
          ref={scrollBodyRef}
          role="tabpanel"
          id={`${MODAL_ID_PREFIX}-tabpanel-${activeTab}`}
          aria-labelledby={`${MODAL_ID_PREFIX}-tab-${activeTab}`}
          tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto px-5 py-4 text-sm text-slate-700 focus:outline-none"
        >
          {activeTab === "general" ? (
            <div className="space-y-4">
              <PrivateProjectCallout />

              <div>
                <h3 className="mb-2 text-xs font-bold tracking-wide text-slate-500 uppercase">
                  {GERMAN_UI_COPY.modalRulesHeading}
                </h3>
                <ul className="space-y-2">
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

              <RegionalNoticesList regionsIndex={regionsIndex} />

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

              <div className="flex items-start gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/80 p-3 text-xs text-slate-700">
                <Icon
                  name="locate"
                  className="mt-0.5 h-4 w-4 shrink-0 text-sky-600"
                />
                <div className="min-w-0 space-y-1">
                  <p className="font-bold text-slate-900">
                    {GERMAN_UI_COPY.modalGeolocationPrivacyHeading}
                  </p>
                  <p className="leading-relaxed text-slate-600">
                    {GERMAN_UI_COPY.modalGeolocationPrivacyText}
                  </p>
                  {MAP_CONFIG.addressSearch.enabled && (
                    <p className="leading-relaxed text-slate-500">
                      {GERMAN_UI_COPY.addressSearchPrivacyNote}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2.5 rounded-xl bg-slate-100/90 px-3.5 py-2.5 text-xs text-slate-600">
                <Icon
                  name="clock"
                  className="h-4 w-4 shrink-0 text-slate-500"
                />
                <span>
                  {GERMAN_UI_COPY.modalDataUpdatedPrefix}{" "}
                  <strong className="font-semibold text-slate-900">
                    {formattedDate}
                  </strong>
                </span>
              </div>

              <GithubFeedbackCard />
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase">
                  {GERMAN_UI_COPY.radiiIntroHeading}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                  {GERMAN_UI_COPY.radiiIntroLead}
                </p>
                <ul className="mt-2.5 space-y-2">
                  {GERMAN_UI_COPY.radiiMethodologyItems.map((item) => (
                    <li
                      key={item.title}
                      className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3"
                    >
                      <p className="text-xs font-bold text-slate-900">
                        {item.title}
                      </p>
                      <p className="mt-0.5 text-xs leading-relaxed text-slate-700">
                        {item.description}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <div className="mb-3 flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h3 className="text-xs font-bold tracking-wide text-slate-700 uppercase">
                      {GERMAN_UI_COPY.radiiCategoriesHeading}
                    </h3>
                    <label
                      htmlFor={RADII_COMBOBOX_ID}
                      className="mt-0.5 block text-[11px] font-medium text-slate-500"
                    >
                      {GERMAN_UI_COPY.radiiRegionFilterLabel}
                    </label>
                  </div>

                  <div className="w-full sm:w-64">
                    <RegionCombobox
                      inputId={RADII_COMBOBOX_ID}
                      regionsIndex={regionsIndex}
                      value={selectedRadiiRegion}
                      onSelectTarget={handleSelectRadiiTarget}
                      placeholder={GERMAN_UI_COPY.regionFilterPlaceholder}
                      ariaLabel={GERMAN_UI_COPY.radiiRegionFilterLabel}
                      maxResults={40}
                    />
                  </div>
                </div>

                <ul className="space-y-2">
                  {selectedRegionRules
                    ? selectedRegionRules.map((rule) => (
                        <RadiusOriginCategoryRow
                          key={`${rule.regionId}:${rule.categoryId}`}
                          item={{ kind: "region", rule }}
                        />
                      ))
                    : DEFAULT_ZONE_CATEGORIES.map((category) => (
                        <RadiusOriginCategoryRow
                          key={category.id}
                          item={{ kind: "all", category }}
                        />
                      ))}
                </ul>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-100/80 p-3.5">
                <h3 className="text-xs font-bold text-slate-900">
                  {GERMAN_UI_COPY.radiiProvenanceHeading}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-700">
                  {GERMAN_UI_COPY.radiiProvenanceText}
                </p>
              </div>

              <GithubFeedbackCard compact />
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/80 px-5 py-3">
          <p className="text-[11px] font-medium text-slate-500">
            {GERMAN_UI_COPY.privateProjectShortNote}
          </p>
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
