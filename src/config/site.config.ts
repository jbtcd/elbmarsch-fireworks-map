import { withBasePath } from "@/lib/base-path";

export interface SiteConfig {
  readonly basePath: string;
  readonly siteUrl: string;
  readonly liveMapUrl: string;
  readonly repoUrl: string;
  readonly issuesChooserUrl: string;
  /**
   * Optional external origin/prefix hosting generated data artifacts
   * (`zones.pmtiles`, `admin.pmtiles`, `regions-index.json`, `meta.json`),
   * e.g. a Cloudflare R2 public bucket URL. When empty, assets load
   * same-origin from `withBasePath("/data/...")`.
   */
  readonly dataBaseUrl: string;
}

const DEFAULT_REPO_URL = "https://github.com/jbtcd/elbmarsch-fireworks-map";
const DEFAULT_SITE_URL = "https://jbtcd.github.io/elbmarsch-fireworks-map";

const resolvedBasePath =
  process.env.NEXT_PUBLIC_BASE_PATH?.trim().replace(/\/+$/, "") ?? "";

const resolvedSiteUrl = (
  process.env.NEXT_PUBLIC_SITE_URL?.trim() || DEFAULT_SITE_URL
).replace(/\/+$/, "");

const resolvedRepoUrl = (
  process.env.NEXT_PUBLIC_REPO_URL?.trim() || DEFAULT_REPO_URL
).replace(/\/+$/, "");

const resolvedDataBaseUrl =
  process.env.NEXT_PUBLIC_DATA_BASE_URL?.trim().replace(/\/+$/, "") ?? "";

export const SITE_CONFIG: SiteConfig = {
  basePath: resolvedBasePath,
  siteUrl: resolvedSiteUrl,
  liveMapUrl: `${resolvedSiteUrl}/`,
  repoUrl: resolvedRepoUrl,
  issuesChooserUrl: `${resolvedRepoUrl}/issues/new/choose`,
  dataBaseUrl: resolvedDataBaseUrl,
} as const;

/**
 * Resolves a geodata artifact path (`"zones.pmtiles"`, `"/data/meta.json"`, etc.)
 * against `NEXT_PUBLIC_DATA_BASE_URL` when configured, or same-origin under
 * `withBasePath("/data/...")` by default (GitHub Pages Option 3a).
 */
export function withDataBaseUrl(
  assetPath: string,
  overrideDataBaseUrl: string = SITE_CONFIG.dataBaseUrl,
): string {
  const cleanFile = assetPath.replace(/^\/+/, "").replace(/^data\//, "");
  const cleanBase = overrideDataBaseUrl.trim().replace(/\/+$/, "");
  if (cleanBase) {
    return `${cleanBase}/${cleanFile}`;
  }
  return withBasePath(`/data/${cleanFile}`);
}

/**
 * Converts a relative URL (e.g. `/elbmarsch-fireworks-map/data/zones.pmtiles`)
 * into an absolute browser URL so `pmtiles://` protocol requests always resolve
 * reliably across GitHub Pages subpaths and custom domains.
 */
export function toAbsoluteBrowserUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) {
    return url;
  }
  const origin = (
    globalThis as { readonly location?: { readonly origin?: string } }
  ).location?.origin;
  if (typeof origin === "string" && origin.length > 0 && origin !== "null") {
    const clean = url.startsWith("/") ? url : `/${url}`;
    return `${origin}${clean}`;
  }
  return url;
}
