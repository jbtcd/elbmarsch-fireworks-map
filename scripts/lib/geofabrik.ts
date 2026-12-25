import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { GeofabrikExtractConfig } from "../../src/config/data-source.config";
import { SITE_CONFIG } from "../../src/config/site.config";

export interface GeofabrikCacheOptions {
  readonly cacheDir: string;
  readonly offline: boolean;
  readonly forceDownload: boolean;
  readonly retry?: FetchWithRetryOptions;
  readonly readTimestampImpl?: (pbfPath: string) => Promise<string | null>;
}

export interface ResolvedGeofabrikExtract {
  readonly config: GeofabrikExtractConfig;
  readonly filePath: string;
  readonly fileSizeBytes: number;
  readonly osmTimestamp: string | null;
  readonly md5: string | null;
  readonly downloaded: boolean;
}

export interface RetryEventInfo {
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly delayMs: number;
  readonly reason: string;
  readonly url: string;
}

export interface FetchWithRetryOptions {
  readonly label?: string;
  readonly maxAttempts?: number;
  readonly initialDelayMs?: number;
  readonly maxDelayMs?: number;
  readonly jitterRatio?: number;
  readonly userAgent?: string;
  readonly fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  readonly sleepImpl?: (ms: number) => Promise<void>;
  readonly randomImpl?: () => number;
  readonly nowImpl?: () => number;
  readonly onRetry?: (info: RetryEventInfo) => void;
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

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_INITIAL_DELAY_MS = 10_000;
const DEFAULT_MAX_DELAY_MS = 120_000;
const DEFAULT_JITTER_RATIO = 0.15;

const RETRYABLE_HTTP_STATUSES: ReadonlySet<number> = new Set([
  408, 429, 500, 502, 503, 504,
]);

const RETRYABLE_NETWORK_CODES: ReadonlySet<string> = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "ENOTFOUND",
  "EPIPE",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ECONNABORTED",
]);

const MD5_HEX_REGEX = /^([0-9a-fA-F]{32})\b/;

class NonRetryableHttpError extends Error {
  readonly status: number;
  readonly url: string;

  constructor(url: string, status: number, statusText: string) {
    super(
      `HTTP ${status}${statusText ? ` ${statusText}` : ""} while fetching ${url} (non-retryable)`,
    );
    this.name = "NonRetryableHttpError";
    this.status = status;
    this.url = url;
  }
}

/**
 * Builds an explicit, Geofabrik-friendly `User-Agent` header using
 * `GEOFABRIK_USER_AGENT` if provided, or `GITHUB_REPOSITORY` / `SITE_CONFIG.repoUrl`.
 */
export function buildGeofabrikUserAgent(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const explicit = env.GEOFABRIK_USER_AGENT?.trim();
  if (explicit) {
    return explicit;
  }
  const ghRepo = env.GITHUB_REPOSITORY?.trim();
  const repoUrl = ghRepo
    ? `https://github.com/${ghRepo}`
    : SITE_CONFIG.repoUrl;
  return `elbmarsch-fireworks-map/1.0 (+${repoUrl})`;
}

export const GEOFABRIK_USER_AGENT: string = buildGeofabrikUserAgent();

export function isRetryableHttpStatus(status: number): boolean {
  return RETRYABLE_HTTP_STATUSES.has(status);
}

export function extractNetworkErrorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null) {
    return null;
  }
  const record = error as Readonly<Record<string, unknown>>;
  if (typeof record.code === "string" && record.code.length > 0) {
    return record.code;
  }
  if (typeof record.cause === "object" && record.cause !== null) {
    const causeRecord = record.cause as Readonly<Record<string, unknown>>;
    if (typeof causeRecord.code === "string" && causeRecord.code.length > 0) {
      return causeRecord.code;
    }
  }
  return null;
}

export function isRetryableNetworkError(error: unknown): boolean {
  if (error instanceof NonRetryableHttpError) {
    return false;
  }

  const code = extractNetworkErrorCode(error);
  if (code) {
    if (RETRYABLE_NETWORK_CODES.has(code) || code.startsWith("UND_ERR_")) {
      return true;
    }
  }

  if (error instanceof Error) {
    if (error.name === "AbortError" || error.name === "TimeoutError") {
      return true;
    }
    if (error instanceof TypeError) {
      return true;
    }
    const msg = error.message;
    for (const candidate of RETRYABLE_NETWORK_CODES) {
      if (msg.includes(candidate)) {
        return true;
      }
    }
    if (msg.includes("UND_ERR_") || /timed?\s*out|socket|network|connection/i.test(msg)) {
      return true;
    }
  }

  return false;
}

export function parseRetryAfterMs(
  headerValue: string | null,
  nowMs: number = Date.now(),
): number | null {
  if (!headerValue) {
    return null;
  }
  const trimmed = headerValue.trim();
  if (!trimmed) {
    return null;
  }

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10);
    return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : null;
  }

  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, parsedDate - nowMs);
  }
  return null;
}

export function computeRetryDelayMs(params: {
  readonly attempt: number;
  readonly initialDelayMs: number;
  readonly maxDelayMs: number;
  readonly jitterRatio: number;
  readonly retryAfterMs: number | null;
  readonly randomImpl?: () => number;
}): number {
  const {
    attempt,
    initialDelayMs,
    maxDelayMs,
    jitterRatio,
    retryAfterMs,
    randomImpl = Math.random,
  } = params;

  if (retryAfterMs !== null) {
    return Math.min(maxDelayMs, Math.max(0, Math.round(retryAfterMs)));
  }

  const expDelay = Math.min(
    maxDelayMs,
    initialDelayMs * 2 ** Math.max(0, attempt - 1),
  );
  const jitter = expDelay * Math.max(0, jitterRatio) * Math.max(0, Math.min(1, randomImpl()));
  return Math.min(maxDelayMs, Math.round(expDelay + jitter));
}

function describeErrorReason(error: unknown): string {
  const code = extractNetworkErrorCode(error);
  if (code) {
    return code;
  }
  if (error instanceof Error) {
    return error.message || error.name;
  }
  return String(error);
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function cancelResponseBodySafely(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Ignore body cancellation errors on failed responses
  }
}

/**
 * Performs an HTTP fetch with explicit `User-Agent`, retry on transient network
 * errors (`ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`, etc.) and transient HTTP
 * statuses (`408`, `429`, `500`, `502`, `503`, `504`), honoring `Retry-After`
 * with capped exponential backoff + jitter. Permanent 4xx errors fail immediately.
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  options: FetchWithRetryOptions = {},
): Promise<Response> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  const initialDelayMs = options.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const jitterRatio = options.jitterRatio ?? DEFAULT_JITTER_RATIO;
  const userAgent = options.userAgent ?? buildGeofabrikUserAgent();
  const fetchImpl =
    options.fetchImpl ??
    ((input: string, reqInit?: RequestInit) => fetch(input, reqInit));
  const sleepImpl = options.sleepImpl ?? defaultSleep;
  const randomImpl = options.randomImpl ?? Math.random;
  const nowImpl = options.nowImpl ?? Date.now;
  const label = options.label ?? url;

  const headers = new Headers(init.headers);
  if (!headers.has("User-Agent")) {
    headers.set("User-Agent", userAgent);
  }
  const requestInit: RequestInit = { ...init, headers };

  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await fetchImpl(url, requestInit);

      if (response.ok || response.status === 304) {
        return response;
      }

      if (!isRetryableHttpStatus(response.status)) {
        await cancelResponseBodySafely(response);
        throw new NonRetryableHttpError(
          url,
          response.status,
          response.statusText,
        );
      }

      const retryAfterMs = parseRetryAfterMs(
        response.headers.get("retry-after"),
        nowImpl(),
      );
      await cancelResponseBodySafely(response);

      const reason = `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`;
      lastError = new Error(
        `Transient ${reason} while fetching ${url} (attempt ${attempt}/${maxAttempts})`,
      );

      if (attempt >= maxAttempts) {
        throw new Error(
          `Failed to fetch ${url} after ${maxAttempts} attempt(s): ${reason}`,
        );
      }

      const delayMs = computeRetryDelayMs({
        attempt,
        initialDelayMs,
        maxDelayMs,
        jitterRatio,
        retryAfterMs,
        randomImpl,
      });

      const info: RetryEventInfo = {
        attempt,
        maxAttempts,
        delayMs,
        reason,
        url,
      };
      options.onRetry?.(info);
      console.warn(
        `  [retry]   ${label.padEnd(20)} : attempt ${attempt}/${maxAttempts} failed (${reason}), waiting ${(delayMs / 1000).toFixed(1)}s…`,
      );
      await sleepImpl(delayMs);
    } catch (error: unknown) {
      if (error instanceof NonRetryableHttpError) {
        throw error;
      }

      lastError = error;
      const reason = describeErrorReason(error);

      if (!isRetryableNetworkError(error) || attempt >= maxAttempts) {
        throw new Error(
          `Failed to fetch ${url} after ${attempt} attempt(s) (${reason})`,
          { cause: error },
        );
      }

      const delayMs = computeRetryDelayMs({
        attempt,
        initialDelayMs,
        maxDelayMs,
        jitterRatio,
        retryAfterMs: null,
        randomImpl,
      });

      const info: RetryEventInfo = {
        attempt,
        maxAttempts,
        delayMs,
        reason,
        url,
      };
      options.onRetry?.(info);
      console.warn(
        `  [retry]   ${label.padEnd(20)} : attempt ${attempt}/${maxAttempts} failed (${reason}), waiting ${(delayMs / 1000).toFixed(1)}s…`,
      );
      await sleepImpl(delayMs);
    }
  }

  throw new Error(
    `Failed to fetch ${url} after ${maxAttempts} attempt(s): ${describeErrorReason(lastError)}`,
    { cause: lastError },
  );
}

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

async function fetchRemoteMd5(
  md5Url: string,
  extractId: string,
  retryOptions?: FetchWithRetryOptions,
): Promise<string | null> {
  try {
    const response = await fetchWithRetry(
      md5Url,
      {},
      {
        ...retryOptions,
        label: `${extractId} (md5)`,
      },
    );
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

export async function ensureSingleExtract(
  extract: GeofabrikExtractConfig,
  options: GeofabrikCacheOptions,
): Promise<ResolvedGeofabrikExtract> {
  const destPath = path.join(options.cacheDir, extract.filename);
  const sidecarPath = `${destPath}.meta.json`;
  const tmpPath = `${destPath}.${process.pid}.tmp`;
  const readTimestamp = options.readTimestampImpl ?? readOsmPbfTimestamp;

  let localStat: Awaited<ReturnType<typeof stat>> | null = null;
  try {
    localStat = await stat(destPath);
  } catch {
    localStat = null;
  }

  const sidecar = await readSidecar(sidecarPath);

  if (options.offline) {
    if (!localStat || !localStat.isFile() || localStat.size <= 0) {
      throw new Error(
        `Offline mode enabled (--offline / --no-download), but required Geofabrik extract is missing or empty in cache:\n  ${destPath}\nRun \`bun run build:data\` online once to populate the cache.`,
      );
    }

    const osmTimestamp = await readTimestamp(destPath);
    const sidecarNote = sidecar ? "" : ", no sidecar metadata";
    console.log(
      `  [offline] ${extract.id.padEnd(20)} : ${formatMegabytes(localStat.size).padStart(9)} (OSM timestamp: ${osmTimestamp ?? "unknown"}${sidecarNote})`,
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

  const remoteMd5 = await fetchRemoteMd5(
    extract.md5Url,
    extract.id,
    options.retry,
  );

  // Fast cache check via MD5 when local file exists and not forcing re-download
  if (
    !options.forceDownload &&
    localStat?.isFile() &&
    localStat.size > 0 &&
    remoteMd5
  ) {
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
      const osmTimestamp = await readTimestamp(destPath);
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
    "User-Agent": options.retry?.userAgent ?? buildGeofabrikUserAgent(),
  };
  if (
    !options.forceDownload &&
    localStat?.isFile() &&
    localStat.size > 0 &&
    !remoteMd5 &&
    sidecar
  ) {
    if (sidecar.etag) {
      headers["If-None-Match"] = sidecar.etag;
    }
    if (sidecar.lastModified) {
      headers["If-Modified-Since"] = sidecar.lastModified;
    }
  }

  const maxStreamAttempts = Math.max(
    1,
    options.retry?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
  );
  const initialDelayMs =
    options.retry?.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS;
  const maxDelayMs = options.retry?.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const jitterRatio = options.retry?.jitterRatio ?? DEFAULT_JITTER_RATIO;
  const sleepImpl = options.retry?.sleepImpl ?? defaultSleep;
  const randomImpl = options.retry?.randomImpl ?? Math.random;

  const downloadStart = Date.now();
  console.log(`  [fetch]   ${extract.id.padEnd(20)} : ${extract.url}`);

  let downloadedBytes = 0;
  let downloadedMd5 = "";
  let responseEtag: string | null = null;
  let responseLastModified: string | null = null;

  for (let streamAttempt = 1; streamAttempt <= maxStreamAttempts; streamAttempt += 1) {
    const response = await fetchWithRetry(
      extract.url,
      { headers },
      {
        ...options.retry,
        label: extract.id,
      },
    );

    if (response.status === 304 && localStat?.isFile() && localStat.size > 0) {
      const osmTimestamp = await readTimestamp(destPath);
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

    try {
      const streamed = await streamDownloadWithMd5(response, tmpPath);

      if (streamed.bytesWritten <= 0) {
        throw new Error(
          `Downloaded empty file (0 B) for Geofabrik extract "${extract.id}".`,
        );
      }

      if (remoteMd5 && streamed.md5 !== remoteMd5) {
        throw new Error(
          `MD5 checksum mismatch for Geofabrik extract "${extract.id}" (${extract.filename}): expected ${remoteMd5}, got ${streamed.md5}.`,
        );
      }

      downloadedBytes = streamed.bytesWritten;
      downloadedMd5 = streamed.md5;
      responseEtag = response.headers.get("etag");
      responseLastModified = response.headers.get("last-modified");
      break;
    } catch (error: unknown) {
      await rm(tmpPath, { force: true }).catch(() => undefined);
      if (streamAttempt >= maxStreamAttempts) {
        throw error;
      }

      const reason = describeErrorReason(error);
      const delayMs = computeRetryDelayMs({
        attempt: streamAttempt,
        initialDelayMs,
        maxDelayMs,
        jitterRatio,
        retryAfterMs: null,
        randomImpl,
      });
      options.retry?.onRetry?.({
        attempt: streamAttempt,
        maxAttempts: maxStreamAttempts,
        delayMs,
        reason,
        url: extract.url,
      });
      console.warn(
        `  [retry]   ${extract.id.padEnd(20)} : stream attempt ${streamAttempt}/${maxStreamAttempts} failed (${reason}), waiting ${(delayMs / 1000).toFixed(1)}s…`,
      );
      await sleepImpl(delayMs);
    }
  }

  await rename(tmpPath, destPath);
  const finalStat = await stat(destPath);

  await writeSidecar(sidecarPath, {
    url: extract.url,
    md5: downloadedMd5,
    etag: responseEtag,
    lastModified: responseLastModified,
    sizeBytes: finalStat.size,
    mtimeMs: finalStat.mtimeMs,
    downloadedAt: new Date().toISOString(),
  });

  const osmTimestamp = await readTimestamp(destPath);
  const elapsedSec = ((Date.now() - downloadStart) / 1000).toFixed(1);
  console.log(
    `  [saved]   ${extract.id.padEnd(20)} : ${formatMegabytes(downloadedBytes).padStart(9)} in ${elapsedSec}s (${remoteMd5 ? "MD5 verified" : "no remote MD5"}, OSM timestamp: ${osmTimestamp ?? "unknown"})`,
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
