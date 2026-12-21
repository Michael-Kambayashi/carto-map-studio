import {
  WORLD_SIZE,
  createId,
  ROAD_TIER_DEFAULTS,
  type BuildingFeature,
  type GeoBounds,
  type HeightmapData,
  type OsmFeatureCategory,
  type Point2D,
  type RoadFeature,
  type WaterFeature,
  type ZoneFeature,
} from './MapSchema';
import {
  classifyOsmRoadTag,
  classifyOsmWaterWithTag,
  classifyOsmZoneWithTag,
  isLandmarkBuilding,
  isOsmFeatureBlacklisted,
  sortZonesForRendering,
  stitchCoordinateRings,
} from './OsmImporter';
import { simplifyPointsRDP } from './SplineEngine';

export interface PlaceSearchResult {
  displayName: string;
  lat: number;
  lon: number;
}

export interface WorldPreset {
  id: string;
  label: string;
  subtitle: string;
  lat: number;
  lon: number;
  spanKm: number;
  kind: 'blank' | 'starter' | 'island' | 'real';
}

export const WORLD_PRESETS: WorldPreset[] = [
  {
    id: 'blank',
    label: 'Blank Flat Terrain',
    subtitle: 'Start flat & sculpt your own hills/water',
    lat: 0,
    lon: 0,
    spanKm: 4,
    kind: 'blank',
  },
  {
    id: 'starter',
    label: 'Westridge Sector',
    subtitle: 'Starter dark tactical city',
    lat: 0,
    lon: 0,
    spanKm: 4,
    kind: 'starter',
  },
  {
    id: 'island',
    label: 'San Verde Island',
    subtitle: 'Procedural GTA-style island',
    lat: 0,
    lon: 0,
    spanKm: 10,
    kind: 'island',
  },
  {
    id: 'nyc',
    label: 'New York · Lower Manhattan',
    subtitle: '40.7128° N, 74.0060° W · 6 km',
    lat: 40.7128,
    lon: -74.006,
    spanKm: 6,
    kind: 'real',
  },
  {
    id: 'sf',
    label: 'San Francisco',
    subtitle: '37.7749° N, 122.4194° W · 10 km',
    lat: 37.7749,
    lon: -122.4194,
    spanKm: 10,
    kind: 'real',
  },
  {
    id: 'fuji',
    label: 'Mount Fuji',
    subtitle: '35.3606° N, 138.7274° E · 24 km',
    lat: 35.3606,
    lon: 138.7274,
    spanKm: 24,
    kind: 'real',
  },
  {
    id: 'tokyo',
    label: 'Tokyo Bay',
    subtitle: '35.6762° N, 139.7671° E · 8 km',
    lat: 35.6762,
    lon: 139.7671,
    spanKm: 8,
    kind: 'real',
  },
  {
    id: 'miami',
    label: 'Miami Beach',
    subtitle: '25.7907° N, 80.1300° W · 10 km',
    lat: 25.7907,
    lon: -80.13,
    spanKm: 10,
    kind: 'real',
  },
];

export function decodeTerrariumPixel(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

function lonToWorldX(lon: number, zoom: number): number {
  const n = Math.pow(2, zoom);
  return ((lon + 180) / 360) * n;
}

function latToWorldY(lat: number, zoom: number): number {
  const latRad = (lat * Math.PI) / 180;
  const n = Math.pow(2, zoom);
  return ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
}

function worldXToLon(x: number, zoom: number): number {
  const n = Math.pow(2, zoom);
  return (x / n) * 360 - 180;
}

function worldYToLat(y: number, zoom: number): number {
  const n = Math.pow(2, zoom);
  const a = Math.PI - (2 * Math.PI * y) / n;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(a) - Math.exp(-a)));
}

export function computeBounds(lat: number, lon: number, spanKm: number, aspectRatio = 1): GeoBounds {
  const halfLatKm = Math.max(0.5, spanKm / 2);
  const halfLonKm = Math.max(0.5, halfLatKm * Math.max(0.4, Math.min(2.6, aspectRatio)));
  const dLat = halfLatKm / 111.32;
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const dLon = halfLonKm / (111.32 * cosLat);
  return {
    north: Math.min(85, lat + dLat),
    south: Math.max(-85, lat - dLat),
    east: Math.min(180, lon + dLon),
    west: Math.max(-180, lon - dLon),
  };
}

export function projectLatLonToWorld(
  lat: number,
  lon: number,
  bounds: GeoBounds,
  mapWidth = WORLD_SIZE,
  mapHeight = WORLD_SIZE
): { x: number; y: number } {
  const z = 14;
  const xMin = lonToWorldX(bounds.west, z);
  const xMax = lonToWorldX(bounds.east, z);
  const yMin = latToWorldY(bounds.north, z);
  const yMax = latToWorldY(bounds.south, z);
  const x = ((lonToWorldX(lon, z) - xMin) / Math.max(1e-9, xMax - xMin)) * mapWidth;
  const y = ((latToWorldY(lat, z) - yMin) / Math.max(1e-9, yMax - yMin)) * mapHeight;
  return { x, y };
}

export function unprojectWorldToLatLon(
  wx: number,
  wy: number,
  bounds: GeoBounds,
  mapWidth = WORLD_SIZE,
  mapHeight = WORLD_SIZE
): { lat: number; lon: number } {
  const z = 14;
  const xMin = lonToWorldX(bounds.west, z);
  const xMax = lonToWorldX(bounds.east, z);
  const yMin = latToWorldY(bounds.north, z);
  const yMax = latToWorldY(bounds.south, z);
  return {
    lon: worldXToLon(xMin + (wx / Math.max(1, mapWidth)) * (xMax - xMin), z),
    lat: worldYToLat(yMin + (wy / Math.max(1, mapHeight)) * (yMax - yMin), z),
  };
}

export function parseLocationInput(
  input: string
): { lat: number; lon: number; spanKm?: number; label: string } | null {
  const text = input.trim();
  if (!text) return null;

  // Google Maps URL: .../@40.6895,-73.9442,16z ...
  const gmaps = text.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?)z)?/i);
  if (gmaps) {
    const lat = parseFloat(gmaps[1]);
    const lon = parseFloat(gmaps[2]);
    const zoom = gmaps[3] ? parseFloat(gmaps[3]) : NaN;
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 85 && Math.abs(lon) <= 180) {
      let spanKm: number | undefined;
      if (Number.isFinite(zoom)) {
        // Rough ground width matching Google Maps viewport zoom level
        spanKm = Math.max(1, Math.min(40, Number((1.8 * Math.pow(2, 16 - zoom)).toFixed(1))));
      }
      const placeMatch = text.match(/\/maps\/place\/([^/@]+)/i);
      const label = placeMatch
        ? decodeURIComponent(placeMatch[1].replace(/\+/g, ' '))
        : `Google Maps (${lat.toFixed(3)}, ${lon.toFixed(3)})`;
      return { lat, lon, spanKm, label };
    }
  }

  // Raw "lat, lon" coordinates
  const pair = text.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (pair) {
    const lat = parseFloat(pair[1]);
    const lon = parseFloat(pair[2]);
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 85 && Math.abs(lon) <= 180) {
      return { lat, lon, label: `Coords (${lat.toFixed(3)}, ${lon.toFixed(3)})` };
    }
  }

  return null;
}

export async function searchPlaces(query: string): Promise<PlaceSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=${encodeURIComponent(trimmed)}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`Location search failed (${res.status})`);
  const json = (await res.json()) as Array<{ display_name: string; lat: string; lon: string }>;
  return json.map((item) => ({
    displayName: item.display_name,
    lat: parseFloat(item.lat),
    lon: parseFloat(item.lon),
  }));
}

function loadCorsImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load elevation tile: ${url}`));
    img.src = url;
  });
}

function pickTerrariumZoom(spanKm: number): number {
  if (spanKm <= 4) return 13;
  if (spanKm <= 10) return 12;
  if (spanKm <= 22) return 11;
  return 10;
}

export async function fetchTerrariumHeightmap(
  lat: number,
  lon: number,
  spanKm: number,
  label: string,
  onProgress?: (msg: string) => void,
  aspectRatio = 1,
  mapWidth = WORLD_SIZE
): Promise<HeightmapData> {
  const bounds = computeBounds(lat, lon, spanKm, aspectRatio);
  const zoom = pickTerrariumZoom(spanKm);
  const maxTile = Math.pow(2, zoom) - 1;

  const fxMin = lonToWorldX(bounds.west, zoom);
  const fxMax = lonToWorldX(bounds.east, zoom);
  const fyMin = latToWorldY(bounds.north, zoom);
  const fyMax = latToWorldY(bounds.south, zoom);

  const txMin = Math.max(0, Math.floor(fxMin));
  const txMax = Math.min(maxTile, Math.floor(fxMax));
  const tyMin = Math.max(0, Math.floor(fyMin));
  const tyMax = Math.min(maxTile, Math.floor(fyMax));

  const cols = txMax - txMin + 1;
  const rows = tyMax - tyMin + 1;
  const tileSize = 256;

  onProgress?.(`Fetching ${cols * rows} elevation tiles (z${zoom})...`);

  const stitched = document.createElement('canvas');
  stitched.width = cols * tileSize;
  stitched.height = rows * tileSize;
  const sCtx = stitched.getContext('2d');
  if (!sCtx) throw new Error('Canvas 2D context unavailable');

  const jobs: Array<Promise<void>> = [];
  for (let ty = tyMin; ty <= tyMax; ty++) {
    for (let tx = txMin; tx <= txMax; tx++) {
      const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${tx}/${ty}.png`;
      jobs.push(
        loadCorsImage(url).then((img) => {
          sCtx.drawImage(img, (tx - txMin) * tileSize, (ty - tyMin) * tileSize);
        })
      );
    }
  }
  await Promise.all(jobs);

  const cropX = (fxMin - txMin) * tileSize;
  const cropY = (fyMin - tyMin) * tileSize;
  const cropW = Math.max(1, (fxMax - fxMin) * tileSize);
  const cropH = Math.max(1, (fyMax - fyMin) * tileSize);

  const outSize = 256;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = outSize;
  outCanvas.height = outSize;
  const oCtx = outCanvas.getContext('2d');
  if (!oCtx) throw new Error('Canvas 2D context unavailable');
  oCtx.drawImage(stitched, cropX, cropY, cropW, cropH, 0, 0, outSize, outSize);

  const rgba = oCtx.getImageData(0, 0, outSize, outSize).data;
  const data = new Float32Array(outSize * outSize);
  let minElevation = Infinity;
  let maxElevation = -Infinity;

  for (let i = 0; i < data.length; i++) {
    const p = i * 4;
    const elev = decodeTerrariumPixel(rgba[p], rgba[p + 1], rgba[p + 2]);
    // Clamp extreme ocean trench anomalies for cleaner urban visual ranges
    const safeElev = Number.isFinite(elev) ? Math.max(-150, Math.min(8900, elev)) : 0;
    data[i] = safeElev;
    if (safeElev < minElevation) minElevation = safeElev;
    if (safeElev > maxElevation) maxElevation = safeElev;
  }

  return {
    width: outSize,
    height: outSize,
    data,
    minElevation,
    maxElevation,
    sourceLabel: `${label} (AWS Terrarium z${zoom})`,
    metersPerWorldUnit: (spanKm * 1000 * Math.max(0.4, Math.min(2.6, aspectRatio))) / Math.max(1, mapWidth),
    bounds,
  };
}

interface OverpassElement {
  type: 'way' | 'node' | 'relation';
  id: number;
  tags?: Record<string, string>;
  geometry?: Array<{ lat: number; lon: number }>;
  members?: Array<{
    type: 'way' | 'node' | 'relation';
    ref: number;
    role: string;
    geometry?: Array<{ lat: number; lon: number }>;
  }>;
}

export async function fetchOsmCityVectors(
  bounds: GeoBounds,
  onProgress?: (msg: string) => void,
  mapWidth = WORLD_SIZE,
  mapHeight = WORLD_SIZE,
  options?: { blacklist?: string[] }
): Promise<{
  roads: RoadFeature[];
  buildings: BuildingFeature[];
  water: WaterFeature[];
  zones: ZoneFeature[];
  skippedByBlacklist: number;
  warning?: string;
}> {
  const blacklistSet = new Set(
    (options?.blacklist ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean)
  );
  let skippedByBlacklist = 0;
  const bbox = `${bounds.south.toFixed(5)},${bounds.west.toFixed(5)},${bounds.north.toFixed(5)},${bounds.east.toFixed(5)}`;
  const dLatKm = (bounds.north - bounds.south) * 111.32;
  const hwFilter =
    dLatKm <= 3.5
      ? 'motorway|trunk|primary|secondary|tertiary|residential|unclassified|service|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link'
      : 'motorway|trunk|primary|secondary|tertiary|residential|motorway_link|trunk_link|primary_link|secondary_link';
  const query = `[out:json][timeout:25];
(
  way["highway"~"^(${hwFilter})$"](${bbox});
  way["railway"~"^(rail|light_rail|subway|tram)$"](${bbox});
  way["aeroway"="runway"](${bbox});
)->.roads;
.roads out geom ${dLatKm <= 3.5 ? 2000 : 1400};
(
  way["aeroway"~"^(apron|aerodrome|taxiway|helipad|terminal)$"](${bbox});
  way["natural"~"^(water|beach|sand|shingle|shoal|dune|wetland|marsh|wood|bay)$"](${bbox});
  relation["natural"~"^(water|beach|sand|shingle|shoal|dune|wetland|marsh|wood|bay)$"](${bbox});
  way["leisure"~"^(park|garden|pitch|golf_course|beach_resort|nature_reserve|marina)$"](${bbox});
  relation["leisure"~"^(park|garden|pitch|golf_course|beach_resort|nature_reserve|marina)$"](${bbox});
  way["landuse"~"^(industrial|commercial|retail|forest|grass|recreation_ground|reservoir|basin)$"](${bbox});
  relation["landuse"~"^(industrial|commercial|retail|forest|grass|recreation_ground|reservoir|basin)$"](${bbox});
  way["waterway"~"^(river|canal|riverbank|dock)$"](${bbox});
  relation["waterway"~"^(river|canal|riverbank|dock)$"](${bbox});
)->.areas;
.areas out geom 800;
way["building"](${bbox});
out geom ${dLatKm <= 3.5 ? 2200 : 900};`;

  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];

  let json: { elements?: OverpassElement[] } | null = null;
  let lastError = '';

  for (const endpoint of endpoints) {
    try {
      onProgress?.('Importing OpenStreetMap roads, beaches, zones & buildings...');
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        continue;
      }
      json = (await res.json()) as { elements?: OverpassElement[] };
      break;
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Network error';
    }
  }

  if (!json?.elements) {
    return {
      roads: [],
      buildings: [],
      water: [],
      zones: [],
      skippedByBlacklist: 0,
      warning: `Heightmap loaded, but OSM vector import timed out (${lastError || 'unavailable'}).`,
    };
  }

  const roads: RoadFeature[] = [];
  const buildings: BuildingFeature[] = [];
  const water: WaterFeature[] = [];
  const zones: ZoneFeature[] = [];
  const MAX_BUILDINGS = dLatKm <= 3.5 ? 2200 : 900;
  const MAX_ROADS = dLatKm <= 3.5 ? 2000 : 1400;
  const MAX_ZONES = 600;
  const MAX_WATER = 260;

  for (const el of json.elements) {
    const tags = el.tags ?? {};

    if (el.type === 'relation' && el.members && el.members.length > 0) {
      const zoneMatch = classifyOsmZoneWithTag(tags);
      const waterMatch = classifyOsmWaterWithTag(tags);
      const isBuilding = Boolean(tags.building);
      if (!zoneMatch && waterMatch?.kind !== 'lake' && !isBuilding) continue;

      const relCategory: OsmFeatureCategory = isBuilding
        ? 'building'
        : waterMatch?.kind === 'lake'
          ? 'water:lake'
          : `zone:${zoneMatch!.kind}`;

      if (isOsmFeatureBlacklisted(relCategory, tags, blacklistSet)) {
        skippedByBlacklist += 1;
        continue;
      }

      const outerSegments: Array<Point2D[]> = [];
      for (const member of el.members) {
        if (member.type !== 'way' || !member.geometry || member.geometry.length < 2) continue;
        if (member.role !== 'outer' && member.role !== '') continue;
        outerSegments.push(member.geometry.map((g) => ({ x: g.lon, y: g.lat })));
      }
      const rings = stitchCoordinateRings(outerSegments, 1e-4);
      for (const ring of rings) {
        const worldPts = ring.map((g) => projectLatLonToWorld(g.y, g.x, bounds, mapWidth, mapHeight));
        if (worldPts.length < 3) continue;
        if (isBuilding && buildings.length < MAX_BUILDINGS) {
          const simplified = simplifyPointsRDP(worldPts, 1.8);
          if (simplified.length >= 3) {
            buildings.push({
              id: createId('osm_b'),
              name: tags.name || `Building ${buildings.length + 1}`,
              points: simplified,
              shade: 0.44 + ((el.id * 17) % 32) / 100,
              accent: isLandmarkBuilding(tags),
              osmTag: `building=${tags.building}`,
              visible: true,
            });
          }
        } else if (waterMatch?.kind === 'lake' && water.length < MAX_WATER) {
          const simplified = simplifyPointsRDP(worldPts, 3.2);
          if (simplified.length >= 3) {
            water.push({
              id: createId('osm_w'),
              name: tags.name || `Water ${water.length + 1}`,
              kind: 'lake',
              points: simplified,
              width: 24,
              osmTag: waterMatch.osmTag,
              visible: true,
            });
          }
        } else if (zoneMatch && zones.length < MAX_ZONES) {
          const simplified = simplifyPointsRDP(worldPts, 2.8);
          if (simplified.length >= 3) {
            const zk = zoneMatch.kind;
            zones.push({
              id: createId('osm_z'),
              name: tags.name || `${zk.charAt(0).toUpperCase() + zk.slice(1)} ${zones.length + 1}`,
              kind: zk,
              points: simplified,
              smooth: false,
              osmTag: zoneMatch.osmTag,
              visible: true,
            });
          }
        }
      }
      continue;
    }

    if (el.type !== 'way' || !el.geometry || el.geometry.length < 2) continue;
    const pts = el.geometry.map((g) => projectLatLonToWorld(g.lat, g.lon, bounds, mapWidth, mapHeight));
    const first = el.geometry[0];
    const last = el.geometry[el.geometry.length - 1];
    const isClosed =
      el.geometry.length >= 4 &&
      Math.abs(first.lat - last.lat) <= 1e-6 &&
      Math.abs(first.lon - last.lon) <= 1e-6;
    const areaPts = isClosed ? pts.slice(0, -1) : pts;

    if (
      tags.railway &&
      (tags.railway === 'rail' || tags.railway === 'light_rail' || tags.railway === 'subway' || tags.railway === 'tram') &&
      roads.length < MAX_ROADS
    ) {
      if (isOsmFeatureBlacklisted('road:rail', tags, blacklistSet)) {
        skippedByBlacklist += 1;
        continue;
      }
      const simplified = simplifyPointsRDP(pts, 2.8);
      if (simplified.length < 2) continue;
      const defs = ROAD_TIER_DEFAULTS.rail;
      roads.push({
        id: createId('osm_rail'),
        name: tags.name || `Rail ${roads.length + 1}`,
        tier: 'rail',
        width: defs.width,
        dual: false,
        tension: 0.4,
        osmTag: `railway=${tags.railway}`,
        visible: true,
        nodes: simplified.map((p, idx) => ({ id: createId(`on_${idx}`), x: p.x, y: p.y, corner: true })),
      });
    } else if (tags.aeroway === 'runway' && roads.length < MAX_ROADS) {
      if (isOsmFeatureBlacklisted('road:runway', tags, blacklistSet)) {
        skippedByBlacklist += 1;
        continue;
      }
      const simplified = simplifyPointsRDP(pts, 2.0);
      if (simplified.length < 2) continue;
      const defs = ROAD_TIER_DEFAULTS.runway;
      roads.push({
        id: createId('osm_rwy'),
        name: tags.ref ? `Runway ${tags.ref}` : tags.name || 'Runway',
        tier: 'runway',
        width: defs.width,
        dual: false,
        tension: 0.1,
        osmTag: 'aeroway=runway',
        visible: true,
        nodes: simplified.map((p, idx) => ({ id: createId(`on_${idx}`), x: p.x, y: p.y, corner: true })),
      });
    } else if (tags.highway && roads.length < MAX_ROADS) {
      const tier = classifyOsmRoadTag(tags.highway);
      if (!tier) continue;
      if (isOsmFeatureBlacklisted(`road:${tier}`, tags, blacklistSet)) {
        skippedByBlacklist += 1;
        continue;
      }
      const simplified = simplifyPointsRDP(pts, 3.2);
      if (simplified.length < 2) continue;
      const defs = ROAD_TIER_DEFAULTS[tier];
      roads.push({
        id: createId('osm_r'),
        name: tags.name || `${defs.label} ${roads.length + 1}`,
        tier,
        width: defs.width * 0.72,
        dual: tags.highway === 'motorway',
        tension: tier === 'highway' ? 0.5 : 0.3,
        osmTag: `highway=${tags.highway}`,
        visible: true,
        nodes: simplified.map((p, idx) => ({
          id: createId(`on_${idx}`),
          x: p.x,
          y: p.y,
          corner: tier !== 'highway',
        })),
      });
    } else if (tags.building && buildings.length < MAX_BUILDINGS && areaPts.length >= 3) {
      if (isOsmFeatureBlacklisted('building', tags, blacklistSet)) {
        skippedByBlacklist += 1;
        continue;
      }
      const simplified = simplifyPointsRDP(areaPts, 1.8);
      if (simplified.length < 3) continue;
      buildings.push({
        id: createId('osm_b'),
        name: tags.name || `Building ${buildings.length + 1}`,
        points: simplified,
        shade: 0.44 + ((el.id * 17) % 32) / 100,
        accent: isLandmarkBuilding(tags),
        osmTag: `building=${tags.building}`,
        visible: true,
      });
    } else {
      const waterMatch = classifyOsmWaterWithTag(tags);
      if (waterMatch?.kind === 'lake' && water.length < MAX_WATER && areaPts.length >= 3) {
        if (isOsmFeatureBlacklisted('water:lake', tags, blacklistSet)) {
          skippedByBlacklist += 1;
          continue;
        }
        const simplified = simplifyPointsRDP(areaPts, 3.5);
        if (simplified.length < 3) continue;
        water.push({
          id: createId('osm_w'),
          name: tags.name || 'Water Body',
          kind: 'lake',
          points: simplified,
          width: 24,
          osmTag: waterMatch.osmTag,
          visible: true,
        });
      } else if (waterMatch?.kind === 'river' && water.length < MAX_WATER) {
        if (isOsmFeatureBlacklisted('water:river', tags, blacklistSet)) {
          skippedByBlacklist += 1;
          continue;
        }
        const simplified = simplifyPointsRDP(pts, 3.5);
        if (simplified.length < 2) continue;
        water.push({
          id: createId('osm_wr'),
          name: tags.name || 'River',
          kind: 'river',
          points: simplified,
          width: tags.waterway === 'river' ? 36 : 22,
          osmTag: waterMatch.osmTag,
          visible: true,
        });
      } else {
        const zoneMatch = classifyOsmZoneWithTag(tags);
        if (zoneMatch && zones.length < MAX_ZONES && areaPts.length >= 3) {
          if (isOsmFeatureBlacklisted(`zone:${zoneMatch.kind}`, tags, blacklistSet)) {
            skippedByBlacklist += 1;
            continue;
          }
          const simplified = simplifyPointsRDP(areaPts, 2.8);
          if (simplified.length < 3) continue;
          const zk = zoneMatch.kind;
          zones.push({
            id: createId('osm_z'),
            name: tags.name || `${zk.charAt(0).toUpperCase() + zk.slice(1)} ${zones.length + 1}`,
            kind: zk,
            points: simplified,
            smooth: false,
            osmTag: zoneMatch.osmTag,
            visible: true,
          });
        }
      }
    }
  }

  return { roads, buildings, water, zones: sortZonesForRendering(zones), skippedByBlacklist };
}

export function loadCustomHeightmapFile(file: File, maxMeters = 600): Promise<HeightmapData> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read heightmap file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid heightmap image'));
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const rgba = ctx.getImageData(0, 0, size, size).data;
        const data = new Float32Array(size * size);
        let minElevation = Infinity;
        let maxElevation = -Infinity;
        for (let i = 0; i < data.length; i++) {
          const p = i * 4;
          const lum = (0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]) / 255;
          const elev = lum * maxMeters;
          data[i] = elev;
          if (elev < minElevation) minElevation = elev;
          if (elev > maxElevation) maxElevation = elev;
        }
        resolve({
          width: size,
          height: size,
          data,
          minElevation,
          maxElevation,
          sourceLabel: file.name,
          metersPerWorldUnit: 2.0,
        });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
