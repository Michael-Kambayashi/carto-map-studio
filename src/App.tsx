import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyThemeToStyle,
  formatBlacklistRule,
  normalizeOsmTagRule,
  THEME_PRESETS,
  type BuildingFeature,
  type BuildingDrawMode,
  type DeformMode,
  type EditorTool,
  type HoveredFeatureInfo,
  type LayerVisibility,
  type MapProject,
  type MapTheme,
  type Point2D,
  type RoadFeature,
  type RoadTier,
  type SelectionState,
  type TerrainBrushMode,
  type TerrainStyleSettings,
  type WaterFeature,
  type WaterKind,
  type ZoneDrawMode,
  type ZoneFeature,
  type ZoneKind,
} from './engine/MapSchema';
import {
  createBlankFlatMap,
  createFlatHeightmap,
} from './engine/SampleMaps';
import {
  fetchOsmCityVectors,
  fetchTerrariumHeightmap,
  loadCustomHeightmapFile,
} from './engine/GeoFetcher';
import { parseOsmXml } from './engine/OsmImporter';
import { simplifyRoad, subdivideRoad } from './engine/SplineEngine';
import { deserializeProject } from './engine/VectorExporter';
import { TopToolbar } from './components/TopToolbar';
import { LayersSidebar } from './components/LayersSidebar';
import { InspectorPanel } from './components/InspectorPanel';
import { BottomBar } from './components/BottomBar';
import { MapViewport, type MapViewportHandle } from './components/MapViewport';
import { ImageTraceDialog } from './components/ImageTraceDialog';
import { ExportDialog } from './components/ExportDialog';
import { HelpDialog } from './components/HelpDialog';

const MAX_UNDO = 50;
const OSM_BLACKLIST_STORAGE_KEY = 'carto-studio-osm-blacklist-v1';

function loadInitialOsmBlacklist(): string[] {
  try {
    const raw = window.localStorage.getItem(OSM_BLACKLIST_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function matchesBlacklistRule(
  rule: string,
  categoryKey: string,
  osmTag?: string
): boolean {
  const norm = rule.toLowerCase();
  if (norm === categoryKey.toLowerCase()) return true;
  if (!osmTag) return false;
  const tagLower = osmTag.toLowerCase();
  if (norm === `osm:${tagLower}`) return true;
  const key = tagLower.split('=')[0];
  return norm === `osm:${key}=*`;
}

export function App() {
  const viewportRef = useRef<MapViewportHandle>(null);
  const hoveredFeatureRef = useRef<HoveredFeatureInfo | null>(null);

  const [project, setProject] = useState<MapProject>(() => createBlankFlatMap('tactical-dark'));
  const [undoStack, setUndoStack] = useState<MapProject[]>([]);
  const [redoStack, setRedoStack] = useState<MapProject[]>([]);

  const [tool, setTool] = useState<EditorTool>('select');
  const [deformMode, setDeformMode] = useState<DeformMode>('bend');
  const [sculptRadius, setSculptRadius] = useState(110);
  const [activeRoadTier, setActiveRoadTier] = useState<RoadTier>('arterial');
  const [buildingDrawMode, setBuildingDrawMode] = useState<BuildingDrawMode>('rect');
  const [activeZoneKind, setActiveZoneKind] = useState<ZoneKind>('industrial');
  const [zoneDrawMode, setZoneDrawMode] = useState<ZoneDrawMode>('rect');
  const [activeWaterKind, setActiveWaterKind] = useState<WaterKind>('river');
  const [terrainBrushMode, setTerrainBrushMode] = useState<TerrainBrushMode>('raise');
  const [terrainBrushRadius, setTerrainBrushRadius] = useState(180);
  const [terrainBrushStrength, setTerrainBrushStrength] = useState(0.55);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [inspectOnHover, setInspectOnHover] = useState(true);
  const [osmBlacklist, setOsmBlacklist] = useState<string[]>(loadInitialOsmBlacklist);

  const [selection, setSelection] = useState<SelectionState>({ kind: null, id: null, nodeIndex: null });
  const [leftTab, setLeftTab] = useState<'layers' | 'world'>('layers');
  const [rightTab, setRightTab] = useState<'terrain' | 'selection'>('terrain');

  const [cursorWorld, setCursorWorld] = useState<Point2D | null>(null);
  const [cursorElevation, setCursorElevation] = useState<number | null>(null);
  const [zoom, setZoom] = useState(0.42);

  const [worldLoading, setWorldLoading] = useState(false);
  const [worldStatus, setWorldStatus] = useState<string | null>(null);
  const [worldStatusKind, setWorldStatusKind] = useState<'info' | 'warn' | 'error'>('info');

  const [traceOpen, setTraceOpen] = useState(false);
  const [traceFile, setTraceFile] = useState<File | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(OSM_BLACKLIST_STORAGE_KEY, JSON.stringify(osmBlacklist));
    } catch {
      // ignore storage quota errors
    }
  }, [osmBlacklist]);

  const handleToggleBlacklistRule = useCallback(
    (rawRule: string) => {
      const normalized = normalizeOsmTagRule(rawRule);
      if (!normalized) return;
      setOsmBlacklist((prev) => {
        const exists = prev.some((r) => r.toLowerCase() === normalized);
        const next = exists ? prev.filter((r) => r.toLowerCase() !== normalized) : [...prev, normalized];
        const label = formatBlacklistRule(normalized);
        notify(
          exists
            ? `Removed "${label}" from OSM blacklist`
            : `Blacklisted "${label}" for future OSM imports`
        );
        return next;
      });
    },
    [notify]
  );

  const handleAddBlacklistRule = useCallback(
    (raw: string) => {
      const normalized = normalizeOsmTagRule(raw);
      if (!normalized) {
        notify('Enter a tag like natural=beach or landuse');
        return;
      }
      setOsmBlacklist((prev) => {
        if (prev.some((r) => r.toLowerCase() === normalized)) {
          notify(`"${formatBlacklistRule(normalized)}" is already blacklisted`);
          return prev;
        }
        notify(`Blacklisted "${formatBlacklistRule(normalized)}" for future OSM imports`);
        return [...prev, normalized];
      });
    },
    [notify]
  );

  const handleClearBlacklist = useCallback(() => {
    setOsmBlacklist([]);
    notify('Cleared OSM import blacklist');
  }, [notify]);

  const pushUndoSnapshot = useCallback(() => {
    setProject((current) => {
      setUndoStack((stack) => [...stack.slice(-(MAX_UNDO - 1)), current]);
      setRedoStack([]);
      return current;
    });
  }, []);

  const commitProject = useCallback((updater: (prev: MapProject) => MapProject) => {
    setProject((prev) => {
      setUndoStack((stack) => [...stack.slice(-(MAX_UNDO - 1)), prev]);
      setRedoStack([]);
      return updater(prev);
    });
  }, []);

  const handleRemoveMatchingFromMap = useCallback(
    (rule: string) => {
      commitProject((prev) => ({
        ...prev,
        roads: prev.roads.filter((r) => !matchesBlacklistRule(rule, `road:${r.tier}`, r.osmTag)),
        buildings: prev.buildings.filter((b) => !matchesBlacklistRule(rule, 'building', b.osmTag)),
        zones: prev.zones.filter((z) => !matchesBlacklistRule(rule, `zone:${z.kind}`, z.osmTag)),
        water: prev.water.filter((w) => !matchesBlacklistRule(rule, `water:${w.kind}`, w.osmTag)),
      }));
      setSelection({ kind: null, id: null, nodeIndex: null });
      notify(`Removed matching "${formatBlacklistRule(rule)}" features (Ctrl+Z to undo)`);
    },
    [commitProject, notify]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((stack) => {
      if (stack.length === 0) return stack;
      const previous = stack[stack.length - 1];
      setProject((cur) => {
        setRedoStack((r) => [...r, cur]);
        return previous;
      });
      notify('Undid last action');
      return stack.slice(0, -1);
    });
  }, [notify]);

  const handleRedo = useCallback(() => {
    setRedoStack((stack) => {
      if (stack.length === 0) return stack;
      const next = stack[stack.length - 1];
      setProject((cur) => {
        setUndoStack((u) => [...u, cur]);
        return next;
      });
      notify('Redid action');
      return stack.slice(0, -1);
    });
  }, [notify]);

  const handleSelectFeature = useCallback((kind: 'road' | 'building' | 'zone' | 'water', id: string) => {
    setSelection({ kind, id, nodeIndex: null });
    setRightTab('selection');
  }, []);

  const handleDeleteSelected = useCallback(() => {
    if (!selection.kind || !selection.id) return;
    if (selection.kind === 'road' && selection.nodeIndex !== null) {
      const road = project.roads.find((r) => r.id === selection.id);
      if (road && road.nodes.length > 2) {
        commitProject((prev) => ({
          ...prev,
          roads: prev.roads.map((r) =>
            r.id === selection.id
              ? { ...r, nodes: r.nodes.filter((_, idx) => idx !== selection.nodeIndex) }
              : r
          ),
        }));
        setSelection({ kind: 'road', id: selection.id, nodeIndex: null });
        notify('Deleted road node');
        return;
      }
    }
    commitProject((prev) => {
      if (selection.kind === 'road') return { ...prev, roads: prev.roads.filter((r) => r.id !== selection.id) };
      if (selection.kind === 'building') {
        return { ...prev, buildings: prev.buildings.filter((b) => b.id !== selection.id) };
      }
      if (selection.kind === 'zone') {
        return { ...prev, zones: prev.zones.filter((z) => z.id !== selection.id) };
      }
      return { ...prev, water: prev.water.filter((w) => w.id !== selection.id) };
    });
    setSelection({ kind: null, id: null, nodeIndex: null });
    notify('Deleted selected feature');
  }, [selection, project.roads, commitProject, notify]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
        } else if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) {
          e.preventDefault();
          handleRedo();
        }
        return;
      }

      switch (e.key.toLowerCase()) {
        case 'v': setTool('select'); break;
        case 'd': setTool('deform'); setRightTab('selection'); break;
        case 'r': setTool('road'); setRightTab('selection'); break;
        case 'h': setTool('building'); setRightTab('selection'); break;
        case 'z': setTool('zone'); setRightTab('selection'); break;
        case 'w': setTool('water'); setRightTab('selection'); break;
        case 'e': setTool('terrain'); setRightTab('selection'); break;
        case 'g':
          setProject((p) => ({ ...p, layers: { ...p.layers, grid: !p.layers.grid, scaleBar: !p.layers.grid } }));
          break;
        case 't':
          setProject((p) => ({ ...p, layers: { ...p.layers, terrain: !p.layers.terrain } }));
          break;
        case 's':
          setSnapEnabled((v) => !v);
          break;
        case 'i':
          setInspectOnHover((v) => {
            notify(!v ? 'Hover feature inspector enabled' : 'Hover feature inspector hidden');
            return !v;
          });
          break;
        case 'b': {
          const hov = hoveredFeatureRef.current;
          if (inspectOnHover && hov?.categoryKey) {
            const rule = !e.shiftKey && hov.osmTag ? `osm:${hov.osmTag}` : hov.categoryKey;
            handleToggleBlacklistRule(rule);
          }
          break;
        }
        case 'f':
          viewportRef.current?.frameMap();
          break;
        case '[':
          if (tool === 'terrain') setTerrainBrushRadius((r) => Math.max(40, r - 20));
          else setSculptRadius((r) => Math.max(30, r - 15));
          break;
        case ']':
          if (tool === 'terrain') setTerrainBrushRadius((r) => Math.min(360, r + 20));
          else setSculptRadius((r) => Math.min(280, r + 15));
          break;
        case 'delete':
        case 'backspace':
          handleDeleteSelected();
          break;
        case '?':
          setHelpOpen(true);
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo, handleDeleteSelected, tool, inspectOnHover, handleToggleBlacklistRule, notify]);

  const handleClearLayer = useCallback(
    (kind: 'road' | 'building' | 'zone' | 'water') => {
      commitProject((prev) => {
        if (kind === 'road') return { ...prev, roads: [] };
        if (kind === 'building') return { ...prev, buildings: [] };
        if (kind === 'zone') return { ...prev, zones: [] };
        return { ...prev, water: [] };
      });
      if (selection.kind === kind) {
        setSelection({ kind: null, id: null, nodeIndex: null });
      }
      const label = kind === 'building' ? 'houses' : kind === 'water' ? 'water bodies' : `${kind}s`;
      notify(`Cleared all ${label} (Ctrl+Z to undo)`);
    },
    [commitProject, selection.kind, notify]
  );

  const handleResizeCanvas = useCallback(
    (width: number, height: number, shiftX = 0, shiftY = 0) => {
      setProject((prev) => {
        if (shiftX === 0 && shiftY === 0) {
          return { ...prev, width, height };
        }
        return {
          ...prev,
          width,
          height,
          roads: prev.roads.map((r) => ({
            ...r,
            nodes: r.nodes.map((n) => ({ ...n, x: n.x + shiftX, y: n.y + shiftY })),
          })),
          buildings: prev.buildings.map((b) => ({
            ...b,
            points: b.points.map((pt) => ({ x: pt.x + shiftX, y: pt.y + shiftY })),
          })),
          zones: prev.zones.map((z) => ({
            ...z,
            points: z.points.map((pt) => ({ x: pt.x + shiftX, y: pt.y + shiftY })),
          })),
          water: prev.water.map((w) => ({
            ...w,
            points: w.points.map((pt) => ({ x: pt.x + shiftX, y: pt.y + shiftY })),
          })),
        };
      });
    },
    []
  );

  const handleLoadRealLocation = async (
    lat: number,
    lon: number,
    label: string,
    spanKm: number,
    importOsm: boolean
  ) => {
    setWorldLoading(true);
    setWorldStatusKind('info');
    setWorldStatus(`Downloading elevation heightmap for ${label}…`);
    try {
      const aspect = viewportRef.current?.getAvailableAspect() ?? 1.45;
      const targetH = 2048;
      const targetW = Math.round(targetH * aspect);
      const hm = await fetchTerrariumHeightmap(
        lat,
        lon,
        spanKm,
        label,
        (msg) => setWorldStatus(msg),
        aspect,
        targetW
      );
      let roads: RoadFeature[] = [];
      let buildings: BuildingFeature[] = [];
      let water: WaterFeature[] = [];
      let zones: ZoneFeature[] = [];
      let skippedByBlacklist = 0;
      let warning: string | undefined;

      if (importOsm && hm.bounds) {
        const osm = await fetchOsmCityVectors(
          hm.bounds,
          (msg) => setWorldStatus(msg),
          targetW,
          targetH,
          { blacklist: osmBlacklist }
        );
        roads = osm.roads;
        buildings = osm.buildings;
        water = osm.water;
        zones = osm.zones;
        skippedByBlacklist = osm.skippedByBlacklist;
        warning = osm.warning;
      }

      const maxE = Math.max(20, hm.maxElevation);
      commitProject((prev) => ({
        ...prev,
        id: `world_${Date.now()}`,
        name: label,
        width: targetW,
        height: targetH,
        heightmap: hm,
        roads: importOsm ? roads : [],
        buildings: importOsm ? buildings : [],
        water: importOsm ? water : [],
        zones: importOsm ? zones : [],
        terrainStyle: {
          ...prev.terrainStyle,
          seaLevel: hm.minElevation < 0 ? 1.5 : Math.round(hm.minElevation),
          elevationMin: Math.max(0, Math.round(hm.minElevation)),
          elevationMax: Math.max(25, Math.round(maxE)),
        },
        layers: { ...prev.layers, terrain: true },
      }));
      setSelection({ kind: null, id: null, nodeIndex: null });
      viewportRef.current?.frameMap(targetW, targetH);

      if (warning) {
        setWorldStatusKind('warn');
        setWorldStatus(warning);
      } else {
        setWorldStatusKind('info');
        const skipNote = skippedByBlacklist > 0 ? ` (${skippedByBlacklist} blacklisted skipped)` : '';
        setWorldStatus(
          `Loaded ${label} (${targetW}×${targetH}): ${roads.length} roads, ${buildings.length} houses, ${zones.length} zones.${skipNote}`
        );
      }
      notify(`Loaded ${label}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load world location';
      setWorldStatusKind('error');
      setWorldStatus(msg);
      notify(msg);
    } finally {
      setWorldLoading(false);
    }
  };

  const handleImportOsmFile = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const text = String(reader.result);
          const parsed = parseOsmXml(text, file.name, { blacklist: osmBlacklist });
          const hm = createFlatHeightmap(18, 128, `${parsed.name} (Flat Terrain)`);
          hm.bounds = parsed.bounds;
          hm.metersPerWorldUnit = parsed.metersPerWorldUnit;

          commitProject((prev) => ({
            ...prev,
            id: `osm_${Date.now()}`,
            name: parsed.name,
            width: parsed.width,
            height: parsed.height,
            heightmap: hm,
            roads: parsed.roads,
            buildings: parsed.buildings,
            zones: parsed.zones,
            water: parsed.water,
            terrainStyle: { ...prev.terrainStyle, seaLevel: 0, elevationMin: 0, elevationMax: 225 },
            layers: { ...prev.layers, terrain: true, zones: true, roads: true, buildings: true, water: true },
          }));
          setSelection({ kind: null, id: null, nodeIndex: null });
          viewportRef.current?.frameMap(parsed.width, parsed.height);
          const skipNote =
            parsed.skippedByBlacklist > 0 ? ` (${parsed.skippedByBlacklist} blacklisted skipped)` : '';
          const msg = `Imported ${file.name} (${parsed.width}×${parsed.height}): ${parsed.roads.length} roads, ${parsed.buildings.length} houses, ${parsed.zones.length} zones, ${parsed.water.length} water.${skipNote}`;
          setWorldStatusKind('info');
          setWorldStatus(msg);
          notify(`Imported ${parsed.roads.length} roads & ${parsed.buildings.length} houses`);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to parse .osm file';
          setWorldStatusKind('error');
          setWorldStatus(msg);
          notify(msg);
        }
      };
      reader.onerror = () => notify('Could not read .osm file');
      reader.readAsText(file);
    },
    [commitProject, notify, osmBlacklist]
  );

  const handleFetchElevationForBounds = useCallback(async () => {
    const b = project.heightmap?.bounds;
    if (!b) return;
    const lat = (b.north + b.south) * 0.5;
    const lon = (b.east + b.west) * 0.5;
    const spanKm = Math.max(1, (b.north - b.south) * 111.32);
    const aspect = project.width / Math.max(1, project.height);
    setWorldLoading(true);
    setWorldStatusKind('info');
    setWorldStatus('Fetching elevation heightmap for imported OSM bounds…');
    try {
      const hm = await fetchTerrariumHeightmap(
        lat,
        lon,
        spanKm,
        project.name,
        (m) => setWorldStatus(m),
        aspect,
        project.width
      );
      hm.bounds = b;
      commitProject((prev) => ({
        ...prev,
        heightmap: hm,
        terrainStyle: {
          ...prev.terrainStyle,
          seaLevel: hm.minElevation < 0 ? 1.5 : Math.round(hm.minElevation),
          elevationMin: Math.max(0, Math.round(hm.minElevation)),
          elevationMax: Math.max(25, Math.round(hm.maxElevation)),
        },
        layers: { ...prev.layers, terrain: true },
      }));
      setWorldStatusKind('info');
      setWorldStatus(`Updated real elevation for ${project.name}.`);
      notify('Loaded elevation for OSM bounds');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch elevation';
      setWorldStatusKind('error');
      setWorldStatus(msg);
      notify(msg);
    } finally {
      setWorldLoading(false);
    }
  }, [project.heightmap?.bounds, project.width, project.height, project.name, commitProject, notify]);

  const handleNewBlankMap = () => {
    const blank = createBlankFlatMap(project.theme);
    commitProject(() => blank);
    setSelection({ kind: null, id: null, nodeIndex: null });
    setWorldStatus(`Created blank flat map (${blank.width}×${blank.height}) — draw roads or paint hills with Sculpt (E).`);
    setWorldStatusKind('info');
    viewportRef.current?.frameMap(blank.width, blank.height);
  };

  const handleUploadHeightmap = async (file: File) => {
    try {
      const hm = await loadCustomHeightmapFile(file, 450);
      commitProject((prev) => ({
        ...prev,
        heightmap: hm,
        terrainStyle: {
          ...prev.terrainStyle,
          seaLevel: 10,
          elevationMin: Math.round(hm.minElevation),
          elevationMax: Math.max(40, Math.round(hm.maxElevation)),
        },
        layers: { ...prev.layers, terrain: true },
      }));
      setWorldStatusKind('info');
      setWorldStatus(`Imported custom heightmap: ${file.name}`);
      notify(`Loaded heightmap ${file.name}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load heightmap');
    }
  };

  const handleDropProject = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const loaded = deserializeProject(String(reader.result));
        commitProject(() => loaded);
        setSelection({ kind: null, id: null, nodeIndex: null });
        viewportRef.current?.frameMap();
        notify(`Loaded project ${loaded.name}`);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Invalid project file');
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="studio-shell">
      <div className="viewport-area">
        <MapViewport
          ref={viewportRef}
          project={project}
          tool={tool}
          deformMode={deformMode}
          sculptRadius={sculptRadius}
          activeRoadTier={activeRoadTier}
          buildingDrawMode={buildingDrawMode}
          activeZoneKind={activeZoneKind}
          zoneDrawMode={zoneDrawMode}
          activeWaterKind={activeWaterKind}
          terrainBrushMode={terrainBrushMode}
          terrainBrushRadius={terrainBrushRadius}
          terrainBrushStrength={terrainBrushStrength}
          snapEnabled={snapEnabled}
          inspectOnHover={inspectOnHover}
          osmBlacklist={osmBlacklist}
          selection={selection}
          onSelect={setSelection}
          onHoveredFeatureChange={(info) => {
            hoveredFeatureRef.current = info;
          }}
          onCommitProject={commitProject}
          onLiveRoadsChange={(roads) => setProject((p) => ({ ...p, roads }))}
          onLiveHeightmapChange={(heightmap) =>
            setProject((p) => ({
              ...p,
              heightmap,
              terrainStyle: {
                ...p.terrainStyle,
                elevationMax: Math.max(p.terrainStyle.elevationMax, Math.ceil(heightmap.maxElevation + 10)),
              },
              layers: { ...p.layers, terrain: true },
            }))
          }
          onLiveBuildingMove={(id, dx, dy) =>
            setProject((p) => ({
              ...p,
              buildings: p.buildings.map((b) =>
                b.id === id
                  ? { ...b, points: b.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })) }
                  : b
              ),
            }))
          }
          onLiveZoneMove={(id, dx, dy) =>
            setProject((p) => ({
              ...p,
              zones: p.zones.map((z) =>
                z.id === id
                  ? { ...z, points: z.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })) }
                  : z
              ),
            }))
          }
          onLiveZoneNodeMove={(id, nodeIndex, x, y) =>
            setProject((p) => ({
              ...p,
              zones: p.zones.map((z) =>
                z.id === id
                  ? { ...z, points: z.points.map((pt, idx) => (idx === nodeIndex ? { x, y } : pt)) }
                  : z
              ),
            }))
          }
          onLiveResizeCanvas={handleResizeCanvas}
          onPushUndoSnapshot={pushUndoSnapshot}
          onCursorReadout={(world, elev) => {
            setCursorWorld(world);
            setCursorElevation(elev);
          }}
          onZoomReadout={setZoom}
          onDropImage={(file) => {
            setTraceFile(file);
            setTraceOpen(true);
          }}
          onDropOsm={handleImportOsmFile}
          onDropProject={handleDropProject}
        />

        <TopToolbar
          tool={tool}
          onToolChange={(t) => {
            setTool(t);
            if (t === 'deform' || t === 'road' || t === 'building' || t === 'zone' || t === 'water' || t === 'terrain') {
              setRightTab('selection');
            }
          }}
          showGrid={project.layers.grid}
          onToggleGrid={() =>
            setProject((p) => ({
              ...p,
              layers: { ...p.layers, grid: !p.layers.grid, scaleBar: !p.layers.grid },
            }))
          }
          showTerrain={project.layers.terrain}
          onToggleTerrain={() =>
            setProject((p) => ({ ...p, layers: { ...p.layers, terrain: !p.layers.terrain } }))
          }
          snapEnabled={snapEnabled}
          onToggleSnap={() => setSnapEnabled((v) => !v)}
          inspectOnHover={inspectOnHover}
          onToggleInspectOnHover={() =>
            setInspectOnHover((v) => {
              notify(!v ? 'Hover feature inspector enabled' : 'Hover feature inspector hidden');
              return !v;
            })
          }
          canUndo={undoStack.length > 0}
          canRedo={redoStack.length > 0}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onFrame={() => viewportRef.current?.frameMap()}
          onOpenWorld={() => setLeftTab('world')}
          onOpenTrace={() => {
            setTraceFile(null);
            setTraceOpen(true);
          }}
          onOpenExport={() => setExportOpen(true)}
          onOpenHelp={() => setHelpOpen(true)}
          statusAnnouncement={toast ?? ''}
        />

        <LayersSidebar
          tab={leftTab}
          onTabChange={setLeftTab}
          project={project}
          selection={selection}
          onSelectFeature={handleSelectFeature}
          onToggleFeatureVisibility={(kind, id) => {
            commitProject((p) => {
              if (kind === 'road') {
                return { ...p, roads: p.roads.map((r) => (r.id === id ? { ...r, visible: !r.visible } : r)) };
              }
              if (kind === 'building') {
                return {
                  ...p,
                  buildings: p.buildings.map((b) => (b.id === id ? { ...b, visible: !b.visible } : b)),
                };
              }
              if (kind === 'zone') {
                return { ...p, zones: p.zones.map((z) => (z.id === id ? { ...z, visible: !z.visible } : z)) };
              }
              return { ...p, water: p.water.map((w) => (w.id === id ? { ...w, visible: !w.visible } : w)) };
            });
          }}
          onDeleteFeature={(kind, id) => {
            commitProject((p) => {
              if (kind === 'road') return { ...p, roads: p.roads.filter((r) => r.id !== id) };
              if (kind === 'building') return { ...p, buildings: p.buildings.filter((b) => b.id !== id) };
              if (kind === 'zone') return { ...p, zones: p.zones.filter((z) => z.id !== id) };
              return { ...p, water: p.water.filter((w) => w.id !== id) };
            });
            if (selection.kind === kind && selection.id === id) {
              setSelection({ kind: null, id: null, nodeIndex: null });
            }
          }}
          onClearLayer={handleClearLayer}
          onToggleBaseLayer={(key: keyof LayerVisibility) =>
            setProject((p) => ({
              ...p,
              layers: {
                ...p.layers,
                [key]: !p.layers[key],
                ...(key === 'grid' ? { scaleBar: !p.layers.grid } : {}),
              },
            }))
          }
          onStartDraw={(kind) => {
            setTool(kind);
            setRightTab('selection');
          }}
          onOpenTrace={() => {
            setTraceFile(null);
            setTraceOpen(true);
          }}
          onImportOsmFile={handleImportOsmFile}
          onFetchElevationForBounds={handleFetchElevationForBounds}
          onNewBlankMap={handleNewBlankMap}
          onLoadLocation={handleLoadRealLocation}
          onUploadHeightmap={handleUploadHeightmap}
          inspectOnHover={inspectOnHover}
          onToggleInspectOnHover={() =>
            setInspectOnHover((v) => {
              notify(!v ? 'Hover feature inspector enabled' : 'Hover feature inspector hidden');
              return !v;
            })
          }
          osmBlacklist={osmBlacklist}
          onToggleBlacklistRule={handleToggleBlacklistRule}
          onAddBlacklistRule={handleAddBlacklistRule}
          onClearBlacklist={handleClearBlacklist}
          worldLoading={worldLoading}
          worldStatus={worldStatus}
          worldStatusKind={worldStatusKind}
        />

        <InspectorPanel
          tab={rightTab}
          onTabChange={setRightTab}
          project={project}
          tool={tool}
          deformMode={deformMode}
          sculptRadius={sculptRadius}
          activeRoadTier={activeRoadTier}
          buildingDrawMode={buildingDrawMode}
          activeZoneKind={activeZoneKind}
          zoneDrawMode={zoneDrawMode}
          activeWaterKind={activeWaterKind}
          terrainBrushMode={terrainBrushMode}
          terrainBrushRadius={terrainBrushRadius}
          terrainBrushStrength={terrainBrushStrength}
          selection={selection}
          onThemeChange={(theme: MapTheme) =>
            commitProject((p) => ({
              ...p,
              theme,
              terrainStyle: applyThemeToStyle(p.terrainStyle, theme),
            }))
          }
          onTerrainStyleChange={(partial: Partial<TerrainStyleSettings>) =>
            setProject((p) => ({ ...p, terrainStyle: { ...p.terrainStyle, ...partial } }))
          }
          onResetTerrainStyle={() =>
            commitProject((p) => ({
              ...p,
              terrainStyle: { ...p.terrainStyle, ...THEME_PRESETS[p.theme].defaultTerrain },
            }))
          }
          onResetFlatTerrain={() => {
            commitProject((p) => ({
              ...p,
              heightmap: createFlatHeightmap(18, 128, 'Custom Flat Terrain'),
              terrainStyle: { ...p.terrainStyle, seaLevel: 0, elevationMin: 0, elevationMax: 225 },
              layers: { ...p.layers, terrain: true },
            }));
            notify('Reset terrain to flat base — use Sculpt (E) to paint hills & water');
          }}
          onResizeCanvas={(w, h) => {
            commitProject((p) => ({ ...p, width: w, height: h }));
            viewportRef.current?.frameMap(w, h);
          }}
          onOpenTerrainSculpt={() => {
            setTool('terrain');
            setRightTab('selection');
          }}
          onTerrainBrushModeChange={setTerrainBrushMode}
          onTerrainBrushRadiusChange={setTerrainBrushRadius}
          onTerrainBrushStrengthChange={setTerrainBrushStrength}
          onDeformModeChange={setDeformMode}
          onSculptRadiusChange={setSculptRadius}
          onActiveRoadTierChange={setActiveRoadTier}
          onBuildingDrawModeChange={setBuildingDrawMode}
          onActiveZoneKindChange={setActiveZoneKind}
          onZoneDrawModeChange={setZoneDrawMode}
          onActiveWaterKindChange={setActiveWaterKind}
          onUpdateRoad={(id, partial) =>
            setProject((p) => ({
              ...p,
              roads: p.roads.map((r) => (r.id === id ? { ...r, ...partial } : r)),
            }))
          }
          onSubdivideRoad={(id) =>
            commitProject((p) => ({
              ...p,
              roads: p.roads.map((r) => (r.id === id ? subdivideRoad(r) : r)),
            }))
          }
          onSimplifyRoad={(id) =>
            commitProject((p) => ({
              ...p,
              roads: p.roads.map((r) => (r.id === id ? simplifyRoad(r, 8) : r)),
            }))
          }
          onToggleRoadNodeCorner={(id, nodeIndex) =>
            commitProject((p) => ({
              ...p,
              roads: p.roads.map((r) =>
                r.id === id
                  ? {
                      ...r,
                      nodes: r.nodes.map((nd, idx) =>
                        idx === nodeIndex ? { ...nd, corner: !nd.corner } : nd
                      ),
                    }
                  : r
              ),
            }))
          }
          onUpdateBuilding={(id, partial) =>
            setProject((p) => ({
              ...p,
              buildings: p.buildings.map((b) => (b.id === id ? { ...b, ...partial } : b)),
            }))
          }
          onUpdateZone={(id, partial) =>
            setProject((p) => ({
              ...p,
              zones: p.zones.map((z) => (z.id === id ? { ...z, ...partial } : z)),
            }))
          }
          onUpdateWater={(id, partial) =>
            setProject((p) => ({
              ...p,
              water: p.water.map((w) => (w.id === id ? { ...w, ...partial } : w)),
            }))
          }
          onDeleteSelected={handleDeleteSelected}
          osmBlacklist={osmBlacklist}
          onToggleBlacklistRule={handleToggleBlacklistRule}
          onRemoveMatchingFromMap={handleRemoveMatchingFromMap}
        />

        {toast && (
          <div className="studio-toast" role="status">
            {toast}
          </div>
        )}
      </div>

      <BottomBar
        cursorWorld={cursorWorld}
        cursorElevation={cursorElevation}
        tool={tool}
        deformMode={deformMode}
        roadCount={project.roads.length}
        buildingCount={project.buildings.length}
        zoneCount={project.zones.length}
        waterCount={project.water.length}
        zoom={zoom}
        onZoomChange={(z) => viewportRef.current?.setZoom(z)}
        hasReference={Boolean(project.referenceImage.dataUrl)}
        referenceOpacity={project.referenceImage.opacity}
        referenceVisible={project.layers.reference}
        onReferenceOpacityChange={(opacity) =>
          setProject((p) => ({ ...p, referenceImage: { ...p.referenceImage, opacity } }))
        }
        onToggleReference={() =>
          setProject((p) => ({ ...p, layers: { ...p.layers, reference: !p.layers.reference } }))
        }
        onOpenExport={() => setExportOpen(true)}
      />

      <ImageTraceDialog
        open={traceOpen}
        initialFile={traceFile}
        onClose={() => setTraceOpen(false)}
        onApply={({ roads, buildings, water, zones, targetWidth, targetHeight, referenceDataUrl, refWidth, refHeight, replaceExisting }) => {
          commitProject((prev) => ({
            ...prev,
            width: replaceExisting ? targetWidth : prev.width,
            height: replaceExisting ? targetHeight : prev.height,
            roads: replaceExisting ? roads : [...prev.roads, ...roads],
            buildings: replaceExisting ? buildings : [...prev.buildings, ...buildings],
            water: replaceExisting ? water : [...prev.water, ...water],
            zones: replaceExisting ? zones : [...prev.zones, ...zones],
            heightmap: replaceExisting
              ? createFlatHeightmap(18, 128, 'Custom Flat Terrain')
              : prev.heightmap ?? createFlatHeightmap(18, 128, 'Custom Flat Terrain'),
            referenceImage: referenceDataUrl
              ? {
                  dataUrl: referenceDataUrl,
                  width: refWidth,
                  height: refHeight,
                  opacity: 0.35,
                  visible: true,
                }
              : prev.referenceImage,
            layers: {
              ...prev.layers,
              reference: Boolean(referenceDataUrl),
              terrain: true,
            },
          }));
          setSelection({ kind: null, id: null, nodeIndex: null });
          viewportRef.current?.frameMap(replaceExisting ? targetWidth : undefined, replaceExisting ? targetHeight : undefined);
          notify(`Generated ${roads.length} roads, ${buildings.length} houses, ${zones.length} parks & ${water.length} water bodies`);
        }}
      />

      <ExportDialog
        open={exportOpen}
        project={project}
        onClose={() => setExportOpen(false)}
        onLoadProjectFile={handleDropProject}
        onNotify={notify}
      />

      <HelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
