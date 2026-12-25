import type {
  Feature,
  FeatureCollection,
  GeoJsonProperties,
  MultiPolygon,
  Polygon,
} from "geojson";
import type {
  DistrictId,
  DistrictKind,
  RadiusClassification,
  RegionId,
  RegionKind,
  StateId,
  ZoneCategoryConfig,
  ZoneCategoryId,
} from "@/config/rules.config";

export type {
  DistrictId,
  DistrictKind,
  RadiusClassification,
  RegionId,
  RegionKind,
  StateId,
  ZoneCategoryConfig,
  ZoneCategoryId,
};

export type BBoxTuple = readonly [number, number, number, number];

export type ZoneFeatureProperties = {
  readonly regionId: RegionId;
  readonly categoryId: ZoneCategoryId;
};

export type RegionFeatureProperties = {
  readonly regionId: RegionId;
  readonly districtId: DistrictId;
  readonly kind: RegionKind;
  readonly name: string;
  readonly shortLabel: string;
  readonly district: string;
  readonly bbox?: BBoxTuple;
};

export type BoundaryGeometry = Polygon | MultiPolygon;
export type BoundaryFeature = Feature<BoundaryGeometry, GeoJsonProperties>;
export type BoundaryFeatureCollection = FeatureCollection<
  BoundaryGeometry,
  GeoJsonProperties
>;
export type RegionFeature = Feature<BoundaryGeometry, RegionFeatureProperties>;
export type RegionFeatureCollection = FeatureCollection<
  BoundaryGeometry,
  RegionFeatureProperties
>;
export type ZoneFeature = Feature<BoundaryGeometry, ZoneFeatureProperties>;
export type ZoneFeatureCollection = FeatureCollection<
  BoundaryGeometry,
  ZoneFeatureProperties
>;

export interface CategoryMetaStats {
  readonly featureCount: number;
  readonly rawOsmCount: number;
  readonly manualCount: number;
  readonly bufferMeters: number;
}

export interface RegionCategoryRuleMeta {
  readonly enabled: boolean;
  readonly bufferMeters: number;
  readonly isOverridden: boolean;
  readonly rawInputCount: number;
  readonly featureCount: number;
}

export interface DistrictMetaEntry {
  readonly id: DistrictId;
  readonly name: string;
  readonly shortLabel: string;
  readonly regionCount: number;
  readonly featureCount: number;
  readonly fileSizeBytes: number;
}

export interface RegionMetaEntry {
  readonly id: RegionId;
  readonly districtId: DistrictId;
  readonly kind: RegionKind;
  readonly district: string;
  readonly name: string;
  readonly shortLabel: string;
  readonly osmRelationId: string | null;
  readonly bbox: BBoxTuple;
  readonly memberMunicipalities: readonly string[];
  readonly zonesFile: string;
  readonly fileSizeBytes: number;
  readonly featureCount: number;
  readonly effectiveRules: Readonly<
    Record<ZoneCategoryId, RegionCategoryRuleMeta>
  >;
}

export interface GeodataTotalsMeta {
  readonly districtCount: number;
  readonly regionCount: number;
  readonly totalZoneFeatures: number;
  readonly totalRawOsmCount: number;
  readonly totalManualCount: number;
  readonly totalZonesBytes: number;
}

export interface ManualZoneFileMeta {
  readonly path: string;
  readonly featureCount: number;
}

export interface ManualZonesMetaSummary {
  readonly fileCount: number;
  readonly featureCount: number;
  readonly outOfBoundsCount: number;
  readonly files: readonly ManualZoneFileMeta[];
}

export interface GeodataExtractMeta {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly osmTimestamp: string | null;
  readonly fileSizeBytes: number;
}

export interface GeodataArtifactsMeta {
  readonly zonesPmTilesBytes: number;
  readonly adminPmTilesBytes: number;
  readonly regionsIndexBytes: number;
  readonly metaBytes: number;
}

export interface RegionsIndexStateEntry {
  readonly id: StateId;
  readonly name: string;
  readonly shortLabel: string;
  readonly districtCount: number;
  readonly regionCount: number;
  readonly bbox: BBoxTuple;
}

export interface RegionsIndexDistrictEntry {
  readonly id: DistrictId;
  readonly stateId: StateId;
  readonly districtKind: DistrictKind;
  readonly name: string;
  readonly shortLabel: string;
  readonly regionCount: number;
  readonly bbox: BBoxTuple;
}

export interface RegionsIndexEntry {
  readonly id: RegionId;
  readonly stateId: StateId;
  readonly districtId: DistrictId;
  readonly kind: RegionKind;
  readonly name: string;
  readonly shortLabel: string;
  readonly bbox: BBoxTuple;
  readonly memberMunicipalityNames?: readonly string[];
  readonly hasOverrides: boolean;
  readonly usesBaselineRules: boolean;
}

export interface RegionsIndex {
  readonly updatedAt: string;
  readonly coverageSummary: string;
  readonly bounds: BBoxTuple;
  readonly states: readonly RegionsIndexStateEntry[];
  readonly districts: readonly RegionsIndexDistrictEntry[];
  readonly regions: readonly RegionsIndexEntry[];
}

export interface GeodataMeta {
  readonly updatedAt: string;
  readonly dataSource: "geofabrik-osmium" | "geofabrik-osmium-pmtiles";
  readonly sourceAttribution: string;
  readonly coverageSummary: string;
  /** End-to-end geodata build runtime in seconds. */
  readonly buildDurationSec?: number;
  readonly artifacts?: GeodataArtifactsMeta;
  readonly extracts: readonly GeodataExtractMeta[];
  readonly districts: readonly DistrictMetaEntry[];
  readonly regions: readonly RegionMetaEntry[];
  readonly totals: GeodataTotalsMeta;
  readonly manualZones: ManualZonesMetaSummary;
  readonly categories: Readonly<Record<ZoneCategoryId, CategoryMetaStats>>;
}
