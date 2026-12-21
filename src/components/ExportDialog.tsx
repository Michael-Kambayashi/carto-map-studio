import { useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, FolderOpen, Save, X } from 'lucide-react';
import type { MapProject } from '../engine/MapSchema';
import {
  downloadBlob,
  exportMapToGeoJSON,
  exportMapToPNG,
  exportMapToSVG,
  serializeProject,
  type SvgTerrainMode,
} from '../engine/VectorExporter';
import { useDialogLightDismiss } from './useDialogLightDismiss';

interface ExportDialogProps {
  open: boolean;
  project: MapProject;
  onClose: () => void;
  onLoadProjectFile: (file: File) => void;
  onNotify: (msg: string) => void;
}

type ExportTab = 'svg' | 'png' | 'data';

export function ExportDialog({
  open,
  project,
  onClose,
  onLoadProjectFile,
  onNotify,
}: ExportDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<ExportTab>('svg');
  const [terrainMode, setTerrainMode] = useState<SvgTerrainMode>('vector-contours');
  const [includeGrid, setIncludeGrid] = useState(project.layers.grid);
  const [includeScaleBar, setIncludeScaleBar] = useState(project.layers.scaleBar);
  const [pngRes, setPngRes] = useState<2048 | 4096>(2048);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  useDialogLightDismiss(ref, open);

  const svgText = useMemo(() => {
    if (!open || tab !== 'svg') return '';
    return exportMapToSVG(project, { terrainMode, includeGrid, includeScaleBar });
  }, [open, tab, project, terrainMode, includeGrid, includeScaleBar]);

  const geoJsonText = useMemo(() => {
    if (!open || tab !== 'data') return '';
    return exportMapToGeoJSON(project);
  }, [open, tab, project]);

  const slug = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'map';
  const sizeKb = svgText ? Math.round((svgText.length / 1024) * 10) / 10 : 0;

  const handleDownloadSvg = () => {
    const content = exportMapToSVG(project, { terrainMode, includeGrid, includeScaleBar });
    downloadBlob(new Blob([content], { type: 'image/svg+xml;charset=utf-8' }), `${slug}.svg`);
    onNotify(`Downloaded ${slug}.svg`);
  };

  const handleCopySvg = async () => {
    try {
      await navigator.clipboard.writeText(svgText);
      setCopied(true);
      onNotify('Copied SVG markup to clipboard');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('Clipboard copy blocked — use Download SVG instead');
    }
  };

  const handleDownloadPng = async () => {
    setBusy(true);
    try {
      const blob = await exportMapToPNG(project, pngRes);
      downloadBlob(blob, `${slug}-${pngRes}.png`);
      onNotify(`Downloaded ${slug}-${pngRes}.png`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'PNG export failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadGeoJson = () => {
    downloadBlob(
      new Blob([geoJsonText], { type: 'application/geo+json;charset=utf-8' }),
      `${slug}.geojson`
    );
    onNotify(`Downloaded ${slug}.geojson`);
  };

  const handleSaveProject = () => {
    const json = serializeProject(project);
    downloadBlob(new Blob([json], { type: 'application/json;charset=utf-8' }), `${slug}.carto.json`);
    onNotify(`Saved ${slug}.carto.json`);
  };

  return (
    <dialog
      ref={ref}
      className="studio-dialog"
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="export-dialog-title"
      onClose={onClose}
    >
      <div className="dialog-header">
        <h1 id="export-dialog-title">Export Map</h1>
        <form method="dialog">
          <button type="submit" className="icon-btn" aria-label="Close export dialog">
            <X size={18} />
          </button>
        </form>
      </div>

      <div className="dialog-body">
        <div className="dialog-tabs" role="tablist" aria-label="Export format">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'svg'}
            className={`dialog-tab${tab === 'svg' ? ' active' : ''}`}
            onClick={() => setTab('svg')}
          >
            SVG Vector
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'png'}
            className={`dialog-tab${tab === 'png' ? ' active' : ''}`}
            onClick={() => setTab('png')}
          >
            PNG Image
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'data'}
            className={`dialog-tab${tab === 'data' ? ' active' : ''}`}
            onClick={() => setTab('data')}
          >
            GeoJSON / Project
          </button>
        </div>

        {tab === 'svg' && (
          <div>
            <div className="section-label">
              <span>Terrain Layer Mode</span>
              <span className="tabular" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                Est. {sizeKb} KB · 2048×2048 viewBox
              </span>
            </div>
            <div className="chip-grid-3" style={{ marginBottom: 10 }}>
              <button
                type="button"
                className={`chip-btn${terrainMode === 'vector-contours' ? ' active' : ''}`}
                onClick={() => setTerrainMode('vector-contours')}
              >
                Vector Contours
              </button>
              <button
                type="button"
                className={`chip-btn${terrainMode === 'embedded-raster' ? ' active' : ''}`}
                onClick={() => setTerrainMode('embedded-raster')}
              >
                Hybrid Raster
              </button>
              <button
                type="button"
                className={`chip-btn${terrainMode === 'flat' ? ' active' : ''}`}
                onClick={() => setTerrainMode('flat')}
              >
                Flat Vector
              </button>
            </div>

            <div className="check-row" style={{ marginBottom: 10 }}>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={includeGrid}
                  onChange={(e) => setIncludeGrid(e.target.checked)}
                />
                Include tactical grid
              </label>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={includeScaleBar}
                  onChange={(e) => setIncludeScaleBar(e.target.checked)}
                />
                Include scale bar
              </label>
            </div>

            <p style={{ margin: '0 0 6px', fontSize: 11.5, color: 'var(--text-secondary)' }}>
              Exports clean grouped SVG layers (<code>terrain</code>, <code>water</code>,{' '}
              <code>buildings</code>, <code>roads-casing</code>, <code>roads-fill</code>) using real
              cubic Bezier splines ready for Figma, Illustrator, or Inkscape.
            </p>
            <pre className="code-preview studio-scroll">{svgText.slice(0, 4200)}{svgText.length > 4200 ? '\n… (truncated preview)' : ''}</pre>
          </div>
        )}

        {tab === 'png' && (
          <div>
            <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--text-secondary)' }}>
              Render a crisp high-resolution raster snapshot of the full map including terrain
              shading, hillshade relief, contours, water, buildings, and roads.
            </p>
            <div className="section-label">Resolution</div>
            <div className="chip-grid-2" style={{ maxWidth: 320, marginBottom: 14 }}>
              <button
                type="button"
                className={`chip-btn${pngRes === 2048 ? ' active' : ''}`}
                onClick={() => setPngRes(2048)}
              >
                2048 × 2048 (Standard)
              </button>
              <button
                type="button"
                className={`chip-btn${pngRes === 4096 ? ' active' : ''}`}
                onClick={() => setPngRes(4096)}
              >
                4096 × 4096 (Ultra HD)
              </button>
            </div>
          </div>
        )}

        {tab === 'data' && (
          <div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
              <button type="button" className="secondary-action-btn" onClick={handleSaveProject}>
                <Save size={13} />
                Save Project (.carto.json)
              </button>
              <button
                type="button"
                className="secondary-action-btn"
                onClick={() => fileRef.current?.click()}
              >
                <FolderOpen size={13} />
                Load Project File
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".json,.carto.json"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    onLoadProjectFile(file);
                    onClose();
                  }
                  e.target.value = '';
                }}
              />
            </div>

            <div className="section-label">
              <span>GeoJSON Vector Preview</span>
              <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                {project.heightmap?.bounds ? 'WGS84 lon/lat coordinates' : 'Normalized map coordinates'}
              </span>
            </div>
            <pre className="code-preview studio-scroll">{geoJsonText.slice(0, 3600)}{geoJsonText.length > 3600 ? '\n… (truncated preview)' : ''}</pre>
          </div>
        )}
      </div>

      <div className="dialog-footer">
        <form method="dialog">
          <button type="submit" className="secondary-action-btn">
            Close
          </button>
        </form>
        <div style={{ display: 'flex', gap: 8 }}>
          {tab === 'svg' && (
            <>
              <button type="button" className="secondary-action-btn" onClick={handleCopySvg}>
                {copied ? <Check size={13} /> : <Copy size={13} />}
                {copied ? 'Copied' : 'Copy SVG'}
              </button>
              <button type="button" className="primary-action-btn" style={{ width: 'auto' }} onClick={handleDownloadSvg} autoFocus>
                <Download size={13} />
                Download SVG
              </button>
            </>
          )}
          {tab === 'png' && (
            <button
              type="button"
              className="primary-action-btn"
              style={{ width: 'auto' }}
              disabled={busy}
              onClick={handleDownloadPng}
              autoFocus
            >
              <Download size={13} />
              {busy ? 'Rendering…' : `Download ${pngRes}px PNG`}
            </button>
          )}
          {tab === 'data' && (
            <button type="button" className="primary-action-btn" style={{ width: 'auto' }} onClick={handleDownloadGeoJson} autoFocus>
              <Download size={13} />
              Download GeoJSON
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
