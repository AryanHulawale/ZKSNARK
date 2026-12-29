// What QueryGuard can be used for: a page for each industry, with what to ask there, how a
// server is set up for it, and what it can't do.

import { useState } from "react";
import { DEFAULT_POLICY, fullPolicy, type Policy } from "#core/registry.ts";
import { Plan } from "../demo/Plan.tsx";
import { SCENES } from "../demo/scenes.ts";
import { Link, usePath } from "../router.tsx";
import { POLICY_NAMES, policyValue } from "../shared/changes.ts";
import { capital } from "../shared/format.ts";
import { Icon, type IconName } from "../shared/Icon.tsx";
import { LinkGrid } from "../shared/LinkGrid.tsx";
import { Badge, Card, PageHead } from "../shared/ui.tsx";
import { SCREENS } from "../shell/screens.ts";
import { INDUSTRIES, industryAt, type Industry } from "./list.ts";
import { SETUPS, type Setup } from "./setups.ts";
import { SetUp } from "./SetUp.tsx";
import "./industries.css";

export function IndustriesScreen() {
  const industry = industryAt(usePath());
  return industry ? <One key={industry.id} industry={industry} /> : <All />;
}

const ALWAYS: readonly (readonly [IconName, string, string])[] = [
  ["user", "No proof doesn't mean absent", "A phone that was elsewhere, one that was off, and one whose owner keeps the place private all send the same. Ask the person before you act on it."],
  ["pin", "A patient fake gets through", "Jumps and impossible fixes are caught. A fake location that moves as slowly as a person isn't, unless the zone has a site screen whose code has to be scanned there."],
  ["phone", "The phone's page has to stay open", "This is a web app, so a phone records only while its page is open on it."],
  ["alert", "Nobody independent has checked it", "Neither the code nor the proofs. Don't let a life, a licence or a lot of money depend on it alone."],
];

function All() {
  return (
    <main className="page">
      <PageHead title="Industries">
        It fits wherever the question is whether somebody was at a place, at a time. Each of these has limits to start from and a demo to try.
      </PageHead>
      <div className="stack">
        <Card className="industries">
          <LinkGrid links={INDUSTRIES.map((i) => ({ ...i, to: `/industries/${i.id}` }))} />
        </Card>
        <Card
          title="Yours isn't here?"
          foot={
            <Link className="button secondary" to="/admin/limits">
              Open the limits
            </Link>
          }
        >
          <p>These differ only in their limits and their words. Take the one that comes closest, or start from the usual limits and change them one by one.</p>
        </Card>
        <Card title="Whatever you use it for" flush>
          <ul className="rows industry-rows">
            {ALWAYS.map(([icon, title, text]) => (
              <li key={title}>
                <Icon name={icon} />
                <div>
                  <strong>{title}</strong>
                  <span className="sub">{text}</span>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </main>
  );
}

const PLACES = new Map(SCREENS.flatMap((s) => [...(s.parts ?? []), s].map((p) => [p.to, p.name] as const)));

function One({ industry }: { industry: Industry }) {
  const setup = SETUPS[industry.id];
  const scene = SCENES[industry.id];
  const [settingUp, setSettingUp] = useState(false);
  return (
    <main className="page">
      <Link className="text-button all-industries" to="/industries">
        <Icon name="arrow" className="back" size={16} />
        All industries
      </Link>
      <PageHead
        title={industry.name}
        actions={
          <button className="button" onClick={() => setSettingUp(true)}>
            Set this server up
          </button>
        }
      >
        {industry.what}.
      </PageHead>
      <div className="columns">
        <div className="stack">
          <Card title="What you can ask" flush>
            <ul className="rows industry-rows">
              {setup.asks.map(({ ask, gives, to }) => (
                <li key={ask}>
                  <Icon name="ask" />
                  <div>
                    <strong>{ask}</strong>
                    <span className="sub">{gives}</span>
                  </div>
                  <Link className="button secondary compact" to={to}>
                    {PLACES.get(to)}
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
          <LimitsOf setup={setup} />
          <Card title="What it can't do here" flush>
            <ul className="rows industry-rows">
              {setup.mind.map((text) => (
                <li key={text}>
                  <Icon name="alert" />
                  <div>{text}</div>
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <div className="stack">
          <section className="card industry-demo" aria-labelledby="industry-demo-title">
            <Plan scene={scene} />
            <div className="card-body">
              <h2 id="industry-demo-title">{scene.title}</h2>
              <p>{scene.lead}</p>
              <Link className="button secondary wide" to={`/demo/${industry.id}`}>
                <Icon name="play" />
                See it work
              </Link>
            </div>
          </section>
          <Card title="What the phones' owners read" about="A first version. You can change every word of it.">
            <p>{setup.notice}</p>
          </Card>
          <Card title="What the questions are for" about="A verifier can ask only for what you approve it for.">
            <p className="industry-purposes">
              {setup.purposes.map((purpose) => (
                <Badge key={purpose}>{purpose}</Badge>
              ))}
            </p>
          </Card>
        </div>
      </div>
      {settingUp && <SetUp industry={industry} onClose={() => setSettingUp(false)} />}
    </main>
  );
}

const USUAL = fullPolicy(DEFAULT_POLICY);
const RADII: readonly string[] = ["minRadiusMetres", "narrowestMetres", "pooledMetres"];

function LimitsOf({ setup: { limits, why } }: { setup: Setup }) {
  const fields = Object.keys(why) as (keyof Policy)[];
  const value = (field: keyof Policy, policy: Partial<Policy>) => `${capital(policyValue(field, policy[field]!))}${RADII.includes(field) ? " in radius" : ""}`;
  return (
    <Card title="How it is set up" about="Every other limit stays at the usual one." flush>
      <div className="table-scroll">
        <table className="table industry-limits">
          <thead>
            <tr>
              <th scope="col">Limit</th>
              <th scope="col">Here</th>
              <th scope="col">Usually</th>
            </tr>
          </thead>
          <tbody>
            {fields.map((field) => (
              <tr key={field}>
                <td>
                  <strong>
                    {POLICY_NAMES[field]}
                    {field === "minRadiusMetres" && limits.narrowestMetres !== undefined && ", and closest placing"}
                  </strong>
                  <span className="sub">{why[field]}</span>
                </td>
                <td>{value(field, limits)}</td>
                <td className="quiet">{value(field, USUAL)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
