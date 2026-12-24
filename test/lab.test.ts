// The arithmetic behind the attack lab's page: scales, stacks of dots, and circles on map tiles.

import { test } from "node:test";
import assert from "node:assert/strict";
import { offsetMetres } from "../packages/core/src/geo.ts";
import { beside, linearScale, logScale, long, pointOnTile, questionsUntil, ringOnTile, shareOf, stackDots } from "../apps/web/src/lab/scale.ts";

const near = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`);

test("a log scale gives each tenfold step the same room", () => {
  const y = logScale(1, 1000, 300, 0);
  assert.equal(y(1), 300);
  near(y(10), 200);
  near(y(100), 100);
  assert.equal(y(1000), 0);
  assert.equal(y(0), 300, "what is below the scale sits on its end");
  assert.equal(y(5000), 0);
});

test("a linear scale is even", () => {
  const x = linearScale(0, 40, 50, 450);
  assert.deepEqual([x(0), x(10), x(40)], [50, 150, 450]);
});

test("lengths are given as people say them", () => {
  assert.deepEqual([0.04, 0.26, 1, 9.94, 13.4, 85.2, 94.5, 999.6, 1204, 14_000].map(long), ["under 0.1 m", "0.3 m", "1 m", "9.9 m", "13 m", "85 m", "95 m", "1 km", "1.2 km", "14 km"]);
});

test("a share is given in words where a number would read oddly", () => {
  assert.deepEqual([0, 0.004, 0.29, 0.996, 1].map(shareOf), ["none", "under 1%", "29%", "over 99%", "all"]);
});

test("the first question after which enough phones were close is found, if there is one", () => {
  assert.equal(questionsUntil([0, 0.1, 0.5, 0.92, 1], 0.9), 3);
  assert.equal(questionsUntil([0, 0.1, 0.9, 1], 0.9), 2, "exactly enough is enough");
  assert.equal(questionsUntil([0, 0.1, 0.2], 0.9), null);
});

test("a readout goes beside its point, and never past the chart's edges", () => {
  assert.equal(beside(100, 150, 600), 112, "to the right, where there is room");
  assert.equal(beside(500, 150, 600), 338, "otherwise to the left");
  assert.equal(beside(200, 230, 326), 96, "with room on neither side, as far right as it goes");
  assert.equal(beside(200, 400, 326), 0, "wider than the chart, from its left edge");
});

test("dots that fall in one slot are stacked, and none is lost", () => {
  const dots = stackDots([12, 200, 201, 17, 203], 10);
  assert.equal(dots.length, 5);
  assert.deepEqual(dots.map((d) => d.value).sort((a, b) => a - b), [12, 17, 200, 201, 203]);
  const places = new Set(dots.map((d) => `${d.at}/${d.level}`));
  assert.equal(places.size, 5, "no two in the same place");
  for (const d of dots) assert.ok(Math.abs(d.at - d.value) <= 5, "within half a slot of its value");
  assert.deepEqual(dots.filter((d) => d.at === 200).map((d) => d.level).sort(), [0, 1, 2]);
});

test("a circle is drawn on a map tile just as the circuit measures it", () => {
  // Mumbai's main station at zoom 16, worked out separately: 0.29813 of the way across tile
  // 46027/29255 and 0.55049 of the way down.
  const [lat, lon] = [18.9398, 72.8355];
  const tile = { x: 46027, y: 29255, z: 16 };
  const middle = pointOnTile(lat, lon, tile);
  near(middle.x, 0.29813 * 256, 0.01);
  near(middle.y, 0.55049 * 256, 0.01);
  near(pointOnTile(lat, lon, { ...tile, x: 46028 }).x, middle.x - 256);

  for (const radius of [100, 5000]) {
    const ring = ringOnTile([lat, lon, radius], tile);
    assert.ok(ring.length >= 360);
    // Turn each point of the ring back into degrees, and measure it with the circuit's own map.
    const world = 256 * 2 ** tile.z;
    for (const { x, y } of ring) {
      const at = { lon: ((x + tile.x * 256) / world) * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + tile.y * 256)) / world))) * 180) / Math.PI };
      const offset = offsetMetres({ lat, lon }, at);
      near(Math.hypot(offset.x, offset.y), radius, 0.01);
    }
  }
});
