// The HTTP API: a thin layer over Server.
//
//   400  the request is malformed (checked against JSON schemas; no type coercion)
//   401  a verifier route without a valid token; an inbox read or an admin route without
//        a fresh signature
//   403  the registry doesn't approve this verifier, or the phone hasn't let it ask
//   404  no such route, file or question (another verifier's question is "no such question")
//   409  a protocol rule rejected the request; the body says which one
//   410  this phone was erased, and can't register with the same key again
//   429  this sender asks too often; Retry-After says how many seconds to wait
//
// Every answer carries an id (x-request-id) that the server's log has too. The log says
// which route was asked and how it went, never by whom: no phone's id, address or token.
//
// Phone routes need no account: every phone request is signed by the phone's key, except the
// two that would say who is counted in an anonymous headcount. Nor does publishing a
// registry: the authorizer's signature on it is what counts. The admin routes take a request
// signed by the authorizer's key.

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest, type FastifyError } from "fastify";
import fastifyStatic from "@fastify/static";
import { resultToJson, type Outcome, type Refusal, type Server, type SignedRequest, type Verifier } from "../../../packages/core/src/server.ts";
import type { LogJson, OwnLogJson } from "../../../packages/core/src/log.ts";
import { MAX_PARTS, queryFromJson, queryToJson, questionId, REFUSALS, SIDES, type PhoneResponse } from "../../../packages/core/src/protocol.ts";
import type { SignedCommitment } from "../../../packages/core/src/commitment.ts";
import type { SignedConsent } from "../../../packages/core/src/consent.ts";
import { headcountIdOf, type Mark, type SignedMember } from "../../../packages/core/src/headcount.ts";
import { MAX_CORNERS } from "../../../packages/core/src/geo.ts";
import { CIRCUITS } from "../../../packages/core/src/circuit.ts";
import { BUILD_DIR } from "../../../packages/core/src/zk.ts";
import { TREE_DEPTH } from "../../../packages/core/src/params.ts";
import { ABOUT_LENGTH, MAX_PURPOSES, MAX_VERIFIERS, MAX_ZONES, SLUG, type SignedRegistry } from "../../../packages/core/src/registry.ts";
import { CLIENT, clientWithKeys } from "./clientKeys.ts";
import type { Door } from "./door.ts";
import type { Hooks } from "./hooks.ts";
import { ADDRESS, PHONE, ROUTES, VERIFIER, type Limiter } from "./limits.ts";
import { fromThisComputer } from "./local.ts";
import type { Metrics } from "./metrics.ts";
import { describe, type OpenApi, type Route, type Why } from "./openapi.ts";
import { OPEN_STREET_MAP, pagePolicy, SAFE_HEADERS, type Tiles } from "./pagePolicy.ts";
import {
  RADIUS_METRES,
  type AskRequest,
  type AuditJson,
  type DoorJson,
  type EditionJson,
  type EntriesJson,
  type ErasedJson,
  type HeadcountRequest,
  type HeadcountsJson,
  type HookJson,
  type HookSetJson,
  type InboxJson,
  type LoggedAnswerJson,
  type MapJson,
  type PhoneDataJson,
  type PhonesJson,
  type QueriesJson,
  type RegistryJson,
  type SetupJson,
} from "../../../packages/core/src/wire.ts";

export type AppOptions = {
  server: Server;
  circuitDir?: string; // the circuit build (circuits/build)
  webRoot?: string; // the built web app (apps/web/dist), served at /
  localAdmin?: boolean | "first"; // let a page opened on this computer become the admin without a setup code; or the first page that asks, wherever it is (spaces.ts)
  door?: Door; // the way in for phones on the same network, worked from this computer
  hooks?: Hooks; // tells verifiers' own systems when a question has ended; without it, there's no such address
  https?: { key: string; cert: string }; // serve over HTTPS
  logger?: { level: string; stream?: NodeJS.WritableStream };
  limiter?: Limiter; // how often one sender may ask (limits.ts); without one, as often as it likes
  metrics?: Metrics; // the figures at /api/metrics (metrics.ts); without them, there's no such address
  figures?: () => Record<string, number | undefined>; // more of them
  trustProxy?: false | string[]; // the web servers in front, whose word counts for where a request came from
  tiles?: Tiles | null; // the pictures under the maps; null for none
};

// The only circuit files the pages need; nothing else in the build folder is served.
const CIRCUIT_FILES: Record<string, { path: string; type: string }> = Object.fromEntries(
  CIRCUITS.flatMap((name) => [
    [`${name}.wasm`, { path: `${name}_js/${name}.wasm`, type: "application/wasm" }],
    [`${name}.zkey`, { path: `${name}.zkey`, type: "application/octet-stream" }],
    [`${name}_vkey.json`, { path: `${name}_vkey.json`, type: "application/json" }],
  ]),
);

// ---- request schemas ----

const base64url = (length: number) => ({ type: "string", pattern: `^[A-Za-z0-9_-]{${length}}$` });
const S = {
  deviceId: base64url(22), // 16 bytes
  publicKey: base64url(87), // 65-byte uncompressed P-256 point
  signature: base64url(86), // 64-byte r||s
  witness: base64url(43), // 32 bytes
  slug: { type: "string", pattern: SLUG.source }, // ids of verifiers and zones
  name: { type: "string", minLength: 1, maxLength: 80 },
  decimal: { type: "string", pattern: "^[0-9]{1,80}$" },
  time: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
  queryId: { type: "string", minLength: 1, maxLength: 64 },
  lat: { type: "number", minimum: -90, maximum: 90 },
  lon: { type: "number", minimum: -180, maximum: 180 },
};

const object = (properties: Record<string, object>, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

// A circle, or a shape: the circle around its corners, and the corners.
const area = (radiusMetres: object, more: Record<string, object> = {}, needed = Object.keys(more)) =>
  object({ lat: S.lat, lon: S.lon, radiusMetres, corners: { type: "array", minItems: 3, maxItems: MAX_CORNERS, items: object({ lat: S.lat, lon: S.lon }) }, ...more }, [
    "lat",
    "lon",
    "radiusMetres",
    ...needed,
  ]);

const point = (n: number) => ({ type: "array", items: S.decimal, minItems: n, maxItems: n });
const PROOF = {
  type: "object",
  properties: {
    pi_a: point(3),
    pi_b: { type: "array", items: point(2), minItems: 3, maxItems: 3 },
    pi_c: point(3),
    protocol: { type: "string", maxLength: 16 },
    curve: { type: "string", maxLength: 16 },
  },
  required: ["pi_a", "pi_b", "pi_c"],
  additionalProperties: false,
};

// A batch's integrity counts, as checkReadings makes them. The server also checks that
// no count is larger than the number of readings ("bad-integrity").
const count = (minimum = 0) => ({ type: "integer", minimum, maximum: 2 ** TREE_DEPTH });
const INTEGRITY = object({
  readings: count(1),
  simulated: count(),
  jumps: count(),
  glides: count(),
  coarse: count(),
  tooPrecise: count(),
  gaps: count(),
  clockOff: { type: "boolean" },
});

// The shape only: whether the numbers make sense is the registry's own check, which says
// what is wrong in words. No unknown field gets through, because it wouldn't be signed.
const REGISTRY = object({
  version: S.time,
  issuedAt: S.time,
  policy: object({
    gridStep: { type: "integer" },
    minRadiusMetres: { type: "integer" },
    budget: { type: "integer" },
    narrowestMetres: { type: "integer" },
    pooledMetres: { type: "integer" },
    refusals: { enum: ["explained", "uniform"] },
    keepDays: { type: "integer" },
    phoneDays: { type: "integer" },
    acceptLate: { type: "boolean" },
  }, ["gridStep", "minRadiusMetres", "budget", "narrowestMetres", "pooledMetres", "refusals"]),
  about: object({ name: S.name, contact: { type: "string", maxLength: ABOUT_LENGTH.contact }, notice: { type: "string", maxLength: ABOUT_LENGTH.notice } }, ["name", "contact"]),
  zones: { type: "array", maxItems: MAX_ZONES, items: area({ type: "number" }, { zoneId: S.slug, name: S.name, siteKey: S.publicKey }, ["zoneId", "name"]) },
  verifiers: {
    type: "array",
    maxItems: MAX_VERIFIERS,
    items: object({
      verifierId: S.slug,
      name: S.name,
      organisation: S.name,
      purposes: { type: "array", minItems: 1, maxItems: MAX_PURPOSES, items: S.name },
      publicKey: S.publicKey,
      expiresAt: S.time,
    }),
  },
  logKey: S.publicKey,
  signature: S.signature,
}, ["version", "issuedAt", "policy", "zones", "verifiers", "signature"]);

const BODY = {
  key: object({ publicKey: S.publicKey }), // a phone registering, or a verifier's new key
  consent: object(
    { deviceId: S.deviceId, verifierId: S.slug, action: { enum: ["grant", "revoke"] }, time: S.time, signature: S.signature, invite: { type: "string", maxLength: 39 } },
    ["deviceId", "verifierId", "action", "time", "signature"],
  ),
  commitment: object({ deviceId: S.deviceId, root: S.decimal, tFrom: S.time, tTo: S.time, integrity: INTEGRITY, witness: S.witness, signature: S.signature }),
  response: {
    ...object(
      {
        kind: { enum: ["proof", "decline", "refuse"] },
        queryId: S.queryId,
        signature: S.signature,
        zoneId: S.slug,
        proofs: { type: "array", minItems: 1, maxItems: MAX_PARTS, items: object({ root: S.decimal, proof: PROOF }) },
        stepUp: S.decimal,
        site: object({ root: S.decimal, slot: S.time, code: S.signature, salt: base64url(22) }),
        reason: { enum: REFUSALS },
      },
      ["kind", "queryId", "signature"],
    ),
    allOf: [
      { if: { properties: { kind: { const: "proof" } } }, then: { required: ["zoneId", "proofs"] } },
      { if: { properties: { kind: { const: "refuse" } } }, then: { required: ["reason"] } },
    ],
  },
  ask: object({
    deviceId: S.deviceId,
    zone: area({ type: "number", minimum: RADIUS_METRES.min, maximum: RADIUS_METRES.max }),
    side: { enum: SIDES },
    parts: { type: "integer", minimum: 1, maximum: MAX_PARTS },
    purpose: S.name,
    tStart: S.time,
    tEnd: S.time,
    nonce: S.decimal,
    issuedAt: S.time,
    expiresAt: S.time,
    signature: S.signature,
  }),
  member: object({ deviceId: S.deviceId, member: { anyOf: [S.decimal, { type: "null" }] }, time: S.time, signature: S.signature }),
  headcount: object({
    zone: area({ type: "number", minimum: RADIUS_METRES.min, maximum: RADIUS_METRES.max }),
    purpose: S.name,
    tStart: S.time,
    tEnd: S.time,
    issuedAt: S.time,
    closesAt: S.time,
    signature: S.signature,
  }),
  mark: object({ nullifier: S.decimal, proof: PROOF }),
  claim: object({ code: { type: "string", minLength: 1, maxLength: 64 }, publicKey: S.publicKey }, ["publicKey"]),
  account: object({ verifierId: S.slug, name: S.name, organisation: S.name }),
  site: object({ publicKey: S.publicKey, name: S.name }),
  door: object({ open: { type: "boolean" } }),
  hook: object({ url: { type: "string", maxLength: 2000 } }),
  empty: object({}),
};

// How a question the server won't pass on is reported, and a webhook it won't send to; every
// other reason is a 409.
const STATUS: Partial<Record<Why, number>> = {
  "bad-window": 400,
  "bad-nonce": 400,
  "not-approved": 403,
  "wrong-purpose": 403,
  "not-allowed": 403,
  "bad-address": 400,
  "not-https": 400,
  "private-address": 400,
};
const statusOf = (reason: Why) => STATUS[reason] ?? 409;

const REGISTRY_LIMIT = 1024 * 1024; // the largest edition is well under this

// Which of a verifier's questions: at most 500 at a time, before one it has, about a period.
const PAGE = object(
  { limit: { type: "string", pattern: "^([1-9][0-9]?|[1-4][0-9]{2}|500)$" }, ...Object.fromEntries(["before", "from", "to"].map((name) => [name, { type: "string", pattern: "^[0-9]{1,15}$" }])) },
  [],
);

// The size of the log's head that a reader saw last, if it says.
const SINCE = { querystring: object({ since: { type: "string", pattern: "^[0-9]{1,15}$" } }, []) };
type Since = { Querystring: { since?: string } };
const sinceIn = (request: { query: unknown }): number | undefined => {
  const { since } = request.query as Since["Querystring"];
  return since === undefined ? undefined : Number(since);
};

// What the log says about a request and its answer. The address asked for can hold a phone's
// id, so only its pattern is there.
const LOGGED = {
  req: (r: { method: string; routeOptions?: { url?: string } }) => ({ method: r.method, route: r.routeOptions?.url ?? "other" }),
  res: (r: { statusCode?: number }) => ({ status: r.statusCode }),
};

const VERIFIERS = new WeakMap<FastifyRequest, Verifier>(); // who is behind a request, once `signedIn` has looked

export function buildApp(options: AppOptions): FastifyInstance {
  const { server, limiter, metrics, tiles = OPEN_STREET_MAP } = options;
  const circuitDir = options.circuitDir ?? BUILD_DIR;
  const app = Fastify({
    logger: options.logger ? { ...options.logger, serializers: LOGGED } : false,
    genReqId: () => randomUUID(),
    bodyLimit: 64 * 1024,
    requestTimeout: 30_000, // for all of a request to arrive, so that nobody can hold a connection by sending slowly
    trustProxy: options.trustProxy ?? false,
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
    https: options.https ?? null,
  }) as unknown as FastifyInstance;

  const routes: Route[] = []; // for the description of the API
  app.addHook("onRoute", ({ method, url, schema }) => void routes.push(...[method].flat().map((one) => ({ method: one, url, schema }))));

  const wait = (reply: FastifyReply, seconds: number) =>
    reply.code(429).header("retry-after", seconds).send({ error: "too-many-requests", message: `Too many requests. Try again in ${seconds} s.` });

  app.addHook("onRequest", async (request, reply) => {
    reply.header("x-request-id", request.id);
    if (!limiter) return;
    const route = `${request.method} ${request.routeOptions.url}`;
    const { deviceId } = (request.params ?? {}) as { deviceId?: string };
    const seconds =
      limiter.take(request.ip, ADDRESS) ||
      (Object.hasOwn(ROUTES, route) ? limiter.take(`${request.ip} ${route}`, ROUTES[route]) : 0) ||
      (deviceId ? limiter.take(`${request.ip} ${deviceId}`, PHONE) : 0);
    if (seconds > 0) return wait(reply, seconds);
  });

  if (metrics) {
    app.addHook("onResponse", async (request, reply) => metrics.request(request.method, request.is404 ? undefined : request.routeOptions.url, reply.statusCode, reply.elapsedTime / 1000));
  }

  // Static files: the web app when it has been built; otherwise only sendFile() for the circuit.
  app.register(fastifyStatic, {
    root: options.webRoot ?? circuitDir,
    serve: options.webRoot !== undefined,
    index: "index.html",
    preCompressed: true, // the copies that apps/web/squeeze.ts made, if there are any
    // The files in assets have a hash of their contents in their names.
    setHeaders: (reply, file) => void (/[\\/]assets[\\/]/.test(file) && reply.header("cache-control", "public, max-age=31536000, immutable")),
  });

  app.addHook("onSend", async (request, reply, payload) => {
    reply.headers(SAFE_HEADERS);
    if (request.url.startsWith("/api/")) reply.header("cache-control", "no-store");
    // Only a proxy we trust can say that the browser came over HTTPS. The door's own
    // certificate is no reason to insist on it.
    if (request.protocol === "https" && !options.https) reply.header("strict-transport-security", "max-age=31536000");
    // Read every time: a new build may have changed the page. It is about a kilobyte.
    if (options.webRoot !== undefined && String(reply.getHeader("content-type")).startsWith("text/html")) {
      reply.header("content-security-policy", pagePolicy(readFileSync(path.join(options.webRoot, "index.html"), "utf8"), tiles));
    }
    return payload;
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error.validation) return reply.code(400).send({ error: "bad-request", message: error.message });
    if (error instanceof RangeError) return reply.code(400).send({ error: "bad-request", message: error.message });
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ error: "bad-request", message: error.message });
    }
    request.log.error(error);
    return reply.code(500).send({ error: "internal", requestId: request.id });
  });

  // The web app is one page that draws every screen, so any address that isn't the API's or
  // a file's gets that page. The app turns the old addresses (/admin.html) into the new ones.
  app.setNotFoundHandler((request, reply) => {
    const address = request.url.split("?")[0];
    const page = ["GET", "HEAD"].includes(request.method) && !/^\/(api|circuit|assets)(\/|$)/.test(address) && !/\.(?!html$)[^/]*$/.test(address);
    if (page && options.webRoot !== undefined) return reply.sendFile("index.html", options.webRoot);
    return reply.code(404).send({ error: "not-found" });
  });

  const outcome = (reply: FastifyReply, o: Outcome) => (o.ok ? reply.send(o) : reply.code(409).send(o));

  const unauthorized = (reply: FastifyReply) =>
    reply.code(401).header("www-authenticate", "Bearer").send({ error: "unauthenticated" });

  // Every verifier's route runs this first, before what was sent is even read.
  const signedIn = async (request: FastifyRequest, reply: FastifyReply) => {
    const match = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "");
    const me = match ? await server.verifierForToken(match[1]) : undefined;
    if (!me) return unauthorized(reply);
    const seconds = limiter?.take(`verifier ${me.verifierId}`, VERIFIER) ?? 0;
    if (seconds > 0) return wait(reply, seconds);
    VERIFIERS.set(request, me);
  };
  const verifierOf = (request: FastifyRequest): Verifier => VERIFIERS.get(request)!;

  // Every admin route runs this first. The body is written out as the console wrote it:
  // JSON keeps the order of its fields.
  const adminOnly = async (request: FastifyRequest, reply: FastifyReply) => {
    const { method, url, body } = request;
    const signed = await server.isAuthorizer({
      method,
      url,
      time: Number(request.headers["x-qg-time"]),
      signature: String(request.headers["x-qg-signature"] ?? ""),
      body: body ?? undefined,
    });
    if (!signed) return reply.code(401).send({ error: "unauthenticated" });
  };

  // ---------------- public ----------------

  app.get("/api/health", async () => ({ ok: true, time: server.now() }));
  app.get("/api/map", async (): Promise<MapJson> => ({ url: tiles?.url ?? null, credit: tiles?.credit ?? "" }));

  // What all of these are for, take and answer, for whoever writes a program (openapi.ts).
  let description: OpenApi | undefined;
  app.get("/api/openapi.json", async () => (description ??= describe(routes, statusOf)));

  // Whether it can do its work, for whatever decides if requests should come here.
  app.get("/api/ready", async (request, reply) => {
    try {
      await server.figures();
      return { ok: true };
    } catch (error) {
      request.log.error(error);
      return reply.code(503).send({ ok: false });
    }
  });

  if (metrics) {
    app.get("/api/metrics", async (request, reply) => {
      if (!metrics.opens(request.headers.authorization)) return unauthorized(reply);
      return reply.type("text/plain; version=0.0.4; charset=utf-8").send(metrics.text({ ...(await server.figures()), ...options.figures?.() }));
    });
  }

  // The rules everyone checks for themselves: who the authorizer is, and its latest edition.
  app.get("/api/registry", async (): Promise<RegistryJson> => ({
    authorizer: (await server.authorizer()) ?? null,
    registry: (await server.registry()) ?? null,
    superseded: (await server.superseded()) ?? null,
  }));

  // One edition, in force or not: an answer names the one it was judged by.
  app.get<{ Params: { version: string } }>(
    "/api/registry/:version",
    { schema: { params: object({ version: { type: "string", pattern: "^[0-9]{1,15}$" } }) } },
    async (request, reply) => {
      const edition: EditionJson | undefined = await server.edition(Number(request.params.version));
      return edition ?? reply.callNotFound();
    },
  );

  app.post<{ Body: SignedRegistry }>("/api/registry", { bodyLimit: REGISTRY_LIMIT, schema: { body: REGISTRY } }, async (request, reply) =>
    outcome(reply, await server.publish(request.body)),
  );

  // How far the audit log has come, signed (log.ts). It says how many entries there are, and
  // nothing about them.
  app.get<Since>("/api/log", { schema: SINCE }, async (request): Promise<LogJson> => server.log(sinceIn(request)));

  // The client for programs, with this server's keys in it.
  const { webRoot } = options;
  if (webRoot !== undefined && existsSync(path.join(webRoot, CLIENT))) {
    app.get(`/${CLIENT}`, async (_, reply) => reply.type("text/javascript; charset=utf-8").send(clientWithKeys(readFileSync(path.join(webRoot, CLIENT), "utf8"), circuitDir)));
  }

  app.get<{ Params: { file: string } }>("/circuit/:file", async (request, reply) => {
    const entry = Object.hasOwn(CIRCUIT_FILES, request.params.file) ? CIRCUIT_FILES[request.params.file] : undefined;
    if (!entry) return reply.callNotFound();
    return reply.type(entry.type).sendFile(entry.path, circuitDir);
  });

  // A site's screen makes itself known, for the admin to link it to a zone.
  app.post<{ Body: { publicKey: string; name: string } }>("/api/sites", { schema: { body: BODY.site } }, async (request) => {
    await server.siteScreen(request.body.publicKey, request.body.name);
    return { ok: true };
  });

  // ---- anonymous headcounts: anyone may ask for the list and send a mark, so that a phone
  // needn't say which it is ----

  const HEADCOUNT_ID = { schema: { params: object({ headcountId: base64url(42) }) } };

  app.get<{ Params: { headcountId: string } }>("/api/headcounts/:headcountId/entries", HEADCOUNT_ID, async (request, reply) => {
    const entries = await server.headcountEntries(request.params.headcountId);
    return entries ? ({ entries } satisfies EntriesJson) : reply.callNotFound();
  });

  app.post<{ Params: { headcountId: string }; Body: Mark }>(
    "/api/headcounts/:headcountId/marks",
    { schema: { ...HEADCOUNT_ID.schema, body: BODY.mark } },
    async (request, reply) => {
      const counted = await server.count(request.params.headcountId, request.body);
      return !counted.ok && counted.reason === "unknown-headcount" ? reply.callNotFound() : outcome(reply, counted);
    },
  );

  // ---------------- phones (every request signed by the phone's key) ----------------

  app.post<{ Body: { publicKey: string } }>("/api/devices", { schema: { body: BODY.key } }, async (request, reply) => {
    const deviceId = await server.registerDevice(request.body.publicKey);
    return deviceId === undefined ? reply.code(410).send({ ok: false, reason: "erased" }) : reply.code(201).send({ deviceId });
  });

  app.post<{ Body: SignedConsent }>("/api/consents", { schema: { body: BODY.consent } }, async (request, reply) =>
    outcome(reply, await server.setConsent(request.body)),
  );

  // The number a phone is counted by in headcounts, or that it won't be counted.
  app.post<{ Body: SignedMember }>("/api/members", { schema: { body: BODY.member } }, async (request, reply) =>
    outcome(reply, await server.setMember(request.body)),
  );

  app.post<{ Body: SignedCommitment }>("/api/commitments", { schema: { body: BODY.commitment } }, async (request, reply) =>
    outcome(reply, await server.commit(request.body)),
  );

  // What only the phone itself may ask for, signed in the headers.
  const DEVICE = { params: object({ deviceId: S.deviceId }) };
  type OfDevice = { Params: { deviceId: string } };
  const signedBy = (request: FastifyRequest<OfDevice>): SignedRequest => ({
    deviceId: request.params.deviceId,
    time: Number(request.headers["x-qg-time"]),
    signature: String(request.headers["x-qg-signature"] ?? ""),
  });
  const ifSigned = <T extends object>(reply: FastifyReply, answer: T | Refusal) => ("reason" in answer ? reply.code(401).send(answer) : reply.send(answer));

  app.get<OfDevice>("/api/devices/:deviceId/inbox", { schema: DEVICE }, async (request, reply): Promise<InboxJson> => {
    const inbox = await server.readInbox(signedBy(request));
    if (!inbox.ok) return reply.code(401).send(inbox);
    const { queries, consents, registryVersion, headcounts, member } = inbox;
    return { queries: queries.map(queryToJson), consents, registryVersion, headcounts, member };
  });

  // What the audit log says about the phone, everything the server has about it, and to
  // have that erased.
  app.get<OfDevice & Since>("/api/devices/:deviceId/log", { schema: { ...DEVICE, ...SINCE } }, async (request, reply) =>
    ifSigned<OwnLogJson>(reply, await server.phoneLog(signedBy(request), sinceIn(request))),
  );
  app.get<OfDevice>("/api/devices/:deviceId/data", { schema: DEVICE }, async (request, reply) =>
    ifSigned<PhoneDataJson>(reply, await server.phoneData(signedBy(request))),
  );
  app.post<OfDevice>("/api/devices/:deviceId/erase", { schema: { ...DEVICE, body: BODY.empty } }, async (request, reply) =>
    ifSigned<ErasedJson>(reply, await server.erase(signedBy(request))),
  );

  app.post<{ Body: PhoneResponse }>("/api/responses", { schema: { body: BODY.response } }, async (request, reply) => {
    const answered = await server.respond(request.body);
    if (answered.ok) metrics?.answer(answered.state);
    return outcome(reply, answered);
  });

  // ---------------- verifiers (bearer token) ----------------

  app.get("/api/me", { onRequest: signedIn }, async (request) => verifierOf(request));

  // The key this verifier's dashboard signs questions with, for the authorizer to approve.
  app.post<{ Body: { publicKey: string } }>("/api/me/key", { onRequest: signedIn, schema: { body: BODY.key } }, async (request, reply) => {
    const me = verifierOf(request);
    return outcome(reply, await server.submitKey(me.verifierId, request.body.publicKey));
  });

  app.get<Since>("/api/me/audit", { onRequest: signedIn, schema: SINCE }, async (request): Promise<OwnLogJson> => {
    const me = verifierOf(request);
    return server.auditOf(me.verifierId, sinceIn(request));
  });

  app.get("/api/devices", { onRequest: signedIn }, async (request): Promise<PhonesJson> => {
    const me = verifierOf(request);
    return server.phonesFor(me.verifierId);
  });

  app.post<{ Body: AskRequest }>("/api/queries", { onRequest: signedIn, schema: { body: BODY.ask } }, async (request, reply) => {
    const me = verifierOf(request);
    const question = queryFromJson({ ...request.body, queryId: "", verifierId: me.verifierId });
    question.queryId = await questionId(question);
    const asked = await server.ask(question);
    if (!asked.ok) return reply.code(statusOf(asked.reason)).send(asked);
    const result = await server.result(question.queryId);
    return reply.code(201).send(resultToJson(result!));
  });

  // The dashboard asks again every few seconds, and a list with its proofs is long: if
  // nothing has changed since the one it has, it isn't sent.
  app.get<{ Querystring: { limit?: string; before?: string; from?: string; to?: string } }>(
    "/api/queries",
    { onRequest: signedIn, schema: { querystring: PAGE } },
    async (request, reply): Promise<QueriesJson | undefined> => {
      const me = verifierOf(request);
      const tag = `"${await server.resultsStamp(me.verifierId)}"`;
      reply.header("etag", tag);
      if (request.headers["if-none-match"] === tag) return reply.code(304).send();
      const page = Object.fromEntries(Object.entries(request.query).map(([name, value]) => [name, Number(value)]));
      const { results, next } = await server.results(me.verifierId, page);
      return { queries: results.map(resultToJson), next: next === null ? null : `${next}` };
    },
  );

  app.get<{ Params: { queryId: string } }>("/api/queries/:queryId", { onRequest: signedIn }, async (request, reply) => {
    const me = verifierOf(request);
    const result = await server.result(request.params.queryId);
    if (!result || result.verifierId !== me.verifierId) return reply.callNotFound();
    return resultToJson(result);
  });

  // What the audit log says about one of them, once a signed head covers how it ended.
  app.get<{ Params: { queryId: string } }>("/api/queries/:queryId/log", { onRequest: signedIn }, async (request, reply) => {
    const me = verifierOf(request);
    const { queryId } = request.params;
    if ((await server.result(queryId))?.verifierId !== me.verifierId) return reply.callNotFound();
    return { logged: (await server.logged(queryId)) ?? null } satisfies LoggedAnswerJson;
  });

  app.post<{ Body: HeadcountRequest }>("/api/headcounts", { onRequest: signedIn, schema: { body: BODY.headcount } }, async (request, reply) => {
    const me = verifierOf(request);
    const h = { ...request.body, verifierId: me.verifierId };
    const headcountId = await headcountIdOf(h);
    const asked = await server.askHeadcount({ ...h, headcountId });
    return asked.ok ? reply.code(201).send({ ok: true, headcountId }) : reply.code(statusOf(asked.reason)).send(asked);
  });

  app.get("/api/headcounts", { onRequest: signedIn }, async (request): Promise<HeadcountsJson> => {
    const me = verifierOf(request);
    return server.headcountsBy(me.verifierId);
  });

  app.get<{ Params: { headcountId: string } }>("/api/headcounts/:headcountId", { onRequest: signedIn, ...HEADCOUNT_ID }, async (request, reply) => {
    const me = verifierOf(request);
    return (await server.headcountResult(me.verifierId, request.params.headcountId)) ?? reply.callNotFound();
  });

  // Where this verifier's own system is told that a question has ended.
  const { hooks } = options;
  if (hooks) {
    app.get("/api/hook", { onRequest: signedIn }, async (request): Promise<HookJson> => ({ hook: await hooks.view(verifierOf(request).verifierId) }));

    app.put<{ Body: { url: string } }>("/api/hook", { onRequest: signedIn, schema: { body: BODY.hook } }, async (request, reply): Promise<HookSetJson> => {
      const set = await hooks.set(verifierOf(request).verifierId, request.body.url);
      return set.ok ? set : reply.code(statusOf(set.reason)).send(set);
    });

    app.delete("/api/hook", { onRequest: signedIn }, async (request) => {
      await hooks.remove(verifierOf(request).verifierId);
      return { ok: true };
    });

    app.post("/api/hook/test", { onRequest: signedIn }, async (request, reply) => {
      const result = await hooks.test(verifierOf(request).verifierId);
      return result === undefined ? reply.callNotFound() : { result };
    });
  }

  // ---------------- the admin console (requests signed by the authorizer's key) ----------------

  const needsCode = async (request: FastifyRequest) =>
    options.localAdmin === "first" ? (await server.authorizer()) !== undefined : !options.localAdmin || !fromThisComputer(request);

  app.get("/api/admin/setup", async (request): Promise<SetupJson> => ({ needsCode: await needsCode(request) }));

  // Become the authorizer: with a code from `npm run admin -- setup`, or without one from a
  // page opened on the server's own computer.
  app.post<{ Body: { code?: string; publicKey: string } }>("/api/admin/claim", { schema: { body: BODY.claim } }, async (request, reply) => {
    const { code, publicKey } = request.body;
    if (code === undefined && !(await needsCode(request))) return outcome(reply, await server.claimHere(publicKey));
    return outcome(reply, await server.claim(code ?? "", publicKey));
  });

  // The door for phones on the same network (door.ts). Only somebody at this computer can
  // work it, or learn that there is one: anyone else is told there's no such address before
  // what they sent is even looked at.
  const { door } = options;
  if (door) {
    const atThisComputer = async (request: FastifyRequest, reply: FastifyReply) => {
      if (!fromThisComputer(request)) return reply.callNotFound();
    };
    app.get("/api/door", { onRequest: atThisComputer }, async (): Promise<DoorJson> => {
      await door.follow();
      return door.state();
    });
    app.post<{ Body: { open: boolean } }>("/api/door", { onRequest: atThisComputer, schema: { body: BODY.door } }, async (request, reply) => {
      if (!request.body.open) await door.close();
      else if (!(await door.open())) return reply.code(409).send({ ok: false, reason: "no-network" });
      return door.state();
    });
  }

  app.get("/api/admin/verifiers", { preHandler: adminOnly }, async () => ({ verifiers: await server.verifiers() }));

  app.get("/api/admin/sites", { preHandler: adminOnly }, async () => ({ sites: server.siteScreens() }));

  app.post<{ Body: { verifierId: string; name: string; organisation: string } }>(
    "/api/admin/verifiers",
    { preHandler: adminOnly, schema: { body: BODY.account } },
    async (request, reply) => {
      const { verifierId, name, organisation } = request.body;
      return reply.code(201).send({ token: await server.createVerifier(verifierId, name, organisation) });
    },
  );

  app.post<{ Params: { verifierId: string } }>(
    "/api/admin/verifiers/:verifierId/token",
    { preHandler: adminOnly, schema: { params: object({ verifierId: S.slug }), body: BODY.empty } },
    async (request) => ({ token: await server.renewToken(request.params.verifierId) }),
  );

  app.post<{ Params: { verifierId: string } }>(
    "/api/admin/verifiers/:verifierId/close",
    { preHandler: adminOnly, schema: { params: object({ verifierId: S.slug }), body: BODY.empty } },
    async (request) => {
      await server.closeVerifier(request.params.verifierId);
      return { ok: true };
    },
  );

  // The audit log from after an entry on, at most 1,000 entries at a time.
  app.get<{ Querystring: { after: string } }>(
    "/api/admin/audit",
    { preHandler: adminOnly, schema: { querystring: object({ after: { type: "string", pattern: "^[0-9]{1,15}$" } }) } },
    async (request): Promise<AuditJson> => ({ entries: await server.audit(Number(request.query.after)) }),
  );

  return app;
}
