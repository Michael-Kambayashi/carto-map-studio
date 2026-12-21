import {
  createId,
  ROAD_TIER_DEFAULTS,
  type BuildingFeature,
  type GeoBounds,
  type OsmFeatureCategory,
  type Point2D,
  type RoadFeature,
  type RoadTier,
  type WaterFeature,
  type ZoneFeature,
  type ZoneKind,
} from './MapSchema';
import { projectLatLonToWorld } from './GeoFetcher';
import { simplifyPointsRDP } from './SplineEngine';

export interface OsmImportResult {
  name: string;
  width: number;
  height: number;
  bounds: GeoBounds;
  metersPerWorldUnit: number;
  roads: RoadFeature[];
  buildings: BuildingFeature[];
  zones: ZoneFeature[];
  water: WaterFeature[];
  skippedByBlacklist: number;
}

function unescapeXml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function getAttr(attrText: string, name: string): string | null {
  const re = new RegExp(`\\b${name}=["']([^"']*)["']`);
  const m = attrText.match(re);
  return m ? unescapeXml(m[1]) : null;
}

const BEACH_NATURAL = new Set(['beach', 'sand', 'shingle', 'shoal', 'dune']);
const WETLAND_NATURAL = new Set(['wetland', 'marsh', 'mud', 'swamp', 'mangrove', 'reedbed', 'saltmarsh']);
const AIRPORT_AEROWAY = new Set(['apron', 'aerodrome', 'taxiway', 'helipad', 'terminal']);
const INDUSTRIAL_LANDUSE = new Set([
  'industrial',
  'construction',
  'quarry',
  'port',
  'harbour',
  'harbor',
  'railway',
  'depot',
  'landfill',
  'brownfield',
  'garages',
  'military',
]);
const INDUSTRIAL_MAN_MADE = new Set(['works', 'pier', 'breakwater', 'wastewater_plant']);
const COMMERCIAL_LANDUSE = new Set(['commercial', 'retail']);
const PARK_LEISURE = new Set([
  'park',
  'garden',
  'pitch',
  'golf_course',
  'nature_reserve',
  'playground',
  'recreation_ground',
  'dog_park',
  'track',
  'stadium',
  'common',
]);
const PARK_LANDUSE = new Set([
  'forest',
  'grass',
  'meadow',
  'recreation_ground',
  'village_green',
  'orchard',
  'vineyard',
  'farmland',
  'cemetery',
  'greenfield',
  'allotments',
]);
const PARK_NATURAL = new Set(['wood', 'grassland', 'scrub', 'heath', 'fell', 'moor']);
const PARK_BOUNDARY = new Set(['national_park', 'protected_area']);
const CITY_LANDUSE = new Set(['residential', 'urban', 'institutional', 'education', 'religious']);
const CITY_AMENITY = new Set(['parking', 'university', 'college', 'school', 'hospital']);

const WATER_NATURAL = new Set(['water', 'bay', 'strait', 'lagoon', 'pond']);
const WATER_AREA_WATERWAY = new Set(['riverbank', 'dock', 'boatyard']);
const WATER_LANDUSE = new Set(['reservoir', 'basin', 'salt_pond']);
const WATER_LEISURE = new Set(['swimming_pool', 'marina']);
const WATER_LINE_WATERWAY = new Set(['river', 'canal', 'stream', 'drain', 'ditch']);

export function classifyOsmRoadTag(highway: string): RoadTier | null {
  if (highway === 'motorway' || highway === 'trunk' || highway === 'motorway_link') return 'highway';
  if (
    highway === 'primary' ||
    highway === 'secondary' ||
    highway === 'trunk_link' ||
    highway === 'primary_link' ||
    highway === 'secondary_link'
  ) {
    return 'arterial';
  }
  if (
    highway === 'tertiary' ||
    highway === 'tertiary_link' ||
    highway === 'residential' ||
    highway === 'unclassified' ||
    highway === 'living_street' ||
    highway === 'road' ||
    highway === 'busway'
  ) {
    return 'local';
  }
  if (
    highway === 'service' ||
    highway === 'footway' ||
    highway === 'path' ||
    highway === 'track' ||
    highway === 'cycleway' ||
    highway === 'pedestrian' ||
    highway === 'bridleway' ||
    highway === 'steps' ||
    highway === 'corridor'
  ) {
    return 'alley';
  }
  return null;
}

export function classifyOsmZoneWithTag(
  tags: Record<string, string>
): { kind: ZoneKind; osmTag: string } | null {
  const lu = tags.landuse;
  const le = tags.leisure;
  const nat = tags.natural;
  const aero = tags.aeroway;
  const mm = tags.man_made;

  if (nat && BEACH_NATURAL.has(nat)) return { kind: 'beach', osmTag: `natural=${nat}` };
  if (le === 'beach_resort') return { kind: 'beach', osmTag: 'leisure=beach_resort' };
  if (tags.tourism === 'beach_resort') return { kind: 'beach', osmTag: 'tourism=beach_resort' };
  if (tags.surface === 'sand' && Boolean(le || nat)) return { kind: 'beach', osmTag: 'surface=sand' };

  if (nat && WETLAND_NATURAL.has(nat)) return { kind: 'wetland', osmTag: `natural=${nat}` };
  if (tags.wetland) return { kind: 'wetland', osmTag: `wetland=${tags.wetland}` };

  if (aero && AIRPORT_AEROWAY.has(aero)) return { kind: 'airport', osmTag: `aeroway=${aero}` };

  if (lu && INDUSTRIAL_LANDUSE.has(lu)) return { kind: 'industrial', osmTag: `landuse=${lu}` };
  if (tags.industrial) return { kind: 'industrial', osmTag: `industrial=${tags.industrial}` };
  if (mm && INDUSTRIAL_MAN_MADE.has(mm)) return { kind: 'industrial', osmTag: `man_made=${mm}` };

  if (lu && COMMERCIAL_LANDUSE.has(lu)) return { kind: 'commercial', osmTag: `landuse=${lu}` };
  if (tags.shop === 'mall') return { kind: 'commercial', osmTag: 'shop=mall' };

  if (le && PARK_LEISURE.has(le)) return { kind: 'park', osmTag: `leisure=${le}` };
  if (lu && PARK_LANDUSE.has(lu)) return { kind: 'park', osmTag: `landuse=${lu}` };
  if (nat && PARK_NATURAL.has(nat)) return { kind: 'park', osmTag: `natural=${nat}` };
  if (tags.boundary && PARK_BOUNDARY.has(tags.boundary)) {
    return { kind: 'park', osmTag: `boundary=${tags.boundary}` };
  }

  if (lu && CITY_LANDUSE.has(lu)) return { kind: 'city', osmTag: `landuse=${lu}` };
  if (tags.amenity && CITY_AMENITY.has(tags.amenity)) return { kind: 'city', osmTag: `amenity=${tags.amenity}` };
  return null;
}

export function classifyOsmZoneTags(tags: Record<string, string>): ZoneKind | null {
  return classifyOsmZoneWithTag(tags)?.kind ?? null;
}

export function classifyOsmWaterWithTag(
  tags: Record<string, string>
): { kind: 'lake' | 'river'; osmTag: string } | null {
  const nat = tags.natural;
  const ww = tags.waterway;
  const lu = tags.landuse;
  const le = tags.leisure;

  if (nat && WATER_NATURAL.has(nat)) return { kind: 'lake', osmTag: `natural=${nat}` };
  if (tags.water) return { kind: 'lake', osmTag: `water=${tags.water}` };
  if (ww && WATER_AREA_WATERWAY.has(ww)) return { kind: 'lake', osmTag: `waterway=${ww}` };
  if (lu && WATER_LANDUSE.has(lu)) return { kind: 'lake', osmTag: `landuse=${lu}` };
  if (le && WATER_LEISURE.has(le)) return { kind: 'lake', osmTag: `leisure=${le}` };

  if (ww && WATER_LINE_WATERWAY.has(ww)) return { kind: 'river', osmTag: `waterway=${ww}` };
  return null;
}

export function classifyOsmWaterTags(tags: Record<string, string>): 'lake' | 'river' | null {
  return classifyOsmWaterWithTag(tags)?.kind ?? null;
}

export function isOsmFeatureBlacklisted(
  categoryKey: OsmFeatureCategory,
  tags: Record<string, string>,
  blacklist?: ReadonlySet<string>
): boolean {
  if (!blacklist || blacklist.size === 0) return false;
  if (blacklist.has(categoryKey)) return true;
  for (const [rawK, rawV] of Object.entries(tags)) {
    const k = rawK.toLowerCase();
    const v = rawV.toLowerCase();
    if (blacklist.has(`osm:${k}=${v}`) || blacklist.has(`osm:${k}=*`)) return true;
  }
  return false;
}

const LANDMARK_AMENITIES = new Set([
  'hospital',
  'university',
  'school',
  'townhall',
  'theatre',
  'museum',
  'library',
  'courthouse',
  'college',
]);
const LANDMARK_BUILDINGS = new Set([
  'civic',
  'public',
  'cathedral',
  'church',
  'station',
  'train_station',
  'terminal',
  'university',
  'hospital',
  'commercial',
  'hotel',
]);

export function isLandmarkBuilding(tags: Record<string, string>): boolean {
  if (tags.amenity && LANDMARK_AMENITIES.has(tags.amenity)) return true;
  if (tags.tourism === 'hotel' || tags.tourism === 'museum' || tags.tourism === 'attraction') return true;
  if (tags.building && LANDMARK_BUILDINGS.has(tags.building)) return true;
  return false;
}

function ptsClose(a: Point2D, b: Point2D, eps: number): boolean {
  return Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps;
}

/**
 * Stitches open coordinate segments (from OSM multipolygon outer ways) into
 * closed polygon rings, reversing segments as needed.
 */
export function stitchCoordinateRings(segments: Array<Point2D[]>, eps = 1e-4): Array<Point2D[]> {
  const remaining = segments.filter((s) => s.length >= 2).map((s) => s.slice());
  const rings: Array<Point2D[]> = [];

  while (remaining.length > 0) {
    const chain = remaining.shift()!;
    let extended = true;

    while (extended) {
      extended = false;
      const head = chain[0];
      const tail = chain[chain.length - 1];
      if (chain.length >= 4 && ptsClose(head, tail, eps)) break;

      for (let i = 0; i < remaining.length; i++) {
        const seg = remaining[i];
        const segStart = seg[0];
        const segEnd = seg[seg.length - 1];

        if (ptsClose(tail, segStart, eps)) {
          chain.push(...seg.slice(1));
          remaining.splice(i, 1);
          extended = true;
          break;
        }
        if (ptsClose(tail, segEnd, eps)) {
          chain.push(...seg.slice(0, -1).reverse());
          remaining.splice(i, 1);
          extended = true;
          break;
        }
        if (ptsClose(head, segEnd, eps)) {
          chain.unshift(...seg.slice(0, -1));
          remaining.splice(i, 1);
          extended = true;
          break;
        }
        if (ptsClose(head, segStart, eps)) {
          chain.unshift(...seg.slice(1).reverse());
          remaining.splice(i, 1);
          extended = true;
          break;
        }
      }
    }

    if (chain.length >= 4 && ptsClose(chain[0], chain[chain.length - 1], eps)) {
      chain.pop();
    }
    if (chain.length >= 3) {
      rings.push(chain);
    }
  }

  return rings;
}

/**
 * Stitches open OSM way node-ID reference arrays into closed rings using exact
 * node-ID matching, reversing segments as needed.
 */
export function stitchRefRings(refSegments: string[][]): string[][] {
  const remaining = refSegments.filter((s) => s.length >= 2).map((s) => s.slice());
  const rings: string[][] = [];

  while (remaining.length > 0) {
    const chain = remaining.shift()!;
    let extended = true;

    while (extended) {
      extended = false;
      const head = chain[0];
      const tail = chain[chain.length - 1];
      if (chain.length >= 4 && head === tail) break;

      for (let i = 0; i < remaining.length; i++) {
        const seg = remaining[i];
        const segStart = seg[0];
        const segEnd = seg[seg.length - 1];

        if (tail === segStart) {
          chain.push(...seg.slice(1));
          remaining.splice(i, 1);
          extended = true;
          break;
        }
        if (tail === segEnd) {
          chain.push(...seg.slice(0, -1).reverse());
          remaining.splice(i, 1);
          extended = true;
          break;
        }
        if (head === segEnd) {
          chain.unshift(...seg.slice(0, -1));
          remaining.splice(i, 1);
          extended = true;
          break;
        }
        if (head === segStart) {
          chain.unshift(...seg.slice(1).reverse());
          remaining.splice(i, 1);
          extended = true;
          break;
        }
      }
    }

    if (chain.length >= 4 && chain[0] === chain[chain.length - 1]) {
      chain.pop();
    }
    if (chain.length >= 3) {
      rings.push(chain);
    }
  }

  return rings;
}

const ZONE_LAYER_ORDER: Record<ZoneKind, number> = {
  city: 0,
  industrial: 1,
  commercial: 2,
  airport: 3,
  park: 4,
  wetland: 5,
  beach: 6,
};

function polygonAreaAbs(pts: Point2D[]): number {
  let sum = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    sum += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  }
  return Math.abs(sum) * 0.5;
}

/**
 * Sorts zones in painter's order so broad background zones (city/industrial/commercial)
 * render underneath detailed features (park/wetland/beach), and within the same tier
 * larger polygons render underneath smaller ones so beaches are never buried.
 */
export function sortZonesForRendering(zones: ZoneFeature[]): ZoneFeature[] {
  return zones
    .map((z) => ({ z, rank: ZONE_LAYER_ORDER[z.kind] ?? 0, area: z.points.length >= 3 ? polygonAreaAbs(z.points) : 0 }))
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      return b.area - a.area;
    })
    .map((item) => item.z);
}

interface ParsedWay {
  id: string;
  refs: string[];
  tags: Record<string, string>;
}

/**
 * Fast, dependency-free OpenStreetMap `.osm` XML parser that works in both
 * browsers and Node/Vitest. Extracts bounds, roads, railroads, runways, buildings
 * (with landmark accents), zones (industrial/city/commercial/park/beach/wetland/airport),
 * multipolygon relations, bbox-clipped open area ways, and water bodies into
 * Carto Studio's editable vector layers.
 */
export function parseOsmXml(
  xmlText: string,
  fileName = 'Imported OSM',
  options?: { blacklist?: string[] }
): OsmImportResult {
  const blacklistSet = new Set(
    (options?.blacklist ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean)
  );
  let skippedByBlacklist = 0;
  const nodes = new Map<string, { lat: number; lon: number }>();

  let bounds: GeoBounds | null = null;
  const boundsMatch = xmlText.match(/<bounds\s+([^>]*?)\/?>/i);
  if (boundsMatch) {
    const minlat = parseFloat(getAttr(boundsMatch[1], 'minlat') ?? '');
    const minlon = parseFloat(getAttr(boundsMatch[1], 'minlon') ?? '');
    const maxlat = parseFloat(getAttr(boundsMatch[1], 'maxlat') ?? '');
    const maxlon = parseFloat(getAttr(boundsMatch[1], 'maxlon') ?? '');
    if ([minlat, minlon, maxlat, maxlon].every(Number.isFinite)) {
      bounds = { south: minlat, west: minlon, north: maxlat, east: maxlon };
    }
  }

  let autoSouth = Infinity;
  let autoNorth = -Infinity;
  let autoWest = Infinity;
  let autoEast = -Infinity;

  // Pass 1: Nodes
  const nodeRe = /<node\s+([^>]*?)(?:\/>|>)/gi;
  let m: RegExpExecArray | null;
  while ((m = nodeRe.exec(xmlText)) !== null) {
    const attrs = m[1];
    const id = getAttr(attrs, 'id');
    const latStr = getAttr(attrs, 'lat');
    const lonStr = getAttr(attrs, 'lon');
    if (!id || !latStr || !lonStr) continue;
    const lat = parseFloat(latStr);
    const lon = parseFloat(lonStr);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    nodes.set(id, { lat, lon });
    if (!bounds) {
      if (lat < autoSouth) autoSouth = lat;
      if (lat > autoNorth) autoNorth = lat;
      if (lon < autoWest) autoWest = lon;
      if (lon > autoEast) autoEast = lon;
    }
  }

  if (!bounds) {
    if (!Number.isFinite(autoSouth) || autoNorth <= autoSouth || autoEast <= autoWest) {
      throw new Error('OSM file contains no valid nodes or bounds.');
    }
    bounds = { south: autoSouth, north: autoNorth, west: autoWest, east: autoEast };
  }

  const latSpan = Math.max(1e-5, bounds.north - bounds.south);
  const midLat = (bounds.north + bounds.south) * 0.5;
  const cosLat = Math.max(0.2, Math.cos((midLat * Math.PI) / 180));
  const lonSpanMeters = Math.max(10, (bounds.east - bounds.west) * 111320 * cosLat);
  const latSpanMeters = Math.max(10, latSpan * 111320);
  const aspect = Math.max(0.5, Math.min(2.4, lonSpanMeters / latSpanMeters));

  const height = 2048;
  const width = Math.max(1024, Math.min(4096, Math.round(height * aspect)));
  const metersPerWorldUnit = lonSpanMeters / width;

  const roads: RoadFeature[] = [];
  const buildings: BuildingFeature[] = [];
  const zones: ZoneFeature[] = [];
  const water: WaterFeature[] = [];

  const MAX_ROADS = 4000;
  const MAX_BUILDINGS = 4500;
  const MAX_ZONES = 800;
  const MAX_WATER = 350;

  const wayRe = /<way\s+([^>]*?)>([\s\S]*?)<\/way>/gi;
  const ndRe = /<nd\s+[^>]*?ref=["']([^"']+)["'][^>]*?\/?>/gi;
  const tagRe = /<tag\s+([^>]*?)\/?>/gi;

  const parseTags = (body: string): Record<string, string> => {
    const tags: Record<string, string> = {};
    tagRe.lastIndex = 0;
    let tm: RegExpExecArray | null;
    while ((tm = tagRe.exec(body)) !== null) {
      const k = getAttr(tm[1], 'k');
      const v = getAttr(tm[1], 'v');
      if (k && v !== null) tags[k] = v;
    }
    return tags;
  };

  // Pass 2: Store ALL ways (including untagged ways referenced by multipolygon relations)
  const waysById = new Map<string, ParsedWay>();
  const allWays: ParsedWay[] = [];
  while ((m = wayRe.exec(xmlText)) !== null) {
    const wayId = getAttr(m[1], 'id') ?? createId('w');
    const body = m[2];
    const tags = parseTags(body);

    const refs: string[] = [];
    ndRe.lastIndex = 0;
    let nm: RegExpExecArray | null;
    while ((nm = ndRe.exec(body)) !== null) {
      refs.push(nm[1]);
    }
    if (refs.length < 2) continue;

    const parsed: ParsedWay = { id: wayId, refs, tags };
    waysById.set(wayId, parsed);
    allWays.push(parsed);
  }

  const projectRefs = (refs: string[]): Point2D[] => {
    const pts: Point2D[] = [];
    for (const ref of refs) {
      const coord = nodes.get(ref);
      if (coord) {
        pts.push(projectLatLonToWorld(coord.lat, coord.lon, bounds!, width, height));
      }
    }
    return pts;
  };

  // Pass 3: Multipolygon / boundary relations
  const emittedRelationWayIds = new Set<string>();
  const relRe = /<relation\s+([^>]*?)>([\s\S]*?)<\/relation>/gi;
  const memberRe = /<member\s+([^>]*?)\/?>/gi;

  while ((m = relRe.exec(xmlText)) !== null) {
    const body = m[2];
    const tags = parseTags(body);
    if (Object.keys(tags).length === 0) continue;

    const relType = tags.type;
    const zoneMatch = classifyOsmZoneWithTag(tags);
    const waterMatch = classifyOsmWaterWithTag(tags);
    const isBuilding = Boolean(tags.building);

    if (relType && relType !== 'multipolygon' && relType !== 'boundary') continue;
    if (!zoneMatch && waterMatch?.kind !== 'lake' && !isBuilding) continue;

    const outerRefSegments: string[][] = [];
    const outerWayIds: string[] = [];
    memberRe.lastIndex = 0;
    let mm: RegExpExecArray | null;
    while ((mm = memberRe.exec(body)) !== null) {
      const mType = getAttr(mm[1], 'type');
      const mRef = getAttr(mm[1], 'ref');
      const mRole = getAttr(mm[1], 'role') ?? '';
      if (mType !== 'way' || !mRef) continue;
      if (mRole !== 'outer' && mRole !== '') continue;
      const w = waysById.get(mRef);
      if (!w) continue;
      outerRefSegments.push(w.refs);
      outerWayIds.push(w.id);
    }

    if (outerRefSegments.length === 0) continue;

    const relCategory: OsmFeatureCategory = isBuilding
      ? 'building'
      : waterMatch?.kind === 'lake'
        ? 'water:lake'
        : `zone:${zoneMatch!.kind}`;

    if (isOsmFeatureBlacklisted(relCategory, tags, blacklistSet)) {
      skippedByBlacklist += 1;
      for (const wid of outerWayIds) emittedRelationWayIds.add(wid);
      continue;
    }

    const rings = stitchRefRings(outerRefSegments);
    if (rings.length === 0) continue;

    let emitted = false;
    for (const ringRefs of rings) {
      const rawPts = projectRefs(ringRefs);
      if (rawPts.length < 3) continue;

      if (isBuilding && buildings.length < MAX_BUILDINGS) {
        const simplified = simplifyPointsRDP(rawPts, 1.4);
        if (simplified.length >= 3) {
          buildings.push({
            id: createId('osm_b'),
            name: tags.name || `Building ${buildings.length + 1}`,
            points: simplified,
            shade: 0.48 + (buildings.length % 5) * 0.06,
            accent: isLandmarkBuilding(tags),
            osmTag: `building=${tags.building}`,
            visible: true,
          });
          emitted = true;
        }
      } else if (waterMatch?.kind === 'lake' && water.length < MAX_WATER) {
        const simplified = simplifyPointsRDP(rawPts, 3.0);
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
          emitted = true;
        }
      } else if (zoneMatch && zones.length < MAX_ZONES) {
        const simplified = simplifyPointsRDP(rawPts, 2.8);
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
          emitted = true;
        }
      }
    }

    if (emitted) {
      for (const wid of outerWayIds) emittedRelationWayIds.add(wid);
    }
  }

  // Pass 4: Standalone tagged ways (including open/bbox-clipped area ways)
  for (const w of allWays) {
    const { tags, refs } = w;
    if (Object.keys(tags).length === 0) continue;

    const isLinearTransport =
      Boolean(tags.highway) ||
      Boolean(tags.railway) ||
      tags.aeroway === 'runway';

    if (emittedRelationWayIds.has(w.id) && !isLinearTransport) continue;

    const rawPts = projectRefs(refs);
    if (rawPts.length < 2) continue;
    const isClosed = refs.length >= 4 && refs[0] === refs[refs.length - 1];
    const areaPts = isClosed ? rawPts.slice(0, -1) : rawPts;

    // 1. Railways
    if (
      tags.railway &&
      (tags.railway === 'rail' || tags.railway === 'light_rail' || tags.railway === 'subway' || tags.railway === 'tram') &&
      roads.length < MAX_ROADS
    ) {
      if (isOsmFeatureBlacklisted('road:rail', tags, blacklistSet)) {
        skippedByBlacklist += 1;
        continue;
      }
      const simplified = simplifyPointsRDP(rawPts, 2.2);
      if (simplified.length >= 2) {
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
          nodes: simplified.map((p, idx) => ({ id: createId(`rn_${idx}`), x: p.x, y: p.y, corner: true })),
        });
      }
      continue;
    }

    // 2. Airport Runways
    if (tags.aeroway === 'runway' && roads.length < MAX_ROADS) {
      if (isOsmFeatureBlacklisted('road:runway', tags, blacklistSet)) {
        skippedByBlacklist += 1;
        continue;
      }
      const simplified = simplifyPointsRDP(rawPts, 2.0);
      if (simplified.length >= 2) {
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
          nodes: simplified.map((p, idx) => ({ id: createId(`rn_${idx}`), x: p.x, y: p.y, corner: true })),
        });
      }
      continue;
    }

    // 3. Highways / Streets
    if (tags.highway && roads.length < MAX_ROADS) {
      const tier = classifyOsmRoadTag(tags.highway);
      if (tier) {
        if (isOsmFeatureBlacklisted(`road:${tier}`, tags, blacklistSet)) {
          skippedByBlacklist += 1;
          continue;
        }
        const simplified = simplifyPointsRDP(rawPts, 2.2);
        if (simplified.length >= 2) {
          const defs = ROAD_TIER_DEFAULTS[tier];
          roads.push({
            id: createId('osm_r'),
            name: tags.name || `${defs.label} ${roads.length + 1}`,
            tier,
            width: tier === 'alley' ? defs.width * 0.85 : defs.width * 0.72,
            dual: tags.highway === 'motorway',
            tension: tier === 'highway' ? 0.45 : 0.25,
            osmTag: `highway=${tags.highway}`,
            visible: true,
            nodes: simplified.map((p, idx) => ({
              id: createId(`rn_${idx}`),
              x: p.x,
              y: p.y,
              corner: tier !== 'highway',
            })),
          });
        }
      }
      continue;
    }

    // 4. Buildings (accept >= 3 pts for bbox-clipped footprints)
    if (tags.building && areaPts.length >= 3 && buildings.length < MAX_BUILDINGS) {
      if (isOsmFeatureBlacklisted('building', tags, blacklistSet)) {
        skippedByBlacklist += 1;
        continue;
      }
      const simplified = simplifyPointsRDP(areaPts, 1.4);
      if (simplified.length >= 3) {
        buildings.push({
          id: createId('osm_b'),
          name: tags.name || `Building ${buildings.length + 1}`,
          points: simplified,
          shade: 0.48 + (buildings.length % 5) * 0.06,
          accent: isLandmarkBuilding(tags),
          osmTag: `building=${tags.building}`,
          visible: true,
        });
      }
      continue;
    }

    // 5. Water (lakes/bays/docks/marinas + rivers/canals/streams)
    const waterMatch = classifyOsmWaterWithTag(tags);
    if (waterMatch?.kind === 'lake' && areaPts.length >= 3 && water.length < MAX_WATER) {
      if (isOsmFeatureBlacklisted('water:lake', tags, blacklistSet)) {
        skippedByBlacklist += 1;
        continue;
      }
      const simplified = simplifyPointsRDP(areaPts, 3.0);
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
      continue;
    }
    if (waterMatch?.kind === 'river' && water.length < MAX_WATER) {
      if (isOsmFeatureBlacklisted('water:river', tags, blacklistSet)) {
        skippedByBlacklist += 1;
        continue;
      }
      const simplified = simplifyPointsRDP(rawPts, 3.0);
      if (simplified.length >= 2) {
        water.push({
          id: createId('osm_wr'),
          name: tags.name || `River ${water.length + 1}`,
          kind: 'river',
          points: simplified,
          width: tags.waterway === 'river' ? 36 : tags.waterway === 'canal' ? 22 : 12,
          osmTag: waterMatch.osmTag,
          visible: true,
        });
      }
      continue;
    }

    // 6. Zones (Industrial / City / Commercial / Park / Beach / Wetland / Airport — allow open bbox-clipped polygons)
    const zoneMatch = classifyOsmZoneWithTag(tags);
    if (zoneMatch && areaPts.length >= 3 && zones.length < MAX_ZONES) {
      if (isOsmFeatureBlacklisted(`zone:${zoneMatch.kind}`, tags, blacklistSet)) {
        skippedByBlacklist += 1;
        continue;
      }
      const simplified = simplifyPointsRDP(areaPts, 2.8);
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

  const cleanName = fileName.replace(/\.(osm|xml)$/i, '') || 'Imported OSM';
  return {
    name: cleanName,
    width,
    height,
    bounds,
    metersPerWorldUnit,
    roads,
    buildings,
    zones: sortZonesForRendering(zones),
    water,
    skippedByBlacklist,
  };
}
