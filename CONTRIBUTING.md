# Contributing & Technical Guide

Technical documentation for maintaining, extending, and deploying the **Fireworks Prohibition Zones Map — Northern Germany (Niedersachsen, Schleswig-Holstein, Hamburg & Bremen)** (`elbmarsch-fireworks-map`), a purely static **Next.js (App Router) + Bun** web application backed by **Hybrid PMTiles** vector tiles and hosted on GitHub Pages.

---

## 1. Tech Stack & Hybrid PMTiles Architecture

- **Runtime & Package Manager:** [Bun](https://bun.sh/) (pure TypeScript — zero Python/GDAL/PostGIS dependencies)
- **Framework:** [Next.js](https://nextjs.org/) (App Router, static HTML export via `output: "export"`)
- **Map Engine:** [MapLibre GL JS](https://maplibre.org/) + [`pmtiles`](https://github.com/protomaps/PMTiles) protocol (`pmtiles://` HTTP Range Requests) over free [OpenFreeMap](https://openfreemap.org/) base tiles
- **Geospatial Pipeline:** [`osmium-tool`](https://osmcode.org/osmium-tool/) (fast C++ PBF slicing/filtering of Geofabrik `.osm.pbf` extracts), [`@turf/turf`](https://turfjs.org/) (v7, district-parallel buffering/clipping with spatial grid indexing), and [`tippecanoe`](https://github.com/felt/tippecanoe) (PMTiles v3 vector tile generation)
- **Styling & UI Structure:** Tailwind CSS + **Atomic Design** (`atoms`, `molecules`, `organisms`, `templates`)

### Generated Data Artifacts (Decoupled from Git via `data-latest` Release)

The heavy binary/JSON geodata outputs under `public/data/` are **gitignored** and published automatically to the rolling **`data-latest`** GitHub Release (never bloating the SHA-256 Git history):

| File (`public/data/`) | Role | Typical Size (4 States, 605 Regions) |
| --- | --- | --- |
| `zones.pmtiles` | Vector tile archive (`zones` layer, `z9`–`z14`, overzoomed smoothly to `z18` in MapLibre) storing minimal `{ regionId, categoryId }` polygons | ~60.6 MB |
| `admin.pmtiles` | Multi-layer vector tile archive (`z4`–`z12`) containing `regions` (GPU hit-testing), `region_borders`, `district_borders`, `state_borders`, `boundary`, and `mask` | ~4.2 MB |
| `regions-index.json` | Compact client-side index of all 4 states, 63 districts, and 605 regions (`bbox`, `memberMunicipalityNames`, override flags) powering instant combobox search and focus | ~171 KB |
| `meta.json` | Build timestamp, `buildDurationSec`, Geofabrik extract timestamps, per-region/category stats, manual-zone summary, and artifact byte sizes | ~1.2 MB |

### Project Structure

```text
├── .cache/
│   ├── geofabrik/                    # Gitignored local cache of Geofabrik `.osm.pbf` extracts + `.meta.json`
│   └── build-shards/                 # Gitignored per-state GeoJSONSeq shards (`hh`, `hb`, `sh`, `ni`) + `_merged/`
├── .github/
│   ├── ISSUE_TEMPLATE/               # Citizen issue forms (German, Bundesland dropdown + district/municipality inputs)
│   └── workflows/
│       ├── deploy.yml                # Fetches `data-latest` release -> static Next.js build -> GitHub Pages deploy
│       └── update-data.yml           # Monthly matrix CI (`hh`, `hb`, `sh`, `ni`) -> merge -> `data-latest` Release -> triggers deploy
├── data/
│   └── manual-zones/                 # Tracked in Git! Recursively scanned static/manual GeoJSON overlays
│       └── Niedersachsen/
│           └── Landkreis Harburg/
│               └── Samtgemeinde Elbmarsch/
│                   └── bruno-bock-marschacht.geojson
├── public/
│   ├── .nojekyll                     # Disables Jekyll asset filtering on GitHub Pages
│   ├── manifest.webmanifest          # PWA / Web App Manifest
│   └── data/                         # Gitignored runtime artifacts (`.gitkeep` tracked; populated by `fetch:data` or `build:data`)
├── scripts/
│   ├── build-data.ts                 # Geofabrik + osmium-tool + parallel district workers + tippecanoe Hybrid PMTiles pipeline
│   ├── discover-regions.ts           # Pure-TS OSM boundary discovery generating `src/config/catalog/*.generated.json`
│   ├── fetch-release-data.ts         # Downloads `data-latest` GitHub Release assets into `public/data/`
│   ├── manual-zones-loader.ts        # Recursive, deterministic static GeoJSON folder loader & validator
│   └── lib/
│       ├── geofabrik.ts              # Streaming Geofabrik downloader, MD5/ETag verification & osmium CLI wrapper
│       ├── osm-selector.ts           # Overpass-style selector parser, Stage-1 superset builder & GeoJSONSeq parser
│       ├── spatial-utils.ts          # GridSpatialIndex, connected components, RegionClipAccelerator & border extraction
│       └── tippecanoe.ts             # Tippecanoe PMTiles v3 builder & archive header/tilestats verifier
├── src/
│   ├── app/                          # Next.js App Router layout, metadata & root page
│   ├── components/
│   │   ├── atoms/                    # Icons, buttons, LocateButton, swatches, badges
│   │   ├── molecules/                # RegionCombobox (+ Photon address search), MapControlsStack, RegionalNoticesList, modal tabs
│   │   ├── organisms/                # FireworksMap (PMTiles protocol & GPU hit-testing), CategoryLegend, tooltips, InfoRulesModal
│   │   └── templates/                # Full-viewport map explorer state orchestrator
│   ├── config/
│   │   ├── catalog/                  # Generated structural catalogs (`hh`, `hb`, `sh`, `ni`) + `all-states.catalog.ts`
│   │   ├── overrides/                # Curated legal notices & rule overrides per state (`ni`, `sh`, `hh`, `hb`)
│   │   ├── categories.config.ts      # Global `DEFAULT_ZONE_CATEGORIES` + optional `stateLegalDefaults`
│   │   ├── data-source.config.ts     # Geofabrik extract URLs & 4-state `STUDY_AREA_SAFETY_BBOX`
│   │   ├── map.config.ts             # MapLibre zoom range (`minZoom: 5.5`..`maxZoom: 18`), `zonesLayerMinZoom`, Photon config
│   │   ├── rules.config.ts           # Unified entry point merging catalogs + overrides + pure resolver/formatting helpers
│   │   ├── site.config.ts            # Repo/Pages URLs + `withDataBaseUrl(...)` (Same-Origin or optional R2 origin)
│   │   └── states.config.ts          # `STATE_IDS`, `STATE_CONFIGS` (`ni`, `sh`, `hh`, `hb`) & ARS prefixes
│   ├── lib/
│   │   ├── base-path.ts              # Prefixes paths with `NEXT_PUBLIC_BASE_PATH`
│   │   └── geo-queries.ts            # Client-side combobox search, bbox checks & GPU feature rule resolution
│   └── types/
│       └── zones.ts                  # Shared TypeScript interfaces for PMTiles features, `RegionsIndex` & `GeodataMeta`
├── tests/                            # Bun unit tests (selectors, discovery, spatial utils, PMTiles & 34 coverage probes)
├── next.config.ts
├── tsconfig.json                     # Next.js DOM TypeScript config
└── tsconfig.scripts.json             # Bun CLI TypeScript config for `scripts/` and `tests/`
```

---

## 2. Local Development & Verification

### Prerequisites

- [Bun](https://bun.sh/) (required for Next.js, TypeScript, tests, and scripts)
- **For frontend work only (`bun run dev`, `bun run build`):** No GIS tools required — simply fetch the latest prebuilt PMTiles & JSON from the `data-latest` GitHub Release via `bun run fetch:data`.
- **For rebuilding geodata (`bun run build:data`) or re-discovering catalogs (`bun run discover:regions`):**
  - [`osmium-tool`](https://osmcode.org/osmium-tool/) and [`tippecanoe`](https://github.com/felt/tippecanoe):
    - **macOS (Homebrew):** `brew install osmium-tool tippecanoe`
    - **Ubuntu / Debian:** Install `osmium-tool` via `sudo apt-get update && sudo apt-get install -y osmium-tool`, and build `felt/tippecanoe` (v2.79.0) with `build-essential libsqlite3-dev zlib1g-dev` (see `.github/workflows/update-data.yml` for the exact commands).

### Quick Start

```bash
bun install
bun run fetch:data   # Downloads zones.pmtiles, admin.pmtiles, regions-index.json & meta.json from `data-latest`
bun run dev
```

Open `http://localhost:3000` in your browser.

> **Local HTTP Range Requests Note:** `next dev` serves `public/data/*.pmtiles` with HTTP Range support (`206 Partial Content`). If previewing the static `out/` export locally, use a range-capable HTTP server rather than a naive static server that ignores `Range` headers.

### Available Commands

- `bun run dev` — Start the Next.js development server.
- `bun run fetch:data` — Download the 4 published artifacts (`zones.pmtiles`, `admin.pmtiles`, `regions-index.json`, `meta.json`) from the rolling `data-latest` GitHub Release into `public/data/` (supports `--tag=`, `--repo=`, `--out-dir=`, and optional `GITHUB_TOKEN`/`GH_TOKEN`).
- `bun run build:data` — Full Geofabrik `.osm.pbf` → `osmium-tool` → district-parallel Turf.js → `tippecanoe` Hybrid PMTiles pipeline:
  - `--state=hh|hb|sh|ni` (comma-separated or repeated; defaults to all active states): build specific state shard(s) into `.cache/build-shards/<state>/`.
  - `--no-merge`: build state shard(s) only without running the final `tippecanoe` merge (used by matrix CI).
  - `--merge-only`: merge existing `.cache/build-shards/<state>/` shards into `public/data/{zones.pmtiles,admin.pmtiles,regions-index.json,meta.json}`.
  - `--offline` (or `--no-download`): reuse cached `.osm.pbf` files in `.cache/geofabrik/` with zero network traffic.
  - `--force-download`: bypass cached MD5/ETag checks and re-download Geofabrik extracts.
  - `--cleanup-pbf`: delete raw cached `.osm.pbf` extracts right after clipping to conserve runner disk space (used in CI).
  - `--keep-temp`: preserve temporary `osmium` working directories for debugging.
- `bun run discover:regions` — Re-scan cached Geofabrik `.osm.pbf` extracts via `osmium-tool` to regenerate `src/config/catalog/{hh,hb,sh,ni}.generated.json` (supports `--state=hh|hb|sh|ni`).
- `bun test` — Run all unit tests (OSM selectors, catalog discovery, spatial utils, rules resolvers, PMTiles v3 attribute verification, and all 28 INSIDE / 6 OUTSIDE coverage probes).
- `bun run typecheck` — Strict TypeScript check across `tsconfig.json` and `tsconfig.scripts.json`.
- `bun run build` — Build the static export into `out/`.

### Optional Environment Variables

- `NEXT_PUBLIC_BASE_PATH` — Subpath prefix when hosting under `https://<user>.github.io/<repo-name>/` (leave unset or `""` for local dev and root custom domains).
- `NEXT_PUBLIC_SITE_URL` — Canonical/live site URL used for absolute OpenGraph & Twitter Card metadata in `src/app/layout.tsx`.
- `NEXT_PUBLIC_DATA_BASE_URL` — **Opt-in external data origin** (e.g. a Cloudflare R2 public bucket URL with CORS + HTTP Range Requests enabled). When unset (default), `withDataBaseUrl(...)` in [`src/config/site.config.ts`](./src/config/site.config.ts) serves all PMTiles and JSON files Same-Origin from `${NEXT_PUBLIC_BASE_PATH}/data/`. Switching to R2 requires setting this single env var — zero map code changes.
- `NEXT_PUBLIC_MAP_STYLE_URL` — Override the default OpenFreeMap Positron vector style JSON URL.
- `NEXT_PUBLIC_REPO_URL` — Override the GitHub repository URL in [`src/config/site.config.ts`](./src/config/site.config.ts).
- `GEOFABRIK_CACHE_DIR` — Override the local Geofabrik PBF cache directory (default: `.cache/geofabrik`).

---

## 3. Modular Region Catalogs, Overrides & Rules Architecture

The configuration layer under `src/config/` cleanly separates generated structural data from hand-curated legal rules:

1. **Generated structural catalogs (`src/config/catalog/{hh,hb,sh,ni}.generated.json` + `all-states.catalog.ts`):**
   - Produced by `bun run discover:regions` directly from Geofabrik `.osm.pbf` boundaries (63 districts, 605 administrative units across NI, SH, HH & HB; 48/48 legacy NI slugs preserved).
   - Never hand-edit `.generated.json` files for legal text or distance overrides.
2. **Curated per-state overrides (`src/config/overrides/{ni,sh,hh,hb}.overrides.ts`):**
   - Stores verified `legalNotice` entries, `specialRegionalBanNotice` (e.g. island-wide or inner-city decrees), and per-region `zoneOverrides` (`bufferMeters`, `enabled`, `label`, `reason`, `legalBasis`, `radiusOrigin`, `extraOsmQueries`).
   - All unverified units default automatically to neutral federal `§ 23 Abs. 1 1. SprengV` baseline rules (`usesBaselineRules: true`).
3. **Global categories (`src/config/categories.config.ts`) & unified resolver (`src/config/rules.config.ts`):**
   - `getEffectiveZoneRule(regionId, categoryId)` resolves precedence in order: **Global category default → `stateLegalDefaults[stateId]` → `region.zoneOverrides[categoryId]`**.

> **When to re-run `build:data` vs. `build`:**
> - Changing **`bufferMeters`**, **`enabled`**, **`osmQueries` / `extraOsmQueries`**, **`data/manual-zones/**`**, or **`catalog/*.generated.json`** changes tile geometries — re-run `bun run build:data` (or trigger the `Refresh OpenStreetMap Geodata` workflow).
> - Changing only **`color`**, **`fillOpacity`**, **`label`**, **`reason`**, **`legalBasis`**, **`radiusOrigin`**, **`legalNotice`**, or **`specialRegionalBanNotice`** requires **only `bun run build`** (zero tile rebuild, because `zones.pmtiles` stores strictly `{ regionId, categoryId }`).

### Note on `chemical_industrial` Selectors

`chemical_industrial` intentionally matches only targeted chemical tags (`["industrial"="chemical"]`, `["man_made"="works"]["product"~"chemical",i]`, `["man_made"="works"]["industrial"="chemical"]`) rather than broad `landuse=industrial`. `build-data.ts` logs a read-only match report on every merge.

---

## 4. Maintaining Static / Manual Zones (`data/manual-zones/`)

Verified manual overlays (e.g., private thatched roofs, above-ground tanks, or industrial sites lacking chemical OSM subtags like `bruno-bock-marschacht.geojson`) live under **`data/manual-zones/`** and stay tracked in Git:

```text
data/manual-zones/
├── Niedersachsen/
│   └── Landkreis Harburg/
│       └── Samtgemeinde Elbmarsch/
│           └── bruno-bock-marschacht.geojson
├── Schleswig-Holstein/
├── Hamburg/
└── Bremen/
```

- Every `.geojson` file (case-insensitive) at any depth is loaded recursively by `scripts/manual-zones-loader.ts` (spaces and German umlauts supported; dotfiles and non-`.geojson` files ignored).
- Folders are strictly organizational; `properties.categoryId` and the intersecting region's effective rule control buffering and styling.
- Both `FeatureCollection` and standalone `Feature` files are validated strictly; out-of-bounds features are checked against the merged 4-state boundary during `--merge-only`.

---

## 5. CI/CD Workflows & Rolling `data-latest` Release

### A. Automated Region Discovery (`.github/workflows/discover-regions.yml`)

All 16 German federal states are registered in `src/config/states.config.ts`, `src/config/data-source.config.ts`, `src/config/catalog/*.generated.json`, and `src/config/overrides/*.overrides.ts`. States not yet discovered ship as empty stubs (`regionCount: 0`) so local builds stay fast and lightweight.

To populate additional federal states **without downloading multi-GB Geofabrik extracts locally**, trigger **Actions → Discover OSM Administrative Regions** (`workflow_dispatch`):

- `states`: `"missing"` (all unpopulated states), `"all"`, or a comma-separated wave such as `"be,mv,bb"` or `"st,sn,th,sl,rp,he"`.
- Downloads one Geofabrik PBF at a time sequentially via `curl -4`, runs `bun run discover:regions -- --state=<id>`, deletes the raw PBF immediately to conserve disk space, validates TypeScript + discovery tests, and opens/updates a Pull Request with the generated `src/config/catalog/*.generated.json` files.
- Once merged, `ACTIVE_STATE_IDS`, map viewport/copy, and `update-data.yml` automatically pick up the newly populated states (auto-switching headlines/metadata to **Deutschland** once all 16 states are populated).

### B. Automated Geodata Refresh (`.github/workflows/update-data.yml`)

Runs monthly on the **1st at 04:15 UTC** (`cron: "15 4 1 * *"`) or via manual `workflow_dispatch`:

1. **`plan`:** Resolves `ACTIVE_STATE_IDS` (populated catalogs) and the exact set of needed Geofabrik extracts dynamically.
2. **`fetch-extracts` (`max-parallel: 1`):** Downloads each needed Geofabrik `.osm.pbf` sequentially via `curl -4` with MD5 verification and uploads one artifact per extract (`geofabrik-<id>`).
3. **`build-state` matrix (dynamic active states, 120m timeout):**
   - Checks out the repo via manual SHA-256 Git checkout, installs `osmium-tool`, downloads only the specific `geofabrik-<id>` artifacts required for that state, runs `bun run build:data -- --state=<state> --no-merge --cleanup-pbf --offline`, and uploads `.cache/build-shards/<state>/` as a 1-day workflow artifact.
4. **`merge-and-publish` (`needs: [plan, build-state]`, 60m timeout):**
   - Reclaims extra runner disk space when >4 states are active, restores/compiles pinned `felt/tippecanoe` (`v2.79.0`), downloads all active state shards, runs `bun run build:data -- --merge-only`, enforces dynamic size & region-count guardrails, writes a summary to `$GITHUB_STEP_SUMMARY`, uploads the 4 assets to the rolling **`data-latest`** GitHub Release via `gh release upload ... --clobber`, optionally uploads them to **Cloudflare R2** if `vars.R2_BUCKET` + `vars.R2_ENDPOINT` (and `secrets.R2_ACCESS_KEY_ID` + `secrets.R2_SECRET_ACCESS_KEY`) are configured, and triggers **`deploy.yml`** automatically.

### C. Static Site Deployment (`.github/workflows/deploy.yml`)

Triggered on push to `main`, manual `workflow_dispatch`, or automatically by `update-data.yml`:

1. Checks out the repo via manual SHA-256 checkout.
2. When `vars.DATA_BASE_URL` is **unset (default Same-Origin GitHub Pages mode)**: downloads `zones.pmtiles`, `admin.pmtiles`, `regions-index.json`, and `meta.json` from GitHub Release **`data-latest`** into `public/data/`. When `vars.DATA_BASE_URL` is **set (Cloudflare R2 mode)**: skips bundling the heavy geodata into `out/data/` so GitHub Pages stays lightweight.
3. Runs `bun run typecheck` and `bun run build` with:
   - `NEXT_PUBLIC_BASE_PATH: /${{ github.event.repository.name }}` (set to `""` for a custom root domain)
   - `NEXT_PUBLIC_SITE_URL: https://${{ github.repository_owner }}.github.io/${{ github.event.repository.name }}` (override for a custom domain)
   - `NEXT_PUBLIC_DATA_BASE_URL: ${{ vars.DATA_BASE_URL }}` (optional Cloudflare R2 public origin).
4. Deploys `out/` to GitHub Pages.

---

## 6. Git SHA-256 Repository Note

This repository uses Git's **SHA-256 object format** (`--object-format=sha256`).

- **Why manual checkout is required:** Standard `actions/checkout` initializes a SHA-1 repository by default and fails when fetching a 64-character SHA-256 commit hash. Third-party Git/Release actions often carry similar 40-character SHA-1 assumptions.
- **How workflows handle SHA-256:** Both [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml) and [`.github/workflows/update-data.yml`](./.github/workflows/update-data.yml) run an inline `git init --object-format=sha256` + ref-based `git fetch` using a masked ephemeral HTTP authorization header (never stored in `.git/config`), and release management uses the pre-installed GitHub CLI (`gh`).
- **Do not revert to `actions/checkout`:** Keep the manual SHA-256 checkout and `gh` CLI steps intact unless GitHub provides verified end-to-end SHA-256 runner action support.
