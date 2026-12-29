// What the owner keeps for themselves, whoever asks: private places and quiet hours.
//
// A reading at a private place, or taken in the quiet hours, is never used to answer
// anything. The phone goes on recording and sealing it like any other, so the server
// sees the same steady batches as always, and a question about such a time gets the same
// "no proof" as one about a time the phone was elsewhere. The owner can also have nothing
// recorded in the quiet hours, after work for example, or pause the phone at any time. That
// does leave a gap, which the server sees.
//
// A private place is a circle somewhat off the spot it is made for. Fitness apps that
// hide a circle around people's homes gave the homes away by where the circle was. Here
// nobody sees the circle, but should it ever get out, its centre isn't the home.

import { randomFraction } from "./bytes.ts";
import { isInside, zoneFor, type Circle, type Point } from "./geo.ts";

export type PrivatePlace = Circle & { id: string; name: string };
export type Quiet = { from: number; to: number; off?: boolean }; // minutes after midnight; from 22:00 to 07:00 crosses it. `off`: nothing is recorded then
export type Privacy = { places: PrivatePlace[]; quiet: Quiet | null };

export const NO_PRIVACY: Privacy = { places: [], quiet: null };
export const PRIVATE_RADIUS = 250; // metres
const SHIFT = { min: 40, max: 150 }; // how far off its spot the circle's centre is

export function privatePlace(id: string, name: string, at: { lat: number; lon: number }): PrivatePlace {
  const [turn, far] = [randomFraction() * 2 * Math.PI, SHIFT.min + 1 + randomFraction() * (SHIFT.max - SHIFT.min - 2)];
  const lat = at.lat + (far * Math.cos(turn)) / 111_200;
  const lon = at.lon + (far * Math.sin(turn)) / (111_200 * Math.cos((at.lat * Math.PI) / 180));
  return { id, name, lat: round(lat), lon: round(lon), radiusMetres: PRIVATE_RADIUS };
}

const round = (degrees: number) => Math.round(degrees * 1e6) / 1e6;


// Whether a sample may not be used. `minutesWest` is the phone's offset from UTC, as
// Date.getTimezoneOffset() gives it: -330 in India.
export function hides(p: Privacy, minutesWest: number): (s: Point & { t: bigint }) => boolean {
  const zones = p.places.map(zoneFor);
  return (s) => {
    if (p.quiet && inQuietHours(p.quiet, minuteOfDay(Number(s.t), minutesWest))) return true;
    return zones.some((z) => isInside(s, z));
  };
}

// Whether the phone records at this time.
export const recordsAt = (p: Privacy, time: number, minutesWest: number) => !(p.quiet?.off && inQuietHours(p.quiet, minuteOfDay(time, minutesWest)));

const minuteOfDay = (time: number, minutesWest: number) => ((Math.floor(time / 60) - minutesWest) % 1440 + 1440) % 1440;

export function inQuietHours({ from, to }: Quiet, minute: number): boolean {
  return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}

export function quietProblem({ from, to }: Quiet): string | undefined {
  const isTime = (m: number) => Number.isInteger(m) && m >= 0 && m < 1440;
  if (!isTime(from) || !isTime(to)) return "Pick a time for both the start and the end.";
  if (from === to) return "The start and the end are the same.";
  return undefined;
}
