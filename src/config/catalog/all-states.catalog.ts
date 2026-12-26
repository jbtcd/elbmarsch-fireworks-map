/**
 * Unified 16-state German administrative catalog loader backed by the
 * deterministic OSM discovery catalogs generated in `src/config/catalog/*.generated.json`.
 *
 * Unpopulated state stubs (`regions: []`) contribute 0 regions until populated via
 * `bun run discover:regions` or the `.github/workflows/discover-regions.yml` CI workflow,
 * allowing incremental rollout without breaking static builds or existing states.
 */

import type { StateId } from "../states.config";
import bbGenerated from "./bb.generated.json";
import beGenerated from "./be.generated.json";
import bwGenerated from "./bw.generated.json";
import byGenerated from "./by.generated.json";
import hbGenerated from "./hb.generated.json";
import heGenerated from "./he.generated.json";
import hhGenerated from "./hh.generated.json";
import mvGenerated from "./mv.generated.json";
import {
  type DistrictConfig,
  type DistrictKind,
  NI_INITIAL_DISTRICTS,
  NI_INITIAL_REGION_CATALOG,
  type OsmAdminLevel,
  type RegionCatalogEntry,
  type RegionKind,
} from "./ni-initial.catalog";
import niGenerated from "./ni.generated.json";
import nwGenerated from "./nw.generated.json";
import rpGenerated from "./rp.generated.json";
import shGenerated from "./sh.generated.json";
import slGenerated from "./sl.generated.json";
import snGenerated from "./sn.generated.json";
import stGenerated from "./st.generated.json";
import thGenerated from "./th.generated.json";

interface RawGeneratedRegionEntry {
  readonly id: string;
  readonly stateId: string;
  readonly districtId: string;
  readonly districtKind: string;
  readonly districtName: string;
  readonly districtShortLabel: string;
  readonly kind: string;
  readonly name: string;
  readonly shortLabel: string;
  readonly osmRelationId: number;
  readonly osmAdminLevel: string;
  readonly ars?: string;
  readonly memberMunicipalityNames?: readonly string[];
}

interface RawGeneratedStateCatalog {
  readonly stateId: string;
  readonly stateName: string;
  readonly arsPrefix: string;
  readonly districtCount: number;
  readonly regionCount: number;
  readonly regions: readonly RawGeneratedRegionEntry[];
}

const GENERATED_CATALOGS: readonly RawGeneratedStateCatalog[] = [
  niGenerated,
  shGenerated,
  hhGenerated,
  hbGenerated,
  nwGenerated,
  heGenerated,
  rpGenerated,
  bwGenerated,
  byGenerated,
  slGenerated,
  beGenerated,
  bbGenerated,
  mvGenerated,
  snGenerated,
  stGenerated,
  thGenerated,
] as const;

const LEGACY_DISTRICT_BY_ID = new Map(
  NI_INITIAL_DISTRICTS.map((d) => [d.id, d]),
);
const LEGACY_REGION_BY_ID = new Map(
  NI_INITIAL_REGION_CATALOG.map((r) => [r.id, r]),
);

const CITY_STATE_RELATION_IDS: Readonly<Partial<Record<StateId, number>>> = {
  hh: 62782,
  be: 62422,
} as const;

function buildAllDistrictsAndRegions(): {
  readonly districts: readonly DistrictConfig[];
  readonly regions: readonly RegionCatalogEntry[];
} {
  const districtsById = new Map<string, DistrictConfig>();
  const regions: RegionCatalogEntry[] = [];

  for (const catalog of GENERATED_CATALOGS) {
    for (const raw of catalog.regions) {
      const stateId = raw.stateId as StateId;
      const districtKind = raw.districtKind as DistrictKind;
      const kind = raw.kind as RegionKind;
      const osmAdminLevel = raw.osmAdminLevel as OsmAdminLevel;

      if (!districtsById.has(raw.districtId)) {
        const legacyDist = LEGACY_DISTRICT_BY_ID.get(raw.districtId);
        const ars5 =
          raw.ars && raw.ars.length >= 5 ? raw.ars.slice(0, 5) : undefined;
        const cityStateRelId =
          districtKind === "stadtstaat"
            ? CITY_STATE_RELATION_IDS[stateId]
            : undefined;
        const distRelId =
          legacyDist?.osmRelationId ??
          cityStateRelId ??
          (osmAdminLevel === "6" ? raw.osmRelationId : undefined);

        districtsById.set(raw.districtId, {
          id: raw.districtId,
          stateId,
          districtKind,
          name: legacyDist?.name ?? raw.districtName,
          shortLabel: legacyDist?.shortLabel ?? raw.districtShortLabel,
          osmName: legacyDist?.osmName ?? raw.districtName,
          ...(distRelId !== undefined ? { osmRelationId: distRelId } : {}),
          ...(ars5 !== undefined ? { arsPrefix: ars5 } : {}),
        });
      }

      const legacyRegion = LEGACY_REGION_BY_ID.get(raw.id);
      regions.push({
        id: raw.id,
        stateId,
        districtId: raw.districtId,
        kind,
        district: raw.districtName,
        name: raw.name,
        shortLabel: raw.shortLabel,
        osmName: legacyRegion?.osmName ?? raw.shortLabel,
        osmRelationId: raw.osmRelationId,
        osmAdminLevel,
        ...(raw.ars ? { ars: raw.ars } : {}),
        ...(legacyRegion?.searchBbox
          ? { searchBbox: legacyRegion.searchBbox }
          : {}),
        fallbackMunicipalities:
          raw.memberMunicipalityNames ??
          legacyRegion?.fallbackMunicipalities ??
          [],
      });
    }
  }

  return {
    districts: Array.from(districtsById.values()),
    regions,
  };
}

const built = buildAllDistrictsAndRegions();

export const ALL_STATE_DISTRICTS: readonly DistrictConfig[] = built.districts;
export const ALL_STATE_REGION_CATALOG: readonly RegionCatalogEntry[] =
  built.regions;
