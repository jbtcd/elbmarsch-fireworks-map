export const REGION_IDS = ["elbmarsch", "bardowick", "scharnebeck"] as const;

export type RegionId = (typeof REGION_IDS)[number];

export interface RegionConfig {
  readonly id: RegionId;
  readonly name: string;
  readonly shortLabel: string;
  readonly district: "Landkreis Harburg" | "Landkreis Lüneburg";
  readonly osmName: string;
  readonly osmAdminLevel: "7";
  /**
   * Tight [south, west, north, east] search window used solely to locate
   * the Samtgemeinde's administrative boundary relation in Overpass.
   */
  readonly searchBbox: readonly [number, number, number, number];
  /**
   * Verified admin_level=8 member municipalities in OpenStreetMap, used as a
   * fallback only if the admin_level=7 Samtgemeinde relation is unavailable.
   */
  readonly fallbackMunicipalities: readonly string[];
  readonly defaultVisible: boolean;
  readonly municipalNoticeReference?: string;
}

export const REGIONS: readonly RegionConfig[] = [
  {
    id: "elbmarsch",
    name: "Samtgemeinde Elbmarsch",
    shortLabel: "Elbmarsch",
    district: "Landkreis Harburg",
    osmName: "Samtgemeinde Elbmarsch",
    osmAdminLevel: "7",
    searchBbox: [53.32, 10.2, 53.46, 10.52],
    fallbackMunicipalities: ["Drage", "Marschacht", "Tespe"],
    defaultVisible: true,
    municipalNoticeReference: "Bekanntmachung SG Elbmarsch",
  },
  {
    id: "bardowick",
    name: "Samtgemeinde Bardowick",
    shortLabel: "Bardowick",
    district: "Landkreis Lüneburg",
    osmName: "Samtgemeinde Bardowick",
    osmAdminLevel: "7",
    searchBbox: [53.24, 10.28, 53.4, 10.52],
    fallbackMunicipalities: [
      "Bardowick",
      "Barum",
      "Handorf",
      "Mechtersen",
      "Radbruch",
      "Vögelsen",
      "Wittorf",
    ],
    defaultVisible: true,
  },
  {
    id: "scharnebeck",
    name: "Samtgemeinde Scharnebeck",
    shortLabel: "Scharnebeck",
    district: "Landkreis Lüneburg",
    osmName: "Samtgemeinde Scharnebeck",
    osmAdminLevel: "7",
    searchBbox: [53.22, 10.44, 53.41, 10.72],
    fallbackMunicipalities: [
      "Artlenburg",
      "Brietlingen",
      "Echem",
      "Hittbergen",
      "Hohnstorf (Elbe)",
      "Lüdersburg",
      "Rullstorf",
      "Scharnebeck",
    ],
    defaultVisible: true,
  },
] as const;

export const REGION_BY_ID: Readonly<Record<RegionId, RegionConfig>> =
  REGIONS.reduce(
    (acc, region) => ({
      ...acc,
      [region.id]: region,
    }),
    {} as Record<RegionId, RegionConfig>,
  );

export function isRegionId(value: unknown): value is RegionId {
  return typeof value === "string" && Object.hasOwn(REGION_BY_ID, value);
}

function formatGermanConjunction(items: readonly string[]): string {
  if (items.length === 0) {
    return "";
  }
  if (items.length === 1) {
    return items[0]!;
  }
  const head = items.slice(0, -1).join(", ");
  const last = items[items.length - 1]!;
  return `${head} & ${last}`;
}

export const COMBINED_REGIONS_SHORT_LABEL: string = formatGermanConjunction(
  REGIONS.map((r) => r.shortLabel),
);

export const COMBINED_REGIONS_FULL_LABEL: string = `Samtgemeinden ${COMBINED_REGIONS_SHORT_LABEL}`;
