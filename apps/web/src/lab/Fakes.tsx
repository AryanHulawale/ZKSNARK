// Fake locations, and honest phones on a bad day, against the integrity checks and the gate.

import { capital } from "../shared/format.ts";
import { Note, PageHead } from "../shared/ui.tsx";
import { Legend, Parts, Share } from "./charts.tsx";
import { GUARD, LESS, NOTHING, STOPPED } from "./colours.ts";
import { Exhibit, Finding } from "./Finding.tsx";
import { spoofing } from "./results.ts";

const HELD_AGAINST: Record<string, string> = {
  jump: "a move faster than any road",
  glide: "it moved while the phone lay still",
  "too-precise": "fixes too exact to be real",
  coarse: "coarse fixes",
  gaps: "gaps in recording",
  "clock-off": "a wrong clock",
};

// What the checks held against a phone, in the batch it proved from or in one within the hour.
function against(found: { findings: string[]; nearby: string[] }): string {
  const nearby = found.nearby.filter((f) => !found.findings.includes(f));
  return [...found.findings.map((f) => HELD_AGAINST[f] ?? f), ...nearby.map((f) => `${HELD_AGAINST[f] ?? f}, within the hour`)].join("; ");
}

function Claims({ honest, title }: { honest: boolean; title: string }) {
  return (
    <div className="table-scroll">
      <table className="table numbers shares">
        <thead>
          <tr>
            <th scope="col">{title}</th>
            <th scope="col" className="wide-cell">
              <span className="visually-hidden">Shares</span>
            </th>
            <th scope="col">Accepted</th>
            <th scope="col">Fresh fix</th>
            <th scope="col">Denied</th>
          </tr>
        </thead>
        <tbody>
          {spoofing.scenarios
            .filter((s) => s.honest === honest)
            .map((s) => (
              <tr key={s.scenario}>
                <td>
                  {capital(s.scenario)}
                  {against(s) && <span className="sub">{against(s)}</span>}
                </td>
                <td>
                  <Parts
                    parts={[
                      { name: "accepted", share: s.share.accepted, colour: GUARD },
                      { name: "accepted after a fresh fix", share: s.share["after a fresh fix"], colour: LESS },
                      { name: "denied", share: s.share.denied, colour: STOPPED },
                      { name: "no proof", share: s.share["no proof"], colour: NOTHING },
                    ]}
                  />
                </td>
                <Share of={s.share.accepted} is="accepted" />
                <Share of={s.share["after a fresh fix"]} is="after a fresh fix" />
                <Share of={s.share.denied} is="denied" />
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

const outcomes = (
  <Legend
    items={[
      { name: "Accepted", colour: GUARD, block: true },
      { name: "Accepted after a fresh fix", colour: LESS, block: true },
      { name: "Denied", colour: STOPPED, block: true },
    ]}
  />
);

export function Fakes() {
  return (
    <>
      <PageHead title="Fake locations">
        Everyone here claims to have been at a site for the last ten minutes. The honest ones were. The others were at least 3 km away.
      </PageHead>
      <Finding title="Clumsy fakes are caught every time">
        <p>
          A jump, fixes too exact to be real or a fake drive faster than any road give a fake away. So does any move at all, however slow, on a phone
          whose motion sensor says it is lying on a desk.
        </p>
        <Exhibit
          title="What came of each fake"
          note={`What the assurance gate made of the claim, for ${spoofing.phones} simulated phones in each case. Replayed answers aren't in the table: the server refuses every one, and its own tests check that.`}
        >
          {outcomes}
          <Claims honest={false} title="The fake" />
        </Exhibit>
      </Finding>
      <Finding title="Patient fakes are not">
        <p>
          A fake that keeps to a road's speed on a phone somebody carries, or that stops recording and starts again at the site, looks just like a real
          visit. So does one that arrives and then waits two hours. The web app can't tell those apart.
        </p>
        <Note icon="screen">
          For a place that matters, give the zone a site screen: a phone then also needs the code shown there, and none of these fakes has it. An
          Android app could go further and ask the phone whether its location is being faked.
        </Note>
      </Finding>
      <Finding title="Some honest people are turned away too">
        <p>
          Anyone who has just come off a plane is, for an hour, and so are most phones deep indoors until they get a better fix.
        </p>
        <Exhibit
          title="What came of each honest visit"
          note={`${spoofing.phones} simulated phones in each case, all really at the site. How coarse fixes get indoors is assumed, not measured.`}
        >
          {outcomes}
          <Claims honest title="Honest, on a good or a bad day" />
        </Exhibit>
      </Finding>
    </>
  );
}
