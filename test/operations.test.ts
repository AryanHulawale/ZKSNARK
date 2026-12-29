// What it takes to run the server for real: settings that are checked before it starts,
// limits on how often one sender may ask, headers, ids for finding a request in the log, a
// log that names nobody, and what a monitoring system reads.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { buildApp, type AppOptions } from "../apps/api/src/app.ts";
import { ROOT, settingsFrom, SettingsProblem } from "../apps/api/src/config.ts";
import { Limiter } from "../apps/api/src/limits.ts";
import { Metrics } from "../apps/api/src/metrics.ts";
import { squeezeFolder } from "../apps/web/squeeze.ts";
import { Server } from "../packages/core/src/server.ts";
import { SqliteStore } from "../packages/core/src/store.ts";
import { createDeviceKeys } from "../packages/core/src/device.ts";
import { shutdown } from "../packages/core/src/zk.ts";
import { openOffice, T0 } from "./helpers.ts";

after(shutdown);

const problems = (env: Record<string, string>): string[] => {
  try {
    settingsFrom(env);
    return [];
  } catch (error) {
    assert.ok(error instanceof SettingsProblem);
    return error.problems;
  }
};

function running(options: Partial<AppOptions> = {}) {
  const store = new SqliteStore();
  const server = new Server({ now: () => T0, store });
  return { store, server, app: buildApp({ server, ...options }) };
}

// ---------------- settings ----------------

test("without settings the server is for this computer only, with everything in the data folder", () => {
  const s = settingsFrom({});
  assert.deepEqual([s.host, s.port, s.database], ["127.0.0.1", 3000, path.join(ROOT, "data", "queryguard.db")]);
  assert.deepEqual([s.localAdmin, s.limits, s.trustProxy, s.metricsToken, s.backups, s.logLevel], [true, true, false, undefined, undefined, "error"]);
});

test("in production nobody becomes the admin without a code, and the log says what was asked", () => {
  const s = settingsFrom({ NODE_ENV: "production" });
  assert.deepEqual([s.localAdmin, s.logLevel], [false, "info"]);
});

test("backups go to the folder that is named, once a day unless told otherwise, and two weeks of them are kept", () => {
  assert.deepEqual(settingsFrom({ QG_BACKUPS: "/backups" }).backups, { folder: "/backups", everyHours: 24, keep: 14 });
  assert.deepEqual(settingsFrom({ QG_BACKUPS: "/b", QG_BACKUP_HOURS: "6", QG_BACKUPS_KEPT: "28" }).backups, { folder: "/b", everyHours: 6, keep: 28 });
});

test("a proxy in front is named by its address, or by the kind of network it is on", () => {
  assert.deepEqual(settingsFrom({ QG_TRUST_PROXY: "10.0.0.0/8, 192.168.1.5" }).trustProxy, ["10.0.0.0/8", "192.168.1.5"]);
  assert.deepEqual(settingsFrom({ QG_TRUST_PROXY: "loopback,uniquelocal" }).trustProxy, ["loopback", "uniquelocal"]);
  for (const everyone of ["true", "1", "0.0.0.0/0", "::/0", "caddy"]) assert.match(problems({ QG_TRUST_PROXY: everyone })[0], /QG_TRUST_PROXY/, `${everyone}: anyone could say they are anywhere`);
});

test("the pictures under the maps come from where the settings say, or from nowhere", async () => {
  assert.equal(settingsFrom({}).tiles, undefined);
  assert.equal(settingsFrom({ QG_TILES: "none" }).tiles, null);
  const own = settingsFrom({ QG_TILES: "https://{s}.maps.example/{z}/{x}/{y}.png?key=abc", QG_TILES_CREDIT: "© Example Maps" }).tiles;
  assert.deepEqual(own, { url: "https://{s}.maps.example/{z}/{x}/{y}.png?key=abc", credit: "© Example Maps" });
  assert.match(problems({ QG_TILES: "https://maps.example/{z}/{x}/{y}.png" })[0], /QG_TILES_CREDIT/, "map makers ask to be named");
  for (const wrong of ["http://maps.example/{z}/{x}/{y}.png", "https://maps.example/tiles.png", "https://{s}/{z}/{x}/{y}", "somewhere", "https://maps.example; script-src *//{z}/{x}/{y}"]) {
    assert.match(problems({ QG_TILES: wrong, QG_TILES_CREDIT: "x" })[0], /QG_TILES must/, wrong);
  }

  const webRoot = mkdtempSync(path.join(tmpdir(), "qg-web-"));
  writeFileSync(path.join(webRoot, "index.html"), "<!doctype html><title>x</title>");
  for (const [tiles, sources, json] of [
    [undefined, "https://tile.openstreetmap.org", /openstreetmap/],
    [own, "https://*.maps.example", /Example Maps/],
    [null, undefined, /"url":null/],
  ] as const) {
    const { app } = running({ webRoot, tiles });
    const policy = String((await app.inject({ url: "/" })).headers["content-security-policy"]);
    assert.equal(/img-src ([^;]+)/.exec(policy)![1], ["'self'", "data:", sources].filter(Boolean).join(" "));
    assert.match((await app.inject({ url: "/api/map" })).body, json);
    await app.close();
  }
  rmSync(webRoot, { recursive: true, force: true });
});

test("every wrong setting is named at once, in words", () => {
  const found = problems({ PORT: "http", DOOR_PORT: "70000", QG_LOG: "loud", QG_BACKUP_HOURS: "0", QG_BACKUPS: "x", QG_METRICS_TOKEN: "short", QG_LIMITS: "maybe" });
  assert.deepEqual(found.map((p) => p.split(" ")[0]).sort(), ["DOOR_PORT", "PORT", "QG_BACKUP_HOURS", "QG_LIMITS", "QG_LOG", "QG_METRICS_TOKEN"]);
  assert.equal(found.join(" ").includes("short"), false, "a secret isn't repeated");
});

test("a setting whose name is misspelt is a problem too, not silence", () => {
  assert.match(problems({ QG_BACKUP: "/backups" })[0], /QG_BACKUP isn't a setting/);
});

// ---------------- limits ----------------

test("a sender may ask in a burst, and then as often as its bucket refills", () => {
  let now = 0;
  const limiter = new Limiter({ now: () => now });
  const limit = { burst: 3, perMinute: 60 };
  assert.deepEqual([1, 2, 3].map(() => limiter.take("a", limit)), [0, 0, 0]);
  assert.equal(limiter.take("a", limit), 1, "seconds to wait");
  assert.equal(limiter.take("b", limit), 0, "somebody else has their own");
  now += 1000;
  assert.equal(limiter.take("a", limit), 0);
  assert.equal(limiter.take("a", limit), 1);
  now += 3_600_000;
  assert.deepEqual([1, 2, 3, 4].map(() => limiter.take("a", limit)), [0, 0, 0, 1], "it never holds more than a burst");
});

test("the limiter doesn't grow with the number of senders", () => {
  const limiter = new Limiter({ now: () => 0, most: 100 });
  for (let i = 0; i < 1000; i++) limiter.take(`sender ${i}`, { burst: 1, perMinute: 1 });
  assert.equal(limiter.size, 100);
  assert.equal(limiter.take("sender 999", { burst: 1, perMinute: 1 }), 60, "the latest are remembered");
});

test("setup codes can't be guessed at speed, and others can go on", async () => {
  const { app } = running({ limiter: new Limiter() });
  const { publicKey } = await createDeviceKeys();
  const guess = (remoteAddress: string) => app.inject({ method: "POST", url: "/api/admin/claim", payload: { code: "qga_guess", publicKey }, remoteAddress });
  const statuses: number[] = [];
  for (let i = 0; i < 12; i++) statuses.push((await guess("203.0.113.7")).statusCode);
  assert.deepEqual([statuses[0], statuses.at(-1)], [409, 429]);
  const refused = await guess("203.0.113.7");
  assert.ok(Number(refused.headers["retry-after"]) >= 1);
  assert.deepEqual(refused.json().error, "too-many-requests");
  assert.equal((await guess("203.0.113.8")).statusCode, 409);
  assert.equal((await app.inject({ url: "/api/health", remoteAddress: "203.0.113.7" })).statusCode, 200, "only that is held back");
});

test("a verifier's limit goes with its account, not with its address, and a whole class can be asked at once", async () => {
  const { app, server } = running({ limiter: new Limiter() });
  const { token } = await (await openOffice(server)).hire("site-a-security");
  const me = (remoteAddress: string) => app.inject({ url: "/api/me", headers: { authorization: `Bearer ${token}` }, remoteAddress });
  let let_through = 0;
  for (let i = 0; i < 1500; i++) if ((await me(`198.51.100.${i % 250}`)).statusCode === 200) let_through += 1;
  assert.ok(let_through >= 1000 && let_through < 1500, `${let_through} let through`);
});

test("one phone can't use up another's requests by naming it", async () => {
  const { app } = running({ limiter: new Limiter() });
  const { deviceId } = await createDeviceKeys();
  const read = (remoteAddress: string) => app.inject({ url: `/api/devices/${deviceId}/inbox`, remoteAddress });
  let last = 0;
  for (let i = 0; i < 200; i++) last = (await read("203.0.113.9")).statusCode;
  assert.equal(last, 429);
  assert.equal((await read("203.0.113.10")).statusCode, 401, "the phone itself, elsewhere, is still heard");
});

test("behind a proxy the limits go by where a request really came from", async () => {
  const { app } = running({ limiter: new Limiter(), trustProxy: ["loopback"] });
  const { publicKey } = await createDeviceKeys();
  const guess = async (from: string) => (await app.inject({ method: "POST", url: "/api/admin/claim", payload: { code: "x", publicKey }, headers: { "x-forwarded-for": from } })).statusCode;
  for (let i = 0; i < 10; i++) await guess("203.0.113.7");
  assert.deepEqual([await guess("203.0.113.7"), await guess("203.0.113.8")], [429, 409]);
  assert.equal(await guess("203.0.113.9, 203.0.113.7"), 429, "what a sender adds in front doesn't count");
});

// ---------------- headers and ids ----------------

test("behind a proxy that says https, browsers are told to stay with it; without one they aren't", async () => {
  const proxied = running({ trustProxy: ["loopback"] }).app;
  const hsts = async (app: typeof proxied, headers = {}, remoteAddress = "127.0.0.1") => (await app.inject({ url: "/api/health", headers, remoteAddress })).headers["strict-transport-security"];
  assert.match(String(await hsts(proxied, { "x-forwarded-proto": "https" })), /max-age=\d{7,}/);
  assert.equal(await hsts(proxied, { "x-forwarded-proto": "https" }, "203.0.113.5"), undefined, "not from the proxy");
  assert.equal(await hsts(proxied), undefined);
  assert.equal(await hsts(running().app, { "x-forwarded-proto": "https" }), undefined, "anybody can write that header");
});

test("a page may use the location, the motion sensor and the camera, and nothing else it doesn't need", async () => {
  const { app } = running();
  const { headers } = await app.inject({ url: "/api/health" });
  const policy = String(headers["permissions-policy"]);
  // Without the two sensors a browser never says that a phone moved (phone/motion.ts).
  for (const mine of ["geolocation=(self)", "camera=(self)", "screen-wake-lock=(self)", "accelerometer=(self)", "gyroscope=(self)"]) assert.ok(policy.includes(mine), mine);
  for (const none of ["microphone=()", "payment=()", "usb=()"]) assert.ok(policy.includes(none), none);
  assert.deepEqual([headers["cross-origin-opener-policy"], headers["cross-origin-resource-policy"], headers["cache-control"]], ["same-origin", "same-origin", "no-store"]);
});

test("the app's files are kept by the browser for good, since a new version gives them new names; the page itself isn't", async () => {
  const webRoot = mkdtempSync(path.join(tmpdir(), "qg-web-"));
  mkdirSync(path.join(webRoot, "assets"));
  writeFileSync(path.join(webRoot, "index.html"), "<!doctype html><title>x</title>");
  writeFileSync(path.join(webRoot, "assets", "app-1a2b3c.js"), "1");
  const { app } = running({ webRoot });
  const kept = async (url: string) => String((await app.inject({ url })).headers["cache-control"]);
  assert.match(await kept("/assets/app-1a2b3c.js"), /max-age=31536000, immutable/);
  for (const page of ["/", "/verifier"]) assert.match(await kept(page), /max-age=0|no-cache/, page);
  await app.close();
  rmSync(webRoot, { recursive: true, force: true });
});

test("a browser that takes compressed files gets them, and any other the file itself", async () => {
  const webRoot = mkdtempSync(path.join(tmpdir(), "qg-web-"));
  mkdirSync(path.join(webRoot, "assets"));
  writeFileSync(path.join(webRoot, "index.html"), "<!doctype html><title>x</title>");
  const code = "export const x = 1;\n".repeat(200);
  writeFileSync(path.join(webRoot, "assets", "app-1.js"), code);
  await squeezeFolder(webRoot);
  const { app } = running({ webRoot });
  const get = (encoding: string) => app.inject({ url: "/assets/app-1.js", headers: { "accept-encoding": encoding } });
  for (const [accepts, sent, open] of [["br, gzip", "br", brotliDecompressSync], ["gzip", "gzip", gunzipSync]] as const) {
    const reply = await get(accepts);
    assert.deepEqual([reply.headers["content-encoding"], open(reply.rawPayload).toString() === code], [sent, true]);
    assert.match(String(reply.headers["content-type"]), /javascript/);
    assert.match(String(reply.headers["cache-control"]), /immutable/);
    assert.ok(reply.rawPayload.length < code.length / 10);
  }
  assert.equal((await get("identity")).body, code);
  const page = await app.inject({ url: "/verifier", headers: { "accept-encoding": "br" } });
  assert.match(String(page.headers["content-security-policy"]), /default-src 'self'/);
  await app.close();
  rmSync(webRoot, { recursive: true, force: true });
});

test("every answer carries an id, and an error of the server's says which to look for", async () => {
  const { app, server } = running();
  const ids = [await app.inject({ url: "/api/health" }), await app.inject({ url: "/api/health" })].map((r) => String(r.headers["x-request-id"]));
  assert.match(ids[0], /^[0-9a-f-]{36}$/);
  assert.notEqual(ids[0], ids[1]);
  server.authorizer = async () => { throw new Error("the disk is gone"); };
  const failed = await app.inject({ url: "/api/registry" });
  assert.deepEqual([failed.statusCode, failed.json()], [500, { error: "internal", requestId: failed.headers["x-request-id"] }]);
});

// ---------------- the log ----------------

test("the server's log says what was asked and how it went, but not by whom", async () => {
  const lines: string[] = [];
  const stream = new PassThrough().on("data", (chunk) => lines.push(String(chunk)));
  const { app, server } = running({ logger: { level: "info", stream } });
  const { token } = await (await openOffice(server)).hire("site-a-security");
  const { deviceId } = await createDeviceKeys();
  await app.inject({ url: `/api/devices/${deviceId}/inbox?since=1`, remoteAddress: "203.0.113.77" });
  const reply = await app.inject({ url: "/api/me", headers: { authorization: `Bearer ${token}` } });
  await new Promise((resolve) => setImmediate(resolve));
  const text = lines.join("");
  assert.match(text, /\/api\/devices\/:deviceId\/inbox/);
  assert.ok(text.includes(String(reply.headers["x-request-id"])));
  for (const secret of [deviceId, token, "203.0.113.77", "since=1"]) assert.equal(text.includes(secret), false, secret);
});

// ---------------- for a monitoring system ----------------

test("the server is ready while its database answers", async () => {
  const { app, store } = running();
  assert.deepEqual([(await app.inject({ url: "/api/ready" })).statusCode], [200]);
  store.close();
  assert.equal((await app.inject({ url: "/api/ready" })).statusCode, 503);
  assert.equal((await app.inject({ url: "/api/health" })).statusCode, 200, "it is up all the same");
});

test("the figures are for whoever has their token, and without one they aren't there", async () => {
  assert.equal((await running().app.inject({ url: "/api/metrics" })).statusCode, 404);
  const token = "m".repeat(32);
  const { app, server } = running({ metrics: new Metrics({ token }) });
  await server.registerDevice((await createDeviceKeys()).publicKey);
  await app.inject({ url: "/api/health" });
  await app.inject({ url: "/api/nothing-here" });
  for (const authorization of ["", "Bearer wrong", `Basic ${token}`]) {
    assert.equal((await app.inject({ url: "/api/metrics", headers: { authorization } })).statusCode, 401, authorization);
  }
  const reply = await app.inject({ url: "/api/metrics", headers: { authorization: `Bearer ${token}` } });
  assert.equal(reply.statusCode, 200);
  assert.match(String(reply.headers["content-type"]), /^text\/plain; version=0\.0\.4/);
  assert.match(reply.body, /^queryguard_requests_total\{method="GET",route="\/api\/health",status="200"\} 1$/m);
  assert.match(reply.body, /^queryguard_requests_total\{method="GET",route="other",status="404"\} 1$/m, "an address nobody serves isn't a name of its own");
  assert.match(reply.body, /^queryguard_request_seconds_bucket\{le="\+Inf"\} \d+$/m);
  assert.match(reply.body, /^queryguard_phones 1$/m);
  assert.match(reply.body, /^queryguard_log_entries \d+$/m);
});
