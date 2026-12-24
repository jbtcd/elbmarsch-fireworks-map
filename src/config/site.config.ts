export interface SiteConfig {
  readonly repoUrl: string;
  readonly issuesChooserUrl: string;
  readonly liveMapUrl: string;
}

const DEFAULT_REPO_URL = "https://github.com/jbtcd/elbmarsch-fireworks-map";
const DEFAULT_LIVE_MAP_URL =
  "https://jbtcd.github.io/elbmarsch-fireworks-map/";

const resolvedRepoUrl = (
  process.env.NEXT_PUBLIC_REPO_URL?.trim() || DEFAULT_REPO_URL
).replace(/\/+$/, "");

const resolvedLiveMapUrl =
  process.env.NEXT_PUBLIC_SITE_URL?.trim() || DEFAULT_LIVE_MAP_URL;

export const SITE_CONFIG: SiteConfig = {
  repoUrl: resolvedRepoUrl,
  issuesChooserUrl: `${resolvedRepoUrl}/issues/new/choose`,
  liveMapUrl: resolvedLiveMapUrl,
} as const;
