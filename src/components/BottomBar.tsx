import { Download, Eye, ZoomIn, ZoomOut } from 'lucide-react';
import type { DeformMode, EditorTool } from '../engine/MapSchema';
import { StudioSlider } from './StudioSlider';

interface BottomBarProps {
  cursorWorld: { x: number; y: number } | null;
  cursorElevation: number | null;
  tool: EditorTool;
  deformMode: DeformMode;
  roadCount: number;
  buildingCount: number;
  zoneCount: number;
  waterCount: number;
  zoom: number;
  onZoomChange: (zoom: number) => void;
  hasReference: boolean;
  referenceOpacity: number;
  referenceVisible: boolean;
  onReferenceOpacityChange: (val: number) => void;
  onToggleReference: () => void;
  onOpenExport: () => void;
}

function getToolHint(tool: EditorTool, deformMode: DeformMode): string {
  switch (tool) {
    case 'deform':
      return deformMode === 'bend'
        ? 'Hover any road and drag to bend it smoothly · Double-click node to toggle sharp/curve'
        : 'Drag across roads to sculpt them smoothly like clay · [ / ] changes brush size';
    case 'road':
      return 'Click points to trace a road · Hold Shift for straight angles · Double-click or Enter to finish';
    case 'building':
      return 'Drag rectangle (or click polygon corners in inspector) to place a building';
    case 'zone':
      return 'Click vertices (or drag rectangle) to block out an industrial / city zone · Enter to finish';
    case 'water':
      return 'Click points to trace a river or lake · Double-click or Enter to finish';
    case 'terrain':
      return 'Paint directly on the map to raise hills, carve valleys/water, or flatten · [ / ] changes brush';
    case 'pan':
      return 'Drag to pan · Scroll to zoom';
    default:
      return 'Click feature to select · Drag node or segment to reshape · Drop any image to auto-trace';
  }
}

export function BottomBar({
  cursorWorld,
  cursorElevation,
  tool,
  deformMode,
  roadCount,
  buildingCount,
  zoneCount,
  waterCount,
  zoom,
  onZoomChange,
  hasReference,
  referenceOpacity,
  referenceVisible,
  onReferenceOpacityChange,
  onToggleReference,
  onOpenExport,
}: BottomBarProps) {
  return (
    <footer className="bottom-bar" aria-label="Status and viewport controls">
      <div className="bottom-group">
        <span className="readout-pill tabular">
          <span>XY</span>{' '}
          {cursorWorld ? `${Math.round(cursorWorld.x)}, ${Math.round(cursorWorld.y)}` : '—'}
        </span>
        <span className="readout-pill tabular">
          <span>ELEV</span> {cursorElevation !== null ? `${Math.round(cursorElevation)} m` : '—'}
        </span>
        <span className="readout-pill tabular" style={{ color: 'var(--text-secondary)' }}>
          {roadCount} roads · {buildingCount} houses · {zoneCount} zones · {waterCount} water
        </span>
      </div>

      <span className="tool-hint-text" style={{ flex: '1 1 auto', textAlign: 'center' }}>
        {getToolHint(tool, deformMode)}
      </span>

      <div className="bottom-group">
        {hasReference && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <button
              type="button"
              className={`icon-btn${referenceVisible ? '' : ' muted'}`}
              onClick={onToggleReference}
              aria-label="Toggle reference image"
              title="Toggle reference image overlay"
            >
              <Eye size={13} />
            </button>
            <div style={{ width: 68 }}>
              <StudioSlider
                label="Reference image opacity"
                compact
                min={0}
                max={1}
                step={0.02}
                value={referenceOpacity}
                onChange={onReferenceOpacityChange}
              />
            </div>
          </div>
        )}

        <div className="inline-zoom">
          <button
            type="button"
            className="icon-btn"
            aria-label="Zoom out"
            onClick={() => onZoomChange(Math.max(0.25, zoom * 0.85))}
          >
            <ZoomOut size={13} />
          </button>
          <div style={{ flex: '1 1 auto' }}>
            <StudioSlider
              label="Viewport zoom"
              compact
              min={0.25}
              max={6}
              step={0.05}
              value={zoom}
              onChange={onZoomChange}
            />
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Zoom in"
            onClick={() => onZoomChange(Math.min(6, zoom * 1.18))}
          >
            <ZoomIn size={13} />
          </button>
        </div>
        <span className="readout-pill tabular" style={{ minWidth: 38, textAlign: 'right' }}>
          {Math.round(zoom * 100)}%
        </span>

        <button type="button" className="secondary-action-btn" onClick={onOpenExport} style={{ padding: '4px 9px', fontSize: 11.5 }}>
          <Download size={12} />
          Export
        </button>
      </div>
    </footer>
  );
}
