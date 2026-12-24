declare module "osmtogeojson" {
  import type { FeatureCollection, GeoJsonProperties, Geometry } from "geojson";

  export interface OsmToGeoJsonOptions {
    readonly flatProperties?: boolean;
    readonly uninterestingTags?: Record<string, boolean>;
  }

  export default function osmtogeojson(
    osmData: unknown,
    options?: OsmToGeoJsonOptions,
  ): FeatureCollection<Geometry, GeoJsonProperties>;
}
