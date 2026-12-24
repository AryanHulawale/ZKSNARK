// The questions verifiers ask this phone: what QueryGuard rules on each, what answering
// would do, and what came of it.

import type { Shape } from "#core/geo.ts";
import type { Ruling } from "#core/guard.ts";
import type { Plan } from "#core/prover.ts";
import { zoneOf, type RegisteredZone } from "#core/registry.ts";
import { areaText, clock, distance, hourMinute, IGNORED, metres, momentsText, ratedText, REFUSED, sentence, sizeText, spanText } from "../shared/format.ts";
import { Icon, type IconName } from "../shared/Icon.tsx";
import { Badge, Card, Empty, type Tone } from "../shared/ui.tsx";
import type { PhoneEngine, Question, Snapshot } from "./engine.ts";

type Look = { word: string; tone: Tone; icon: IconName };

const LOOK: Record<Question["status"], Look> = {
  open: { word: "Your answer", tone: "info", icon: "ask" },
  "stepping-up": { word: "Taking a fresh fix", tone: "wait", icon: "pin" },
  proving: { word: "Making the proof", tone: "wait", icon: "lock" },
  sending: { word: "Sending it", tone: "wait", icon: "clock" },
  proved: { word: "Proved", tone: "good", icon: "check" },
  denied: { word: "Proved, but denied", tone: "bad", icon: "denied" },
  refused: { word: "Refused", tone: "plain", icon: "lock" },
  "no-proof": { word: "No proof", tone: "plain", icon: "hidden" },
  closed: { word: "Closed", tone: "plain", icon: "minus" },
};
const BUSY: Look = { word: "Answering", tone: "wait", icon: "clock" };
const REFUSING: Look = { word: "Refusing", tone: "wait", icon: "lock" };
const LEFT: Look = { word: "Not answered", tone: "plain", icon: "minus" };

const byItself = (s: Snapshot, q: Question) => s.settings.autoAnswer && !s.settings.askFirst.includes(q.query.verifierId);
const answerable = ({ ruling }: Question) => ruling.action === "allow" || ruling.action === "coarsen" || ruling.action === "withhold";

// How many things wait for the owner to say yes or no.
export function needsOwner(s: Snapshot): number {
  return s.questions.filter((q) => q.status === "open" && answerable(q) && !byItself(s, q)).length + s.headcounts.filter((h) => h.status === "asking").length;
}

export function Questions({ s, engine, here }: { s: Snapshot; engine: PhoneEngine; here: { lat: number; lon: number } | null }) {
  const zones = s.rules.registry?.zones ?? [];
  return (
    <Card
      title="Asked of this phone"
      flush
      actions={
        <label className="inline-switch">
          Answer automatically
          <input type="checkbox" role="switch" className="switch" checked={s.settings.autoAnswer} onChange={(e) => void engine.setAutoAnswer(e.target.checked)} />
        </label>
      }
      foot={
        <details className="more">
          <summary>
            What a verifier can tell from an answer <Icon name="chevron" size={16} />
          </summary>
          <p className="small">
            <strong>No proof</strong> looks the same whether you weren't there, kept it back, or didn't answer in time.
          </p>
          <p className="small">
            <strong>A denied proof</strong> shows that you could prove it, and that your phone's checks found something wrong.
          </p>
          <p className="small">
            <strong>A refusal</strong> goes by the questions and answers so far, never by where you were.
          </p>
        </details>
      }
    >
      {s.questions.length === 0 ? (
        <Empty icon="ask" title="No questions yet">
          They appear here when a verifier you allow asks about this phone.
        </Empty>
      ) : (
        <ul className="rows">
          {s.questions.map((q) => (
            <QuestionItem key={q.query.queryId} q={q} auto={byItself(s, q)} zones={zones} here={here} engine={engine} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function QuestionItem(props: { q: Question; auto: boolean; zones: RegisteredZone[]; here: { lat: number; lon: number } | null; engine: PhoneEngine }) {
  const { q, auto, zones, here, engine } = props;
  const { query, ruling, status } = q;
  const open = status === "open";
  const guard = guardText(ruling);
  const look = !open ? LOOK[status] : ruling.action === "ignore" ? LEFT : ruling.action === "deny" ? REFUSING : auto ? BUSY : LOOK.open;
  return (
    <li className="question">
      <p className="question-head">
        <span>
          <strong>{q.who}</strong> <span className="quiet">for {query.purpose}</span>
        </span>
        <Badge tone={look.tone} icon={look.icon}>
          {look.word}
        </Badge>
      </p>
      <p>
        Were you {query.side} {whereText(query.zone, zones)} <span className="numbers">{momentsText(query)}</span>?
      </p>
      {here && open && <p className="quiet small">Its centre is {metres(distance(here, query.zone))} from this phone now.</p>}
      {guard && status !== "closed" && (
        <p className="small guard">
          <Icon name="shield" size={16} />
          <span>{guard}</span>
        </p>
      )}
      {q.note && <p className="small quiet">{q.note}</p>}
      {open && !auto && answerable(q) && (
        <>
          {(ruling.action === "allow" || ruling.action === "coarsen") && <p className="small">{planText(q, ruling.zone)}</p>}
          <div className="actions">
            <button className="button" onClick={() => void engine.answer(q)}>
              {ruling.action === "withhold" ? "Send no proof" : "Answer"}
            </button>
            {ruling.action !== "withhold" && (
              <button className="button secondary" onClick={() => void engine.decline(q)}>
                Decline
              </button>
            )}
            <span className="quiet small">Until {hourMinute(query.expiresAt)}</span>
          </div>
        </>
      )}
    </li>
  );
}

export function whereText(asked: Shape, zones: RegisteredZone[]): string {
  const zone = zoneOf({ zones }, asked);
  return zone ? `${zone.name} (${sizeText(zone)})` : areaText(asked);
}

// What QueryGuard makes of the question, unless it is simply allowed.
function guardText(ruling: Ruling): string | null {
  switch (ruling.action) {
    case "allow":
      return null;
    case "coarsen": {
      const why = ruling.because === "unregistered" ? "That area isn't a registered zone" : "Together with earlier answers, that could place you too closely";
      return `${why}, so the answer is about ${ruling.zone.name} instead, ${sizeText(ruling.zone)}.`;
    }
    case "withhold":
      return "Put together with what other organisations were told, this answer could place you too closely. The verifier gets no proof, whether or not you were there, and isn't told why.";
    case "deny":
      return `${sentence(REFUSED[ruling.reason])}`;
    case "ignore":
      return `${sentence(IGNORED[ruling.reason])} Nothing is sent.`;
  }
}

// What answering will do, worked out on this phone before anything is sent.
function planText({ plan, query, keptBack }: Pick<Question, "plan" | "query" | "keptBack">, zone: RegisteredZone): string {
  const missing = query.parts > 1 ? "at least one of those stretches" : "that time";
  if (keptBack) return `Your phone could prove this, but only from a place or a time you keep to yourself, so answering sends no proof.`;
  if (!plan) return `No reading you'd use is ${query.side} ${zone.name} in ${missing}, so answering sends no proof.`;
  if (plan.site === "missing") {
    return `Your phone can prove this, but ${zone.name} counts only with a code scanned on its screen in that time, and you haven't one. The server will deny the proof. Declining sends no proof instead.`;
  }
  if (plan.taintedBy) {
    return `Your phone can prove this, but a batch ${spanText(plan.taintedBy)} rated Low, so the server will deny the proof. Declining sends no proof instead.`;
  }
  if (plan.gate === "deny") {
    return `Your phone can prove this, but from readings ${ratedText(plan.assessment)}, so the server will deny the proof. Declining sends no proof instead.`;
  }
  if (plan.gate === "step-up") {
    return `Your phone can prove this, from readings ${ratedText(plan.assessment)}. Answering first takes a fresh fix and sends its seal; the proof counts only if that fix rates High.`;
  }
  const proofs = query.parts > 1 ? `${query.parts} proofs, one for each stretch,` : "the proof,";
  return `Your phone can prove this. Answering sends ${proofs} not your location.`;
}
