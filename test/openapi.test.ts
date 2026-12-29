// The description of the API at /api/openapi.json: that it has every address, that real
// answers look the way it says, and that it is enough to write a program from.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import Fastify, { type FastifyInstance } from "fastify";
import { buildApp } from "../apps/api/src/app.ts";
import { Hooks } from "../apps/api/src/hooks.ts";
import { Metrics } from "../apps/api/src/metrics.ts";
import type { OpenApi, Schema } from "../apps/api/src/openapi.ts";
import { SqliteStore } from "../packages/core/src/store.ts";
import { shutdown } from "../packages/core/src/zk.ts";
import { DAY, PURPOSE, SITE, T0 } from "./helpers.ts";
import { insideThenAsked, VERIFIER } from "./site.ts";

after(shutdown);

let w: Awaited<ReturnType<typeof insideThenAsked>>;
let app: FastifyInstance;
let doc: OpenApi;
let auth: { authorization: string };

const operations = () => Object.entries(doc.paths).flatMap(([path, methods]) => Object.entries(methods).map(([method, o]) => ({ name: `${method.toUpperCase()} ${path}`, ...o })));

before(async () => {
  w = await insideThenAsked();
  await w.server.respond(await w.phone.respond(w.query, SITE));
  auth = { authorization: `Bearer ${w.desk.token}` };
  // With everything a server can have, except the door: nobody is to learn that there is one.
  const hooks = new Hooks({ store: new SqliteStore(new DatabaseSync(":memory:")), now: () => T0, send: async () => "200" });
  app = buildApp({ server: w.server, hooks, metrics: new Metrics({ token: "x".repeat(24) }), door: {} as never });
  doc = (await app.inject("/api/openapi.json")).json();
});
after(() => app.close());

test("every address of the API is in it, with a sentence on what it is for, and no other", () => {
  assert.equal(doc.openapi, "3.1.0");
  const source = readFileSync(new URL("../apps/api/src/app.ts", import.meta.url), "utf8");
  const real = [...source.matchAll(/\bapp\.(get|post|put|delete)(?:<.*>)?\(\s*"([^"]+)"/g)].map(([, method, url]) => `${method.toUpperCase()} ${url.replace(/:(\w+)/g, "{$1}")}`);
  assert.ok(real.length > 35 && real.includes("GET /api/door"), `${real.length} addresses`);
  const listed = operations();
  assert.deepEqual(listed.map((o) => o.name).sort(), real.filter((name) => !name.endsWith("/api/door")).sort());
  assert.ok(!JSON.stringify(doc).includes("/api/door"));
  assert.equal(new Set(listed.map((o) => o.operationId)).size, listed.length, "each has a name of its own");
  for (const { name, summary, tags, responses, parameters = [] } of listed) {
    assert.match(summary, /^[A-Z].*[^.]$/, name);
    assert.ok(tags.length === 1 && doc.tags.some((t) => t.name === tags[0]), name);
    assert.ok(Object.values(responses).every((r) => r.description), name);
    assert.deepEqual(parameters.filter((p) => p.in === "path").map((p) => p.name), [...name.matchAll(/\{(\w+)\}/g)].map(([, part]) => part), name);
    assert.ok(parameters.every((p) => p.description), name);
  }
  // Whatever it refers to is there.
  for (const [, name] of JSON.stringify(doc).matchAll(/"\$ref":"#\/components\/schemas\/(\w+)"/g)) assert.ok(doc.components.schemas[name], name);
});

test("a program is told what each field is that it has to send", () => {
  for (const { name, tags, requestBody } of operations()) {
    if (!["Asking", "Webhook"].includes(tags[0]) || !requestBody) continue;
    const { properties } = requestBody.content["application/json"].schema as { properties: Record<string, Schema> };
    for (const [field, { description }] of Object.entries(properties)) assert.ok(description, `${name}: ${field}`);
  }
});

test("a server without webhooks doesn't speak of them", async () => {
  const other = buildApp({ server: w.server });
  const its = (await other.inject("/api/openapi.json")).json<OpenApi>();
  await other.close();
  assert.ok(doc.webhooks && doc.paths["/api/hook"] && doc.tags.some((t) => t.name === "Webhook"));
  assert.ok(!its.webhooks && !its.paths["/api/hook"] && !its.tags.some((t) => t.name === "Webhook"));
  assert.ok(!its.paths["/api/metrics"] && !its.components.securitySchemes.metrics);
});

test("whoever needs a token is refused without one, and nobody else", async () => {
  for (const { name, security } of operations()) {
    const [method, path] = name.split(" ");
    const url = path.replace(/\{\w+\}/g, (part) => (part === "{deviceId}" ? w.phone.deviceId : part === "{headcountId}" ? "A".repeat(42) : "1"));
    const response = await app.inject({ method: method as "GET", url, ...(["POST", "PUT"].includes(method) && { payload: {} }) });
    const refused = response.statusCode === 401 && response.headers["www-authenticate"] === "Bearer";
    assert.equal(refused, security.some((s) => "token" in s || "metrics" in s), name);
  }
});

// Whether something is as the description says, with nothing in it that isn't described.
async function check(schema: Schema, value: unknown): Promise<string> {
  const strict = (s: unknown): unknown => {
    if (Array.isArray(s)) return s.map(strict);
    if (typeof s !== "object" || s === null) return s;
    const copy = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, strict(v)]));
    return "properties" in s ? { ...copy, additionalProperties: false } : copy;
  };
  const checker = Fastify({ ajv: { customOptions: { coerceTypes: false, removeAdditional: false, strict: false } } });
  const wrapped = { type: "object", properties: { value: strict(schema) }, components: strict(doc.components) };
  checker.post("/", { bodyLimit: 1e7, schema: { body: wrapped } }, async () => ({ message: "fits" }));
  const response = await checker.inject({ method: "POST", url: "/", payload: { value } });
  await checker.close();
  return response.json<{ message: string }>().message;
}
const schemaOf = (path: string, method: "get" | "post" | "put", status: number) => doc.paths[path][method]!.responses[status].content!["application/json"].schema;

test("real answers look the way it says", async () => {
  w.at(T0 + 500);
  await w.server.log(); // signs how far its log has come
  await app.inject({ method: "PUT", url: "/api/hook", headers: auth, payload: { url: "https://hr.example/hook" } });
  const { queryId } = w.query;
  const { version } = w.office.registry();
  const real: [path: string, url?: string][] = [
    ["/api/health"],
    ["/api/ready"],
    ["/api/map"],
    ["/api/log"],
    ["/api/registry"],
    ["/api/registry/{version}", `/api/registry/${version}`],
    ["/api/me"],
    ["/api/me/audit"],
    ["/api/devices"],
    ["/api/queries"],
    ["/api/queries/{queryId}", `/api/queries/${queryId}`],
    ["/api/queries/{queryId}/log", `/api/queries/${queryId}/log`],
    ["/api/headcounts"],
    ["/api/hook"],
    ["/api/admin/setup"],
  ];
  for (const [path, url = path] of real) {
    const response = await app.inject({ url, headers: auth });
    assert.equal(response.statusCode, 200, url);
    assert.equal(await check(schemaOf(path, "get", 200), response.json()), "fits", url);
    assert.notEqual(await check(schemaOf(path, "get", 200), {}), "fits", `${url} is never empty`);
  }
  const result = (await app.inject({ url: `/api/queries/${queryId}`, headers: auth })).json<{ state: string; assurance: unknown; evidence: unknown }>();
  assert.ok(result.state === "proved" && result.assurance && result.evidence, "an answer with everything in it");
  for (const [type, { post }] of Object.entries(doc.webhooks!)) {
    const { schema, example } = post.requestBody.content["application/json"];
    assert.equal(await check(schema, example), "fits", type);
  }
});

test("a request that is turned down comes back as it says", async () => {
  const wrong: [method: "post" | "put", path: string, body: object, status: number, reason?: string][] = [
    ["put", "/api/hook", { url: "http://hr.example/hook" }, 400, "not-https"],
    ["put", "/api/hook", {}, 400],
    ["post", "/api/queries", { ...question(T0 + 500), signature: "A".repeat(86) }, 409, "bad-signature"],
    ["post", "/api/queries", { ...question(T0 + 500), tEnd: T0, signature: "A".repeat(86) }, 400, "bad-window"],
    ["post", "/api/queries", {}, 400],
  ];
  for (const [method, url, payload, status, reason] of wrong) {
    const response = await app.inject({ method: method.toUpperCase() as "PUT", url, headers: auth, payload });
    assert.equal(response.statusCode, status, response.body);
    assert.equal(response.json<{ reason?: string }>().reason, reason);
    assert.equal(await check(schemaOf(url, method, status), response.json()), "fits");
    if (reason) assert.ok(doc.paths[url][method]!.responses[status].description.includes(`- \`${reason}\`: `), reason);
  }
});

const question = (now: number) => {
  const { lat, lon, radiusMetres } = SITE;
  const nonce = BigInt(`0x${randomBytes(31).toString("hex")}`).toString();
  return { deviceId: w.phone.deviceId, zone: { lat, lon, radiusMetres }, side: "inside", parts: 1, purpose: PURPOSE, tStart: T0 + 60, tEnd: T0 + 240, nonce, issuedAt: now, expiresAt: now + 600 };
};

test("what it says about signing is enough to ask from a program of one's own", async () => {
  // Nothing here signs or hashes with this project's code: only the description and Node's own functions.
  const said = doc.paths["/api/queries"].post!.description!;
  for (const word of ["queryguard/question/v2", "90000000", "180000000", "1000000", "base64url", "SHA-256", "P-256", "line feed"]) assert.ok(said.includes(word), word);
  assert.ok(doc.paths["/api/headcounts"].post!.description!.includes("queryguard/headcount/v1"));

  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y } = publicKey.export({ format: "jwk" });
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(x!, "base64url"), Buffer.from(y!, "base64url")]).toString("base64url");
  assert.equal((await app.inject({ method: "POST", url: "/api/me/key", headers: auth, payload: { publicKey: point } })).statusCode, 200);
  await w.office.publish({ verifiers: w.office.registry().verifiers.map((v) => ({ ...v, publicKey: point, expiresAt: T0 + 30 * DAY })) });

  const { time } = (await app.inject("/api/health")).json<{ time: number }>();
  const q = question(time);
  const area = `${Math.round(q.zone.lat * 1000000) + 90000000},${Math.round(q.zone.lon * 1000000) + 180000000};${Math.round(q.zone.radiusMetres * 1000000)}`;
  const signed = (key: KeyObject, lines: unknown[]) => sign("sha256", Buffer.from(lines.join("\n")), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");

  const lines = ["queryguard/question/v2", VERIFIER, q.deviceId, area, q.side, q.parts, JSON.stringify(q.purpose), q.tStart, q.tEnd, q.nonce, q.issuedAt, q.expiresAt];
  const asked = await app.inject({ method: "POST", url: "/api/queries", headers: auth, payload: { ...q, signature: signed(privateKey, lines) } });
  assert.equal(asked.statusCode, 201, asked.body);
  assert.equal(asked.json<{ queryId: string }>().queryId, createHash("sha256").update(lines.join("\n")).digest().subarray(0, 16).toString("base64url"));
  assert.equal(await check(schemaOf("/api/queries", "post", 201), asked.json()), "fits");

  // The same for a headcount. There is only one phone here, and that is all that's wrong.
  const h = { zone: q.zone, purpose: PURPOSE, tStart: T0, tEnd: T0 + 400, issuedAt: time, closesAt: time + 120 };
  const text = ["queryguard/headcount/v1", VERIFIER, area, JSON.stringify(PURPOSE), h.tStart, h.tEnd, h.issuedAt, h.closesAt];
  const counted = await app.inject({ method: "POST", url: "/api/headcounts", headers: auth, payload: { ...h, signature: signed(privateKey, text) } });
  assert.deepEqual([counted.statusCode, counted.json<{ reason: string }>().reason], [409, "too-few-phones"]);
});
