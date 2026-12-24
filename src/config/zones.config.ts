import { COMBINED_REGIONS_SHORT_LABEL } from "@/config/regions.config";
import type {
  RadiusClassification,
  ZoneCategoryConfig,
  ZoneCategoryId,
} from "@/types/zones";

export const ZONE_CATEGORIES: readonly ZoneCategoryConfig[] = [
  {
    id: "thatch",
    label: "Reetdach- & Fachwerkhäuser",
    bufferMeters: 200,
    color: "#dc2626",
    fillOpacity: 0.34,
    reason:
      "Extrem hohe Brandgefahr durch Funkenflug; trockenes Reet und altes Holz entzünden sich sofort.",
    legalBasis: "§ 23 Abs. 1 1. SprengV (kommunale Bekanntmachungen beachten)",
    osmQueries: [
      '["roof:material"="thatch"]',
      '["building:architecture"="half-timbered"]',
    ],
    defaultVisible: true,
    radiusClassification: "municipal_notice",
    radiusOrigin:
      "200-m-Schutzabstand auf Basis von § 23 Abs. 1 1. SprengV und kommunalen Bekanntmachungen (ausgehend von der SG Elbmarsch einheitlich als Orientierungswert für alle drei Samtgemeinden dargestellt).",
  },
  {
    id: "fuel_biogas",
    label: "Tankstellen, Gas-/Öltanks & Biogasanlagen",
    bufferMeters: 200,
    color: "#ea580c",
    fillOpacity: 0.34,
    reason:
      "Akute Brand- und Explosionsgefahr durch leicht entzündliche Gase, Dämpfe und Kraftstoffe.",
    legalBasis: "§ 23 Abs. 1 1. SprengV (kommunale Bekanntmachungen beachten)",
    osmQueries: [
      '["amenity"="fuel"]',
      '["plant:source"="biomass"]',
      '["man_made"="storage_tank"]',
    ],
    defaultVisible: true,
    radiusClassification: "municipal_notice",
    radiusOrigin:
      "200-m-Schutzabstand rund um leicht entzündliche Kraftstoff-, Flüssiggas-, Öl- und Biogasanlagen (ausgehend von kommunalen Bekanntmachungen der SG Elbmarsch einheitlich als Orientierungswert dargestellt).",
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
    radiusClassification: "precautionary_buffer",
    radiusOrigin:
      "Vorsorglicher Orientierungsabstand ab der äußeren Werksgrenze gefahrstoffsensibler Betriebe (keine behördlich vermessene Sonderverbotszone).",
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
    radiusClassification: "guideline_proximity",
    radiusOrigin:
      "Konfigurierbarer Richtwert zur Darstellung der gesetzlichen „unmittelbaren Nähe“ (§ 23 Abs. 1 1. SprengV), für die das Gesetz keine feste Meterzahl vorgibt.",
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
    radiusClassification: "guideline_proximity",
    radiusOrigin:
      "Konfigurierbarer Richtwert für „unmittelbare Nähe“ (§ 23 Abs. 1 1. SprengV) zum Schutz historischer und brandempfindlicher Kirchenbauten.",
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
    radiusClassification: "guideline_proximity",
    radiusOrigin:
      "Konfigurierbarer Richtwert für „unmittelbare Nähe“ zum Schutz von Heu-/Strohlagern sowie von Nutz- und Weidetieren.",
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
    radiusClassification: "guideline_proximity",
    radiusOrigin:
      "Konfigurierbarer Richtwert für „unmittelbare Nähe“ bei begrünten Dächern mit im Winter oft trockener Vegetationsschicht.",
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
    radiusClassification: "original_area",
    radiusOrigin:
      "Darstellung direkt anhand der in OpenStreetMap kartierten Schutzgebiets-, Elbufer- und Waldflächen ohne zusätzlichen Puffer.",
  },
] as const;

export const ZONE_CATEGORY_BY_ID: Readonly<
  Record<ZoneCategoryId, ZoneCategoryConfig>
> = ZONE_CATEGORIES.reduce(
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

export function formatRadiusOriginDistance(bufferMeters: number): string {
  return bufferMeters > 0 ? `${bufferMeters} m` : "Originalfläche (0 m)";
}

export const RADIUS_CLASSIFICATION_LABELS: Readonly<
  Record<RadiusClassification, string>
> = {
  municipal_notice: "Bekanntmachung / 200-m-Orientierung",
  guideline_proximity: "Richtwert „unmittelbare Nähe“",
  precautionary_buffer: "Vorsorglicher Sicherheitsabstand",
  original_area: "Originalfläche ohne Zusatzpuffer",
} as const;

export interface GeneralRuleItem {
  readonly title: string;
  readonly description: string;
}

export interface RadiusMethodologyItem {
  readonly title: string;
  readonly description: string;
}

export const GERMAN_UI_COPY = {
  siteTitle: "Feuerwerksverbotszonen",
  siteSubtitle: `Samtgemeinden ${COMBINED_REGIONS_SHORT_LABEL}`,
  metaDescription:
    "Private, interaktive Orientierungskarte der Feuerwerksverbotszonen (Kategorie F2) in den Samtgemeinden Elbmarsch, Bardowick und Scharnebeck auf Basis von OpenStreetMap.",
  privateProjectShortNote:
    "Privates Projekt – keine offizielle Karte der Samtgemeinden",
  legendTitle: "Legende",
  legendShowAll: "Alle einblenden",
  legendHideAll: "Alle ausblenden",
  legendExpandAria: "Legende ein- oder ausklappen",
  infoButtonLabel: "Hinweise & Regeln",
  resetViewLabel: `Gesamtansicht zurücksetzen (${COMBINED_REGIONS_SHORT_LABEL})`,
  resetViewButtonText: "Gesamtansicht",
  regionJumpAllLabel: "Alle",
  regionJumpAriaLabel: "Kartenausschnitt nach Samtgemeinde auswählen",
  loadingLabel: "Kartendaten werden geladen…",
  errorLabel: "Kartendaten konnten nicht geladen werden.",
  tooltipHeaderSingle: "Feuerwerksverbot (Kat. F2)",
  tooltipHeaderMultiple: "Mehrere Verbotsgründe aktiv",
  bottomSheetCloseLabel: "Schließen",
  modalTitle: "Hinweise & Regeln zum Feuerwerk",
  modalTabGeneral: "Allgemein & Regeln",
  modalTabRadii: "Herkunft der Radien",
  modalTabListAriaLabel: "Abschnitte im Hinweisdialog",
  privateProjectHeading: "Privates Projekt – kein offizielles Angebot",
  privateProjectText:
    "Diese Karte ist ein privates, nicht-kommerzielles Informationsprojekt. Es besteht keinerlei Verbindung, Beauftragung oder Freigabe durch die Samtgemeinde Elbmarsch, die Samtgemeinde Bardowick oder die Samtgemeinde Scharnebeck (noch deren Mitgliedsgemeinden oder die Landkreise Harburg und Lüneburg). Rechtsverbindliche Auskünfte erteilen ausschließlich die jeweiligen amtlichen Bekanntmachungen sowie die zuständigen Ordnungsämter.",
  modalRulesHeading: "Allgemeine Vorschriften (Kategorie F2)",
  modalDataHeading: "Datenstand & Quelle",
  modalDataUpdatedPrefix: "Letzte Aktualisierung der OSM-Geodaten:",
  modalDataFallbackDate: "Unbekannt",
  modalDisclaimerHeading: "Wichtiger Hinweis zur Vollständigkeit",
  modalDisclaimerText:
    "Unverbindliche Orientierungskarte auf Basis von OpenStreetMap – kein Anspruch auf Vollständigkeit, insbesondere bei privaten Reetdächern, Fachwerkhäusern oder Gastanks.",
  modalPrecautionaryNote:
    "Als „Richtwert / vorsorglicher Sicherheitsabstand“ ausgewiesene Bereiche (etwa rund um Chemie- und gefahrstoffsensible Industrieanlagen) stellen vorsorgliche Orientierungsabstände nach § 23 Abs. 1 1. SprengV dar und keine behördlich vermessenen Sonderverbotszonen.",
  feedbackHeading: "Fehlende oder falsche Fläche aufgefallen?",
  feedbackDescription:
    "Fehlende Reetdächer, Gastanks, Ställe oder veraltete Einträge in den Samtgemeinden Elbmarsch, Bardowick und Scharnebeck können über GitHub gemeldet werden (kostenloses GitHub-Konto erforderlich). Bitte veröffentlichen Sie dabei keine personenbezogenen Daten wie Namen oder Telefonnummern von Eigentümern oder Anwohnern.",
  feedbackCompactText:
    "Fehlende oder fehlerhafte Zone entdeckt? Jetzt auf GitHub melden",
  feedbackButtonLabel: "Fläche auf GitHub melden",
  radiiIntroHeading: "Wie kommen die dargestellten Abstände zustande?",
  radiiIntroLead:
    "Die auf dieser Karte gezeigten Radien und Flächen für die Samtgemeinden Elbmarsch, Bardowick und Scharnebeck setzen sich aus vier Kategorietypen zusammen:",
  radiiMethodologyItems: [
    {
      title: "1. Explizite Abstandsangaben (200 m)",
      description:
        "Schutzabstände auf Grundlage von § 23 Abs. 1 1. SprengV und kommunalen Bekanntmachungen (z. B. rund um Reetdach- und Fachwerkhäuser sowie Tankstellen, Gas-/Öltanks und Biogasanlagen). Der 200-m-Wert wurde ausgehend von Bekanntmachungen der SG Elbmarsch konfiguriert und wird zur einheitlichen Orientierung auch für Bardowick und Scharnebeck angewendet.",
    },
    {
      title: "2. Konfigurierbare Richtwerte für „unmittelbare Nähe“",
      description:
        "Da § 23 Abs. 1 1. SprengV für viele geschützte Einrichtungen (z. B. Kirchen, Krankenhäuser, Kinder- und Altersheime, landwirtschaftliche Scheunen/Ställe oder Gründächer) keine feste Meterzahl nennt, nutzt diese Karte nachvollziehbare, zentral konfigurierbare Orientierungsradien.",
    },
    {
      title: "3. Vorsorglicher Sicherheitsabstand (z. B. Chemie-/Industrieanlagen)",
      description:
        "Vorsorglicher Orientierungspuffer rund um besonders brand- und gefahrstoffsensible Produktions- und Lagerstandorte. Dies stellt keine behördlich vermessene Verbotszone und keine Aussage über eine bestimmte Einstufung nach Störfall-Verordnung (Seveso) dar.",
    },
    {
      title: "4. Originalfläche ohne zusätzlichen Puffer (0 m)",
      description:
        "Naturschutzgebiete, geschützte Elbuferbereiche und Waldflächen werden direkt anhand ihrer kartierten Flächengrenzen ohne zusätzlichen Außenpuffer dargestellt.",
    },
  ] satisfies readonly RadiusMethodologyItem[],
  radiiCategoriesHeading: "Übersicht aller Kategorien & Radien",
  radiiProvenanceHeading: "Datenherkunft & Grenzen der Darstellung",
  radiiProvenanceText:
    "Alle Geometrien werden zur Bauzeit automatisiert aus OpenStreetMap (über die Overpass API) abgerufen, mithilfe von Turf.js gepuffert und zusammengeführt sowie bei Bedarf durch manuell gepflegte statische GeoJSON-Dateien ergänzt. Da OpenStreetMap ein Gemeinschaftsprojekt ist, können insbesondere private Flüssiggastanks, neu eingedeckte Reetdächer oder bauliche Änderungen fehlen oder veraltet sein.",
  modalCloseButton: "Verstanden",
  generalRules: [
    {
      title: "Zeitraum",
      description:
        "Das Abbrennen pyrotechnischer Gegenstände der Kategorie F2 ist bundesweit ausschließlich am 31. Dezember und am 1. Januar gestattet.",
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
      title: "Bußgeld & örtliche Regelungen",
      description:
        "Verstöße gegen die Abbrennverbote nach § 23 Abs. 1 1. SprengV stellen eine Ordnungswidrigkeit dar (in Bekanntmachungen der SG Elbmarsch wird z. B. auf Bußgelder bis zu 1.000 € hingewiesen; die konkrete Bußgeldpraxis und örtliche Regelungen richten sich nach der jeweils zuständigen Kommune bzw. Behörde).",
    },
  ] satisfies readonly GeneralRuleItem[],
} as const;
