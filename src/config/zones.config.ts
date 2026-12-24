import type { ZoneCategoryConfig, ZoneCategoryId } from "@/types/zones";

export const ZONE_CATEGORIES: readonly ZoneCategoryConfig[] = [
  {
    id: "thatch",
    label: "Reetdach- & Fachwerkhäuser",
    bufferMeters: 200,
    color: "#dc2626",
    fillOpacity: 0.34,
    reason:
      "Extrem hohe Brandgefahr durch Funkenflug; trockenes Reet und altes Holz entzünden sich sofort.",
    legalBasis: "§ 23 Abs. 1 1. SprengV / Bekanntmachung SG Elbmarsch",
    osmQueries: [
      '["roof:material"="thatch"]',
      '["building:architecture"="half-timbered"]',
    ],
    defaultVisible: true,
  },
  {
    id: "fuel_biogas",
    label: "Tankstellen, Gas-/Öltanks & Biogasanlagen",
    bufferMeters: 200,
    color: "#ea580c",
    fillOpacity: 0.34,
    reason:
      "Akute Brand- und Explosionsgefahr durch leicht entzündliche Gase, Dämpfe und Kraftstoffe.",
    legalBasis: "§ 23 Abs. 1 1. SprengV / Bekanntmachung SG Elbmarsch",
    osmQueries: [
      '["amenity"="fuel"]',
      '["plant:source"="biomass"]',
      '["man_made"="storage_tank"]',
    ],
    defaultVisible: true,
  },
  {
    id: "chemical_industrial",
    label: "Chemie- & gefahrstoffsensible Industrieanlagen",
    bufferMeters: 200,
    color: "#7c3aed",
    fillOpacity: 0.35,
    reason:
      "Vorsorglicher Sicherheitsabstand rund um besonders brand- und gefahrstoffsensible Produktions- und Lageranlagen (Risiko durch Funkenflug, Rohrleitungen und Außenlager).",
    legalBasis:
      "§ 23 Abs. 1 1. SprengV (Richtwert / vorsorglicher Sicherheitsabstand)",
    osmQueries: [
      '["industrial"="chemical"]',
      '["man_made"="works"]["product"~"chemical",i]',
      '["man_made"="works"]["industrial"="chemical"]',
    ],
    defaultVisible: true,
  },
  {
    id: "sensitive_facilities",
    label: "Krankenhäuser, Kinder- & Altersheime",
    bufferMeters: 100,
    color: "#db2777",
    fillOpacity: 0.3,
    reason:
      "Schutz kranker, ruhebedürftiger und mobilitätseingeschränkter Personen vor Panik und Brandgefahr.",
    legalBasis: "§ 23 Abs. 1 1. SprengV",
    osmQueries: [
      '["amenity"~"^(hospital|kindergarten|nursing_home|social_facility)$"]',
    ],
    defaultVisible: true,
  },
  {
    id: "church",
    label: "Kirchen",
    bufferMeters: 100,
    color: "#2563eb",
    fillOpacity: 0.3,
    reason:
      "Schutz historischer, brandempfindlicher Bausubstanz sowie Wahrung der Ruhe.",
    legalBasis: "§ 23 Abs. 1 1. SprengV",
    osmQueries: ['["amenity"="place_of_worship"]'],
    defaultVisible: true,
  },
  {
    id: "agriculture",
    label: "Ställe, Scheunen & landwirtschaftliche Betriebe",
    bufferMeters: 100,
    color: "#ca8a04",
    fillOpacity: 0.28,
    reason:
      "Hohe Brandlast durch Heu und Stroh sowie Schutz von Nutz- und Weidetieren vor Panik.",
    legalBasis: "§ 23 Abs. 1 1. SprengV / Tierschutz",
    osmQueries: [
      '["building"~"^(barn|farm_auxiliary|cowshed|stable)$"]',
      '["landuse"="farmyard"]',
    ],
    defaultVisible: true,
  },
  {
    id: "green_roof",
    label: "Häuser mit Gründach",
    bufferMeters: 50,
    color: "#0d9488",
    fillOpacity: 0.32,
    reason:
      "Trockene Vegetation auf dem Dach bietet eine leichte Zündfläche für Funken und Raketenreste.",
    legalBasis: "§ 23 Abs. 1 1. SprengV (brandempfindliches Gebäude)",
    osmQueries: [
      '["roof:material"~"^(grass|plants)$"]',
      '["roof:green"="yes"]',
    ],
    defaultVisible: true,
  },
  {
    id: "nature_reserve",
    label: "Naturschutzgebiete, Elbufer & Waldränder",
    bufferMeters: 0,
    color: "#16a34a",
    fillOpacity: 0.26,
    reason:
      "Schutz von Wildtieren und Rastvögeln sowie Vermeidung von Schilf- und Vegetationsbränden.",
    legalBasis: "Naturschutz- & Waldrecht",
    osmQueries: [
      '["boundary"="protected_area"]',
      '["leisure"="nature_reserve"]',
      '["landuse"="forest"]',
      '["natural"="wood"]',
    ],
    defaultVisible: true,
  },
] as const;

export const ZONE_CATEGORY_BY_ID: Readonly<Record<ZoneCategoryId, ZoneCategoryConfig>> =
  ZONE_CATEGORIES.reduce(
    (acc, category) => ({
      ...acc,
      [category.id]: category,
    }),
    {} as Record<ZoneCategoryId, ZoneCategoryConfig>,
  );

export function isZoneCategoryId(value: unknown): value is ZoneCategoryId {
  return typeof value === "string" && Object.hasOwn(ZONE_CATEGORY_BY_ID, value);
}

export function formatLegendDistance(bufferMeters: number): string {
  return bufferMeters > 0 ? `${bufferMeters} m` : "Fläche";
}

export function formatTooltipDistance(bufferMeters: number): string {
  return bufferMeters > 0 ? `${bufferMeters} m` : "Schutzfläche";
}

export interface GeneralRuleItem {
  readonly title: string;
  readonly description: string;
}

export const GERMAN_UI_COPY = {
  siteTitle: "Feuerwerksverbotszonen Samtgemeinde Elbmarsch",
  siteSubtitle: "Drage · Marschacht · Tespe",
  metaDescription:
    "Interaktive Orientierungskarte der Feuerwerksverbotszonen (Kategorie F2) in der Samtgemeinde Elbmarsch (Drage, Marschacht und Tespe) auf Basis von OpenStreetMap.",
  legendTitle: "Legende",
  legendShowAll: "Alle einblenden",
  legendHideAll: "Alle ausblenden",
  legendExpandAria: "Legende ein- oder ausklappen",
  infoButtonLabel: "Hinweise & Regeln",
  resetViewLabel: "Ansicht zurücksetzen",
  loadingLabel: "Kartendaten werden geladen…",
  errorLabel: "Kartendaten konnten nicht geladen werden.",
  tooltipHeaderSingle: "Feuerwerksverbot (Kat. F2)",
  tooltipHeaderMultiple: "Mehrere Verbotsgründe aktiv",
  bottomSheetCloseLabel: "Schließen",
  modalTitle: "Hinweise & Regeln zum Feuerwerk",
  modalRulesHeading: "Allgemeine Vorschriften (Kategorie F2)",
  modalDataHeading: "Datenstand & Quelle",
  modalDataUpdatedPrefix: "Letzte Aktualisierung der OSM-Geodaten:",
  modalDataFallbackDate: "Unbekannt",
  modalDisclaimerHeading: "Wichtiger Hinweis zur Vollständigkeit",
  modalDisclaimerText:
    "Unverbindliche Orientierungskarte auf Basis von OpenStreetMap – kein Anspruch auf Vollständigkeit, insbesondere bei privaten Reetdächern, Fachwerkhäusern oder Gastanks.",
  modalPrecautionaryNote:
    "Als „Richtwert / vorsorglicher Sicherheitsabstand“ ausgewiesene Bereiche (etwa rund um Chemie- und gefahrstoffsensible Industrieanlagen) stellen vorsorgliche Orientierungsabstände nach § 23 Abs. 1 1. SprengV dar und keine behördlich vermessenen Sonderverbotszonen.",
  modalCloseButton: "Verstanden",
  generalRules: [
    {
      title: "Zeitraum",
      description:
        "Das Abbrennen pyrotechnischer Gegenstände der Kategorie F2 ist ausschließlich am 31. Dezember und am 1. Januar gestattet.",
    },
    {
      title: "Mindestalter",
      description:
        "Feuerwerkskörper der Kategorie F2 dürfen nur von Personen ab vollendetem 18. Lebensjahr verwendet werden.",
    },
    {
      title: "Zulassung & Sicherheit",
      description:
        "Es dürfen nur geprüfte Feuerwerkskörper mit gültiger CE-Kennzeichnung, Registriernummer und deutscher Gebrauchsanleitung gezündet werden.",
    },
    {
      title: "Entsorgungspflicht",
      description:
        "Abgebrannte Feuerwerksreste müssen nach dem Auskühlen vollständig eingesammelt und ordnungsgemäß über den Restmüll entsorgt werden.",
    },
    {
      title: "Bußgeld bei Verstößen",
      description:
        "Verstöße gegen die Abbrennverbote stellen eine Ordnungswidrigkeit dar und können gemäß Bekanntmachung mit einem Bußgeld von bis zu 1.000 € geahndet werden.",
    },
  ] satisfies readonly GeneralRuleItem[],
} as const;
