// A guilloché seal drawn from a value, usually a batch's Merkle root. The same value
// always gives the same seal, so a person can match the seal on the phone with the one
// beside a proof on the verifier's screen. It is a picture of the value for people to
// compare at a glance, not a security check: the proof is the check.

import { useMemo } from "react";

type Detail = "full" | "small";

// A small deterministic random sequence from the value (FNV-1a seed, mulberry32 steps).
function sequence(value: string): () => number {
  let state = 2166136261;
  for (let i = 0; i < value.length; i++) {
    state ^= value.charCodeAt(i);
    state = Math.imul(state, 16777619) >>> 0;
  }
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const whole = (next: () => number, min: number, max: number) => min + Math.floor(next() * (max - min + 1));
const point = (i: number, x: number, y: number) => `${i === 0 ? "M" : "L"}${(50 + x).toFixed(2)} ${(50 + y).toFixed(2)}`;

// A wavy circle; several of them, each shifted a little, weave a guilloché band.
function ring(radius: number, amplitude: number, waves: number, phase: number, steps: number): string {
  let d = "";
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    const r = radius + amplitude * Math.sin(waves * a + phase);
    d += point(i, r * Math.cos(a), r * Math.sin(a));
  }
  return `${d}Z`;
}

// x = a cos t + b cos kt, y = a sin t - b sin kt: a closed flower with k + 1 lobes.
function flower(a: number, b: number, k: number, turn: number, steps: number): string {
  let d = "";
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * 2 * Math.PI;
    const x = a * Math.cos(t) + b * Math.cos(k * t);
    const y = a * Math.sin(t) - b * Math.sin(k * t);
    d += point(i, x * Math.cos(turn) - y * Math.sin(turn), x * Math.sin(turn) + y * Math.cos(turn));
  }
  return `${d}Z`;
}

function sealPaths(value: string, detail: Detail): { d: string; band: number }[] {
  const next = sequence(value);
  const small = detail === "small";
  const paths: { d: string; band: number }[] = [];

  const outer = { waves: whole(next, 15, 29), strands: small ? 5 : whole(next, 9, 13), amplitude: 3.5 + next() * 2.5 };
  for (let j = 0; j < outer.strands; j++) {
    paths.push({ d: ring(39, outer.amplitude, outer.waves, (j * 2 * Math.PI) / outer.strands, small ? 160 : 420), band: 0 });
  }

  const middle = { waves: whole(next, 6, 13), strands: whole(next, 7, 10), amplitude: 4.5 + next() * 3 };
  if (!small) {
    for (let j = 0; j < middle.strands; j++) {
      paths.push({ d: ring(25, middle.amplitude, middle.waves, (j * 2 * Math.PI) / middle.strands, 300), band: 1 });
    }
  }

  const lobes = whole(next, 4, 9);
  const petal = 5 + next() * 3;
  const copies = small ? 1 : 3;
  for (let j = 0; j < copies; j++) {
    paths.push({ d: flower(small ? 9 : 10, petal, lobes, (j * Math.PI) / (copies * (lobes + 1)), small ? 120 : 360), band: 2 });
  }
  return paths;
}

// Lines `pixels` wide on screen whatever size the 100-unit seal is drawn at.
export const lineWidth = (size: number, pixels: number) => (pixels * 100) / size;

// Where a seal will go once there is something to seal.
export function EmptySeal({ size = 168 }: { size?: number }) {
  return (
    <svg className="seal seal-empty" viewBox="0 0 100 100" width={size} height={size} strokeWidth={lineWidth(size, 1)} aria-hidden="true">
      <circle cx="50" cy="50" r="48.6" />
      <circle cx="50" cy="50" r="30" />
    </svg>
  );
}

export function Seal(props: { value: string; size?: number; detail?: Detail; draw?: boolean; label?: string }) {
  const { value, size = 168, detail = "full", draw = false, label } = props;
  const paths = useMemo(() => sealPaths(value, detail), [value, detail]);
  return (
    <svg
      className={draw ? "seal seal-draw" : "seal"}
      viewBox="0 0 100 100"
      width={size}
      height={size}
      strokeWidth={lineWidth(size, detail === "small" ? 0.9 : 0.7)}
      role="img"
      aria-label={label ?? "Seal"}
    >
      <circle cx="50" cy="50" r="48.6" />
      {detail === "full" && <circle cx="50" cy="50" r="46.9" />}
      {paths.map((p, i) => (
        <path key={i} d={p.d} pathLength={1} className={`seal-band-${p.band}`} style={draw ? { animationDelay: `${i * 35}ms` } : undefined} />
      ))}
    </svg>
  );
}
