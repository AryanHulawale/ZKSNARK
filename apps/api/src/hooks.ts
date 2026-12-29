// Sends the webhooks (packages/core/src/hooks.ts) that the store has written down, and
// tries again those that don't get through.
//
// Each verifier's system has its own queue: one that is slow or down holds up nobody else's.
// While one is down it gets a single message at a time; with the first that gets through, all
// the others are due. After five days in which nothing did, or once it answers 410 (Gone), it
// gets no more until its verifier sends a test message that works, or sets the webhook again.
//
// Only for a server that keeps running. The public website's doesn't (spaces.ts).

import { isIP } from "node:net";
import { isoTime, newHookId, newHookSecret, RETRY_AFTER, signHook, type HookEvent } from "../../../packages/core/src/hooks.ts";
import type { Message, Store } from "../../../packages/core/src/store.ts";
import type { HookProblem, HookView } from "../../../packages/core/src/wire.ts";
import { hostOf, isPublic, post } from "./post.ts";

const AT_ONCE = 4; // messages to one system
const SYSTEMS = 32; // at the same time
const LOOK_EVERY = 1000; // ms
const STOP_AFTER = 5 * 24 * 3600; // s
const LONGEST = 500; // characters in an address
const PATIENCE = 4000; // ms: what is under way gets this long when the server stops

type Options = {
  store: Store;
  now: () => number;
  ownHosts?: readonly string[]; // on this server's own network, where webhooks may go too
  spread?: number; // up to this much longer until the next try, so that they don't all come at once
  send?: typeof post;
  say?: (line: string) => void; // for the server's log
};

export class Hooks {
  readonly #store: Store;
  readonly #now: () => number;
  readonly #ownHosts: readonly string[];
  readonly #spread: number;
  readonly #send: typeof post;
  readonly #say: (line: string) => void;
  readonly #busy = new Map<string, Promise<void>>(); // by verifier
  #timer: ReturnType<typeof setInterval> | undefined;
  #stopping = false;

  constructor({ store, now, ownHosts = [], spread = 0.1, send = post, say = () => {} }: Options) {
    this.#store = store;
    this.#now = now;
    this.#ownHosts = ownHosts;
    this.#spread = spread;
    this.#send = send;
    this.#say = say;
  }

  // ---- what a verifier does with its webhook ----

  // Every address gets a secret of its own, told only here.
  async set(verifierId: string, address: string): Promise<{ ok: true; hook: HookView; secret: string } | { ok: false; reason: HookProblem }> {
    const url = URL.canParse(address) ? new URL(address) : undefined;
    const problem = url ? this.#problemWith(url) : "bad-address";
    if (problem) return { ok: false, reason: problem };
    const secret = newHookSecret();
    await this.#store.setHook({ verifierId, url: url!.href, secret }, this.#now());
    return { ok: true, hook: (await this.view(verifierId))!, secret };
  }

  async view(verifierId: string): Promise<HookView | null> {
    const hook = await this.#store.hook(verifierId);
    if (!hook) return null;
    const { verifierId: _, secret: __, ...view } = hook;
    return view;
  }

  async remove(verifierId: string): Promise<boolean> {
    return this.#store.removeHook(verifierId);
  }

  // Send a message that says nothing, now, and tell what came back. Nothing if there's no webhook.
  async test(verifierId: string): Promise<string | undefined> {
    const hook = await this.#store.hook(verifierId);
    if (!hook) return undefined;
    const now = this.#now();
    const body = JSON.stringify({ type: "test", timestamp: isoTime(now), data: {} } satisfies HookEvent);
    return this.#try({ id: newHookId(), verifierId, url: hook.url, secret: hook.secret, body, tries: 0 });
  }

  // Where a name leads is only known when it is looked up, each time a message is sent.
  #problemWith(url: URL): HookProblem | undefined {
    const host = hostOf(url);
    if (url.username || url.password || !host || url.href.length > LONGEST) return "bad-address";
    const own = this.#ownHosts.includes(host);
    if (url.protocol !== "https:" && !(own && url.protocol === "http:")) return "not-https";
    const here = host === "localhost" || host.endsWith(".localhost") || (isIP(host) !== 0 && !isPublic(host));
    return here && !own ? "private-address" : undefined;
  }

  // ---- sending ----

  start(every = LOOK_EVERY): void {
    let told = false;
    const look = () =>
      this.tick().then(
        () => void (told = false),
        (error: Error) => {
          if (!told) this.#say(`The webhooks have to wait: ${error.message}`);
          told = true;
        },
      );
    this.#timer = setInterval(look, every);
  }

  // What is under way gets a moment to finish. The rest stays in the database for the next start.
  async stop(patience = PATIENCE): Promise<void> {
    clearInterval(this.#timer);
    this.#stopping = true;
    await Promise.race([Promise.all(this.#busy.values()), new Promise((r) => setTimeout(r, patience).unref())]);
  }

  // Send what is due, except to systems that are still being sent something.
  async tick(): Promise<void> {
    const now = this.#now();
    await this.#store.settle(now); // questions that have run out end here
    const begun: Promise<void>[] = [];
    for (const verifierId of await this.#store.hooksDue(now)) {
      if (this.#stopping || this.#busy.size >= SYSTEMS) break;
      if (this.#busy.has(verifierId)) continue;
      const serving = this.#serve(verifierId).finally(() => this.#busy.delete(verifierId));
      this.#busy.set(verifierId, serving);
      begun.push(serving);
    }
    await Promise.all(begun);
  }

  async #serve(verifierId: string): Promise<void> {
    while (!this.#stopping) {
      const failing = (await this.#store.hook(verifierId))?.failingSince != null;
      const due = await this.#store.messagesDue(verifierId, this.#now(), failing ? 1 : AT_ONCE);
      if (due.length === 0) return;
      const results = await Promise.all(due.map((message) => this.#try(message)));
      if (!results.every(worked)) return; // the rest can wait for the next look
    }
  }

  async #try(message: Message): Promise<string> {
    const { id, url, secret, body, tries } = message;
    const result = await this.#send(url, await signHook(secret, id, this.#now(), body), body, { ownHosts: this.#ownHosts });
    const now = this.#now();
    const wait = RETRY_AFTER[tries];
    await this.#store.messageTried(message, now, {
      result,
      worked: worked(result),
      nextAt: wait === undefined ? null : now + Math.ceil(wait * (1 + this.#spread * Math.random())),
      stop: result === "410" ? "now" : { after: STOP_AFTER },
    });
    return result;
  }
}

const worked = (result: string) => /^2\d\d$/.test(result);
