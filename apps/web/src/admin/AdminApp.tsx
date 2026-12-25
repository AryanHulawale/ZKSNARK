import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type { DeviceKeys } from "#core/device.ts";
import { changesBetween, draftFrom, nextEdition, type Draft } from "#core/draft.ts";
import { registryProblem } from "#core/registry.ts";
import type { SiteScreen } from "#core/siteScreens.ts";
import type { AccountJson, RegistryJson } from "#core/wire.ts";
import { Fingerprint } from "../shared/Fingerprint.tsx";
import { describe } from "../shared/http.ts";
import { useServer } from "../shared/server.ts";
import { serverNow } from "../shared/time.ts";
import { say } from "../shared/toast.tsx";
import { Gate, Loading } from "../shared/ui.tsx";
import { useOpenParts } from "../shell/parts.ts";
import { ADMIN_PARTS } from "../shell/screens.ts";
import { usePart } from "../shell/usePart.ts";
import { AuditLog } from "./AuditLog.tsx";
import { adminApi, lastEdition, openAuthorizer, publishEdition, saveDraft, savedDraft, takeOver, type Opened } from "./authorizer.ts";
import { Limits } from "./Limits.tsx";
import { Overview } from "./Overview.tsx";
import { listed, PublishBar } from "./Publish.tsx";
import { waitingFor } from "./standing.ts";
import { useAudit } from "./useAudit.ts";
import { Verifiers } from "./Verifiers.tsx";
import { Zones } from "./Zones.tsx";
import { enterSpace, hosted, newSpace } from "../shared/space.ts";
import "./admin.css";

type Phase =
  | { at: "opening" }
  | { at: "failed"; problem: string }
  | Extract<Opened, { at: "setup" }>
  | (Extract<Opened, { at: "ready" }> & { draft: Draft });

// Two calls at once (React asks twice in development) open it once.
let opening: Promise<Phase> | undefined;
const open = () => (opening ??= reallyOpen().finally(() => (opening = undefined)));

async function reallyOpen(): Promise<Phase> {
  try {
    const opened = await openAuthorizer();
    if (opened.at === "setup") return opened;
    const { rules } = opened;
    return { ...opened, draft: (await savedDraft(lastEdition(rules))) ?? draftFrom(rules.registry, rules.superseded) };
  } catch (error) {
    return { at: "failed", problem: describe(error) };
  }
}

export function AdminApp() {
  const [phase, setPhase] = useState<Phase>({ at: "opening" });
  const load = useCallback(() => void open().then(setPhase), []);
  const { back } = useServer();
  const failed = phase.at === "failed";
  useEffect(load, [load]);
  useEffect(() => {
    if (failed && back > 0) load(); // the server was away and is back
  }, [failed, back, load]);

  if (phase.at === "opening") return <Loading>Opening the admin's key…</Loading>;
  if (phase.at === "failed") {
    return (
      <Gate title="The console didn't open">
        <p>{phase.problem}</p>
        <div className="actions">
          <button className="button" onClick={load}>
            Try again
          </button>
        </div>
      </Gate>
    );
  }
  if (phase.at === "setup") return <Setup current={phase.current} needsCode={phase.needsCode} onDone={load} />;
  return <Console keys={phase.keys} rules={phase.rules} startWith={phase.draft} />;
}

function Setup({ current, needsCode, onDone }: { current: string | null; needsCode: boolean; onDone: () => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const problem = await takeOver(needsCode ? code : undefined);
      if (problem) setError(problem);
      else onDone();
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Gate
      title={current ? "Another browser is the admin" : "Set up the admin"}
      foot={
        needsCode && !hosted && (
          <>
            Get a code on the server's computer with <code>npm run admin -- setup</code>. It works once, for 15 minutes.
          </>
        )
      }
    >
      <p>The admin decides which zones can be asked about and who may ask, and signs those rules with a key that never leaves its browser.</p>
      {current && hosted ? (
        <p>This space has an admin already, with the key <Fingerprint of={current} />, in the browser it was made in.</p>
      ) : current ? (
        <p>
          The admin's key now is <Fingerprint of={current} />, in the browser it was made in. If you take over here, you start from its last zones and
          limits and approve the verifiers again. Phones keep to the rules they have until their owners accept your key.
        </p>
      ) : (
        <p>This server has no admin yet.</p>
      )}
      {hosted && needsCode ? (
        <>
          <p>If you want zones of your own, start a new space. You leave this one.</p>
          <div className="actions">
            <button
              className="button wide"
              onClick={() => {
                enterSpace(newSpace());
                location.reload();
              }}
            >
              Start a space of my own
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={submit}>
          {needsCode && (
            <div className="field">
              <label htmlFor="code">Setup code</label>
              <input id="code" type="password" autoComplete="off" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} />
            </div>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="button wide" type="submit" disabled={(needsCode && !code.trim()) || busy}>
            {busy && <span className="spinner" />}
            {current ? "Take over in this browser" : "Make this browser the admin"}
          </button>
        </form>
      )}
    </Gate>
  );
}

function Console(props: { keys: DeviceKeys; rules: RegistryJson; startWith: Draft }) {
  const { keys } = props;
  const [part] = usePart(ADMIN_PARTS);
  const [rules, setRules] = useState(props.rules);
  const [draft, setDraft] = useState(props.startWith);
  const [accounts, setAccounts] = useState<AccountJson[]>([]);
  const [screens, setScreens] = useState<SiteScreen[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);

  const published = rules.registry;
  const audit = useAudit(keys, published);
  const last = lastEdition(rules);
  const inForce = draftFrom(published, null);
  const changes = changesBetween(inForce, draft).map(listed);
  // An edition from before the log was signed.
  if (published && !published.logKey) changes.push({ icon: "key", text: "The key of this server's log added, so that phones and verifiers can check the log themselves" });
  const start = draftFrom(published, rules.superseded); // what Discard goes back to
  const edited = changesBetween(start, draft).length > 0;
  const unpublished = useMemo(
    () => new Set(changesBetween(draftFrom(published, null), draft).flatMap((c) => (c.what === "zone" ? [c.item.zoneId] : []))),
    [published, draft],
  );
  useOpenParts({ "/admin/verifiers": waitingFor(accounts, draft.verifiers) });

  const change = (patch: Partial<Draft>) => {
    const next = { ...draft, ...patch };
    setError(null);
    setDraft(next);
    void saveDraft(last, next);
  };

  const loadAccounts = useCallback(async () => {
    try {
      const [verifiers, sites] = await Promise.all([
        adminApi<{ verifiers: AccountJson[] }>(keys, "GET", "/api/admin/verifiers"),
        adminApi<{ sites: SiteScreen[] }>(keys, "GET", "/api/admin/sites"),
      ]);
      if (verifiers.status === 200) setAccounts(verifiers.body.verifiers);
      if (sites.status === 200) setScreens(sites.body.sites);
    } catch {
      // tried again in a few seconds
    }
  }, [keys]);

  // New keys arrive as verifiers sign in, and new screens as they are opened.
  useEffect(() => {
    void loadAccounts();
    const timer = setInterval(() => void loadAccounts(), 5000);
    return () => clearInterval(timer);
  }, [loadAccounts]);

  async function publish(): Promise<boolean> {
    setPublishing(true);
    setError(null);
    try {
      const edition = await publishEdition(keys, draft, rules);
      setRules({ authorizer: keys.publicKey, registry: edition, superseded: null });
      setDraft(draftFrom(edition, null));
      say(`Edition ${edition.version} published`);
      return true;
    } catch (e) {
      setError(describe(e));
      return false;
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="admin">
      {part === "/admin" && <Overview registry={published} superseded={rules.superseded} publicKey={keys.publicKey} draft={draft} accounts={accounts} audit={audit} />}
      {part === "/admin/zones" && (
        <Zones zones={draft.zones} published={inForce.zones} unpublished={unpublished} policy={draft.policy} screens={screens} onChange={(zones) => change({ zones })} />
      )}
      {part === "/admin/verifiers" && (
        <Verifiers
          keys={keys}
          accounts={accounts}
          credentials={draft.verifiers}
          published={inForce.verifiers}
          onChange={(verifiers) => change({ verifiers })}
          onAccountsChanged={loadAccounts}
        />
      )}
      {part === "/admin/limits" && <Limits draft={draft} onChange={change} />}
      {part === "/admin/log" && <AuditLog audit={audit} accounts={accounts} registry={published} />}
      {changes.length > 0 && (
        <PublishBar
          changes={changes}
          next={last + 1}
          problem={error ?? registryProblem(nextEdition(draft, last, serverNow()))}
          busy={publishing}
          onPublish={publish}
          onDiscard={edited ? () => change(start) : undefined}
        />
      )}
    </div>
  );
}
