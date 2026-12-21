import { createId, type Point2D, type RoadFeature, type RoadNode } from './MapSchema';

export interface CubicBezierSegment {
  segIndex: number;
  p0: Point2D;
  c1: Point2D;
  c2: Point2D;
  p3: Point2D;
}

export interface SampledPoint {
  x: number;
  y: number;
  segIndex: number;
  t: number;
}

export interface RoadProjection {
  dist: number;
  x: number;
  y: number;
  segIndex: number;
  t: number;
}

export interface SnapResult {
  x: number;
  y: number;
  snapped: boolean;
  kind: 'node' | 'curve' | 'grid' | null;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function evalCubic(seg: CubicBezierSegment, t: number): Point2D {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * seg.p0.x + 3 * mt2 * t * seg.c1.x + 3 * mt * t2 * seg.c2.x + t2 * t * seg.p3.x,
    y: mt2 * mt * seg.p0.y + 3 * mt2 * t * seg.c1.y + 3 * mt * t2 * seg.c2.y + t2 * t * seg.p3.y,
  };
}

/**
 * Converts a road's node list into smooth cubic Bezier segments.
 * Nodes marked `corner: true` produce crisp linear/sharp joins while all
 * interior smooth nodes use Catmull-Rom tangents scaled by `tension`.
 */
export function roadToCubicBeziers(nodes: RoadNode[], tension = 0.5): CubicBezierSegment[] {
  const count = nodes.length;
  if (count < 2) return [];
  const segments: CubicBezierSegment[] = [];
  const factor = clamp(tension, 0, 1) * 0.48;

  for (let i = 0; i < count - 1; i++) {
    const p0 = nodes[i];
    const p3 = nodes[i + 1];
    const prev = i > 0 ? nodes[i - 1] : p0;
    const next = i + 2 < count ? nodes[i + 2] : p3;

    let c1x = p0.x + (p3.x - p0.x) / 3;
    let c1y = p0.y + (p3.y - p0.y) / 3;
    let c2x = p3.x - (p3.x - p0.x) / 3;
    let c2y = p3.y - (p3.y - p0.y) / 3;

    const segLen = Math.hypot(p3.x - p0.x, p3.y - p0.y);
    const maxHandle = segLen * 0.55;

    if (!p0.corner && i > 0) {
      let tx = (p3.x - prev.x) * factor;
      let ty = (p3.y - prev.y) * factor;
      const tLen = Math.hypot(tx, ty);
      if (tLen > maxHandle && tLen > 0.001) {
        const s = maxHandle / tLen;
        tx *= s;
        ty *= s;
      }
      c1x = p0.x + tx;
      c1y = p0.y + ty;
    }

    if (!p3.corner && i + 2 < count) {
      let tx = (next.x - p0.x) * factor;
      let ty = (next.y - p0.y) * factor;
      const tLen = Math.hypot(tx, ty);
      if (tLen > maxHandle && tLen > 0.001) {
        const s = maxHandle / tLen;
        tx *= s;
        ty *= s;
      }
      c2x = p3.x - tx;
      c2y = p3.y - ty;
    }

    segments.push({
      segIndex: i,
      p0: { x: p0.x, y: p0.y },
      c1: { x: c1x, y: c1y },
      c2: { x: c2x, y: c2y },
      p3: { x: p3.x, y: p3.y },
    });
  }

  return segments;
}

export function sampleRoadPoints(road: Pick<RoadFeature, 'nodes' | 'tension'>, samplesPerSeg = 18): SampledPoint[] {
  const segs = roadToCubicBeziers(road.nodes, road.tension);
  if (segs.length === 0) return [];
  const pts: SampledPoint[] = [];
  for (const seg of segs) {
    const startIdx = seg.segIndex === 0 ? 0 : 1;
    for (let s = startIdx; s <= samplesPerSeg; s++) {
      const t = s / samplesPerSeg;
      const p = evalCubic(seg, t);
      pts.push({ x: p.x, y: p.y, segIndex: seg.segIndex, t });
    }
  }
  return pts;
}

export function roadToSvgPath(nodes: RoadNode[], tension = 0.5, closed = false): string {
  if (nodes.length === 0) return '';
  if (nodes.length === 1) return `M ${nodes[0].x.toFixed(2)} ${nodes[0].y.toFixed(2)}`;
  const segs = roadToCubicBeziers(nodes, tension);
  const parts = [`M ${segs[0].p0.x.toFixed(2)} ${segs[0].p0.y.toFixed(2)}`];
  for (const seg of segs) {
    parts.push(
      `C ${seg.c1.x.toFixed(2)} ${seg.c1.y.toFixed(2)}, ${seg.c2.x.toFixed(2)} ${seg.c2.y.toFixed(2)}, ${seg.p3.x.toFixed(2)} ${seg.p3.y.toFixed(2)}`
    );
  }
  if (closed) parts.push('Z');
  return parts.join(' ');
}

export function polygonToSvgPath(points: Point2D[]): string {
  if (points.length === 0) return '';
  const parts = [`M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`];
  for (let i = 1; i < points.length; i++) {
    parts.push(`L ${points[i].x.toFixed(2)} ${points[i].y.toFixed(2)}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

export function polylineToSmoothSvgPath(points: Point2D[], tension = 0.5, closed = false): string {
  if (points.length < 2) return '';
  const nodes: RoadNode[] = points.map((p, idx) => ({
    id: `tmp_${idx}`,
    x: p.x,
    y: p.y,
    corner: false,
  }));
  return roadToSvgPath(nodes, tension, closed);
}

export function projectPointToRoad(
  road: Pick<RoadFeature, 'nodes' | 'tension'>,
  x: number,
  y: number
): RoadProjection | null {
  const segs = roadToCubicBeziers(road.nodes, road.tension);
  if (segs.length === 0) return null;

  let best: RoadProjection = {
    dist: Infinity,
    x: segs[0].p0.x,
    y: segs[0].p0.y,
    segIndex: 0,
    t: 0,
  };

  const samples = 20;
  for (const seg of segs) {
    let prev = seg.p0;
    for (let s = 1; s <= samples; s++) {
      const t = s / samples;
      const cur = evalCubic(seg, t);
      const vx = cur.x - prev.x;
      const vy = cur.y - prev.y;
      const lenSq = vx * vx + vy * vy;
      const u = lenSq > 1e-6 ? clamp(((x - prev.x) * vx + (y - prev.y) * vy) / lenSq, 0, 1) : 0;
      const px = prev.x + vx * u;
      const py = prev.y + vy * u;
      const d = Math.hypot(x - px, y - py);
      if (d < best.dist) {
        best = {
          dist: d,
          x: px,
          y: py,
          segIndex: seg.segIndex,
          t: (s - 1 + u) / samples,
        };
      }
      prev = cur;
    }
  }

  return best;
}

/**
 * Smooth direct-line bending: dragging near an existing node moves that node;
 * dragging mid-segment inserts a smooth interior control node and returns its index
 * so continuous mouse moves keep dragging that exact point smoothly.
 */
export function bendRoadAtSegment(
  road: RoadFeature,
  segIndex: number,
  t: number,
  targetX: number,
  targetY: number
): { road: RoadFeature; activeNodeIndex: number } {
  const nodes = road.nodes.map((node) => ({ ...node }));
  if (nodes.length < 2) {
    return { road: { ...road, nodes }, activeNodeIndex: 0 };
  }

  const safeSeg = clamp(segIndex, 0, nodes.length - 2);
  if (t <= 0.14) {
    nodes[safeSeg].x = targetX;
    nodes[safeSeg].y = targetY;
    nodes[safeSeg].corner = false;
    return { road: { ...road, nodes }, activeNodeIndex: safeSeg };
  }

  if (t >= 0.86) {
    const nextIdx = safeSeg + 1;
    nodes[nextIdx].x = targetX;
    nodes[nextIdx].y = targetY;
    nodes[nextIdx].corner = false;
    return { road: { ...road, nodes }, activeNodeIndex: nextIdx };
  }

  const inserted: RoadNode = {
    id: createId('rn'),
    x: targetX,
    y: targetY,
    corner: false,
  };
  const insertIdx = safeSeg + 1;
  nodes.splice(insertIdx, 0, inserted);

  return {
    road: {
      ...road,
      tension: Math.max(road.tension, 0.52),
      nodes,
    },
    activeNodeIndex: insertIdx,
  };
}

function subdivideRoadInsideBrush(nodes: RoadNode[], cx: number, cy: number, radius: number): RoadNode[] {
  const maxStep = Math.max(20, radius * 0.45);
  const out: RoadNode[] = [];

  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    out.push({ ...a });

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len > maxStep) {
      // Check closest distance from brush center to segment AB
      const lenSq = dx * dx + dy * dy;
      const u = lenSq > 1e-6 ? clamp(((cx - a.x) * dx + (cy - a.y) * dy) / lenSq, 0, 1) : 0;
      const px = a.x + dx * u;
      const py = a.y + dy * u;
      if (Math.hypot(cx - px, cy - py) < radius * 1.15) {
        const splits = Math.min(8, Math.ceil(len / maxStep));
        for (let s = 1; s < splits; s++) {
          const st = s / splits;
          out.push({
            id: createId('rn'),
            x: a.x + dx * st,
            y: a.y + dy * st,
            corner: false,
          });
        }
      }
    }
  }
  out.push({ ...nodes[nodes.length - 1] });
  return out;
}

/**
 * Proportional soft-selection clay brush for organically sculpting one or more roads.
 * Automatically subdivides long straight segments inside the brush radius so even
 * 2-point roads bend smoothly under the cursor.
 */
export function sculptRoadsWithBrush(
  roads: RoadFeature[],
  targetIds: string[] | null,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
  radius: number
): RoadFeature[] {
  if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) return roads;
  const allowSet = targetIds && targetIds.length > 0 ? new Set(targetIds) : null;

  return roads.map((road) => {
    if (!road.visible) return road;
    if (allowSet && !allowSet.has(road.id)) return road;
    if (road.nodes.length < 2) return road;

    // Quick reject via bounding check expanded by radius
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const nd of road.nodes) {
      if (nd.x < minX) minX = nd.x;
      if (nd.x > maxX) maxX = nd.x;
      if (nd.y < minY) minY = nd.y;
      if (nd.y > maxY) maxY = nd.y;
    }
    if (cx < minX - radius || cx > maxX + radius || cy < minY - radius || cy > maxY + radius) {
      return road;
    }

    const working = subdivideRoadInsideBrush(road.nodes, cx, cy, radius);
    let moved = false;
    const deformed = working.map((nd) => {
      const dist = Math.hypot(nd.x - cx, nd.y - cy);
      if (dist >= radius) return nd;
      const weight = 0.5 * (1 + Math.cos((Math.PI * dist) / radius));
      moved = true;
      return {
        ...nd,
        x: nd.x + dx * weight,
        y: nd.y + dy * weight,
        corner: false,
      };
    });

    if (!moved) return road;
    return {
      ...road,
      tension: Math.max(road.tension, 0.55),
      nodes: deformed,
    };
  });
}

export function subdivideRoad(road: RoadFeature): RoadFeature {
  if (road.nodes.length < 2) return road;
  const segs = roadToCubicBeziers(road.nodes, road.tension);
  const nextNodes: RoadNode[] = [{ ...road.nodes[0] }];
  for (let i = 0; i < segs.length; i++) {
    const mid = evalCubic(segs[i], 0.5);
    nextNodes.push({ id: createId('rn'), x: mid.x, y: mid.y, corner: false });
    nextNodes.push({ ...road.nodes[i + 1] });
  }
  return { ...road, nodes: nextNodes };
}

function perpDistance(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq, 0, 1);
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

export function simplifyPointsRDP<T extends Point2D>(points: T[], epsilon: number): T[] {
  if (points.length <= 2) return points.slice();
  const first = points[0];
  const last = points[points.length - 1];
  let maxDist = -1;
  let index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const d = perpDistance(points[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }
  if (maxDist > epsilon) {
    const left = simplifyPointsRDP(points.slice(0, index + 1), epsilon);
    const right = simplifyPointsRDP(points.slice(index), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

export function simplifyRoad(road: RoadFeature, epsilon = 6): RoadFeature {
  if (road.nodes.length <= 2) return road;
  return {
    ...road,
    nodes: simplifyPointsRDP(road.nodes, epsilon),
  };
}

export function snapPointToWorld(
  x: number,
  y: number,
  roads: RoadFeature[],
  snapToGrid: boolean,
  gridSize: number,
  snapRadius: number,
  excludeRoadId?: string
): SnapResult {
  let bestDist = snapRadius;
  let result: SnapResult = { x, y, snapped: false, kind: null };

  // Prefer snapping to road nodes first
  for (const road of roads) {
    if (!road.visible || road.id === excludeRoadId) continue;
    for (const node of road.nodes) {
      const d = Math.hypot(node.x - x, node.y - y);
      if (d < bestDist) {
        bestDist = d;
        result = { x: node.x, y: node.y, snapped: true, kind: 'node' };
      }
    }
  }
  if (result.snapped) return result;

  // Then curve points
  for (const road of roads) {
    if (!road.visible || road.id === excludeRoadId) continue;
    const proj = projectPointToRoad(road, x, y);
    if (proj && proj.dist < bestDist * 0.85) {
      bestDist = proj.dist;
      result = { x: proj.x, y: proj.y, snapped: true, kind: 'curve' };
    }
  }
  if (result.snapped) return result;

  if (snapToGrid && gridSize > 0) {
    const gx = Math.round(x / gridSize) * gridSize;
    const gy = Math.round(y / gridSize) * gridSize;
    if (Math.hypot(gx - x, gy - y) < snapRadius * 0.7) {
      return { x: gx, y: gy, snapped: true, kind: 'grid' };
    }
  }

  return result;
}
