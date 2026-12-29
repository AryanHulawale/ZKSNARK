// What a dashboard keeps only in its browser, in a file for another one: the people and the
// rounds. It has names and invitations in it, so it opens only with a passphrase. The key
// that signs the questions isn't in it, since it can't be read out: another browser makes its
// own, and the admin approves that one.

import { aboutOf, seal, unseal } from "#core/sealed.ts";
import type { Storage } from "../shared/storage.ts";
import { inTurn, keyOf, MAX_PEOPLE, type Person } from "./people.ts";
import { allRounds, roundKey } from "./rounds.ts";
import { BY_HAND, MARK, type Round } from "./sheet.ts";

export type CopyAbout = { verifierId: string; name: string; server: string; made: string };

export async function copyFile(storage: Storage, verifierId: string, passphrase: string, { name, server, today }: { name: string; server: string; today: string }): Promise<{ name: string; text: string }> {
  const [people = [], rounds] = await Promise.all([storage.read<Person[]>(keyOf(verifierId)), storage.readAll<Round>(allRounds(verifierId))]);
  return {
    name: `queryguard-${verifierId}-${today}.json`,
    text: await seal("dashboard", { verifierId, name, server, made: today }, JSON.stringify({ people, rounds: [...rounds.values()] }), passphrase),
  };
}

// What a file says it is, before anybody types its passphrase.
export function readCopy(text: string): CopyAbout {
  const { verifierId = "", name = "", server = "", made = "" } = aboutOf("dashboard", text);
  return { verifierId, name, server, made };
}

// Adds what isn't in this browser yet, and leaves everything else as it is. Says how much.
export async function takeCopy(storage: Storage, verifierId: string, text: string, passphrase: string): Promise<{ people: number; rounds: number }> {
  const from = readCopy(text).verifierId;
  if (from !== verifierId) throw new Error(`This is a copy of ${from}, and you're signed in as ${verifierId}.`);
  const copy = JSON.parse(await unseal("dashboard", text, passphrase)) as { people: unknown[]; rounds: unknown[] };

  const people = await inTurn(verifierId, async () => {
    const here = (await storage.read<Person[]>(keyOf(verifierId))) ?? [];
    const added = copy.people.filter(isPerson).filter((p) => !here.some((h) => h.id === p.id || (p.deviceId && h.deviceId === p.deviceId) || (p.code && h.code === p.code)));
    if (here.length + added.length > MAX_PEOPLE) throw new Error(`A list holds ${MAX_PEOPLE} people at most.`);
    if (added.length > 0) await storage.write(keyOf(verifierId), [...here, ...added]);
    return added.length;
  });
  const here = await storage.readAll<Round>(allRounds(verifierId));
  const added = copy.rounds.filter(isRound).map((r) => [roundKey(verifierId, r.tEnd, r.id), r] as const).filter(([key]) => !here.has(key));
  await storage.writeAll(new Map(added));
  return { people, rounds: added.length };
}

// ---------------- whether a dashboard can show it ----------------

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null;
const texts = (value: Fields, ...names: string[]) => names.every((n) => typeof value[n] === "string");
const numbers = (value: Fields, ...names: string[]) => names.every((n) => Number.isFinite(value[n]));
const textOrNone = (value: Fields, ...names: string[]) => names.every((n) => value[n] === undefined || typeof value[n] === "string");

const isPerson = (value: unknown): value is Person => isFields(value) && texts(value, "id", "name", "number", "group") && textOrNone(value, "deviceId", "code");

const isRound = (value: unknown): value is Round =>
  isFields(value) &&
  texts(value, "id", "zoneName", "purpose") &&
  numbers(value, "parts", "tStart", "tEnd") &&
  textOrNone(value, "zoneId", "note", "series") &&
  isFields(value.zone) &&
  numbers(value.zone, "lat", "lon", "radiusMetres") &&
  (value.zone.corners === undefined || (Array.isArray(value.zone.corners) && value.zone.corners.every((c) => isFields(c) && numbers(c, "lat", "lon")))) &&
  (value.who === undefined || (isFields(value.who) && textOrNone(value.who, "group", "personId", "name"))) &&
  (value.takenAt === null || Number.isFinite(value.takenAt)) &&
  Array.isArray(value.asked) &&
  value.asked.every(isAsked);

const isAsked = (value: unknown) =>
  isFields(value) &&
  texts(value, "deviceId") &&
  textOrNone(value, "personId", "name", "number", "group", "queryId", "problem") &&
  (value.ended === undefined || (isFields(value.ended) && texts(value.ended, "detail") && Object.hasOwn(MARK, String(value.ended.mark)))) &&
  (value.byHand === undefined || (isFields(value.byHand) && texts(value.byHand, "why") && numbers(value.byHand, "at") && Object.hasOwn(BY_HAND, String(value.byHand.mark))));
