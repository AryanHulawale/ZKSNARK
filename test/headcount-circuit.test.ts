// End-to-end tests of circuits/headcount.circom, with real proofs.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { encodePoint, shapeWith, type Shape } from "../packages/core/src/geo.ts";
import { hashLeaf, buildTree, merkleProof, type Sample } from "../packages/core/src/merkle.ts";
import { headcountInput, publicSignals, type HeadcountClaim } from "../packages/core/src/circuit.ts";
import { ENTRIES_DEPTH, TREE_DEPTH } from "../packages/core/src/params.ts";
import { poseidon } from "../packages/core/src/poseidon.ts";
import { prove, verify, shutdown } from "../packages/core/src/zk.ts";
import { ensureArtifacts } from "../scripts/build.ts";

const SITE = { lat: 18.921984, lon: 72.834654 };
const area: Shape = { ...SITE, radiusMetres: 100 };
const window = { tStart: 1_766_300_000, tEnd: 1_766_300_900 };
const headcountId = 424242n;

function phone(secret: bigint, north: number, t = 1_766_300_300n) {
  const p = encodePoint(SITE.lat + north / 110_700, SITE.lon);
  const samples: Sample[] = [{ lat: p.lat, lon: p.lon, t, salt: secret * 7n }];
  const tree = buildTree(samples.map(hashLeaf), TREE_DEPTH);
  return { secret, samples, tree, entry: poseidon([poseidon([secret]), tree.root]) };
}

const phones = [phone(11n, 40), phone(22n, -30), phone(33n, 500), phone(44n, 10, 1_766_310_000n)];
const entries = buildTree(phones.map((p) => p.entry), ENTRIES_DEPTH);

const claimOf = (secret: bigint, change: Partial<HeadcountClaim> = {}): HeadcountClaim => ({
  entriesRoot: entries.root,
  headcountId,
  nullifier: poseidon([secret, change.headcountId ?? headcountId]),
  area,
  window,
  ...change,
});
const inputOf = (i: number, change: Partial<HeadcountClaim> = {}, secret = phones[i].secret) =>
  headcountInput(claimOf(secret, change), secret, phones[i].samples[0], merkleProof(phones[i].tree, 0), merkleProof(entries, i));
const attempt = (input: ReturnType<typeof inputOf>) => prove(input, "headcount");
const refused = (input: ReturnType<typeof inputOf>) => assert.rejects(attempt(input), /Assert Failed/);

before(async () => {
  await ensureArtifacts();
});

after(shutdown);

test("a phone in the area counts, without saying which phone it is", async () => {
  const { proof, publicSignals: made } = await attempt(inputOf(0));
  assert.deepEqual(made, publicSignals(claimOf(11n)));
  assert.equal(await verify(publicSignals(claimOf(11n)), proof, "headcount"), true);
  // Nothing public names the phone: not its batch, its entry or its place in the list.
  for (const hidden of [phones[0].tree.root, phones[0].entry, poseidon([11n]), 11n]) assert.equal(made.includes(`${hidden}`), false);
});

test("a proof can't be moved to another mark, headcount or area", async () => {
  const { proof } = await attempt(inputOf(0));
  for (const change of [{ nullifier: 5n }, { headcountId: 7n, nullifier: poseidon([11n, headcountId]) }, { area: { ...area, radiusMetres: 200 } }, { entriesRoot: 1n }]) {
    assert.equal(await verify(publicSignals(claimOf(11n, change)), proof, "headcount"), false, Object.keys(change).join());
  }
});

test("a phone can't leave a second mark: the mark must be its secret's own", async () => {
  await refused(inputOf(0, { nullifier: poseidon([12n, headcountId]) }));
});

test("a phone outside the area, or there at another time, can't be counted", async () => {
  await refused(inputOf(2));
  await refused(inputOf(3));
  await refused(inputOf(0, { area: shapeWith([{ lat: SITE.lat, lon: SITE.lon - 0.001 }, { lat: SITE.lat, lon: SITE.lon + 0.001 }, { lat: SITE.lat - 0.001, lon: SITE.lon }]) }));
});

test("nobody can count with a batch that isn't theirs, or isn't in the list", async () => {
  await refused(inputOf(1, {}, 11n)); // phone 1's batch with phone 0's secret
  const outsider = phone(55n, 20);
  const list = merkleProof(entries, 0);
  await refused(headcountInput(claimOf(55n), 55n, outsider.samples[0], merkleProof(outsider.tree, 0), list));
});
