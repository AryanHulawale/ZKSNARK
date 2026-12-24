// A slider, filled up to its thumb. The browser's own looks different in each, and has a white
// track in the dark theme. Give it a label.

import type { CSSProperties } from "react";

export function Slider({ min, max, step = 1, value, onChange }: { min: number; max: number; step?: number; value: number; onChange: (value: number) => void }) {
  const filled = { "--filled": max > min ? (value - min) / (max - min) : 0 } as CSSProperties;
  return <input type="range" style={filled} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />;
}
