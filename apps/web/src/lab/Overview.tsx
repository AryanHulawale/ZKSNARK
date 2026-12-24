// The lab at a glance: one attack to watch, what was asked and answered, and what the numbers
// don't show.

import { Link } from "../router.tsx";
import { Icon, type IconName } from "../shared/Icon.tsx";
import { Badge, Card, PageHead, type Tone } from "../shared/ui.tsx";
import { CLAIMS, type Claim } from "./claims.ts";
import { between, needed, stuck } from "./measured.ts";
import { last, momentFor, nights, nightsFor, pooling, poolingFor, real, refusalsFor, simulated, spoofing, useFor } from "./results.ts";
import { long, percent } from "./scale.ts";
import { Watch } from "./Watch.tsx";

type Answer = { to: string; question: string; answer: string; claim?: Claim; tone?: Tone; icon?: IconName; verdict?: string };

function answers(): Answer[] {
  const zones = (rules: string) => long(last(momentFor("greedy", rules).error.median));
  const share = (name: string) => percent(useFor(name, 100)["as asked"]);
  const patient = spoofing.scenarios.find((s) => s.scenario === "fake drive, 43 km/h")!.share;
  return [
    {
      to: "/lab/attacks",
      question: "Can somebody find a phone just by asking?",
      answer: `Yes, in ${between(needed(simulated))} questions, if any circle may be asked about. QueryGuard stops them about ${between(stuck(simulated))} m away. On real GPS traces it is ${between(needed(real))} questions, and ${between(stuck(real))} m.`,
      claim: "H1",
    },
    {
      to: "/lab/attacks",
      question: "Does a fixed list of zones stop that?",
      answer: `Not by itself: the attacker still gets to ${zones("listed zones")}. It takes a limit on what the answers tell together, which leaves them ${zones("queryguard")} away.`,
      claim: "H2",
    },
    {
      to: "/lab/limits",
      question: "Do the limits hold for weeks, and against several organisations?",
      answer: `A daily limit alone falls on the second night. With QueryGuard no home was placed too closely in ${nights.nights} nights, and ${last(pooling.organisations)} organisations that share their answers still leave ${long(last(poolingFor("shared limit, 50 m").width.median))}.`,
      claim: "H3",
    },
    {
      to: "/lab/limits",
      question: "Does a refusal give something away?",
      answer: `It does if the guard looks at the true answer first: ${percent(refusalsFor("looks first", "explained").below)} of phones were placed too closely. QueryGuard doesn't look, and none were.`,
      claim: "H4",
    },
    {
      to: "/lab/use",
      question: "Do honest verifiers still get their answers?",
      answer: `Nearly all of them: ${share("attendance")} for attendance, and ${share("home visits")} for home visits. A courier with 14 stops a day runs into the daily limit, and gets ${share("deliveries")}.`,
      tone: "good",
      icon: "check",
      verdict: "Mostly",
    },
    {
      to: "/lab/fakes",
      question: "Are fake locations caught?",
      answer: `Jumps, impossible fixes and anything that moves on a phone lying still: every time. But a fake at a road's speed, on a phone that somebody carries, got through ${patient.accepted === 1 ? "every time as well" : `${percent(patient.accepted)} of the time`}.`,
      tone: "wait",
      icon: "alert",
      verdict: "The clumsy ones",
    },
  ];
}

export function Overview() {
  const nightsHeld = nightsFor("queryguard").below === 0;
  return (
    <>
      <PageHead title="Attack lab">
        How close can an attacker get by asking? A program plays the attacker. It asks QueryGuard's own code one question after another, and works out
        from the answers where the phone must be.
      </PageHead>
      <div className="stack">
        <Watch />
        <Card title="What we asked, and what we found" about="H1 to H4 are the hypotheses in the project's report." flush>
          <ul className="rows found">
            {answers().map(({ to, question, answer, claim, tone, icon, verdict }) => {
              const shown = claim ? CLAIMS[claim] : { tone: tone!, icon: icon!, verdict: verdict! };
              return (
                <li key={question}>
                  <div>
                    <h3>
                      <Link to={to}>{question}</Link>
                    </h3>
                    <p>{answer}</p>
                  </div>
                  <Badge tone={shown.tone} icon={shown.icon}>
                    {shown.verdict}
                  </Badge>
                  <Icon name="chevron" className="onward" />
                </li>
              );
            })}
          </ul>
        </Card>
        <Limitations nightsHeld={nightsHeld} />
      </div>
    </>
  );
}

function Limitations({ nightsHeld }: { nightsHeld: boolean }) {
  return (
    <Card title="What these numbers don't show">
      <ul className="unshown">
        <li>
          <strong>Habits.</strong> Real people go to the same few places, along roads. None of these attackers makes use of that, not even on the real
          traces. One that did could get closer.
        </li>
        <li>
          <strong>Real nights, visits and fakes.</strong> Only the questions about a single moment were tried on real traces. The homes, the honest
          visits and the fake locations are all simulated, in a 10 km square of Mumbai.
        </li>
        <li>
          <strong>Whether the proofs hold.</strong> The questions went to the same code the phone runs, but with a stand-in for the proof itself. A
          proof tells a verifier nothing beyond its yes, so for an attacker only the answers count.
        </li>
        <li>
          <strong>Other knowledge.</strong> These attackers know the rules by heart, but nothing about the person. A list of addresses or an old photo
          would tell them more.
        </li>
        <li>
          <strong>When someone was there.</strong> The limits are about where a phone was. A verifier that asks about shorter and shorter times can
          still find out when.
        </li>
      </ul>
      <p className="quiet small">
        To run it all again: <code>python sim/run.py</code>. The method and every number are in <code>docs/attack-lab.md</code>.
      </p>
    </Card>
  );
}
