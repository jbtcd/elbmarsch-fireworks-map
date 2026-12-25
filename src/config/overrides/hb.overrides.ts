/**
 * Curated per-region legal notices, special ban notices, and category rule
 * overrides for Freie Hansestadt Bremen (Stadt Bremen & Stadt Bremerhaven).
 *
 * Both cities inherit neutral Bremen-specific baseline notices
 * (`usesBaselineRules: true`) with zero fabricated ordinances or fines.
 */

import type { RegionId } from "../catalog/ni-initial.catalog";
import type { RegionOverrideEntry } from "./ni.overrides";

export const HB_REGION_OVERRIDES: Partial<
  Record<RegionId, RegionOverrideEntry>
> = {
  bremen: {
    legalNotice: {
      authorityName: "Ordnungsamt der Stadt Bremen (Freie Hansestadt Bremen)",
      usesBaselineRules: true,
    },
  },
  bremerhaven: {
    legalNotice: {
      authorityName:
        "Ordnungsamt der Stadt Bremerhaven (Freie Hansestadt Bremen)",
      usesBaselineRules: true,
    },
  },
} as const;
