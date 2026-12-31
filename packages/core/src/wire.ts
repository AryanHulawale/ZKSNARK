// The JSON the HTTP API speaks, shared by the API server, the phone app, the verifier
// dashboard and the admin console. Big integers (nonces) travel as decimal strings.

import type { QueryJson, RefusalReason, RootProof } from "./protocol.ts";
import type { SignedCommitment } from "./commitment.ts";
import type { Assurance } from "./integrity.ts";
import type { AuditEntry, AuditHead } from "./audit.ts";
import type { Shape } from "./geo.ts";
import type { Mark, SignedHeadcount } from "./headcount.ts";
import type { LoggedJson } from "./log.ts";
import type { SignedRegistry } from "./registry.ts";
import type { OpenedCode } from "./siteCode.ts";

export type { Assurance } from "./integrity.ts";

// "denied": the proof verified, but the assurance gate didn't accept the evidence behind it.
// "refused": QueryGuard, on the phone, refused the question and said why.
export type QueryState = "waiting" | "proved" | "denied" | "refused" | "no-proof";

// How far an area that is asked about may reach from its middle. Whatever a verifier asks,
// the answer is about a registered zone. Under 10 m a circle is smaller than GPS error; the
// largest zone there can be is MAX_SHAPE_METRES (registry.ts).
export const RADIUS_METRES = { min: 10, max: 1_000_000 } as const;

// A question as the dashboard sends it, signed by the verifier's key. The server knows
// the verifier from its token, and works out the question's id for itself.
export type AskRequest = Omit<QueryJson, "queryId" | "verifierId" | "seq">;

// What ties proofs to a phone: the phone's public key (its id is derived from it) and the
// commitments it signed, with their integrity counts, for the batches the proofs are from
// (each once, however many proofs it is behind). With them come the phone's signed
// commitments for the batches the gate referred to: the fresh batch behind a step-up, a
// batch rated LOW that denied the answer, and the one that holds the site code.
export type Evidence = {
  publicKey: string;
  commitments: SignedCommitment[];
  stepUp: SignedCommitment | null;
  taintedBy: SignedCommitment | null;
  site: { code: OpenedCode; commitment: SignedCommitment } | null;
};

// What became of a question. A proof for each part of it comes with the registered zone
// they are about, what the assurance gate made of them, and the evidence for both, so the
// verifier can check it all; `edition` is the version of the rules it was judged by. The
// zone is only its numbers, which are what a proof covers: the verifier takes its name from
// the rules the authorizer signed. The proofs' public inputs aren't here either: the
// verifier works them out, since nobody else's word for them would count.
export type Answer = {
  state: QueryState;
  answeredAt: number | null;
  answeredZone: Shape | null;
  refusal: RefusalReason | null;
  proofs: RootProof[] | null;
  assurance: Assurance | null;
  edition: number | null;
  evidence: Evidence | null;
  logged: AuditHead | null; // the question's entry in the audit log, named as soon as it is asked; null for old ones
};

// A question and its answer as its verifier sees them.
export type ResultJson = QueryJson & Answer;

export type ConsentView = { verifierId: string; granted: boolean; time: number; invite?: string };
// `registryVersion` tells a phone, and a dashboard below, when there is a new edition to fetch.
// `headcounts` are the open ones of the verifiers the phone allows, each with how many phones
// could be counted in it; `member` is the number the server has for this phone.
export type InboxJson = {
  queries: QueryJson[];
  consents: ConsentView[];
  registryVersion: number | null;
  headcounts: OpenHeadcount[];
  member: string | null;
};
export type OpenHeadcount = SignedHeadcount & { phones: number };

// A headcount as the dashboard sends it, signed by the verifier's key. As with a question, the
// server knows the verifier from its token, and works out the id for itself.
export type HeadcountRequest = Omit<SignedHeadcount, "headcountId" | "verifierId">;

// A headcount as its verifier sees it. While it is open nothing shows. After that `count` is
// "at least this many phones", or null if they were too few to say.
export type HeadcountView = SignedHeadcount & {
  state: "open" | "closed";
  phones: number;
  entriesRoot: string; // of the server's list
  edition: number; // the version of the rules it was asked under
  count: number | null;
};
// With one mark for each phone counted, to check against `entriesRoot`; null with the count.
export type HeadcountResult = HeadcountView & { marks: Mark[] | null };
// A verifier's headcounts, newest first, and how much of its organisation's daily limit on
// them is used.
export type HeadcountsJson = { headcounts: HeadcountView[]; used: number; budget: number; nextAt: number | null };
export type EntriesJson = { entries: string[] };

// The rules in force, and who signs them. `superseded` is the last edition of an
// authorizer since replaced, until the new one publishes: only for its console to start
// from.
export type RegistryJson = { authorizer: string | null; registry: SignedRegistry | null; superseded: SignedRegistry | null };
// One edition, whether or not it is still in force, and who signed it.
export type EditionJson = { authorizer: string; registry: SignedRegistry };

// The phones that let a verifier ask, how much of its budget with each is used, and which of
// its invitations the phone took up, if any (invite.ts).
export type PhonesJson = {
  budget: number;
  devices: { deviceId: string; since: number; used: number; nextAt: number | null; invite: string | null }[];
  registryVersion: number | null;
};

// A verifier's account. `publicKey` is the key its dashboard sent in; the registry says
// which key is approved, until when.
export type AccountJson = {
  verifierId: string;
  name: string;
  organisation: string;
  createdAt: number;
  publicKey: string | null;
  keyAt: number | null;
  closedAt: number | null; // since when its token opens nothing any more
};

// A verifier's webhook (hooks.ts), as the verifier sees it: when it was last tried and what
// came of it, since when nothing has got through, and how many messages are waiting.
export type HookView = {
  url: string;
  madeAt: number;
  lastAt: number | null;
  lastResult: string | null; // the status of the answer, such as "200", or what went wrong
  failingSince: number | null;
  stoppedAt: number | null; // it gets nothing any more, until a test message works or it is set again
  waiting: number;
};
export type HookJson = { hook: HookView | null };
export type HookProblem = "bad-address" | "not-https" | "private-address";
export type HookSetJson = { ok: true; hook: HookView; secret: string } | { ok: false; reason: HookProblem };

// A verifier's questions, newest first. `next` is what to ask for the ones before them with
// (`before`), if there are any.
export type QueriesJson = { queries: ResultJson[]; next: string | null };

// Where the pictures under the maps come from, if from anywhere, and whose they are.
export type MapJson = { url: string | null; credit: string };

// Whether becoming the admin from here takes a setup code.
export type SetupJson = { needsCode: boolean };

// The door that lets phones on the same network in: null while it is shut.
export type DoorJson = { open: { addresses: string[]; fingerprint: string; visitors: number } | null };

export type AuditJson = { entries: AuditEntry[] };

// What the log says about one question; null until a signed head covers how it ended.
export type LoggedAnswerJson = { logged: LoggedJson | null };

// Everything the server has about a phone, for its owner: whom it lets ask, or no longer;
// the number it is counted by; the seals of its batches, which say nothing about where it
// was; every question about it, with the answer; and what the audit log says about it.
export type PhoneDataJson = {
  deviceId: string;
  publicKey: string;
  takenAt: number;
  permissions: ConsentView[];
  member: string | null;
  batches: (SignedCommitment & { receivedAt: number; keptUntil: number })[];
  questions: (ResultJson & { keptUntil: number })[];
  log: AuditEntry[];
};

// What erasing a phone deleted, and how many answers about it are kept, until when.
export type ErasedJson = { ok: true; permissions: number; batches: number; answers: number; until: number | null };

// `root` names the batch a reason is about.
export type Refusal = { ok: false; reason: string; problem?: string; root?: string };

// On a public website each visitor has a server of their own (apps/api/src/spaces.ts), named
// by this cookie: 128 random bits, base64url.
export const SPACE_COOKIE = "qg_organisation";
export const SPACE = /^[A-Za-z0-9_-]{22}$/;
