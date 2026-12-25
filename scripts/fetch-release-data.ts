/**
 * Downloads the prebuilt Hybrid PMTiles & JSON geodata artifacts from the
 * rolling `data-latest` GitHub Release into `public/data/` (or `--out-dir`).
 *
 * Works both anonymously for public repositories and authenticated via
 * `GITHUB_TOKEN` / `GH_TOKEN` (e.g., inside GitHub Actions `deploy.yml`).
 * Streams each asset to a temporary file, validates non-empty byte sizes and
 * JSON structure, and atomically renames into place.
 */

import { createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import { SITE_CONFIG } from "../src/config/site.config";

export interface ReleaseAssetSpec {
  readonly fileName: string;
  readonly minBytes: number;
  readonly validateJson: boolean;
}

export const REQUIRED_RELEASE_ASSETS: readonly ReleaseAssetSpec[] = [
  { fileName: "zones.pmtiles", minBytes: 100 * 1024, validateJson: false },
  { fileName: "admin.pmtiles", minBytes: 10 * 1024, validateJson: false },
  { fileName: "regions-index.json", minBytes: 256, validateJson: true },
  { fileName: "meta.json", minBytes: 256, validateJson: true },
] as const;

interface GitHubReleaseAssetApi {
  readonly name: string;
  readonly url: string;
  readonly browser_download_url: string;
  readonly size: number;
}

interface GitHubReleaseApiResponse {
  readonly tag_name: string;
  readonly assets: readonly GitHubReleaseAssetApi[];
}

export function parseRepoSlugFromUrl(repoUrl: string): string {
  const match = /^https?:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/i.exec(
    repoUrl.trim(),
  );
  if (!match?.[1]) {
    throw new Error(
      `Could not derive GitHub owner/repo slug from URL "${repoUrl}". Pass --repo=owner/repo explicitly.`,
    );
  }
  return match[1];
}

function getCliArgValue(argv: readonly string[], prefix: string): string | null {
  const found = argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length).trim() : null;
}

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(2)} MB`
    : `${(bytes / 1024).toFixed(1)} KB`;
}

async function resolveAssetDownloadUrls(params: {
  readonly repo: string;
  readonly tag: string;
  readonly token: string | null;
}): Promise<ReadonlyMap<string, { readonly url: string; readonly useApiBinaryAccept: boolean }>> {
  const { repo, tag, token } = params;
  const resolved = new Map<
    string,
    { readonly url: string; readonly useApiBinaryAccept: boolean }
  >();

  if (token) {
    const apiUrl = `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`;
    const response = await fetch(apiUrl, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "elbmarsch-fireworks-map/fetch-release-data",
      },
    });
    if (!response.ok) {
      throw new Error(
        `GitHub Releases API returned HTTP ${response.status} for ${repo}@${tag}. ` +
          `Ensure the "${tag}" release exists (run the "Refresh OpenStreetMap Geodata" workflow first).`,
      );
    }
    const payload = (await response.json()) as GitHubReleaseApiResponse;
    for (const asset of payload.assets) {
      resolved.set(asset.name, {
        url: asset.url,
        useApiBinaryAccept: true,
      });
    }
    return resolved;
  }

  for (const spec of REQUIRED_RELEASE_ASSETS) {
    resolved.set(spec.fileName, {
      url: `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(spec.fileName)}`,
      useApiBinaryAccept: false,
    });
  }
  return resolved;
}

async function downloadAndValidateAsset(params: {
  readonly spec: ReleaseAssetSpec;
  readonly url: string;
  readonly useApiBinaryAccept: boolean;
  readonly token: string | null;
  readonly outDir: string;
}): Promise<number> {
  const { spec, url, useApiBinaryAccept, token, outDir } = params;
  const finalPath = path.join(outDir, spec.fileName);
  const tmpPath = path.join(outDir, `.${spec.fileName}.tmp.${process.pid}`);

  const headers: Record<string, string> = {
    "User-Agent": "elbmarsch-fireworks-map/fetch-release-data",
    Accept: useApiBinaryAccept ? "application/octet-stream" : "*/*",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const response = await fetch(url, {
      headers,
      redirect: "follow",
    });

    if (!response.ok || !response.body) {
      throw new Error(
        `Failed to download "${spec.fileName}" (HTTP ${response.status} ${response.statusText}) from ${url}`,
      );
    }

    const nodeReadable = Readable.fromWeb(
      response.body as unknown as NodeWebReadableStream<Uint8Array>,
    );
    await pipeline(nodeReadable, createWriteStream(tmpPath));

    const info = await stat(tmpPath);
    if (info.size < spec.minBytes) {
      throw new Error(
        `Downloaded "${spec.fileName}" is unexpectedly small (${info.size} B < minimum ${spec.minBytes} B).`,
      );
    }

    if (spec.validateJson) {
      const raw = await readFile(tmpPath, "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (parsed === null || typeof parsed !== "object") {
        throw new Error(`Downloaded "${spec.fileName}" is not a valid JSON object.`);
      }
    }

    await rename(tmpPath, finalPath);
    return info.size;
  } catch (error: unknown) {
    await rm(tmpPath, { force: true });
    throw error;
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const repo =
    getCliArgValue(argv, "--repo=") ??
    process.env.GITHUB_REPOSITORY?.trim() ??
    parseRepoSlugFromUrl(SITE_CONFIG.repoUrl);
  const tag = getCliArgValue(argv, "--tag=") ?? "data-latest";
  const outDir = path.resolve(
    getCliArgValue(argv, "--out-dir=") ?? path.join(process.cwd(), "public", "data"),
  );
  const token =
    process.env.GITHUB_TOKEN?.trim() || process.env.GH_TOKEN?.trim() || null;

  await mkdir(outDir, { recursive: true });
  console.log(
    `Fetching geodata release "${tag}" from ${repo} into ${outDir} (${token ? "authenticated" : "public anonymous"})…`,
  );

  const assetMap = await resolveAssetDownloadUrls({ repo, tag, token });
  let totalBytes = 0;

  for (const spec of REQUIRED_RELEASE_ASSETS) {
    const entry = assetMap.get(spec.fileName);
    if (!entry) {
      throw new Error(
        `Release "${tag}" on ${repo} is missing required asset "${spec.fileName}".`,
      );
    }
    const bytes = await downloadAndValidateAsset({
      spec,
      url: entry.url,
      useApiBinaryAccept: entry.useApiBinaryAccept,
      token,
      outDir,
    });
    totalBytes += bytes;
    console.log(
      `  -> ${spec.fileName.padEnd(20)} : ${formatSize(bytes).padStart(9)}`,
    );
  }

  console.log(
    `Downloaded ${REQUIRED_RELEASE_ASSETS.length} geodata assets (${formatSize(totalBytes)} total) successfully.`,
  );
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error("Failed to fetch release geodata:", error);
    process.exit(1);
  });
}
