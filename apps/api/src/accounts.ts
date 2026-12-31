// The accounts of the public website: organisations, and the people who sign in to them. An
// organisation has a space, which is a QueryGuard server of its own (spaces.ts). What a
// browser sends instead of a password, and why its keys are safe here, is in account.ts.
//
// Everything is in the same storage as the spaces: a record for each user and one for each
// organisation, changed only on top of what was read, so that two copies of the server can't
// undo each other's work.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { MAX_VAULT, NAME, PROOF, type Me, type Role, type SignedIn, type UserJson } from "../../../packages/core/src/account.ts";
import { SLUG } from "../../../packages/core/src/registry.ts";
import type { Keep } from "./keep.ts";
import type { Limit, Limiter } from "./limits.ts";

type Session = { hash: string; until: number };
type User = { name: string; role: Role; verifierId: string | null; space: string; organisation: string; authHash: string; vault: string; createdAt: number; sessions: Session[]; wrong: { count: number; since: number } };
type Organisation = { name: string; createdAt: number; users: UserJson[] };

export type Reply = { status: number; body: object; cookie?: string };
export type Call = { method: string; path: string; cookies: string | undefined; address: string; secure: boolean; json: boolean; body: unknown };

export const SESSION_COOKIE = "qg_session";
const SESSION_SECONDS = 30 * 86400;
const MOST_SESSIONS = 20; // of one user
const MOST_USERS = 100; // of one organisation
const WRONG_ALLOWED = 10; // passwords, before an account is shut
const SHUT_SECONDS = 15 * 60;
const TRIES = 8;

// For each address. A whole class may be behind one.
const SIGN_IN: Limit = { burst: 60, perMinute: 20 };
const SIGN_UP: Limit = { burst: 30, perMinute: 2 };

const hashOf = (text: string) => createHash("sha256").update(text).digest("base64url");
const same = (a: string, b: string) => timingSafeEqual(Buffer.from(hashOf(a)), Buffer.from(hashOf(b)));
const say = (status: number, body: object, cookie?: string): Reply => ({ status, body, cookie });
const no = (status: number, error: string, message: string): Reply => say(status, { error, message });

const BAD = no(400, "bad-request", "That request isn't complete.");
const SIGNED_OUT = no(401, "signed-out", "Sign in first.");
const NOT_ADMIN = no(403, "not-admin", "Only an admin can do that.");
const WRONG = no(401, "wrong-password", "That username and password don't go together.");
const TAKEN = no(409, "name-taken", "Somebody has that username already. Take another one.");
const GONE = no(404, "no-user", "There's no such user any more.");

const isName = (v: unknown): v is string => typeof v === "string" && NAME.test(v);
const isAuth = (v: unknown): v is string => typeof v === "string" && PROOF.test(v);
const isVault = (v: unknown): v is string => typeof v === "string" && v.length <= MAX_VAULT && /^[\w-]+\.[\w-]+$/.test(v);
const isTitle = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= 80;

const cookieIn = (cookies: string | undefined, name: string) =>
  (cookies ?? "").split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);

const userKey = (name: string) => `user:${name}`;
const organisationKey = (space: string) => `organisation:${space}`;

export class Accounts {
  readonly #keep: Keep;
  readonly #now: () => number;
  readonly #limiter: Limiter;

  constructor({ keep, now, limiter }: { keep: Keep; now: () => number; limiter: Limiter }) {
    this.#keep = keep;
    this.#now = now;
    this.#limiter = limiter;
  }

  async exists(space: string): Promise<boolean> {
    return (await this.#read<Organisation>(organisationKey(space))) !== undefined;
  }

  // Who a request is from, if the browser is signed in.
  async whoIs(cookies: string | undefined): Promise<Me | undefined> {
    const user = await this.#signedIn(cookies);
    return user && meOf(user);
  }

  async answer(call: Call): Promise<Reply> {
    // A form on another website can't send JSON, nor this site's cookie.
    if (call.method !== "GET" && !call.json) return BAD;
    const what = `${call.method} ${call.path.replace(/^\/api\/account\/?/, "")}`;
    const body = (typeof call.body === "object" && call.body !== null ? call.body : {}) as Record<string, unknown>;
    if (what === "POST sign-up") return this.#signUp(call, body);
    if (what === "POST sign-in") return this.#signIn(call, body);
    if (what === "POST sign-out") return this.#signOut(call);
    const user = await this.#signedIn(call.cookies);
    if (what === "GET me") return say(200, { me: user ? meOf(user) : null });
    if (!user) return SIGNED_OUT;
    if (what === "POST password") return this.#changePassword(call, user, body);
    if (what === "POST vault") return this.#ownVault(call, user, body);
    if (user.role !== "admin") return NOT_ADMIN;
    if (what === "GET users") return say(200, { users: (await this.#read<Organisation>(organisationKey(user.space)))?.value.users ?? [] });
    if (what === "POST users") return this.#addUser(user, body);
    if (what === "POST users/free") return isName(body.name) ? say(200, { free: !(await this.#read(userKey(body.name))) }) : BAD;
    if (what === "POST users/reset") return this.#reset(user, body);
    if (what === "POST users/remove") return this.#remove(user, body);
    if (what === "POST organisation/delete") return this.#deleteOrganisation(call, user, body);
    return no(404, "not-found", "There's nothing at that address.");
  }

  // ---------------- coming in and going out ----------------

  async #signUp(call: Call, { name, organisation, auth, vault }: Record<string, unknown>): Promise<Reply> {
    if (!isName(name) || !isTitle(organisation) || !isAuth(auth) || !isVault(vault)) return BAD;
    const wait = this.#limiter.take(`${call.address} sign-up`, SIGN_UP);
    if (wait > 0) return tooMany(wait);
    const space = randomBytes(16).toString("base64url");
    const { cookie, session } = this.#session(name, call.secure);
    const user = this.#newUser({ name, role: "admin", verifierId: null, space, organisation: organisation.trim(), auth, vault });
    user.sessions = [session];
    if (!(await this.#write(userKey(name), 0, user))) return TAKEN;
    await this.#write(organisationKey(space), 0, { name: user.organisation, createdAt: user.createdAt, users: [listed(user)] } satisfies Organisation);
    return say(201, { me: meOf(user), vault } satisfies SignedIn, cookie);
  }

  async #signIn(call: Call, { name, auth }: Record<string, unknown>): Promise<Reply> {
    if (!isName(name) || !isAuth(auth)) return BAD;
    const wait = this.#limiter.take(`${call.address} sign-in`, SIGN_IN);
    if (wait > 0) return tooMany(wait);
    const { cookie, session } = this.#session(name, call.secure);
    let reply = WRONG;
    await this.#change<User>(userKey(name), (user) => {
      reply = this.#tried(user, auth) ?? say(200, { me: meOf(user), vault: user.vault } satisfies SignedIn, cookie);
      if (reply.status === 200) user.sessions = [...this.#live(user), session].slice(-MOST_SESSIONS);
      return user;
    });
    return reply;
  }

  // What is wrong with this password, if anything. Too many wrong ones shut the account for
  // a while, also for the right one: otherwise whoever guesses would know when they had it.
  #tried(user: User, auth: string): Reply | undefined {
    const now = this.#now();
    if (user.wrong.since <= now - SHUT_SECONDS) user.wrong = { count: 0, since: now };
    if (user.wrong.count >= WRONG_ALLOWED) return no(429, "shut", "Too many wrong passwords. Wait 15 minutes, and try again.");
    if (!same(user.authHash, hashOf(auth))) {
      user.wrong = { count: user.wrong.count + 1, since: now };
      return WRONG;
    }
    user.wrong = { count: 0, since: now };
    return undefined;
  }

  async #signOut({ cookies, secure }: Call): Promise<Reply> {
    const [name, secret] = sessionIn(cookies);
    if (name) await this.#change<User>(userKey(name), (user) => ({ ...user, sessions: this.#live(user).filter((s) => s.hash !== hashOf(secret)) }));
    return say(200, { ok: true }, cookieFor("", 0, secure));
  }

  async #changePassword(call: Call, { name }: User, { auth, newAuth, vault }: Record<string, unknown>): Promise<Reply> {
    if (!isAuth(auth) || !isAuth(newAuth) || !isVault(vault)) return BAD;
    const { cookie, session } = this.#session(name, call.secure);
    let reply = GONE;
    await this.#change<User>(userKey(name), (user) => {
      reply = this.#tried(user, auth) ?? say(200, { ok: true }, cookie);
      // Every other browser is signed out.
      return reply.status === 200 ? { ...user, authHash: hashOf(newAuth), vault, sessions: [session] } : user;
    });
    return reply;
  }

  // The user's own sealed keys, for somebody who types their password again.
  async #ownVault(call: Call, { name }: User, { auth }: Record<string, unknown>): Promise<Reply> {
    if (!isAuth(auth)) return BAD;
    const wait = this.#limiter.take(`${call.address} sign-in`, SIGN_IN);
    if (wait > 0) return tooMany(wait);
    let reply = GONE;
    await this.#change<User>(userKey(name), (user) => {
      reply = this.#tried(user, auth) ?? say(200, { vault: user.vault });
      return user;
    });
    return reply;
  }

  // ---------------- the people of an organisation ----------------

  async #addUser(admin: User, { name, role, verifierId, auth, vault }: Record<string, unknown>): Promise<Reply> {
    const known = role === "admin" ? verifierId === null : role === "verifier" && typeof verifierId === "string" && SLUG.test(verifierId);
    if (!isName(name) || !known || !isAuth(auth) || !isVault(vault)) return BAD;
    const user = this.#newUser({ name, role: role as Role, verifierId: verifierId as string | null, space: admin.space, organisation: admin.organisation, auth, vault });
    if (!(await this.#write(userKey(name), 0, user))) return TAKEN;
    let full = false;
    const added = await this.#change<Organisation>(organisationKey(admin.space), (o) => {
      full = o.users.length >= MOST_USERS;
      return full ? o : { ...o, users: [...o.users.filter((u) => u.name !== name), listed(user)] };
    });
    if (added && !full) return say(201, { user: listed(user) });
    await this.#keep.drop(userKey(name));
    return no(409, "full", `An organisation can have ${MOST_USERS} users.`);
  }

  // A new password from an admin, for somebody who forgot theirs.
  async #reset(admin: User, { name, auth, vault }: Record<string, unknown>): Promise<Reply> {
    if (!isName(name) || !isAuth(auth) || !isVault(vault)) return BAD;
    if (name === admin.name) return no(409, "yourself", "Change your own password instead.");
    let done = false;
    await this.#change<User>(userKey(name), (user) => {
      done = user.space === admin.space;
      return done ? { ...user, authHash: hashOf(auth), vault, sessions: [], wrong: { count: 0, since: 0 } } : user;
    });
    return done ? say(200, { ok: true }) : GONE;
  }

  async #remove(admin: User, { name }: Record<string, unknown>): Promise<Reply> {
    if (!isName(name)) return BAD;
    if (name === admin.name) return no(409, "yourself", "You can't remove yourself. Another admin can, or you can delete the organisation.");
    const user = (await this.#read<User>(userKey(name)))?.value;
    // First the user, so that nothing works for them any more, whatever happens next.
    if (user?.space === admin.space) await this.#keep.drop(userKey(name));
    await this.#change<Organisation>(organisationKey(admin.space), (o) => ({ ...o, users: o.users.filter((u) => u.name !== name) }));
    return say(200, { ok: true });
  }

  async #deleteOrganisation(call: Call, admin: User, { auth }: Record<string, unknown>): Promise<Reply> {
    if (!isAuth(auth)) return BAD;
    let reply = GONE;
    await this.#change<User>(userKey(admin.name), (user) => {
      reply = this.#tried(user, auth) ?? say(200, { ok: true }, cookieFor("", 0, call.secure));
      return user;
    });
    if (reply.status !== 200) return reply;
    const users = (await this.#read<Organisation>(organisationKey(admin.space)))?.value.users ?? [];
    for (const name of new Set([...users.map((u) => u.name).filter((n) => n !== admin.name)])) {
      if ((await this.#read<User>(userKey(name)))?.value.space === admin.space) await this.#keep.drop(userKey(name));
    }
    await this.#keep.drop(organisationKey(admin.space));
    await this.#keep.drop(admin.space);
    await this.#keep.drop(userKey(admin.name)); // last, so that this can be done again if it stopped half-way
    return reply;
  }

  // ---------------- records ----------------

  #newUser({ auth, ...given }: Pick<User, "name" | "role" | "verifierId" | "space" | "organisation" | "vault"> & { auth: string }): User {
    return { ...given, authHash: hashOf(auth), createdAt: this.#now(), sessions: [], wrong: { count: 0, since: 0 } };
  }

  #session(name: string, secure: boolean): { cookie: string; session: Session } {
    const secret = randomBytes(32).toString("base64url");
    return { cookie: cookieFor(`${Buffer.from(name).toString("base64url")}.${secret}`, SESSION_SECONDS, secure), session: { hash: hashOf(secret), until: this.#now() + SESSION_SECONDS } };
  }

  #live = (user: User) => user.sessions.filter((s) => s.until > this.#now());

  async #signedIn(cookies: string | undefined): Promise<User | undefined> {
    const [name, secret] = sessionIn(cookies);
    const user = name ? (await this.#read<User>(userKey(name)))?.value : undefined;
    return user && this.#live(user).some((s) => same(s.hash, hashOf(secret))) ? user : undefined;
  }

  async #read<T>(key: string): Promise<{ version: number; value: T } | undefined> {
    const kept = await this.#keep.load(key);
    return kept && { version: kept.version, value: JSON.parse(Buffer.from(kept.data).toString()) as T };
  }

  #write = (key: string, after: number, value: object) => this.#keep.save(key, after, Buffer.from(JSON.stringify(value)));

  // Read it, change it, and write it if nobody else has meanwhile; if somebody has, again.
  // False if there is no such record.
  async #change<T extends object>(key: string, make: (value: T) => T): Promise<boolean> {
    for (let i = 0; i < TRIES; i++) {
      const now = await this.#read<T>(key);
      if (!now) return false;
      const before = JSON.stringify(now.value);
      const next = make(now.value);
      if (JSON.stringify(next) === before || (await this.#write(key, now.version, next))) return true;
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 40 * (i + 1)));
    }
    throw new Error("too many at work on one account");
  }
}

const meOf = ({ name, role, organisation, space, verifierId }: User): Me => ({ name, role, organisation, space, verifierId });
const listed = ({ name, role, verifierId, createdAt }: User): UserJson => ({ name, role, verifierId, createdAt });
const tooMany = (seconds: number) => no(429, "too-many-requests", `Too many tries from this network. Try again in ${seconds} s.`);

function sessionIn(cookies: string | undefined): [name: string | undefined, secret: string] {
  const [name, secret] = (cookieIn(cookies, SESSION_COOKIE) ?? "").split(".");
  const plain = Buffer.from(name ?? "", "base64url").toString();
  return secret && NAME.test(plain) ? [plain, secret] : [undefined, ""];
}

const cookieFor = (value: string, seconds: number, secure: boolean) => `${SESSION_COOKIE}=${value}; Path=/api; Max-Age=${seconds}; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
