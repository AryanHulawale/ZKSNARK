// The phone app: the questions it is asked, what its owner keeps private, and what left it.

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { assess } from "#core/integrity.ts";
import { keepingFor } from "#core/keeping.ts";
import { isAlarming } from "../shared/auditText.ts";
import { clock, dayClock, findingsText, lasting, plural, spanText } from "../shared/format.ts";
import { Icon } from "../shared/Icon.tsx";
import { Rating } from "../shared/Rating.tsx";
import { EmptySeal, Seal } from "../shared/Seal.tsx";
import { useStayAwake } from "../shared/stayAwake.ts";
import { Badge, Card, Empty, Gate, Loading, Note, PageHead } from "../shared/ui.tsx";
import { useOpenParts } from "../shell/parts.ts";
import { PHONE_PARTS } from "../shell/places.ts";
import { usePart } from "../shell/usePart.ts";
import type { PhoneEngine, Snapshot } from "./engine.ts";
import { CountMe, HeadcountCards } from "./HeadcountCards.tsx";
import { Integrity } from "./Integrity.tsx";
import { Invitation } from "./Invitation.tsx";
import { KeptBack } from "./KeptBack.tsx";
import { Location } from "./Location.tsx";
import { Notice, useLanguage } from "./Notice.tsx";
import { needsOwner, Questions } from "./Questions.tsx";
import { RulesCard, WhoMayAsk } from "./Rules.tsx";
import { ScanCode } from "./ScanCode.tsx";
import { ServerLog } from "./ServerLog.tsx";
import { Speed } from "./Speed.tsx";
import { Forgotten, YourData } from "./YourData.tsx";
import "./phone.css";

const PRIVACY = "/phone/privacy";
const RECORDS = "/phone/records";

const HEADS: Record<string, [title: string, about: string]> = {
  "/phone": ["Questions", "Verifiers ask whether this phone was somewhere. It proves that it was, or sends no proof, and never says where it is."],
  [PRIVACY]: ["Privacy", "You decide who may ask, and what is never used for an answer."],
  [RECORDS]: ["Records", "What left this phone, what the server wrote down about it, and what the phone's own checks found."],
};

export function PhoneApp({ engine }: { engine: PhoneEngine }) {
  const s = useSyncExternalStore(engine.subscribe, engine.getSnapshot);
  const [part, open] = usePart(PHONE_PARTS);
  const paused = Date.now() / 1000 < s.settings.pausedUntil;
  const ready = s.phase === "ready";
  useStayAwake(ready && s.settings.mode === "gps" && s.settings.awake && !paused);
  const newAdmin = s.offer?.why === "other-authorizer";
  useOpenParts(ready ? { "/phone": needsOwner(s), [PRIVACY]: newAdmin ? 1 : 0 } : null);

  if (s.phase === "starting") return <Loading>Opening this phone's keys…</Loading>;
  if (s.phase === "failed") {
    return (
      <Gate title="This phone didn't open">
        <p>{s.problem}</p>
        <div className="actions">
          <button className="button" onClick={() => location.reload()}>
            <Icon name="refresh" />
            Try again
          </button>
        </div>
      </Gate>
    );
  }
  if (s.phase === "forgotten") return <Forgotten erased={s.erased} />;

  const [title, about] = HEADS[part];
  return (
    <main className="page phone">
      <PageHead title={title} actions={<Recording s={s} paused={paused} onStart={() => void engine.pause(0)} />}>
        {about}
      </PageHead>
      <div className="stack">
        {s.problem && (
          <div role="status">
            <Note tone="wait">{s.problem}</Note>
          </div>
        )}
        {s.notice && (
          <Note
            tone="bad"
            alert
            actions={
              <button className="button secondary compact" onClick={engine.dismissNotice}>
                Dismiss
              </button>
            }
          >
            {s.notice}
          </Note>
        )}
        {s.serverLog && isAlarming(s.serverLog) && part !== RECORDS && (
          <Note
            tone="bad"
            alert
            actions={
              <button className="button secondary compact" onClick={() => open(RECORDS)}>
                See what this phone found
              </button>
            }
          >
            The server's log doesn't hold up: something in it was changed or left out.
          </Note>
        )}
        {s.invited && <Invitation invited={s.invited} s={s} engine={engine} />}
        {part === "/phone" && (
          <>
            <NextStep s={s} newAdmin={newAdmin} onPrivacy={() => open(PRIVACY)} />
            <SealPlate s={s} onSeal={engine.sealNow} />
            <Columns side={<Location s={s} engine={engine} />}>
              <Questions s={s} engine={engine} here={s.settings.mode === "simulated" ? s.here : s.fix} />
              <HeadcountCards s={s} engine={engine} />
              <ScanCode s={s} engine={engine} />
            </Columns>
          </>
        )}
        {part === PRIVACY && (
          <Columns
            side={
              <>
                <RulesCard rules={s.rules} offer={s.offer} onAccept={(authorizer) => void engine.acceptAuthorizer(authorizer)} />
                <HowItIsUsed s={s} />
              </>
            }
          >
            <WhoMayAsk
              rules={s.rules}
              auto={s.settings.autoAnswer}
              askFirst={s.settings.askFirst}
              onChoose={(verifierId, allow) => void engine.setConsent(verifierId, allow)}
              onAskFirst={(verifierId, first) => void engine.setAskFirst(verifierId, first)}
            />
            <CountMe s={s} engine={engine} />
            <KeptBack s={s} engine={engine} />
          </Columns>
        )}
        {part === RECORDS && (
          <Columns
            side={
              <>
                <Integrity s={s} />
                <YourData s={s} engine={engine} />
                <Speed />
              </>
            }
          >
            <Ledger s={s} />
            <ServerLog s={s} engine={engine} />
          </Columns>
        )}
      </div>
    </main>
  );
}

const Columns = ({ side, children }: { side: ReactNode; children: ReactNode }) => (
  <div className="columns">
    <div className="stack">{children}</div>
    <div className="stack">{side}</div>
  </div>
);

// Whether it is recording, and from what. A pause can be ended here; it starts under Privacy.
function Recording({ s, paused, onStart }: { s: Snapshot; paused: boolean; onStart: () => void }) {
  if (paused) {
    return (
      <>
        <Badge tone="wait" icon="pause">
          Recording is paused
        </Badge>
        <button className="button secondary" onClick={onStart}>
          <Icon name="play" />
          Start again
        </button>
      </>
    );
  }
  if (s.settings.mode === "simulated") {
    return (
      <Badge tone="good" icon="signal">
        Recording a simulated position
      </Badge>
    );
  }
  return s.fix && !s.gpsProblem ? (
    <Badge tone="good" icon="signal">
      Recording by GPS
    </Badge>
  ) : (
    <Badge tone="wait" icon="signal">
      No GPS fix
    </Badge>
  );
}

function HowItIsUsed({ s }: { s: Snapshot }) {
  const [language, setLanguage] = useLanguage();
  return (
    <Card title="How your location is used">
      <Notice rules={s.rules.registry} language={language} onLanguage={setLanguage} />
    </Card>
  );
}

// What stands between this phone and its first question, if anything does.
function NextStep({ s, newAdmin, onPrivacy }: { s: Snapshot; newAdmin: boolean; onPrivacy: () => void }) {
  const { registry, organisations, consents } = s.rules;
  const nobody = registry && organisations.length > 0 && !Object.values(consents).some((c) => c.granted);
  if (!newAdmin && (!nobody || s.invited)) return null;
  return (
    <Note
      tone={newAdmin ? "wait" : "info"}
      actions={
        <button className="button compact" onClick={onPrivacy}>
          {newAdmin ? "See the new admin's key" : "Choose who may ask"}
        </button>
      }
    >
      {newAdmin
        ? "The server has a new admin. This phone answers only by the old rules until you accept the new one."
        : "Nobody may ask this phone yet. You choose who may."}
    </Note>
  );
}

function SealPlate({ s, onSeal }: { s: Snapshot; onSeal: () => void }) {
  const seal = s.lastSeal;
  const rating = seal && assess(seal.integrity, seal.late);
  return (
    <section className="plate" aria-labelledby="seal-title">
      {seal ? <Seal key={seal.root} value={seal.root} size={132} draw label="Seal of your latest batch" /> : <EmptySeal size={132} />}
      <div>
        <h2 id="seal-title">{seal ? "Sealed and sent" : "Nothing sealed yet"}</h2>
        {seal ? (
          <p>
            {plural(seal.readings, "reading")} <span className="numbers">{spanText(seal)}</span>. Only this seal and its integrity counts left your phone; the readings stay here.
          </p>
        ) : (
          <p>Readings are sealed into a batch every minute. Only the seal, with the counts from the integrity checks, leaves your phone.</p>
        )}
        <div className="seal-line">
          {rating && (
            <span>
              Rated <Rating level={rating.level} />
              {rating.findings.length > 0 && <>, with {findingsText(rating.findings)}</>}
            </span>
          )}
          <span className="quiet">{plural(s.open, "reading")} {s.away ? "waiting for the server" : "waiting for the next seal"}</span>
          <span className="quiet">{plural(s.kept, "batch", "batches")} kept here for {lasting(keepingFor(s.rules.registry?.policy).phone)}</span>
          {s.unsent > 0 && <span className="quiet">{plural(s.unsent, "batch", "batches")} waiting to be sent</span>}
        </div>
        <div className="actions">
          <button className="button secondary" onClick={onSeal} disabled={s.open === 0}>
            Seal now
          </button>
        </div>
      </div>
    </section>
  );
}

const PAGE = 12;

function Ledger({ s }: { s: Snapshot }) {
  const [shown, setShown] = useState(PAGE);
  return (
    <Card
      title="What left this phone"
      about="Every message it sent, in words."
      flush
      foot={
        s.log.length > shown && (
          <button className="text-button" onClick={() => setShown(shown + 4 * PAGE)}>
            Show older ones
          </button>
        )
      }
    >
      {s.log.length === 0 ? (
        <Empty icon="lock" title="Nothing yet">
          The first seal goes out within a minute.
        </Empty>
      ) : (
        <ol className="rows ledger">
          {s.log.slice(0, shown).map((entry, i) => (
            <li key={`${entry.at}-${i}`}>
              <LedgerTime at={entry.at} />
              <span className="ledger-mark">{entry.seal && <Seal value={entry.seal} size={26} detail="small" label="Seal" />}</span>
              <span>{entry.text}</span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

export function LedgerTime({ at }: { at: number }) {
  const today = Date.now() / 1000 - at < 20 * 3600;
  return (
    <time className="numbers small quiet" dateTime={new Date(at * 1000).toISOString()}>
      {today ? clock(at) : dayClock(at)}
    </time>
  );
}
