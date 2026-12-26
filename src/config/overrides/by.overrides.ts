/**
 * Curated per-region legal notices, special ban notices, and category rule
 * overrides for Freistaat Bayern.
 *
 * All Landkreise, kreisfreie Städte, Verwaltungsgemeinschaften, Städte,
 * Gemeinden, and gemeindefreie Gebiete inherit neutral federal baseline notices
 * (`usesBaselineRules: true`) until manually reviewed.
 */

import type { RegionId } from "../catalog/ni-initial.catalog";
import type { RegionOverrideEntry } from "./ni.overrides";

export const BY_REGION_OVERRIDES: Partial<
  Record<RegionId, RegionOverrideEntry>
> = {} as const;
