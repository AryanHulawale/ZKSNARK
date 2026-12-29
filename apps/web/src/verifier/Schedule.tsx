// The schedule: who should be where, planned ahead. Once a round's time is over, the phones
// are asked by themselves while the dashboard is open, and the answers wait here.

import { useId, useMemo, useRef, useState, type FormEvent } from "react";
import { csvText } from "#core/csv.ts";
import { keepingFor } from "#core/keeping.ts";
import type { Window } from "#core/protocol.ts";
import type { RegisteredZone } from "#core/registry.ts";
import { Dialog } from "../shared/Dialog.tsx";
import { FileBox, openFile } from "../shared/FilePick.tsx";
import { hourMinute, isoDay, lasting, plural } from "../shared/format.ts";
import { describe } from "../shared/http.ts";
import { Icon } from "../shared/Icon.tsx";
import type { IconName } from "../shared/icons.ts";
import { Segmented } from "../shared/Segmented.tsx";
import { serverNow } from "../shared/time.ts";
import { say } from "../shared/toast.tsx";
import { Badge, Card, Empty, Note, type Tone } from "../shared/ui.tsx";
import type { DeskTools } from "./Attendance.tsx";
import { useBetween, type Desk } from "./desk.ts";
import { HowField, partsFor, PurposeField, TOO_SHORT, useChoice, useWho, WhoField, ZoneSelect, type How } from "./fields.tsx";
import { Example, Found, Problems } from "./People.tsx";
import { dayOf, firstDayOfWeek, localOrder, mostAsked, orderIn, plannedRound, planFromFile, repeated, summaryOf, toLookAt, weekOf, type DateOrder } from "./plan.ts";
import type { Rounds } from "./rounds.ts";
import { RoundSheet } from "./RoundSheet.tsx";
import { LOOK, MARK, whoText, type Round } from "./sheet.ts";

const DAY = 86_400;

const FILTERS = [
  ["all", "All"],
  ["look", "To look at"],
  ["planned", "Planned"],
] as const;
type Filter = (typeof FILTERS)[number][0];

const local = (date: string) => new Date(`${date}T00:00:00`);
const secondsOf = (date: string) => local(date).getTime() / 1000;
const dayName = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const fullDay = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });
const shortDay = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

export function Schedule({ me, registry, phones, desk, mayAsk, results, checks }: DeskTools) {
  const { rounds, people } = desk;
  const zones = registry?.zones ?? [];
  const purposes = registry?.verifiers.find((v) => v.verifierId === me.verifierId)?.purposes ?? [];
  const today = isoDay(new Date(serverNow() * 1000));
  const [day, setDay] = useState(today);
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<"plan" | "import" | null>(null);
  const sheet = useRef<HTMLDivElement>(null);

  const week = useMemo(() => weekOf(day, firstDayOfWeek()), [day]);
  // Kept by their end, and shown on the day they begin: a night shift ends on the next.
  const kept = useBetween(rounds, secondsOf(week[0]), secondsOf(week[6]) + 2 * DAY);
  const byDay = useMemo(() => {
    const days = new Map<string, Round[]>(week.map((d) => [d, []]));
    for (const round of kept ?? []) days.get(isoDay(new Date(round.tStart * 1000)))?.push(round);
    for (const list of days.values()) list.sort((a, b) => a.tStart - b.tStart || a.tEnd - b.tEnd);
    return days;
  }, [kept, week]);
  const looks = (round: Round) => toLookAt(round, rounds.standing(round));
  const ofDay = byDay.get(day) ?? [];
  const shown = ofDay.filter((r) => filter === "all" || (filter === "look" ? looks(r) : r.takenAt === null));
  const [roundId, setRoundId] = useChoice(shown.map((r) => r.id));
  const round = shown.find((r) => r.id === roundId);

  const most = useMemo(() => mostAsked(ofDay, { people, allowed: new Set(phones.devices.map((d) => d.deviceId)) }), [ofDay, people, phones.devices]);
  const move = (days: number) => setDay(isoDay(new Date(dayOf(secondsOf(day), days).from * 1000)));
  const back = keepingFor(registry?.policy).phone;

  function choose(id: string) {
    setRoundId(id);
    sheet.current?.scrollIntoView({ block: "nearest" });
  }

  const planOne = (
    <button className="button" disabled={zones.length === 0 || purposes.length === 0} onClick={() => setOpen("plan")}>
      <Icon name="plus" />
      Plan a round
    </button>
  );
  const planMany = (
    <button className="button secondary" disabled={zones.length === 0 || purposes.length === 0} onClick={() => setOpen("import")}>
      <Icon name="upload" />
      Import a plan
    </button>
  );

  return (
    <>
      <section className="card week" aria-label="The week">
        <div className="week-head">
          <button className="button quiet square compact" aria-label="The week before" onClick={() => move(-7)}>
            <Icon name="arrow" size={16} className="back" />
          </button>
          <h2>
            {shortDay.format(local(week[0]))} to {shortDay.format(local(week[6]))}
          </h2>
          <button className="button quiet square compact" aria-label="The week after" onClick={() => move(7)}>
            <Icon name="arrow" size={16} />
          </button>
          {day !== today && (
            <button className="button secondary compact" onClick={() => setDay(today)}>
              Today
            </button>
          )}
          <input type="date" aria-label="Go to a day" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          <div className="actions">
            {planMany}
            {planOne}
          </div>
        </div>
        <div className="week-days">
          {week.map((d) => {
            const list = byDay.get(d) ?? [];
            const attention = list.filter(looks).length;
            return (
              <button key={d} className={d === today ? "week-day today" : "week-day"} aria-pressed={d === day} onClick={() => setDay(d)}>
                <span>{dayName.format(local(d))}</span>
                <strong className="numbers">{local(d).getDate()}</strong>
                <span className="sub">{list.length === 0 ? "Nothing" : plural(list.length, "round")}</span>
                {attention > 0 && (
                  <span className="waiting-count" title={`${attention} to look at`}>
                    {attention}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {registry && most > registry.policy.budget && (
        <Note tone="wait">
          <strong>More questions than the rules allow.</strong> These rounds ask one phone {most} times on this day, and {me.organisation} may ask each only{" "}
          {plural(registry.policy.budget, "time")} in 24 hours. The admin can raise that under Limits.
        </Note>
      )}

      <div className="schedule">
        <Card
          flush
          title={fullDay.format(local(day))}
          className="day-rounds"
          foot={
            <p className="quiet small">
              Phones are asked by themselves once a round's time is over, while this dashboard is open in a browser. Open it at least once every {lasting(back)}: that is how
              long phones remember.
            </p>
          }
        >
          {ofDay.length > 0 && (
            <div className="list-tools">
              <Segmented label="Which rounds" name="which-rounds" full value={filter} options={FILTERS} onChange={setFilter} />
            </div>
          )}
          {shown.length > 0 ? (
            <ul className="rows round-list">
              {shown.map((r) => (
                <li key={r.id}>
                  <button className="round-row" aria-pressed={r.id === roundId} onClick={() => choose(r.id)}>
                    <span className="numbers small">
                      {hourMinute(r.tStart)}
                      <span className="sub">{hourMinute(r.tEnd)}</span>
                    </span>
                    <span>
                      <strong>{whoText(r)}</strong>
                      <span className="sub">{[r.zoneName, r.note].filter(Boolean).join(", ")}</span>
                    </span>
                    <Outcome round={r} rounds={rounds} />
                  </button>
                </li>
              ))}
            </ul>
          ) : ofDay.length > 0 ? (
            <Empty icon="check" title={filter === "look" ? "Nothing to look at" : "Nothing left to ask"} />
          ) : (
            <Empty
              icon="calendar"
              title={kept === null ? "Looking" : "Nothing on this day"}
              actions={
                <>
                  {planOne}
                  {planMany}
                </>
              }
            >
              Plan a shift, a class, a visit or a patrol. Do it once, or for every week.
            </Empty>
          )}
        </Card>
        {round && (
          <div ref={sheet} className="day-sheet">
            <RoundSheet key={round.id} round={round} desk={desk} mayAsk={mayAsk} results={results} checks={checks} zones={zones} />
          </div>
        )}
      </div>

      {open === "plan" && (
        <PlanDialog
          day={day < today ? today : day}
          desk={desk}
          zones={zones}
          purposes={purposes}
          onPlanned={(first) => {
            setOpen(null);
            setFilter("all");
            setDay(isoDay(new Date(first.tStart * 1000)));
            setRoundId(first.id);
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {open === "import" && (
        <ImportDialog
          desk={desk}
          zones={zones}
          purposes={purposes}
          onPlanned={(first) => {
            setOpen(null);
            setFilter("all");
            setDay(isoDay(new Date(first.tStart * 1000)));
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

// How a round went, in a word.
function Outcome({ round, rounds }: { round: Round; rounds: Rounds }) {
  const standing = rounds.standing(round);
  const look = ((): { tone: Tone; icon: IconName; text: string } => {
    if (standing === "planned") return { tone: "plain", icon: "clock", text: "Planned" };
    if (standing === "missed") return { tone: "bad", icon: "alert", text: "Not asked" };
    const { there, all, open, excused } = summaryOf(round);
    if (all === 0) return { tone: "plain", icon: "minus", text: "Nobody" };
    if (standing !== "done" && open > 0) return { tone: "wait", icon: "clock", text: all === 1 ? "Waiting" : `${there} of ${all} so far` };
    const only = all === 1 ? round.asked[0] : undefined;
    if (only && !only.byHand && there === 0) {
      const mark = only.ended?.mark ?? "not-asked";
      return { ...LOOK[mark], text: MARK[mark] };
    }
    if (there + excused === all) return { tone: "good", icon: "check", text: all === 1 ? (excused ? "Excused" : "Present") : `${there} of ${all}` };
    return { tone: "info", icon: "people", text: all === 1 ? "Absent" : `${there} of ${all}` };
  })();
  return (
    <Badge tone={look.tone} icon={look.icon}>
      {look.text}
    </Badge>
  );
}

// ---------------- planning ----------------

type Planning = { desk: Desk; zones: RegisteredZone[]; purposes: string[]; onPlanned: (first: Round) => void; onClose: () => void };

const planned = (n: number) => say(n === 1 ? "Planned. It is asked by itself when its time is over." : `${n} rounds planned. Each is asked by itself when its time is over.`);

function PlanDialog({ day, desk, zones, purposes, onPlanned, onClose }: Planning & { day: string }) {
  const { people, rounds } = desk;
  const form = useId();
  const [whom, who, setWho] = useWho(people);
  const [zoneId, setZoneId] = useChoice(zones.map((z) => z.zoneId));
  const [purpose, setPurpose] = useChoice(purposes);
  const [date, setDate] = useState(day);
  const [[from, to], setTimes] = useState(["09:00", "17:00"]);
  const [weekly, setWeekly] = useState<"once" | "weekly">("once");
  const [days, setDays] = useState<number[]>(() => [local(day).getDay()]);
  const [until, setUntil] = useState(() => isoDay(new Date(dayOf(secondsOf(day), 27).from * 1000)));
  const [how, setHow] = useState<How>({ how: "moment", wanted: 4 });
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const result = ((): Window[] | string => {
    try {
      if (weekly === "weekly" && days.length === 0) return "Choose at least one day of the week.";
      return repeated({ date, from, to, days: weekly === "weekly" ? days : [], until });
    } catch (error) {
      return describe(error);
    }
  })();
  const first = typeof result === "string" ? result : result[0];
  const parts = partsFor(how, first);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const zone = zones.find((z) => z.zoneId === zoneId);
    if (typeof result === "string") return setProblem(result);
    if (!zone) return setProblem("Choose a zone.");
    if (how.how === "throughout" && parts === 1) return setProblem(TOO_SHORT);
    if (result[0].tEnd <= serverNow()) return setProblem("That time is over. Use Attendance to ask about it now.");
    const series = result.length > 1 ? crypto.randomUUID() : undefined;
    const made = result.map((time) => plannedRound({ zone, purpose, parts, who, note: note.trim() || undefined, series }, time));
    try {
      await rounds.plan(made);
      planned(made.length);
      onPlanned(made[0]);
    } catch (error) {
      setProblem(describe(error));
    }
  }

  const firstDay = firstDayOfWeek();
  return (
    <Dialog
      title="Plan a round"
      onClose={onClose}
      foot={
        <button className="button" type="submit" form={form}>
          {typeof result === "string" || result.length === 1 ? "Plan it" : `Plan ${result.length} rounds`}
        </button>
      }
    >
      <form id={form} onSubmit={submit} className="plan-form">
        <WhoField people={people} value={whom} onChange={setWho} />
        <div className="field">
          <span className="field-label">Where</span>
          <ZoneSelect zones={zones} value={zoneId} onChange={setZoneId} />
        </div>
        <PurposeField purposes={purposes} value={purpose} onChange={setPurpose} />
        <div className="field plan-when">
          <label>
            <span className="field-label">{weekly === "weekly" ? "From" : "On"}</span>
            <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            <span className="field-label">Starts</span>
            <input type="time" required value={from} onChange={(e) => setTimes([e.target.value, to])} />
          </label>
          <label>
            <span className="field-label">Ends</span>
            <input type="time" required value={to} onChange={(e) => setTimes([from, e.target.value])} />
          </label>
          {to < from && <p className="quiet small">It ends on the next day.</p>}
        </div>
        <div className="field">
          <Segmented
            label="How often"
            name="often"
            full
            value={weekly}
            options={[
              ["once", "Once"],
              ["weekly", "Every week"],
            ]}
            onChange={setWeekly}
          />
          {weekly === "weekly" && (
            <>
              <div className="day-picks" role="group" aria-label="On these days">
                {Array.from({ length: 7 }, (_, i) => (firstDay + i) % 7).map((d) => (
                  <label key={d} className={days.includes(d) ? "chosen" : undefined}>
                    <input type="checkbox" checked={days.includes(d)} onChange={(e) => setDays(e.target.checked ? [...days, d] : days.filter((x) => x !== d))} />
                    {dayName.format(new Date(2023, 0, 1 + d))}
                  </label>
                ))}
              </div>
              <label className="plan-until">
                <span>Until</span>
                <input type="date" required min={date} value={until} onChange={(e) => setUntil(e.target.value)} />
              </label>
            </>
          )}
        </div>
        <HowField value={how} time={first} onChange={setHow} />
        <div className="field">
          <label htmlFor={`${form}-note`}>Note (optional)</label>
          <input id={`${form}-note`} type="text" autoComplete="off" maxLength={200} placeholder="A job number, a course, a client" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {problem && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
      </form>
    </Dialog>
  );
}

const ORDERS: readonly (readonly [DateOrder, string])[] = [
  ["dmy", "31/12/2026"],
  ["mdy", "12/31/2026"],
];

function ImportDialog({ desk, zones, purposes, onPlanned, onClose }: Planning) {
  const { people, rounds } = desk;
  const [text, setText] = useState<string | null>(null);
  const [chosen, setOrder] = useState<DateOrder | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const order = chosen ?? (text === null ? undefined : orderIn(text)) ?? (localOrder() === "mdy" ? "mdy" : "dmy");
  const read = useMemo(() => {
    if (text === null) return null;
    try {
      return planFromFile(text, { people, zones, purposes, order });
    } catch (error) {
      return describe(error);
    }
  }, [text, order, people, zones, purposes]);
  const now = serverNow();
  const ahead = read && typeof read !== "string" ? read.rounds.filter((r) => r.tEnd > now) : [];
  const over = read && typeof read !== "string" ? read.rounds.length - ahead.length : 0;

  async function take(file: File) {
    setProblem(null);
    try {
      setText((await openFile(file)).text);
    } catch (error) {
      setProblem(describe(error));
    }
  }

  async function plan() {
    try {
      await rounds.plan(ahead);
      planned(ahead.length);
      onPlanned(ahead.reduce((a, b) => (b.tStart < a.tStart ? b : a)));
    } catch (error) {
      setProblem(describe(error));
    }
  }

  const wrong = problem ?? (typeof read === "string" ? read : null);
  return (
    <Dialog
      title="Import a plan"
      onClose={onClose}
      foot={
        text !== null && (
          <>
            <button
              className="button secondary"
              onClick={() => {
                setText(null);
                setOrder(null);
              }}
            >
              Another file
            </button>
            <button className="button" disabled={ahead.length === 0} onClick={() => void plan()}>
              Plan {plural(ahead.length, "round")}
            </button>
          </>
        )
      }
    >
      {wrong && <Note tone="bad">{wrong}</Note>}
      {text === null ? (
        <>
          <FileBox icon="calendar" title="Open a plan" accept=".csv,.txt,text/csv" onTake={(file) => void take(file)}>
            A CSV file from any spreadsheet, with a line for each round: Who, Zone, Date, From and To. For and Note are optional.
          </FileBox>
          <Example name="plan-example.csv" text={examplePlan(zones, purposes, people.map((p) => p.number || p.name))} />
        </>
      ) : (
        read &&
        typeof read !== "string" && (
          <>
            <Found>
              <li>
                <strong>{plural(ahead.length, "round")}</strong> to plan
              </li>
              {over > 0 && <li>{plural(over, "line is", "lines are")} about a time that is over, and left out</li>}
            </Found>
            <div className="field date-order">
              <span className="field-label">The last day of 2026 is written</span>
              <Segmented label="How dates are written" name="date-order" value={order} options={ORDERS} onChange={setOrder} />
            </div>
            <Problems of={read.problems} />
          </>
        )
      )}
    </Dialog>
  );
}

// An example that would work here, about tomorrow.
function examplePlan(zones: readonly RegisteredZone[], purposes: readonly string[], who: readonly string[]): string {
  const tomorrow = isoDay(new Date(dayOf(serverNow(), 1).from * 1000));
  return csvText([
    ["Who", "Zone", "Date", "From", "To", "For", "Note"],
    [who[0] ?? "", zones[0].name, tomorrow, "09:00", "12:30", purposes[0], "The first job"],
    [who[1] ?? "", (zones[1] ?? zones[0]).name, tomorrow, "13:30", "17:00", purposes[0], ""],
  ]);
}
