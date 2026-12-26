/**
 * Pure, deterministic helpers for OpenStreetMap administrative region discovery
 * across Hamburg (hh), Bremen (hb), Schleswig-Holstein (sh), and Niedersachsen (ni).
 *
 * Kept side-effect-free (no filesystem or subprocess calls) so all classification,
 * slugging, ARS parsing, and spatial filtering logic can be thoroughly unit-tested.
 */

import {
  area,
  bbox,
  booleanPointInPolygon,
  featureCollection,
  intersect,
  pointOnFeature,
} from "@turf/turf";
import type { BBox, Feature, GeoJsonProperties } from "geojson";
import type {
  DistrictKind,
  OsmAdminLevel,
  RegionKind,
} from "../../src/config/catalog/ni-initial.catalog";
import type { StateId } from "../../src/config/states.config";
import type { BoundaryGeometry } from "../../src/types/zones";

export interface GeneratedRegionCatalogEntry {
  readonly id: string;
  readonly stateId: StateId;
  readonly districtId: string;
  readonly districtKind: DistrictKind;
  readonly districtName: string;
  readonly districtShortLabel: string;
  readonly kind: RegionKind;
  readonly name: string;
  readonly shortLabel: string;
  readonly osmRelationId: number;
  readonly osmAdminLevel: OsmAdminLevel;
  readonly ars?: string;
  readonly memberMunicipalityNames?: readonly string[];
}

export interface GeneratedStateCatalog {
  readonly stateId: StateId;
  readonly stateName: string;
  readonly arsPrefix: string;
  readonly osmExtractFilename: string;
  readonly osmTimestamp: string | null;
  readonly districtCount: number;
  readonly regionCount: number;
  readonly regions: readonly GeneratedRegionCatalogEntry[];
}

export interface ParsedArs {
  readonly raw: string;
  readonly statePrefix: string;
  readonly stateId: StateId | null;
  readonly districtPrefix: string | null;
  readonly gemeindeverbandPrefix: string | null;
  /**
   * 6th digit (0-indexed position 5) of a German 9- or 12-digit ARS:
   * - "0": standalone / amtsfrei / kreisfrei / Einheitsgemeinde
   * - "5": Samtgemeinde / Amt (admin_level=7) or member municipality (admin_level=8)
   * - "9": unincorporated area (gemeindefreies Gebiet / Gutsbezirk)
   */
  readonly gemeindeverbandClass: "standalone" | "verband" | "unincorporated" | "unknown";
  readonly isFullMunicipalityKey: boolean;
}

const ARS_PREFIX_TO_STATE: Readonly<Record<string, StateId>> = {
  "01": "sh",
  "02": "hh",
  "03": "ni",
  "04": "hb",
  "05": "nw",
  "06": "he",
  "07": "rp",
  "08": "bw",
  "09": "by",
  "10": "sl",
  "11": "be",
  "12": "bb",
  "13": "mv",
  "14": "sn",
  "15": "st",
  "16": "th",
} as const;

export function stateIdFromArsPrefix(prefix: string): StateId | null {
  return Object.hasOwn(ARS_PREFIX_TO_STATE, prefix)
    ? ARS_PREFIX_TO_STATE[prefix]!
    : null;
}

/**
 * Parses a German Amtlicher Regionalschlüssel (`de:regionalschluessel`).
 */
export function parseGermanArs(rawArs: string | null | undefined): ParsedArs | null {
  if (!rawArs) {
    return null;
  }
  const normalized = rawArs.trim().replace(/\s+/g, "");
  if (!/^\d{2,12}$/.test(normalized)) {
    return null;
  }

  const statePrefix = normalized.slice(0, 2);
  const stateId = stateIdFromArsPrefix(statePrefix);
  const districtPrefix = normalized.length >= 5 ? normalized.slice(0, 5) : null;
  const gemeindeverbandPrefix =
    normalized.length >= 9 ? normalized.slice(0, 9) : null;

  let gemeindeverbandClass: ParsedArs["gemeindeverbandClass"] = "unknown";
  if (normalized.length >= 9) {
    const sixthDigit = normalized[5];
    if (sixthDigit === "0") {
      gemeindeverbandClass = "standalone";
    } else if (sixthDigit === "5") {
      gemeindeverbandClass = "verband";
    } else if (sixthDigit === "9") {
      gemeindeverbandClass = "unincorporated";
    }
  }

  return {
    raw: normalized,
    statePrefix,
    stateId,
    districtPrefix,
    gemeindeverbandPrefix,
    gemeindeverbandClass,
    isFullMunicipalityKey: normalized.length === 12,
  };
}

/**
 * Converts a German administrative name into a clean, deterministic ASCII snake_case slug.
 */
export function toAsciiSlug(input: string): string {
  return input
    .trim()
    .replace(/Ä/g, "Ae")
    .replace(/Ö/g, "Oe")
    .replace(/Ü/g, "Ue")
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(
      /^(samtgemeinde|landkreis|kreis|amt|verbandsgemeinde|verwaltungsgemeinschaft|gemeindeverwaltungsverband|verwaltungsverband|staedteregion|regionalverband|stadt|hansestadt|gemeinde|markt|bezirk|stadtbezirk|flecken|gemeindefreies gebiet|gemeindefreier bezirk)\s+/i,
      "",
    )
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");
}

export interface SlugCandidate {
  readonly osmRelationId: number;
  readonly rawBaseName: string;
  readonly districtSlug: string;
  readonly stateId: StateId;
}

/**
 * Generates collision-free ASCII slugs for a list of candidates while strictly
 * preserving any existing legacy slugs matched by `osmRelationId`.
 */
export function assignCollisionFreeSlugs(
  candidates: readonly SlugCandidate[],
  preservedByRelationId: ReadonlyMap<number, string>,
  reservedSlugs: ReadonlySet<string> = new Set(),
): ReadonlyMap<number, string> {
  const assigned = new Map<number, string>();
  const used = new Set<string>(reservedSlugs);

  // Pass 1: lock in all preserved legacy slugs first so nothing can steal them
  for (const candidate of candidates) {
    const preserved = preservedByRelationId.get(candidate.osmRelationId);
    if (preserved !== undefined) {
      if (used.has(preserved)) {
        throw new Error(
          `Duplicate preserved slug "${preserved}" for relation/${candidate.osmRelationId}.`,
        );
      }
      assigned.set(candidate.osmRelationId, preserved);
      used.add(preserved);
    }
  }

  // Pass 2: group remaining candidates by their base slug so any base collision
  // disambiguates ALL colliding entries consistently with `_${districtSlug}`
  const remaining = candidates.filter((c) => !assigned.has(c.osmRelationId));
  const byBaseSlug = new Map<string, SlugCandidate[]>();

  for (const candidate of remaining) {
    const base =
      toAsciiSlug(candidate.rawBaseName) || `rel_${candidate.osmRelationId}`;
    const list = byBaseSlug.get(base) ?? [];
    list.push(candidate);
    byBaseSlug.set(base, list);
  }

  const sortedBases = Array.from(byBaseSlug.keys()).sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );

  for (const base of sortedBases) {
    const group = byBaseSlug.get(base)!;
    const sortedGroup = [...group].sort((a, b) =>
      a.stateId !== b.stateId
        ? a.stateId.localeCompare(b.stateId)
        : a.districtSlug !== b.districtSlug
          ? a.districtSlug.localeCompare(b.districtSlug)
          : a.osmRelationId - b.osmRelationId,
    );

    const needsDisambiguation = sortedGroup.length > 1 || used.has(base);

    for (const item of sortedGroup) {
      let chosen = needsDisambiguation ? `${base}_${item.districtSlug}` : base;

      if (used.has(chosen)) {
        chosen = `${base}_${item.stateId}_${item.districtSlug}`;
      }
      if (used.has(chosen)) {
        chosen = `${base}_${item.osmRelationId}`;
      }

      assigned.set(item.osmRelationId, chosen);
      used.add(chosen);
    }
  }

  return assigned;
}

export function classifyDistrictKind(params: {
  readonly stateId: StateId;
  readonly name: string;
  readonly ars: ParsedArs | null;
  readonly adminLevel: OsmAdminLevel;
}): DistrictKind {
  const { stateId, name, ars, adminLevel } = params;

  if ((stateId === "hh" || stateId === "be") && adminLevel === "4") {
    return "stadtstaat";
  }
  if (ars?.isFullMunicipalityKey) {
    return "kreisfreie_stadt";
  }
  if (/^Städteregion\s+/i.test(name)) {
    return "staedteregion";
  }
  if (/^Regionalverband\s+/i.test(name)) {
    return "regionalverband";
  }
  if (/^Region\s+/i.test(name)) {
    return "region";
  }
  if (stateId === "sh" || stateId === "nw" || /^Kreis\s+/i.test(name)) {
    return "kreis";
  }
  return "landkreis";
}

export function formatDistrictShortLabel(
  districtName: string,
  districtKind: DistrictKind,
): string {
  if (districtKind === "landkreis") {
    if (/^Landkreis\s+/i.test(districtName)) {
      return districtName.replace(/^Landkreis\s+/i, "LK ");
    }
    return `LK ${districtName}`;
  }
  if (
    districtKind === "kreis" ||
    districtKind === "staedteregion" ||
    districtKind === "regionalverband"
  ) {
    return districtName;
  }
  if (districtKind === "stadtstaat") {
    if (/Hamburg/i.test(districtName)) {
      return "Hamburg";
    }
    if (/Berlin/i.test(districtName)) {
      return "Berlin";
    }
    return districtName;
  }
  return districtName;
}

export function classifyRegionKind(params: {
  readonly stateId: StateId;
  readonly adminLevel: OsmAdminLevel;
  readonly rawName: string;
  readonly namePrefix: string | null;
  readonly ars: ParsedArs | null;
}): RegionKind {
  const { stateId, adminLevel, rawName, namePrefix, ars } = params;

  if ((stateId === "hh" || stateId === "be") && adminLevel === "9") {
    return "bezirk";
  }
  if (adminLevel === "4") {
    return "stadtstaat";
  }
  if (adminLevel === "6") {
    return "kreisfreie_stadt";
  }
  if (adminLevel === "7") {
    const combined = `${namePrefix ?? ""} ${rawName}`.toLowerCase();
    if (
      combined.includes("verbandsgemeinde") ||
      stateId === "rp" ||
      stateId === "st"
    ) {
      return "verbandsgemeinde";
    }
    if (
      combined.includes("gemeindeverwaltungsverband") ||
      /\bgvv\b/i.test(combined)
    ) {
      return "gemeindeverwaltungsverband";
    }
    if (combined.includes("verwaltungsverband")) {
      return "verwaltungsverband";
    }
    if (
      combined.includes("verwaltungsgemeinschaft") ||
      stateId === "by" ||
      stateId === "th" ||
      stateId === "bw" ||
      stateId === "sn"
    ) {
      return "verwaltungsgemeinschaft";
    }
    if (
      combined.includes("amt ") ||
      stateId === "sh" ||
      stateId === "bb" ||
      stateId === "mv"
    ) {
      return "amt";
    }
    return "samtgemeinde";
  }

  // admin_level=8 standalone unit
  const prefixLower = (namePrefix ?? "").toLowerCase();
  const nameLower = rawName.toLowerCase();

  if (
    ars?.gemeindeverbandClass === "unincorporated" ||
    prefixLower.includes("gemeindefrei") ||
    nameLower.includes("gemeindefrei") ||
    nameLower.includes("gutsbezirk") ||
    nameLower.includes("forstgutsbezirk")
  ) {
    return "gemeindefreies_gebiet";
  }

  if (
    prefixLower.includes("stadt") ||
    /\b(stadt|hansestadt|landeshauptstadt)\b/i.test(rawName)
  ) {
    return "stadt";
  }

  return "einheitsgemeinde";
}

export function formatRegionDisplayName(params: {
  readonly rawName: string;
  readonly namePrefix: string | null;
  readonly kind: RegionKind;
}): { readonly name: string; readonly shortLabel: string } {
  const rawName = params.rawName.trim();
  const prefix = params.namePrefix?.trim() ?? "";

  switch (params.kind) {
    case "samtgemeinde": {
      const hasPrefix = /^Samtgemeinde\s+/i.test(rawName);
      const name = hasPrefix ? rawName : `Samtgemeinde ${rawName}`;
      const shortLabel = rawName.replace(/^Samtgemeinde\s+/i, "");
      return { name, shortLabel };
    }
    case "amt": {
      const hasPrefix = /^Amt\s+/i.test(rawName);
      const name = hasPrefix ? rawName : `Amt ${rawName}`;
      const shortLabel = rawName.replace(/^Amt\s+/i, "");
      return { name, shortLabel };
    }
    case "verbandsgemeinde": {
      const hasPrefix = /^Verbandsgemeinde\s+/i.test(rawName);
      const name = hasPrefix ? rawName : `Verbandsgemeinde ${rawName}`;
      const shortLabel = rawName.replace(/^Verbandsgemeinde\s+/i, "");
      return { name, shortLabel };
    }
    case "verwaltungsgemeinschaft": {
      const hasPrefix = /^Verwaltungsgemeinschaft\s+/i.test(rawName);
      const name = hasPrefix ? rawName : `Verwaltungsgemeinschaft ${rawName}`;
      const shortLabel = rawName.replace(/^Verwaltungsgemeinschaft\s+/i, "");
      return { name, shortLabel };
    }
    case "gemeindeverwaltungsverband": {
      const hasPrefix = /^Gemeindeverwaltungsverband\s+/i.test(rawName);
      const name = hasPrefix
        ? rawName
        : `Gemeindeverwaltungsverband ${rawName}`;
      const shortLabel = rawName.replace(/^Gemeindeverwaltungsverband\s+/i, "");
      return { name, shortLabel };
    }
    case "verwaltungsverband": {
      const hasPrefix = /^Verwaltungsverband\s+/i.test(rawName);
      const name = hasPrefix ? rawName : `Verwaltungsverband ${rawName}`;
      const shortLabel = rawName.replace(/^Verwaltungsverband\s+/i, "");
      return { name, shortLabel };
    }
    case "bezirk": {
      const clean = rawName.replace(/^(Stadt)?Bezirk\s+/i, "");
      return {
        name: `Bezirk ${clean}`,
        shortLabel: clean,
      };
    }
    case "kreisfreie_stadt": {
      if (/^(Hansestadt|Landeshauptstadt|Stadt|Freie)\s+/i.test(rawName)) {
        return { name: rawName, shortLabel: rawName };
      }
      if (prefix && /^(Hansestadt|Landeshauptstadt|Stadt)$/i.test(prefix)) {
        return { name: `${prefix} ${rawName}`, shortLabel: rawName };
      }
      return { name: `Stadt ${rawName}`, shortLabel: rawName };
    }
    case "stadt": {
      if (/^(Hansestadt|Landeshauptstadt|Stadt)\s+/i.test(rawName)) {
        return { name: rawName, shortLabel: rawName };
      }
      if (prefix && /stadt$/i.test(prefix)) {
        return {
          name: `${prefix} ${rawName}`,
          shortLabel: prefix === "Hansestadt" ? `${prefix} ${rawName}` : rawName,
        };
      }
      return { name: `Stadt ${rawName}`, shortLabel: rawName };
    }
    case "gemeindefreies_gebiet": {
      if (/gemeindefrei|gutsbezirk/i.test(rawName)) {
        return {
          name: rawName,
          shortLabel: rawName.replace(/\s*\(gemeindefreies Gebiet\)\s*/i, ""),
        };
      }
      if (/gemeindefreier bezirk/i.test(prefix)) {
        return { name: `Gemeindefreier Bezirk ${rawName}`, shortLabel: rawName };
      }
      return { name: `Gemeindefreies Gebiet ${rawName}`, shortLabel: rawName };
    }
    case "einheitsgemeinde": {
      if (/^(Gemeinde|Flecken)\s+/i.test(rawName)) {
        return {
          name: rawName,
          shortLabel: rawName.replace(/^(Gemeinde|Flecken)\s+/i, ""),
        };
      }
      if (prefix === "Flecken") {
        return { name: `Flecken ${rawName}`, shortLabel: rawName };
      }
      return { name: `Gemeinde ${rawName}`, shortLabel: rawName };
    }
    case "stadtstaat":
      return { name: rawName, shortLabel: rawName };
  }
}

export interface SpatialAdminCandidate {
  readonly osmRelationId: number;
  readonly adminLevel: OsmAdminLevel;
  readonly name: string;
  readonly namePrefix: string | null;
  readonly ars: string | null;
  readonly feature: Feature<BoundaryGeometry, GeoJsonProperties>;
  readonly featureBbox: BBox;
}

export function bboxesOverlap2D(a: BBox, b: BBox): boolean {
  return a[2] >= b[0] && a[0] <= b[2] && a[3] >= b[1] && a[1] <= b[3];
}

/**
 * Filters `admin_level=9` candidates strictly to those spatially contained
 * inside a German city-state's `admin_level=4` boundary (Hamburg `r62782` or
 * Berlin `r62422`), excluding neighboring state Ortsteile that happen to appear
 * in the Geofabrik extract.
 *
 * Uses interior area-overlap (> 50% of candidate area inside the city-state)
 * with a `booleanPointInPolygon` fallback so MultiPolygon Bezirke whose
 * `pointOnFeature` lands on a shared outer border vertex (such as Hamburg-Mitte
 * with Neuwerk) are never dropped.
 */
export function filterCityStateBezirke(
  adminLevel9Candidates: readonly SpatialAdminCandidate[],
  cityStateBoundaryFeature: Feature<BoundaryGeometry, GeoJsonProperties>,
): readonly SpatialAdminCandidate[] {
  const cityStateBbox = bbox(cityStateBoundaryFeature);
  const matched: SpatialAdminCandidate[] = [];

  for (const candidate of adminLevel9Candidates) {
    if (candidate.adminLevel !== "9") {
      continue;
    }
    if (!bboxesOverlap2D(candidate.featureBbox, cityStateBbox)) {
      continue;
    }

    const candidateArea = area(candidate.feature);
    let isInside = false;

    if (candidateArea > 0) {
      try {
        const overlap = intersect(
          featureCollection<BoundaryGeometry>([
            candidate.feature,
            cityStateBoundaryFeature,
          ]),
        );
        if (overlap && area(overlap) / candidateArea > 0.5) {
          isInside = true;
        }
      } catch {
        // Fall through to point-in-polygon fallback
      }
    }

    if (!isInside) {
      const probe = pointOnFeature(candidate.feature);
      isInside = booleanPointInPolygon(probe, cityStateBoundaryFeature);
    }

    if (isInside) {
      matched.push(candidate);
    }
  }

  return matched.sort((a, b) => a.name.localeCompare(b.name, "de"));
}

/** Backwards-compatible alias for Hamburg's `admin_level=9` Bezirke filter. */
export const filterHamburgBezirke = filterCityStateBezirke;
