import { describe, expect, it } from 'vitest';
import {
  normalizeOsmTagRule,
  WORLD_SIZE,
  THEME_PRESETS,
  type RoadFeature,
} from '../MapSchema';
import {
  bendRoadAtSegment,
  projectPointToRoad,
  roadToCubicBeziers,
  roadToSvgPath,
  sculptRoadsWithBrush,
  simplifyPointsRDP,
} from '../SplineEngine';
import {
  buildVectorTerrain,
  evaluateLandColor,
  extractTerrainContoursSVG,
  sculptHeightmap,
} from '../TerrainRenderer';
import { computeBounds, decodeTerrariumPixel, parseLocationInput } from '../GeoFetcher';
import { parseOsmXml, sortZonesForRendering } from '../OsmImporter';
import { createFlatHeightmap, createStarterTacticalMap, generateProceduralHeightmap } from '../SampleMaps';
import { vectorizeImageData } from '../ImageVectorizer';
import { exportMapToGeoJSON, exportMapToSVG } from '../VectorExporter';

describe('SplineEngine', () => {
  const straightRoad: RoadFeature = {
    id: 'r1',
    name: 'Test Ave',
    tier: 'arterial',
    width: 10,
    dual: false,
    tension: 0.5,
    visible: true,
    nodes: [
      { id: 'n0', x: 100, y: 500, corner: false },
      { id: 'n1', x: 900, y: 500, corner: false },
    ],
  };

  it('produces valid cubic Bezier segments and SVG path', () => {
    const segs = roadToCubicBeziers(straightRoad.nodes, 0.5);
    expect(segs).toHaveLength(1);
    const d = roadToSvgPath(straightRoad.nodes, 0.5);
    expect(d).toMatch(/^M 100\.00 500\.00 C /);
  });

  it('projects a point onto the road and bends mid-segment smoothly', () => {
    const proj = projectPointToRoad(straightRoad, 500, 520);
    expect(proj).not.toBeNull();
    expect(proj!.dist).toBeCloseTo(20, 0);
    expect(proj!.t).toBeCloseTo(0.5, 1);

    const { road: bent, activeNodeIndex } = bendRoadAtSegment(
      straightRoad,
      proj!.segIndex,
      proj!.t,
      500,
      360
    );
    expect(bent.nodes).toHaveLength(3);
    expect(activeNodeIndex).toBe(1);
    expect(bent.nodes[1].y).toBe(360);
    expect(bent.nodes[1].corner).toBe(false);
  });

  it('sculpts a straight 2-point road smoothly by auto-subdividing inside the brush', () => {
    const sculpted = sculptRoadsWithBrush([straightRoad], null, 500, 500, 0, -80, 180);
    expect(sculpted[0].nodes.length).toBeGreaterThan(2);
    const midY = Math.min(...sculpted[0].nodes.map((n) => n.y));
    expect(midY).toBeLessThan(450);
  });

  it('simplifies collinear points with RDP', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 50, y: 0.2 },
      { x: 100, y: 0 },
    ];
    const simplified = simplifyPointsRDP(pts, 2);
    expect(simplified).toHaveLength(2);
  });
});

describe('TerrainRenderer & GeoFetcher', () => {
  it('decodes AWS Terrarium elevation pixels accurately', () => {
    // Sea level = 32768 = 128*256 + 0 + 0
    expect(decodeTerrariumPixel(128, 0, 0)).toBeCloseTo(0, 3);
    // 100m = 32868 = 128*256 + 100
    expect(decodeTerrariumPixel(128, 100, 0)).toBeCloseTo(100, 3);
    // -50m = 32718 = 127*256 + 206
    expect(decodeTerrariumPixel(127, 206, 0)).toBeCloseTo(-50, 3);
  });

  it('renders flat areas darker and elevated areas lighter by default, and inverts cleanly', () => {
    const style = {
      seaLevel: 0,
      elevationMin: 0,
      elevationMax: 240,
      ...THEME_PRESETS['tactical-dark'].defaultTerrain,
    };
    const flat = evaluateLandColor(0.05, style, 'tactical-dark');
    const peak = evaluateLandColor(0.95, style, 'tactical-dark');
    const lumFlat = 0.299 * flat.r + 0.587 * flat.g + 0.114 * flat.b;
    const lumPeak = 0.299 * peak.r + 0.587 * peak.g + 0.114 * peak.b;
    expect(lumPeak).toBeGreaterThan(lumFlat);

    const inverted = evaluateLandColor(0.95, { ...style, invertElevation: true }, 'tactical-dark');
    const lumInv = 0.299 * inverted.r + 0.587 * inverted.g + 0.114 * inverted.b;
    expect(lumInv).toBeLessThan(lumPeak);
  });

  it('builds watertight smooth vector terrain with 7 YANIS V17 bathymetry shelves and interior dashed contour strokes', () => {
    const hm = generateProceduralHeightmap(9081, 'gta-island', 96);
    const style = {
      seaLevel: 0,
      elevationMin: 0,
      elevationMax: 350,
      ...THEME_PRESETS['tactical-dark'].defaultTerrain,
      contourSteps: 6,
      contourSmoothness: 0.68,
    };
    expect(THEME_PRESETS['tactical-dark'].defaultTerrain.landLowColor).toBe('#1e1e1e');
    expect(THEME_PRESETS['tactical-dark'].defaultTerrain.landHighColor).toBe('#484848');
    expect(THEME_PRESETS['atlas-color'].defaultTerrain.landLowColor).toBe('#c1d983');
    expect(THEME_PRESETS['atlas-color'].defaultTerrain.landHighColor).toBe('#809250');
    expect(THEME_PRESETS['atlas-color'].zoneColors.industrial.fill).toBe('#ead691');
    expect(THEME_PRESETS['atlas-color'].zoneColors.city.fill).toBe('#d9d9d9');

    const geom = buildVectorTerrain(hm, style, 'tactical-dark');
    expect(geom.bathymetryBands.length).toBe(7);
    expect(geom.landBase).not.toBeNull();
    expect(geom.elevationBands.length).toBeGreaterThan(0);
    expect(geom.elevationBands[0].fillPathD).toContain('Z');
    expect(geom.elevationBands[0].strokePathD).toContain('M ');

    const bands = extractTerrainContoursSVG(hm, style, 'tactical-dark');
    expect(bands.length).toBeGreaterThan(0);
  });
});

describe('ImageVectorizer', () => {
  it('detects white roads and mid-gray buildings on a dark map image', () => {
    const w = 160;
    const h = 160;
    const data = new Uint8ClampedArray(w * h * 4);
    // Fill dark charcoal background (#1d1f22)
    for (let i = 0; i < w * h; i++) {
      data[i * 4] = 29;
      data[i * 4 + 1] = 31;
      data[i * 4 + 2] = 34;
      data[i * 4 + 3] = 255;
    }
    // Paint horizontal + vertical bright road lines (#d4d8dc)
    for (let x = 20; x < 140; x++) {
      for (let dy = -2; dy <= 2; dy++) {
        const p = ((80 + dy) * w + x) * 4;
        data[p] = 212;
        data[p + 1] = 216;
        data[p + 2] = 220;
      }
    }
    for (let y = 20; y < 140; y++) {
      for (let dx = -2; dx <= 2; dx++) {
        const p = (y * w + (80 + dx)) * 4;
        data[p] = 212;
        data[p + 1] = 216;
        data[p + 2] = 220;
      }
    }
    // Paint a mid-gray building block (#55595e)
    for (let y = 35; y < 65; y++) {
      for (let x = 35; x < 65; x++) {
        const p = (y * w + x) * 4;
        data[p] = 85;
        data[p + 1] = 89;
        data[p + 2] = 94;
      }
    }

    const fakeImageData = { width: w, height: h, data } as unknown as ImageData;
    const res = vectorizeImageData(fakeImageData, {
      mode: 'dark-map',
      roadThreshold: 140,
      buildingThreshold: 55,
      simplifyEpsilon: 4,
      minBuildingArea: 20,
      extractRoads: true,
      extractBuildings: true,
      extractWater: false,
    });

    expect(res.roads.length).toBeGreaterThanOrEqual(2);
    expect(res.buildings.length).toBeGreaterThanOrEqual(1);
    expect(res.roads[0].nodes.every((n) => n.x >= 0 && n.x <= WORLD_SIZE && n.y >= 0 && n.y <= WORLD_SIZE)).toBe(true);
  });
});

describe('VectorExporter', () => {
  it('exports valid layered SVG with vector contours, buildings, and Bezier roads', () => {
    const project = createStarterTacticalMap();
    const svg = exportMapToSVG(project, {
      terrainMode: 'vector-contours',
      includeGrid: true,
      includeScaleBar: true,
    });
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('<g id="terrain">');
    expect(svg).toContain('stroke-dasharray=');
    expect(svg).toContain('stroke-linecap="round"');
    expect(svg).toContain('<g id="zones">');
    expect(svg).toContain('<g id="water">');
    expect(svg).toContain('<g id="buildings">');
    expect(svg).toContain('<g id="roads-fill"');
    expect(svg).toContain('data-tier="rail"');
    expect(svg).toContain('#3e405b');
    expect(svg).toContain('C ');
    expect(svg).toContain('</svg>');
  });

  it('exports valid GeoJSON FeatureCollection', () => {
    const project = createStarterTacticalMap();
    const parsed = JSON.parse(exportMapToGeoJSON(project)) as {
      type: string;
      features: Array<{ type: string; geometry: { type: string } }>;
    };
    expect(parsed.type).toBe('FeatureCollection');
    expect(parsed.features.length).toBeGreaterThan(20);
  });
});

describe('Terrain Sculpting & Google Maps Support', () => {
  it('sculpts flat heightmap up to hills and down below sea level with bathymetry', () => {
    const flat = createFlatHeightmap(18, 96);
    expect(flat.minElevation).toBe(18);
    expect(flat.maxElevation).toBe(18);

    const raised = sculptHeightmap(flat, WORLD_SIZE * 0.5, WORLD_SIZE * 0.5, 320, 1.0, 'raise');
    expect(raised.maxElevation).toBeGreaterThan(40);

    const carved = sculptHeightmap(raised, WORLD_SIZE * 0.25, WORLD_SIZE * 0.25, 300, 1.0, 'lower');
    expect(carved.minElevation).toBeLessThan(0);

    const geom = buildVectorTerrain(
      carved,
      {
        seaLevel: 0,
        elevationMin: 0,
        elevationMax: 120,
        ...THEME_PRESETS['tactical-dark'].defaultTerrain,
      },
      'tactical-dark'
    );
    expect(geom.bathymetryBands.length).toBeGreaterThan(0);
    expect(geom.landBase).not.toBeNull();
  });

  it('parses Google Maps URLs and raw coordinate pairs accurately', () => {
    const gmaps = parseLocationInput('https://www.google.com/maps/@40.6895,-73.9442,16z');
    expect(gmaps).not.toBeNull();
    expect(gmaps!.lat).toBeCloseTo(40.6895, 4);
    expect(gmaps!.lon).toBeCloseTo(-73.9442, 4);
    expect(gmaps!.spanKm).toBeCloseTo(1.8, 1);

    const pair = parseLocationInput('40.7128, -74.0060');
    expect(pair).not.toBeNull();
    expect(pair!.lat).toBeCloseTo(40.7128, 4);
    expect(pair!.lon).toBeCloseTo(-74.006, 4);
  });

  it('vectorizes white Google Maps streets bridged across text labels and detects green parks', () => {
    const w = 220;
    const h = 160;
    const data = new Uint8ClampedArray(w * h * 4);
    // Light gray Google Maps land (#e6e9ec)
    for (let i = 0; i < w * h; i++) {
      data[i * 4] = 230;
      data[i * 4 + 1] = 233;
      data[i * 4 + 2] = 236;
      data[i * 4 + 3] = 255;
    }
    // Bright white horizontal & vertical streets (#ffffff)
    for (let x = 10; x < 210; x++) {
      for (let dy = -2; dy <= 2; dy++) {
        const p = ((75 + dy) * w + x) * 4;
        data[p] = 255;
        data[p + 1] = 255;
        data[p + 2] = 255;
      }
    }
    for (let y = 10; y < 150; y++) {
      for (let dx = -2; dx <= 2; dx++) {
        const p = (y * w + (110 + dx)) * 4;
        data[p] = 255;
        data[p + 1] = 255;
        data[p + 2] = 255;
      }
    }
    // Simulate dark street-name text interrupting the white road (small 2px gap)
    for (let x = 60; x <= 62; x++) {
      for (let dy = -2; dy <= 2; dy++) {
        const p = ((75 + dy) * w + x) * 4;
        data[p] = 75;
        data[p + 1] = 78;
        data[p + 2] = 82;
      }
    }
    // Paint a green park polygon (#bce8be)
    for (let y = 95; y < 135; y++) {
      for (let x = 25; x < 75; x++) {
        const p = (y * w + x) * 4;
        data[p] = 188;
        data[p + 1] = 232;
        data[p + 2] = 190;
      }
    }

    const fakeImageData = { width: w, height: h, data } as unknown as ImageData;
    const res = vectorizeImageData(fakeImageData, {
      mode: 'google-maps',
      roadThreshold: 245,
      buildingThreshold: 234,
      simplifyEpsilon: 4,
      minBuildingArea: 18,
      extractRoads: true,
      extractBuildings: true,
      extractWater: true,
    });

    expect(res.roads.length).toBeGreaterThanOrEqual(2);
    expect(res.zones.length).toBeGreaterThanOrEqual(1);
    expect(res.zones[0].kind).toBe('park');
    expect(res.water.length).toBe(0);
  });

  it('supports widescreen non-square artboards in computeBounds, terrain, and SVG export', () => {
    const b = computeBounds(40.6895, -73.9442, 2.0, 1.5);
    const latSpan = b.north - b.south;
    const lonSpan = (b.east - b.west) * Math.cos((40.6895 * Math.PI) / 180);
    expect(lonSpan / latSpan).toBeCloseTo(1.5, 1);

    const project = { ...createStarterTacticalMap(), width: 3072, height: 2048 };
    const svg = exportMapToSVG(project, {
      terrainMode: 'vector-contours',
      includeGrid: true,
      includeScaleBar: true,
    });
    expect(svg).toContain('viewBox="0 0 3072 2048"');
    expect(svg).toContain('width="3072" height="2048"');
  });

  it('parses OpenStreetMap .osm XML files into roads, rails, landmark buildings, zones, and water', () => {
    const sampleOsm = `<?xml version="1.0" encoding="UTF-8"?>
<osm version="0.6">
  <bounds minlat="40.680" minlon="-73.960" maxlat="40.695" maxlon="-73.935"/>
  <node id="1" lat="40.685" lon="-73.955"/>
  <node id="2" lat="40.685" lon="-73.940"/>
  <node id="3" lat="40.686" lon="-73.955"/>
  <node id="4" lat="40.686" lon="-73.940"/>
  <node id="5" lat="40.688" lon="-73.950"/>
  <node id="6" lat="40.688" lon="-73.948"/>
  <node id="7" lat="40.689" lon="-73.948"/>
  <node id="8" lat="40.689" lon="-73.950"/>
  <node id="9" lat="40.691" lon="-73.952"/>
  <node id="10" lat="40.691" lon="-73.942"/>
  <node id="11" lat="40.693" lon="-73.942"/>
  <node id="12" lat="40.693" lon="-73.952"/>
  <node id="13" lat="40.682" lon="-73.958"/>
  <node id="14" lat="40.682" lon="-73.938"/>
  <way id="100">
    <nd ref="1"/><nd ref="2"/>
    <tag k="highway" v="motorway"/>
    <tag k="name" v="I-278"/>
  </way>
  <way id="101">
    <nd ref="3"/><nd ref="4"/>
    <tag k="railway" v="rail"/>
    <tag k="name" v="LIRR"/>
  </way>
  <way id="102">
    <nd ref="5"/><nd ref="6"/><nd ref="7"/><nd ref="8"/><nd ref="5"/>
    <tag k="building" v="hospital"/>
    <tag k="name" v="General Hospital"/>
  </way>
  <way id="103">
    <nd ref="9"/><nd ref="10"/><nd ref="11"/><nd ref="12"/><nd ref="9"/>
    <tag k="landuse" v="industrial"/>
    <tag k="name" v="Navy Yard"/>
  </way>
  <way id="104">
    <nd ref="13"/><nd ref="14"/>
    <tag k="waterway" v="river"/>
    <tag k="name" v="East River"/>
  </way>
</osm>`;
    const res = parseOsmXml(sampleOsm, 'brooklyn.osm');
    expect(res.name).toBe('brooklyn');
    expect(res.width).toBeGreaterThan(res.height);
    expect(res.roads).toHaveLength(2);
    expect(res.roads.some((r) => r.tier === 'highway' && r.dual)).toBe(true);
    expect(res.roads.some((r) => r.tier === 'rail')).toBe(true);
    expect(res.buildings).toHaveLength(1);
    expect(res.buildings[0].accent).toBe(true);
    expect(res.zones).toHaveLength(1);
    expect(res.zones[0].kind).toBe('industrial');
    expect(res.water).toHaveLength(1);
    expect(res.water[0].kind).toBe('river');
  });

  it('exposes only Dark and Color theme presets (Noir removed)', () => {
    expect(Object.keys(THEME_PRESETS)).toEqual(['tactical-dark', 'atlas-color']);
    expect(THEME_PRESETS['tactical-dark'].shortLabel).toBe('Dark');
    expect(THEME_PRESETS['atlas-color'].shortLabel).toBe('Color');
  });

  it('parses OSM multipolygon beaches, wetlands, beach resorts, aprons, and bbox-clipped open area ways', () => {
    const osm = `<?xml version="1.0" encoding="UTF-8"?>
<osm version="0.6">
  <bounds minlat="25.780" minlon="-80.140" maxlat="25.800" maxlon="-80.120"/>
  <!-- Multipolygon Beach stitched from 2 untagged open outer ways (reversed second way) -->
  <node id="1" lat="25.782" lon="-80.126"/>
  <node id="2" lat="25.782" lon="-80.123"/>
  <node id="3" lat="25.792" lon="-80.123"/>
  <node id="4" lat="25.792" lon="-80.126"/>
  <way id="10"><nd ref="1"/><nd ref="2"/><nd ref="3"/></way>
  <way id="11"><nd ref="1"/><nd ref="4"/><nd ref="3"/></way>
  <relation id="100">
    <member type="way" ref="10" role="outer"/>
    <member type="way" ref="11" role="outer"/>
    <tag k="type" v="multipolygon"/>
    <tag k="natural" v="beach"/>
    <tag k="name" v="South Beach"/>
  </relation>
  <!-- Open/bbox-clipped natural=sand beach way (refs[0] !== refs[last]) -->
  <node id="20" lat="25.793" lon="-80.125"/>
  <node id="21" lat="25.793" lon="-80.122"/>
  <node id="22" lat="25.799" lon="-80.122"/>
  <node id="23" lat="25.799" lon="-80.125"/>
  <way id="200">
    <nd ref="20"/><nd ref="21"/><nd ref="22"/><nd ref="23"/>
    <tag k="natural" v="sand"/>
    <tag k="name" v="North Sand"/>
  </way>
  <!-- Multipolygon Wetland -->
  <node id="30" lat="25.782" lon="-80.138"/>
  <node id="31" lat="25.782" lon="-80.134"/>
  <node id="32" lat="25.786" lon="-80.134"/>
  <node id="33" lat="25.786" lon="-80.138"/>
  <way id="300"><nd ref="30"/><nd ref="31"/><nd ref="32"/><nd ref="33"/><nd ref="30"/></way>
  <relation id="301">
    <member type="way" ref="300" role="outer"/>
    <tag k="type" v="multipolygon"/>
    <tag k="natural" v="wetland"/>
    <tag k="name" v="Mangrove Marsh"/>
  </relation>
  <!-- Beach resort -->
  <node id="40" lat="25.788" lon="-80.128"/>
  <node id="41" lat="25.788" lon="-80.126"/>
  <node id="42" lat="25.790" lon="-80.126"/>
  <node id="43" lat="25.790" lon="-80.128"/>
  <way id="400">
    <nd ref="40"/><nd ref="41"/><nd ref="42"/><nd ref="43"/><nd ref="40"/>
    <tag k="leisure" v="beach_resort"/>
    <tag k="name" v="Ocean Resort"/>
  </way>
  <!-- Airport apron -->
  <node id="50" lat="25.794" lon="-80.138"/>
  <node id="51" lat="25.794" lon="-80.135"/>
  <node id="52" lat="25.797" lon="-80.135"/>
  <node id="53" lat="25.797" lon="-80.138"/>
  <way id="500">
    <nd ref="50"/><nd ref="51"/><nd ref="52"/><nd ref="53"/><nd ref="50"/>
    <tag k="aeroway" v="apron"/>
    <tag k="name" v="Heli Apron"/>
  </way>
</osm>`;
    const res = parseOsmXml(osm, 'miami-beach.osm');
    const byName = (n: string) => res.zones.find((z) => z.name === n);
    expect(byName('South Beach')?.kind).toBe('beach');
    expect(byName('South Beach')?.points.length).toBe(4);
    expect(byName('North Sand')?.kind).toBe('beach');
    expect(byName('Mangrove Marsh')?.kind).toBe('wetland');
    expect(byName('Ocean Resort')?.kind).toBe('beach');
    expect(byName('Heli Apron')?.kind).toBe('airport');
    expect(THEME_PRESETS['tactical-dark'].zoneColors.beach).toEqual({ fill: '#34332d', stroke: '#4c4a40' });
  });

  it('sorts zones so beaches and parks render on top of broad city zones', () => {
    const sorted = sortZonesForRendering([
      {
        id: 'beach_1',
        name: 'Beach',
        kind: 'beach',
        smooth: false,
        visible: true,
        points: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }],
      },
      {
        id: 'park_1',
        name: 'Park',
        kind: 'park',
        smooth: false,
        visible: true,
        points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }],
      },
      {
        id: 'city_1',
        name: 'City',
        kind: 'city',
        smooth: false,
        visible: true,
        points: [{ x: 0, y: 0 }, { x: 500, y: 0 }, { x: 500, y: 500 }],
      },
      {
        id: 'beach_big',
        name: 'Big Beach',
        kind: 'beach',
        smooth: false,
        visible: true,
        points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }],
      },
    ]);
    expect(sorted.map((z) => z.id)).toEqual(['city_1', 'park_1', 'beach_big', 'beach_1']);
  });

  it('stores osmTag on imported features and filters blacklisted categories or tags', () => {
    const osm = `<?xml version="1.0" encoding="UTF-8"?>
<osm version="0.6">
  <bounds minlat="25.780" minlon="-80.140" maxlat="25.800" maxlon="-80.120"/>
  <node id="1" lat="25.782" lon="-80.126"/>
  <node id="2" lat="25.782" lon="-80.123"/>
  <node id="3" lat="25.792" lon="-80.123"/>
  <node id="4" lat="25.792" lon="-80.126"/>
  <node id="10" lat="25.784" lon="-80.136"/>
  <node id="11" lat="25.784" lon="-80.132"/>
  <node id="12" lat="25.788" lon="-80.132"/>
  <node id="13" lat="25.788" lon="-80.136"/>
  <node id="20" lat="25.794" lon="-80.138"/>
  <node id="21" lat="25.794" lon="-80.128"/>
  <node id="22" lat="25.796" lon="-80.138"/>
  <node id="23" lat="25.796" lon="-80.128"/>
  <way id="100"><nd ref="1"/><nd ref="2"/><nd ref="3"/></way>
  <way id="101"><nd ref="1"/><nd ref="4"/><nd ref="3"/></way>
  <relation id="102">
    <member type="way" ref="100" role="outer"/>
    <member type="way" ref="101" role="outer"/>
    <tag k="type" v="multipolygon"/>
    <tag k="natural" v="beach"/>
    <tag k="name" v="South Beach"/>
  </relation>
  <way id="200">
    <nd ref="10"/><nd ref="11"/><nd ref="12"/><nd ref="13"/><nd ref="10"/>
    <tag k="natural" v="sand"/>
    <tag k="name" v="Sand Patch"/>
  </way>
  <way id="300">
    <nd ref="20"/><nd ref="21"/>
    <tag k="highway" v="motorway"/>
    <tag k="name" v="I-195"/>
  </way>
  <way id="301">
    <nd ref="22"/><nd ref="23"/>
    <tag k="railway" v="rail"/>
    <tag k="name" v="Brightline"/>
  </way>
  <way id="302">
    <nd ref="10"/><nd ref="11"/><nd ref="12"/>
    <tag k="building" v="yes"/>
    <tag k="name" v="House A"/>
  </way>
</osm>`;

    // Unfiltered: osmTag populated on every feature type
    const full = parseOsmXml(osm, 'test.osm');
    expect(full.skippedByBlacklist).toBe(0);
    expect(full.zones.find((z) => z.name === 'South Beach')?.osmTag).toBe('natural=beach');
    expect(full.zones.find((z) => z.name === 'Sand Patch')?.osmTag).toBe('natural=sand');
    expect(full.roads.find((r) => r.name === 'I-195')?.osmTag).toBe('highway=motorway');
    expect(full.roads.find((r) => r.name === 'Brightline')?.osmTag).toBe('railway=rail');
    expect(full.buildings.find((b) => b.name === 'House A')?.osmTag).toBe('building=yes');

    // Category blacklist: exclude both multipolygon and standalone beach zones
    const noBeaches = parseOsmXml(osm, 'test.osm', { blacklist: ['zone:beach'] });
    expect(noBeaches.zones).toHaveLength(0);
    expect(noBeaches.skippedByBlacklist).toBeGreaterThanOrEqual(2);
    expect(noBeaches.roads).toHaveLength(2);

    // Exact OSM tag blacklist: exclude natural=sand and highway=motorway, keep natural=beach & railway=rail
    const tagFiltered = parseOsmXml(osm, 'test.osm', {
      blacklist: ['osm:natural=sand', 'osm:highway=motorway'],
    });
    expect(tagFiltered.zones.map((z) => z.name)).toEqual(['South Beach']);
    expect(tagFiltered.roads.map((r) => r.name)).toEqual(['Brightline']);
    expect(tagFiltered.skippedByBlacklist).toBe(2);

    // Normalization helper
    expect(normalizeOsmTagRule('Natural=Beach')).toBe('osm:natural=beach');
    expect(normalizeOsmTagRule('landuse')).toBe('osm:landuse=*');
    expect(normalizeOsmTagRule('zone:beach')).toBe('zone:beach');
  });
});
