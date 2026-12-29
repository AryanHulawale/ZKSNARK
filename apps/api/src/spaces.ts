// The server for a public website, where strangers come and go and no copy of the server
// lasts long (vercel.ts).
//
// Every visitor gets a space: a QueryGuard server of their own, with its own admin, phones
// and log. Without that the first visitor would be everybody's admin. A cookie the page
// makes names the space, and whoever knows the name is in it. That is how a real phone joins
// the computer's: by a link with the name in it.
//
// A space is an SQLite file in the temporary folder. With somewhere to keep it (keep.ts),
// each change is stored before the visitor hears that it was made, and every request begins
// by asking for what other copies of the server have stored since.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync, gzipSync } from "node:zlib";
import type { FastifyInstance } from "fastify";
import { Server } from "../../../packages/core/src/server.ts";
import { SqliteStore } from "../../../packages/core/src/store.ts";
import { SPACE, SPACE_COOKIE } from "../../../packages/core/src/wire.ts";
import { buildApp } from "./app.ts";
import type { Keep } from "./keep.ts";
import { Limiter, type Limit } from "./limits.ts";

export type Request = { method: string; url: string; headers: Record<string, string | string[] | undefined>; body?: Buffer };
export type Answer = { status: number; headers: Record<string, number | string | string[] | undefined>; body: Buffer };

type Open = { file: string; db: DatabaseSync; app: FastifyInstance; version: number; changes: number };
type Space = { open?: Open; queue: Promise<unknown> };

const TRIES = 12; // when other copies keep getting in first

// For each address, in each copy of the server. The demo alone has ten phones asking.
const REQUESTS: Limit = { burst: 1500, perMinute: 1500 };
const NEW_SPACES: Limit = { burst: 40, perMinute: 10 };

export const spaceIn = (cookies: string | undefined): string | undefined =>
  (cookies ?? "").split(/;\s*/).flatMap((c) => (c.startsWith(`${SPACE_COOKIE}=`) ? [c.slice(SPACE_COOKIE.length + 1)] : [])).find((s) => SPACE.test(s));

const say = (status: number, body: object, headers: Record<string, string> = {}): Answer => ({
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  body: Buffer.from(JSON.stringify(body)),
});

const now = () => Math.floor(Date.now() / 1000);

export class Spaces {
  readonly #folder: string;
  readonly #keep: Keep | undefined;
  readonly #most: number;
  readonly #spaces = new Map<string, Space>(); // the one used last at the end
  readonly #limiter = new Limiter({ most: 20_000 });

  constructor({ folder, keep, most = 40 }: { folder: string; keep?: Keep; most?: number }) {
    this.#folder = folder;
    this.#keep = keep;
    this.#most = most;
    mkdirSync(folder, { recursive: true });
  }

  get size() {
    return this.#spaces.size;
  }

  async answer(request: Request): Promise<Answer> {
    if (request.url.split("?")[0] === "/api/health") return say(200, { ok: true, time: now(), kept: this.#keep !== undefined });
    const name = spaceIn(request.headers.cookie as string | undefined);
    if (!name) return say(400, { error: "bad-request", message: "This browser has no space here. Reload the page, with cookies allowed." });
    // The network the website runs on says where a request came from; a visitor can't.
    const address = String(request.headers["x-real-ip"] ?? "unknown");
    const seconds = this.#limiter.take(address, REQUESTS) || (this.#spaces.has(name) ? 0 : this.#limiter.take(`${address} new`, NEW_SPACES));
    if (seconds > 0) return say(429, { error: "too-many-requests", message: `Too many requests. Try again in ${seconds} s.` }, { "retry-after": `${seconds}` });
    const space = this.#spaces.get(name) ?? { queue: Promise.resolve() };
    this.#spaces.delete(name);
    this.#spaces.set(name, space);
    // One at a time in each space, so that what is stored is always the work of whole requests.
    const answered = space.queue.then(() => this.#answer(name, space, request)).catch((error: unknown) => {
      console.error(error);
      this.#shut(space); // it may hold a change that was never stored
      return say(503, { error: "unavailable" });
    });
    space.queue = answered;
    await answered;
    this.#makeRoom();
    return answered;
  }

  async #answer(name: string, space: Space, request: Request): Promise<Answer> {
    for (let i = 0; i < TRIES; i++) {
      const open = await this.#open(name, space);
      const { statusCode, headers, rawPayload } = await open.app.inject({
        method: request.method as "GET",
        url: request.url,
        headers: request.headers as Record<string, string>,
        payload: request.body?.length ? request.body : undefined,
      });
      if (await this.#store(name, open)) return { status: statusCode, headers, body: rawPayload };
      this.#shut(space); // another copy was first: do it again on top of that
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 30 * i));
    }
    throw new Error("too many copies of the server at work on one space");
  }

  async #open(name: string, space: Space): Promise<Open> {
    const latest = this.#keep ? await this.#keep.version(name) : 0;
    if (space.open && (!this.#keep || space.open.version === latest)) return space.open;
    this.#shut(space);
    const file = path.join(this.#folder, `${name}.db`);
    this.#delete(file);
    const kept = latest > 0 ? await this.#keep!.load(name) : undefined;
    if (kept) writeFileSync(file, gunzipSync(kept.data));
    const db = new DatabaseSync(file);
    const server = new Server({ now, store: new SqliteStore(db) });
    // A new database counts as stored: there is nothing in it yet.
    space.open = { file, db, app: buildApp({ server, localAdmin: "first" }), version: kept?.version ?? 0, changes: changesIn(db) };
    return space.open;
  }

  // Whether what the request changed, if anything, is safe. False if another copy was first.
  async #store(name: string, open: Open): Promise<boolean> {
    const changes = changesIn(open.db);
    if (this.#keep && changes !== open.changes) {
      if (!(await this.#keep.save(name, open.version, gzipSync(readFileSync(open.file))))) return false;
      open.version += 1;
    }
    open.changes = changes;
    return true;
  }

  #shut(space: Space): void {
    if (!space.open) return;
    const { db, app, file } = space.open;
    space.open = undefined;
    void app.close();
    db.close();
    this.#delete(file);
  }

  #delete(file: string): void {
    for (const f of [file, `${file}-journal`]) rmSync(f, { force: true });
  }

  #makeRoom(): void {
    for (const [name, space] of this.#spaces) {
      if (this.#spaces.size <= this.#most) return;
      this.#spaces.delete(name);
      void space.queue.then(() => this.#shut(space));
    }
  }

  close(): void {
    for (const space of this.#spaces.values()) this.#shut(space);
    this.#spaces.clear();
  }
}

const changesIn = (db: DatabaseSync) => Number((db.prepare("SELECT total_changes() AS n").get() as { n: number }).n);
