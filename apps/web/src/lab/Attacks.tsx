// Finding a phone: how few questions it takes when any circle is allowed (H1), what a list of
// zones changes (H2), and the same attacks on real GPS traces.

import { PageHead } from "../shared/ui.tsx";
import { LineChart, Legend, Table } from "./charts.tsx";
import { GRID, GUARD, HALF, LOOSE } from "./colours.ts";
import { Exhibit, Finding, spread, steps } from "./Finding.tsx";
import { between, LIMIT, needed, STRATEGIES, stuck } from "./measured.ts";
import { last, momentFor, moments, real, simulated } from "./results.ts";
import { long, percent } from "./scale.ts";

const asked = steps(moments.questions);
const everyFifth = asked.filter((n) => n % 5 === 0);

export function Attacks() {
  return (
    <>
      <PageHead title="Finding a phone">
        Three attackers each ask {moments.questions} questions about one moment, and work out from every yes and no where the phone must be.
      </PageHead>
      <AnyCircle />
      <Zones />
      <RealTraces />
    </>
  );
}

function AnyCircle() {
  const found = Math.max(...STRATEGIES.map(([s]) => last(momentFor(s, "any circle").error.median)));
  const lucky = last(momentFor("greedy", "queryguard").error.within50);
  return (
    <Finding title={`If any circle may be asked about, ${between(needed(simulated))} questions find the phone`} claim="H1">
      <p>
        That many place nine phones in ten within 50 m, whichever way the attacker goes about it. After {moments.questions} questions it is typically{" "}
        {long(found)} off, or less. QueryGuard stops all three attackers, typically {between(stuck(simulated))} m away.
      </p>
      <Exhibit
        title="Distance from the attacker's best guess to the phone"
        note={`Lines: the median of ${moments.phones} simulated phones. Shading: the middle 80% of them. QueryGuard's daily limit is off here, to show where the attack ends however long it goes on. A guess can still be lucky: ${percent(lucky)} end within 50 m under QueryGuard.`}
      >
        <Legend items={[{ name: "Any circle", colour: LOOSE }, { name: "QueryGuard", colour: GUARD }]} />
        <div className="trio">
          {STRATEGIES.map(([strategy, name]) => (
            <div key={strategy}>
              <h4>{name}</h4>
              <LineChart
                label={`${name}: distance to the phone by number of questions, with any circle and with QueryGuard`}
                steps={asked}
                ticks={[0, 10, 20, 30]}
                stepName={(n) => `After ${n} questions`}
                axisName="questions asked"
                low={0.1}
                high={12_000}
                height={260}
                mark={{ at: 50, name: "50 m" }}
                lines={[
                  { name: "Any circle", colour: LOOSE, range: momentFor(strategy, "any circle").error, shade: true },
                  { name: "QueryGuard", colour: GUARD, range: momentFor(strategy, "queryguard").error, shade: true },
                ]}
              />
            </div>
          ))}
        </div>
        <Table
          caption="Median distance to the phone, and the middle 80%, for each attacker"
          head={["Questions", ...STRATEGIES.flatMap(([, name]) => [`${name}, any circle`, `${name}, QueryGuard`])]}
          rows={everyFifth.map((n) => [n, ...STRATEGIES.flatMap(([s]) => [spread(momentFor(s, "any circle").error, n), spread(momentFor(s, "queryguard").error, n)])])}
        />
      </Exhibit>
    </Finding>
  );
}

const RULES = [
  { name: "Any circle", key: "any circle", colour: LOOSE, wide: true, end: ["Any circle, grid or not"] },
  { name: "Any radius from 100 m, centred on the grid", key: "grid centres", colour: GRID },
  { name: "Registered zones only", key: "listed zones", colour: HALF, shade: true, end: ["Registered", "zones only"] },
  { name: "QueryGuard", key: "queryguard", colour: GUARD, shade: true, end: ["QueryGuard"] },
];

function Zones() {
  const off = (rules: string) => long(last(momentFor("greedy", rules).error.median));
  return (
    <Finding title={`A list of zones stops the attacker ${off("listed zones")} away, and the overlap limit ${off("queryguard")} away`} claim="H2">
      <p>
        Centring circles on a public grid changes nothing if their radius is free. A fixed list of zones does stop the attacker, but far inside the
        100 m grid: where the edges of many zones cross, their answers together still mark out a small spot. So QueryGuard also looks at all its
        answers together, and refuses any that could leave an area less than {LIMIT} m wide.
      </p>
      <Exhibit
        title="What each set of rules does to the attacker that asks the most telling question first"
        note={`Distance from the best guess to the phone. Median of ${moments.phones} simulated phones, with the middle 80% shaded for two of the four. No daily limits. The list has a 100 m zone at every grid crossing and larger ones further apart, which is a hard case.`}
      >
        <Legend items={RULES} />
        <LineChart
          label="Distance to the phone by number of questions, under four sets of rules"
          steps={asked}
          ticks={[0, 5, 10, 15, 20, 25, 30]}
          stepName={(n) => `After ${n} questions`}
          axisName="questions asked"
          low={0.1}
          high={12_000}
          height={330}
          endRoom={158}
          mark={{ at: 50, name: "50 m" }}
          lines={RULES.map(({ key, ...rest }) => ({ ...rest, range: momentFor("greedy", key).error }))}
        />
        <Table
          caption="Median distance to the phone, and the middle 80%, under four sets of rules"
          head={["Questions", ...RULES.map((r) => r.name)]}
          rows={everyFifth.map((n) => [n, ...RULES.map((r) => spread(momentFor("greedy", r.key).error, n))])}
        />
      </Exhibit>
    </Finding>
  );
}

// ---------------- the same, on real traces ----------------

type Phones = typeof simulated;
const COMPARED: [claim: string, rows: [what: string, value: (phones: Phones) => string][]][] = [
  [
    "H1",
    [
      ["Any circle: questions that place nine phones in ten within 50 m", (p) => between(needed(p))],
      ["QueryGuard: how far off the three attackers typically end", (p) => `${between(stuck(p))} m`],
    ],
  ],
  ["H2", [["Registered zones and no other limit: how far off", (p) => long(last(p.momentFor("greedy", "listed zones").error.median))]]],
  [
    "H3",
    [
      ["Two organisations that pool, each with its own limit: phones placed too closely", (p) => percent(p.poolingFor("separate limits").below[1])],
      ["Ten that pool, with QueryGuard's shared limit too: how wide an area is left", (p) => long(last(p.poolingFor("shared limit, 50 m").width.median))],
    ],
  ],
  [
    "H4",
    [
      ["A guard that looks first, refusals explained: placed too closely", (p) => percent(p.refusalsFor("looks first", "explained").below)],
      ["A guard that looks first, refusals hidden: placed too closely", (p) => percent(p.refusalsFor("looks first", "uniform").below)],
      ["QueryGuard: placed too closely", (p) => percent(p.refusalsFor("queryguard", "explained").below)],
    ],
  ],
];

function RealTraces() {
  return (
    <Finding title="Real GPS traces give the same answers">
      <p>
        These are {real.phones} moments from Microsoft's GeoLife collection of GPS traces, recorded by {real.persons} different people in Beijing. The
        same attackers asked the same code about them. They did about as well as on the simulated phones, because they know nothing about where
        people go: to them, a real place is no easier to find than a made-up one.
      </p>
      <Exhibit
        title="Simulated phones beside real ones"
        note={`Too closely means in a smaller area than QueryGuard's limit. With ${simulated.phones} simulated phones and ${real.phones} real moments, shares can differ by ten points by chance. The H2 row is partly the city: Beijing is further north, where the steps of the grid are shorter from east to west, so its zones lie closer together. GeoLife doesn't say how exact its fixes are, so the place recorded counts as the true one.`}
      >
        <div className="table-scroll">
          <table className="table numbers compared">
            <thead>
              <tr>
                <th scope="col">Claim</th>
                <th scope="col">What was measured</th>
                <th scope="col">Simulated, Mumbai</th>
                <th scope="col">Real, Beijing</th>
              </tr>
            </thead>
            {COMPARED.map(([claim, rows]) => (
              <tbody key={claim}>
                {rows.map(([what, value], i) => (
                  <tr key={what}>
                    {i === 0 && (
                      <th scope="rowgroup" rowSpan={rows.length}>
                        {claim}
                      </th>
                    )}
                    <td>{what}</td>
                    <td>{value(simulated)}</td>
                    <td>{value(real)}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      </Exhibit>
    </Finding>
  );
}
