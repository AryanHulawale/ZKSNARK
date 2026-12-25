// The HTTP API: a thin layer over Server.
//
//   400  the request is malformed (checked against JSON schemas; no type coercion)
//   401  a verifier route without a valid token; an inbox read or an admin route without
//        a fresh signature
//   403  the registry doesn't approve this verifier, or the phone hasn't let it ask
//   404  no such route, file or question (another verifier's question is "no such question")
//   409  a protocol rule rejected the request; the body says which one
//   410  this phone was erased, and can't register with the same key again
//
// Phone routes need no account: every phone request is signed by the phone's key, except the
// two that would say who is counted in an anonymous headcount. Nor does publishing a
// registry: the authorizer's signature on it is what counts. The admin routes take a request
// signed by the authorizer's key.

import { readFileSync } from "node:fs";
import path from "node:path";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest, type FastifyError } from "fastify";
import fastifyStatic from "@fastify/static";
import { resultToJson, type Outcome, type Reason, type Refusal, type Server, type SignedRequest, type Verifier } from "../../../packages/core/src/server.ts";
import type { LogJson, OwnLogJson } from "../../../packages/core/src/log.ts";
import { MAX_PARTS, queryFromJson, queryToJson, questionId, REFUSALS, SIDES, type PhoneResponse } from "../../../packages/core/src/protocol.ts";
import type { SignedCommitment } from "../../../packages/core/src/commitment.ts";
import type { SignedConsent } from "../../../packages/core/src/consent.ts";
import { headcountIdOf, type Mark, type SignedMember } from "../../../packages/core/src/headcount.ts";
import { MAX_CORNERS } from "../../../packages/core/src/geo.ts";
import { CIRCUITS } from "../../../packages/core/src/circuit.ts";
import { BUILD_DIR } from "../../../packages/core/src/zk.ts";
import { TREE_DEPTH } from "../../../packages/core/src/params.ts";
import { MAX_PURPOSES, SLUG, type SignedRegistry } from "../../../packages/core/src/registry.ts";
import type { Door } from "./door.ts";
import { fromThisComputer } from "./local.ts";
import { pagePolicy } from "./pagePolicy.ts";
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
  type InboxJson,
  type LoggedAnswerJson,
  type PhoneDataJson,
  type PhonesJson,
  type RegistryJson,
  type SetupJson,
} from "../../../packages/core/src/wire.ts";

export type AppOptions = {
  server: Server;
  circuitDir?: string; // the circuit build (circuits/build)
  webRoot?: string; // the built web app (apps/web/dist), served at /
  localAdmin?: boolean | "first"; // let a page opened on this computer become the admin without a setup code; or the first page that asks, wherever it is (spaces.ts)
  door?: Door; // the way in for phones on the same network, worked from this computer
  https?: { key: string; cert: string }; // serve over HTTPS
  logger?: boolean | { level: string };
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
  }),
  zones: { type: "array", maxItems: 2000, items: area({ type: "number" }, { zoneId: S.slug, name: S.name, siteKey: S.publicKey }, ["zoneId", "name"]) },
  verifiers: {
    type: "array",
    maxItems: 1000,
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
  consent: object({ deviceId: S.deviceId, verifierId: S.slug, action: { enum: ["grant", "revoke"] }, time: S.time, signature: S.signature }),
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
  empty: object({}),
};

// How a question the server won't pass on is reported; every other reason is a 409.
const ASK_STATUS: Partial<Record<Reason, number>> = { "bad-window": 400, "bad-nonce": 400, "not-approved": 403, "wrong-purpose": 403, "not-allowed": 403 };

const REGISTRY_LIMIT = 1024 * 1024; // the largest edition is well under this

// The size of the log's head that a reader saw last, if it says.
const SINCE = { querystring: object({ since: { type: "string", pattern: "^[0-9]{1,15}$" } }, []) };
type Since = { Querystring: { since?: string } };
const sinceIn = (request: { query: unknown }): number | undefined => {
  const { since } = request.query as Since["Querystring"];
  return since === undefined ? undefined : Number(since);
};

export function buildApp(options: AppOptions): FastifyInstance {
  const { server } = options;
  const circuitDir = options.circuitDir ?? BUILD_DIR;
  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 64 * 1024,
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
    https: options.https ?? null,
  }) as unknown as FastifyInstance;

  // Static files: the web app when it has been built; otherwise only sendFile() for the circuit.
  app.register(fastifyStatic, {
    root: options.webRoot ?? circuitDir,
    serve: options.webRoot !== undefined,
    index: "index.html",
  });

  app.addHook("onSend", async (_request, reply, payload) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
    reply.header("x-frame-options", "DENY");
    // Read every time: a new build may have changed the page. It is about a kilobyte.
    if (options.webRoot !== undefined && String(reply.getHeader("content-type")).startsWith("text/html")) {
      reply.header("content-security-policy", pagePolicy(readFileSync(path.join(options.webRoot, "index.html"), "utf8")));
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
    return reply.code(500).send({ error: "internal" });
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

  async function verifierOf(request: FastifyRequest): Promise<Verifier | undefined> {
    const match = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "");
    return match ? server.verifierForToken(match[1]) : undefined;
  }

  const unauthorized = (reply: FastifyReply) =>
    reply.code(401).header("www-authenticate", "Bearer").send({ error: "unauthenticated" });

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

  app.post<{ Body: PhoneResponse }>("/api/responses", { schema: { body: BODY.response } }, async (request, reply) =>
    outcome(reply, await server.respond(request.body)),
  );

  // ---------------- verifiers (bearer token) ----------------

  app.get("/api/me", async (request, reply) => {
    const me = await verifierOf(request);
    if (!me) return unauthorized(reply);
    return me;
  });

  // The key this verifier's dashboard signs questions with, for the authorizer to approve.
  app.post<{ Body: { publicKey: string } }>("/api/me/key", { schema: { body: BODY.key } }, async (request, reply) => {
    const me = await verifierOf(request);
    if (!me) return unauthorized(reply);
    return outcome(reply, await server.submitKey(me.verifierId, request.body.publicKey));
  });

  app.get<Since>("/api/me/audit", { schema: SINCE }, async (request, reply): Promise<OwnLogJson> => {
    const me = await verifierOf(request);
    if (!me) return unauthorized(reply);
    return server.auditOf(me.verifierId, sinceIn(request));
  });

  app.get("/api/devices", async (request, reply): Promise<PhonesJson> => {
    const me = await verifierOf(request);
    if (!me) return unauthorized(reply);
    return server.phonesFor(me.verifierId);
  });

  app.post<{ Body: AskRequest }>("/api/queries", { schema: { body: BODY.ask } }, async (request, reply) => {
    const me = await verifierOf(request);
    if (!me) return unauthorized(reply);
    const question = queryFromJson({ ...request.body, queryId: "", verifierId: me.verifierId });
    question.queryId = await questionId(question);
    const asked = await server.ask(question);
    if (!asked.ok) return reply.code(ASK_STATUS[asked.reason] ?? 409).send(asked);
    const result = await server.result(question.queryId);
    return reply.code(201).send(resultToJson(result!));
  });

  // The dashboard asks again every few seconds, and a list with its proofs is long: if
  // nothing has changed since the one it has, it isn't sent.
  app.get("/api/queries", async (request, reply) => {
    const me = await verifierOf(request);
    if (!me) return unauthorized(reply);
    const tag = `"${await server.resultsStamp(me.verifierId)}"`;
    reply.header("etag", tag);
    if (request.headers["if-none-match"] === tag) return reply.code(304).send();
    return { queries: (await server.results(me.verifierId)).map(resultToJson) };
  });

  app.get<{ Params: { queryId: string } }>("/api/queries/:queryId", async (request, reply) => {
    const me = await verifierOf(request);
    if (!me) return unauthorized(reply);
    const result = await server.result(request.params.queryId);
    if (!result || result.verifierId !== me.verifierId) return reply.callNotFound();
    return resultToJson(result);
  });

  // What the audit log says about one of them, once a signed head covers how it ended.
  app.get<{ Params: { queryId: string } }>("/api/queries/:queryId/log", async (request, reply) => {
    const me = await verifierOf(request);
    if (!me) return unauthorized(reply);
    const { queryId } = request.params;
    if ((await server.result(queryId))?.verifierId !== me.verifierId) return reply.callNotFound();
    return { logged: (await server.logged(queryId)) ?? null } satisfies LoggedAnswerJson;
  });

  app.post<{ Body: HeadcountRequest }>("/api/headcounts", { schema: { body: BODY.headcount } }, async (request, reply) => {
    const me = await verifierOf(request);
    if (!me) return unauthorized(reply);
    const h = { ...request.body, verifierId: me.verifierId };
    const headcountId = await headcountIdOf(h);
    const asked = await server.askHeadcount({ ...h, headcountId });
    return asked.ok ? reply.code(201).send({ ok: true, headcountId }) : reply.code(ASK_STATUS[asked.reason] ?? 409).send(asked);
  });

  app.get("/api/headcounts", async (request, reply): Promise<HeadcountsJson> => {
    const me = await verifierOf(request);
    if (!me) return unauthorized(reply);
    return server.headcountsBy(me.verifierId);
  });

  app.get<{ Params: { headcountId: string } }>("/api/headcounts/:headcountId", HEADCOUNT_ID, async (request, reply) => {
    const me = await verifierOf(request);
    if (!me) return unauthorized(reply);
    return (await server.headcountResult(me.verifierId, request.params.headcountId)) ?? reply.callNotFound();
  });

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

  // The audit log from after an entry on, at most 1,000 entries at a time.
  app.get<{ Querystring: { after: string } }>(
    "/api/admin/audit",
    { preHandler: adminOnly, schema: { querystring: object({ after: { type: "string", pattern: "^[0-9]{1,15}$" } }) } },
    async (request): Promise<AuditJson> => ({ entries: await server.audit(Number(request.query.after)) }),
  );

  return app;
}
