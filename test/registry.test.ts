// The signed registry: which zones may be asked about, who may ask, and the limits. The
// authorizer signs it; the server, the phones and the dashboard all check it themselves.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createDeviceKeys, verifySignature } from "../packages/core/src/device.ts";
import { shapeWith } from "../packages/core/src/geo.ts";
import {
  credentialFor,
  DEFAULT_POLICY,
  registryMessage,
  registryProblem,
  signRegistry,
  snapToGrid,
  usageOf,
  verifyRegistry,
  zonesCovering,
  type Credential,
  type RegisteredZone,
  type Registry,
} from "../packages/core/src/registry.ts";

const T0 = 1_766_300_000;
const DAY = 86_400;
const site: RegisteredZone = { zoneId: "site-a", name: "Site A", lat: 18.922, lon: 72.835, radiusMetres: 100 };
const ward: RegisteredZone = { zoneId: "colaba", name: "Colaba", lat: 18.92, lon: 72.833, radiusMetres: 800 };
const desk = (publicKey: string): Credential => ({
  verifierId: "site-a-security",
  name: "Site A security desk",
  organisation: "Site A",
  purposes: ["Attendance", "Visitor log"],
  publicKey,
  expiresAt: T0 + 90 * DAY,
});
// A four-sided campus, its corners on the grid: 420 m by 330 m.
const CAMPUS = [[18.920, 72.834], [18.920, 72.838], [18.923, 72.838], [18.923, 72.834]].map(([lat, lon]) => ({ lat, lon }));
const campus: RegisteredZone = { zoneId: "campus", name: "Campus", ...shapeWith(CAMPUS) };

async function sample(change: Partial<Registry> = {}): Promise<Registry> {
  const { publicKey } = await createDeviceKeys();
  return { version: 1, issuedAt: T0, policy: { ...DEFAULT_POLICY }, zones: [site, ward], verifiers: [desk(publicKey)], ...change };
}

// ---------------- signing ----------------

test("a signed registry checks out with the authorizer's key, and with no other", async () => {
  const [authorizer, stranger] = [await createDeviceKeys(), await createDeviceKeys()];
  const signed = await signRegistry(authorizer, await sample());
  assert.equal(await verifyRegistry(authorizer.publicKey, signed), true);
  assert.equal(await verifyRegistry(stranger.publicKey, signed), false);
});

test("the signature covers every part: changing any one of them breaks it", async () => {
  const authorizer = await createDeviceKeys();
  const other = await createDeviceKeys();
  // A narrowest area below the smallest zone's, so each limit can change on its own.
  const policy = { ...DEFAULT_POLICY, narrowestMetres: 50, pooledMetres: 40 };
  const zones = [{ ...site, siteKey: (await createDeviceKeys()).publicKey }, ward, campus];
  const signed = await signRegistry(authorizer, await sample({ policy, zones }));
  const changes: Record<string, (r: Registry) => void> = {
    version: (r) => void (r.version += 1),
    issuedAt: (r) => void (r.issuedAt += 1),
    "policy.gridStep": (r) => void (r.policy.gridStep = 500),
    "policy.minRadiusMetres": (r) => void (r.policy.minRadiusMetres = 90),
    "policy.budget": (r) => void (r.policy.budget += 1),
    "policy.narrowestMetres": (r) => void (r.policy.narrowestMetres -= 1),
    "policy.pooledMetres": (r) => void (r.policy.pooledMetres -= 1),
    "policy.refusals": (r) => void (r.policy.refusals = "uniform"),
    "zone id": (r) => void (r.zones[0].zoneId = "site-b"),
    "zone name": (r) => void (r.zones[0].name = "Site B"),
    "zone lat": (r) => void (r.zones[0].lat = 18.923),
    "zone lon": (r) => void (r.zones[0].lon = 72.836),
    "zone radius": (r) => void (r.zones[0].radiusMetres = 101),
    "zone's site key": (r) => void (r.zones[0].siteKey = other.publicKey),
    "zone's site key removed": (r) => void delete r.zones[0].siteKey,
    "zone's corner": (r) => void Object.assign(r.zones[2], shapeWith([...CAMPUS.slice(0, 3), { lat: 18.923, lon: 72.835 }])),
    "zone's corners removed": (r) => void delete r.zones[2].corners,
    "zone removed": (r) => void r.zones.pop(),
    "zones swapped": (r) => void r.zones.reverse(),
    "verifier id": (r) => void (r.verifiers[0].verifierId = "site-b-security"),
    "verifier name": (r) => void (r.verifiers[0].name = "Another desk"),
    "verifier organisation": (r) => void (r.verifiers[0].organisation = "Site B"),
    "verifier purpose": (r) => void (r.verifiers[0].purposes[0] = "Payroll"),
    "verifier purpose added": (r) => void r.verifiers[0].purposes.push("Payroll"),
    "verifier key": (r) => void (r.verifiers[0].publicKey = other.publicKey),
    "verifier expiry": (r) => void (r.verifiers[0].expiresAt += 1),
    "verifier removed": (r) => void r.verifiers.pop(),
  };
  for (const [what, change] of Object.entries(changes)) {
    const changed = structuredClone(signed);
    change(changed);
    const allowed = what === "zone's corners removed" ? /grid/ : undefined; // a circle must be centred on the grid
    if (allowed) assert.match(registryProblem(changed) ?? "", allowed);
    else assert.equal(registryProblem(changed), undefined, `${what}: still a well-formed registry`);
    assert.equal(await verifyRegistry(authorizer.publicKey, changed), false, what);
  }
});

test("text in a name can't be read as another field", async () => {
  const at = (name: string, organisation: string) => async () => {
    const r = await sample({ version: 7 });
    r.verifiers[0] = { ...r.verifiers[0], name, organisation, publicKey: "k" };
    return registryMessage(r);
  };
  const messages = await Promise.all([at('A","B', "C")(), at("A", 'B","C')(), at("A\nB", "C")(), at("A", "B\nC")()]);
  assert.equal(new Set(messages).size, 4);
  assert.ok(messages.every((m) => m.split("\n").length === messages[0].split("\n").length), "a line break in a name adds no line");
});

test("text in a zone's name can't be read as more zones", async () => {
  const two = await sample();
  for (const between of [",18922000,72835000,100,colaba,", '",18922000,72835000,100],["colaba","']) {
    const one = { ...two, zones: [{ ...ward, zoneId: "site-a", name: `Site A${between}Colaba` }] };
    assert.notEqual(registryMessage(one), registryMessage(two), between);
  }
});

// ---------------- the registry's own rules ----------------

test("zones sit on the grid and are no smaller than the minimum, or the registry is refused", async () => {
  const withZone = async (change: Partial<RegisteredZone>) => registryProblem(await sample({ zones: [{ ...site, ...change }] }));
  assert.equal(await withZone({}), undefined);
  assert.match((await withZone({ lat: 18.9225 })) ?? "", /Site A.*grid/);
  assert.match((await withZone({ lon: 72.835001 })) ?? "", /Site A.*grid/);
  assert.match((await withZone({ radiusMetres: 99 })) ?? "", /Site A.*100 m/);
  assert.equal(await withZone({ radiusMetres: 50_000 }), undefined);
  assert.match((await withZone({ radiusMetres: 50_001 })) ?? "", /Site A.*50 km.*shape/);
  assert.match((await withZone({ radiusMetres: 100.5 })) ?? "", /Site A.*whole/);
  assert.match((await withZone({ lat: 91 })) ?? "", /Site A.*coordinates/);
  assert.match((await withZone({ lon: Number.NaN })) ?? "", /Site A.*coordinates/);
});

test("a shape's corners sit on the grid, and it isn't smaller or thinner than a circle may be", async () => {
  const withShape = async (corners: number[][], change: Partial<RegisteredZone> = {}) =>
    registryProblem(await sample({ zones: [{ ...campus, ...shapeWith(corners.map(([lat, lon]) => ({ lat, lon }))), ...change }] })) ?? "";
  const corners = CAMPUS.map(({ lat, lon }) => [lat, lon]);
  assert.equal(await withShape(corners), "");
  assert.match(await withShape([...corners.slice(0, 3), [18.923, 72.8345]]), /Campus.*corner.*grid/);
  assert.match(await withShape([[18.92, 72.834], [18.92, 72.836], [18.922, 72.835]]), /Campus.*smaller/, "a triangle of 23,000 m²: a 100 m circle has 31,000");
  assert.match(await withShape([[18.92, 72.83], [18.92, 72.84], [18.921, 72.85]]), /Campus.*narrow/, "2 km long, 55 m at its widest");
  assert.equal(await withShape([[18.8, 72.8], [18.8, 72.9], [18.9, 72.85]]), "");
  assert.equal(await withShape([[8, 74], [8, 82], [22, 76]]), "", "a shape may be as large as a state");
  assert.match(await withShape([[8, 69], [8, 92], [34, 78]]), /Campus.*1000 km/);
  // The numbers around the corners must be the ones everybody works out from them.
  for (const change of [{ radiusMetres: campus.radiusMetres + 1 }, { lat: campus.lat + 0.001 }, { corners: [...CAMPUS].reverse() }, { corners: CAMPUS.slice(0, 2) }, { corners: [] }]) {
    assert.match(await withShape(corners, change), /Campus.*shape/, JSON.stringify(change));
  }
  const dented = [...CAMPUS, { lat: 18.922, lon: 72.835 }];
  assert.match(await withShape(corners, { corners: dented }), /Campus.*shape/, "a corner inside the others");
});

test("a zone's site key must look like a key", async () => {
  const { publicKey } = await createDeviceKeys();
  const withKey = async (siteKey: string) => registryProblem(await sample({ zones: [{ ...site, siteKey }] }));
  assert.equal(await withKey(publicKey), undefined);
  for (const bad of ["", "short", `${publicKey}A`]) assert.match((await withKey(bad)) ?? "", /Site A.*site key/, bad);
});

test("each verifier has one to six purposes, each a line of text and none twice", async () => {
  const good = await sample();
  const withPurposes = (purposes: unknown) => registryProblem({ ...good, verifiers: [{ ...good.verifiers[0], purposes: purposes as string[] }] });
  assert.equal(withPurposes(["Attendance"]), undefined);
  assert.equal(withPurposes(["a", "b", "c", "d", "e", "f"]), undefined);
  for (const bad of [[], ["a", "b", "c", "d", "e", "f", "g"], [""], ["two\nlines"], ["x".repeat(81)], ["Payroll", "payroll "], "Attendance", undefined]) {
    assert.match(withPurposes(bad) ?? "", /purpose/, JSON.stringify(bad));
  }
});

test("the limit for everyone together is off, or no larger than the limit for one organisation", async () => {
  const withPolicy = async (change: object) => registryProblem(await sample({ zones: [], policy: { ...DEFAULT_POLICY, ...change } }));
  for (const pooledMetres of [0, 10, 100]) assert.equal(await withPolicy({ pooledMetres }), undefined, `${pooledMetres}`);
  for (const pooledMetres of [-1, 5, 9, 50.5, 101, undefined]) assert.match((await withPolicy({ pooledMetres })) ?? "", /together/, `${pooledMetres}`);
  assert.match((await withPolicy({ narrowestMetres: 60, pooledMetres: 61 })) ?? "", /together/);
});

test("the policy has bounds of its own, and the narrowest area can't be larger than the smallest zone", async () => {
  const withPolicy = async (change: object) => registryProblem(await sample({ zones: [], policy: { ...DEFAULT_POLICY, ...change } }));
  assert.equal(await withPolicy({}), undefined);
  for (const change of [{ gridStep: 1 }, { gridStep: 999 }, { gridStep: "1000" }]) assert.match((await withPolicy(change)) ?? "", /grid/, JSON.stringify(change));
  for (const minRadiusMetres of [49, 2001, 100.5]) {
    assert.match((await withPolicy({ minRadiusMetres, narrowestMetres: 10, pooledMetres: 0 })) ?? "", /^The smallest zone/, `${minRadiusMetres}`);
  }
  for (const budget of [0, 201, 1.5]) assert.match((await withPolicy({ budget })) ?? "", /questions/, `${budget}`);
  for (const narrowestMetres of [9, 101, 50.5]) assert.match((await withPolicy({ narrowestMetres })) ?? "", /narrow/, `${narrowestMetres}`);
  assert.match((await withPolicy({ refusals: "silent" })) ?? "", /refusals/);
});

test("ids are unique slugs, names aren't empty, and keys look like keys", async () => {
  const good = await sample();
  const [v] = good.verifiers;
  const problem = (change: Partial<Registry>) => registryProblem({ ...good, ...change }) ?? "";
  assert.match(problem({ zones: [site, { ...ward, zoneId: "site-a" }] }), /site-a.*twice/);
  assert.match(problem({ zones: [{ ...site, zoneId: "Site A" }] }), /zone id/);
  assert.match(problem({ zones: [{ ...site, name: "  " }] }), /name/);
  assert.match(problem({ zones: [{ ...site, name: "two\nlines" }] }), /name/);
  assert.match(problem({ zones: [{ ...site, name: "x".repeat(81) }] }), /name/);
  assert.equal(problem({ zones: [{ ...site, name: "x".repeat(80) }] }), "");
  assert.match(problem({ verifiers: [v, { ...v, name: "Again" }] }), /site-a-security.*twice/);
  assert.match(problem({ verifiers: [{ ...v, verifierId: "x" }] }), /verifier id/);
  assert.match(problem({ verifiers: [{ ...v, name: "" }] }), /needs a name/);
  assert.match(problem({ verifiers: [{ ...v, organisation: "" }] }), /organisation/);
  assert.match(problem({ verifiers: [{ ...v, publicKey: "short" }] }), /key/);
  assert.match(problem({ verifiers: [{ ...v, expiresAt: 1.5 }] }), /expir/);
  for (const version of [0, -1, 1.5]) assert.match(problem({ version }), /version/, `${version}`);
  assert.match(problem({ issuedAt: -1 }), /issued/);
});

test("two spellings of one organisation are refused: each would get its own budget", async () => {
  const good = await sample();
  const [v] = good.verifiers;
  const second = (organisation: string) => registryProblem({ ...good, verifiers: [v, { ...v, verifierId: "site-a-gate", organisation }] });
  assert.equal(second("Site A"), undefined, "the same organisation, spelled the same");
  assert.equal(second("Site B"), undefined, "another organisation");
  for (const organisation of ["site a", "Site  A", " Site A"]) assert.match(second(organisation) ?? "", /organisation/, JSON.stringify(organisation));
});

test("a properly signed registry that breaks its own rules is still refused", async () => {
  const authorizer = await createDeviceKeys();
  const signed = await signRegistry(authorizer, await sample({ zones: [{ ...site, radiusMetres: 20 }] }));
  assert.equal(await verifySignature(authorizer.publicKey, registryMessage(signed), signed.signature), true);
  assert.equal(await verifyRegistry(authorizer.publicKey, signed), false);
});

test("junk where a registry should be is refused, not thrown", async () => {
  const authorizer = await createDeviceKeys();
  const good = await sample();
  for (const junk of [null, 5, {}, { ...good, zones: "none" }, { ...good, verifiers: [null] }, { ...good, policy: null }]) {
    assert.equal(typeof registryProblem(junk as never), "string", JSON.stringify(junk)?.slice(0, 40));
    assert.equal(await verifyRegistry(authorizer.publicKey, junk as never), false);
  }
});

// ---------------- looking things up ----------------

test("the zones that cover a circle come back smallest first, the zone itself among them", async () => {
  const wide: RegisteredZone = { zoneId: "south-mumbai", name: "South Mumbai", lat: 18.94, lon: 72.83, radiusMetres: 5000 };
  const beside: RegisteredZone = { ...site, zoneId: "beside", name: "Beside", lon: 72.836 };
  const registry = await sample({ zones: [wide, ward, beside, site] });
  const covering = (lat: number, lon: number, radiusMetres: number) => zonesCovering(registry, { lat, lon, radiusMetres }).map((z) => z.zoneId);
  assert.deepEqual(covering(site.lat, site.lon, 100), ["site-a", "colaba", "south-mumbai"]);
  assert.deepEqual(covering(18.9221, 72.8349, 20), ["site-a", "colaba", "south-mumbai"], "a small circle inside Site A");
  assert.deepEqual(covering(site.lat, site.lon, 110), ["colaba", "south-mumbai"], "wider than Site A");
  assert.deepEqual(covering(18.9229, 72.835, 20), ["colaba", "south-mumbai"], "reaching over Site A's edge");
  assert.deepEqual(covering(19.1, 72.9, 50), []);
});

test("shapes take their place among the circles by their real size", async () => {
  // The campus covers 139,000 m²: more than a 200 m circle, less than a 220 m one, though the circle around it is 268 m.
  const at = (zoneId: string, radiusMetres: number): RegisteredZone => ({ zoneId, name: zoneId, lat: 18.921, lon: 72.836, radiusMetres });
  const registry = await sample({ zones: [at("wider", 220), campus, at("tighter", 200)] });
  const covering = (circle: { lat: number; lon: number; radiusMetres: number }) => zonesCovering(registry, circle).map((z) => z.zoneId);
  assert.deepEqual(covering({ lat: 18.921, lon: 72.836, radiusMetres: 50 }), ["tighter", "campus", "wider"]);
  assert.deepEqual(covering({ lat: 18.9227, lon: 72.8343, radiusMetres: 20 }), ["campus"], "in a corner of the campus");
  assert.deepEqual(covering({ lat: 18.9202, lon: 72.8342, radiusMetres: 50 }), [], "over its edge, though in its circle");
});

test("a smaller zone comes first even when a larger one is centred nearer; then the nearer one, then by id", async () => {
  const at = (zoneId: string, lat: number, radiusMetres: number): RegisteredZone => ({ zoneId, name: zoneId, lat, lon: 72.835, radiusMetres });
  const zones = [at("centred", 18.922, 900), at("tie-b", 18.924, 500), at("tie-a", 18.924, 500), at("z-nearer", 18.923, 500), at("small", 18.925, 400)];
  const covering = zonesCovering(await sample({ zones }), { lat: 18.922, lon: 72.835, radiusMetres: 20 });
  assert.deepEqual(covering.map((z) => z.zoneId), ["small", "z-nearer", "tie-a", "tie-b", "centred"]);
});

test("a verifier's credential counts only while it is in the registry and unexpired", async () => {
  const registry = await sample();
  const { expiresAt } = registry.verifiers[0];
  assert.equal(credentialFor(registry, "site-a-security", T0)?.organisation, "Site A");
  assert.equal(credentialFor(registry, "site-a-security", expiresAt - 1)?.verifierId, "site-a-security");
  assert.equal(credentialFor(registry, "site-a-security", expiresAt), undefined);
  assert.equal(credentialFor(registry, "someone-else", T0), undefined);
});

test("snapping a point gives the nearest grid crossing, exactly on the grid", async () => {
  assert.deepEqual(snapToGrid(18.921984, 72.834654, 1000), { lat: 18.922, lon: 72.835 });
  assert.deepEqual(snapToGrid(-33.8567844, -70.6000001, 5000), { lat: -33.855, lon: -70.6 });
  for (const step of [500, 1000, 2000, 5000, 10_000]) {
    for (const [lat, lon] of [[18.921984, 72.834654], [-33.8567, 151.2153], [0.0004, -0.0004], [51.47, 0.1 + 0.2]]) {
      const registry = await sample({ policy: { ...DEFAULT_POLICY, gridStep: step }, zones: [{ ...site, ...snapToGrid(lat, lon, step) }] });
      assert.equal(registryProblem(registry), undefined, `${lat}, ${lon} on a ${step} grid`);
    }
  }
});

test("a budget counts the last 24 hours, and says when it allows another question", () => {
  const DAY = 24 * 3600;
  assert.deepEqual(usageOf([], 2, 5000), { used: 0, budget: 2, nextAt: null });
  assert.deepEqual(usageOf([1000], 2, 5000), { used: 1, budget: 2, nextAt: null });
  assert.deepEqual(usageOf([3000, 1000], 2, 5000), { used: 2, budget: 2, nextAt: 1000 + DAY });
  assert.deepEqual(usageOf([3000, 1000], 2, 1000 + DAY - 1).used, 2);
  assert.deepEqual(usageOf([3000, 1000], 2, 1000 + DAY), { used: 1, budget: 2, nextAt: null });
  // The policy was tightened from 4 questions to 2: two must drop out before the next.
  assert.deepEqual(usageOf([1000, 2000, 3000, 4000], 2, 5000), { used: 4, budget: 2, nextAt: 3000 + DAY });
  // Before there are any rules the budget is nothing, and waiting won't change that.
  for (const times of [[], [1000]]) assert.equal(usageOf(times, 0, 5000).nextAt, null);
});

test("no two zones cover exactly the same area: an answer names its zone by its area", async () => {
  const twin = (change: object) => sample({ zones: [site, { ...site, zoneId: "twin", name: "Twin", ...change }] }).then(registryProblem);
  assert.match((await twin({})) ?? "", /Site A and Twin.*same area/);
  assert.equal(await twin({ radiusMetres: site.radiusMetres + 1 }), undefined);
});
