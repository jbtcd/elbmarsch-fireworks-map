# Contributing & Technical Guide

Technical documentation for maintaining, extending, and deploying the **Elbmarsch Fireworks Prohibition Zones Map** (`elbmarsch-fireworks-map`), a purely static **Next.js (App Router) + Bun** web application hosted on GitHub Pages.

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
│   └── manual-zones.geojson    # Manually curated geometries (e.g. plant perimeters, private tanks)
├── public/
│   ├── .nojekyll               # Disables Jekyll asset filtering on GitHub Pages
│   └── data/                   # Preprocessed static GeoJSON + build metadata
│       ├── boundary.geojson
│       ├── mask.geojson
│       ├── meta.json
│       └── zones.geojson
├── scripts/
│   └── build-data.ts           # Standalone Overpass + Turf.js data pipeline
├── src/
│   ├── app/                    # Next.js App Router layout & root page
│   ├── components/
│   │   ├── atoms/              # Icons, buttons, swatches, badges
│   │   ├── molecules/          # Legend rows, modal tabs, callouts, reason cards
│   │   ├── organisms/          # MapLibre map, legend drawer, tooltips, modal, bottom sheet
│   │   └── templates/          # Full-viewport map explorer state orchestrator
│   ├── config/
│   │   ├── map.config.ts       # Vector tile URL, mask/boundary styles, bbox settings
│   │   ├── site.config.ts      # Central repository & live Pages URLs
│   │   └── zones.config.ts     # Category rules, buffer distances, Overpass selectors, German UI copy
│   ├── lib/
│   │   ├── base-path.ts        # Prefixes client fetch() paths with NEXT_PUBLIC_BASE_PATH
│   │   └── geo-queries.ts      # Client bbox, point-in-boundary, and feature deduplication helpers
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
- `bun run build:data` — Query Overpass API, merge `data/manual-zones.geojson`, buffer, union, clip to the Samtgemeinde Elbmarsch boundary, and write optimized files to `public/data/`.
- `bun run build` — Build the static export into `out/`.

### Optional Environment Variables

- `NEXT_PUBLIC_BASE_PATH` — Subpath prefix when hosting under `https://<user>.github.io/<repo-name>/` (leave unset or `""` for local dev and root custom domains).
- `NEXT_PUBLIC_MAP_STYLE_URL` — Override the default OpenFreeMap Positron vector tile style JSON URL (e.g., when migrating to Mapbox).
- `NEXT_PUBLIC_REPO_URL` — Override the GitHub repository URL defined in [`src/config/site.config.ts`](./src/config/site.config.ts).
- `NEXT_PUBLIC_SITE_URL` — Override the live map URL defined in [`src/config/site.config.ts`](./src/config/site.config.ts).

---

## 3. Adjusting Categories, Colors & Buffer Distances

All prohibition zone categories, safety distances, colors, Overpass QL tag selectors, radius-origin classifications, and German UI strings are centrally configured in [`src/config/zones.config.ts`](./src/config/zones.config.ts).

Each `ZoneCategoryConfig` entry in `ZONE_CATEGORIES` controls:

- `id`: Category identifier (`ZoneCategoryId` in [`src/types/zones.ts`](./src/types/zones.ts))
- `label`: German display name
- `bufferMeters`: Safety distance in meters (`0` keeps original polygon boundaries without buffering)
- `color` / `fillOpacity`: Map layer and legend swatch styling
- `reason` & `legalBasis`: German explanation and statutory reference
- `radiusClassification` & `radiusOrigin`: Displayed dynamically in the **„Herkunft der Radien“** tab of the info modal
- `osmQueries`: Overpass QL tag selectors queried within the Samtgemeinde bounding box expanded by `MAP_CONFIG.queryBboxBufferMeters` (`250 m`)
- `defaultVisible`: Initial legend checkbox state

After editing `src/config/zones.config.ts`, regenerate the static GeoJSON outputs:

```bash
bun run build:data
```

### Note on `chemical_industrial` Selectors

The `chemical_industrial` category applies a precautionary 200 m orientation buffer around chemical and hazard-sensitive production or storage facilities. Its Overpass selectors intentionally use targeted chemical tags (`["industrial"="chemical"]`, `["man_made"="works"]["product"~"chemical",i]`, `["man_made"="works"]["industrial"="chemical"]`) rather than broad `["landuse"="industrial"]` or generic `["man_made"="works"]` queries, which would falsely flag ordinary commercial parks, retail garden centers, logistics warehouses, or craft workshops.

---

## 4. Maintaining Manual Zones (`data/manual-zones.geojson`)

Unmapped private objects (such as newly thatched roofs, half-timbered houses, or private liquid-gas tanks) and verified industrial plant perimeters that lack specific chemical subtags in OpenStreetMap (such as the Bruno Bock plant perimeter in Marschacht, OSM `way/23329897`) are maintained in [`data/manual-zones.geojson`](./data/manual-zones.geojson).

### Drawing or Refining Geometries

1. Open [geojson.io](https://geojson.io/) and locate the building, tank, or outer site property boundary.
2. Draw a `Point` (for single objects like tanks) or a `Polygon` (recommended for buildings or full industrial site boundaries so the safety radius buffers outward from the actual perimeter rather than a center point).
3. Copy the resulting WGS84 (`EPSG:4326`) feature into `features` in [`data/manual-zones.geojson`](./data/manual-zones.geojson) with a valid `categoryId`:

```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "properties": {
        "categoryId": "thatch",
        "note": "Verified thatched-roof building"
      },
      "geometry": {
        "type": "Point",
        "coordinates": [10.3578, 53.4142]
      }
    }
  ]
}
```

- Valid `categoryId` values: `thatch`, `fuel_biogas`, `chemical_industrial`, `sensitive_facilities`, `church`, `agriculture`, `green_roof`, `nature_reserve`.
- By default, manual geometries are buffered by the category's `bufferMeters`, unioned with OSM features of the same category, and clipped to the Samtgemeinde boundary.
- If a manual `Polygon` already represents the final outer prohibition zone and must **not** be buffered again, add `"alreadyBuffered": true` to its `properties`.
- Run `bun run build:data`, verify with `bun run typecheck && bun run build`, and open a Pull Request including both `data/manual-zones.geojson` and the updated files in `public/data/`.

---

## 5. GitHub Pages Deployment & CI/CD Workflows

### Enabling GitHub Pages

1. Navigate to **Settings → Pages** in the GitHub repository.
2. Under **Build and deployment → Source**, select **GitHub Actions**.
3. Push to `main` or manually trigger **Build and Deploy to GitHub Pages** ([`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml)).

#### Custom Domain Note (`NEXT_PUBLIC_BASE_PATH`)

By default, `.github/workflows/deploy.yml` builds with:

```yaml
NEXT_PUBLIC_BASE_PATH: /${{ github.event.repository.name }}
```

so assets and client `fetch()` calls resolve under `https://<user>.github.io/<repo-name>/`. If deploying to a **custom root domain** (`/`), change `NEXT_PUBLIC_BASE_PATH` to `""` in `.github/workflows/deploy.yml`.

### Automated Geodata Refresh (`update-data.yml`)

[`.github/workflows/update-data.yml`](./.github/workflows/update-data.yml) runs on the 1st of every month (and on manual `workflow_dispatch`) to rebuild `public/data/` from Overpass API:

- **`delivery_mode: pr` (default):** Pushes updated files to `data/osm-update` and idempotently opens or updates a Pull Request via the GitHub CLI (`gh`).
- **`delivery_mode: direct`:** Available on manual dispatch to commit and push updated geodata directly to `main`.

**Required Repository Setting:** Under **Settings → Actions → General → Workflow permissions**, ensure **Allow GitHub Actions to create and approve pull requests** is enabled so `update-data.yml` can create PRs.

---

## 6. Git SHA-256 Repository Note

This repository uses Git's **SHA-256 object format** (`--object-format=sha256`).

- **Why manual checkout is required:** Standard `actions/checkout` initializes a SHA-1 repository by default and attempts to fetch the 64-character commit hash directly (`fatal: couldn't find remote ref <64-char-sha256>`). Third-party Git/PR actions often make similar 40-character SHA-1 assumptions.
- **How workflows handle SHA-256:** Both [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml) and [`.github/workflows/update-data.yml`](./.github/workflows/update-data.yml) run an inline `git init --object-format=sha256` + branch-ref `git fetch` step using a masked ephemeral HTTP authorization header (never persisted in `.git/config`), and `update-data.yml` uses the pre-installed GitHub CLI (`gh`) instead of third-party PR actions.
- **Do not revert to `actions/checkout`:** Keep these manual SHA-256 checkout and `gh` CLI steps intact unless GitHub adds verified end-to-end SHA-256 support across runner actions.
