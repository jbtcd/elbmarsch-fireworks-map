/**
 * Lightweight, pure-TypeScript spatial utilities for memory-safe geospatial
 * preprocessing:
 *   1. `GridSpatialIndex<T>` — fast uniform-grid 2D bounding-box index
 *   2. `groupIntersectingComponents` — Union-Find connected-component grouping
 *      so Turf `@turf/union` only merges actually-overlapping buffered polygons
 *   3. `extractAdminBorderLines` — build-time precomputation of shared borders
 *      between regions, districts, and states (eliminating browser-side O(N²))
 */

import { booleanPointInPolygon, point } from "@turf/turf";
import type {
  BBox,
  Feature,
  FeatureCollection,
  GeoJsonProperties,
  LineString,
  Position,
} from "geojson";
import type { StateId } from "../../src/config/states.config";
import type { BoundaryGeometry } from "../../src/types/zones";

export function bboxesOverlap2D(a: BBox, b: BBox, marginDeg = 0): boolean {
  return (
    a[2] + marginDeg >= b[0] &&
    a[0] - marginDeg <= b[2] &&
    a[3] + marginDeg >= b[1] &&
    a[1] - marginDeg <= b[3]
  );
}

/**
 * Lightweight uniform-grid 2D spatial index over bounding boxes.
 * Uses a monotonically incrementing stamp array for zero-allocation deduplication
 * during `query()`.
 */
export class GridSpatialIndex<T> {
  private readonly cellSizeDeg: number;
  private readonly cells = new Map<string, number[]>();
  private readonly items: T[] = [];
  private readonly bboxes: BBox[] = [];
  private readonly seenStamp: number[] = [];
  private currentStamp = 0;

  constructor(cellSizeDeg = 0.02) {
    if (!Number.isFinite(cellSizeDeg) || cellSizeDeg <= 0) {
      throw new Error(`Invalid GridSpatialIndex cellSizeDeg: ${cellSizeDeg}`);
    }
    this.cellSizeDeg = cellSizeDeg;
  }

  get size(): number {
    return this.items.length;
  }

  insert(item: T, itemBbox: BBox): void {
    const idx = this.items.length;
    this.items.push(item);
    this.bboxes.push(itemBbox);
    this.seenStamp.push(0);

    const minCx = Math.floor(itemBbox[0] / this.cellSizeDeg);
    const maxCx = Math.floor(itemBbox[2] / this.cellSizeDeg);
    const minCy = Math.floor(itemBbox[1] / this.cellSizeDeg);
    const maxCy = Math.floor(itemBbox[3] / this.cellSizeDeg);

    for (let cx = minCx; cx <= maxCx; cx += 1) {
      for (let cy = minCy; cy <= maxCy; cy += 1) {
        const key = `${cx}:${cy}`;
        let bucket = this.cells.get(key);
        if (!bucket) {
          bucket = [];
          this.cells.set(key, bucket);
        }
        bucket.push(idx);
      }
    }
  }

  query(queryBbox: BBox, marginDeg = 0): readonly T[] {
    if (this.items.length === 0) {
      return [];
    }

    this.currentStamp += 1;
    const stamp = this.currentStamp;

    const qMinX = queryBbox[0] - marginDeg;
    const qMinY = queryBbox[1] - marginDeg;
    const qMaxX = queryBbox[2] + marginDeg;
    const qMaxY = queryBbox[3] + marginDeg;

    const minCx = Math.floor(qMinX / this.cellSizeDeg);
    const maxCx = Math.floor(qMaxX / this.cellSizeDeg);
    const minCy = Math.floor(qMinY / this.cellSizeDeg);
    const maxCy = Math.floor(qMaxY / this.cellSizeDeg);

    const hits: T[] = [];

    for (let cx = minCx; cx <= maxCx; cx += 1) {
      for (let cy = minCy; cy <= maxCy; cy += 1) {
        const bucket = this.cells.get(`${cx}:${cy}`);
        if (!bucket) {
          continue;
        }
        for (let i = 0; i < bucket.length; i += 1) {
          const idx = bucket[i]!;
          if (this.seenStamp[idx] === stamp) {
            continue;
          }
          this.seenStamp[idx] = stamp;

          const itemBox = this.bboxes[idx]!;
          if (
            itemBox[2] >= qMinX &&
            itemBox[0] <= qMaxX &&
            itemBox[3] >= qMinY &&
            itemBox[1] <= qMaxY
          ) {
            hits.push(this.items[idx]!);
          }
        }
      }
    }

    return hits;
  }
}

export interface BoundedItem<T> {
  readonly item: T;
  readonly bbox: BBox;
}

/**
 * Partitions bounded items into connected components whose bounding boxes
 * transitively intersect. Singletons require zero `@turf/union` calls, and
 * multi-item clusters only union genuinely overlapping neighbors.
 */
export function groupIntersectingComponents<T>(
  entries: readonly BoundedItem<T>[],
  cellSizeDeg = 0.01,
): readonly (readonly T[])[] {
  const n = entries.length;
  if (n === 0) {
    return [];
  }
  if (n === 1) {
    return [[entries[0]!.item]];
  }

  const parent = new Int32Array(n);
  const rank = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    parent[i] = i;
  }

  const find = (x: number): number => {
    let root = x;
    while (parent[root] !== root) {
      root = parent[root]!;
    }
    let curr = x;
    while (curr !== root) {
      const next = parent[curr]!;
      parent[curr] = root;
      curr = next;
    }
    return root;
  };

  const unite = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) {
      return;
    }
    if (rank[ra]! < rank[rb]!) {
      parent[ra] = rb;
    } else if (rank[ra]! > rank[rb]!) {
      parent[rb] = ra;
    } else {
      parent[rb] = ra;
      rank[ra] = (rank[ra]! + 1) as number;
    }
  };

  const grid = new GridSpatialIndex<number>(cellSizeDeg);
  for (let i = 0; i < n; i += 1) {
    grid.insert(i, entries[i]!.bbox);
  }

  for (let i = 0; i < n; i += 1) {
    const neighbors = grid.query(entries[i]!.bbox);
    for (let k = 0; k < neighbors.length; k += 1) {
      const j = neighbors[k]!;
      if (j > i) {
        unite(i, j);
      }
    }
  }

  const groups = new Map<number, T[]>();
  for (let i = 0; i < n; i += 1) {
    const root = find(i);
    let bucket = groups.get(root);
    if (!bucket) {
      bucket = [];
      groups.set(root, bucket);
    }
    bucket.push(entries[i]!.item);
  }

  return Array.from(groups.values());
}

// ---------------------------------------------------------------------------
// Build-Time Precomputation of Region / District / State Shared Border Lines
// ---------------------------------------------------------------------------

export interface BorderExtractionRegionInput {
  readonly regionId: string;
  readonly districtId: string;
  readonly stateId: StateId;
  readonly geometry: BoundaryGeometry;
  readonly bbox: BBox;
}

export interface ExtractedAdminBorders {
  readonly regionBorders: FeatureCollection<
    LineString,
    { readonly kind: "region_border" }
  >;
  readonly districtBorders: FeatureCollection<
    LineString,
    { readonly kind: "district_border" }
  >;
  readonly stateBorders: FeatureCollection<
    LineString,
    { readonly kind: "state_border" }
  >;
}

interface Segment2D {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly bbox: BBox;
}

function extractRingSegments(geom: BoundaryGeometry): readonly Segment2D[] {
  const rings: readonly (readonly Position[])[] =
    geom.type === "Polygon"
      ? geom.coordinates
      : geom.coordinates.flatMap((poly) => poly);

  const segments: Segment2D[] = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i += 1) {
      const a = ring[i]!;
      const b = ring[i + 1]!;
      const x1 = a[0] ?? 0;
      const y1 = a[1] ?? 0;
      const x2 = b[0] ?? 0;
      const y2 = b[1] ?? 0;
      if (x1 === x2 && y1 === y2) {
        continue;
      }
      segments.push({
        x1,
        y1,
        x2,
        y2,
        bbox: [
          Math.min(x1, x2),
          Math.min(y1, y2),
          Math.max(x1, x2),
          Math.max(y1, y2),
        ],
      });
    }
  }
  return segments;
}

function pointToSegmentDistSq(px: number, py: number, seg: Segment2D): number {
  const dx = seg.x2 - seg.x1;
  const dy = seg.y2 - seg.y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    const ex = px - seg.x1;
    const ey = py - seg.y1;
    return ex * ex + ey * ey;
  }
  const t = Math.max(
    0,
    Math.min(1, ((px - seg.x1) * dx + (py - seg.y1) * dy) / lenSq),
  );
  const projX = seg.x1 + t * dx;
  const projY = seg.y1 + t * dy;
  const rx = px - projX;
  const ry = py - projY;
  return rx * rx + ry * ry;
}

function isPointNearSegmentIndex(
  px: number,
  py: number,
  segIndex: GridSpatialIndex<Segment2D>,
  tolDeg: number,
  tolSq: number,
): boolean {
  const candidates = segIndex.query([px, py, px, py], tolDeg);
  for (let i = 0; i < candidates.length; i += 1) {
    if (pointToSegmentDistSq(px, py, candidates[i]!) <= tolSq) {
      return true;
    }
  }
  return false;
}

/**
 * Chains contiguous 2-point border segments sharing exact endpoints into longer
 * LineStrings so vector tiles stay compact and crisp without dashed-line artifacts.
 */
function chainBorderSegments(
  edges: readonly (readonly [Position, Position])[],
): readonly (readonly Position[])[] {
  if (edges.length === 0) {
    return [];
  }

  const keyOf = (p: Position): string =>
    `${(p[0] ?? 0).toFixed(5)},${(p[1] ?? 0).toFixed(5)}`;

  const adjacency = new Map<string, number[]>();
  const addAdj = (k: string, idx: number): void => {
    let list = adjacency.get(k);
    if (!list) {
      list = [];
      adjacency.set(k, list);
    }
    list.push(idx);
  };

  for (let i = 0; i < edges.length; i += 1) {
    const [a, b] = edges[i]!;
    addAdj(keyOf(a), i);
    addAdj(keyOf(b), i);
  }

  const used = new Uint8Array(edges.length);
  const chains: Position[][] = [];

  const extendChain = (chain: Position[], atEnd: boolean): void => {
    while (true) {
      const tip = atEnd ? chain[chain.length - 1]! : chain[0]!;
      const tipKey = keyOf(tip);
      const candidates = adjacency.get(tipKey);
      if (!candidates) {
        break;
      }

      let nextIdx = -1;
      for (let i = 0; i < candidates.length; i += 1) {
        const idx = candidates[i]!;
        if (!used[idx]) {
          nextIdx = idx;
          break;
        }
      }
      if (nextIdx < 0) {
        break;
      }

      used[nextIdx] = 1;
      const [a, b] = edges[nextIdx]!;
      const nextPoint = keyOf(a) === tipKey ? b : a;
      if (atEnd) {
        chain.push(nextPoint);
      } else {
        chain.unshift(nextPoint);
      }
    }
  };

  for (let i = 0; i < edges.length; i += 1) {
    if (used[i]) {
      continue;
    }
    used[i] = 1;
    const [a, b] = edges[i]!;
    const chain: Position[] = [a, b];
    extendChain(chain, true);
    extendChain(chain, false);
    chains.push(chain);
  }

  return chains;
}

export interface RegionClipAccelerator {
  readonly regionBbox: BBox;
  readonly regionFeature: Feature<BoundaryGeometry, GeoJsonProperties>;
  /**
   * Fast topological classification of a candidate polygon against this region:
   *   - `"outside"`: strictly outside region (skip without calling `@turf/intersect`)
   *   - `"inside"`: strictly inside region (emit without calling `@turf/intersect`)
   *   - `"straddles"`: region boundary passes through `polyBbox` (must clip with `@turf/intersect`)
   */
  readonly classify: (
    poly: Feature<BoundaryGeometry, GeoJsonProperties>,
    polyBbox: BBox,
  ) => "outside" | "inside" | "straddles";
}

function getFirstVertexOfGeometry(geom: BoundaryGeometry): Position | null {
  if (geom.type === "Polygon") {
    return geom.coordinates[0]?.[0] ?? null;
  }
  return geom.coordinates[0]?.[0]?.[0] ?? null;
}

/**
 * Builds a per-region segment spatial index so polygons that do not touch any
 * region border segment bypass expensive `polyclip-ts` `@turf/intersect` calls.
 *
 * Correctness proof:
 *   If no edge of the region boundary intersects `polyBbox` (i.e. `segIndex.query(polyBbox)`
 *   is empty), and the polygon is connected (single Polygon, no holes crossing the region),
 *   then the polygon cannot cross the region's boundary anywhere — unless the region itself
 *   lies completely inside `polyBbox` (handled by checking `!regionInsidePolyBbox`).
 *   For a single `Polygon`, checking one vertex via `booleanPointInPolygon` is therefore
 *   100% exact. MultiPolygons with >1 disconnected parts fall back to `"straddles"` only
 *   if parts might span outside/inside; if we check one vertex of EVERY part when
 *   `segIndex.query(polyBbox).length === 0`, it is 100% exact for MultiPolygons too!
 */
export function createRegionClipAccelerator(
  regionFeature: Feature<BoundaryGeometry, GeoJsonProperties>,
  regionBbox: BBox,
): RegionClipAccelerator {
  const segments = extractRingSegments(regionFeature.geometry);
  const segIndex = new GridSpatialIndex<Segment2D>(0.01);
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    segIndex.insert(seg, seg.bbox);
  }

  return {
    regionBbox,
    regionFeature,
    classify(poly, polyBbox) {
      if (!bboxesOverlap2D(polyBbox, regionBbox)) {
        return "outside";
      }

      // If polyBbox completely encloses regionBbox, poly could wrap the whole region
      const polyEnclosesRegion =
        polyBbox[0] <= regionBbox[0] &&
        polyBbox[1] <= regionBbox[1] &&
        polyBbox[2] >= regionBbox[2] &&
        polyBbox[3] >= regionBbox[3];
      if (polyEnclosesRegion) {
        return "straddles";
      }

      // Fast check: does ANY edge of the region boundary enter `polyBbox`?
      const borderSegsInBox = segIndex.query(polyBbox);
      if (borderSegsInBox.length > 0) {
        return "straddles";
      }

      // No region boundary edge enters `polyBbox`, and `polyBbox` does not enclose the region.
      // Every connected polygon part is therefore either 100% inside or 100% outside.
      const geom = poly.geometry;
      if (geom.type === "Polygon") {
        const v = getFirstVertexOfGeometry(geom);
        if (!v) return "outside";
        return booleanPointInPolygon(point([v[0]!, v[1]!]), regionFeature)
          ? "inside"
          : "outside";
      }

      // MultiPolygon: check one vertex of each part
      let insideCount = 0;
      let outsideCount = 0;
      for (let i = 0; i < geom.coordinates.length; i += 1) {
        const v = geom.coordinates[i]?.[0]?.[0];
        if (!v) continue;
        if (booleanPointInPolygon(point([v[0]!, v[1]!]), regionFeature)) {
          insideCount += 1;
        } else {
          outsideCount += 1;
        }
        if (insideCount > 0 && outsideCount > 0) {
          return "straddles";
        }
      }

      return insideCount > 0 ? "inside" : "outside";
    },
  };
}

/**
 * Extracts shared internal borders between neighboring regions at build time,
 * classified into three hierarchy layers:
 *   - `regionBorders`: neighboring regions inside the same district
 *   - `districtBorders`: neighboring districts inside the same state
 *   - `stateBorders`: neighboring states
 *
 * Accelerated with `GridSpatialIndex` on both region bboxes and segment bboxes
 * so scaling to 600+ regions runs in milliseconds instead of O(N²).
 */
export function extractAdminBorderLines(
  regions: readonly BorderExtractionRegionInput[],
  toleranceDeg = 0.00018,
): ExtractedAdminBorders {
  const tolSq = toleranceDeg * toleranceDeg;

  const prepared = regions.map((region, idx) => {
    const segments = extractRingSegments(region.geometry);
    const segIndex = new GridSpatialIndex<Segment2D>(0.005);
    for (const seg of segments) {
      segIndex.insert(seg, seg.bbox);
    }
    return {
      idx,
      region,
      segments,
      segIndex,
    };
  });

  const regionGrid = new GridSpatialIndex<number>(0.1);
  for (const item of prepared) {
    regionGrid.insert(item.idx, item.region.bbox);
  }

  const regionEdges: [Position, Position][] = [];
  const districtEdges: [Position, Position][] = [];
  const stateEdges: [Position, Position][] = [];

  const seenRegionEdge = new Set<string>();
  const seenDistrictEdge = new Set<string>();
  const seenStateEdge = new Set<string>();

  for (let i = 0; i < prepared.length; i += 1) {
    const regA = prepared[i]!;
    const neighborIndices = regionGrid.query(regA.region.bbox, toleranceDeg * 2);

    for (let k = 0; k < neighborIndices.length; k += 1) {
      const j = neighborIndices[k]!;
      if (j <= i) {
        continue;
      }
      const regB = prepared[j]!;
      if (
        !bboxesOverlap2D(regA.region.bbox, regB.region.bbox, toleranceDeg * 2)
      ) {
        continue;
      }

      const tier: "state" | "district" | "region" =
        regA.region.stateId !== regB.region.stateId
          ? "state"
          : regA.region.districtId !== regB.region.districtId
            ? "district"
            : "region";

      const targetEdges =
        tier === "state"
          ? stateEdges
          : tier === "district"
            ? districtEdges
            : regionEdges;
      const seenSet =
        tier === "state"
          ? seenStateEdge
          : tier === "district"
            ? seenDistrictEdge
            : seenRegionEdge;

      const bBox = regB.region.bbox;

      for (const segA of regA.segments) {
        if (
          segA.bbox[2] < bBox[0] - toleranceDeg ||
          segA.bbox[0] > bBox[2] + toleranceDeg ||
          segA.bbox[3] < bBox[1] - toleranceDeg ||
          segA.bbox[1] > bBox[3] + toleranceDeg
        ) {
          continue;
        }

        const mx = (segA.x1 + segA.x2) * 0.5;
        const my = (segA.y1 + segA.y2) * 0.5;

        if (
          isPointNearSegmentIndex(mx, my, regB.segIndex, toleranceDeg, tolSq) &&
          isPointNearSegmentIndex(
            segA.x1,
            segA.y1,
            regB.segIndex,
            toleranceDeg,
            tolSq,
          ) &&
          isPointNearSegmentIndex(
            segA.x2,
            segA.y2,
            regB.segIndex,
            toleranceDeg,
            tolSq,
          )
        ) {
          const p1Key = `${segA.x1.toFixed(4)},${segA.y1.toFixed(4)}`;
          const p2Key = `${segA.x2.toFixed(4)},${segA.y2.toFixed(4)}`;
          const edgeKey =
            p1Key < p2Key ? `${p1Key}|${p2Key}` : `${p2Key}|${p1Key}`;
          if (!seenSet.has(edgeKey)) {
            seenSet.add(edgeKey);
            targetEdges.push([
              [segA.x1, segA.y1],
              [segA.x2, segA.y2],
            ]);
          }
        }
      }
    }
  }

  const toCollection = <K extends "region_border" | "district_border" | "state_border">(
    edges: readonly (readonly [Position, Position])[],
    kind: K,
  ): FeatureCollection<LineString, { readonly kind: K }> => {
    const chains = chainBorderSegments(edges);
    const features: Feature<LineString, { readonly kind: K }>[] = chains.map(
      (coords) => ({
        type: "Feature",
        properties: { kind },
        geometry: {
          type: "LineString",
          coordinates: [...coords],
        },
      }),
    );
    return {
      type: "FeatureCollection",
      features,
    };
  };

  return {
    regionBorders: toCollection(regionEdges, "region_border"),
    districtBorders: toCollection(districtEdges, "district_border"),
    stateBorders: toCollection(stateEdges, "state_border"),
  };
}
