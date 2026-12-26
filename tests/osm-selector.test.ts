import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  compileOsmSelector,
  deriveOsmiumTagsFilterArgs,
  deriveOsmiumTagsFilterForSelector,
  iterateLfLines,
  matchesOsmSelector,
  parseGeoJsonSeqLine,
  parseOsmSelector,
} from "../scripts/lib/osm-selector";
import { DEFAULT_ZONE_CATEGORIES } from "../src/config/rules.config";

describe("osm-selector exact tag matching", () => {
  test("matches exact equality selector", () => {
    const predicate = compileOsmSelector('["roof:material"="thatch"]');

    expect(predicate({ "roof:material": "thatch" })).toBe(true);
    expect(predicate({ "roof:material": "Thatch" })).toBe(false);
    expect(predicate({ "roof:material": "tile" })).toBe(false);
    expect(predicate({})).toBe(false);
  });

  test("matches regex selector and case-insensitive flag", () => {
    const amenityPred = compileOsmSelector(
      '["amenity"~"^(hospital|kindergarten)$"]',
    );
    expect(amenityPred({ amenity: "hospital" })).toBe(true);
    expect(amenityPred({ amenity: "kindergarten" })).toBe(true);
    expect(amenityPred({ amenity: "Hospital" })).toBe(false);
    expect(amenityPred({ amenity: "hospital_helipad" })).toBe(false);
    expect(amenityPred({ amenity: "school" })).toBe(false);

    const caseInsensitivePred = compileOsmSelector('["product"~"chemical",i]');
    expect(caseInsensitivePred({ product: "chemical" })).toBe(true);
    expect(caseInsensitivePred({ product: "Specialty Chemicals" })).toBe(true);
    expect(caseInsensitivePred({ product: "BIOCHEMICAL_AGENT" })).toBe(true);
    expect(caseInsensitivePred({ product: "steel" })).toBe(false);
    expect(caseInsensitivePred({})).toBe(false);
  });

  test("matches compound AND selector and rejects partial matches", () => {
    const exactCompound = compileOsmSelector(
      '["man_made"="works"]["industrial"="chemical"]',
    );
    expect(
      exactCompound({ man_made: "works", industrial: "chemical" }),
    ).toBe(true);
    expect(exactCompound({ man_made: "works" })).toBe(false);
    expect(exactCompound({ industrial: "chemical" })).toBe(false);
    expect(
      exactCompound({ man_made: "works", industrial: "bakery" }),
    ).toBe(false);

    const mixedCompound = compileOsmSelector(
      '["man_made"="works"]["product"~"chemical",i]',
    );
    expect(
      mixedCompound({ man_made: "works", product: "Organic Chemicals" }),
    ).toBe(true);
    expect(mixedCompound({ man_made: "works", product: "wood" })).toBe(false);
    expect(mixedCompound({ product: "chemical" })).toBe(false);
  });

  test("supports key-presence and negation operators", () => {
    expect(matchesOsmSelector('["roof:material"]', { "roof:material": "thatch" })).toBe(true);
    expect(matchesOsmSelector('["roof:material"]', { "roof:material": "" })).toBe(false);
    expect(matchesOsmSelector('["roof:material"]', {})).toBe(false);

    expect(
      matchesOsmSelector('["building"="yes"]["disused"!="yes"]', {
        building: "yes",
      }),
    ).toBe(true);
    expect(
      matchesOsmSelector('["building"="yes"]["disused"!="yes"]', {
        building: "yes",
        disused: "yes",
      }),
    ).toBe(false);
  });

  test("throws clear errors on malformed selectors", () => {
    expect(() => parseOsmSelector("roof:material=thatch")).toThrow();
    expect(() => parseOsmSelector('["broken"')).toThrow();
  });
});

describe("Stage 1 osmium tags-filter superset derivation", () => {
  test("derives guaranteed-superset osmium expressions without regex syntax", () => {
    expect(deriveOsmiumTagsFilterForSelector('["roof:material"="thatch"]')).toBe(
      "nwr/roof:material=thatch",
    );

    expect(
      deriveOsmiumTagsFilterForSelector(
        '["amenity"~"^(hospital|kindergarten|nursing_home|social_facility)$"]',
      ),
    ).toBe("nwr/amenity=hospital,kindergarten,nursing_home,social_facility");

    // Compound selector picks the most selective exact clause (`man_made=works`)
    expect(
      deriveOsmiumTagsFilterForSelector(
        '["man_made"="works"]["product"~"chemical",i]',
      ),
    ).toBe("nwr/man_made=works");

    expect(
      deriveOsmiumTagsFilterForSelector(
        '["man_made"="works"]["industrial"="chemical"]',
      ),
    ).toBe("nwr/man_made=works");

    // Case-insensitive standalone regex falls back safely to key-presence filter
    expect(
      deriveOsmiumTagsFilterForSelector('["product"~"chemical",i]'),
    ).toBe("nwr/product");
  });

  test("deduplicates, collapses redundant key filters, and covers all DEFAULT_ZONE_CATEGORIES", () => {
    const allDefaultSelectors = DEFAULT_ZONE_CATEGORIES.flatMap(
      (cat) => cat.osmQueries,
    );
    const args = deriveOsmiumTagsFilterArgs(allDefaultSelectors, [
      "wr/boundary=administrative",
    ]);

    expect(args).toContain("wr/boundary=administrative");
    expect(args).toContain("nwr/roof:material=thatch");
    expect(args).toContain("nwr/man_made=works");
    expect(args).toContain("nwr/industrial=chemical");
    expect(args).toContain(
      "nwr/building=barn,farm_auxiliary,cowshed,stable",
    );

    // Ensure no raw regex metacharacters leak into osmium tags-filter args
    for (const arg of args) {
      expect(arg).not.toMatch(/[~^$()|]/);
    }

    // Broad key-presence filter collapses narrower exact filter on the same key
    const collapsed = deriveOsmiumTagsFilterArgs([
      '["product"="chemicals"]',
      '["product"~"chemical",i]',
    ]);
    expect(collapsed).toEqual(["nwr/product"]);
  });
});

describe("RFC 8142 geojsonseq line parser", () => {
  test("strips leading U+001E record separator, skips blanks, and preserves OSM @type/@id without tag collision", () => {
    expect(parseGeoJsonSeqLine("")).toBeNull();
    expect(parseGeoJsonSeqLine("   \n")).toBeNull();
    expect(parseGeoJsonSeqLine("\u001e   ")).toBeNull();

    const line =
      '\u001e{"type":"Feature","geometry":{"type":"Point","coordinates":[10.37,53.41]},"properties":{"@type":"relation","@id":2083498,"type":"boundary","id":"custom-tag","boundary":"administrative","admin_level":"7","name":"Samtgemeinde Elbmarsch"}}';

    const parsed = parseGeoJsonSeqLine(line);
    expect(parsed).not.toBeNull();
    expect(parsed?.osmType).toBe("relation");
    expect(parsed?.osmId).toBe(2083498);
    expect(parsed?.osmKey).toBe("relation/2083498");
    expect(parsed?.feature.id).toBe("relation/2083498");
    expect(parsed?.properties.type).toBe("boundary");
    expect(parsed?.properties.id).toBe("custom-tag");
    expect(parsed?.properties.name).toBe("Samtgemeinde Elbmarsch");
  });

  test("handles lines without leading record separator", () => {
    const line =
      '{"type":"Feature","geometry":{"type":"Point","coordinates":[10.1,53.2]},"properties":{"@type":"node","@id":42,"amenity":"fuel"}}';
    const parsed = parseGeoJsonSeqLine(line);
    expect(parsed?.osmKey).toBe("node/42");
    expect(parsed?.properties.amenity).toBe("fuel");
  });

  test("iterateLfLines preserves Unicode U+2028/U+2029 line/paragraph separators inside OSM JSON string values", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "geojsonseq-lf-test-"));
    try {
      const seqPath = path.join(tmpDir, "records.geojsonseq");
      const rec1 = `\u001e{"type":"Feature","geometry":{"type":"Point","coordinates":[8.77,50.81]},"properties":{"@type":"node","@id":101,"name":"Marburg\u2028Kirche","note":"Zeile 1\u2029Zeile 2"}}`;
      const rec2 = `\u001e{"type":"Feature","geometry":{"type":"Point","coordinates":[8.78,50.82]},"properties":{"@type":"way","@id":202,"amenity":"place_of_worship"}}`;
      await writeFile(seqPath, `${rec1}\n${rec2}\n`, "utf8");

      const parsedIds: number[] = [];
      const names: unknown[] = [];
      for await (const line of iterateLfLines(seqPath)) {
        const feat = parseGeoJsonSeqLine(line);
        if (feat?.osmId != null) {
          parsedIds.push(feat.osmId);
          names.push(feat.properties.name);
        }
      }

      expect(parsedIds).toEqual([101, 202]);
      expect(names[0]).toBe("Marburg\u2028Kirche");
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
