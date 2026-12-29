// How each verifier stands with the authorizer, and what waits for the authorizer to act.

import { sameCredential } from "#core/draft.ts";
import type { Credential } from "#core/registry.ts";
import type { AccountJson } from "#core/wire.ts";

export type Stands =
  | "closed" // its token opens nothing any more
  | "no-key" // it hasn't signed in yet
  | "waiting" // its key was never approved
  | "new-key" // it signs with another key than the approved one
  | "expired"
  | "unpublished" // approved, or changed, in the draft
  | "stopping" // approved until the draft is published
  | "approved";

type Account = Pick<AccountJson, "publicKey" | "verifierId" | "closedAt">;

export function standsAs({ publicKey, closedAt }: Account, draft: Credential | undefined, published: Credential | undefined, now: number): Stands {
  if (closedAt !== null && !(published && !draft)) return "closed";
  if (!draft) return published ? "stopping" : publicKey ? "waiting" : "no-key";
  if (publicKey && publicKey !== draft.publicKey) return "new-key";
  if (draft.expiresAt <= now) return "expired";
  return sameCredential(draft, published) ? "approved" : "unpublished";
}

// How many keys there are that nobody has approved.
export function waitingFor(accounts: readonly Account[], credentials: readonly Credential[]): number {
  return accounts.filter((a) => a.closedAt === null && a.publicKey && credentials.find((c) => c.verifierId === a.verifierId)?.publicKey !== a.publicKey).length;
}
