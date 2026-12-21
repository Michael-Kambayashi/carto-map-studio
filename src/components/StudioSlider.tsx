import { useId, type CSSProperties } from 'react';

interface StudioSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  displayValue?: string;
  disabled?: boolean;
  onChange: (value: number) => void;
  compact?: boolean;
}

export function StudioSlider({
  label,
  value,
  min,
  max,
  step = 0.01,
  displayValue,
  disabled = false,
  onChange,
  compact = false,
}: StudioSliderProps) {
  const id = useId();
  const safeVal = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;

  // Modern Web Guidance: sync --attr-min, --attr-max, --control-value for browsers without typed attr()
  const cssVars = {
    '--attr-min': min,
    '--attr-max': max,
    '--control-value': safeVal,
  } as CSSProperties;

  return (
    <div className="slider-field" style={compact ? { marginBottom: 0 } : undefined}>
      {!compact && (
        <div className="slider-header">
          <label htmlFor={id} className="slider-label">
            {label}
          </label>
          <span className="slider-value tabular">
            {displayValue ?? String(Number(safeVal.toFixed(2)))}
          </span>
        </div>
      )}
      <input
        id={id}
        type="range"
        className="studio-slider"
        aria-label={compact ? label : undefined}
        min={min}
        max={max}
        step={step}
        value={safeVal}
        disabled={disabled}
        style={cssVars}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
    </div>
  );
}
