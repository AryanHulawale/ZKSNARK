// The pages hold private keys, so the server says what a page may run and load: its own
// scripts, and map pictures from OpenStreetMap.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { buildApp } from "../apps/api/src/app.ts";
import { Server } from "../packages/core/src/server.ts";
import { T0 } from "./helpers.ts";

const SCRIPT = `
      // before anything is drawn
      document.documentElement.dataset.theme = "dark";
    `;
const web = mkdtempSync(path.join(tmpdir(), "qg-pages-"));
const write = (script: string) => writeFileSync(path.join(web, "index.html"), `<!doctype html><html><head><script>${script}</script></head><body><script type="module" src="/assets/index.js"></script></body></html>`);
write(SCRIPT);
const app = buildApp({ server: new Server({ now: () => T0 }), webRoot: web });
after(async () => {
  await app.close();
  rmSync(web, { recursive: true });
});

const policyOf = async (url: string) => {
  const { headers, statusCode } = await app.inject({ url });
  assert.equal(statusCode, 200);
  const header = headers["content-security-policy"];
  return header === undefined ? undefined : new Map(String(header).split("; ").map((d) => [d.split(" ")[0], d.split(" ").slice(1)]));
};
const hashOf = (script: string) => `'sha256-${createHash("sha256").update(script).digest("base64")}'`;

test("a page runs only this server's scripts and the one written in it", async () => {
  for (const url of ["/", "/admin/zones", "/index.html"]) {
    const policy = await policyOf(url);
    assert.deepEqual(policy?.get("script-src"), ["'self'", "'wasm-unsafe-eval'", hashOf(SCRIPT)], url);
    assert.deepEqual(policy?.get("default-src"), ["'self'"]);
    assert.deepEqual(policy?.get("connect-src"), ["'self'"]);
    assert.deepEqual(policy?.get("worker-src"), ["'self'", "blob:"], "the proving library starts its workers from memory");
    assert.deepEqual(policy?.get("img-src"), ["'self'", "data:", "https://tile.openstreetmap.org"]);
    for (const none of ["object-src", "base-uri", "form-action", "frame-ancestors"]) assert.deepEqual(policy?.get(none), ["'none'"], none);
    assert.doesNotMatch([...policy!.values()].flat().join(" "), /unsafe-inline|'unsafe-eval'|\*/);
  }
});

// A browser reads line ends of either kind as one, and works the hash out after that.
test("the script in a page may run after a new build, whatever its line ends", async () => {
  write(SCRIPT.replaceAll("\n", "\r\n"));
  assert.ok((await policyOf("/"))?.get("script-src")?.includes(hashOf(SCRIPT)));
  write("let changed;");
  assert.ok((await policyOf("/"))?.get("script-src")?.includes(hashOf("let changed;")));
});

test("answers that aren't pages have no such policy", async () => {
  assert.equal(await policyOf("/api/registry"), undefined);
});

test("no answer may be framed, taken for another kind of file, or tell where a visitor came from", async () => {
  for (const url of ["/", "/api/registry", "/api/nothing", "/missing.js"]) {
    const { headers } = await app.inject({ url });
    assert.deepEqual([headers["x-frame-options"], headers["x-content-type-options"], headers["referrer-policy"]], ["DENY", "nosniff", "no-referrer"], url);
  }
});

test("when something breaks inside the server, the answer doesn't say what", async () => {
  const broken = new Server({ now: () => T0 });
  broken.registry = async () => {
    throw new Error("disk full: C:/private/queryguard.db");
  };
  const { statusCode, body } = await buildApp({ server: broken }).inject({ url: "/api/registry" });
  const { requestId, ...rest } = JSON.parse(body); // the id finds it in the server's own log
  assert.deepEqual([statusCode, rest, /^[\w-]{8,}$/.test(requestId)], [500, { error: "internal" }, true]);
});
