// The server as Vercel runs it: many short-lived copies, a private space for each visitor,
// and the data kept elsewhere, if there is an elsewhere.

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
import { newSpace as newName, spaceInHash } from "../apps/web/src/shared/space.ts";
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
const B = "b".repeat(22);
const cookie = (space: string) => ({ cookie: `theme=dark; qg_space=${space}` });
const ask = (spaces: Spaces, space: string, url: string, body?: object) =>
  spaces.answer({ method: body ? "POST" : "GET", url, headers: { ...cookie(space), host: "example.vercel.app", ...(body ? { "content-type": "application/json" } : {}) }, body: body ? Buffer.from(JSON.stringify(body)) : undefined });
const read = async (reply: ReturnType<typeof ask>) => JSON.parse((await reply).body.toString()) as Record<string, unknown>;

// Storage that only takes what follows on from what it has, as the real one does.
function memory() {
  const kept = new Map<string, { version: number; data: Uint8Array }>();
  let clashes = 0;
  const keep: Keep = {
    version: async (space) => kept.get(space)?.version ?? 0,
    load: async (space) => kept.get(space),
    save: async (space, after, data) => {
      if ((kept.get(space)?.version ?? 0) !== after) {
        clashes += 1;
        return false;
      }
      kept.set(space, { version: after + 1, data });
      return true;
    },
  };
  return { keep, kept, clashes: () => clashes };
}

test("a space is named by the visitor's cookie, and nothing else will do", () => {
  assert.equal(spaceIn(`qg_space=${A}`), A);
  assert.equal(spaceIn(`x=1; qg_space=${A}; y=2`), A);
  for (const bad of [undefined, "", "qg_space=", "qg_space=../../etc", `qg_space=${A}a`, `not_qg_space=${A}`]) assert.equal(spaceIn(bad), undefined, String(bad));
});

test("each visitor is the admin of a space of their own", async () => {
  const spaces = copy();
  const [mine, theirs] = [await createDeviceKeys(), await createDeviceKeys()];
  assert.deepEqual(await read(ask(spaces, A, "/api/admin/setup")), { needsCode: false });
  assert.equal((await ask(spaces, A, "/api/admin/claim", { publicKey: mine.publicKey })).status, 200);
  assert.equal((await read(ask(spaces, B, "/api/registry"))).authorizer, null, "the other space has no admin yet");
  assert.equal((await ask(spaces, B, "/api/admin/claim", { publicKey: theirs.publicKey })).status, 200);
  assert.equal((await read(ask(spaces, A, "/api/registry"))).authorizer, mine.publicKey);
  assert.equal((await ask(spaces, A, "/api/admin/claim", { publicKey: theirs.publicKey })).status, 409, "somebody let in can't take over");
  assert.deepEqual(await read(ask(spaces, A, "/api/admin/setup")), { needsCode: true });
});

test("a request without a space gets nowhere, except to ask whether the server is up", async () => {
  const spaces = copy();
  const bare = (url: string) => spaces.answer({ method: "GET", url, headers: {} });
  assert.equal((await bare("/api/registry")).status, 400);
  assert.equal((await bare("/api/health")).status, 200);
  assert.equal(JSON.parse((await bare("/api/health")).body.toString()).kept, false, "it says that nothing is kept");
});

test("one address can't open spaces without end, nor take all of the server's time", async () => {
  const spaces = copy(undefined, 1000);
  const from = (address: string, space: string) => spaces.answer({ method: "GET", url: "/api/registry", headers: { ...cookie(space), "x-real-ip": address } });
  const statuses: number[] = [];
  for (let i = 0; i < 50; i++) statuses.push((await from("203.0.113.7", newName())).status);
  assert.deepEqual([statuses[0], statuses.at(-1)], [200, 429]);
  assert.ok(statuses.filter((s) => s === 200).length >= 20, "a class behind one router can each have theirs");
  assert.equal((await from("203.0.113.8", newName())).status, 200);

  assert.equal((await from("203.0.113.9", A)).status, 200);
  let last = await from("203.0.113.9", A);
  for (let i = 0; i < 3000 && last.status === 200; i++) last = await from("203.0.113.9", A);
  assert.equal(last.status, 429);
  assert.ok(Number(last.headers["retry-after"]) >= 1);
});

test("without storage a new copy starts empty; with it, it carries on", async () => {
  const { publicKey } = await createDeviceKeys();
  assert.equal((await ask(copy(), A, "/api/admin/claim", { publicKey })).status, 200);
  assert.equal((await read(ask(copy(), A, "/api/registry"))).authorizer, null);

  const { keep } = memory();
  assert.equal((await ask(copy(keep), A, "/api/admin/claim", { publicKey })).status, 200);
  assert.equal((await read(ask(copy(keep), A, "/api/registry"))).authorizer, publicKey);
});

test("two copies at work on one space lose nothing", async () => {
  const { keep, clashes } = memory();
  const [one, two] = [copy(keep), copy(keep)];
  await ask(one, A, "/api/registry");
  await ask(two, A, "/api/registry");
  const phones = await Promise.all(Array.from({ length: 12 }, () => createDeviceKeys()));
  const replies = await Promise.all(phones.map((p, i) => ask(i % 2 ? one : two, A, "/api/devices", { publicKey: p.publicKey })));
  assert.deepEqual(replies.map((r) => r.status), phones.map(() => 201));
  assert.ok(clashes() > 0, "they did get in each other's way");
  const third = copy(keep);
  const known = await Promise.all(phones.map((p) => ask(third, A, `/api/devices/${p.deviceId}/data`)));
  // Unsigned, so refused; but an unknown phone would be refused for that instead.
  for (const reply of known) assert.notEqual(JSON.parse(reply.body.toString()).reason, "unknown-device");
});

test("only a change is stored", async () => {
  const { keep, kept } = memory();
  const spaces = copy(keep);
  const { publicKey } = await createDeviceKeys();
  await ask(spaces, A, "/api/admin/claim", { publicKey });
  const { version } = kept.get(A)!;
  for (let i = 0; i < 3; i++) await ask(spaces, A, "/api/registry");
  assert.equal(kept.get(A)!.version, version);
});

test("storage that doesn't answer is a server that's down, and nothing is taken as done", async () => {
  const { keep } = memory();
  const { publicKey } = await createDeviceKeys();
  const spaces = copy({ ...keep, save: async () => { throw new Error("no storage"); } });
  assert.equal((await ask(spaces, A, "/api/admin/claim", { publicKey })).status, 503);
  const down = copy({ ...keep, version: async () => { throw new Error("no storage"); } });
  assert.equal((await ask(down, A, "/api/registry")).status, 503);
  assert.equal((await read(ask(copy(keep), A, "/api/registry"))).authorizer, null);
});

test("a copy holds a limited number of spaces, and lets the one unused for longest go", async () => {
  const { keep } = memory();
  const spaces = copy(keep, 2);
  const { publicKey } = await createDeviceKeys();
  await ask(spaces, A, "/api/admin/claim", { publicKey });
  await ask(spaces, B, "/api/registry");
  await ask(spaces, "c".repeat(22), "/api/registry");
  assert.equal(spaces.size, 2);
  assert.equal((await read(ask(spaces, A, "/api/registry"))).authorizer, publicKey, "and gets it back from storage");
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
  assert.deepEqual(sent.map((s) => s[0]), ["HGET", "HMGET", "EVAL", "EVAL", "HGET"]);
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
    const { publicKey } = await createDeviceKeys();
    const post = (url: string, body: object) => fetch(at + url, { method: "POST", headers: { ...cookie(newName()), "content-type": "application/json" }, body: JSON.stringify(body) });
    assert.equal((await fetch(`${at}/api/health`)).status, 200);
    assert.equal((await post("/api/admin/claim", { publicKey })).status, 200);
    assert.equal((await post("/api/admin/claim", { publicKey: 1 })).status, 400);
    assert.equal((await post("/api/admin/claim", { publicKey: "x".repeat(2 ** 21) })).status, 413);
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
