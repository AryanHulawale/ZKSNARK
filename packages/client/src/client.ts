// QueryGuard for programs: ask phones whether they were at a place, and get answers that are
// checked here.
//
// A program is a verifier like any other. It has an account with a token, and a key of its
// own, which the admin approves; a phone's owner lets it ask, or doesn't. With the token of a
// dashboard's account it can read that dashboard's answers, but asking takes the key.
//
// Nothing here is a package from elsewhere: scripts/client.ts puts it all in one file, which
// the server hands out as /queryguard-client.mjs. It runs on Node 20 and later. cli.ts makes
// the same file a command.

import { randomFieldElement } from "../../core/src/bytes.ts";
import { fingerprint, type DeviceKeys } from "../../core/src/device.ts";
import { signHeadcount } from "../../core/src/headcount.ts";
import { readHook as read, type AnyHeaders, type ReadHook } from "../../core/src/hooks.ts";
import { idOf, inviteLink, newCode, takenBy } from "../../core/src/invite.ts";
import { bareShape } from "../../core/src/geo.ts";
import { keepingFor } from "../../core/src/keeping.ts";
import { isKeyText, keysFromText, newKeyText } from "../../core/src/keyText.ts";
import { patiently } from "../../core/src/patience.ts";
import { queryToJson, signQuestion, type Side } from "../../core/src/protocol.ts";
import { receiptFor, type Receipt } from "../../core/src/receipt.ts";
import { credentialFor, fullPolicy, verifyRegistry, type RegisteredZone, type SignedRegistry } from "../../core/src/registry.ts";
import type { AccountJson, EditionJson, HeadcountResult, HookJson, HookSetJson, HookView, LoggedAnswerJson, PhonesJson, QueriesJson, RegistryJson, ResultJson } from "../../core/src/wire.ts";
import { adminFrom, date, isAdmin, readAnswer, readHeadcount, type Admin, type Answer, type Headcount, type Zone } from "./answer.ts";
import { problemIn, QueryGuardError } from "./problems.ts";
import { headcountReason, sentence } from "../../../apps/web/src/shared/format.ts";

export { checkReceipt, type Answer, type CheckedReceipt, type Headcount, type Period, type Rating, type Receipt, type State, type Zone } from "./answer.ts";
export { QueryGuardError } from "./problems.ts";
export type { AnyHeaders, HookEvent, ReadHook } from "../../core/src/hooks.ts";

export type Options = {
  server: string; // its address, such as https://location.example.com
  token?: string; // the account's
  key?: string; // from makeKey(); only asking takes it
  admin?: string; // the fingerprint of the admin's key. With it, not even the server can pass off other rules
  every?: number; // seconds between two looks for answers: 2
  tries?: number; // how often a request is tried while the server can't be reached: 4
  fetch?: typeof fetch; // instead of Node's own, for a proxy
};

export type Time = Date | string; // a string as Date reads it, such as "2026-12-29T09:00" or "…+05:30"
export type Circle = { lat: number; lon: number; radiusMetres: number };
export type Question = {
  phone: string;
  zone: string | Circle; // a zone's id. QueryGuard answers about a circle only for a zone around it
  from: Time;
  to: Time;
  purpose?: string; // needed if the admin approved more than one
  side?: Side; // "inside" unless you say "outside"
  parts?: number; // to ask for each of so many equal parts of the time, up to 12
  within?: number; // seconds the phone has to answer, up to 600
};
export type HeadcountQuestion = { zone: string; from: Time; to: Time; purpose?: string; within?: number };

export type Account = { id: string; name: string; organisation: string; key: string | null; approvedUntil: Date | null; purposes: string[] };
export type ZoneInRules = Zone & Circle & { corners?: { lat: number; lon: number }[]; needsCode: boolean };
export type Rules = {
  admin: string; // the fingerprint of the key that signs them
  edition: number;
  organisation: string | null; // who runs the server, by its own word
  contact: string | null;
  zones: ZoneInRules[];
  questionsPerDay: number; // about one phone, for all of an organisation
  phonesRememberHours: number; // how far back phones can answer
  answersKeptDays: number;
};
export type Phone = { id: string; since: Date; used: number; left: number; nextAt: Date | null; invitation: string | null };
export type Webhook = Omit<HookView, "madeAt" | "lastAt" | "failingSince" | "stoppedAt"> & { madeAt: Date; lastAt: Date | null; failingSince: Date | null; stoppedAt: Date | null };

// A new key for a program. Keep it secret, like a password.
export const makeKey = newKeyText;

// What a message to your webhook says, if this server sent it, just now. `body` is the
// request's body as it came, before anything parsed it.
export const readHook = (message: { secret: string; headers: AnyHeaders; body: string }): Promise<ReadHook> => read({ ...message, now: Date.now() / 1000 });

const TIMEOUT_MS = 30_000; // for one request
const FRESH_MS = 60_000; // how long the rules, the account and the server's clock are taken to stay as they are
const AT_ONCE = 16; // requests
const PAGE = 500;
const LOOKS_AFTER = 30; // so many more looks for the end of a question after its time is up
const PHONE_ID = /^[A-Za-z0-9_-]{22}$/;

const sleep = (seconds: number) => new Promise<void>((done) => setTimeout(done, seconds * 1000));

// What was fetched, for a while.
function kept<T>(fetchIt: () => Promise<T>, forMs = FRESH_MS): (again?: boolean) => Promise<T> {
  let [value, at]: [Promise<T> | undefined, number] = [undefined, 0];
  return (again = false) => {
    if (value && !again && performance.now() - at < forMs) return value;
    const next = fetchIt();
    [value, at] = [next, performance.now()];
    next.catch(() => value === next && (value = undefined));
    return next;
  };
}

// No more than so many at a time; the others wait for their turn.
function atMost(free: number) {
  const next: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (free > 0) free -= 1;
    else await new Promise<void>((go) => next.push(go));
    try {
      return await work();
    } finally {
      const go = next.shift();
      if (go) go();
      else free += 1;
    }
  };
}

type Reply<T> = { status: number; body: T; tag: string | null; problem?: QueryGuardError };
type Waiting = { until: number; looks: number; done: (answer: ResultJson) => void; fail: (error: unknown) => void };

export class QueryGuard {
  readonly #server: string;
  readonly #token: string | undefined;
  readonly #keyText: string | undefined;
  readonly #admin: Admin;
  readonly #every: number;
  readonly #tries: number;
  readonly #fetch: typeof fetch;
  readonly #inTurn = atMost(AT_ONCE);
  readonly #editions = new Map<number, Promise<EditionJson>>(); // one never changes
  readonly #waiting = new Map<string, Waiting>(); // by question
  #looking = false;
  #keys: Promise<DeviceKeys> | undefined;

  constructor({ server, token, key, admin, every = 2, tries = 4, fetch: get = fetch }: Options) {
    if (!URL.canParse(server) || !/^https?:$/.test(new URL(server).protocol)) throw new QueryGuardError("bad-options", "`server` must be the server's address, starting with https:// (or http:// on this computer).");
    if (key !== undefined && !isKeyText(key)) throw new QueryGuardError("bad-options", "`key` isn't a QueryGuard key, or not a whole one. makeKey() makes one.");
    this.#server = server.replace(/\/+$/, "");
    this.#token = token?.trim();
    this.#keyText = key;
    this.#admin = adminFrom(admin);
    this.#every = every;
    this.#tries = tries;
    this.#fetch = get;
  }

  // ---------------- the account and the rules ----------------

  async account(): Promise<Account> {
    const [{ verifierId, name, organisation, publicKey }, rules, now] = await Promise.all([this.#account(true), this.#rules(true).catch(noneIf("no-rules")), this.#now()]);
    const credential = rules && publicKey ? credentialFor(rules.registry, verifierId, now) : undefined;
    const approved = credential?.publicKey === publicKey ? credential : undefined;
    return { id: verifierId, name, organisation, key: publicKey && (await fingerprint(publicKey)), approvedUntil: approved ? date(approved.expiresAt) : null, purposes: approved?.purposes ?? [] };
  }

  // Sends in the public half of this program's key, for the admin to approve, and gives back
  // its fingerprint for the two of you to compare. It takes the place of the account's key
  // before, if there was another.
  async submitKey(): Promise<string> {
    const { publicKey } = await this.#key();
    await this.#ok("POST", "/api/me/key", { publicKey });
    await this.#account(true);
    return fingerprint(publicKey);
  }

  async rules(): Promise<Rules> {
    const { authorizer, registry } = await this.#rules(true);
    const { version, zones, policy, about } = registry;
    const keep = keepingFor(policy);
    return {
      admin: await fingerprint(authorizer),
      edition: version,
      organisation: about?.name ?? null,
      contact: about?.contact ?? null,
      zones: zones.map(({ zoneId, name, lat, lon, radiusMetres, corners, siteKey }) => ({ id: zoneId, name, lat, lon, radiusMetres, ...(corners && { corners }), needsCode: siteKey !== undefined })),
      questionsPerDay: fullPolicy(policy).budget,
      phonesRememberHours: keep.phone / 3600,
      answersKeptDays: keep.answers / 86_400,
    };
  }

  // ---------------- the phones ----------------

  // Those that let this account ask, the first one first.
  async phones(): Promise<Phone[]> {
    const { budget, devices } = await this.#ok<PhonesJson>("GET", "/api/devices");
    return devices
      .toSorted((a, b) => a.since - b.since)
      .map(({ deviceId, since, used, nextAt, invite }) => ({ id: deviceId, since: date(since), used, left: Math.max(0, budget - used), nextAt: nextAt === null ? null : date(nextAt), invitation: invite }));
  }

  // An invitation for one person. Give them the link, and keep the code: phonesOf() says which
  // phone opened it. The server never hears whose it is.
  async invitation(): Promise<{ code: string; link: string }> {
    const { verifierId } = await this.#account();
    const code = newCode();
    return { code, link: inviteLink(`${this.#server}/phone`, { verifierId, code }) };
  }

  // The phone of each invitation that was taken up, by its code. If somebody passed a link on,
  // it is the phone that opened it first.
  async phonesOf(codes: readonly string[]): Promise<Map<string, string>> {
    const byId = new Map(await Promise.all(codes.map(async (code) => [await idOf(code), code] as const)));
    const found = new Map<string, string>();
    for (const { id, invitation } of await this.phones()) {
      const code = invitation ? await takenBy(invitation, id, byId) : undefined;
      if (code !== undefined && !found.has(code)) found.set(code, id);
    }
    return new Map(codes.flatMap((code) => (found.has(code) ? [[code, found.get(code)!]] : [])));
  }

  // ---------------- asking ----------------

  // Asks one phone. The answer comes later: wait(), answer(), or a webhook when it is there.
  async ask({ phone, zone, from, to, purpose, side = "inside", parts = 1, within = 600 }: Question): Promise<Answer> {
    const keys = await this.#key();
    if (!PHONE_ID.test(phone)) throw new QueryGuardError("unknown-device", "`phone` must be a phone's id: 22 letters, digits, - and _. phones() lists them.");
    const window = windowOf(from, to);
    return this.#onTime(async () => {
      const { verifierId, registry, now, why } = await this.#toAsk(purpose);
      const area = typeof zone === "string" ? zoneIn(registry, zone) : zone;
      const query = await signQuestion(keys, { verifierId, deviceId: phone, zone: bareShape(area), side, parts, purpose: why, ...window, nonce: randomFieldElement(), issuedAt: now, expiresAt: now + within });
      const { queryId: id, verifierId: _, ...body } = queryToJson(query);
      const { status, body: result, problem } = await this.#send<ResultJson>("POST", "/api/queries", { body });
      if (status === 201) return this.#read(result, id);
      if (problem?.reason === "repeated") return this.answer(id); // it got there the first time, and only the reply was lost
      throw problem!;
    });
  }

  // How a question stands now.
  async answer(id: string): Promise<Answer> {
    return this.#read(await this.#ok<ResultJson>("GET", `/api/queries/${encodeURIComponent(id)}`), id);
  }

  // The answer once there is one: at the latest a moment after `until`. Any number of them can
  // be waited for at once.
  async wait(id: string): Promise<Answer> {
    const answer = await this.answer(id);
    if (answer.state !== "waiting") return answer;
    const result = await new Promise<ResultJson>((done, fail) => {
      this.#waiting.set(id, { until: answer.until.getTime() / 1000, looks: 0, done, fail });
      if (!this.#looking) void this.#look();
    });
    return this.#read(result, id);
  }

  // Earlier answers, newest first: all the server still has, or those about a time.
  async *answers({ from, to }: { from?: Time; to?: Time } = {}): AsyncGenerator<Answer, void, undefined> {
    const about = `${from === undefined ? "" : `&from=${seconds(from, "from")}`}${to === undefined ? "" : `&to=${seconds(to, "to")}`}`;
    for await (const result of this.#results(about)) yield await this.#read(result, result.queryId);
  }

  // One answer as a file: with everything it takes to check it, for anybody, later and without
  // the server. JSON.stringify() it. checkReceipt() reads it.
  async receipt(id: string): Promise<Receipt> {
    const path = `/api/queries/${encodeURIComponent(id)}`;
    const [result, { logged }] = await Promise.all([this.#ok<ResultJson>("GET", path), this.#ok<LoggedAnswerJson>("GET", `${path}/log`)]);
    const edition = result.edition === null ? undefined : await this.#edition(result.edition);
    if (!result.proofs || !edition) throw new QueryGuardError("no-proof", "There's only a receipt for an answer with a proof.");
    return receiptFor(result, edition, await this.#now(), logged ?? undefined);
  }

  // ---------------- headcounts ----------------

  // Asks how many phones were in a zone, and none of them which it is. It stays open for
  // `within` seconds, 60 to 3600; the number is there after that.
  async askHeadcount({ zone, from, to, purpose, within = 120 }: HeadcountQuestion): Promise<Headcount> {
    const keys = await this.#key();
    const window = windowOf(from, to);
    return this.#onTime(async () => {
      const { verifierId, registry, now, why } = await this.#toAsk(purpose);
      const { headcountId: id, verifierId: _, ...body } = await signHeadcount(keys, { verifierId, zone: bareShape(zoneIn(registry, zone)), purpose: why, ...window, issuedAt: now, closesAt: now + within });
      const { problem } = await this.#send("POST", "/api/headcounts", { body });
      if (problem && problem.reason !== "repeated") throw new QueryGuardError(problem.reason, sentence(headcountReason(problem.reason)), problem.status);
      return this.headcount(id);
    });
  }

  async headcount(id: string): Promise<Headcount> {
    const h = await this.#ok<HeadcountResult>("GET", `/api/headcounts/${encodeURIComponent(id)}`);
    const { verifierId } = await this.#account();
    return readHeadcount(h, { id, verifierId, admin: this.#admin, edition: await this.#edition(h.edition) });
  }

  async waitHeadcount(id: string): Promise<Headcount> {
    for (;;) {
      const h = await this.headcount(id);
      if (h.state !== "open") return h;
      await sleep(Math.max(this.#every, h.until.getTime() / 1000 - (await this.#now())));
    }
  }

  // ---------------- webhooks ----------------

  async webhook(): Promise<Webhook | null> {
    const { hook } = await this.#ok<HookJson>("GET", "/api/hook");
    return hook && webhookFrom(hook);
  }

  // From now on the server sends a message to this address when a question has ended. Its
  // secret is only told here: readHook() takes it to check that a message is the server's.
  async setWebhook(url: string): Promise<{ webhook: Webhook; secret: string }> {
    const set = await this.#ok<HookSetJson & { ok: true }>("PUT", "/api/hook", { url });
    return { webhook: webhookFrom(set.hook), secret: set.secret };
  }

  async removeWebhook(): Promise<void> {
    await this.#ok("DELETE", "/api/hook");
  }

  // Sends a message that says nothing, and gives back what came of it: "200", or what went wrong.
  async testWebhook(): Promise<string> {
    return (await this.#ok<{ result: string }>("POST", "/api/hook/test")).result;
  }

  // ---------------- what it takes ----------------

  readonly #account = kept(() => this.#ok<AccountJson>("GET", "/api/me"));

  // The rules in force, if the right admin signed them.
  readonly #rules = kept(async (): Promise<EditionJson> => {
    const { authorizer, registry } = await this.#ok<RegistryJson>("GET", "/api/registry");
    if (!authorizer || !registry) throw problemIn(409, { reason: "no-rules" }, null);
    if (!(await isAdmin(this.#admin, authorizer))) throw new QueryGuardError("other-admin", `The rules are signed with the key ${await fingerprint(authorizer)}, not with that of the admin this program was told of.`);
    if (!(await verifyRegistry(authorizer, registry))) throw new QueryGuardError("bad-rules", "The admin's signature on the rules doesn't match.");
    return { authorizer, registry };
  });

  // The rules an answer was judged by, in force or not, or undefined if the server doesn't
  // have them. Whether the right admin signed them is for whoever reads the answer to check.
  async #edition(version: number): Promise<EditionJson | undefined> {
    let edition = this.#editions.get(version);
    if (!edition) {
      this.#editions.set(version, (edition = this.#ok<EditionJson>("GET", `/api/registry/${version}`)));
      edition.catch(() => this.#editions.delete(version)); // ask again next time
    }
    try {
      const found = await edition;
      return found.registry.version === version ? found : undefined;
    } catch (error) {
      if (error instanceof QueryGuardError && error.reason === "not-found") return undefined;
      throw error;
    }
  }

  #key(): Promise<DeviceKeys> {
    if (!this.#keyText) return Promise.reject(new QueryGuardError("no-key", "Asking takes a key that the admin has approved for this account: pass it as `key`. makeKey() makes one, and submitKey() sends it in."));
    return (this.#keys ??= keysFromText(this.#keyText));
  }

  // The server's time, which questions are signed with: this computer's clock may be off.
  readonly #ahead = kept(async () => (await this.#ok<{ time: number }>("GET", "/api/health")).time * 1000 - Date.now()); // ms
  readonly #now = async () => {
    const ahead = await this.#ahead(); // before looking at the clock here, since this may take a while
    return Math.floor((Date.now() + ahead) / 1000);
  };

  // Asks, and once more if one of the two clocks was put right in between.
  async #onTime<T>(ask: () => Promise<T>): Promise<T> {
    try {
      return await ask();
    } catch (error) {
      if (!(error instanceof QueryGuardError) || error.reason !== "stale-question") throw error;
      await this.#ahead(true);
      return ask();
    }
  }

  // What the rules say about asking, read again if they don't let this account ask: they may
  // have just been changed.
  async #toAsk(purpose: string | undefined) {
    const [{ verifierId }, now] = await Promise.all([this.#account(), this.#now()]);
    let { registry } = await this.#rules();
    if (!credentialFor(registry, verifierId, now)) ({ registry } = await this.#rules(true));
    const credential = credentialFor(registry, verifierId, now);
    if (!credential) throw problemIn(403, { reason: "not-approved" }, null);
    const { purposes } = credential;
    const why = purpose ?? (purposes.length === 1 ? purposes[0] : undefined);
    if (why === undefined || !purposes.includes(why)) throw new QueryGuardError("wrong-purpose", `\`purpose\` must be one that the admin approved: ${purposes.map((p) => `"${p}"`).join(" or ")}.`);
    return { verifierId, registry, now, why };
  }

  async #read(result: ResultJson, id: string): Promise<Answer> {
    const { verifierId } = await this.#account();
    const judged = result.state === "proved" || result.state === "denied";
    const edition = judged && result.edition !== null ? await this.#edition(result.edition) : undefined;
    const rules = judged ? undefined : await this.#rules().catch(noneIf("no-rules", "other-admin", "bad-rules")); // only for the zone's name
    return readAnswer(result, { id, verifierId, admin: this.#admin, zones: rules?.registry.zones ?? [], edition });
  }

  async *#results(about = ""): AsyncGenerator<ResultJson, void, undefined> {
    for (let before = ""; ; ) {
      const page = await this.#ok<QueriesJson>("GET", `/api/queries?limit=${PAGE}${about}${before}`);
      yield* page.queries;
      if (page.next === null) return;
      before = `&before=${page.next}`;
    }
  }

  // One look for all the answers that are waited for, every few seconds. If nothing has
  // changed, the server says no more than that.
  async #look(): Promise<void> {
    this.#looking = true;
    let tag: string | null = null;
    while (this.#waiting.size > 0) {
      await sleep(this.#every);
      let problem: unknown;
      try {
        const look: Reply<unknown> = await this.#send("GET", "/api/queries?limit=1", { tag });
        if (look.problem) throw look.problem;
        if (look.status !== 304) await this.#collect();
        tag = look.tag;
      } catch (error) {
        problem = error;
      }
      const now = await this.#now().catch(() => Date.now() / 1000);
      for (const [id, one] of this.#waiting) {
        if (now <= one.until || ++one.looks < LOOKS_AFTER) continue;
        this.#waiting.delete(id);
        one.fail(problem ?? new QueryGuardError("not-found", "The server doesn't have this question any more."));
      }
    }
    this.#looking = false;
  }

  async #collect(): Promise<void> {
    const sought = new Set(this.#waiting.keys());
    for await (const result of this.#results()) {
      const one = this.#waiting.get(result.queryId);
      if (one && result.state !== "waiting") {
        this.#waiting.delete(result.queryId);
        one.done(result);
      }
      sought.delete(result.queryId);
      if (sought.size === 0) return;
    }
  }

  // ---------------- requests ----------------

  // Anything can be sent twice: the server takes the same question only once.
  async #send<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, { body, tag }: { body?: unknown; tag?: string | null } = {}): Promise<Reply<T>> {
    const headers = {
      "user-agent": "queryguard-client",
      ...(this.#token && { authorization: `Bearer ${this.#token}` }),
      ...(body !== undefined && { "content-type": "application/json" }),
      ...(tag && { "if-none-match": tag }),
    };
    const once = () => this.#fetch(`${this.#server}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
    for (let i = 1; ; i++) {
      const response = await this.#inTurn(() => patiently(once)).catch(() => undefined);
      // No answer, or a proxy answering for a server that's down.
      if (!response || (response.status >= 502 && response.status <= 504)) {
        if (i >= this.#tries) throw new QueryGuardError("unreachable", `The QueryGuard server at ${this.#server} can't be reached.`, response?.status);
        await sleep(0.3 * 3 ** (i - 1));
        continue;
      }
      const { status } = response;
      if (status === 304) return { status, body: null as T, tag: tag ?? null };
      const json = response.headers.get("content-type")?.includes("json") ? ((await response.json()) as T) : null;
      if (response.ok && json === null) throw new QueryGuardError("not-queryguard", `What answers at ${this.#server} isn't a QueryGuard server.`, status);
      const problem = response.ok ? undefined : problemIn(status, json as { reason?: unknown } | null, response.headers.get("x-request-id"));
      return { status, body: json as T, tag: response.headers.get("etag"), problem };
    }
  }

  async #ok<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
    const reply = await this.#send<T>(method, path, { body });
    if (reply.problem) throw reply.problem;
    return reply.body;
  }
}

// Nothing, for these reasons; anything else is still a problem.
const noneIf = (...reasons: string[]) => (error: unknown): undefined => {
  if (!(error instanceof QueryGuardError) || !reasons.includes(error.reason)) throw error;
};

function zoneIn({ zones }: SignedRegistry, id: string): RegisteredZone {
  const zone = zones.find((z) => z.zoneId === id);
  if (!zone) throw new QueryGuardError("unknown-zone", `There is no zone "${id}" in the rules. rules() lists them.`);
  return zone;
}

function seconds(time: Time, name: string): number {
  const ms = time instanceof Date ? time.getTime() : typeof time === "string" ? Date.parse(time) : NaN;
  if (Number.isNaN(ms)) throw new QueryGuardError("bad-window", `\`${name}\` must be a Date, or text such as "2026-12-29T09:00".`);
  return Math.floor(ms / 1000);
}

function windowOf(from: Time, to: Time): { tStart: number; tEnd: number } {
  const window = { tStart: seconds(from, "from"), tEnd: seconds(to, "to") };
  if (window.tStart > window.tEnd) throw new QueryGuardError("bad-window", "`from` is later than `to`.");
  return window;
}

const orNull = (time: number | null) => (time === null ? null : date(time));
const webhookFrom = ({ madeAt, lastAt, failingSince, stoppedAt, ...rest }: HookView): Webhook => ({ ...rest, madeAt: date(madeAt), lastAt: orNull(lastAt), failingSince: orNull(failingSince), stoppedAt: orNull(stoppedAt) });
