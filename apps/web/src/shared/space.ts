// On the public website an organisation with an account has a space: a server of its own,
// named by a cookie (apps/api/src/spaces.ts). Signing in brings a browser into it, and so does
// a link with the name after its #, which is how a phone joins. A visitor without one has
// everything in their own browser instead (local/pageServer.ts).
// On a computer that runs its own server there are no spaces.

import { SPACE, SPACE_COOKIE } from "#core/wire.ts";
import { fact } from "./recording.ts";

export const hosted = import.meta.env?.VITE_HOSTED === "1"; // set by scripts/vercel.ts

const KEEP_SECONDS = 400 * 86400; // the longest a browser keeps one

export function currentSpace(): string | undefined {
  const found = document.cookie.split("; ").find((c) => c.startsWith(`${SPACE_COOKIE}=`))?.slice(SPACE_COOKIE.length + 1);
  return found && SPACE.test(found) ? found : undefined;
}

export function enterSpace(space: string): void {
  const secure = location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${SPACE_COOKIE}=${space}; path=/; max-age=${KEEP_SECONDS}; samesite=lax${secure}`;
}

// Whether this visitor's server runs inside the page. Entering or leaving a space loads the
// page again, so this stays as it is for as long as a page is open.
export const inThisBrowser = () => hosted && currentSpace() === undefined;

export function leaveSpace(): void {
  document.cookie = `${SPACE_COOKIE}=; path=/; max-age=0`;
}

// What an organisation's server says when this browser can't go on in it: somebody has to
// sign in again, or the organisation was deleted.
export type Trouble = "signed-out" | "no-organisation";

export const [setTrouble, useTrouble] = fact<Trouble | null>(null);

export const spaceLink = (screen: string) => `${location.origin}${screen}#space=${currentSpace()}`;

// The space a link leads to, and what is left of its hash without it.
export function spaceInHash(hash: string): { space: string; rest: string } | undefined {
  const found = /^#space=([A-Za-z0-9_-]{22})(?:&(.*))?$/.exec(hash);
  return found ? { space: found[1], rest: found[2] ? `#${found[2]}` : "" } : undefined;
}
