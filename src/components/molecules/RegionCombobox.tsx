"use client";

import {
  type KeyboardEvent,
  type JSX,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Icon } from "@/components/atoms/Icon";
import { MAP_CONFIG } from "@/config/map.config";
import {
  formatCoverageSummary,
  GERMAN_UI_COPY,
  REGION_KIND_LABELS,
  type RegionId,
} from "@/config/rules.config";
import {
  type RegionFocusTarget,
  searchRegionsIndex,
} from "@/lib/geo-queries";
import type { RegionsIndex } from "@/types/zones";

export interface AddressSearchHit {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly lng: number;
  readonly lat: number;
}

interface PhotonFeatureProperties {
  readonly name?: string;
  readonly street?: string;
  readonly housenumber?: string;
  readonly postcode?: string;
  readonly city?: string;
  readonly district?: string;
  readonly state?: string;
}

interface PhotonApiResponse {
  readonly features?: readonly {
    readonly geometry?: {
      readonly type?: string;
      readonly coordinates?: readonly [number, number];
    };
    readonly properties?: PhotonFeatureProperties;
  }[];
}

type ComboboxOption =
  | {
      readonly key: string;
      readonly kind: "all";
      readonly label: string;
      readonly subtitle: string;
      readonly target: "all";
    }
  | {
      readonly key: string;
      readonly kind: "state";
      readonly label: string;
      readonly subtitle: string;
      readonly target: RegionFocusTarget;
    }
  | {
      readonly key: string;
      readonly kind: "district";
      readonly label: string;
      readonly subtitle: string;
      readonly target: RegionFocusTarget;
    }
  | {
      readonly key: string;
      readonly kind: "region";
      readonly label: string;
      readonly subtitle: string;
      readonly badge?: string;
      readonly target: RegionId;
    }
  | {
      readonly key: string;
      readonly kind: "address";
      readonly label: string;
      readonly subtitle: string;
      readonly hit: AddressSearchHit;
    };

export interface RegionComboboxProps {
  readonly regionsIndex: RegionsIndex | null;
  readonly value: RegionFocusTarget;
  readonly onSelectTarget: (target: RegionFocusTarget) => void;
  readonly onSelectAddress?: (hit: AddressSearchHit) => void;
  readonly includeStates?: boolean;
  readonly includeDistricts?: boolean;
  readonly enableAddressSearch?: boolean;
  readonly maxResults?: number;
  readonly placeholder?: string;
  readonly ariaLabel?: string;
  readonly inputId?: string;
  readonly className?: string;
}

function formatPhotonHit(
  coords: readonly [number, number],
  props: PhotonFeatureProperties,
  index: number,
): AddressSearchHit {
  const streetLine = [props.street, props.housenumber]
    .filter(Boolean)
    .join(" ");
  const primary =
    streetLine || props.name || props.city || `${coords[1].toFixed(4)}, ${coords[0].toFixed(4)}`;
  const cityLine = [props.postcode, props.city || props.district]
    .filter(Boolean)
    .join(" ");
  const subtitleParts = [
    streetLine && props.name && props.name !== streetLine ? props.name : "",
    cityLine,
    props.state,
  ].filter(Boolean);

  return {
    id: `photon-${index}-${coords[0].toFixed(5)}-${coords[1].toFixed(5)}`,
    label: primary,
    subtitle: subtitleParts.join(" · ") || "OpenStreetMap / Photon",
    lng: coords[0],
    lat: coords[1],
  };
}

function resolveTargetDisplayLabel(
  target: RegionFocusTarget,
  regionsIndex: RegionsIndex | null,
): string {
  if (target === "all") {
    const summary = regionsIndex?.coverageSummary ?? formatCoverageSummary();
    return `${GERMAN_UI_COPY.regionJumpAllLabel} (${summary})`;
  }
  if (!regionsIndex) {
    return target;
  }
  if (target.startsWith("state:")) {
    const sid = target.slice("state:".length);
    const match = regionsIndex.states.find((s) => s.id === sid);
    return match ? `${GERMAN_UI_COPY.regionJumpStatePrefix} ${match.name}` : target;
  }
  if (target.startsWith("district:")) {
    const did = target.slice("district:".length);
    const match = regionsIndex.districts.find((d) => d.id === did);
    return match
      ? `${GERMAN_UI_COPY.regionJumpDistrictPrefix} ${match.shortLabel}`
      : target;
  }
  const regionMatch = regionsIndex.regions.find((r) => r.id === target);
  return regionMatch?.name ?? target;
}

export function RegionCombobox({
  regionsIndex,
  value,
  onSelectTarget,
  onSelectAddress,
  includeStates = false,
  includeDistricts = false,
  enableAddressSearch = false,
  maxResults = 45,
  placeholder = GERMAN_UI_COPY.regionSearchPlaceholder,
  ariaLabel = GERMAN_UI_COPY.regionJumpAriaLabel,
  inputId,
  className = "",
}: RegionComboboxProps): JSX.Element {
  const generatedId = useId();
  const resolvedInputId = inputId ?? `region-combobox-${generatedId}`;
  const listboxId = `${resolvedInputId}-listbox`;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [query, setQuery] = useState<string>("");
  const [activeIndex, setActiveIndex] = useState<number>(0);

  // Photon address search state (active only when user types >= minQueryLength)
  const [addressHits, setAddressHits] = useState<readonly AddressSearchHit[]>(
    [],
  );
  const [isSearchingAddress, setIsSearchingAddress] = useState<boolean>(false);
  const [addressError, setAddressError] = useState<boolean>(false);

  const allowPhoton =
    enableAddressSearch &&
    MAP_CONFIG.addressSearch.enabled &&
    Boolean(onSelectAddress);

  const selectedLabel = useMemo(
    () => resolveTargetDisplayLabel(value, regionsIndex),
    [regionsIndex, value],
  );

  // Close on outside click
  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: MouseEvent): void => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [isOpen]);

  // Debounced Photon address search (privacy-first: fires ONLY while actively typing)
  useEffect(() => {
    const trimmed = query.trim();
    if (
      !isOpen ||
      !allowPhoton ||
      trimmed.length < MAP_CONFIG.addressSearch.minQueryLength
    ) {
      setAddressHits([]);
      setIsSearchingAddress(false);
      setAddressError(false);
      return;
    }

    const controller = new AbortController();
    setIsSearchingAddress(true);
    setAddressError(false);

    const timer = setTimeout(() => {
      const [minLon, minLat, maxLon, maxLat] =
        regionsIndex?.bounds ?? MAP_CONFIG.addressSearch.bbox;
      const params = new URLSearchParams({
        q: trimmed,
        lang: "de",
        limit: String(MAP_CONFIG.addressSearch.limit),
        bbox: `${minLon},${minLat},${maxLon},${maxLat}`,
      });

      fetch(`${MAP_CONFIG.addressSearch.endpoint}?${params.toString()}`, {
        signal: controller.signal,
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json() as Promise<PhotonApiResponse>;
        })
        .then((payload) => {
          const hits: AddressSearchHit[] = [];
          for (let i = 0; i < (payload.features?.length ?? 0); i += 1) {
            const feat = payload.features![i]!;
            const coords = feat.geometry?.coordinates;
            if (
              feat.geometry?.type === "Point" &&
              Array.isArray(coords) &&
              coords.length >= 2 &&
              Number.isFinite(coords[0]) &&
              Number.isFinite(coords[1])
            ) {
              hits.push(
                formatPhotonHit(coords, feat.properties ?? {}, i),
              );
            }
          }
          setAddressHits(hits);
          setIsSearchingAddress(false);
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === "AbortError") {
            return;
          }
          setAddressHits([]);
          setIsSearchingAddress(false);
          setAddressError(true);
        });
    }, MAP_CONFIG.addressSearch.debounceMs);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [allowPhoton, isOpen, query, regionsIndex?.bounds]);

  const searchResult = useMemo(
    () =>
      searchRegionsIndex(regionsIndex, query, {
        maxResults,
        includeStates,
        includeDistricts,
      }),
    [includeDistricts, includeStates, maxResults, query, regionsIndex],
  );

  const options = useMemo<readonly ComboboxOption[]>(() => {
    const list: ComboboxOption[] = [];
    const trimmed = query.trim();

    if (trimmed.length === 0) {
      list.push({
        key: "all",
        kind: "all",
        label: GERMAN_UI_COPY.regionJumpAllLabel,
        subtitle: regionsIndex?.coverageSummary ?? formatCoverageSummary(),
        target: "all",
      });
    }

    for (const st of searchResult.states) {
      list.push({
        key: `state:${st.entry.id}`,
        kind: "state",
        label: st.entry.name,
        subtitle: `${st.entry.districtCount} Kreise · ${st.entry.regionCount} Gebiete`,
        target: `state:${st.entry.id}`,
      });
    }

    for (const dist of searchResult.districts) {
      list.push({
        key: `district:${dist.entry.id}`,
        kind: "district",
        label: `${GERMAN_UI_COPY.regionJumpDistrictPrefix} ${dist.entry.shortLabel}`,
        subtitle: `${dist.entry.regionCount} ${dist.entry.regionCount === 1 ? "Gebiet" : "Gebiete"}${dist.state ? ` · ${dist.state.name}` : ""}`,
        target: `district:${dist.entry.id}`,
      });
    }

    for (const reg of searchResult.regions) {
      const kindLabel = REGION_KIND_LABELS[reg.entry.kind];
      const subtitleParts = [
        kindLabel,
        reg.district?.shortLabel,
        reg.state?.name,
      ].filter(Boolean);
      list.push({
        key: `region:${reg.entry.id}`,
        kind: "region",
        label: reg.entry.name,
        subtitle: subtitleParts.join(" · "),
        ...(reg.matchedMemberName
          ? { badge: `enthält ${reg.matchedMemberName}` }
          : {}),
        target: reg.entry.id,
      });
    }

    if (allowPhoton && addressHits.length > 0) {
      for (const hit of addressHits) {
        list.push({
          key: `address:${hit.id}`,
          kind: "address",
          label: hit.label,
          subtitle: hit.subtitle,
          hit,
        });
      }
    }

    return list;
  }, [addressHits, allowPhoton, query, regionsIndex?.coverageSummary, searchResult]);

  // Clamp activeIndex whenever option list changes
  useEffect(() => {
    setActiveIndex((prev) =>
      options.length === 0 ? 0 : Math.min(prev, options.length - 1),
    );
  }, [options.length]);

  const commitOption = useCallback(
    (option: ComboboxOption): void => {
      if (option.kind === "address") {
        onSelectAddress?.(option.hit);
      } else {
        onSelectTarget(option.target);
      }
      setIsOpen(false);
      setQuery("");
      inputRef.current?.blur();
    },
    [onSelectAddress, onSelectTarget],
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setActiveIndex(0);
      } else if (options.length > 0) {
        setActiveIndex((prev) => (prev + 1) % options.length);
      }
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setActiveIndex(Math.max(0, options.length - 1));
      } else if (options.length > 0) {
        setActiveIndex((prev) => (prev - 1 + options.length) % options.length);
      }
      return;
    }

    if (event.key === "Enter" && isOpen && options[activeIndex]) {
      event.preventDefault();
      commitOption(options[activeIndex]!);
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      setIsOpen(false);
      setQuery("");
      inputRef.current?.blur();
    }
  };

  const handleClear = (): void => {
    if (query.length > 0) {
      setQuery("");
      inputRef.current?.focus();
    } else if (value !== "all") {
      onSelectTarget("all");
      setIsOpen(false);
    }
  };

  const activeOption = isOpen ? options[activeIndex] : undefined;
  const activeOptionDomId = activeOption
    ? `${resolvedInputId}-opt-${activeIndex}`
    : undefined;

  const displayValue = isOpen ? query : value === "all" ? "" : selectedLabel;
  const showClearButton = query.length > 0 || value !== "all";

  return (
    <div
      ref={containerRef}
      className={`pointer-events-auto relative w-full ${className}`}
    >
      <div className="relative flex items-center rounded-xl bg-white/95 shadow-md ring-1 ring-slate-900/10 backdrop-blur-md transition-shadow focus-within:ring-2 focus-within:ring-slate-900">
        <span className="pointer-events-none absolute left-2.5 flex items-center text-slate-400">
          <Icon name="search" className="h-3.5 w-3.5" />
        </span>

        <input
          ref={inputRef}
          id={resolvedInputId}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeOptionDomId}
          aria-label={ariaLabel}
          autoComplete="off"
          spellCheck={false}
          value={displayValue}
          placeholder={isOpen ? placeholder : value === "all" ? selectedLabel : placeholder}
          onFocus={() => {
            setIsOpen(true);
            setActiveIndex(0);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!isOpen) setIsOpen(true);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
          className="w-full rounded-xl bg-transparent py-2 pr-8 pl-8 text-xs font-semibold text-slate-800 placeholder:font-medium placeholder:text-slate-500 focus:outline-none"
        />

        {showClearButton ? (
          <button
            type="button"
            onClick={handleClear}
            aria-label={GERMAN_UI_COPY.regionSearchClearLabel}
            className="absolute right-1.5 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <Icon name="close" className="h-3.5 w-3.5" />
          </button>
        ) : (
          <span className="pointer-events-none absolute right-2.5 flex items-center text-slate-400">
            <Icon
              name={isOpen ? "chevronUp" : "chevronDown"}
              className="h-3.5 w-3.5"
            />
          </span>
        )}
      </div>

      {isOpen && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          className="absolute right-0 left-0 z-40 mt-1.5 max-h-80 overflow-y-auto rounded-2xl bg-white/98 p-1.5 shadow-xl ring-1 ring-slate-900/12 backdrop-blur-md"
        >
          {options.length === 0 && !isSearchingAddress ? (
            <p className="px-3 py-2.5 text-xs font-medium text-slate-500">
              {GERMAN_UI_COPY.regionSearchNoResults}
            </p>
          ) : (
            <ul className="space-y-0.5">
              {options.map((opt, idx) => {
                const isActive = idx === activeIndex;
                const isFirstAddress =
                  opt.kind === "address" &&
                  (idx === 0 || options[idx - 1]?.kind !== "address");

                return (
                  <li key={opt.key} role="presentation">
                    {isFirstAddress && (
                      <div className="mt-1.5 mb-1 border-t border-slate-100 px-2.5 pt-1.5 text-[10px] font-bold tracking-wide text-slate-400 uppercase">
                        {GERMAN_UI_COPY.addressSearchSectionHeading}
                      </div>
                    )}
                    <button
                      id={`${resolvedInputId}-opt-${idx}`}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        commitOption(opt);
                      }}
                      className={`flex w-full cursor-pointer items-start justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors ${
                        isActive
                          ? "bg-slate-900 text-white"
                          : "text-slate-800 hover:bg-slate-100"
                      }`}
                    >
                      <div className="flex min-w-0 items-start gap-2">
                        {opt.kind === "address" && (
                          <Icon
                            name="mapPin"
                            className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                              isActive ? "text-sky-300" : "text-sky-600"
                            }`}
                          />
                        )}
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold">
                            {opt.label}
                          </p>
                          <p
                            className={`truncate text-[11px] ${
                              isActive ? "text-slate-300" : "text-slate-500"
                            }`}
                          >
                            {opt.subtitle}
                          </p>
                        </div>
                      </div>
                      {opt.kind === "region" && opt.badge && (
                        <span
                          className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                            isActive
                              ? "bg-white/15 text-sky-200"
                              : "bg-sky-50 text-sky-800"
                          }`}
                        >
                          {opt.badge}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {searchResult.truncated && (
            <p className="mt-1 border-t border-slate-100 px-2.5 pt-1.5 text-[11px] font-medium text-slate-500">
              {GERMAN_UI_COPY.regionSearchMoreHint}
            </p>
          )}

          {allowPhoton && isSearchingAddress && (
            <p className="mt-1 border-t border-slate-100 px-2.5 pt-1.5 text-[11px] font-medium text-slate-500">
              {GERMAN_UI_COPY.addressSearchLoadingLabel}
            </p>
          )}

          {allowPhoton && addressError && (
            <p className="mt-1 border-t border-slate-100 px-2.5 pt-1.5 text-[11px] font-medium text-amber-700">
              {GERMAN_UI_COPY.addressSearchErrorHint}
            </p>
          )}

          {allowPhoton && (
            <p className="mt-1 border-t border-slate-100 px-2.5 pt-1.5 text-[10px] leading-snug text-slate-400">
              {GERMAN_UI_COPY.addressSearchPrivacyNote}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
