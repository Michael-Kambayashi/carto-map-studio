export const WORLD_SIZE = 2048;
export const MIN_MAP_SIZE = 512;
export const MAX_MAP_SIZE = 6144;

export type MapTheme = 'tactical-dark' | 'atlas-color';
export type RoadTier = 'highway' | 'arterial' | 'local' | 'alley' | 'rail' | 'runway';
export type ZoneKind = 'industrial' | 'city' | 'commercial' | 'park' | 'airport' | 'beach' | 'wetland';
export type ZoneDrawMode = 'poly' | 'rect';
export type ContourLineStyle = 'dashed' | 'solid' | 'none';
export type EditorTool = 'select' | 'deform' | 'road' | 'building' | 'zone' | 'water' | 'terrain' | 'pan';
export type TerrainBrushMode = 'raise' | 'lower' | 'flatten' | 'smooth';
export type DeformMode = 'bend' | 'sculpt';
export type BuildingDrawMode = 'rect' | 'poly';
export type WaterKind = 'river' | 'lake';

export interface Point2D {
  x: number;
  y: number;
}

export interface RoadNode {
  id: string;
  x: number;
  y: number;
  corner?: boolean;
}

export interface RoadFeature {
  id: string;
  name: string;
  tier: RoadTier;
  width: number;
  dual: boolean;
  tension: number;
  nodes: RoadNode[];
  osmTag?: string;
  visible: boolean;
}

export interface BuildingFeature {
  id: string;
  name: string;
  points: Point2D[];
  shade: number; // 0 (darker) .. 1 (lighter)
  accent?: boolean; // YANIS V17 landmark slate-blue tint (#3e405b / #a0b3cd)
  osmTag?: string;
  visible: boolean;
}

export interface ZoneFeature {
  id: string;
  name: string;
  kind: ZoneKind;
  points: Point2D[];
  smooth: boolean;
  osmTag?: string;
  visible: boolean;
}

export interface WaterFeature {
  id: string;
  name: string;
  kind: WaterKind;
  points: Point2D[];
  width: number;
  osmTag?: string;
  visible: boolean;
}

export type OsmFeatureCategory =
  | 'road:highway'
  | 'road:arterial'
  | 'road:local'
  | 'road:alley'
  | 'road:rail'
  | 'road:runway'
  | 'building'
  | 'zone:industrial'
  | 'zone:city'
  | 'zone:commercial'
  | 'zone:park'
  | 'zone:airport'
  | 'zone:beach'
  | 'zone:wetland'
  | 'water:lake'
  | 'water:river';

export interface OsmFeatureCategoryMeta {
  key: OsmFeatureCategory;
  label: string;
  shortTag: string;
  group: 'road' | 'building' | 'zone' | 'water';
}

export const OSM_FEATURE_CATEGORIES: OsmFeatureCategoryMeta[] = [
  { key: 'road:highway', label: 'Highway', shortTag: 'HWY', group: 'road' },
  { key: 'road:arterial', label: 'Arterial', shortTag: 'ART', group: 'road' },
  { key: 'road:local', label: 'Local Street', shortTag: 'LOC', group: 'road' },
  { key: 'road:alley', label: 'Dirt / Alley', shortTag: 'DIRT', group: 'road' },
  { key: 'road:rail', label: 'Railroad', shortTag: 'RAIL', group: 'road' },
  { key: 'road:runway', label: 'Runway', shortTag: 'RWY', group: 'road' },
  { key: 'building', label: 'Building / House', shortTag: 'BLD', group: 'building' },
  { key: 'zone:industrial', label: 'Industrial', shortTag: 'IND', group: 'zone' },
  { key: 'zone:city', label: 'City / Urban', shortTag: 'CITY', group: 'zone' },
  { key: 'zone:commercial', label: 'Commercial', shortTag: 'COM', group: 'zone' },
  { key: 'zone:park', label: 'Park / Green', shortTag: 'PRK', group: 'zone' },
  { key: 'zone:airport', label: 'Airport Apron', shortTag: 'AIR', group: 'zone' },
  { key: 'zone:beach', label: 'Beach / Sand', shortTag: 'BCH', group: 'zone' },
  { key: 'zone:wetland', label: 'Wetland / Marsh', shortTag: 'WET', group: 'zone' },
  { key: 'water:lake', label: 'Lake / Water Body', shortTag: 'LAKE', group: 'water' },
  { key: 'water:river', label: 'River / Canal', shortTag: 'RVR', group: 'water' },
];

const OSM_CATEGORY_MAP = new Map<string, OsmFeatureCategoryMeta>(
  OSM_FEATURE_CATEGORIES.map((c) => [c.key, c])
);

export interface HoveredFeatureInfo {
  kind: 'road' | 'building' | 'zone' | 'water' | 'terrain';
  id?: string;
  name: string;
  typeLabel: string;
  shortTag: string;
  categoryKey: OsmFeatureCategory | null;
  osmTag?: string;
  screenX: number;
  screenY: number;
}

export function normalizeOsmTagRule(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;
  if (OSM_CATEGORY_MAP.has(cleaned)) return cleaned;

  const body = cleaned.startsWith('osm:') ? cleaned.slice(4).trim() : cleaned;
  if (!body) return null;

  if (body.includes('=')) {
    const eqIdx = body.indexOf('=');
    const k = body.slice(0, eqIdx).trim();
    const v = body.slice(eqIdx + 1).trim();
    if (!k || !v || /\s/.test(k)) return null;
    return `osm:${k}=${v}`;
  }

  if (/^[a-z0-9:_-]+$/i.test(body)) {
    return `osm:${body}=*`;
  }
  return null;
}

export function formatBlacklistRule(rule: string): string {
  const meta = OSM_CATEGORY_MAP.get(rule);
  if (meta) return meta.label;
  return rule.startsWith('osm:') ? rule.slice(4) : rule;
}

export interface GeoBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface HeightmapData {
  width: number;
  height: number;
  data: Float32Array;
  minElevation: number;
  maxElevation: number;
  sourceLabel: string;
  metersPerWorldUnit: number;
  bounds?: GeoBounds;
}

export interface TerrainStyleSettings {
  seaLevel: number;
  elevationMin: number;
  elevationMax: number;
  darknessShift: number; // 0..1 — strength of elevation shift from flat land to elevated peak
  colorGamma: number; // 0.25..3.0 — shifts transition curve
  colorHueShift: number; // -180..180 deg
  invertElevation: boolean; // swaps landLowColor / landHighColor direction
  contourSteps: number; // 0 (flat) or 2..12 simplified elevation bands
  contourSmoothness: number; // 0..1 — Gaussian blur & simplification for clean broad contours
  contourLineStyle: ContourLineStyle; // 'dashed' | 'solid' | 'none'
  contourDashLength: number; // 6..28 world units
  showContourLines: boolean; // kept synced with contourLineStyle !== 'none'
  contourOpacity: number; // 0..1
  bathymetryHalo: number; // 0..1
  hillshadeStrength: number; // 0..1
  landLowColor: string;
  landHighColor: string;
  waterDeepColor: string;
  waterShallowColor: string;
}

export interface ReferenceImageState {
  dataUrl: string | null;
  width: number;
  height: number;
  opacity: number;
  visible: boolean;
}

export interface LayerVisibility {
  terrain: boolean;
  zones: boolean;
  water: boolean;
  buildings: boolean;
  roads: boolean;
  grid: boolean;
  scaleBar: boolean;
  reference: boolean;
}

export interface MapProject {
  id: string;
  name: string;
  width: number;
  height: number;
  theme: MapTheme;
  terrainStyle: TerrainStyleSettings;
  heightmap: HeightmapData | null;
  zones: ZoneFeature[];
  water: WaterFeature[];
  buildings: BuildingFeature[];
  roads: RoadFeature[];
  referenceImage: ReferenceImageState;
  layers: LayerVisibility;
}

export interface SelectionState {
  kind: 'road' | 'building' | 'zone' | 'water' | null;
  id: string | null;
  nodeIndex: number | null;
}

export interface RoadTierDefaults {
  label: string;
  shortTag: string;
  width: number;
  casingExtra: number;
  dual: boolean;
}

export const ROAD_TIER_DEFAULTS: Record<RoadTier, RoadTierDefaults> = {
  highway: { label: 'Highway', shortTag: 'HWY', width: 15, casingExtra: 4.5, dual: true },
  arterial: { label: 'Arterial', shortTag: 'ART', width: 9.5, casingExtra: 3.2, dual: false },
  local: { label: 'Local Street', shortTag: 'LOC', width: 5.5, casingExtra: 2.2, dual: false },
  alley: { label: 'Dirt / Alley', shortTag: 'DIRT', width: 3.2, casingExtra: 1.2, dual: false },
  rail: { label: 'Railroad', shortTag: 'RAIL', width: 3.4, casingExtra: 2.0, dual: false },
  runway: { label: 'Runway', shortTag: 'RWY', width: 26, casingExtra: 4, dual: false },
};

export interface ZoneKindDefaults {
  label: string;
  shortTag: string;
}

export const ZONE_KIND_DEFAULTS: Record<ZoneKind, ZoneKindDefaults> = {
  industrial: { label: 'Industrial', shortTag: 'IND' },
  city: { label: 'City / Urban', shortTag: 'CITY' },
  commercial: { label: 'Commercial', shortTag: 'COM' },
  park: { label: 'Park / Green', shortTag: 'PRK' },
  airport: { label: 'Airport Apron', shortTag: 'AIR' },
  beach: { label: 'Beach / Sand', shortTag: 'BCH' },
  wetland: { label: 'Wetland / Marsh', shortTag: 'WET' },
};

export interface ThemePalette {
  label: string;
  shortLabel: string;
  background: string;
  waterColor: string;
  waterEdge: string;
  bathymetryRamp: string[]; // deep -> shallow stops extracted from Figma
  buildingBase: string;
  buildingAccent: string;
  buildingStroke: string;
  roadFill: string;
  roadFillSecondary: string;
  roadAlleyFill: string;
  roadRailFill: string;
  roadCasing: string;
  roadMedian: string;
  runwayFill: string;
  runwayMark: string;
  gridLine: string;
  scaleBarText: string;
  scaleBarStroke: string;
  contourLineColor: string;
  sandColor: string;
  zoneColors: Record<ZoneKind, { fill: string; stroke: string }>;
  defaultTerrain: Pick<
    TerrainStyleSettings,
    | 'darknessShift'
    | 'colorGamma'
    | 'colorHueShift'
    | 'invertElevation'
    | 'contourSteps'
    | 'contourSmoothness'
    | 'contourLineStyle'
    | 'contourDashLength'
    | 'showContourLines'
    | 'contourOpacity'
    | 'bathymetryHalo'
    | 'hillshadeStrength'
    | 'landLowColor'
    | 'landHighColor'
    | 'waterDeepColor'
    | 'waterShallowColor'
  >;
}

/** Exact Figma dash/gap ratio from YANIS V17 Hill strokes (51 : 40). */
export const YANIS_DASH_GAP_RATIO = 40 / 51;

export const THEME_PRESETS: Record<MapTheme, ThemePalette> = {
  'tactical-dark': {
    label: 'Dark',
    shortLabel: 'Dark',
    background: '#384950',
    waterColor: '#4d616a',
    waterEdge: '#9eb3bc',
    bathymetryRamp: [
      '#384950',
      '#3e4f56',
      '#465960',
      '#4d616a',
      '#5d6f79',
      '#657982',
      '#72838e',
      '#8194a0',
      '#8c9da7',
      '#96a7b1',
      '#a1b2b9',
      '#a4b5bb',
      '#afbbc1',
      '#bbc6cc',
      '#c3ced4',
    ],
    buildingBase: '#424242',
    buildingAccent: '#3e405b',
    buildingStroke: '#000000',
    roadFill: '#b4b4b4',
    roadFillSecondary: '#b4b4b4',
    roadAlleyFill: '#676767',
    roadRailFill: '#fafafa',
    roadCasing: '#1e1e1e',
    roadMedian: '#1e1e1e',
    runwayFill: '#b4b4b4',
    runwayMark: '#1e1e1e',
    gridLine: 'rgba(205, 222, 232, 0.12)',
    scaleBarText: '#d6dee3',
    scaleBarStroke: '#c2cfd6',
    contourLineColor: '#000000',
    sandColor: '#2a2a28',
    zoneColors: {
      industrial: { fill: '#2e2e2e', stroke: '#3f3f3f' },
      city: { fill: '#242424', stroke: '#323232' },
      commercial: { fill: '#292b30', stroke: '#3c4048' },
      park: { fill: '#242924', stroke: '#323a32' },
      airport: { fill: '#363636', stroke: '#4a4a4a' },
      beach: { fill: '#34332d', stroke: '#4c4a40' },
      wetland: { fill: '#222b29', stroke: '#313f3b' },
    },
    defaultTerrain: {
      darknessShift: 1.0,
      colorGamma: 0.95,
      colorHueShift: 0,
      invertElevation: false, // flat darker (#1e1e1e) -> elevated lighter (#484848)
      contourSteps: 6,
      contourSmoothness: 0.68,
      contourLineStyle: 'dashed',
      contourDashLength: 15,
      showContourLines: true,
      contourOpacity: 0.24,
      bathymetryHalo: 0.9,
      hillshadeStrength: 0.0,
      landLowColor: '#1e1e1e',
      landHighColor: '#484848',
      waterDeepColor: '#384950',
      waterShallowColor: '#c3ced4',
    },
  },
  'atlas-color': {
    label: 'Color',
    shortLabel: 'Color',
    background: '#2c68a4',
    waterColor: '#33a5d7',
    waterEdge: '#38b1e0',
    bathymetryRamp: [
      '#2c68a4',
      '#2d6da8',
      '#2d72ac',
      '#2e77b1',
      '#2e7cb5',
      '#2f81b9',
      '#2f86bd',
      '#308cc2',
      '#3191c6',
      '#3196ca',
      '#329bce',
      '#32a0d2',
      '#33a5d7',
      '#33aadb',
      '#38b1e0',
    ],
    buildingBase: '#b0b0b0',
    buildingAccent: '#a0b3cd',
    buildingStroke: '#797979',
    roadFill: '#727272',
    roadFillSecondary: '#535353',
    roadAlleyFill: '#b18c50',
    roadRailFill: '#fafafa',
    roadCasing: '#d9d9d9',
    roadMedian: '#d9d9d9',
    runwayFill: '#727272',
    runwayMark: '#d9d9d9',
    gridLine: 'rgba(255, 255, 255, 0.16)',
    scaleBarText: '#eef5fb',
    scaleBarStroke: '#e2eef8',
    contourLineColor: '#000000',
    sandColor: '#f3e483',
    zoneColors: {
      industrial: { fill: '#ead691', stroke: '#d5be74' },
      city: { fill: '#d9d9d9', stroke: '#bfbfbf' },
      commercial: { fill: '#c8c8c8', stroke: '#b0b0b0' },
      park: { fill: '#97c074', stroke: '#84ae49' },
      airport: { fill: '#b5b5b5', stroke: '#999999' },
      beach: { fill: '#f3e483', stroke: '#e3d26d' },
      wetland: { fill: '#86ca9e', stroke: '#6db588' },
    },
    defaultTerrain: {
      darknessShift: 1.0,
      colorGamma: 0.95,
      colorHueShift: 0,
      invertElevation: false, // matches YANIS V17 Alt Color (#c1d983 -> #809250)
      contourSteps: 6,
      contourSmoothness: 0.68,
      contourLineStyle: 'dashed',
      contourDashLength: 15,
      showContourLines: true,
      contourOpacity: 0.14,
      bathymetryHalo: 0.9,
      hillshadeStrength: 0.0,
      landLowColor: '#c1d983',
      landHighColor: '#809250',
      waterDeepColor: '#2c68a4',
      waterShallowColor: '#38b1e0',
    },
  },
};

let idCounter = 1;
export function createId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}`;
}

export function applyThemeToStyle(
  current: TerrainStyleSettings,
  theme: MapTheme
): TerrainStyleSettings {
  const preset = THEME_PRESETS[theme].defaultTerrain;
  return {
    ...current,
    ...preset,
  };
}
