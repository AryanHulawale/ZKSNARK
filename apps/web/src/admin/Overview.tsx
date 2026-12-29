// The console's first page: the edition in force, what waits for the authorizer, and what
// happened lately.

import type { ReactNode } from "react";
import type { AuditEntry, AuditType } from "#core/audit.ts";
import type { Draft } from "#core/draft.ts";
import type { SignedRegistry } from "#core/registry.ts";
import type { AccountJson } from "#core/wire.ts";
import { Link } from "../router.tsx";
import { entryText } from "../shared/auditText.ts";
import { Fingerprint } from "../shared/Fingerprint.tsx";
import { clock, day, dayClock, plural } from "../shared/format.ts";
import { Icon, type IconName } from "../shared/Icon.tsx";
import { EmptySeal, Seal } from "../shared/Seal.tsx";
import { serverNow } from "../shared/time.ts";
import { Card, Stat, Stats } from "../shared/ui.tsx";
import { RecoveryCard, useRecovery, type Recovery } from "./Recovery.tsx";
import { waitingFor } from "./standing.ts";
import { holdsUp, type Audit } from "./useAudit.ts";

const LATELY = 7; // entries
const SOON = 14 * 86_400; // s before an approval runs out, it is time to say so

type Props = { registry: SignedRegistry | null; superseded: SignedRegistry | null; publicKey: string; draft: Draft; accounts: AccountJson[]; audit: Audit };

export function Overview({ registry, superseded, publicKey, draft, accounts, audit }: Props) {
  const { checked } = audit;
  const recovery = useRecovery();
  const waiting = waitingFor(accounts, draft.verifiers);
  const screens = registry?.zones.filter((z) => z.siteKey).length ?? 0;
  const names = new Map(accounts.map((a) => [a.verifierId, a.name]));
  return (
    <main className="page">
      <div className="stack">
        <Edition registry={registry} superseded={superseded} publicKey={publicKey} recovery={recovery} />
        {!registry && <FirstSteps draft={draft} waiting={waiting} />}
        <RecoveryCard recovery={recovery} organisation={draft.about?.name ?? ""} />
        {registry && (
          <Stats>
            <Stat icon="map" label="Zones" to="/admin/zones" value={registry.zones.length}>
              {screens > 0 ? `${screens} with a site screen` : "None with a site screen"}
            </Stat>
            <Stat icon="people" label="Approved verifiers" to="/admin/verifiers" value={registry.verifiers.length}>
              {waiting > 0 ? `${plural(waiting, "key")} waiting for you` : "No key waiting"}
            </Stat>
            <Stat icon="limits" label="Questions a day" to="/admin/limits" value={registry.policy.budget}>
              From each organisation to each phone
            </Stat>
            <Stat icon="log" label="Audit log" to="/admin/log" value={checked ? (holdsUp(checked) ? "In place" : "Broken") : "Checking"}>
              {checked ? `${plural(checked.entries.length, "entry", "entries")}, checked at ${clock(checked.at)}` : "Every entry, one by one"}
            </Stat>
          </Stats>
        )}
        <Waiting draft={draft} accounts={accounts} waiting={waiting} />
        {checked && checked.entries.length > 0 && (
          <Card
            title="Lately"
            flush
            foot={
              <Link className="text-button" to="/admin/log">
                See the whole log
              </Link>
            }
          >
            <ul className="rows lately">
              {checked.entries.slice(0, LATELY).map((e) => (
                <li key={e.seq}>
                  <Icon name={iconOf(e)} />
                  <span>{entryText(e, (id) => names.get(id) ?? id, registry?.zones ?? [])}</span>
                  <time className="quiet small numbers nowrap">{dayClock(e.time)}</time>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </main>
  );
}

const ICONS: Record<AuditType, IconName> = {
  authorizer: "key",
  registry: "edit",
  consent: "user",
  batches: "inbox",
  question: "ask",
  refusal: "denied",
  answer: "verified",
  headcount: "count",
  counted: "count",
  erasure: "trash",
};
const iconOf = (entry: AuditEntry): IconName => ICONS[entry.type] ?? "log";

// The edition in force. Its seal is drawn from its signature, so the same one shows on
// every phone and dashboard that has it.
function Edition({ registry, superseded, publicKey, recovery }: Pick<Props, "registry" | "superseded" | "publicKey"> & { recovery: Recovery }) {
  return (
    <section className="plate in-force" aria-labelledby="edition-title">
      {registry ? <Seal key={registry.signature} value={registry.signature} size={148} draw label={`Seal of edition ${registry.version}`} /> : <EmptySeal size={148} />}
      <div>
        <h1 id="edition-title">{registry ? `Edition ${registry.version} is in force` : superseded ? "No rules in force" : "No rules published yet"}</h1>
        {registry ? (
          <p>
            {plural(registry.zones.length, "zone")} and {plural(registry.verifiers.length, "approved verifier")}, signed{" "}
            <span className="numbers">{dayClock(registry.issuedAt)}</span>. Every phone and dashboard that has this edition shows the same seal.
          </p>
        ) : superseded ? (
          <p>
            Edition {superseded.version} was the last admin's, so it no longer counts here. Its zones and limits are filled in for you. Approve
            the verifiers again, then publish edition {superseded.version + 1}.
          </p>
        ) : (
          <p>Phones answer nobody until there are rules.</p>
        )}
        <p className="quiet small">
          This browser signs with the key <Fingerprint of={publicKey} />
          {recovery.words && `. ${recovery.words}`}
        </p>
      </div>
    </section>
  );
}

function FirstSteps({ draft, waiting }: { draft: Draft; waiting: number }) {
  const [zones, approved] = [draft.zones.length > 0, draft.verifiers.length > 0];
  return (
    <Card
      title="Three steps to the first question"
      actions={
        <Link className="button secondary compact" to="/industries">
          Start from your industry
        </Link>
      }
      flush
    >
      <ol className="rows first-steps">
        <Step done={zones} title="Add a zone" to="/admin/zones" action="Open the map">
          The places phones may be asked about.
        </Step>
        <Step done={approved} title="Approve a verifier" to="/admin/verifiers" action={waiting > 0 ? "See the key" : "Add one"}>
          {waiting > 0 ? "A key is waiting for you." : "Somebody who may ask. They sign in, and their key shows up here."}
        </Step>
        <Step done={false} title="Publish the first edition">
          {zones && approved ? "Everything is ready: review the changes below, then publish." : "This browser signs it, and every phone keeps to it."}
        </Step>
      </ol>
    </Card>
  );
}

function Step({ done, title, to, action, children }: { done: boolean; title: string; to?: string; action?: string; children: ReactNode }) {
  return (
    <li className={done ? "done" : undefined}>
      <span className="step-mark">{done && <Icon name="check" size={16} />}</span>
      <div>
        <strong>{title}</strong>
        {done && <span className="visually-hidden"> (done)</span>}
        <span className="sub">{children}</span>
      </div>
      {to && (
        <Link className="button secondary compact" to={to}>
          {done ? "Change" : action}
        </Link>
      )}
    </li>
  );
}

// Keys to approve, and approvals about to run out.
function Waiting({ draft, accounts, waiting }: { draft: Draft; accounts: AccountJson[]; waiting: number }) {
  const now = serverNow();
  const ending = draft.verifiers.filter((v) => v.expiresAt <= now + SOON);
  if (draft.verifiers.length === 0 && draft.zones.length === 0) return null; // the first steps say it
  if (waiting === 0 && ending.length === 0) return null;
  const keys = accounts.filter((a) => a.publicKey && draft.verifiers.find((v) => v.verifierId === a.verifierId)?.publicKey !== a.publicKey);
  return (
    <Card title="Waiting for you" flush>
      <ul className="rows lately">
        {keys.map((a) => (
          <li key={a.verifierId}>
            <Icon name="key" />
            <span>
              {a.name} has a key that you haven't approved: <Fingerprint of={a.publicKey!} />
            </span>
            <Link className="button secondary compact" to="/admin/verifiers">
              Look at it
            </Link>
          </li>
        ))}
        {ending.map((v) => (
          <li key={v.verifierId}>
            <Icon name="clock" />
            <span>
              {v.name}'s approval {v.expiresAt <= now ? "ran out" : "runs out"} on {day(v.expiresAt)}
            </span>
            <Link className="button secondary compact" to="/admin/verifiers">
              Extend it
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
