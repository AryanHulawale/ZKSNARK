// The questions this verifier asked, what the phones answered, and this browser's own check
// of every proof. One of them is open at a time, and shows on the map.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { sameShape } from "#core/geo.ts";
import type { RegisteredZone } from "#core/registry.ts";
import type { ResultJson } from "#core/wire.ts";
import { nameOf, provedText, STATE, whyDenied } from "../shared/answerText.ts";
import { Assurance } from "../shared/Assurance.tsx";
import { onRecordText } from "../shared/auditText.ts";
import { areaText, clock, dayClock, hourMinute, momentsText, REFUSED, sentence, shortId, sizeText } from "../shared/format.ts";
import { Hint } from "../shared/Hint.tsx";
import { Icon } from "../shared/Icon.tsx";
import { Rating } from "../shared/Rating.tsx";
import { EmptySeal, Seal } from "../shared/Seal.tsx";
import { serverNow } from "../shared/time.ts";
import { Badge, Card, Empty } from "../shared/ui.tsx";
import type { Check } from "./check.ts";
import type { Order } from "./order.ts";
import type { Names } from "./people.ts";

const PAGE = 10;
const TODAY = 20 * 3600; // s: older than this, the day is worth saying

export function Answers(props: {
  results: ResultJson[];
  checks: Record<string, Check>;
  orders: Record<string, Order>;
  names: Names;
  zones: RegisteredZone[];
  uniform: boolean; // refusals read as no proof
  focus: string | null;
  onFocus: (id: string | null) => void;
  onReceipt: (result: ResultJson) => void;
  onOlder?: () => Promise<void>; // the server has more than these
}) {
  const { results, checks, orders, names, zones, uniform, focus, onFocus, onReceipt, onOlder } = props;
  const [shown, setShown] = useState(PAGE);
  const [looking, setLooking] = useState(false);
  async function showOlder() {
    const next = shown + 4 * PAGE;
    if (next > results.length && onOlder) {
      setLooking(true);
      await onOlder();
      setLooking(false);
    }
    setShown(next);
  }
  return (
    <Card title="Answers" flush foot={(results.length > shown || onOlder) && <OlderButton busy={looking} onClick={() => void showOlder()} />}>
      {results.length === 0 ? (
        <Empty icon="ask" title="No questions yet">
          Ask a phone, and its answer shows up here with this browser's own check of the proof.
        </Empty>
      ) : (
        <ul className="rows answers">
          {results.slice(0, shown).map((r) => (
            <Row key={r.queryId} result={r} name={names[r.deviceId] || shortId(r.deviceId)} zones={zones} open={r.queryId === focus} onOpen={() => onFocus(r.queryId === focus ? null : r.queryId)}>
              <Details result={r} check={checks[r.queryId]} order={orders[r.queryId]} zones={zones} uniform={uniform} onReceipt={() => onReceipt(r)} />
            </Row>
          ))}
        </ul>
      )}
    </Card>
  );
}

const OlderButton = ({ busy, onClick }: { busy: boolean; onClick: () => void }) => (
  <button className="text-button" disabled={busy} onClick={onClick}>
    {busy && <span className="spinner" />}
    Show older answers
  </button>
);

const placeText = ({ side, zone }: ResultJson, zones: RegisteredZone[]) => `${side === "inside" ? "Inside" : "Outside"} ${nameOf(zones, zone) ?? "a circle of your own"}`;

function Row({ result, name, zones, open, onOpen, children }: { result: ResultJson; name: string; zones: RegisteredZone[]; open: boolean; onOpen: () => void; children: ReactNode }) {
  const { state, proofs, issuedAt, tStart, tEnd, assurance } = result;
  const { word, tone, icon } = STATE[state];
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (open) void row.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  return (
    <li ref={row} className={open ? "open" : undefined}>
      <button className="answer-row" aria-expanded={open} onClick={onOpen}>
        <span className={`answer-seal ${tone}`}>
          {proofs ? <Seal value={proofs[0].root} size={36} detail="small" label="Seal of the batch the proof came from" /> : state === "waiting" ? <span className="spinner" /> : <EmptySeal size={36} />}
        </span>
        <span className="answer-what">
          <strong>{placeText(result, zones)}</strong>
          <span className="sub">
            {name}, <span className="nowrap">{hourMinute(tStart)}</span> to <span className="nowrap">{hourMinute(tEnd)}</span>
          </span>
        </span>
        <span className="answer-rating">{assurance && <Rating level={assurance.level} />}</span>
        <span className="answer-state">
          <Badge tone={tone} icon={icon}>
            {word}
          </Badge>
        </span>
        <time className="quiet small numbers">{serverNow() - issuedAt < TODAY ? hourMinute(issuedAt) : dayClock(issuedAt)}</time>
        <Icon name="chevron" size={16} />
      </button>
      {open && children}
    </li>
  );
}

const Fact = ({ name, hint, children }: { name: string; hint?: string; children: ReactNode }) => (
  <div>
    <dt>
      {name}
      {hint && <Hint about={name.toLowerCase()}>{hint}</Hint>}
    </dt>
    <dd>{children}</dd>
  </div>
);

function Details(props: { result: ResultJson; check: Check | undefined; order: Order | undefined; zones: RegisteredZone[]; uniform: boolean; onReceipt: () => void }) {
  const { result, check, order, zones, uniform, onReceipt } = props;
  const { zone: asked, answeredZone: answered, proofs, purpose, issuedAt, deviceId, assurance, logged } = result;
  const wider = answered && !sameShape(answered, asked) ? answered : undefined;
  return (
    <div className="answer-details">
      <dl className="facts">
        <Fact name="Question">
          {placeText(result, zones)}, {momentsText(result)}. For {purpose}.
          {!nameOf(zones, asked) && <span className="sub">It is {areaText(asked)}.</span>}
          <span className="sub">
            Asked at {clock(issuedAt)} of phone <span className="id nowrap">{shortId(deviceId)}</span>
          </span>
        </Fact>
        <Fact name="Answer">
          <AnswerText result={result} zones={zones} uniform={uniform} />
          {wider && (
            <span className="sub">
              QueryGuard widened the area to {nameOf(zones, wider) ?? areaText(wider)}, {sizeText(wider)}.
            </span>
          )}
        </Fact>
        {assurance && (
          <Fact
            name="Evidence"
            hint="Rated by the counts that the phone app reports with each batch of readings. A web browser can't attest them, so a changed app could report clean ones. Your check confirms that the rating follows from what the phone signed, not that the phone told the truth."
          >
            <Assurance result={result} />
          </Fact>
        )}
        {proofs && (
          <Fact name="Your check">
            <CheckText result={result} check={check} />
          </Fact>
        )}
        {proofs && logged && check?.state === "valid" && order?.state !== "unnamed" && (
          <Fact name="What came first" hint="The proof can't say whether the readings were sealed before you asked. Both are entries in the server's signed log, so their order there shows it.">
            <OrderText order={order} />
          </Fact>
        )}
      </dl>
      {check?.state === "valid" && (
        <div className="actions">
          <button className="button secondary compact" onClick={onReceipt}>
            <Icon name="receipt" size={16} />
            Save a receipt
          </button>
        </div>
      )}
    </div>
  );
}

function AnswerText({ result, zones, uniform }: { result: ResultJson; zones: RegisteredZone[]; uniform: boolean }) {
  const { state, refusal, proofs, expiresAt } = result;
  switch (state) {
    case "waiting":
      return <>The phone hasn't answered yet. It has until {clock(expiresAt)}.</>;
    case "proved":
      return (
        <>
          It proved that it was {provedText(result, zones)}.{proofs!.length > 1 && ` With ${proofs!.length} proofs, one for each stretch.`}
        </>
      );
    case "denied":
      return (
        <>
          The phone's proof that it was {provedText(result, zones)}, doesn't count: {whyDenied(result.assurance!, result.issuedAt)}.
        </>
      );
    case "refused":
      return (
        <>
          {sentence(REFUSED[refusal!])}
          <span className="sub">QueryGuard, on the phone, goes by the questions and answers so far, never by where the phone was. So this says nothing about that.</span>
        </>
      );
    case "no-proof":
      return (
        <>
          The phone didn't prove it.
          <span className="sub">
            It wasn't there, its owner keeps that place or hour private, it declined, {uniform && "QueryGuard refused, "}or it didn't answer in time. You can't
            tell which, by design.
          </span>
        </>
      );
  }
}

function CheckText({ result, check }: { result: ResultJson; check: Check | undefined }) {
  if (!check || check.state === "checking") return <span className="quiet">Checking…</span>;
  if (check.state === "invalid") return <span className="error">{check.reason}</span>;
  const holds = result.proofs!.length === 1 ? "The proof holds" : `All ${result.proofs!.length} proofs hold`;
  return (
    <>
      <span className="checked">
        <Icon name="check" size={16} />
        {result.state === "denied" ? "Denial confirmed in this browser" : "Valid, checked in this browser"}
      </span>
      <span className="sub">
        {holds}, and the {result.state === "denied" ? "denial" : "rating"} follows from what this phone signed.
      </span>
    </>
  );
}

// Whether the server's log bears out that the phone's batch came before the question.
function OrderText({ order }: { order: Order | undefined }) {
  if (order?.state === "wrong") return <span className="error">The server's log doesn't bear it out: {order.reason}</span>;
  if (order?.state === "shown") return <>{onRecordText(order.logged)}</>;
  return <span className="quiet">It will show once the server next signs its log, within a minute or so.</span>;
}
