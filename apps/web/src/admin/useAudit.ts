// The audit log and its check. The check runs when the console opens, after publishing,
// and on request: every entry must follow the one before it, the log must still pass
// through the last entry this browser saw, and the signature that everybody else checks
// their part by must be about this very log.

import { useCallback, useEffect, useState } from "react";
import { verifyAudit, type AuditCheck, type AuditEntry, type AuditHead } from "#core/audit.ts";
import type { DeviceKeys } from "#core/device.ts";
import { follow, matchesHead, type LogProblem, type SignedHead } from "#core/log.ts";
import type { SignedRegistry } from "#core/registry.ts";
import { describe } from "../shared/http.ts";
import { serverNow } from "../shared/time.ts";
import { fetchAudit, fetchLog, rememberHead, seenHead } from "./authorizer.ts";

export type Checked = {
  entries: AuditEntry[]; // newest first
  result: AuditCheck;
  seen: AuditHead | undefined;
  signature: { head: SignedHead; problem: LogProblem | "differs" | null };
  at: number;
};
export type Audit = { checked: Checked | null; error: string | null; busy: boolean; check: () => Promise<void> };

export function useAudit(keys: DeviceKeys, registry: SignedRegistry | null): Audit {
  const [checked, setChecked] = useState<Checked | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const logKey = registry?.logKey;

  const check = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const offered = await fetchLog(); // first, so that what is read next covers it
      const [entries, seen] = [await fetchAudit(keys), await seenHead()];
      const result = await verifyAudit(entries, { seen });
      if (result.ok) await rememberHead(result.head);
      const followed = await follow(undefined, offered, logKey, serverNow());
      const problem = followed.ok ? ((await matchesHead(entries, offered.head)) ? null : "differs") : followed.problem;
      setChecked({ entries: [...entries].reverse(), result, seen, signature: { head: offered.head, problem }, at: serverNow() });
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  }, [keys, logKey]);

  const version = registry?.version;
  useEffect(() => void check(), [check, version]);
  return { checked, error, busy, check };
}

// Whether everybody can rely on the log as this browser found it.
export const holdsUp = ({ result, signature }: Checked) => result.ok && (signature.problem === null || signature.problem === "no-key");
