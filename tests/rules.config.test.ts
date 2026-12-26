import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { MAP_CONFIG } from "../src/config/map.config";
import {
  ACTIVE_STATE_IDS,
  buildDefaultLegalNotice,
  buildPrivateProjectDisclaimerText,
  DEFAULT_ZONE_CATEGORIES,
  type DistrictKind,
  DISTRICTS,
  formatBufferDistance,
  formatCategorySummaryBadge,
  formatCoverageHeadline,
  formatCoverageSummary,
  formatDistrictList,
  formatRegionList,
  formatStateList,
  getCategoryBufferSummary,
  getDistrictById,
  getEffectiveZoneRule,
  getEffectiveZoneRulesForRegion,
  getMaxBufferMeters,
  getRegionById,
  getRegionsByDistrict,
  getStateById,
  isAllGermanyActive,
  isDistrictId,
  isRegionId,
  isStateId,
  isZoneCategoryId,
  mergeRegionsWithOverrides,
  NI_INITIAL_REGION_CATALOG,
  type OsmAdminLevel,
  REGION_KIND_LABELS,
  type RegionKind,
  type RegionRuleConfig,
  REGIONS,
  STATE_CONFIGS,
  STATE_IDS,
  type StateId,
  type ZoneCategoryConfig,
} from "../src/config/rules.config";
import { withDataBaseUrl } from "../src/config/site.config";
import {
  expandBboxByKm,
  isCoordinateInsideAnyRegionBbox,
  resolveActiveRulesFromRenderedFeatures,
  searchRegionsIndex,
} from "../src/lib/geo-queries";
import type { GeodataMeta, RegionsIndex } from "../src/types/zones";

const SYNTHETIC_REGIONS: readonly RegionRuleConfig[] = REGIONS.map((region) => {
  if (region.id === "bardowick") {
    return {
      ...region,
      zoneOverrides: {
        thatch: {
          bufferMeters: 300,
          label: "Reetdachhäuser (Sonderabstand Bardowick)",
          reason: "Erhöhter kommunaler Sicherheitsabstand.",
          legalBasis: "§ 23 Abs. 1 1. SprengV / Testverfügung",
          radiusOrigin: "Testweise auf 300 m erhöht.",
          extraOsmQueries: ['["building"="thatched_cottage"]'],
        },
        green_roof: {
          enabled: false,
        },
      },
    };
  }
  if (region.id === "scharnebeck") {
    return {
      ...region,
      zoneOverrides: {
        thatch: {
          bufferMeters: 150,
        },
      },
    };
  }
  return region;
});

describe("rules.config pure resolvers", () => {
  test("covers all 4 states (63 districts, 605 regions) with valid RegionKind, preserved legacy NI slugs, and neutral baseline rules", () => {
    expect(DISTRICTS.length).toBe(63);
    expect(REGIONS.length).toBe(605);

    const regionsByState = new Map<StateId, number>();
    const districtsByState = new Map<StateId, number>();
    for (const d of DISTRICTS) {
      districtsByState.set(d.stateId, (districtsByState.get(d.stateId) ?? 0) + 1);
    }
    for (const r of REGIONS) {
      regionsByState.set(r.stateId, (regionsByState.get(r.stateId) ?? 0) + 1);
    }
    expect(districtsByState.get("ni")).toBe(45);
    expect(districtsByState.get("sh")).toBe(15);
    expect(districtsByState.get("hh")).toBe(1);
    expect(districtsByState.get("hb")).toBe(2);

    expect(regionsByState.get("ni")).toBe(428);
    expect(regionsByState.get("sh")).toBe(168);
    expect(regionsByState.get("hh")).toBe(7);
    expect(regionsByState.get("hb")).toBe(2);

    const validKinds = new Set<RegionKind>([
      "samtgemeinde",
      "amt",
      "einheitsgemeinde",
      "stadt",
      "kreisfreie_stadt",
      "gemeindefreies_gebiet",
      "bezirk",
    ]);

    const seenOsmRelIds = new Set<number>();

    for (const region of REGIONS) {
      expect(isRegionId(region.id)).toBe(true);
      expect(isDistrictId(region.districtId)).toBe(true);
      expect(isStateId(region.stateId)).toBe(true);
      expect(validKinds.has(region.kind)).toBe(true);
      expect(REGION_KIND_LABELS[region.kind].length).toBeGreaterThan(0);

      const district = getDistrictById(region.districtId);
      expect(region.district).toBe(district.name);
      expect(region.stateId).toBe(district.stateId);
      expect(region.osmRelationId).toBeDefined();
      expect(seenOsmRelIds.has(region.osmRelationId!)).toBe(false);
      seenOsmRelIds.add(region.osmRelationId!);

      if (region.kind === "samtgemeinde" || region.kind === "amt") {
        expect(region.osmAdminLevel).toBe("7");
      } else if (region.kind === "bezirk") {
        expect(region.osmAdminLevel).toBe("9");
      } else if (region.kind === "kreisfreie_stadt") {
        expect(region.osmAdminLevel).toBe("6");
      } else {
        expect(region.osmAdminLevel).toBe("8");
        expect(region.legalNotice.authorityName).not.toContain("Samtgemeinde");
      }
    }

    // All 48 legacy NI slugs preserved identically
    for (const legacyRegion of NI_INITIAL_REGION_CATALOG) {
      const active = getRegionById(legacyRegion.id);
      expect(active.id).toBe(legacyRegion.id);
      expect(active.districtId).toBe(legacyRegion.districtId);
      expect(active.osmRelationId).toBe(legacyRegion.osmRelationId);
    }

    // Preserved legacy Samtgemeinde IDs and Elbmarsch verified notice
    const elbmarsch = getRegionById("elbmarsch");
    expect(elbmarsch.districtId).toBe("harburg");
    expect(elbmarsch.kind).toBe("samtgemeinde");
    expect(elbmarsch.legalNotice.usesBaselineRules).toBe(false);
    expect(elbmarsch.legalNotice.fineInfo).toContain("1.000 €");

    expect(getRegionById("bardowick").kind).toBe("samtgemeinde");
    expect(getRegionById("scharnebeck").kind).toBe("samtgemeinde");
    expect(getRegionById("lueneburg").kind).toBe("stadt");
    expect(getRegionById("seevetal").kind).toBe("einheitsgemeinde");
    expect(getRegionById("osterheide").kind).toBe("gemeindefreies_gebiet");

    // Multi-state samples: HH Bezirke, HB cities, SH Ämter & islands
    expect(getRegionById("altona").kind).toBe("bezirk");
    expect(getRegionById("altona").legalNotice.authorityName).toBe(
      "Bezirksamt Altona",
    );
    expect(getRegionById("hamburg_mitte").legalNotice.authorityName).toBe(
      "Bezirksamt Hamburg-Mitte",
    );
    expect(getRegionById("bremen").stateId).toBe("hb");
    expect(getRegionById("bremen").legalNotice.authorityName).toContain("Bremen");
    expect(getRegionById("bremen").legalNotice.authorityName).not.toContain(
      "Niedersachsen",
    );
    expect(getRegionById("bremerhaven").legalNotice.authorityName).toContain(
      "Bremerhaven",
    );
    expect(getRegionById("hohe_elbgeest").kind).toBe("amt");
    expect(getRegionById("hohe_elbgeest").legalNotice.authorityName).toBe(
      "Ordnungsamt des Amtes Hohe Elbgeest",
    );
    expect(getRegionById("helgoland").stateId).toBe("sh");
    expect(getRegionById("fehmarn").stateId).toBe("sh");

    // All non-Elbmarsch regions use neutral baseline rules without fabricated URLs or fines
    for (const region of REGIONS) {
      if (region.id === "elbmarsch") continue;
      expect(region.legalNotice.usesBaselineRules).toBe(true);
      expect(region.legalNotice.noticeUrl).toBeUndefined();
      expect(region.legalNotice.fineInfo).toBeUndefined();
    }
  });

  test("getRegionsByDistrict groups all 63 districts in configured order and sorts regions alphabetically", () => {
    const grouped = getRegionsByDistrict();
    expect(grouped.length).toBe(63);
    expect(grouped.reduce((sum, g) => sum + g.regions.length, 0)).toBe(605);

    const byId = new Map(grouped.map((g) => [g.district.id, g.regions.length]));
    expect(byId.get("harburg")).toBe(12);
    expect(byId.get("lueneburg")).toBe(11);
    expect(byId.get("heidekreis")).toBe(12);
    expect(byId.get("rotenburg_wuemme")).toBe(13);
    expect(byId.get("hamburg")).toBe(7);
    expect(byId.get("bremen")).toBe(1);
    expect(byId.get("bremerhaven")).toBe(1);

    for (const group of grouped) {
      const labels = group.regions.map((r) => r.shortLabel);
      const sorted = [...labels].sort((a, b) => a.localeCompare(b, "de"));
      expect(labels).toEqual(sorted);
    }
  });

  test("baseline configuration inherits defaults cleanly with zero overrides", () => {
    for (const region of REGIONS) {
      for (const category of DEFAULT_ZONE_CATEGORIES) {
        expect(isZoneCategoryId(category.id)).toBe(true);
        const rule = getEffectiveZoneRule(region.id, category.id);
        expect(rule.enabled).toBe(true);
        expect(rule.bufferMeters).toBe(category.bufferMeters);
        expect(rule.isOverridden).toBe(false);
        expect(rule.overriddenFields).toEqual([]);
      }
    }
  });

  test("getEffectiveZoneRule applies bufferMeters, German text, and extraOsmQueries overrides", () => {
    const rule = getEffectiveZoneRule(
      "bardowick",
      "thatch",
      SYNTHETIC_REGIONS,
      DEFAULT_ZONE_CATEGORIES,
    );

    expect(rule.enabled).toBe(true);
    expect(rule.bufferMeters).toBe(300);
    expect(rule.label).toBe("Reetdachhäuser (Sonderabstand Bardowick)");
    expect(rule.reason).toBe("Erhöhter kommunaler Sicherheitsabstand.");
    expect(rule.legalBasis).toBe("§ 23 Abs. 1 1. SprengV / Testverfügung");
    expect(rule.radiusOrigin).toBe("Testweise auf 300 m erhöht.");
    expect(rule.extraOsmQueries).toEqual(['["building"="thatched_cottage"]']);
    expect(rule.osmQueries).toContain('["roof:material"="thatch"]');
    expect(rule.osmQueries).toContain('["building"="thatched_cottage"]');
    expect(rule.isOverridden).toBe(true);
    expect(rule.overriddenFields).toEqual([
      "bufferMeters",
      "label",
      "reason",
      "legalBasis",
      "radiusOrigin",
      "extraOsmQueries",
    ]);
  });

  test("getEffectiveZoneRule handles enabled: false override", () => {
    const disabledRule = getEffectiveZoneRule(
      "bardowick",
      "green_roof",
      SYNTHETIC_REGIONS,
      DEFAULT_ZONE_CATEGORIES,
    );
    expect(disabledRule.enabled).toBe(false);
    expect(disabledRule.isOverridden).toBe(true);
    expect(disabledRule.overriddenFields).toEqual(["enabled"]);

    const allBardowickRules = getEffectiveZoneRulesForRegion(
      "bardowick",
      SYNTHETIC_REGIONS,
      DEFAULT_ZONE_CATEGORIES,
    );
    expect(allBardowickRules.length).toBe(DEFAULT_ZONE_CATEGORIES.length);
  });

  test("getCategoryBufferSummary reports uniform, varying, partially disabled, and fully disabled states", () => {
    const uniformSummary = getCategoryBufferSummary(
      "church",
      SYNTHETIC_REGIONS,
      DEFAULT_ZONE_CATEGORIES,
    );
    expect(uniformSummary.enabledInAny).toBe(true);
    expect(uniformSummary.enabledInAll).toBe(true);
    expect(uniformSummary.isUniform).toBe(true);
    expect(uniformSummary.minMeters).toBe(100);
    expect(uniformSummary.maxMeters).toBe(100);
    expect(formatCategorySummaryBadge(uniformSummary)).toBe("100 m");

    const varyingSummary = getCategoryBufferSummary(
      "thatch",
      SYNTHETIC_REGIONS,
      DEFAULT_ZONE_CATEGORIES,
    );
    expect(varyingSummary.enabledInAll).toBe(true);
    expect(varyingSummary.isUniform).toBe(false);
    expect(varyingSummary.minMeters).toBe(150);
    expect(varyingSummary.maxMeters).toBe(300);
    expect(formatCategorySummaryBadge(varyingSummary)).toBe(
      "150–300 m · variiert",
    );

    const partialSummary = getCategoryBufferSummary(
      "green_roof",
      SYNTHETIC_REGIONS,
      DEFAULT_ZONE_CATEGORIES,
    );
    expect(partialSummary.enabledInAny).toBe(true);
    expect(partialSummary.enabledInAll).toBe(false);
    expect(partialSummary.isUniform).toBe(false);
    expect(formatCategorySummaryBadge(partialSummary)).toBe(
      "50 m · nur Teilgebiete",
    );

    const fullyDisabledRegions: readonly RegionRuleConfig[] = REGIONS.map(
      (r) => ({
        ...r,
        zoneOverrides: { green_roof: { enabled: false } },
      }),
    );
    const disabledSummary = getCategoryBufferSummary(
      "green_roof",
      fullyDisabledRegions,
      DEFAULT_ZONE_CATEGORIES,
    );
    expect(disabledSummary.enabledInAny).toBe(false);
    expect(formatCategorySummaryBadge(disabledSummary)).toBe("Deaktiviert");
  });

  test("getMaxBufferMeters picks up larger per-region overrides", () => {
    expect(getMaxBufferMeters("elbmarsch", SYNTHETIC_REGIONS)).toBe(200);
    expect(getMaxBufferMeters("bardowick", SYNTHETIC_REGIONS)).toBe(300);
    expect(getMaxBufferMeters(undefined, SYNTHETIC_REGIONS)).toBe(300);
  });

  test("StateId, STATE_CONFIGS, DistrictKind, extended RegionKind, and OsmAdminLevel schema are valid for all 16 German states", () => {
    expect(STATE_IDS.length).toBe(16);
    expect(STATE_CONFIGS.length).toBe(16);
    expect(ACTIVE_STATE_IDS).toEqual(["ni", "sh", "hh", "hb"]);
    expect(isAllGermanyActive()).toBe(false);

    const expectedArs: Readonly<Record<StateId, string>> = {
      sh: "01",
      hh: "02",
      ni: "03",
      hb: "04",
      nw: "05",
      he: "06",
      rp: "07",
      bw: "08",
      by: "09",
      sl: "10",
      be: "11",
      bb: "12",
      mv: "13",
      sn: "14",
      st: "15",
      th: "16",
    };

    for (const id of STATE_IDS) {
      expect(isStateId(id)).toBe(true);
      const state = getStateById(id);
      expect(state.arsPrefix).toBe(expectedArs[id]);
      expect(state.name.length).toBeGreaterThan(0);
      expect(state.shortLabel.length).toBeGreaterThan(0);
    }
    expect(isStateId("xx")).toBe(false);
    expect(isStateId(null)).toBe(false);

    const validDistrictKinds = new Set<DistrictKind>([
      "landkreis",
      "kreis",
      "region",
      "staedteregion",
      "regionalverband",
      "kreisfreie_stadt",
      "stadtstaat",
    ]);
    for (const district of DISTRICTS) {
      expect(isStateId(district.stateId)).toBe(true);
      expect(validDistrictKinds.has(district.districtKind)).toBe(true);
    }

    const allRegionKinds: readonly RegionKind[] = [
      "samtgemeinde",
      "amt",
      "verbandsgemeinde",
      "verwaltungsgemeinschaft",
      "gemeindeverwaltungsverband",
      "verwaltungsverband",
      "einheitsgemeinde",
      "stadt",
      "kreisfreie_stadt",
      "gemeindefreies_gebiet",
      "bezirk",
      "stadtstaat",
    ];
    for (const kind of allRegionKinds) {
      expect(REGION_KIND_LABELS[kind].length).toBeGreaterThan(0);
    }

    const validAdminLevels = new Set<OsmAdminLevel>(["4", "6", "7", "8", "9"]);
    for (const region of REGIONS) {
      expect(isStateId(region.stateId)).toBe(true);
      expect(validAdminLevels.has(region.osmAdminLevel)).toBe(true);
      expect(region.specialRegionalBanNotice).toBeUndefined();
    }

    // Default legal notice builder supports all Germany-wide administrative kinds
    expect(
      buildDefaultLegalNotice({ kind: "amt", name: "Amt Hohe Elbgeest" })
        .authorityName,
    ).toBe("Ordnungsamt des Amtes Hohe Elbgeest");
    expect(
      buildDefaultLegalNotice({ kind: "amt", name: "Hohe Elbgeest" })
        .authorityName,
    ).toBe("Ordnungsamt des Amtes Hohe Elbgeest");
    expect(
      buildDefaultLegalNotice({
        kind: "verbandsgemeinde",
        name: "Verbandsgemeinde Konz",
      }).authorityName,
    ).toBe("Ordnungsamt der Verbandsgemeinde Konz");
    expect(
      buildDefaultLegalNotice({
        kind: "verwaltungsgemeinschaft",
        name: "Verwaltungsgemeinschaft Mammendorf",
      }).authorityName,
    ).toBe("Ordnungsamt der Verwaltungsgemeinschaft Mammendorf");
    expect(
      buildDefaultLegalNotice({
        kind: "gemeindeverwaltungsverband",
        name: "Gemeindeverwaltungsverband Donaueschingen",
      }).authorityName,
    ).toBe("Ordnungsamt des Gemeindeverwaltungsverbands Donaueschingen");
    expect(
      buildDefaultLegalNotice({
        kind: "verwaltungsverband",
        name: "Verwaltungsverband Eilenburg-West",
      }).authorityName,
    ).toBe("Ordnungsamt des Verwaltungsverbands Eilenburg-West");
    expect(
      buildDefaultLegalNotice({ kind: "bezirk", name: "Bezirk Altona" })
        .authorityName,
    ).toBe("Bezirksamt Altona");
    expect(
      buildDefaultLegalNotice({ kind: "bezirk", name: "Altona" }).authorityName,
    ).toBe("Bezirksamt Altona");
    expect(
      buildDefaultLegalNotice({
        kind: "einheitsgemeinde",
        name: "Flecken Bovenden",
      }).authorityName,
    ).toBe("Ordnungsamt des Fleckens Bovenden");
    expect(
      buildDefaultLegalNotice({
        kind: "stadtstaat",
        name: "Freie und Hansestadt Hamburg",
      }).authorityName,
    ).toBe("Freie und Hansestadt Hamburg (Ordnungsbehörde)");

    // Dynamic full-Germany headline & disclaimer switch automatically at 16 states
    const syntheticAllGermany: readonly RegionRuleConfig[] = STATE_IDS.map(
      (sid, idx) => ({
        ...REGIONS[0]!,
        id: `synthetic_${sid}`,
        stateId: sid,
        districtId: `dist_${sid}`,
        osmRelationId: 900_000 + idx,
      }),
    );
    expect(isAllGermanyActive(syntheticAllGermany)).toBe(true);
    expect(formatCoverageHeadline(syntheticAllGermany)).toBe("Deutschland");
    expect(buildPrivateProjectDisclaimerText(syntheticAllGermany)).toContain(
      "allen 16 deutschen Bundesländern",
    );
  });

  test("stateLegalDefaults follows global -> state -> region override precedence", () => {
    const categoriesWithStateDefaults: readonly ZoneCategoryConfig[] =
      DEFAULT_ZONE_CATEGORIES.map((category) => {
        if (category.id !== "nature_reserve") {
          return category;
        }
        return {
          ...category,
          stateLegalDefaults: {
            ni: {
              legalBasis: "Test-Landesrecht NI",
              reason: "Test-Begründung NI",
            },
            sh: {
              legalBasis: "Test-Landesrecht SH",
            },
          },
        };
      });

    const syntheticMultiStateRegions: readonly RegionRuleConfig[] = REGIONS.map(
      (region) => {
        if (region.id === "hanstedt") {
          return {
            ...region,
            stateId: "sh",
          };
        }
        if (region.id === "hollenstedt") {
          return {
            ...region,
            stateId: "hh",
          };
        }
        if (region.id === "bardowick") {
          return {
            ...region,
            zoneOverrides: {
              nature_reserve: {
                legalBasis: "Kommunale Sonderverordnung Bardowick",
              },
            },
          };
        }
        return region;
      },
    );

    // 1. State default overrides global default without flagging a per-region override
    const niRule = getEffectiveZoneRule(
      "elbmarsch",
      "nature_reserve",
      syntheticMultiStateRegions,
      categoriesWithStateDefaults,
    );
    expect(niRule.legalBasis).toBe("Test-Landesrecht NI");
    expect(niRule.reason).toBe("Test-Begründung NI");
    expect(niRule.isOverridden).toBe(false);
    expect(niRule.overriddenFields).toEqual([]);

    // 2. Partial state default falls back to global default for omitted fields
    const shRule = getEffectiveZoneRule(
      "hanstedt",
      "nature_reserve",
      syntheticMultiStateRegions,
      categoriesWithStateDefaults,
    );
    expect(shRule.legalBasis).toBe("Test-Landesrecht SH");
    expect(shRule.reason).toBe(
      DEFAULT_ZONE_CATEGORIES.find((c) => c.id === "nature_reserve")!.reason,
    );
    expect(shRule.isOverridden).toBe(false);

    // 3. State without stateLegalDefaults inherits global defaults directly
    const hhRule = getEffectiveZoneRule(
      "hollenstedt",
      "nature_reserve",
      syntheticMultiStateRegions,
      categoriesWithStateDefaults,
    );
    expect(hhRule.legalBasis).toBe("Naturschutz- & Waldrecht");
    expect(hhRule.isOverridden).toBe(false);

    // 4. Region-level zoneOverride takes precedence over stateLegalDefaults and marks override
    const regionOverrideRule = getEffectiveZoneRule(
      "bardowick",
      "nature_reserve",
      syntheticMultiStateRegions,
      categoriesWithStateDefaults,
    );
    expect(regionOverrideRule.legalBasis).toBe(
      "Kommunale Sonderverordnung Bardowick",
    );
    expect(regionOverrideRule.reason).toBe("Test-Begründung NI");
    expect(regionOverrideRule.isOverridden).toBe(true);
    expect(regionOverrideRule.overriddenFields).toEqual(["legalBasis"]);
  });

  test("specialRegionalBanNotice propagates cleanly from overrides to RegionRuleConfig and EffectiveZoneRule", () => {
    const merged = mergeRegionsWithOverrides(NI_INITIAL_REGION_CATALOG, {
      elbmarsch: {
        specialRegionalBanNotice:
          "Hinweis: Test-Sonderregelung für ein gesamtes Teilgebiet.",
      },
    });

    const elbmarsch = getRegionById("elbmarsch", merged);
    expect(elbmarsch.specialRegionalBanNotice).toBe(
      "Hinweis: Test-Sonderregelung für ein gesamtes Teilgebiet.",
    );

    const ruleWithNotice = getEffectiveZoneRule(
      "elbmarsch",
      "thatch",
      merged,
      DEFAULT_ZONE_CATEGORIES,
    );
    expect(ruleWithNotice.specialRegionalBanNotice).toBe(
      "Hinweis: Test-Sonderregelung für ein gesamtes Teilgebiet.",
    );

    const hanstedt = getRegionById("hanstedt", merged);
    expect(hanstedt.specialRegionalBanNotice).toBeUndefined();
    const ruleWithoutNotice = getEffectiveZoneRule(
      "hanstedt",
      "thatch",
      merged,
      DEFAULT_ZONE_CATEGORIES,
    );
    expect(ruleWithoutNotice.specialRegionalBanNotice).toBeUndefined();
  });

  test("formatting helpers produce compact multi-state German labels and 4-state disclaimer", () => {
    expect(formatBufferDistance(0)).toBe("Fläche");
    expect(formatBufferDistance(200)).toBe("200 m");
    expect(formatStateList("short")).toBe("NI, SH, HH & HB");
    expect(formatStateList("full")).toBe(
      "Niedersachsen, Schleswig-Holstein, Freie und Hansestadt Hamburg und Freie Hansestadt Bremen",
    );
    expect(formatCoverageHeadline()).toBe(
      "Norddeutschland (NI, SH, HH & HB)",
    );
    expect(formatCoverageSummary()).toBe("4 Bundesländer · 605 Gebiete");

    const fourInitialDistricts = DISTRICTS.filter((d) =>
      ["harburg", "lueneburg", "heidekreis", "rotenburg_wuemme"].includes(d.id),
    );
    expect(formatDistrictList("short", fourInitialDistricts)).toContain(
      "LK Harburg",
    );

    const subset = REGIONS.filter((r) =>
      ["elbmarsch", "bardowick", "lueneburg"].includes(r.id),
    );
    expect(formatRegionList("short", subset)).toBe(
      "Elbmarsch, Bardowick & Hansestadt Lüneburg",
    );
    expect(formatCoverageSummary(subset)).toBe("2 Landkreise · 3 Gebiete");

    const disclaimer = buildPrivateProjectDisclaimerText();
    expect(disclaimer).toContain("Niedersachsen");
    expect(disclaimer).toContain("Schleswig-Holstein");
    expect(disclaimer).toContain("Freie und Hansestadt Hamburg");
    expect(disclaimer).toContain("Freie Hansestadt Bremen");
    expect(disclaimer).toContain("605");
    expect(disclaimer).not.toContain("ausschließlich Samtgemeinden");
  });

  test("map.config PMTiles zoom, geolocation & address-search settings satisfy invariants", () => {
    expect(MAP_CONFIG.minZoom).toBe(5.5);
    expect(MAP_CONFIG.zonesLayerMinZoom).toBeGreaterThanOrEqual(9);
    expect(MAP_CONFIG.minZoom).toBeLessThanOrEqual(
      MAP_CONFIG.zonesLayerMinZoom,
    );
    expect(MAP_CONFIG.locateTargetZoom).toBeGreaterThanOrEqual(
      MAP_CONFIG.zonesLayerMinZoom,
    );
    expect(MAP_CONFIG.locateMaxZoom).toBeGreaterThanOrEqual(
      MAP_CONFIG.locateTargetZoom,
    );
    expect(MAP_CONFIG.maxZoom).toBeGreaterThanOrEqual(18);
    expect(MAP_CONFIG.maxZoom).toBeGreaterThanOrEqual(MAP_CONFIG.locateMaxZoom);
    expect(MAP_CONFIG.locateTimeoutMs).toBeGreaterThanOrEqual(1_000);
    expect(MAP_CONFIG.addressSearch.minQueryLength).toBeGreaterThanOrEqual(2);
    expect(MAP_CONFIG.addressSearch.debounceMs).toBeGreaterThanOrEqual(200);
  });

  test("withDataBaseUrl resolves same-origin default and external R2 origin cleanly", () => {
    expect(withDataBaseUrl("zones.pmtiles", "")).toBe("/data/zones.pmtiles");
    expect(withDataBaseUrl("/data/admin.pmtiles", "")).toBe(
      "/data/admin.pmtiles",
    );
    expect(
      withDataBaseUrl("zones.pmtiles", "https://tiles.example.de/v1/"),
    ).toBe("https://tiles.example.de/v1/zones.pmtiles");
    expect(
      withDataBaseUrl("/data/regions-index.json", "https://tiles.example.de"),
    ).toBe("https://tiles.example.de/regions-index.json");
  });

  test("geo-queries searchRegionsIndex, bbox checks, and GPU feature rule resolution work accurately", () => {
    const dataDir = path.join(process.cwd(), "public", "data");
    const regionsIndex = JSON.parse(
      readFileSync(path.join(dataDir, "regions-index.json"), "utf8"),
    ) as RegionsIndex;

    // Searching a member municipality ("Tespe") must surface Samtgemeinde Elbmarsch
    const tespeSearch = searchRegionsIndex(regionsIndex, "Tespe");
    expect(tespeSearch.regions[0]?.entry.id).toBe("elbmarsch");
    expect(tespeSearch.regions[0]?.matchedMemberName).toBe("Tespe");

    // German umlaut search ("Lüneburg" / "Lueneburg") & multi-state queries
    const lgSearch = searchRegionsIndex(regionsIndex, "Lueneburg");
    expect(lgSearch.regions.some((r) => r.entry.id === "lueneburg")).toBe(true);

    const altonaSearch = searchRegionsIndex(regionsIndex, "Altona");
    expect(altonaSearch.regions.some((r) => r.entry.id === "altona")).toBe(true);

    const bremenSearch = searchRegionsIndex(regionsIndex, "Bremerhaven");
    expect(bremenSearch.regions.some((r) => r.entry.id === "bremerhaven")).toBe(
      true,
    );

    const helgolandSearch = searchRegionsIndex(regionsIndex, "Helgoland");
    expect(
      helgolandSearch.regions.some((r) => r.entry.id === "helgoland"),
    ).toBe(true);

    // Inside vs outside bbox checks
    expect(
      isCoordinateInsideAnyRegionBbox([10.4089, 53.2464], regionsIndex),
    ).toBe(true); // Hansestadt Lüneburg
    expect(
      isCoordinateInsideAnyRegionBbox([13.405, 52.52], regionsIndex),
    ).toBe(false); // Berlin

    const expanded = expandBboxByKm([10.0, 53.0, 10.2, 53.2], 12);
    expect(expanded[0]).toBeLessThan(10.0);
    expect(expanded[2]).toBeGreaterThan(10.2);

    // GPU-rendered feature rule resolution filters strictly to active regionId & deduplicates categories
    const resolved = resolveActiveRulesFromRenderedFeatures(
      [{ properties: { regionId: "elbmarsch" } }],
      [
        { properties: { regionId: "elbmarsch", categoryId: "thatch" } },
        { properties: { regionId: "elbmarsch", categoryId: "thatch" } },
        { properties: { regionId: "elbmarsch", categoryId: "church" } },
        { properties: { regionId: "bardowick", categoryId: "agriculture" } },
      ],
    );
    expect(resolved?.region.id).toBe("elbmarsch");
    expect(resolved?.rules.map((r) => r.categoryId)).toEqual([
      "thatch",
      "church",
    ]);
  });

  test("public/data contains Hybrid PMTiles artifacts covering all 605 regions across 4 states and no obsolete legacy GeoJSON files", () => {
    const dataDir = path.join(process.cwd(), "public", "data");

    // Obsolete legacy GeoJSON files removed
    expect(existsSync(path.join(dataDir, "zones.geojson"))).toBe(false);
    expect(existsSync(path.join(dataDir, "zones"))).toBe(false);
    expect(existsSync(path.join(dataDir, "regions.geojson"))).toBe(false);
    expect(existsSync(path.join(dataDir, "boundary.geojson"))).toBe(false);
    expect(existsSync(path.join(dataDir, "mask.geojson"))).toBe(false);

    // New Hybrid PMTiles + compact JSON artifacts present
    expect(existsSync(path.join(dataDir, "zones.pmtiles"))).toBe(true);
    expect(existsSync(path.join(dataDir, "admin.pmtiles"))).toBe(true);
    expect(existsSync(path.join(dataDir, "regions-index.json"))).toBe(true);
    expect(existsSync(path.join(dataDir, "meta.json"))).toBe(true);

    const regionsIndex = JSON.parse(
      readFileSync(path.join(dataDir, "regions-index.json"), "utf8"),
    ) as RegionsIndex;
    const meta = JSON.parse(
      readFileSync(path.join(dataDir, "meta.json"), "utf8"),
    ) as GeodataMeta;

    expect(meta.dataSource).toBe("geofabrik-osmium-pmtiles");
    expect(meta.extracts.length).toBeGreaterThanOrEqual(3);
    expect(meta.districts.length).toBe(DISTRICTS.length);
    expect(meta.regions.length).toBe(REGIONS.length);
    expect(regionsIndex.regions.length).toBe(REGIONS.length);

    for (const region of REGIONS) {
      const idxEntry = regionsIndex.regions.find((r) => r.id === region.id);
      expect(idxEntry?.kind).toBe(region.kind);
      expect(idxEntry?.bbox.length).toBe(4);
    }
  });
});
