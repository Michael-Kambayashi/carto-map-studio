import { useRef, useState } from 'react';
import {
  Ban,
  Eye,
  EyeOff,
  Globe,
  Grid,
  Home,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  Mountain,
  Plus,
  Route,
  Search,
  Trash2,
  Upload,
  Waves,
  X,
} from 'lucide-react';
import {
  formatBlacklistRule,
  OSM_FEATURE_CATEGORIES,
  ROAD_TIER_DEFAULTS,
  ZONE_KIND_DEFAULTS,
  type LayerVisibility,
  type MapProject,
  type SelectionState,
} from '../engine/MapSchema';
import {
  parseLocationInput,
  searchPlaces,
  type PlaceSearchResult,
} from '../engine/GeoFetcher';
import { StudioSlider } from './StudioSlider';

interface LayersSidebarProps {
  tab: 'layers' | 'world';
  onTabChange: (tab: 'layers' | 'world') => void;
  project: MapProject;
  selection: SelectionState;
  onSelectFeature: (kind: 'road' | 'building' | 'zone' | 'water', id: string) => void;
  onToggleFeatureVisibility: (kind: 'road' | 'building' | 'zone' | 'water', id: string) => void;
  onDeleteFeature: (kind: 'road' | 'building' | 'zone' | 'water', id: string) => void;
  onClearLayer: (kind: 'road' | 'building' | 'zone' | 'water') => void;
  onToggleBaseLayer: (key: keyof LayerVisibility) => void;
  onStartDraw: (kind: 'road' | 'building' | 'zone' | 'water') => void;
  onOpenTrace: () => void;
  onImportOsmFile: (file: File) => void;
  onFetchElevationForBounds?: () => void;
  onNewBlankMap: () => void;
  onLoadLocation: (lat: number, lon: number, label: string, spanKm: number, importOsm: boolean) => void;
  onUploadHeightmap: (file: File) => void;
  inspectOnHover: boolean;
  onToggleInspectOnHover: () => void;
  osmBlacklist: string[];
  onToggleBlacklistRule: (rule: string) => void;
  onAddBlacklistRule: (raw: string) => void;
  onClearBlacklist: () => void;
  worldLoading: boolean;
  worldStatus: string | null;
  worldStatusKind: 'info' | 'warn' | 'error';
}

export function LayersSidebar({
  tab,
  onTabChange,
  project,
  selection,
  onSelectFeature,
  onToggleFeatureVisibility,
  onDeleteFeature,
  onClearLayer,
  onToggleBaseLayer,
  onStartDraw,
  onOpenTrace,
  onImportOsmFile,
  onFetchElevationForBounds,
  onNewBlankMap,
  onLoadLocation,
  onUploadHeightmap,
  inspectOnHover,
  onToggleInspectOnHover,
  osmBlacklist,
  onToggleBlacklistRule,
  onAddBlacklistRule,
  onClearBlacklist,
  worldLoading,
  worldStatus,
  worldStatusKind,
}: LayersSidebarProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [spanKm, setSpanKm] = useState(6);
  const [importOsm, setImportOsm] = useState(true);
  const [tagRuleInput, setTagRuleInput] = useState('');
  const hmFileRef = useRef<HTMLInputElement>(null);
  const osmFileRef = useRef<HTMLInputElement>(null);

  const blacklistSet = new Set(osmBlacklist.map((r) => r.toLowerCase()));
  const customTagRules = osmBlacklist.filter((r) => r.toLowerCase().startsWith('osm:'));

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const raw = query.trim();
    if (!raw) return;

    const direct = parseLocationInput(raw);
    if (direct) {
      const targetSpan = direct.spanKm ?? spanKm;
      if (direct.spanKm) setSpanKm(direct.spanKm);
      setResults([]);
      setSearchError(null);
      onLoadLocation(direct.lat, direct.lon, direct.label, targetSpan, importOsm);
      return;
    }

    setSearching(true);
    setSearchError(null);
    try {
      const list = await searchPlaces(raw);
      setResults(list);
      if (list.length === 0) setSearchError('No matching places found.');
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setSearching(false);
    }
  };

  return (
    <aside className="floating-card left-sidebar" aria-label="Layers and world heightmaps">
      <div className="segmented-tabs" role="tablist" aria-label="Sidebar panel">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'layers'}
          className="seg-tab"
          onClick={() => onTabChange('layers')}
        >
          Layers
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'world'}
          className="seg-tab"
          onClick={() => onTabChange('world')}
        >
          World
        </button>
      </div>

      {tab === 'layers' ? (
        <>
          <div className="sidebar-action-bar">
            <button
              type="button"
              className="secondary-action-btn"
              style={{ fontSize: 11.5, padding: '5px 8px' }}
              onClick={onOpenTrace}
            >
              <ImagePlus size={13} />
              Trace Image
            </button>
            <button
              type="button"
              className="secondary-action-btn"
              style={{ fontSize: 11.5, padding: '5px 7px' }}
              title="Open real-world heightmaps"
              onClick={() => onTabChange('world')}
            >
              <Globe size={13} />
            </button>
          </div>

          <div className="sidebar-list studio-scroll">
            {/* Base Layers */}
            <div className="group-block">
              <div className="group-header">
                <span className="group-title">Base Layers</span>
              </div>
              <div className="layer-row">
                <button
                  type="button"
                  className="layer-row-main"
                  onClick={() => onToggleBaseLayer('terrain')}
                >
                  <Mountain size={12} />
                  <span className="layer-name-text">Terrain Heightmap</span>
                </button>
                <button
                  type="button"
                  className={`icon-btn${project.layers.terrain ? '' : ' muted'}`}
                  aria-label="Toggle terrain visibility"
                  onClick={() => onToggleBaseLayer('terrain')}
                >
                  {project.layers.terrain ? <Eye size={13} /> : <EyeOff size={13} />}
                </button>
              </div>
              <div className="layer-row">
                <button
                  type="button"
                  className="layer-row-main"
                  onClick={() => onToggleBaseLayer('grid')}
                >
                  <Grid size={12} />
                  <span className="layer-name-text">Grid &amp; Scale Bar</span>
                </button>
                <button
                  type="button"
                  className={`icon-btn${project.layers.grid ? '' : ' muted'}`}
                  aria-label="Toggle grid visibility"
                  onClick={() => onToggleBaseLayer('grid')}
                >
                  {project.layers.grid ? <Eye size={13} /> : <EyeOff size={13} />}
                </button>
              </div>
              {project.referenceImage.dataUrl && (
                <div className="layer-row">
                  <button
                    type="button"
                    className="layer-row-main"
                    onClick={() => onToggleBaseLayer('reference')}
                  >
                    <ImageIcon size={12} />
                    <span className="layer-name-text">Reference Image</span>
                  </button>
                  <button
                    type="button"
                    className={`icon-btn${project.layers.reference ? '' : ' muted'}`}
                    aria-label="Toggle reference image"
                    onClick={() => onToggleBaseLayer('reference')}
                  >
                    {project.layers.reference ? <Eye size={13} /> : <EyeOff size={13} />}
                  </button>
                </div>
              )}
            </div>

            {/* Roads */}
            <div className="group-block">
              <div className="group-header">
                <span className="group-title">
                  <Route size={12} /> Roads
                  <span className="group-count">{project.roads.length}</span>
                </span>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  {project.roads.length > 0 && (
                    <button
                      type="button"
                      className="mini-new-btn"
                      style={{ color: 'var(--danger)', borderColor: '#fecaca', background: '#fef2f2' }}
                      title="Delete all roads (undoable with Ctrl+Z)"
                      onClick={() => onClearLayer('road')}
                    >
                      <Trash2 size={10} /> Clear
                    </button>
                  )}
                  <button type="button" className="mini-new-btn" onClick={() => onStartDraw('road')}>
                    <Plus size={11} /> New
                  </button>
                </div>
              </div>
              {project.roads.slice(0, 80).map((r) => {
                const active = selection.kind === 'road' && selection.id === r.id;
                return (
                  <div key={r.id} className={`layer-row${active ? ' active' : ''}`}>
                    <button
                      type="button"
                      className="layer-row-main"
                      onClick={() => onSelectFeature('road', r.id)}
                    >
                      <span className="layer-name-text">{r.name}</span>
                      <span className="layer-tag">{ROAD_TIER_DEFAULTS[r.tier].shortTag}</span>
                    </button>
                    <div className="layer-actions">
                      <button
                        type="button"
                        className={`icon-btn${r.visible ? '' : ' muted'}`}
                        aria-label={`Toggle ${r.name}`}
                        onClick={() => onToggleFeatureVisibility('road', r.id)}
                      >
                        {r.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                      </button>
                      <button
                        type="button"
                        className="icon-btn danger-icon"
                        aria-label={`Delete ${r.name}`}
                        onClick={() => onDeleteFeature('road', r.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
              {project.roads.length > 80 && (
                <p style={{ margin: '4px 6px', fontSize: 10.5, color: 'var(--text-muted)' }}>
                  + {project.roads.length - 80} more roads on canvas
                </p>
              )}
            </div>

            {/* Buildings */}
            <div className="group-block">
              <div className="group-header">
                <span className="group-title">
                  <Home size={12} /> Houses
                  <span className="group-count">{project.buildings.length}</span>
                </span>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  {project.buildings.length > 0 && (
                    <button
                      type="button"
                      className="mini-new-btn"
                      style={{ color: 'var(--danger)', borderColor: '#fecaca', background: '#fef2f2' }}
                      title="Delete all houses (undoable with Ctrl+Z)"
                      onClick={() => onClearLayer('building')}
                    >
                      <Trash2 size={10} /> Clear
                    </button>
                  )}
                  <button type="button" className="mini-new-btn" onClick={() => onStartDraw('building')}>
                    <Plus size={11} /> New
                  </button>
                </div>
              </div>
              {project.buildings.slice(0, 60).map((b) => {
                const active = selection.kind === 'building' && selection.id === b.id;
                return (
                  <div key={b.id} className={`layer-row${active ? ' active' : ''}`}>
                    <button
                      type="button"
                      className="layer-row-main"
                      onClick={() => onSelectFeature('building', b.id)}
                    >
                      <span className="layer-name-text">{b.name}</span>
                    </button>
                    <div className="layer-actions">
                      <button
                        type="button"
                        className={`icon-btn${b.visible ? '' : ' muted'}`}
                        aria-label={`Toggle ${b.name}`}
                        onClick={() => onToggleFeatureVisibility('building', b.id)}
                      >
                        {b.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                      </button>
                      <button
                        type="button"
                        className="icon-btn danger-icon"
                        aria-label={`Delete ${b.name}`}
                        onClick={() => onDeleteFeature('building', b.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
              {project.buildings.length > 60 && (
                <p style={{ margin: '4px 6px', fontSize: 10.5, color: 'var(--text-muted)' }}>
                  + {project.buildings.length - 60} more buildings on canvas
                </p>
              )}
            </div>

            {/* Zones */}
            <div className="group-block">
              <div className="group-header">
                <span className="group-title">
                  <Layers size={12} /> Zones
                  <span className="group-count">{project.zones.length}</span>
                </span>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  {project.zones.length > 0 && (
                    <button
                      type="button"
                      className="mini-new-btn"
                      style={{ color: 'var(--danger)', borderColor: '#fecaca', background: '#fef2f2' }}
                      title="Delete all zones (undoable with Ctrl+Z)"
                      onClick={() => onClearLayer('zone')}
                    >
                      <Trash2 size={10} /> Clear
                    </button>
                  )}
                  <button type="button" className="mini-new-btn" onClick={() => onStartDraw('zone')}>
                    <Plus size={11} /> New
                  </button>
                </div>
              </div>
              {project.zones.map((z) => {
                const active = selection.kind === 'zone' && selection.id === z.id;
                return (
                  <div key={z.id} className={`layer-row${active ? ' active' : ''}`}>
                    <button
                      type="button"
                      className="layer-row-main"
                      onClick={() => onSelectFeature('zone', z.id)}
                    >
                      <span className="layer-name-text">{z.name}</span>
                      <span className="layer-tag">{ZONE_KIND_DEFAULTS[z.kind].shortTag}</span>
                    </button>
                    <div className="layer-actions">
                      <button
                        type="button"
                        className={`icon-btn${z.visible ? '' : ' muted'}`}
                        aria-label={`Toggle ${z.name}`}
                        onClick={() => onToggleFeatureVisibility('zone', z.id)}
                      >
                        {z.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                      </button>
                      <button
                        type="button"
                        className="icon-btn danger-icon"
                        aria-label={`Delete ${z.name}`}
                        onClick={() => onDeleteFeature('zone', z.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Water */}
            <div className="group-block">
              <div className="group-header">
                <span className="group-title">
                  <Waves size={12} /> Water
                  <span className="group-count">{project.water.length}</span>
                </span>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  {project.water.length > 0 && (
                    <button
                      type="button"
                      className="mini-new-btn"
                      style={{ color: 'var(--danger)', borderColor: '#fecaca', background: '#fef2f2' }}
                      title="Delete all water bodies (undoable with Ctrl+Z)"
                      onClick={() => onClearLayer('water')}
                    >
                      <Trash2 size={10} /> Clear
                    </button>
                  )}
                  <button type="button" className="mini-new-btn" onClick={() => onStartDraw('water')}>
                    <Plus size={11} /> New
                  </button>
                </div>
              </div>
              {project.water.map((w) => {
                const active = selection.kind === 'water' && selection.id === w.id;
                return (
                  <div key={w.id} className={`layer-row${active ? ' active' : ''}`}>
                    <button
                      type="button"
                      className="layer-row-main"
                      onClick={() => onSelectFeature('water', w.id)}
                    >
                      <span className="layer-name-text">{w.name}</span>
                      <span className="layer-tag">{w.kind === 'lake' ? 'LAKE' : 'RVR'}</span>
                    </button>
                    <div className="layer-actions">
                      <button
                        type="button"
                        className={`icon-btn${w.visible ? '' : ' muted'}`}
                        aria-label={`Toggle ${w.name}`}
                        onClick={() => onToggleFeatureVisibility('water', w.id)}
                      >
                        {w.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                      </button>
                      <button
                        type="button"
                        className="icon-btn danger-icon"
                        aria-label={`Delete ${w.name}`}
                        onClick={() => onDeleteFeature('water', w.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      ) : (
        <div className="sidebar-list studio-scroll" style={{ padding: '10px 10px 14px' }}>
          <form onSubmit={handleSearch} className="search-row">
            <input
              type="search"
              className="text-input"
              placeholder="City, lat,lon, or Google Maps URL"
              aria-label="Search real-world place or paste Google Maps URL"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button
              type="submit"
              className="secondary-action-btn"
              style={{ padding: '0 8px' }}
              disabled={searching}
              aria-label="Search location"
            >
              <Search size={13} />
            </button>
          </form>

          <StudioSlider
            label="Area Span"
            min={1}
            max={40}
            step={0.5}
            value={spanKm}
            displayValue={`${spanKm} km`}
            onChange={setSpanKm}
          />

          <div className="check-row" style={{ marginBottom: 10 }}>
            <label className="check-label">
              <input
                type="checkbox"
                checked={importOsm}
                onChange={(e) => setImportOsm(e.target.checked)}
              />
              Import OSM roads &amp; houses
            </label>
          </div>

          {searchError && (
            <div className="status-banner error" style={{ marginBottom: 8 }}>
              {searchError}
            </div>
          )}

          {results.length > 0 && (
            <div className="group-block">
              <div className="group-header">
                <span className="group-title">Search Results</span>
              </div>
              {results.map((r, idx) => (
                <button
                  key={`${r.lat}_${r.lon}_${idx}`}
                  type="button"
                  className="preset-card"
                  disabled={worldLoading}
                  onClick={() =>
                    onLoadLocation(
                      r.lat,
                      r.lon,
                      r.displayName.split(',')[0] || 'Selected Area',
                      spanKm,
                      importOsm
                    )
                  }
                >
                  <span className="preset-card-title">{r.displayName.split(',')[0]}</span>
                  <span className="preset-card-sub">
                    {r.displayName.split(',').slice(1, 3).join(',').trim() ||
                      `${r.lat.toFixed(3)}, ${r.lon.toFixed(3)}`}
                  </span>
                </button>
              ))}
            </div>
          )}

          {worldStatus && (
            <div className={`status-banner ${worldStatusKind}`} style={{ marginBottom: 10 }}>
              {worldStatus}
            </div>
          )}

          <div className="group-block">
            <div className="group-header">
              <span className="group-title">OpenStreetMap File</span>
            </div>
            <button
              type="button"
              className="secondary-action-btn"
              style={{ width: '100%' }}
              onClick={() => osmFileRef.current?.click()}
            >
              <Upload size={13} />
              Import .osm File
            </button>
            <input
              ref={osmFileRef}
              type="file"
              accept=".osm,.xml"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportOsmFile(file);
                e.target.value = '';
              }}
            />
            {project.heightmap?.bounds && onFetchElevationForBounds && (
              <button
                type="button"
                className="secondary-action-btn"
                style={{ width: '100%', marginTop: 6, fontSize: 11.5 }}
                disabled={worldLoading}
                onClick={onFetchElevationForBounds}
              >
                <Mountain size={13} />
                Fetch Elevation for Bounds
              </button>
            )}
          </div>

          <div className="group-block">
            <div className="group-header">
              <span className="group-title">
                <Ban size={12} /> OSM Blacklist
                {osmBlacklist.length > 0 && <span className="group-count">{osmBlacklist.length}</span>}
              </span>
              {osmBlacklist.length > 0 && (
                <button
                  type="button"
                  className="mini-new-btn"
                  style={{ color: 'var(--danger)', borderColor: '#fecaca', background: '#fef2f2' }}
                  onClick={onClearBlacklist}
                >
                  Clear
                </button>
              )}
            </div>
            <div className="check-row" style={{ marginTop: 2, marginBottom: 8 }}>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={inspectOnHover}
                  onChange={onToggleInspectOnHover}
                />
                Inspect feature type on hover (I)
              </label>
            </div>
            <div className="blacklist-grid" role="group" aria-label="OSM Import Blacklist categories">
              {OSM_FEATURE_CATEGORIES.map((cat) => {
                const active = blacklistSet.has(cat.key.toLowerCase());
                return (
                  <button
                    key={cat.key}
                    type="button"
                    className={`blacklist-chip${active ? ' active' : ''}`}
                    title={active ? `Unblock ${cat.label}` : `Blacklist ${cat.label} on future OSM imports`}
                    aria-pressed={active}
                    onClick={() => onToggleBlacklistRule(cat.key)}
                  >
                    {cat.shortTag}
                  </button>
                );
              })}
            </div>
            {customTagRules.length > 0 && (
              <div className="blacklist-tag-list">
                {customTagRules.map((rule) => (
                  <button
                    key={rule}
                    type="button"
                    className="blacklist-tag-pill"
                    title={`Remove ${formatBlacklistRule(rule)} from blacklist`}
                    onClick={() => onToggleBlacklistRule(rule)}
                  >
                    <span>{formatBlacklistRule(rule)}</span>
                    <X size={10} />
                  </button>
                ))}
              </div>
            )}
            <form
              className="search-row"
              style={{ marginTop: 8, marginBottom: 0 }}
              onSubmit={(e) => {
                e.preventDefault();
                if (!tagRuleInput.trim()) return;
                onAddBlacklistRule(tagRuleInput);
                setTagRuleInput('');
              }}
            >
              <input
                type="text"
                className="text-input"
                placeholder="Add tag e.g. natural=beach"
                aria-label="Add OSM tag to blacklist"
                value={tagRuleInput}
                onChange={(e) => setTagRuleInput(e.target.value)}
              />
              <button type="submit" className="secondary-action-btn" style={{ padding: '0 8px', fontSize: 11.5 }}>
                Add
              </button>
            </form>
          </div>

          <div className="group-block">
            <div className="group-header">
              <span className="group-title">Blank Canvas</span>
            </div>
            <button
              type="button"
              className="secondary-action-btn"
              style={{ width: '100%' }}
              onClick={onNewBlankMap}
            >
              <Mountain size={13} />
              New Blank Flat Map
            </button>
          </div>

          <div className="group-block">
            <div className="group-header">
              <span className="group-title">Custom Heightmap</span>
            </div>
            <button
              type="button"
              className="secondary-action-btn"
              style={{ width: '100%' }}
              onClick={() => hmFileRef.current?.click()}
            >
              <Upload size={13} />
              Upload Grayscale PNG / JPG
            </button>
            <input
              ref={hmFileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onUploadHeightmap(file);
                e.target.value = '';
              }}
            />
          </div>
        </div>
      )}
    </aside>
  );
}
