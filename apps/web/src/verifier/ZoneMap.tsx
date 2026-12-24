// The verifier's map. The registered zones are thin outlines with their names; what the
// next question is about is solid; the question picked in the list below is dashed, in the
// colour of its answer, with the wider zone it was answered for around it.

import { useEffect, useRef } from "react";
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import { sameShape, shapeText, type Shape } from "#core/geo.ts";
import type { RegisteredZone } from "#core/registry.ts";
import type { QueryState } from "#core/wire.ts";
import { baseTiles, DEFAULT_VIEW, INK } from "../shared/tiles.ts";
import { boundsOf, drawArea, largestFirst, nameZone, tidyNames } from "../shared/areas.ts";

export type Focus = { queryId: string; asked: Shape; answered: Shape | null; state: QueryState };
const STATE_INK: Record<QueryState, string> = {
  waiting: INK.waiting,
  proved: INK.proved,
  denied: INK.danger,
  refused: INK.slate,
  "no-proof": INK.slate,
};

// Brings an area into view, unless it can be seen well enough already.
function bringUp(map: L.Map, areas: readonly Shape[]) {
  const bounds = boundsOf(areas).pad(0.35);
  const closest = Math.min(map.getBoundsZoom(bounds), 17);
  if (map.getBounds().contains(bounds) && map.getZoom() >= closest - 2) return;
  map.fitBounds(bounds, { maxZoom: Math.max(closest - 1, 1) });
}

export function ZoneMap(props: { zones: RegisteredZone[]; about: Shape | null; focus: Focus | null; small?: boolean; onPick: (lat: number, lon: number) => void }) {
  const { zones, about, focus, small, onPick } = props;
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layers = useRef<{ zones: L.LayerGroup; about: L.LayerGroup; focus: L.LayerGroup } | null>(null);
  const fitted = useRef(false);
  const pick = useRef(onPick);
  pick.current = onPick;

  useEffect(() => {
    const m = L.map(box.current!, { scrollWheelZoom: true }).setView([DEFAULT_VIEW.lat, DEFAULT_VIEW.lon], 15);
    baseTiles().addTo(m);
    layers.current = { zones: L.layerGroup().addTo(m), about: L.layerGroup().addTo(m), focus: L.layerGroup().addTo(m) };
    m.on("click", (event: L.LeafletMouseEvent) => pick.current(event.latlng.lat, event.latlng.lng));
    m.on("zoomend", () => layers.current && tidyNames(layers.current.zones));
    map.current = m;
    const resized = new ResizeObserver(() => m.invalidateSize({ pan: false }));
    resized.observe(box.current!);
    return () => {
      resized.disconnect();
      m.remove();
      map.current = null;
      layers.current = null;
      fitted.current = false;
    };
  }, []);

  // The first time there are zones, show them all.
  useEffect(() => {
    if (!layers.current || zones.length === 0 || fitted.current) return;
    map.current?.fitBounds(boundsOf(zones), { maxZoom: 16, animate: false });
    fitted.current = true;
  }, [zones]);

  useEffect(() => {
    const group = layers.current?.zones;
    if (!group) return;
    group.clearLayers();
    for (const z of [...zones].sort(largestFirst)) {
      const area = drawArea(z, { color: INK.slate, weight: 1.25, fillOpacity: 0.03, interactive: false }).addTo(group);
      nameZone(area, z.name, about !== null && sameShape(z, about));
    }
    tidyNames(group);
  }, [zones, about && shapeText(about)]);

  useEffect(() => {
    const group = layers.current?.about;
    if (!group) return;
    group.clearLayers();
    if (!about) return;
    drawArea(about, { color: INK.intaglio, weight: 2.25, fillColor: INK.intaglio, fillOpacity: 0.12, interactive: false }).addTo(group);
    L.circleMarker([about.lat, about.lon], { radius: 4, color: INK.intaglio, weight: 1, fillOpacity: 1, interactive: false }).addTo(group);
    if (!map.current) return;
    if (small) map.current.fitBounds(boundsOf([about]).pad(0.8), { maxZoom: 17, animate: false });
    else bringUp(map.current, [about]);
  }, [about && shapeText(about)]);

  useEffect(() => {
    const group = layers.current?.focus;
    if (!group) return;
    group.clearLayers();
    if (!focus) return;
    const draw = (area: Shape) => drawArea(area, { color: STATE_INK[focus.state], weight: 2, dashArray: "6 5", fillOpacity: 0.05, interactive: false }).addTo(group);
    draw(focus.asked);
    if (focus.answered && !sameShape(focus.answered, focus.asked)) draw(focus.answered);
    if (map.current) bringUp(map.current, focus.answered ? [focus.asked, focus.answered] : [focus.asked]);
  }, [focus?.queryId, focus?.state]);

  // Leaflet adds classes of its own to the map's element, so its className must not change.
  return <div className={small ? "map zone-map small-map" : "map zone-map"} ref={box} aria-label="Map. Click to choose where to ask about." />;
}
