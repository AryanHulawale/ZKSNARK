// The authorizer's side in this browser: the key that signs the registry, the draft of the
// next edition, and the last head of the audit log this browser checked. Another browser goes
// on with the same key if it has the recovery file (recovery.ts), or takes over with a key of
// its own.

import type { AuditEntry, AuditHead } from "#core/audit.ts";
import type { DeviceKeys } from "#core/device.ts";
import { draftFrom, movedOnto, nextEdition, type Draft } from "#core/draft.ts";
import type { LogJson } from "#core/log.ts";
import { adminMessage } from "#core/protocol.ts";
import { signRegistry, verifyRegistry, type SignedRegistry } from "#core/registry.ts";
import type { AuditJson, EditionJson, Refusal, RegistryJson, SetupJson } from "#core/wire.ts";
import { INDUSTRIES, type IndustryId } from "../industries/list.ts";
import { reasonText } from "../shared/format.ts";
import { api, get, type Reply } from "../shared/http.ts";
import * as keyring from "../shared/keyring.ts";
import { hosted } from "../shared/space.ts";
import { needSecurePage, openStorage } from "../shared/storage.ts";
import { serverNow, syncClock } from "../shared/time.ts";
import { KEY } from "./recovery.ts";

export const storage = openStorage("queryguard-admin");
const { read, write } = storage;

export const loadKeys = () => keyring.loadKeys(storage, KEY);

// Make this browser's key the authorizer's. On the server's own computer that takes no code.
// The key is saved before it is sent, so the server can't end up trusting a key nobody has.
// Returns what went wrong, if anything. (On the public website an account takes the place
// of a recovery file.)
export async function takeOver(code?: string): Promise<string | undefined> {
  const { publicKey } = await keyring.loadOrMakeKeys(storage, KEY, { copyable: !hosted });
  const { status, body } = await api<Partial<Refusal> | null>("POST", "/api/admin/claim", { body: { code: code?.trim(), publicKey } });
  if (status !== 200) return code === undefined ? "The server wants a setup code." : `The code wasn't accepted: ${reasonText(body?.reason)}.`;
  await write("audit-head", undefined); // a fresh start: this server's log may be a new one
  return undefined;
}

// Only for a server inside this browser: everything it has goes, and it is new again.
export async function startOver(): Promise<void> {
  await openStorage("queryguard-server").wipe();
  await storage.wipe();
}

export type Opened =
  | { at: "setup"; current: string | null; needsCode: boolean } // `current`: the key of the authorizer this server has now
  | { at: "ready"; keys: DeviceKeys; rules: RegistryJson };

// Two calls at once (React asks twice in development) open it once.
let opening: Promise<Opened> | undefined;
export const openAuthorizer = () => (opening ??= reallyOpen().finally(() => (opening = undefined)));

// Whether this browser is the authorizer. A new server run on this computer has none yet:
// whoever opens the console, or starts the demo, first is it.
async function reallyOpen(): Promise<Opened> {
  needSecurePage();
  await syncClock();
  let [keys, rules, { needsCode }] = await Promise.all([loadKeys(), get<RegistryJson>("/api/registry"), get<SetupJson>("/api/admin/setup")]);
  if (rules.authorizer === null && !needsCode && (await takeOver()) === undefined) {
    [keys, rules] = await Promise.all([loadKeys(), get<RegistryJson>("/api/registry")]);
  }
  if (!keys || rules.authorizer !== keys.publicKey) return { at: "setup", current: rules.authorizer, needsCode };
  // The next edition is made from this one, so it has to be the one this browser signed.
  if (rules.registry && !(await verifyRegistry(keys.publicKey, rules.registry))) {
    throw new Error(
      "The rules on this server weren't signed by this browser, so they weren't loaded, and phones will refuse them. Find out what happened to the server before you publish anything.",
    );
  }
  return { at: "ready", keys, rules };
}

export const lastEdition = (rules: RegistryJson) => (rules.registry ?? rules.superseded)?.version ?? 0;

export const fetchLog = () => get<LogJson>("/api/log");

// Sign a draft as the edition after the one in force, and publish it. Each edition names the
// key the server signs its log with, so that everyone can check the log by it: the server's
// word the first time, and the same key from then on.
export async function publishEdition(keys: DeviceKeys, draft: Draft, rules: RegistryJson): Promise<SignedRegistry> {
  const logKey = rules.registry?.logKey ?? (await fetchLog()).key;
  const edition = await signRegistry(keys, nextEdition(draft, lastEdition(rules), serverNow(), logKey));
  const { status, body } = await api<Partial<Refusal> | null>("POST", "/api/registry", { body: edition });
  if (status !== 200) throw new Error(body?.problem ?? `It wasn't published: ${reasonText(body?.reason)}.`);
  return edition;
}

// A request to the admin API, signed with the authorizer's key.
export async function adminApi<T>(keys: DeviceKeys, method: "GET" | "POST", url: string, body?: unknown): Promise<Reply<T>> {
  const time = serverNow();
  const signature = await keys.sign(adminMessage(method, url, time, body));
  return api<T>(method, url, { body, headers: { "x-qg-time": String(time), "x-qg-signature": signature } });
}

// The whole audit log, a page at a time.
export async function fetchAudit(keys: DeviceKeys): Promise<AuditEntry[]> {
  const log: AuditEntry[] = [];
  for (let last = 0; ; ) {
    const { status, body } = await adminApi<AuditJson>(keys, "GET", `/api/admin/audit?after=${last}`);
    if (status !== 200) throw new Error(`The server didn't send its audit log (HTTP ${status}).`);
    log.push(...body.entries);
    const reached = body.entries[body.entries.length - 1]?.seq ?? last;
    if (reached <= last) return log; // the end, or a page out of order, which the check reports
    last = reached;
  }
}

export const seenHead = () => read<AuditHead>("audit-head");
export const rememberHead = (head: AuditHead) => write("audit-head", head);

// What a draft starts from.
export const startOf = (rules: RegistryJson): Draft => draftFrom(rules.registry, rules.superseded);

// The draft is kept with the number of the edition it was started from.
export const saveDraft = (last: number, draft: Draft) => write("draft", { last, draft });

// The changes made so far, or else the edition in force to start from. If an edition came out
// since (a demo's, or one from another browser with this key), they are moved onto that.
export async function currentDraft(rules: RegistryJson): Promise<Draft> {
  const saved = await read<{ last: number; draft: Draft }>("draft");
  const [last, start] = [lastEdition(rules), startOf(rules)];
  if (!saved || saved.last > last) return start; // the server was put back to before that
  if (saved.last === last) return saved.draft;
  const before = saved.last === 0 ? null : await get<EditionJson>(`/api/registry/${saved.last}`);
  const own = before?.authorizer === rules.authorizer;
  return movedOnto(saved.draft, draftFrom(own ? before.registry : null, before?.registry ?? null), start);
}

// The industry this server was last set up for, for the words that go with it.
export const saveIndustry = (id: IndustryId) => write("industry", id);
export async function savedIndustry(): Promise<IndustryId | undefined> {
  const saved = await read<string>("industry");
  return INDUSTRIES.find(({ id }) => id === saved)?.id;
}
