import {
  WORLD_SIZE,
  createId,
  ROAD_TIER_DEFAULTS,
  type BuildingFeature,
  type Point2D,
  type RoadFeature,
  type RoadTier,
  type WaterFeature,
  type ZoneFeature,
} from './MapSchema';
import { simplifyPointsRDP } from './SplineEngine';

export type TraceMode = 'google-maps' | 'dark-map' | 'light-map' | 'photo';

export interface VectorizeOptions {
  mode: TraceMode;
  roadThreshold: number; // 0..255
  buildingThreshold: number; // 0..255
  simplifyEpsilon: number; // 1..14 world units
  minBuildingArea: number; // px^2 in working grid
  extractRoads: boolean;
  extractBuildings: boolean;
  extractWater: boolean;
}

export interface VectorizeResult {
  roads: RoadFeature[];
  buildings: BuildingFeature[];
  water: WaterFeature[];
  zones: ZoneFeature[];
  elapsedMs: number;
}

function toWorkingGrid(imageData: ImageData, maxDim = 380, mapWidth = WORLD_SIZE, mapHeight = WORLD_SIZE) {
  const { width, height, data } = imageData;
  const scale = Math.min(1, maxDim / Math.max(width, height));
  const w = Math.max(24, Math.round(width * scale));
  const h = Math.max(24, Math.round(height * scale));
  const lum = new Uint8Array(w * h);
  const rArr = new Uint8Array(w * h);
  const gArr = new Uint8Array(w * h);
  const bArr = new Uint8Array(w * h);
  const chroma = new Uint8Array(w * h);

  for (let y = 0; y < h; y++) {
    const sy = Math.min(height - 1, Math.floor((y / h) * height));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(width - 1, Math.floor((x / w) * width));
      const p = (sy * width + sx) * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const idx = y * w + x;
      rArr[idx] = r;
      gArr[idx] = g;
      bArr[idx] = b;
      lum[idx] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      chroma[idx] = Math.max(r, g, b) - Math.min(r, g, b);
    }
  }

  const fit = Math.min(mapWidth / w, mapHeight / h);
  const offX = (mapWidth - w * fit) * 0.5;
  const offY = (mapHeight - h * fit) * 0.5;
  const toWorld = (x: number, y: number): Point2D => ({
    x: offX + x * fit,
    y: offY + y * fit,
  });

  return { w, h, lum, rArr, gArr, bArr, chroma, fit, toWorld };
}

function computeDistanceTransform(mask: Uint8Array, w: number, h: number): Float32Array {
  const dist = new Float32Array(w * h);
  for (let i = 0; i < mask.length; i++) {
    dist[i] = mask[i] ? 1e5 : 0;
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      let d = dist[idx];
      if (d === 0) continue;
      if (x > 0) d = Math.min(d, dist[idx - 1] + 1);
      if (y > 0) {
        d = Math.min(d, dist[idx - w] + 1);
        if (x > 0) d = Math.min(d, dist[idx - w - 1] + 1.414);
        if (x < w - 1) d = Math.min(d, dist[idx - w + 1] + 1.414);
      }
      dist[idx] = d;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const idx = y * w + x;
      let d = dist[idx];
      if (d === 0) continue;
      if (x < w - 1) d = Math.min(d, dist[idx + 1] + 1);
      if (y < h - 1) {
        d = Math.min(d, dist[idx + w] + 1);
        if (x < w - 1) d = Math.min(d, dist[idx + w + 1] + 1.414);
        if (x > 0) d = Math.min(d, dist[idx + w - 1] + 1.414);
      }
      dist[idx] = d;
    }
  }
  return dist;
}

function dilateMask(src: Uint8Array, w: number, h: number, radius = 1): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      let hit = 0;
      for (let ny = y0; ny <= y1 && !hit; ny++) {
        const row = ny * w;
        for (let nx = x0; nx <= x1; nx++) {
          if (src[row + nx]) {
            hit = 1;
            break;
          }
        }
      }
      out[y * w + x] = hit;
    }
  }
  return out;
}

function erodeMask(src: Uint8Array, w: number, h: number, radius = 1): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(w * h);
  for (let y = radius; y < h - radius; y++) {
    for (let x = radius; x < w - radius; x++) {
      let ok = 1;
      for (let dy = -radius; dy <= radius && ok; dy++) {
        const row = (y + dy) * w;
        for (let dx = -radius; dx <= radius; dx++) {
          if (!src[row + x + dx]) {
            ok = 0;
            break;
          }
        }
      }
      out[y * w + x] = ok;
    }
  }
  return out;
}

function closeMask(src: Uint8Array, w: number, h: number, radius = 2): Uint8Array<ArrayBuffer> {
  return erodeMask(dilateMask(src, w, h, radius), w, h, radius);
}

/**
 * Zhang-Suen parallel thinning to extract a 1px connected skeleton from binary road pixels.
 */
function zhangSuenThin(src: Uint8Array, w: number, h: number, maxIter = 24): Uint8Array {
  const img = new Uint8Array(src);
  const toClear: number[] = [];

  for (let iter = 0; iter < maxIter; iter++) {
    let changed = false;

    for (let step = 0; step < 2; step++) {
      toClear.length = 0;
      for (let y = 1; y < h - 1; y++) {
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
          const idx = row + x;
          if (!img[idx]) continue;

          const p2 = img[idx - w];
          const p3 = img[idx - w + 1];
          const p4 = img[idx + 1];
          const p5 = img[idx + w + 1];
          const p6 = img[idx + w];
          const p7 = img[idx + w - 1];
          const p8 = img[idx - 1];
          const p9 = img[idx - w - 1];

          const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (b < 2 || b > 6) continue;

          let a = 0;
          if (!p2 && p3) a++;
          if (!p3 && p4) a++;
          if (!p4 && p5) a++;
          if (!p5 && p6) a++;
          if (!p6 && p7) a++;
          if (!p7 && p8) a++;
          if (!p8 && p9) a++;
          if (!p9 && p2) a++;
          if (a !== 1) continue;

          if (step === 0) {
            if (p2 * p4 * p6 !== 0) continue;
            if (p4 * p6 * p8 !== 0) continue;
          } else {
            if (p2 * p4 * p8 !== 0) continue;
            if (p2 * p6 * p8 !== 0) continue;
          }
          toClear.push(idx);
        }
      }
      if (toClear.length > 0) {
        changed = true;
        for (let i = 0; i < toClear.length; i++) img[toClear[i]] = 0;
      }
    }

    if (!changed) break;
  }

  return img;
}

const NEIGHBORS_8 = [
  [-1, 0], [1, 0], [0, -1], [0, 1],
  [-1, -1], [1, -1], [-1, 1], [1, 1],
];

function traceSkeletonChains(
  skel: Uint8Array,
  dist: Float32Array,
  w: number,
  h: number,
  toWorld: (x: number, y: number) => Point2D,
  fit: number,
  simplifyEpsilon: number,
  minChainLen: number
): RoadFeature[] {
  const deg = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (!skel[idx]) continue;
      let count = 0;
      for (const [dx, dy] of NEIGHBORS_8) {
        if (skel[(y + dy) * w + (x + dx)]) count++;
      }
      deg[idx] = count;
    }
  }

  const visitedEdge = new Set<string>();
  const edgeKey = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  const chains: Array<{ pts: Point2D[]; avgRadius: number }> = [];

  const traceFrom = (start: number, next: number) => {
    const k0 = edgeKey(start, next);
    if (visitedEdge.has(k0)) return;
    visitedEdge.add(k0);

    const pts: Point2D[] = [];
    let radSum = dist[start];
    let radCount = 1;
    pts.push({ x: start % w, y: Math.floor(start / w) });

    let prev = start;
    let cur = next;
    for (let guard = 0; guard < 2400; guard++) {
      pts.push({ x: cur % w, y: Math.floor(cur / w) });
      radSum += dist[cur];
      radCount += 1;

      if (deg[cur] !== 2) break;
      const cx = cur % w;
      const cy = Math.floor(cur / w);
      let candidate = -1;
      for (const [dx, dy] of NEIGHBORS_8) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const nIdx = ny * w + nx;
        if (!skel[nIdx] || nIdx === prev) continue;
        if (visitedEdge.has(edgeKey(cur, nIdx))) continue;
        candidate = nIdx;
        break;
      }
      if (candidate === -1) break;
      visitedEdge.add(edgeKey(cur, candidate));
      prev = cur;
      cur = candidate;
    }

    if (pts.length >= minChainLen) {
      chains.push({ pts, avgRadius: radSum / Math.max(1, radCount) });
    }
  };

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (!skel[idx] || deg[idx] === 2 || deg[idx] === 0) continue;
      for (const [dx, dy] of NEIGHBORS_8) {
        const nIdx = (y + dy) * w + (x + dx);
        if (skel[nIdx]) traceFrom(idx, nIdx);
      }
    }
  }

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (!skel[idx] || deg[idx] !== 2) continue;
      for (const [dx, dy] of NEIGHBORS_8) {
        const nIdx = (y + dy) * w + (x + dx);
        if (skel[nIdx]) traceFrom(idx, nIdx);
      }
    }
  }

  chains.sort((a, b) => b.pts.length - a.pts.length);
  const roads: RoadFeature[] = [];
  const limit = 300;

  for (let i = 0; i < Math.min(limit, chains.length); i++) {
    const c = chains[i];
    const worldPts = c.pts.map((p) => toWorld(p.x, p.y));
    const simplified = simplifyPointsRDP(worldPts, Math.max(2, simplifyEpsilon));
    if (simplified.length < 2) continue;

    const strokeWorld = Math.max(3, c.avgRadius * 1.85 * fit);
    let tier: RoadTier = 'local';
    if (strokeWorld >= 18) tier = 'highway';
    else if (strokeWorld >= 11) tier = 'arterial';
    else if (strokeWorld <= 5.5) tier = 'alley';

    const defs = ROAD_TIER_DEFAULTS[tier];
    roads.push({
      id: createId('tr_r'),
      name: `Traced ${defs.label} ${i + 1}`,
      tier,
      width: Math.min(20, Math.max(3.2, strokeWorld * 0.65)),
      dual: tier === 'highway',
      tension: 0.42,
      visible: true,
      nodes: simplified.map((p, idx) => ({
        id: createId(`tn_${idx}`),
        x: p.x,
        y: p.y,
        corner: true,
      })),
    });
  }

  return roads;
}

function traceComponentPolygons(
  mask: Uint8Array,
  w: number,
  h: number,
  minArea: number,
  maxArea: number,
  toWorld: (x: number, y: number) => Point2D,
  simplifyEpsilon: number,
  maxCount: number
): Array<{ points: Point2D[]; area: number }> {
  const labels = new Int32Array(w * h);
  let nextLabel = 1;
  const results: Array<{ points: Point2D[]; area: number }> = [];
  const queue = new Int32Array(w * h);

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const start = y * w + x;
      if (!mask[start] || labels[start]) continue;

      const label = nextLabel++;
      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      labels[start] = label;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % w;
        const cy = Math.floor(cur / w);
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const nbs = [cur - 1, cur + 1, cur - w, cur + w];
        for (const n of nbs) {
          if (n >= 0 && n < w * h && mask[n] && !labels[n]) {
            labels[n] = label;
            queue[tail++] = n;
          }
        }
      }

      const area = tail;
      if (area < minArea || area > maxArea) continue;

      let bx = -1;
      let by = -1;
      outer: for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
          if (labels[py * w + px] === label) {
            bx = px;
            by = py;
            break outer;
          }
        }
      }
      if (bx < 0) continue;

      const cw = [
        [0, -1], [1, -1], [1, 0], [1, 1],
        [0, 1], [-1, 1], [-1, 0], [-1, -1],
      ];
      const boundary: Point2D[] = [];
      let cx = bx;
      let cy = by;
      let dir = 6;

      for (let step = 0; step < 3000; step++) {
        boundary.push(toWorld(cx, cy));
        let found = false;
        const searchStart = (dir + 5) & 7;
        for (let k = 0; k < 8; k++) {
          const d = (searchStart + k) & 7;
          const nx = cx + cw[d][0];
          const ny = cy + cw[d][1];
          if (nx >= 0 && nx < w && ny >= 0 && ny < h && labels[ny * w + nx] === label) {
            cx = nx;
            cy = ny;
            dir = d;
            found = true;
            break;
          }
        }
        if (!found || (cx === bx && cy === by && step > 1)) break;
      }

      if (boundary.length < 4) continue;
      const simplified = simplifyPointsRDP(boundary, Math.max(2, simplifyEpsilon));
      if (simplified.length >= 3) {
        results.push({ points: simplified, area });
      }
    }
  }

  results.sort((a, b) => b.area - a.area);
  return results.slice(0, maxCount);
}

export function vectorizeImageData(
  imageData: ImageData,
  options: VectorizeOptions,
  mapWidth = WORLD_SIZE,
  mapHeight = WORLD_SIZE
): VectorizeResult {
  const t0 = performance.now();
  const isGoogle = options.mode === 'google-maps';
  const { w, h, lum, rArr, gArr, bArr, chroma, fit, toWorld } = toWorkingGrid(
    imageData,
    isGoogle ? 600 : 380,
    mapWidth,
    mapHeight
  );
  const total = w * h;

  // 1. Park Zones (Google Maps green parks)
  const parkMask = new Uint8Array(total);
  const zones: ZoneFeature[] = [];
  if (isGoogle) {
    for (let i = 0; i < total; i++) {
      if (gArr[i] > rArr[i] + 10 && gArr[i] > bArr[i] + 6 && lum[i] >= 150) {
        parkMask[i] = 1;
      }
    }
    const cleanParks = erodeMask(dilateMask(parkMask, w, h, 1), w, h, 1);
    const parkPolys = traceComponentPolygons(
      cleanParks,
      w,
      h,
      Math.max(80, options.minBuildingArea * 4),
      total * 0.4,
      toWorld,
      options.simplifyEpsilon * 1.1,
      40
    );
    parkPolys.forEach((p, idx) => {
      zones.push({
        id: createId('tr_park'),
        name: `Park ${idx + 1}`,
        kind: 'park',
        points: p.points,
        smooth: false,
        visible: true,
      });
    });
  }

  // 2. Water mask
  const waterMask = new Uint8Array(total);
  if (options.extractWater) {
    for (let i = 0; i < total; i++) {
      const r = rArr[i];
      const g = gArr[i];
      const b = bArr[i];
      if (isGoogle) {
        // Strict saturated Google Maps cyan/blue water so gray-blue highways aren't misread
        if (b > r + 28 && b >= g + 4 && b > 170) waterMask[i] = 1;
      } else {
        const isBlueTint = b > r + 10 && b >= g - 2;
        const isDarkSlateWater = options.mode === 'dark-map' && b > r + 6 && lum[i] >= 35 && lum[i] <= 170;
        const isBrightOcean = options.mode === 'light-map' && b > r + 22 && b > 100;
        if ((isBlueTint && b > 55) || isDarkSlateWater || isBrightOcean) {
          waterMask[i] = 1;
        }
      }
    }
  }

  const water: WaterFeature[] = [];
  if (options.extractWater) {
    const cleanedWater = erodeMask(dilateMask(waterMask, w, h, 1), w, h, 1);
    const polys = traceComponentPolygons(
      cleanedWater,
      w,
      h,
      Math.max(50, options.minBuildingArea * 4),
      total * 0.65,
      toWorld,
      options.simplifyEpsilon * 1.4,
      24
    );
    polys.forEach((p, idx) => {
      water.push({
        id: createId('tr_w'),
        name: `Water Body ${idx + 1}`,
        kind: 'lake',
        points: p.points,
        width: 24,
        visible: true,
      });
    });
  }

  // 3. Road binary mask
  const rawRoadMask = new Uint8Array(total);
  let roadMask: Uint8Array = rawRoadMask;
  if (options.extractRoads) {
    if (isGoogle) {
      // Bright neutral white streets OR Google Maps pale gray-blue highways, strictly excluding parks & POI pins
      const thr = Math.max(200, Math.min(254, options.roadThreshold));
      for (let i = 0; i < total; i++) {
        if (waterMask[i] || parkMask[i]) continue;
        const r = rArr[i];
        const b = bArr[i];
        const isWhiteRoad = lum[i] >= thr && chroma[i] <= 18;
        const isPaleBlueHwy = b > r + 6 && b - r <= 50 && lum[i] >= 125 && lum[i] <= 212 && chroma[i] <= 62;
        if (isWhiteRoad || isPaleBlueHwy) {
          rawRoadMask[i] = 1;
        }
      }
      // Bridge dark street labels ("Dekalb Ave", "Myrtle Ave") printed inside white road corridors
      roadMask = closeMask(rawRoadMask, w, h, 2);
    } else if (options.mode === 'dark-map') {
      for (let i = 0; i < total; i++) {
        if (!waterMask[i] && lum[i] >= options.roadThreshold) rawRoadMask[i] = 1;
      }
    } else if (options.mode === 'light-map') {
      for (let i = 0; i < total; i++) {
        if (!waterMask[i] && lum[i] <= options.roadThreshold) rawRoadMask[i] = 1;
      }
    } else {
      const edgeThr = Math.max(20, options.roadThreshold * 0.55);
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          if (waterMask[i]) continue;
          const gx =
            -lum[i - w - 1] + lum[i - w + 1] - 2 * lum[i - 1] + 2 * lum[i + 1] - lum[i + w - 1] + lum[i + w + 1];
          const gy =
            -lum[i - w - 1] - 2 * lum[i - w] - lum[i - w + 1] + lum[i + w - 1] + 2 * lum[i + w] + lum[i + w + 1];
          if (Math.hypot(gx, gy) >= edgeThr) rawRoadMask[i] = 1;
        }
      }
    }
  }

  let roads: RoadFeature[] = [];
  if (options.extractRoads) {
    const dist = computeDistanceTransform(roadMask, w, h);
    const skel = zhangSuenThin(roadMask, w, h, 20);
    roads = traceSkeletonChains(
      skel,
      dist,
      w,
      h,
      toWorld,
      fit,
      options.simplifyEpsilon,
      isGoogle ? 14 : 6
    );
  }

  // 4. Buildings
  const buildings: BuildingFeature[] = [];
  if (options.extractBuildings) {
    const roadDilated = dilateMask(roadMask, w, h, 1);
    const bMask = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      if (waterMask[i] || parkMask[i] || roadDilated[i]) continue;
      if (isGoogle) {
        if (
          chroma[i] <= 14 &&
          lum[i] >= Math.max(175, options.buildingThreshold - 18) &&
          lum[i] <= Math.min(244, options.buildingThreshold + 10)
        ) {
          bMask[i] = 1;
        }
      } else if (options.mode === 'dark-map') {
        if (lum[i] >= options.buildingThreshold && lum[i] < options.roadThreshold) {
          bMask[i] = 1;
        }
      } else if (options.mode === 'light-map') {
        if (lum[i] > options.roadThreshold && lum[i] <= options.buildingThreshold) {
          bMask[i] = 1;
        }
      } else {
        if (lum[i] >= options.buildingThreshold && lum[i] <= Math.min(245, options.buildingThreshold + 55)) {
          bMask[i] = 1;
        }
      }
    }

    const opened = dilateMask(erodeMask(bMask, w, h, 1), w, h, 1);
    const polys = traceComponentPolygons(
      opened,
      w,
      h,
      Math.max(14, options.minBuildingArea),
      Math.round(total * 0.08),
      toWorld,
      Math.max(2.5, options.simplifyEpsilon * 0.8),
      320
    );
    polys.forEach((p, idx) => {
      buildings.push({
        id: createId('tr_b'),
        name: `Building ${idx + 1}`,
        points: p.points,
        shade: 0.48 + (idx % 4) * 0.08,
        visible: true,
      });
    });
  }

  return {
    roads,
    buildings,
    water,
    zones,
    elapsedMs: Math.round(performance.now() - t0),
  };
}
