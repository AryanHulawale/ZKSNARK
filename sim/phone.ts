// The phone the attack lab questions (phase 6).
//
// The attackers are Python programs (sim/lab). They write this one a command a line, in
// JSON, and get an answer a line back. What an answer shows is what a verifier would see:
// yes, no proof, or a refusal. Behind it are the project's own phone (prover.ts), its
// QueryGuard (guard.ts) and the order an answer is given in (answering.ts), so the lab
// measures the real rules, not a copy of them.
//
// Two things differ from a real phone:
//   - the proof is a stand-in. A real one takes about a third of a second to make, and who is
//     told yes or no doesn't depend on it;
//   - a limit can be switched off, to measure what it adds.
//
// "peeking" is a guard we did NOT build. It looks at the true answer first, and refuses only
// when that answer would give too much away. The lab shows what is wrong with that.
//
// QueryGuard's rules are public, so an attacker may work out what it will do before asking.
// "allowed", "withheld" and "areas" do that, from what the attacker has been told and never
// from the phone.

import { createInterface } from "node:readline";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { answerQuestion } from "../packages/core/src/answering.ts";
import { makeBatch, type Batch } from "../packages/core/src/commitment.ts";
import { createDeviceKeys, type DeviceKeys } from "../packages/core/src/device.ts";
import { sameShape, type Circle } from "../packages/core/src/geo.ts";
import { narrowestArea, pooledArea, QueryGuard } from "../packages/core/src/guard.ts";
import { assess, decide, gateFor, type Finding, type Gate } from "../packages/core/src/integrity.ts";
import { closestPlacing, narrowestAfter, type Told } from "../packages/core/src/overlap.ts";
import { signQuestion, type Query } from "../packages/core/src/protocol.ts";
import { ProverDevice, type Prove } from "../packages/core/src/prover.ts";
import { DEFAULT_POLICY, MAX_ZONES, signRegistry, type Policy, type Refusals, type RegisteredZone, type SignedRegistry } from "../packages/core/src/registry.ts";

export type Spot = [lat: number, lon: number, radiusMetres: number];
// `still`: the phone's motion sensor says it has lain still since the reading before.
export type Reading = [t: number, lat: number, lon: number, accuracy: number, still?: boolean];
// What an attacker was told about a registered zone, by the zone's place in the list.
export type Heard = [zone: number, yes: boolean, no: boolean];

export type Command =
  | { do: "zones"; zones: Spot[] } // the zones the authorizer registers
  // A new phone, with what it recorded. `places` false: one that doesn't remember places.
  | { do: "phone"; readings: Reading[]; places?: boolean }
  | { do: "guard"; kind: "open" } // any circle is answered
  | {
      do: "guard";
      kind: "queryguard";
      budget: number | null; // questions a day for each organisation; null: no daily limit
      narrowest: number | null; // metres; null: no overlap limit
      pooled: number | null; // metres; null: no limit on what everybody is told together
      refusals?: Refusals;
      verifiers: Record<string, string>; // verifier id -> organisation
    }
  | { do: "guard"; kind: "peeking"; narrowest: number; refusals?: Refusals }
  | { do: "ask"; verifier: string; zone: Spot; from: number; to: number; now: number }
  | { do: "allowed"; told: Heard[]; zones: number[]; narrowest: number }
  | { do: "withheld"; told: Heard[]; zones: number[]; pooled: number } // told to everybody together
  | { do: "areas"; told: Heard[]; zones: number[] }
  | { do: "judge"; zone: Spot; from: number; to: number; asked: number; fresh?: Reading };

// `tainted` is what was wrong with a bad batch close enough to deny this one.
export type Verdict = { outcome: "no-proof" } | { outcome: "proved" | "denied"; gate: Gate; score: number; findings: Finding[]; tainted?: Finding[] };

export type Reply =
  | { said: "yes"; zone: Spot } // the zone the proof is about
  | { said: "no" }
  | { said: "refused"; reason: string }
  | { zones: number }
  | { batches: number }
  | { ready: true }
  | { allowed: boolean[] }
  | { withheld: boolean[] }
  | { areas: [ifYes: number | null, ifNo: number | null][] } // m²; null: the phone is placed nowhere
  | Verdict;

const SEAL_EVERY = 60; // s: the phone app seals a batch each minute
const PURPOSE = "Attack lab";

const standIn: Prove = async () => ({
  proof: { pi_a: ["1", "2", "1"], pi_b: [["1", "2"], ["3", "4"], ["1", "0"]], pi_c: ["1", "2", "1"], protocol: "groth16", curve: "bn128" },
});

const circle = ([lat, lon, radiusMetres]: Spot): Circle => ({ lat, lon, radiusMetres });
const spot = ({ lat, lon, radiusMetres }: Circle): Spot => [lat, lon, radiusMetres];
const finite = (area: number) => (Number.isFinite(area) ? area : null);

type Guard = (query: Query, now: number) => Promise<Reply>;

// A phone to question. Takes one command at a time.
export function target(): (command: Command) => Promise<Reply> {
  let zones: RegisteredZone[] = [];
  let phone: { device: ProverDevice; keys: DeviceKeys } | undefined;
  let guard: Guard | undefined;
  const verifiers = new Map<string, DeviceKeys>();
  const editions = new Map<string, { authorizer: string; registry: SignedRegistry }>();
  let nonce = 0n;

  const device = () => {
    if (!phone) throw new Error("there is no phone yet");
    return phone.device;
  };
  const keysOf = async (verifier: string) => {
    const keys = verifiers.get(verifier) ?? (await createDeviceKeys());
    verifiers.set(verifier, keys);
    return keys;
  };
  const question = async (verifier: string, zone: Spot, from: number, to: number, now: number) =>
    signQuestion(await keysOf(verifier), {
      verifierId: verifier,
      deviceId: device().deviceId,
      zone: circle(zone),
      side: "inside",
      parts: 1,
      purpose: PURPOSE,
      tStart: from,
      tEnd: to,
      nonce: (nonce += 1n),
      issuedAt: now,
      expiresAt: now + 600,
    });

  const recorded = async (readings: Reading[], places: boolean) => {
    const keys = await createDeviceKeys();
    const sealed: Batch[] = [];
    let made = new ProverDevice(keys, standIn);
    const seal = async () => {
      if (places) return made.accepted((await made.closeBatch()).root);
      // The same readings sealed where the GPS put them, as the phone did before.
      const { open, last } = made.state;
      sealed.push(await makeBatch(open.map(({ at: _, ...fix }) => fix), { previous: last }));
      made = new ProverDevice(keys, standIn, { last: open.at(-1) });
    };
    let started = readings[0][0];
    for (const [t, lat, lon, accuracy, still] of readings) {
      if (t - started >= SEAL_EVERY) {
        await seal();
        started = t;
      }
      if (!made.record(lat, lon, t, { accuracy, still })) throw new Error("the readings must be in order of time");
    }
    await seal();
    return { device: places ? made : new ProverDevice(keys, standIn, { batches: sealed }), keys };
  };

  // The registry with these limits, signed by an authorizer and checked as any phone does.
  // The lab's list is a worst case, longer than a registry may be, so it is checked in parts.
  // An edition is signed once and used for every guard with the same rules.
  const edition = async (policy: Policy, organisations: Record<string, string>) => {
    const key = JSON.stringify([policy, organisations]);
    const known = editions.get(key);
    if (known) return known;
    const authorizer = await createDeviceKeys();
    const credentials = await Promise.all(
      Object.entries(organisations).map(async ([verifierId, organisation]) => ({
        verifierId,
        name: verifierId,
        organisation,
        purposes: [PURPOSE],
        publicKey: (await keysOf(verifierId)).publicKey,
        expiresAt: Number.MAX_SAFE_INTEGER,
      })),
    );
    const signed = (some: RegisteredZone[]) => signRegistry(authorizer, { version: 1, issuedAt: 0, policy, zones: some, verifiers: credentials });
    for (let from = 0; from === 0 || from < zones.length; from += MAX_ZONES) {
      const learned = await new QueryGuard("any phone").learn(authorizer.publicKey, await signed(zones.slice(from, from + MAX_ZONES)));
      if (learned !== "adopted") throw new Error(`no phone would take this registry: ${learned}`);
    }
    const registry = await signed(zones);
    const made = { authorizer: authorizer.publicKey, registry };
    editions.set(key, made);
    return made;
  };

  const open: Guard = async (query) => {
    const response = await device().respond(query, { ...query.zone, zoneId: "any", name: "any" });
    return response.kind === "proof" ? { said: "yes", zone: spot(query.zone) } : { said: "no" };
  };

  const queryGuard = async (command: Extract<Command, { kind: "queryguard" }>): Promise<Guard> => {
    const { budget, narrowest, pooled, refusals = "explained", verifiers: organisations } = command;
    const real: Policy = { ...DEFAULT_POLICY, refusals, pooledMetres: pooled ?? 0, ...(budget !== null && { budget }), ...(narrowest !== null && { narrowestMetres: narrowest }) };
    const { authorizer, registry } = await edition(real, organisations);
    // The authorizer's own rules allow no registry without limits, so a limit is switched
    // off here, in a phone that has already checked and stored its rules.
    const policy: Policy = { ...real, ...(budget === null && { budget: Number.MAX_SAFE_INTEGER }), ...(narrowest === null && { narrowestMetres: 0 }) };
    const consents = Object.fromEntries(Object.keys(organisations).map((id) => [id, { granted: true, time: 0 }]));
    const { deviceId } = device();
    let rules = new QueryGuard(deviceId, { authorizer, registry: { ...registry, policy }, consents });
    return async (query, now) => {
      const { ruling, sent } = await answerQuestion({
        phone: device(),
        guard: rules,
        query,
        now: () => now,
        stepUp: async () => undefined,
        save: async () => {},
        send: async ({ kind }) => ({ state: kind === "proof" ? "proved" : kind === "refuse" ? "refused" : "no-proof" }),
      });
      if (!sent) throw new Error(`QueryGuard ignored the question: ${"reason" in ruling ? ruling.reason : ruling.action}`);
      // With no overlap limit to keep, remembering every answer would only slow it down.
      if (narrowest === null && pooled === null) rules = new QueryGuard(deviceId, { ...rules.state, told: [] });
      if (sent.kind === "refuse") return { said: "refused", reason: sent.reason };
      if (sent.kind === "decline") return { said: "no" };
      return { said: "yes", zone: spot(zones.find((z) => z.zoneId === sent.zoneId)!) };
    };
  };

  const peeking = ({ narrowest, refusals = "explained" }: Extract<Command, { kind: "peeking" }>): Guard => {
    const limit = narrowestArea({ ...DEFAULT_POLICY, narrowestMetres: narrowest });
    const refuse = (reason: string): Reply => (refusals === "uniform" ? { said: "no" } : { said: "refused", reason });
    let told: Told[] = [];
    return async (query) => {
      const zone = zones.find((z) => sameShape(z, query.zone));
      if (!zone) return refuse("no-zone");
      const inside = device().canProve(query, zone);
      const after = [...told, { zone, yes: inside, no: !inside }];
      if (closestPlacing(after) < limit) return refuse("too-narrow");
      told = after;
      return inside ? { said: "yes", zone: spot(zone) } : { said: "no" };
    };
  };

  const heard = (told: Heard[]): Told[] => told.map(([zone, yes, no]) => ({ zone: zones[zone], yes, no }));

  // What the assurance gate makes of the phone's evidence, with a fresh fix if one is given.
  const judge = async ({ zone, from, to, asked, fresh }: Extract<Command, { do: "judge" }>): Promise<Verdict> => {
    const plan = device().plan(await question("judge", zone, from, to, asked), { ...circle(zone), zoneId: "site", name: "Site" });
    if (!plan) return { outcome: "no-proof" };
    const { assessment, gate, taintedBy } = plan;
    let stepUp = null;
    if (gate === "step-up" && fresh) {
      const copy = new ProverDevice(phone!.keys, standIn, device().state); // judging leaves the phone as it was
      const [t, lat, lon, accuracy, still] = fresh;
      if (!copy.record(lat, lon, t, { accuracy, still })) throw new Error("the fresh fix must be later than the readings");
      const { root, tFrom, tTo, integrity } = await copy.closeBatch();
      stepUp = { root, tFrom, tTo, level: assess(integrity).level };
    }
    const low = taintedBy && { ...taintedBy, root: "", level: "low" as const };
    const bad = taintedBy && device().state.batches.find((b) => b.tFrom === taintedBy.tFrom && b.tTo === taintedBy.tTo);
    const outcome = decide({ ...assessment, gate: gateFor(assessment.level), taintedBy: low, stepUp, site: null }, asked);
    return { outcome, gate, score: assessment.score, findings: assessment.findings, ...(bad && { tainted: assess(bad.integrity).findings }) };
  };

  return async (command) => {
    switch (command.do) {
      case "zones":
        zones = command.zones.map((z, i) => ({ ...circle(z), zoneId: `zone-${i}`, name: `Zone ${i}` }));
        editions.clear();
        return { zones: zones.length };
      case "phone":
        phone = await recorded(command.readings, command.places ?? true);
        guard = undefined;
        return { batches: phone.device.state.batches.length };
      case "guard":
        guard = command.kind === "open" ? open : command.kind === "peeking" ? peeking(command) : await queryGuard(command);
        return { ready: true };
      case "ask": {
        if (!guard) throw new Error("there is no guard yet");
        return guard(await question(command.verifier, command.zone, command.from, command.to, command.now), command.now);
      }
      case "allowed": {
        const [told, limit] = [heard(command.told), narrowestArea({ ...DEFAULT_POLICY, narrowestMetres: command.narrowest })];
        return { allowed: command.zones.map((z) => narrowestAfter(zones[z], told) >= limit) };
      }
      case "withheld": {
        const [told, limit] = [heard(command.told), pooledArea({ ...DEFAULT_POLICY, pooledMetres: command.pooled })];
        return { withheld: command.zones.map((z) => narrowestAfter(zones[z], told) < limit) };
      }
      case "areas": {
        const told = heard(command.told);
        const left = (zone: Circle, yes: boolean) => finite(closestPlacing([...told, { zone, yes, no: !yes }]));
        return { areas: command.zones.map((z) => [left(zones[z], true), left(zones[z], false)]) };
      }
      case "judge":
        return judge(command);
      default:
        throw new Error(`unknown command: ${(command as { do?: unknown }).do}`);
    }
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const say = target();
  for await (const line of createInterface({ input: process.stdin })) {
    let reply: Reply | { error: string };
    try {
      reply = await say(JSON.parse(line) as Command);
    } catch (e) {
      reply = { error: e instanceof Error ? e.message : String(e) };
    }
    process.stdout.write(`${JSON.stringify(reply)}\n`);
  }
}
