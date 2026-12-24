// The audit log: whether it holds up, and every entry in it.

import { useMemo, useState } from "react";
import type { RegisteredZone, SignedRegistry } from "#core/registry.ts";
import type { AccountJson } from "#core/wire.ts";
import { LOG_KINDS, matching, type LogKind } from "../shared/auditFilter.ts";
import { AuditList } from "../shared/AuditList.tsx";
import { entryText, LOG_PROBLEM } from "../shared/auditText.ts";
import { saveFile } from "../shared/files.ts";
import { clock, plural } from "../shared/format.ts";
import { Icon } from "../shared/Icon.tsx";
import { Card, Empty, Note, PageHead } from "../shared/ui.tsx";
import type { Audit, Checked } from "./useAudit.ts";

const NO_ZONES: RegisteredZone[] = [];

export function AuditLog({ audit, accounts, registry }: { audit: Audit; accounts: AccountJson[]; registry: SignedRegistry | null }) {
  const { checked, error, busy, check } = audit;
  const [kind, setKind] = useState<LogKind>("all");
  const [words, setWords] = useState("");

  const nameOf = useMemo(() => {
    const names = new Map(accounts.map((a) => [a.verifierId, a.name]));
    return (verifierId: string) => names.get(verifierId) ?? verifierId;
  }, [accounts]);
  const entries = checked?.entries;
  const zones = registry?.zones ?? NO_ZONES;
  const shown = useMemo(() => (entries ? matching(entries, kind, words, (e) => entryText(e, nameOf, zones)) : []), [entries, kind, words, nameOf, zones]);

  return (
    <main className="page">
      <PageHead
        title="Audit log"
        actions={
          <>
            <button
              className="button secondary"
              disabled={!entries?.length}
              onClick={() => saveFile("queryguard-audit-log.json", JSON.stringify([...entries!].reverse(), null, 2))}
            >
              <Icon name="download" />
              Save as a file
            </button>
            <button className="button" onClick={() => void check()} disabled={busy}>
              {busy ? <span className="spinner" /> : <Icon name="refresh" />}
              Check it now
            </button>
          </>
        }
      >
        Every edition, permission, question and answer, each sealed with the hash of the one before. It holds the zones asked about, never where a
        phone was.
      </PageHead>
      <div className="stack">
        {error && (
          <Note tone="bad" alert>
            {error}
          </Note>
        )}
        {checked && <Verdict checked={checked} named={registry !== null} />}
        {checked && checked.entries.length > 0 && (
          <Card flush>
            <div className="log-filter">
              <label>
                <span className="visually-hidden">Which entries</span>
                <select value={kind} onChange={(e) => setKind(e.target.value as LogKind)}>
                  {LOG_KINDS.map(([value, name]) => (
                    <option key={value} value={value}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <input type="search" aria-label="Search the log" placeholder="Search the log" value={words} onChange={(e) => setWords(e.target.value)} />
              <span className="quiet small numbers">{plural(shown.length, "entry", "entries")}</span>
            </div>
            {shown.length > 0 ? (
              <AuditList entries={shown} nameOf={nameOf} zones={zones} broken={checked.result.ok ? [] : [checked.result.brokenAt]} />
            ) : (
              <Empty icon="search" title="No entry like that">
                Try fewer words, or everything instead of one kind.
              </Empty>
            )}
          </Card>
        )}
      </div>
    </main>
  );
}

function Verdict({ checked, named }: { checked: Checked; named: boolean }) {
  const { entries, result, seen, signature, at } = checked;
  if (!result.ok) {
    return (
      <Note tone="bad" alert>
        <strong>The chain breaks at entry {result.brokenAt}.</strong> Something in the log was changed or removed. Don't rely on this server's
        history until you know why.
      </Note>
    );
  }
  const { head, problem } = signature;
  if (named && problem !== null && problem !== "no-key") {
    return (
      <Note tone="bad" alert>
        {problem === "differs"
          ? "The server signed another log for phones and verifiers than the one it shows here. Don't rely on it until you know why."
          : LOG_PROBLEM[problem]}
      </Note>
    );
  }
  return (
    <Note tone="good">
      <strong>{entries.length === 1 ? "The only entry is in place." : `All ${plural(entries.length, "entry", "entries")} are in place.`}</strong> Checked at{" "}
      <span className="numbers">{clock(at)}</span>.{" "}
      {seen
        ? `Nothing this browser saw before, up to entry ${seen.seq}, has been changed.`
        : "This browser remembers the last one from now on, so nothing up to there can be rewritten unnoticed."}
      {named && (
        <span className="sub">
          {problem === null
            ? `Phones and verifiers check their own part by the server's signature from ${clock(head.time)}, which covers entries 1 to ${head.size} exactly as they are here.`
            : LOG_PROBLEM["no-key"]}
        </span>
      )}
    </Note>
  );
}
