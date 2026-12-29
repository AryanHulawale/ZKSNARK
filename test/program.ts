// A server on a port of its own, with phones that make real proofs, and a program that has
// an account and a key: for the tests of the library and of the command.

import { after } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { buildApp } from "../apps/api/src/app.ts";
import { Hooks } from "../apps/api/src/hooks.ts";
import { QueryGuard } from "../packages/client/src/client.ts";
import { takeUp } from "../packages/core/src/invite.ts";
import { keysFromText, newKeyText } from "../packages/core/src/keyText.ts";
import { ProverDevice, type FixInfo } from "../packages/core/src/prover.ts";
import type { Policy } from "../packages/core/src/registry.ts";
import { Server } from "../packages/core/src/server.ts";
import { SqliteStore } from "../packages/core/src/store.ts";
import { prove } from "../packages/core/src/zk.ts";
import { DAY, NORTH, openOffice, PURPOSE, SITE, T0 } from "./helpers.ts";
import { BANDRA, COLABA, sendBatch } from "./site.ts";

export const PROGRAM = "hr-system";
export const date = (t: number) => new Date(t * 1000);

// `approved: false` is a program whose key the admin hasn't seen yet. Webhooks go only to
// this computer.
export async function running({ policy, approved = true, purposes = [PURPOSE] }: { policy?: Partial<Policy>; approved?: boolean; purposes?: string[] } = {}) {
  let clock = T0;
  const db = new DatabaseSync(":memory:");
  const store = new SqliteStore(db);
  const server = new Server({ now: () => clock, store });
  const hooks = new Hooks({ store, now: () => clock, ownHosts: ["127.0.0.1"] });
  const office = await openOffice(server, { zones: [SITE, COLABA, BANDRA], policy });
  const token = await server.createVerifier(PROGRAM, "HR system", "Site A");
  const key = await newKeyText();
  const { publicKey } = await keysFromText(key);
  const approve = (its = publicKey) => office.publish({ verifiers: [{ verifierId: PROGRAM, name: "HR system", organisation: "Site A", purposes, publicKey: its, expiresAt: server.now() + 365 * DAY }] });
  if (approved) {
    await server.submitKey(PROGRAM, publicKey);
    await approve();
  }
  const app = buildApp({ server, hooks });
  const url = await app.listen({ port: 0, host: "127.0.0.1" });
  after(() => app.close());

  // A phone that has spent five minutes `north` metres from the middle of the site, and lets
  // the program ask, by the invitation with this code if there is one.
  async function phoneAt(north: number, fix: FixInfo = {}, code?: string) {
    const phone = await ProverDevice.create(prove);
    await server.registerDevice(phone.publicKey);
    const invite = code && (await takeUp(code, phone.deviceId));
    assert.deepEqual(await server.setConsent(await phone.consent(PROGRAM, "grant", clock, invite)), { ok: true });
    for (let t = T0; t <= T0 + 300; t += 10) phone.record(SITE.lat + north * NORTH, SITE.lon, t, fix);
    clock = Math.max(clock, T0 + 310);
    assert.equal((await sendBatch(server, phone)).ok, true);
    return phone;
  }
  // The phone answers whatever is in its inbox.
  async function answer(phone: ProverDevice, how: "prove" | "decline" | "refuse" = "prove", zone = SITE) {
    const queries = await server.pending(phone.deviceId);
    for (const query of queries) {
      const response = how === "prove" ? await phone.respond(query, zone) : how === "refuse" ? await phone.refuse(query.queryId, "no-zone", "explained") : await phone.decline(query.queryId);
      assert.equal((await server.respond(response)).ok, true);
    }
    return queries.length;
  }
  const client = (more: Partial<ConstructorParameters<typeof QueryGuard>[0]> = {}) => new QueryGuard({ server: url, token, key, tries: 1, ...more });
  return { db, server, hooks, office, token, key, publicKey, approve, url, phoneAt, answer, client, guard: client(), at: (t: number) => void (clock = t), now: () => clock };
}
