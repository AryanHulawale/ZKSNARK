import { test } from "node:test";
import assert from "node:assert/strict";
import {
  declineMessage,
  effectiveWindow,
  MAX_NONCE,
  MAX_PARTS,
  partsFit,
  partsOf,
  proofMessage,
  queryFromJson,
  queryToJson,
  questionId,
  refuseMessage,
  signQuestion,
  verifyQuestion,
  type ProofResponse,
  type Query,
  type Question,
} from "../packages/core/src/protocol.ts";
import { createDeviceKeys } from "../packages/core/src/device.ts";
import { shapeWith } from "../packages/core/src/geo.ts";

const T0 = 1_766_300_000;

function question(change: Partial<Question> = {}): Question {
  return {
    verifierId: "site-a-security",
    deviceId: "seDl91Z8b8o26-Dh1LME7w",
    zone: { lat: 18.922, lon: 72.835, radiusMetres: 100 },
    side: "inside",
    parts: 1,
    purpose: "Attendance",
    tStart: T0 + 60,
    tEnd: T0 + 240,
    nonce: 2n ** 247n + 12_345n,
    issuedAt: T0 + 400,
    expiresAt: T0 + 1000,
    ...change,
  };
}

test("the window a proof must use is the overlap of the question and the batch", () => {
  assert.deepEqual(effectiveWindow({ tStart: 100, tEnd: 300 }, { tFrom: 200, tTo: 400 }), { tStart: 200, tEnd: 300 });
  assert.deepEqual(effectiveWindow({ tStart: 250, tEnd: 260 }, { tFrom: 200, tTo: 400 }), { tStart: 250, tEnd: 260 });
});

test("a batch that only touches the window at one second still overlaps it", () => {
  assert.deepEqual(effectiveWindow({ tStart: 100, tEnd: 200 }, { tFrom: 200, tTo: 400 }), { tStart: 200, tEnd: 200 });
});

test("a batch entirely outside the window gives no overlap", () => {
  assert.equal(effectiveWindow({ tStart: 100, tEnd: 199 }, { tFrom: 200, tTo: 400 }), undefined);
  assert.equal(effectiveWindow({ tStart: 401, tEnd: 500 }, { tFrom: 200, tTo: 400 }), undefined);
});

// ---------------- "stayed": a question in parts ----------------

test("the parts of a window are equal, in order, and cover every second of it once", () => {
  assert.deepEqual(partsOf({ tStart: 100, tEnd: 999 }, 1), [{ tStart: 100, tEnd: 999 }]);
  assert.deepEqual(partsOf({ tStart: 0, tEnd: 299 }, 3), [{ tStart: 0, tEnd: 99 }, { tStart: 100, tEnd: 199 }, { tStart: 200, tEnd: 299 }]);
  for (const [seconds, parts] of [[3601, 12], [1000, 7], [721, 12]]) {
    const all = partsOf({ tStart: T0, tEnd: T0 + seconds - 1 }, parts);
    assert.equal(all.length, parts);
    assert.deepEqual([all[0].tStart, all.at(-1)!.tEnd], [T0, T0 + seconds - 1]);
    all.slice(1).forEach((p, i) => assert.equal(p.tStart, all[i].tEnd + 1));
    const lengths = all.map((p) => p.tEnd - p.tStart + 1);
    assert.ok(Math.max(...lengths) - Math.min(...lengths) <= 1, lengths.join());
  }
});

test("a question may have up to twelve parts, none shorter than a minute", () => {
  assert.equal(MAX_PARTS, 12);
  const fits = (seconds: number, parts: number) => partsFit({ tStart: T0, tEnd: T0 + seconds - 1 }, parts);
  assert.deepEqual([fits(1, 1), fits(119, 2), fits(120, 2), fits(720, 12), fits(719, 12), fits(7200, 13)], [true, false, true, true, false, false]);
  for (const parts of [0, -1, 1.5, Number.NaN]) assert.equal(fits(7200, parts), false, `${parts}`);
});

// ---------------- the verifier's signed question ----------------

// Every part of a question, each changed by the least that matters.
const CHANGES: Partial<Question>[] = [
  { verifierId: "site-a-securitx" },
  { deviceId: "seDl91Z8b8o26-Dh1LME7x" },
  { zone: { lat: 18.922001, lon: 72.835, radiusMetres: 100 } },
  { zone: { lat: 18.922, lon: 72.835001, radiusMetres: 100 } },
  { zone: { lat: 18.922, lon: 72.835, radiusMetres: 101 } },
  { zone: shapeWith([{ lat: 18.921, lon: 72.834 }, { lat: 18.921, lon: 72.836 }, { lat: 18.923, lon: 72.835 }]) },
  { zone: shapeWith([{ lat: 18.921, lon: 72.834 }, { lat: 18.921, lon: 72.836 }, { lat: 18.923, lon: 72.8351 }]) },
  { side: "outside" },
  { parts: 2 },
  { purpose: "Attendanc" },
  { tStart: T0 + 61 },
  { tEnd: T0 + 241 },
  { nonce: 2n ** 247n + 12_346n },
  { issuedAt: T0 + 401 },
  { expiresAt: T0 + 1001 },
];

test("a verifier's signature covers its whole question", async () => {
  const [keys, stranger] = [await createDeviceKeys(), await createDeviceKeys()];
  const signed = await signQuestion(keys, question());
  assert.equal(await verifyQuestion(keys.publicKey, signed), true);
  assert.equal(await verifyQuestion(stranger.publicKey, signed), false);
  for (const change of CHANGES) {
    const altered = { ...signed, ...change };
    altered.queryId = await questionId(altered); // so only the signature is wrong
    assert.equal(await verifyQuestion(keys.publicKey, altered), false, JSON.stringify(change, (_k, v) => (typeof v === "bigint" ? `${v}` : v)));
  }
});

test("a question's id comes from what it says, so one question can't be passed off as another", async () => {
  const keys = await createDeviceKeys();
  const signed = await signQuestion(keys, question());
  assert.match(signed.queryId, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(signed.queryId, await questionId(question()));
  const ids = await Promise.all(CHANGES.map((change) => questionId(question(change))));
  assert.equal(new Set([...ids, signed.queryId]).size, CHANGES.length + 1);
  assert.equal(await verifyQuestion(keys.publicKey, { ...signed, queryId: ids[0] }), false, "signed, but carrying another question's id");
});

test("every nonce a question may have is a number the circuit can hold", () => {
  const field = 21888242871839275222246405745257275088548364400416034343698204186575808495617n; // BN254's
  assert.ok(MAX_NONCE < field);
});

test("a malformed question doesn't check out, and doesn't throw", async () => {
  const keys = await createDeviceKeys();
  const signed = await signQuestion(keys, question());
  for (const junk of [{ zone: { lat: 95, lon: 0, radiusMetres: 100 } }, { zone: null }, { signature: undefined }, { nonce: undefined }, { side: "near" }, { parts: 1.5 }]) {
    assert.equal(await verifyQuestion(keys.publicKey, { ...signed, ...junk } as never), false, String(Object.keys(junk)));
  }
});

test("a question survives a trip through JSON, its big number included", async () => {
  const query = await signQuestion(await createDeviceKeys(), question());
  const wire = JSON.parse(JSON.stringify(queryToJson(query)));
  assert.equal(typeof wire.nonce, "string");
  assert.deepEqual(queryFromJson(wire), query);
});

test("the number an inbox gives a question survives the trip as JSON; a question without one gets none", async () => {
  const plain = await signQuestion(await createDeviceKeys(), question());
  const numbered: Query = { ...plain, seq: 12 };
  assert.deepEqual(queryFromJson(JSON.parse(JSON.stringify(queryToJson(numbered)))), numbered);
  assert.equal("seq" in queryToJson(plain), false);
  assert.equal("seq" in queryFromJson(queryToJson(plain)), false);
});

test("a question with a number where a big number belongs is refused, not misread", async () => {
  const wire = { ...queryToJson(await signQuestion(await createDeviceKeys(), question({ nonce: 5n }))), nonce: 5 };
  assert.throws(() => queryFromJson(wire as never), /nonce/);
});

// ---------------- the phone's answers ----------------

test("a proof's signed text covers its zone, every proof, the fresh batch behind a step-up and the site code", () => {
  const proof = { pi_a: ["1", "2", "1"], pi_b: [["1", "2"], ["3", "4"], ["1", "0"]], pi_c: ["1", "2", "1"], protocol: "groth16", curve: "bn128" };
  const answer: Omit<ProofResponse, "signature"> = { kind: "proof", queryId: "q", zoneId: "site-a", proofs: [{ root: "123", proof }] };
  const site = { root: "123", slot: 7, code: "c", salt: "s" };
  const changes: Partial<ProofResponse>[] = [
    {},
    { queryId: "p" },
    { zoneId: "colaba" },
    { proofs: [{ root: "124", proof }] },
    { proofs: [{ root: "123", proof: { ...proof, pi_c: ["1", "2", "2"] } }] },
    { proofs: [{ root: "123", proof }, { root: "123", proof }] },
    { proofs: [{ root: "123", proof }, { root: "124", proof }] },
    { proofs: [{ root: "124", proof }, { root: "123", proof }] },
    { stepUp: "456" },
    { stepUp: "789" },
    { site },
    { site: { ...site, root: "124" } },
    { site: { ...site, slot: 8 } },
    { site: { ...site, code: "d" } },
    { site: { ...site, salt: "t" } },
  ];
  const texts = changes.map((change) => proofMessage({ ...answer, ...change }));
  assert.equal(new Set(texts).size, texts.length);
  for (const text of texts) assert.equal(text.split("\n")[0], "queryguard/response/v4");
});

test("a refusal's signed text names its reason, and never reads as a decline", () => {
  const texts = [declineMessage("q"), refuseMessage("q", "over-budget"), refuseMessage("q", "too-narrow"), refuseMessage("p", "over-budget")];
  assert.equal(new Set(texts).size, texts.length);
});
