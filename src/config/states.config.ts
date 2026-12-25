/**
 * Federal state (Bundesland) registry for multi-state geographic scaling.
 * Bremen ("hb") is typed upfront so enclave inclusion/exclusion can be toggled
 * without refactoring downstream schemas.
 */

export const STATE_IDS = ["ni", "sh", "hh", "hb"] as const;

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
