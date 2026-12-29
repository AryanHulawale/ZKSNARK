// The service worker (apps/web/public/sw.js), with which the pages open without a
// connection. It runs here in a browser's stead: a cache, a network that can be cut, and
// the events a browser sends.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SITE = "https://guard.example";
const code = readFileSync(new URL("../apps/web/public/sw.js", import.meta.url), "utf8");

function browser() {
  const kept = new Map<string, Response>();
  const cache = {
    match: async (key: string | Request) => kept.get(new URL(typeof key === "string" ? key : key.url, SITE).href)?.clone(),
    put: async (key: string | Request, r: Response) => void kept.set(new URL(typeof key === "string" ? key : key.url, SITE).href, r),
    keys: async () => [...kept.keys()].map((url) => new Request(url)),
    delete: async (key: Request) => kept.delete(key.url),
  };
  const b = {
    kept,
    online: true,
    stuck: false, // a connection over which nothing comes back
    asked: [] as string[],
    pages: { "/": ["<p>one</p>", "text/html; charset=utf-8", 200] } as Record<string, [string, string, number]>,
  };
  const fetched = async (what: Request | string) => {
    const { pathname } = new URL(typeof what === "string" ? what : what.url, SITE);
    b.asked.push(pathname);
    if (!b.online) throw new TypeError("no connection");
    if (b.stuck) return new Promise<Response>(() => {});
    const [text, type, status] = b.pages[pathname] ?? b.pages["/"];
    return new Response(text, { status, headers: { "content-type": type } });
  };
  const on: Record<string, (event: object) => void> = {};
  const self = { addEventListener: (name: string, f: (event: object) => void) => void (on[name] = f), skipWaiting: async () => {}, clients: { claim: async () => {} }, location: { origin: SITE } };
  vm.runInNewContext(code, { self, caches: { open: async () => cache }, fetch: fetched, URL, Set, Promise, setTimeout: (f: () => void, ms: number, ...given: []) => setTimeout(f, ms / 100, ...given), clearTimeout });
  // What the browser gets for an address: undefined if the worker leaves it alone.
  const get = async (path: string, { mode = "no-cors", method = "GET" } = {}) => {
    let answer: Promise<Response> | undefined;
    const waits: Promise<unknown>[] = [];
    on.fetch({ request: { url: new URL(path, SITE).href, mode, method }, respondWith: (r: Promise<Response>) => void (answer = r), waitUntil: (p: Promise<unknown>) => void waits.push(p) });
    const response = await answer;
    await Promise.all(waits);
    return response?.text();
  };
  const tell = async (data: object) => {
    const waits: Promise<unknown>[] = [];
    on.message({ data, waitUntil: (p: Promise<unknown>) => void waits.push(p) });
    await Promise.all(waits);
  };
  return Object.assign(b, { get, tell });
}
const page = { mode: "navigate" };

test("a page is the newest there is, and the last one seen without a connection", async () => {
  const b = browser();
  assert.equal(await b.get("/phone", page), "<p>one</p>");
  b.pages["/"][0] = "<p>two</p>";
  assert.equal(await b.get("/verifier", page), "<p>two</p>");
  b.online = false;
  assert.equal(await b.get("/phone", page), "<p>two</p>", "whichever screen it is");
});

test("over a connection that brings nothing, the kept page comes after a few seconds", async () => {
  const b = browser();
  await b.get("/phone", page);
  b.stuck = true;
  assert.equal(await b.get("/phone", page), "<p>one</p>");
});

test("a server in trouble counts as no connection, if there is a page to show instead", async () => {
  const b = browser();
  b.pages["/"] = ["bad gateway", "text/html", 502];
  assert.equal(await b.get("/phone", page), "bad gateway");
  b.pages["/"] = ["<p>one</p>", "text/html", 200];
  await b.get("/phone", page);
  b.pages["/"] = ["bad gateway", "text/html", 502];
  assert.equal(await b.get("/phone", page), "<p>one</p>");
});

test("what the server says about phones and answers is never kept", async () => {
  const b = browser();
  for (const path of ["/api/queries", "/circuit/geofence.zkey", "https://tile.example/1/2/3.png"]) {
    assert.equal(await b.get(path), undefined, path);
    assert.equal(await b.get(path, page), undefined, path);
  }
  assert.equal(await b.get("/phone", { method: "POST", mode: "navigate" }), undefined);
  assert.deepEqual([b.asked, b.kept.size], [[], 0]);
});

test("a file opened as a page doesn't take the page's place", async () => {
  const b = browser();
  b.pages["/queryguard-client.mjs"] = ["export {}", "text/javascript", 200];
  await b.get("/phone", page);
  assert.equal(await b.get("/queryguard-client.mjs", page), "export {}");
  b.online = false;
  assert.equal(await b.get("/phone", page), "<p>one</p>");
});

test("the app's own files are fetched once, and the old version's go", async () => {
  const b = browser();
  b.pages["/assets/a-1.js"] = ["a", "text/javascript", 200];
  b.pages["/assets/b-1.js"] = ["b", "text/javascript", 200];
  await b.get("/phone", page);
  assert.equal(await b.get("/assets/a-1.js"), "a");
  await b.tell({ using: [`${SITE}/assets/a-1.js`, `${SITE}/assets/b-1.js`, `${SITE}/api/log`, "https://tile.example/x.png"] });
  assert.equal(b.asked.filter((path) => path === "/assets/a-1.js").length, 1);
  b.online = false;
  assert.deepEqual([await b.get("/assets/a-1.js"), await b.get("/assets/b-1.js")], ["a", "b"]);
  assert.equal(b.kept.size, 3);
  b.online = true;
  b.pages["/assets/a-2.js"] = ["a2", "text/javascript", 200];
  await b.tell({ using: [`${SITE}/assets/a-2.js`] });
  assert.deepEqual([...b.kept.keys()].sort(), [`${SITE}/`, `${SITE}/assets/a-2.js`]);
});

test("a file that isn't there isn't kept", async () => {
  const b = browser();
  b.pages["/assets/gone.js"] = ["not found", "application/json", 404];
  await b.get("/assets/gone.js");
  await b.tell({ using: [`${SITE}/assets/gone.js`] });
  assert.deepEqual([...b.kept.keys()], [`${SITE}/`]);
});
