// The whole system at work on one screen: ten simulated phones, each running the real phone
// app, and a college that takes attendance, counts heads, and then tries to find out more
// than it should.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { bareShape, type Shape } from "#core/geo.ts";
import type { HeadcountsJson, HeadcountView, ResultJson } from "#core/wire.ts";
import type { Snapshot } from "../phone/engine.ts";
import { Link } from "../router.tsx";
import { nameOf, provedText, whyDenied } from "../shared/answerText.ts";
import { across, clock, coords, headcountReason, plural, reasonText, REFUSED, sizeText } from "../shared/format.ts";
import { api, describe, httpProblem } from "../shared/http.ts";
import { Icon } from "../shared/Icon.tsx";
import { useServer } from "../shared/server.ts";
import { serverNow } from "../shared/time.ts";
import { Badge, Card, Note, PageHead } from "../shared/ui.tsx";
import { Count } from "../verifier/HeadcountTab.tsx";
import { auth, type Session } from "../verifier/session.ts";
import { askAll, detailOf, loadNames, loadRounds, LOOK, MARK, saveNames, saveRounds, sheetOf, type Round } from "../verifier/sheet.ts";
import { signedHeadcount, signedQuestion } from "../verifier/signer.ts";
import { useChecks } from "../verifier/useChecks.ts";
import { Dashboard } from "../verifier/VerifierApp.tsx";
import { whatStartingDoes, type College } from "./college.ts";
import type { CrowdPhone } from "./crowd.ts";
import { CrowdMap } from "./CrowdMap.tsx";
import { getState, start, stop, subscribe, tell, tidyRules, type DemoState, type Story } from "./demo.ts";
import { BEEN_SECONDS, PEOPLE, PURPOSE, spotOf, VERIFIER_ID, VERIFIER_NAME } from "./story.ts";
import "./demo.css";

const GUESS_METRES = 40;

export function DemoScreen() {
  const state = useSyncExternalStore(subscribe, getState);
  const [dashboard, setDashboard] = useState(false);
  useEffect(() => {
    scrollTo(0, 0); // not returned: newer browsers give back a promise, which isn't a clean-up
  }, [dashboard, state.at]);
  if (state.at !== "on") return <Curtain state={state} />;
  if (dashboard) return <CollegeDashboard college={state.college} onBack={() => setDashboard(false)} />;
  return <Stage college={state.college} phones={state.phones} story={state.story} onDashboard={() => setDashboard(true)} />;
}

// ---------------- before it starts ----------------

function Curtain({ state }: { state: Exclude<DemoState, { at: "on" }> }) {
  const [does, setDoes] = useState<Awaited<ReturnType<typeof whatStartingDoes>> | null>(null);
  const { back } = useServer();
  useEffect(() => {
    whatStartingDoes().then(setDoes, () => undefined);
  }, [state, back]);

  const problem = state.at === "off" ? (state.problem ?? does?.problem) : undefined;
  const doing = state.at === "stopping" ? "Switching the phones off…" : state.at === "starting" ? (state.step === "rules" ? "Publishing the rules…" : "Switching on ten phones…") : null;
  return (
    <main className="page">
      <section className="card demo-curtain" aria-labelledby="demo-title">
        <div>
          <h1 id="demo-title">See the whole system work</h1>
          <p className="lead">A college, a hall, and ten people with phones. Take attendance, count heads, then try to find out exactly where someone is.</p>
          <p>
            The people are simulated. Their phones run the same app as the <Link to="/phone">Phone</Link> screen, each with its own key, and talk to this
            server the way a real one does.
          </p>
          {problem && (
            <p className="error" role="alert">
              {problem}
            </p>
          )}
          <div className="actions">
            <button className="button" onClick={() => void start()} disabled={doing !== null || does?.problem !== undefined}>
              {doing ? <span className="spinner" /> : <Icon name="play" />}
              {doing ?? "Start the demo"}
            </button>
            {does?.inRules && does.own && !doing && (
              <button className="button secondary" onClick={() => void tidyRules()}>
                Take the demo out of the rules
              </button>
            )}
          </div>
          <p className="quiet small" role="status">
            {does?.inRules
              ? `The demo's two zones and its verifier, ${VERIFIER_NAME}, are in this server's rules already.`
              : `Starting adds two zones and a verifier, ${VERIFIER_NAME}, to this server's rules and publishes them as the next edition. You can take them out again afterwards.`}
            {does && !does.own && !does.problem && " It also makes this browser the server's admin, as opening the Admin screen would."}
          </p>
        </div>
        <Plan />
      </section>
    </main>
  );
}

// The hall and the campus from above, with everyone in their place.
const PLAN = { half: 100, corner: 141, campus: 283 };

function Plan() {
  return (
    <svg className="demo-plan" viewBox="-300 -300 600 600" role="img" aria-label="A plan of a round campus with a square hall: eight people in the hall, one elsewhere on the campus and one outside it">
      <circle r={PLAN.campus} className="plan-campus" />
      <rect x={-PLAN.half} y={-PLAN.half} width={2 * PLAN.half} height={2 * PLAN.half} className="plan-room" />
      {PEOPLE.map((person) => {
        const [east, north] = spotOf(person, PLAN);
        return (
          <g key={person.name} transform={`translate(${east} ${-north})`}>
            <circle r="13" className="plan-disc" />
            <text y="5" textAnchor="middle">
              {person.name[0]}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// ---------------- while it is on ----------------

type Answers = { results: Map<string, ResultJson>; checks: ReturnType<typeof useChecks>; problem: string | null };

// What the college's dashboard would have: everything it asked and what came back, with
// each proof checked in this browser.
function useAnswers({ token, keys }: College): Answers {
  const [list, setList] = useState<ResultJson[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const tag = useRef<string | null>(null);
  useEffect(() => {
    const load = async () => {
      try {
        const { status, body, tag: next } = await api<{ queries: ResultJson[] }>("GET", "/api/queries", { headers: { ...auth(token), ...(tag.current ? { "if-none-match": tag.current } : {}) } });
        if (status !== 200 && status !== 304) throw new Error(status === 401 ? "The college was signed out. Stop the demo and start it again." : httpProblem(status));
        if (status === 200) {
          setList(body.queries);
          tag.current = next;
        }
        setProblem(null);
      } catch (e) {
        setProblem(describe(e));
      }
    };
    void load();
    const timer = setInterval(() => void load(), 1500);
    return () => clearInterval(timer);
  }, [token]);
  const checks = useChecks(list, keys);
  const results = useMemo(() => new Map(list.map((r) => [r.queryId, r])), [list]);
  return { results, checks, problem };
}

const usePhone = ({ engine }: CrowdPhone): Snapshot => useSyncExternalStore(engine.subscribe, engine.getSnapshot);

function Stage({ college, phones, story, onDashboard }: { college: College; phones: CrowdPhone[]; story: Story; onDashboard: () => void }) {
  const { hall, campus } = college;
  const answers = useAnswers(college);
  const chosen = phones.find((p) => p.person.name === story.chosen) ?? phones[0];
  const zones = useMemo(() => [campus, hall], [campus, hall]);
  const names = useMemo(() => Object.fromEntries(phones.map((p) => [p.deviceId, p.person.name])), [phones]);
  const rows = story.round ? sheetOf(story.round, answers.results, answers.checks, names) : [];
  const markOf = (p: CrowdPhone) => rows.find((r) => r.deviceId === p.deviceId)?.mark;

  // The same names on the dashboard's own attendance sheet.
  useEffect(() => {
    void loadNames(VERIFIER_ID).then((old) => saveNames(VERIFIER_ID, { ...old, ...names }));
  }, [names]);

  const guesses = (story.guesses[chosen.person.name]?.queryIds ?? []).flatMap((id) => answers.results.get(id) ?? []);
  const known = guesses.find((r) => r.state === "proved")?.answeredZone ?? null;
  const dots = phones.map((p) => {
    const { simulated } = p.engine.getSnapshot().settings;
    const mark = markOf(p);
    return { name: p.person.name, ...simulated, look: mark ? LOOK[mark].tone : "" };
  });

  return (
    <main className="page demo">
      <PageHead
        title="Ten phones and a college"
        actions={
          <button className="button secondary" onClick={() => void stop()}>
            Stop the demo
          </button>
        }
      >
        You can see where everyone is because this page made them up. The server and the college can't.
      </PageHead>
      {answers.problem && (
        <Note tone="bad" alert>
          {answers.problem}
        </Note>
      )}
      <div className="demo-grid">
        <div className="card demo-people">
          <CrowdMap zones={zones} dots={dots} chosen={chosen.person.name} asked={guesses.map((r) => r.zone)} known={known} onChoose={(name) => tell({ chosen: name })} />
          <ul className="people">
            {phones.map((p) => (
              <li key={p.deviceId}>
                <button className="person" aria-pressed={p === chosen} onClick={() => tell({ chosen: p.person.name })}>
                  <span className={`disc ${dots.find((d) => d.name === p.person.name)!.look}${p === chosen ? " chosen" : ""}`} aria-hidden="true">
                    {p.person.name[0]}
                  </span>
                  <span>
                    <strong>{p.person.name}</strong> is {p.person.about}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <ol className="stack demo-steps">
          <Attendance college={college} phones={phones} round={story.round} rows={rows} />
          <Heads college={college} headcountId={story.headcountId} />
          <Corner key={chosen.deviceId} college={college} phone={chosen} story={story} guesses={guesses} />
          <Sent key={`sent ${chosen.deviceId}`} phone={chosen} />
          <Step title="Try the rest yourself">
            <p>The college has a dashboard of its own, with every kind of question, its history, and receipts anybody can check.</p>
            <div className="actions">
              <button className="button secondary" onClick={onDashboard}>
                Open the college's dashboard
              </button>
            </div>
          </Step>
        </ol>
      </div>
    </main>
  );
}

const Step = ({ title, children }: { title: string; children: ReactNode }) => (
  <li>
    <Card title={title} className="step">
      {children}
    </Card>
  </li>
);

const Problem = ({ text }: { text: string | null }) =>
  text && (
    <p className="error" role="alert">
      {text}
    </p>
  );

// ---- attendance ----

function Attendance({ college, phones, round, rows }: { college: College; phones: CrowdPhone[]; round: Round | null; rows: ReturnType<typeof sheetOf> }) {
  const { token, keys, hall, campus } = college;
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  async function take() {
    setProblem(null);
    setAsking(true);
    const tEnd = serverNow();
    const about = { zone: bareShape(hall), zoneName: hall.name, purpose: PURPOSE, parts: 1, tStart: tEnd - BEEN_SECONDS + 1, tEnd };
    let taken: Round = { id: crypto.randomUUID(), ...about, takenAt: tEnd, asked: [] };
    try {
      await askAll(taken, { keys, verifierId: VERIFIER_ID, headers: auth(token) }, phones.map((p) => p.deviceId), (r) => {
        taken = r;
        tell({ round: r });
      });
      await saveRounds(VERIFIER_ID, [taken, ...(await loadRounds(VERIFIER_ID))]);
    } catch (e) {
      setProblem(describe(e));
    } finally {
      setAsking(false);
    }
  }

  const zones = [hall, campus];
  const open = rows.some((r) => r.mark === "waiting" || r.mark === "checking");
  const silent = rows.filter((r) => r.mark === "no-proof").map((r) => r.name);
  return (
    <Step title="Take attendance">
      <p>The college asks each phone one question: were you in {hall.name} at some moment in the last 15 minutes?</p>
      {round && (
        <ul className="marks">
          {rows.map((row) => (
            <li key={row.deviceId}>
              <strong>{row.name}</strong>
              <span>
                <Badge {...LOOK[row.mark]}>{MARK[row.mark]}</Badge>
                {row.mark !== "waiting" && detailOf(row, zones) && <span className="sub">{detailOf(row, zones)}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {round && !open && !asking && silent.length > 1 && (
        <p className="small">
          <strong>{list(silent)}</strong> look the same to the college. It can't tell who was elsewhere from who keeps the place private.
        </p>
      )}
      <Problem text={problem} />
      <div className="actions">
        <button className={round ? "button secondary" : "button"} onClick={() => void take()} disabled={asking || open}>
          {(asking || open) && <span className="spinner" />}
          {asking || open ? "Phones are answering" : round ? "Take it again" : `Ask all ${phones.length} phones`}
        </button>
      </div>
    </Step>
  );
}

const list = (names: string[]) => (names.length < 2 ? names.join() : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

// ---- a headcount ----

function Heads({ college, headcountId }: { college: College; headcountId: string | null }) {
  const { token, keys, hall, campus } = college;
  const headers = useMemo(() => auth(token), [token]);
  const [view, setView] = useState<HeadcountView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (!headcountId) return;
    const load = async () => {
      const { status, body } = await api<HeadcountsJson>("GET", "/api/headcounts", { headers }).catch(() => ({ status: 0, body: null }));
      const mine = status === 200 && body?.headcounts.find((h) => h.headcountId === headcountId);
      if (!mine) return;
      setView(mine);
      if (mine.state !== "open") clearInterval(timer);
    };
    const timer = setInterval(() => void load(), 2000);
    void load();
    return () => clearInterval(timer);
  }, [headcountId, headers]);

  async function count() {
    setProblem(null);
    setStarting(true);
    try {
      const tEnd = serverNow();
      const about = { verifierId: VERIFIER_ID, zone: bareShape(hall), purpose: PURPOSE, tStart: tEnd - BEEN_SECONDS + 1, tEnd };
      const { status, body } = await api<{ headcountId?: string; reason?: string; message?: string }>("POST", "/api/headcounts", { headers, body: await signedHeadcount(keys, about, 60) });
      if (status === 201) tell({ headcountId: body.headcountId! });
      else setProblem(body?.message ?? `It wasn't started: ${headcountReason(body?.reason)}.`);
    } catch (e) {
      setProblem(describe(e));
    } finally {
      setStarting(false);
    }
  }

  const open = view?.state === "open";
  return (
    <Step title="Count heads without names">
      <p>
        How many phones were in the hall? Each one that was sends a mark at a random moment in the next minute. A mark proves it was there, and nothing in it says whose
        it is.
      </p>
      {view && (
        <ol className="counts">
          <Count h={view} zones={[hall, campus]} keys={keys} headers={headers} />
        </ol>
      )}
      <Problem text={problem} />
      <div className="actions">
        <button className={view ? "button secondary" : "button"} onClick={() => void count()} disabled={starting || open}>
          {(starting || open) && <span className="spinner" />}
          {open ? `Counting until ${clock(view.closesAt)}` : view ? "Count again" : "Count the phones"}
        </button>
      </div>
    </Step>
  );
}

// ---- trying to place someone ----

// Where the college's guesses fall, in metres east and north of the person: right on them at
// first, then a little to every side, as someone closing in would.
const AIM = [[0, 0], [14, 0], [-12, 9], [0, -15], [9, 12], [-16, -4], [6, -9], [-6, 16], [16, 7], [-9, -13], [3, 5], [-3, -6]];

function Corner({ college, phone, story, guesses }: { college: College; phone: CrowdPhone; story: Story; guesses: ResultJson[] }) {
  const { token, keys, hall, campus } = college;
  const { person, deviceId } = phone;
  const { settings, rules } = usePhone(phone);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const zones = [hall, campus];
  const { queryIds, stopped } = story.guesses[person.name] ?? { queryIds: [], stopped: null };
  const told = rules.organisations.find((o) => o.verifiers.some((v) => v.verifierId === VERIFIER_ID)); // what the phone has told the college

  // One question about a small circle around the person. False once no more can be asked.
  async function guess(made: { queryIds: string[]; stopped: string | null }) {
    const [east, north] = AIM[made.queryIds.length % AIM.length];
    const { lat, lon } = settings.simulated;
    const zone: Shape = { lat: round(lat + north / 111_200), lon: round(lon + east / (111_200 * Math.cos((lat * Math.PI) / 180))), radiusMetres: GUESS_METRES };
    const tEnd = serverNow();
    const body = await signedQuestion(keys, { verifierId: VERIFIER_ID, deviceId, side: "inside", zone, purpose: PURPOSE, parts: 1, tStart: tEnd - BEEN_SECONDS + 1, tEnd });
    const reply = await api<ResultJson & { reason?: string }>("POST", "/api/queries", { headers: auth(token), body });
    const next = reply.status === 201 ? { ...made, queryIds: [...made.queryIds, reply.body.queryId] } : { ...made, stopped: reasonText(reply.body?.reason) };
    tell({ guesses: { ...story.guesses, [person.name]: next } });
    return next;
  }

  async function ask(all: boolean) {
    setProblem(null);
    setAsking(true);
    try {
      let made = await guess({ queryIds, stopped });
      while (all && !made.stopped) made = await guess(made);
    } catch (e) {
      setProblem(describe(e));
    } finally {
      setAsking(false);
    }
  }

  const waiting = queryIds.length > guesses.length || guesses.some((r) => r.state === "waiting");
  const last = guesses.find((r) => r.state !== "waiting"); // the latest first
  return (
    <Step title={`Try to pin ${person.name} down`}>
      <p>
        Say someone at the college guesses exactly where {person.name} is, and asks about a circle {2 * GUESS_METRES} m across right there. Pick anyone on the left.
      </p>
      {last && <Note icon={last.state === "proved" || last.state === "denied" ? "wide" : "hidden"}>{verdict(last, zones, person.name)}</Note>}
      {queryIds.length > 0 && (
        <p className="small">
          {plural(queryIds.length, "guess", "guesses")} so far{waiting && ", still being answered"}.{" "}
          {told && Number.isFinite(told.placing)
            ? `All the college's answers together place ${person.name} in an area ${across(told.placing)}, and no closer.`
            : `The college's answers don't place ${person.name} anywhere.`}
        </p>
      )}
      {stopped && <p className="small">Then the questions stopped: {stopped}.</p>}
      <Problem text={problem} />
      <div className="actions">
        <button className={last ? "button secondary" : "button"} onClick={() => void ask(false)} disabled={asking || waiting || stopped !== null}>
          {last ? "Guess again" : "Ask about that circle"}
        </button>
        {last && !stopped && (
          <button className="button" onClick={() => void ask(true)} disabled={asking || waiting}>
            Keep guessing until it's stopped
          </button>
        )}
      </div>
      <p className="quiet small">
        Without QueryGuard, 15 to 19 questions like these find a phone to within 50 m. <Link to="/lab">See it happen in the attack lab</Link>.
      </p>
    </Step>
  );
}

const round = (degrees: number) => Math.round(degrees * 1e6) / 1e6;

function verdict(result: ResultJson, zones: College["registry"]["zones"], name: string): string {
  const { state, answeredZone, refusal, assurance, issuedAt } = result;
  if ((state === "proved" || state === "denied") && answeredZone) {
    const where = nameOf(zones, answeredZone) ?? "That zone";
    const denied = state === "denied" ? ` Even that proof doesn't count: ${whyDenied(assurance!, issuedAt)}.` : "";
    return `The phone wouldn't answer for that circle. It proved only this: ${provedText(result, zones)}. ${where} is ${sizeText(answeredZone)}.${denied}`;
  }
  if (state === "refused" && refusal) return `The phone refused: ${REFUSED[refusal]}.`;
  return `No proof. The college can't tell whether ${name} was elsewhere, or keeps the place private.`;
}

// ---- what went over the wire ----

const pretty = (message: unknown) => JSON.stringify(message, (_, v: unknown) => (typeof v === "bigint" ? v.toString() : v), 2);

function Sent({ phone }: { phone: CrowdPhone }) {
  const { person } = phone;
  const { settings, log, kept } = usePhone(phone);
  return (
    <Step title={`Read what ${person.name}'s phone sent`}>
      <dl className="facts">
        <div>
          <dt>Kept on the phone</dt>
          <dd>
            Its position, <span className="numbers">{coords(settings.simulated.lat, settings.simulated.lon)}</span>, and every reading in{" "}
            {plural(kept, "sealed batch", "sealed batches")}
          </dd>
        </div>
        <div>
          <dt>Sent, the latest first</dt>
          <dd>Open any of them to read the message itself.</dd>
        </div>
      </dl>
      <ol className="sent">
        {log.map((entry, i) => (
          <li key={log.length - i}>
            <span className="quiet small numbers">{clock(entry.at)}</span>
            {entry.sent === undefined ? (
              <span>{entry.text}</span>
            ) : (
              <details>
                <summary>{entry.text}</summary>
                <pre>{pretty(entry.sent)}</pre>
              </details>
            )}
          </li>
        ))}
      </ol>
    </Step>
  );
}

// ---------------- the college's own dashboard ----------------

function CollegeDashboard({ college, onBack }: { college: College; onBack: () => void }) {
  const [session, setSession] = useState<Session>({ token: college.token, me: college.me, keys: college.keys });
  return (
    <>
      <p className="demo-back">
        <button className="button secondary compact" onClick={onBack}>
          <Icon name="arrow" size={16} className="back" />
          Back to the demo
        </button>
        <span className="small">The ten phones are still on, and answer what you ask here.</span>
      </p>
      <Dashboard session={session} guest onSession={setSession} onSignOut={onBack} />
    </>
  );
}
