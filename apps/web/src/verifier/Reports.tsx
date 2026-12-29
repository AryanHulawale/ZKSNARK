// Reports: what the rounds of some weeks say about each person, on the screen, on paper, or as
// a spreadsheet for payroll, billing or whoever asks for proof of a visit.

import { useMemo, useState, type ReactNode } from "react";
import { keepingFor } from "#core/keeping.ts";
import { Link } from "../router.tsx";
import { saveFile } from "../shared/files.ts";
import { day, isoDay, lasting, plural, shortId } from "../shared/format.ts";
import { Icon } from "../shared/Icon.tsx";
import { Print } from "../shared/Print.tsx";
import { serverNow } from "../shared/time.ts";
import { Card, Empty, Note, Stat, Stats } from "../shared/ui.tsx";
import type { DeskTools } from "./Attendance.tsx";
import { useBetween } from "./desk.ts";
import { useChoice } from "./fields.tsx";
import { groupsOf } from "./people.ts";
import { dayOf, firstDayOfWeek, spanOf, type Span } from "./plan.ts";
import { hours, percent, reportOf, reportToCsv, shareThere, totalOf, type Line } from "./report.ts";
import { csvOf, sheetOf } from "./sheet.ts";

const SPANS = [
  ["week", "This week"],
  ["last-week", "Last week"],
  ["month", "This month"],
  ["last-month", "Last month"],
  ["own", "Own dates"],
] as const satisfies readonly (readonly [Span | "own", string])[];

const inOrder = (a: string, b: string): [string, string] => (a <= b ? [a, b] : [b, a]);
const secondsOf = (date: string) => new Date(`${date}T00:00:00`).getTime() / 1000;

// Counts that are often all nought: their column shows once one of them isn't.
const SOMETIMES = [
  ["byHand", "By hand"],
  ["noProof", "No proof or not asked"],
  ["denied", "Denied"],
  ["absent", "Absent"],
  ["excused", "Excused"],
] as const satisfies readonly (readonly [keyof Line, string])[];

export function Reports({ registry, desk, results, checks }: DeskTools) {
  const { rounds, people, names } = desk;
  const zones = registry?.zones ?? [];
  const [span, setSpan] = useState<(typeof SPANS)[number][0]>("week");
  const now = serverNow();
  const today = isoDay(new Date(now * 1000));
  const [[first, last], setOwn] = useState([today, today]);
  const [group, setGroup] = useChoice(["", ...groupsOf(people)]);
  const [printing, setPrinting] = useState(false);

  const { from, to } = span === "own" ? { from: secondsOf(first), to: dayOf(secondsOf(last)).to } : spanOf(span, now, firstDayOfWeek());
  const kept = useBetween(rounds, from, to);
  const taken = useMemo(() => (kept ?? []).filter((r) => r.takenAt !== null), [kept]);
  const missed = (kept ?? []).filter((r) => rounds.standing(r) === "missed").length;
  const { lines, open } = useMemo(() => reportOf(taken, people, group || undefined), [taken, people, group]);
  const total = totalOf(lines);
  const more = SOMETIMES.filter(([key]) => total[key] > 0);

  const when = `${day(from)} to ${day(to)}`;
  const file = (kind: string) => `${kind}-${isoDay(new Date(from * 1000))}-to-${isoDay(new Date(to * 1000))}.csv`;
  function saveDetails() {
    const answers = new Map(results.map((r) => [r.queryId, r]));
    const sheets = taken.map((round) => ({ round, rows: sheetOf(round, answers, checks, names).filter((row) => !group || row.group === group) }));
    saveFile(file("rounds"), `\uFEFF${csvOf(sheets, zones)}`, "text/csv");
  }

  return (
    <>
      <section className="card report-choice" aria-label="What to report on">
        <label>
          <span className="field-label">When</span>
          <select value={span} onChange={(e) => setSpan(e.target.value as typeof span)}>
            {SPANS.map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </select>
        </label>
        {span === "own" && (
          <>
            <label>
              <span className="field-label">First day</span>
              <input type="date" value={first} max={last} onChange={(e) => setOwn(inOrder(e.target.value || first, last))} />
            </label>
            <label>
              <span className="field-label">Last day</span>
              <input type="date" value={last} min={first} onChange={(e) => setOwn(inOrder(first, e.target.value || last))} />
            </label>
          </>
        )}
        {groupsOf(people).length > 0 && (
          <label>
            <span className="field-label">Who</span>
            <select value={group} onChange={(e) => setGroup(e.target.value)}>
              <option value="">Everybody</option>
              {groupsOf(people).map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
          </label>
        )}
        <div className="actions">
          <button className="button secondary" disabled={lines.length === 0} onClick={() => setPrinting(true)}>
            <Icon name="print" />
            Print
          </button>
          <button className="button secondary" disabled={taken.length === 0} onClick={saveDetails}>
            <Icon name="download" />
            Every round
          </button>
          <button className="button" disabled={lines.length === 0} onClick={() => saveFile(file("report"), `\uFEFF${reportToCsv(lines)}`, "text/csv")}>
            <Icon name="download" />
            Summary
          </button>
        </div>
      </section>

      {open > 0 && (
        <Note icon="clock">
          {plural(open, "answer is", "answers are")} still on the way, and {open === 1 ? "isn't" : "aren't"} counted yet.
        </Note>
      )}
      {missed > 0 && (
        <Note tone="wait">
          {plural(missed, "planned round was", "planned rounds were")} never asked, and {missed === 1 ? "isn't" : "aren't"} counted. You can fill {missed === 1 ? "it" : "them"} in by hand
          in the <Link to="/verifier/schedule">schedule</Link>.
        </Note>
      )}

      {lines.length > 0 && (
        <Stats>
          <Stat icon="people" label="Were there" value={percent(shareThere(total)) || "None due"}>
            {plural(lines.length, "person", "people")} in {plural(taken.length, "round")}
          </Stat>
          <Stat icon="verified" label="Proved by a phone" value={total.proved} />
          <Stat icon="edit" label="Marked by hand" value={total.byHand + total.absent + total.excused} />
          <Stat icon="hidden" label="Without a proof" value={total.noProof + total.denied} />
        </Stats>
      )}

      <Card
        flush
        title={when}
        about="Times somebody was excused don't count against them."
        foot={
          <p className="quiet small">
            Rounds and marks are kept in this browser for {lasting(keepingFor(registry?.policy).answers)}, as the admin's rules say, and then deleted. Save a report you need for longer.
          </p>
        }
      >
        {lines.length === 0 ? (
          <Empty icon="chart" title={kept === null ? "Adding it up" : "No rounds in this time"}>
            Take attendance or plan rounds, and what came of them is added up here.
          </Empty>
        ) : (
          <div className="table-scroll">
            <table className="table report">
              <thead>
                <tr>
                  <th scope="col">Person</th>
                  <th scope="col" className="numbers">
                    Rounds
                  </th>
                  <th scope="col" className="numbers">
                    There
                  </th>
                  <th scope="col" className="numbers">
                    Proved
                  </th>
                  {more.map(([key, name]) => (
                    <th key={key} scope="col" className="numbers">
                      {name}
                    </th>
                  ))}
                  {total.seconds > 0 && (
                    <th scope="col" className="numbers">
                      Hours shown
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <tr key={line.id}>
                    <td>
                      <LineName line={line} />
                    </td>
                    <td className="numbers">{line.rounds}</td>
                    <td className="numbers">
                      <strong>{percent(shareThere(line))}</strong>
                    </td>
                    <td className="numbers">{line.proved}</td>
                    {more.map(([key]) => (
                      <td key={key} className="numbers">
                        {line[key]}
                      </td>
                    ))}
                    {total.seconds > 0 && <td className="numbers">{hours(line.seconds)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {printing && (
        <Print title={`Report: ${when}`} about={`${group ? `${group}. ` : ""}Were there: ${percent(shareThere(total))} of the times they had to be.`} onDone={() => setPrinting(false)}>
          <PaperReport lines={lines} />
        </Print>
      )}
    </>
  );
}

function LineName({ line: { id, name, number, group } }: { line: Line }): ReactNode {
  const more = [number, group].filter(Boolean).join(", ");
  return (
    <>
      {name ? <strong>{name}</strong> : <span className="id nowrap">{shortId(id)}</span>}
      {more && <span className="sub">{more}</span>}
    </>
  );
}

function PaperReport({ lines }: { lines: Line[] }) {
  return (
    <table>
      <thead>
        <tr>
          {["Name", "Number", "Group", "Rounds", "There", "Proved", ...SOMETIMES.map(([, name]) => name), "Hours shown"].map((h) => (
            <th key={h}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.id}>
            <td>{l.name || `Phone ${shortId(l.id)}`}</td>
            <td>{l.number}</td>
            <td>{l.group}</td>
            <td>{l.rounds}</td>
            <td>{percent(shareThere(l))}</td>
            <td>{l.proved}</td>
            {SOMETIMES.map(([key]) => (
              <td key={key}>{l[key]}</td>
            ))}
            <td>{hours(l.seconds)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
