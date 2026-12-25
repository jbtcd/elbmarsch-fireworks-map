import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { GeofabrikExtractConfig } from "../../src/config/data-source.config";

export interface GeofabrikCacheOptions {
  readonly cacheDir: string;
  readonly offline: boolean;
  readonly forceDownload: boolean;
}

export interface ResolvedGeofabrikExtract {
  readonly config: GeofabrikExtractConfig;
  readonly filePath: string;
  readonly fileSizeBytes: number;
  readonly osmTimestamp: string | null;
  readonly md5: string | null;
  readonly downloaded: boolean;
}

interface ExtractCacheSidecar {
  readonly url: string;
  readonly md5?: string | null;
  readonly etag?: string | null;
  readonly lastModified?: string | null;
  readonly sizeBytes: number;
  readonly mtimeMs: number;
  readonly downloadedAt: string;
}

const USER_AGENT =
  "elbmarsch-fireworks-map/4.0 (Geofabrik PBF + osmium-tool static geodata pipeline)";
const MD5_HEX_REGEX = /^([0-9a-fA-F]{32})\b/;

/**
 * Spawns `osmium` directly with an argument array (never via shell interpolation).
 */
export async function runOsmiumCommand(
  args: readonly string[],
  label: string,
): Promise<{ readonly stdout: string; readonly stderr: string }> {
  const proc = Bun.spawn(["osmium", ...args], {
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
    throw new Error(`osmium command failed (${label}): ${details}`);
  }

  return { stdout, stderr };
}

/**
 * Verifies that `osmium-tool` is installed and accessible on `PATH`.
 * Exits cleanly with clear macOS / Ubuntu installation instructions if missing.
 */
export async function verifyOsmiumInstalled(): Promise<string> {
  try {
    const { stdout } = await runOsmiumCommand(["--version"], "version check");
    const firstLine = stdout.split(/\r?\n/)[0]?.trim() ?? "osmium";
    return firstLine;
  } catch {
    console.error(
      [
        "Error: `osmium` (osmium-tool) is required to build geodata from Geofabrik .osm.pbf extracts, but it was not found on PATH.",
        "",
        "Please install osmium-tool and re-run `bun run build:data`:",
        "  - macOS (Homebrew):  brew install osmium-tool",
        "  - Ubuntu / Debian:   sudo apt-get update && sudo apt-get install -y osmium-tool",
        "",
      ].join("\n"),
    );
    process.exit(1);
  }
}

/**
 * Reads the OSM data snapshot timestamp from a `.osm.pbf` header using `osmium fileinfo`.
 */
export async function readOsmPbfTimestamp(
  pbfPath: string,
): Promise<string | null> {
  const candidates = [
    "header.option.timestamp",
    "header.option.osmosis_replication_timestamp",
  ] as const;

  for (const field of candidates) {
    try {
      const { stdout } = await runOsmiumCommand(
        ["fileinfo", "-g", field, pbfPath],
        `fileinfo ${field}`,
      );
      const value = stdout.trim();
      if (value.length > 0) {
        return value;
      }
    } catch {
      // Try next header variable
    }
  }
  return null;
}

async function computeFileMd5(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("md5");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", (error) => reject(error));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

async function readSidecar(
  sidecarPath: string,
): Promise<ExtractCacheSidecar | null> {
  try {
    const raw = await readFile(sidecarPath, "utf8");
    const parsed = JSON.parse(raw) as Partial<ExtractCacheSidecar>;
    if (
      parsed &&
      typeof parsed.sizeBytes === "number" &&
      typeof parsed.mtimeMs === "number"
    ) {
      return {
        url: typeof parsed.url === "string" ? parsed.url : "",
        md5: typeof parsed.md5 === "string" ? parsed.md5 : null,
        etag: typeof parsed.etag === "string" ? parsed.etag : null,
        lastModified:
          typeof parsed.lastModified === "string" ? parsed.lastModified : null,
        sizeBytes: parsed.sizeBytes,
        mtimeMs: parsed.mtimeMs,
        downloadedAt:
          typeof parsed.downloadedAt === "string" ? parsed.downloadedAt : "",
      };
    }
  } catch {
    // Missing or unreadable sidecar
  }
  return null;
}

async function writeSidecar(
  sidecarPath: string,
  sidecar: ExtractCacheSidecar,
): Promise<void> {
  await writeFile(sidecarPath, `${JSON.stringify(sidecar, null, 2)}\n`, "utf8");
}

async function fetchRemoteMd5(md5Url: string): Promise<string | null> {
  try {
    const response = await fetch(md5Url, {
      headers: { "User-Agent": USER_AGENT },
    });
    if (!response.ok) {
      return null;
    }
    const text = (await response.text()).trim();
    const match = MD5_HEX_REGEX.exec(text);
    return match?.[1]?.toLowerCase() ?? null;
  } catch {
    return null;
  }
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function streamDownloadWithMd5(
  response: Response,
  tmpPath: string,
): Promise<{ readonly bytesWritten: number; readonly md5: string }> {
  if (!response.body) {
    throw new Error("HTTP response has no readable body stream.");
  }

  const hash = createHash("md5");
  const writer = createWriteStream(tmpPath);
  let bytesWritten = 0;
  let streamError: Error | null = null;
  writer.on("error", (err) => {
    streamError = err;
  });

  const reader = response.body.getReader();

  try {
    while (true) {
      if (streamError) {
        throw streamError;
      }
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }

      hash.update(value);
      bytesWritten += value.byteLength;

      if (!writer.write(value)) {
        await new Promise<void>((resolve, reject) => {
          const onDrain = (): void => {
            writer.off("error", onError);
            resolve();
          };
          const onError = (err: Error): void => {
            writer.off("drain", onDrain);
            reject(err);
          };
          writer.once("drain", onDrain);
          writer.once("error", onError);
        });
      }
    }

    if (streamError) {
      throw streamError;
    }

    await new Promise<void>((resolve, reject) => {
      writer.end((err?: Error | null) => {
        if (err) reject(err);
        else resolve();
      });
    });

    return { bytesWritten, md5: hash.digest("hex") };
  } catch (error) {
    writer.destroy();
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function ensureSingleExtract(
  extract: GeofabrikExtractConfig,
  options: GeofabrikCacheOptions,
): Promise<ResolvedGeofabrikExtract> {
  const destPath = path.join(options.cacheDir, extract.filename);
  const sidecarPath = `${destPath}.meta.json`;
  const tmpPath = `${destPath}.${process.pid}.tmp`;

  let localStat: Awaited<ReturnType<typeof stat>> | null = null;
  try {
    localStat = await stat(destPath);
  } catch {
    localStat = null;
  }

  const sidecar = await readSidecar(sidecarPath);

  if (options.offline) {
    if (!localStat || !localStat.isFile()) {
      throw new Error(
        `Offline mode enabled (--offline / --no-download), but required Geofabrik extract is missing in cache:\n  ${destPath}\nRun \`bun run build:data\` online once to populate the cache.`,
      );
    }

    const osmTimestamp = await readOsmPbfTimestamp(destPath);
    console.log(
      `  [offline] ${extract.id.padEnd(20)} : ${formatMegabytes(localStat.size).padStart(9)} (OSM timestamp: ${osmTimestamp ?? "unknown"})`,
    );
    return {
      config: extract,
      filePath: destPath,
      fileSizeBytes: localStat.size,
      osmTimestamp,
      md5: sidecar?.md5 ?? null,
      downloaded: false,
    };
  }

  await mkdir(options.cacheDir, { recursive: true });

  const remoteMd5 = await fetchRemoteMd5(extract.md5Url);

  // Fast cache check via MD5 when local file exists and not forcing re-download
  if (!options.forceDownload && localStat?.isFile() && remoteMd5) {
    let localMd5: string | null = null;

    if (
      sidecar?.md5 &&
      sidecar.sizeBytes === localStat.size &&
      Math.abs(sidecar.mtimeMs - localStat.mtimeMs) < 10
    ) {
      localMd5 = sidecar.md5.toLowerCase();
    } else {
      localMd5 = await computeFileMd5(destPath);
    }

    if (localMd5 === remoteMd5) {
      const osmTimestamp = await readOsmPbfTimestamp(destPath);
      console.log(
        `  [cached]  ${extract.id.padEnd(20)} : ${formatMegabytes(localStat.size).padStart(9)} (MD5 verified, OSM timestamp: ${osmTimestamp ?? "unknown"})`,
      );
      return {
        config: extract,
        filePath: destPath,
        fileSizeBytes: localStat.size,
        osmTimestamp,
        md5: localMd5,
        downloaded: false,
      };
    }
  }

  // Conditional HTTP GET (used especially when .md5 sidecar is unavailable)
  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
  };
  if (!options.forceDownload && localStat?.isFile() && !remoteMd5 && sidecar) {
    if (sidecar.etag) {
      headers["If-None-Match"] = sidecar.etag;
    }
    if (sidecar.lastModified) {
      headers["If-Modified-Since"] = sidecar.lastModified;
    }
  }

  const downloadStart = Date.now();
  console.log(`  [fetch]   ${extract.id.padEnd(20)} : ${extract.url}`);

  const response = await fetch(extract.url, { headers });

  if (response.status === 304 && localStat?.isFile()) {
    const osmTimestamp = await readOsmPbfTimestamp(destPath);
    console.log(
      `  [cached]  ${extract.id.padEnd(20)} : ${formatMegabytes(localStat.size).padStart(9)} (HTTP 304 Not Modified, OSM timestamp: ${osmTimestamp ?? "unknown"})`,
    );
    return {
      config: extract,
      filePath: destPath,
      fileSizeBytes: localStat.size,
      osmTimestamp,
      md5: sidecar?.md5 ?? null,
      downloaded: false,
    };
  }

  if (!response.ok) {
    throw new Error(
      `Failed to download Geofabrik extract "${extract.id}" from ${extract.url}: HTTP ${response.status} ${response.statusText}`,
    );
  }

  const { bytesWritten, md5: downloadedMd5 } = await streamDownloadWithMd5(
    response,
    tmpPath,
  );

  if (remoteMd5 && downloadedMd5 !== remoteMd5) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw new Error(
      `MD5 checksum mismatch for Geofabrik extract "${extract.id}" (${extract.filename}): expected ${remoteMd5}, got ${downloadedMd5}.`,
    );
  }

  await rename(tmpPath, destPath);
  const finalStat = await stat(destPath);

  await writeSidecar(sidecarPath, {
    url: extract.url,
    md5: downloadedMd5,
    etag: response.headers.get("etag"),
    lastModified: response.headers.get("last-modified"),
    sizeBytes: finalStat.size,
    mtimeMs: finalStat.mtimeMs,
    downloadedAt: new Date().toISOString(),
  });

  const osmTimestamp = await readOsmPbfTimestamp(destPath);
  const elapsedSec = ((Date.now() - downloadStart) / 1000).toFixed(1);
  console.log(
    `  [saved]   ${extract.id.padEnd(20)} : ${formatMegabytes(bytesWritten).padStart(9)} in ${elapsedSec}s (${remoteMd5 ? "MD5 verified" : "no remote MD5"}, OSM timestamp: ${osmTimestamp ?? "unknown"})`,
  );

  return {
    config: extract,
    filePath: destPath,
    fileSizeBytes: finalStat.size,
    osmTimestamp,
    md5: downloadedMd5,
    downloaded: true,
  };
}

/**
 * Ensures all configured Geofabrik `.osm.pbf` extracts are available and
 * checksum-verified in the local cache directory.
 */
export async function ensureGeofabrikExtracts(
  extracts: readonly GeofabrikExtractConfig[],
  options: GeofabrikCacheOptions,
): Promise<readonly ResolvedGeofabrikExtract[]> {
  console.log(
    `\nPreparing ${extracts.length} Geofabrik extract(s) (cache: ${options.cacheDir}, mode: ${
      options.offline
        ? "offline"
        : options.forceDownload
          ? "force-download"
          : "conditional"
    })…`,
  );

  const resolved: ResolvedGeofabrikExtract[] = [];
  for (const extract of extracts) {
    const item = await ensureSingleExtract(extract, options);
    resolved.push(item);
  }
  return resolved;
}
