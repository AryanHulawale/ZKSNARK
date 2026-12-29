// What can go wrong: a word for the program, and a sentence for whoever reads its log.

import { reasonText, sentence } from "../../../apps/web/src/shared/format.ts";

export class QueryGuardError extends Error {
  readonly reason: string;
  readonly status: number | null; // of the server's answer, if that is where it went wrong

  constructor(reason: string, message: string, status: number | null = null) {
    super(message);
    this.name = "QueryGuardError";
    this.reason = reason;
    this.status = status;
  }
}

// What an answer other than a good one means.
export function problemIn(status: number, body: { reason?: unknown } | null, requestId: string | null): QueryGuardError {
  const reason = body?.reason;
  if (typeof reason === "string") return new QueryGuardError(reason, sentence(reasonText(reason)), status);
  if (status === 401) return new QueryGuardError("bad-token", "The server doesn't take this token. The admin can make a new one for the account.", status);
  if (status === 404) return new QueryGuardError("not-found", "The server has nothing by that name.", status);
  if (status === 429) return new QueryGuardError("too-many-requests", "The server is asked too often. Try again in a minute.", status);
  return new QueryGuardError("server-error", `The server answered with HTTP ${status}${requestId ? `, for request ${requestId}` : ""}. Its log may say more.`, status);
}
