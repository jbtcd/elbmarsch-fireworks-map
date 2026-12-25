/**
 * Curated per-region legal notices, special ban notices, and category rule
 * overrides for Freie und Hansestadt Hamburg (7 Bezirke).
 *
 * All Bezirke currently inherit neutral baseline notices (`Bezirksamt <Name>`,
 * `usesBaselineRules: true`) until annual inner-city decrees are manually verified.
 */

import type { RegionId } from "../catalog/ni-initial.catalog";
import type { RegionOverrideEntry } from "./ni.overrides";

export const HH_REGION_OVERRIDES: Partial<
  Record<RegionId, RegionOverrideEntry>
> = {} as const;
