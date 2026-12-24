import type {
  Feature,
  FeatureCollection,
  GeoJsonProperties,
  MultiPolygon,
  Polygon,
} from "geojson";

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

export type BoundaryGeometry = Polygon | MultiPolygon;
export type BoundaryFeature = Feature<BoundaryGeometry, GeoJsonProperties>;
export type BoundaryFeatureCollection = FeatureCollection<
  BoundaryGeometry,
  GeoJsonProperties
>;
export type ZoneFeature = Feature<BoundaryGeometry, ZoneFeatureProperties>;
export type ZoneFeatureCollection = FeatureCollection<BoundaryGeometry, ZoneFeatureProperties>;

export interface CategoryMetaStats {
  readonly featureCount: number;
  readonly rawOsmCount: number;
  readonly manualCount: number;
  readonly bufferMeters: number;
}

export interface GeodataMeta {
  readonly updatedAt: string;
  readonly sourceAttribution: string;
  readonly municipalityName: string;
  readonly categories: Readonly<Record<ZoneCategoryId, CategoryMetaStats>>;
}
