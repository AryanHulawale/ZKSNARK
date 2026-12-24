// A QR code, drawn sharp at any size.

import { useMemo } from "react";
import { qrCode } from "./qr.ts";

const MARGIN = 4; // light modules around it, as readers expect

export function QrCode({ text, label }: { text: string; label: string }) {
  const { size, dark } = useMemo(() => {
    const modules = qrCode(text);
    return { size: modules.length, dark: modules.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ""))).join("") };
  }, [text]);
  return (
    <svg className="qr" viewBox={`${-MARGIN} ${-MARGIN} ${size + 2 * MARGIN} ${size + 2 * MARGIN}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect x={-MARGIN} y={-MARGIN} width={size + 2 * MARGIN} height={size + 2 * MARGIN} fill="#fff" />
      <path d={dark} fill="#111b26" />
    </svg>
  );
}
