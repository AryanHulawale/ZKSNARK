import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { DeviceKeys } from "#core/device.ts";
import { receiptFor } from "#core/receipt.ts";
import type { AccountJson, PhonesJson, QueriesJson, ResultJson } from "#core/wire.ts";
import { currentMe, signOut as leaveAccount } from "../account/account.ts";
import { Link } from "../router.tsx";
import { isAlarming } from "../shared/auditText.ts";
import { saveFile } from "../shared/files.ts";
import { api, describe, httpProblem } from "../shared/http.ts";
import { again, pace, useServer } from "../shared/server.ts";
import { hosted } from "../shared/space.ts";
import { Tabs } from "../shared/Tabs.tsx";
import { serverNow } from "../shared/time.ts";
import { say } from "../shared/toast.tsx";
import { Gate, Loading, Note, PageHead } from "../shared/ui.tsx";
import { useOpenParts } from "../shell/parts.ts";
import { VERIFIER_PARTS } from "../shell/places.ts";
import { usePart } from "../shell/usePart.ts";
import { Answers } from "./Answers.tsx";
import { AskForm } from "./AskForm.tsx";
import { Attendance } from "./Attendance.tsx";
import { Connect } from "./Connect.tsx";
import { useDesk } from "./desk.ts";
import { HeadcountTab } from "./HeadcountTab.tsx";
import { History } from "./History.tsx";
import { useOrder } from "./order.ts";
import { joined } from "./older.ts";
import { useOwnLog } from "./ownLog.ts";
import { People } from "./People.tsx";
import { Reports } from "./Reports.tsx";
import { fetchEdition, fetchRules, type Rules } from "./rules.ts";
import { Schedule } from "./Schedule.tsx";
import { auth, sendKey, signIn, type Session } from "./session.ts";
import { makeSigner } from "./signer.ts";
import { Account, Blocked, standingOf } from "./Standing.tsx";
import { useChecks } from "./useChecks.ts";
import { forgetToken, rememberToken, savedToken } from "./token.ts";
import type { Focus } from "./ZoneMap.tsx";
import "./verifier.css";

const NO_PHONES: PhonesJson = { budget: 0, devices: [], registryVersion: null };
const HISTORY = "/verifier/history";
const PEOPLE = "/verifier/people";
const CONNECT = "/verifier/connect";
const FOR_GUESTS = VERIFIER_PARTS.filter((p) => p.to !== CONNECT);
const ALWAYS_OPEN = [HISTORY, PEOPLE, CONNECT]; // also before the admin's first approval

const HEADS: Record<string, [title: string, about: string]> = {
  "/verifier": ["Ask a phone", "It proves that it was there, or sends no proof. You never receive its location."],
  "/verifier/attendance": ["Attendance", "Ask many phones the same question at once, and keep a sheet of who proved it."],
  "/verifier/schedule": ["Schedule", "Plan who should be where. Their phones are asked by themselves when the time is over."],
  [PEOPLE]: ["People", "Who you ask about, and whose phone is whose. Their names never reach the server."],
  "/verifier/reports": ["Reports", "How often each person was there, and whether a phone proved it or you marked it by hand."],
  "/verifier/headcount": ["Headcount", "Learn at least how many phones were in a zone, and never which ones."],
  [HISTORY]: ["History", "Your part of the server's audit log. It leaves out other verifiers' entries, so the numbers skip."],
  [CONNECT]: ["Connect", "Have your own systems told when an answer is in, or let them ask."],
};

export function VerifierApp() {
  const [session, setSession] = useState<Session | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [opening, setOpening] = useState(true);
  const { back } = useServer();

  // Whoever has a password signs out of the whole organisation with it.
  const signOut = useCallback(() => {
    if (currentMe()?.role === "verifier") return void leaveAccount();
    void forgetToken().then(() => setSession(null));
  }, []);

  const enter = useCallback(async (token: string) => {
    setProblem(null);
    try {
      const next = await signIn(token);
      if (!next) await forgetToken();
      else if (token !== (await savedToken())) rememberToken(token);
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
    if (signedIn) return;
    void savedToken()
      .then((token) => (token ? enter(token) : undefined))
      .finally(() => setOpening(false));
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
          {hosted && (
            <>
              Have a username and password? <Link to="/account">Sign in with those</Link>.{" "}
            </>
          )}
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
  const [older, setOlder] = useState<string | null>(null); // where the answers before these begin
  const answers = results ?? NONE;
  const checks = useChecks(token, answers, keys);
  const orders = useOrder(token, verifierId, answers, checks);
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
        api<QueriesJson>("GET", "/api/queries", { headers: tag.current ? { ...headers, "if-none-match": tag.current } : headers }),
      ]);
      const statuses = [account.status, devices.status, asked.status];
      if (statuses.includes(401)) return onSignOut();
      const failed = statuses.find((s) => s !== 200 && s !== 304);
      if (failed) throw new Error(httpProblem(failed));
      if (edition.current !== devices.body.registryVersion) {
        setRules(await fetchRules(token));
        edition.current = devices.body.registryVersion;
      }
      setMe(account.body);
      setAllowed(devices.body);
      if (asked.status === 200) {
        const { queries, next } = asked.body;
        setResults((before) => joined(queries, before, next !== null));
        if (tag.current === null || next === null) setOlder(next);
        tag.current = asked.tag;
      }
      setProblem(null);
    } catch (e) {
      setProblem(describe(e));
    }
  }, [token, onSignOut]);

  // Quickly while an answer is on its way.
  const awaited = results?.some((r) => r.state === "waiting") ?? false;
  useEffect(() => again(awaited ? 3000 : pace(3000), () => void load()), [load, awaited]);

  async function showOlder() {
    try {
      const { status, body } = await api<QueriesJson>("GET", `/api/queries?before=${older}`, { headers: auth(token) });
      if (status !== 200) throw new Error(httpProblem(status));
      setResults((now) => [...(now ?? []), ...body.queries]);
      setOlder(body.next);
    } catch (e) {
      setProblem(describe(e));
    }
  }

  const standing = rules && standingOf(me, keys, rules);
  const registry = rules?.registry ?? null;
  const desk = useDesk(verifierId, { token, keys, registry, allowed: allowed.devices, phones: allowed, may: standing?.may ?? false, results, onSignOut });
  const { names } = desk;

  // The phones with names first, in the order of their names.
  const phones = useMemo<PhonesJson>(() => {
    const place = ({ deviceId }: { deviceId: string }) => names[deviceId] || "\uffff";
    return { ...allowed, devices: [...allowed.devices].sort((a, b) => place(a).localeCompare(place(b))) };
  }, [allowed, names]);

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
      const edition = await fetchEdition(token, result.edition!);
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
  if (!rules || !standing || !results) return problem ? <NotLoaded problem={problem} /> : <Loading>Opening the dashboard…</Loading>;

  const mayAsk = standing.may;
  const tools = { token, me, keys, registry, mayAsk, onSignOut };
  const deskTools = { me, registry, phones, desk, mayAsk, results: answers, checks };
  const [title, about] = HEADS[part];
  // Until the first approval there is nothing to do here but wait for it, and to draw up a list.
  const waiting = !mayAsk && answers.length === 0 && !ALWAYS_OPEN.includes(part);
  return (
    <main className="page verifier">
      {guest && <Tabs label="Parts of the dashboard" value={part} tabs={FOR_GUESTS.map((p) => [p.to, p.name] as const)} onChange={open} />}
      <PageHead title={title} actions={<Account standing={standing} rules={rules} me={me} keys={keys} onSignOut={guest ? undefined : onSignOut} onCopyLoaded={guest || hosted ? undefined : desk.reload} />}>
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
              onOlder={older === null ? undefined : showOlder}
            />
          </AskForm>
        )}
        {part === "/verifier/attendance" && !waiting && <Attendance {...deskTools} />}
        {part === "/verifier/schedule" && !waiting && <Schedule {...deskTools} />}
        {part === PEOPLE && <People me={me} phones={phones} desk={desk} />}
        {part === "/verifier/reports" && !waiting && <Reports {...deskTools} />}
        {part === "/verifier/headcount" && !waiting && <HeadcountTab {...tools} />}
        {part === CONNECT && <Connect token={token} onSignOut={onSignOut} />}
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
