// What /api/openapi.json says: the whole API, for other systems and for the tools that read
// such files (OpenAPI 3.1).
//
// What an address takes comes from the checks that the server itself runs on it (app.ts).
// What it is for and what it answers is written here, and test/openapi.test.ts holds both
// against the real server.

import type { HookEvent } from "../../../packages/core/src/hooks.ts";
import { REFUSALS, SIDES } from "../../../packages/core/src/protocol.ts";
import type { Reason } from "../../../packages/core/src/server.ts";
import type { HookProblem } from "../../../packages/core/src/wire.ts";
import { FINDINGS, headcountReason, LEVEL, reasonText } from "../../web/src/shared/format.ts";

export type Schema = Record<string, unknown>;
export type Content = Record<string, { schema: Schema; example?: unknown }>;
export type Parameter = { name: string; in: "path" | "query" | "header"; required: boolean; description: string; schema: Schema };
export type Operation = {
  operationId: string;
  summary: string;
  description?: string;
  tags: string[];
  security: Record<string, string[]>[];
  parameters?: Parameter[];
  requestBody?: { required: true; content: Content };
  responses: Record<string, { description: string; content?: Content }>;
};
export type Method = "get" | "post" | "put" | "delete";
export type OpenApi = {
  openapi: "3.1.0";
  info: { title: string; version: string; description: string };
  servers: { url: string }[];
  tags: { name: string; description: string }[];
  paths: Record<string, Partial<Record<Method, Operation>>>;
  webhooks?: Record<string, { post: { summary: string; requestBody: { content: Content }; responses: Record<string, { description: string }> } }>;
  components: { schemas: Record<string, Schema>; securitySchemes: Record<string, Schema> };
};

// Why a request can be turned down, by a rule and not for its form.
export type Why = Reason | HookProblem;

// A route as Fastify knows it.
export type Route = { method: string; url: string; schema?: { body?: unknown; params?: unknown; querystring?: unknown } };

// ---------------- writing schemas ----------------

const said = (description?: string) => (description ? { description } : {});
const text = (description?: string): Schema => ({ type: "string", ...said(description) });
const whole = (description?: string): Schema => ({ type: "integer", ...said(description) });
const flag = (description?: string): Schema => ({ type: "boolean", ...said(description) });
const time = (description: string): Schema => whole(`${description} In Unix seconds.`);
const oneOf = (values: readonly string[], description?: string): Schema => ({ type: "string", enum: [...values], ...said(description) });
const list = (items: Schema, description?: string): Schema => ({ type: "array", items, ...said(description) });
const ref = (name: string, description?: string): Schema => ({ $ref: `#/components/schemas/${name}`, ...said(description) });
const orNull = ({ description, ...schema }: Schema): Schema => ({ anyOf: [schema, { type: "null" }], ...said(description as string | undefined) });
const object = (properties: Record<string, Schema>, { may = [], says }: { may?: string[]; says?: string } = {}): Schema => ({
  type: "object",
  properties,
  required: Object.keys(properties).filter((name) => !may.includes(name)),
  ...said(says),
});
const DONE = object({ ok: { const: true } });
const LEVELS = Object.keys(LEVEL);

// A schema with a description for some of its fields: "zones.name" is the name of each zone.
function explained(schema: Schema, fields: Record<string, string>): Schema {
  const copy = structuredClone(schema);
  for (const [path, description] of Object.entries(fields)) {
    let at = copy;
    for (const name of path.split(".")) {
      const inside = (at.items ?? at) as Schema;
      const next = (inside.properties as Record<string, Schema> | undefined)?.[name];
      if (!next) throw new Error(`There's no field ${path} to describe.`);
      at = next;
    }
    at.description = description;
  }
  return copy;
}

// ---------------- what comes back ----------------

const LOG_ENTRY = {
  seq: whole("Its number: 1, 2, 3 and so on."),
  time: time("When it was written."),
  type: oneOf(["authorizer", "registry", "consent", "batches", "question", "refusal", "answer", "headcount", "counted", "erasure"]),
  details: text("What happened, as one line of JSON."),
  prevHash: text("The hash of the entry before it."),
  hash: text("Its own, over everything above."),
  phone: object({ deviceId: text(), salt: text() }, { says: "Which phone the hash in `details` stands for." }),
};
const LOG = {
  key: text("The key the server signs its log with. The rules name it too."),
  head: ref("LogHead"),
  growth: orNull(list(text(), "Hashes which show that the log only grew since the head of size `since`.")),
};
const HEADCOUNT = {
  headcountId: text("Its id: the first 31 bytes of the SHA-256 of what was signed, as base64url."),
  verifierId: text("The account that asked."),
  zone: ref("Area"),
  purpose: text(),
  tStart: time("The start of the time asked about."),
  tEnd: time("Its last second."),
  issuedAt: time("When it was signed."),
  closesAt: time("When the phones' time to be counted ends."),
  signature: text("The verifier's."),
  state: oneOf(["open", "closed"]),
  phones: whole("How many phones could be counted."),
  entriesRoot: text("The root of the server's list of them, which the marks are proofs about."),
  edition: whole("The edition of the rules it was asked under."),
  count: orNull(whole("At least so many phones were there. Null while it is open, and if there were too few to say.")),
};

const SCHEMAS: Record<string, Schema> = {
  Refusal: object(
    {
      ok: { const: false },
      reason: text("A word for the program, such as `not-approved`."),
      problem: text("More about it, for a person."),
      root: text("The batch it is about."),
    },
    { may: ["problem", "root"], says: "A rule said no." },
  ),
  Malformed: object({ error: text(), message: text("What is wrong.") }, { says: "The request doesn't have the right form." }),
  Area: object(
    {
      lat: { type: "number", description: "Of its middle, in degrees." },
      lon: { type: "number", description: "Of its middle, in degrees." },
      radiusMetres: { type: "number", description: "Of the circle, or of the one around the corners." },
      corners: list(object({ lat: { type: "number" }, lon: { type: "number" } }), "Of a shape, in order. A circle has none."),
    },
    { may: ["corners"] },
  ),
  Account: object({
    verifierId: text("The account's id."),
    name: text(),
    organisation: text("Whose it is. All accounts of an organisation share its limits."),
    createdAt: time("When the admin made it."),
    publicKey: orNull(text("The key that was sent in last. Whether it is approved, the rules say.")),
    keyAt: orNull(time("When that was.")),
    closedAt: orNull(time("Since when it is closed.")),
  }),
  Phones: object({
    budget: whole("How many questions your organisation may ask one phone in 24 hours."),
    devices: list(
      object({
        deviceId: text("The phone's id. It says nothing about its owner."),
        since: time("Since when it lets you ask."),
        used: whole("How many of those questions were asked in the last 24 hours."),
        nextAt: orNull(time("When the next one is free again, if none is left.")),
        invite: orNull(text("The invitation it took up, as `<hash of the code>.<hash of the code and the phone>`.")),
      }),
    ),
    registryVersion: orNull(whole("The edition of the rules in force.")),
  }),
  Question: object({
    queryId: text("Its id: the first 16 bytes of the SHA-256 of what was signed, as base64url."),
    verifierId: text("The account that asked."),
    deviceId: text("The phone's id."),
    zone: ref("Area", "The area that was asked about."),
    side: oneOf(SIDES),
    parts: whole("How many equal parts of the time need a proof each."),
    purpose: text(),
    tStart: time("The start of the time asked about."),
    tEnd: time("Its last second."),
    nonce: text("Its random number, in decimal digits."),
    issuedAt: time("When it was signed."),
    expiresAt: time("When the phone's time to answer ends."),
    signature: text("The verifier's."),
    state: oneOf(
      ["waiting", "proved", "denied", "refused", "no-proof"],
      "`proved`: a proof came and holds. `denied`: a proof came and holds, but the readings behind it aren't good enough. `refused`: QueryGuard on the phone didn't let the question through. `no-proof`: none came, and nobody can tell why.",
    ),
    answeredAt: orNull(time("When the answer came.")),
    answeredZone: orNull(ref("Area", "The registered zone the proofs are about. It can be wider than the area asked about.")),
    refusal: orNull(oneOf(REFUSALS, "Why QueryGuard refused, if it says.")),
    proofs: orNull(list(object({ root: text("The batch it is about."), proof: ref("Proof") }), "One for each part, in order.")),
    assurance: orNull(ref("Rating")),
    edition: orNull(whole("The edition of the rules it was judged by.")),
    evidence: orNull(ref("Evidence")),
    logged: orNull(object({ seq: whole(), hash: text() }, { says: "The question's entry in the audit log." })),
  }),
  Rating: object(
    {
      score: whole("0 to 100."),
      level: oneOf(LEVELS),
      findings: list(oneOf(Object.keys(FINDINGS)), "What took points off."),
      late: list(text(), "The batches that came late."),
      gate: oneOf(["proceed", "step-up", "deny"], "What the rating calls for: `step-up` is a fresh reading."),
      taintedBy: orNull(ref("BatchRef", "A batch with a low rating close by, which denies the answer.")),
      stepUp: orNull(ref("BatchRef", "The fresh batch that was asked for.")),
      site: orNull(oneOf(["seen", "missing"], "Whether a code from the site's screen came with it. Null if the zone needs none.")),
    },
    { may: ["late"], says: "How far the readings behind the proofs can be trusted, going by what the phone signed about them." },
  ),
  BatchRef: object({ root: text(), level: oneOf(LEVELS), tFrom: time("Its first reading."), tTo: time("Its last.") }),
  Evidence: object(
    {
      publicKey: text("The phone's key. Its id is derived from it."),
      commitments: list(ref("Seal"), "The seals of the batches that the proofs are about."),
      stepUp: orNull(ref("Seal")),
      taintedBy: orNull(ref("Seal")),
      site: orNull(object({ code: object({ root: text(), slot: whole(), code: text(), salt: text() }), commitment: ref("Seal") })),
    },
    { says: "What ties the proofs to the phone, for you to check." },
  ),
  LogHead: object(
    { size: whole("How many entries it covers."), root: text("The root of the hash tree over them."), time: time("When it was signed."), signature: text("The server's.") },
    { says: "How far the audit log has come, signed about once a minute." },
  ),
  LogEntry: object({ ...LOG_ENTRY, path: orNull(list(text(), "The hashes that lead from it to the head. Null until a head covers it.")) }, { may: ["phone"] }),
  Log: object(LOG),
  OwnLog: object({ ...LOG, entries: list(ref("LogEntry"), "The ones about you, newest first.") }),
  Mark: object({ nullifier: text("One for each phone, and another in every headcount."), proof: ref("Proof") }),
  Headcount: object(HEADCOUNT),
  HeadcountResult: object({ ...HEADCOUNT, marks: orNull(list(ref("Mark"), "One for each phone that was counted. Null if the count is.")) }),
  Hook: object({
    url: text(),
    madeAt: time("When it was set."),
    lastAt: orNull(time("When a message was last sent.")),
    lastResult: orNull(text("What came of it: the status of the answer, such as `200`, or what went wrong.")),
    failingSince: orNull(time("Since when nothing has got through.")),
    stoppedAt: orNull(time("Since when nothing is sent any more. Set it again, or send a test message that gets through, to go on.")),
    waiting: whole("How many messages are waiting."),
  }),
  Permission: object({ verifierId: text(), granted: flag(), time: time("When the phone signed it."), invite: text() }, { may: ["invite"] }),
  LogLine: object(LOG_ENTRY, { may: ["phone"] }),
};

// What the server gives out as it took it in. The schemas are those of the requests.
const EDITION = {
  version: "1 for the first, and one more each time.",
  issuedAt: "When it was signed. In Unix seconds.",
  policy: "The limits.",
  "policy.gridStep": "Millionths of a degree between the grid lines that zones sit on.",
  "policy.minRadiusMetres": "No zone is smaller.",
  "policy.budget": "Questions one organisation may ask one phone in 24 hours.",
  "policy.narrowestMetres": "One organisation's answers together never place a phone in less area than a circle of this radius.",
  "policy.pooledMetres": "The same for the answers of all organisations together. 0 sets no such limit.",
  "policy.refusals": "`explained`: a refusal says why. `uniform`: it looks like no proof.",
  "policy.keepDays": "How long the server keeps answers: 365 if it isn't there.",
  "policy.phoneDays": "How far back phones can answer: 1 if it isn't there.",
  "policy.acceptLate": "Whether readings count that were sent late, after a time without a connection.",
  about: "Who runs this server, and how to reach them.",
  zones: "The areas that phones answer about.",
  "zones.zoneId": "The zone's id.",
  "zones.siteKey": "The key of the site's screen. With one, a proof needs a code from that screen.",
  verifiers: "Who may ask.",
  "verifiers.verifierId": "The account's id.",
  "verifiers.purposes": "What it may ask for.",
  "verifiers.publicKey": "The key that signs its questions.",
  "verifiers.expiresAt": "Until when. In Unix seconds.",
  logKey: "The key the server signs its audit log with.",
  signature: "The admin's, over all of it.",
};
const SEAL = {
  deviceId: "The phone's id.",
  root: "The root of the hash tree over the readings.",
  tFrom: "The first reading. In Unix seconds.",
  tTo: "The last one.",
  integrity: "What the phone noticed about the readings.",
  witness: "A hash that a code from a site's screen can be behind.",
  signature: "The phone's.",
};

// ---------------- the addresses ----------------

// "here": only for the server's own pages, so nobody else is told about it.
type Who = "anyone" | "token" | "phone" | "admin" | "metrics" | "here";
type About = {
  id: string; // what a program would call it
  who: Who;
  says: string;
  more?: string;
  fields?: Record<string, string>; // of what it takes
  gives?: Schema;
  type?: string; // unless it's JSON
  status?: 201;
  refuses?: readonly Why[];
  forHeadcounts?: boolean; // some of the reasons mean something else there
  unknown?: string; // why there might be nothing at the address
  also?: Record<string, { description: string }>;
};

const TAGS = {
  Asking: "For a verifier's own programs. Every request carries the account's token.",
  Webhook: "To be told when a question has ended, instead of asking again and again.",
  "For everybody": "The rules the admin signed, how far the audit log has come, and what proofs are checked with.",
  Operations: "For whoever keeps the server running.",
  Phones: "What the phone's page sends. A phone signs what it says with a key of its own, and has no account.",
  Admin: "What the admin's pages send, signed with the admin's key.",
} as const;

const AREA = `The area is written in whole numbers, as \`<latitude>,<longitude>;<radius>\`, and for a shape with \`;<latitude>,<longitude>\` more for each corner:

- a latitude in degrees, times 1000000, rounded, plus 90000000
- a longitude in degrees, times 1000000, rounded, plus 180000000
- the radius in metres, times 1000000, rounded`;

const SIGNING = `Sign it with ECDSA on the curve P-256 and SHA-256. The signature is r and s, 32 bytes each, as base64url without padding. Many libraries make a DER signature unless told otherwise.

What is signed is this text in UTF-8: its lines joined by a line feed, with none at the end.`;

const ASKING = `The question is signed with the account's own key, so that a phone can tell it comes from you and not from the server. The client (\`/queryguard-client.mjs\`) does all of this.

${SIGNING}

\`\`\`
queryguard/question/v2
<the account's id>
<deviceId>
<the area>
<side>
<parts>
<purpose, as JSON: in quotes, with letters such as é left as they are>
<tStart>
<tEnd>
<nonce>
<issuedAt>
<expiresAt>
\`\`\`

${AREA}

Take the zone from the rules as it is there, and \`issuedAt\` from the server's clock (\`time\` in \`/api/health\`): a question signed more than a minute ago isn't taken.

The answer comes later. Ask for it at \`/api/queries/{queryId}\`, or have a webhook tell you.`;

const COUNTING = `Only about a zone in the rules, and a time that is over. It is signed like a question, with this text:

\`\`\`
queryguard/headcount/v1
<the account's id>
<the area>
<purpose, as JSON>
<tStart>
<tEnd>
<issuedAt>
<closesAt>
\`\`\`

The count is there once \`closesAt\` has passed.`;

const ZONE = "The area. As the rules have it, if it is one of the zones.";
const START = "The start of the time you ask about. In Unix seconds.";
const END = "Its last second.";
const PURPOSE = "One of those the admin approved your account for.";
const SIGNED_AT = "When you signed it, by the server's clock.";

const API: Record<string, About & { tag: keyof typeof TAGS }> = {
  // ---- asking ----
  "GET /api/me": { tag: "Asking", id: "getAccount", who: "token", says: "The account behind the token", gives: ref("Account") },
  "POST /api/me/key": {
    tag: "Asking",
    id: "submitKey",
    who: "token",
    says: "Send in the key that signs your questions",
    more: "Nothing can be asked with it before the admin has approved it. They compare its fingerprint: the first 10 bytes of the SHA-256 of the key's 65 bytes, in hex.",
    fields: { publicKey: "The public key on the curve P-256, uncompressed: 65 bytes that begin with 4, as base64url without padding." },
    gives: DONE,
  },
  "GET /api/devices": {
    tag: "Asking",
    id: "listPhones",
    who: "token",
    says: "The phones that let you ask, and how many questions are left for each",
    more: "To know which phone is whose, give each person an invitation of their own: a random code of 16 bytes, as base64url. A phone that takes it up names it here with two hashes. The first is over the lines `queryguard/invite/v1`, `code` and the code: the first 12 bytes of the SHA-256, as base64url. The second is over the lines `queryguard/invite/v1`, `phone`, the code and the phone's id: the first 16 bytes. The server knows neither the code nor whose it is.",
    gives: ref("Phones"),
  },
  "POST /api/queries": {
    tag: "Asking",
    id: "askPhone",
    who: "token",
    says: "Ask one phone",
    more: ASKING,
    fields: {
      deviceId: "The phone's id.",
      zone: ZONE,
      side: "Whether to prove that it was in the area, or that it was elsewhere.",
      parts: "Into how many equal parts the time is cut, each at least a minute long. Each needs a proof. 1 for the time as a whole.",
      purpose: PURPOSE,
      tStart: START,
      tEnd: END,
      nonce: "A random whole number below 2^248, in decimal digits.",
      issuedAt: SIGNED_AT,
      expiresAt: "When the phone's time to answer ends: at most 600 seconds later.",
      signature: "Yours, over the text above.",
    },
    status: 201,
    gives: ref("Question"),
    refuses: ["bad-window", "bad-nonce", "not-approved", "wrong-purpose", "not-allowed", "no-rules", "bad-signature", "stale-question", "repeated", "over-budget"],
  },
  "GET /api/queries": {
    tag: "Asking",
    id: "listQuestions",
    who: "token",
    says: "Your questions with their answers, newest first",
    more: "The answer has an `ETag`. Send it back as `If-None-Match`, and as long as nothing has changed the answer is 304, without a body.",
    gives: object({ queries: list(ref("Question")), next: orNull(text("There are more: ask again with this as `before`.")) }),
    also: { "304": { description: "Nothing has changed since that `ETag`." } },
  },
  "GET /api/queries/:queryId": {
    tag: "Asking",
    id: "getQuestion",
    who: "token",
    says: "One question with its answer",
    more: "The `state` is the server's word. The proofs and what ties them to the phone are there for you to check, which `queryguard-client.mjs` does.",
    gives: ref("Question"),
    unknown: "You didn't ask that, or its time to be kept is over.",
  },
  "GET /api/queries/:queryId/log": {
    tag: "Asking",
    id: "getQuestionLog",
    who: "token",
    says: "What the audit log says about one question",
    gives: object({
      logged: orNull(
        object(
          {
            head: ref("LogHead"),
            question: ref("LogEntry"),
            answer: ref("LogEntry"),
            batches: list(ref("LogEntry"), "The entries that put the batches behind the answer on record."),
            places: list(object({ root: text(), entry: whole("The entry it is in."), index: whole(), path: list(text()) }), "Where in those each batch is."),
          },
          { says: "Null until a signed head covers how it ended: about a minute." },
        ),
      ),
    }),
    unknown: "You didn't ask that, or its time to be kept is over.",
  },
  "POST /api/headcounts": {
    tag: "Asking",
    id: "askHeadcount",
    who: "token",
    says: "Ask how many phones were in a zone, and none of them which it is",
    more: COUNTING,
    fields: {
      zone: "The area, exactly as the rules have it.",
      purpose: PURPOSE,
      tStart: START,
      tEnd: `${END} The time is between 5 minutes and 24 hours long.`,
      issuedAt: SIGNED_AT,
      closesAt: "When the phones' time to be counted ends: 60 to 3600 seconds later.",
      signature: "Yours, over the text above.",
    },
    status: 201,
    gives: object({ ok: { const: true }, headcountId: text() }),
    refuses: ["bad-window", "not-approved", "wrong-purpose", "no-rules", "bad-signature", "stale-question", "repeated", "unknown-zone", "needs-code", "over-budget", "too-few-phones", "too-many-batches"],
    forHeadcounts: true,
  },
  "GET /api/headcounts": {
    tag: "Asking",
    id: "listHeadcounts",
    who: "token",
    says: "Your headcounts, newest first",
    gives: object({
      headcounts: list(ref("Headcount")),
      used: whole("How many your organisation asked for in the last 24 hours."),
      budget: whole("How many it may."),
      nextAt: orNull(time("When the next one is free again, if none is left.")),
    }),
  },
  "GET /api/headcounts/:headcountId": {
    tag: "Asking",
    id: "getHeadcount",
    who: "token",
    says: "One headcount, with a mark for each phone to check it by",
    gives: ref("HeadcountResult"),
    unknown: "You didn't ask for that one.",
  },
  "GET /api/me/audit": { tag: "Asking", id: "getOwnLog", who: "token", says: "What the audit log says about your account", gives: ref("OwnLog") },

  // ---- webhook ----
  "GET /api/hook": { tag: "Webhook", id: "getWebhook", who: "token", says: "Your webhook, and how it goes", gives: object({ hook: orNull(ref("Hook")) }) },
  "PUT /api/hook": {
    tag: "Webhook",
    id: "setWebhook",
    who: "token",
    says: "Set the address that gets a message when a question has ended",
    more: "There is one for each account. Setting it again makes a new secret, and the old one is no good any more.",
    fields: { url: "An address that begins with https://. Not one inside the server's own network, unless whoever runs the server allows it." },
    gives: object({ ok: { const: true }, hook: ref("Hook"), secret: text("What the messages are signed with. It is told only here.") }),
    refuses: ["bad-address", "not-https", "private-address"],
  },
  "DELETE /api/hook": { tag: "Webhook", id: "removeWebhook", who: "token", says: "Send no more messages", gives: DONE },
  "POST /api/hook/test": {
    tag: "Webhook",
    id: "testWebhook",
    who: "token",
    says: "Send a test message now",
    gives: object({ result: text("The status of the answer, such as `200`, or what went wrong.") }),
    unknown: "No webhook is set.",
  },

  // ---- for everybody ----
  "GET /api/registry": {
    tag: "For everybody",
    id: "getRules",
    who: "anyone",
    says: "The rules in force, with the zones and the limits, and who signs them",
    gives: object({
      authorizer: orNull(text("The public key of the admin. Compare its fingerprint with the one they told you.")),
      registry: orNull(ref("Edition")),
      superseded: orNull(ref("Edition", "The last edition of an admin who has been replaced since.")),
    }),
  },
  "GET /api/registry/:version": {
    tag: "For everybody",
    id: "getEdition",
    who: "anyone",
    says: "One edition of the rules, in force or not",
    gives: object({ authorizer: text("The key that signed it."), registry: ref("Edition") }),
    unknown: "There is no such edition.",
  },
  "GET /api/log": { tag: "For everybody", id: "getLog", who: "anyone", says: "How far the audit log has come, signed", gives: ref("Log") },
  "GET /circuit/:file": {
    tag: "For everybody",
    id: "getCircuitFile",
    who: "anyone",
    says: "What proofs are made and checked with",
    more: "`geofence_vkey.json` and `headcount_vkey.json` are the Groth16 verifying keys, on the curve BN254. The `.wasm` and `.zkey` files are for making proofs.",
    gives: { type: "string", format: "binary" },
    type: "application/octet-stream",
    unknown: "There is no such file.",
  },
  "GET /api/openapi.json": { tag: "For everybody", id: "getDescription", who: "anyone", says: "This description", gives: { type: "object", required: ["openapi", "paths"] } },
  "GET /api/map": {
    tag: "For everybody",
    id: "getMap",
    who: "anyone",
    says: "Where the pages get the pictures under their maps",
    gives: object({ url: orNull(text()), credit: text() }),
  },

  // ---- operations ----
  "GET /api/health": { tag: "Operations", id: "getHealth", who: "anyone", says: "Whether the server answers, and its clock", gives: object({ ok: { const: true }, time: time("Now.") }) },
  "GET /api/ready": {
    tag: "Operations",
    id: "getReady",
    who: "anyone",
    says: "Whether it can do its work, which takes its database",
    gives: DONE,
    also: { "503": { description: "It can't. Its log says why." } },
  },
  "GET /api/metrics": {
    tag: "Operations",
    id: "getMetrics",
    who: "metrics",
    says: "Figures about the server, for Prometheus and what reads its format",
    gives: { type: "string" },
    type: "text/plain",
  },

  // ---- phones ----
  "POST /api/devices": {
    tag: "Phones",
    id: "registerPhone",
    who: "anyone",
    says: "Make a phone known by its public key",
    status: 201,
    gives: object({ deviceId: text("Derived from the key.") }),
    also: { "410": { description: "This phone was erased, and can't come back with the same key." } },
  },
  "POST /api/consents": {
    tag: "Phones",
    id: "setPermission",
    who: "anyone",
    says: "Let a verifier ask, or no longer",
    gives: DONE,
    refuses: ["unknown-device", "unknown-verifier", "bad-signature", "stale-consent", "bad-invite"],
  },
  "POST /api/members": {
    tag: "Phones",
    id: "setMember",
    who: "anyone",
    says: "Be counted in headcounts, or no longer",
    gives: DONE,
    refuses: ["unknown-device", "bad-number", "bad-signature", "stale-consent"],
  },
  "POST /api/commitments": {
    tag: "Phones",
    id: "sealBatch",
    who: "anyone",
    says: "Put the seal of a batch of readings on record, which says nothing about where they are from",
    gives: object({ ok: { const: true }, seq: whole("Its place among this phone's batches and questions."), late: { const: true } }, { may: ["late"] }),
    refuses: ["unknown-device", "bad-number", "bad-integrity", "bad-signature", "bad-span", "span-too-long", "from-the-future", "committed-too-late", "overlaps-earlier-batch", "duplicate-root"],
  },
  "GET /api/devices/:deviceId/inbox": {
    tag: "Phones",
    id: "readInbox",
    who: "phone",
    says: "The questions waiting for a phone",
    gives: object({
      queries: list({ type: "object" }),
      consents: list(ref("Permission")),
      registryVersion: orNull(whole()),
      headcounts: list({ type: "object" }),
      member: orNull(text()),
    }),
  },
  "POST /api/responses": {
    tag: "Phones",
    id: "answerQuestion",
    who: "anyone",
    says: "Answer a question: with proofs, with a no, or with why QueryGuard refused",
    gives: object({ ok: { const: true }, state: oneOf(["proved", "denied", "refused", "no-proof"]) }),
    refuses: ["unknown-query", "not-pending", "expired", "bad-signature", "unknown-zone", "wrong-zone", "unknown-commitment", "committed-after-query", "window-not-covered", "invalid-proof"],
  },
  "GET /api/headcounts/:headcountId/entries": {
    tag: "Phones",
    id: "getEntries",
    who: "anyone",
    says: "The list a phone proves it is on, without saying where",
    gives: object({ entries: list(text()) }),
    unknown: "There is no such headcount.",
  },
  "POST /api/headcounts/:headcountId/marks": {
    tag: "Phones",
    id: "beCounted",
    who: "anyone",
    says: "Be counted, without saying who",
    gives: DONE,
    refuses: ["expired", "invalid-proof"],
    forHeadcounts: true,
    unknown: "There is no such headcount.",
  },
  "GET /api/devices/:deviceId/log": { tag: "Phones", id: "getPhoneLog", who: "phone", says: "What the audit log says about a phone", gives: ref("OwnLog") },
  "GET /api/devices/:deviceId/data": {
    tag: "Phones",
    id: "getPhoneData",
    who: "phone",
    says: "Everything the server has about a phone",
    gives: object({
      deviceId: text(),
      publicKey: text(),
      takenAt: time("Now."),
      permissions: list(ref("Permission")),
      member: orNull(text()),
      batches: list({ type: "object" }),
      questions: list({ type: "object" }),
      log: list(ref("LogLine")),
    }),
  },
  "POST /api/devices/:deviceId/erase": {
    tag: "Phones",
    id: "erasePhone",
    who: "phone",
    says: "Erase a phone from the server",
    gives: object({
      ok: { const: true },
      permissions: whole("How many were erased."),
      batches: whole("How many were erased."),
      answers: whole("How many are kept, since a verifier relied on them."),
      until: orNull(time("Until when they are.")),
    }),
  },
  "POST /api/sites": { tag: "Phones", id: "registerSiteScreen", who: "anyone", says: "Make a site's screen known, for the admin to link it to a zone", gives: DONE },

  // ---- admin ----
  "POST /api/registry": {
    tag: "Admin",
    id: "publishRules",
    who: "anyone",
    says: "Publish the next edition of the rules, signed by the admin",
    gives: DONE,
    refuses: ["no-authorizer", "bad-registry", "bad-signature", "not-next-version"],
  },
  "GET /api/admin/setup": { tag: "Admin", id: "getSetup", who: "anyone", says: "Whether it takes a setup code to become the admin from here", gives: object({ needsCode: flag() }) },
  "POST /api/admin/claim": { tag: "Admin", id: "becomeAdmin", who: "anyone", says: "Become the admin, with a setup code", gives: DONE, refuses: ["bad-code"] },
  "GET /api/admin/verifiers": { tag: "Admin", id: "listAccounts", who: "admin", says: "Every verifier's account", gives: object({ verifiers: list(ref("Account")) }) },
  "POST /api/admin/verifiers": { tag: "Admin", id: "createAccount", who: "admin", says: "Make an account for a verifier", status: 201, gives: object({ token: text("Told only here.") }) },
  "POST /api/admin/verifiers/:verifierId/token": {
    tag: "Admin",
    id: "renewToken",
    who: "admin",
    says: "Make a new token for an account, and end the old one",
    gives: object({ token: text("Told only here.") }),
  },
  "POST /api/admin/verifiers/:verifierId/close": { tag: "Admin", id: "closeAccount", who: "admin", says: "Close an account", gives: DONE },
  "GET /api/admin/sites": { tag: "Admin", id: "listSiteScreens", who: "admin", says: "The site screens that made themselves known", gives: object({ sites: list({ type: "object" }) }) },
  "GET /api/admin/audit": { tag: "Admin", id: "readAuditLog", who: "admin", says: "The audit log, up to 1,000 entries at a time", gives: object({ entries: list(ref("LogLine")) }) },
  "GET /api/door": { tag: "Admin", id: "getDoor", who: "here", says: "" },
  "POST /api/door": { tag: "Admin", id: "setDoor", who: "here", says: "" },
};

// What the parts of an address and what comes after the ? mean.
const PARTS: Record<string, string> = {
  deviceId: "The phone's id.",
  queryId: "The question's id.",
  headcountId: "The headcount's id.",
  verifierId: "The account's id.",
  version: "The edition's number.",
  file: "The file's name.",
  limit: "At most so many, up to 500.",
  before: "Only those before this one: `next` of the answer before.",
  from: "Only those about a time that ends after this. In Unix seconds.",
  to: "Only those about a time that starts before this. In Unix seconds.",
  since: "The size of the head you saw last, to be shown that the log only grew.",
  after: "Only entries with a higher number.",
};

const signedWith = (whose: string, what: string) => ({
  type: "apiKey",
  in: "header",
  name: "x-qg-signature",
  description: `${whose} signature over ${what}, with that time in \`x-qg-time\`. It is good for a minute.`,
});
const SECURITY: Record<Exclude<Who, "anyone" | "here">, Schema> = {
  token: { type: "http", scheme: "bearer", description: "The account's token. The admin gets it when making the account, and can make a new one." },
  phone: signedWith("The phone's", "the lines `queryguard/own/v1`, what it asks for (`log`, `data` or `erase`), its id and the time; for its inbox, `queryguard/inbox/v1`, its id and the time"),
  admin: signedWith("The admin's", "the lines `queryguard/admin/v1`, the method and address, the time and the body"),
  metrics: { type: "http", scheme: "bearer", description: "The token set as `QG_METRICS_TOKEN`." },
};
const UNSIGNED: Record<keyof typeof SECURITY, string> = {
  token: "No token, one that isn't right, or that of a closed account.",
  phone: "Not signed by this phone within the last minute.",
  admin: "Not signed by the admin within the last minute.",
  metrics: "Not the token for the figures.",
};

const EVENTS: Record<string, { says: string; example: HookEvent; data: Schema }> = {
  "question.ended": {
    says: "A question has ended",
    example: { type: "question.ended", timestamp: "2026-12-29T09:15:00Z", data: { queryId: "55Raq2zHAZC4crIp4CWr9g", state: "proved" } },
    data: object({ queryId: text("Fetch the answer with it, and check that."), state: oneOf(["proved", "denied", "refused", "no-proof"]) }),
  },
  "headcount.closed": {
    says: "A headcount has closed",
    example: { type: "headcount.closed", timestamp: "2026-12-29T09:20:00Z", data: { headcountId: "Jb0mD5dV7hXxjZp3m9Kq2sYw8LrTnCfGvEuAiOzPl4", count: 12 } },
    data: object({ headcountId: text(), count: orNull(whole("Null if there were too few to say.")) }),
  },
  test: { says: "A test message that you asked for", example: { type: "test", timestamp: "2026-12-29T09:00:00Z", data: {} }, data: { type: "object" } },
};

// ---------------- putting it together ----------------

const json = (schema: Schema, example?: unknown): Content => ({ "application/json": { schema, ...(example === undefined ? {} : { example }) } });
const fieldsOf = (schema: unknown) => (schema as { properties?: Record<string, Schema>; required?: string[] } | undefined) ?? {};

// The reasons a rule can say no for, and which status each comes with.
function refusals({ refuses = [], forHeadcounts }: About, statusOf: (reason: Why) => number) {
  const responses: Operation["responses"] = {};
  for (const status of new Set(refuses.map(statusOf))) {
    const lines = refuses.filter((r) => statusOf(r) === status).map((r) => `- \`${r}\`: ${(forHeadcounts ? headcountReason : reasonText)(r)}`);
    responses[status] = { description: `A rule says no. \`reason\` says which:\n\n${lines.join("\n")}`, content: json(ref("Refusal")) };
  }
  return responses;
}

function operation(route: Route, about: About & { tag: string }, body: Schema | undefined, statusOf: (reason: Why) => number): Operation {
  const { params, querystring } = route.schema ?? {};
  const query = fieldsOf(querystring);
  const named = [...route.url.matchAll(/:(\w+)/g)].map(([, name]) => name);
  const parameters: Parameter[] = [
    ...named.map((name) => ({ name, in: "path" as const, required: true, description: PARTS[name], schema: fieldsOf(params).properties?.[name] ?? { type: "string" } })),
    ...Object.entries(query.properties ?? {}).map(([name, schema]) => ({ name, in: "query" as const, required: query.required?.includes(name) ?? false, description: PARTS[name], schema })),
  ];
  const says = refusals(about, statusOf);
  const responses: Operation["responses"] = {
    [about.status ?? 200]: { description: "It worked.", ...(about.gives && { content: about.type ? { [about.type]: { schema: about.gives } } : json(about.gives) }) },
    ...(body || params || querystring ? { "400": { description: "The request doesn't have the right form.", content: json(ref("Malformed")) } } : {}),
    ...(about.who === "anyone" || about.who === "here" ? {} : { "401": { description: UNSIGNED[about.who] } }),
    ...(about.unknown && { "404": { description: about.unknown } }),
    ...says,
    ...about.also,
    "429": { description: "Too many requests. `Retry-After` says how many seconds to wait." },
  };
  // Some reasons come with the status of a malformed request.
  if (body && says["400"]) responses["400"] = { description: `The request doesn't have the right form, or:\n\n${says["400"].description.split("\n\n")[1]}`, content: json({ anyOf: [ref("Malformed"), ref("Refusal")] }) };
  return {
    operationId: about.id,
    summary: about.says,
    ...(about.more && { description: about.more }),
    tags: [about.tag],
    security: about.who === "anyone" || about.who === "here" ? [] : [{ [about.who]: [] }],
    ...(parameters.length > 0 && { parameters }),
    ...(body && { requestBody: { required: true as const, content: json(about.fields ? explained(body, about.fields) : body) } }),
    responses,
  };
}

// The description of a server that has these routes. `statusOf` is what a rejection is
// answered with. A route that isn't described here is left out, and the test finds it.
export function describe(routes: readonly Route[], statusOf: (reason: Why) => number): OpenApi {
  const bodies = new Map(routes.map((r) => [`${r.method} ${r.url}`, r.schema?.body as Schema | undefined]));
  const paths: OpenApi["paths"] = {};
  const used = new Set<string>();
  for (const [name, about] of Object.entries(API)) {
    const route = routes.find((r) => `${r.method} ${r.url}` === name);
    if (!route || about.who === "here") continue;
    const body = { "POST /api/registry": ref("Edition"), "POST /api/commitments": ref("Seal") }[name] ?? bodies.get(name);
    (paths[route.url.replace(/:(\w+)/g, "{$1}")] ??= {})[route.method.toLowerCase() as Method] = operation(route, about, body, statusOf);
    used.add(about.tag);
  }
  const response = bodies.get("POST /api/responses") as { properties: { proofs: { items: { properties: { proof: Schema } } } } };
  return {
    openapi: "3.1.0",
    info: {
      title: "QueryGuard",
      version: "1.0.0",
      description:
        "Ask phones whether they were at a place, at a time. They answer with a zero-knowledge proof, and never with where they were.\n\nTimes are in Unix seconds. Keys, signatures and ids are base64url without padding. For a program there is a client that needs nothing but Node.js: `/queryguard-client.mjs`. It signs the questions, and checks every answer.",
    },
    servers: [{ url: "/" }],
    tags: Object.entries(TAGS).flatMap(([name, description]) => (used.has(name) ? [{ name, description }] : [])),
    paths,
    ...(bodies.has("PUT /api/hook") && {
      webhooks: Object.fromEntries(
        Object.entries(EVENTS).map(([type, { says, example, data }]) => {
          const schema = object({ type: { const: type }, timestamp: text("When it happened, such as `2026-12-29T09:15:00Z`."), data });
          return [type, { post: { summary: says, requestBody: { content: json(schema, example) }, responses: { "2XX": { description: "You have it. Anything else, and it comes again later." } } } }];
        }),
      ),
    }),
    components: {
      schemas: {
        ...SCHEMAS,
        Proof: { ...response.properties.proofs.items.properties.proof, description: "A Groth16 proof, as snarkjs writes it." },
        Edition: explained(bodies.get("POST /api/registry")!, EDITION),
        Seal: explained(bodies.get("POST /api/commitments")!, SEAL),
      },
      securitySchemes: Object.fromEntries(Object.entries(SECURITY).filter(([who]) => Object.values(paths).some((at) => Object.values(at).some((o) => o.security.some((s) => who in s))))),
    },
  };
}
