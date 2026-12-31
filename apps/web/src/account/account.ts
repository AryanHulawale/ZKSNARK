// Signed in on the public website, or not. What the password is turned into, and why the
// server can't use what it keeps, is in account.ts of the core.
//
// Signing in puts this person's keys in this browser and brings it into the organisation's
// space; signing out takes both away again. Either loads the page anew, so that nothing of
// the one is left running in the other.

import { useEffect, useSyncExternalStore } from "react";
import { keysFor, newPassword, openVault, passwordProblem, plainName, type Me, type SignedIn, type UsersJson, type Vault } from "#core/account.ts";
import { generateDeviceKeyPair, keysFromPair } from "#core/device.ts";
import { draftFrom, type Draft } from "#core/draft.ts";
import { keyTextOf, newKeyText, pairFromText } from "#core/keyText.ts";
import type { AccountJson, RegistryJson } from "#core/wire.ts";
import { KEY } from "../admin/recovery.ts";
import { api, httpProblem, overNetwork, type Reply } from "../shared/http.ts";
import { useServer } from "../shared/server.ts";
import { currentSpace, enterSpace, inThisBrowser, leaveSpace } from "../shared/space.ts";
import { needSecurePage, openStorage, storageIn } from "../shared/storage.ts";
import { TOKEN } from "../verifier/token.ts";

// ---------------- who is signed in ----------------

type State = { me: Me | null | undefined }; // undefined until the server has said

let state: State = { me: undefined };
let asked: Promise<void> | undefined;
const listeners = new Set<() => void>();

function set(me: Me | null): void {
  state = { me };
  listeners.forEach((listener) => listener());
}

// Asked once for each page. Only somebody in an organisation can be signed in.
export function whoAmI(): Promise<void> {
  if (!currentSpace()) set(null);
  else {
    asked ??= overNetwork<{ me: Me | null }>("GET", "/api/account/me").then(
      ({ status, body }) => set(status === 200 && body.me?.space === currentSpace() ? body.me : null),
      () => void (asked = undefined), // the server is away: asked again next time
    );
    return asked;
  }
  return Promise.resolve();
}

export const currentMe = () => state.me;

export function useMe(): Me | null | undefined {
  const { back } = useServer(); // the server is there again
  useEffect(() => void whoAmI(), [back]);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => state.me,
  );
}

// ---------------- requests ----------------

const send = <T>(what: string, body: object = {}) => overNetwork<T>("POST", `/api/account/${what}`, { body });

function sure<T>({ status, body }: Reply<T | { message?: string }>): T {
  if (status === 200 || status === 201) return body as T;
  throw new Error((body as { message?: string } | null)?.message ?? httpProblem(status));
}

// ---------------- coming in ----------------

const homeOf = ({ role }: Me) => (role === "admin" ? "/admin" : "/verifier");

// Puts the keys where the screens look for them, and goes there.
async function comeIn(me: Me, vault: Vault, rest?: Map<string, unknown>): Promise<void> {
  if (vault.role === "admin") {
    const storage = storageIn("queryguard-admin", me.space);
    await storage.writeAll(new Map<string, unknown>([[KEY, await pairFromText(vault.key)], ...(rest ?? [])]));
  } else {
    const storage = storageIn("queryguard-verifier", me.space);
    await storage.writeAll(new Map<string, unknown>([[vault.verifierId, await pairFromText(vault.key)], [TOKEN, vault.token]]));
  }
  sessionStorage.removeItem(TOKEN);
  enterSpace(me.space);
  location.assign(homeOf(me));
}

export async function signIn(name: string, password: string): Promise<void> {
  needSecurePage();
  const keys = await keysFor(name, password);
  const { me, vault } = sure(await send<SignedIn>("sign-in", { name: plainName(name), auth: keys.auth }));
  await comeIn(me, await openVault(me.name, keys, vault));
}

// A new organisation, with this person as its admin. The zones and limits they have made in
// this browser come along, ready to be published. Verifiers don't: each needs an account there.
export async function signUp({ name, password, organisation }: { name: string; password: string; organisation: string }): Promise<void> {
  needSecurePage();
  const problem = passwordProblem(password, name);
  if (problem) throw new Error(problem);
  const vault: Vault = { role: "admin", key: (await keyTextOf(await generateDeviceKeyPair(true)))! };
  const { me } = sure(await send<SignedIn>("sign-up", { name: plainName(name), organisation: organisation.trim(), ...(await newPassword(name, password, vault)) }));
  await comeIn(me, vault, await fromThisBrowser().catch(() => new Map()));
}

async function fromThisBrowser(): Promise<Map<string, unknown>> {
  if (!inThisBrowser()) return new Map();
  const here = openStorage("queryguard-admin");
  const [{ body }, saved, industry] = await Promise.all([
    api<RegistryJson>("GET", "/api/registry"),
    here.read<{ draft: Draft }>("draft"),
    here.read<string>("industry"),
  ]);
  const draft = saved?.draft ?? draftFrom(body.registry, body.superseded);
  return draft.zones.length === 0 ? new Map() : new Map<string, unknown>([["draft", { last: 0, draft: { ...draft, verifiers: [] } }], ["industry", industry]]);
}

// ---------------- going out ----------------

// The keys go. The people a dashboard asks about, and its rounds, stay in this browser for
// the next time: the server doesn't have them.
export async function signOut(): Promise<void> {
  const [me, space] = [state.me, currentSpace()];
  await send("sign-out").catch(() => undefined); // also without a connection: the keys are what counts
  if (space) {
    await storageIn("queryguard-admin", space).write(KEY, undefined);
    const desk = storageIn("queryguard-verifier", space);
    await desk.write(TOKEN, undefined);
    if (me?.verifierId) await desk.write(me.verifierId, undefined);
  }
  sessionStorage.removeItem(TOKEN);
  leaveSpace();
  location.assign("/account");
}

// For a phone or a screen that came in by a link, and never signed in.
export function leave(): void {
  leaveSpace();
  location.assign("/");
}

// ---------------- passwords ----------------

// This person's own keys, which takes their password.
async function ownVault(password: string): Promise<{ me: Me; auth: string; vault: Vault }> {
  const { me } = state;
  if (!me) throw new Error("Sign in first.");
  const keys = await keysFor(me.name, password);
  const { vault } = sure(await send<{ vault: string }>("vault", { auth: keys.auth }));
  return { me, auth: keys.auth, vault: await openVault(me.name, keys, vault) };
}

export async function changePassword(before: string, password: string): Promise<void> {
  const problem = passwordProblem(password, state.me?.name ?? "");
  if (problem) throw new Error(problem);
  const { me, auth, vault } = await ownVault(before);
  const next = await newPassword(me.name, password, vault);
  sure(await send("password", { auth, newAuth: next.auth, vault: next.vault }));
}

export async function deleteOrganisation(password: string): Promise<void> {
  const { auth } = await ownVault(password);
  sure(await send("organisation/delete", { auth }));
  await signOut();
}

// ---------------- the users of an organisation ----------------

export const fetchUsers = async () => sure(await overNetwork<UsersJson>("GET", "/api/account/users")).users;

export const isFree = async (name: string) => sure(await send<{ free: boolean }>("users/free", { name: plainName(name) })).free;

// Another admin signs with the same key, which only an admin's password opens.
export const adminVault = async (ownPassword: string) => (await ownVault(ownPassword)).vault;

// A verifier's token is new, and so is its key: made here, for them to have in any browser.
export async function verifierVault(verifierId: string, token: string): Promise<{ vault: Vault; publicKey: string }> {
  const key = await newKeyText();
  const { publicKey } = await keysFromPair(await pairFromText(key));
  const { status } = await api<AccountJson>("POST", "/api/me/key", { headers: { authorization: `Bearer ${token}` }, body: { publicKey } });
  if (status !== 200) throw new Error(httpProblem(status));
  return { vault: { role: "verifier", verifierId, token, key }, publicKey };
}

export async function giveAccount(what: "add" | "reset", name: string, password: string, vault: Vault): Promise<void> {
  const given = { name: plainName(name), ...(await newPassword(name, password, vault)) };
  if (what === "reset") sure(await send("users/reset", given));
  else sure(await send("users", { ...given, role: vault.role, verifierId: vault.role === "verifier" ? vault.verifierId : null }));
}

export const removeUser = async (name: string) => void sure(await send("users/remove", { name }));
