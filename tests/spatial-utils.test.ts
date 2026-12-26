import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { bbox, booleanPointInPolygon, point, polygon } from "@turf/turf";
import type { Feature, GeoJsonProperties } from "geojson";
import {
  createRegionClipAccelerator,
  extractAdminBorderLines,
  GridSpatialIndex,
  groupIntersectingComponents,
} from "../scripts/lib/spatial-utils";
import { inspectPmTilesArchive } from "../scripts/lib/tippecanoe";
import {
  ACTIVE_STATE_IDS,
  DISTRICTS,
  REGIONS,
} from "../src/config/rules.config";
import { isCoordinateInsideAnyRegionBbox } from "../src/lib/geo-queries";
import type {
  BoundaryGeometry,
  GeodataMeta,
  RegionsIndex,
} from "../src/types/zones";

describe("spatial-utils pure helpers", () => {
  test("GridSpatialIndex returns exact overlapping items without duplicates across cell boundaries", () => {
    const grid = new GridSpatialIndex<string>(0.1);
    // Large box spanning 4x4 grid cells
    grid.insert("wide", [9.85, 53.15, 10.25, 53.55]);
    grid.insert("east", [10.4, 53.2, 10.5, 53.3]);
    grid.insert("west", [9.1, 53.2, 9.2, 53.3]);

    expect(grid.size).toBe(3);

    const centerHits = grid.query([10.0, 53.3, 10.1, 53.4]);
    expect(centerHits).toEqual(["wide"]);

    const eastHits = grid.query([10.35, 53.22, 10.45, 53.28]);
    expect(eastHits).toEqual(["east"]);

    // Margin query reaches "wide" from east edge
    const marginHits = grid.query([10.35, 53.22, 10.45, 53.28], 0.12);
    expect([...marginHits].sort()).toEqual(["east", "wide"]);

    const emptyHits = grid.query([12.0, 50.0, 12.1, 50.1]);
    expect(emptyHits).toEqual([]);
  });

  test("groupIntersectingComponents isolates singletons and merges transitive overlap chains", () => {
    const groups = groupIntersectingComponents(
      [
        // Chain A <-> B <-> C
        { item: "A", bbox: [10.0, 53.0, 10.02, 53.02] },
        { item: "B", bbox: [10.015, 53.01, 10.035, 53.03] },
        { item: "C", bbox: [10.03, 53.02, 10.05, 53.04] },
        // Isolated singleton D
        { item: "D", bbox: [10.2, 53.2, 10.21, 53.21] },
        // Pair E <-> F
        { item: "E", bbox: [9.5, 53.1, 9.52, 53.12] },
        { item: "F", bbox: [9.51, 53.11, 9.53, 53.13] },
      ],
      0.01,
    );

    const normalized = groups
      .map((g) => [...g].sort().join(","))
      .sort();
    expect(normalized).toEqual(["A,B,C", "D", "E,F"]);
  });

  test("extractAdminBorderLines classifies shared borders into region, district, and state layers", () => {
    // Three adjacent 0.1° squares sharing exact edges:
    //   r1 (ni / harburg) | r2 (ni / harburg) | r3 (ni / lueneburg)
    //   ---------------------------------------------------------
    //   r4 (hh / hamburg)
    const r1 = polygon([
      [
        [10.0, 53.0],
        [10.1, 53.0],
        [10.1, 53.1],
        [10.0, 53.1],
        [10.0, 53.0],
      ],
    ]);
    const r2 = polygon([
      [
        [10.1, 53.0],
        [10.2, 53.0],
        [10.2, 53.1],
        [10.1, 53.1],
        [10.1, 53.0],
      ],
    ]);
    const r3 = polygon([
      [
        [10.2, 53.0],
        [10.3, 53.0],
        [10.3, 53.1],
        [10.2, 53.1],
        [10.2, 53.0],
      ],
    ]);
    const r4 = polygon([
      [
        [10.0, 53.1],
        [10.1, 53.1],
        [10.1, 53.2],
        [10.0, 53.2],
        [10.0, 53.1],
      ],
    ]);

    const extracted = extractAdminBorderLines([
      {
        regionId: "r1",
        districtId: "harburg",
        stateId: "ni",
        geometry: r1.geometry,
        bbox: bbox(r1),
      },
      {
        regionId: "r2",
        districtId: "harburg",
        stateId: "ni",
        geometry: r2.geometry,
        bbox: bbox(r2),
      },
      {
        regionId: "r3",
        districtId: "lueneburg",
        stateId: "ni",
        geometry: r3.geometry,
        bbox: bbox(r3),
      },
      {
        regionId: "r4",
        districtId: "hamburg",
        stateId: "hh",
        geometry: r4.geometry,
        bbox: bbox(r4),
      },
    ]);

    // r1 <-> r2: same district -> 1 region border line
    expect(extracted.regionBorders.features.length).toBe(1);
    expect(extracted.regionBorders.features[0]?.properties.kind).toBe(
      "region_border",
    );

    // r2 <-> r3: different districts, same state -> 1 district border line
    expect(extracted.districtBorders.features.length).toBe(1);
    expect(extracted.districtBorders.features[0]?.properties.kind).toBe(
      "district_border",
    );

    // r1 <-> r4: different states -> 1 state border line
    expect(extracted.stateBorders.features.length).toBe(1);
    expect(extracted.stateBorders.features[0]?.properties.kind).toBe(
      "state_border",
    );
  });

  test("createRegionClipAccelerator classifies strictly inside, outside, and border-straddling polygons", () => {
    const region = polygon([
      [
        [10.0, 53.0],
        [10.2, 53.0],
        [10.2, 53.2],
        [10.0, 53.2],
        [10.0, 53.0],
      ],
    ]);
    const accel = createRegionClipAccelerator(region, bbox(region));

    const strictlyInside = polygon([
      [
        [10.05, 53.05],
        [10.1, 53.05],
        [10.1, 53.1],
        [10.05, 53.1],
        [10.05, 53.05],
      ],
    ]);
    const straddling = polygon([
      [
        [10.15, 53.05],
        [10.25, 53.05],
        [10.25, 53.1],
        [10.15, 53.1],
        [10.15, 53.05],
      ],
    ]);
    const strictlyOutside = polygon([
      [
        [10.3, 53.05],
        [10.35, 53.05],
        [10.35, 53.1],
        [10.3, 53.1],
        [10.3, 53.05],
      ],
    ]);

    expect(accel.classify(strictlyInside, bbox(strictlyInside))).toBe("inside");
    expect(accel.classify(straddling, bbox(straddling))).toBe("straddles");
    expect(accel.classify(strictlyOutside, bbox(strictlyOutside))).toBe(
      "outside",
    );
  });
});

describe("Hybrid PMTiles & regions-index.json artifacts", () => {
  test("zones.pmtiles, admin.pmtiles, regions-index.json, and meta.json are valid and preserve attributes", async () => {
    const dataDir = path.join(process.cwd(), "public", "data");
    const zonesPmTilesPath = path.join(dataDir, "zones.pmtiles");
    const adminPmTilesPath = path.join(dataDir, "admin.pmtiles");
    const regionsIndexPath = path.join(dataDir, "regions-index.json");
    const metaPath = path.join(dataDir, "meta.json");

    expect(existsSync(zonesPmTilesPath)).toBe(true);
    expect(existsSync(adminPmTilesPath)).toBe(true);
    expect(existsSync(regionsIndexPath)).toBe(true);
    expect(existsSync(metaPath)).toBe(true);

    const regionsIndex = JSON.parse(
      readFileSync(regionsIndexPath, "utf8"),
    ) as RegionsIndex;
    const meta = JSON.parse(readFileSync(metaPath, "utf8")) as GeodataMeta;

    expect(meta.dataSource).toBe("geofabrik-osmium-pmtiles");
    expect(typeof meta.buildDurationSec).toBe("number");
    expect(meta.buildDurationSec!).toBeGreaterThan(0);
    expect(meta.artifacts?.zonesPmTilesBytes).toBeGreaterThan(0);
    expect(meta.artifacts?.adminPmTilesBytes).toBeGreaterThan(0);
    expect(meta.artifacts?.regionsIndexBytes).toBeGreaterThan(0);
    expect(meta.artifacts?.metaBytes).toBeGreaterThan(0);

    expect(regionsIndex.regions.length).toBe(REGIONS.length);
    expect(regionsIndex.districts.length).toBe(DISTRICTS.length);
    expect(regionsIndex.states.length).toBe(ACTIVE_STATE_IDS.length);
    expect(regionsIndex.bounds.length).toBe(4);

    // Every single generated artifact must stay within the size guardrail for the active state count
    const maxZonesMb =
      ACTIVE_STATE_IDS.length <= 4
        ? 100
        : Math.min(750, Math.round(100 + (ACTIVE_STATE_IDS.length - 4) * 55));
    const MAX_FILE_BYTES = maxZonesMb * 1024 * 1024;
    expect(statSync(zonesPmTilesPath).size).toBeLessThan(MAX_FILE_BYTES);
    expect(statSync(adminPmTilesPath).size).toBeLessThan(MAX_FILE_BYTES);
    expect(statSync(regionsIndexPath).size).toBeLessThan(MAX_FILE_BYTES);
    expect(statSync(metaPath).size).toBeLessThan(MAX_FILE_BYTES);

    // Verify PMTiles v3 archives directly
    const zonesInspect = await inspectPmTilesArchive(zonesPmTilesPath);
    expect(zonesInspect.specVersion).toBe(3);
    expect(zonesInspect.minZoom).toBe(9);
    expect(zonesInspect.maxZoom).toBe(14);
    expect(zonesInspect.addressedTilesCount).toBeGreaterThan(0);

    const zonesLayer = zonesInspect.metadata.tilestats?.layers.find(
      (l) => l.layer === "zones",
    );
    expect(zonesLayer).toBeDefined();
    const catAttr = zonesLayer?.attributes?.find(
      (a) => a.attribute === "categoryId",
    );
    const regAttr = zonesLayer?.attributes?.find(
      (a) => a.attribute === "regionId",
    );
    // All 8 categories (including chemical_industrial & green_roof) must survive intact
    expect(catAttr?.count).toBe(8);
    expect(catAttr?.values).toContain("thatch");
    expect(catAttr?.values).toContain("chemical_industrial");
    expect(catAttr?.values).toContain("nature_reserve");
    expect(regAttr?.count).toBeGreaterThanOrEqual(REGIONS.length - 5);

    const adminInspect = await inspectPmTilesArchive(adminPmTilesPath);
    expect(adminInspect.specVersion).toBe(3);
    const adminLayerIds = new Set(
      adminInspect.metadata.vector_layers?.map((l) => l.id) ?? [],
    );
    expect(adminLayerIds.has("regions")).toBe(true);
    expect(adminLayerIds.has("region_borders")).toBe(true);
    expect(adminLayerIds.has("district_borders")).toBe(true);
    expect(adminLayerIds.has("state_borders")).toBe(true);
    expect(adminLayerIds.has("boundary")).toBe(true);
    expect(adminLayerIds.has("mask")).toBe(true);
  });

  test("all 28 INSIDE coverage probes and 6 OUTSIDE border probes pass against merged boundary & mask", () => {
    const mergedDir = path.join(process.cwd(), ".cache", "build-shards", "_merged");
    const boundaryPath = path.join(mergedDir, "boundary.geojson");
    const maskPath = path.join(mergedDir, "mask.geojson");
    const regionsIndexPath = path.join(
      process.cwd(),
      "public",
      "data",
      "regions-index.json",
    );

    expect(existsSync(boundaryPath)).toBe(true);
    expect(existsSync(maskPath)).toBe(true);

    const boundaryFeature = JSON.parse(
      readFileSync(boundaryPath, "utf8"),
    ) as Feature<BoundaryGeometry, GeoJsonProperties>;
    const maskFeature = JSON.parse(readFileSync(maskPath, "utf8")) as Feature<
      BoundaryGeometry,
      GeoJsonProperties
    >;
    const regionsIndex = JSON.parse(
      readFileSync(regionsIndexPath, "utf8"),
    ) as RegionsIndex;

    const insideProbes: readonly {
      readonly name: string;
      readonly coords: readonly [number, number];
    }[] = [
      { name: "Hamburg-Mitte", coords: [9.9937, 53.5511] },
      { name: "Neuwerk", coords: [8.4992, 53.9219] },
      { name: "Altona", coords: [9.9355, 53.5503] },
      { name: "Harburg", coords: [9.9822, 53.4606] },
      { name: "Bremen", coords: [8.8017, 53.0793] },
      { name: "Bremerhaven", coords: [8.5809, 53.5396] },
      { name: "Kiel", coords: [10.1228, 54.3233] },
      { name: "Lübeck", coords: [10.6866, 53.8655] },
      { name: "Flensburg", coords: [9.4469, 54.7937] },
      { name: "Neumünster", coords: [9.9839, 54.0714] },
      { name: "Sylt", coords: [8.3081, 54.9079] },
      { name: "Föhr", coords: [8.5675, 54.6914] },
      { name: "Amrum", coords: [8.3526, 54.6512] },
      { name: "Fehmarn", coords: [11.1965, 54.4378] },
      { name: "Helgoland", coords: [7.8878, 54.1816] },
      { name: "Hannover", coords: [9.732, 52.3759] },
      { name: "Braunschweig", coords: [10.5268, 52.2689] },
      { name: "Oldenburg", coords: [8.2146, 53.1435] },
      { name: "Osnabrück", coords: [8.0472, 52.2799] },
      { name: "Göttingen", coords: [9.9355, 51.5328] },
      { name: "Emden", coords: [7.206, 53.3675] },
      { name: "Borkum", coords: [6.6745, 53.5889] },
      { name: "Norderney", coords: [7.147, 53.7073] },
      { name: "Lüneburg", coords: [10.4089, 53.2464] },
      { name: "Winsen (Luhe)", coords: [10.209, 53.3525] },
      { name: "Soltau", coords: [9.8449, 53.0038] },
      { name: "Rotenburg (Wümme)", coords: [9.371, 53.122] },
      { name: "Tespe", coords: [10.4227, 53.3951] },
    ];

    const outsideProbes: readonly {
      readonly name: string;
      readonly coords: readonly [number, number];
    }[] = [
      { name: "Padborg (Dänemark)", coords: [9.3583, 54.826] },
      { name: "Schwerin (MV)", coords: [11.4012, 53.6355] },
      { name: "Magdeburg (ST)", coords: [11.6276, 52.1205] },
      { name: "Kassel (HE)", coords: [9.4797, 51.3127] },
      { name: "Münster (NRW)", coords: [7.6261, 51.9607] },
      { name: "Groningen (NL)", coords: [6.5665, 53.2194] },
    ];

    for (const probe of insideProbes) {
      const pt = point([probe.coords[0], probe.coords[1]]);
      expect(booleanPointInPolygon(pt, boundaryFeature)).toBe(true);
      expect(
        booleanPointInPolygon(pt, maskFeature, { ignoreBoundary: true }),
      ).toBe(false);
      expect(isCoordinateInsideAnyRegionBbox(probe.coords, regionsIndex)).toBe(
        true,
      );
    }

    for (const probe of outsideProbes) {
      const pt = point([probe.coords[0], probe.coords[1]]);
      expect(
        booleanPointInPolygon(pt, boundaryFeature, { ignoreBoundary: true }),
      ).toBe(false);
      expect(booleanPointInPolygon(pt, maskFeature)).toBe(true);
    }
  });
});
