/**
 * Thin, argument-array wrapper around `tippecanoe` for generating PMTiles v3
 * vector tile archives directly from newline-delimited GeoJSONSeq files.
 *
 * Uses `Bun.spawn` with explicit argument arrays (never shell string interpolation).
 */

import { open, stat } from "node:fs/promises";
import { gunzipSync } from "node:zlib";

export interface PmTilesLayerStatAttribute {
  readonly attribute: string;
  readonly count: number;
  readonly type: string;
  readonly values?: readonly (string | number | boolean)[];
}

export interface PmTilesLayerStats {
  readonly layer: string;
  readonly count: number;
  readonly geometry?: string;
  readonly attributeCount?: number;
  readonly attributes?: readonly PmTilesLayerStatAttribute[];
}

export interface PmTilesMetadataJson {
  readonly name?: string;
  readonly format?: string;
  readonly vector_layers?: readonly {
    readonly id: string;
    readonly minzoom?: number;
    readonly maxzoom?: number;
    readonly fields?: Readonly<Record<string, string>>;
  }[];
  readonly tilestats?: {
    readonly layerCount: number;
    readonly layers: readonly PmTilesLayerStats[];
  };
}

export interface PmTilesInspectionSummary {
  readonly fileSizeBytes: number;
  readonly specVersion: number;
  readonly minZoom: number;
  readonly maxZoom: number;
  readonly addressedTilesCount: number;
  readonly tileEntriesCount: number;
  readonly tileContentsCount: number;
  readonly tileType: number;
  readonly metadata: PmTilesMetadataJson;
}

/**
 * Reads a PMTiles v3 binary header (127 bytes) and decompresses its embedded
 * JSON metadata block (containing `vector_layers` and `tilestats`) using only
 * built-in Node/Bun primitives (`node:fs/promises` + `node:zlib`).
 */
export async function inspectPmTilesArchive(
  pmTilesPath: string,
): Promise<PmTilesInspectionSummary> {
  const fileInfo = await stat(pmTilesPath);
  const handle = await open(pmTilesPath, "r");

  try {
    const headerBuf = Buffer.alloc(127);
    const { bytesRead } = await handle.read(headerBuf, 0, 127, 0);
    if (bytesRead < 127) {
      throw new Error(
        `Invalid PMTiles archive "${pmTilesPath}": file smaller than 127-byte header.`,
      );
    }

    const magic = headerBuf.subarray(0, 7).toString("ascii");
    if (magic !== "PMTiles") {
      throw new Error(
        `Invalid PMTiles magic in "${pmTilesPath}": expected "PMTiles", got ${JSON.stringify(magic)}.`,
      );
    }

    const specVersion = headerBuf.readUInt8(7);
    if (specVersion !== 3) {
      throw new Error(
        `Unsupported PMTiles spec version ${specVersion} in "${pmTilesPath}" (expected 3).`,
      );
    }

    const metadataOffset = Number(headerBuf.readBigUInt64LE(24));
    const metadataLength = Number(headerBuf.readBigUInt64LE(32));
    const addressedTilesCount = Number(headerBuf.readBigUInt64LE(72));
    const tileEntriesCount = Number(headerBuf.readBigUInt64LE(80));
    const tileContentsCount = Number(headerBuf.readBigUInt64LE(88));
    const internalCompression = headerBuf.readUInt8(97);
    const tileType = headerBuf.readUInt8(99);
    const minZoom = headerBuf.readUInt8(100);
    const maxZoom = headerBuf.readUInt8(101);

    let metadata: PmTilesMetadataJson = {};
    if (metadataLength > 0) {
      const metaBuf = Buffer.alloc(metadataLength);
      await handle.read(metaBuf, 0, metadataLength, metadataOffset);
      const rawJsonBuf =
        internalCompression === 2 ? gunzipSync(metaBuf) : metaBuf;
      metadata = JSON.parse(
        rawJsonBuf.toString("utf8"),
      ) as PmTilesMetadataJson;
    }

    return {
      fileSizeBytes: fileInfo.size,
      specVersion,
      minZoom,
      maxZoom,
      addressedTilesCount,
      tileEntriesCount,
      tileContentsCount,
      tileType,
      metadata,
    };
  } finally {
    await handle.close();
  }
}

export interface TippecanoeResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly outputBytes: number;
}

export async function runTippecanoeCommand(
  args: readonly string[],
  label: string,
): Promise<{ readonly stdout: string; readonly stderr: string }> {
  const proc = Bun.spawn(["tippecanoe", ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (exitCode !== 0) {
    const details = stderr.trim() || stdout.trim() || `exit code ${exitCode}`;
    throw new Error(`tippecanoe command failed (${label}): ${details}`);
  }

  return { stdout, stderr };
}

/**
 * Verifies that `tippecanoe` (Felt fork with native `.pmtiles` output) is
 * installed and accessible on `PATH`.
 */
export async function verifyTippecanoeInstalled(): Promise<string> {
  try {
    const { stdout, stderr } = await runTippecanoeCommand(
      ["--version"],
      "version check",
    );
    const combined = `${stdout}\n${stderr}`.trim();
    const firstLine = combined.split(/\r?\n/)[0]?.trim() ?? "tippecanoe";
    return firstLine;
  } catch {
    console.error(
      [
        "Error: `tippecanoe` is required to generate Hybrid PMTiles archives, but it was not found on PATH.",
        "",
        "Please install tippecanoe (Felt fork with native PMTiles output) and re-run `bun run build:data`:",
        "  - macOS (Homebrew):  brew install osmium-tool tippecanoe",
        "  - Ubuntu / Debian:   sudo apt-get update && sudo apt-get install -y osmium-tool build-essential libsqlite3-dev zlib1g-dev && git clone --depth=1 https://github.com/felt/tippecanoe.git /tmp/tippecanoe && make -C /tmp/tippecanoe -j && sudo make -C /tmp/tippecanoe install",
        "",
      ].join("\n"),
    );
    process.exit(1);
  }
}

export interface BuildZonesPmTilesOptions {
  readonly inputGeoJsonSeqPaths: readonly string[];
  readonly outputPmTilesPath: string;
  readonly minZoom?: number;
  readonly maxZoom?: number;
}

/**
 * Builds `zones.pmtiles` containing a single `zones` vector tile layer with
 * strictly preserved `{ regionId, categoryId }` attributes.
 *
 * Uses `--coalesce` (which merges features ONLY when attributes match identically)
 * rather than unconstrained attribute-dropping coalescing so two distinct
 * categories or regions can never lose their identity or merge together.
 */
export async function buildZonesPmTiles(
  options: BuildZonesPmTilesOptions,
): Promise<TippecanoeResult> {
  const minZoom = options.minZoom ?? 9;
  const maxZoom = options.maxZoom ?? 14;

  const args: string[] = [
    "-q",
    "-o",
    options.outputPmTilesPath,
    "--force",
    "-l",
    "zones",
    "-Z",
    String(minZoom),
    "-z",
    String(maxZoom),
    "-P",
    "--detect-shared-borders",
    "--simplification=6",
    "--simplification-at-maximum-zoom=2",
    "--coalesce",
    "--no-feature-limit",
    "--no-tile-size-limit",
    "--include=regionId",
    "--include=categoryId",
    ...options.inputGeoJsonSeqPaths,
  ];

  const { stdout, stderr } = await runTippecanoeCommand(
    args,
    "build zones.pmtiles",
  );
  const info = await stat(options.outputPmTilesPath);
  return {
    stdout,
    stderr,
    outputBytes: info.size,
  };
}

export interface AdminLayerInput {
  readonly layerName:
    | "regions"
    | "region_borders"
    | "district_borders"
    | "state_borders"
    | "boundary"
    | "mask";
  readonly geoJsonPath: string;
}

export interface BuildAdminPmTilesOptions {
  readonly layers: readonly AdminLayerInput[];
  readonly outputPmTilesPath: string;
  readonly minZoom?: number;
  readonly maxZoom?: number;
}

/**
 * Builds multi-layer `admin.pmtiles` containing `regions`, `region_borders`,
 * `district_borders`, `state_borders`, `boundary`, and `mask` layers.
 */
export async function buildAdminPmTiles(
  options: BuildAdminPmTilesOptions,
): Promise<TippecanoeResult> {
  const minZoom = options.minZoom ?? 4;
  const maxZoom = options.maxZoom ?? 12;

  const args: string[] = [
    "-q",
    "-o",
    options.outputPmTilesPath,
    "--force",
    "-Z",
    String(minZoom),
    "-z",
    String(maxZoom),
    "--detect-shared-borders",
    "--simplification=2",
    "--simplify-only-low-zooms",
    "--no-feature-limit",
    "--no-tile-size-limit",
    "--coalesce",
  ];

  for (const layer of options.layers) {
    args.push("-L", `${layer.layerName}:${layer.geoJsonPath}`);
  }

  const { stdout, stderr } = await runTippecanoeCommand(
    args,
    "build admin.pmtiles",
  );
  const info = await stat(options.outputPmTilesPath);
  return {
    stdout,
    stderr,
    outputBytes: info.size,
  };
}
