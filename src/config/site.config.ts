export interface SiteConfig {
  readonly basePath: string;
  readonly siteUrl: string;
  readonly liveMapUrl: string;
  readonly repoUrl: string;
  readonly issuesChooserUrl: string;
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

export const SITE_CONFIG: SiteConfig = {
  basePath: resolvedBasePath,
  siteUrl: resolvedSiteUrl,
  liveMapUrl: `${resolvedSiteUrl}/`,
  repoUrl: resolvedRepoUrl,
  issuesChooserUrl: `${resolvedRepoUrl}/issues/new/choose`,
} as const;
