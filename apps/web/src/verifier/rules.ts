// The authorizer's rules, as this dashboard uses them: the edition in force, and the older
// ones that earlier answers were judged by. Every edition's signature is checked here.
//
// The server says who the authorizer is, and the dashboard shows that key's fingerprint
// for people to compare. An older edition may have been signed by an authorizer who has
// since been replaced, so this browser remembers those it has seen in charge: one signed
// by anybody else counts for nothing, whatever the server says.

import { verifyRegistry, type SignedRegistry } from "#core/registry.ts";
import type { EditionJson, RegistryJson } from "#core/wire.ts";
import { get } from "../shared/http.ts";
import { auth } from "./session.ts";
import { storage } from "./signer.ts";

export type Rules = { authorizer: string | null; registry: SignedRegistry | null; problem?: string };

const editions = new Map<string, Promise<EditionJson>>(); // by server and number: an edition never changes

const known = async () => (await storage.read<string[]>("authorizers")) ?? [];

export async function fetchRules(token: string): Promise<Rules> {
  const { authorizer, registry } = await get<RegistryJson>("/api/registry", auth(token));
  if (!registry || !authorizer) return { authorizer, registry: null };
  if (!(await verifyRegistry(authorizer, registry))) {
    return { authorizer, registry: null, problem: "The admin's signature on them doesn't match, so phones will refuse them. Tell the admin." };
  }
  const seen = await known();
  if (!seen.includes(authorizer)) await storage.write("authorizers", [...seen, authorizer]);
  return { authorizer, registry };
}

// The edition with this number, if an authorizer this browser knows signed it.
export async function fetchEdition(token: string, version: number): Promise<EditionJson | string> {
  const key = `${token} ${version}`;
  let edition = editions.get(key);
  if (!edition) {
    editions.set(key, (edition = get<EditionJson>(`/api/registry/${version}`, auth(token))));
    edition.catch(() => editions.delete(key)); // ask again next time
  }
  const { authorizer, registry } = await edition;
  if (registry.version !== version || !(await verifyRegistry(authorizer, registry))) return "The rules it was judged by aren't signed as they should be.";
  if (!(await known()).includes(authorizer)) return "The rules it was judged by were signed by an admin this browser doesn't know.";
  return edition;
}

