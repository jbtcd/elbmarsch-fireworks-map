/**
 * Curated per-region legal notices, special ban notices, and category rule
 * overrides for Schleswig-Holstein.
 *
 * All Kreise, kreisfreie Städte, Ämter, and amtsfreie Gemeinden currently
 * inherit neutral baseline notices (`usesBaselineRules: true`). Add verified
 * island-wide or municipal ordinances here only after manual legal review.
 */

import type { RegionId } from "../catalog/ni-initial.catalog";
import type { RegionOverrideEntry } from "./ni.overrides";

export const SH_REGION_OVERRIDES: Partial<
  Record<RegionId, RegionOverrideEntry>
> = {} as const;
