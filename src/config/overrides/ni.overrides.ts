/**
 * Curated per-region legal notices, special ban notices, and category rule
 * overrides for Lower Saxony (Niedersachsen).
 *
 * Regions omitted from this map automatically inherit neutral baseline notices
 * and `DEFAULT_ZONE_CATEGORIES` rules.
 */

import type { RegionId } from "../catalog/ni-initial.catalog";
import type { ZoneCategoryId, ZoneRuleOverride } from "../categories.config";

export interface RegionLegalNotice {
  readonly authorityName: string;
  readonly noticeTitle?: string;
  readonly noticeUrl?: string;
  readonly fineInfo?: string;
  /** True when the region currently inherits general baseline values rather than a verified local ordinance. */
  readonly usesBaselineRules: boolean;
}

export interface RegionOverrideEntry {
  readonly legalNotice?: RegionLegalNotice;
  /** Optional banner/callout for island- or municipality-wide fireworks bans. */
  readonly specialRegionalBanNotice?: string;
  /**
   * Optional per-category overrides for this region.
   * Any omitted category or field inherits automatically from DEFAULT_ZONE_CATEGORIES
   * (and any state-level `stateLegalDefaults`).
   */
  readonly zoneOverrides?: Partial<Record<ZoneCategoryId, ZoneRuleOverride>>;
}

/*
 * Example per-region rule override (add `zoneOverrides` inside any entry below,
 * then run `bun run build:data` to regenerate geometries):
 *
 *   bardowick: {
 *     zoneOverrides: {
 *       thatch: {
 *         bufferMeters: 250,
 *         legalBasis: "§ 23 Abs. 1 1. SprengV / Allgemeinverfügung Musterkommune",
 *       },
 *       green_roof: {
 *         enabled: false, // Disables category completely inside this region
 *       },
 *     },
 *   },
 */
export const NI_REGION_OVERRIDES: Partial<
  Record<RegionId, RegionOverrideEntry>
> = {
  elbmarsch: {
    legalNotice: {
      authorityName: "Samtgemeinde Elbmarsch (Ordnungsamt)",
      noticeTitle: "Bekanntmachung zum Abbrennen von Feuerwerkskörpern",
      fineInfo:
        "Laut kommunaler Bekanntmachung können Verstöße gegen Abbrennverbote mit einem Bußgeld von bis zu 1.000 € geahndet werden.",
      usesBaselineRules: false,
    },
  },
  bardowick: {
    legalNotice: {
      authorityName: "Samtgemeinde Bardowick (Ordnungsamt)",
      usesBaselineRules: true,
    },
  },
  scharnebeck: {
    legalNotice: {
      authorityName: "Samtgemeinde Scharnebeck (Ordnungsamt)",
      usesBaselineRules: true,
    },
  },
} as const;
