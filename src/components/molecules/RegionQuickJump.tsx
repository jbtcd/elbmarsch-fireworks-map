"use client";

import type { JSX } from "react";
import {
  type AddressSearchHit,
  RegionCombobox,
} from "@/components/molecules/RegionCombobox";
import type { RegionFocusTarget } from "@/lib/geo-queries";
import type { RegionsIndex } from "@/types/zones";

export type { AddressSearchHit, RegionFocusTarget };

export interface RegionQuickJumpProps {
  readonly regionsIndex: RegionsIndex | null;
  readonly activeTarget: RegionFocusTarget;
  readonly onSelectTarget: (target: RegionFocusTarget) => void;
  readonly onSelectAddress: (hit: AddressSearchHit) => void;
}

export function RegionQuickJump({
  regionsIndex,
  activeTarget,
  onSelectTarget,
  onSelectAddress,
}: RegionQuickJumpProps): JSX.Element {
  return (
    <RegionCombobox
      regionsIndex={regionsIndex}
      value={activeTarget}
      onSelectTarget={onSelectTarget}
      onSelectAddress={onSelectAddress}
      includeStates
      includeDistricts
      enableAddressSearch
      maxResults={45}
      className="max-w-[calc(100vw-1.5rem)] sm:max-w-sm"
    />
  );
}
