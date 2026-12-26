import { createReadStream } from "node:fs";
import type { Feature, GeoJsonProperties, Geometry } from "geojson";

export type OsmTagOperator = "exists" | "=" | "!=" | "~" | "!~";

export interface OsmTagClause {
  readonly key: string;
  readonly operator: OsmTagOperator;
  readonly value?: string;
  readonly caseInsensitive: boolean;
}

export interface ParsedOsmSelector {
  readonly raw: string;
  readonly clauses: readonly OsmTagClause[];
}

export type OsmElementType = "node" | "way" | "relation";

export interface OsmGeoJsonSeqFeature {
  readonly osmType: OsmElementType | null;
  readonly osmId: number | null;
  readonly osmKey: string | null;
  readonly properties: Readonly<Record<string, unknown>>;
  readonly feature: Feature<Geometry, GeoJsonProperties>;
}

export type OsmTagPredicate = (
  props: Readonly<Record<string, unknown>>,
) => boolean;

const CLAUSE_REGEX =
  /^\[\s*"([^"]+)"\s*(?:(=|!=|~|!~)\s*"([^"]*)"\s*(?:,\s*(i))?)?\s*\]/;

const SIMPLE_LITERAL_VALUE_REGEX = /^[A-Za-z0-9_:\- ]+$/;
const ANCHORED_GROUP_REGEX = /^\^\(([^()]+)\)\$$/;
const ANCHORED_SINGLE_REGEX = /^\^([A-Za-z0-9_:\- ]+)\$$/;
const OSM_ID_STRING_REGEX = /^(node|way|relation)\/(-?\d+)$/;

/**
 * Parses an Overpass-style tag selector string such as:
 *   `["roof:material"="thatch"]`
 *   `["amenity"~"^(hospital|kindergarten)$"]`
 *   `["man_made"="works"]["product"~"chemical",i]`
 */
export function parseOsmSelector(selector: string): ParsedOsmSelector {
  let remaining = selector.trim();
  if (!remaining.startsWith("[")) {
    throw new Error(
      `Invalid OSM tag selector ${JSON.stringify(selector)}: expected selector starting with "[".`,
    );
  }

  const clauses: OsmTagClause[] = [];

  while (remaining.length > 0) {
    const match = CLAUSE_REGEX.exec(remaining);
    if (!match) {
      throw new Error(
        `Invalid OSM tag selector ${JSON.stringify(selector)}: could not parse remaining fragment ${JSON.stringify(remaining)}.`,
      );
    }

    const key = match[1]!;
    const rawOperator = match[2];
    const value = match[3];
    const caseInsensitive = match[4] === "i";

    if (!rawOperator) {
      clauses.push({
        key,
        operator: "exists",
        caseInsensitive: false,
      });
    } else if (
      rawOperator === "=" ||
      rawOperator === "!=" ||
      rawOperator === "~" ||
      rawOperator === "!~"
    ) {
      clauses.push({
        key,
        operator: rawOperator,
        value: value ?? "",
        caseInsensitive,
      });
    } else {
      throw new Error(
        `Unsupported operator ${JSON.stringify(rawOperator)} in selector ${JSON.stringify(selector)}.`,
      );
    }

    remaining = remaining.slice(match[0].length).trim();
  }

  if (clauses.length === 0) {
    throw new Error(
      `Invalid OSM tag selector ${JSON.stringify(selector)}: no tag clauses found.`,
    );
  }

  return {
    raw: selector,
    clauses,
  };
}

/**
 * Compiles an Overpass-style tag selector into an exact predicate over a
 * GeoJSON feature's `properties` dictionary.
 */
export function compileOsmSelector(selector: string): OsmTagPredicate {
  const parsed = parseOsmSelector(selector);

  const clausePredicates: readonly OsmTagPredicate[] = parsed.clauses.map(
    (clause) => {
      const { key, operator, value = "", caseInsensitive } = clause;

      if (operator === "exists") {
        return (props) => {
          const actual = props[key];
          return typeof actual === "string" && actual.length > 0;
        };
      }

      if (operator === "=") {
        if (caseInsensitive) {
          const expectedLower = value.toLowerCase();
          return (props) => {
            const actual = props[key];
            return (
              typeof actual === "string" &&
              actual.toLowerCase() === expectedLower
            );
          };
        }
        return (props) => props[key] === value;
      }

      if (operator === "!=") {
        if (caseInsensitive) {
          const excludedLower = value.toLowerCase();
          return (props) => {
            const actual = props[key];
            return (
              typeof actual !== "string" ||
              actual.toLowerCase() !== excludedLower
            );
          };
        }
        return (props) => props[key] !== value;
      }

      const regex = new RegExp(value, caseInsensitive ? "i" : "");
      if (operator === "~") {
        return (props) => {
          const actual = props[key];
          return typeof actual === "string" && regex.test(actual);
        };
      }

      // operator === "!~"
      return (props) => {
        const actual = props[key];
        return typeof actual !== "string" || !regex.test(actual);
      };
    },
  );

  return (props) => clausePredicates.every((fn) => fn(props));
}

export function matchesOsmSelector(
  selector: string,
  props: Readonly<Record<string, unknown>>,
): boolean {
  return compileOsmSelector(selector)(props);
}

function isSafeOsmiumKey(key: string): boolean {
  return (
    key.length > 0 &&
    !key.includes(",") &&
    !key.includes("=") &&
    !key.includes("/") &&
    !key.includes("*") &&
    !key.includes("!")
  );
}

function isSafeOsmiumValue(value: string): boolean {
  return (
    value.length > 0 &&
    !value.includes(",") &&
    !value.startsWith("*") &&
    !value.endsWith("*")
  );
}

/**
 * Recognizes exact, case-sensitive anchored literal alternations such as
 * `^(hospital|kindergarten|nursing_home|social_facility)$` so Stage 1
 * `osmium tags-filter` can emit `nwr/amenity=hospital,kindergarten,...`
 * instead of pulling in every object with key `amenity` or `building`.
 */
function tryExtractExactLiteralAlternation(
  pattern: string,
  caseInsensitive: boolean,
): readonly string[] | null {
  if (caseInsensitive) {
    return null;
  }

  const singleMatch = ANCHORED_SINGLE_REGEX.exec(pattern);
  if (singleMatch?.[1] && isSafeOsmiumValue(singleMatch[1])) {
    return [singleMatch[1]];
  }

  const groupMatch = ANCHORED_GROUP_REGEX.exec(pattern);
  if (!groupMatch?.[1]) {
    return null;
  }

  const alternatives = groupMatch[1].split("|");
  if (alternatives.length === 0) {
    return null;
  }

  for (const alt of alternatives) {
    if (!SIMPLE_LITERAL_VALUE_REGEX.test(alt) || !isSafeOsmiumValue(alt)) {
      return null;
    }
  }

  return alternatives;
}

/**
 * Derives a single guaranteed-superset `osmium tags-filter` expression for an
 * Overpass-style selector.
 *
 * Because compound selectors use AND semantics (`[c1][c2]`), every clause must
 * hold on any matching object. Picking the most selective representable clause
 * keeps Stage 1 output compact while never dropping a valid match.
 */
export function deriveOsmiumTagsFilterForSelector(selector: string): string {
  const parsed = parseOsmSelector(selector);

  // Priority 1: exact equality `["k"="v"]` (case-sensitive) with osmium-safe value
  for (const clause of parsed.clauses) {
    if (
      clause.operator === "=" &&
      !clause.caseInsensitive &&
      isSafeOsmiumKey(clause.key) &&
      clause.value !== undefined &&
      isSafeOsmiumValue(clause.value)
    ) {
      return `nwr/${clause.key}=${clause.value}`;
    }
  }

  // Priority 2: anchored case-sensitive literal alternation `["k"~"^(a|b)$"]`
  for (const clause of parsed.clauses) {
    if (
      clause.operator === "~" &&
      isSafeOsmiumKey(clause.key) &&
      clause.value !== undefined
    ) {
      const literals = tryExtractExactLiteralAlternation(
        clause.value,
        clause.caseInsensitive,
      );
      if (literals && literals.length > 0) {
        return `nwr/${clause.key}=${literals.join(",")}`;
      }
    }
  }

  // Priority 3: key-presence superset on any positive clause (`=`, `~`, `exists`)
  for (const clause of parsed.clauses) {
    if (
      (clause.operator === "=" ||
        clause.operator === "~" ||
        clause.operator === "exists") &&
      isSafeOsmiumKey(clause.key)
    ) {
      return `nwr/${clause.key}`;
    }
  }

  // Priority 4: fallback to first safe key
  const firstSafe = parsed.clauses.find((clause) =>
    isSafeOsmiumKey(clause.key),
  );
  if (!firstSafe) {
    throw new Error(
      `Cannot derive osmium tags-filter expression for selector ${JSON.stringify(selector)}.`,
    );
  }
  return `nwr/${firstSafe.key}`;
}

/**
 * Builds a deduplicated, deterministic list of `osmium tags-filter` arguments
 * covering all configured Overpass-style selectors plus any explicit extra
 * filter expressions (e.g., `wr/boundary=administrative`).
 */
export function deriveOsmiumTagsFilterArgs(
  selectors: readonly string[],
  extraFilters: readonly string[] = [],
): readonly string[] {
  const unique = new Set<string>(extraFilters);
  for (const selector of selectors) {
    unique.add(deriveOsmiumTagsFilterForSelector(selector));
  }

  // If a broad key-only filter `nwr/<key>` is already present, drop narrower
  // `nwr/<key>=...` expressions for the same key to keep CLI args minimal.
  const broadKeys = new Set<string>();
  for (const expr of unique) {
    if (expr.startsWith("nwr/") && !expr.includes("=")) {
      broadKeys.add(expr.slice(4));
    }
  }

  const pruned: string[] = [];
  for (const expr of unique) {
    if (expr.startsWith("nwr/") && expr.includes("=")) {
      const key = expr.slice(4, expr.indexOf("="));
      if (broadKeys.has(key)) {
        continue;
      }
    }
    pruned.push(expr);
  }

  return pruned.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function isOsmElementType(value: unknown): value is OsmElementType {
  return value === "node" || value === "way" || value === "relation";
}

/**
 * Streams an RFC 8142 GeoJSONSeq / NDJSON file strictly split on ASCII LF
 * (`0x0A`). Unlike `node:readline`, this NEVER splits on Unicode U+2028
 * (Line Separator), U+2029 (Paragraph Separator), or bare CR inside valid
 * JSON string values emitted by `osmium export -f geojsonseq`.
 */
export async function* iterateLfLines(
  filePath: string,
): AsyncGenerator<string> {
  const stream = createReadStream(filePath);
  const chunks: Buffer[] = [];
  let totalCarryBytes = 0;

  for await (const rawChunk of stream) {
    const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
    let offset = 0;
    let nlIdx = chunk.indexOf(0x0a, offset);

    while (nlIdx !== -1) {
      const slice = chunk.subarray(offset, nlIdx);
      if (chunks.length === 0) {
        yield slice.toString("utf8");
      } else {
        chunks.push(slice);
        yield Buffer.concat(chunks, totalCarryBytes + slice.length).toString(
          "utf8",
        );
        chunks.length = 0;
        totalCarryBytes = 0;
      }
      offset = nlIdx + 1;
      nlIdx = chunk.indexOf(0x0a, offset);
    }

    if (offset < chunk.length) {
      const tail = chunk.subarray(offset);
      chunks.push(tail);
      totalCarryBytes += tail.length;
    }
  }

  if (chunks.length > 0) {
    yield Buffer.concat(chunks, totalCarryBytes).toString("utf8");
  }
}

/**
 * Parses a single line from an RFC 8142 GeoJSON Text Sequence (`geojsonseq`)
 * stream emitted by `osmium export -f geojsonseq`.
 *
 * Strips any leading `\u001e` record separator, skips blank lines, and extracts
 * OSM `@type` and `@id` metadata without colliding with real OSM `type`/`id` tags.
 */
export function parseGeoJsonSeqLine(
  rawLine: string,
): OsmGeoJsonSeqFeature | null {
  const stripped = rawLine.startsWith("\u001e") ? rawLine.slice(1) : rawLine;
  const trimmed = stripped.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const parsed: unknown = JSON.parse(trimmed);
  if (
    !parsed ||
    typeof parsed !== "object" ||
    (parsed as { readonly type?: unknown }).type !== "Feature"
  ) {
    return null;
  }

  const candidate = parsed as Feature<Geometry | null, GeoJsonProperties>;
  if (!candidate.geometry) {
    return null;
  }

  const props: Readonly<Record<string, unknown>> =
    candidate.properties && typeof candidate.properties === "object"
      ? (candidate.properties as Readonly<Record<string, unknown>>)
      : {};

  let osmType: OsmElementType | null = null;
  let osmId: number | null = null;

  if (isOsmElementType(props["@type"])) {
    osmType = props["@type"];
  }
  if (typeof props["@id"] === "number" && Number.isFinite(props["@id"])) {
    osmId = props["@id"];
  } else if (typeof props["@id"] === "string" && /^-?\d+$/.test(props["@id"])) {
    osmId = Number(props["@id"]);
  }

  if ((!osmType || osmId === null) && typeof candidate.id === "string") {
    const idMatch = OSM_ID_STRING_REGEX.exec(candidate.id);
    if (idMatch) {
      osmType = idMatch[1] as OsmElementType;
      osmId = Number(idMatch[2]);
    }
  }

  const osmKey = osmType && osmId !== null ? `${osmType}/${osmId}` : null;

  const feature: Feature<Geometry, GeoJsonProperties> = {
    type: "Feature",
    ...(osmKey ? { id: osmKey } : {}),
    properties: candidate.properties ?? {},
    geometry: candidate.geometry,
  };

  return {
    osmType,
    osmId,
    osmKey,
    properties: props,
    feature,
  };
}
