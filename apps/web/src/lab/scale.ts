// The arithmetic behind the attack lab's charts and maps.

import { offsetMetres } from "../../../../packages/core/src/geo.ts"; // by path, as the tests run this file in Node

export type Spot = readonly [lat: number, lon: number, radiusMetres: number];

// Where a value lands between two ends of an axis on which each tenfold step takes the same
// room. A value beyond an end sits on it.
export function logScale(low: number, high: number, from: number, to: number): (value: number) => number {
  const [start, end] = [Math.log10(low), Math.log10(high)];
  return (value) => from + ((Math.log10(Math.min(high, Math.max(low, value))) - start) / (end - start)) * (to - from);
}

export function linearScale(low: number, high: number, from: number, to: number): (value: number) => number {
  return (value) => from + ((value - low) / (high - low)) * (to - from);
}

// Where a readout starts, beside the point it is about: to the right if there is room, else to
// the left, else as far right as the chart goes.
export function beside(point: number, readout: number, chart: number, gap = 12): number {
  if (point + gap + readout <= chart) return point + gap;
  if (point - gap - readout >= 0) return point - gap - readout;
  return Math.max(0, chart - readout);
}

// A length as a person would say it. Finer than the app's own, which never needs decimetres.
export function long(metres: number): string {
  if (metres < 0.1) return "under 0.1 m";
  if (metres < 10) return `${Number(metres.toFixed(1))} m`;
  if (Math.round(metres) < 1000) return `${Math.round(metres)} m`;
  return `${Number((metres / 1000).toFixed(metres < 10_000 ? 1 : 0))} km`;
}

export const percent = (share: number): string => `${Math.round(share * 100)}%`;

// A share inside a sentence: "none of them", not "0% of them".
export function shareOf(share: number): string {
  if (share <= 0) return "none";
  if (share >= 1) return "all";
  if (share < 0.01) return "under 1%";
  return share > 0.99 ? "over 99%" : percent(share);
}

// The first question after which at least this share of the phones was found, or null.
export function questionsUntil(found: readonly number[], share: number): number | null {
  const first = found.findIndex((f) => f >= share);
  return first < 0 ? null : first;
}

export type Dot = { value: number; at: number; level: number };

// Dots for a strip: each goes to the slot its value falls in, on top of those already there.
export function stackDots(values: readonly number[], slot: number): Dot[] {
  const levels = new Map<number, number>();
  return values.map((value) => {
    const at = Math.round(value / slot) * slot;
    const level = levels.get(at) ?? 0;
    levels.set(at, level + 1);
    return { value, at, level };
  });
}

export type Tile = { x: number; y: number; z: number };

// Where a place falls on a map tile, in pixels from the tile's top left corner.
export function pointOnTile(lat: number, lon: number, tile: Tile, size = 256): { x: number; y: number } {
  const world = size * 2 ** tile.z;
  const phi = (lat * Math.PI) / 180;
  return {
    x: ((lon + 180) / 360) * world - tile.x * size,
    y: ((1 - Math.asinh(Math.tan(phi)) / Math.PI) / 2) * world - tile.y * size,
  };
}

// The edge of a circle on a map tile, as the circuit measures it: on a flat map around its
// middle. A map library's own circle, drawn for a round earth, is up to 28 m off at 5 km.
export function ringOnTile([lat, lon, radius]: Spot, tile: Tile, points = 720): { x: number; y: number }[] {
  const degree = offsetMetres({ lat, lon }, { lat: lat + 1, lon: lon + 1 });
  return Array.from({ length: points }, (_, i) => {
    const turn = (2 * Math.PI * i) / points;
    return pointOnTile(lat + (radius * Math.sin(turn)) / degree.y, lon + (radius * Math.cos(turn)) / degree.x, tile);
  });
}
