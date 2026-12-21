import {
  WORLD_SIZE,
  THEME_PRESETS,
  type BuildingFeature,
  type HeightmapData,
  type MapProject,
  type RoadFeature,
  type RoadNode,
  type WaterFeature,
  type ZoneFeature,
} from './MapSchema';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeNoise2D(seed: number): (x: number, y: number) => number {
  const rng = mulberry32(seed);
  const perm = new Uint8Array(512);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];

  const grads = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [0.707, 0.707], [-0.707, 0.707], [0.707, -0.707], [-0.707, -0.707],
  ];

  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const gradDot = (hash: number, x: number, y: number) => {
    const g = grads[hash & 7];
    return g[0] * x + g[1] * y;
  };

  return (x: number, y: number) => {
    const xi = Math.floor(x) & 255;
    const yi = Math.floor(y) & 255;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const u = fade(xf);
    const v = fade(yf);
    const aa = perm[perm[xi] + yi];
    const ab = perm[perm[xi] + yi + 1];
    const ba = perm[perm[xi + 1] + yi];
    const bb = perm[perm[xi + 1] + yi + 1];
    const x1 = lerp(gradDot(aa, xf, yf), gradDot(ba, xf - 1, yf), u);
    const x2 = lerp(gradDot(ab, xf, yf - 1), gradDot(bb, xf - 1, yf - 1), u);
    return lerp(x1, x2, v);
  };
}

function fbm(noise: (x: number, y: number) => number, x: number, y: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amp * noise(x * freq, y * freq);
    norm += amp;
    freq *= 2.02;
    amp *= 0.5;
  }
  return value / norm;
}

/**
 * Shared smooth centerline for the Westridge starter river so the terrain channel
 * and vector river spline align seamlessly with zero jagged steps.
 */
function riverCenterlineY(nx: number): number {
  return (
    0.55 +
    Math.sin(nx * Math.PI * 2.3 - 0.35) * 0.072 +
    Math.sin(nx * Math.PI * 4.8 + 0.6) * 0.022 +
    0.042 * Math.exp(-Math.pow((nx - 0.53) / 0.14, 2))
  );
}

export function createFlatHeightmap(
  baseElevation = 18,
  size = 128,
  label = 'Custom Flat Terrain'
): HeightmapData {
  const data = new Float32Array(size * size);
  data.fill(baseElevation);
  return {
    width: size,
    height: size,
    data,
    minElevation: baseElevation,
    maxElevation: baseElevation,
    sourceLabel: label,
    metersPerWorldUnit: 2.0,
  };
}

export function createBlankFlatMap(theme: MapProject['theme'] = 'tactical-dark'): MapProject {
  return {
    id: `proj_blank_${Date.now()}`,
    name: 'Untitled Sector',
    width: 2880,
    height: 1920,
    theme,
    terrainStyle: {
      seaLevel: 0,
      elevationMin: 0,
      elevationMax: 225,
      ...THEME_PRESETS[theme].defaultTerrain,
    },
    heightmap: createFlatHeightmap(18, 128, 'Custom Flat Terrain'),
    zones: [],
    water: [],
    buildings: [],
    roads: [],
    referenceImage: {
      dataUrl: null,
      width: 0,
      height: 0,
      opacity: 0.45,
      visible: true,
    },
    layers: {
      terrain: true,
      zones: true,
      water: true,
      buildings: true,
      roads: true,
      grid: true,
      scaleBar: true,
      reference: true,
    },
  };
}

export function generateProceduralHeightmap(
  seed: number,
  mode: 'river-valley' | 'gta-island',
  size = 256
): HeightmapData {
  const noise = makeNoise2D(seed);
  const data = new Float32Array(size * size);
  let minElevation = Infinity;
  let maxElevation = -Infinity;

  for (let py = 0; py < size; py++) {
    const ny = py / (size - 1);
    for (let px = 0; px < size; px++) {
      const nx = px / (size - 1);
      let elev = 0;

      if (mode === 'river-valley') {
        // Broad, clean, smooth hills surrounding a flat dark urban river plain
        const softNoise = fbm(noise, nx * 2.4 + 1.1, ny * 2.4 + 0.6, 3) * 28;
        const northWestHill = Math.max(0, 1 - Math.hypot((nx - 0.16) * 2.3, (ny - 0.24) * 2.4));
        const northEastHill = Math.max(0, 1 - Math.hypot((nx - 0.84) * 2.2, (ny - 0.27) * 2.2));
        const southWestMesa = Math.max(0, 1 - Math.hypot((nx - 0.22) * 2.6, (ny - 0.82) * 2.9));
        const southEastHill = Math.max(0, 1 - Math.hypot((nx - 0.82) * 2.4, (ny - 0.78) * 2.6));
        const smooth = (v: number) => v * v * (3 - 2 * v);

        elev =
          24 +
          softNoise +
          smooth(northWestHill) * 195 +
          smooth(northEastHill) * 175 +
          smooth(southWestMesa) * 150 +
          smooth(southEastHill) * 165;

        // Smooth river channel cut matching the exact centerline spline
        const riverY = riverCenterlineY(nx);
        const dRiver = Math.abs(ny - riverY);
        const channelHalf = 0.028 + 0.008 * Math.sin(nx * 8.5);
        const bankWidth = channelHalf * 2.9;
        if (dRiver < bankWidth) {
          const t = dRiver / bankWidth;
          const carve = 0.5 * (1 + Math.cos(t * Math.PI)); // C1 smooth cosine bank
          elev = elev * (1 - carve) - 38 * carve;
        }
      } else {
        // Dramatic GTA-style multi-peak island surrounded by ocean shelf
        const dx = (nx - 0.5) * 2.15;
        const dy = (ny - 0.48) * 1.92;
        const warpX = dx + fbm(noise, nx * 2.6 + 5.2, ny * 2.6 + 1.1, 3) * 0.34;
        const warpY = dy + fbm(noise, nx * 2.6 + 2.4, ny * 2.6 + 7.3, 3) * 0.32;
        const radial = Math.hypot(warpX * 1.18, warpY * 0.92);
        const coast = Math.max(0, 1 - radial * radial);
        const detail = fbm(noise, nx * 3.8 + 3.0, ny * 3.8 + 9.0, 4) * 0.5 + 0.5;
        const peakNorth = Math.max(0, 1 - Math.hypot((nx - 0.46) * 3.2, (ny - 0.25) * 3.0)) * 370;
        const peakWest = Math.max(0, 1 - Math.hypot((nx - 0.33) * 3.6, (ny - 0.42) * 3.3)) * 240;
        const plainCity = Math.max(0, 1 - Math.hypot((nx - 0.61) * 4.2, (ny - 0.56) * 3.8)) * 55;
        const islet = Math.max(0, 1 - Math.hypot((nx - 0.26) * 8.2, (ny - 0.87) * 8.0)) * 120;
        const lake = Math.max(0, 1 - Math.hypot((nx - 0.61) * 9.8, (ny - 0.32) * 9.2)) * 210;

        elev = (coast * 235 - 115) + detail * 120 * coast + peakNorth + peakWest - plainCity - lake;
        if (islet > 0) {
          elev = Math.max(elev, islet - 55);
        }
        const harbor = Math.max(0, 1 - Math.hypot((nx - 0.78) * 6.8, (ny - 0.49) * 5.8)) * 155;
        elev -= harbor;
      }

      data[py * size + px] = elev;
      if (elev < minElevation) minElevation = elev;
      if (elev > maxElevation) maxElevation = elev;
    }
  }

  return {
    width: size,
    height: size,
    data,
    minElevation,
    maxElevation,
    sourceLabel: mode === 'gta-island' ? 'Procedural Island DEM' : 'Procedural Valley DEM',
    metersPerWorldUnit: mode === 'gta-island' ? 3.5 : 2.0,
  };
}

function n(id: string, x: number, y: number, corner = true): RoadNode {
  return { id, x, y, corner };
}

function makeRoad(
  id: string,
  name: string,
  tier: RoadFeature['tier'],
  width: number,
  dual: boolean,
  tension: number,
  nodes: Array<[number, number, boolean?]>
): RoadFeature {
  return {
    id,
    name,
    tier,
    width,
    dual,
    tension,
    visible: true,
    nodes: nodes.map(([x, y, corner], idx) => n(`${id}_n${idx}`, x, y, corner ?? true)),
  };
}

function rectBuilding(
  id: string,
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  shade = 0.55,
  accent = false
): BuildingFeature {
  return {
    id,
    name,
    shade,
    accent,
    visible: true,
    points: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
  };
}

function buildStarterRiver(): WaterFeature {
  const pts: Array<{ x: number; y: number }> = [];
  const count = 48;
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    pts.push({
      x: t * WORLD_SIZE,
      y: WORLD_SIZE * riverCenterlineY(t),
    });
  }
  return {
    id: 'water_main_river',
    name: 'Westridge River',
    kind: 'river',
    points: pts,
    width: 64,
    visible: true,
  };
}

export function createStarterTacticalMap(): MapProject {
  const theme = 'tactical-dark' as const;
  const heightmap = generateProceduralHeightmap(4217, 'river-valley', 256);

  const zones: ZoneFeature[] = [
    {
      id: 'zn_downtown',
      name: 'Downtown Urban Core',
      kind: 'city',
      smooth: false,
      visible: true,
      points: [
        { x: 768, y: 552 },
        { x: 1068, y: 552 },
        { x: 1068, y: 1086 },
        { x: 804, y: 1086 },
        { x: 768, y: 980 },
      ],
    },
    {
      id: 'zn_industrial',
      name: 'East Harbor Industrial',
      kind: 'industrial',
      smooth: false,
      visible: true,
      points: [
        { x: 1068, y: 830 },
        { x: 1236, y: 830 },
        { x: 1236, y: 1030 },
        { x: 1152, y: 1112 },
        { x: 1068, y: 1112 },
      ],
    },
  ];

  const roads: RoadFeature[] = [
    makeRoad('rd_hwy_ns', 'Interstate 94', 'highway', 18, true, 0.45, [
      [1055, 210, true],
      [1055, 620, false],
      [1055, 980, false],
      [1055, 1140, false],
      [1078, 1280, true],
    ]),
    makeRoad('rd_hwy_ramp', 'Harbor Interchange Ramp', 'local', 5.5, false, 0.55, [
      [1040, 1110, false],
      [1014, 1175, false],
      [1028, 1218, false],
      [1066, 1212, false],
    ]),
    makeRoad('rd_west_bridge', 'Westfield Bridge', 'arterial', 9, false, 0.5, [
      [742, 680, true],
      [742, 920, false],
      [742, 1190, true],
    ]),
    makeRoad('rd_center_bridge', 'Central Ave Bridge', 'arterial', 11, false, 0.5, [
      [932, 620, true],
      [932, 860, true],
      [932, 1210, true],
    ]),
    makeRoad('rd_ew_north', 'Northline Blvd', 'arterial', 10.5, false, 0.5, [
      [720, 565, true],
      [940, 565, true],
      [1055, 565, true],
      [1138, 565, true],
    ]),
    makeRoad('rd_ew_mid', 'Market Street', 'arterial', 9.5, false, 0.5, [
      [775, 718, true],
      [932, 718, true],
      [1055, 718, true],
      [1195, 718, true],
    ]),
    makeRoad('rd_ew_south', 'Riverfront Pkwy', 'arterial', 11, false, 0.5, [
      [760, 1020, false],
      [818, 1098, false],
      [932, 1118, false],
      [1055, 1118, true],
      [1098, 1085, false],
    ]),
    makeRoad('rd_u_ew1', 'Cedar St', 'local', 5.5, false, 0.4, [
      [786, 625, true],
      [992, 625, true],
    ]),
    makeRoad('rd_u_ew2', 'Oak St', 'local', 5.5, false, 0.4, [
      [786, 672, true],
      [992, 672, true],
    ]),
    makeRoad('rd_u_ew3', 'Elm St', 'local', 5.5, false, 0.4, [
      [786, 782, true],
      [1055, 782, true],
      [1210, 782, true],
    ]),
    makeRoad('rd_u_ew4', 'Pine Ave', 'local', 5.5, false, 0.4, [
      [815, 845, true],
      [1055, 845, true],
      [1210, 845, true],
    ]),
    makeRoad('rd_u_ew5', 'Union Way', 'local', 5.5, false, 0.4, [
      [796, 912, true],
      [1055, 912, true],
      [1248, 912, true],
    ]),
    makeRoad('rd_u_ew6', 'Dock Rd', 'local', 5.5, false, 0.4, [
      [818, 968, true],
      [1055, 968, true],
      [1222, 968, true],
    ]),
    makeRoad('rd_g_ns1', '1st Ave', 'local', 5.5, false, 0.4, [
      [786, 565, true],
      [786, 718, true],
      [794, 860, false],
      [816, 1020, false],
    ]),
    makeRoad('rd_g_ns2', '2nd Ave', 'local', 5.5, false, 0.4, [
      [834, 565, true],
      [834, 718, true],
      [834, 968, true],
    ]),
    makeRoad('rd_g_ns3', '3rd Ave', 'local', 5.5, false, 0.4, [
      [882, 565, true],
      [882, 718, true],
      [882, 1022, true],
    ]),
    makeRoad('rd_g_ns4', '4th Ave', 'local', 5.5, false, 0.4, [
      [992, 565, true],
      [992, 1068, true],
    ]),
    makeRoad('rd_g_ns5', 'East 5th St', 'local', 5.5, false, 0.4, [
      [1106, 845, true],
      [1106, 1098, true],
    ]),
    makeRoad('rd_g_ns6', 'East 6th St', 'local', 5.5, false, 0.4, [
      [1168, 845, true],
      [1168, 1024, false],
      [1128, 1096, false],
    ]),
    makeRoad('rd_g_ns7', 'East 7th St', 'local', 5.5, false, 0.4, [
      [1218, 782, true],
      [1218, 976, false],
      [1178, 1034, false],
    ]),
    makeRoad('rd_west_loop', 'Crestwood Dr', 'local', 5.5, false, 0.65, [
      [742, 790, false],
      [698, 835, false],
      [684, 910, false],
      [712, 995, false],
      [776, 1042, false],
    ]),
    makeRoad('rd_west_curve2', 'Meadow Ln', 'alley', 3.4, false, 0.65, [
      [652, 815, false],
      [685, 882, false],
      [672, 956, false],
      [726, 1018, false],
    ]),
    makeRoad('rd_north_park_loop', 'Civic Park Loop', 'alley', 3.2, false, 0.65, [
      [918, 742, false],
      [888, 768, false],
      [898, 816, false],
      [924, 834, false],
      [956, 812, false],
      [964, 764, false],
      [918, 742, false],
    ]),
    makeRoad('rd_ridge_way', 'Highland Pass', 'local', 5.2, false, 0.6, [
      [805, 312, false],
      [902, 358, false],
      [974, 412, false],
      [1046, 384, false],
    ]),
    makeRoad('rd_east_arc', 'Bayview Terrace', 'local', 5.5, false, 0.62, [
      [1218, 884, false],
      [1276, 902, false],
      [1298, 958, false],
      [1246, 1020, false],
      [1178, 1034, false],
    ]),
    makeRoad('rd_north_block', 'Founders Square', 'local', 5.5, false, 0.35, [
      [818, 412, true],
      [948, 412, true],
      [948, 535, true],
      [818, 535, true],
      [818, 412, true],
    ]),
    makeRoad('rd_north_inner', 'Academy Walk', 'alley', 3.0, false, 0.5, [
      [855, 412, true],
      [855, 466, false],
      [908, 480, false],
      [908, 535, true],
    ]),
    makeRoad('rd_rail_main', 'Coastal Rail Line', 'rail', 3.4, false, 0.55, [
      [964, 210, false],
      [964, 560, false],
      [966, 940, false],
      [982, 1265, false],
    ]),
  ];

  const buildings: BuildingFeature[] = [
    rectBuilding('b_01', 'City Hall Annex', 846, 636, 26, 24, 0.5, true),
    rectBuilding('b_02', 'North Block A', 892, 635, 30, 26, 0.62),
    rectBuilding('b_03', 'Midtown Plaza', 844, 682, 29, 26, 0.48),
    rectBuilding('b_04', 'Civic Center', 944, 636, 38, 25, 0.68, true),
    rectBuilding('b_05', 'Commerce Tower', 944, 682, 38, 24, 0.54),
    rectBuilding('b_06', 'Market Arcade', 844, 858, 28, 44, 0.6),
    rectBuilding('b_07', 'Union Station', 892, 858, 30, 44, 0.72, true),
    rectBuilding('b_08', 'Exchange West', 944, 858, 38, 22, 0.52),
    rectBuilding('b_09', 'Exchange South', 944, 886, 38, 18, 0.42),
    rectBuilding('b_10', 'Waterfront Depot', 844, 922, 28, 34, 0.56),
    rectBuilding('b_11', 'Pier 12 Warehouse', 894, 922, 26, 34, 0.64),
    rectBuilding('b_12', 'Freight House', 944, 922, 36, 36, 0.7),
    rectBuilding('b_13', 'River Tower', 1004, 922, 36, 38, 0.58),
    rectBuilding('b_14', 'Terminal South', 1004, 978, 36, 46, 0.65),
    rectBuilding('b_15', 'Harbor Block E1', 1072, 858, 24, 42, 0.54),
    rectBuilding('b_16', 'Harbor Block E2', 1118, 858, 38, 42, 0.68),
    rectBuilding('b_17', 'East Market', 1118, 922, 38, 34, 0.52),
    rectBuilding('b_18', 'Shipyard Office', 1180, 922, 26, 34, 0.46),
    rectBuilding('b_19', 'North Apt 1', 830, 426, 16, 28, 0.55),
    rectBuilding('b_20', 'North Apt 2', 868, 426, 28, 22, 0.6),
    rectBuilding('b_21', 'West Terrace 1', 798, 578, 26, 34, 0.5),
    rectBuilding('b_22', 'West Terrace 2', 846, 578, 26, 34, 0.58),
    rectBuilding('b_23', 'West Terrace 3', 894, 578, 26, 34, 0.66),
    rectBuilding('b_24', 'South Dock 1', 894, 980, 26, 28, 0.44),
    rectBuilding('b_25', 'South Dock 2', 944, 980, 36, 32, 0.56),
    rectBuilding('b_26', 'East Gatehouse', 1072, 922, 24, 34, 0.62),
  ];

  return {
    id: 'proj_starter_tactical',
    name: 'Westridge Sector',
    width: WORLD_SIZE,
    height: WORLD_SIZE,
    theme,
    terrainStyle: {
      seaLevel: 0,
      elevationMin: 0,
      elevationMax: 225,
      ...THEME_PRESETS[theme].defaultTerrain,
    },
    heightmap,
    zones,
    water: [buildStarterRiver()],
    buildings,
    roads,
    referenceImage: {
      dataUrl: null,
      width: 0,
      height: 0,
      opacity: 0.45,
      visible: true,
    },
    layers: {
      terrain: true,
      zones: true,
      water: true,
      buildings: true,
      roads: true,
      grid: true,
      scaleBar: true,
      reference: true,
    },
  };
}

export function createProceduralIslandMap(): MapProject {
  const theme = 'atlas-color' as const;
  const heightmap = generateProceduralHeightmap(9081, 'gta-island', 256);

  const zones: ZoneFeature[] = [
    {
      id: 'iz_airport',
      name: 'Airport Apron',
      kind: 'airport',
      smooth: false,
      visible: true,
      points: [
        { x: 1015, y: 1068 },
        { x: 1280, y: 1068 },
        { x: 1280, y: 1242 },
        { x: 1015, y: 1242 },
      ],
    },
    {
      id: 'iz_port',
      name: 'Bay Industrial Port',
      kind: 'industrial',
      smooth: false,
      visible: true,
      points: [
        { x: 1282, y: 955 },
        { x: 1495, y: 955 },
        { x: 1495, y: 1228 },
        { x: 1282, y: 1228 },
      ],
    },
    {
      id: 'iz_beach',
      name: 'South Key Beach',
      kind: 'beach',
      smooth: true,
      visible: true,
      points: [
        { x: 1495, y: 940 },
        { x: 1528, y: 1020 },
        { x: 1520, y: 1170 },
        { x: 1495, y: 1235 },
      ],
    },
    {
      id: 'iz_wetland',
      name: 'Grassrivers Marsh',
      kind: 'wetland',
      smooth: true,
      visible: true,
      points: [
        { x: 760, y: 1180 },
        { x: 960, y: 1165 },
        { x: 1010, y: 1325 },
        { x: 840, y: 1370 },
        { x: 735, y: 1285 },
      ],
    },
  ];

  const roads: RoadFeature[] = [
    makeRoad('isl_hwy_loop', 'Coastal Expressway', 'highway', 15, true, 0.62, [
      [1010, 355, false],
      [1290, 445, false],
      [1425, 760, false],
      [1355, 1140, false],
      [1130, 1465, false],
      [815, 1410, false],
      [625, 1085, false],
      [660, 690, false],
      [810, 420, false],
      [1010, 355, false],
    ]),
    makeRoad('isl_causeway', 'Keystone Bridge', 'highway', 11, false, 0.55, [
      [1130, 1465, false],
      [980, 1690, false],
      [760, 1810, false],
      [560, 1795, false],
    ]),
    makeRoad('isl_rwy_1', 'Main Runway 09/27', 'runway', 28, false, 0.2, [
      [1035, 1155, true],
      [1265, 1155, true],
    ]),
    makeRoad('isl_rwy_2', 'Cross Runway 14/32', 'runway', 22, false, 0.2, [
      [1080, 1085, true],
      [1235, 1215, true],
    ]),
    makeRoad('isl_key_rwy', 'South Key Strip', 'runway', 20, false, 0.2, [
      [505, 1715, true],
      [560, 1835, true],
    ]),
    makeRoad('isl_mtn_road', 'Summit Switchbacks', 'arterial', 8, false, 0.72, [
      [810, 420, false],
      [930, 495, false],
      [855, 565, false],
      [985, 615, false],
      [920, 705, false],
      [1080, 790, false],
      [1215, 920, false],
    ]),
    makeRoad('isl_city_ew1', 'Bay Blvd', 'arterial', 9, false, 0.35, [
      [1240, 1030, true],
      [1495, 1030, true],
    ]),
    makeRoad('isl_city_ew2', 'Ocean Dr', 'local', 6, false, 0.35, [
      [1265, 1085, true],
      [1475, 1085, true],
    ]),
    makeRoad('isl_city_ns1', 'Port Ave', 'local', 6, false, 0.35, [
      [1315, 965, true],
      [1315, 1215, true],
    ]),
    makeRoad('isl_city_ns2', 'Harbor Blvd', 'arterial', 8.5, false, 0.45, [
      [1390, 945, true],
      [1390, 1235, true],
    ]),
    makeRoad('isl_west_spur', 'West Cove Rd', 'local', 5.5, false, 0.6, [
      [625, 1085, false],
      [760, 1060, false],
      [920, 980, false],
      [1030, 1110, false],
    ]),
  ];

  const buildings: BuildingFeature[] = [
    rectBuilding('ib_1', 'Terminal A', 1075, 1192, 95, 32, 0.62, true),
    rectBuilding('ib_2', 'Hangar 4', 1190, 1192, 48, 28, 0.54),
    rectBuilding('ib_3', 'Port Tower', 1328, 1044, 42, 26, 0.68, true),
    rectBuilding('ib_4', 'Bay Mall', 1328, 1098, 46, 36, 0.58),
    rectBuilding('ib_5', 'Resort East', 1406, 1044, 48, 28, 0.65),
    rectBuilding('ib_6', 'Marina Plaza', 1406, 1098, 44, 34, 0.52),
  ];

  return {
    id: 'proj_gta_island',
    name: 'San Verde Island',
    width: WORLD_SIZE,
    height: WORLD_SIZE,
    theme,
    terrainStyle: {
      seaLevel: 0,
      elevationMin: 0,
      elevationMax: 400,
      ...THEME_PRESETS[theme].defaultTerrain,
    },
    heightmap,
    zones,
    water: [],
    buildings,
    roads,
    referenceImage: {
      dataUrl: null,
      width: 0,
      height: 0,
      opacity: 0.45,
      visible: true,
    },
    layers: {
      terrain: true,
      zones: true,
      water: true,
      buildings: true,
      roads: true,
      grid: true,
      scaleBar: true,
      reference: true,
    },
  };
}
