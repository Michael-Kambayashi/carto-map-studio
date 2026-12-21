import { useEffect, useRef } from 'react';
import {
  Download,
  Globe,
  Grid,
  Hand,
  HelpCircle,
  Home,
  ImagePlus,
  Info,
  Layers,
  Magnet,
  Maximize2,
  MousePointer2,
  Mountain,
  Redo2,
  Route,
  Spline,
  Undo2,
  Waves,
} from 'lucide-react';
import type { EditorTool } from '../engine/MapSchema';

interface TopToolbarProps {
  tool: EditorTool;
  onToolChange: (tool: EditorTool) => void;
  showGrid: boolean;
  onToggleGrid: () => void;
  showTerrain: boolean;
  onToggleTerrain: () => void;
  snapEnabled: boolean;
  onToggleSnap: () => void;
  inspectOnHover: boolean;
  onToggleInspectOnHover: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onFrame: () => void;
  onOpenWorld: () => void;
  onOpenTrace: () => void;
  onOpenExport: () => void;
  onOpenHelp: () => void;
  statusAnnouncement: string;
}

export function TopToolbar({
  tool,
  onToolChange,
  showGrid,
  onToggleGrid,
  showTerrain,
  onToggleTerrain,
  snapEnabled,
  onToggleSnap,
  inspectOnHover,
  onToggleInspectOnHover,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onFrame,
  onOpenWorld,
  onOpenTrace,
  onOpenExport,
  onOpenHelp,
  statusAnnouncement,
}: TopToolbarProps) {
  const toolbarRef = useRef<HTMLDivElement>(null);

  // Roving-tabindex fallback only when native focusgroup is unsupported.
  useEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar) return;
    if ('focusGroup' in HTMLElement.prototype) return;

    const getItems = () =>
      Array.from(toolbar.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));

    getItems().forEach((btn, idx) => {
      btn.tabIndex = idx === 0 ? 0 : -1;
    });

    const onKeyDown = (e: KeyboardEvent) => {
      const items = getItems();
      if (items.length === 0) return;
      const current = document.activeElement as HTMLButtonElement | null;
      const idx = current ? items.indexOf(current) : -1;
      if (idx === -1) return;

      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % items.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + items.length) % items.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = items.length - 1;
      else return;

      e.preventDefault();
      items[idx].tabIndex = -1;
      items[nextIdx].tabIndex = 0;
      items[nextIdx].focus();
    };

    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName !== 'BUTTON') return;
      getItems().forEach((btn) => {
        btn.tabIndex = btn === target ? 0 : -1;
      });
    };

    toolbar.addEventListener('keydown', onKeyDown);
    toolbar.addEventListener('focusin', onFocusIn);
    return () => {
      toolbar.removeEventListener('keydown', onKeyDown);
      toolbar.removeEventListener('focusin', onFocusIn);
    };
  }, []);

  const focusGroupAttrs = { focusgroup: 'toolbar wrap' } as Record<string, string>;

  return (
    <div className="top-toolbar-anchor">
      <div
        ref={toolbarRef}
        role="toolbar"
        aria-label="Map studio tools"
        className="studio-toolbar studio-scroll"
        {...focusGroupAttrs}
      >
        <div role="group" aria-label="History" className="toolbar-group">
          <button
            type="button"
            className="tb-btn icon-only"
            disabled={!canUndo}
            onClick={onUndo}
            aria-label="Undo (Ctrl+Z)"
            title="Undo (Ctrl+Z)"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            className="tb-btn icon-only"
            disabled={!canRedo}
            onClick={onRedo}
            aria-label="Redo (Ctrl+Y)"
            title="Redo (Ctrl+Y)"
          >
            <Redo2 size={14} />
          </button>
        </div>

        <span role="separator" aria-orientation="vertical" className="toolbar-sep" />

        <div role="group" aria-label="Drawing and editing tools" className="toolbar-group">
          <button
            type="button"
            className="tb-btn"
            aria-pressed={tool === 'select'}
            onClick={() => onToolChange('select')}
            title="Select & Move (V)"
          >
            <MousePointer2 size={13} />
            Select <span className="kbd-hint">V</span>
          </button>
          <button
            type="button"
            className="tb-btn"
            aria-pressed={tool === 'deform'}
            onClick={() => onToolChange('deform')}
            title="Drag & Deform Roads Smoothly (D)"
          >
            <Spline size={13} />
            Deform <span className="kbd-hint">D</span>
          </button>
          <button
            type="button"
            className="tb-btn"
            aria-pressed={tool === 'road'}
            onClick={() => onToolChange('road')}
            title="Draw Road Spline (R)"
          >
            <Route size={13} />
            Road <span className="kbd-hint">R</span>
          </button>
          <button
            type="button"
            className="tb-btn"
            aria-pressed={tool === 'building'}
            onClick={() => onToolChange('building')}
            title="Draw Building Footprint (H)"
          >
            <Home size={13} />
            House <span className="kbd-hint">H</span>
          </button>
          <button
            type="button"
            className="tb-btn"
            aria-pressed={tool === 'zone'}
            onClick={() => onToolChange('zone')}
            title="Block Out Industrial / City Zone (Z)"
          >
            <Layers size={13} />
            Zone <span className="kbd-hint">Z</span>
          </button>
          <button
            type="button"
            className="tb-btn"
            aria-pressed={tool === 'water'}
            onClick={() => onToolChange('water')}
            title="Draw River or Lake (W)"
          >
            <Waves size={13} />
            Water <span className="kbd-hint">W</span>
          </button>
          <button
            type="button"
            className="tb-btn"
            aria-pressed={tool === 'terrain'}
            onClick={() => onToolChange('terrain')}
            title="Sculpt Hills, Valleys & Water (E)"
          >
            <Mountain size={13} />
            Sculpt <span className="kbd-hint">E</span>
          </button>
          <button
            type="button"
            className="tb-btn icon-only"
            aria-pressed={tool === 'pan'}
            onClick={() => onToolChange('pan')}
            aria-label="Pan canvas"
            title="Pan canvas (or hold Space + drag)"
          >
            <Hand size={14} />
          </button>
        </div>

        <span role="separator" aria-orientation="vertical" className="toolbar-sep" />

        <div role="group" aria-label="View overlays" className="toolbar-group">
          <button
            type="button"
            className="tb-btn icon-only subtle-toggle"
            aria-pressed={showGrid}
            onClick={onToggleGrid}
            aria-label="Toggle Grid (G)"
            title="Toggle Grid (G)"
          >
            <Grid size={14} />
          </button>
          <button
            type="button"
            className="tb-btn icon-only subtle-toggle"
            aria-pressed={showTerrain}
            onClick={onToggleTerrain}
            aria-label="Toggle Terrain Heightmap (T)"
            title="Toggle Terrain Heightmap (T)"
          >
            <Mountain size={14} />
          </button>
          <button
            type="button"
            className="tb-btn icon-only subtle-toggle"
            aria-pressed={snapEnabled}
            onClick={onToggleSnap}
            aria-label="Toggle Snap (S)"
            title="Toggle Magnetic Snap (S)"
          >
            <Magnet size={14} />
          </button>
          <button
            type="button"
            className="tb-btn icon-only subtle-toggle"
            aria-pressed={inspectOnHover}
            onClick={onToggleInspectOnHover}
            aria-label="Inspect features on hover (I)"
            title="Inspect Feature Type on Hover (I)"
          >
            <Info size={14} />
          </button>
          <button
            type="button"
            className="tb-btn icon-only"
            onClick={onFrame}
            aria-label="Frame Map (F)"
            title="Fit map to view (F)"
          >
            <Maximize2 size={14} />
          </button>
        </div>

        <span role="separator" aria-orientation="vertical" className="toolbar-sep" />

        <div role="group" aria-label="Import and export" className="toolbar-group">
          <button
            type="button"
            className="tb-btn"
            onClick={onOpenWorld}
            title="Search real-world heightmaps (New York, Fuji, etc.)"
          >
            <Globe size={13} />
            World
          </button>
          <button
            type="button"
            className="tb-btn"
            onClick={onOpenTrace}
            title="Drop or pick an image to auto-generate roads & houses"
          >
            <ImagePlus size={13} />
            Trace
          </button>
          <button
            type="button"
            className="tb-btn accent-outline"
            onClick={onOpenExport}
            title="Export layered vector SVG, PNG, or GeoJSON"
          >
            <Download size={13} />
            SVG
          </button>
          <button
            type="button"
            className="tb-btn icon-only"
            onClick={onOpenHelp}
            aria-label="Shortcuts and help"
            title="Shortcuts & Help (?)"
          >
            <HelpCircle size={15} />
          </button>
        </div>
      </div>

      <p role="status" className="sr-only">
        {statusAnnouncement}
      </p>
    </div>
  );
}
