// The server's log as far as it is about this verifier, read and checked about once a
// minute: every question asked here has to be in it, and nothing in it may change. This
// browser remembers how far the log had come, so a server can't rewrite it while the
// dashboard is closed either.

import { useEffect, useRef, useState } from "react";
import { readOwnLog, type LogReading, type OwnLogJson, type Seen } from "#core/log.ts";
import type { ResultJson } from "#core/wire.ts";
import { describe, get } from "../shared/http.ts";
import { serverNow } from "../shared/time.ts";
import { auth } from "./session.ts";
import { storage } from "./signer.ts";

const READ_EVERY_MS = 60_000;

async function read(token: string, logKey: string | undefined, results: ResultJson[]): Promise<LogReading> {
  const seen = await storage.read<Seen>("log-seen");
  const offered = await get<OwnLogJson>(`/api/me/audit${seen ? `?since=${seen.head.size}` : ""}`, auth(token));
  const questions = results.flatMap((r) => (r.logged ? [{ queryId: r.queryId, time: r.issuedAt }] : []));
  const { reading, seen: next } = await readOwnLog(offered, { seen, logKey, now: serverNow(), questions });
  if (next && next !== seen) await storage.write("log-seen", next);
  return reading;
}

// Read again at once when `stamp` changes. `ready` says whether the rules have come, which
// name the key the log is signed with.
export function useOwnLog(token: string, ready: boolean, logKey: string | undefined, results: ResultJson[], stamp: string) {
  const [state, setState] = useState<{ reading: LogReading | null; problem: string | null }>({ reading: null, problem: null });
  const latest = useRef(results);
  latest.current = results;
  useEffect(() => {
    if (!ready) return;
    let current = true;
    const look = () =>
      read(token, logKey, latest.current).then(
        (reading) => current && setState({ reading, problem: null }),
        (error: unknown) => current && setState((s) => ({ ...s, problem: describe(error) })),
      );
    void look();
    const timer = setInterval(() => void look(), READ_EVERY_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [token, ready, logKey, stamp]);
  return state;
}
