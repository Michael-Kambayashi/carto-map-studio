import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Sparkles, X } from 'lucide-react';
import {
  WORLD_SIZE,
  type BuildingFeature,
  type RoadFeature,
  type WaterFeature,
  type ZoneFeature,
} from '../engine/MapSchema';
import {
  vectorizeImageData,
  type TraceMode,
  type VectorizeOptions,
  type VectorizeResult,
} from '../engine/ImageVectorizer';
import { sampleRoadPoints } from '../engine/SplineEngine';
import { StudioSlider } from './StudioSlider';
import { useDialogLightDismiss } from './useDialogLightDismiss';

interface ImageTraceDialogProps {
  open: boolean;
  initialFile: File | null;
  onClose: () => void;
  onApply: (payload: {
    roads: RoadFeature[];
    buildings: BuildingFeature[];
    water: WaterFeature[];
    zones: ZoneFeature[];
    targetWidth: number;
    targetHeight: number;
    referenceDataUrl: string | null;
    refWidth: number;
    refHeight: number;
    replaceExisting: boolean;
  }) => void;
}

export function ImageTraceDialog({
  open,
  initialFile,
  onClose,
  onApply,
}: ImageTraceDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);

  const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null);
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [srcImageData, setSrcImageData] = useState<ImageData | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [keepReference, setKeepReference] = useState(true);
  const [replaceExisting, setReplaceExisting] = useState(true);

  const [options, setOptions] = useState<VectorizeOptions>({
    mode: 'dark-map',
    roadThreshold: 128,
    buildingThreshold: 48,
    simplifyEpsilon: 5.5,
    minBuildingArea: 22,
    extractRoads: true,
    extractBuildings: true,
    extractWater: true,
  });

  const [result, setResult] = useState<VectorizeResult | null>(null);
  const [targetSize, setTargetSize] = useState<{ w: number; h: number }>({ w: WORLD_SIZE, h: WORLD_SIZE });

  useDialogLightDismiss(ref, open);

  const loadImageFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      const img = new Image();
      img.onload = () => {
        // Sample image data once for fast slider tuning
        const maxW = 560;
        const scale = Math.min(1, maxW / Math.max(img.naturalWidth, img.naturalHeight));
        const cw = Math.max(16, Math.round(img.naturalWidth * scale));
        const ch = Math.max(16, Math.round(img.naturalHeight * scale));
        const off = document.createElement('canvas');
        off.width = cw;
        off.height = ch;
        const oCtx = off.getContext('2d');
        if (!oCtx) return;
        oCtx.drawImage(img, 0, 0, cw, ch);
        const idata = oCtx.getImageData(0, 0, cw, ch);

        // Auto-detect Google Maps / dark map / light map
        let sum = 0;
        let nearWhite = 0;
        const step = Math.max(4, Math.floor(idata.data.length / 6000) * 4);
        let cnt = 0;
        for (let i = 0; i < idata.data.length; i += step) {
          const r = idata.data[i];
          const g = idata.data[i + 1];
          const b = idata.data[i + 2];
          const l = 0.299 * r + 0.587 * g + 0.114 * b;
          const ch = Math.max(r, g, b) - Math.min(r, g, b);
          sum += l;
          if (l >= 247 && ch <= 16) nearWhite++;
          cnt++;
        }
        const avgLum = sum / Math.max(1, cnt);
        const whiteRatio = nearWhite / Math.max(1, cnt);
        const autoMode: TraceMode =
          avgLum < 105 ? 'dark-map' : avgLum > 175 && whiteRatio >= 0.04 ? 'google-maps' : 'light-map';

        setImgEl(img);
        setDataUrl(url);
        setSrcImageData(idata);
        setFileName(file.name);
        setOptions((prev) => ({
          ...prev,
          mode: autoMode,
          roadThreshold: autoMode === 'google-maps' ? 245 : autoMode === 'dark-map' ? 125 : 108,
          buildingThreshold: autoMode === 'google-maps' ? 234 : autoMode === 'dark-map' ? 46 : 195,
          simplifyEpsilon: autoMode === 'google-maps' ? 4.5 : 5.5,
        }));
      };
      img.src = url;
    };
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    if (open && initialFile) {
      loadImageFile(initialFile);
    }
  }, [open, initialFile]);

  // Live vector preview
  useEffect(() => {
    if (!open || !srcImageData || !imgEl) return;
    const aspect = imgEl.naturalWidth / Math.max(1, imgEl.naturalHeight);
    const maxSide = 2560;
    const tw = aspect >= 1 ? maxSide : Math.max(1024, Math.round(maxSide * aspect));
    const th = aspect >= 1 ? Math.max(1024, Math.round(maxSide / aspect)) : maxSide;
    setTargetSize({ w: tw, h: th });

    const res = vectorizeImageData(srcImageData, options, tw, th);
    setResult(res);

    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const size = 500;
    canvas.width = size;
    canvas.height = Math.max(220, Math.round(size * (th / tw)));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#181b1f';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const sx = canvas.width / tw;
    const sy = canvas.height / th;

    ctx.save();
    ctx.globalAlpha = 0.36;
    ctx.drawImage(imgEl, 0, 0, canvas.width, canvas.height);
    ctx.restore();

    // Park zones preview
    ctx.fillStyle = 'rgba(74, 222, 128, 0.34)';
    ctx.strokeStyle = '#4ade80';
    ctx.lineWidth = 1;
    for (const z of res.zones) {
      if (z.points.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(z.points[0].x * sx, z.points[0].y * sy);
      for (let i = 1; i < z.points.length; i++) ctx.lineTo(z.points[i].x * sx, z.points[i].y * sy);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Water preview
    ctx.fillStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.2;
    for (const w of res.water) {
      if (w.points.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(w.points[0].x * sx, w.points[0].y * sy);
      for (let i = 1; i < w.points.length; i++) {
        ctx.lineTo(w.points[i].x * sx, w.points[i].y * sy);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Buildings preview
    ctx.fillStyle = 'rgba(251, 191, 36, 0.42)';
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 1;
    for (const b of res.buildings) {
      if (b.points.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(b.points[0].x * sx, b.points[0].y * sy);
      for (let i = 1; i < b.points.length; i++) {
        ctx.lineTo(b.points[i].x * sx, b.points[i].y * sy);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Roads preview
    ctx.strokeStyle = '#3b82f6';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const r of res.roads) {
      const pts = sampleRoadPoints(r, 8);
      if (pts.length < 2) continue;
      ctx.lineWidth = Math.max(1.2, r.width * sx * 0.9);
      ctx.beginPath();
      ctx.moveTo(pts[0].x * sx, pts[0].y * sy);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x * sx, pts[i].y * sy);
      }
      ctx.stroke();
    }
  }, [open, srcImageData, imgEl, options]);

  const handleApply = () => {
    if (!result || !imgEl) return;
    onApply({
      roads: result.roads,
      buildings: result.buildings,
      water: result.water,
      zones: result.zones,
      targetWidth: targetSize.w,
      targetHeight: targetSize.h,
      referenceDataUrl: keepReference ? dataUrl : null,
      refWidth: imgEl.naturalWidth,
      refHeight: imgEl.naturalHeight,
      replaceExisting,
    });
    onClose();
  };

  return (
    <dialog
      ref={ref}
      className="studio-dialog wide"
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="trace-dialog-title"
      onClose={onClose}
    >
      <div className="dialog-header">
        <div>
          <h1 id="trace-dialog-title">Auto-Trace Image to Vector Layers</h1>
          {fileName && (
            <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
              Source: {fileName}
            </div>
          )}
        </div>
        <form method="dialog">
          <button type="submit" className="icon-btn" aria-label="Close image trace dialog">
            <X size={18} />
          </button>
        </form>
      </div>

      <div className="dialog-body">
        <div className="trace-layout">
          <div className="trace-preview-frame">
            {srcImageData ? (
              <canvas ref={previewCanvasRef} className="trace-preview-canvas" />
            ) : (
              <div style={{ textAlign: 'center', color: '#cbd5e1', padding: 28 }}>
                <ImagePlus size={36} style={{ opacity: 0.7, marginBottom: 8 }} />
                <div style={{ fontSize: 13, marginBottom: 10 }}>
                  Choose a map image or screenshot to auto-detect roads, houses &amp; water
                </div>
                <button
                  type="button"
                  className="primary-action-btn"
                  style={{ width: 'auto' }}
                  onClick={() => fileRef.current?.click()}
                >
                  Pick Image File
                </button>
              </div>
            )}
          </div>

          <div>
            <button
              type="button"
              className="secondary-action-btn"
              style={{ width: '100%', marginBottom: 12 }}
              onClick={() => fileRef.current?.click()}
            >
              <ImagePlus size={13} />
              {srcImageData ? 'Choose Different Image' : 'Browse Image…'}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) loadImageFile(file);
                e.target.value = '';
              }}
            />

            <div className="section-label">Image Style</div>
            <div className="chip-grid-2" style={{ marginBottom: 12 }}>
              {(['google-maps', 'dark-map', 'light-map', 'photo'] as TraceMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`chip-btn${options.mode === m ? ' active' : ''}`}
                  onClick={() =>
                    setOptions((prev) => ({
                      ...prev,
                      mode: m,
                      roadThreshold: m === 'google-maps' ? 245 : m === 'dark-map' ? 125 : 108,
                      buildingThreshold: m === 'google-maps' ? 234 : m === 'dark-map' ? 46 : 195,
                    }))
                  }
                >
                  {m === 'google-maps'
                    ? 'Google Maps'
                    : m === 'dark-map'
                      ? 'Dark Map'
                      : m === 'light-map'
                        ? 'Light Map'
                        : 'Photo'}
                </button>
              ))}
            </div>

            <div className="check-row" style={{ marginBottom: 12 }}>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={options.extractRoads}
                  onChange={(e) => setOptions((p) => ({ ...p, extractRoads: e.target.checked }))}
                />
                Roads
              </label>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={options.extractBuildings}
                  onChange={(e) => setOptions((p) => ({ ...p, extractBuildings: e.target.checked }))}
                />
                Houses
              </label>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={options.extractWater}
                  onChange={(e) => setOptions((p) => ({ ...p, extractWater: e.target.checked }))}
                />
                Water
              </label>
            </div>

            <StudioSlider
              label="Road Sensitivity"
              min={25}
              max={235}
              step={1}
              value={options.roadThreshold}
              displayValue={`${options.roadThreshold}`}
              onChange={(v) => setOptions((p) => ({ ...p, roadThreshold: v }))}
            />
            <StudioSlider
              label="Building Threshold"
              min={15}
              max={230}
              step={1}
              value={options.buildingThreshold}
              displayValue={`${options.buildingThreshold}`}
              onChange={(v) => setOptions((p) => ({ ...p, buildingThreshold: v }))}
            />
            <StudioSlider
              label="Simplify Curves"
              min={2}
              max={14}
              step={0.5}
              value={options.simplifyEpsilon}
              displayValue={`${options.simplifyEpsilon.toFixed(1)}`}
              onChange={(v) => setOptions((p) => ({ ...p, simplifyEpsilon: v }))}
            />
            <StudioSlider
              label="Min House Size"
              min={8}
              max={120}
              step={2}
              value={options.minBuildingArea}
              displayValue={`${options.minBuildingArea} px²`}
              onChange={(v) => setOptions((p) => ({ ...p, minBuildingArea: v }))}
            />

            <div className="check-row" style={{ marginTop: 10 }}>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={keepReference}
                  onChange={(e) => setKeepReference(e.target.checked)}
                />
                Keep image underlay
              </label>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={replaceExisting}
                  onChange={(e) => setReplaceExisting(e.target.checked)}
                />
                Replace current vectors
              </label>
            </div>

            {result && (
              <div className="status-banner info" style={{ marginTop: 10 }}>
                Detected <strong>{result.roads.length}</strong> roads (blue),{' '}
                <strong>{result.buildings.length}</strong> houses (amber),{' '}
                <strong>{result.zones.length}</strong> parks (green),{' '}
                <strong>{result.water.length}</strong> water (cyan) in {result.elapsedMs} ms.
              </div>
            )}
            <div className="status-banner warn" style={{ marginTop: 8 }}>
              <strong>Tip:</strong> For razor-sharp Google Maps streets (like Brooklyn / NYC), paste
              the Google Maps URL into the <strong>World</strong> tab to import free exact
              OpenStreetMap roads &amp; buildings without label noise.
            </div>
          </div>
        </div>
      </div>

      <div className="dialog-footer">
        <form method="dialog">
          <button type="submit" className="secondary-action-btn">
            Cancel
          </button>
        </form>
        <button
          type="button"
          className="primary-action-btn"
          style={{ width: 'auto' }}
          disabled={!result}
          onClick={handleApply}
          autoFocus
        >
          <Sparkles size={13} />
          Generate Editable Layers
        </button>
      </div>
    </dialog>
  );
}
