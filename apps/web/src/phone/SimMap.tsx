// The demo map: pick where the simulated phone goes. The registered zones are drawn with
// their names, open questions' areas dashed and private places dotted, so it's easy to
// stand inside or outside one. While the phone travels, a thin line runs from where it is
// to the spot picked.

import { useEffect, useRef } from "react";
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { Shape } from "#core/geo.ts";
import type { RegisteredZone } from "#core/registry.ts";
import { drawArea, largestFirst, nameZone, tidyNames } from "../shared/areas.ts";
import { baseTiles, INK } from "../shared/tiles.ts";

type Point = { lat: number; lon: number };

export function SimMap(props: {
  position: Point;
  destination: Point;
  zones?: RegisteredZone[];
  asked: Shape[];
  kept: Shape[]; // the owner's private places
  onPick: (lat: number, lon: number) => void;
}) {
  const { position, destination, zones, asked, kept, onPick } = props;
  const box = useRef<HTMLDivElement>(null);
  const marker = useRef<L.CircleMarker | null>(null);
  const layers = useRef<{ zones: L.LayerGroup; asked: L.LayerGroup; kept: L.LayerGroup; route: L.LayerGroup } | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const start = useRef(position);

  useEffect(() => {
    const map = L.map(box.current!, { scrollWheelZoom: false }).setView([start.current.lat, start.current.lon], 17);
    baseTiles().addTo(map);
    const group = () => L.layerGroup().addTo(map);
    const drawn = (layers.current = { zones: group(), kept: group(), asked: group(), route: group() });
    marker.current = L.circleMarker([start.current.lat, start.current.lon], {
      radius: 8,
      color: "#ffffff",
      weight: 2,
      fillColor: INK.intaglio,
      fillOpacity: 1,
    }).addTo(map);
    map.on("click", (event: L.LeafletMouseEvent) => pick.current(event.latlng.lat, event.latlng.lng));
    map.on("zoomend", () => tidyNames(drawn.zones));
    const resized = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    resized.observe(box.current!);
    return () => {
      resized.disconnect();
      map.remove();
      marker.current = null;
      layers.current = null;
    };
  }, []);

  useEffect(() => {
    marker.current?.setLatLng([position.lat, position.lon]);
    const layer = layers.current?.route;
    if (!layer) return;
    layer.clearLayers();
    if (position.lat === destination.lat && position.lon === destination.lon) return;
    L.polyline([[position.lat, position.lon], [destination.lat, destination.lon]], { color: INK.intaglio, weight: 1.5, opacity: 0.7 }).addTo(layer);
    L.circleMarker([destination.lat, destination.lon], { radius: 5, color: INK.intaglio, weight: 2, fill: false }).addTo(layer);
  }, [position.lat, position.lon, destination.lat, destination.lon]);

  useEffect(() => {
    const layer = layers.current?.zones;
    if (!layer) return;
    layer.clearLayers();
    for (const zone of [...(zones ?? [])].sort(largestFirst)) {
      nameZone(drawArea(zone, { color: INK.slate, weight: 1.25, fillOpacity: 0.03, interactive: false }).addTo(layer), zone.name);
    }
    tidyNames(layer);
  }, [zones]);

  useEffect(() => {
    const layer = layers.current?.asked;
    if (!layer) return;
    layer.clearLayers();
    for (const area of asked) drawArea(area, { color: INK.intaglio, weight: 1.75, dashArray: "5 5", fillOpacity: 0.05, interactive: false }).addTo(layer);
  }, [asked]);

  useEffect(() => {
    const layer = layers.current?.kept;
    if (!layer) return;
    layer.clearLayers();
    for (const area of kept) drawArea(area, { color: INK.danger, weight: 1.75, dashArray: "1 6", fillOpacity: 0.06, interactive: false }).addTo(layer);
  }, [kept]);

  return <div className="map sim-map" ref={box} aria-label="Map. Click to move the simulated phone." />;
}
