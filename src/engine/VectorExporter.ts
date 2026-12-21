import {
  WORLD_SIZE,
  ROAD_TIER_DEFAULTS,
  THEME_PRESETS,
  YANIS_DASH_GAP_RATIO,
  type HeightmapData,
  type MapProject,
  type RoadFeature,
} from './MapSchema';
import { unprojectWorldToLatLon } from './GeoFetcher';
import { sortZonesForRendering } from './OsmImporter';
import {
  polygonToSvgPath,
  polylineToSmoothSvgPath,
  roadToSvgPath,
} from './SplineEngine';
import {
  buildVectorTerrain,
  hexToRgb,
  renderHeightmapToCanvas,
  rgbToHex,
} from './TerrainRenderer';

export type SvgTerrainMode = 'vector-contours' | 'embedded-raster' | 'flat';

export interface SvgExportOptions {
  terrainMode: SvgTerrainMode;
  includeGrid: boolean;
  includeScaleBar: boolean;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildingColor(baseHex: string, shade: number): string {
  const base = hexToRgb(baseHex);
  const delta = (shade - 0.5) * 34;
  return rgbToHex({
    r: base.r + delta,
    g: base.g + delta,
    b: base.b + delta,
  });
}

function roadSvgStrokeWidth(road: RoadFeature): number {
  return Math.max(1.5, road.width);
}

function renderScaleBarSvg(
  project: MapProject,
  palette: typeof THEME_PRESETS['tactical-dark'],
  mapW: number,
  mapH: number
): string {
  const mPerUnit = project.heightmap?.metersPerWorldUnit ?? 2.0;
  const barMeters = mPerUnit >= 3 ? 2000 : mPerUnit >= 1.5 ? 1000 : 500;
  const barPx = barMeters / mPerUnit;
  const x = mapW - 80 - barPx;
  const y = mapH - 78;
  const label = barMeters >= 1000 ? `${barMeters / 1000} km` : `${barMeters} m`;
  return `  <g id="scale-bar" font-family="Inter, Arial, sans-serif" font-size="22" fill="${palette.scaleBarText}">
    <line x1="${x.toFixed(1)}" y1="${y}" x2="${(x + barPx).toFixed(1)}" y2="${y}" stroke="${palette.scaleBarStroke}" stroke-width="3" />
    <line x1="${x.toFixed(1)}" y1="${y - 10}" x2="${x.toFixed(1)}" y2="${y + 8}" stroke="${palette.scaleBarStroke}" stroke-width="3" />
    <line x1="${(x + barPx * 0.5).toFixed(1)}" y1="${y - 7}" x2="${(x + barPx * 0.5).toFixed(1)}" y2="${y + 6}" stroke="${palette.scaleBarStroke}" stroke-width="2" />
    <line x1="${(x + barPx).toFixed(1)}" y1="${y - 10}" x2="${(x + barPx).toFixed(1)}" y2="${y + 8}" stroke="${palette.scaleBarStroke}" stroke-width="3" />
    <text x="${(x + barPx * 0.5).toFixed(1)}" y="${y - 18}" text-anchor="middle">${label}</text>
  </g>`;
}

export function exportMapToSVG(project: MapProject, opts: SvgExportOptions): string {
  const palette = THEME_PRESETS[project.theme];
  const { terrainStyle } = project;
  const mapW = Math.max(512, project.width || WORLD_SIZE);
  const mapH = Math.max(512, project.height || WORLD_SIZE);
  const lines: string[] = [];

  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${mapW} ${mapH}" width="${mapW}" height="${mapH}">`
  );
  lines.push(`  <title>${escapeXml(project.name)} — Carto Studio Vector Export</title>`);

  // Background — default to flat land color when no heightmap or terrain is flat
  const bgFill =
    project.layers.terrain && project.heightmap && opts.terrainMode !== 'flat'
      ? palette.background
      : terrainStyle.landLowColor;
  lines.push(`  <g id="background">`);
  lines.push(`    <rect width="${mapW}" height="${mapH}" fill="${bgFill}" />`);
  lines.push(`  </g>`);

  // Smooth vector terrain (stepped bathymetry + shoreline + elevation plateaus + dashed contour lines)
  if (project.layers.terrain && project.heightmap && opts.terrainMode !== 'flat') {
    lines.push(`  <g id="terrain">`);
    if (opts.terrainMode === 'vector-contours') {
      const geom = buildVectorTerrain(project.heightmap, terrainStyle, project.theme, mapW, mapH);
      lines.push(`    <rect width="${mapW}" height="${mapH}" fill="${geom.waterBaseColor}" />`);
      for (const b of geom.bathymetryBands) {
        lines.push(`    <path d="${b.fillPathD}" fill="${b.fill}" fill-rule="evenodd" />`);
      }
      if (geom.sandBand) {
        lines.push(`    <path d="${geom.sandBand.fillPathD}" fill="${geom.sandBand.fill}" fill-rule="evenodd" />`);
      }
      if (geom.landBase) {
        lines.push(`    <path d="${geom.landBase.fillPathD}" fill="${geom.landBase.fill}" fill-rule="evenodd" />`);
      }
      const lineStyle = terrainStyle.contourLineStyle ?? (terrainStyle.showContourLines ? 'dashed' : 'none');
      const dash = terrainStyle.contourDashLength ?? 14;
      for (const band of geom.elevationBands) {
        lines.push(`    <path d="${band.fillPathD}" fill="${band.fill}" fill-rule="evenodd" />`);
        if (lineStyle !== 'none' && band.strokePathD && terrainStyle.contourOpacity > 0.01) {
          const dashAttr = lineStyle === 'dashed' ? ` stroke-dasharray="${dash} ${(dash * YANIS_DASH_GAP_RATIO).toFixed(1)}"` : '';
          lines.push(
            `    <path d="${band.strokePathD}" fill="none" stroke="${band.stroke}" stroke-opacity="${terrainStyle.contourOpacity.toFixed(2)}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"${dashAttr} />`
          );
        }
      }
    } else if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      renderHeightmapToCanvas(project.heightmap, terrainStyle, project.theme, c, 2048, mapW, mapH);
      const dataUrl = c.toDataURL('image/png');
      lines.push(`    <image href="${dataUrl}" x="0" y="0" width="${mapW}" height="${mapH}" preserveAspectRatio="none" />`);
    }
    lines.push(`  </g>`);
  }

  // Zones (industrial / city / commercial / park / beach / wetland / airport aprons)
  if (project.layers.zones && project.zones.some((z) => z.visible)) {
    lines.push(`  <g id="zones">`);
    for (const z of sortZonesForRendering(project.zones)) {
      if (!z.visible || z.points.length < 3) continue;
      const zc = palette.zoneColors[z.kind] ?? palette.zoneColors.industrial;
      const d = z.smooth ? polylineToSmoothSvgPath(z.points, 0.45, true) : polygonToSvgPath(z.points);
      lines.push(
        `    <path id="${escapeXml(z.id)}" data-zone="${z.kind}" d="${d}" fill="${zc.fill}" stroke="${zc.stroke}" stroke-width="1.6" stroke-linejoin="round" />`
      );
    }
    lines.push(`  </g>`);
  }

  // Water layer
  if (project.layers.water && project.water.some((w) => w.visible)) {
    lines.push(`  <g id="water">`);
    for (const w of project.water) {
      if (!w.visible || w.points.length < 2) continue;
      if (w.kind === 'lake' && w.points.length >= 3) {
        const d = polylineToSmoothSvgPath(w.points, 0.45, true);
        lines.push(
          `    <path id="${escapeXml(w.id)}" d="${d}" fill="${palette.waterColor}" stroke="${palette.waterEdge}" stroke-width="3" />`
        );
      } else {
        const d = polylineToSmoothSvgPath(w.points, 0.55, false);
        lines.push(
          `    <path id="${escapeXml(w.id)}" d="${d}" fill="none" stroke="${palette.waterColor}" stroke-width="${w.width}" stroke-linecap="round" stroke-linejoin="round" />`
        );
      }
    }
    lines.push(`  </g>`);
  }

  // Buildings layer
  if (project.layers.buildings && project.buildings.some((b) => b.visible)) {
    lines.push(`  <g id="buildings">`);
    for (const b of project.buildings) {
      if (!b.visible || b.points.length < 3) continue;
      const d = polygonToSvgPath(b.points);
      const fill = b.accent ? palette.buildingAccent : buildingColor(palette.buildingBase, b.shade);
      lines.push(
        `    <path id="${escapeXml(b.id)}" d="${d}" fill="${fill}" stroke="${palette.buildingStroke}" stroke-width="1.2" stroke-linejoin="round" />`
      );
    }
    lines.push(`  </g>`);
  }

  // Roads
  const tierOrder: Record<RoadFeature['tier'], number> = {
    alley: 0,
    local: 1,
    arterial: 2,
    rail: 3,
    runway: 4,
    highway: 5,
  };
  const visibleRoads = project.layers.roads
    ? project.roads.filter((r) => r.visible && r.nodes.length >= 2).sort((a, b) => tierOrder[a.tier] - tierOrder[b.tier])
    : [];

  if (visibleRoads.length > 0) {
    lines.push(`  <g id="roads-casing" fill="none" stroke-linecap="round" stroke-linejoin="round">`);
    for (const r of visibleRoads) {
      const d = roadToSvgPath(r.nodes, r.tension, false);
      const defs = ROAD_TIER_DEFAULTS[r.tier];
      const casingW = roadSvgStrokeWidth(r) + defs.casingExtra * 1.6;
      lines.push(`    <path d="${d}" stroke="${palette.roadCasing}" stroke-width="${casingW.toFixed(2)}" />`);
    }
    lines.push(`  </g>`);

    lines.push(`  <g id="roads-fill" fill="none" stroke-linecap="round" stroke-linejoin="round">`);
    for (const r of visibleRoads) {
      const d = roadToSvgPath(r.nodes, r.tension, false);
      const w = roadSvgStrokeWidth(r);
      const stroke =
        r.tier === 'rail'
          ? palette.roadRailFill
          : r.tier === 'runway'
            ? palette.runwayFill
            : r.tier === 'alley'
              ? palette.roadAlleyFill
              : r.tier === 'local'
                ? palette.roadFillSecondary
                : palette.roadFill;
      lines.push(`    <path id="${escapeXml(r.id)}" data-tier="${r.tier}" d="${d}" stroke="${stroke}" stroke-width="${w.toFixed(2)}" />`);
      if (r.tier === 'rail') {
        lines.push(`    <path d="${d}" stroke="${palette.roadCasing}" stroke-width="${Math.max(1.2, w * 0.45).toFixed(2)}" stroke-dasharray="5 6" />`);
      } else if (r.dual && r.tier === 'highway') {
        lines.push(`    <path d="${d}" stroke="${palette.roadMedian}" stroke-width="${Math.max(1.8, w * 0.24).toFixed(2)}" />`);
      } else if (r.tier === 'runway') {
        lines.push(`    <path d="${d}" stroke="${palette.runwayMark}" stroke-width="2" stroke-dasharray="14 14" />`);
      }
    }
    lines.push(`  </g>`);
  }

  if (opts.includeGrid) {
    const step = 256;
    lines.push(`  <g id="grid" stroke="${palette.gridLine}" stroke-width="1">`);
    for (let x = step; x < mapW; x += step) {
      lines.push(`    <line x1="${x}" y1="0" x2="${x}" y2="${mapH}" />`);
    }
    for (let y = step; y < mapH; y += step) {
      lines.push(`    <line x1="0" y1="${y}" x2="${mapW}" y2="${y}" />`);
    }
    lines.push(`  </g>`);
  }

  if (opts.includeScaleBar) {
    lines.push(renderScaleBarSvg(project, palette, mapW, mapH));
  }

  lines.push(`</svg>`);
  return lines.join('\n');
}

export function exportMapToGeoJSON(project: MapProject): string {
  const mapW = Math.max(512, project.width || WORLD_SIZE);
  const mapH = Math.max(512, project.height || WORLD_SIZE);
  const bounds = project.heightmap?.bounds;
  const toCoord = (x: number, y: number): [number, number] => {
    if (bounds) {
      const ll = unprojectWorldToLatLon(x, y, bounds, mapW, mapH);
      return [Number(ll.lon.toFixed(6)), Number(ll.lat.toFixed(6))];
    }
    return [Number(x.toFixed(2)), Number((mapH - y).toFixed(2))];
  };

  const features: Array<Record<string, unknown>> = [];

  for (const z of project.zones) {
    if (!z.visible || z.points.length < 3) continue;
    const ring = z.points.map((p) => toCoord(p.x, p.y));
    ring.push(ring[0]);
    features.push({
      type: 'Feature',
      properties: { kind: 'zone', zoneKind: z.kind, name: z.name },
      geometry: { type: 'Polygon', coordinates: [ring] },
    });
  }

  for (const r of project.roads) {
    if (!r.visible || r.nodes.length < 2) continue;
    features.push({
      type: 'Feature',
      properties: { kind: 'road', name: r.name, tier: r.tier, width: r.width, dual: r.dual },
      geometry: { type: 'LineString', coordinates: r.nodes.map((n) => toCoord(n.x, n.y)) },
    });
  }

  for (const b of project.buildings) {
    if (!b.visible || b.points.length < 3) continue;
    const ring = b.points.map((p) => toCoord(p.x, p.y));
    ring.push(ring[0]);
    features.push({
      type: 'Feature',
      properties: { kind: 'building', name: b.name, shade: b.shade },
      geometry: { type: 'Polygon', coordinates: [ring] },
    });
  }

  for (const w of project.water) {
    if (!w.visible || w.points.length < 2) continue;
    if (w.kind === 'lake' && w.points.length >= 3) {
      const ring = w.points.map((p) => toCoord(p.x, p.y));
      ring.push(ring[0]);
      features.push({
        type: 'Feature',
        properties: { kind: 'water', waterKind: 'lake', name: w.name },
        geometry: { type: 'Polygon', coordinates: [ring] },
      });
    } else {
      features.push({
        type: 'Feature',
        properties: { kind: 'water', waterKind: 'river', name: w.name, width: w.width },
        geometry: { type: 'LineString', coordinates: w.points.map((p) => toCoord(p.x, p.y)) },
      });
    }
  }

  return JSON.stringify({ type: 'FeatureCollection', name: project.name, features }, null, 2);
}

export async function exportMapToPNG(project: MapProject, resolution: 2048 | 4096 = 2048): Promise<Blob> {
  const svg = exportMapToSVG(project, {
    terrainMode: project.heightmap ? 'vector-contours' : 'flat',
    includeGrid: project.layers.grid,
    includeScaleBar: project.layers.scaleBar,
  });
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const mapW = Math.max(512, project.width || WORLD_SIZE);
  const mapH = Math.max(512, project.height || WORLD_SIZE);
  const outW = resolution;
  const outH = Math.max(256, Math.round(resolution * (mapH / mapW)));

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error('Canvas context unavailable'));
        return;
      }
      ctx.drawImage(img, 0, 0, outW, outH);
      URL.revokeObjectURL(url);
      canvas.toBlob((out) => {
        if (out) resolve(out);
        else reject(new Error('PNG export failed'));
      }, 'image/png');
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to rasterize SVG to PNG'));
    };
    img.src = url;
  });
}

function float32ToBase64(arr: Float32Array): string {
  const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToFloat32(b64: string): Float32Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}

export function serializeProject(project: MapProject): string {
  const hm = project.heightmap;
  return JSON.stringify({
    version: 2,
    project: {
      ...project,
      heightmap: hm
        ? {
            width: hm.width,
            height: hm.height,
            minElevation: hm.minElevation,
            maxElevation: hm.maxElevation,
            sourceLabel: hm.sourceLabel,
            metersPerWorldUnit: hm.metersPerWorldUnit,
            bounds: hm.bounds,
            dataBase64: float32ToBase64(hm.data),
          }
        : null,
    },
  });
}

export function deserializeProject(json: string): MapProject {
  const parsed = JSON.parse(json) as {
    project?: Omit<MapProject, 'heightmap'> & {
      heightmap: (Omit<HeightmapData, 'data'> & { dataBase64: string }) | null;
    };
  };
  if (!parsed.project) throw new Error('Invalid Carto Studio project file');
  const rawHm = parsed.project.heightmap;
  const heightmap: HeightmapData | null = rawHm
    ? {
        width: rawHm.width,
        height: rawHm.height,
        data: base64ToFloat32(rawHm.dataBase64),
        minElevation: rawHm.minElevation,
        maxElevation: rawHm.maxElevation,
        sourceLabel: rawHm.sourceLabel,
        metersPerWorldUnit: rawHm.metersPerWorldUnit,
        bounds: rawHm.bounds,
      }
    : null;
  const p = parsed.project;
  const safeTheme = p.theme in THEME_PRESETS ? p.theme : 'tactical-dark';
  return {
    ...p,
    theme: safeTheme,
    width: p.width ?? WORLD_SIZE,
    height: p.height ?? WORLD_SIZE,
    zones: p.zones ?? [],
    terrainStyle: {
      ...p.terrainStyle,
      contourSmoothness: p.terrainStyle.contourSmoothness ?? 0.68,
      contourLineStyle: p.terrainStyle.contourLineStyle ?? 'dashed',
      contourDashLength: p.terrainStyle.contourDashLength ?? 14,
    },
    layers: {
      ...p.layers,
      zones: p.layers.zones ?? true,
    },
    heightmap,
  };
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
