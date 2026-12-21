import { useMemo } from 'react';
import { Ban, RotateCcw, Scissors, Sparkles, Trash2 } from 'lucide-react';
import {
  ROAD_TIER_DEFAULTS,
  THEME_PRESETS,
  ZONE_KIND_DEFAULTS,
  MIN_MAP_SIZE,
  MAX_MAP_SIZE,
  type BuildingDrawMode,
  type ContourLineStyle,
  type DeformMode,
  type EditorTool,
  type MapProject,
  type MapTheme,
  type OsmFeatureCategory,
  type RoadTier,
  type SelectionState,
  type TerrainBrushMode,
  type TerrainStyleSettings,
  type WaterKind,
  type ZoneDrawMode,
  type ZoneKind,
} from '../engine/MapSchema';
import { evaluateLandColor, hexToRgb, rgbToHex } from '../engine/TerrainRenderer';
import { StudioSlider } from './StudioSlider';

interface InspectorPanelProps {
  tab: 'terrain' | 'selection';
  onTabChange: (tab: 'terrain' | 'selection') => void;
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
  selection: SelectionState;
  onThemeChange: (theme: MapTheme) => void;
  onTerrainStyleChange: (partial: Partial<TerrainStyleSettings>) => void;
  onResetTerrainStyle: () => void;
  onResetFlatTerrain: () => void;
  onResizeCanvas: (width: number, height: number) => void;
  onOpenTerrainSculpt: () => void;
  onTerrainBrushModeChange: (mode: TerrainBrushMode) => void;
  onTerrainBrushRadiusChange: (radius: number) => void;
  onTerrainBrushStrengthChange: (strength: number) => void;
  onDeformModeChange: (mode: DeformMode) => void;
  onSculptRadiusChange: (radius: number) => void;
  onActiveRoadTierChange: (tier: RoadTier) => void;
  onBuildingDrawModeChange: (mode: BuildingDrawMode) => void;
  onActiveZoneKindChange: (kind: ZoneKind) => void;
  onZoneDrawModeChange: (mode: ZoneDrawMode) => void;
  onActiveWaterKindChange: (kind: WaterKind) => void;
  onUpdateRoad: (id: string, partial: { tier?: RoadTier; width?: number; dual?: boolean; tension?: number; name?: string }) => void;
  onSubdivideRoad: (id: string) => void;
  onSimplifyRoad: (id: string) => void;
  onToggleRoadNodeCorner: (id: string, nodeIndex: number) => void;
  onUpdateBuilding: (id: string, partial: { shade?: number; accent?: boolean; name?: string }) => void;
  onUpdateZone: (id: string, partial: { kind?: ZoneKind; smooth?: boolean; name?: string }) => void;
  onUpdateWater: (id: string, partial: { kind?: WaterKind; width?: number; name?: string }) => void;
  onDeleteSelected: () => void;
  osmBlacklist: string[];
  onToggleBlacklistRule: (rule: string) => void;
  onRemoveMatchingFromMap: (rule: string) => void;
}

function OsmBlacklistActions({
  categoryKey,
  categoryLabel,
  osmTag,
  osmBlacklist,
  onToggleBlacklistRule,
  onRemoveMatchingFromMap,
}: {
  categoryKey: OsmFeatureCategory;
  categoryLabel: string;
  osmTag?: string;
  osmBlacklist: string[];
  onToggleBlacklistRule: (rule: string) => void;
  onRemoveMatchingFromMap: (rule: string) => void;
}) {
  const lowerSet = new Set(osmBlacklist.map((r) => r.toLowerCase()));
  const catBlocked = lowerSet.has(categoryKey.toLowerCase());
  const tagRule = osmTag ? `osm:${osmTag.toLowerCase()}` : null;
  const tagBlocked = tagRule ? lowerSet.has(tagRule) : false;

  return (
    <div className="osm-blacklist-actions">
      {osmTag && <div className="hover-tooltip-osm">OSM tag: {osmTag}</div>}
      {tagRule && (
        <button
          type="button"
          className={`blacklist-action-btn${tagBlocked ? ' active' : ''}`}
          onClick={() => onToggleBlacklistRule(tagRule)}
        >
          <Ban size={11} />
          {tagBlocked ? `Unblock ${osmTag}` : `Blacklist ${osmTag}`}
        </button>
      )}
      <button
        type="button"
        className={`blacklist-action-btn${catBlocked ? ' active' : ''}`}
        onClick={() => onToggleBlacklistRule(categoryKey)}
      >
        <Ban size={11} />
        {catBlocked ? `Unblock all ${categoryLabel}` : `Blacklist all ${categoryLabel}`}
      </button>
      {(tagBlocked || catBlocked) && (
        <button
          type="button"
          className="blacklist-action-btn danger-soft"
          onClick={() => onRemoveMatchingFromMap(tagBlocked && tagRule ? tagRule : categoryKey)}
        >
          <Trash2 size={11} /> Remove matching from map
        </button>
      )}
    </div>
  );
}

const ROAD_TIERS: RoadTier[] = ['highway', 'arterial', 'local', 'alley', 'rail', 'runway'];
const ZONE_KINDS: ZoneKind[] = ['industrial', 'city', 'commercial', 'park', 'airport', 'beach', 'wetland'];

export function InspectorPanel({
  tab,
  onTabChange,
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
  selection,
  onThemeChange,
  onTerrainStyleChange,
  onResetTerrainStyle,
  onResetFlatTerrain,
  onResizeCanvas,
  onOpenTerrainSculpt,
  onTerrainBrushModeChange,
  onTerrainBrushRadiusChange,
  onTerrainBrushStrengthChange,
  onDeformModeChange,
  onSculptRadiusChange,
  onActiveRoadTierChange,
  onBuildingDrawModeChange,
  onActiveZoneKindChange,
  onZoneDrawModeChange,
  onActiveWaterKindChange,
  onUpdateRoad,
  onSubdivideRoad,
  onSimplifyRoad,
  onToggleRoadNodeCorner,
  onUpdateBuilding,
  onUpdateZone,
  onUpdateWater,
  onDeleteSelected,
  osmBlacklist,
  onToggleBlacklistRule,
  onRemoveMatchingFromMap,
}: InspectorPanelProps) {
  const { terrainStyle, theme, heightmap } = project;

  const selectedRoad =
    selection.kind === 'road' && selection.id
      ? project.roads.find((r) => r.id === selection.id) ?? null
      : null;
  const selectedBuilding =
    selection.kind === 'building' && selection.id
      ? project.buildings.find((b) => b.id === selection.id) ?? null
      : null;
  const selectedZone =
    selection.kind === 'zone' && selection.id
      ? project.zones.find((z) => z.id === selection.id) ?? null
      : null;
  const selectedWater =
    selection.kind === 'water' && selection.id
      ? project.water.find((w) => w.id === selection.id) ?? null
      : null;

  const rampGradient = useMemo(() => {
    const stops: string[] = [];
    for (let i = 0; i <= 10; i++) {
      const u = i / 10;
      stops.push(`${rgbToHex(evaluateLandColor(u, terrainStyle, theme))} ${i * 10}%`);
    }
    return `linear-gradient(90deg, ${stops.join(', ')})`;
  }, [terrainStyle, theme]);

  const elevMaxLimit = Math.max(40, Math.ceil((heightmap?.maxElevation ?? 300) * 1.25));
  const elevMinLimit = Math.min(-40, Math.floor(heightmap?.minElevation ?? -40));
  const lineStyle: ContourLineStyle =
    terrainStyle.contourLineStyle ?? (terrainStyle.showContourLines ? 'dashed' : 'none');

  const lowRgb = hexToRgb(terrainStyle.invertElevation ? terrainStyle.landHighColor : terrainStyle.landLowColor);
  const highRgb = hexToRgb(terrainStyle.invertElevation ? terrainStyle.landLowColor : terrainStyle.landHighColor);
  const lowLum = 0.299 * lowRgb.r + 0.587 * lowRgb.g + 0.114 * lowRgb.b;
  const highLum = 0.299 * highRgb.r + 0.587 * highRgb.g + 0.114 * highRgb.b;
  const shiftDirectionLabel = highLum >= lowLum ? 'Flat Dark → Peak Light' : 'Flat Light → Peak Dark';

  return (
    <aside className="floating-card inspector-card" aria-label="Terrain and feature inspector">
      <div className="inspector-header">
        <div style={{ minWidth: 0 }}>
          <h2 className="inspector-title">{project.name}</h2>
          <p className="inspector-subtitle">
            {heightmap ? heightmap.sourceLabel : 'Flat canvas (no heightmap)'}
          </p>
        </div>
      </div>

      <div className="segmented-tabs" role="tablist" aria-label="Inspector panel">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'terrain'}
          className="seg-tab"
          onClick={() => onTabChange('terrain')}
        >
          Terrain
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'selection'}
          className="seg-tab"
          onClick={() => onTabChange('selection')}
        >
          Tool / Edit
        </button>
      </div>

      <div className="inspector-scroll studio-scroll">
        {tab === 'terrain' ? (
          <>
            <div className="inspector-section">
              <div className="section-label">
                <span>Map Style</span>
                <button
                  type="button"
                  className="icon-btn"
                  title="Reset terrain sliders for theme"
                  aria-label="Reset terrain shading"
                  onClick={onResetTerrainStyle}
                >
                  <RotateCcw size={12} />
                </button>
              </div>
              <div
                className="theme-grid"
                role="group"
                aria-label="Map theme preset"
                style={{ gridTemplateColumns: '1fr 1fr' }}
              >
                {(['tactical-dark', 'atlas-color'] as MapTheme[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`theme-btn${theme === t ? ' active' : ''}`}
                    onClick={() => onThemeChange(t)}
                  >
                    {THEME_PRESETS[t].shortLabel}
                  </button>
                ))}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5, marginTop: 8 }}>
                <button
                  type="button"
                  className="secondary-action-btn"
                  style={{ fontSize: 11, padding: '5px 6px' }}
                  title="Flatten terrain to solid base color while keeping roads & houses"
                  onClick={onResetFlatTerrain}
                >
                  Flat Land
                </button>
                <button
                  type="button"
                  className="secondary-action-btn"
                  style={{ fontSize: 11, padding: '5px 6px' }}
                  title="Switch to Terrain Sculpt Brush (E)"
                  onClick={onOpenTerrainSculpt}
                >
                  Sculpt (E)
                </button>
              </div>
            </div>

            <div className="inspector-section">
              <div className="section-label">
                <span>Elevation Color Shift</span>
                <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                  {shiftDirectionLabel}
                </span>
              </div>
              <div className="ramp-preview" style={{ background: rampGradient }} aria-hidden="true" />

              <StudioSlider
                label="Elevation Shift"
                min={0}
                max={1}
                step={0.01}
                value={terrainStyle.darknessShift}
                displayValue={`${Math.round(terrainStyle.darknessShift * 100)}%`}
                onChange={(v) => onTerrainStyleChange({ darknessShift: v })}
              />
              <StudioSlider
                label="Color Curve (Gamma)"
                min={0.25}
                max={3.0}
                step={0.05}
                value={terrainStyle.colorGamma}
                displayValue={terrainStyle.colorGamma.toFixed(2)}
                onChange={(v) => onTerrainStyleChange({ colorGamma: v })}
              />
              <StudioSlider
                label="Hue Shift"
                min={-180}
                max={180}
                step={1}
                value={terrainStyle.colorHueShift}
                displayValue={`${Math.round(terrainStyle.colorHueShift)}°`}
                onChange={(v) => onTerrainStyleChange({ colorHueShift: v })}
              />
              <div className="check-row">
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={terrainStyle.invertElevation}
                    onChange={(e) => onTerrainStyleChange({ invertElevation: e.target.checked })}
                  />
                  Invert (Elevated = Darker)
                </label>
              </div>
            </div>

            <div className="inspector-section">
              <div className="section-label">
                <span>Contours &amp; Water</span>
              </div>
              <StudioSlider
                label="Contour Bands"
                min={0}
                max={10}
                step={1}
                value={terrainStyle.contourSteps}
                displayValue={terrainStyle.contourSteps < 2 ? 'Off' : `${terrainStyle.contourSteps}`}
                onChange={(v) => onTerrainStyleChange({ contourSteps: v < 2 ? 0 : v })}
              />
              <StudioSlider
                label="Contour Smoothness"
                min={0}
                max={1}
                step={0.02}
                value={terrainStyle.contourSmoothness ?? 0.68}
                displayValue={`${Math.round((terrainStyle.contourSmoothness ?? 0.68) * 100)}%`}
                onChange={(v) => onTerrainStyleChange({ contourSmoothness: v })}
              />
              <div className="section-label" style={{ marginTop: 6, marginBottom: 6 }}>
                <span>Contour Line Style</span>
              </div>
              <div className="theme-grid" role="group" aria-label="Contour line style" style={{ marginBottom: 8 }}>
                {(['dashed', 'solid', 'none'] as ContourLineStyle[]).map((ls) => (
                  <button
                    key={ls}
                    type="button"
                    className={`theme-btn${lineStyle === ls ? ' active' : ''}`}
                    onClick={() =>
                      onTerrainStyleChange({
                        contourLineStyle: ls,
                        showContourLines: ls !== 'none',
                      })
                    }
                  >
                    {ls === 'dashed' ? 'Dashed' : ls === 'solid' ? 'Solid' : 'Off'}
                  </button>
                ))}
              </div>
              {lineStyle === 'dashed' && (
                <StudioSlider
                  label="Dash Length"
                  min={6}
                  max={28}
                  step={1}
                  value={terrainStyle.contourDashLength ?? 14}
                  displayValue={`${Math.round(terrainStyle.contourDashLength ?? 14)} px`}
                  onChange={(v) => onTerrainStyleChange({ contourDashLength: v })}
                />
              )}
              {lineStyle !== 'none' && (
                <StudioSlider
                  label="Line Opacity"
                  min={0.05}
                  max={0.95}
                  step={0.02}
                  value={terrainStyle.contourOpacity}
                  displayValue={`${Math.round(terrainStyle.contourOpacity * 100)}%`}
                  onChange={(v) => onTerrainStyleChange({ contourOpacity: v })}
                />
              )}
              <StudioSlider
                label="Sea Level"
                min={elevMinLimit}
                max={Math.max(50, Math.round(elevMaxLimit * 0.6))}
                step={1}
                value={terrainStyle.seaLevel}
                displayValue={`${Math.round(terrainStyle.seaLevel)} m`}
                onChange={(v) => onTerrainStyleChange({ seaLevel: v })}
              />
              <StudioSlider
                label="Bathymetry Shelves"
                min={0}
                max={1}
                step={0.02}
                value={terrainStyle.bathymetryHalo}
                displayValue={`${Math.round(terrainStyle.bathymetryHalo * 100)}%`}
                onChange={(v) => onTerrainStyleChange({ bathymetryHalo: v })}
              />
            </div>

            <div className="inspector-section">
              <div className="section-label">
                <span>Palette Swatches</span>
              </div>
              <div className="color-row">
                <label className="color-swatch-label">
                  Flat Land
                  <input
                    type="color"
                    value={terrainStyle.landLowColor}
                    onChange={(e) => onTerrainStyleChange({ landLowColor: e.target.value })}
                  />
                </label>
                <label className="color-swatch-label">
                  Elevated
                  <input
                    type="color"
                    value={terrainStyle.landHighColor}
                    onChange={(e) => onTerrainStyleChange({ landHighColor: e.target.value })}
                  />
                </label>
                <label className="color-swatch-label">
                  Deep Water
                  <input
                    type="color"
                    value={terrainStyle.waterDeepColor}
                    onChange={(e) => onTerrainStyleChange({ waterDeepColor: e.target.value })}
                  />
                </label>
              </div>
            </div>

            <div className="inspector-section">
              <div className="section-label">
                <span>Canvas Size</span>
                <span className="tabular" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                  Drag edge handles
                </span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 7 }}>
                <label className="color-swatch-label">
                  Width (px)
                  <input
                    type="number"
                    min={MIN_MAP_SIZE}
                    max={MAX_MAP_SIZE}
                    step={64}
                    className="text-input tabular"
                    value={Math.round(project.width)}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      if (Number.isFinite(val)) {
                        onResizeCanvas(
                          Math.max(MIN_MAP_SIZE, Math.min(MAX_MAP_SIZE, val)),
                          project.height
                        );
                      }
                    }}
                  />
                </label>
                <label className="color-swatch-label">
                  Height (px)
                  <input
                    type="number"
                    min={MIN_MAP_SIZE}
                    max={MAX_MAP_SIZE}
                    step={64}
                    className="text-input tabular"
                    value={Math.round(project.height)}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      if (Number.isFinite(val)) {
                        onResizeCanvas(
                          project.width,
                          Math.max(MIN_MAP_SIZE, Math.min(MAX_MAP_SIZE, val))
                        );
                      }
                    }}
                  />
                </label>
              </div>
              <div className="chip-grid-3">
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() => onResizeCanvas(2048, 2048)}
                >
                  2048²
                </button>
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() => onResizeCanvas(3072, 2048)}
                >
                  3072×2048
                </button>
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() => onResizeCanvas(4096, 4096)}
                >
                  4096²
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            {tool === 'deform' && (
              <div className="inspector-section">
                <div className="section-label">
                  <span>Road Deform Tool</span>
                </div>
                <div className="chip-grid-2" style={{ marginBottom: 10 }}>
                  <button
                    type="button"
                    className={`chip-btn${deformMode === 'bend' ? ' active' : ''}`}
                    onClick={() => onDeformModeChange('bend')}
                  >
                    Bend Line
                  </button>
                  <button
                    type="button"
                    className={`chip-btn${deformMode === 'sculpt' ? ' active' : ''}`}
                    onClick={() => onDeformModeChange('sculpt')}
                  >
                    Sculpt Brush
                  </button>
                </div>
                {deformMode === 'sculpt' ? (
                  <StudioSlider
                    label="Brush Radius"
                    min={30}
                    max={280}
                    step={5}
                    value={sculptRadius}
                    displayValue={`${Math.round(sculptRadius)} px`}
                    onChange={onSculptRadiusChange}
                  />
                ) : (
                  <p style={{ margin: 0, fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    Hover anywhere along a road and drag to pull a smooth curve — just like line
                    tracing. Double-click any node to switch between sharp corner and smooth curve.
                  </p>
                )}
              </div>
            )}

            {tool === 'road' && (
              <div className="inspector-section">
                <div className="section-label">
                  <span>New Road Tier</span>
                </div>
                <div className="chip-grid-3">
                  {ROAD_TIERS.map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      className={`chip-btn${activeRoadTier === tier ? ' active' : ''}`}
                      onClick={() => onActiveRoadTierChange(tier)}
                    >
                      {ROAD_TIER_DEFAULTS[tier].shortTag}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {tool === 'building' && (
              <div className="inspector-section">
                <div className="section-label">
                  <span>Building Draw Mode</span>
                </div>
                <div className="chip-grid-2">
                  <button
                    type="button"
                    className={`chip-btn${buildingDrawMode === 'rect' ? ' active' : ''}`}
                    onClick={() => onBuildingDrawModeChange('rect')}
                  >
                    Drag Rectangle
                  </button>
                  <button
                    type="button"
                    className={`chip-btn${buildingDrawMode === 'poly' ? ' active' : ''}`}
                    onClick={() => onBuildingDrawModeChange('poly')}
                  >
                    Click Polygon
                  </button>
                </div>
              </div>
            )}

            {tool === 'zone' && (
              <div className="inspector-section">
                <div className="section-label">
                  <span>Block Out Zone (Industrial / City)</span>
                </div>
                <div className="chip-grid-3" style={{ marginBottom: 10 }}>
                  {ZONE_KINDS.map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      className={`chip-btn${activeZoneKind === kind ? ' active' : ''}`}
                      onClick={() => onActiveZoneKindChange(kind)}
                    >
                      {ZONE_KIND_DEFAULTS[kind].shortTag}
                    </button>
                  ))}
                </div>
                <div className="chip-grid-2">
                  <button
                    type="button"
                    className={`chip-btn${zoneDrawMode === 'rect' ? ' active' : ''}`}
                    onClick={() => onZoneDrawModeChange('rect')}
                  >
                    Drag Rectangle
                  </button>
                  <button
                    type="button"
                    className={`chip-btn${zoneDrawMode === 'poly' ? ' active' : ''}`}
                    onClick={() => onZoneDrawModeChange('poly')}
                  >
                    Click Polygon
                  </button>
                </div>
              </div>
            )}

            {tool === 'terrain' && (
              <div className="inspector-section">
                <div className="section-label">
                  <span>Terrain Sculpt Brush</span>
                </div>
                <div className="chip-grid-2" style={{ marginBottom: 10 }}>
                  {(['raise', 'lower', 'flatten', 'smooth'] as TerrainBrushMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`chip-btn${terrainBrushMode === m ? ' active' : ''}`}
                      onClick={() => onTerrainBrushModeChange(m)}
                    >
                      {m === 'raise' ? 'Raise Hills' : m === 'lower' ? 'Lower / Water' : m === 'flatten' ? 'Flatten' : 'Smooth'}
                    </button>
                  ))}
                </div>
                <StudioSlider
                  label="Brush Radius"
                  min={40}
                  max={360}
                  step={5}
                  value={terrainBrushRadius}
                  displayValue={`${Math.round(terrainBrushRadius)} px`}
                  onChange={onTerrainBrushRadiusChange}
                />
                <StudioSlider
                  label="Brush Strength"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={terrainBrushStrength}
                  displayValue={`${Math.round(terrainBrushStrength * 100)}%`}
                  onChange={onTerrainBrushStrengthChange}
                />
                <button
                  type="button"
                  className="secondary-action-btn"
                  style={{ width: '100%', fontSize: 11.5, marginTop: 8 }}
                  onClick={onResetFlatTerrain}
                >
                  Reset to Flat Land
                </button>
                <p style={{ margin: '8px 0 0', fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                  Paint directly on the map to raise smooth elevation plateaus with dashed contours,
                  or paint below sea level with <strong>Lower / Water</strong> to carve coastlines.
                </p>
              </div>
            )}

            {tool === 'water' && (
              <div className="inspector-section">
                <div className="section-label">
                  <span>Water Body Type</span>
                </div>
                <div className="chip-grid-2">
                  <button
                    type="button"
                    className={`chip-btn${activeWaterKind === 'river' ? ' active' : ''}`}
                    onClick={() => onActiveWaterKindChange('river')}
                  >
                    River Path
                  </button>
                  <button
                    type="button"
                    className={`chip-btn${activeWaterKind === 'lake' ? ' active' : ''}`}
                    onClick={() => onActiveWaterKindChange('lake')}
                  >
                    Lake Polygon
                  </button>
                </div>
              </div>
            )}

            {selectedZone && (
              <div className="inspector-section">
                <div className="section-label">
                  <span>Selected Zone</span>
                  <span className="layer-tag">{ZONE_KIND_DEFAULTS[selectedZone.kind].shortTag}</span>
                </div>
                <input
                  type="text"
                  className="text-input"
                  style={{ width: '100%', marginBottom: 8 }}
                  aria-label="Zone name"
                  value={selectedZone.name}
                  onChange={(e) => onUpdateZone(selectedZone.id, { name: e.target.value })}
                />
                <div className="chip-grid-3" style={{ marginBottom: 10 }}>
                  {ZONE_KINDS.map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      className={`chip-btn${selectedZone.kind === kind ? ' active' : ''}`}
                      onClick={() => onUpdateZone(selectedZone.id, { kind })}
                    >
                      {ZONE_KIND_DEFAULTS[kind].shortTag}
                    </button>
                  ))}
                </div>
                <div className="check-row" style={{ marginBottom: 10 }}>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={selectedZone.smooth}
                      onChange={(e) => onUpdateZone(selectedZone.id, { smooth: e.target.checked })}
                    />
                    Smooth rounded corners
                  </label>
                </div>
                <OsmBlacklistActions
                  categoryKey={`zone:${selectedZone.kind}`}
                  categoryLabel={ZONE_KIND_DEFAULTS[selectedZone.kind].label}
                  osmTag={selectedZone.osmTag}
                  osmBlacklist={osmBlacklist}
                  onToggleBlacklistRule={onToggleBlacklistRule}
                  onRemoveMatchingFromMap={onRemoveMatchingFromMap}
                />
                <button
                  type="button"
                  className="danger-action-btn"
                  style={{ width: '100%' }}
                  onClick={onDeleteSelected}
                >
                  <Trash2 size={12} /> Delete Zone
                </button>
              </div>
            )}

            {selectedRoad && (
              <div className="inspector-section">
                <div className="section-label">
                  <span>Selected Road</span>
                  <span className="layer-tag">{selectedRoad.nodes.length} pts</span>
                </div>
                <input
                  type="text"
                  className="text-input"
                  style={{ width: '100%', marginBottom: 8 }}
                  aria-label="Road name"
                  value={selectedRoad.name}
                  onChange={(e) => onUpdateRoad(selectedRoad.id, { name: e.target.value })}
                />
                <div className="chip-grid-3" style={{ marginBottom: 10 }}>
                  {ROAD_TIERS.map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      className={`chip-btn${selectedRoad.tier === tier ? ' active' : ''}`}
                      onClick={() =>
                        onUpdateRoad(selectedRoad.id, {
                          tier,
                          width: ROAD_TIER_DEFAULTS[tier].width,
                          dual: ROAD_TIER_DEFAULTS[tier].dual,
                        })
                      }
                    >
                      {ROAD_TIER_DEFAULTS[tier].shortTag}
                    </button>
                  ))}
                </div>
                <StudioSlider
                  label="Width"
                  min={2}
                  max={38}
                  step={0.5}
                  value={selectedRoad.width}
                  displayValue={`${selectedRoad.width.toFixed(1)} px`}
                  onChange={(v) => onUpdateRoad(selectedRoad.id, { width: v })}
                />
                <StudioSlider
                  label="Curve Smoothness"
                  min={0}
                  max={1}
                  step={0.02}
                  value={selectedRoad.tension}
                  displayValue={`${Math.round(selectedRoad.tension * 100)}%`}
                  onChange={(v) => onUpdateRoad(selectedRoad.id, { tension: v })}
                />
                <div className="check-row" style={{ marginBottom: 10 }}>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={selectedRoad.dual}
                      onChange={(e) => onUpdateRoad(selectedRoad.id, { dual: e.target.checked })}
                    />
                    Dual carriageway median
                  </label>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5, marginBottom: 6 }}>
                  <button
                    type="button"
                    className="secondary-action-btn"
                    style={{ fontSize: 11, padding: '5px 6px' }}
                    onClick={() => onSubdivideRoad(selectedRoad.id)}
                  >
                    <Sparkles size={12} /> Subdivide
                  </button>
                  <button
                    type="button"
                    className="secondary-action-btn"
                    style={{ fontSize: 11, padding: '5px 6px' }}
                    onClick={() => onSimplifyRoad(selectedRoad.id)}
                  >
                    <Scissors size={12} /> Simplify
                  </button>
                </div>

                {selection.nodeIndex !== null && selectedRoad.nodes[selection.nodeIndex] && (
                  <button
                    type="button"
                    className="secondary-action-btn"
                    style={{ width: '100%', fontSize: 11, marginBottom: 6 }}
                    onClick={() => onToggleRoadNodeCorner(selectedRoad.id, selection.nodeIndex!)}
                  >
                    Node #{selection.nodeIndex + 1}:{' '}
                    {selectedRoad.nodes[selection.nodeIndex].corner ? 'Sharp → Smooth' : 'Smooth → Sharp'}
                  </button>
                )}

                <OsmBlacklistActions
                  categoryKey={`road:${selectedRoad.tier}`}
                  categoryLabel={ROAD_TIER_DEFAULTS[selectedRoad.tier].label}
                  osmTag={selectedRoad.osmTag}
                  osmBlacklist={osmBlacklist}
                  onToggleBlacklistRule={onToggleBlacklistRule}
                  onRemoveMatchingFromMap={onRemoveMatchingFromMap}
                />
                <button
                  type="button"
                  className="danger-action-btn"
                  style={{ width: '100%' }}
                  onClick={onDeleteSelected}
                >
                  <Trash2 size={12} /> Delete Road
                </button>
              </div>
            )}

            {selectedBuilding && (
              <div className="inspector-section">
                <div className="section-label">
                  <span>Selected Building</span>
                </div>
                <input
                  type="text"
                  className="text-input"
                  style={{ width: '100%', marginBottom: 8 }}
                  aria-label="Building name"
                  value={selectedBuilding.name}
                  onChange={(e) => onUpdateBuilding(selectedBuilding.id, { name: e.target.value })}
                />
                <StudioSlider
                  label="Roof Shade"
                  min={0.1}
                  max={1}
                  step={0.02}
                  value={selectedBuilding.shade}
                  displayValue={`${Math.round(selectedBuilding.shade * 100)}%`}
                  onChange={(v) => onUpdateBuilding(selectedBuilding.id, { shade: v })}
                />
                <div className="check-row" style={{ marginTop: 8, marginBottom: 8 }}>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedBuilding.accent)}
                      onChange={(e) => onUpdateBuilding(selectedBuilding.id, { accent: e.target.checked })}
                    />
                    Landmark accent tint
                  </label>
                </div>
                <OsmBlacklistActions
                  categoryKey="building"
                  categoryLabel="Buildings"
                  osmTag={selectedBuilding.osmTag}
                  osmBlacklist={osmBlacklist}
                  onToggleBlacklistRule={onToggleBlacklistRule}
                  onRemoveMatchingFromMap={onRemoveMatchingFromMap}
                />
                <button
                  type="button"
                  className="danger-action-btn"
                  style={{ width: '100%', marginTop: 10 }}
                  onClick={onDeleteSelected}
                >
                  <Trash2 size={12} /> Delete Building
                </button>
              </div>
            )}

            {selectedWater && (
              <div className="inspector-section">
                <div className="section-label">
                  <span>Selected Water</span>
                </div>
                <input
                  type="text"
                  className="text-input"
                  style={{ width: '100%', marginBottom: 8 }}
                  aria-label="Water name"
                  value={selectedWater.name}
                  onChange={(e) => onUpdateWater(selectedWater.id, { name: e.target.value })}
                />
                <div className="chip-grid-2" style={{ marginBottom: 10 }}>
                  <button
                    type="button"
                    className={`chip-btn${selectedWater.kind === 'river' ? ' active' : ''}`}
                    onClick={() => onUpdateWater(selectedWater.id, { kind: 'river' })}
                  >
                    River
                  </button>
                  <button
                    type="button"
                    className={`chip-btn${selectedWater.kind === 'lake' ? ' active' : ''}`}
                    onClick={() => onUpdateWater(selectedWater.id, { kind: 'lake' })}
                  >
                    Lake
                  </button>
                </div>
                {selectedWater.kind === 'river' && (
                  <StudioSlider
                    label="River Width"
                    min={8}
                    max={140}
                    step={2}
                    value={selectedWater.width}
                    displayValue={`${Math.round(selectedWater.width)} px`}
                    onChange={(v) => onUpdateWater(selectedWater.id, { width: v })}
                  />
                )}
                <OsmBlacklistActions
                  categoryKey={`water:${selectedWater.kind}`}
                  categoryLabel={selectedWater.kind === 'lake' ? 'Lakes' : 'Rivers'}
                  osmTag={selectedWater.osmTag}
                  osmBlacklist={osmBlacklist}
                  onToggleBlacklistRule={onToggleBlacklistRule}
                  onRemoveMatchingFromMap={onRemoveMatchingFromMap}
                />
                <button
                  type="button"
                  className="danger-action-btn"
                  style={{ width: '100%', marginTop: 10 }}
                  onClick={onDeleteSelected}
                >
                  <Trash2 size={12} /> Delete Water Body
                </button>
              </div>
            )}

            {!selectedRoad && !selectedBuilding && !selectedZone && !selectedWater && tool !== 'deform' && tool !== 'road' && tool !== 'building' && tool !== 'zone' && tool !== 'water' && tool !== 'terrain' && (
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5, paddingTop: 6 }}>
                Click any road, building, zone, or river on the map to edit it — switch to{' '}
                <strong>Deform (D)</strong> to pull smooth curves, or <strong>Zone (Z)</strong> to
                block out industrial and city districts.
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
