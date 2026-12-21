import {
  WORLD_SIZE,
  THEME_PRESETS,
  YANIS_DASH_GAP_RATIO,
  type HeightmapData,
  type MapTheme,
  type Point2D,
  type TerrainBrushMode,
  type TerrainStyleSettings,
} from './MapSchema';
import { simplifyPointsRDP } from './SplineEngine';

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface ContourBandSVG {
  d: string;
  fill: string;
  stroke?: string;
  strokePathD?: string;
}

export interface VectorTerrainBand {
  fillPathD: string;
  strokePathD: string;
  fill: string;
  stroke: string;
  levelIndex: number;
}

export interface VectorBathymetryBand {
  fillPathD: string;
  fill: string;
}

export interface VectorTerrainGeometry {
  waterBaseColor: string;
  bathymetryBands: VectorBathymetryBand[];
  sandBand?: VectorBathymetryBand;
  landBase: VectorBathymetryBand | null;
  elevationBands: VectorTerrainBand[];
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function hexToRgb(hex: string): RGB {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return { r: 30, g: 33, b: 36 };
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgbToHex({ r, g, b }: RGB): string {
  const to = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

function lerpRgb(a: RGB, b: RGB, t: number): RGB {
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  };
}

function applyHueShift(rgb: RGB, deg: number): RGB {
  if (Math.abs(deg) < 0.5) return rgb;
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const k = 1 / 3;
  const sq = Math.sqrt(k);
  const m00 = cos + (1 - cos) * k;
  const m01 = k * (1 - cos) - sq * sin;
  const m02 = k * (1 - cos) + sq * sin;
  const m10 = k * (1 - cos) + sq * sin;
  const m11 = cos + k * (1 - cos);
  const m12 = k * (1 - cos) - sq * sin;
  const m20 = k * (1 - cos) - sq * sin;
  const m21 = k * (1 - cos) + sq * sin;
  const m22 = cos + k * (1 - cos);
  return {
    r: clamp(rgb.r * m00 + rgb.g * m01 + rgb.b * m02, 0, 255),
    g: clamp(rgb.r * m10 + rgb.g * m11 + rgb.b * m12, 0, 255),
    b: clamp(rgb.r * m20 + rgb.g * m21 + rgb.b * m22, 0, 255),
  };
}

/**
 * Evaluates land RGB color for a given normalized altitude `u` in [0..1].
 * By default (`invertElevation: false`), flat/low areas use `landLowColor` (darker)
 * and higher elevations shift toward `landHighColor` (lighter).
 */
export function evaluateLandColor(
  normalizedU: number,
  style: TerrainStyleSettings,
  theme: MapTheme
): RGB {
  const low = hexToRgb(style.landLowColor);
  const high = hexToRgb(style.landHighColor);
  const sand = hexToRgb(THEME_PRESETS[theme].sandColor);

  let u = clamp(normalizedU, 0, 1);
  if (style.invertElevation) u = 1 - u;

  const gamma = clamp(style.colorGamma, 0.25, 3.0);
  let curved = Math.pow(u, gamma);

  if (style.contourSteps >= 2) {
    curved = Math.round(curved * (style.contourSteps - 1)) / Math.max(1, style.contourSteps - 1);
    curved = clamp(curved, 0, 1);
  }

  // Subtle coastal sand rim in atlas-color mode only when non-inverted very low land
  if (theme === 'atlas-color' && normalizedU < 0.03) {
    const sT = 1 - normalizedU / 0.03;
    const base = lerpRgb(low, high, curved * style.darknessShift);
    return applyHueShift(lerpRgb(base, sand, sT * 0.55), style.colorHueShift);
  }

  const mixT = clamp(curved * clamp(style.darknessShift, 0, 1), 0, 1);
  return applyHueShift(lerpRgb(low, high, mixT), style.colorHueShift);
}

export function sampleElevationAtWorld(
  heightmap: HeightmapData | null,
  worldX: number,
  worldY: number,
  mapWidth = WORLD_SIZE,
  mapHeight = WORLD_SIZE
): number {
  if (!heightmap) return 0;
  const fx = clamp((worldX / Math.max(1, mapWidth)) * (heightmap.width - 1), 0, heightmap.width - 1);
  const fy = clamp((worldY / Math.max(1, mapHeight)) * (heightmap.height - 1), 0, heightmap.height - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(heightmap.width - 1, x0 + 1);
  const y1 = Math.min(heightmap.height - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;

  const v00 = heightmap.data[y0 * heightmap.width + x0];
  const v10 = heightmap.data[y0 * heightmap.width + x1];
  const v01 = heightmap.data[y1 * heightmap.width + x0];
  const v11 = heightmap.data[y1 * heightmap.width + x1];

  const a = v00 + (v10 - v00) * tx;
  const b = v01 + (v11 - v01) * tx;
  return a + (b - a) * ty;
}

/**
 * Soft cosine-falloff terrain sculpting brush for painting custom hills, valleys,
 * rivers/lakes (below sea level), flat plateaus, or smoothing existing heightmaps.
 */
export function sculptHeightmap(
  heightmap: HeightmapData,
  worldX: number,
  worldY: number,
  radiusWorld: number,
  strength: number,
  mode: TerrainBrushMode,
  flatTarget = 18,
  mapWidth = WORLD_SIZE,
  mapHeight = WORLD_SIZE
): HeightmapData {
  const { width, height } = heightmap;
  const src = heightmap.data;
  const next = new Float32Array(src);

  const cx = (worldX / Math.max(1, mapWidth)) * (width - 1);
  const cy = (worldY / Math.max(1, mapHeight)) * (height - 1);
  const rx = Math.max(1.5, (radiusWorld / Math.max(1, mapWidth)) * (width - 1));
  const ry = Math.max(1.5, (radiusWorld / Math.max(1, mapHeight)) * (height - 1));
  const rMax = Math.max(rx, ry);

  const x0 = Math.max(0, Math.floor(cx - rx));
  const x1 = Math.min(width - 1, Math.ceil(cx + rx));
  const y0 = Math.max(0, Math.floor(cy - ry));
  const y1 = Math.min(height - 1, Math.ceil(cy + ry));

  const safeStrength = clamp(strength, 0.05, 1.0);
  const delta = safeStrength * 28;

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d >= rMax) continue;
      const w = 0.5 * (1 + Math.cos((Math.PI * d) / rMax));
      const idx = y * width + x;
      const cur = src[idx];

      if (mode === 'raise') {
        next[idx] = clamp(cur + delta * w, -160, 1200);
      } else if (mode === 'lower') {
        next[idx] = clamp(cur - delta * w, -160, 1200);
      } else if (mode === 'flatten') {
        const blend = clamp(safeStrength * 0.45 * w, 0, 1);
        next[idx] = cur + (flatTarget - cur) * blend;
      } else {
        const xm = x > 0 ? x - 1 : x;
        const xp = x < width - 1 ? x + 1 : x;
        const ym = y > 0 ? y - 1 : y;
        const yp = y < height - 1 ? y + 1 : y;
        const avg = (src[y * width + xm] + src[y * width + xp] + src[ym * width + x] + src[yp * width + x]) * 0.25;
        const blend = clamp(safeStrength * 0.55 * w, 0, 1);
        next[idx] = cur + (avg - cur) * blend;
      }
    }
  }

  let minElevation = Infinity;
  let maxElevation = -Infinity;
  for (let i = 0; i < next.length; i++) {
    if (next[i] < minElevation) minElevation = next[i];
    if (next[i] > maxElevation) maxElevation = next[i];
  }

  return {
    ...heightmap,
    data: next,
    minElevation,
    maxElevation,
    sourceLabel: 'Custom Sculpted Terrain',
  };
}

/**
 * Resamples heightmap onto a clean `res × res` working grid.
 */
function sampleGrid(
  heightmap: HeightmapData,
  res: number,
  mapWidth: number,
  mapHeight: number
): Float32Array {
  const grid = new Float32Array(res * res);
  for (let y = 0; y < res; y++) {
    const wy = (y / (res - 1)) * mapHeight;
    for (let x = 0; x < res; x++) {
      const wx = (x / (res - 1)) * mapWidth;
      grid[y * res + x] = sampleElevationAtWorld(heightmap, wx, wy, mapWidth, mapHeight);
    }
  }
  return grid;
}

/**
 * Separable box/Gaussian smoothing passes so elevation contours are broad,
 * clean, and gently curved rather than noisy or bunched up.
 */
function smoothGrid(src: Float32Array, res: number, passes: number): Float32Array {
  if (passes <= 0) return src.slice();
  let cur = src.slice();
  let tmp = new Float32Array(src.length);

  for (let p = 0; p < passes; p++) {
    // Horizontal pass (1-2-1 Gaussian kernel)
    for (let y = 0; y < res; y++) {
      const row = y * res;
      for (let x = 0; x < res; x++) {
        const xm = x > 0 ? x - 1 : x;
        const xp = x < res - 1 ? x + 1 : x;
        tmp[row + x] = (cur[row + xm] + cur[row + x] * 2 + cur[row + xp]) * 0.25;
      }
    }
    // Vertical pass (1-2-1 Gaussian kernel)
    for (let y = 0; y < res; y++) {
      const ym = y > 0 ? y - 1 : y;
      const yp = y < res - 1 ? y + 1 : y;
      for (let x = 0; x < res; x++) {
        cur[y * res + x] = (tmp[ym * res + x] + tmp[y * res + x] * 2 + tmp[yp * res + x]) * 0.25;
      }
    }
  }
  return cur;
}

/**
 * 2-pass Chamfer distance field on water pixels measuring distance (in grid cells) to shoreline.
 */
function computeShoreDistanceGrid(grid: Float32Array, res: number, seaLevel: number): Float32Array {
  const dist = new Float32Array(res * res);
  const INF = 1e6;
  for (let i = 0; i < grid.length; i++) {
    dist[i] = grid[i] >= seaLevel ? 0 : INF;
  }
  for (let y = 0; y < res; y++) {
    for (let x = 0; x < res; x++) {
      const idx = y * res + x;
      let d = dist[idx];
      if (d === 0) continue;
      if (x > 0) d = Math.min(d, dist[idx - 1] + 1);
      if (y > 0) {
        d = Math.min(d, dist[idx - res] + 1);
        if (x > 0) d = Math.min(d, dist[idx - res - 1] + 1.414);
        if (x < res - 1) d = Math.min(d, dist[idx - res + 1] + 1.414);
      }
      dist[idx] = d;
    }
  }
  for (let y = res - 1; y >= 0; y--) {
    for (let x = res - 1; x >= 0; x--) {
      const idx = y * res + x;
      let d = dist[idx];
      if (d === 0) continue;
      if (x < res - 1) d = Math.min(d, dist[idx + 1] + 1);
      if (y < res - 1) {
        d = Math.min(d, dist[idx + res] + 1);
        if (x < res - 1) d = Math.min(d, dist[idx + res + 1] + 1.414);
        if (x > 0) d = Math.min(d, dist[idx + res - 1] + 1.414);
      }
      dist[idx] = d;
    }
  }
  return dist;
}

const BORDER_EPS = 4.0;
function isOnBorder(p: Point2D, mapWidth: number, mapHeight: number): boolean {
  return (
    p.x <= BORDER_EPS ||
    p.x >= mapWidth - BORDER_EPS ||
    p.y <= BORDER_EPS ||
    p.y >= mapHeight - BORDER_EPS
  );
}

/**
 * Chaikin corner-cutting smoothing for closed rings. Keeps map-border points pinned
 * flush to the outer frame so `evenodd` plateau fills stay perfectly watertight.
 */
function chaikinClosed(
  ring: Point2D[],
  passes: number,
  mapWidth: number,
  mapHeight: number
): Point2D[] {
  let pts = ring;
  for (let pass = 0; pass < passes; pass++) {
    if (pts.length < 4) break;
    const next: Point2D[] = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const aBorder = isOnBorder(a, mapWidth, mapHeight);
      const bBorder = isOnBorder(b, mapWidth, mapHeight);
      if (aBorder && bBorder) {
        next.push(a);
        continue;
      }
      if (aBorder) {
        next.push(a);
        next.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
      } else if (bBorder) {
        next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      } else {
        next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
        next.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
      }
    }
    pts = next;
  }
  return pts;
}

function ringSignedArea(ring: Point2D[]): number {
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

interface ContourPaths {
  fillPathD: string;
  strokePathD: string;
}

/**
 * Watertight padded Marching Squares extractor.
 * Pads grid by 1 cell of `-1e9` so EVERY contour closes cleanly along the map frame.
 * Produces both `fillPathD` (closed rings for `evenodd` plateau fill) and `strokePathD`
 * (interior-only polylines so dashed contour strokes never draw along the outer frame).
 */
function extractContourPaths(
  grid: Float32Array,
  res: number,
  threshold: number,
  simplifyEps: number,
  chaikinPasses: number,
  minAreaWorldSq: number,
  mapWidth: number,
  mapHeight: number
): ContourPaths {
  const pRes = res + 2;
  const padded = new Float32Array(pRes * pRes);
  padded.fill(-1e9);
  for (let y = 0; y < res; y++) {
    const dstRow = (y + 1) * pRes + 1;
    const srcRow = y * res;
    for (let x = 0; x < res; x++) {
      padded[dstRow + x] = grid[srcRow + x];
    }
  }

  const scaleX = mapWidth / (res - 1);
  const scaleY = mapHeight / (res - 1);
  const toWorldX = (gx: number) => clamp((gx - 1) * scaleX, 0, mapWidth);
  const toWorldY = (gy: number) => clamp((gy - 1) * scaleY, 0, mapHeight);

  const interp = (a: number, b: number) => {
    const d = b - a;
    if (Math.abs(d) < 1e-6) return 0.5;
    return clamp((threshold - a) / d, 0, 1);
  };

  // Directed edges keeping high side on the right (CW around peaks, CCW around holes)
  const edges: Array<[number, number, number, number]> = [];
  const pushEdge = (ax: number, ay: number, bx: number, by: number) => {
    edges.push([toWorldX(ax), toWorldY(ay), toWorldX(bx), toWorldY(by)]);
  };

  for (let y = 0; y < pRes - 1; y++) {
    for (let x = 0; x < pRes - 1; x++) {
      const v0 = padded[y * pRes + x]; // TL
      const v1 = padded[y * pRes + x + 1]; // TR
      const v2 = padded[(y + 1) * pRes + x + 1]; // BR
      const v3 = padded[(y + 1) * pRes + x]; // BL

      let mask = 0;
      if (v0 >= threshold) mask |= 8;
      if (v1 >= threshold) mask |= 4;
      if (v2 >= threshold) mask |= 2;
      if (v3 >= threshold) mask |= 1;
      if (mask === 0 || mask === 15) continue;

      const tX = x + interp(v0, v1);
      const tY = y;
      const rX = x + 1;
      const rY = y + interp(v1, v2);
      const bX = x + interp(v3, v2);
      const bY = y + 1;
      const lX = x;
      const lY = y + interp(v0, v3);

      const centerHigh = (v0 + v1 + v2 + v3) * 0.25 >= threshold;

      switch (mask) {
        case 1: pushEdge(lX, lY, bX, bY); break;
        case 2: pushEdge(bX, bY, rX, rY); break;
        case 3: pushEdge(lX, lY, rX, rY); break;
        case 4: pushEdge(rX, rY, tX, tY); break;
        case 5:
          if (centerHigh) {
            pushEdge(lX, lY, tX, tY);
            pushEdge(bX, bY, rX, rY);
          } else {
            pushEdge(lX, lY, bX, bY);
            pushEdge(rX, rY, tX, tY);
          }
          break;
        case 6: pushEdge(bX, bY, tX, tY); break;
        case 7: pushEdge(lX, lY, tX, tY); break;
        case 8: pushEdge(tX, tY, lX, lY); break;
        case 9: pushEdge(tX, tY, bX, bY); break;
        case 10:
          if (centerHigh) {
            pushEdge(tX, tY, rX, rY);
            pushEdge(bX, bY, lX, lY);
          } else {
            pushEdge(tX, tY, lX, lY);
            pushEdge(bX, bY, rX, rY);
          }
          break;
        case 11: pushEdge(tX, tY, rX, rY); break;
        case 12: pushEdge(rX, rY, lX, lY); break;
        case 13: pushEdge(rX, rY, bX, bY); break;
        case 14: pushEdge(bX, bY, lX, lY); break;
      }
    }
  }

  if (edges.length === 0) return { fillPathD: '', strokePathD: '' };

  // Hash endpoints cleanly using quantized coordinates (0.25 world unit tolerance)
  const keyOf = (x: number, y: number) => `${Math.round(x * 4)}_${Math.round(y * 4)}`;
  const startMap = new Map<string, number[]>();
  for (let i = 0; i < edges.length; i++) {
    const k = keyOf(edges[i][0], edges[i][1]);
    let list = startMap.get(k);
    if (!list) {
      list = [];
      startMap.set(k, list);
    }
    list.push(i);
  }

  const used = new Uint8Array(edges.length);
  const fillParts: string[] = [];
  const strokeParts: string[] = [];

  for (let i = 0; i < edges.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const rawRing: Point2D[] = [{ x: edges[i][0], y: edges[i][1] }];
    let curX = edges[i][2];
    let curY = edges[i][3];
    const startKey = keyOf(edges[i][0], edges[i][1]);

    for (let guard = 0; guard < 10000; guard++) {
      const curKey = keyOf(curX, curY);
      if (curKey === startKey) break;
      rawRing.push({ x: curX, y: curY });
      const candidates = startMap.get(curKey);
      if (!candidates) break;
      let nextIdx = -1;
      for (const ci of candidates) {
        if (!used[ci]) {
          nextIdx = ci;
          break;
        }
      }
      if (nextIdx === -1) break;
      used[nextIdx] = 1;
      curX = edges[nextIdx][2];
      curY = edges[nextIdx][3];
    }

    if (rawRing.length < 4) continue;
    const absArea = Math.abs(ringSignedArea(rawRing));
    if (absArea < minAreaWorldSq) continue;

    // Simplify then Chaikin-smooth closed ring
    const simplified = simplifyPointsRDP(rawRing.concat([rawRing[0]]), simplifyEps).slice(0, -1);
    if (simplified.length < 3) continue;
    const smoothed = chaikinClosed(simplified, chaikinPasses, mapWidth, mapHeight);
    if (smoothed.length < 3) continue;

    // Build closed fill path
    const fCmds = [`M ${smoothed[0].x.toFixed(1)} ${smoothed[0].y.toFixed(1)}`];
    for (let k = 1; k < smoothed.length; k++) {
      fCmds.push(`L ${smoothed[k].x.toFixed(1)} ${smoothed[k].y.toFixed(1)}`);
    }
    fCmds.push('Z');
    fillParts.push(fCmds.join(' '));

    // Build interior-only stroke path (skip segments that lie flush on map border)
    const hasBorder = smoothed.some((p) => isOnBorder(p, mapWidth, mapHeight));
    if (!hasBorder) {
      strokeParts.push(fCmds.join(' '));
    } else {
      let openRun: Point2D[] = [];
      const flushRun = () => {
        if (openRun.length >= 2) {
          const sCmds = [`M ${openRun[0].x.toFixed(1)} ${openRun[0].y.toFixed(1)}`];
          for (let k = 1; k < openRun.length; k++) {
            sCmds.push(`L ${openRun[k].x.toFixed(1)} ${openRun[k].y.toFixed(1)}`);
          }
          strokeParts.push(sCmds.join(' '));
        }
        openRun = [];
      };
      for (let k = 0; k < smoothed.length; k++) {
        const a = smoothed[k];
        const b = smoothed[(k + 1) % smoothed.length];
        if (isOnBorder(a, mapWidth, mapHeight) && isOnBorder(b, mapWidth, mapHeight)) {
          flushRun();
          continue;
        }
        if (openRun.length === 0) openRun.push(a);
        openRun.push(b);
      }
      flushRun();
    }
  }

  return {
    fillPathD: fillParts.join(' '),
    strokePathD: strokeParts.join(' '),
  };
}

/**
 * Generates crisp, infinitely scalable vector terrain geometry (stepped bathymetry,
 * shoreline polygon, elevated plateau bands, and smooth interior contour stroke paths).
 * Shared 1:1 between the live `<canvas>` viewport and SVG exporter.
 */
export function buildVectorTerrain(
  heightmap: HeightmapData,
  style: TerrainStyleSettings,
  theme: MapTheme,
  mapWidth = WORLD_SIZE,
  mapHeight = WORLD_SIZE
): VectorTerrainGeometry {
  const res = 96;
  const rawGrid = sampleGrid(heightmap, res, mapWidth, mapHeight);
  const smoothAmt = clamp(style.contourSmoothness ?? 0.65, 0, 1);

  const coastBlur = Math.max(1, Math.round(1 + smoothAmt * 2));
  const contourBlur = Math.max(2, Math.round(2 + smoothAmt * 6));
  const coastGrid = smoothGrid(rawGrid, res, coastBlur);
  const elevGrid = smoothGrid(rawGrid, res, contourBlur);

  const simplifyEps = 2.0 + smoothAmt * 6.5;
  const chaikinPasses = 2;
  const minSpeckArea = 180 + smoothAmt * 2400;

  const bathymetryBands: VectorBathymetryBand[] = [];
  const palette = THEME_PRESETS[theme];
  const waterDeep = hexToRgb(style.waterDeepColor);
  const waterShallow = hexToRgb(style.waterShallowColor);
  const usePresetRamp =
    palette.bathymetryRamp.length >= 2 &&
    style.waterDeepColor.toLowerCase() === palette.defaultTerrain.waterDeepColor.toLowerCase() &&
    style.waterShallowColor.toLowerCase() === palette.defaultTerrain.waterShallowColor.toLowerCase();

  if (style.bathymetryHalo > 0.02) {
    const shoreDist = computeShoreDistanceGrid(coastGrid, res, style.seaLevel);
    const smoothDist = smoothGrid(shoreDist, res, 3);
    const maxDist = Math.max(5, style.bathymetryHalo * res * 0.19);
    const shelfCount = 7;

    for (let s = shelfCount; s >= 1; s--) {
      const frac = s / shelfCount;
      const distThresh = maxDist * Math.pow(frac, 1.12);
      const invField = new Float32Array(smoothDist.length);
      for (let i = 0; i < smoothDist.length; i++) invField[i] = distThresh - smoothDist[i];
      const extracted = extractContourPaths(
        invField,
        res,
        0,
        simplifyEps * 1.1,
        2,
        minSpeckArea * 0.55,
        mapWidth,
        mapHeight
      );
      if (!extracted.fillPathD) continue;

      const t = clamp(1 - (s - 1) / shelfCount, 0, 1);
      let fill: string;
      if (usePresetRamp) {
        const ramp = palette.bathymetryRamp;
        const idx = clamp(Math.round(t * (ramp.length - 1)), 0, ramp.length - 1);
        fill = ramp[idx];
      } else {
        const glowT = t * clamp(style.bathymetryHalo, 0, 1);
        fill = rgbToHex(lerpRgb(waterDeep, waterShallow, glowT));
      }
      bathymetryBands.push({ fillPathD: extracted.fillPathD, fill });
    }
  }

  let sandBand: VectorBathymetryBand | undefined;
  if (theme === 'atlas-color') {
    const sandPaths = extractContourPaths(
      coastGrid,
      res,
      style.seaLevel - 1.5,
      simplifyEps * 0.9,
      2,
      minSpeckArea * 0.5,
      mapWidth,
      mapHeight
    );
    if (sandPaths.fillPathD) {
      sandBand = { fillPathD: sandPaths.fillPathD, fill: THEME_PRESETS[theme].sandColor };
    }
  }

  const landPaths = extractContourPaths(
    coastGrid,
    res,
    style.seaLevel,
    simplifyEps * 0.8,
    2,
    minSpeckArea * 0.45,
    mapWidth,
    mapHeight
  );
  const landBaseColor = rgbToHex(evaluateLandColor(0, style, theme));
  const landBase: VectorBathymetryBand | null = landPaths.fillPathD
    ? { fillPathD: landPaths.fillPathD, fill: landBaseColor }
    : null;

  const elevationBands: VectorTerrainBand[] = [];
  const steps = style.contourSteps >= 2 ? clamp(Math.round(style.contourSteps), 2, 12) : 0;
  const minE = Math.max(style.seaLevel + 1, style.elevationMin);
  const maxE = Math.max(minE + 5, style.elevationMax);
  const strokeColor = THEME_PRESETS[theme].contourLineColor;

  if (steps >= 2) {
    const gamma = clamp(style.colorGamma, 0.25, 3.0);
    for (let l = 1; l < steps; l++) {
      const u = l / steps;
      const threshold = minE + Math.pow(u, 1 / gamma) * (maxE - minE);
      const extracted = extractContourPaths(
        elevGrid,
        res,
        threshold,
        simplifyEps,
        chaikinPasses,
        minSpeckArea,
        mapWidth,
        mapHeight
      );
      if (!extracted.fillPathD) continue;

      const fill = rgbToHex(evaluateLandColor(l / Math.max(1, steps - 1), style, theme));
      elevationBands.push({
        fillPathD: extracted.fillPathD,
        strokePathD: extracted.strokePathD,
        fill,
        stroke: strokeColor,
        levelIndex: l,
      });
    }
  }

  return {
    waterBaseColor: style.waterDeepColor,
    bathymetryBands,
    sandBand,
    landBase,
    elevationBands,
  };
}

/**
 * Backwards-compatible helper emitting SVG contour bands from `buildVectorTerrain`.
 */
export function extractTerrainContoursSVG(
  heightmap: HeightmapData,
  style: TerrainStyleSettings,
  theme: MapTheme,
  mapWidth = WORLD_SIZE,
  mapHeight = WORLD_SIZE
): ContourBandSVG[] {
  const geom = buildVectorTerrain(heightmap, style, theme, mapWidth, mapHeight);
  const out: ContourBandSVG[] = [];
  if (geom.landBase) {
    out.push({ d: geom.landBase.fillPathD, fill: geom.landBase.fill });
  }
  const drawLines = (style.contourLineStyle ?? 'dashed') !== 'none' && style.showContourLines;
  for (const band of geom.elevationBands) {
    out.push({
      d: band.fillPathD,
      fill: band.fill,
      stroke: drawLines ? band.stroke : undefined,
      strokePathD: drawLines ? band.strokePathD : undefined,
    });
  }
  return out;
}

/**
 * Renders the vector terrain onto a target `<canvas>` (used by hybrid raster exports).
 */
export function renderHeightmapToCanvas(
  heightmap: HeightmapData,
  style: TerrainStyleSettings,
  theme: MapTheme,
  canvas: HTMLCanvasElement,
  size = 1024,
  mapWidth = WORLD_SIZE,
  mapHeight = WORLD_SIZE
): void {
  const outW = size;
  const outH = Math.max(128, Math.round(size * (mapHeight / Math.max(1, mapWidth))));
  if (canvas.width !== outW || canvas.height !== outH) {
    canvas.width = outW;
    canvas.height = outH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const geom = buildVectorTerrain(heightmap, style, theme, mapWidth, mapHeight);
  const scaleX = outW / Math.max(1, mapWidth);
  const scaleY = outH / Math.max(1, mapHeight);

  ctx.save();
  ctx.fillStyle = geom.waterBaseColor;
  ctx.fillRect(0, 0, outW, outH);
  ctx.scale(scaleX, scaleY);

  for (const b of geom.bathymetryBands) {
    ctx.fillStyle = b.fill;
    ctx.fill(new Path2D(b.fillPathD), 'evenodd');
  }
  if (geom.sandBand) {
    ctx.fillStyle = geom.sandBand.fill;
    ctx.fill(new Path2D(geom.sandBand.fillPathD), 'evenodd');
  }
  if (geom.landBase) {
    ctx.fillStyle = geom.landBase.fill;
    ctx.fill(new Path2D(geom.landBase.fillPathD), 'evenodd');
  }

  const lineStyle = style.contourLineStyle ?? (style.showContourLines ? 'dashed' : 'none');
  const dash = style.contourDashLength ?? 14;
  for (const band of geom.elevationBands) {
    ctx.fillStyle = band.fill;
    ctx.fill(new Path2D(band.fillPathD), 'evenodd');
    if (lineStyle !== 'none' && band.strokePathD && style.contourOpacity > 0.01) {
      ctx.save();
      ctx.globalAlpha = clamp(style.contourOpacity, 0, 1);
      ctx.strokeStyle = band.stroke;
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (lineStyle === 'dashed') {
        ctx.setLineDash([dash, dash * YANIS_DASH_GAP_RATIO]);
      }
      ctx.stroke(new Path2D(band.strokePathD));
      ctx.restore();
    }
  }

  ctx.restore();
}
