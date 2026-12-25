// Running QueryGuard on one's own computer: the first admin needs no setup code there, and
// the server hands out the one-page web app for every page address.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildApp, type AppOptions } from "../apps/api/src/app.ts";
import { createDeviceKeys } from "../packages/core/src/device.ts";
import { Server } from "../packages/core/src/server.ts";
import { T0 } from "./helpers.ts";

type From = { remoteAddress?: string; headers?: Record<string, string> };

function local(options: Partial<AppOptions> = {}) {
  const server = new Server({ now: () => T0 });
  const app = buildApp({ server, localAdmin: true, ...options });
  const needsCode = async (from: From = {}) => (await app.inject({ method: "GET", url: "/api/admin/setup", ...from })).json().needsCode;
  const claim = async (body: object, from: From = {}) => (await app.inject({ method: "POST", url: "/api/admin/claim", payload: body, ...from })).statusCode;
  return { app, server, needsCode, claim };
}

// Requests that only look as if they were made on this computer, or don't even do that.
const ELSEWHERE: [string, From][] = [
  ["another machine", { remoteAddress: "192.168.1.9" }],
  ["another machine, claiming to be this one", { remoteAddress: "192.168.1.9", headers: { host: "localhost:3000" } }],
  ["a name that was pointed at 127.0.0.1", { headers: { host: "rebound.example:3000" } }],
  ["a page of another site", { headers: { host: "localhost:3000", origin: "https://elsewhere.example" } }],
  ["a page whose address only starts like ours", { headers: { host: "localhost.elsewhere.example" } }],
  ["another machine, through the pages' own server", { headers: { host: "localhost:5173", "x-forwarded-for": "192.168.1.9" } }],
  ["the same, hiding behind a made-up first hop", { headers: { host: "localhost:5173", "x-forwarded-for": "127.0.0.1, 192.168.1.9" } }],
  ["a hop that only starts like this one", { headers: { host: "localhost:5173", "x-forwarded-for": "127.0.0.1.elsewhere.example" } }],
];

test("on the server's own computer the admin page opens without a setup code", async () => {
  const { server, needsCode, claim } = local();
  const [first, second] = [await createDeviceKeys(), await createDeviceKeys()];
  assert.equal(await needsCode(), false);
  for (const headers of [{ host: "localhost:5173", origin: "http://localhost:5173", "x-forwarded-for": "::1" }, { host: "127.0.0.1:3000" }, { host: "[::1]:3000" }]) {
    assert.equal(await needsCode({ headers: headers as Record<string, string> }), false, JSON.stringify(headers));
  }
  assert.equal(await claim({ publicKey: first.publicKey }), 200);
  assert.equal(await server.authorizer(), first.publicKey);
  assert.equal(await claim({ publicKey: second.publicKey }), 200, "a second browser here can take over, as the command line can");
  assert.equal(await server.authorizer(), second.publicKey);
  assert.deepEqual((await server.audit()).map((e) => e.type), ["authorizer", "authorizer"], "and the log shows it");
});

test("from anywhere else it still takes a setup code", async () => {
  const { server, needsCode, claim } = local();
  const { publicKey } = await createDeviceKeys();
  for (const [who, from] of ELSEWHERE) {
    assert.equal(await needsCode(from), true, who);
    assert.equal(await claim({ publicKey }, from), 409, who);
    assert.equal(await claim({ publicKey, code: "qga_guess" }, from), 409, who);
  }
  assert.equal(await server.authorizer(), undefined);
  assert.equal(await claim({ publicKey, code: await server.newSetupCode() }, ELSEWHERE[0][1]), 200);
  assert.equal(await server.authorizer(), publicKey);
});

test("a server that isn't run for one computer asks everybody for a code", async () => {
  const { server, needsCode, claim } = local({ localAdmin: undefined });
  const { publicKey } = await createDeviceKeys();
  assert.equal(await needsCode(), true);
  assert.equal(await claim({ publicKey }), 409);
  assert.equal(await server.authorizer(), undefined);
});

test("a wrong code is refused on this computer too", async () => {
  const { server, claim } = local();
  assert.equal(await claim({ publicKey: (await createDeviceKeys()).publicKey, code: "qga_guess" }), 409);
  assert.equal(await server.authorizer(), undefined);
});

test("every page address gets the web app; the API, the circuit and missing files still say 404 in JSON", async () => {
  const webRoot = mkdtempSync(path.join(os.tmpdir(), "queryguard-web-"));
  try {
    mkdirSync(path.join(webRoot, "assets"));
    writeFileSync(path.join(webRoot, "index.html"), "<title>the app</title>");
    writeFileSync(path.join(webRoot, "assets", "app.js"), "// code");
    const { app } = local({ webRoot });
    const get = (url: string, method: "GET" | "HEAD" | "POST" = "GET") => app.inject({ method, url });
    for (const url of ["/", "/admin", "/verifier/", "/lab?step=3", "/check/abc", "/phone.html", "/index.html"]) {
      const page = await get(url);
      assert.deepEqual([page.statusCode, page.body], [200, "<title>the app</title>"], url);
      assert.match(String(page.headers["content-type"]), /text\/html/, url);
    }
    assert.equal((await get("/admin", "HEAD")).statusCode, 200);
    assert.equal((await get("/assets/app.js")).body, "// code");
    for (const url of ["/api/nope", "/api", "/circuit/geofence.r1cs", "/assets/gone.js", "/favicon.ico"]) {
      const missing = await get(url);
      assert.deepEqual([missing.statusCode, missing.json()], [404, { error: "not-found" }], url);
    }
    assert.equal((await get("/admin", "POST")).statusCode, 404);
  } finally {
    rmSync(webRoot, { recursive: true, force: true });
  }
});

test("without a built web app, a page address is a 404, not a crash", async () => {
  assert.equal((await local().app.inject({ method: "GET", url: "/admin" })).statusCode, 404);
});
