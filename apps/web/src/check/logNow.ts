// What the log a receipt shows has come to since: does this server still keep it, with
// everything that was in it when the receipt was saved?

import { follow, type LogJson, type SignedHead } from "#core/log.ts";

export type LogNow = "same" | "changed" | "elsewhere" | "unclear";

// `head` is the receipt's, `offered` is this server's log today, and `logKey` is the key
// that the receipt's rules name.
export async function logNow(head: SignedHead, offered: LogJson, logKey: string | undefined, now: number): Promise<LogNow> {
  const found = await follow({ key: logKey ?? "", head, since: head.time }, offered, logKey, now);
  if (found.ok) return "same";
  if (found.problem === "rewritten") return "changed";
  return found.problem === "other-key" || found.problem === "no-key" ? "elsewhere" : "unclear";
}
