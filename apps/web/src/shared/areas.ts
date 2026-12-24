// Areas on a Leaflet map: circles, and the shapes their corners make, with the registered
// zones' names. Where two names would print over one another, only the larger zone's
// shows, or the chosen one's; zooming in brings the other out.

import * as L from "leaflet";
import { areaOf, type Shape } from "#core/geo.ts";

export function drawArea(area: Shape, style: L.PathOptions): L.Circle | L.Polygon {
  if (!area.corners) return L.circle([area.lat, area.lon], { ...style, radius: area.radiusMetres });
  return L.polygon(area.corners.map((c): L.LatLngTuple => [c.lat, c.lon]), style);
}

export function boundsOf(areas: readonly Shape[]): L.LatLngBounds {
  const box = L.latLngBounds([]);
  for (const a of areas) {
    if (a.corners) for (const c of a.corners) box.extend([c.lat, c.lon]);
    else box.extend(L.latLng(a.lat, a.lon).toBounds(2 * a.radiusMetres));
  }
  return box;
}

// The order to draw zones in: a small one ends up on top of a large one around it, where
// it can be seen and clicked.
export const largestFirst = (a: Shape, b: Shape) => areaOf(b) - areaOf(a);

// Each name sits on its zone's top edge, so that a zone inside a larger one keeps its own.
export function nameZone(zone: L.Circle | L.Polygon, name: string, chosen = false): void {
  zone.bindTooltip(name, { permanent: true, direction: "top", className: chosen ? "zone-label chosen" : "zone-label" });
  const box = zone.getBounds();
  zone.openTooltip([box.getNorth(), box.getCenter().lng]);
}

// For when the zones have been drawn, and after every zoom. It goes by the zones, not by
// what is on the screen, where Leaflet leaves the names of removed ones for a moment.
export function tidyNames(zones: L.LayerGroup): void {
  const names: HTMLElement[] = [];
  zones.eachLayer((layer) => {
    const name = layer.getTooltip()?.getElement();
    if (name) names.push(name);
  });
  const chosenFirst = [...names.filter((n) => n.matches(".chosen")), ...names.filter((n) => !n.matches(".chosen"))];
  const shown: DOMRect[] = [];
  for (const name of chosenFirst) {
    const box = name.getBoundingClientRect();
    const clash = shown.some((s) => s.left < box.right && box.left < s.right && s.top < box.bottom && box.top < s.bottom);
    name.style.visibility = clash ? "hidden" : "";
    if (!clash) shown.push(box);
  }
}
