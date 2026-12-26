/**
 * Curated per-region legal notices, special ban notices, and category rule
 * overrides for Sachsen-Anhalt.
 *
 * All Landkreise, kreisfreie Städte, Verbandsgemeinden, Städte, and
 * Einheitsgemeinden inherit neutral federal baseline notices
 * (`usesBaselineRules: true`) until manually reviewed.
 */

import type { RegionId } from "../catalog/ni-initial.catalog";
import type { RegionOverrideEntry } from "./ni.overrides";

export const ST_REGION_OVERRIDES: Partial<
  Record<RegionId, RegionOverrideEntry>
> = {} as const;
