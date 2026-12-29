// The sheet of a round: who proved that they were there, who didn't, and what the verifier
// says about them itself. Used for attendance taken now and for rounds planned ahead.

import { useId, useState, type FormEvent, type ReactNode } from "react";
import type { RegisteredZone } from "#core/registry.ts";
import type { ResultJson } from "#core/wire.ts";
import { nameOf } from "../shared/answerText.ts";
import { Confirm, Dialog } from "../shared/Dialog.tsx";
import { saveFile } from "../shared/files.ts";
import { dayClock, hourMinute, plural, shortId, whenText } from "../shared/format.ts";
import { describe } from "../shared/http.ts";
import { Icon } from "../shared/Icon.tsx";
import { Print } from "../shared/Print.tsx";
import { Rating } from "../shared/Rating.tsx";
import { Segmented } from "../shared/Segmented.tsx";
import { serverNow } from "../shared/time.ts";
import { warn } from "../shared/toast.tsx";
import { Badge, Card, Note } from "../shared/ui.tsx";
import type { Check } from "./check.ts";
import type { Desk } from "./desk.ts";
import { WhoseDialog } from "./People.tsx";
import { BY_HAND, BY_HAND_LOOK, csvOf, detailOf, fileNameOf, LOOK, MARK, sheetOf, wasThere, whoText, type ByHand, type Mark, type Round, type Row } from "./sheet.ts";

const OTHERS = ["elsewhere", "no-proof", "denied", "refused", "waiting", "checking", "not-valid", "not-asked", "gone"] as const;

export type Answers = { results: readonly ResultJson[]; checks: Record<string, Check>; zones: RegisteredZone[] };

export function RoundSheet(props: Answers & { round: Round; desk: Desk; mayAsk: boolean; choice?: ReactNode }) {
  const { round, desk, mayAsk, choice, results, checks, zones } = props;
  const { rounds, names } = desk;
  const [open, setOpen] = useState<"delete" | "print" | { row: Row; at: number } | { whose: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const standing = rounds.standing(round);
  const close = () => setOpen(null);

  if (standing === "planned" || standing === "missed") return <Planned {...props} />;

  const rows = sheetOf(round, new Map(results.map((r) => [r.queryId, r])), checks, names);
  const count = (mark: Mark) => rows.filter((r) => r.mark === mark && !r.byHand).length;
  const byHand = rows.filter((r) => r.byHand).length;
  const again = mayAsk ? rounds.canAskAgain(round).length : 0;
  const about = `${nameOf(zones, round.zone) ?? round.zoneName}, ${whenText(round)}`;

  async function askAgain() {
    setAsking(true);
    await rounds.askAgain(round).catch((e) => warn(describe(e)));
    setAsking(false);
  }

  return (
    <Card
      flush
      title={`${rows.filter(wasThere).length} of ${rows.length} present`}
      about={
        <>
          {about}. {round.parts > 1 ? `Asked for ${round.parts} moments spread over it` : "Asked for one moment in it"}, for {round.purpose}.{round.note && ` ${round.note}.`}
        </>
      }
      actions={
        <>
          {choice}
          <button className="button secondary" onClick={() => saveFile(fileNameOf(round), `\uFEFF${csvOf([{ round, rows }], zones)}`, "text/csv")}>
            <Icon name="download" />
            Spreadsheet
          </button>
          <button className="button quiet square" aria-label="Print this sheet" title="Print this sheet" onClick={() => setOpen("print")}>
            <Icon name="print" />
          </button>
          <button className="button quiet square" aria-label="Delete this sheet" title="Delete this sheet" onClick={() => setOpen("delete")}>
            <Icon name="trash" />
          </button>
        </>
      }
      foot={
        <p className="quiet small">
          <strong>No proof</strong> doesn't mean absent: the phone may have been off or late, or its owner may keep the place private. Ask the person before you hold it
          against them. Names and marks stay in this browser.
        </p>
      }
    >
      {(OTHERS.some((m) => count(m) > 0) || byHand > 0 || again > 0) && (
        <div className="sheet-sum">
          {OTHERS.filter((m) => count(m) > 0).map((m) => (
            <Badge key={m} {...LOOK[m]}>
              {count(m)} {MARK[m].toLowerCase()}
            </Badge>
          ))}
          {byHand > 0 && <Badge icon="edit">{byHand} marked by you</Badge>}
          {again > 0 && standing === "done" && (
            <button className="text-button small" disabled={asking} onClick={() => void askAgain()}>
              <Icon name="refresh" size={16} />
              Ask {again === rows.length ? "them all" : plural(again, "phone")} again
            </button>
          )}
        </div>
      )}
      <div className="table-scroll">
        <table className="table sheet">
          <thead>
            <tr>
              <th scope="col">Person</th>
              <th scope="col">Result</th>
              <th scope="col">Evidence</th>
              <th scope="col">
                <span className="visually-hidden">What you can do</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, at) => (
              <tr key={at}>
                <td>
                  <PersonCell row={row} onSay={() => setOpen({ whose: row.deviceId })} />
                </td>
                <td>
                  <ResultCell row={row} zones={zones} />
                </td>
                <td>{evidenceOf(row) ?? <span className="quiet">None</span>}</td>
                <td className="row-actions">
                  <button className="button quiet compact" onClick={() => setOpen({ row, at })}>
                    {row.byHand ? "Change" : "Mark"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open === "delete" && (
        <Confirm
          title="Delete this sheet?"
          yes="Delete it"
          danger
          onYes={() => {
            close();
            void rounds.remove([round]);
          }}
          onNo={close}
        >
          <p>The answers behind it stay with your other answers, and in the server's log. What you marked by hand is lost.</p>
        </Confirm>
      )}
      {open === "print" && (
        <Print title={`Attendance: ${round.zoneName}, ${whenText(round)}`} about={`${rows.filter(wasThere).length} of ${rows.length} present. For ${round.purpose}.${round.note ? ` ${round.note}.` : ""}`} onDone={close}>
          <PaperSheet rows={rows} zones={zones} />
        </Print>
      )}
      {open !== null && typeof open === "object" && "row" in open && <MarkDialog row={open.row} onMark={(mark) => void rounds.setByHand(round, open.at, mark).then(close)} onClose={close} />}
      {open !== null && typeof open === "object" && "whose" in open && <WhoseDialog deviceId={open.whose} desk={desk} onClose={close} />}
    </Card>
  );
}

function PersonCell({ row, onSay }: { row: Row; onSay: () => void }) {
  const more = [row.number, row.group].filter(Boolean).join(", ");
  if (row.name) {
    return (
      <>
        <strong>{row.name}</strong>
        {more && <span className="sub">{more}</span>}
      </>
    );
  }
  return (
    <>
      <span className="id nowrap">{shortId(row.deviceId)}</span>
      <button className="text-button small" onClick={onSay}>
        Say whose it is
      </button>
    </>
  );
}

function ResultCell({ row, zones }: { row: Row; zones: RegisteredZone[] }) {
  const { byHand, mark } = row;
  const detail = detailOf(row, zones);
  return (
    <>
      {byHand && (
        <>
          <Badge {...BY_HAND_LOOK[byHand.mark]}>{BY_HAND[byHand.mark]}, by hand</Badge>
          <span className="sub">
            {byHand.why} <span className="nowrap">({dayClock(byHand.at)})</span>
          </span>
        </>
      )}
      <span className={byHand ? "was" : undefined}>
        <Badge {...LOOK[mark]}>{MARK[mark]}</Badge>
        {detail && <span className="sub">{detail}</span>}
      </span>
    </>
  );
}

function evidenceOf(row: Row): ReactNode {
  const level = row.ended?.level ?? row.answer?.assurance?.level;
  return level && <Rating level={level} />;
}

function PaperSheet({ rows, zones }: { rows: Row[]; zones: RegisteredZone[] }) {
  return (
    <table>
      <thead>
        <tr>
          {["Name", "Number", "Group", "Result", "Marked by hand"].map((h) => (
            <th key={h}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i}>
            <td>{row.name || `Phone ${shortId(row.deviceId)}`}</td>
            <td>{row.number}</td>
            <td>{row.group}</td>
            <td>
              {MARK[row.mark]}. {detailOf(row, zones)}
            </td>
            <td>{row.byHand && `${BY_HAND[row.byHand.mark]}: ${row.byHand.why}`}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------------- what the verifier says itself ----------------

const MARKS = [
  ["present", "Present"],
  ["absent", "Absent"],
  ["excused", "Excused"],
] as const satisfies readonly (readonly [ByHand["mark"], string])[];

const USUAL_REASONS = ["Seen there in person", "Phone flat or switched off", "Phone left at home", "No signal", "Forgot to start recording", "On leave", "Sick", "The visit was called off"];
const LONGEST_REASON = 200;

function MarkDialog({ row, onMark, onClose }: { row: Row; onMark: (mark: ByHand | undefined) => void; onClose: () => void }) {
  const [mark, setMark] = useState<ByHand["mark"]>(row.byHand?.mark ?? "present");
  const [why, setWhy] = useState(row.byHand?.why ?? "");
  const form = useId();
  const reasons = useId();
  function submit(event: FormEvent) {
    event.preventDefault();
    onMark({ mark, why: why.trim(), at: serverNow() });
  }
  return (
    <Dialog
      title={`Mark ${row.name || `phone ${shortId(row.deviceId)}`} by hand`}
      onClose={onClose}
      foot={
        <>
          {row.byHand && (
            <button className="button secondary" onClick={() => onMark(undefined)}>
              Take the mark off
            </button>
          )}
          <button className="button" type="submit" form={form} disabled={!why.trim()}>
            Save
          </button>
        </>
      }
    >
      <form id={form} onSubmit={submit}>
        <p className="quiet dialog-lead">What the phone showed stays on the sheet beside it, and in the file.</p>
        <div className="field">
          <Segmented label="Mark" name="mark" full value={mark} options={MARKS} onChange={setMark} />
        </div>
        <div className="field">
          <label htmlFor={`${form}-why`}>Why</label>
          <input id={`${form}-why`} type="text" list={reasons} maxLength={LONGEST_REASON} autoComplete="off" value={why} onChange={(e) => setWhy(e.target.value)} />
          <datalist id={reasons}>
            {USUAL_REASONS.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
        </div>
      </form>
    </Dialog>
  );
}

// ---------------- before it is asked ----------------

function Planned({ round, desk, mayAsk, zones }: Parameters<typeof RoundSheet>[0]) {
  const { rounds } = desk;
  const [taking, setTaking] = useState<Round[] | null>(null); // back, that is
  const missed = rounds.standing(round) === "missed";
  const now = serverNow();
  const over = round.tEnd <= now;

  async function takeBack() {
    if (!round.series) return setTaking([round]);
    const later = await rounds.between(round.tEnd, round.tEnd + 400 * 86_400);
    setTaking(later.filter((r) => r.series === round.series && r.takenAt === null));
  }

  return (
    <Card
      title={whoText(round)}
      about={`${nameOf(zones, round.zone) ?? round.zoneName}, ${whenText(round)}`}
      actions={
        <button className="button secondary" onClick={() => void takeBack()}>
          <Icon name="trash" />
          Take it back
        </button>
      }
    >
      <div className="stack">
        {missed ? (
          <Note
            tone="wait"
            actions={
              <button className="button secondary compact" onClick={() => void rounds.fillIn(round)}>
                Fill it in by hand
              </button>
            }
          >
            <strong>It wasn't asked in time.</strong> This dashboard wasn't open while the phones still remembered, so nothing can be proved about it any more.
          </Note>
        ) : (
          <Note icon="clock">
            {over ? (mayAsk ? "Its time is over, and it is asked within a minute or two." : "Its time is over, but you may not ask right now.") : `It is asked by itself soon after ${hourMinute(round.tEnd)}, if this dashboard is open then, or as soon as you open it.`}
          </Note>
        )}
        <dl className="facts">
          <div>
            <dt>For</dt>
            <dd>{round.purpose}</dd>
          </div>
          <div>
            <dt>Wants</dt>
            <dd>{round.parts > 1 ? `A proof for each of ${round.parts} stretches of the time` : "A proof for one moment of the time"}</dd>
          </div>
          {round.note && (
            <div>
              <dt>Note</dt>
              <dd>{round.note}</dd>
            </div>
          )}
        </dl>
      </div>
      {taking && (
        <Confirm
          title="Take it back?"
          yes={taking.length > 1 ? "Only this one" : "Take it back"}
          onYes={() => {
            setTaking(null);
            void rounds.remove([round]);
          }}
          onNo={() => setTaking(null)}
        >
          <p>Nobody will be asked about it. No phone has heard of it so far.</p>
          {taking.length > 1 && (
            <div className="actions">
              <button
                className="button danger"
                onClick={() => {
                  setTaking(null);
                  void rounds.remove(taking);
                }}
              >
                {taking.length === 2 ? "This and the next one" : `This and the ${taking.length - 1} after it`}
              </button>
            </div>
          )}
        </Confirm>
      )}
    </Card>
  );
}
