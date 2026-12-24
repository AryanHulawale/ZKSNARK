import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { DeviceKeys } from "#core/device.ts";
import { receiptFor } from "#core/receipt.ts";
import type { AccountJson, PhonesJson, ResultJson } from "#core/wire.ts";
import { Link } from "../router.tsx";
import { isAlarming } from "../shared/auditText.ts";
import { saveFile } from "../shared/files.ts";
import { api, describe, httpProblem } from "../shared/http.ts";
import { useServer } from "../shared/server.ts";
import { Tabs } from "../shared/Tabs.tsx";
import { serverNow } from "../shared/time.ts";
import { say } from "../shared/toast.tsx";
import { Gate, Loading, Note, PageHead } from "../shared/ui.tsx";
import { useOpenParts } from "../shell/parts.ts";
import { VERIFIER_PARTS } from "../shell/screens.ts";
import { usePart } from "../shell/usePart.ts";
import { Answers } from "./Answers.tsx";
import { AskForm } from "./AskForm.tsx";
import { AttendanceTab } from "./AttendanceTab.tsx";
import { HeadcountTab } from "./HeadcountTab.tsx";
import { History } from "./History.tsx";
import { useOrder } from "./order.ts";
import { useOwnLog } from "./ownLog.ts";
import { fetchEdition, fetchRules, type Rules } from "./rules.ts";
import { auth, sendKey, signIn, type Session } from "./session.ts";
import { loadNames, saveNames, type Names } from "./sheet.ts";
import { makeSigner } from "./signer.ts";
import { Account, Blocked, standingOf } from "./Standing.tsx";
import { useChecks } from "./useChecks.ts";
import type { Focus } from "./ZoneMap.tsx";
import "./verifier.css";

const TOKEN_KEY = "queryguard-verifier-token";
const NO_PHONES: PhonesJson = { budget: 0, devices: [], registryVersion: null };
const HISTORY = "/verifier/history";

const HEADS: Record<string, [title: string, about: string]> = {
  "/verifier": ["Ask a phone", "It proves that it was there, or sends no proof. You never receive its location."],
  "/verifier/attendance": ["Attendance", "Ask every phone that lets you the same question, and keep a sheet of who proved it."],
  "/verifier/headcount": ["Headcount", "Learn at least how many phones were in a zone, and never which ones."],
  [HISTORY]: ["History", "Your part of the server's audit log. It leaves out other verifiers' entries, so the numbers skip."],
};

export function VerifierApp() {
  const [session, setSession] = useState<Session | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [opening, setOpening] = useState(() => sessionStorage.getItem(TOKEN_KEY) !== null);
  const { back } = useServer();

  const signOut = useCallback(() => {
    sessionStorage.removeItem(TOKEN_KEY);
    setSession(null);
  }, []);

  const enter = useCallback(async (token: string) => {
    setProblem(null);
    try {
      const next = await signIn(token);
      if (next) sessionStorage.setItem(TOKEN_KEY, token);
      else sessionStorage.removeItem(TOKEN_KEY);
      setSession(next);
      if (!next) setProblem("That token didn't work. Check it and try again.");
    } catch (e) {
      setProblem(describe(e));
    }
  }, []);

  // A token from earlier in this tab signs straight back in, and again if the server was
  // away and has come back.
  const signedIn = session !== null;
  useEffect(() => {
    const token = sessionStorage.getItem(TOKEN_KEY);
    if (token && !signedIn) void enter(token).finally(() => setOpening(false));
  }, [enter, signedIn, back]);

  if (opening) return <Loading>Signing in…</Loading>;
  if (!session) return <SignIn problem={problem} onSubmit={enter} />;
  // A new key starts afresh: every answer is checked again with it.
  return <Dashboard key={session.keys?.publicKey ?? "no key"} session={session} onSession={setSession} onSignOut={signOut} />;
}

function SignIn({ problem, onSubmit }: { problem: string | null; onSubmit: (token: string) => Promise<void> }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    await onSubmit(token.trim());
    setBusy(false);
  }

  return (
    <Gate
      title="Sign in as a verifier"
      foot={
        <>
          No token yet? The <Link to="/admin">admin</Link> adds an account for you and gives you its token.
        </>
      }
    >
      <p>For whoever asks the questions: a college, an employer, a delivery service.</p>
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="token">Verifier token</label>
          <input id="token" type="password" autoComplete="off" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value)} />
        </div>
        {problem && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
        <button className="button wide" type="submit" disabled={!token.trim() || busy}>
          {busy && <span className="spinner" />}
          Sign in
        </button>
      </form>
    </Gate>
  );
}

// `onSignOut` is also called when the server no longer knows the token. A `guest` dashboard is
// part of another screen, which has its own way out.
export function Dashboard(props: { session: Session; guest?: boolean; onSession: (session: Session) => void; onSignOut: () => void }) {
  const { session, guest = false, onSession, onSignOut } = props;
  const { token, keys } = session;
  const { verifierId } = session.me;
  const [part, open] = usePart(VERIFIER_PARTS, guest);
  useOpenParts(guest ? null : {});
  const [me, setMe] = useState(session.me);
  const [rules, setRules] = useState<Rules | null>(null);
  const [allowed, setAllowed] = useState(NO_PHONES);
  const [results, setResults] = useState<ResultJson[] | null>(null);
  const answers = results ?? NONE;
  const checks = useChecks(answers, keys);
  const orders = useOrder(token, verifierId, answers, checks);
  const [names, setNames] = useState<Names>({});
  const [focus, setFocus] = useState<string | null>(null);
  const { up } = useServer();
  const [problem, setProblem] = useState<string | null>(null);
  const edition = useRef<number | null | undefined>(undefined); // the one in `rules`
  const tag = useRef<string | null>(null); // of the list in `results`

  const load = useCallback(async () => {
    try {
      const headers = auth(token);
      const [account, devices, asked] = await Promise.all([
        api<AccountJson>("GET", "/api/me", { headers }),
        api<PhonesJson>("GET", "/api/devices", { headers }),
        api<{ queries: ResultJson[] }>("GET", "/api/queries", { headers: tag.current ? { ...headers, "if-none-match": tag.current } : headers }),
      ]);
      const statuses = [account.status, devices.status, asked.status];
      if (statuses.includes(401)) return onSignOut();
      const failed = statuses.find((s) => s !== 200 && s !== 304);
      if (failed) throw new Error(httpProblem(failed));
      if (edition.current !== devices.body.registryVersion) {
        setRules(await fetchRules());
        edition.current = devices.body.registryVersion;
      }
      setMe(account.body);
      setAllowed(devices.body);
      if (asked.status === 200) {
        setResults(asked.body.queries);
        tag.current = asked.tag;
      }
      setProblem(null);
    } catch (e) {
      setProblem(describe(e));
    }
  }, [token, onSignOut]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    void loadNames(verifierId).then(setNames);
  }, [verifierId]);

  // The phones with names first, in the order of their names.
  const phones = useMemo<PhonesJson>(() => {
    const place = ({ deviceId }: { deviceId: string }) => names[deviceId] || "\uffff";
    return { ...allowed, devices: [...allowed.devices].sort((a, b) => place(a).localeCompare(place(b))) };
  }, [allowed, names]);

  function rename(deviceId: string, name: string) {
    const next = { ...names, [deviceId]: name };
    setNames(next);
    void saveNames(verifierId, next);
  }

  async function sendIn(useKeys: () => Promise<DeviceKeys>) {
    try {
      const next = await sendKey(token, me, await useKeys());
      setMe(next.me);
      onSession(next);
      say("Key sent. The admin can approve it now.");
    } catch (e) {
      setProblem(describe(e));
    }
  }

  const focused = useMemo<Focus | null>(() => {
    const r = answers.find((result) => result.queryId === focus);
    return r ? { queryId: r.queryId, asked: r.zone, answered: r.answeredZone, state: r.state } : null;
  }, [answers, focus]);

  // A valid answer as a file that anybody can check later, on the Check screen.
  async function saveReceipt(result: ResultJson) {
    try {
      const edition = await fetchEdition(result.edition!);
      if (typeof edition === "string") return setProblem(edition);
      const order = orders[result.queryId];
      const receipt = receiptFor(result, edition, serverNow(), order?.state === "shown" ? order.logged : undefined);
      saveFile(`queryguard-receipt-${result.queryId.slice(0, 8)}.json`, JSON.stringify(receipt, null, 2));
      say("Receipt saved. Anybody can check it on Check a receipt.");
    } catch (e) {
      setProblem(describe(e));
    }
  }

  const answered = answers.filter((r) => r.state !== "waiting").length;
  // Read at once when something happens only while it shows; once a minute does otherwise.
  const stamp = part === HISTORY ? `${answers.length} ${answered} ${allowed.devices.length}` : "";
  const ownLog = useOwnLog(token, rules !== null, rules?.registry?.logKey, answers, stamp);
  if (!rules || !results) return problem ? <NotLoaded problem={problem} /> : <Loading>Opening the dashboard…</Loading>;

  const { registry } = rules;
  const standing = standingOf(me, keys, rules);
  const mayAsk = standing.may;
  const tools = { token, me, keys, registry, mayAsk, onSignOut };
  const [title, about] = HEADS[part];
  // Until the first approval there is nothing to do here but wait for it.
  const waiting = !mayAsk && answers.length === 0 && part !== HISTORY;
  return (
    <main className="page verifier">
      {guest && <Tabs label="Parts of the dashboard" value={part} tabs={VERIFIER_PARTS.map((p) => [p.to, p.name] as const)} onChange={open} />}
      <PageHead title={title} actions={<Account standing={standing} rules={rules} me={me} keys={keys} onSignOut={guest ? undefined : onSignOut} />}>
        {about}
      </PageHead>
      <div className="stack">
        {problem && up !== false && (
          <Note tone="bad" alert>
            {problem}
          </Note>
        )}
        {ownLog.reading && isAlarming(ownLog.reading) && part !== HISTORY && (
          <Note
            tone="bad"
            alert
            actions={
              <button className="button secondary compact" onClick={() => open(HISTORY)}>
                See what this browser found
              </button>
            }
          >
            The server's log doesn't hold up: something in it was changed or left out.
          </Note>
        )}
        {!standing.may && part !== HISTORY && (
          <Blocked standing={standing} rules={rules} me={me} keys={keys} onMakeKey={() => void sendIn(() => makeSigner(me.verifierId))} onSendKey={() => void sendIn(async () => keys!)} />
        )}
        {part === "/verifier" && !waiting && (
          <AskForm
            {...tools}
            phones={phones}
            names={names}
            focus={focused}
            onAsked={(result) => {
              setResults((r) => [result, ...(r ?? []).filter((x) => x.queryId !== result.queryId)]);
              setFocus(result.queryId);
              void load();
            }}
          >
            <Answers
              results={answers}
              checks={checks}
              orders={orders}
              names={names}
              zones={registry?.zones ?? []}
              uniform={registry?.policy.refusals === "uniform"}
              focus={focus}
              onFocus={setFocus}
              onReceipt={(result) => void saveReceipt(result)}
            />
          </AskForm>
        )}
        {part === "/verifier/attendance" && !waiting && (
          <AttendanceTab {...tools} phones={phones} results={answers} checks={checks} names={names} onRename={rename} onAsked={() => void load()} />
        )}
        {part === "/verifier/headcount" && !waiting && <HeadcountTab {...tools} />}
        {part === HISTORY && <History name={me.name} zones={rules.registry?.zones ?? []} {...ownLog} />}
      </div>
    </main>
  );
}

const NONE: ResultJson[] = [];

const NotLoaded = ({ problem }: { problem: string }) => (
  <main className="page">
    <Note tone="bad" alert>
      {problem} The dashboard keeps trying.
    </Note>
  </main>
);
