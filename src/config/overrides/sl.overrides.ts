/**
 * Curated per-region legal notices, special ban notices, and category rule
 * overrides for Saarland.
 *
 * All Landkreise, Regionalverband Saarbrücken, Städte, and Gemeinden inherit
 * neutral federal baseline notices (`usesBaselineRules: true`) until manually
 * reviewed.
 */

import type { RegionId } from "../catalog/ni-initial.catalog";
import type { RegionOverrideEntry } from "./ni.overrides";

export const SL_REGION_OVERRIDES: Partial<
  Record<RegionId, RegionOverrideEntry>
> = {} as const;
