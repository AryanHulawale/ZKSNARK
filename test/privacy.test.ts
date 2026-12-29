// Private places and quiet hours: readings the owner never wants used to answer anyone.

import { test } from "node:test";
import assert from "node:assert/strict";
import { encodePoint, isInside, metresBetween, zoneFor } from "../packages/core/src/geo.ts";
import { NO_PRIVACY, hides, inQuietHours, privatePlace, PRIVATE_RADIUS, quietProblem, recordsAt, type Privacy } from "../packages/core/src/privacy.ts";

const HOME = { lat: 18.922, lon: 72.835 };
const at = (north: number, east: number, t = 0) => ({ ...encodePoint(HOME.lat + north / 110_700, HOME.lon + east / 105_300), t: BigInt(t) });
// Seconds since 1970 of a time on 23 December 2026 in India (UTC+5:30).
const time = (hours: number, minutes = 0) => 1_797_964_200 + hours * 3600 + minutes * 60;
const INDIA = -330;

test("a private place covers the spot it was made for, but isn't centred on it", () => {
  const offsets = Array.from({ length: 40 }, () => {
    const place = privatePlace("home", "Home", HOME);
    assert.equal(place.radiusMetres, PRIVATE_RADIUS);
    assert.ok(isInside(encodePoint(HOME.lat, HOME.lon), zoneFor(place)));
    return metresBetween(encodePoint(place.lat, place.lon), encodePoint(HOME.lat, HOME.lon));
  });
  // A circle centred on a home would give the home away. Well inside it, so GPS error doesn't matter.
  assert.ok(Math.min(...offsets) >= 40 && Math.max(...offsets) <= 150, `${offsets.map(Math.round)}`);
  assert.ok(new Set(offsets.map((m) => m.toFixed(3))).size === offsets.length, "moved at random");
});

test("readings at a private place are never used, and the others are", () => {
  const place = { id: "home", name: "Home", ...HOME, radiusMetres: 250 };
  const hidden = hides({ ...NO_PRIVACY, places: [place] }, INDIA);
  assert.deepEqual([hidden(at(0, 0)), hidden(at(240, 0)), hidden(at(260, 0)), hidden(at(0, 3000))], [true, true, false, false]);
  assert.equal(hides(NO_PRIVACY, INDIA)(at(0, 0)), false);
});

test("nor are readings from the quiet hours, by the clock where the phone is", () => {
  const night: Privacy = { ...NO_PRIVACY, quiet: { from: 22 * 60, to: 7 * 60 } };
  const hidden = hides(night, INDIA);
  assert.deepEqual([time(21, 59), time(22), time(23, 59), time(24), time(30, 59), time(31), time(36)].map((t) => hidden(at(0, 0, t))), [false, true, true, true, true, false, false]);
  assert.equal(hides(night, 0)(at(0, 0, time(22))), false, "in London it is only 16:30");
});

test("quiet hours can be within a day, or cross midnight", () => {
  const lunch = { from: 13 * 60, to: 14 * 60 };
  assert.deepEqual([12 * 60 + 59, 13 * 60, 13 * 60 + 59, 14 * 60].map((m) => inQuietHours(lunch, m)), [false, true, true, false]);
  const night = { from: 23 * 60, to: 60 };
  assert.deepEqual([0, 59, 60, 23 * 60 - 1, 23 * 60].map((m) => inQuietHours(night, m)), [true, true, false, false, true]);
});

test("quiet hours that never end, or aren't times, are refused", () => {
  assert.equal(quietProblem({ from: 60, to: 120 }), undefined);
  assert.match(quietProblem({ from: 60, to: 60 }) ?? "", /same/);
  for (const bad of [-1, 1440, 1.5, Number.NaN]) assert.match(quietProblem({ from: bad, to: 60 }) ?? "", /time/, `${bad}`);
});

test("the owner can have nothing recorded in the quiet hours, after work for example", () => {
  const work: Privacy = { ...NO_PRIVACY, quiet: { from: 18 * 60, to: 9 * 60, off: true } };
  const at = (hour: number) => Date.UTC(2026, 0, 5, hour) / 1000;
  assert.deepEqual([8, 9, 17, 18].map((hour) => recordsAt(work, at(hour), 0)), [false, true, true, false]);
  assert.equal(recordsAt(work, at(4), -330), true, "by the phone's own clock: half past nine in India");
  assert.equal(recordsAt({ ...work, quiet: { from: 18 * 60, to: 9 * 60 } }, at(20), 0), true, "otherwise they are only kept back");
  assert.equal(recordsAt(NO_PRIVACY, at(20), 0), true);
});
