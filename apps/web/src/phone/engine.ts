// The phone's runtime around ProverDevice and QueryGuard: keys and history in IndexedDB,
// a reading every 10 s, a sealed batch every minute (rated by the integrity checks as it's
// sealed), the signed inbox every few seconds, and answers, once QueryGuard has ruled on
// the question, with a fresh fix sealed first when the assurance gate will want a step-up.
// While the server can't be reached nothing is sealed, so that nothing gets old before it is
// sent (see prover.ts), and all of it is sealed as soon as the server is back.
// A scanned site code is sealed and sent at once, because it soon runs out.
// Every few minutes it reads what the server's log says about it, and checks that.
// Work runs one task at a time, so sealing and answering never interleave. (Only anonymous
// headcounts have a clock of their own: see headcounts.ts.) React reads it through
// subscribe()/getSnapshot().

import { answerQuestion, type Receipt } from "#core/answering.ts";
import { QueryGuard, type GuardState, type Ruling } from "#core/guard.ts";
import { ProverDevice, type Plan } from "#core/prover.ts";
import type { Batch, SignedCommitment } from "#core/commitment.ts";
import { assess, CHECKS, type Integrity } from "#core/integrity.ts";
import { inviteFrom, takeUp, type Invite } from "#core/invite.ts";
import { keepingFor, type Keeping } from "#core/keeping.ts";
import { readOwnLog, type LogReading, type OwnLogJson, type Seen } from "#core/log.ts";
import { hides, NO_PRIVACY, privatePlace, recordsAt, type Privacy, type Quiet } from "#core/privacy.ts";
import { queryFromJson, type PhoneResponse, type Query, type Span } from "#core/protocol.ts";
import { scannedCode, SLOT_SECONDS, type Scanned } from "#core/siteCode.ts";
import type { ConsentView, ErasedJson, InboxJson, PhoneDataJson, RegistryJson } from "#core/wire.ts";
import { api, describe, get, type Reply, type Call } from "../shared/http.ts";
import { distance, lasting, plural, ratedText, reasonText, REFUSED, spanText } from "../shared/format.ts";
import { loadOrMakeKeys } from "../shared/keyring.ts";
import { prove } from "../shared/proving.ts";
import { pace } from "../shared/server.ts";
import { needSecurePage, type Storage } from "../shared/storage.ts";
import { DEFAULT_VIEW } from "../shared/tiles.ts";
import { Gps } from "./gps.ts";
import { Headcounts, type HeadcountItem } from "./headcounts.ts";
import { History } from "./history.ts";
import { keepsake } from "./keepsake.ts";
import { Motion } from "./motion.ts";
import { ownRequest } from "./ownRequest.ts";
import { NO_RULES, rulesOf, type Offer, type Rules } from "./rulesView.ts";

const KEPT_BACK = "Your phone could have proved it, but only from a place or a time you keep to yourself.";
const RECORD_EVERY_MS = 10_000;
const SEAL_EVERY_MS = 60_000;
const POLL_EVERY_MS = 4_000;
const MOVE_EVERY_MS = 1_000; // how often a travelling simulated phone's position is shown
const FRESH_FIX_SECONDS = 30;
const LOOK_AGAIN_SECONDS = 15; // a phone lying still is asked again where it is once its last fix is older than this
const WORST_ACCURACY_METRES = 150; // a vaguer GPS fix isn't recorded
const STEP_UP_FIX_TIMEOUT_MS = 20_000;
const READ_LOG_EVERY = 600; // s
const RETRY_LOG_AFTER = 60;
const MAX_LOG = 100;
const MAX_ANSWERED = 30; // questions dealt with that stay on the screen
const FORMAT = 2; // of what is kept in this browser; see #upgrade()

// The accuracy the simulated phone reports for each fix, and how fast it travels to a
// spot picked on the map. A jump arrives at once, which the integrity checks catch.
export const ACCURACY_METRES = { good: 8, coarse: 80, "too-exact": 0.5 } as const;
export const TRAVEL_SPEED = { walk: 1.4, drive: 14, jump: Number.POSITIVE_INFINITY } as const; // m/s
export type Accuracy = keyof typeof ACCURACY_METRES;
export type Travel = keyof typeof TRAVEL_SPEED;

class ErasedError extends Error {}

const now = () => Math.floor(Date.now() / 1000);
const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 50));
const rootOf = (batch: Batch) => batch.tree.root.toString();

// One tab at a time: two would overwrite each other's record of what has been answered,
// and the limits rest on it. The lock is held until this page closes. A page that is
// reloading may take a moment to let go of it.
async function onlyTab(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    navigator.locks
      .request("queryguard-phone", { signal: AbortSignal.timeout(3000) }, () => {
        resolve();
        return new Promise<void>(() => undefined);
      })
      .catch(() => reject(new Error("This phone is already open in another tab. Use that one, or close it and reload this page.")));
  });
}

export type Mode = "gps" | "simulated";
export type Point = { lat: number; lon: number };
export type Settings = {
  mode: Mode;
  autoAnswer: boolean;
  askFirst: string[]; // verifiers whose questions wait for the owner all the same
  counted: boolean; // in the anonymous headcounts of the verifiers the owner allows
  pausedUntil: number; // no readings before this time; Infinity: until the owner starts again
  awake: boolean; // keep the screen on while it records by GPS
  simulated: Point; // where the simulated phone is, or is travelling to
  accuracy: Accuracy;
  travel: Travel;
  lies: boolean; // its motion sensor says it lies still, whatever its position does
};
export type Fix = Point & { accuracy: number | null; at: number; simulated: boolean };
export type QuestionStatus = "open" | "stepping-up" | "proving" | "sending" | "proved" | "denied" | "refused" | "no-proof" | "closed";
// `ruling` is what QueryGuard makes of the question. `plan` is how the phone would answer
// it, and what the gate will make of that; none if it can't prove it.
export type Question = { query: Query; who: string; status: QuestionStatus; ruling: Ruling; plan?: Plan; keptBack?: boolean; note?: string };
export type LogEntry = { at: number; text: string; seal?: string; sent?: unknown }; // `sent`: the message itself
export type LastSeal = { root: string; tFrom: number; tTo: number; readings: number; integrity: Integrity; late?: boolean };
export type HeldCode = { zoneId: string; at: number }; // a site code this phone can show it scanned

export type Snapshot = {
  phase: "starting" | "ready" | "failed" | "forgotten";
  erased: ErasedJson | null; // what the server deleted when the owner had this phone forgotten
  problem: string | null; // the connection or the clock; cleared when it's fixed
  notice: string | null; // something the person did that didn't work; they dismiss it
  scanned: string | null; // what came of the last site code
  invited: Invite | null; // an invitation the owner hasn't said yes or no to
  deviceId: string | null;
  settings: Settings;
  away: boolean; // the server can't be reached
  here: Point | null; // the simulated phone right now, which may be on its way somewhere
  fix: Fix | null;
  gpsProblem: string | null;
  open: number;
  unsent: number;
  kept: number;
  lowBatches: Span[]; // kept batches rated LOW, oldest first: each taints the hour either side
  codes: HeldCode[]; // the latest first
  places: number; // how many places it remembers
  privacy: Privacy;
  lastSeal: LastSeal | null;
  rules: Rules;
  offer: Offer | null;
  questions: Question[];
  headcounts: HeadcountItem[]; // the latest first
  log: LogEntry[];
  serverLog: LogReading | null; // what the server's log says about this phone, once it has been read
  clockSkew: number | null;
};

const DEFAULT_SETTINGS: Settings = {
  mode: "simulated",
  autoAnswer: true,
  askFirst: [],
  counted: false,
  pausedUntil: 0,
  awake: true,
  simulated: DEFAULT_VIEW,
  accuracy: "good",
  travel: "walk",
  lies: false,
};

export const SCAN_PROBLEMS: Record<Extract<Scanned, { problem: string }>["problem"], string> = {
  "no-code": "That isn't a site code. Scan the square code on the site's own screen.",
  "unknown-zone": "That code is for a site this phone's rules don't list.",
  "not-genuine": "That code wasn't made by the site's own screen, so it doesn't count.",
  "too-old": "That code has run out. Scan the one the screen shows now.",
};

type Trip = { from: Point; to: Point; startedMs: number; speed: number };

export type PhoneOptions = {
  keep: Storage; // where the phone keeps everything
  own?: boolean; // this browser's own phone, not a simulated one in the demo: open once, and it takes site codes from the address
  settings?: Partial<Settings>; // to begin with
  call?: Call; // how it reaches its server, if that is another than this page's
  been?: { seconds: number; from?: Point }; // a simulated phone that has been recording where it is for a while; with `from`, it jumped there halfway
};

export class PhoneEngine {
  readonly #keep: Storage;
  readonly #call: Call;
  readonly #history: History;
  readonly #own: boolean;
  readonly #been: PhoneOptions["been"];
  #snapshot: Snapshot = {
    phase: "starting",
    erased: null,
    problem: null,
    notice: null,
    scanned: null,
    invited: null,
    deviceId: null,
    settings: DEFAULT_SETTINGS,
    away: false,
    here: null,
    fix: null,
    gpsProblem: null,
    open: 0,
    unsent: 0,
    kept: 0,
    lowBatches: [],
    codes: [],
    places: 0,
    privacy: NO_PRIVACY,
    lastSeal: null,
    rules: NO_RULES,
    offer: null,
    questions: [],
    headcounts: [],
    log: [],
    serverLog: null,
    clockSkew: null,
  };
  readonly #listeners = new Set<() => void>();
  #device: ProverDevice | null = null;
  #queryGuard: QueryGuard | null = null;
  #publicKey = "";
  #registered = false;
  #queue: Promise<void> = Promise.resolve();
  #timers: ReturnType<typeof setInterval>[] = [];
  #gps: Gps | null = null; // made when this device's own location is first used
  #gpsFix: Fix | null = null;
  readonly #motion = new Motion();
  #trip: Trip | null = null;
  readonly #stepUps = new Set<string>(); // roots of fresh batches sealed for a step-up
  readonly #codeSeals = new Map<string, string>(); // by root, the site whose code a batch was sealed with
  #offered: number | null | undefined = undefined; // the edition the server had when this phone last looked
  #serverConsents: ConsentView[] = []; // the owner's choices as the server has them
  readonly #refusedChoices = new Set<string>(); // verifiers whose permission the server wouldn't take
  #takenUp: Record<string, string> = {}; // by verifier, the invitation to name in the next permission
  #headcounts: Headcounts | null = null;
  #member = { time: 0, refused: false }; // the last choice about headcounts the server was told
  #nextLog: { at: number; key: string | undefined } = { at: 0, key: undefined }; // when to read the server's log again

  constructor({ keep, own = false, settings, been, call = api }: PhoneOptions) {
    this.#keep = keep;
    this.#call = call;
    this.#history = new History(keep);
    this.#own = own;
    this.#been = been;
    this.#snapshot = { ...this.#snapshot, settings: { ...DEFAULT_SETTINGS, ...settings } };
  }

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  getSnapshot = () => this.#snapshot;

  #set(patch: Partial<Snapshot>) {
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const listener of this.#listeners) listener();
  }

  #run(task: () => Promise<void>): Promise<void> {
    const next = this.#queue
      .then(() => (this.#snapshot.phase === "forgotten" ? undefined : task()))
      .catch((error: unknown) => this.#set({ notice: describe(error) }));
    this.#queue = next;
    return next;
  }

  get #phone(): ProverDevice {
    if (!this.#device) throw new Error("the phone isn't ready yet");
    return this.#device;
  }

  get #guard(): QueryGuard {
    if (!this.#queryGuard) throw new Error("the phone isn't ready yet");
    return this.#queryGuard;
  }

  // ---------------- start ----------------

  async start(): Promise<void> {
    try {
      needSecurePage();
      if (this.#own) await onlyTab();
      const keys = await loadOrMakeKeys(this.#keep, "pair");
      this.#publicKey = keys.publicKey;
      const upgraded = await this.#upgrade();
      this.#queryGuard = new QueryGuard(keys.deviceId, await this.#keep.read<GuardState>("guard"));
      this.#device = new ProverDevice(keys, prove, await this.#history.load());
      this.#headcounts = new Headcounts({
        phone: this.#device,
        guard: this.#queryGuard,
        call: this.#call,
        now: () => this.#serverTime,
        nameOf: (verifierId) => this.#nameOf(verifierId),
        save: () => this.#saveGuard(),
        log: (text, sent) => this.#log({ text, sent }),
        changed: (headcounts) => this.#set({ headcounts }),
      });
      const privacy = (await this.#keep.read<Privacy>("privacy")) ?? NO_PRIVACY;
      this.#keepBack(privacy);
      const settings = { ...this.#snapshot.settings, ...(await this.#keep.read<Settings>("settings")) };
      this.#takenUp = (await this.#keep.read<Record<string, string>>("taken-up")) ?? {};
      this.#trip = (await this.#keep.read<Trip>("trip")) ?? null; // a reload mid-trip carries on from where the phone got to
      this.#set({
        phase: "ready",
        deviceId: keys.deviceId,
        settings,
        privacy,
        invited: (await this.#keep.read<Invite>("invited")) ?? null,
        here: this.#simulatedPosition(settings.simulated),
        log: (await this.#keep.read<LogEntry[]>("log")) ?? [],
        lastSeal: (await this.#keep.read<LastSeal>("lastSeal")) ?? null,
        rules: rulesOf(this.#guard, now()),
      });
      if (upgraded) await this.#log({ text: "This app was updated and seals its readings in a new way, so the batches from before were deleted from this phone." });
      this.#counts();
      this.#useMode(settings.mode);
      this.#timers.push(
        setInterval(() => void this.#run(() => this.#record()), RECORD_EVERY_MS),
        setInterval(() => void this.#run(() => this.#seal()), SEAL_EVERY_MS),
        setInterval(() => void this.#run(() => this.#poll()), this.#own ? pace(POLL_EVERY_MS) : POLL_EVERY_MS),
        setInterval(() => this.#showPosition(), MOVE_EVERY_MS),
      );
      if (this.#been) void this.#run(() => this.#pretend(this.#been!));
      void this.#run(() => this.#record());
      void this.#run(() => this.#poll());
      if (this.#own) {
        this.#codeInAddress();
        window.addEventListener("hashchange", this.#codeInAddress);
      }
    } catch (error) {
      this.#set({ phase: "failed", problem: describe(error) });
    }
  }

  // What an older version of this app kept. The keys, the owner's choices and what each
  // organisation was told still hold; batches and rules in the old formats don't.
  async #upgrade(): Promise<boolean> {
    if ((await this.#keep.read<number>("format")) === FORMAT) return false;
    const guard = await this.#keep.read<GuardState>("guard");
    if (guard) await this.#keep.write("guard", { authorizer: guard.authorizer, consents: guard.consents, told: guard.told, handled: [] });
    const before = (await this.#keep.read("state")) !== undefined;
    await this.#keep.write("state", undefined);
    await this.#keep.write("lastSeal", undefined);
    await this.#keep.write("format", FORMAT);
    return before;
  }

  // A camera app opens the link in a site's QR code here, or an invitation, with the code after
  // the #. It is taken out of the address, so that a reload doesn't scan it again.
  readonly #codeInAddress = () => {
    if (!/^#(site|invite)=/.test(location.hash)) return;
    const link = location.href;
    history.replaceState(null, "", location.pathname + location.search);
    void this.scan(link);
  };

  // Register (once per page load, and again if the server has lost this phone) and read
  // the server's clock. Throws if the server can't be reached.
  async #register(): Promise<void> {
    if (this.#registered) return;
    const registered = await this.#call("POST", "/api/devices", { body: { publicKey: this.#publicKey } });
    if (registered.status === 410) {
      throw new ErasedError("The server has erased this phone, which only this phone could ask for. To start again as a new one, press Forget this phone on the Records tab.");
    }
    if (registered.status !== 201) throw new Error(`The server refused this phone (HTTP ${registered.status}).`);
    this.#registered = true;
    if (!this.#snapshot.log.some((entry) => entry.text.startsWith("Registered"))) {
      await this.#log({ text: "Registered this phone with the server. Sent: its public key.", sent: { publicKey: this.#publicKey } });
    }
    await this.#measureClock();
  }

  #offline(error: unknown) {
    if (error instanceof ErasedError) return this.#set({ problem: describe(error) });
    const late = this.#guard.registry?.policy.acceptLate;
    const later = late
      ? `This phone goes on recording. Once the server is back it gets everything from the last ${lasting(this.#keeping.phone)}, and what is older than 45 minutes is marked as late.`
      : "This phone goes on recording. Once the server is back, the last 45 minutes still count.";
    this.#set({ problem: `${describe(error)} ${later}`, away: true });
  }

  // How long things are kept, by the rules this phone goes by.
  get #keeping(): Keeping {
    return keepingFor(this.#guard.registry?.policy);
  }

  // The server's clock, as far as this phone knows it.
  get #serverTime(): number {
    return now() + (this.#snapshot.clockSkew ?? 0);
  }

  // The server's clock against this phone's. Measured again before every seal, because a
  // batch sealed while the clock is off is marked so in its integrity counts. False if the
  // server can't be reached, and then the last measurement stands.
  async #measureClock(): Promise<boolean> {
    try {
      const health = await this.#call<{ time: number }>("GET", "/api/health");
      if (health.status !== 200) throw new Error(`The server isn't working right now (HTTP ${health.status}).`);
      this.#set({ clockSkew: health.body.time - now(), away: false });
      return true;
    } catch (error) {
      this.#offline(error);
      return false;
    }
  }

  #clockOff(): boolean {
    const skew = this.#snapshot.clockSkew;
    return skew !== null && Math.abs(skew) > CHECKS.maxClockSkew;
  }

  #clockProblem(): string | null {
    const skew = this.#snapshot.clockSkew;
    return skew !== null && this.#clockOff()
      ? `This phone's clock is ${Math.abs(skew)} s ${skew > 0 ? "behind" : "ahead of"} the server. Batches sealed now are marked as such, and may be refused.`
      : null;
  }

  // ---------------- where the phone is ----------------

  // The simulated phone travels in a straight line at the chosen speed.
  #simulatedPosition(resting = this.#snapshot.settings.simulated): Point {
    const trip = this.#trip;
    if (!trip) return resting;
    const length = distance(trip.from, trip.to);
    const travelled = Number.isFinite(trip.speed) ? ((Date.now() - trip.startedMs) / 1000) * trip.speed : Number.POSITIVE_INFINITY;
    if (travelled >= length) {
      this.#trip = null;
      return trip.to;
    }
    const part = travelled / length;
    return { lat: trip.from.lat + (trip.to.lat - trip.from.lat) * part, lon: trip.from.lon + (trip.to.lon - trip.from.lon) * part };
  }

  #showPosition() {
    if (this.#trip) this.#set({ here: this.#simulatedPosition() });
  }

  #currentFix(): Fix | null {
    const { settings } = this.#snapshot;
    if (settings.mode === "simulated") {
      return { ...this.#simulatedPosition(), accuracy: ACCURACY_METRES[settings.accuracy], at: now(), simulated: true };
    }
    const fix = this.#gpsFix;
    if (!fix || now() - fix.at > FRESH_FIX_SECONDS) return null;
    if (fix.accuracy !== null && fix.accuracy > WORST_ACCURACY_METRES) return null;
    return fix;
  }

  // A fix taken now, not one remembered: for a step-up.
  async #freshFix(): Promise<Fix | null> {
    if (this.#snapshot.settings.mode === "simulated") return this.#currentFix();
    const fix = (await this.#gps?.now(STEP_UP_FIX_TIMEOUT_MS)) ?? null;
    if (fix) this.#fixed(fix);
    return fix;
  }

  #fixed(fix: Fix) {
    this.#gpsFix = fix;
    this.#set({ fix, gpsProblem: null });
  }

  // ---------------- recording and sealing ----------------

  #recordFix(fix: Fix, t: number): boolean {
    const felt = this.#motion.stillSinceLast();
    const still = fix.simulated ? this.#snapshot.settings.lies || undefined : felt;
    return this.#phone.record(fix.lat, fix.lon, t, { accuracy: fix.accuracy ?? undefined, simulated: fix.simulated, still });
  }

  get #paused(): boolean {
    const { settings, privacy } = this.#snapshot;
    return now() < settings.pausedUntil || !recordsAt(privacy, now(), new Date().getTimezoneOffset());
  }

  async #record(): Promise<void> {
    this.#gps?.refresh(now() - LOOK_AGAIN_SECONDS); // in time for the next turn
    const fix = this.#currentFix();
    if (!fix || this.#paused) return;
    const t = now();
    await this.#phone.makeRoom(t, { clockOff: this.#clockOff() });
    if (!this.#recordFix(fix, t)) return;
    await this.#saveState();
    // A phone can prove nothing until something is sealed, so the first reading doesn't wait.
    if (this.#phone.state.batches.length === 0) await this.#seal();
  }

  // The past a simulated phone is given to start with, sealed as one batch.
  async #pretend({ seconds, from }: NonNullable<PhoneOptions["been"]>): Promise<void> {
    const fix = this.#currentFix();
    if (!fix?.simulated) return;
    const until = now();
    for (let t = until - seconds; t < until; t += 30) this.#recordFix(from && t < until - seconds / 2 ? { ...fix, ...from } : fix, t);
    await this.#seal();
  }

  async #seal(): Promise<void> {
    const phone = this.#phone;
    if (phone.forgetBefore(now() - this.#keeping.phone) > 0) await this.#saveState();
    if (!(await this.#measureClock())) return;
    if (phone.state.open.length > 0) {
      await phone.closeBatch({ clockOff: this.#clockOff() });
      await this.#saveState();
    }
    try {
      await this.#sendSealed();
    } catch (error) {
      this.#offline(error);
    }
  }

  // Send sealed batches oldest first. Whatever isn't sent is tried again on the next poll.
  async #sendSealed(): Promise<void> {
    const phone = this.#phone;
    if (phone.state.unsent.length === 0) return;
    await this.#register();
    for (const commitment of await phone.pendingCommitments()) {
      const { readings } = commitment.integrity;
      const sent = await this.#call<{ reason?: string; seq?: number; late?: boolean }>("POST", "/api/commitments", { body: commitment });
      if (sent.status === 200) {
        const { seq, late } = sent.body; // `seq`: the server's number for it, to compare with questions
        phone.accepted(commitment.root, seq, late);
        const lastSeal = { root: commitment.root, tFrom: commitment.tFrom, tTo: commitment.tTo, readings, integrity: commitment.integrity, late };
        this.#set({ lastSeal });
        await this.#keep.write("lastSeal", lastSeal);
        await this.#log({ text: this.#sealedText(commitment, late), seal: commitment.root, sent: commitment });
      } else if (sent.status === 409 && sent.body?.reason === "unknown-device") {
        this.#registered = false; // the server has lost this phone (a fresh database, say)
        break;
      } else if (sent.status === 409) {
        phone.rejected(commitment.root);
        await this.#log({ text: `The server refused a batch of ${plural(readings, "reading")}: ${reasonText(sent.body?.reason)}. It was deleted from this phone.` });
      } else {
        break;
      }
      await this.#saveState();
    }
  }

  #sealedText(c: SignedCommitment, late = false): string {
    const rated = ratedText(assess(c.integrity, late));
    const site = this.#codeSeals.get(c.root);
    if (site) return `Scanned the code at ${site} and sealed it with ${plural(c.integrity.readings, "reading")}, ${rated}. Sent: a seal like any other. It doesn't say that there's a code in it.`;
    return this.#stepUps.has(c.root)
      ? `Took a fresh fix for a step-up and sealed it on its own, ${rated}. Sent: the seal, its time and its integrity counts.`
      : `Sealed ${plural(c.integrity.readings, "reading")} ${spanText(c)}, ${rated}. Sent: the seal, ${c.tFrom === c.tTo ? "that time" : "those two times"} and the integrity counts.`;
  }

  // ---------------- questions ----------------

  async #poll(): Promise<void> {
    const phone = this.#phone;
    let inbox: Reply<InboxJson>;
    if (this.#snapshot.away) await this.#seal(); // as soon as the server is back
    try {
      await this.#register();
      await this.#sendSealed();
      const time = now();
      inbox = await this.#call<InboxJson>("GET", `/api/devices/${phone.deviceId}/inbox`, {
        headers: { "x-qg-time": String(time), "x-qg-signature": await phone.inboxSignature(time) },
      });
    } catch (error) {
      this.#offline(error);
      return;
    }
    if (inbox.status !== 200) {
      // A wrong clock, or a server that has lost this phone: register again next time.
      this.#registered = false;
      this.#set({
        problem:
          inbox.status === 401
            ? "The server didn't accept this phone's signed request. Check that the phone's clock is right."
            : `The server couldn't read this phone's questions (HTTP ${inbox.status}).`,
      });
      return;
    }
    const problem = this.#clockProblem();
    if (problem !== this.#snapshot.problem) this.#set({ problem });
    try {
      await this.#learnRules(inbox.body.registryVersion);
      this.#serverConsents = inbox.body.consents;
      await this.#tellChoices();
      await this.#tellMember(inbox.body.member);
    } catch (error) {
      this.#offline(error);
      return;
    }

    const pending = inbox.body.queries.map(queryFromJson);
    const waiting = new Set(pending.map((q) => q.queryId));
    const recorded = new Set(this.#guard.state.handled.map((h) => h.queryId)); // QueryGuard writes an answer down before it is sent
    const questions = this.#snapshot.questions.map((q) => {
      if (q.status !== "open" || waiting.has(q.query.queryId)) return q;
      const note = recorded.has(q.query.queryId)
        ? "Closed. The connection broke while answering, so your answer may have arrived."
        : "Closed before it was answered.";
      return { ...q, status: "closed" as const, note };
    });
    for (const query of pending) {
      if (questions.some((q) => q.query.queryId === query.queryId)) continue;
      questions.unshift({ query, who: this.#nameOf(query.verifierId), status: "open", ruling: { action: "ignore", reason: "no-rules" } });
    }
    let room = MAX_ANSWERED;
    this.#set({ questions: questions.filter((q) => q.status === "open" || room-- > 0) });
    await this.#ruleOpen();

    // Oldest first, as they were asked. A refusal is QueryGuard's to send, not the owner's.
    for (const { query } of this.#open().reverse()) {
      const ruling = this.#open().find((q) => q.query.queryId === query.queryId)?.ruling; // the last answer may have changed it
      if (!ruling || ruling.action === "ignore") continue;
      if (!this.#asks(query.verifierId) || ruling.action === "deny") await this.#answer(query.queryId, "answer");
    }
    if (this.#snapshot.settings.counted) await this.#headcounts?.take(inbox.body.headcounts, (verifierId) => this.#asks(verifierId));

    const logKey = this.#guard.registry?.logKey;
    if (now() >= this.#nextLog.at || logKey !== this.#nextLog.key) await this.#readLog().catch(() => undefined); // tried again in a minute
  }

  // What the server's log says about this phone, and whether that holds: every question it
  // was passed has to be in it, and nothing that was in it before may have changed.
  async #readLog(): Promise<void> {
    const { registry } = this.#guard;
    this.#nextLog = { at: now() + RETRY_LOG_AFTER, key: registry?.logKey };
    if (!registry) return;
    const seen = await this.#keep.read<Seen>("log-seen");
    const offered = await ownRequest<OwnLogJson>(this.#call, this.#phone, "log", this.#serverTime, seen ? `?since=${seen.head.size}` : "");
    if (!offered) return;
    const skew = this.#snapshot.clockSkew ?? 0;
    const questions = [
      ...this.#guard.state.handled.map(({ queryId, time }) => ({ queryId, time: time + skew })),
      ...this.#snapshot.questions.map(({ query }) => ({ queryId: query.queryId, time: query.issuedAt })),
    ];
    const known = new Map(questions.map((q) => [q.queryId, q]));
    const { reading, seen: next } = await readOwnLog(offered, { seen, logKey: registry.logKey, now: this.#serverTime, questions: [...known.values()] });
    if (next && next !== seen) await this.#keep.write("log-seen", next);
    this.#nextLog.at = now() + READ_LOG_EVERY;
    this.#set({ serverLog: reading });
  }

  // Whether the owner wants to be asked before this verifier gets anything.
  #asks(verifierId: string): boolean {
    const { autoAnswer, askFirst } = this.#snapshot.settings;
    return !autoAnswer || askFirst.includes(verifierId);
  }

  #open(): Question[] {
    return this.#snapshot.questions.filter((q) => q.status === "open");
  }

  // Fetch the rules when the server says it has another edition. QueryGuard decides whether
  // to take them on; if it doesn't, the ones it has stay in force.
  async #learnRules(version: number | null): Promise<void> {
    if (version === this.#offered) return;
    const { authorizer, registry } = await get<RegistryJson>("/api/registry", undefined, this.#call);
    const trusted = this.#guard.authorizer;
    const [before, had] = [this.#guard.registry, this.#keeping];
    let offer: Offer | null = null;
    if (authorizer && registry) {
      const learned = await this.#guard.learn(authorizer, registry);
      if (learned === "adopted") {
        await this.#saveGuard();
        if (before && (had.phone !== this.#keeping.phone || had.answers !== this.#keeping.answers)) {
          const { phone, answers } = this.#keeping;
          await this.#log({ text: `The admin changed how long things are kept: where you were for ${lasting(phone)}, on this phone only, and the answers you gave for ${lasting(answers)}, on the server.` });
        }
      } else if (learned !== "unchanged") offer = { why: learned, authorizer, version: registry.version };
    } else if (authorizer && trusted && authorizer !== trusted) {
      offer = { why: "other-authorizer", authorizer, version: null };
    }
    this.#offered = version;
    this.#set({ offer });
  }

  // The server passes on a verifier's questions only with the owner's signed permission.
  // The choice kept on this phone is the one that counts. Where the server has another, it
  // is told again, so a choice made offline reaches it once the phone is back.
  async #tellChoices(): Promise<void> {
    const mine = this.#guard.consents;
    for (const verifierId of new Set([...Object.keys(mine), ...this.#serverConsents.map((c) => c.verifierId)])) {
      const theirs = this.#serverConsents.find((c) => c.verifierId === verifierId);
      const granted = mine[verifierId]?.granted ?? false;
      const invite = granted ? this.#takenUp[verifierId] : undefined;
      if ((granted === (theirs?.granted ?? false) && !invite) || this.#refusedChoices.has(verifierId)) continue;
      const signed = await this.#phone.consent(verifierId, granted ? "grant" : "revoke", Math.max(now(), (theirs?.time ?? 0) + 1), invite);
      const { status, body } = await this.#call<{ reason?: string }>("POST", "/api/consents", { body: signed });
      const who = this.#nameOf(verifierId);
      if (status === 200) {
        this.#serverConsents = [...this.#serverConsents.filter((c) => c !== theirs), { verifierId, granted, time: signed.time }];
        await this.#nameNoMore(verifierId);
        const permission = invite ? "a signed permission, which names the invitation" : "a signed permission";
        await this.#log({ text: granted ? `Let ${who} ask about this phone. Sent: ${permission}.` : `Stopped ${who} asking about this phone. Sent: a signed withdrawal.`, sent: signed });
      } else if (status === 409) {
        this.#refusedChoices.add(verifierId); // asking again won't help until something changes
        this.#set({ notice: `The server didn't take your choice about ${who}: ${reasonText(body?.reason)}. Turn it off and on to try again.` });
      } else {
        throw new Error("The server couldn't be told who may ask.");
      }
    }
  }

  async #nameNoMore(verifierId: string): Promise<void> {
    if (!(verifierId in this.#takenUp)) return;
    const { [verifierId]: _named, ...rest } = this.#takenUp;
    this.#takenUp = rest;
    await this.#keep.write("taken-up", rest);
  }

  async #invite(invited: Invite | null): Promise<void> {
    await this.#keep.write("invited", invited ?? undefined);
    this.#set({ invited });
  }

  // The number this phone is counted by in headcounts, given to the server or taken back.
  // Its secret is saved first: the phone would be counted twice if it had to make another.
  async #tellMember(theirs: string | null): Promise<void> {
    const { counted } = this.#snapshot.settings;
    if (theirs === (counted ? `${this.#phone.member}` : null) || this.#member.refused) return;
    await this.#saveState();
    const time = Math.max(now(), this.#member.time + 1);
    const signed = await this.#phone.beCounted(counted, time);
    const { status, body } = await this.#call<{ reason?: string }>("POST", "/api/members", { body: signed });
    if (status === 200) {
      this.#member.time = time;
      await this.#log({
        text: counted
          ? "Agreed to be counted in anonymous headcounts. Sent: a signed number that stands for this phone in them."
          : "Stopped being counted in headcounts. Sent: a signed withdrawal.",
        sent: signed,
      });
    } else if (status === 409) {
      this.#member.refused = true;
      this.#set({ notice: `The server didn't take your choice about headcounts: ${reasonText(body?.reason)}. Turn it off and on to try again.` });
    } else {
      throw new Error("The server couldn't be told about headcounts.");
    }
  }

  // QueryGuard's ruling on every open question, and what answering it would do. Every
  // answer can change the rulings on the rest, and so can new rules or a new choice.
  async #ruleOpen(): Promise<void> {
    const questions: Question[] = [];
    for (const q of this.#snapshot.questions) {
      if (q.status !== "open") {
        questions.push(q);
        continue;
      }
      const ruling = await this.#guard.rule(q.query, now());
      const zone = ruling.action === "allow" || ruling.action === "coarsen" ? ruling.zone : undefined; // no plan for one kept back: none is used
      questions.push({ ...q, ruling, plan: zone && this.#phone.plan(q.query, zone), keptBack: zone && this.#phone.keptBack(q.query, zone) });
    }
    this.#set({ questions, rules: rulesOf(this.#guard, now()) });
  }

  #question(queryId: string, patch: Partial<Question>) {
    this.#set({ questions: this.#snapshot.questions.map((q) => (q.query.queryId === queryId ? { ...q, ...patch } : q)) });
  }

  // Answer a question, or decline it. `agreed` is the ruling the owner saw when they chose.
  async #answer(queryId: string, how: "answer" | "decline", agreed?: Ruling): Promise<void> {
    const phone = this.#phone;
    const question = this.#open().find((q) => q.query.queryId === queryId);
    if (!question) return;
    const { query, who } = question;
    try {
      const { ruling, sent, receipt, stepUp, refused, lost } = await answerQuestion({
        phone,
        guard: this.#guard,
        query,
        now,
        decline: how === "decline",
        agreed,
        stepUp: () => this.#stepUp(query),
        save: () => this.#saveGuard(),
        send: (response) => this.#send(response),
        onStep: async (status) => {
          this.#question(queryId, { status });
          if (status === "proving") await nextFrame(); // let the screen say so before the heavy work starts
        },
      });
      if (lost?.length) {
        await this.#saveState();
        const [batch, proof, those] = lost.length === 1 ? ["batch", "a proof", "That batch was"] : [`${lost.length} batches`, `${lost.length} proofs`, "Those batches were"];
        await this.#log({ text: `The server had lost the ${batch} this phone proved from first. Sent: ${proof} it couldn't check. ${those} deleted from this phone.` });
      }
      if (!sent) {
        if (agreed && ruling.action !== "ignore") this.#set({ notice: `QueryGuard's ruling on the question from ${who} has changed, so nothing was sent. Look at it again.` });
      } else if ("reason" in receipt) {
        this.#question(queryId, { status: "closed", ruling, note: `Couldn't answer: ${reasonText(receipt.reason)}.` });
      } else if (sent.kind === "proof" && (ruling.action === "allow" || ruling.action === "coarsen")) {
        const denied = receipt.state === "denied";
        const after = phone.plan(query, ruling.zone, { stepUp });
        this.#question(queryId, { status: denied ? "denied" : "proved", ruling, plan: after, note: this.#gateNote(denied, after, stepUp) });
        const about = ruling.action === "coarsen" ? ` for ${ruling.zone.name}, wider than it asked` : ` for ${ruling.zone.name}`;
        const outcome = denied ? ", and the server's gate denied it" : stepUp ? ", backed by the fresh fix" : "";
        const sentWhat = stepUp ? "the proof, its zone and the fresh fix's seal" : "the proof and its zone";
        await this.#log({ text: `Answered ${who} with a proof${about}${outcome}. Sent: ${sentWhat}.`, sent });
      } else if (ruling.action === "deny") {
        this.#question(queryId, { status: "refused", ruling });
        const sentWhat = sent.kind === "refuse" ? "the refusal and its reason" : "no proof, without saying that QueryGuard refused";
        await this.#log({ text: `Refused ${who}, because ${REFUSED[ruling.reason]}. Sent: ${sentWhat}.`, sent });
      } else if (ruling.action === "withhold") {
        this.#question(queryId, { status: "no-proof", ruling });
        await this.#log({ text: `Kept back the answer to ${who}, because put together with other organisations' answers it could place you too closely. Sent: no proof, like a phone that wasn't there.`, sent });
      } else {
        const keptBack = how === "answer" && (ruling.action === "allow" || ruling.action === "coarsen") && phone.keptBack(query, ruling.zone);
        const why = refused ? `The server didn't take this phone's proof: ${reasonText(refused)}.` : keptBack ? KEPT_BACK : undefined;
        this.#question(queryId, { status: "no-proof", ruling, note: why });
        await this.#log({ text: `Answered ${who}: no proof.${why ? ` ${why}` : ""}`, sent });
      }
    } catch (error) {
      // Not sent, as far as this phone knows. QueryGuard has it on record, so the next try gets the same ruling.
      this.#question(queryId, { status: "open" });
      this.#set({ notice: `Couldn't answer: ${describe(error)}` });
    }
    await this.#ruleOpen();
  }

  async #send(response: PhoneResponse): Promise<Receipt> {
    const { status, body } = await this.#call<Receipt>("POST", "/api/responses", { body: response });
    if (status !== 200 && status !== 409) throw new Error(`The server couldn't take the answer (HTTP ${status}).`);
    return body;
  }

  // A step-up: seal the open readings, take a fresh fix and seal it on its own, send both,
  // and return the fresh batch's root. Undefined if there was no fresh fix to be had or
  // the server refused it.
  async #stepUp(query: Query): Promise<string | undefined> {
    if (this.#paused) return undefined;
    const phone = this.#phone;
    if (phone.state.open.length > 0) await phone.closeBatch({ clockOff: this.#clockOff() });
    const fix = await this.#freshFix();
    const t = Math.max(now(), query.issuedAt, (phone.lastTime ?? 0) + 1); // after the question, and after every reading
    if (!fix || !this.#recordFix(fix, t)) {
      await this.#saveState();
      return undefined;
    }
    const sealed = await phone.closeBatch({ clockOff: this.#clockOff() });
    this.#stepUps.add(sealed.root);
    await this.#saveState();
    await this.#sendSealed();
    return phone.state.batches.some((b) => rootOf(b) === sealed.root) ? sealed.root : undefined;
  }

  // Why the gate decided as it did, from what this phone knows.
  #gateNote(denied: boolean, plan: Plan | undefined, stepUp: string | undefined): string | undefined {
    if (!denied) return stepUp ? "Backed by a fresh fix, rated High." : undefined;
    if (!plan) return undefined;
    if (plan.site === "missing") return "Denied: this zone counts only with a code scanned at the site in that time, and this phone has none.";
    if (plan.taintedBy) {
      return `Denied: a batch ${spanText(plan.taintedBy)} rated Low, within an hour of the time proved.`;
    }
    if (plan.gate === "deny") return `Denied: the readings it came from were ${ratedText(plan.assessment)}.`;
    if (!stepUp) return "Denied: the gate needed a fresh fix, and none could be sent.";
    const fresh = this.#phone.state.batches.find((b) => rootOf(b) === stepUp);
    const rating = fresh && assess(fresh.integrity);
    return rating && rating.level !== "high"
      ? `Denied: the fresh fix was ${ratedText(rating)}.`
      : "Denied: the server didn't count the fresh fix. Check that this phone's clock is right.";
  }

  #nameOf(verifierId: string): string {
    return this.#guard.registry?.verifiers.find((v) => v.verifierId === verifierId)?.name ?? verifierId;
  }

  // Seal a site's code with a fix taken now, and send it before it runs out. What to tell
  // the owner comes back.
  async #takeCode(link: string): Promise<string> {
    if (this.#paused) return "This phone isn't recording now. Start it again on the Privacy tab, then scan the code.";
    await this.#learnRules(this.#offered ?? null).catch(() => undefined);
    const scanned = await scannedCode(link, this.#guard.registry?.zones ?? [], now());
    if ("problem" in scanned) return SCAN_PROBLEMS[scanned.problem];
    const { code, zone } = scanned;
    const phone = this.#phone;
    const fix = await this.#freshFix();
    const t = Math.max(now(), (phone.lastTime ?? 0) + 1);
    await phone.makeRoom(t, { clockOff: this.#clockOff() });
    if (!fix || !this.#recordFix(fix, t)) return "This phone got no GPS fix, so the code wasn't used. Step outside or closer to a window, then scan again.";
    const sealed = await phone.closeBatch({ clockOff: this.#clockOff(), code });
    this.#codeSeals.set(sealed.root, zone.name);
    await this.#saveState();
    try {
      await this.#sendSealed();
    } catch (error) {
      this.#offline(error);
    }
    if (phone.state.batches.some((b) => rootOf(b) === sealed.root)) return `Scanned at ${zone.name}. Your phone can now show it was there.`;
    if (phone.state.unsent.some((b) => rootOf(b) === sealed.root)) return `Scanned at ${zone.name}, but the server can't be reached. The code counts only if it gets there within three minutes.`;
    return "The server refused the batch with the code, so it doesn't count. Scan again.";
  }

  // ---------------- actions from the screen ----------------

  answer = (question: Question) => this.#run(() => this.#answer(question.query.queryId, "answer", question.ruling));
  decline = (question: Question) => this.#run(() => this.#answer(question.query.queryId, "decline", question.ruling));
  sealNow = () => this.#run(() => this.#seal());

  // A site's code, or an invitation, which waits for the owner's yes or no.
  scan = (link: string) =>
    this.#run(async () => {
      const invited = inviteFrom(link);
      if (invited) return this.#invite(invited);
      this.#set({ scanned: await this.#takeCode(link) });
    });

  // Say yes to the invitation: let its verifier ask, and tell it that this phone was invited.
  accept = async () => {
    const { invited } = this.#snapshot;
    if (!invited) return;
    await this.#run(async () => {
      this.#takenUp = { ...this.#takenUp, [invited.verifierId]: await takeUp(invited.code, this.#phone.deviceId) };
      await this.#keep.write("taken-up", this.#takenUp);
      await this.#invite(null);
    });
    await this.setConsent(invited.verifierId, true);
  };
  turnDown = () => this.#run(() => this.#invite(null));

  // ---- what the owner keeps to themselves ----

  addPrivatePlace = (name: string, at: Point) => {
    const { privacy } = this.#snapshot;
    return this.#savePrivacy({ ...privacy, places: [...privacy.places, privatePlace(crypto.randomUUID(), name, at)] });
  };
  removePrivatePlace = (id: string) => {
    const { privacy } = this.#snapshot;
    return this.#savePrivacy({ ...privacy, places: privacy.places.filter((p) => p.id !== id) });
  };
  setQuiet = (quiet: Quiet | null) => this.#savePrivacy({ ...this.#snapshot.privacy, quiet });

  // Stop recording until a time, or start again with 0.
  pause = (until: number) => this.#saveSettings({ ...this.#snapshot.settings, pausedUntil: until });

  setAskFirst = (verifierId: string, first: boolean) => {
    const others = this.#snapshot.settings.askFirst.filter((id) => id !== verifierId);
    return this.#saveSettings({ ...this.#snapshot.settings, askFirst: first ? [...others, verifierId] : others });
  };

  // Be counted in anonymous headcounts, or not. The server hears of it at the next poll.
  setCounted = (counted: boolean) => {
    this.#member.refused = false;
    if (!counted) this.#headcounts?.leaveAll();
    return this.#saveSettings({ ...this.#snapshot.settings, counted });
  };
  countMe = (headcountId: string) => this.#headcounts?.agree(headcountId);
  leaveOut = (headcountId: string) => this.#headcounts?.leaveOut(headcountId);

  readLog = () => this.#run(() => this.#readLog());

  // Everything there is about this phone's owner, for them to save as a file: what this
  // phone keeps, and what the server has. `whole` is false if the server couldn't say.
  keepsake = async (): Promise<{ file: object; whole: boolean }> => {
    const none: PhoneDataJson | "nothing" = "nothing";
    const onServer = await ownRequest<PhoneDataJson>(this.#call, this.#phone, "data", this.#serverTime).then((data) => data ?? none, () => undefined);
    const file = keepsake(this.#phone.deviceId, now(), this.#phone.state, this.#guard.state, this.#snapshot.privacy, this.#snapshot.log, onServer);
    return { file, whole: onServer !== undefined };
  };

  // Let a verifier ask, or stop it. QueryGuard goes by it at once; the server is told as
  // soon as it can be reached.
  setConsent = (verifierId: string, allow: boolean) =>
    this.#run(async () => {
      this.#guard.consent(verifierId, allow, now());
      await this.#saveGuard();
      this.#refusedChoices.delete(verifierId);
      if (!allow) {
        await this.#nameNoMore(verifierId);
        this.#set({
          questions: this.#snapshot.questions.map((q) =>
            q.status === "open" && q.query.verifierId === verifierId ? { ...q, status: "closed", note: "Closed when you stopped this verifier." } : q,
          ),
        });
      }
      try {
        await this.#register();
        await this.#tellChoices();
      } catch (error) {
        this.#offline(error);
      }
      await this.#ruleOpen();
    });

  // Accept the authorizer the server has now, by the key the owner was shown. The next
  // poll fetches its rules.
  acceptAuthorizer = (authorizer: string) =>
    this.#run(async () => {
      this.#guard.trust(authorizer);
      await this.#saveGuard();
      this.#offered = undefined;
      this.#refusedChoices.clear();
      await this.#poll();
    });

  dismissNotice = () => this.#set({ notice: null });

  setAutoAnswer = (autoAnswer: boolean) => this.#saveSettings({ ...this.#snapshot.settings, autoAnswer });
  setAccuracy = (accuracy: Accuracy) => this.#saveSettings({ ...this.#snapshot.settings, accuracy });
  setAwake = (awake: boolean) => this.#saveSettings({ ...this.#snapshot.settings, awake });
  setLies = (lies: boolean) => this.#saveSettings({ ...this.#snapshot.settings, lies });
  setTravel = (travel: Travel) => this.#saveSettings({ ...this.#snapshot.settings, travel });

  setMode = (mode: Mode) => {
    this.#useMode(mode);
    return this.#saveSettings({ ...this.#snapshot.settings, mode });
  };

  // Send the simulated phone towards a spot, at the chosen travel speed.
  moveTo = (lat: number, lon: number) => {
    const to = { lat, lon };
    const trip = { from: this.#simulatedPosition(), to, startedMs: Date.now(), speed: TRAVEL_SPEED[this.#snapshot.settings.travel] };
    this.#trip = trip;
    this.#set({ here: this.#simulatedPosition() });
    void this.#keep.write("trip", trip);
    // GPS reports a new position at once. If a jump waited for the timer, one there and back
    // within ten seconds would leave no trace.
    if (this.#snapshot.settings.travel === "jump") void this.#run(() => this.#record());
    return this.#saveSettings({ ...this.#snapshot.settings, simulated: to });
  };

  // Ask the server for questions now, and wait until they are dealt with.
  checkNow = () => this.#run(() => this.#poll());

  // Switch the phone off: nothing is recorded, asked or answered any more.
  stop = async () => {
    for (const timer of this.#timers) clearInterval(timer);
    this.#headcounts?.stop();
    window.removeEventListener("hashchange", this.#codeInAddress);
    this.#gps?.stop();
    await this.#queue;
  };

  // Delete this phone for good. On the server first, since only its key can ask for that,
  // and then its keys and history here. If the server can't be asked nothing is deleted,
  // unless the owner wants it forgotten here all the same.
  forget = async (onlyHere = false): Promise<void> => {
    let failed: unknown;
    await this.#run(async () => {
      try {
        const nothing: ErasedJson = { ok: true, permissions: 0, batches: 0, answers: 0, until: null };
        const erased = onlyHere ? null : ((await ownRequest<ErasedJson>(this.#call, this.#phone, "erase", this.#serverTime)) ?? nothing);
        await this.#keep.wipe();
        this.#set({ phase: "forgotten", erased });
      } catch (error) {
        failed = error;
      }
    });
    if (failed) throw failed;
    await this.stop();
  };

  // ---------------- helpers ----------------

  #useMode(mode: Mode) {
    if (mode === "gps") {
      if (!("geolocation" in navigator)) {
        this.#set({ gpsProblem: "This browser can't share its location." });
        return;
      }
      this.#gps ??= new Gps(
        {
          fix: (fix) => {
            const first = this.#gpsFix === null;
            this.#fixed(fix);
            if (first) void this.#run(() => this.#record()); // the timer's next turn may be ten seconds away
          },
          problem: (denied) =>
            this.#set({
              gpsProblem: denied
                ? "Location access is off for this page. Allow it in the browser to record real readings."
                : "No GPS fix right now. Readings go on when one arrives.",
            }),
        },
        navigator.geolocation,
      );
      this.#gps.start();
      this.#motion.start();
      this.#set({ fix: this.#gpsFix });
    } else {
      this.#gps?.stop();
      this.#motion.stop();
      this.#gpsFix = null;
      this.#set({ fix: null, gpsProblem: null, here: this.#simulatedPosition() });
    }
  }

  async #saveSettings(settings: Settings) {
    this.#set({ settings });
    await this.#keep.write("settings", settings);
  }

  #keepBack(privacy: Privacy) {
    this.#phone.keepBack(hides(privacy, new Date().getTimezoneOffset()));
  }

  // In force at once, for the questions already waiting too.
  #savePrivacy(privacy: Privacy): Promise<void> {
    return this.#run(async () => {
      this.#keepBack(privacy);
      this.#set({ privacy });
      await this.#keep.write("privacy", privacy);
      await this.#ruleOpen();
    });
  }

  async #saveGuard() {
    await this.#keep.write("guard", this.#guard.state);
    this.#set({ rules: rulesOf(this.#guard, now()) });
  }

  async #saveState() {
    await this.#history.save(this.#phone.state);
    this.#counts();
  }

  #counts() {
    const { open, unsent, batches, places } = this.#phone.state;
    const codes = batches.flatMap((b) => (b.code ? [{ zoneId: b.code.zoneId, at: b.code.slot * SLOT_SECONDS }] : [])).sort((a, b) => b.at - a.at);
    const lowBatches = batches
      .filter((b) => assess(b.integrity).level === "low")
      .map((b) => ({ tFrom: b.tFrom, tTo: b.tTo }))
      .sort((a, b) => a.tFrom - b.tFrom);
    this.#set({ open: open.length, unsent: unsent.length, kept: batches.length, lowBatches, codes, places: places?.places.length ?? 0 });
  }

  async #log(entry: Omit<LogEntry, "at">) {
    const log = [{ ...entry, at: now() }, ...this.#snapshot.log].slice(0, MAX_LOG);
    this.#set({ log });
    await this.#keep.write("log", log);
  }
}
