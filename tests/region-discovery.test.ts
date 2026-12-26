import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { bbox, polygon } from "@turf/turf";
import {
  assignCollisionFreeSlugs,
  classifyDistrictKind,
  classifyRegionKind,
  filterCityStateBezirke,
  filterHamburgBezirke,
  formatRegionDisplayName,
  type GeneratedStateCatalog,
  parseGermanArs,
  type SpatialAdminCandidate,
  toAsciiSlug,
} from "../scripts/lib/region-discovery";
import {
  NI_INITIAL_DISTRICTS,
  NI_INITIAL_REGION_CATALOG,
} from "../src/config/catalog/ni-initial.catalog";

describe("region-discovery pure helpers", () => {
  test("toAsciiSlug transliterates German umlauts/eszett and strips admin prefixes", () => {
    expect(toAsciiSlug("Samtgemeinde Elbmarsch")).toBe("elbmarsch");
    expect(toAsciiSlug("Amt Hohe Elbgeest")).toBe("hohe_elbgeest");
    expect(toAsciiSlug("Hansestadt Lüneburg")).toBe("lueneburg");
    expect(toAsciiSlug("Gemeinde Scheeßel")).toBe("scheessel");
    expect(toAsciiSlug("Stadt Bremervörde")).toBe("bremervoerde");
    expect(toAsciiSlug("Stadt Visselhövede")).toBe("visselhoevede");
    expect(toAsciiSlug("Bezirk Eimsbüttel")).toBe("eimsbuettel");
    expect(toAsciiSlug("Gemeindefreier Bezirk Osterheide")).toBe("osterheide");
  });

  test("assignCollisionFreeSlugs preserves legacy slugs and disambiguates collisions cleanly", () => {
    const preserved = new Map<number, string>([
      [2083498, "elbmarsch"],
      [357187, "rotenburg_stadt"],
      [111406, "buchholz_nordheide"],
    ]);

    const candidates = [
      {
        osmRelationId: 2083498,
        rawBaseName: "Elbmarsch",
        districtSlug: "harburg",
        stateId: "ni" as const,
      },
      {
        osmRelationId: 357187,
        rawBaseName: "Rotenburg (Wümme)",
        districtSlug: "rotenburg_wuemme",
        stateId: "ni" as const,
      },
      {
        osmRelationId: 111406,
        rawBaseName: "Buchholz in der Nordheide",
        districtSlug: "harburg",
        stateId: "ni" as const,
      },
      // Two colliding "Neuenkirchen" municipalities in different districts
      {
        osmRelationId: 900001,
        rawBaseName: "Neuenkirchen",
        districtSlug: "osnabrueck",
        stateId: "ni" as const,
      },
      {
        osmRelationId: 900002,
        rawBaseName: "Neuenkirchen",
        districtSlug: "cuxhaven",
        stateId: "ni" as const,
      },
      // Collides with reserved district slug "harburg"
      {
        osmRelationId: 28964,
        rawBaseName: "Harburg",
        districtSlug: "hh",
        stateId: "hh" as const,
      },
    ];

    const slugs = assignCollisionFreeSlugs(
      candidates,
      preserved,
      new Set(["harburg"]),
    );

    expect(slugs.get(2083498)).toBe("elbmarsch");
    expect(slugs.get(357187)).toBe("rotenburg_stadt");
    expect(slugs.get(111406)).toBe("buchholz_nordheide");
    expect(slugs.get(900001)).toBe("neuenkirchen_osnabrueck");
    expect(slugs.get(900002)).toBe("neuenkirchen_cuxhaven");
    expect(slugs.get(28964)).toBe("harburg_hh");

    // Zero collisions across all assigned values
    const values = Array.from(slugs.values());
    expect(new Set(values).size).toBe(values.length);
  });

  test("parseGermanArs classifies 01/02/03/04 state prefixes and Gemeindeverband digit 6", () => {
    const shAmt = parseGermanArs("010535323");
    expect(shAmt?.stateId).toBe("sh");
    expect(shAmt?.districtPrefix).toBe("01053");
    expect(shAmt?.gemeindeverbandPrefix).toBe("010535323");
    expect(shAmt?.gemeindeverbandClass).toBe("verband");
    expect(shAmt?.isFullMunicipalityKey).toBe(false);

    const shAmtsfrei = parseGermanArs("010560025025"); // Helgoland
    expect(shAmtsfrei?.stateId).toBe("sh");
    expect(shAmtsfrei?.gemeindeverbandClass).toBe("standalone");
    expect(shAmtsfrei?.isFullMunicipalityKey).toBe(true);

    const hhState = parseGermanArs("020000000000");
    expect(hhState?.stateId).toBe("hh");
    expect(hhState?.isFullMunicipalityKey).toBe(true);

    const niUninc = parseGermanArs("033589501501"); // Osterheide pattern (9xxx)
    expect(niUninc?.stateId).toBe("ni");
    expect(niUninc?.gemeindeverbandClass).toBe("unincorporated");

    const hbCity = parseGermanArs("040110000000");
    expect(hbCity?.stateId).toBe("hb");
    expect(hbCity?.isFullMunicipalityKey).toBe(true);

    const nrwDistrict = parseGermanArs("05770");
    expect(nrwDistrict?.stateId).toBe("nw");
    expect(parseGermanArs("091620000000")?.stateId).toBe("by");
    expect(parseGermanArs("110000000000")?.stateId).toBe("be");
    expect(parseGermanArs("13073")?.stateId).toBe("mv");
    expect(parseGermanArs("160510000000")?.stateId).toBe("th");
    expect(parseGermanArs("99770")?.stateId).toBeNull();
    expect(parseGermanArs("")).toBeNull();
    expect(parseGermanArs(null)).toBeNull();
  });

  test("classifyDistrictKind, classifyRegionKind, and formatRegionDisplayName handle Germany-wide administrative conventions", () => {
    expect(
      classifyDistrictKind({
        stateId: "ni",
        name: "Region Hannover",
        ars: parseGermanArs("03241"),
        adminLevel: "6",
      }),
    ).toBe("region");

    expect(
      classifyDistrictKind({
        stateId: "nw",
        name: "Städteregion Aachen",
        ars: parseGermanArs("05334"),
        adminLevel: "6",
      }),
    ).toBe("staedteregion");

    expect(
      classifyDistrictKind({
        stateId: "sl",
        name: "Regionalverband Saarbrücken",
        ars: parseGermanArs("10041"),
        adminLevel: "6",
      }),
    ).toBe("regionalverband");

    expect(
      classifyDistrictKind({
        stateId: "be",
        name: "Berlin",
        ars: parseGermanArs("110000000000"),
        adminLevel: "4",
      }),
    ).toBe("stadtstaat");

    expect(
      classifyRegionKind({
        stateId: "be",
        adminLevel: "9",
        rawName: "Mitte",
        namePrefix: "Bezirk",
        ars: null,
      }),
    ).toBe("bezirk");

    expect(
      classifyRegionKind({
        stateId: "rp",
        adminLevel: "7",
        rawName: "Konz",
        namePrefix: "Verbandsgemeinde",
        ars: parseGermanArs("072355003"),
      }),
    ).toBe("verbandsgemeinde");

    expect(
      formatRegionDisplayName({
        rawName: "Konz",
        namePrefix: "Verbandsgemeinde",
        kind: "verbandsgemeinde",
      }),
    ).toEqual({
      name: "Verbandsgemeinde Konz",
      shortLabel: "Konz",
    });

    expect(
      classifyRegionKind({
        stateId: "by",
        adminLevel: "7",
        rawName: "Mammendorf",
        namePrefix: "Verwaltungsgemeinschaft",
        ars: parseGermanArs("091795140"),
      }),
    ).toBe("verwaltungsgemeinschaft");

    expect(
      classifyRegionKind({
        stateId: "bw",
        adminLevel: "7",
        rawName: "Gemeindeverwaltungsverband Donaueschingen",
        namePrefix: null,
        ars: parseGermanArs("083265001"),
      }),
    ).toBe("gemeindeverwaltungsverband");

    expect(
      classifyRegionKind({
        stateId: "sn",
        adminLevel: "7",
        rawName: "Verwaltungsverband Eilenburg-West",
        namePrefix: null,
        ars: parseGermanArs("147305001"),
      }),
    ).toBe("verwaltungsverband");

    expect(filterCityStateBezirke).toBe(filterHamburgBezirke);

    expect(
      classifyDistrictKind({
        stateId: "sh",
        name: "Kiel",
        ars: parseGermanArs("010020000000"),
        adminLevel: "6",
      }),
    ).toBe("kreisfreie_stadt");

    expect(
      classifyDistrictKind({
        stateId: "hh",
        name: "Hamburg",
        ars: parseGermanArs("020000000000"),
        adminLevel: "4",
      }),
    ).toBe("stadtstaat");

    // SH Amt without "Amt " in raw OSM name
    const amtKind = classifyRegionKind({
      stateId: "sh",
      adminLevel: "7",
      rawName: "Hohe Elbgeest",
      namePrefix: "Amt",
      ars: parseGermanArs("010535323"),
    });
    expect(amtKind).toBe("amt");
    expect(
      formatRegionDisplayName({
        rawName: "Hohe Elbgeest",
        namePrefix: "Amt",
        kind: amtKind,
      }),
    ).toEqual({
      name: "Amt Hohe Elbgeest",
      shortLabel: "Hohe Elbgeest",
    });

    // NI unincorporated area via ARS 9xxx
    expect(
      classifyRegionKind({
        stateId: "ni",
        adminLevel: "8",
        rawName: "Solling",
        namePrefix: "gemeindefreies Gebiet",
        ars: parseGermanArs("031559501501"),
      }),
    ).toBe("gemeindefreies_gebiet");
  });

  test("filterHamburgBezirke keeps Bezirke inside Hamburg and excludes neighboring NI admin_level=9 Ortsteile", () => {
    // Synthetic Hamburg polygon [9.7..10.3, 53.4..53.7]
    const hhBoundary = polygon([
      [
        [9.7, 53.4],
        [10.3, 53.4],
        [10.3, 53.7],
        [9.7, 53.7],
        [9.7, 53.4],
      ],
    ]);

    const insideAltona = polygon([
      [
        [9.75, 53.5],
        [9.95, 53.5],
        [9.95, 53.6],
        [9.75, 53.6],
        [9.75, 53.5],
      ],
    ]);

    // Shares outer border edge with Hamburg (tests edge-touching boundary case)
    const insideHamburgMitte = polygon([
      [
        [9.95, 53.4],
        [10.2, 53.4],
        [10.2, 53.55],
        [9.95, 53.55],
        [9.95, 53.4],
      ],
    ]);

    // Outside Hamburg (simulates Lower Saxony Ortsteil Sahlenburg / Neuwulmstorf)
    const outsideSahlenburg = polygon([
      [
        [8.6, 53.82],
        [8.68, 53.82],
        [8.68, 53.88],
        [8.6, 53.88],
        [8.6, 53.82],
      ],
    ]);

    const outsideNeuwulmstorf = polygon([
      [
        [9.75, 53.35],
        [9.85, 53.35],
        [9.85, 53.39],
        [9.75, 53.39],
        [9.75, 53.35],
      ],
    ]);

    const candidates: readonly SpatialAdminCandidate[] = [
      {
        osmRelationId: 30223,
        adminLevel: "9",
        name: "Altona",
        namePrefix: "Stadtbezirk",
        ars: null,
        feature: insideAltona,
        featureBbox: bbox(insideAltona),
      },
      {
        osmRelationId: 28971,
        adminLevel: "9",
        name: "Hamburg-Mitte",
        namePrefix: "Bezirk",
        ars: null,
        feature: insideHamburgMitte,
        featureBbox: bbox(insideHamburgMitte),
      },
      {
        osmRelationId: 20198431,
        adminLevel: "9",
        name: "Sahlenburg",
        namePrefix: null,
        ars: null,
        feature: outsideSahlenburg,
        featureBbox: bbox(outsideSahlenburg),
      },
      {
        osmRelationId: 20255467,
        adminLevel: "9",
        name: "Neuwulmstorf",
        namePrefix: null,
        ars: null,
        feature: outsideNeuwulmstorf,
        featureBbox: bbox(outsideNeuwulmstorf),
      },
    ];

    const filtered = filterHamburgBezirke(candidates, hhBoundary);
    expect(filtered.map((c) => c.name)).toEqual(["Altona", "Hamburg-Mitte"]);
  });
});

describe("generated state catalogs under src/config/catalog/", () => {
  const catalogDir = path.join(process.cwd(), "src", "config", "catalog");
  const loadCatalog = (state: "hh" | "hb" | "sh" | "ni"): GeneratedStateCatalog => {
    const p = path.join(catalogDir, `${state}.generated.json`);
    expect(existsSync(p)).toBe(true);
    return JSON.parse(readFileSync(p, "utf8")) as GeneratedStateCatalog;
  };

  test("all 4 generated catalogs exist, have zero global slug collisions, and omit curated overrides", () => {
    const catalogs = [
      loadCatalog("hh"),
      loadCatalog("hb"),
      loadCatalog("sh"),
      loadCatalog("ni"),
    ] as const;

    const globalIds = new Set<string>();
    for (const catalog of catalogs) {
      expect(catalog.regionCount).toBe(catalog.regions.length);
      for (const entry of catalog.regions) {
        expect(entry.id).toMatch(/^[a-z0-9_]+$/);
        expect(globalIds.has(entry.id)).toBe(false);
        globalIds.add(entry.id);
        expect("legalNotice" in entry).toBe(false);
        expect("zoneOverrides" in entry).toBe(false);
      }
    }
  });

  test("HH has exactly 7 Bezirke, HB has 2 cities, SH includes Ämter + Helgoland + Fehmarn, and NI preserves all 48 legacy slugs", () => {
    const hh = loadCatalog("hh");
    expect(hh.districtCount).toBe(1);
    expect(hh.regionCount).toBe(7);
    expect(hh.regions.map((r) => r.shortLabel)).toEqual([
      "Altona",
      "Bergedorf",
      "Eimsbüttel",
      "Hamburg-Mitte",
      "Hamburg-Nord",
      "Harburg",
      "Wandsbek",
    ]);

    const hb = loadCatalog("hb");
    expect(hb.districtCount).toBe(2);
    expect(hb.regionCount).toBe(2);
    expect(hb.regions.map((r) => r.osmRelationId).sort((a, b) => a - b)).toEqual([
      62559, 62658,
    ]);

    const sh = loadCatalog("sh");
    expect(sh.districtCount).toBe(15);
    expect(sh.regions.filter((r) => r.kind === "kreisfreie_stadt").length).toBe(4);
    expect(sh.regions.filter((r) => r.kind === "amt").length).toBe(83);
    expect(sh.regions.some((r) => r.osmRelationId === 158057 && r.name === "Amt Hohe Elbgeest")).toBe(true);
    expect(sh.regions.some((r) => r.osmRelationId === 1157962 && r.shortLabel === "Helgoland")).toBe(true);
    expect(sh.regions.some((r) => r.osmRelationId === 382448 && r.shortLabel === "Fehmarn")).toBe(true);

    const ni = loadCatalog("ni");
    expect(ni.districtCount).toBe(45);
    expect(ni.regions.filter((r) => r.kind === "kreisfreie_stadt").length).toBe(8);
    expect(ni.regions.some((r) => r.districtKind === "region" && r.districtName === "Region Hannover")).toBe(true);

    // Every single one of the 48 active NI region slugs & 4 district slugs matches identically
    const niById = new Map(ni.regions.map((r) => [r.id, r]));
    for (const legacy of NI_INITIAL_REGION_CATALOG) {
      const found = niById.get(legacy.id);
      expect(found).toBeDefined();
      expect(found?.osmRelationId).toBe(legacy.osmRelationId);
      expect(found?.districtId).toBe(legacy.districtId);
    }

    const niDistrictIds = new Set(ni.regions.map((r) => r.districtId));
    for (const legacyDistrict of NI_INITIAL_DISTRICTS) {
      expect(niDistrictIds.has(legacyDistrict.id)).toBe(true);
    }
  });
});
