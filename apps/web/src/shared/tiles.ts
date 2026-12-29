// Map tiles for Leaflet, greyed in CSS (.map) so the zones stand out. Loading tiles tells
// the tile server which area is on screen, so the phone app only shows a map in simulated
// mode, never at a real position. They are OpenStreetMap's own, which are for light use,
// unless whoever runs the server has named others, or none (QG_TILES).

import * as L from "leaflet";
import type { MapJson } from "#core/wire.ts";
import { api } from "./http.ts";

// Where maps open, and where the simulated phone starts: the Gateway of India, Mumbai.
export const DEFAULT_VIEW = { lat: 18.921984, lon: 72.834654 };

let source: Promise<MapJson | undefined> | undefined;

// Nothing is asked of any tile server before this server has said which.
export function baseTiles(): L.LayerGroup {
  const layer = L.layerGroup();
  source ??= api<MapJson>("GET", "/api/map").then(
    ({ status, body }) => (status === 200 ? body : undefined),
    () => undefined,
  );
  void source.then((map) => {
    if (!map) source = undefined; // the next map asks again
    if (!map?.url) return;
    L.tileLayer(map.url, {
      maxZoom: 19,
      referrerPolicy: "strict-origin-when-cross-origin", // the tile servers require a Referer
      attribution: creditFor(map),
    }).addTo(layer);
  });
  return layer;
}

function creditFor({ url, credit }: MapJson): string {
  if (url?.startsWith("https://tile.openstreetmap.org/")) return '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
  const text = document.createElement("span");
  text.textContent = credit;
  return text.innerHTML; // Leaflet takes it for HTML
}

// The theme's own colours, so that what is drawn on a map turns with it.
export const INK = { intaglio: "var(--intaglio)", proved: "var(--proved)", slate: "var(--slate)", waiting: "var(--waiting)", danger: "var(--danger)" };
