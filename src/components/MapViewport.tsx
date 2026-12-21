import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  WORLD_SIZE,
  MIN_MAP_SIZE,
  MAX_MAP_SIZE,
  createId,
  ROAD_TIER_DEFAULTS,
  THEME_PRESETS,
  YANIS_DASH_GAP_RATIO,
  ZONE_KIND_DEFAULTS,
  type BuildingDrawMode,
  type DeformMode,
  type EditorTool,
  type HoveredFeatureInfo,
  type MapProject,
  type Point2D,
  type RoadFeature,
  type RoadNode,
  type RoadTier,
  type SelectionState,
  type TerrainBrushMode,
  type WaterKind,
  type ZoneDrawMode,
  type ZoneKind,
} from '../engine/MapSchema';
import {
  bendRoadAtSegment,
  projectPointToRoad,
  roadToCubicBeziers,
  sculptRoadsWithBrush,
  snapPointToWorld,
  type RoadProjection,
} from '../engine/SplineEngine';
import {
  buildVectorTerrain,
  hexToRgb,
  rgbToHex,
  sampleElevationAtWorld,
  sculptHeightmap,
} from '../engine/TerrainRenderer';
import { createFlatHeightmap } from '../engine/SampleMaps';
import { sortZonesForRendering } from '../engine/OsmImporter';

export interface MapViewportHandle {
  frameMap: (overrideW?: number, overrideH?: number) => void;
  getAvailableAspect: () => number;
  setZoom: (zoom: number) => void;
}

type ResizeHandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface MapViewportProps {
  project: MapProject;
  tool: EditorTool;
  deformMode: DeformMode;
  sculptRadius: number;
  activeRoadTier: RoadTier;
  buildingDrawMode: BuildingDrawMode;
  activeZoneKind: ZoneKind;
  zoneDrawMode: ZoneDrawMode;
  activeWaterKind: WaterKind;
  terrainBrushMode: TerrainBrushMode;
  terrainBrushRadius: number;
  terrainBrushStrength: number;
  snapEnabled: boolean;
  inspectOnHover: boolean;
  osmBlacklist: string[];
  selection: SelectionState;
  onSelect: (sel: SelectionState) => void;
  onHoveredFeatureChange: (info: HoveredFeatureInfo | null) => void;
  onCommitProject: (updater: (prev: MapProject) => MapProject) => void;
  onLiveRoadsChange: (roads: RoadFeature[]) => void;
  onLiveHeightmapChange: (heightmap: NonNullable<MapProject['heightmap']>) => void;
  onLiveBuildingMove: (id: string, dx: number, dy: number) => void;
  onLiveZoneMove: (id: string, dx: number, dy: number) => void;
  onLiveZoneNodeMove: (id: string, nodeIndex: number, x: number, y: number) => void;
  onLiveResizeCanvas: (width: number, height: number, shiftX: number, shiftY: number) => void;
  onPushUndoSnapshot: () => void;
  onCursorReadout: (world: Point2D | null, elevation: number | null) => void;
  onZoomReadout: (zoom: number) => void;
  onDropImage: (file: File) => void;
  onDropOsm: (file: File) => void;
  onDropProject: (file: File) => void;
}

interface Camera {
  cx: number;
  cy: number;
  zoom: number;
}

interface HoverTarget {
  roadId: string;
  projection: RoadProjection;
  nodeIndex: number | null;
}

function buildingColor(baseHex: string, shade: number): string {
  const base = hexToRgb(baseHex);
  const delta = (shade - 0.5) * 34;
  return rgbToHex({ r: base.r + delta, g: base.g + delta, b: base.b + delta });
}

function pointInPolygon(x: number, y: number, pts: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x;
    const yi = pts[i].y;
    const xj = pts[j].x;
    const yj = pts[j].y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function constrainAngle(anchor: Point2D, target: Point2D): Point2D {
  const dx = target.x - anchor.x;
  const dy = target.y - anchor.y;
  const len = Math.hypot(dx, dy);
  const angle = Math.atan2(dy, dx);
  const snapped = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
  return {
    x: anchor.x + Math.cos(snapped) * len,
    y: anchor.y + Math.sin(snapped) * len,
  };
}

function traceZonePath(ctx: CanvasRenderingContext2D, pts: Point2D[], smooth: boolean): void {
  if (pts.length < 3) return;
  if (!smooth) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
    return;
  }
  const closedNodes: RoadNode[] = pts
    .concat([pts[0]])
    .map((p, i) => ({ id: `${i}`, x: p.x, y: p.y, corner: false }));
  const segs = roadToCubicBeziers(closedNodes, 0.45);
  if (segs.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(segs[0].p0.x, segs[0].p0.y);
  for (const s of segs) ctx.bezierCurveTo(s.c1.x, s.c1.y, s.c2.x, s.c2.y, s.p3.x, s.p3.y);
  ctx.closePath();
}

export const MapViewport = forwardRef<MapViewportHandle, MapViewportProps>(function MapViewport(
  {
    project,
    tool,
    deformMode,
    sculptRadius,
    activeRoadTier,
    buildingDrawMode,
    activeZoneKind,
    zoneDrawMode,
    activeWaterKind,
    terrainBrushMode,
    terrainBrushRadius,
    terrainBrushStrength,
    snapEnabled,
    inspectOnHover,
    osmBlacklist,
    selection,
    onSelect,
    onHoveredFeatureChange,
    onCommitProject,
    onLiveRoadsChange,
    onLiveHeightmapChange,
    onLiveBuildingMove,
    onLiveZoneMove,
    onLiveZoneNodeMove,
    onLiveResizeCanvas,
    onPushUndoSnapshot,
    onCursorReadout,
    onZoomReadout,
    onDropImage,
    onDropOsm,
    onDropProject,
  },
  ref
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const refImgRef = useRef<HTMLImageElement | null>(null);

  const [camera, setCamera] = useState<Camera>({ cx: WORLD_SIZE * 0.5, cy: WORLD_SIZE * 0.48, zoom: 0.42 });
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 1200, h: 760 });
  const [spaceDown, setSpaceDown] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [hoverTarget, setHoverTarget] = useState<HoverTarget | null>(null);
  const [hoverResizeHandle, setHoverResizeHandle] = useState<ResizeHandleId | null>(null);
  const [resizeBadge, setResizeBadge] = useState<{ w: number; h: number } | null>(null);
  const [cursorWorld, setCursorWorld] = useState<Point2D | null>(null);
  const [snapRing, setSnapRing] = useState<{ x: number; y: number } | null>(null);
  const [hoveredFeature, setHoveredFeature] = useState<HoveredFeatureInfo | null>(null);

  const [draftPoints, setDraftPoints] = useState<Point2D[]>([]);
  const [rectStart, setRectStart] = useState<Point2D | null>(null);

  const dragRef = useRef<{
    kind:
      | 'pan'
      | 'bend-node'
      | 'sculpt'
      | 'terrain-sculpt'
      | 'building-move'
      | 'zone-move'
      | 'zone-node'
      | 'rect-building'
      | 'rect-zone'
      | 'resize-canvas'
      | null;
    startScreen: Point2D;
    lastWorld: Point2D;
    startCamera: Camera;
    roadId?: string;
    nodeIndex?: number;
    buildingId?: string;
    zoneId?: string;
    resizeHandle?: ResizeHandleId;
    startMapW?: number;
    startMapH?: number;
    lastMapW?: number;
    lastMapH?: number;
    undoSaved?: boolean;
    lastSculptTs?: number;
  }>({
    kind: null,
    startScreen: { x: 0, y: 0 },
    lastWorld: { x: 0, y: 0 },
    startCamera: { cx: WORLD_SIZE * 0.5, cy: WORLD_SIZE * 0.5, zoom: 0.42 },
  });

  const mapW = Math.max(MIN_MAP_SIZE, project.width || WORLD_SIZE);
  const mapH = Math.max(MIN_MAP_SIZE, project.height || WORLD_SIZE);

  const sortedZones = useMemo(() => sortZonesForRendering(project.zones), [project.zones]);

  const sortedZonesRef = useRef(sortedZones);
  sortedZonesRef.current = sortedZones;

  const projectRef = useRef(project);
  projectRef.current = project;

  const cameraRef = useRef(camera);
  cameraRef.current = camera;

  useEffect(() => {
    if (!inspectOnHover) {
      setHoveredFeature(null);
      onHoveredFeatureChange(null);
    }
  }, [inspectOnHover, onHoveredFeatureChange]);

  // Build & cache crisp smooth vector terrain Path2D objects
  const vectorTerrain = useMemo(() => {
    if (!project.heightmap) return null;
    const geom = buildVectorTerrain(project.heightmap, project.terrainStyle, project.theme, mapW, mapH);
    return {
      waterBaseColor: geom.waterBaseColor,
      bathymetry: geom.bathymetryBands.map((b) => ({
        path: new Path2D(b.fillPathD),
        fill: b.fill,
      })),
      sand: geom.sandBand
        ? { path: new Path2D(geom.sandBand.fillPathD), fill: geom.sandBand.fill }
        : null,
      land: geom.landBase
        ? { path: new Path2D(geom.landBase.fillPathD), fill: geom.landBase.fill }
        : null,
      elevation: geom.elevationBands.map((e) => ({
        fillPath: new Path2D(e.fillPathD),
        strokePath: e.strokePathD ? new Path2D(e.strokePathD) : null,
        fill: e.fill,
        stroke: e.stroke,
      })),
    };
  }, [project.heightmap, project.terrainStyle, project.theme, mapW, mapH]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0].contentRect;
      if (r.width > 0 && r.height > 0) {
        setSize({ w: r.width, h: r.height });
      }
    });
    ro.observe(host);
    return () => ro.disconnect();
  }, []);

  const getAvailableAspect = useCallback(() => {
    const w = hostRef.current?.clientWidth ?? 1280;
    const h = hostRef.current?.clientHeight ?? 780;
    const availW = Math.max(320, w - 530);
    const availH = Math.max(320, h - 78);
    return Math.max(1.0, Math.min(1.85, availW / availH));
  }, []);

  const frameMap = useCallback(
    (overrideW?: number, overrideH?: number) => {
      const w = hostRef.current?.clientWidth ?? 1280;
      const h = hostRef.current?.clientHeight ?? 780;
      const targetW = overrideW ?? projectRef.current.width ?? WORLD_SIZE;
      const targetH = overrideH ?? projectRef.current.height ?? WORLD_SIZE;
      const availW = Math.max(320, w - 524);
      const availH = Math.max(320, h - 76);
      const zoom = Math.max(0.18, Math.min(2.2, Math.min(availW / targetW, availH / targetH) * 0.96));
      const next = { cx: targetW * 0.5, cy: targetH * 0.5, zoom };
      setCamera(next);
      onZoomReadout(next.zoom);
    },
    [onZoomReadout]
  );

  useEffect(() => {
    frameMap();
  }, [frameMap]);

  useImperativeHandle(
    ref,
    () => ({
      frameMap,
      getAvailableAspect,
      setZoom: (z: number) => {
        const clamped = Math.max(0.15, Math.min(6, z));
        setCamera((prev) => ({ ...prev, zoom: clamped }));
        onZoomReadout(clamped);
      },
    }),
    [frameMap, getAvailableAspect, onZoomReadout]
  );

  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        setSpaceDown(true);
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, []);

  const commitDraftFeature = useCallback(() => {
    if (draftPoints.length < 2) return;
    if (tool === 'road') {
      const defs = ROAD_TIER_DEFAULTS[activeRoadTier];
      const road: RoadFeature = {
        id: createId('rd'),
        name: `${defs.label} ${projectRef.current.roads.length + 1}`,
        tier: activeRoadTier,
        width: defs.width,
        dual: defs.dual,
        tension: 0.5,
        visible: true,
        nodes: draftPoints.map((p, idx) => ({ id: createId(`rn_${idx}`), x: p.x, y: p.y, corner: false })),
      };
      onCommitProject((prev) => ({ ...prev, roads: [...prev.roads, road] }));
      onSelect({ kind: 'road', id: road.id, nodeIndex: null });
      setDraftPoints([]);
    } else if (tool === 'water' && draftPoints.length >= (activeWaterKind === 'lake' ? 3 : 2)) {
      onCommitProject((prev) => ({
        ...prev,
        water: [
          ...prev.water,
          {
            id: createId('wt'),
            name: `${activeWaterKind === 'lake' ? 'Lake' : 'River'} ${prev.water.length + 1}`,
            kind: activeWaterKind,
            points: draftPoints,
            width: 48,
            visible: true,
          },
        ],
      }));
      setDraftPoints([]);
    } else if (tool === 'building' && buildingDrawMode === 'poly' && draftPoints.length >= 3) {
      onCommitProject((prev) => ({
        ...prev,
        buildings: [
          ...prev.buildings,
          {
            id: createId('bld'),
            name: `Building ${prev.buildings.length + 1}`,
            points: draftPoints,
            shade: 0.56,
            visible: true,
          },
        ],
      }));
      setDraftPoints([]);
    } else if (tool === 'zone' && zoneDrawMode === 'poly' && draftPoints.length >= 3) {
      const id = createId('zn');
      const label = activeZoneKind.charAt(0).toUpperCase() + activeZoneKind.slice(1);
      onCommitProject((prev) => ({
        ...prev,
        zones: [
          ...prev.zones,
          {
            id,
            name: `${label} Zone ${prev.zones.length + 1}`,
            kind: activeZoneKind,
            points: draftPoints,
            smooth: false,
            visible: true,
          },
        ],
      }));
      onSelect({ kind: 'zone', id, nodeIndex: null });
      setDraftPoints([]);
    }
  }, [
    draftPoints,
    tool,
    activeRoadTier,
    activeWaterKind,
    buildingDrawMode,
    zoneDrawMode,
    activeZoneKind,
    onCommitProject,
    onSelect,
  ]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Enter' && draftPoints.length >= 2) {
        commitDraftFeature();
      } else if (e.key === 'Escape') {
        setDraftPoints([]);
        setRectStart(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draftPoints.length, commitDraftFeature]);

  useEffect(() => {
    setDraftPoints([]);
    setRectStart(null);
  }, [tool]);

  useEffect(() => {
    const url = project.referenceImage.dataUrl;
    if (!url) {
      refImgRef.current = null;
      return;
    }
    const img = new Image();
    img.onload = () => {
      refImgRef.current = img;
    };
    img.src = url;
  }, [project.referenceImage.dataUrl]);

  const screenToWorld = useCallback(
    (sx: number, sy: number): Point2D => {
      const c = cameraRef.current;
      return {
        x: (sx - size.w * 0.5) / c.zoom + c.cx,
        y: (sy - size.h * 0.5) / c.zoom + c.cy,
      };
    },
    [size]
  );

  // Main render pass
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.round(size.w * dpr);
    const ph = Math.round(size.h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const palette = THEME_PRESETS[project.theme];
    const { terrainStyle } = project;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Outer backdrop
    ctx.fillStyle = palette.background;
    ctx.fillRect(0, 0, size.w, size.h);

    // Camera transform into world space
    ctx.translate(size.w * 0.5, size.h * 0.5);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.cx, -camera.cy);

    // Map bounds fill & clip — default to flat land color when terrain is absent or flat
    ctx.fillStyle =
      project.layers.terrain && vectorTerrain
        ? vectorTerrain.waterBaseColor
        : terrainStyle.landLowColor;
    ctx.fillRect(0, 0, mapW, mapH);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, mapW, mapH);
    ctx.clip();

    // 1. Crisp infinite-resolution vector terrain + stepped bathymetry + smooth rounded dashed contours
    if (project.layers.terrain && vectorTerrain) {
      for (const b of vectorTerrain.bathymetry) {
        ctx.fillStyle = b.fill;
        ctx.fill(b.path, 'evenodd');
      }
      if (vectorTerrain.sand) {
        ctx.fillStyle = vectorTerrain.sand.fill;
        ctx.fill(vectorTerrain.sand.path, 'evenodd');
      }
      if (vectorTerrain.land) {
        ctx.fillStyle = vectorTerrain.land.fill;
        ctx.fill(vectorTerrain.land.path, 'evenodd');
      }

      const lineStyle = terrainStyle.contourLineStyle ?? (terrainStyle.showContourLines ? 'dashed' : 'none');
      const dashLen = terrainStyle.contourDashLength ?? 14;
      for (const band of vectorTerrain.elevation) {
        ctx.fillStyle = band.fill;
        ctx.fill(band.fillPath, 'evenodd');

        if (lineStyle !== 'none' && band.strokePath && terrainStyle.contourOpacity > 0.01) {
          ctx.save();
          ctx.globalAlpha = terrainStyle.contourOpacity;
          ctx.strokeStyle = band.stroke;
          ctx.lineWidth = Math.max(1.8, Math.min(4.2, 1.5 / Math.sqrt(camera.zoom)));
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          if (lineStyle === 'dashed') {
            ctx.setLineDash([dashLen, dashLen * YANIS_DASH_GAP_RATIO]);
          }
          ctx.stroke(band.strokePath);
          ctx.restore();
        }
      }
    }

    // 2. Reference image underlay
    if (project.layers.reference && project.referenceImage.visible && refImgRef.current) {
      const img = refImgRef.current;
      const scale = Math.min(mapW / Math.max(1, img.naturalWidth), mapH / Math.max(1, img.naturalHeight));
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      ctx.save();
      ctx.globalAlpha = project.referenceImage.opacity;
      ctx.drawImage(img, (mapW - dw) * 0.5, (mapH - dh) * 0.5, dw, dh);
      ctx.restore();
    }

    // 3. Industrial / City / Park / Beach / Wetland / Airport Zones (painter's order: beaches & parks on top)
    if (project.layers.zones) {
      for (const z of sortedZones) {
        if (!z.visible || z.points.length < 3) continue;
        const zc = palette.zoneColors[z.kind] ?? palette.zoneColors.industrial;
        const isSel = selection.kind === 'zone' && selection.id === z.id;
        traceZonePath(ctx, z.points, z.smooth);
        ctx.fillStyle = zc.fill;
        ctx.fill();
        ctx.strokeStyle = isSel ? '#3b82f6' : zc.stroke;
        ctx.lineWidth = isSel ? 2.5 / camera.zoom : 1.6;
        ctx.stroke();

        // Corner handles for selected zone
        if (isSel) {
          const hr = Math.max(4, 5.2 / camera.zoom);
          for (const pt of z.points) {
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = '#2563eb';
            ctx.lineWidth = 2 / camera.zoom;
            ctx.fillRect(pt.x - hr, pt.y - hr, hr * 2, hr * 2);
            ctx.strokeRect(pt.x - hr, pt.y - hr, hr * 2, hr * 2);
          }
        }
      }
    }

    // 4. Water layer
    if (project.layers.water) {
      for (const w of project.water) {
        if (!w.visible || w.points.length < 2) continue;
        const nodes: RoadNode[] = w.points.map((p, i) => ({ id: `${i}`, x: p.x, y: p.y, corner: false }));
        const segs = roadToCubicBeziers(nodes, w.kind === 'lake' ? 0.45 : 0.55);
        if (segs.length === 0) continue;
        ctx.beginPath();
        ctx.moveTo(segs[0].p0.x, segs[0].p0.y);
        for (const s of segs) {
          ctx.bezierCurveTo(s.c1.x, s.c1.y, s.c2.x, s.c2.y, s.p3.x, s.p3.y);
        }
        if (w.kind === 'lake') {
          ctx.closePath();
          ctx.fillStyle = palette.waterColor;
          ctx.fill();
          ctx.strokeStyle = selection.kind === 'water' && selection.id === w.id ? '#3b82f6' : palette.waterEdge;
          ctx.lineWidth = selection.kind === 'water' && selection.id === w.id ? 4 / camera.zoom : 2.5;
          ctx.stroke();
        } else {
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.strokeStyle = selection.kind === 'water' && selection.id === w.id ? '#3b82f6' : palette.waterColor;
          ctx.lineWidth = w.width;
          ctx.stroke();
        }
      }
    }

    // 5. Buildings layer
    if (project.layers.buildings) {
      for (const b of project.buildings) {
        if (!b.visible || b.points.length < 3) continue;
        const isSel = selection.kind === 'building' && selection.id === b.id;
        ctx.beginPath();
        ctx.moveTo(b.points[0].x, b.points[0].y);
        for (let i = 1; i < b.points.length; i++) {
          ctx.lineTo(b.points[i].x, b.points[i].y);
        }
        ctx.closePath();
        ctx.fillStyle = b.accent
          ? palette.buildingAccent
          : buildingColor(palette.buildingBase, b.shade);
        ctx.fill();
        ctx.strokeStyle = isSel ? '#3b82f6' : palette.buildingStroke;
        ctx.lineWidth = isSel ? 2.5 / camera.zoom : 1.1;
        ctx.stroke();
      }
    }

    // 6. Roads layer (sorted lower -> higher tier)
    if (project.layers.roads) {
      const order: Record<RoadTier, number> = { alley: 0, local: 1, arterial: 2, rail: 3, runway: 4, highway: 5 };
      const sorted = project.roads
        .filter((r) => r.visible && r.nodes.length >= 2)
        .sort((a, b) => order[a.tier] - order[b.tier]);

      const strokeRoad = (r: RoadFeature) => {
        const segs = roadToCubicBeziers(r.nodes, r.tension);
        if (segs.length === 0) return false;
        ctx.beginPath();
        ctx.moveTo(segs[0].p0.x, segs[0].p0.y);
        for (const s of segs) {
          ctx.bezierCurveTo(s.c1.x, s.c1.y, s.c2.x, s.c2.y, s.p3.x, s.p3.y);
        }
        ctx.stroke();
        return true;
      };

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Outer casings
      for (const r of sorted) {
        const defs = ROAD_TIER_DEFAULTS[r.tier];
        const isSel = selection.kind === 'road' && selection.id === r.id;
        const isHov = hoverTarget?.roadId === r.id && (tool === 'deform' || tool === 'select');
        ctx.strokeStyle = isSel ? '#2563eb' : isHov ? '#60a5fa' : palette.roadCasing;
        ctx.lineWidth = r.width + defs.casingExtra * 1.55 + (isSel || isHov ? 2.5 / camera.zoom : 0);
        strokeRoad(r);
      }

      // Inner fills + dual-carriageway center medians
      for (const r of sorted) {
        if (r.tier === 'rail') {
          ctx.save();
          ctx.strokeStyle = palette.roadRailFill;
          ctx.lineWidth = Math.max(2, r.width);
          strokeRoad(r);
          ctx.strokeStyle = palette.roadCasing;
          ctx.lineWidth = Math.max(1.2, r.width * 0.45);
          ctx.setLineDash([5, 6]);
          strokeRoad(r);
          ctx.restore();
          continue;
        }
        ctx.strokeStyle =
          r.tier === 'runway'
            ? palette.runwayFill
            : r.tier === 'alley'
              ? palette.roadAlleyFill
              : r.tier === 'local'
                ? palette.roadFillSecondary
                : palette.roadFill;
        ctx.lineWidth = r.width;
        strokeRoad(r);

        if (r.dual && r.tier === 'highway') {
          ctx.strokeStyle = palette.roadMedian;
          ctx.lineWidth = Math.max(1.8, r.width * 0.24);
          strokeRoad(r);
        } else if (r.tier === 'runway') {
          ctx.save();
          ctx.strokeStyle = palette.runwayMark;
          ctx.lineWidth = 2;
          ctx.setLineDash([14, 14]);
          strokeRoad(r);
          ctx.restore();
        }
      }

      // Control handles for selected road or hovered road in Deform mode
      const showNodesFor = (r: RoadFeature) =>
        (selection.kind === 'road' && selection.id === r.id) ||
        (tool === 'deform' && deformMode === 'bend' && hoverTarget?.roadId === r.id);

      const handleR = Math.max(4, 5.5 / camera.zoom);
      for (const r of sorted) {
        if (!showNodesFor(r)) continue;
        r.nodes.forEach((nd, idx) => {
          const isActiveNode = selection.kind === 'road' && selection.id === r.id && selection.nodeIndex === idx;
          ctx.fillStyle = isActiveNode ? '#2563eb' : '#ffffff';
          ctx.strokeStyle = '#2563eb';
          ctx.lineWidth = 2 / camera.zoom;
          if (nd.corner) {
            ctx.fillRect(nd.x - handleR, nd.y - handleR, handleR * 2, handleR * 2);
            ctx.strokeRect(nd.x - handleR, nd.y - handleR, handleR * 2, handleR * 2);
          } else {
            ctx.beginPath();
            ctx.arc(nd.x, nd.y, handleR, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        });
      }
    }

    // 7. Tactical Grid
    if (project.layers.grid) {
      ctx.save();
      ctx.strokeStyle = palette.gridLine;
      ctx.lineWidth = 1 / camera.zoom;
      const step = 256;
      for (let x = 0; x <= mapW; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, mapH);
        ctx.stroke();
      }
      for (let y = 0; y <= mapH; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(mapW, y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 8. Scale Bar
    if (project.layers.scaleBar) {
      const mPerUnit = project.heightmap?.metersPerWorldUnit ?? 2.0;
      const barMeters = mPerUnit >= 3 ? 2000 : mPerUnit >= 1.5 ? 1000 : 500;
      const barPx = barMeters / mPerUnit;
      const x = mapW - 80 - barPx;
      const y = mapH - 78;
      ctx.save();
      ctx.strokeStyle = palette.scaleBarStroke;
      ctx.fillStyle = palette.scaleBarText;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x, y - 10);
      ctx.lineTo(x, y + 8);
      ctx.moveTo(x, y);
      ctx.lineTo(x + barPx, y);
      ctx.moveTo(x + barPx * 0.5, y - 7);
      ctx.lineTo(x + barPx * 0.5, y + 6);
      ctx.moveTo(x + barPx, y - 10);
      ctx.lineTo(x + barPx, y + 8);
      ctx.stroke();
      ctx.font = '600 22px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(barMeters >= 1000 ? `${barMeters / 1000} km` : `${barMeters} m`, x + barPx * 0.5, y - 18);
      ctx.restore();
    }

    // Hover inspector highlight outline (subtle amber ring around hovered feature)
    if (inspectOnHover && hoveredFeature && hoveredFeature.id && dragRef.current.kind === null) {
      ctx.save();
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = Math.max(2, 2.8 / camera.zoom);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (hoveredFeature.kind === 'road') {
        const r = project.roads.find((x) => x.id === hoveredFeature.id);
        if (r && r.visible && r.nodes.length >= 2) {
          const segs = roadToCubicBeziers(r.nodes, r.tension);
          if (segs.length > 0) {
            ctx.beginPath();
            ctx.moveTo(segs[0].p0.x, segs[0].p0.y);
            for (const s of segs) ctx.bezierCurveTo(s.c1.x, s.c1.y, s.c2.x, s.c2.y, s.p3.x, s.p3.y);
            ctx.lineWidth = Math.max(r.width + 4, 3 / camera.zoom);
            ctx.globalAlpha = 0.55;
            ctx.stroke();
          }
        }
      } else if (hoveredFeature.kind === 'building') {
        const b = project.buildings.find((x) => x.id === hoveredFeature.id);
        if (b && b.visible && b.points.length >= 3) {
          ctx.beginPath();
          ctx.moveTo(b.points[0].x, b.points[0].y);
          for (let i = 1; i < b.points.length; i++) ctx.lineTo(b.points[i].x, b.points[i].y);
          ctx.closePath();
          ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
          ctx.fill();
          ctx.stroke();
        }
      } else if (hoveredFeature.kind === 'zone') {
        const z = project.zones.find((x) => x.id === hoveredFeature.id);
        if (z && z.visible && z.points.length >= 3) {
          traceZonePath(ctx, z.points, z.smooth);
          ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
          ctx.fill();
          ctx.stroke();
        }
      } else if (hoveredFeature.kind === 'water') {
        const w = project.water.find((x) => x.id === hoveredFeature.id);
        if (w && w.visible && w.points.length >= 2) {
          const nodes: RoadNode[] = w.points.map((p, i) => ({ id: `${i}`, x: p.x, y: p.y, corner: false }));
          const segs = roadToCubicBeziers(nodes, w.kind === 'lake' ? 0.45 : 0.55);
          if (segs.length > 0) {
            ctx.beginPath();
            ctx.moveTo(segs[0].p0.x, segs[0].p0.y);
            for (const s of segs) ctx.bezierCurveTo(s.c1.x, s.c1.y, s.c2.x, s.c2.y, s.p3.x, s.p3.y);
            if (w.kind === 'lake') {
              ctx.closePath();
              ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
              ctx.fill();
              ctx.stroke();
            } else {
              ctx.lineWidth = Math.max(w.width + 4, 3 / camera.zoom);
              ctx.globalAlpha = 0.55;
              ctx.stroke();
            }
          }
        }
      }
      ctx.restore();
    }

    ctx.restore(); // end map bounds clip

    // Map artboard boundary frame
    ctx.strokeStyle = hoverResizeHandle || dragRef.current.kind === 'resize-canvas' ? '#60a5fa' : palette.gridLine;
    ctx.lineWidth = (hoverResizeHandle || dragRef.current.kind === 'resize-canvas' ? 2.4 : 1.5) / camera.zoom;
    ctx.strokeRect(0, 0, mapW, mapH);

    // 8 draggable artboard resize handles (corners & edge midpoints)
    const handles: Array<{ id: ResizeHandleId; x: number; y: number }> = [
      { id: 'nw', x: 0, y: 0 },
      { id: 'n', x: mapW * 0.5, y: 0 },
      { id: 'ne', x: mapW, y: 0 },
      { id: 'e', x: mapW, y: mapH * 0.5 },
      { id: 'se', x: mapW, y: mapH },
      { id: 's', x: mapW * 0.5, y: mapH },
      { id: 'sw', x: 0, y: mapH },
      { id: 'w', x: 0, y: mapH * 0.5 },
    ];
    const hHalf = Math.max(5, 6.5 / camera.zoom);
    for (const h of handles) {
      const active = hoverResizeHandle === h.id || dragRef.current.resizeHandle === h.id;
      ctx.save();
      ctx.fillStyle = active ? '#2563eb' : 'rgba(255, 255, 255, 0.9)';
      ctx.strokeStyle = active ? '#ffffff' : 'rgba(37, 99, 235, 0.8)';
      ctx.lineWidth = 1.6 / camera.zoom;
      ctx.fillRect(h.x - hHalf, h.y - hHalf, hHalf * 2, hHalf * 2);
      ctx.strokeRect(h.x - hHalf, h.y - hHalf, hHalf * 2, hHalf * 2);
      ctx.restore();
    }

    // Hover bend ring
    if (tool === 'deform' && deformMode === 'bend' && hoverTarget && dragRef.current.kind === null) {
      const r = Math.max(5.5, 7.5 / camera.zoom);
      ctx.save();
      ctx.beginPath();
      ctx.arc(hoverTarget.projection.x, hoverTarget.projection.y, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(37, 99, 235, 0.25)';
      ctx.fill();
      ctx.strokeStyle = '#60a5fa';
      ctx.lineWidth = 2.2 / camera.zoom;
      ctx.stroke();
      ctx.restore();
    }

    // Sculpt brush cursor ring
    if (tool === 'deform' && deformMode === 'sculpt' && cursorWorld) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cursorWorld.x, cursorWorld.y, sculptRadius, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(37, 99, 235, 0.08)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(96, 165, 250, 0.9)';
      ctx.lineWidth = 1.8 / camera.zoom;
      ctx.setLineDash([6 / camera.zoom, 5 / camera.zoom]);
      ctx.stroke();
      ctx.restore();
    }

    // Terrain sculpt brush ring
    if (tool === 'terrain' && cursorWorld) {
      const brushStroke =
        terrainBrushMode === 'raise'
          ? 'rgba(74, 222, 128, 0.92)'
          : terrainBrushMode === 'lower'
            ? 'rgba(56, 189, 248, 0.92)'
            : 'rgba(226, 232, 240, 0.9)';
      const brushFill =
        terrainBrushMode === 'raise'
          ? 'rgba(74, 222, 128, 0.12)'
          : terrainBrushMode === 'lower'
            ? 'rgba(56, 189, 248, 0.12)'
            : 'rgba(226, 232, 240, 0.08)';
      ctx.save();
      ctx.beginPath();
      ctx.arc(cursorWorld.x, cursorWorld.y, terrainBrushRadius, 0, Math.PI * 2);
      ctx.fillStyle = brushFill;
      ctx.fill();
      ctx.strokeStyle = brushStroke;
      ctx.lineWidth = 2 / camera.zoom;
      ctx.setLineDash([7 / camera.zoom, 5 / camera.zoom]);
      ctx.stroke();
      ctx.restore();
    }

    // Active draft preview (Road / Building poly / Zone poly / Water)
    if (draftPoints.length > 0 && cursorWorld) {
      const previewPts = [...draftPoints, cursorWorld];
      ctx.save();
      ctx.strokeStyle = tool === 'zone' ? '#fbbf24' : '#60a5fa';
      ctx.fillStyle = tool === 'zone' ? 'rgba(251, 191, 36, 0.2)' : 'rgba(59, 130, 246, 0.2)';
      ctx.lineWidth =
        tool === 'road'
          ? ROAD_TIER_DEFAULTS[activeRoadTier].width * 0.7
          : Math.max(2, 2.2 / camera.zoom);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(previewPts[0].x, previewPts[0].y);
      for (let i = 1; i < previewPts.length; i++) ctx.lineTo(previewPts[i].x, previewPts[i].y);
      if (tool === 'building' || tool === 'zone' || (tool === 'water' && activeWaterKind === 'lake')) {
        ctx.closePath();
        ctx.fill();
      }
      ctx.stroke();
      ctx.restore();
    }

    // Rect preview for Building or Zone
    if (
      ((tool === 'building' && buildingDrawMode === 'rect') || (tool === 'zone' && zoneDrawMode === 'rect')) &&
      rectStart &&
      cursorWorld
    ) {
      ctx.save();
      ctx.fillStyle = tool === 'zone' ? 'rgba(251, 191, 36, 0.22)' : 'rgba(59, 130, 246, 0.28)';
      ctx.strokeStyle = tool === 'zone' ? '#fbbf24' : '#60a5fa';
      ctx.lineWidth = 2 / camera.zoom;
      const x = Math.min(rectStart.x, cursorWorld.x);
      const y = Math.min(rectStart.y, cursorWorld.y);
      const w = Math.abs(cursorWorld.x - rectStart.x);
      const h = Math.abs(cursorWorld.y - rectStart.y);
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
      ctx.restore();
    }

    if (snapRing) {
      const r = 7 / camera.zoom;
      ctx.save();
      ctx.beginPath();
      ctx.arc(snapRing.x, snapRing.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 2 / camera.zoom;
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }, [
    project,
    vectorTerrain,
    camera,
    size,
    selection,
    tool,
    deformMode,
    sculptRadius,
    terrainBrushMode,
    terrainBrushRadius,
    activeRoadTier,
    buildingDrawMode,
    zoneDrawMode,
    activeWaterKind,
    hoverTarget,
    hoverResizeHandle,
    hoveredFeature,
    inspectOnHover,
    sortedZones,
    cursorWorld,
    draftPoints,
    rectStart,
    snapRing,
    mapW,
    mapH,
  ]);

  const hitArtboardHandle = useCallback((wx: number, wy: number): ResizeHandleId | null => {
    const cw = Math.max(MIN_MAP_SIZE, projectRef.current.width || WORLD_SIZE);
    const ch = Math.max(MIN_MAP_SIZE, projectRef.current.height || WORLD_SIZE);
    const hitR = Math.max(14, 16 / cameraRef.current.zoom);
    const pts: Array<{ id: ResizeHandleId; x: number; y: number }> = [
      { id: 'nw', x: 0, y: 0 },
      { id: 'ne', x: cw, y: 0 },
      { id: 'se', x: cw, y: ch },
      { id: 'sw', x: 0, y: ch },
      { id: 'n', x: cw * 0.5, y: 0 },
      { id: 's', x: cw * 0.5, y: ch },
      { id: 'e', x: cw, y: ch * 0.5 },
      { id: 'w', x: 0, y: ch * 0.5 },
    ];
    for (const p of pts) {
      if (Math.hypot(wx - p.x, wy - p.y) <= hitR) return p.id;
    }
    return null;
  }, []);

  const findRoadHover = useCallback((wx: number, wy: number): HoverTarget | null => {
    const pickRadius = Math.max(14, 18 / cameraRef.current.zoom);
    let best: HoverTarget | null = null;
    let bestDist = pickRadius;

    for (const r of projectRef.current.roads) {
      if (!r.visible || r.nodes.length < 2) continue;
      for (let i = 0; i < r.nodes.length; i++) {
        const d = Math.hypot(r.nodes[i].x - wx, r.nodes[i].y - wy);
        if (d < bestDist * 0.9) {
          bestDist = d;
          best = {
            roadId: r.id,
            nodeIndex: i,
            projection: { dist: d, x: r.nodes[i].x, y: r.nodes[i].y, segIndex: Math.max(0, i - 1), t: i === 0 ? 0 : 1 },
          };
        }
      }
      const proj = projectPointToRoad(r, wx, wy);
      if (proj && proj.dist < Math.max(bestDist, r.width * 0.65) && proj.dist < bestDist) {
        bestDist = proj.dist;
        best = { roadId: r.id, nodeIndex: null, projection: proj };
      }
    }
    return best;
  }, []);

  const pointInPolygonFast = useCallback((x: number, y: number, pts: Point2D[]): boolean => {
    let minX = pts[0].x;
    let maxX = pts[0].x;
    let minY = pts[0].y;
    let maxY = pts[0].y;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    if (x < minX || x > maxX || y < minY || y > maxY) return false;
    return pointInPolygon(x, y, pts);
  }, []);

  const distanceToPolyline = useCallback((x: number, y: number, pts: Point2D[]): number => {
    let best = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
      const ax = pts[i].x;
      const ay = pts[i].y;
      const bx = pts[i + 1].x;
      const by = pts[i + 1].y;
      const dx = bx - ax;
      const dy = by - ay;
      const lenSq = dx * dx + dy * dy;
      const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lenSq)) : 0;
      const d = Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
      if (d < best) best = d;
    }
    return best;
  }, []);

  const findFeatureUnderCursor = useCallback(
    (wx: number, wy: number, sx: number, sy: number, elev: number | null): HoveredFeatureInfo | null => {
      const p = projectRef.current;

      // 1. Roads (topmost layer)
      if (p.layers.roads) {
        const hitRoad = findRoadHover(wx, wy);
        if (hitRoad) {
          const r = p.roads.find((x) => x.id === hitRoad.roadId);
          if (r && r.visible) {
            const defs = ROAD_TIER_DEFAULTS[r.tier];
            return {
              kind: 'road',
              id: r.id,
              name: r.name,
              typeLabel: defs.label,
              shortTag: defs.shortTag,
              categoryKey: `road:${r.tier}`,
              osmTag: r.osmTag,
              screenX: sx,
              screenY: sy,
            };
          }
        }
      }

      // 2. Buildings
      if (p.layers.buildings) {
        for (let i = p.buildings.length - 1; i >= 0; i--) {
          const b = p.buildings[i];
          if (!b.visible || b.points.length < 3) continue;
          if (pointInPolygonFast(wx, wy, b.points)) {
            return {
              kind: 'building',
              id: b.id,
              name: b.name,
              typeLabel: b.accent ? 'Landmark Building' : 'Building',
              shortTag: 'BLD',
              categoryKey: 'building',
              osmTag: b.osmTag,
              screenX: sx,
              screenY: sy,
            };
          }
        }
      }

      // 3. Water
      if (p.layers.water) {
        for (let i = p.water.length - 1; i >= 0; i--) {
          const w = p.water[i];
          if (!w.visible || w.points.length < 2) continue;
          const hit =
            w.kind === 'lake' && w.points.length >= 3
              ? pointInPolygonFast(wx, wy, w.points)
              : distanceToPolyline(wx, wy, w.points) <= Math.max(10, w.width * 0.55);
          if (hit) {
            return {
              kind: 'water',
              id: w.id,
              name: w.name,
              typeLabel: w.kind === 'lake' ? 'Water Body / Lake' : 'River / Canal',
              shortTag: w.kind === 'lake' ? 'LAKE' : 'RVR',
              categoryKey: `water:${w.kind}`,
              osmTag: w.osmTag,
              screenX: sx,
              screenY: sy,
            };
          }
        }
      }

      // 4. Zones (reverse sorted painter's order so beaches/parks win over underlying city zones)
      if (p.layers.zones) {
        const zs = sortedZonesRef.current;
        for (let i = zs.length - 1; i >= 0; i--) {
          const z = zs[i];
          if (!z.visible || z.points.length < 3) continue;
          if (pointInPolygonFast(wx, wy, z.points)) {
            const defs = ZONE_KIND_DEFAULTS[z.kind];
            return {
              kind: 'zone',
              id: z.id,
              name: z.name,
              typeLabel: defs.label,
              shortTag: defs.shortTag,
              categoryKey: `zone:${z.kind}`,
              osmTag: z.osmTag,
              screenX: sx,
              screenY: sy,
            };
          }
        }
      }

      // 5. Terrain fallback when inside artboard
      if (wx >= 0 && wx <= mapW && wy >= 0 && wy <= mapH) {
        const isOcean = elev !== null && elev < p.terrainStyle.seaLevel;
        return {
          kind: 'terrain',
          name: isOcean ? 'Ocean / Bathymetry' : 'Base Terrain',
          typeLabel: elev !== null ? `Terrain (${Math.round(elev)} m)` : 'Flat Terrain',
          shortTag: 'TER',
          categoryKey: null,
          screenX: sx,
          screenY: sy,
        };
      }

      return null;
    },
    [findRoadHover, pointInPolygonFast, distanceToPolyline, mapW, mapH]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    setHoveredFeature(null);
    onHoveredFeatureChange(null);
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const rawWorld = screenToWorld(sx, sy);

    e.currentTarget.setPointerCapture(e.pointerId);

    // 0. Draggable artboard resize handles (works anytime in Select/Deform/Pan)
    if (e.button === 0 && (tool === 'select' || tool === 'deform' || tool === 'pan')) {
      const rh = hitArtboardHandle(rawWorld.x, rawWorld.y);
      if (rh) {
        onPushUndoSnapshot();
        const cw = Math.max(MIN_MAP_SIZE, projectRef.current.width || WORLD_SIZE);
        const ch = Math.max(MIN_MAP_SIZE, projectRef.current.height || WORLD_SIZE);
        setResizeBadge({ w: Math.round(cw), h: Math.round(ch) });
        dragRef.current = {
          kind: 'resize-canvas',
          startScreen: { x: sx, y: sy },
          lastWorld: rawWorld,
          startCamera: { ...cameraRef.current },
          resizeHandle: rh,
          startMapW: cw,
          startMapH: ch,
          lastMapW: cw,
          lastMapH: ch,
          undoSaved: true,
        };
        return;
      }
    }

    if (e.button === 1 || spaceDown || tool === 'pan') {
      dragRef.current = {
        kind: 'pan',
        startScreen: { x: sx, y: sy },
        lastWorld: rawWorld,
        startCamera: { ...cameraRef.current },
      };
      return;
    }

    if (e.button !== 0) return;

    if (tool === 'terrain') {
      onPushUndoSnapshot();
      const baseHm = projectRef.current.heightmap ?? createFlatHeightmap(18, 128, 'Custom Flat Terrain');
      const nextHm = sculptHeightmap(
        baseHm,
        rawWorld.x,
        rawWorld.y,
        terrainBrushRadius,
        terrainBrushStrength,
        terrainBrushMode,
        18,
        mapW,
        mapH
      );
      onLiveHeightmapChange(nextHm);
      dragRef.current = {
        kind: 'terrain-sculpt',
        startScreen: { x: sx, y: sy },
        lastWorld: rawWorld,
        startCamera: { ...cameraRef.current },
        undoSaved: true,
        lastSculptTs: performance.now(),
      };
      return;
    }

    if (tool === 'deform' && deformMode === 'sculpt') {
      onPushUndoSnapshot();
      dragRef.current = {
        kind: 'sculpt',
        startScreen: { x: sx, y: sy },
        lastWorld: rawWorld,
        startCamera: { ...cameraRef.current },
        undoSaved: true,
      };
      return;
    }

    if (tool === 'deform' || tool === 'select') {
      // 1. Check selected zone corner handle first in Select mode
      if (tool === 'select' && selection.kind === 'zone' && selection.id) {
        const sz = projectRef.current.zones.find((z) => z.id === selection.id);
        if (sz) {
          const hitR = Math.max(10, 14 / cameraRef.current.zoom);
          for (let i = 0; i < sz.points.length; i++) {
            if (Math.hypot(sz.points[i].x - rawWorld.x, sz.points[i].y - rawWorld.y) < hitR) {
              onPushUndoSnapshot();
              onSelect({ kind: 'zone', id: sz.id, nodeIndex: i });
              dragRef.current = {
                kind: 'zone-node',
                startScreen: { x: sx, y: sy },
                lastWorld: rawWorld,
                startCamera: { ...cameraRef.current },
                zoneId: sz.id,
                nodeIndex: i,
                undoSaved: true,
              };
              return;
            }
          }
        }
      }

      // 2. Check roads
      const hitRoad = findRoadHover(rawWorld.x, rawWorld.y);
      if (hitRoad) {
        const road = projectRef.current.roads.find((r) => r.id === hitRoad.roadId);
        if (road) {
          onPushUndoSnapshot();
          if (hitRoad.nodeIndex !== null) {
            onSelect({ kind: 'road', id: road.id, nodeIndex: hitRoad.nodeIndex });
            dragRef.current = {
              kind: 'bend-node',
              startScreen: { x: sx, y: sy },
              lastWorld: rawWorld,
              startCamera: { ...cameraRef.current },
              roadId: road.id,
              nodeIndex: hitRoad.nodeIndex,
              undoSaved: true,
            };
          } else {
            const { road: bent, activeNodeIndex } = bendRoadAtSegment(
              road,
              hitRoad.projection.segIndex,
              hitRoad.projection.t,
              rawWorld.x,
              rawWorld.y
            );
            onLiveRoadsChange(projectRef.current.roads.map((r) => (r.id === road.id ? bent : r)));
            onSelect({ kind: 'road', id: road.id, nodeIndex: activeNodeIndex });
            dragRef.current = {
              kind: 'bend-node',
              startScreen: { x: sx, y: sy },
              lastWorld: rawWorld,
              startCamera: { ...cameraRef.current },
              roadId: road.id,
              nodeIndex: activeNodeIndex,
              undoSaved: true,
            };
          }
          return;
        }
      }

      if (tool === 'select') {
        // 3. Check buildings
        for (let i = projectRef.current.buildings.length - 1; i >= 0; i--) {
          const b = projectRef.current.buildings[i];
          if (!b.visible || b.points.length < 3) continue;
          if (pointInPolygon(rawWorld.x, rawWorld.y, b.points)) {
            onPushUndoSnapshot();
            onSelect({ kind: 'building', id: b.id, nodeIndex: null });
            dragRef.current = {
              kind: 'building-move',
              startScreen: { x: sx, y: sy },
              lastWorld: rawWorld,
              startCamera: { ...cameraRef.current },
              buildingId: b.id,
              undoSaved: true,
            };
            return;
          }
        }
        // 4. Check zones
        for (let i = projectRef.current.zones.length - 1; i >= 0; i--) {
          const z = projectRef.current.zones[i];
          if (!z.visible || z.points.length < 3) continue;
          if (pointInPolygon(rawWorld.x, rawWorld.y, z.points)) {
            onPushUndoSnapshot();
            onSelect({ kind: 'zone', id: z.id, nodeIndex: null });
            dragRef.current = {
              kind: 'zone-move',
              startScreen: { x: sx, y: sy },
              lastWorld: rawWorld,
              startCamera: { ...cameraRef.current },
              zoneId: z.id,
              undoSaved: true,
            };
            return;
          }
        }
        onSelect({ kind: null, id: null, nodeIndex: null });
      }
      return;
    }

    if (tool === 'road') {
      let pt = rawWorld;
      if (e.shiftKey && draftPoints.length > 0) pt = constrainAngle(draftPoints[draftPoints.length - 1], pt);
      const snap = snapEnabled
        ? snapPointToWorld(pt.x, pt.y, projectRef.current.roads, true, 64, 18 / cameraRef.current.zoom)
        : { x: pt.x, y: pt.y, snapped: false, kind: null };
      setDraftPoints((prev) => [...prev, { x: snap.x, y: snap.y }]);
      return;
    }

    if (tool === 'building') {
      if (buildingDrawMode === 'rect') {
        setRectStart(rawWorld);
        dragRef.current = {
          kind: 'rect-building',
          startScreen: { x: sx, y: sy },
          lastWorld: rawWorld,
          startCamera: { ...cameraRef.current },
        };
      } else {
        setDraftPoints((prev) => [...prev, rawWorld]);
      }
      return;
    }

    if (tool === 'zone') {
      if (zoneDrawMode === 'rect') {
        setRectStart(rawWorld);
        dragRef.current = {
          kind: 'rect-zone',
          startScreen: { x: sx, y: sy },
          lastWorld: rawWorld,
          startCamera: { ...cameraRef.current },
        };
      } else {
        let pt = rawWorld;
        if (e.shiftKey && draftPoints.length > 0) pt = constrainAngle(draftPoints[draftPoints.length - 1], pt);
        setDraftPoints((prev) => [...prev, pt]);
      }
      return;
    }

    if (tool === 'water') {
      setDraftPoints((prev) => [...prev, rawWorld]);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    let world = screenToWorld(sx, sy);

    if (e.shiftKey && draftPoints.length > 0 && (tool === 'road' || tool === 'water' || tool === 'building' || tool === 'zone')) {
      world = constrainAngle(draftPoints[draftPoints.length - 1], world);
    }

    if (snapEnabled && (tool === 'road' || dragRef.current.kind === 'bend-node')) {
      const snap = snapPointToWorld(
        world.x,
        world.y,
        projectRef.current.roads,
        tool === 'road',
        64,
        16 / cameraRef.current.zoom,
        dragRef.current.roadId
      );
      if (snap.snapped) {
        world = { x: snap.x, y: snap.y };
        setSnapRing({ x: snap.x, y: snap.y });
      } else {
        setSnapRing(null);
      }
    } else {
      setSnapRing(null);
    }

    setCursorWorld(world);
    const elev = projectRef.current.heightmap
      ? sampleElevationAtWorld(projectRef.current.heightmap, world.x, world.y, mapW, mapH)
      : null;
    onCursorReadout(world, elev);

    const drag = dragRef.current;
    if (drag.kind === 'resize-canvas' && drag.resizeHandle) {
      const h = drag.resizeHandle;
      const dxW = (sx - drag.startScreen.x) / drag.startCamera.zoom;
      const dyW = (sy - drag.startScreen.y) / drag.startCamera.zoom;
      const baseW = drag.startMapW ?? mapW;
      const baseH = drag.startMapH ?? mapH;
      let nextW = baseW;
      let nextH = baseH;
      let shiftFromStartX = 0;
      let shiftFromStartY = 0;

      if (h.includes('e')) {
        nextW = Math.round(Math.max(MIN_MAP_SIZE, Math.min(MAX_MAP_SIZE, baseW + dxW)));
      }
      if (h.includes('s')) {
        nextH = Math.round(Math.max(MIN_MAP_SIZE, Math.min(MAX_MAP_SIZE, baseH + dyW)));
      }
      if (h.includes('w')) {
        nextW = Math.round(Math.max(MIN_MAP_SIZE, Math.min(MAX_MAP_SIZE, baseW - dxW)));
        shiftFromStartX = nextW - baseW;
      }
      if (h.includes('n')) {
        nextH = Math.round(Math.max(MIN_MAP_SIZE, Math.min(MAX_MAP_SIZE, baseH - dyW)));
        shiftFromStartY = nextH - baseH;
      }

      const prevW = drag.lastMapW ?? baseW;
      const prevH = drag.lastMapH ?? baseH;
      const deltaShiftX = h.includes('w') ? nextW - prevW : 0;
      const deltaShiftY = h.includes('n') ? nextH - prevH : 0;

      if (nextW !== prevW || nextH !== prevH) {
        drag.lastMapW = nextW;
        drag.lastMapH = nextH;
        onLiveResizeCanvas(nextW, nextH, deltaShiftX, deltaShiftY);
        if (shiftFromStartX !== 0 || shiftFromStartY !== 0) {
          setCamera({
            ...drag.startCamera,
            cx: drag.startCamera.cx + shiftFromStartX,
            cy: drag.startCamera.cy + shiftFromStartY,
          });
        }
        setResizeBadge({ w: nextW, h: nextH });
      }
      return;
    }

    if (drag.kind === 'pan') {
      const dx = (sx - drag.startScreen.x) / drag.startCamera.zoom;
      const dy = (sy - drag.startScreen.y) / drag.startCamera.zoom;
      setCamera({
        ...drag.startCamera,
        cx: drag.startCamera.cx - dx,
        cy: drag.startCamera.cy - dy,
      });
      return;
    }

    if (drag.kind === 'bend-node' && drag.roadId && drag.nodeIndex !== undefined) {
      const nextRoads = projectRef.current.roads.map((r) => {
        if (r.id !== drag.roadId) return r;
        const nodes = r.nodes.map((nd, idx) => (idx === drag.nodeIndex ? { ...nd, x: world.x, y: world.y } : nd));
        return { ...r, nodes };
      });
      onLiveRoadsChange(nextRoads);
      return;
    }

    if (drag.kind === 'terrain-sculpt') {
      const now = performance.now();
      if (!drag.lastSculptTs || now - drag.lastSculptTs >= 38) {
        const baseHm = projectRef.current.heightmap ?? createFlatHeightmap(18, 128, 'Custom Flat Terrain');
        const nextHm = sculptHeightmap(
          baseHm,
          world.x,
          world.y,
          terrainBrushRadius,
          terrainBrushStrength,
          terrainBrushMode,
          18,
          mapW,
          mapH
        );
        onLiveHeightmapChange(nextHm);
        drag.lastSculptTs = now;
      }
      drag.lastWorld = world;
      return;
    }

    if (drag.kind === 'sculpt') {
      const dx = world.x - drag.lastWorld.x;
      const dy = world.y - drag.lastWorld.y;
      const targetIds = selection.kind === 'road' && selection.id ? [selection.id] : null;
      const nextRoads = sculptRoadsWithBrush(
        projectRef.current.roads,
        targetIds,
        world.x,
        world.y,
        dx,
        dy,
        sculptRadius
      );
      onLiveRoadsChange(nextRoads);
      drag.lastWorld = world;
      return;
    }

    if (drag.kind === 'building-move' && drag.buildingId) {
      onLiveBuildingMove(drag.buildingId, world.x - drag.lastWorld.x, world.y - drag.lastWorld.y);
      drag.lastWorld = world;
      return;
    }

    if (drag.kind === 'zone-move' && drag.zoneId) {
      onLiveZoneMove(drag.zoneId, world.x - drag.lastWorld.x, world.y - drag.lastWorld.y);
      drag.lastWorld = world;
      return;
    }

    if (drag.kind === 'zone-node' && drag.zoneId && drag.nodeIndex !== undefined) {
      onLiveZoneNodeMove(drag.zoneId, drag.nodeIndex, world.x, world.y);
      drag.lastWorld = world;
      return;
    }

    if (drag.kind === 'rect-building' || drag.kind === 'rect-zone') {
      drag.lastWorld = world;
      return;
    }

    if (tool === 'select' || tool === 'deform' || tool === 'pan') {
      setHoverResizeHandle(hitArtboardHandle(world.x, world.y));
    } else {
      setHoverResizeHandle(null);
    }

    if (tool === 'deform' || tool === 'select') {
      setHoverTarget(findRoadHover(world.x, world.y));
    } else {
      setHoverTarget(null);
    }

    if (inspectOnHover && drag.kind === null) {
      const info = findFeatureUnderCursor(world.x, world.y, sx, sy, elev);
      setHoveredFeature(info);
      onHoveredFeatureChange(info);
    }
  };

  const handlePointerUp = () => {
    const drag = dragRef.current;
    if (drag.kind === 'resize-canvas') {
      setResizeBadge(null);
    }
    if ((drag.kind === 'rect-building' || drag.kind === 'rect-zone') && rectStart && cursorWorld) {
      const x1 = Math.min(rectStart.x, cursorWorld.x);
      const y1 = Math.min(rectStart.y, cursorWorld.y);
      const x2 = Math.max(rectStart.x, cursorWorld.x);
      const y2 = Math.max(rectStart.y, cursorWorld.y);
      if (x2 - x1 > 10 && y2 - y1 > 10) {
        const pts = [
          { x: x1, y: y1 },
          { x: x2, y: y1 },
          { x: x2, y: y2 },
          { x: x1, y: y2 },
        ];
        if (drag.kind === 'rect-building') {
          onCommitProject((prev) => ({
            ...prev,
            buildings: [
              ...prev.buildings,
              { id: createId('bld'), name: `Building ${prev.buildings.length + 1}`, shade: 0.56, visible: true, points: pts },
            ],
          }));
        } else {
          const id = createId('zn');
          const label = activeZoneKind.charAt(0).toUpperCase() + activeZoneKind.slice(1);
          onCommitProject((prev) => ({
            ...prev,
            zones: [
              ...prev.zones,
              { id, name: `${label} Zone ${prev.zones.length + 1}`, kind: activeZoneKind, smooth: false, visible: true, points: pts },
            ],
          }));
          onSelect({ kind: 'zone', id, nodeIndex: null });
        }
      }
      setRectStart(null);
    }
    drag.kind = null;
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);

    if (
      (tool === 'road' && draftPoints.length >= 2) ||
      (tool === 'water' && draftPoints.length >= (activeWaterKind === 'lake' ? 3 : 2)) ||
      (tool === 'building' && buildingDrawMode === 'poly' && draftPoints.length >= 3) ||
      (tool === 'zone' && zoneDrawMode === 'poly' && draftPoints.length >= 3)
    ) {
      commitDraftFeature();
      return;
    }

    const hit = findRoadHover(world.x, world.y);
    if (hit && hit.nodeIndex !== null) {
      onCommitProject((prev) => ({
        ...prev,
        roads: prev.roads.map((r) =>
          r.id === hit.roadId
            ? {
                ...r,
                nodes: r.nodes.map((nd, idx) =>
                  idx === hit.nodeIndex ? { ...nd, corner: !nd.corner } : nd
                ),
              }
            : r
        ),
      }));
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const before = screenToWorld(sx, sy);

    const factor = e.deltaY < 0 ? 1.13 : 0.885;
    const nextZoom = Math.max(0.25, Math.min(6, cameraRef.current.zoom * factor));
    const nextCx = before.x - (sx - size.w * 0.5) / nextZoom;
    const nextCy = before.y - (sy - size.h * 0.5) / nextZoom;

    setCamera({ cx: nextCx, cy: nextCy, zoom: nextZoom });
    onZoomReadout(nextZoom);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.osm') || lower.endsWith('.xml')) onDropOsm(file);
    else if (lower.endsWith('.json')) onDropProject(file);
    else if (file.type.startsWith('image/')) onDropImage(file);
  };

  const handleCursorForResize = (id: ResizeHandleId | null): string | null => {
    if (!id) return null;
    if (id === 'nw' || id === 'se') return 'nwse-resize';
    if (id === 'ne' || id === 'sw') return 'nesw-resize';
    if (id === 'e' || id === 'w') return 'ew-resize';
    return 'ns-resize';
  };

  const cursorStyle =
    handleCursorForResize(hoverResizeHandle) ??
    (spaceDown || tool === 'pan'
      ? 'grab'
      : (tool === 'deform' && deformMode === 'sculpt') || tool === 'terrain'
        ? 'none'
        : tool === 'road' || tool === 'building' || tool === 'zone' || tool === 'water'
          ? 'crosshair'
          : hoverTarget
            ? 'pointer'
            : 'default');

  return (
    <div
      ref={hostRef}
      className="viewport-canvas-host"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={handleDrop}
    >
      <canvas
        ref={canvasRef}
        className="map-canvas"
        style={{ cursor: cursorStyle }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          setHoveredFeature(null);
          onHoveredFeatureChange(null);
        }}
        onDoubleClick={handleDoubleClick}
        onWheel={handleWheel}
      />

      {inspectOnHover && hoveredFeature && dragRef.current.kind === null && (() => {
        const tipW = 228;
        const leftBound = 266;
        const rightBound = Math.max(leftBound, size.w - 284 - tipW);
        const preferredLeft = hoveredFeature.screenX + 18;
        const left =
          preferredLeft > rightBound
            ? Math.max(leftBound, hoveredFeature.screenX - tipW - 14)
            : Math.max(leftBound, preferredLeft);
        const top = Math.max(62, Math.min(size.h - 118, hoveredFeature.screenY + 18));

        const blacklistLower = new Set(osmBlacklist.map((r) => r.toLowerCase()));
        const isCatBlocked = hoveredFeature.categoryKey
          ? blacklistLower.has(hoveredFeature.categoryKey.toLowerCase())
          : false;
        const isTagBlocked = hoveredFeature.osmTag
          ? blacklistLower.has(`osm:${hoveredFeature.osmTag.toLowerCase()}`)
          : false;
        const isKeyWildcardBlocked = hoveredFeature.osmTag
          ? blacklistLower.has(`osm:${hoveredFeature.osmTag.split('=')[0].toLowerCase()}=*`)
          : false;
        const isBlocked = isCatBlocked || isTagBlocked || isKeyWildcardBlocked;

        return (
          <div
            className={`hover-feature-tooltip${isBlocked ? ' blocked' : ''}`}
            style={{ left, top }}
            aria-hidden="true"
          >
            <div className="hover-tooltip-head">
              <span className="layer-tag">{hoveredFeature.shortTag}</span>
              <span className="hover-tooltip-type">{hoveredFeature.typeLabel}</span>
            </div>
            <div className="hover-tooltip-name">{hoveredFeature.name}</div>
            {hoveredFeature.osmTag && (
              <div className="hover-tooltip-osm">OSM: {hoveredFeature.osmTag}</div>
            )}
            {isBlocked && (
              <div className="hover-tooltip-blocked">Blacklisted for future OSM imports</div>
            )}
            {hoveredFeature.categoryKey && (
              <div className="hover-tooltip-hint">
                {hoveredFeature.osmTag
                  ? 'Press B to blacklist tag · Shift+B for category'
                  : 'Press B to toggle category blacklist'}
              </div>
            )}
          </div>
        );
      })()}

      {resizeBadge && (
        <div className="studio-toast" style={{ bottom: 54 }}>
          Canvas: {resizeBadge.w} × {resizeBadge.h} px
        </div>
      )}

      {isDragOver && (
        <div className="viewport-drop-overlay">
          <div className="viewport-drop-badge">
            Drop .osm file, image to auto-trace, or .carto.json project
          </div>
        </div>
      )}
    </div>
  );
});
