// Anonymous headcounts: at least how many phones were in a zone, and never which ones.

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type { DeviceKeys } from "#core/device.ts";
import { bareShape } from "#core/geo.ts";
import { FEWEST_PHONES, LEAST_SHOWN, windowFits } from "#core/headcount.ts";
import { zoneOf, zonesCovering, type RegisteredZone, type SignedRegistry } from "#core/registry.ts";
import type { AccountJson, HeadcountsJson, HeadcountView } from "#core/wire.ts";
import { areaText, clock, dayClock, headcountReason, hourMinute, plural } from "../shared/format.ts";
import { Hint } from "../shared/Hint.tsx";
import { api, describe, httpProblem } from "../shared/http.ts";
import { Icon } from "../shared/Icon.tsx";
import { Segmented } from "../shared/Segmented.tsx";
import { serverNow } from "../shared/time.ts";
import { Badge, Card, Empty, Meter, Note } from "../shared/ui.tsx";
import { checkCount, type Check } from "./check.ts";
import { PurposeField, useChoice, ZoneSelect } from "./fields.tsx";
import { signedHeadcount } from "./signer.ts";
import { TimeField } from "./TimeField.tsx";
import { windowOf, type Times } from "./times.ts";
import { ZoneMap } from "./ZoneMap.tsx";

const OPEN_FOR = [
  ["60", "1 minute"],
  ["600", "10 minutes"],
  ["3600", "1 hour"],
] as const;

export function HeadcountTab(props: {
  token: string;
  me: AccountJson;
  keys: DeviceKeys | null;
  registry: SignedRegistry | null;
  mayAsk: boolean;
  onSignOut: () => void;
}) {
  const { token, me, keys, registry, mayAsk, onSignOut } = props;
  const headers = useMemo(() => ({ authorization: `Bearer ${token}` }), [token]);
  const [asked, setAsked] = useState<HeadcountsJson | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { status, body } = await api<HeadcountsJson>("GET", "/api/headcounts", { headers });
      if (status === 401) return onSignOut();
      if (status !== 200) throw new Error(httpProblem(status));
      setAsked(body);
      setProblem(null);
    } catch (e) {
      setProblem(describe(e));
    }
  }, [headers, onSignOut]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [load]);

  const zones = registry?.zones ?? [];
  return (
    <>
      {problem && (
        <Note tone="bad" alert>
          {problem}
        </Note>
      )}
      <div className="work">
        <HeadcountForm headers={headers} me={me} keys={keys} registry={registry} mayAsk={mayAsk} asked={asked} onAsked={load} onSignOut={onSignOut} />
        <Card
          title="Your headcounts"
          flush
          foot={
            <p className="quiet small">
              <strong>At least</strong>, because a phone that was there may have been off, or its owner may not want to be counted. Under {LEAST_SHOWN} you're
              only told that it was too few, and never that every phone was there. Your browser checks every mark, but the list of phones that could be
              counted is the server's word.
            </p>
          }
        >
          {asked?.headcounts.length ? (
            <ol className="rows">
              {asked.headcounts.map((h) => (
                <Count key={h.headcountId} h={h} zones={zones} keys={keys} headers={headers} />
              ))}
            </ol>
          ) : (
            <Empty icon="count" title="No headcounts yet">
              Choose a zone and a time, and count the phones that were in it.
            </Empty>
          )}
        </Card>
      </div>
    </>
  );
}

function HeadcountForm(props: {
  headers: Record<string, string>;
  me: AccountJson;
  keys: DeviceKeys | null;
  registry: SignedRegistry | null;
  mayAsk: boolean;
  asked: HeadcountsJson | null;
  onAsked: () => Promise<void>;
  onSignOut: () => void;
}) {
  const { headers, me, keys, registry, mayAsk, asked, onAsked, onSignOut } = props;
  const zones = useMemo<RegisteredZone[]>(() => registry?.zones ?? [], [registry]);
  const countable = zones.filter((z) => !z.siteKey);
  const purposes = registry?.verifiers.find((v) => v.verifierId === me.verifierId)?.purposes ?? [];
  const [zoneId, setZoneId] = useChoice(countable.map((z) => z.zoneId));
  const [purpose, setPurpose] = useChoice(purposes);
  const [times, setTimes] = useState<Times>({ span: "15", from: "", to: "" });
  const [openFor, setOpenFor] = useState<(typeof OPEN_FOR)[number][0]>("60");
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const zone = countable.find((z) => z.zoneId === zoneId) ?? null;
  const usedUp = asked !== null && asked.nextAt !== null;

  async function ask(event: FormEvent) {
    event.preventDefault();
    if (!zone || !keys) return;
    const time = windowOf(times, serverNow());
    if (typeof time === "string") return setError(time);
    const about = { verifierId: me.verifierId, zone: bareShape(zone), purpose, ...time };
    if (!windowFits({ ...about, issuedAt: serverNow(), closesAt: 0 })) return setError("The time must be over, and between 5 minutes and 24 hours long.");
    setAsking(true);
    setError(null);
    try {
      const { status, body } = await api<{ reason?: string; message?: string }>("POST", "/api/headcounts", {
        headers,
        body: await signedHeadcount(keys, about, Number(openFor)),
      });
      if (status === 401) return onSignOut();
      if (status === 201) await onAsked();
      else setError(body?.message ?? `The headcount wasn't started: ${headcountReason(body?.reason)}.`);
    } catch (e) {
      setError(describe(e));
    } finally {
      setAsking(false);
    }
  }

  return (
    <form className="card work-form" onSubmit={ask} aria-label="Count phones">
      <PurposeField purposes={purposes} value={purpose} onChange={setPurpose} />
      <div className="field">
        <span className="field-label">Where</span>
        {countable.length > 0 ? (
          <ZoneSelect zones={countable} value={zoneId} onChange={setZoneId} />
        ) : (
          <p className="quiet small">There are no zones to count in yet.</p>
        )}
        <ZoneMap
          small
          zones={zones}
          about={zone}
          focus={null}
          onPick={(lat, lon) => {
            const under = zonesCovering({ zones: countable }, { lat, lon, radiusMetres: 0 })[0];
            if (under) setZoneId(under.zoneId);
          }}
        />
        {countable.length < zones.length && <p className="quiet small">Zones with a site screen aren't listed: a headcount can't check a code.</p>}
      </div>
      <TimeField times={times} onChange={setTimes} />
      <div className="field">
        <span className="field-label">
          Open for <Hint about="how long it is open">Each phone answers at a random moment in that time. Phones that are off for all of it are missed.</Hint>
        </span>
        <Segmented label="How long phones can answer" name="open-for" full value={openFor} options={OPEN_FOR} onChange={setOpenFor} />
      </div>
      {asked && asked.budget > 0 && (
        <div className="budget field">
          <Meter label="Headcounts used" max={asked.budget} value={asked.used} />
          <p className="small quiet">
            {me.organisation} has used {asked.used} of {plural(asked.budget, "headcount")} in the last 24 hours.
            {usedUp && ` The next one is free at ${dayClock(asked.nextAt!)}.`}
          </p>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="button wide" type="submit" disabled={!mayAsk || !zone || !purpose || usedUp || asking}>
        {asking && <span className="spinner" />}
        Start the headcount
      </button>
      <p className="quiet small">
        It takes {FEWEST_PHONES} phones or more whose owners agreed to be counted. They seal their readings once a minute, so if the time has only just ended,
        wait a minute or two first.
      </p>
    </form>
  );
}

export function Count({ h, zones, keys, headers }: { h: HeadcountView; zones: RegisteredZone[]; keys: DeviceKeys | null; headers: Record<string, string> }) {
  const { headcountId: id, count, state } = h;
  const [check, setCheck] = useState<Check>({ state: "checking" });
  useEffect(() => {
    if (count === null) return;
    let current = true;
    void checkCount(id, keys, headers).then((result) => current && setCheck(result));
    return () => void (current = false);
  }, [id, count, keys, headers]);

  return (
    <li className="count">
      <p className="count-number">
        {state === "open" ? (
          <Badge tone="wait" icon="clock">
            Counting
          </Badge>
        ) : count === null ? (
          <Badge icon="hidden">Too few to say</Badge>
        ) : (
          <>
            At least <strong className="numbers">{count}</strong>
          </>
        )}
      </p>
      <div>
        <p>
          Inside {zoneOf({ zones }, h.zone)?.name ?? areaText(h.zone)}, <span className="numbers">{dayClock(h.tStart)}</span> to{" "}
          <span className="numbers">{hourMinute(h.tEnd)}</span>
        </p>
        <p className="quiet small">
          For {h.purpose}. {plural(h.phones, "phone")} could be counted.
          {state === "open" && ` Closes at ${clock(h.closesAt)}, and shows its number then.`}
        </p>
        {count !== null && <CountCheck check={check} count={count} />}
      </div>
    </li>
  );
}

function CountCheck({ check, count }: { check: Check; count: number }) {
  if (check.state === "checking") return <p className="quiet small">Checking {plural(count, "proof")}…</p>;
  if (check.state === "invalid") return <p className="error">{check.reason}</p>;
  return (
    <p className="checked small">
      <Icon name="check" size={16} />
      Valid, checked in this browser: {count} different marks, each with a proof that holds
    </p>
  );
}
