// Map tiles for Leaflet: OpenStreetMap's own tiles, greyed in CSS (.map) so the zones
// stand out. Loading tiles tells the tile server which area is on screen, so the phone
// app only shows a map in simulated mode, never at a real position. OpenStreetMap's
// tile servers are for light use: a real deployment needs a tile provider of its own.

import * as L from "leaflet";

// Where maps open, and where the simulated phone starts: the Gateway of India, Mumbai.
export const DEFAULT_VIEW = { lat: 18.921984, lon: 72.834654 };

export function baseTiles(): L.TileLayer {
  return L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    referrerPolicy: "strict-origin-when-cross-origin", // the tile servers require a Referer
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  });
}

// The theme's own colours, so that what is drawn on a map turns with it.
export const INK = { intaglio: "var(--intaglio)", proved: "var(--proved)", slate: "var(--slate)", waiting: "var(--waiting)", danger: "var(--danger)" };
