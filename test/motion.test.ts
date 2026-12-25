import assert from "node:assert/strict";
import { test } from "node:test";
import { Motion } from "../apps/web/src/phone/motion.ts";

// What the sensor sends twenty times a second, from one moment to another, in ms.
function send(motion: Motion, from: number, to: number, strength = 0.02) {
  for (let t = from; t < to; t += 50) motion.feel(strength, t);
}

test("a phone lies still if its sensor reported all along and felt nothing", () => {
  const motion = new Motion();
  motion.stillSinceLast(0);
  send(motion, 0, 10_000);
  assert.equal(motion.stillSinceLast(10_000), true);
  send(motion, 10_000, 15_000);
  send(motion, 15_000, 15_100, 0.4); // picked up
  send(motion, 15_100, 20_000);
  assert.equal(motion.stillSinceLast(20_000), undefined);
  send(motion, 20_000, 30_000);
  assert.equal(motion.stillSinceLast(30_000), true, "and put down again");
  assert.equal(motion.stillSinceLast(30_010), undefined, "too soon to tell");
});

test("a push counts from any side, and a sensor that says nothing isn't a phone that lies still", () => {
  const browser = new EventTarget();
  const motion = new Motion();
  Object.assign(globalThis, { window: browser });
  try {
    motion.start();
    const sent = (x: number | null, y: number | null, z: number | null) => {
      for (let i = 0; i < 60; i++) browser.dispatchEvent(Object.assign(new Event("devicemotion"), { acceleration: { x, y, z } }));
      return motion.stillSinceLast();
    };
    assert.equal(sent(0.01, 0.02, 0.01), true);
    for (const [x, y, z] of [[0.4, 0, 0], [0, -0.4, 0], [0, 0, 0.4]]) assert.equal(sent(x, y, z), undefined);
    assert.equal(sent(null, null, null), undefined);
    motion.stop();
    assert.equal(sent(0, 0, 0), undefined, "it no longer listens");
  } finally {
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("a phone that slept doesn't say it lay still: it may have been carried anywhere", () => {
  const motion = new Motion();
  motion.stillSinceLast(0);
  send(motion, 0, 5_000);
  send(motion, 305_000, 310_000); // five minutes in a pocket, with the page asleep
  assert.equal(motion.stillSinceLast(310_000), undefined);

  send(motion, 310_000, 315_000);
  assert.equal(motion.stillSinceLast(330_000), undefined, "nor if the sensor went quiet and stayed quiet");
  send(motion, 345_000, 355_000);
  assert.equal(motion.stillSinceLast(355_000), undefined, "or had been quiet before");
  send(motion, 355_000, 365_000);
  assert.equal(motion.stillSinceLast(365_000), true);
});
