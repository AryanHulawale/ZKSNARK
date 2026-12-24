// What the limits do: one organisation that keeps asking (H3), many that put their answers
// together, and what a refusal gives away (H4).

import { PageHead } from "../shared/ui.tsx";
import { Legend, LineChart, StripChart, Table } from "./charts.tsx";
import { GUARD, HALF, LESS, LOOSE } from "./colours.ts";
import { Exhibit, Finding, spread, steps } from "./Finding.tsx";
import { LIMIT } from "./measured.ts";
import { last, nights, nightsFor, pooling, poolingFor, refusals, refusalsFor, useFor } from "./results.ts";
import { long, percent, shareOf } from "./scale.ts";

export function WhatLimitsDo() {
  return (
    <>
      <PageHead title="What limits do">
        Rules about which zones may be asked about aren't enough on their own. These are the limits on how often, on what the answers tell together,
        and on what a refusal tells.
      </PageHead>
      <Nights />
      <Homes />
      <Pooling />
      <Refusals />
    </>
  );
}

function Nights() {
  const [limit, guard] = [nightsFor("daily limit only"), nightsFor("queryguard")];
  const nightly = steps(nights.nights);
  return (
    <Finding title="A daily limit falls in days. The overlap limit holds" claim="H3">
      <p>
        One organisation asks up to {nights.budget} questions a night about somebody asleep at home. With only a daily limit, it typically has the
        home to within {long(limit.error.median[2])} on the second night. With the overlap limit it is still {long(last(guard.error.median))} off
        after {nights.nights} nights, and it runs out of questions that QueryGuard would answer after about {Math.round(guard.asked.median)}.
      </p>
      <Exhibit title="Distance from the best guess to the home" note={`Median of ${nights.phones} simulated homes, with the middle 80% shaded.`}>
        <Legend items={[{ name: "Registered zones and a daily limit", colour: HALF }, { name: "QueryGuard", colour: GUARD }]} />
        <LineChart
          label="Distance to a home by number of nights, with a daily limit only and with QueryGuard"
          steps={nightly}
          ticks={nightly.filter((n) => n % 2 === 0)}
          stepName={(n) => `After ${n} ${n === 1 ? "night" : "nights"}`}
          axisName="nights"
          low={1}
          high={12_000}
          endRoom={124}
          mark={{ at: 50, name: "50 m" }}
          lines={[
            { name: "Daily limit only", colour: HALF, range: limit.error, shade: true, end: ["Daily limit only"] },
            { name: "QueryGuard", colour: GUARD, range: guard.error, shade: true, end: ["QueryGuard"] },
          ]}
        />
        <Table
          caption="Median distance to the home, and the middle 80%, night by night"
          head={["Nights", "Daily limit only", "QueryGuard"]}
          rows={nightly.map((n) => [n, spread(limit.error, n), spread(guard.error, n)])}
        />
      </Exhibit>
    </Finding>
  );
}

type Homes = ReturnType<typeof nightsFor>;

function Homes() {
  const [limit, fresh, guard] = [nightsFor("daily limit only"), nightsFor("a new fix each time"), nightsFor("queryguard")];
  const half = nights.limit / 2;
  const count = (share: number) => Math.round(share * nights.phones);
  const caught = fresh.widths.filter((w) => w < half);
  const strip = (name: string, colour: string, s: Homes) => ({ name, note: `${count(s.below)} of ${nights.phones} below the limit`, colour, values: s.widths, below: s.below });
  const bands = (s: Homes) => {
    const [far, under] = [s.widths.filter((w) => w < half).length, count(s.below)];
    return [far, under - far, nights.phones - under];
  };
  return (
    <Finding title="Remembering a place stops GPS error from giving homes away">
      <p>
        If a phone answers from a new GPS fix each time, one near the edge of a zone says yes one night and no the next, and how often it does tells
        how far away the edge is. That narrowed {caught.length} of {nights.phones} homes down to an area {long(caught[0])} to {long(last(caught))} wide.
        So the phone now remembers where it stays, and gives all its answers there from one and the same spot.{" "}
        {guard.below === 0 ? "No home was placed more closely than the limit." : `${count(guard.below)} homes were still placed too closely.`}
      </p>
      <Exhibit
        title={`How wide an area each home was placed in after ${nights.nights} nights`}
        note={`A dot for each home: how wide the area was that the attacker was 90% sure of. The limit, measured the same way, is ${Math.round(nights.limit)} m.`}
      >
        <StripChart
          label={`How wide an area each home was placed in after ${nights.nights} nights, for three kinds of phone`}
          high={300}
          limit={{ at: nights.limit, name: `the limit, ${Math.round(nights.limit)} m` }}
          strips={[
            strip("Daily limit only", HALF, limit),
            strip("A new fix each time", LESS, fresh),
            strip("QueryGuard", GUARD, guard),
          ]}
        />
        <Table
          caption="How many homes were left with an area of each width after two weeks"
          head={["Rules", `Under ${Math.round(half)} m wide`, `${Math.round(half)} m to the limit`, "The limit or wider"]}
          rows={[
            ["Daily limit only", ...bands(limit)],
            ["A new fix each time", ...bands(fresh)],
            ["QueryGuard", ...bands(guard)],
          ]}
        />
      </Exhibit>
    </Finding>
  );
}

// ---------------- organisations that put their answers together ----------------

const SHARED = "shared limit, 50 m"; // the default

function Pooling() {
  const [apart, shared, daily] = [poolingFor("separate limits"), poolingFor(SHARED), poolingFor("daily limit only")];
  const tenth = last(pooling.organisations);
  return (
    <Finding title="A limit for everybody together stops organisations that share answers">
      <p>
        If each organisation only has a limit of its own, two that put their answers together already leave an area {long(apart.width.median[1])} wide,
        and {tenth} leave {long(last(apart.width.median))}. So the phone also keeps one limit for everything it has told anybody. With that, it
        doesn't matter how many they are: {tenth} leave {long(last(shared.width.median))}, and nine phones in ten keep at least{" "}
        {long(Math.min(...shared.width.low))}.
      </p>
      <Exhibit
        title="How wide an area is left, by the number of organisations that share"
        note={`After a day in which each organisation asks up to ${pooling.budget} questions about the same moment. Median of ${pooling.phones} simulated phones, with the middle 80% shaded.`}
      >
        <Legend
          items={[
            { name: "A daily limit only", colour: HALF },
            { name: "A limit for each", colour: LESS },
            { name: "QueryGuard: for each, and for all together", colour: GUARD },
          ]}
        />
        <LineChart
          label="How wide an area is left, by number of organisations that share their answers"
          steps={pooling.organisations}
          ticks={pooling.organisations}
          stepName={(n) => (n === 1 ? "One organisation" : `${n} organisations`)}
          axisName="organisations that share"
          low={5}
          high={1500}
          endRoom={130}
          dots
          lines={[
            { name: "A daily limit only", colour: HALF, range: daily.width, end: ["Daily limit only"], shift: 10 },
            { name: "A limit for each", colour: LESS, range: apart.width, end: ["A limit for each"], shift: -8 },
            { name: "QueryGuard", colour: GUARD, range: shared.width, shade: true, end: ["QueryGuard"] },
          ]}
        />
        <Table
          caption="How wide an area is left, by number of organisations that share"
          head={["Organisations", "A daily limit only", "A limit for each", "And 50 m for all (QueryGuard)", "And 100 m for all"]}
          rows={pooling.organisations.map((n, i) => [
            n,
            spread(daily.width, i),
            spread(apart.width, i),
            spread(shared.width, i),
            spread(poolingFor("shared limit, 100 m").width, i),
          ])}
        />
      </Exhibit>
    </Finding>
  );
}

// ---------------- refusals ----------------

function Refusals() {
  const [explained, uniform, ours, hidden] = [refusalsFor("looks first", "explained"), refusalsFor("looks first", "uniform"), refusalsFor("queryguard", "explained"), refusalsFor("queryguard", "uniform")];
  const lost = (name: string) => {
    const share = useFor(name, 100);
    return share["daily limit"] + share["overlap limit"];
  };
  const strip = (name: string, note: string, colour: string, s: typeof ours) => ({ name, note, colour, values: s.widths, below: s.below });
  const rows: [guard: string, style: string, found: typeof ours][] = [
    ["Looks at the answer", "explained", explained],
    ["Looks at the answer", "hidden", uniform],
    ["QueryGuard", "explained", ours],
    ["QueryGuard", "hidden", hidden],
  ];
  return (
    <Finding title="Refusals give a phone away if the guard looks before it refuses" claim="H4">
      <p>
        Such a guard answers when the true answer is harmless and refuses when it isn't. So a refusal is an answer too, and{" "}
        {percent(explained.below)} of phones ended up placed more closely than the limit. Hiding refusals behind “no proof” brought that down to{" "}
        {percent(uniform.below)}. QueryGuard refuses if <em>either</em> answer would give too much away. Anyone can work that out from the public
        rules, so its refusals tell an attacker nothing new: {ours.below === 0 ? "no phone was" : `${percent(ours.below)} were`} placed too closely.
      </p>
      <Exhibit
        title="How wide an area each phone was placed in, for two kinds of guard"
        note={`A dot for each of ${refusals.phones} simulated phones, when the attacker had nothing useful left to ask.`}
      >
        <StripChart
          label="How wide an area each phone was placed in, for two guards, with refusals explained and hidden"
          high={400}
          limit={{ at: LIMIT, name: `the limit, ${LIMIT} m` }}
          strips={rows.map(([guard, style, found]) => strip(guard, `refusals ${style}`, guard === "QueryGuard" ? GUARD : LOOSE, found))}
        />
        <Table
          caption="How wide an area was left, for each guard"
          head={["Guard", "Refusals", "Width left", "Placed too closely"]}
          rows={rows.map(([guard, style, { width, below }]) => [guard, style, `${long(width.median)} (${long(width.low)} to ${long(width.high)})`, percent(below)])}
        />
      </Exhibit>
      <p>
        Hiding refusals has a price. The verifier can't tell a refusal from an absence, so {shareOf(lost("deliveries"))} of a courier's true visits
        would read as missed, {shareOf(lost("home visits"))} of a carer's and {shareOf(lost("attendance"))} of an employee's. With QueryGuard, hiding
        them would gain nothing, so it explains its refusals unless the admin says otherwise.
      </p>
    </Finding>
  );
}
