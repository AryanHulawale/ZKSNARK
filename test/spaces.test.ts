// The server as Vercel runs it: many short-lived copies, a private space for each
// organisation, and the data kept elsewhere.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createDeviceKeys } from "../packages/core/src/device.ts";
import { siteCodeFrom, siteCodeLink } from "../packages/core/src/siteCode.ts";
import { shutdown } from "../packages/core/src/zk.ts";
import { keepFromEnvironment, type Keep } from "../apps/api/src/keep.ts";
import { Spaces, spaceIn } from "../apps/api/src/spaces.ts";
import { spaceInHash } from "../apps/web/src/shared/space.ts";
import { organisation, sendTo, storage } from "./organisations.ts";
import { ensureArtifacts } from "../scripts/build.ts";
import { buildFunction, routes } from "../scripts/vercel.ts";

const folders: string[] = [];
const folder = () => {
  const made = mkdtempSync(path.join(tmpdir(), "qg-spaces-"));
  folders.push(made);
  return made;
};
const copies: Spaces[] = [];
const copy = (keep?: Keep, most?: number) => {
  const made = new Spaces({ folder: folder(), keep, most });
  copies.push(made);
  return made;
};
after(async () => {
  for (const c of copies) c.close();
  for (const f of folders) rmSync(f, { recursive: true, force: true });
  await shutdown();
});

const A = "a".repeat(22);

test("a space is named by the visitor's cookie, and nothing else will do", () => {
  assert.equal(spaceIn(`qg_organisation=${A}`), A);
  assert.equal(spaceIn(`x=1; qg_organisation=${A}; y=2`), A);
  for (const bad of [undefined, "", "qg_organisation=", "qg_organisation=../../etc", `qg_organisation=${A}a`, `not_qg_organisation=${A}`]) assert.equal(spaceIn(bad), undefined, String(bad));
});

test("each organisation has a space of its own, and only its signed-in admin gets at the rules", async () => {
  const { keep } = storage();
  const spaces = copy(keep);
  const [one, two] = [await organisation(spaces, "one"), await organisation(spaces, "two")];
  const [mine, theirs] = [await createDeviceKeys(), await createDeviceKeys()];
  assert.deepEqual((await one.ask("/api/admin/setup")).body, { needsCode: false });
  assert.equal((await one.ask("/api/admin/claim", { publicKey: mine.publicKey })).status, 200);
  assert.equal((await two.ask("/api/registry")).body.authorizer, null, "the other space has no admin's key yet");
  const visitor = sendTo(spaces, { space: one.space });
  assert.equal((await visitor("/api/registry")).body.authorizer, mine.publicKey, "somebody with the link is in");
  for (const [url, body] of [["/api/admin/claim", { publicKey: theirs.publicKey }], ["/api/admin/verifiers"], ["/api/registry", {}]] as const) {
    assert.equal((await visitor(url, body)).status, 401, `${url} without signing in`);
    assert.equal((await sendTo(spaces, { space: one.space, session: two.session })(url, body)).status, 401, `${url} as another's admin`);
  }
  assert.equal((await one.ask("/api/admin/claim", { publicKey: theirs.publicKey })).status, 409, "nor does an admin's password replace the key");
});

test("a request without a space gets nowhere, except to ask whether the server is up and which map to show", async () => {
  const { keep } = storage();
  const bare = sendTo(copy(keep), {});
  assert.equal((await bare("/api/registry")).status, 400);
  assert.deepEqual([(await bare("/api/health")).status, (await bare("/api/health")).body.kept], [200, true]);
  assert.match(String((await bare("/api/map")).body.url), /^https:/);
});

test("a space nobody made isn't there", async () => {
  const { keep, kept } = storage();
  const guess = sendTo(copy(keep), { space: A });
  assert.deepEqual([(await guess("/api/registry")).status, (await guess("/api/registry")).body.error], [404, "no-organisation"]);
  assert.equal((await guess("/api/devices", { publicKey: (await createDeviceKeys()).publicKey })).status, 404);
  assert.equal(kept.size, 0);
});

test("without storage there are no organisations, and the website says so", async () => {
  const bare = sendTo(copy(), { space: A });
  assert.equal((await bare("/api/health")).body.kept, false);
  for (const [url, body] of [["/api/registry"], ["/api/account/sign-up", {}], ["/api/account/me"]] as const) {
    const { status, body: said } = await bare(url, body);
    assert.deepEqual([status, said.error], [503, "no-storage"], url);
  }
});

test("one address can't try spaces without end, nor take all of the server's time", async () => {
  const { keep } = storage();
  const spaces = copy(keep, 1000);
  const statuses: number[] = [];
  for (let i = 0; i < 80; i++) statuses.push((await sendTo(spaces, { space: String(i).padStart(22, "x"), address: "203.0.113.7" })("/api/registry")).status);
  assert.deepEqual([statuses[0], statuses.at(-1)], [404, 429]);

  const one = await organisation(spaces, "one");
  const from = sendTo(spaces, { space: one.space, address: "203.0.113.9" });
  let last = await from("/api/registry");
  assert.equal(last.status, 200);
  for (let i = 0; i < 6000 && last.status === 200; i++) last = await from("/api/registry");
  assert.equal(last.status, 429);
  assert.ok(Number(last.headers["retry-after"]) >= 1);
});

test("a new copy of the server carries on from the storage", async () => {
  const { publicKey } = await createDeviceKeys();
  const { keep } = storage();
  const one = await organisation(copy(keep), "one");
  assert.equal((await one.ask("/api/admin/claim", { publicKey })).status, 200);
  assert.equal((await sendTo(copy(keep), one)("/api/registry")).body.authorizer, publicKey);
});

test("two copies at work on one space lose nothing", async () => {
  const { keep, clashes } = storage();
  const [a, b] = [copy(keep), copy(keep)];
  const one = await organisation(a, "one");
  const asks = [one.ask, sendTo(b, one)];
  await Promise.all(asks.map((ask) => ask("/api/registry")));
  const phones = await Promise.all(Array.from({ length: 12 }, () => createDeviceKeys()));
  const replies = await Promise.all(phones.map((p, i) => asks[i % 2]("/api/devices", { publicKey: p.publicKey })));
  assert.deepEqual(replies.map((r) => r.status), phones.map(() => 201));
  assert.ok(clashes() > 0, "they did get in each other's way");
  const third = sendTo(copy(keep), one);
  // Unsigned, so refused; but an unknown phone would be refused for that instead.
  for (const p of phones) assert.notEqual((await third(`/api/devices/${p.deviceId}/data`)).body.reason, "unknown-device");
});

test("only a change is stored", async () => {
  const { keep, kept } = storage();
  const { ask, space } = await organisation(copy(keep), "one");
  await ask("/api/admin/claim", { publicKey: (await createDeviceKeys()).publicKey });
  const { version } = kept.get(space)!;
  for (let i = 0; i < 3; i++) await ask("/api/registry");
  assert.equal(kept.get(space)!.version, version);
});

test("storage that doesn't answer is a server that's down, and nothing is taken as done", async () => {
  const { keep } = storage();
  const one = await organisation(copy(keep), "one");
  const { publicKey } = await createDeviceKeys();
  const fails = async () => {
    throw new Error("no storage");
  };
  assert.equal((await sendTo(copy({ ...keep, save: fails }), one)("/api/admin/claim", { publicKey })).status, 503);
  assert.equal((await sendTo(copy({ ...keep, version: fails, load: fails }), one)("/api/registry")).status, 503);
  assert.equal((await one.ask("/api/registry")).body.authorizer, null);
});

test("a copy holds a limited number of spaces, and lets the one unused for longest go", async () => {
  const { keep } = storage();
  const spaces = copy(keep, 2);
  const [one, two, three] = [await organisation(spaces, "one"), await organisation(spaces, "two"), await organisation(spaces, "three")];
  const { publicKey } = await createDeviceKeys();
  await one.ask("/api/admin/claim", { publicKey });
  await two.ask("/api/registry");
  await three.ask("/api/registry");
  assert.equal(spaces.size, 2);
  assert.equal((await one.ask("/api/registry")).body.authorizer, publicKey, "and gets it back from storage");
});

test("the storage speaks Redis over HTTPS, and there is none without its address and token", async () => {
  assert.equal(keepFromEnvironment({}), undefined);
  assert.equal(keepFromEnvironment({ KV_REST_API_URL: "https://kv.example" }), undefined);
  const sent: unknown[][] = [];
  const replies: unknown[] = ["3", ["3", Buffer.from("data").toString("base64")], 1, 0, null];
  const fake = (async (url: string, init: RequestInit) => {
    assert.equal(url, "https://kv.example");
    assert.equal((init.headers as Record<string, string>).authorization, "Bearer secret");
    sent.push(JSON.parse(String(init.body)));
    return Response.json({ result: replies.shift() });
  }) as unknown as typeof fetch;
  for (const names of [["KV_REST_API_URL", "KV_REST_API_TOKEN"], ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"]]) {
    assert.ok(keepFromEnvironment({ [names[0]]: "https://kv.example", [names[1]]: "secret" }));
  }
  const keep = keepFromEnvironment({ KV_REST_API_URL: "https://kv.example", KV_REST_API_TOKEN: "secret" }, fake)!;
  assert.equal(await keep.version(A), 3);
  assert.deepEqual(await keep.load(A), { version: 3, data: Uint8Array.from(Buffer.from("data")) });
  assert.equal(await keep.save(A, 3, Buffer.from("next")), true);
  assert.equal(await keep.save(A, 3, Buffer.from("next")), false, "somebody else was first");
  assert.equal(await keep.version(A), 0);
  await keep.drop(A);
  assert.deepEqual(sent.map((s) => s[0]), ["HGET", "HMGET", "EVAL", "EVAL", "HGET", "DEL"]);
  assert.ok(!JSON.stringify(sent).includes("EXPIRE"), "nothing runs out by itself");
});

test("a link brings a device into a space, and a site's code along with it", () => {
  assert.deepEqual(spaceInHash(`#space=${A}`), { space: A, rest: "" });
  assert.deepEqual(spaceInHash(`#space=${A}&site=hall.1.x`), { space: A, rest: "#site=hall.1.x" });
  for (const other of ["", "#site=hall.1.x", "#space=short", `#space=${A}b`]) assert.equal(spaceInHash(other), undefined);
  const code = { zoneId: "hall", slot: 7, code: "c".repeat(86) };
  assert.deepEqual(siteCodeFrom(siteCodeLink("https://example.com", code, A)), code);
});

test("the function Vercel gets is one file that runs by itself", async () => {
  await ensureArtifacts();
  const made = folder();
  await buildFunction(made);
  const { handler, runtime } = JSON.parse(await readFile(path.join(made, ".vc-config.json"), "utf8"));
  assert.match(runtime, /^nodejs\d*[02468]\.x$/);
  const { default: answer } = await import(pathToFileURL(path.join(made, handler)).href);
  const web = createServer((request, response) => void answer(request, response)).listen(0, "127.0.0.1");
  await once(web, "listening");
  const at = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
  try {
    const post = (url: string, body: object) => fetch(at + url, { method: "POST", headers: { cookie: `qg_organisation=${A}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    assert.equal((await fetch(`${at}/api/health`)).status, 200);
    assert.equal((await post("/api/account/sign-in", { name: "x" })).status, 503, "it has no storage here");
    assert.equal((await post("/api/devices", { publicKey: "x".repeat(2 ** 21) })).status, 413);
  } finally {
    web.closeAllConnections();
    web.close();
  }
});

test("on Vercel, addresses lead where the server here takes them", () => {
  const to = (address: string) => routes("<script>x</script>").find((r) => r.src && !r.continue && new RegExp(r.src).test(address));
  for (const screen of ["/admin", "/admin/zones", "/admin.html", "/check/abc", "/"]) assert.equal(to(screen)?.dest, "/index.html", screen);
  for (const call of ["/api/health", "/api/admin/claim"]) assert.equal(to(call)?.dest, "/api", call);
  for (const none of ["/circuit/x.zkey", "/assets/gone.js", "/robots.txt", "/admin/x.png"]) assert.equal(to(none)?.status, 404, none);
});
