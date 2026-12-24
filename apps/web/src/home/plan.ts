// The small plan on the start page. It is drawn in metres and stands for a real spot, and
// whether the phone on it is in the hall is worked out exactly as the circuit does.

import { encodePoint, isInside, zoneFor } from "#core/geo.ts";

export type Spot = { x: number; y: number }; // metres from the plan's left and top edge

export const PLAN = { width: 600, height: 330 };
export const HALL = { lat: 18.939, lon: 72.833, radiusMetres: 100 };
export const HALL_AT: Spot = { x: 352, y: 168 };
const MARGIN = 14;

const zone = zoneFor(HALL);
const tidy = (degrees: number) => Math.round(degrees * 1e6) / 1e6;

export const placeAt = ({ x, y }: Spot) => ({
  lat: tidy(HALL.lat - (y - HALL_AT.y) / Number(zone.kLat)),
  lon: tidy(HALL.lon + (x - HALL_AT.x) / Number(zone.kLon)),
});

export function inHall(spot: Spot): boolean {
  const { lat, lon } = placeAt(spot);
  return isInside(encodePoint(lat, lon), zone);
}

const between = (low: number, value: number, high: number) => Math.max(low, Math.min(high, value));
export const keptOn = ({ x, y }: Spot): Spot => ({ x: between(MARGIN, x, PLAN.width - MARGIN), y: between(MARGIN, y, PLAN.height - MARGIN) });
