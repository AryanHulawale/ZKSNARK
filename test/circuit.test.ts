// End-to-end tests of circuits/geofence.circom: real witness generation, real Groth16
// proofs and real verification. The first run compiles the circuits and runs a local
// development trusted setup, which takes a few minutes.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { encodePoint, shapeWith, type Shape } from "../packages/core/src/geo.ts";
import { hashLeaf, buildTree, merkleProof, type Sample } from "../packages/core/src/merkle.ts";
import { CIRCUITS, circuitInput, publicSignals, type Claim } from "../packages/core/src/circuit.ts";
import { TREE_DEPTH } from "../packages/core/src/params.ts";
import { prove, verify, shutdown } from "../packages/core/src/zk.ts";
import { compilerArgs, ensureArtifacts } from "../scripts/build.ts";

const SITE = { lat: 18.921984, lon: 72.834654 }; // zone centre
const area: Shape = { ...SITE, radiusMetres: 100 };
const window = { tStart: 1_766_300_000, tEnd: 1_766_300_900 }; // a 15-minute window
const nonce = 987654321987654321n;

function sampleAt(north: number, t: bigint, salt: bigint, east = 0): Sample {
  const p = encodePoint(SITE.lat + north / 110_700, SITE.lon + east / 105_300);
  return { lat: p.lat, lon: p.lon, t, salt };
}

// A committed batch: index 0 inside + in window, 1 outside (150 m), 2 inside but before the window,
// 3 inside but after the window.
const batch: Sample[] = [
  sampleAt(40, 1_766_300_300n, 101n),
  sampleAt(150, 1_766_300_310n, 102n),
  sampleAt(10, 1_766_299_000n, 103n),
  sampleAt(10, 1_766_301_000n, 104n),
];
const tree = buildTree(batch.map(hashLeaf), TREE_DEPTH);
const claim: Claim = { root: tree.root, nonce, inside: true, area, window };

const inputFor = (index: number, change: Partial<Claim> = {}, sample = batch[index]) =>
  circuitInput({ ...claim, ...change }, sample, merkleProof(tree, index));

// The witness generator throws "Assert Failed" only when a circuit constraint is violated.
// Matching it means a malformed input (a plumbing bug) can't pass as "proof refused".
function rejectedByCircuit(attempt: Promise<unknown>) {
  return assert.rejects(attempt, /Assert Failed/);
}

before(async () => {
  await ensureArtifacts();
});

after(shutdown);

// On Linux circom2 takes "../x" for "x". On Windows it doesn't, so only this notices.
test("the compiler is never sent outside its own folder", () => {
  for (const name of CIRCUITS) for (const arg of compilerArgs(name)) assert.ok(!arg.includes("..") && !/^([/\\]|[A-Z]:)/i.test(arg), arg);
});

test("a committed sample inside the zone and window gives a proof the verifier accepts", async () => {
  const { proof, publicSignals: made } = await prove(inputFor(0));
  assert.deepEqual(made, publicSignals(claim));
  assert.equal(await verify(publicSignals(claim), proof), true);
});

test("no proof can be made for a sample outside the zone", async () => {
  await rejectedByCircuit(prove(inputFor(1)));
});

test("no proof can be made for a sample before the time window", async () => {
  await rejectedByCircuit(prove(inputFor(2)));
});

test("no proof can be made for a sample after the time window", async () => {
  await rejectedByCircuit(prove(inputFor(3)));
});

test("no proof can be made for a sample that is not in the committed tree", async () => {
  await rejectedByCircuit(prove(inputFor(0, {}, sampleAt(5, 1_766_300_400n, 999n)))); // invented after the fact
});

test("no proof can be made against a root the device never committed", async () => {
  await rejectedByCircuit(prove(inputFor(0, { root: 12345n })));
});

test("a proof replayed under a new nonce is rejected", async () => {
  const { proof } = await prove(inputFor(0));
  assert.equal(await verify(publicSignals({ ...claim, nonce: nonce + 1n }), proof), false);
});

test("a proof is rejected if anything it is about is changed after proving", async () => {
  const { proof } = await prove(inputFor(0));
  const changes: Partial<Claim>[] = [
    { area: { ...area, radiusMetres: 1000 } },
    { area: { ...area, lat: area.lat + 1e-6 } },
    { area: shapeWith([...square(90)]) },
    { inside: false },
    { root: 12345n },
    { window: { ...window, tStart: window.tStart - 1 } },
    { window: { ...window, tEnd: window.tEnd + 1 } },
  ];
  for (const change of changes) assert.equal(await verify(publicSignals({ ...claim, ...change }), proof), false, JSON.stringify(Object.keys(change)));
});

test("an out-of-range latitude is refused even if it is committed", async () => {
  const bad: Sample = { ...batch[0], lat: 1n << 29n };
  const forged = buildTree([bad, ...batch.slice(1)].map(hashLeaf), TREE_DEPTH);
  await rejectedByCircuit(prove(circuitInput({ ...claim, root: forged.root }, bad, merkleProof(forged, 0))));
});

// ---------------- was not there ----------------

test("a reading outside the zone proves the phone was outside, and one inside doesn't", async () => {
  const outside = { ...claim, inside: false };
  const { proof } = await prove(inputFor(1, { inside: false }));
  assert.equal(await verify(publicSignals(outside), proof), true);
  assert.equal(await verify(publicSignals(claim), proof), false, "it is no proof of being inside");
  await rejectedByCircuit(prove(inputFor(0, { inside: false })));
});

// ---------------- shapes with corners ----------------

// A square this many metres to each side of the centre.
function square(half: number) {
  const spot = (north: number, east: number) => ({ lat: SITE.lat + north / 110_700, lon: SITE.lon + east / 105_300 });
  return [spot(-half, -half), spot(-half, half), spot(half, half), spot(half, -half)];
}

test("inside a shape means on the inner side of every edge, not just in its circle", async () => {
  const spots = [
    sampleAt(90, 1_766_300_100n, 1n, 90), // in the corner of the square
    sampleAt(0, 1_766_300_110n, 2n, 110), // past its east edge, though nearer the centre
    sampleAt(-110, 1_766_300_120n, 3n, 0),
  ];
  const spotTree = buildTree(spots.map(hashLeaf), TREE_DEPTH);
  const about = { ...claim, root: spotTree.root, area: shapeWith(square(100)) };
  const input = (i: number, inside: boolean) => circuitInput({ ...about, inside }, spots[i], merkleProof(spotTree, i));

  const { proof } = await prove(input(0, true));
  assert.equal(await verify(publicSignals(about), proof), true);
  await rejectedByCircuit(prove(input(1, true)));
  await rejectedByCircuit(prove(input(2, true)));

  const out = await prove(input(1, false));
  assert.equal(await verify(publicSignals({ ...about, inside: false }), out.proof), true);
  await rejectedByCircuit(prove(input(0, false)));
});

test("a zone may be as large as a state, or a city's circle", async () => {
  const state = shapeWith([[20.2, 72.7], [21.6, 74.5], [21.5, 79], [20.6, 80.9], [19, 80.3], [15.7, 73.6]].map(([lat, lon]) => ({ lat, lon })));
  const city: Shape = { ...SITE, radiusMetres: 50_000 };
  const spots = [
    { ...encodePoint(20.93, 80.17), t: 1_766_300_100n, salt: 1n }, // 1.7 km south of the state's north-east edge
    { ...encodePoint(20.96, 80.17), t: 1_766_300_110n, salt: 2n }, // 1.6 km north of it
    sampleAt(35_300, 1_766_300_120n, 3n, 35_300), // 49.9 km from the middle of the city
    sampleAt(35_500, 1_766_300_130n, 4n, 35_500), // 50.2 km
  ];
  const spotTree = buildTree(spots.map(hashLeaf), TREE_DEPTH);
  for (const [area, inside, outside] of [[state, 0, 1], [city, 2, 3]] as const) {
    const about = { ...claim, root: spotTree.root, area };
    const { proof } = await prove(circuitInput(about, spots[inside], merkleProof(spotTree, inside)));
    assert.equal(await verify(publicSignals(about), proof), true);
    await rejectedByCircuit(prove(circuitInput(about, spots[outside], merkleProof(spotTree, outside))));
  }
});

test("a shape may have eight corners, and each edge counts", async () => {
  const ring = Array.from({ length: 8 }, (_, i) => {
    const turn = (i * Math.PI) / 4 + Math.PI / 8;
    return { lat: SITE.lat + (200 * Math.sin(turn)) / 110_700, lon: SITE.lon + (200 * Math.cos(turn)) / 105_300 };
  });
  const about = shapeWith(ring);
  // The middle of each edge is 184.8 m out: 2 m within it is inside, 2 m past it isn't,
  // though both are in the shape's circle.
  const spots = Array.from({ length: 8 }, (_, i) => i).flatMap((i) =>
    [182.8, 186.8].map((far, k) => sampleAt(far * Math.sin((i * Math.PI) / 4), 1_766_300_100n + BigInt(i), BigInt(10 * i + k), far * Math.cos((i * Math.PI) / 4))),
  );
  const spotTree = buildTree(spots.map(hashLeaf), TREE_DEPTH);
  for (const [i, spot] of spots.entries()) {
    const input = circuitInput({ ...claim, root: spotTree.root, area: about, inside: i % 2 === 0 }, spot, merkleProof(spotTree, i));
    await prove(input); // refused unless the circuit agrees
  }
});
