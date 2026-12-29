// The authorizer's map: the registered zones on the public grid. With a zone chosen, a
// click places it, or one of its corners; with none chosen, a click on a zone chooses it.

import { useEffect, useRef, useState } from "react";
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { Shape } from "#core/geo.ts";
import type { RegisteredZone } from "#core/registry.ts";
import { baseTiles, DEFAULT_VIEW, INK } from "../shared/tiles.ts";
import { boundsOf, drawArea, largestFirst, nameZone, tidyNames } from "../shared/areas.ts";
import { Icon } from "../shared/Icon.tsx";
import { warn } from "../shared/toast.tsx";

const CLOSEST_LINES = 9; // px: any closer and the grid is just grey

export function GridMap(props: {
  zones: RegisteredZone[];
  chosen: number | null;
  unpublished: ReadonlySet<string>; // ids of zones that differ from the edition in force
  gridStep: number;
  look?: readonly Shape[]; // bring these into view, when it changes
  tip?: string; // what a click does now
  onChoose: (index: number) => void;
  onPlace: (lat: number, lon: number) => void;
  onView: (centre: { lat: number; lon: number }) => void;
}) {
  const { zones, chosen, unpublished, gridStep, look, tip } = props;
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const grid = useRef<L.LayerGroup | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const [gridShown, setGridShown] = useState(true);

  function drawGrid() {
    const [m, lines] = [map.current, grid.current];
    if (!m || !lines) return;
    lines.clearLayers();
    const step = latest.current.gridStep / 1_000_000;
    const { lat, lng } = m.getCenter();
    const gap = m.latLngToLayerPoint([lat, lng + step]).x - m.latLngToLayerPoint([lat, lng]).x;
    setGridShown(gap >= CLOSEST_LINES);
    if (gap < CLOSEST_LINES) return;
    const seen = m.getBounds().pad(0.05);
    const line = (points: L.LatLngTuple[]) => L.polyline(points, { color: INK.slate, weight: 0.6, opacity: 0.28, interactive: false }).addTo(lines);
    for (let i = Math.ceil(seen.getWest() / step); i * step <= seen.getEast(); i += 1) line([[seen.getSouth(), i * step], [seen.getNorth(), i * step]]);
    for (let i = Math.ceil(seen.getSouth() / step); i * step <= seen.getNorth(); i += 1) line([[i * step, seen.getWest()], [i * step, seen.getEast()]]);
  }

  useEffect(() => {
    const m = L.map(box.current!, { scrollWheelZoom: true }).setView([DEFAULT_VIEW.lat, DEFAULT_VIEW.lon], 15);
    baseTiles().addTo(m);
    grid.current = L.layerGroup().addTo(m);
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    const all = latest.current.zones;
    if (all.length > 0) m.fitBounds(boundsOf(all).pad(0.15), { maxZoom: 16, animate: false });
    const moved = () => {
      const { lat, lng } = m.getCenter();
      latest.current.onView({ lat, lon: lng });
      drawGrid();
    };
    m.on("moveend", moved);
    m.on("zoomend", () => layer.current && tidyNames(layer.current));
    m.on("click", (e: L.LeafletMouseEvent) => latest.current.chosen !== null && latest.current.onPlace(e.latlng.lat, e.latlng.lng));
    moved();
    const resized = new ResizeObserver(() => m.invalidateSize({ pan: false }));
    resized.observe(box.current!);
    return () => {
      resized.disconnect();
      m.remove();
      map.current = null;
      grid.current = null;
      layer.current = null;
    };
  }, []);

  useEffect(drawGrid, [gridStep]);

  useEffect(() => {
    const group = layer.current;
    if (!group) return;
    group.clearLayers();
    for (const z of [...zones].sort(largestFirst)) {
      const i = zones.indexOf(z);
      const picked = i === chosen;
      const area = drawArea(z, {
        color: INK.intaglio,
        weight: picked ? 2.5 : 1.5,
        dashArray: unpublished.has(z.zoneId) ? "6 5" : undefined,
        fillColor: INK.intaglio,
        fillOpacity: picked ? 0.14 : 0.06,
        interactive: chosen === null,
      }).addTo(group);
      nameZone(area, z.name, picked);
      area.on("click", () => latest.current.onChoose(i));
      if (!picked) continue;
      for (const at of z.corners ?? [z]) L.circleMarker([at.lat, at.lon], { radius: 4.5, color: INK.intaglio, weight: 1, fillOpacity: 1, interactive: false }).addTo(group);
    }
    tidyNames(group);
  }, [zones, chosen, unpublished]);

  // Bring a zone into view when it is chosen from the list, or placed off the screen.
  const place = chosen === null ? undefined : zones[chosen];
  const show = (areas: readonly Shape[]) => map.current?.fitBounds(boundsOf(areas).pad(0.2), { maxZoom: 16 });
  useEffect(() => {
    if (place && map.current && !map.current.getBounds().contains(boundsOf([place]))) show([place]);
  }, [place?.zoneId]);
  useEffect(() => {
    if (place && map.current && !map.current.getBounds().contains([place.lat, place.lon])) map.current.panTo([place.lat, place.lon]);
  }, [place?.lat, place?.lon]);
  useEffect(() => {
    if (look && look.length > 0) show(look);
  }, [look]);

  // Leaflet adds classes of its own to the map's element, so its className must not change.
  return (
    <div className={chosen === null ? "grid-map" : "grid-map placing"}>
      <div className="map" ref={box} aria-label="Map of the registered zones" />
      {(tip || !gridShown) && <p className="map-tip">{tip ?? "Zoom in to see the grid"}</p>}
      <button className="button secondary compact map-here" onClick={() => goHere(map.current)}>
        <Icon name="target" size={16} />
        Where I am
      </button>
    </div>
  );
}

// Takes the map to where this computer is. Its position goes nowhere but to the map, which
// then asks OpenStreetMap for the tiles around it.
function goHere(map: L.Map | null) {
  if (!navigator.geolocation) return warn("This browser can't tell where it is.");
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => map?.setView([coords.latitude, coords.longitude], 16),
    () => warn("The browser didn't say where it is. Allow it in the address bar, or move the map by hand."),
    { enableHighAccuracy: true, timeout: 10_000 },
  );
}

