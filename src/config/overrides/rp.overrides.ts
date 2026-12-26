/**
 * Curated per-region legal notices, special ban notices, and category rule
 * overrides for Rheinland-Pfalz.
 *
 * All Landkreise, kreisfreie Städte, Verbandsgemeinden, and verbandsfreie
 * Städte/Gemeinden inherit neutral federal baseline notices
 * (`usesBaselineRules: true`) until manually reviewed.
 */

import type { RegionId } from "../catalog/ni-initial.catalog";
import type { RegionOverrideEntry } from "./ni.overrides";

export const RP_REGION_OVERRIDES: Partial<
  Record<RegionId, RegionOverrideEntry>
> = {} as const;
