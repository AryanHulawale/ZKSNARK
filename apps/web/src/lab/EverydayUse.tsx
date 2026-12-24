// What honest verifiers still get: true visits confirmed, for one organisation and for three
// at the same site, and beside simpler ways to share a place.

import { PageHead } from "../shared/ui.tsx";
import { Legend, Parts, Share, Table, WaysChart } from "./charts.tsx";
import { GUARD, LESS, NOTHING, STOPPED, STOPPED_TOO } from "./colours.ts";
import { Exhibit, Finding } from "./Finding.tsx";
import { togetherFor, tradeOff, useFor, usefulness } from "./results.ts";
import { long, percent } from "./scale.ts";

const CASES = [
  ["attendance", "Attendance", "one site, 4 questions a day"],
  ["home visits", "Home visits", "5 a day, 15 regular patients"],
  ["deliveries", "Deliveries", "14 new addresses a day"],
  ["own circle", "Its own circle", "50 m round a door, not a registered zone"],
] as const;

const usual = ["attendance", "home visits", "deliveries"];
const average = (value: (name: string) => number) => usual.reduce((sum, name) => sum + value(name), 0) / usual.length;
const confirmed = usefulness.confirmed as Record<string, Record<string, number>>;
const error = tradeOff.error as Record<string, { median: number }>;
const simpler = (way: string) => ({ confirmed: average((name) => confirmed[way][name]), error: error[way].median, ours: false });
const ours = (limit: number | null) => ({ confirmed: average((name) => useFor(name, limit)["as asked"]), error: error[`queryguard ${limit ?? "off"}`].median, ours: true });

export function EverydayUse() {
  return (
    <>
      <PageHead title="Everyday use">Rules that stop an attacker are only worth having if honest verifiers still get their answers.</PageHead>
      <Honest />
      <OneSite />
      <SimplerWays />
    </>
  );
}

type Shares = ReturnType<typeof useFor>;

// Each row's shares as a bar with its numbers beside it. `heldBack` where what is lost isn't
// refused, but reads as "no proof".
function ShareTable({ first, rows, heldBack }: { first: string; rows: { name: string; detail?: string; share: Shares }[]; heldBack?: boolean }) {
  return (
    <>
      <Legend
        items={[
          { name: "Answered as asked", colour: GUARD, block: true },
          ...(heldBack
            ? [{ name: "Held back, and read as “no proof”", colour: STOPPED_TOO, block: true }]
            : [
                { name: "Answered for a wider zone", colour: LESS, block: true },
                { name: "Refused: daily limit", colour: STOPPED, block: true },
                { name: "Refused: too close", colour: STOPPED_TOO, block: true },
              ]),
        ]}
      />
      <div className="table-scroll">
        <table className="table numbers shares">
          <thead>
            <tr>
              <th scope="col">{first}</th>
              <th scope="col" className="wide-cell">
                <span className="visually-hidden">Shares</span>
              </th>
              <th scope="col">As asked</th>
              {!heldBack && <th scope="col">Wider</th>}
              <th scope="col">{heldBack ? "Held back" : "Refused"}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ name, detail, share: s }) => (
              <tr key={`${name} ${detail}`}>
                <td>
                  {name}
                  {detail && <span className="sub">{detail}</span>}
                </td>
                <td>
                  <Parts
                    parts={[
                      { name: "as asked", share: s["as asked"], colour: GUARD },
                      { name: "for a wider zone", share: s.wider, colour: LESS },
                      { name: "refused, daily limit", share: s["daily limit"], colour: STOPPED },
                      { name: "refused, too close", share: s["overlap limit"], colour: STOPPED_TOO },
                      { name: heldBack ? "held back" : "no proof", share: s["no proof"], colour: heldBack ? STOPPED_TOO : NOTHING },
                    ]}
                  />
                </td>
                <Share of={s["as asked"]} is="as asked" />
                {!heldBack && <Share of={s.wider} is="for a wider zone" />}
                {heldBack ? <Share of={s["no proof"]} is="held back" /> : <Share of={s["daily limit"] + s["overlap limit"]} is="refused" />}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Honest() {
  return (
    <Finding title={`Honest verifiers get their answers: ${percent(ours(100).confirmed)} of true visits confirmed`}>
      <p>
        These people really were where the verifier asked. Attendance and home visits are confirmed almost every time. A courier with 14 stops a day
        runs into the limit of 10 questions, which the admin can raise.
      </p>
      <Exhibit
        title="Questions about visits that did happen"
        note={`Over ${usefulness.working_days} working days with the default limits. ${usefulness.phones} simulated people in each case.`}
      >
        <ShareTable first="Who asks" rows={CASES.map(([name, title, detail]) => ({ name: title, detail, share: useFor(name, 100) }))} />
      </Exhibit>
    </Finding>
  );
}

function OneSite() {
  const [one, own] = [togetherFor("one", 50), togetherFor("own", 50)];
  const lost = (found: typeof one) => found.share["no proof"];
  return (
    <Finding title="Give a site one zone, however many organisations ask about it">
      <p>
        The phone also limits what everybody's answers tell together. Here three organisations check on somebody at one site, four times a day each. If
        they all ask about the same zone, {lost(one) < 0.005 ? "every answer gets through" : `${percent(1 - lost(one))} of the answers get through`}.
        If each has a zone of its own, those zones cross. Then {percent(lost(own))} of the answers are held back and read as “no proof”, and{" "}
        {percent(own.shut_out)} of the organisations never get a yes at all. So the admin's page warns about zones that cross like that.
      </p>
      <Exhibit
        title="Three organisations at one site"
        note={`The shared limit is the radius of the smallest area that everybody's answers together may leave. ${usefulness.phones} simulated people over ${usefulness.working_days} working days, who really were there.`}
      >
        <ShareTable
          first="Whose zones"
          heldBack
          rows={usefulness.together.map(({ zones, limit, share }) => ({
            name: zones === "one" ? "One zone for all three" : "A zone each",
            detail: limit ? `shared limit ${limit} m${limit === 50 ? ", the default" : ""}` : "no shared limit",
            share: share as Shares,
          }))}
        />
      </Exhibit>
    </Finding>
  );
}

function SimplerWays() {
  const ways = [
    { name: "QueryGuard, overlap limit 100 m (the default)", short: "100 m", side: "left" as const, ...ours(100) },
    { name: "QueryGuard, overlap limit 75 m", short: "75 m", ...ours(75) },
    { name: "QueryGuard, overlap limit 50 m", short: "50 m", side: "left" as const, ...ours(50) },
    { name: "QueryGuard, overlap limit 25 m", short: "25 m", ...ours(25) },
    { name: "QueryGuard, no overlap limit", short: "no limit", side: "left" as const, ...ours(null) },
    { name: "250 m cells", ...simpler("cell 250") },
    { name: "1 km cells", ...simpler("cell 1000") },
    { name: "100 m of noise", ...simpler("noise 100") },
    { name: "400 m of noise", drop: 13, ...simpler("noise 400") },
    { name: "Exact coordinates, or a signed yes or no to any circle", short: "Coordinates, or a signed yes or no", side: "left" as const, ...simpler("signed yes or no") },
  ];
  return (
    <Finding title="Simpler ways to share a place do worse">
      <p>
        Exact coordinates confirm everything and hide nothing, and so does a platform that signs yes or no to any circle. Coarse cells can hide a
        phone as well as QueryGuard does, but they can't confirm a visit to a zone 200 m wide. Noise can't either, and it averages out: after{" "}
        {tradeOff.questions} answers with 100 m of noise in each, the attacker is typically {long(error["noise 100"].median)} away.
      </p>
      <Exhibit
        title="What each way gives an honest verifier, and an attacker"
        note={`Across: the share of true visits confirmed for the very zone asked about, averaged over attendance, home visits and deliveries. Up: how far off the best attacker typically still is after ${tradeOff.questions} questions about one moment, for ${tradeOff.phones} simulated phones. The default overlap limit is 100 m.`}
      >
        <WaysChart
          label="Share of true visits confirmed, against how far off an attacker still is, for each way to share a place"
          ways={ways}
          oursName="QueryGuard, by overlap limit"
          low={0.07}
          high={3000}
        />
        <Table
          caption="True visits confirmed, and the attacker's typical error, for each way to share a place"
          head={["Way to share", "True visits confirmed", "Attacker still off by"]}
          rows={[
            ...[100, 75, 50, 25, null].map((limit) => [limit ? `QueryGuard, limit ${limit} m` : "QueryGuard, no overlap limit", percent(ours(limit).confirmed), long(ours(limit).error)]),
            ["Exact coordinates", percent(simpler("coordinates").confirmed), "0 m"],
            ["Signed yes or no, any circle", percent(simpler("signed yes or no").confirmed), long(simpler("signed yes or no").error)],
            ...[250, 500, 1000, 2000].map((size) => [`${long(size)} cells`, percent(simpler(`cell ${size}`).confirmed), long(simpler(`cell ${size}`).error)]),
            ...[100, 200, 400].map((size) => [`${size} m of noise`, percent(simpler(`noise ${size}`).confirmed), long(simpler(`noise ${size}`).error)]),
          ]}
        />
      </Exhibit>
    </Finding>
  );
}
