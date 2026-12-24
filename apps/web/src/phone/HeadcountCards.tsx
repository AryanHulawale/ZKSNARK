// The anonymous headcounts this phone is asked to be in, and whether its owner wants that.

import { LEAST_SHOWN } from "#core/headcount.ts";
import type { RegisteredZone } from "#core/registry.ts";
import { clock, IGNORED, plural, sentence } from "../shared/format.ts";
import type { IconName } from "../shared/Icon.tsx";
import { Badge, Card, type Tone } from "../shared/ui.tsx";
import type { PhoneEngine, Snapshot } from "./engine.ts";
import { NOT_COUNTED, type HeadcountItem, type HeadcountStatus } from "./headcounts.ts";
import { whereText } from "./Questions.tsx";

const LOOK: Record<HeadcountStatus, { word: string; tone: Tone; icon: IconName }> = {
  asking: { word: "Your answer", tone: "info", icon: "ask" },
  waiting: { word: "Answers by itself", tone: "wait", icon: "clock" },
  counting: { word: "Answering", tone: "wait", icon: "clock" },
  counted: { word: "Counted", tone: "good", icon: "check" },
  "not-there": { word: "Not counted", tone: "plain", icon: "hidden" },
  "not-listed": { word: "Not counted", tone: "plain", icon: "hidden" },
  "bad-list": { word: "Not counted", tone: "plain", icon: "hidden" },
  "left-out": { word: "Left out, as you chose", tone: "plain", icon: "minus" },
  closed: { word: "Closed too soon", tone: "plain", icon: "minus" },
  ignored: { word: "Not answered", tone: "plain", icon: "minus" },
};

export function HeadcountCards({ s, engine }: { s: Snapshot; engine: PhoneEngine }) {
  if (s.headcounts.length === 0) return null;
  return (
    <Card title="Headcounts" flush>
      <ul className="rows">
        {s.headcounts.map((item) => (
          <HeadcountCard key={item.headcount.headcountId} item={item} zones={s.rules.registry?.zones ?? []} engine={engine} />
        ))}
      </ul>
    </Card>
  );
}

function HeadcountCard({ item, zones, engine }: { item: HeadcountItem; zones: RegisteredZone[]; engine: PhoneEngine }) {
  const { headcount: h, who, status } = item;
  const { word, tone, icon } = LOOK[status];
  const detail = detailText(item);
  return (
    <li className="question">
      <p className="question-head">
        <span>
          <strong>{who}</strong> <span className="quiet">for {h.purpose}</span>
        </span>
        <Badge tone={tone} icon={icon}>
          {word}
        </Badge>
      </p>
      <p>
        How many of {plural(h.phones, "phone")} were inside {whereText(h.zone, zones)}{" "}
        <span className="numbers">
          at some moment from {clock(h.tStart)} to {clock(h.tEnd)}
        </span>
        ?
      </p>
      {detail && <p className="small quiet">{detail}</p>}
      {status === "asking" && (
        <div className="actions">
          <button className="button" onClick={() => engine.countMe(h.headcountId)}>
            Count me
          </button>
          <button className="button secondary" onClick={() => void engine.leaveOut(h.headcountId)}>
            Leave me out
          </button>
        </div>
      )}
    </li>
  );
}

function detailText({ status, there, headcount: h, ignored }: HeadcountItem): string | null {
  const by = `at a random moment before ${clock(h.closesAt)}`;
  switch (status) {
    case "asking":
      return there ? `Your phone was there. If you agree, it sends an anonymous mark ${by}.` : "Your phone has no reading you'd use from there, so it would send nothing.";
    case "waiting":
    case "counting":
      return there ? `It sends an anonymous mark ${by}.` : "It has no reading you'd use from there, so it sends nothing.";
    case "counted":
      return "Your phone sent a mark and a proof. They don't say which phone they're from.";
    case "not-there":
    case "not-listed":
    case "bad-list":
      return `Nothing was sent: ${NOT_COUNTED[status]}.`;
    case "ignored":
      return ignored ? sentence(IGNORED[ignored]) : null;
    default:
      return null;
  }
}

export function CountMe({ s, engine }: { s: Snapshot; engine: PhoneEngine }) {
  return (
    <Card
      title={<label htmlFor="count-me">Count me in headcounts</label>}
      about="The verifiers you allow can also ask how many phones were in a zone."
      actions={
        <input id="count-me" type="checkbox" role="switch" className="switch" checked={s.settings.counted} onChange={(e) => void engine.setCounted(e.target.checked)} />
      }
    >
      <p>
        Your phone then sends a mark that proves one of the phones on the list was there, without saying which. The verifier learns a number, and only from{" "}
        {LEAST_SHOWN} phones up.
      </p>
      <p className="quiet small">Whoever runs the server could still recognise your phone by its network address.</p>
    </Card>
  );
}
