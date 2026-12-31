import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { DeviceKeys } from "#core/device.ts";
import { changesBetween, draftFrom, movedOnto, nextEdition, type Draft } from "#core/draft.ts";
import { registryProblem, verifyRegistry } from "#core/registry.ts";
import type { SiteScreen } from "#core/siteScreens.ts";
import { currentMe, whoAmI } from "../account/account.ts";
import { SignIn } from "../account/SignIn.tsx";
import type { AccountJson, RegistryJson } from "#core/wire.ts";
import { SETUPS } from "../industries/setups.ts";
import { listed } from "../shared/changes.ts";
import { Fingerprint } from "../shared/Fingerprint.tsx";
import { describe, get } from "../shared/http.ts";
import { again, pace, useServer } from "../shared/server.ts";
import { hosted, inThisBrowser } from "../shared/space.ts";
import { serverNow } from "../shared/time.ts";
import { say } from "../shared/toast.tsx";
import { Gate, Loading } from "../shared/ui.tsx";
import { useOpenParts } from "../shell/parts.ts";
import { ADMIN_PARTS } from "../shell/places.ts";
import { usePart } from "../shell/usePart.ts";
import { AuditLog } from "./AuditLog.tsx";
import { adminApi, currentDraft, lastEdition, openAuthorizer, publishEdition, saveDraft, savedIndustry, startOf, startOver, takeOver, type Opened } from "./authorizer.ts";
import { Limits } from "./Limits.tsx";
import { Overview } from "./Overview.tsx";
import { PublishBar } from "./Publish.tsx";
import { UseRecovery } from "./Recovery.tsx";
import { waitingFor } from "./standing.ts";
import { useAudit } from "./useAudit.ts";
import { Users } from "./Users.tsx";
import { Verifiers } from "./Verifiers.tsx";
import { Zones } from "./Zones.tsx";
import "./admin.css";

type Phase =
  | { at: "opening" }
  | { at: "signed-out" } // in an organisation's space, and not its admin
  | { at: "failed"; problem: string }
  | Extract<Opened, { at: "setup" }>
  | (Extract<Opened, { at: "ready" }> & { draft: Draft; purposes: readonly string[] });

const USUAL_PURPOSES = ["Attendance"]; // for a new verifier, until the admin types others

async function open(): Promise<Phase> {
  try {
    if (hosted && !inThisBrowser()) {
      await whoAmI();
      if (currentMe() === undefined) throw new Error("Can't reach the QueryGuard server.");
      if (currentMe()?.role !== "admin") return { at: "signed-out" };
    }
    const opened = await openAuthorizer();
    if (opened.at === "setup") return opened;
    const industry = await savedIndustry();
    return { ...opened, draft: await currentDraft(opened.rules), purposes: industry ? SETUPS[industry].purposes : USUAL_PURPOSES };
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
  if (phase.at === "signed-out") return <SignIn title="Sign in as an admin">Only an admin of this organisation can see and change its rules.</SignIn>;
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
  return <Console keys={phase.keys} rules={phase.rules} startWith={phase.draft} purposes={phase.purposes} onReplaced={load} />;
}

function Setup({ current, needsCode, onDone }: { current: string | null; needsCode: boolean; onDone: () => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [recovering, setRecovering] = useState(false);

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
      <p>The admin decides which zones can be asked about and who may ask, and signs those rules with a key that only its browser has.</p>
      {current && hosted ? (
        <p>
          The rules here were signed with the key <Fingerprint of={current} />, which this browser doesn't have any more. You can start over: that deletes the zones,
          phones and answers in this browser.
        </p>
      ) : current ? (
        <p>
          The admin's key now is <Fingerprint of={current} />. With its recovery file you go on with it here. If you take over instead, you start from its
          last zones and limits and approve the verifiers again, and phones keep to the rules they have until their owners accept your key.
        </p>
      ) : (
        <p>This server has no admin yet.</p>
      )}
      {hosted && needsCode ? (
        <div className="actions">
          <button className="button danger wide" onClick={() => void startOver().then(() => location.reload())}>
            Delete them and start over
          </button>
        </div>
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
          {!hosted && (
            <button className="button secondary wide" type="button" onClick={() => setRecovering(true)}>
              Use a recovery file
            </button>
          )}
        </form>
      )}
      {recovering && <UseRecovery current={current} onDone={onDone} onClose={() => setRecovering(false)} />}
    </Gate>
  );
}

type ConsoleProps = { keys: DeviceKeys; rules: RegistryJson; startWith: Draft; purposes: readonly string[]; onReplaced: () => void };

function Console(props: ConsoleProps) {
  const { keys, onReplaced } = props;
  const [part] = usePart(ADMIN_PARTS);
  const [{ rules, draft }, setNow] = useState({ rules: props.rules, draft: props.startWith });
  const [accounts, setAccounts] = useState<AccountJson[]>([]);
  const [screens, setScreens] = useState<SiteScreen[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const busy = useRef(false); // the same, at once

  const published = rules.registry;
  const audit = useAudit(keys, published);
  const last = lastEdition(rules);
  const inForce = draftFrom(published, null);
  const changes = changesBetween(inForce, draft).map(listed);
  // An edition from before the log was signed.
  if (published && !published.logKey) changes.push({ icon: "key", text: "The key of this server's log added, so that phones and verifiers can check the log themselves" });
  const start = startOf(rules); // what Discard goes back to
  const edited = changesBetween(start, draft).length > 0;
  const unpublished = useMemo(
    () => new Set(changesBetween(draftFrom(published, null), draft).flatMap((c) => (c.what === "zone" ? [c.item.zoneId] : []))),
    [published, draft],
  );
  useOpenParts({ "/admin/verifiers": waitingFor(accounts, draft.verifiers) });

  // What is shown, for what goes on beside it: it may be a moment ahead of the screen.
  const now = useRef({ rules, draft });
  const show = useCallback((rules: RegistryJson, draft: Draft) => {
    now.current = { rules, draft };
    setNow(now.current);
  }, []);

  const change = (patch: Partial<Draft>) => {
    const next = { ...now.current.draft, ...patch };
    setError(null);
    show(now.current.rules, next);
    void saveDraft(lastEdition(now.current.rules), next);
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

  // Another browser may have this key too, from its recovery file. What it publishes shows here,
  // with this browser's changes on top.
  const follow = useCallback(async () => {
    const theirs = await get<RegistryJson>("/api/registry").catch(() => undefined);
    const { rules, draft } = now.current;
    if (!theirs || busy.current) return;
    if (theirs.authorizer !== keys.publicKey) return onReplaced();
    if (!theirs.registry || theirs.registry.version <= lastEdition(rules)) return;
    if (!(await verifyRegistry(keys.publicKey, theirs.registry))) return; // said when the console is opened
    const [before, after] = [startOf(rules), startOf(theirs)];
    const moved = movedOnto(draft, before, after);
    show(theirs, moved);
    void saveDraft(theirs.registry.version, moved);
    say(`Edition ${theirs.registry.version} came from another browser${changesBetween(before, draft).length > 0 ? ". Your changes are still here" : ""}`);
  }, [keys, onReplaced, show]);

  // New keys arrive as verifiers sign in, and new screens as they are opened.
  useEffect(() => {
    return again(pace(5000), () => void Promise.all([loadAccounts(), follow()]));
  }, [loadAccounts, follow]);

  async function publish(): Promise<boolean> {
    busy.current = true;
    setPublishing(true);
    setError(null);
    try {
      const edition = await publishEdition(keys, draft, rules);
      show({ authorizer: keys.publicKey, registry: edition, superseded: null }, draftFrom(edition, null));
      say(`Edition ${edition.version} published`);
      return true;
    } catch (e) {
      setError(describe(e));
      return false;
    } finally {
      busy.current = false;
      setPublishing(false);
      void follow(); // if another edition was in the way, it shows at once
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
          purposes={props.purposes}
          onChange={(verifiers) => change({ verifiers })}
          onAccountsChanged={loadAccounts}
        />
      )}
      {part === "/admin/limits" && <Limits draft={draft} onChange={change} />}
      {part === "/admin/users" && (
        <Users
          keys={keys}
          accounts={accounts}
          credentials={draft.verifiers}
          purposes={props.purposes}
          onChange={(verifiers) => change({ verifiers })}
          onAccountsChanged={loadAccounts}
        />
      )}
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
