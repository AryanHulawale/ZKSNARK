// On the public website every visitor has a space: a server of their own, named by a cookie
// (apps/api/src/spaces.ts). A link with the name after its # brings another device in.
// On a computer that runs its own server there are no spaces.

import { randomBytes, toBase64url } from "#core/bytes.ts";
import { SPACE, SPACE_COOKIE } from "#core/wire.ts";

export const hosted = import.meta.env?.VITE_HOSTED === "1"; // set by scripts/vercel.ts

const KEEP_SECONDS = 30 * 86400;

export function currentSpace(): string | undefined {
  const found = document.cookie.split("; ").find((c) => c.startsWith(`${SPACE_COOKIE}=`))?.slice(SPACE_COOKIE.length + 1);
  return found && SPACE.test(found) ? found : undefined;
}

export function enterSpace(space: string): void {
  const secure = location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${SPACE_COOKIE}=${space}; path=/; max-age=${KEEP_SECONDS}; samesite=lax${secure}`;
}

export const newSpace = () => toBase64url(randomBytes(16));

export const spaceLink = (screen: string) => `${location.origin}${screen}#space=${currentSpace()}`;

// The space a link leads to, and what is left of its hash without it.
export function spaceInHash(hash: string): { space: string; rest: string } | undefined {
  const found = /^#space=([A-Za-z0-9_-]{22})(?:&(.*))?$/.exec(hash);
  return found ? { space: found[1], rest: found[2] ? `#${found[2]}` : "" } : undefined;
}
