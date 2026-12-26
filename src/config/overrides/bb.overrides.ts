/**
 * Curated per-region legal notices, special ban notices, and category rule
 * overrides for Brandenburg.
 *
 * All Landkreise, kreisfreie Städte, Ämter, and amtsfreie Städte/Gemeinden
 * inherit neutral federal baseline notices (`usesBaselineRules: true`) until
 * manually reviewed.
 */

import type { RegionId } from "../catalog/ni-initial.catalog";
import type { RegionOverrideEntry } from "./ni.overrides";

export const BB_REGION_OVERRIDES: Partial<
  Record<RegionId, RegionOverrideEntry>
> = {} as const;
