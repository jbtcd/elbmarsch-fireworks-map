# Contributing & Technical Guide

Technical documentation for maintaining, extending, and deploying the **Fireworks Prohibition Zones Map — Samtgemeinden Elbmarsch, Bardowick & Scharnebeck** (`elbmarsch-fireworks-map`), a purely static **Next.js (App Router) + Bun** web application hosted on GitHub Pages.

---

## 1. Tech Stack & Architecture

- **Runtime & Package Manager:** [Bun](https://bun.sh/)
- **Framework:** [Next.js](https://nextjs.org/) (App Router, static HTML export via `output: "export"`)
- **Map Engine:** [MapLibre GL JS](https://maplibre.org/) with free [OpenFreeMap](https://openfreemap.org/) vector tiles (no API key required)
- **Geospatial Processing:** [`@turf/turf`](https://turfjs.org/) (v7) & `osmtogeojson` (executed at build time only—never live in the browser)
- **Styling & UI Structure:** Tailwind CSS + **Atomic Design** (`atoms`, `molecules`, `organisms`, `templates`)

### Project Structure

```text
├── .github/
│   ├── ISSUE_TEMPLATE/         # Citizen issue forms (German)
│   └── workflows/
│       ├── deploy.yml          # Static build & GitHub Pages deployment
│       └── update-data.yml     # Monthly / manual Overpass geodata refresh
├── data/
│   └── manual-zones/           # Recursively scanned directory of static/manual GeoJSON files
│       └── Niedersachsen/
│           └── Landkreis Harburg/
│               └── Samtgemeinde Elbmarsch/
│                   └── bruno-bock-marschacht.geojson
├── public/
│   ├── .nojekyll               # Disables Jekyll asset filtering on GitHub Pages
│   ├── manifest.webmanifest    # PWA / Web App Manifest
│   └── data/                   # Preprocessed static GeoJSON + build metadata
│       ├── boundary.geojson    # Unified outer border of all covered Samtgemeinden
│       ├── mask.geojson        # Inverted world mask cut out along boundary.geojson
│       ├── meta.json           # Build timestamp, regions metadata, manual file stats, category counts
│       ├── regions.geojson     # Individual Samtgemeinde polygons (internal dividers & region lookup)
│       └── zones.geojson       # Buffered, merged, and clipped prohibition zones
├── scripts/
│   ├── build-data.ts           # Standalone multi-region Overpass + Turf.js data pipeline
│   └── manual-zones-loader.ts  # Recursive, deterministic static GeoJSON folder loader & validator
├── src/
│   ├── app/                    # Next.js App Router layout, metadata & root page
│   ├── components/
│   │   ├── atoms/              # Icons, buttons, swatches, badges
│   │   ├── molecules/          # Legend rows, region jump bar, modal tabs, callouts, reason cards
│   │   ├── organisms/          # MapLibre map, legend drawer, tooltips, modal, bottom sheet
│   │   └── templates/          # Full-viewport map explorer state orchestrator
│   ├── config/
│   │   ├── map.config.ts       # Vector tile URL, mask/divider/boundary styles, bbox settings
│   │   ├── regions.config.ts   # Covered Samtgemeinden (Elbmarsch, Bardowick, Scharnebeck)
│   │   ├── site.config.ts      # Central repository & live Pages URLs
│   │   └── zones.config.ts     # Category rules, buffer distances, Overpass selectors, German UI copy
│   ├── lib/
│   │   ├── base-path.ts        # Prefixes client fetch() paths with NEXT_PUBLIC_BASE_PATH
│   │   └── geo-queries.ts      # Client bbox, point-in-boundary, region lookup & feature deduplication
│   └── types/
│       └── zones.ts            # Strict domain types
├── next.config.ts
├── tsconfig.json               # Next.js DOM TypeScript config
└── tsconfig.scripts.json       # Bun CLI TypeScript config for scripts/
```

---

## 2. Local Development & Verification

Install dependencies and launch the local dev server:

```bash
bun install
bun run dev
```

Open `http://localhost:3000` in your browser.

### Available Commands

- `bun run dev` — Start the Next.js development server.
- `bun run typecheck` — Run strict TypeScript validation across both `tsconfig.json` (Next.js app) and `tsconfig.scripts.json` (`scripts/`).
- `bun run build:data` — Query Overpass API per configured region, recursively load `data/manual-zones/`, buffer, batch-union, clip to the combined boundary, and write optimized files to `public/data/`.
- `bun run build` — Build the static export into `out/`.

### Optional Environment Variables

- `NEXT_PUBLIC_BASE_PATH` — Subpath prefix when hosting under `https://<user>.github.io/<repo-name>/` (leave unset or `""` for local dev and root custom domains).
- `NEXT_PUBLIC_MAP_STYLE_URL` — Override the default OpenFreeMap Positron vector tile style JSON URL (e.g., when migrating to Mapbox).
- `NEXT_PUBLIC_REPO_URL` — Override the GitHub repository URL defined in [`src/config/site.config.ts`](./src/config/site.config.ts).
- `NEXT_PUBLIC_SITE_URL` — Override the canonical/live map URL defined in [`src/config/site.config.ts`](./src/config/site.config.ts).

---

## 3. Extending Region Coverage (`src/config/regions.config.ts`)

Covered administrative regions are centrally configured in [`src/config/regions.config.ts`](./src/config/regions.config.ts):

- **Samtgemeinde Elbmarsch** (`Landkreis Harburg`, OSM `relation/2083498`)
- **Samtgemeinde Bardowick** (`Landkreis Lüneburg`, OSM `relation/1969559`)
- **Samtgemeinde Scharnebeck** (`Landkreis Lüneburg`, OSM `relation/1969584`)

### How `regions.geojson` vs. `boundary.geojson` Work

1. **Per-region boundary resolution:** `scripts/build-data.ts` fetches each Samtgemeinde's `admin_level="7"` administrative boundary relation (and dynamically resolves its `admin_level="8"` member municipalities via `de:regionalschluessel`, falling back to `fallbackMunicipalities` if needed). Individual polygons are saved to `public/data/regions.geojson` for subtle internal divider lines, quick-focus viewport bounds, and tooltip/sheet Samtgemeinde attribution.
2. **Merged outer boundary & mask:** All region polygons are unioned into a single outer `public/data/boundary.geojson`, from which `@turf/mask` generates `public/data/mask.geojson`.
3. **Per-region Overpass bbox queries & payload rounding:** Rather than querying one oversized bounding rectangle (which would pull in neighboring cities like Winsen, Geesthacht, or Lüneburg), Overpass tag selectors are scoped to each region's individual bbox expanded by `MAP_CONFIG.queryBboxBufferMeters` (`250 m`) and deduplicated by OSM `type/id`. Output coordinates are rounded to 5 decimal places (~0.7–1.1 m precision) after chunked Turf v7 unioning and clipping to keep `public/data/zones.geojson` compact for mobile connections.

To add another neighboring Samtgemeinde later, add an entry to `REGION_IDS` and `REGIONS` in `src/config/regions.config.ts` and run `bun run build:data`.

---

## 4. Adjusting Categories, Colors & Buffer Distances

All prohibition zone categories, safety distances, colors, Overpass QL tag selectors, radius-origin classifications, and German UI strings are centrally configured in [`src/config/zones.config.ts`](./src/config/zones.config.ts).

After editing `src/config/zones.config.ts`, regenerate the static GeoJSON outputs:

```bash
bun run build:data
```

### Note on `chemical_industrial` Selectors

The `chemical_industrial` category applies a precautionary 200 m orientation buffer around chemical and hazard-sensitive production or storage facilities. Its Overpass selectors intentionally use targeted chemical tags (`["industrial"="chemical"]`, `["man_made"="works"]["product"~"chemical",i]`, `["man_made"="works"]["industrial"="chemical"]`) rather than broad `["landuse"="industrial"]` or generic `["man_made"="works"]` queries, which would falsely flag ordinary commercial parks, retail garden centers, logistics warehouses, or craft workshops.

---

## 5. Maintaining Static / Manual Zones (`data/manual-zones/`)

Unmapped private objects (such as newly thatched roofs, half-timbered houses, or private liquid-gas tanks) and verified industrial plant perimeters that lack specific chemical subtags in OpenStreetMap (such as the Bruno Bock plant perimeter in Marschacht, OSM `way/23329897`) are stored inside the recursively scanned **`data/manual-zones/`** directory:

```text
data/manual-zones/
├── Niedersachsen/
│   ├── Landkreis Harburg/
│   │   └── Samtgemeinde Elbmarsch/
│   │       └── bruno-bock-marschacht.geojson
│   └── Landkreis Lüneburg/
│       ├── Samtgemeinde Bardowick/
│       │   └── <descriptive-name>.geojson
│       └── Samtgemeinde Scharnebeck/
│           └── <descriptive-name>.geojson
└── <optional-root-level>.geojson
```

### Folder & Validation Rules (`scripts/manual-zones-loader.ts`)

- **Flexible folder hierarchy:** Every `.geojson` file (matched case-insensitively, e.g., `.geojson` or `.GeoJSON`) anywhere under `data/manual-zones/` is loaded recursively at any depth—including root-level files. Spaces and German umlauts (`ä`, `ö`, `ü`, `ß`) in directory and file names are supported, and paths are NFC-normalized and lexicographically sorted as POSIX paths for deterministic cross-platform builds.
- **Folders are strictly organizational:** Categories and buffer radii are determined solely by each feature's `properties.categoryId`—never by folder names.
- **Ignored files:** Dotfiles/dotfolders (`.gitkeep`, `.DS_Store`) and non-`.geojson` files (`.md`, `.txt`, `.json`) are automatically skipped.
- **Strict validation & out-of-bounds warnings:** Both GeoJSON `FeatureCollection` and standalone `Feature` files are accepted. Malformed JSON, invalid geometries, or unknown `categoryId` values fail the build with the exact relative file path and feature index. Features falling completely outside the combined `boundary.geojson` emit a build warning with the file path rather than failing silently.

### Drawing or Refining Geometries

1. Open [geojson.io](https://geojson.io/) and trace a `Point` or outer `Polygon` (WGS84 / `EPSG:4326`).
2. Save the `.geojson` file anywhere under `data/manual-zones/` with a valid `categoryId` (`thatch`, `fuel_biogas`, `chemical_industrial`, `sensitive_facilities`, `church`, `agriculture`, `green_roof`, or `nature_reserve`):

```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "properties": {
        "categoryId": "thatch",
        "note": "Verified thatched-roof cottage"
      },
      "geometry": {
        "type": "Point",
        "coordinates": [10.3942, 53.3018]
      }
    }
  ]
}
```

- Informational properties (`note`, `name`, `source`) may be kept in source files; only `{ "categoryId": "..." }` is emitted to `public/data/zones.geojson`.
- Set `"alreadyBuffered": true` in `properties` only if a manual `Polygon` already represents the final buffered zone.
- Run `bun run build:data`, verify with `bun run typecheck && bun run build`, and open a Pull Request including both your `data/manual-zones/...` file(s) and updated `public/data/` outputs.

---

## 6. GitHub Pages Deployment & CI/CD Workflows

### Enabling GitHub Pages

1. Navigate to **Settings → Pages** in the GitHub repository.
2. Under **Build and deployment → Source**, select **GitHub Actions**.
3. Push to `main` or manually trigger **Build and Deploy to GitHub Pages** ([`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml)).

#### Custom Domain Note (`NEXT_PUBLIC_BASE_PATH` & `NEXT_PUBLIC_SITE_URL`)

By default, `.github/workflows/deploy.yml` builds with:

```yaml
NEXT_PUBLIC_BASE_PATH: /${{ github.event.repository.name }}
NEXT_PUBLIC_SITE_URL: https://${{ github.repository_owner }}.github.io/${{ github.event.repository.name }}
```

If deploying to a **custom root domain** (`/`), set `NEXT_PUBLIC_BASE_PATH` to `""` and `NEXT_PUBLIC_SITE_URL` to your custom `https://` origin in `.github/workflows/deploy.yml`.

### Automated Geodata Refresh (`update-data.yml`)

[`.github/workflows/update-data.yml`](./.github/workflows/update-data.yml) runs on the 1st of every month (and on manual `workflow_dispatch`) to rebuild `public/data/` from Overpass API:

- **`delivery_mode: pr` (default):** Pushes updated files to `data/osm-update` and idempotently opens or updates a Pull Request via the GitHub CLI (`gh`).
- **`delivery_mode: direct`:** Available on manual dispatch to commit and push updated geodata directly to `main`.

**Required Repository Setting:** Under **Settings → Actions → General → Workflow permissions**, ensure **Allow GitHub Actions to create and approve pull requests** is enabled so `update-data.yml` can create PRs.

---

## 7. Git SHA-256 Repository Note

This repository uses Git's **SHA-256 object format** (`--object-format=sha256`).

- **Why manual checkout is required:** Standard `actions/checkout` initializes a SHA-1 repository by default and attempts to fetch the 64-character commit hash directly (`fatal: couldn't find remote ref <64-char-sha256>`). Third-party Git/PR actions often make similar 40-character SHA-1 assumptions.
- **How workflows handle SHA-256:** Both [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml) and [`.github/workflows/update-data.yml`](./.github/workflows/update-data.yml) run an inline `git init --object-format=sha256` + branch-ref `git fetch` step using a masked ephemeral HTTP authorization header (never persisted in `.git/config`), and `update-data.yml` uses the pre-installed GitHub CLI (`gh`) instead of third-party PR actions.
- **Do not revert to `actions/checkout`:** Keep these manual SHA-256 checkout and `gh` CLI steps intact unless GitHub adds verified end-to-end SHA-256 support across runner actions.
