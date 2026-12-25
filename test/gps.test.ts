// The phone's GPS, against a browser that behaves as Chrome was measured to: a position is
// reported again only when it changes, and a request that joins a running watch waits for that.

import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { Gps } from "../apps/web/src/phone/gps.ts";

const NOW = 1_790_000_000;

class Browser {
  at = NOW;
  lost = false; // no satellites
  watches = 0;
  #place = { latitude: 18.94, longitude: 72.83, accuracy: 9 };
  #known: GeolocationPosition | undefined;
  #listeners = new Map<number, { report: PositionCallback; once: boolean }>();
  #failed: PositionErrorCallback | null | undefined;
  #ids = 0;

  watchPosition = (report: PositionCallback, failed?: PositionErrorCallback | null): number => {
    this.watches++;
    this.#failed = failed;
    return this.#join(report, false);
  };

  getCurrentPosition = (report: PositionCallback, failed?: PositionErrorCallback | null, options?: PositionOptions): void => {
    if (this.#known && this.at * 1000 - this.#known.timestamp <= (options?.maximumAge ?? 0)) return report(this.#known);
    const id = this.#join(report, true);
    setTimeout(() => {
      if (this.#listeners.delete(id)) failed?.({ code: 3 } as GeolocationPositionError);
    }, options?.timeout);
  };

  clearWatch = (id: number): void => void this.#listeners.delete(id);

  move(latitude: number): void {
    this.#place = { ...this.#place, latitude };
    this.#report();
  }

  fail(code: number): void {
    this.#failed?.({ code } as GeolocationPositionError);
  }

  get listeners(): number {
    return this.#listeners.size;
  }

  #join(report: PositionCallback, once: boolean): number {
    const id = ++this.#ids;
    const alone = this.#listeners.size === 0;
    this.#listeners.set(id, { report, once });
    if (alone) queueMicrotask(() => this.#report());
    return id;
  }

  #report(): void {
    if (this.lost) return;
    const position = { coords: { ...this.#place }, timestamp: this.at * 1000 } as GeolocationPosition;
    this.#known = position;
    for (const [id, { report, once }] of [...this.#listeners]) {
      if (once) this.#listeners.delete(id);
      report(position);
    }
  }
}

function phone() {
  const browser = new Browser();
  const seen: number[] = [];
  const denied: boolean[] = [];
  const gps = new Gps({ fix: (fix) => void seen.push(fix.at), problem: (no) => void denied.push(no) }, browser as unknown as Geolocation);
  return { browser, gps, seen, denied };
}

test("a fix can be had now from a phone that lies still", async () => {
  const { browser, gps, seen } = phone();
  gps.start();
  await wait(1);
  browser.at += 60;
  assert.deepEqual(await gps.now(20), { lat: 18.94, lon: 72.83, accuracy: 9, at: NOW + 60, simulated: false });
  await wait(1);
  const before = seen.length;
  browser.move(18.95);
  assert.equal(seen.length, before + 1, "and the watch goes on");
});

test("a phone that lies still goes on giving fixes", async () => {
  const { browser, gps, seen } = phone();
  gps.start();
  await wait(1);
  browser.at += 20;
  gps.refresh(NOW - 1);
  await wait(1);
  assert.deepEqual(seen, [NOW], "its last fix is new enough");
  gps.refresh(NOW + 5);
  await wait(1);
  assert.deepEqual(seen, [NOW, NOW + 20]);
  assert.equal(browser.listeners, 1);
});

test("a search for satellites isn't begun again while it goes on", async () => {
  const { browser, gps, seen } = phone();
  browser.lost = true;
  gps.start();
  for (let t = 1; t < 5; t++) gps.refresh(NOW + t * 10);
  assert.equal(browser.watches, 1);
  browser.lost = false;
  browser.move(18.95);
  assert.equal(seen.length, 1);
});

test("no fix is no fix, and the watch goes on looking", async () => {
  const { browser, gps, seen } = phone();
  browser.lost = true;
  gps.start();
  assert.equal(await gps.now(5), null);
  browser.lost = false;
  browser.move(18.95);
  assert.equal(seen.length, 1);
});

test("two fixes asked for at once leave one watch, and switching off leaves none", async () => {
  const { browser, gps, seen } = phone();
  gps.start();
  await wait(1);
  browser.at += 60;
  await Promise.all([gps.now(20), gps.now(20)]);
  await wait(1);
  assert.equal(browser.listeners, 1);
  gps.stop();
  assert.equal(browser.listeners, 0);
  const before = seen.length;
  browser.move(18.95);
  assert.equal(seen.length, before);
});

test("an owner who says no is told apart from a fix that failed", () => {
  const { browser, gps, denied } = phone();
  gps.start();
  for (const code of [1, 2, 3]) browser.fail(code); // no permission, no position, no time left
  assert.deepEqual(denied, [true, false, false]);
});

test("a phone switched off while it asks stays off", async () => {
  const { browser, gps } = phone();
  browser.lost = true;
  gps.start();
  const asked = gps.now(5);
  gps.stop();
  await asked;
  assert.equal(browser.listeners, 0);
  assert.equal(await gps.now(5), null, "and a fix can still be asked for");
  assert.equal(browser.listeners, 0);
});
