# Elbmarsch Fireworks Prohibition Zones Map

Fast, purely static web application built with **Bun**, **Next.js (App Router, Static Export)**, **MapLibre GL JS**, **Tailwind CSS**, and **Turf.js** that interactively visualizes all zones within **Samtgemeinde Elbmarsch** (Drage, Marschacht, and Tespe, Landkreis Harburg, Lower Saxony) where setting off category F2 fireworks is prohibited.

All OpenStreetMap queries, safety-distance buffering, polygon merging, and boundary clipping run ahead of time via `bun run build:data`—never live in the browser.

---

## Tech Stack

- **Runtime & Package Manager:** [Bun](https://bun.sh/)
- **Framework:** [Next.js](https://nextjs.org/) (App Router, `output: "export"`)
- **Map Engine:** [MapLibre GL JS](https://maplibre.org/) with free [OpenFreeMap](https://openfreemap.org/) vector tiles (no API key required)
- **Geospatial Processing:** [`@turf/turf`](https://turfjs.org/) (v7) & `osmtogeojson`
- **Styling & UI Architecture:** Tailwind CSS + Atomic Design (`atoms`, `molecules`, `organisms`, `templates`)

---

## Local Development

Install dependencies and start the development server:

```bash
bun install
bun run dev
```

Open `http://localhost:3000` in your browser.

### Useful Scripts

- `bun run dev` — Start the local Next.js development server.
- `bun run build:data` — Fetch fresh OpenStreetMap data from Overpass API, merge with `data/manual-zones.geojson`, buffer, union, clip to Samtgemeinde Elbmarsch, and write GeoJSON + metadata to `public/data/`.
- `bun run typecheck` — Typecheck both the Next.js application (`tsconfig.json`) and standalone build scripts (`tsconfig.scripts.json`).
- `bun run build` — Produce the static HTML/asset export in `out/`.

---

## Customizing Buffer Distances, Categories & Map Style

### 1. Adjusting Categories or Safety Radii

Edit [`src/config/zones.config.ts`](./src/config/zones.config.ts). Each entry in `ZONE_CATEGORIES` defines:

- `id`: Unique category identifier
- `label`: German display label in the legend, tooltip, and mobile sheet
- `bufferMeters`: Safety radius in meters (`0` keeps original polygon boundaries without buffering)
- `color` / `fillOpacity`: Map fill, outline, and swatch styling
- `reason` & `legalBasis`: German explanation and statutory reference
- `osmQueries`: Overpass QL tag selectors (queried within the Samtgemeinde bounding box expanded by `MAP_CONFIG.queryBboxBufferMeters`)
- `defaultVisible`: Initial checkbox state in the legend

After changing buffer distances, Overpass selectors, or categories, regenerate the static geodata:

```bash
bun run build:data
```

### 2. Switching Vector Tile Style (e.g., to Mapbox)

Edit [`src/config/map.config.ts`](./src/config/map.config.ts) or set `NEXT_PUBLIC_MAP_STYLE_URL` at build time to point to another MapLibre-compatible style JSON URL.

---

## Adding Manual Zones (`data/manual-zones.geojson`)

Unmapped private objects (such as newly thatched roofs, half-timbered houses, or private liquid-gas storage tanks) as well as verified industrial plant perimeters can be maintained manually in [`data/manual-zones.geojson`](./data/manual-zones.geojson).

### Chemical & Hazard-Sensitive Industrial Facilities (`chemical_industrial`)

The `chemical_industrial` category applies a precautionary 200 m safety buffer around chemical and hazard-sensitive production or storage sites. Its Overpass selectors intentionally use targeted chemical tags (`["industrial"="chemical"]`, `["man_made"="works"]["product"~"chemical",i]`, `["man_made"="works"]["industrial"="chemical"]`) rather than broad `["landuse"="industrial"]` or generic `["man_made"="works"]` queries, which would falsely flag ordinary commercial estates, retail garden centers, logistics warehouses, or craft workshops.

When a chemical plant's outer perimeter is mapped in OpenStreetMap without a specific `industrial=chemical` or `product=chemical` tag (for example, the Bruno Bock plant perimeter in Marschacht, OSM `way/23329897`), its verified outer boundary `Polygon` is stored in `data/manual-zones.geojson` with `"categoryId": "chemical_industrial"` so the 200 m buffer is computed accurately from the full site boundary rather than a single point. To refine or add an industrial site perimeter (e.g., via [geojson.io](https://geojson.io/)), export a WGS84 `Polygon` tracing the outer property boundary and add it to `data/manual-zones.geojson`.

### GeoJSON Format

Add standard GeoJSON `Point`, `LineString`, `Polygon`, or `MultiPolygon` features (WGS84 / `EPSG:4326`) with a valid `categoryId` property (`thatch`, `fuel_biogas`, `chemical_industrial`, `sensitive_facilities`, `church`, `agriculture`, `green_roof`, or `nature_reserve`):

```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "properties": {
        "categoryId": "thatch",
        "note": "Private thatched-roof cottage"
      },
      "geometry": {
        "type": "Point",
        "coordinates": [10.3578, 53.4142]
      }
    }
  ]
}
```

- By default, manual geometries are buffered automatically by the category's configured `bufferMeters`, merged with OSM features of the same category, and clipped to the Samtgemeinde boundary.
- If a manual `Polygon` already represents the final prohibition perimeter and should **not** be buffered again, set `"alreadyBuffered": true` in its `properties`.

Run `bun run build:data` after editing `data/manual-zones.geojson` and commit the updated files in `public/data/`.

---

## Deploying to GitHub Pages

1. In your GitHub repository, navigate to **Settings → Pages**.
2. Under **Build and deployment → Source**, select **GitHub Actions**.
3. Push to `main` (or trigger **Build and Deploy to GitHub Pages** manually under the **Actions** tab).

### Custom Domain Note (`NEXT_PUBLIC_BASE_PATH`)

By default, [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml) sets:

```yaml
NEXT_PUBLIC_BASE_PATH: /${{ github.event.repository.name }}
```

so the static export works out of the box at `https://<user>.github.io/<repo-name>/`.  
If you configure a **custom domain** served from `/`, change `NEXT_PUBLIC_BASE_PATH` to `""` in `.github/workflows/deploy.yml`.

### Automated Geodata Refresh (`update-data.yml`)

[`.github/workflows/update-data.yml`](./.github/workflows/update-data.yml) runs on the 1st of every month (and on manual `workflow_dispatch`) to rebuild `public/data/` from Overpass API:

- **Default (`delivery_mode: pr`):** Pushes changes to `data/osm-update` and idempotently opens or updates a Pull Request via the GitHub CLI (`gh`) whenever `public/data/` changes. Ensure **Allow GitHub Actions to create and approve pull requests** is enabled under **Settings → Actions → General**.
- **Direct commit (`delivery_mode: direct`):** Available when triggering the workflow manually to commit and push updated geodata directly to `main`.

---

## Git SHA-256 Repository Note

This repository uses Git's **SHA-256 object format** (`--object-format=sha256`).

- **Why manual checkout is used:** Standard `actions/checkout` initializes a SHA-1 repository by default and attempts to fetch the 64-character commit hash directly (`fatal: couldn't find remote ref <64-char-sha256>`). Similarly, third-party Git/PR actions often assume 40-character SHA-1 commit IDs.
- **How CI workflows handle SHA-256:** Both [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml) and [`.github/workflows/update-data.yml`](./.github/workflows/update-data.yml) run an inline `git init --object-format=sha256` + branch-ref `git fetch` step using a masked ephemeral HTTP authorization header (never stored in `.git/config`), and `update-data.yml` uses the pre-installed GitHub CLI (`gh`) instead of third-party PR actions.
- **Do not revert to `actions/checkout`:** Keep these manual SHA-256 checkout and `gh` PR steps in place unless GitHub adds verified end-to-end SHA-256 object format support across runner actions.
- **Required GitHub repository setting:** Because `update-data.yml` opens Pull Requests by default, verify that **Settings → Actions → General → Workflow permissions → Allow GitHub Actions to create and approve pull requests** is enabled.
