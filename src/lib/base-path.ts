const normalizedBasePath =
  process.env.NEXT_PUBLIC_BASE_PATH?.replace(/\/+$/, "") ?? "";

/**
 * Prefixes a relative public asset path with `NEXT_PUBLIC_BASE_PATH`
 * without introducing duplicate slashes. Required for client-side `fetch()`
 * calls when hosting a static Next.js export on GitHub Pages under a repo subpath.
 */
export function withBasePath(assetPath: string): string {
  const cleanPath = assetPath.startsWith("/") ? assetPath : `/${assetPath}`;
  if (!normalizedBasePath) {
    return cleanPath;
  }
  return `${normalizedBasePath}${cleanPath}`;
}
