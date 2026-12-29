// The phone the attack lab questions (sim/phone.ts): the project's own phone and QueryGuard
// code behind a line-by-line interface. Each limit can be switched off by itself, so that
// the lab can measure what it adds.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { target, type Command, type Heard, type Reading, type Reply, type Spot } from "../sim/phone.ts";
import { DAY, EAST, NORTH, SITE, T0 } from "./helpers.ts";

const spot = (east: number, north: number, radiusMetres: number): Spot => [SITE.lat + north * NORTH, SITE.lon + east * EAST, radiusMetres];
// Registered zones are centred on the 0.001° grid: about 111 m north and 105 m east a step.
const grid = (east: number, north: number, radiusMetres: number): Spot => [
  Math.round((SITE.lat + north / 1000) * 1e6) / 1e6,
  Math.round((SITE.lon + east / 1000) * 1e6) / 1e6,
  radiusMetres,
];
const [HERE, EAST_OF_HERE, WARD, AWAY] = [grid(0, 0, 100), grid(1, 0, 100), grid(0, -2, 900), grid(30, 0, 100)];
const ZONES = [HERE, EAST_OF_HERE, WARD, AWAY];

// Ten minutes standing 20.5 m east of the site's centre, a fix every 10 s.
const standing: Reading[] = Array.from({ length: 60 }, (_, i) => [T0 + 10 * i, SITE.lat, SITE.lon + 20.5 * EAST, 8]);
const NOW = T0 + 900;

async function lab(options: { zones?: Spot[]; readings?: Reading[] } = {}) {
  const say = target();
  await say({ do: "zones", zones: options.zones ?? ZONES });
  await say({ do: "phone", readings: options.readings ?? standing });
  const ask = (verifier: string, zone: Spot, now = NOW, from = T0 + 60, to = T0 + 120) => say({ do: "ask", verifier, zone, from, to, now });
  return { say, ask };
}

const yes = (zone: Spot): Reply => ({ said: "yes", zone });
const NO: Reply = { said: "no" };
const refused = (reason: string): Reply => ({ said: "refused", reason });

test("without a guard, the phone answers about any circle, as often as it is asked", async () => {
  const { say, ask } = await lab();
  await say({ do: "guard", kind: "open" });
  for (let r = 1; r <= 40; r += 1) assert.deepEqual(await ask("anyone", spot(0, 0, r)), r <= 20 ? NO : yes(spot(0, 0, r)), `radius ${r}`);
});

test("an answer is about where the phone was at the time asked about", async () => {
  const moved: Reading[] = [...standing, ...standing.map(([t, lat, lon, a]): Reading => [t + 3600, lat, lon + 3000 * EAST, a])];
  const { say, ask } = await lab({ readings: moved });
  await say({ do: "guard", kind: "open" });
  const now = T0 + 5000;
  assert.deepEqual(await ask("anyone", HERE, now), yes(HERE));
  assert.deepEqual(await ask("anyone", HERE, now, T0 + 3660, T0 + 3720), NO);
  assert.deepEqual(await ask("anyone", spot(3020, 0, 5), now, T0 + 3660, T0 + 3660), yes(spot(3020, 0, 5)), "a single second is enough");
});

test("QueryGuard answers about registered zones only: a wider one for a circle inside it, nothing for any other", async () => {
  const { say, ask } = await lab();
  await say({ do: "guard", kind: "queryguard", budget: 10, narrowest: 100, pooled: null, verifiers: { desk: "Site A" } });
  assert.deepEqual(await ask("desk", HERE), yes(HERE));
  assert.deepEqual(await ask("desk", AWAY), NO);
  assert.deepEqual(await ask("desk", spot(300, -300, 40)), yes(WARD), "answered for the zone around it");
  assert.deepEqual(await ask("desk", spot(20_000, 0, 40)), refused("no-zone"));
});

test("the list can be longer than a real registry may be, and each zone on it still has to be a sound one", async () => {
  const many = Array.from({ length: 2100 }, (_, i) => grid(100 + (i % 50), Math.floor(i / 50), 100));
  const rules: Command = { do: "guard", kind: "queryguard", budget: 10, narrowest: 100, pooled: null, verifiers: { desk: "Site A" } };
  const { say, ask } = await lab({ zones: [...many, HERE] });
  await say(rules);
  assert.deepEqual(await ask("desk", HERE), yes(HERE));
  assert.deepEqual(await ask("desk", many[0]), NO);
  await say({ do: "zones", zones: [...many, spot(1, 0, 100)] });
  await assert.rejects(say(rules), /no phone would take/, "one that isn't on the grid");
});

test("an organisation's verifiers share one daily limit; another organisation has its own", async () => {
  const { say, ask } = await lab();
  await say({ do: "guard", kind: "queryguard", budget: 2, narrowest: 100, pooled: null, verifiers: { desk: "Site A", gate: "Site A", rival: "Rival" } });
  assert.deepEqual(await ask("desk", HERE), yes(HERE));
  assert.deepEqual(await ask("gate", HERE), yes(HERE));
  assert.deepEqual(await ask("desk", HERE), refused("over-budget"));
  assert.deepEqual(await ask("rival", HERE), yes(HERE));
  assert.deepEqual(await ask("desk", HERE, NOW + DAY), yes(HERE), "a day later there is room again");
});

test("the overlap limit is counted for each organisation", async () => {
  const { say, ask } = await lab({ zones: [HERE, EAST_OF_HERE] });
  await say({ do: "guard", kind: "queryguard", budget: 10, narrowest: 100, pooled: null, verifiers: { desk: "Site A", rival: "Rival" } });
  assert.deepEqual(await ask("desk", HERE), yes(HERE));
  assert.deepEqual(await ask("desk", EAST_OF_HERE), refused("too-narrow"));
  assert.deepEqual(await ask("rival", EAST_OF_HERE), yes(EAST_OF_HERE), "85 m from its centre");
});

test("each limit can be switched off by itself", async () => {
  const { say, ask } = await lab({ zones: [HERE, EAST_OF_HERE] });
  await say({ do: "guard", kind: "queryguard", budget: null, narrowest: 100, pooled: null, verifiers: { desk: "Site A" } });
  for (let i = 0; i < 25; i += 1) assert.deepEqual(await ask("desk", HERE), yes(HERE));
  assert.deepEqual(await ask("desk", EAST_OF_HERE), refused("too-narrow"), "the overlap limit still holds");

  await say({ do: "guard", kind: "queryguard", budget: 3, narrowest: null, pooled: null, verifiers: { desk: "Site A" } });
  assert.deepEqual(await ask("desk", HERE), yes(HERE), "a new guard remembers nothing");
  assert.deepEqual(await ask("desk", EAST_OF_HERE), yes(EAST_OF_HERE));
  assert.deepEqual(await ask("desk", spot(20_000, 0, 40)), refused("no-zone"), "only registered zones, whatever is off");
  assert.deepEqual(await ask("desk", HERE), refused("over-budget"), "the daily limit still holds");
});

test("where refusals are uniform, one reads as no proof", async () => {
  const { say, ask } = await lab({ zones: [HERE, EAST_OF_HERE] });
  await say({ do: "guard", kind: "queryguard", budget: 10, narrowest: 100, pooled: null, refusals: "uniform", verifiers: { desk: "Site A" } });
  assert.deepEqual(await ask("desk", HERE), yes(HERE));
  assert.deepEqual(await ask("desk", EAST_OF_HERE), NO, "though the phone was there");
});

test("the rules are public: an attacker works out every refusal before asking", async () => {
  const zones = Array.from({ length: 36 }, (_, i) => grid(i % 6, Math.floor(i / 6), 100));
  const { say, ask } = await lab({ zones, readings: standing.map(([t, lat, lon, a]) => [t, lat + 250 * NORTH, lon + 250 * EAST, a]) });
  await say({ do: "guard", kind: "queryguard", budget: null, narrowest: 100, pooled: null, verifiers: { desk: "Site A" } });
  const told: Heard[] = [];
  const count = { yes: 0, no: 0, refused: 0 };
  for (let i = 0; i < zones.length; i += 1) {
    const pick = (i * 7) % zones.length;
    const { allowed } = (await say({ do: "allowed", told, zones: [pick], narrowest: 100 })) as { allowed: boolean[] };
    const { said } = (await ask("desk", zones[pick])) as { said: "yes" | "no" | "refused" };
    assert.equal(said !== "refused", allowed[0], `zone ${pick}`);
    if (said !== "refused") told.push([pick, said === "yes", said === "no"]);
    count[said] += 1;
  }
  assert.ok(count.yes >= 1 && count.no >= 3 && count.refused >= 3, JSON.stringify(count));
});

test("a guard that looks at the true answer first refuses less, and its refusals tell on the phone", async () => {
  // After a yes for HERE, a yes for the zone beside it would leave too small a lens, and a
  // no too small a crescent, so it refuses either way, as ours does. After a no for the zone
  // beside it, a yes for HERE leaves too little, but a no would not.
  const { say, ask } = await lab({ zones: [HERE, EAST_OF_HERE, AWAY] });
  const peeking = { do: "guard", kind: "peeking", narrowest: 100 } as const;
  await say(peeking);
  assert.deepEqual(await ask("desk", HERE), yes(HERE));
  assert.deepEqual(await ask("desk", EAST_OF_HERE), refused("too-narrow"));

  const west = await lab({ zones: [HERE, EAST_OF_HERE, AWAY], readings: standing.map(([t, lat, , a]) => [t, lat, SITE.lon - 40 * EAST, a]) });
  await west.say(peeking);
  assert.deepEqual(await west.ask("desk", EAST_OF_HERE), NO);
  assert.deepEqual(await west.ask("desk", HERE), refused("too-narrow"), "so the phone is in HERE");
  const gone = await lab({ zones: [HERE, EAST_OF_HERE, AWAY], readings: standing.map(([t, lat, , a]) => [t, lat, SITE.lon - 400 * EAST, a]) });
  await gone.say(peeking);
  assert.deepEqual(await gone.ask("desk", EAST_OF_HERE), NO);
  assert.deepEqual(await gone.ask("desk", HERE), NO, "and here it isn't");

  // Ours refuses the second question both times, so the refusal says nothing.
  for (const one of [west, gone]) {
    await one.say({ do: "guard", kind: "queryguard", budget: 10, narrowest: 100, pooled: null, verifiers: { desk: "Site A" } });
    assert.deepEqual(await one.ask("desk", EAST_OF_HERE), NO);
    assert.deepEqual(await one.ask("desk", HERE), refused("too-narrow"));
  }

  await west.say({ ...peeking, refusals: "uniform" });
  assert.deepEqual(await west.ask("desk", EAST_OF_HERE), NO);
  assert.deepEqual(await west.ask("desk", HERE), NO);
});

test("the attacker can work out what each answer would leave", async () => {
  const { say } = await lab();
  const disc = Math.PI * 100 ** 2;
  const { areas } = (await say({ do: "areas", told: [[0, true, false]], zones: [1, 3] })) as { areas: [number | null, number | null][] };
  const [[lens, crescent], [far, still]] = areas;
  assert.ok(Math.abs(lens! + crescent! - disc) < disc * 0.01, "the two halves of the circle");
  assert.ok(lens! < crescent!);
  assert.ok(Math.abs(far! - disc) < disc * 0.01 && Math.abs(still! - disc) < disc * 0.01);
  const first = (await say({ do: "areas", told: [], zones: [0] })) as { areas: [number | null, number | null][] };
  assert.equal(first.areas[0][1], null, "a no by itself places the phone nowhere");
});

test("the evidence is rated and gated by the project's own checks", async () => {
  const about = { do: "judge", zone: HERE, from: T0 + 60, to: T0 + 120, asked: NOW } as const;
  const good: Reading = [NOW + 5, SITE.lat, SITE.lon + 20 * EAST, 8];

  const honest = await lab();
  assert.deepEqual(await honest.say(about), { outcome: "proved", gate: "proceed", score: 100, findings: [] });
  assert.deepEqual(await honest.say({ ...about, zone: AWAY }), { outcome: "no-proof" });

  const jumped = await lab({ readings: standing.map(([t, lat, lon, a], i) => [t, lat, i < 3 ? lon + 5000 * EAST : lon, a]) });
  assert.deepEqual(await jumped.say(about), { outcome: "denied", gate: "deny", score: 100, findings: [], tainted: ["jump"] }, "by what was wrong with the batch before it");

  const coarse = await lab({ readings: standing.map(([t, lat, lon]) => [t, lat, lon, 80]) });
  assert.deepEqual(await coarse.say(about), { outcome: "denied", gate: "step-up", score: 70, findings: ["coarse"] });
  assert.deepEqual(await coarse.say({ ...about, fresh: good }), { outcome: "proved", gate: "step-up", score: 70, findings: ["coarse"] });
  assert.deepEqual(await coarse.say({ ...about, fresh: [NOW + 5, SITE.lat, SITE.lon, 80] }), { outcome: "denied", gate: "step-up", score: 70, findings: ["coarse"] });
});

test("a reading can say that the phone lay still, as its motion sensor would", async () => {
  // A fake drive of 600 m to the site in five minutes, then ten minutes there.
  const drive = Array.from({ length: 30 }, (_, i): Reading => [T0 - 300 + 10 * i, SITE.lat, SITE.lon + (620 - 20 * i) * EAST, 8]);
  const about = { do: "judge", zone: HERE, from: T0 + 60, to: T0 + 120, asked: NOW } as const;
  const carried = await lab({ readings: [...drive, ...standing] });
  assert.equal(((await carried.say(about)) as { outcome: string }).outcome, "proved", "it may well have been driven");
  const onDesk = await lab({ readings: [...drive, ...standing].map(([t, lat, lon, a]) => [t, lat, lon, a, true]) });
  assert.deepEqual(await onDesk.say(about), { outcome: "denied", gate: "deny", score: 100, findings: [], tainted: ["glide"] });
});

test("a mistake in the lab is an error, never a wrong result", async () => {
  const { say } = await lab();
  const rules = { do: "guard", kind: "queryguard", budget: 10, narrowest: 100, pooled: null, verifiers: { desk: "Site A" } } as const;
  await say(rules);
  await say({ do: "zones", zones: [spot(10, 10, 100)] });
  await assert.rejects(say(rules), /no phone would take this registry/, "the new zone isn't centred on the grid");
  await assert.rejects(say({ do: "phone", readings: [standing[1], standing[0]] }), /order of time/);
});

test("as a program it reads a command a line and answers a line, and a bad one doesn't stop it", async () => {
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", fileURLToPath(new URL("../sim/phone.ts", import.meta.url))], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  try {
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const say = async (text: string) => {
      child.stdin.write(`${text}\n`);
      return JSON.parse((await lines.next()).value as string);
    };
    assert.deepEqual(await say(JSON.stringify({ do: "zones", zones: ZONES })), { zones: 4 });
    assert.match((await say("{")).error, /JSON/);
    assert.match((await say(JSON.stringify({ do: "dance" }))).error, /dance/);
    assert.deepEqual(await say(JSON.stringify({ do: "phone", readings: standing })), { batches: 10 });
    assert.match((await say(JSON.stringify({ do: "ask", verifier: "desk", zone: HERE, from: T0, to: T0, now: NOW }))).error, /guard/);
    const [exit] = await Promise.all([new Promise((resolve) => child.once("exit", resolve)), child.stdin.end()]);
    assert.equal(exit, 0, "it ends when its input does");
  } finally {
    child.kill();
  }
});

test("the limit on what everybody is told together shows as a plain no, and those who share can work out which", async () => {
  // Three organisations each ask about a zone of their own; the phone is in all three.
  const zones = [HERE, EAST_OF_HERE, grid(0, 1, 100)];
  const { say, ask } = await lab({ zones, readings: standing.map(([t, lat, lon, a]) => [t, lat + 50 * NORTH, lon + 30 * EAST, a]) });
  const firms = { one: "One", two: "Two", three: "Three" };
  const rules = { do: "guard", kind: "queryguard", budget: 10, narrowest: 100, verifiers: firms } as const;
  await say({ ...rules, pooled: null });
  for (const [i, desk] of ["one", "two", "three"].entries()) assert.deepEqual(await ask(desk, zones[i]), yes(zones[i]), desk);
  await say({ ...rules, pooled: 70 });
  assert.deepEqual(await ask("one", zones[0]), yes(zones[0]));
  assert.deepEqual(await ask("two", zones[1]), NO, "though the phone was there");
  const told: Heard[] = [[0, true, false]];
  assert.deepEqual(await say({ do: "withheld", told, zones: [0, 1, 2], pooled: 70 }), { withheld: [false, true, true] });
  assert.deepEqual(await say({ do: "withheld", told, zones: [0, 1, 2], pooled: 10 }), { withheld: [false, false, false] });
});

test("a phone at home answers from one remembered spot, unless that is switched off", async () => {
  // Five minutes at home, then the same spot with 30 m of GPS error either way.
  const home = (t: number, east: number): Reading => [t, SITE.lat, SITE.lon + east * EAST, 8];
  const readings = [...Array.from({ length: 31 }, (_, i) => home(T0 + 10 * i, 0)), home(T0 + 400, -30), home(T0 + 460, 30)];
  const { say, ask } = await lab({ readings });
  const places = async (remembered: boolean) => {
    await say({ do: "phone", readings, places: remembered });
    await say({ do: "guard", kind: "open" });
    const at = async (t: number) => {
      for (const east of [-30, 0, 30]) if (((await ask("anyone", spot(east, 0, 5), T0 + 900, t, t)) as { said: string }).said === "yes") return east;
      return undefined;
    };
    return [await at(T0 + 400), await at(T0 + 460)];
  };
  assert.deepEqual(await places(true), [0, 0]);
  assert.deepEqual(await places(false), [-30, 30]);
});
