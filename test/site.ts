// A server, its authorizer, the site's security desk and an honest phone, for the tests
// that make real proofs.

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import type { DeviceKeys } from "../packages/core/src/device.ts";
import type { Query } from "../packages/core/src/protocol.ts";
import { ProverDevice, type FixInfo } from "../packages/core/src/prover.ts";
import type { RegisteredZone } from "../packages/core/src/registry.ts";
import { Server } from "../packages/core/src/server.ts";
import { SqliteStore } from "../packages/core/src/store.ts";
import { prove } from "../packages/core/src/zk.ts";
import { EAST, NORTH, openOffice, questionFrom, SITE, T0 } from "./helpers.ts";

export const VERIFIER = "site-a-security";
export const COLABA: RegisteredZone = { zoneId: "colaba", name: "Colaba", lat: 18.92, lon: 72.835, radiusMetres: 900 }; // around the site
export const BANDRA: RegisteredZone = { zoneId: "bandra", name: "Bandra", lat: 19.055, lon: 72.83, radiusMetres: 400 }; // 15 km away

export type World = Awaited<ReturnType<typeof world>>;

// A server with three registered zones, and the site's security desk approved to ask.
export async function world() {
  let clock = T0;
  const db = new DatabaseSync(":memory:");
  const server = new Server({ now: () => clock, store: new SqliteStore(db) });
  const office = await openOffice(server, { zones: [SITE, COLABA, BANDRA] });
  const desk = await office.hire(VERIFIER, "Site A", "Site A security desk");
  return { server, db, office, desk, at: (t: number) => void (clock = t) };
}

// A registered phone that lets the site's security desk ask about it. With `keys`, for a
// test that signs with them too.
export async function registeredPhone(server: Server, keys?: DeviceKeys) {
  const phone = keys ? new ProverDevice(keys, prove) : await ProverDevice.create(prove);
  await server.registerDevice(phone.publicKey);
  assert.deepEqual(await server.setConsent(await phone.consent(VERIFIER, "grant", T0)), { ok: true });
  return phone;
}

// Seal the phone's readings, send the batch, and tell the phone what the server said.
export async function sendBatch(server: Server, phone: ProverDevice) {
  const sealed = await phone.closeBatch();
  const outcome = await server.commit(sealed);
  if (outcome.ok) phone.accepted(sealed.root, outcome.seq, outcome.late);
  else phone.rejected(sealed.root);
  return outcome;
}

// One reading every 10 s from `from` to `to`, standing `north`/`east` metres from the site
// centre, with what the phone knows about each fix.
export function walk(phone: ProverDevice, from: number, to: number, north: number, east = 0, fix: FixInfo = {}) {
  for (let t = from; t <= to; t += 10) phone.record(SITE.lat + north * NORTH, SITE.lon + east * EAST, t, fix);
}

// The desk asks at the server's time; the question comes back as the phone's inbox gives it.
export async function asked(w: World, deviceId: string, about: Parameters<typeof questionFrom>[3] = {}): Promise<Query> {
  const question = await questionFrom(w.desk, deviceId, w.server.now(), about);
  assert.deepEqual(await w.server.ask(question), { ok: true });
  return (await w.server.pending(deviceId)).find((q) => q.queryId === question.queryId)!;
}

// An honest phone spends five minutes 30 m north and 20 m east of the centre (inside),
// commits, and is then asked about a window inside those five minutes.
export async function insideThenAsked() {
  const w = await world();
  const phone = await registeredPhone(w.server);
  walk(phone, T0, T0 + 300, 30, 20);
  w.at(T0 + 310);
  assert.equal((await sendBatch(w.server, phone)).ok, true);
  w.at(T0 + 400);
  const query = await asked(w, phone.deviceId);
  return { ...w, phone, query };
}
