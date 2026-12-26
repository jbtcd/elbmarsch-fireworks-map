/**
 * Federal state (Bundesland) registry for Germany-wide multi-state scaling.
 * All 16 German federal states are registered with their official 2-digit
 * Amtlicher Regionalschlüssel (ARS) prefixes. Active map coverage is driven
 * dynamically by which states have populated catalogs under
 * `src/config/catalog/<state>.generated.json`.
 */

export const STATE_IDS = [
  "ni",
  "sh",
  "hh",
  "hb",
  "nw",
  "he",
  "rp",
  "bw",
  "by",
  "sl",
  "be",
  "bb",
  "mv",
  "sn",
  "st",
  "th",
] as const;

export type StateId = (typeof STATE_IDS)[number];

export interface StateConfig {
  readonly id: StateId;
  readonly name: string;
  readonly shortLabel: string;
  /** Two-digit official German Amtlicher Regionalschlüssel (ARS) state prefix. */
  readonly arsPrefix: string;
}

export const STATE_CONFIGS: readonly StateConfig[] = [
  {
    id: "ni",
    name: "Niedersachsen",
    shortLabel: "NI",
    arsPrefix: "03",
  },
  {
    id: "sh",
    name: "Schleswig-Holstein",
    shortLabel: "SH",
    arsPrefix: "01",
  },
  {
    id: "hh",
    name: "Freie und Hansestadt Hamburg",
    shortLabel: "HH",
    arsPrefix: "02",
  },
  {
    id: "hb",
    name: "Freie Hansestadt Bremen",
    shortLabel: "HB",
    arsPrefix: "04",
  },
  {
    id: "nw",
    name: "Nordrhein-Westfalen",
    shortLabel: "NW",
    arsPrefix: "05",
  },
  {
    id: "he",
    name: "Hessen",
    shortLabel: "HE",
    arsPrefix: "06",
  },
  {
    id: "rp",
    name: "Rheinland-Pfalz",
    shortLabel: "RP",
    arsPrefix: "07",
  },
  {
    id: "bw",
    name: "Baden-Württemberg",
    shortLabel: "BW",
    arsPrefix: "08",
  },
  {
    id: "by",
    name: "Freistaat Bayern",
    shortLabel: "BY",
    arsPrefix: "09",
  },
  {
    id: "sl",
    name: "Saarland",
    shortLabel: "SL",
    arsPrefix: "10",
  },
  {
    id: "be",
    name: "Berlin",
    shortLabel: "BE",
    arsPrefix: "11",
  },
  {
    id: "bb",
    name: "Brandenburg",
    shortLabel: "BB",
    arsPrefix: "12",
  },
  {
    id: "mv",
    name: "Mecklenburg-Vorpommern",
    shortLabel: "MV",
    arsPrefix: "13",
  },
  {
    id: "sn",
    name: "Freistaat Sachsen",
    shortLabel: "SN",
    arsPrefix: "14",
  },
  {
    id: "st",
    name: "Sachsen-Anhalt",
    shortLabel: "ST",
    arsPrefix: "15",
  },
  {
    id: "th",
    name: "Freistaat Thüringen",
    shortLabel: "TH",
    arsPrefix: "16",
  },
] as const;

export const STATE_BY_ID: Readonly<Record<StateId, StateConfig>> =
  STATE_CONFIGS.reduce(
    (acc, state) => ({
      ...acc,
      [state.id]: state,
    }),
    {} as Record<StateId, StateConfig>,
  );

export function isStateId(value: unknown): value is StateId {
  return typeof value === "string" && Object.hasOwn(STATE_BY_ID, value);
}

export function getStateById(
  stateId: StateId,
  states: readonly StateConfig[] = STATE_CONFIGS,
): StateConfig {
  const match = states.find((s) => s.id === stateId);
  if (!match) {
    throw new Error(`Unknown stateId: "${stateId}"`);
  }
  return match;
}
