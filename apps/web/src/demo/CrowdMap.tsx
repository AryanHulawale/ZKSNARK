// Where the demo's people are. Only this page knows, because it made them up.

import { useEffect, useRef } from "react";
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import { sameShape, shapeText, type Shape } from "#core/geo.ts";
import type { RegisteredZone } from "#core/registry.ts";
import { boundsOf, drawArea, nameZone } from "../shared/areas.ts";
import { baseTiles, INK } from "../shared/tiles.ts";

export type Dot = { name: string; lat: number; lon: number; look: string }; // look: a class, the colour of the last answer

export function CrowdMap(props: {
  zones: RegisteredZone[]; // the largest first
  dots: Dot[];
  chosen: string;
  asked: Shape[]; // the small circles that were asked about
  known: Shape | null; // the zone the answers were for
  onChoose: (name: string) => void;
}) {
  const { zones, dots, chosen, asked, known, onChoose } = props;
  const box = useRef<HTMLDivElement>(null);
  const layers = useRef<{ zones: L.LayerGroup; asked: L.LayerGroup; dots: L.LayerGroup } | null>(null);
  const choose = useRef(onChoose);
  choose.current = onChoose;

  useEffect(() => {
    const m = L.map(box.current!, { scrollWheelZoom: false });
    m.fitBounds(L.latLngBounds(dots.map((d): L.LatLngTuple => [d.lat, d.lon])).extend(boundsOf(zones)), { padding: [14, 14], maxZoom: 17, animate: false });
    baseTiles().addTo(m);
    layers.current = { zones: L.layerGroup().addTo(m), asked: L.layerGroup().addTo(m), dots: L.layerGroup().addTo(m) };
    return () => {
      m.remove();
      layers.current = null;
    };
  }, []);

  useEffect(() => {
    const group = layers.current?.zones;
    if (!group) return;
    group.clearLayers();
    for (const z of zones) {
      const lit = known !== null && sameShape(z, known);
      const style = lit ? { color: INK.intaglio, weight: 2.25, fillColor: INK.intaglio, fillOpacity: 0.16 } : { color: INK.slate, weight: 1.25, fillOpacity: 0.03 };
      nameZone(drawArea(z, { ...style, interactive: false }).addTo(group), z.name, lit);
    }
  }, [zones, known && shapeText(known)]);

  useEffect(() => {
    const group = layers.current?.asked;
    if (!group) return;
    group.clearLayers();
    for (const area of asked) drawArea(area, { color: INK.danger, weight: 1.25, dashArray: "4 4", fillOpacity: 0.04, interactive: false }).addTo(group);
  }, [asked.map(shapeText).join()]);

  useEffect(() => {
    const group = layers.current?.dots;
    if (!group) return;
    group.clearLayers();
    for (const { name, lat, lon, look } of dots) {
      const className = `disc ${look}${name === chosen ? " chosen" : ""}`;
      const icon = L.divIcon({ className, html: name[0], iconSize: [24, 24] });
      L.marker([lat, lon], { icon, title: name, alt: name, zIndexOffset: name === chosen ? 1000 : 0 })
        .on("click", () => choose.current(name))
        .addTo(group);
    }
  }, [dots.map((d) => `${d.name} ${d.lat} ${d.lon} ${d.look}`).join(), chosen]);

  return <div className="map crowd-map" ref={box} aria-label={`Map of ${zones.map((z) => z.name).join(" and ")}, with ${dots.length} people`} />;
}
