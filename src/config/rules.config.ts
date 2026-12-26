/**
 * Single central entry point for all covered states, districts, administrative
 * regions, default category rules, curated per-region overrides, pure
 * rule-resolution helpers, and German frontend copy.
 *
 * Modular sources merged here:
 *   - `src/config/states.config.ts`
 *   - `src/config/categories.config.ts`
 *   - `src/config/catalog/ni-initial.catalog.ts`
 *   - `src/config/overrides/ni.overrides.ts`
 */

import {
  ALL_STATE_DISTRICTS,
  ALL_STATE_REGION_CATALOG,
} from "./catalog/all-states.catalog";
import {
  DISTRICT_IDS,
  type DistrictConfig,
  type DistrictId,
  type DistrictKind,
  NI_INITIAL_DISTRICTS,
  NI_INITIAL_REGION_CATALOG,
  type OsmAdminLevel,
  REGION_IDS,
  REGION_KIND_LABELS,
  type RegionCatalogEntry,
  type RegionId,
  type RegionKind,
} from "./catalog/ni-initial.catalog";
import {
  DEFAULT_ZONE_CATEGORIES,
  getDefaultCategoryById,
  isZoneCategoryId,
  type RadiusClassification,
  type StateLegalDefault,
  ZONE_CATEGORY_BY_ID,
  ZONE_CATEGORY_IDS,
  type ZoneCategoryConfig,
  type ZoneCategoryId,
  type ZoneRuleOverride,
} from "./categories.config";
import { BB_REGION_OVERRIDES } from "./overrides/bb.overrides";
import { BE_REGION_OVERRIDES } from "./overrides/be.overrides";
import { BW_REGION_OVERRIDES } from "./overrides/bw.overrides";
import { BY_REGION_OVERRIDES } from "./overrides/by.overrides";
import { HB_REGION_OVERRIDES } from "./overrides/hb.overrides";
import { HE_REGION_OVERRIDES } from "./overrides/he.overrides";
import { HH_REGION_OVERRIDES } from "./overrides/hh.overrides";
import { MV_REGION_OVERRIDES } from "./overrides/mv.overrides";
import {
  NI_REGION_OVERRIDES,
  type RegionLegalNotice,
  type RegionOverrideEntry,
} from "./overrides/ni.overrides";
import { NW_REGION_OVERRIDES } from "./overrides/nw.overrides";
import { RP_REGION_OVERRIDES } from "./overrides/rp.overrides";
import { SH_REGION_OVERRIDES } from "./overrides/sh.overrides";
import { SL_REGION_OVERRIDES } from "./overrides/sl.overrides";
import { SN_REGION_OVERRIDES } from "./overrides/sn.overrides";
import { ST_REGION_OVERRIDES } from "./overrides/st.overrides";
import { TH_REGION_OVERRIDES } from "./overrides/th.overrides";
import {
  getStateById,
  isStateId,
  STATE_BY_ID,
  STATE_CONFIGS,
  STATE_IDS,
  type StateConfig,
  type StateId,
} from "./states.config";

export {
  ACTIVE_STATE_IDS,
  ALL_STATE_DISTRICTS,
  ALL_STATE_REGION_CATALOG,
  BB_REGION_OVERRIDES,
  BE_REGION_OVERRIDES,
  BW_REGION_OVERRIDES,
  BY_REGION_OVERRIDES,
  DEFAULT_ZONE_CATEGORIES,
  DISTRICT_IDS,
  getDefaultCategoryById,
  getStateById,
  HB_REGION_OVERRIDES,
  HE_REGION_OVERRIDES,
  HH_REGION_OVERRIDES,
  isAllGermanyActive,
  isStateId,
  isZoneCategoryId,
  MV_REGION_OVERRIDES,
  NI_INITIAL_DISTRICTS,
  NI_INITIAL_REGION_CATALOG,
  NI_REGION_OVERRIDES,
  NW_REGION_OVERRIDES,
  REGION_IDS,
  REGION_KIND_LABELS,
  RP_REGION_OVERRIDES,
  SH_REGION_OVERRIDES,
  SL_REGION_OVERRIDES,
  SN_REGION_OVERRIDES,
  ST_REGION_OVERRIDES,
  STATE_BY_ID,
  STATE_CONFIGS,
  STATE_IDS,
  TH_REGION_OVERRIDES,
  ZONE_CATEGORY_BY_ID,
  ZONE_CATEGORY_IDS,
};

export type {
  DistrictConfig,
  DistrictId,
  DistrictKind,
  OsmAdminLevel,
  RadiusClassification,
  RegionCatalogEntry,
  RegionId,
  RegionKind,
  RegionLegalNotice,
  RegionOverrideEntry,
  StateConfig,
  StateId,
  StateLegalDefault,
  ZoneCategoryConfig,
  ZoneCategoryId,
  ZoneRuleOverride,
};

export interface RegionRuleConfig extends RegionCatalogEntry {
  readonly legalNotice: RegionLegalNotice;
  /** Optional notice for island- or municipality-wide special fireworks bans. */
  readonly specialRegionalBanNotice?: string;
  /**
   * Optional per-category overrides for this region.
   * Any omitted category or field inherits automatically from DEFAULT_ZONE_CATEGORIES
   * and any matching state-level `stateLegalDefaults`.
   */
  readonly zoneOverrides?: Partial<Record<ZoneCategoryId, ZoneRuleOverride>>;
}

export function buildDefaultLegalNotice(
  entry: Pick<RegionCatalogEntry, "kind" | "name">,
): RegionLegalNotice {
  let authorityName: string;
  switch (entry.kind) {
    case "gemeindefreies_gebiet":
    case "stadtstaat":
      authorityName = `${entry.name} (Ordnungsbehörde)`;
      break;
    case "bezirk": {
      const cleanName = entry.name.replace(/^(Stadt)?Bezirk\s+/i, "");
      authorityName = `Bezirksamt ${cleanName}`;
      break;
    }
    case "amt": {
      const cleanName = entry.name.replace(/^Amt\s+/i, "");
      authorityName = `Ordnungsamt des Amtes ${cleanName}`;
      break;
    }
    case "verbandsgemeinde": {
      const cleanName = entry.name.replace(/^Verbandsgemeinde\s+/i, "");
      authorityName = `Ordnungsamt der Verbandsgemeinde ${cleanName}`;
      break;
    }
    case "verwaltungsgemeinschaft": {
      const cleanName = entry.name.replace(/^Verwaltungsgemeinschaft\s+/i, "");
      authorityName = `Ordnungsamt der Verwaltungsgemeinschaft ${cleanName}`;
      break;
    }
    case "gemeindeverwaltungsverband": {
      const cleanName = entry.name.replace(
        /^Gemeindeverwaltungsverband\s+/i,
        "",
      );
      authorityName = `Ordnungsamt des Gemeindeverwaltungsverbands ${cleanName}`;
      break;
    }
    case "verwaltungsverband": {
      const cleanName = entry.name.replace(/^Verwaltungsverband\s+/i, "");
      authorityName = `Ordnungsamt des Verwaltungsverbands ${cleanName}`;
      break;
    }
    case "einheitsgemeinde": {
      if (/^Flecken\s+/i.test(entry.name)) {
        authorityName = `Ordnungsamt des Fleckens ${entry.name.replace(/^Flecken\s+/i, "")}`;
      } else {
        authorityName = `Ordnungsamt der ${entry.name}`;
      }
      break;
    }
    default:
      authorityName = `Ordnungsamt der ${entry.name}`;
      break;
  }

  return {
    authorityName,
    usesBaselineRules: true,
  };
}

export function mergeRegionsWithOverrides(
  catalog: readonly RegionCatalogEntry[],
  overrides: Partial<Record<RegionId, RegionOverrideEntry>>,
): readonly RegionRuleConfig[] {
  return catalog.map((entry) => {
    const override = overrides[entry.id];
    const legalNotice =
      override?.legalNotice ?? buildDefaultLegalNotice(entry);

    return {
      ...entry,
      legalNotice,
      ...(override?.specialRegionalBanNotice !== undefined
        ? { specialRegionalBanNotice: override.specialRegionalBanNotice }
        : {}),
      ...(override?.zoneOverrides !== undefined
        ? { zoneOverrides: override.zoneOverrides }
        : {}),
    };
  });
}

export const ALL_REGION_OVERRIDES: Partial<
  Record<RegionId, RegionOverrideEntry>
> = {
  ...NI_REGION_OVERRIDES,
  ...SH_REGION_OVERRIDES,
  ...HH_REGION_OVERRIDES,
  ...HB_REGION_OVERRIDES,
  ...NW_REGION_OVERRIDES,
  ...HE_REGION_OVERRIDES,
  ...RP_REGION_OVERRIDES,
  ...BW_REGION_OVERRIDES,
  ...BY_REGION_OVERRIDES,
  ...SL_REGION_OVERRIDES,
  ...BE_REGION_OVERRIDES,
  ...BB_REGION_OVERRIDES,
  ...MV_REGION_OVERRIDES,
  ...SN_REGION_OVERRIDES,
  ...ST_REGION_OVERRIDES,
  ...TH_REGION_OVERRIDES,
} as const;

export const DISTRICTS: readonly DistrictConfig[] = ALL_STATE_DISTRICTS;

export const REGIONS: readonly RegionRuleConfig[] = mergeRegionsWithOverrides(
  ALL_STATE_REGION_CATALOG,
  ALL_REGION_OVERRIDES,
);

/** Federal states that currently have at least one populated catalog region. */
const ACTIVE_STATE_IDS: readonly StateId[] = STATE_IDS.filter((sid) =>
  REGIONS.some((region) => region.stateId === sid),
);

function isAllGermanyActive(
  regions: readonly RegionRuleConfig[] = REGIONS,
): boolean {
  const activeStateIds = new Set(regions.map((r) => r.stateId));
  return activeStateIds.size === STATE_IDS.length;
}

export const DISTRICT_BY_ID: Readonly<Record<DistrictId, DistrictConfig>> =
  DISTRICTS.reduce(
    (acc, district) => ({
      ...acc,
      [district.id]: district,
    }),
    {} as Record<DistrictId, DistrictConfig>,
  );

export const REGION_BY_ID: Readonly<Record<RegionId, RegionRuleConfig>> =
  REGIONS.reduce(
    (acc, region) => ({
      ...acc,
      [region.id]: region,
    }),
    {} as Record<RegionId, RegionRuleConfig>,
  );

export function isDistrictId(value: unknown): value is DistrictId {
  return typeof value === "string" && Object.hasOwn(DISTRICT_BY_ID, value);
}

export function isRegionId(value: unknown): value is RegionId {
  return typeof value === "string" && Object.hasOwn(REGION_BY_ID, value);
}

// ---------------------------------------------------------------------------
// Pure Rule-Resolution & Formatting Helpers
// ---------------------------------------------------------------------------

export type OverridableZoneField =
  | "enabled"
  | "bufferMeters"
  | "label"
  | "reason"
  | "legalBasis"
  | "radiusOrigin"
  | "extraOsmQueries";

export interface EffectiveZoneRule {
  readonly regionId: RegionId;
  readonly categoryId: ZoneCategoryId;
  readonly enabled: boolean;
  readonly bufferMeters: number;
  readonly color: string;
  readonly fillOpacity: number;
  readonly label: string;
  readonly reason: string;
  readonly legalBasis: string;
  readonly radiusClassification?: RadiusClassification;
  readonly radiusOrigin?: string;
  readonly specialRegionalBanNotice?: string;
  readonly osmQueries: readonly string[];
  readonly extraOsmQueries: readonly string[];
  readonly defaultVisible: boolean;
  readonly isOverridden: boolean;
  readonly overriddenFields: readonly OverridableZoneField[];
}

export interface RegionBufferValueEntry {
  readonly regionId: RegionId;
  readonly regionName: string;
  readonly shortLabel: string;
  readonly enabled: boolean;
  readonly bufferMeters: number;
  readonly isOverridden: boolean;
}

export interface CategoryBufferSummary {
  readonly categoryId: ZoneCategoryId;
  readonly enabledInAny: boolean;
  readonly enabledInAll: boolean;
  readonly isUniform: boolean;
  readonly hasUniformEnabledDistance: boolean;
  readonly minMeters: number;
  readonly maxMeters: number;
  readonly valuesByRegion: readonly RegionBufferValueEntry[];
}

export interface DistrictRegionsGroup {
  readonly district: DistrictConfig;
  readonly regions: readonly RegionRuleConfig[];
}

export function getDistrictById(
  districtId: DistrictId,
  districts: readonly DistrictConfig[] = DISTRICTS,
): DistrictConfig {
  const match = districts.find((d) => d.id === districtId);
  if (!match) {
    throw new Error(`Unknown districtId: "${districtId}"`);
  }
  return match;
}

export function getRegionById(
  regionId: RegionId,
  regions: readonly RegionRuleConfig[] = REGIONS,
): RegionRuleConfig {
  const match = regions.find((r) => r.id === regionId);
  if (!match) {
    throw new Error(`Unknown regionId: "${regionId}"`);
  }
  return match;
}

export function getRegionsByDistrict(
  regions: readonly RegionRuleConfig[] = REGIONS,
  districts: readonly DistrictConfig[] = DISTRICTS,
): readonly DistrictRegionsGroup[] {
  const groups: DistrictRegionsGroup[] = [];
  for (const district of districts) {
    const matching = regions
      .filter((region) => region.districtId === district.id)
      .sort((a, b) => a.shortLabel.localeCompare(b.shortLabel, "de"));
    if (matching.length > 0) {
      groups.push({
        district,
        regions: matching,
      });
    }
  }
  return groups;
}

export function getEffectiveZoneRule(
  regionId: RegionId,
  categoryId: ZoneCategoryId,
  regions: readonly RegionRuleConfig[] = REGIONS,
  categories: readonly ZoneCategoryConfig[] = DEFAULT_ZONE_CATEGORIES,
): EffectiveZoneRule {
  const region = getRegionById(regionId, regions);
  const base = getDefaultCategoryById(categoryId, categories);
  const stateDefault = base.stateLegalDefaults?.[region.stateId];
  const override = region.zoneOverrides?.[categoryId];

  const effectiveBaseReason = stateDefault?.reason ?? base.reason;
  const effectiveBaseLegalBasis = stateDefault?.legalBasis ?? base.legalBasis;

  const overriddenFields: OverridableZoneField[] = [];

  if (override?.enabled !== undefined && override.enabled !== true) {
    overriddenFields.push("enabled");
  }
  if (
    override?.bufferMeters !== undefined &&
    override.bufferMeters !== base.bufferMeters
  ) {
    overriddenFields.push("bufferMeters");
  }
  if (override?.label !== undefined && override.label !== base.label) {
    overriddenFields.push("label");
  }
  if (
    override?.reason !== undefined &&
    override.reason !== effectiveBaseReason
  ) {
    overriddenFields.push("reason");
  }
  if (
    override?.legalBasis !== undefined &&
    override.legalBasis !== effectiveBaseLegalBasis
  ) {
    overriddenFields.push("legalBasis");
  }
  if (
    override?.radiusOrigin !== undefined &&
    override.radiusOrigin !== base.radiusOrigin
  ) {
    overriddenFields.push("radiusOrigin");
  }

  const extraQueries = (override?.extraOsmQueries ?? []).filter(
    (q) => !base.osmQueries.includes(q),
  );
  if (extraQueries.length > 0) {
    overriddenFields.push("extraOsmQueries");
  }

  const mergedQueries =
    extraQueries.length > 0
      ? [...base.osmQueries, ...extraQueries]
      : base.osmQueries;

  return {
    regionId,
    categoryId,
    enabled: override?.enabled ?? true,
    bufferMeters: override?.bufferMeters ?? base.bufferMeters,
    color: base.color,
    fillOpacity: base.fillOpacity,
    label: override?.label ?? base.label,
    reason: override?.reason ?? effectiveBaseReason,
    legalBasis: override?.legalBasis ?? effectiveBaseLegalBasis,
    ...(base.radiusClassification
      ? { radiusClassification: base.radiusClassification }
      : {}),
    ...((override?.radiusOrigin ?? base.radiusOrigin)
      ? { radiusOrigin: override?.radiusOrigin ?? base.radiusOrigin }
      : {}),
    ...(region.specialRegionalBanNotice
      ? { specialRegionalBanNotice: region.specialRegionalBanNotice }
      : {}),
    osmQueries: mergedQueries,
    extraOsmQueries: extraQueries,
    defaultVisible: base.defaultVisible,
    isOverridden: overriddenFields.length > 0,
    overriddenFields,
  };
}

export function getEffectiveZoneRulesForRegion(
  regionId: RegionId,
  regions: readonly RegionRuleConfig[] = REGIONS,
  categories: readonly ZoneCategoryConfig[] = DEFAULT_ZONE_CATEGORIES,
): readonly EffectiveZoneRule[] {
  return categories.map((category) =>
    getEffectiveZoneRule(regionId, category.id, regions, categories),
  );
}

export function getCategoryBufferSummary(
  categoryId: ZoneCategoryId,
  regions: readonly RegionRuleConfig[] = REGIONS,
  categories: readonly ZoneCategoryConfig[] = DEFAULT_ZONE_CATEGORIES,
): CategoryBufferSummary {
  const valuesByRegion: readonly RegionBufferValueEntry[] = regions.map(
    (region) => {
      const rule = getEffectiveZoneRule(
        region.id,
        categoryId,
        regions,
        categories,
      );
      return {
        regionId: region.id,
        regionName: region.name,
        shortLabel: region.shortLabel,
        enabled: rule.enabled,
        bufferMeters: rule.bufferMeters,
        isOverridden: rule.isOverridden,
      };
    },
  );

  const enabledEntries = valuesByRegion.filter((entry) => entry.enabled);
  const enabledInAny = enabledEntries.length > 0;
  const enabledInAll =
    valuesByRegion.length > 0 &&
    enabledEntries.length === valuesByRegion.length;

  if (!enabledInAny) {
    return {
      categoryId,
      enabledInAny: false,
      enabledInAll: false,
      isUniform: true,
      hasUniformEnabledDistance: true,
      minMeters: 0,
      maxMeters: 0,
      valuesByRegion,
    };
  }

  const distances = enabledEntries.map((entry) => entry.bufferMeters);
  const minMeters = Math.min(...distances);
  const maxMeters = Math.max(...distances);
  const hasUniformEnabledDistance = minMeters === maxMeters;

  return {
    categoryId,
    enabledInAny: true,
    enabledInAll,
    isUniform: enabledInAll && hasUniformEnabledDistance,
    hasUniformEnabledDistance,
    minMeters,
    maxMeters,
    valuesByRegion,
  };
}

export function getMaxBufferMeters(
  regionId?: RegionId,
  regions: readonly RegionRuleConfig[] = REGIONS,
  categories: readonly ZoneCategoryConfig[] = DEFAULT_ZONE_CATEGORIES,
): number {
  const targetRegions = regionId
    ? [getRegionById(regionId, regions)]
    : regions;

  let maxMeters = 0;
  for (const region of targetRegions) {
    for (const category of categories) {
      const rule = getEffectiveZoneRule(
        region.id,
        category.id,
        regions,
        categories,
      );
      if (rule.enabled && rule.bufferMeters > maxMeters) {
        maxMeters = rule.bufferMeters;
      }
    }
  }
  return maxMeters;
}

export function formatBufferDistance(
  bufferMeters: number,
  zeroLabel = "Fläche",
): string {
  return bufferMeters > 0 ? `${bufferMeters} m` : zeroLabel;
}

export function formatTooltipDistance(bufferMeters: number): string {
  return formatBufferDistance(bufferMeters, "Schutzfläche");
}

export function formatRadiusOriginDistance(bufferMeters: number): string {
  return formatBufferDistance(bufferMeters, "Originalfläche (0 m)");
}

export function formatCategorySummaryBadge(
  summary: CategoryBufferSummary,
  zeroLabel = "Fläche",
): string {
  if (!summary.enabledInAny) {
    return "Deaktiviert";
  }

  if (summary.hasUniformEnabledDistance) {
    const baseLabel = formatBufferDistance(summary.minMeters, zeroLabel);
    return summary.enabledInAll ? baseLabel : `${baseLabel} · nur Teilgebiete`;
  }

  const rangeLabel = `${summary.minMeters}–${summary.maxMeters} m`;
  return summary.enabledInAll
    ? `${rangeLabel} · variiert`
    : `${rangeLabel} · nur Teilgebiete`;
}

function joinGermanConjunction(
  items: readonly string[],
  conjunction: "&" | "und" | "oder",
): string {
  if (items.length === 0) {
    return "";
  }
  if (items.length === 1) {
    return items[0]!;
  }
  const head = items.slice(0, -1).join(", ");
  const last = items[items.length - 1]!;
  return `${head} ${conjunction} ${last}`;
}

export function formatRegionList(
  mode: "full" | "short",
  regions: readonly RegionRuleConfig[] = REGIONS,
): string {
  const labels = regions.map((r) =>
    mode === "full" ? r.name : r.shortLabel,
  );
  return joinGermanConjunction(labels, "&");
}

export function formatDistrictList(
  mode: "full" | "short" = "short",
  districts: readonly DistrictConfig[] = DISTRICTS,
): string {
  const labels = districts.map((d) =>
    mode === "full" ? d.name : d.shortLabel,
  );
  return joinGermanConjunction(labels, mode === "short" ? "&" : "und");
}

export function formatStateList(
  mode: "full" | "short" = "short",
  regions: readonly RegionRuleConfig[] = REGIONS,
): string {
  const activeStateIds = new Set(regions.map((r) => r.stateId));
  const activeStates = STATE_CONFIGS.filter((s) => activeStateIds.has(s.id));
  const labels = activeStates.map((s) =>
    mode === "full" ? s.name : s.shortLabel,
  );
  return joinGermanConjunction(labels, mode === "short" ? "&" : "und");
}

const NORTHERN_GERMANY_STATE_SET: ReadonlySet<StateId> = new Set([
  "ni",
  "sh",
  "hh",
  "hb",
]);

export function formatCoverageHeadline(
  regions: readonly RegionRuleConfig[] = REGIONS,
  districts: readonly DistrictConfig[] = DISTRICTS,
): string {
  const activeStateIds = new Set(regions.map((r) => r.stateId));
  if (activeStateIds.size === STATE_IDS.length) {
    return "Deutschland";
  }
  if (
    activeStateIds.size === NORTHERN_GERMANY_STATE_SET.size &&
    Array.from(activeStateIds).every((sid) =>
      NORTHERN_GERMANY_STATE_SET.has(sid),
    )
  ) {
    return `Norddeutschland (${formatStateList("short", regions)})`;
  }
  if (activeStateIds.size > 5) {
    return `Deutschland (${activeStateIds.size} Bundesländer)`;
  }
  if (activeStateIds.size > 1) {
    return formatStateList("short", regions);
  }
  const activeDistrictIds = new Set(regions.map((r) => r.districtId));
  const activeDistricts = districts.filter((d) => activeDistrictIds.has(d.id));
  if (activeDistricts.length <= 6) {
    return formatDistrictList("short", activeDistricts);
  }
  return formatStateList("full", regions);
}

export function formatCoverageSummary(
  regions: readonly RegionRuleConfig[] = REGIONS,
): string {
  const stateCount = new Set(regions.map((r) => r.stateId)).size;
  const districtCount = new Set(regions.map((r) => r.districtId)).size;
  const regionCount = regions.length;
  const regionNoun = regionCount === 1 ? "Gebiet" : "Gebiete";

  if (stateCount > 1) {
    return `${stateCount} Bundesländer · ${regionCount} ${regionNoun}`;
  }
  const districtNoun = districtCount === 1 ? "Landkreis" : "Landkreise";
  return `${districtCount} ${districtNoun} · ${regionCount} ${regionNoun}`;
}

export function buildPrivateProjectDisclaimerText(
  regions: readonly RegionRuleConfig[] = REGIONS,
  districts: readonly DistrictConfig[] = DISTRICTS,
): string {
  const activeStateIds = new Set(regions.map((r) => r.stateId));
  if (activeStateIds.size === STATE_IDS.length) {
    return `Diese Karte ist ein privates, nicht-kommerzielles Informationsprojekt für alle ${regions.length} Städte, Gemeinden, Ämter, Samtgemeinden, Verbandsgemeinden, Verwaltungsgemeinschaften, Bezirke und gemeindefreien Gebiete in allen 16 deutschen Bundesländern samt ihrer Landkreise, Kreise und kreisfreien Städte. Es besteht keinerlei Verbindung, Beauftragung oder Freigabe durch den Bund, die Bundesländer, Landkreise, Kreise, Kommunen oder deren Behörden. Rechtsverbindliche Auskünfte erteilen ausschließlich die jeweiligen amtlichen Bekanntmachungen sowie die zuständigen Ordnungsämter.`;
  }
  if (activeStateIds.size > 1) {
    const stateNames = formatStateList("full", regions);
    return `Diese Karte ist ein privates, nicht-kommerzielles Informationsprojekt für alle ${regions.length} Gebiete in ${stateNames} samt ihrer Landkreise, Kreise, Region Hannover, kreisfreien Städte, Städte, Ämter, Samtgemeinden, Verbandsgemeinden, Gemeinden, Bezirke und gemeindefreien Gebiete. Es besteht keinerlei Verbindung, Beauftragung oder Freigabe durch die genannten Bundesländer, Landkreise, Kreise, Kommunen oder deren Behörden. Rechtsverbindliche Auskünfte erteilen ausschließlich die jeweiligen amtlichen Bekanntmachungen sowie die zuständigen Ordnungsämter.`;
  }

  const activeDistrictIds = new Set(regions.map((r) => r.districtId));
  const activeDistricts = districts.filter((d) => activeDistrictIds.has(d.id));
  const districtNames = formatDistrictList("full", activeDistricts);

  return `Diese Karte ist ein privates, nicht-kommerzielles Informationsprojekt für alle ${regions.length} Städte, Gemeinden, Samtgemeinden und gemeindefreien Gebiete in ${districtNames}. Es besteht keinerlei Verbindung, Beauftragung oder Freigabe durch die dargestellten Kommunen, deren Mitgliedsgemeinden oder die Landkreise. Rechtsverbindliche Auskünfte erteilen ausschließlich die jeweiligen amtlichen Bekanntmachungen sowie die zuständigen Ordnungsämter.`;
}

export const RADIUS_CLASSIFICATION_LABELS: Readonly<
  Record<RadiusClassification, string>
> = {
  municipal_notice: "Bekanntmachung / 200-m-Orientierung",
  guideline_proximity: "Richtwert „unmittelbare Nähe“",
  precautionary_buffer: "Vorsorglicher Sicherheitsabstand",
  original_area: "Originalfläche ohne Zusatzpuffer",
} as const;

export interface GeneralRuleItem {
  readonly title: string;
  readonly description: string;
}

export interface RadiusMethodologyItem {
  readonly title: string;
  readonly description: string;
}

export const GERMAN_UI_COPY = {
  siteTitle: "Feuerwerksverbotszonen",
  get siteSubtitle(): string {
    return formatCoverageSummary();
  },
  get metaDescription(): string {
    return `Private, interaktive Orientierungskarte der Feuerwerksverbotszonen (Kategorie F2) für ${formatCoverageHeadline()} auf Basis von OpenStreetMap.`;
  },
  privateProjectShortNote:
    "Privates Projekt – keine offizielle Behördenkarte",
  legendTitle: "Legende",
  legendShowAll: "Alle einblenden",
  legendHideAll: "Alle ausblenden",
  legendExpandAria: "Legende ein- oder ausklappen",
  infoButtonLabel: "Hinweise & Regeln",
  get resetViewLabel(): string {
    return `Gesamtansicht zurücksetzen (${formatCoverageSummary()})`;
  },
  resetViewButtonText: "Gesamtansicht",
  regionJumpAllLabel: "Alle Bereiche",
  regionJumpDistrictPrefix: "Gesamter Bereich:",
  regionJumpStatePrefix: "Bundesland:",
  regionJumpAriaLabel:
    "Nach Kommune, Ortsteil, Landkreis oder Adresse suchen",
  regionSearchPlaceholder: "Kommune, Ortsteil oder Adresse suchen …",
  regionFilterPlaceholder: "Kommune oder Ortsteil filtern …",
  regionSearchNoResults: "Keine passenden Gebiete gefunden.",
  regionSearchMoreHint: "Weitere Treffer – Suche eingrenzen",
  regionSearchClearLabel: "Suche leeren",
  addressSearchSectionHeading: "Adresssuche (Photon / OpenStreetMap)",
  addressSearchLoadingLabel: "Suche Adresse …",
  addressSearchPrivacyNote:
    "Adresssuche über Photon (OpenStreetMap) – Anfragen erst beim Tippen.",
  addressSearchErrorHint:
    "Adresssuche aktuell nicht erreichbar – Kommunensuche funktioniert weiterhin lokal.",
  loadingLabel: "Kartendaten werden geladen…",
  zoomInHintText: "Zoomen, um Schutzzonen anzuzeigen",
  zoomInHintButtonAria: (minZoom: number): string =>
    `Auf Zoomstufe ${minZoom} heranzoomen, um Schutzzonen anzuzeigen`,
  hoverZoomInHint: "Für Verbotszonen näher heranzoomen",
  locateButtonLabel: "Meinen Standort bestimmen und heranzoomen",
  locateButtonTitle: "Mein Standort",
  locateLocatingLabel: "Standort wird ermittelt …",
  locateUnsupportedNotice:
    "Standortbestimmung ist in diesem Browser oder ohne sichere HTTPS-Verbindung nicht verfügbar.",
  get locateOutsideBoundsNotice(): string {
    return `Dein Standort liegt außerhalb des abgedeckten Gebiets (${formatCoverageHeadline()}).`;
  },
  locateErrorPermissionDenied:
    "Standortzugriff wurde verweigert. Bitte erlaube den Zugriff in den Browser-Einstellungen.",
  locateErrorPositionUnavailable:
    "Dein Standort konnte aktuell nicht ermittelt werden.",
  locateErrorTimeout:
    "Die Standortabfrage hat zu lange gedauert. Bitte versuche es erneut.",
  locateErrorGeneric: "Die Standortabfrage ist fehlgeschlagen.",
  dismissNoticeLabel: "Hinweis schließen",
  errorLabel: "Kartendaten konnten nicht geladen werden.",
  tooltipHeaderSingle: "Feuerwerksverbot (Kat. F2)",
  tooltipHeaderMultiple: "Mehrere Verbotsgründe aktiv",
  regionOverrideBadge: "Bereichsregel",
  categoryDisabledBadge: "Deaktiviert",
  bottomSheetCloseLabel: "Schließen",
  modalTitle: "Hinweise & Regeln zum Feuerwerk",
  modalTabGeneral: "Allgemein & Regeln",
  modalTabRadii: "Herkunft der Radien",
  modalTabListAriaLabel: "Abschnitte im Hinweisdialog",
  privateProjectHeading: "Privates Projekt – kein offizielles Angebot",
  get privateProjectText(): string {
    return buildPrivateProjectDisclaimerText();
  },
  modalGeolocationPrivacyHeading: "Datenschutz bei „Mein Standort“",
  modalGeolocationPrivacyText:
    "Die Standortbestimmung läuft ausschließlich lokal in deinem Browser. Deine Koordinaten werden weder an einen Server übertragen noch gespeichert.",
  regionalNoticesHeading: "Örtliche Zuständigkeiten & Bekanntmachungen",
  regionalNoticesScopeNote:
    "Übersicht hinterlegter kommunaler Bekanntmachungen sowie durchsuchbare Liste aller Städte, Gemeinden, Ämter, Samtgemeinden, Bezirke und gemeindefreien Gebiete im abgedeckten Gebiet.",
  regionalBaselineNote:
    "Aktuell werden die allgemeinen Orientierungswerte dieser Karte dargestellt. Bitte beachten Sie vor Ort die amtlichen Bekanntmachungen der Kommune.",
  regionalNoticeLinkLabel: "Amtliche Bekanntmachung öffnen",
  modalRulesHeading: "Allgemeine Vorschriften (Kategorie F2)",
  modalDataHeading: "Datenstand & Quelle",
  modalDataUpdatedPrefix: "Letzte Aktualisierung der OSM-Geodaten:",
  modalDataFallbackDate: "Unbekannt",
  modalDisclaimerHeading: "Wichtiger Hinweis zur Vollständigkeit",
  modalDisclaimerText:
    "Unverbindliche Orientierungskarte auf Basis von OpenStreetMap – kein Anspruch auf Vollständigkeit, insbesondere bei privaten Reetdächern, Fachwerkhäusern oder Gastanks.",
  modalPrecautionaryNote:
    "Als „Richtwert / vorsorglicher Sicherheitsabstand“ ausgewiesene Bereiche (etwa rund um Chemie- und gefahrstoffsensible Industrieanlagen) stellen vorsorgliche Orientierungsabstände nach § 23 Abs. 1 1. SprengV dar und keine behördlich vermessenen Sonderverbotszonen.",
  feedbackHeading: "Fehlende oder falsche Fläche aufgefallen?",
  get feedbackDescription(): string {
    return `Fehlende Reetdächer, Gastanks, Ställe oder veraltete Einträge in ${formatCoverageHeadline()} können über GitHub gemeldet werden (kostenloses GitHub-Konto erforderlich). Bitte veröffentlichen Sie dabei keine personenbezogenen Daten wie Namen oder Telefonnummern von Eigentümern oder Anwohnern.`;
  },
  feedbackCompactText:
    "Fehlende oder fehlerhafte Zone entdeckt? Jetzt auf GitHub melden",
  feedbackButtonLabel: "Fläche auf GitHub melden",
  radiiIntroHeading: "Wie kommen die dargestellten Abstände zustande?",
  get radiiIntroLead(): string {
    return `Die auf dieser Karte gezeigten Radien und Flächen für alle Gebiete in ${formatCoverageHeadline()} setzen sich aus vier Kategorietypen zusammen:`;
  },
  radiiRegionFilterLabel: "Regelwerk anzeigen für:",
  radiiRegionFilterAll: "Alle Bereiche",
  radiiMethodologyItems: [
    {
      title: "1. Explizite Abstandsangaben (200 m)",
      description:
        "Schutzabstände auf Grundlage von § 23 Abs. 1 1. SprengV und kommunalen Bekanntmachungen (z. B. rund um Reetdach- und Fachwerkhäuser sowie Tankstellen, Gas-/Öltanks und Biogasanlagen). Abweichende örtliche Vorgaben einzelner Samtgemeinden können bereichsweise hinterlegt werden.",
    },
    {
      title: "2. Konfigurierbare Richtwerte für „unmittelbare Nähe“",
      description:
        "Da § 23 Abs. 1 1. SprengV für viele geschützte Einrichtungen (z. B. Kirchen, Krankenhäuser, Kinder- und Altersheime, landwirtschaftliche Scheunen/Ställe oder Gründächer) keine feste Meterzahl nennt, nutzt diese Karte nachvollziehbare, zentral konfigurierbare Orientierungsradien.",
    },
    {
      title: "3. Vorsorglicher Sicherheitsabstand (z. B. Chemie-/Industrieanlagen)",
      description:
        "Vorsorglicher Orientierungspuffer rund um besonders brand- und gefahrstoffsensible Produktions- und Lagerstandorte. Dies stellt keine behördlich vermessene Verbotszone und keine Aussage über eine bestimmte Einstufung nach Störfall-Verordnung (Seveso) dar.",
    },
    {
      title: "4. Originalfläche ohne zusätzlichen Puffer (0 m)",
      description:
        "Naturschutzgebiete, geschützte Uferbereiche und Waldflächen werden direkt anhand ihrer kartierten Flächengrenzen ohne zusätzlichen Außenpuffer dargestellt.",
    },
  ] satisfies readonly RadiusMethodologyItem[],
  radiiCategoriesHeading: "Übersicht aller Kategorien & Radien",
  radiiProvenanceHeading: "Datenherkunft & Grenzen der Darstellung",
  radiiProvenanceText:
    "Alle Geometrien werden zur Bauzeit automatisiert aus OpenStreetMap-Daten (Geofabrik-Extrakten) verarbeitet, je Kommune bzw. Samtgemeinde gemäß dem dort geltenden Regelwerk gepuffert, zusammengeführt und zugeschnitten sowie bei Bedarf durch manuell gepflegte statische GeoJSON-Dateien ergänzt. Da OpenStreetMap ein Gemeinschaftsprojekt ist, können insbesondere private Flüssiggastanks, neu eingedeckte Reetdächer oder bauliche Änderungen fehlen oder veraltet sein.",
  modalCloseButton: "Verstanden",
  generalRules: [
    {
      title: "Zeitraum",
      description:
        "Das Abbrennen pyrotechnischer Gegenstände der Kategorie F2 ist bundesweit ausschließlich am 31. Dezember und am 1. Januar gestattet.",
    },
    {
      title: "Mindestalter",
      description:
        "Feuerwerkskörper der Kategorie F2 dürfen nur von Personen ab vollendetem 18. Lebensjahr verwendet werden.",
    },
    {
      title: "Zulassung & Sicherheit",
      description:
        "Es dürfen nur geprüfte Feuerwerkskörper mit gültiger CE-Kennzeichnung, Registriernummer und deutscher Gebrauchsanleitung gezündet werden.",
    },
    {
      title: "Entsorgungspflicht",
      description:
        "Abgebrannte Feuerwerksreste müssen nach dem Auskühlen vollständig eingesammelt und ordnungsgemäß über den Restmüll entsorgt werden.",
    },
    {
      title: "Bußgeld & örtliche Regelungen",
      description:
        "Verstöße gegen die Abbrennverbote nach § 23 Abs. 1 1. SprengV stellen eine Ordnungswidrigkeit dar; die konkrete Bußgeldpraxis und etwaige weitergehende Allgemeinverfügungen richten sich nach der jeweils zuständigen Kommune bzw. Behörde.",
    },
  ] satisfies readonly GeneralRuleItem[],
} as const;
