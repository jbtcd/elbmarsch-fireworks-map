/**
 * Curated per-region legal notices, special ban notices, and category rule
 * overrides for Berlin (12 Bezirke).
 *
 * All Bezirke inherit neutral baseline notices (`Bezirksamt <Name>`,
 * `usesBaselineRules: true`) until annual local fireworks prohibition decrees
 * are manually reviewed.
 */

import type { RegionId } from "../catalog/ni-initial.catalog";
import type { RegionOverrideEntry } from "./ni.overrides";

export const BE_REGION_OVERRIDES: Partial<
  Record<RegionId, RegionOverrideEntry>
> = {} as const;
