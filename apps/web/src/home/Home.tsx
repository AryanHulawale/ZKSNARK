// The start page: what QueryGuard is, tried on the page itself, and the way into the apps.

import type { ReactNode } from "react";
import { INDUSTRIES } from "../industries/list.ts";
import { Link } from "../router.tsx";
import { Icon, type IconName } from "../shared/Icon.tsx";
import { LinkGrid } from "../shared/LinkGrid.tsx";
import { Seal } from "../shared/Seal.tsx";
import { canInvite } from "../shared/server.ts";
import { hosted } from "../shared/space.ts";
import { Badge } from "../shared/ui.tsx";
import { offered } from "../shell/screens.ts";
import { ThemeSwitch } from "../shell/SideNav.tsx";
import { useDark } from "../shell/theme.ts";
import { FOUND } from "./found.ts";
import adminDark from "./shots/admin-dark.webp";
import adminLight from "./shots/admin-light.webp";
import phoneDark from "./shots/phone-dark.webp";
import phoneLight from "./shots/phone-light.webp";
import verifierDark from "./shots/verifier-dark.webp";
import verifierLight from "./shots/verifier-light.webp";
import { TryIt } from "./TryIt.tsx";
import "./home.css";

const SECTIONS = [
  ["how", "How it works"],
  ["apps", "Apps"],
  ["industries", "Industries"],
  ["leaves", "What leaves the phone"],
  ["attacked", "Attack results"],
  ["limits", "Limits"],
] as const;

export function Home() {
  return (
    <div className="home">
      <header className="home-top">
        <div className="home-wide night">
          <Link className="brand" to="/">
            <Seal value="queryguard" size={28} detail="small" label="" />
            QueryGuard
          </Link>
          <nav aria-label="On this page">
            {SECTIONS.map(([id, name]) => (
              <a key={id} href={`#${id}`}>
                {name}
              </a>
            ))}
          </nav>
          <ThemeSwitch />
          {hosted && (
            <Link className="button secondary compact" to="/account">
              Sign in
            </Link>
          )}
          <Link className="button compact" to="/demo">
            Open the demo
          </Link>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="hero-lines" aria-hidden="true">
            <Seal value="queryguard" size={1080} label="" />
          </div>
          <div className="home-wide">
            <div className="hero-words night">
              <h1>Prove a phone was inside an area, without sending where it was.</h1>
              <p>
                QueryGuard keeps location readings on the phone. Someone it allows can ask about a place and a time, and gets a zero-knowledge
                proof or no proof. Never the position.
              </p>
              <div className="actions">
                <Link className="button" to="/demo">
                  See it work
                </Link>
                {canInvite() ? (
                  <Link className="button secondary" to="/connect">
                    Use a real phone
                  </Link>
                ) : (
                  <Link className="button secondary" to="/phone">
                    Use this phone
                  </Link>
                )}
              </div>
            </div>
            <TryIt />
          </div>
        </section>

        <Steps />
        <Apps />
        <Industries />
        <Leaves />
        <Attacked />
        <Limits />
      </main>

      <footer className="home-foot">
        <div className="home-wide">
          <Link className="brand" to="/">
            <Seal value="queryguard" size={28} detail="small" label="" />
            QueryGuard
          </Link>
          <nav aria-label="Screens">
            {offered().map((s) => (
              <Link key={s.to} to={s.to}>
                {s.name}
              </Link>
            ))}
          </nav>
          <p>
            A college project. Nobody independent has checked its code or its circuits yet. The maps in the pictures are ©{" "}
            <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>.
          </p>
        </div>
      </footer>
    </div>
  );
}

function Section({ id, title, intro, children }: { id: string; title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <section className="home-section" id={id} aria-labelledby={`${id}-title`}>
      <div className="home-wide">
        <div className="home-section-head">
          <h2 id={`${id}-title`}>{title}</h2>
          {intro && <p>{intro}</p>}
        </div>
        {children}
      </div>
    </section>
  );
}

function Steps() {
  return (
    <Section id="how" title="How a question is answered">
      <ol className="steps">
        <li>
          <div className="step-shows">
            <Seal value="a minute of readings" size={132} label="A seal" />
          </div>
          <h3>The phone seals its readings</h3>
          <p>Once a minute it sends a seal of them, with no position in it. The readings stay on the phone.</p>
        </li>
        <li>
          <div className="step-shows">
            <div className="slip">
              <p>Was this phone in the exam hall between 14:00 and 14:15?</p>
              <p className="quiet small">
                <Icon name="key" size={14} /> Signed by the attendance desk
              </p>
            </div>
          </div>
          <h3>A verifier asks</h3>
          <p>About one zone and one stretch of time, with a key the admin has approved.</p>
        </li>
        <li>
          <div className="step-shows">
            <ul className="slip ticks">
              {["Approved, and allowed by me", "A registered zone", "Within the day's limit", "Not too much with earlier answers"].map((rule) => (
                <li key={rule}>
                  <Icon name="check" size={16} />
                  {rule}
                </li>
              ))}
            </ul>
          </div>
          <h3>The phone checks the rules</h3>
          <p>QueryGuard runs on the phone itself. A question that would give too much away is widened or refused.</p>
        </li>
        <li>
          <div className="step-shows">
            <div className="slip">
              <Badge tone="good" icon="check">
                Proved
              </Badge>
              <p>In the exam hall, at some moment between 14:00 and 14:15.</p>
              <p className="quiet small">
                <Icon name="hidden" size={14} /> No position in the proof
              </p>
            </div>
          </div>
          <h3>It proves it, or doesn't</h3>
          <p>The verifier checks the proof in its own browser, and can save it as a receipt.</p>
        </li>
      </ol>
    </Section>
  );
}

// Pictures of the apps, by address: [light, dark, width, height, what they show].
const SHOTS: Record<string, readonly [string, string, number, number, string]> = {
  "/phone": [phoneLight, phoneDark, 640, 1017, "The phone app, with its latest seal"],
  "/verifier": [verifierLight, verifierDark, 1000, 858, "An attendance sheet: 6 of 10 present, each with a proof"],
  "/admin": [adminLight, adminDark, 1200, 819, "The list of zones beside a map of them"],
};

function Apps() {
  const screens = offered();
  const dark = useDark();
  return (
    <Section
      id="apps"
      title="Three apps that check each other"
      intro="The phone enforces the rules that the admin signs. The verifier's dashboard checks every proof itself. Neither has to trust the server."
    >
      <ul className="home-apps">
        {screens
          .filter((s) => s.group === "Apps")
          .map((s) => {
            const [light, night, width, height, shows] = SHOTS[s.to];
            return (
              <li key={s.to}>
                <Link to={s.to}>
                  <span className="home-shot" data-of={s.to}>
                    <img src={dark ? night : light} width={width} height={height} alt={shows} loading="lazy" decoding="async" />
                  </span>
                  <h3>
                    <Icon name={s.icon} />
                    {s.name}
                  </h3>
                  <p>{s.what}</p>
                </Link>
              </li>
            );
          })}
      </ul>
      <LinkGrid links={screens.filter((s) => s.group === "Tools")} />
    </Section>
  );
}

function Industries() {
  return (
    <Section
      id="industries"
      title="For any work that has a place"
      intro="Wherever the question is whether somebody was there, at that time. Each of these has a demo to try and limits to start from."
    >
      <LinkGrid links={INDUSTRIES.map((i) => ({ ...i, to: `/industries/${i.id}` }))} />
    </Section>
  );
}

const STAYS = "stays";
const LEAVES: readonly (readonly [what: string, usual: string, here: string])[] = [
  ["Your exact position", "Sent", STAYS],
  ["The way you went", "Can be read from the positions", STAYS],
  ["Whether you were at a place", "Can be worked out, for any place and any time", "Proved for a registered zone, if you allow whoever asks"],
  ["When readings were taken", "Sent", "The first and last time of each batch"],
  ["How good the GPS was", "Sent", "How many readings were coarse, missing or jumped"],
  ["Your network address", "Seen by the server", "Seen by the server"],
];

function Leaves() {
  return (
    <Section id="leaves" title="What leaves the phone">
      <div className="card table-scroll">
        <table className="table leaves">
          <thead>
            <tr>
              <th scope="col">
                <span className="visually-hidden">What</span>
              </th>
              <th scope="col">An app that sends GPS positions</th>
              <th scope="col">QueryGuard</th>
            </tr>
          </thead>
          <tbody>
            {LEAVES.map(([what, usual, here]) => (
              <tr key={what}>
                <th scope="row">{what}</th>
                <td>{usual}</td>
                <td>
                  {here === STAYS ? (
                    <span className="stays">
                      <Icon name="lock" size={16} />
                      Stays on the phone
                    </span>
                  ) : (
                    here
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Attacked() {
  const { phones, questions, needed, zonesOnly, queryGuard, onRealTraces } = FOUND;
  return (
    <Section id="attacked" title="We attacked it ourselves">
      <div className="attacked">
        <div>
          <p>
            A yes or a no gives something away too. If a verifier may ask about any circle it likes, {needed[0]} to {needed[1]} questions are enough
            to find the phone.
          </p>
          <p>
            So we wrote the attacker as well. It asks the real code {questions} questions about each of {phones} simulated phones and works out where
            each one must be. This is how far off its best guess typically ends:
          </p>
          <dl className="attacked-ends">
            <div>
              <dt>Any circle allowed</dt>
              <dd>under 1 m</dd>
            </div>
            <div>
              <dt>Registered zones only</dt>
              <dd>{zonesOnly} m</dd>
            </div>
            <div>
              <dt>QueryGuard</dt>
              <dd>
                {queryGuard[0]} to {queryGuard[1]} m
              </dd>
            </div>
          </dl>
          <p>
            On real GPS traces it was {onRealTraces[0]} to {onRealTraces[1]} m.
          </p>
          <Link className="button secondary" to="/lab">
            <Icon name="flask" />
            Open the attack lab
          </Link>
        </div>
        <Rings />
      </div>
    </Section>
  );
}

// How near the attacker's best guess comes to the phone, drawn to scale: 2 units are 1 m.
function Rings() {
  const [guard, zones] = [2 * FOUND.queryGuard[1], 2 * FOUND.zonesOnly];
  return (
    <svg className="rings" viewBox="0 0 460 440" role="img" aria-label="The distances drawn to scale around a phone">
      <circle className="ring-guard" cx="230" cy="220" r={guard} />
      <circle className="ring-zones" cx="230" cy="220" r={zones} />
      <circle className="ring-phone" cx="230" cy="220" r="3.5" />
      <text x="230" y={220 - guard - 9} textAnchor="middle">
        QueryGuard
      </text>
      <text x="230" y={220 + zones + 20} textAnchor="middle">
        Registered zones only
      </text>
      <path className="ring-line" d="M230 215V142" />
      <text x="230" y="134" textAnchor="middle">
        Any circle allowed
      </text>
      <path className="ring-line" d="M20 424v6h100v-6" />
      <text x="70" y="418" textAnchor="middle">
        50 m
      </text>
    </svg>
  );
}

const LIMITS: readonly (readonly [IconName, string, string])[] = [
  [
    "phone",
    "Catch a patient fake",
    "Jumps and impossible fixes are caught. A fake location that moves as slowly as a person isn't, unless the zone has a site screen whose code has to be scanned there.",
  ],
  ["screen", "Record in the background", "This is a web app, so the phone records only while its page is open. A native Android app would lift this limit and the one before it."],
  ["key", "Replace trust in whoever set it up", "The keys for its proofs were made on one computer. Whoever ran that could forge proofs, so real use needs a setup by several people."],
];

function Limits() {
  return (
    <Section id="limits" title="What it can't do yet">
      <ul className="home-limits">
        {LIMITS.map(([icon, title, text]) => (
          <li key={title}>
            <Icon name={icon} size={22} />
            <h3>{title}</h3>
            <p>{text}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}
