import type {
  Feature,
  FeatureCollection,
  GeoJsonProperties,
  MultiPolygon,
  Polygon,
} from "geojson";
import type { RegionId } from "@/config/regions.config";

export const ZONE_CATEGORY_IDS = [
  "thatch",
  "fuel_biogas",
  "chemical_industrial",
  "sensitive_facilities",
  "church",
  "agriculture",
  "green_roof",
  "nature_reserve",
] as const;

export type ZoneCategoryId = (typeof ZONE_CATEGORY_IDS)[number];

export type RadiusClassification =
  | "municipal_notice"
  | "guideline_proximity"
  | "precautionary_buffer"
  | "original_area";

export interface ZoneCategoryConfig {
  readonly id: ZoneCategoryId;
  readonly label: string;
  readonly bufferMeters: number;
  readonly color: string;
  readonly fillOpacity: number;
  readonly reason: string;
  readonly legalBasis: string;
  readonly osmQueries: readonly string[];
  readonly defaultVisible: boolean;
  readonly radiusClassification?: RadiusClassification;
  readonly radiusOrigin?: string;
}

export type ZoneFeatureProperties = {
  readonly categoryId: ZoneCategoryId;
};

export type RegionFeatureProperties = {
  readonly regionId: RegionId;
  readonly name: string;
  readonly district: string;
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

export interface RegionMetaEntry {
  readonly id: RegionId;
  readonly name: string;
  readonly district: string;
  readonly osmRelationId: string | null;
  readonly memberMunicipalities: readonly string[];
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

export interface GeodataMeta {
  readonly updatedAt: string;
  readonly sourceAttribution: string;
  readonly municipalityName: string;
  readonly regions: readonly RegionMetaEntry[];
  readonly manualZones: ManualZonesMetaSummary;
  readonly categories: Readonly<Record<ZoneCategoryId, CategoryMetaStats>>;
}
