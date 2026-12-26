/**
 * Curated per-region legal notices, special ban notices, and category rule
 * overrides for Baden-Württemberg.
 *
 * All Landkreise, Stadtkreise, Städte, Gemeinden, and Gemeindeverwaltungsverbände
 * inherit neutral federal baseline notices (`usesBaselineRules: true`) until
 * manually reviewed.
 */

import type { RegionId } from "../catalog/ni-initial.catalog";
import type { RegionOverrideEntry } from "./ni.overrides";

export const BW_REGION_OVERRIDES: Partial<
  Record<RegionId, RegionOverrideEntry>
> = {} as const;
