// One attack on a map: everything the answers have ruled out is veiled, and the map follows
// what is left. The circles are drawn on canvas tiles, as the circuit measures them.

import { useEffect, useRef } from "react";
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import { baseTiles, INK } from "../shared/tiles.ts";
import { useDark } from "../shell/theme.ts";
import { pointOnTile, ringOnTile, type Spot, type Tile } from "./scale.ts";

export type Step = { spot: Spot; said: string; guess: readonly [number, number]; error: number; width: number };
type Region = readonly [south: number, west: number, north: number, east: number];

const SIZE = 256;

// A canvas can't read var(): what these colours are here, in the theme that is on.
function inked(box: HTMLElement, colours: string[]): string[] {
  const probe = box.appendChild(document.createElement("i"));
  const now = colours.map((colour) => {
    probe.style.color = colour;
    return getComputedStyle(probe).color;
  });
  probe.remove();
  return now;
}

function paint(canvas: HTMLCanvasElement, tile: Tile, region: Region, steps: Step[], colour: string, veil: string) {
  const [ctx, mask] = [canvas.getContext("2d"), document.createElement("canvas")];
  mask.width = canvas.width;
  mask.height = canvas.height;
  const left = mask.getContext("2d");
  if (!ctx || !left) return;
  const scale = canvas.width / SIZE;
  const ring = (to: CanvasRenderingContext2D, spot: Spot) => {
    to.beginPath();
    for (const { x, y } of ringOnTile(spot, tile, SIZE)) to.lineTo(x * scale, y * scale);
    to.closePath();
  };

  // What is left: the region, inside every circle with a yes, outside every one with a no.
  const [top, bottom] = [pointOnTile(region[2], region[1], tile, SIZE), pointOnTile(region[0], region[3], tile, SIZE)];
  left.save();
  for (const { spot, said } of steps) {
    if (said !== "yes") continue;
    ring(left, spot);
    left.clip();
  }
  left.fillRect(top.x * scale, top.y * scale, (bottom.x - top.x) * scale, (bottom.y - top.y) * scale);
  left.restore();
  left.globalCompositeOperation = "destination-out";
  for (const { spot, said } of steps) {
    if (said === "yes") continue;
    ring(left, spot);
    left.fill();
  }

  ctx.globalCompositeOperation = "source-over";
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = veil;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = "destination-out";
  ctx.drawImage(mask, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.strokeStyle = colour;
  steps.forEach(({ spot }, i) => {
    const latest = i === steps.length - 1;
    ctx.globalAlpha = latest ? 1 : 0.3;
    ctx.lineWidth = (latest ? 2.5 : 1) * scale;
    ring(ctx, spot);
    ctx.stroke();
  });
  ctx.globalAlpha = 1;
}

// A layer of canvas tiles that can be painted again in place, without a flicker.
class Veil extends L.GridLayer {
  readonly shown = new Map<HTMLCanvasElement, Tile>();
  draw: (canvas: HTMLCanvasElement, tile: Tile) => void = () => {};

  constructor(pane: string) {
    super({ tileSize: SIZE, updateWhenZooming: false, pane });
    this.on("tileunload", (event) => this.shown.delete((event as L.TileEvent).tile as unknown as HTMLCanvasElement));
  }

  createTile(coords: L.Coords): HTMLElement {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE * Math.min(2, Math.ceil(window.devicePixelRatio || 1));
    this.shown.set(canvas, coords);
    this.draw(canvas, coords);
    return canvas;
  }

  repaint() {
    for (const [canvas, tile] of this.shown) this.draw(canvas, tile);
  }
}

const whole = (region: Region) => L.latLngBounds([region[0], region[1]], [region[2], region[3]]);

// The closest whole zoom that keeps this many metres within a little under half the map.
function zoomFor(metres: number, lat: number, pixels: number): number {
  const perPixel = metres / (0.42 * pixels);
  return Math.max(11, Math.min(19, Math.floor(Math.log2((156_543 * Math.cos((lat * Math.PI) / 180)) / perPixel))));
}

export function WatchMap(props: { region: Region; place: readonly [number, number]; steps: Step[]; taken: number; colour: string }) {
  const { region, place, steps, taken, colour } = props;
  const dark = useDark();
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const veil = useRef<Veil | null>(null);
  const guess = useRef<L.CircleMarker | null>(null);
  const zooming = useRef(false);
  const missed = useRef<(() => void) | null>(null); // the view to go to once the map has stopped zooming

  useEffect(() => {
    if (!box.current) return;
    const m = L.map(box.current, { scrollWheelZoom: false, keyboard: false }).fitBounds(whole(region), { animate: false });
    baseTiles().addTo(m);
    m.createPane("veil").style.zIndex = "300"; // above the street map, which is greyed, and below the dots
    veil.current = new Veil("veil").addTo(m);
    guess.current = L.circleMarker([...place], { radius: 8, color: INK.slate, weight: 2, fill: false, interactive: false }).addTo(m);
    L.circleMarker([...place], { radius: 5.5, color: "var(--card)", weight: 2, fillColor: "var(--ink)", fillOpacity: 1, interactive: false }).addTo(m);
    // Leaflet ignores a new view while it is still zooming to the last one.
    m.on("zoomstart", () => {
      zooming.current = true;
    });
    m.on("zoomend", () => {
      zooming.current = false;
      const go = missed.current;
      missed.current = null;
      go?.();
    });
    map.current = m;
    return () => {
      m.remove();
      map.current = veil.current = guess.current = missed.current = null;
      zooming.current = false;
    };
  }, [region, place]);

  useEffect(() => {
    const v = veil.current;
    if (!v || !box.current) return;
    const shown = steps.slice(0, taken);
    const [line, cloth] = inked(box.current, [colour, "var(--veil)"]);
    v.draw = (canvas, tile) => paint(canvas, tile, region, shown, line, cloth);
    v.repaint();
  }, [region, place, steps, taken, colour, dark]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const last = steps[taken - 1];
    const animate = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    guess.current?.setLatLng(last ? [...last.guess] : whole(region).getCenter()).setStyle({ color: colour });
    const follow = () => {
      if (last) m.setView([...last.guess], zoomFor(last.width, last.guess[0], m.getSize().y), { animate });
      else m.fitBounds(whole(region), { animate });
    };
    if (zooming.current) missed.current = follow;
    else follow();
  }, [region, place, steps, taken, colour]);

  return <div ref={box} className="map watch-map" aria-hidden="true" />;
}
