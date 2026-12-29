// Who may ask this phone, how much each organisation has used and learned, and the admin's
// rules this phone goes by.

import { useId } from "react";
import { keepingFor } from "#core/keeping.ts";
import type { Credential } from "#core/registry.ts";
import { Fingerprint } from "../shared/Fingerprint.tsx";
import { across, day, dayClock, lasting, metres, plural, sizeText } from "../shared/format.ts";
import { Hint } from "../shared/Hint.tsx";
import { EmptySeal, Seal } from "../shared/Seal.tsx";
import { Card, Empty, Meter, Note } from "../shared/ui.tsx";
import type { Offer, Organisation, Rules } from "./rulesView.ts";

type Choose = (verifierId: string, on: boolean) => void;

export function WhoMayAsk(props: { rules: Rules; auto: boolean; askFirst: string[]; onChoose: Choose; onAskFirst: Choose }) {
  const { rules, auto, askFirst, onChoose, onAskFirst } = props;
  const { organisations, unlisted, consents, registry, pooled } = rules;
  return (
    <Card
      title="Who may ask"
      about="Only verifiers you allow can ask about this phone. Stopping one also closes its open questions."
      flush
      foot={
        organisations.length > 1 &&
        Number.isFinite(pooled) && (
          <p className="small quiet">
            If they all shared their answers, those could place you in an area {across(pooled)}
            {registry!.policy.pooledMetres > 0 && ", and no closer"}.
          </p>
        )
      }
    >
      {organisations.length === 0 && unlisted.length === 0 && (
        <Empty icon="people" title="Nobody yet">
          {registry ? "The admin hasn't approved any verifiers." : "Verifiers appear here once the admin publishes the rules."}
        </Empty>
      )}
      {organisations.map((o) => (
        <section key={o.name} className="organisation" aria-label={o.name}>
          <div className="organisation-head">
            <h3>{o.name}</h3>
            <Used organisation={o} />
          </div>
          <ul className="may-ask">
            {o.verifiers.map((v) => (
              <li key={v.verifierId}>
                <Choice name={v.name} detail={standing(v, consents[v.verifierId])} allowed={consents[v.verifierId]?.granted ?? false} onChoose={(allow) => onChoose(v.verifierId, allow)} />
                {auto && consents[v.verifierId]?.granted && (
                  <label className="ask-first small">
                    <input type="checkbox" checked={askFirst.includes(v.verifierId)} onChange={(e) => onAskFirst(v.verifierId, e.target.checked)} />
                    Ask me before answering its questions
                  </label>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {unlisted.length > 0 && (
        <section className="organisation" aria-label="No longer approved">
          <div className="organisation-head">
            <h3>No longer approved</h3>
          </div>
          <p className="small quiet">You let these ask, but the admin has dropped them. They could ask again if the admin brings them back.</p>
          <ul className="may-ask">
            {unlisted.map((id) => (
              <li key={id}>
                <Choice name={id} detail="Can't ask now" allowed onChoose={(allow) => onChoose(id, allow)} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </Card>
  );
}

function standing(v: Credential, consent: { granted: boolean; time: number } | undefined): string {
  if (v.expiresAt * 1000 <= Date.now()) return `Its approval ran out on ${day(v.expiresAt)}`;
  const purposes = `Asks for ${v.purposes.join(", ")}`;
  return consent?.granted ? `${purposes}. Allowed since ${dayClock(consent.time)}` : purposes;
}

function Choice({ name, detail, allowed, onChoose }: { name: string; detail: string; allowed: boolean; onChoose: (allow: boolean) => void }) {
  const id = useId();
  return (
    <div className="setting">
      <div>
        <label htmlFor={id}>{name}</label>
        <p>{detail}</p>
      </div>
      <input id={id} type="checkbox" role="switch" className="switch" checked={allowed} onChange={(e) => onChoose(e.target.checked)} />
    </div>
  );
}

// What the organisation has used of its questions, and what its answers add up to.
function Used({ organisation }: { organisation: Organisation }) {
  const { name, usage, placing } = organisation;
  return (
    <div className="used">
      <Meter label={`Questions ${name} has used`} value={usage.used} max={usage.budget} />
      <p className="small quiet">
        {usage.used} of {plural(usage.budget, "question")} in 24 hours
        {usage.nextAt !== null && `, the next one free at ${dayClock(usage.nextAt)}`}
      </p>
      <p className="small quiet">
        {Number.isFinite(placing) ? `Its answers can place you in an area ${across(placing)}, and no closer` : "Its answers don't place you anywhere"}{" "}
        <Hint about="how closely they place you">
          Put together, all answers this organisation ever got say that you were somewhere in an area this large. QueryGuard refuses any question whose answer
          could make it smaller than the limit in the rules.
        </Hint>
      </p>
    </div>
  );
}

export function RulesCard({ rules, offer, onAccept }: { rules: Rules; offer: Offer | null; onAccept: (authorizer: string) => void }) {
  const { registry, authorizer } = rules;
  const keeping = keepingFor(registry?.policy);
  return (
    <Card title="The rules in force">
      {offer && <OfferNote offer={offer} edition={registry?.version ?? null} onAccept={onAccept} />}
      <div className="rules">
        {registry ? <Seal key={registry.signature} value={registry.signature} size={84} label={`Seal of edition ${registry.version}`} /> : <EmptySeal size={84} />}
        {registry && authorizer ? (
          <p>
            <strong>Edition {registry.version}</strong>
            <span className="sub">
              Published <span className="numbers">{dayClock(registry.issuedAt)}</span>. This phone checked its signature, and applies it to every question.
            </span>
          </p>
        ) : (
          <p className="quiet">This phone has no rules yet, so it answers nobody. It takes them from the server once the admin publishes them.</p>
        )}
      </div>
      {registry && authorizer && (
        <dl className="facts stacked">
          {registry.about && (
            <div>
              <dt>Run by</dt>
              <dd>
                {registry.about.name}. Reach them at {registry.about.contact}.
              </dd>
            </div>
          )}
          <div>
            <dt>
              Admin's key <Hint about="the admin's key">This phone keeps to this key until you accept another. The admin console shows the same one if it's right.</Hint>
            </dt>
            <dd>
              <Fingerprint of={authorizer} />
            </dd>
          </div>
          <div>
            <dt>Zones</dt>
            <dd>
              {registry.zones.length === 0
                ? "None, so every question is refused."
                : `${registry.zones.map((z) => `${z.name} (${sizeText(z)}${z.siteKey ? ", with a site screen" : ""})`).join(", ")}. Any other area is answered for the smallest zone around it, or refused.`}
            </dd>
          </div>
          <div>
            <dt>Questions</dt>
            <dd>{plural(registry.policy.budget, "question")} from each organisation in any 24 hours, and as many headcounts.</dd>
          </div>
          <div>
            <dt>How closely you can be placed</dt>
            <dd>
              An organisation's answers, put together, never place you in an area less than about {metres(2 * registry.policy.narrowestMetres)} across.
              {registry.policy.pooledMetres > 0 && ` Those of all organisations together, not less than about ${metres(2 * registry.policy.pooledMetres)}.`}
            </dd>
          </div>
          <div>
            <dt>How long things are kept</dt>
            <dd>
              Where you were for {lasting(keeping.phone)}, on this phone only. Who asked what and what came of it for {lasting(keeping.answers)}, on the server.
            </dd>
          </div>
          <div>
            <dt>After a time without a connection</dt>
            <dd>
              {registry.policy.acceptLate
                ? `What this phone recorded in the last ${lasting(keeping.phone)} still counts. Answers from what came late also need a fresh fix.`
                : "What this phone recorded in the last 45 minutes still counts, and nothing older."}
            </dd>
          </div>
          <div>
            <dt>Refusals</dt>
            <dd>{registry.policy.refusals === "uniform" ? "Read as no proof, so the verifier isn't told that a limit was reached." : "Say which limit the question ran into."}</dd>
          </div>
        </dl>
      )}
    </Card>
  );
}

// Rules the server offers that this phone hasn't taken on.
function OfferNote({ offer, edition, onAccept }: { offer: Offer; edition: number | null; onAccept: (authorizer: string) => void }) {
  const keeps = edition === null ? "This phone still has no rules." : `This phone keeps to edition ${edition}.`;
  if (offer.why === "older") {
    return (
      <Note tone="wait">
        The server offers edition {offer.version}, which is older than the one this phone has. {keeps}
      </Note>
    );
  }
  if (offer.why === "invalid") {
    return (
      <Note tone="wait">
        The server offers rules that the admin's key didn't sign, or that break their own limits. {keeps}
      </Note>
    );
  }
  return (
    <Note
      tone="wait"
      actions={
        <button className="button compact" onClick={() => onAccept(offer.authorizer)}>
          Accept the new admin
        </button>
      }
    >
      <p>
        <strong>The server has a new admin</strong>, with the key <Fingerprint of={offer.authorizer} />. {keeps}
      </p>
      <p className="small">
        Accept only if the person who runs the admin console tells you the same key. The new rules then replace the old ones, and nobody can ask until you
        allow them again.
      </p>
    </Note>
  );
}
