import { useRef } from 'react';
import { X } from 'lucide-react';
import { useDialogLightDismiss } from './useDialogLightDismiss';

interface HelpDialogProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS: Array<[string, string]> = [
  ['V', 'Select / Move / Drag nodes'],
  ['D', 'Deform road spline (Bend / Sculpt)'],
  ['R', 'Draw road polyline / curve'],
  ['H', 'Draw building footprint'],
  ['Z', 'Block out Industrial / City zone'],
  ['W', 'Draw river or lake'],
  ['E', 'Sculpt hills, valleys & water'],
  ['Space + Drag', 'Pan the canvas'],
  ['Scroll Wheel', 'Zoom to cursor'],
  ['Shift (while drawing)', 'Lock to 45° / 90°'],
  ['[ / ]', 'Decrease / increase sculpt brush'],
  ['G / T / S', 'Toggle Grid / Terrain / Snap'],
  ['I', 'Toggle hover feature inspector'],
  ['B / Shift+B', 'Blacklist hovered OSM tag / type'],
  ['F', 'Fit whole map to view'],
  ['Ctrl+Z / Ctrl+Y', 'Undo / Redo (50 steps)'],
  ['Delete', 'Delete selected node or feature'],
  ['Double-Click Node', 'Toggle smooth curve vs sharp corner'],
];

export function HelpDialog({ open, onClose }: HelpDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useDialogLightDismiss(ref, open);

  return (
    <dialog
      ref={ref}
      className="studio-dialog"
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="help-dialog-title"
      onClose={onClose}
    >
      <div className="dialog-header">
        <h1 id="help-dialog-title">Carto Studio — Shortcuts &amp; Tips</h1>
        <form method="dialog">
          <button type="submit" className="icon-btn" aria-label="Close help">
            <X size={18} />
          </button>
        </form>
      </div>
      <div className="dialog-body">
        <p style={{ margin: '0 0 10px', color: 'var(--text-secondary)', fontSize: 12.5 }}>
          Drag any <strong>.png / .jpg / .webp</strong> map screenshot straight onto the canvas to
          auto-generate editable vector roads, houses, and water layers. Use the <strong>World</strong>{' '}
          tab to fetch real-world elevation heightmaps (AWS Terrarium) and OpenStreetMap road networks
          for places like New York, San Francisco, or Mount Fuji.
        </p>
        <div className="shortcut-grid">
          {SHORTCUTS.map(([key, desc]) => (
            <div key={key} className="shortcut-item">
              <span>{desc}</span>
              <span className="kbd-hint">{key}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="dialog-footer">
        <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
          Press Esc or click outside to close
        </span>
        <form method="dialog">
          <button type="submit" className="primary-action-btn" style={{ width: 'auto' }} autoFocus>
            Got it
          </button>
        </form>
      </div>
    </dialog>
  );
}
