// Invitations: how a verifier learns whose phone it is asking.
//
// A phone's id says nothing about its owner, so a dashboard with thirty phones needs to be told
// which is whose. It makes a random code for each person and hands it over as a link. The phone
// that opens the link lets the verifier ask, and names the invitation in that signed
// permission: with a hash of the code, which says which invitation it was, and a hash of the
// code and the phone, which only somebody with the code can make.
//
// The server passes both on. It can't work out the code, so it can't put another phone in the
// place of the one that was invited, and it never hears a name: names stay in the dashboard.

import { digestId, randomBytes, toBase64url } from "./bytes.ts";

export type Invite = { verifierId: string; code: string };

const TAKEN = /^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}$/;

export const newCode = () => toBase64url(randomBytes(16));

// The code comes after the #, so opening the link never sends it to a server. `page` is the
// phone screen's address, which on the public website has the space in it.
export const inviteLink = (page: string, { verifierId, code }: Invite) => `${page}${page.includes("#") ? "&" : "#"}invite=${verifierId}.${code}`;

export function inviteFrom(text: string): Invite | undefined {
  const found = /[#&]invite=([a-z0-9][a-z0-9-]{2,39})\.([A-Za-z0-9_-]{22})$/.exec(text.trim());
  return found ? { verifierId: found[1], code: found[2] } : undefined;
}

// ---------------- what a phone says about the one it took up ----------------

export const isTaken = (invite: string) => TAKEN.test(invite);

export async function takeUp(code: string, deviceId: string): Promise<string> {
  return `${await idOf(code)}.${await hashOf("phone", code, deviceId)}`;
}

// Which code the phone took up, out of these by their ids; undefined if none of them, or if it
// isn't this phone's doing.
export async function takenBy(invite: string, deviceId: string, codes: ReadonlyMap<string, string>): Promise<string | undefined> {
  const code = codes.get(invite.split(".")[0]);
  return code && (await takeUp(code, deviceId)) === invite ? code : undefined;
}

export const idOf = async (code: string) => (await hashOf("code", code)).slice(0, 16);
const hashOf = (...parts: string[]) => digestId(new TextEncoder().encode(["queryguard/invite/v1", ...parts].join("\n")));
