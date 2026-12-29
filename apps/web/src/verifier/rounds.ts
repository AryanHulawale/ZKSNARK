// The rounds of one verifier, kept in this browser: asked at once, or planned and asked by
// themselves when their time is over. Each is saved as it goes, so one that a reload or a lost
// connection broke off goes on where it was. The answers are kept with it once they are final,
// so that a sheet from last month needs nothing from the server.
//
// What is in the browser's storage counts, and nothing is kept here beside it: the dashboard
// may be open in several tabs. A change is made under a lock, so tabs don't undo each other's.

import { bareShape } from "#core/geo.ts";
import type { Window } from "#core/protocol.ts";
import type { RegisteredZone } from "#core/registry.ts";
import type { ResultJson } from "#core/wire.ts";
import type { Storage } from "../shared/storage.ts";
import type { Check } from "./check.ts";
import type { Person } from "./people.ts";
import { endedWith, type Asked, type ByHand, type Ended, type Round, type Who } from "./sheet.ts";
import type { About } from "./signer.ts";

// What asking takes: the time, whom and what about, and the server.
export type Asker = {
  now: () => number;
  ready: () => boolean; // whether this verifier may ask at all right now
  team: () => Team;
  zones: () => readonly RegisteredZone[];
  remember: () => number; // s: how far back phones can answer
  ask: (about: Omit<About, "verifierId">) => Promise<{ queryId: string } | { problem: string }>; // throws if the server is away
  answersAbout: (time: Window) => Promise<ResultJson[]>; // all of this verifier's about any part of it
  check: (answer: ResultJson) => Promise<Check>;
};
type Lock = <T>(name: string, work: () => Promise<T>) => Promise<T>;

export const ASK_AFTER = 90; // s: phones seal their readings every minute
const OPEN_FOR = 610; // s: after this no question can still be answered
const LOOK_EVERY = 10; // s
const AT_ONCE = 4; // questions on their way, so that a far-off server doesn't hold up a long list
const SAVE_EVERY = 10; // questions, while a round is being asked
const LONGEST_MEMORY = 8 * 86_400; // no phone remembers more, so nothing older is asked or waited for

// "missed": it was planned, and nothing asked it while the phones still remembered.
export type Standing = "planned" | "missed" | "asking" | "open" | "done";

export type Team = { people: readonly Person[]; allowed: ReadonlySet<string> }; // the phones that let this verifier ask

// Everybody a round is for, each with their phone. With everybody come the phones that nobody
// has put a name to.
export function whoIsOn(who: Who | undefined, { people, allowed }: Team): Asked[] {
  const lines = people
    .filter((p) => (who?.personId ? p.id === who.personId : !who?.group || p.group === who.group))
    .map(({ id, name, number, group, deviceId }): Asked => {
      const about = { personId: id, name, number, group };
      return deviceId && allowed.has(deviceId) ? { ...about, deviceId } : { ...about, deviceId: "", problem: "no-phone" };
    });
  if (who?.personId || who?.group) return lines;
  const known = new Set(people.map((p) => p.deviceId));
  return [...lines, ...[...allowed].filter((id) => !known.has(id)).map((deviceId) => ({ deviceId }))];
}

// Their keys are in the order of time, so a day or a month is read without the rest.
export const allRounds = (verifierId: string) => `round ${verifierId} `;
export const roundKey = (verifierId: string, t: number, id = "") => `${allRounds(verifierId)}${String(Math.max(0, Math.floor(t))).padStart(11, "0")} ${id}`;

const isLeft = (a: Asked) => a.queryId === undefined && a.problem === undefined;
const isOpen = (a: Asked) => a.queryId !== undefined && !a.ended;

export class Rounds {
  readonly #name: string;
  readonly #storage: Storage;
  readonly #lock: Lock;
  readonly #asker: Asker;
  readonly #tell: () => void;
  readonly #listeners = new Set<() => void>();
  readonly #lookedAt = new Map<string, number>(); // by round, when its answers were last asked for
  #version = 0;
  #heard: ReadonlyMap<string, ResultJson> = new Map();
  #following: Promise<void> | null = null;

  // `tell` is for the verifier's other tabs, which then call `changed`.
  constructor(verifierId: string, { storage, lock, asker, tell }: { storage: Storage; lock: Lock; asker: Asker; tell: () => void }) {
    this.#name = verifierId;
    this.#storage = storage;
    this.#lock = lock;
    this.#asker = asker;
    this.#tell = tell;
  }

  // React reads it through these two: the version changes whenever a round does.
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };
  getVersion = () => this.#version;

  // Another tab made a change.
  changed = () => {
    this.#version += 1;
    for (const listener of this.#listeners) listener();
  };

  #made() {
    this.changed();
    this.#tell();
  }

  // ---------------- what is kept ----------------

  #keyAt = (t: number, id?: string) => roundKey(this.#name, t, id);
  #key = ({ tEnd, id }: Pick<Round, "tEnd" | "id">) => this.#keyAt(tEnd, id);

  // Those that end within these times, in their order.
  async between(from: number, to: number): Promise<Round[]> {
    return [...(await this.#storage.readBetween<Round>(this.#keyAt(from), this.#keyAt(to, "\uffff"))).values()];
  }

  async #write(rounds: readonly Round[]): Promise<void> {
    await this.#storage.writeAll(new Map(rounds.map((r) => [this.#key(r), r])));
    this.#made();
  }

  // The round as it is kept now, with a change made to it. None if it was deleted meanwhile.
  #change(round: Round, change: (now: Round) => Round): Promise<Round | undefined> {
    return this.#lock(`queryguard-round-${round.id}`, async () => {
      const now = await this.#storage.read<Round>(this.#key(round));
      if (!now) return undefined;
      const next = change(now);
      if (next !== now) await this.#write([next]);
      return next;
    });
  }

  // Once, before the rest: takes over the list that older versions kept, and deletes what is
  // older than the rules say.
  async open(keepSeconds: number): Promise<void> {
    const list = `rounds ${this.#name}`;
    const before = await this.#storage.read<Round[]>(list);
    if (before) {
      await this.#write(before);
      await this.#storage.write(list, undefined);
    }
    const old = await this.#storage.readBetween<Round>(this.#keyAt(0), this.#keyAt(this.#asker.now() - keepSeconds));
    if (old.size > 0) await this.#storage.writeAll(new Map([...old.keys()].map((key) => [key, undefined])));
  }

  async remove(rounds: readonly Round[]): Promise<void> {
    await this.#storage.writeAll(new Map(rounds.map((r) => [this.#key(r), undefined])));
    this.#made();
  }

  plan = (rounds: readonly Round[]): Promise<void> => this.#write(rounds);

  // ---------------- how one stands ----------------

  standing = ({ takenAt, tEnd, asked }: Round): Standing => {
    if (takenAt === null) return tEnd <= this.#asker.now() - this.#asker.remember() ? "missed" : "planned";
    return asked.some(isLeft) ? "asking" : asked.some(isOpen) ? "open" : "done";
  };

  // Who can be asked again, by their place on the round: those who proved nothing and have a
  // phone to ask, as long as it remembers the time.
  canAskAgain = (round: Round): number[] => {
    if (round.takenAt === null || !this.#remembered(round)) return [];
    return round.asked.flatMap((a, i) => {
      const done = a.problem !== undefined || (a.ended && !["present", "elsewhere"].includes(a.ended.mark));
      return done && this.#phoneOf(a) ? [i] : [];
    });
  };

  // A question about several stretches needs all of them, any other some of its time.
  #remembered = ({ tStart, tEnd, parts }: Round) => (parts > 1 ? tStart : tEnd) > this.#asker.now() - this.#asker.remember();

  // The phone they have now, which may not be the one they had.
  #phoneOf({ personId, deviceId }: Asked): string {
    const { people, allowed } = this.#asker.team();
    const theirs = personId ? people.find((p) => p.id === personId)?.deviceId : deviceId;
    return theirs && allowed.has(theirs) ? theirs : "";
  }

  // ---------------- asking ----------------

  // Ask it now. It is on the list before the first question goes out.
  take = async (round: Round): Promise<Round> => {
    const taken = this.#readied(round);
    await this.#write([taken]);
    return this.#ask(taken);
  };

  // A sheet for a planned round that nobody asked in time, to fill in by hand.
  async fillIn(round: Round): Promise<void> {
    await this.#change(round, (r) => {
      if (r.takenAt !== null) return r;
      const { asked, ...rest } = this.#readied(r);
      return { ...rest, asked: asked.map((a) => (isLeft(a) ? { ...a, problem: "too-late" } : a)) };
    });
  }

  #readied(round: Round): Round {
    const zone = round.zoneId ? this.#asker.zones().find((z) => z.zoneId === round.zoneId) : undefined;
    const lost = round.zoneId !== undefined && !zone;
    const asked = whoIsOn(round.who, this.#asker.team()).map((a) => (lost && isLeft(a) ? { ...a, problem: "unknown-zone" } : a));
    return { ...round, ...(zone && { zone: bareShape(zone), zoneName: zone.name }), takenAt: this.#asker.now(), asked };
  }

  // Put the question to everybody on it who wasn't asked yet, a few at a time. What came of it
  // is saved as it goes; if the server goes away, the rest is asked another time.
  #ask(round: Round): Promise<Round> {
    return this.#lock(`queryguard-asking-${round.id}`, async () => {
      let now = (await this.#storage.read<Round>(this.#key(round))) ?? round;
      const { zone, purpose, parts, tStart, tEnd } = now;
      let told = new Map<number, Pick<Asked, "queryId" | "problem">>();
      const save = async () => {
        const saving = told;
        told = new Map();
        if (saving.size > 0) now = (await this.#change(now, (r) => ({ ...r, asked: r.asked.map((a, i) => ({ ...a, ...saving.get(i) })) }))) ?? now;
      };
      const left = [...now.asked.entries()].filter(([, a]) => isLeft(a)).values();
      let failed: unknown;
      const askOn = async () => {
        for (const [i, { deviceId }] of left) {
          try {
            told.set(i, await this.#asker.ask({ deviceId, side: "inside", zone, purpose, parts, tStart, tEnd }));
          } catch (error) {
            failed ??= error;
          }
          if (failed) return;
          if (told.size >= SAVE_EVERY) await save();
        }
      };
      await Promise.all(Array.from({ length: AT_ONCE }, askOn));
      await save();
      if (failed) throw failed;
      return now;
    });
  }

  async askAgain(round: Round): Promise<void> {
    const again = new Set(this.canAskAgain(round));
    const next = await this.#change(round, (r) => ({
      ...r,
      asked: r.asked.map((a, i) => {
        if (!again.has(i)) return a;
        const { queryId: _query, problem: _problem, ended: _ended, ...who } = a;
        return { ...who, deviceId: this.#phoneOf(a) };
      }),
    }));
    if (next) await this.#ask(next);
  }

  setByHand(round: Round, at: number, byHand: ByHand | undefined): Promise<Round | undefined> {
    return this.#change(round, (r) => ({
      ...r,
      asked: r.asked.map((a, i) => {
        if (i !== at) return a;
        const { byHand: _before, ...rest } = a;
        return byHand ? { ...rest, byHand } : rest;
      }),
    }));
  }

  // ---------------- by itself ----------------

  // Now and then, while the dashboard is open: ask the planned rounds whose time is over, go on
  // with those that were broken off, and look for the answers still missing.
  async tick(): Promise<void> {
    if (!this.#asker.ready()) return;
    const now = this.#asker.now();
    await this.#lock(`queryguard-rounds-${this.#name}`, async () => {
      for (const round of await this.between(now - LONGEST_MEMORY, now)) {
        const { takenAt, tEnd, asked } = round;
        if (takenAt === null && tEnd + ASK_AFTER <= now && this.#remembered(round)) {
          const taken = await this.#change(round, (r) => (r.takenAt === null ? this.#readied(r) : r));
          if (taken) await this.#ask(taken);
        } else if (takenAt !== null && asked.some(isLeft)) await this.#ask(round);
      }
    });
    await this.#follow();
  }

  // The newest answers the dashboard has.
  hear(answers: readonly ResultJson[]): Promise<void> {
    this.#heard = new Map(answers.map((a) => [a.queryId, a]));
    return this.#follow();
  }

  // One at a time; whatever comes meanwhile is seen to right after.
  #follow(): Promise<void> {
    const next = (this.#following ?? Promise.resolve()).catch(() => {}).then(() => this.#keepAnswers());
    this.#following = next;
    return next;
  }

  async #keepAnswers(): Promise<void> {
    const now = this.#asker.now();
    for (const round of await this.between(now - LONGEST_MEMORY, now)) {
      const open = round.asked.filter(isOpen);
      if (open.length === 0) continue;
      let answers = this.#heard;
      let all = false; // whether `answers` has every one the server has
      if (open.some((a) => !answers.has(a.queryId!)) && now >= (this.#lookedAt.get(round.id) ?? 0) + LOOK_EVERY) {
        this.#lookedAt.set(round.id, now);
        answers = new Map([...answers, ...(await this.#asker.answersAbout(round)).map((a) => [a.queryId, a] as const)]);
        all = true;
      }
      const ended = new Map<string, Ended>();
      for (const { queryId } of open) {
        const answer = answers.get(queryId!);
        const found = answer ? await this.#endOf(answer, round) : all && now > round.takenAt! + OPEN_FOR ? GONE : undefined;
        if (found) ended.set(queryId!, found);
      }
      if (ended.size === 0) continue;
      await this.#change(round, (r) => ({ ...r, asked: r.asked.map((a) => (a.queryId && !a.ended && ended.has(a.queryId) ? { ...a, ended: ended.get(a.queryId)! } : a)) }));
    }
  }

  async #endOf(answer: ResultJson, round: Round): Promise<Ended | undefined> {
    if (answer.state === "waiting") return undefined;
    const check = answer.proofs ? await this.#asker.check(answer) : undefined;
    return endedWith(answer, check, round.zone, [...this.#asker.zones()]);
  }
}

const GONE: Ended = { mark: "gone", detail: "The server doesn't have the answer any more. The phone's owner may have had it deleted." };
