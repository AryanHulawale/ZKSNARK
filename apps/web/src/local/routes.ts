// The server's API without a server: the same addresses, answered by a Service (service.ts)
// that runs inside this page. The real one is apps/api/src/app.ts; test/local-server.test.ts
// asks both the same things and compares.
//
// Only this app's own pages ask here, so what they send isn't checked for its form.

import type { SignedCommitment } from "#core/commitment.ts";
import type { SignedConsent } from "#core/consent.ts";
import { headcountIdOf, type Mark, type SignedMember } from "#core/headcount.ts";
import { queryFromJson, queryToJson, questionId, type PhoneResponse } from "#core/protocol.ts";
import type { SignedRegistry } from "#core/registry.ts";
import { resultToJson, type Outcome, type Reason, type Service, type SignedRequest, type Verifier } from "#core/service.ts";
import type { AskRequest, HeadcountRequest } from "#core/wire.ts";

export type Method = "GET" | "POST" | "PUT" | "DELETE";
export type Asked = { method: Method; url: string; headers: Record<string, string>; body?: unknown };
export type Answered = { status: number; body: unknown; tag: string | null };

type Request = { params: string[]; query: URLSearchParams; headers: Record<string, string>; body: unknown; asked: Asked };
type Handler = (service: Service, request: Request) => Promise<Answered>;

const say = (body: unknown, status = 200, tag: string | null = null): Answered => ({ status, body, tag });
const outcome = (o: Outcome) => say(o, o.ok ? 200 : 409);
const NOT_FOUND = say({ error: "not-found" }, 404);
const UNKNOWN = say({ error: "unauthenticated" }, 401);

const FORBIDDEN: Reason[] = ["not-approved", "wrong-purpose", "not-allowed"];
const WRONG: Reason[] = ["bad-window", "bad-nonce"];
const statusOf = (reason: Reason) => (FORBIDDEN.includes(reason) ? 403 : WRONG.includes(reason) ? 400 : 409);

const sinceIn = ({ query }: Request) => (query.has("since") ? Number(query.get("since")) : undefined);
const signed = ({ params, headers }: Request): SignedRequest => ({ deviceId: params[0], time: Number(headers["x-qg-time"]), signature: headers["x-qg-signature"] ?? "" });
const ifSigned = (answer: object) => say(answer, "reason" in answer ? 401 : 200);

const verifiers =
  (handler: (service: Service, request: Request, me: Verifier) => Promise<Answered>): Handler =>
  async (service, request) => {
    const token = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "")?.[1];
    const me = token ? await service.verifierForToken(token) : undefined;
    return me ? handler(service, request, me) : UNKNOWN;
  };

const admins =
  (handler: Handler): Handler =>
  async (service, request) => {
    const { method, url, body } = request.asked;
    const [time, signature] = [Number(request.headers["x-qg-time"]), request.headers["x-qg-signature"] ?? ""];
    return (await service.isAuthorizer({ method, url, time, signature, body })) ? handler(service, request) : UNKNOWN;
  };

const ROUTES: [Method, string, Handler][] = [
  ["GET", "/api/health", async (s) => say({ ok: true, time: s.now() })],
  [
    "GET",
    "/api/registry",
    async (s) => say({ authorizer: (await s.authorizer()) ?? null, registry: (await s.registry()) ?? null, superseded: (await s.superseded()) ?? null }),
  ],
  [
    "GET",
    "/api/registry/:version",
    async (s, { params }) => {
      const edition = await s.edition(Number(params[0]));
      return edition ? say(edition) : NOT_FOUND;
    },
  ],
  ["POST", "/api/registry", async (s, { body }) => outcome(await s.publish(body as SignedRegistry))],
  ["GET", "/api/log", async (s, request) => say(await s.log(sinceIn(request)))],
  [
    "POST",
    "/api/sites",
    async (s, { body }) => {
      const { publicKey, name } = body as { publicKey: string; name: string };
      await s.siteScreen(publicKey, name);
      return say({ ok: true });
    },
  ],

  [
    "GET",
    "/api/headcounts/:id/entries",
    async (s, { params }) => {
      const entries = await s.headcountEntries(params[0]);
      return entries ? say({ entries }) : NOT_FOUND;
    },
  ],
  [
    "POST",
    "/api/headcounts/:id/marks",
    async (s, { params, body }) => {
      const counted = await s.count(params[0], body as Mark);
      return !counted.ok && counted.reason === "unknown-headcount" ? NOT_FOUND : outcome(counted);
    },
  ],

  [
    "POST",
    "/api/devices",
    async (s, { body }) => {
      const deviceId = await s.registerDevice((body as { publicKey: string }).publicKey);
      return deviceId === undefined ? say({ ok: false, reason: "erased" }, 410) : say({ deviceId }, 201);
    },
  ],
  ["POST", "/api/consents", async (s, { body }) => outcome(await s.setConsent(body as SignedConsent))],
  ["POST", "/api/members", async (s, { body }) => outcome(await s.setMember(body as SignedMember))],
  ["POST", "/api/commitments", async (s, { body }) => outcome(await s.commit(body as SignedCommitment))],
  ["POST", "/api/responses", async (s, { body }) => outcome(await s.respond(body as PhoneResponse))],
  [
    "GET",
    "/api/devices/:id/inbox",
    async (s, request) => {
      const inbox = await s.readInbox(signed(request));
      if (!inbox.ok) return say(inbox, 401);
      const { queries, consents, registryVersion, headcounts, member } = inbox;
      return say({ queries: queries.map(queryToJson), consents, registryVersion, headcounts, member });
    },
  ],
  ["GET", "/api/devices/:id/log", async (s, request) => ifSigned(await s.phoneLog(signed(request), sinceIn(request)))],
  ["GET", "/api/devices/:id/data", async (s, request) => ifSigned(await s.phoneData(signed(request)))],
  ["POST", "/api/devices/:id/erase", async (s, request) => ifSigned(await s.erase(signed(request)))],

  ["GET", "/api/me", verifiers(async (_, __, me) => say(me))],
  ["POST", "/api/me/key", verifiers(async (s, { body }, me) => outcome(await s.submitKey(me.verifierId, (body as { publicKey: string }).publicKey)))],
  ["GET", "/api/me/audit", verifiers(async (s, request, me) => say(await s.auditOf(me.verifierId, sinceIn(request))))],
  ["GET", "/api/devices", verifiers(async (s, _, me) => say(await s.phonesFor(me.verifierId)))],
  [
    "POST",
    "/api/queries",
    verifiers(async (s, { body }, me) => {
      const question = queryFromJson({ ...(body as AskRequest), queryId: "", verifierId: me.verifierId });
      question.queryId = await questionId(question);
      const asked = await s.ask(question);
      return asked.ok ? say(resultToJson((await s.result(question.queryId))!), 201) : say(asked, statusOf(asked.reason));
    }),
  ],
  [
    "GET",
    "/api/queries",
    verifiers(async (s, { headers, query }, me) => {
      const tag = `"${await s.resultsStamp(me.verifierId)}"`;
      if (headers["if-none-match"] === tag) return say(null, 304, tag);
      const { results, next } = await s.results(me.verifierId, Object.fromEntries([...query].map(([name, value]) => [name, Number(value)])));
      return say({ queries: results.map(resultToJson), next: next === null ? null : `${next}` }, 200, tag);
    }),
  ],
  [
    "GET",
    "/api/queries/:id/log",
    verifiers(async (s, { params }, me) =>
      (await s.result(params[0]))?.verifierId === me.verifierId ? say({ logged: (await s.logged(params[0])) ?? null }) : NOT_FOUND,
    ),
  ],
  [
    "POST",
    "/api/headcounts",
    verifiers(async (s, { body }, me) => {
      const h = { ...(body as HeadcountRequest), verifierId: me.verifierId };
      const headcountId = await headcountIdOf(h);
      const asked = await s.askHeadcount({ ...h, headcountId });
      return asked.ok ? say({ ok: true, headcountId }, 201) : say(asked, statusOf(asked.reason));
    }),
  ],
  ["GET", "/api/headcounts", verifiers(async (s, _, me) => say(await s.headcountsBy(me.verifierId)))],
  [
    "GET",
    "/api/headcounts/:id",
    verifiers(async (s, { params }, me) => {
      const result = await s.headcountResult(me.verifierId, params[0]);
      return result ? say(result) : NOT_FOUND;
    }),
  ],

  // Whoever opens the console here first is the admin: it is their own browser. A code can't
  // help anyone, because there is nobody to give one out.
  ["GET", "/api/admin/setup", async (s) => say({ needsCode: (await s.authorizer()) !== undefined })],
  [
    "POST",
    "/api/admin/claim",
    async (s, { body }) => {
      const { publicKey } = body as { publicKey: string };
      const current = await s.authorizer();
      return outcome(current === undefined || current === publicKey ? await s.claimHere(publicKey) : { ok: false, reason: "bad-code" });
    },
  ],
  ["GET", "/api/admin/verifiers", admins(async (s) => say({ verifiers: await s.verifiers() }))],
  ["GET", "/api/admin/sites", admins(async (s) => say({ sites: s.siteScreens() }))],
  [
    "POST",
    "/api/admin/verifiers",
    admins(async (s, { body }) => {
      const { verifierId, name, organisation } = body as { verifierId: string; name: string; organisation: string };
      return say({ token: await s.createVerifier(verifierId, name, organisation) }, 201);
    }),
  ],
  ["POST", "/api/admin/verifiers/:id/token", admins(async (s, { params }) => say({ token: await s.renewToken(params[0]) }))],
  [
    "POST",
    "/api/admin/verifiers/:id/close",
    admins(async (s, { params }) => {
      await s.closeVerifier(params[0]);
      return say({ ok: true });
    }),
  ],
  ["GET", "/api/admin/audit", admins(async (s, { query }) => say({ entries: await s.audit(Number(query.get("after"))) }))],
];

const TABLE = ROUTES.map(([method, pattern, handler]) => ({ method, form: new RegExp(`^${pattern.replace(/:[a-zA-Z]+/g, "([^/]+)")}$`), handler }));

// What comes back has been through JSON, as it would have been on its way from a server: the
// page and the Service never hold the same object.
export async function answer(service: Service, asked: Asked): Promise<Answered> {
  const { pathname, searchParams: query } = new URL(asked.url, "http://here");
  for (const { method, form, handler } of TABLE) {
    const match = method === asked.method ? form.exec(pathname) : null;
    if (!match) continue;
    const body: unknown = asked.body === undefined ? undefined : JSON.parse(JSON.stringify(asked.body));
    try {
      const { status, body: said, tag } = await handler(service, { params: match.slice(1).map(decodeURIComponent), query, headers: asked.headers, body, asked: { ...asked, body } });
      return { status, body: said === null ? null : JSON.parse(JSON.stringify(said)), tag };
    } catch (error) {
      if (error instanceof RangeError) return say({ error: "bad-request", message: error.message }, 400);
      throw error;
    }
  }
  return NOT_FOUND;
}
