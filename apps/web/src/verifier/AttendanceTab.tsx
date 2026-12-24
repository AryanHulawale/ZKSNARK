// Attendance: the same question to every phone that lets this verifier ask, and a sheet of
// who proved it.

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import type { DeviceKeys } from "#core/device.ts";
import { bareShape } from "#core/geo.ts";
import { zonesCovering, type RegisteredZone, type SignedRegistry } from "#core/registry.ts";
import { needsCode } from "#core/siteCode.ts";
import type { AccountJson, PhonesJson, ResultJson } from "#core/wire.ts";
import { nameOf } from "../shared/answerText.ts";
import { Confirm } from "../shared/Dialog.tsx";
import { saveFile } from "../shared/files.ts";
import { dayClock, momentsText, plural, shortId } from "../shared/format.ts";
import { api, describe } from "../shared/http.ts";
import { Icon } from "../shared/Icon.tsx";
import { Rating } from "../shared/Rating.tsx";
import { serverNow } from "../shared/time.ts";
import { Badge, Card, Empty } from "../shared/ui.tsx";
import { checkProof, type Check } from "./check.ts";
import { HowField, partsFor, PurposeField, TOO_SHORT, useChoice, ZoneSelect, type How } from "./fields.tsx";
import { askAll, csvOf, detailOf, fileNameOf, loadRounds, LOOK, MARK, saveRounds, sheetOf, type Mark, type Names, type Round } from "./sheet.ts";
import { TimeField, windowOf, type Times } from "./TimeField.tsx";
import { ZoneMap } from "./ZoneMap.tsx";

const NO_ROUNDS: Round[] = [];

export function AttendanceTab(props: {
  token: string;
  me: AccountJson;
  keys: DeviceKeys | null;
  registry: SignedRegistry | null;
  phones: PhonesJson;
  mayAsk: boolean;
  results: ResultJson[];
  checks: Record<string, Check>;
  names: Names;
  onRename: (deviceId: string, name: string) => void;
  onAsked: () => void;
  onSignOut: () => void;
}) {
  const { token, me, keys, registry, phones, mayAsk, results, checks, names, onRename, onAsked, onSignOut } = props;
  const { verifierId } = me;
  const headers = useMemo(() => ({ authorization: `Bearer ${token}` }), [token]);
  const [rounds, setRounds] = useState(NO_ROUNDS);
  const [roundId, setRoundId] = useChoice(rounds.map((r) => r.id));
  const zones = registry?.zones ?? [];

  useEffect(() => {
    void loadRounds(verifierId).then(setRounds);
  }, [verifierId]);

  const keepRound = async (round: Round) => {
    const next = [round, ...(await loadRounds(verifierId)).filter((r) => r.id !== round.id)];
    await saveRounds(verifierId, next);
    setRounds(next);
  };
  const dropRound = async (id: string) => {
    const next = (await loadRounds(verifierId)).filter((r) => r.id !== id);
    await saveRounds(verifierId, next);
    setRounds(next);
  };

  const round = rounds.find((r) => r.id === roundId);
  return (
    <div className="work">
      <RoundForm
        headers={headers}
        me={me}
        keys={keys}
        registry={registry}
        phones={phones}
        mayAsk={mayAsk}
        onRound={async (r) => {
          setRoundId(r.id);
          await keepRound(r);
          onAsked();
        }}
        onSignOut={onSignOut}
      />
      {round ? (
        <Sheet
          key={round.id}
          round={round}
          choice={
            rounds.length > 1 && (
              <select className="which-sheet" aria-label="Sheet" value={roundId} onChange={(e) => setRoundId(e.target.value)}>
                {rounds.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.zoneName}, {dayClock(r.tEnd)}
                  </option>
                ))}
              </select>
            )
          }
          headers={headers}
          keys={keys}
          results={results}
          checks={checks}
          names={names}
          zones={zones}
          onRename={onRename}
          onDelete={() => void dropRound(round.id)}
        />
      ) : (
        <Card>
          <Empty icon="verified" title="No attendance taken yet">
            Choose a zone and a time, and ask every phone at once. The sheet shows up here.
          </Empty>
        </Card>
      )}
    </div>
  );
}

function RoundForm(props: {
  headers: Record<string, string>;
  me: AccountJson;
  keys: DeviceKeys | null;
  registry: SignedRegistry | null;
  phones: PhonesJson;
  mayAsk: boolean;
  onRound: (round: Round) => Promise<void>;
  onSignOut: () => void;
}) {
  const { headers, me, keys, registry, phones, mayAsk, onRound, onSignOut } = props;
  const { devices } = phones;
  const zones = useMemo<RegisteredZone[]>(() => registry?.zones ?? [], [registry]);
  const purposes = registry?.verifiers.find((v) => v.verifierId === me.verifierId)?.purposes ?? [];
  const [zoneId, setZoneId] = useChoice(zones.map((z) => z.zoneId));
  const [purpose, setPurpose] = useChoice(purposes);
  const [times, setTimes] = useState<Times>({ span: "15", from: "", to: "" });
  const [how, setHow] = useState<How>({ how: "moment", wanted: 4 });
  const [asking, setAsking] = useState<number | null>(null); // how many so far
  const [error, setError] = useState<string | null>(null);
  const zone = zones.find((z) => z.zoneId === zoneId) ?? null;
  const parts = partsFor(how, windowOf(times, serverNow()));

  async function take(event: FormEvent) {
    event.preventDefault();
    if (!zone || !keys) return;
    const time = windowOf(times, serverNow());
    if (typeof time === "string") return setError(time);
    if (how.how === "throughout" && parts === 1) return setError(TOO_SHORT);
    setError(null);
    let round: Round = { id: crypto.randomUUID(), zoneName: zone.name, zone: bareShape(zone), purpose, parts, ...time, takenAt: serverNow(), asked: [] };
    setAsking(0);
    try {
      const signedIn = await askAll(round, { keys, verifierId: me.verifierId, headers }, devices.map((d) => d.deviceId), (r) => {
        round = r;
        setAsking(r.asked.length);
      });
      if (!signedIn) onSignOut();
    } catch (e) {
      setError(describe(e));
    } finally {
      setAsking(null);
      if (round.asked.length > 0) await onRound(round);
    }
  }

  return (
    <form className="card work-form" onSubmit={take} aria-label="Take attendance">
      <PurposeField purposes={purposes} value={purpose} onChange={setPurpose} />
      <div className="field">
        <span className="field-label">Where</span>
        {zones.length > 0 ? <ZoneSelect zones={zones} value={zoneId} onChange={setZoneId} /> : <p className="quiet small">There are no registered zones yet.</p>}
        <ZoneMap
          small
          zones={zones}
          about={zone}
          focus={null}
          onPick={(lat, lon) => {
            const under = zonesCovering({ zones }, { lat, lon, radiusMetres: 0 })[0];
            if (under) setZoneId(under.zoneId);
          }}
        />
        {zone && needsCode(zone, { side: "inside" }) && (
          <p className="quiet small">It has a site screen: a proof counts only if the phone scanned the code there during that time.</p>
        )}
      </div>
      <TimeField times={times} onChange={setTimes} />
      <HowField value={how} time={windowOf(times, serverNow())} onChange={setHow} />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="button wide" type="submit" disabled={!mayAsk || !zone || !purpose || devices.length === 0 || asking !== null}>
        {asking !== null && <span className="spinner" />}
        {asking !== null ? `Asked ${asking} of ${devices.length}` : devices.length === 0 ? "No phone lets you ask yet" : `Ask ${plural(devices.length, "phone")}`}
      </button>
      <p className="quiet small">It uses one of {me.organisation}'s questions about each phone.</p>
    </form>
  );
}

const OTHERS = ["elsewhere", "no-proof", "denied", "refused", "waiting", "checking", "not-valid", "not-asked"] as const;

function Sheet(props: {
  round: Round;
  choice: ReactNode; // of another sheet
  headers: Record<string, string>;
  keys: DeviceKeys | null;
  results: ResultJson[];
  checks: Record<string, Check>;
  names: Names;
  zones: RegisteredZone[];
  onRename: (deviceId: string, name: string) => void;
  onDelete: () => void;
}) {
  const { round, choice, headers, keys, results, names, zones, onRename, onDelete } = props;
  const [deleting, setDeleting] = useState(false);
  const older = useOlder(round, results, headers, keys);
  const answers = new Map([...older.answers, ...results].map((r) => [r.queryId, r]));
  const rows = sheetOf(round, answers, { ...older.checks, ...props.checks }, names);
  const count = (mark: Mark) => rows.filter((r) => r.mark === mark).length;

  function save() {
    const file = csvOf(round, rows, (row) => [MARK[row.mark], detailOf(row, zones)].filter(Boolean).join(". "));
    saveFile(fileNameOf(round), `\uFEFF${file}`, "text/csv");
  }

  return (
    <Card
      flush
      title={`${count("present")} of ${rows.length} present`}
      about={
        <>
          Inside {nameOf(zones, round.zone) ?? round.zoneName} {momentsText(round)}, for {round.purpose}. Taken at {dayClock(round.takenAt)}.
        </>
      }
      actions={
        <>
          {choice}
          <button className="button secondary" onClick={save}>
            <Icon name="download" />
            Spreadsheet
          </button>
          <button className="button quiet square" aria-label="Delete this sheet" title="Delete this sheet" onClick={() => setDeleting(true)}>
            <Icon name="trash" />
          </button>
        </>
      }
      foot={
        <p className="quiet small">
          <strong>No proof</strong> doesn't mean absent: the phone may have been off or late, or its owner may keep the place private. Ask the person before
          you hold it against them. The names stay in this browser.
        </p>
      }
    >
      {OTHERS.some((m) => count(m) > 0) && (
        <p className="sheet-sum">
          {OTHERS.filter((m) => count(m) > 0).map((m) => (
            <Badge key={m} {...LOOK[m]}>
              {count(m)} {MARK[m].toLowerCase()}
            </Badge>
          ))}
        </p>
      )}
      <div className="table-scroll">
        <table className="table sheet">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Phone</th>
              <th scope="col">Result</th>
              <th scope="col">Evidence</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.deviceId}>
                <td>
                  <input type="text" aria-label={`Name for phone ${shortId(row.deviceId)}`} placeholder="Name" maxLength={60} value={row.name} onChange={(e) => onRename(row.deviceId, e.target.value)} />
                </td>
                <td>
                  <span className="id quiet nowrap">{shortId(row.deviceId)}</span>
                </td>
                <td>
                  <Badge {...LOOK[row.mark]}>{MARK[row.mark]}</Badge>
                  {detailOf(row, zones) && <span className="sub">{detailOf(row, zones)}</span>}
                </td>
                <td>{row.answer?.assurance ? <Rating level={row.answer.assurance.level} /> : <span className="quiet">None</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {deleting && (
        <Confirm
          title="Delete this sheet?"
          yes="Delete it"
          danger
          onYes={() => {
            setDeleting(false);
            onDelete();
          }}
          onNo={() => setDeleting(false)}
        >
          <p>The answers behind it stay with your other answers, and in the server's log.</p>
        </Confirm>
      )}
    </Card>
  );
}

// Answers of a round so old that the dashboard's own list doesn't have them any more.
function useOlder(round: Round, results: ResultJson[], headers: Record<string, string>, keys: DeviceKeys | null) {
  const [answers, setAnswers] = useState<ResultJson[]>([]);
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const missing = round.asked.flatMap((a) => (a.queryId && !results.some((r) => r.queryId === a.queryId) ? [a.queryId] : [])).join(" ");
  useEffect(() => {
    let current = true;
    void (async () => {
      for (const id of missing.split(" ").filter(Boolean)) {
        const { status, body } = await api<ResultJson>("GET", `/api/queries/${id}`, { headers }).catch(() => ({ status: 0, body: null }));
        if (!current) return;
        if (status !== 200 || !body) continue;
        setAnswers((a) => [...a.filter((r) => r.queryId !== id), body]);
        if (!body.proofs) continue;
        const check = await checkProof(body, keys);
        if (current) setChecks((c) => ({ ...c, [id]: check }));
      }
    })();
    return () => void (current = false);
  }, [missing, headers, keys]);
  return { answers, checks };
}
