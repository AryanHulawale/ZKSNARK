// What came first: the phone's batch or the question. The proof can't say, and the server's
// word isn't needed, because both are entries in its signed log. The log's part in an answer
// comes once the server has signed a log that covers it, up to a minute later.

import { useEffect, useRef, useState } from "react";
import type { AuditHead } from "#core/audit.ts";
import { checkLogged, type LoggedJson } from "#core/log.ts";
import type { LoggedAnswerJson, ResultJson } from "#core/wire.ts";
import { get } from "../shared/http.ts";
import type { Check } from "./check.ts";
import { fetchEdition } from "./rules.ts";
import { auth } from "./session.ts";
import { storage } from "./signer.ts";

export type Order = { state: "shown"; logged: LoggedJson } | { state: "wrong"; reason: string } | { state: "unnamed" }; // unnamed: by rules without the log's key

const LOOK_EVERY_MS = 15_000;

// The entry the server named for each question when it was asked. It can't name another one
// later: this browser keeps the first.
async function firstNamed(verifierId: string, results: ResultJson[]): Promise<Map<string, AuditHead>> {
  const key = `log-asked ${verifierId}`;
  const before = (await storage.read<Map<string, AuditHead>>(key)) ?? new Map<string, AuditHead>();
  const named = new Map<string, AuditHead>();
  for (const { queryId, logged } of results) {
    const entry = before.get(queryId) ?? logged;
    if (entry) named.set(queryId, entry);
  }
  if ([...named.keys()].some((id) => !before.has(id))) await storage.write(key, named);
  return named;
}

async function look(token: string, result: ResultJson): Promise<Order | undefined> {
  const { logged } = await get<LoggedAnswerJson>(`/api/queries/${result.queryId}/log`, auth(token));
  if (!logged) return undefined; // not signed yet
  const edition = await fetchEdition(token, result.edition!);
  if (typeof edition === "string") return { state: "wrong", reason: edition };
  const { logKey } = edition.registry;
  if (!logKey) return { state: "unnamed" };
  const verdict = await checkLogged(result, logged, logKey);
  return verdict.valid ? { state: "shown", logged } : { state: "wrong", reason: verdict.reason };
}

export function useOrder(token: string, verifierId: string, results: ResultJson[], checks: Record<string, Check>): Record<string, Order> {
  const [orders, setOrders] = useState<Record<string, Order>>({});
  const latest = useRef({ results, checks, orders });
  latest.current = { results, checks, orders };
  const asked = results.length;
  const proved = results.filter((r) => r.proofs && checks[r.queryId]?.state === "valid").length;

  useEffect(() => {
    let current = true;
    let busy = false;
    async function lookAll() {
      if (busy) return;
      busy = true;
      try {
        const { results, checks, orders } = latest.current;
        const named = await firstNamed(verifierId, results);
        for (const r of results) {
          if (!current) return;
          if (!r.proofs || !r.logged || orders[r.queryId] || checks[r.queryId]?.state !== "valid") continue;
          const order = await look(token, { ...r, logged: named.get(r.queryId)! });
          if (order && current) setOrders((o) => ({ ...o, [r.queryId]: order }));
        }
      } catch {
        // the server is away: looked for again
      } finally {
        busy = false;
      }
    }
    void lookAll();
    const timer = setInterval(() => void lookAll(), LOOK_EVERY_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [token, verifierId, asked, proved]);
  return orders;
}
