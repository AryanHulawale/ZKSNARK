// The web app's own logic that doesn't need a browser.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { shapeWith } from "../packages/core/src/geo.ts";
import { deviceName } from "../apps/web/src/phone/deviceName.ts";
import { standsAs, waitingFor } from "../apps/web/src/admin/standing.ts";
import { FOUND } from "../apps/web/src/home/found.ts";
import { HALL, HALL_AT, inHall, keptOn, placeAt, PLAN } from "../apps/web/src/home/plan.ts";
import { screenPath } from "../apps/web/src/paths.ts";
import { find } from "../apps/web/src/shell/find.ts";
import { clock, duration, lasting, momentsText, plural, sizeText, spanText } from "../apps/web/src/shared/format.ts";
import { kindOf, matching } from "../apps/web/src/shared/auditFilter.ts";
import { entryText, isAlarming, onRecordText } from "../apps/web/src/shared/auditText.ts";
import type { AuditEntry } from "../packages/core/src/audit.ts";
import { keepingFor } from "../packages/core/src/keeping.ts";
import { patiently } from "../packages/core/src/patience.ts";
import type { LoggedJson, LogReading } from "../packages/core/src/log.ts";
import { LANGUAGES, noticeItems } from "../apps/web/src/phone/noticeText.ts";
import { joined } from "../apps/web/src/verifier/older.ts";
import { csvOf, endedWith, fileNameOf, sheetOf, wasThere } from "../apps/web/src/verifier/sheet.ts";
import { windowOf } from "../apps/web/src/verifier/times.ts";
import type { ResultJson } from "../packages/core/src/wire.ts";
import { whyDenied } from "../apps/web/src/shared/answerText.ts";
import type { Assurance } from "../packages/core/src/integrity.ts";
import { DAY } from "./helpers.ts";

test("asked to wait, a page waits as long as it is told and asks again, but not for ever", async () => {
  const waits: number[] = [];
  const wait = async (ms: number) => void waits.push(ms);
  const answers = (...list: [number, string?][]) => {
    let i = 0;
    return async () => {
      const [status, after] = list[Math.min(i++, list.length - 1)];
      return new Response(null, { status, headers: after ? { "retry-after": after } : {} });
    };
  };
  assert.equal((await patiently(answers([200]), { wait })).status, 200);
  assert.deepEqual(waits, []);
  assert.equal((await patiently(answers([429, "3"], [429], [409]), { wait })).status, 409);
  assert.deepEqual(waits.map((ms) => Math.floor(ms / 1000)), [3, 1]);
  waits.length = 0;
  assert.equal((await patiently(answers([429, "9999"]), { wait, times: 3 })).status, 429);
  assert.deepEqual(waits.map((ms) => Math.floor(ms / 1000)), [30, 30]);
});

test("every way of writing a screen's address is the same screen", () => {
  for (const address of ["/admin", "/admin/", "/admin.html", "/Admin", "/admin//"]) assert.equal(screenPath(address), "/admin", address);
  for (const address of ["/", "", "/index.html", "/index", "//"]) assert.equal(screenPath(address), "/", address);
  assert.equal(screenPath("/check/abc.html"), "/check/abc");
  assert.equal(screenPath("/check/AbC_1-2"), "/check/AbC_1-2", "only the screen's own name ignores case");
});

test("the site can be installed as an app, with the icons its manifest promises", () => {
  const web = new URL("../apps/web/", import.meta.url);
  const page = readFileSync(new URL("index.html", web), "utf8");
  const linked = (rel: string) => new RegExp(`<link rel="${rel}"[^>]* href="/([^"]+)"`).exec(page)?.[1] ?? assert.fail(`the page links no ${rel}`);
  const manifest = JSON.parse(readFileSync(new URL(`public/${linked("manifest")}`, web), "utf8"));
  const width = (name: string) => readFileSync(new URL(`public/${name}`, web)).readUInt32BE(16); // where a PNG says it

  assert.deepEqual(manifest.icons.map((i: { sizes: string }) => i.sizes), ["192x192", "512x512", "512x512"], "what browsers ask for before they offer to install");
  for (const { src, sizes } of manifest.icons) assert.equal(`${width(src.slice(1))}x${width(src.slice(1))}`, sizes, src);
  assert.equal(width(linked("apple-touch-icon")), 180);
  assert.ok(readFileSync(new URL(`public/${linked("icon")}`, web), "utf8").startsWith("<svg"));
  for (const { url } of [{ url: manifest.start_url }, ...manifest.shortcuts]) assert.equal(screenPath(url), url, "a screen's address");
  assert.equal(manifest.theme_color, /<meta name="theme-color" content="([^"]+)"/.exec(page)?.[1]);
});

test("sizes and times are said the same way everywhere", () => {
  assert.equal(sizeText({ lat: 18.922, lon: 72.835, radiusMetres: 100 }), "200 m across");
  const block = shapeWith([[18.921, 72.834], [18.923, 72.834], [18.923, 72.836], [18.921, 72.836]].map(([lat, lon]) => ({ lat, lon })));
  assert.equal(sizeText(block), "244 m across", "as wide as a circle of the same size");

  for (const [seconds, words] of [[45, "45 s"], [60, "1 min"], [90, "90 s"], [150, "2.5 min"], [900, "15 min"], [3600, "1 h"], [5400, "1.5 h"], [7200, "2 h"]] as const) {
    assert.equal(duration(seconds), words);
  }
  const t = 1_766_300_000;
  assert.equal(momentsText({ parts: 1, tStart: t, tEnd: t + 899 }), `at some moment from ${clock(t)} to ${clock(t + 899)}`);
  assert.equal(momentsText({ parts: 4, tStart: t, tEnd: t + 3599 }), `in each of 4 stretches of 15 min, from ${clock(t)} to ${clock(t + 3599)}`);

  assert.deepEqual([0, 1, 2].map((n) => plural(n, "phone")), ["0 phones", "1 phone", "2 phones"]);
  assert.deepEqual([1, 2].map((n) => plural(n, "batch", "batches")), ["1 batch", "2 batches"]);
});

test("the notice says the same in every language, with the times the server really keeps things", () => {
  const numbers = (text: string) => text.match(/\d+/g)?.map(Number) ?? [];
  for (const [keeping, expected] of [
    [keepingFor(), [[10], [24], [2, 1]]],
    [keepingFor({ phoneDays: 3, keepDays: 60 }), [[10], [3], [4, 60]]],
  ] as const) {
    const [english, ...others] = LANGUAGES.map(([code]) => noticeItems(code, keeping));
    for (const items of others) {
      assert.equal(items.length, english.length);
      assert.ok(items.every(([name, text]) => name && text));
      items.forEach(([name, text], i) => assert.deepEqual(numbers(text), numbers(english[i][1]), name));
    }
    const [recorded, stays, , kept] = english.map(([, text]) => numbers(text));
    assert.deepEqual([recorded, stays, kept], expected);
  }
  assert.deepEqual([1, 3, 365, 730].map((days) => lasting(days * DAY)), ["24 hours", "3 days", "a year", "2 years"]);
});

test("an attendance sheet says who proved it, and who can't be counted as there", () => {
  const zone = { lat: 18.922, lon: 72.835, radiusMetres: 100 };
  const wider = { lat: 18.922, lon: 72.835, radiusMetres: 1000 };
  const answer = (state: string, answeredZone: object | null = null) => ({ state, answeredZone, expiresAt: 1_766_304_300, assurance: state === "proved" ? { level: "high", score: 100 } : null });
  const round = {
    id: "r", zoneName: "Library", zone, purpose: "Attendance", parts: 1, tStart: 1_766_300_000, tEnd: 1_766_303_599, takenAt: 1_766_303_700,
    asked: [
      { deviceId: "a", queryId: "1" }, { deviceId: "b", queryId: "2" }, { deviceId: "c", queryId: "3" },
      { deviceId: "d", queryId: "4" }, { deviceId: "e", problem: "over-budget" }, { deviceId: "f", queryId: "6" }, { deviceId: "g", queryId: "7" },
      { deviceId: "h", queryId: "8" }, { deviceId: "i", queryId: "9" }, { deviceId: "j", queryId: "10" },
    ],
  };
  const answers = new Map<string, any>([
    ["1", answer("proved", zone)], ["2", answer("no-proof")], ["3", answer("proved", wider)], ["4", answer("denied", zone)], ["6", answer("waiting")], ["7", answer("proved", zone)],
    ["8", answer("proved", zone)], ["9", answer("denied", zone)],
  ]);
  const checks: Record<string, any> = {
    1: { state: "valid" }, 3: { state: "valid" }, 4: { state: "valid" }, 7: { state: "invalid", reason: "The proof doesn't verify." }, 8: { state: "checking" },
  };
  const rows = sheetOf(round, answers, checks, { a: "Asha", b: "=cmd()" });
  assert.deepEqual(rows.map((r) => [r.deviceId, r.name, r.mark]), [
    ["a", "Asha", "present"], ["b", "=cmd()", "no-proof"], ["c", "", "elsewhere"], ["d", "", "denied"], ["e", "", "not-asked"], ["f", "", "waiting"], ["g", "", "not-valid"],
    ["h", "", "checking"], ["i", "", "checking"], ["j", "", "waiting"],
  ], "nobody counts as there, or as turned away, before this browser has checked the answer itself");
  assert.equal(rows[2].wider, wider);

  const [head, ...lines] = csvOf([{ round, rows }], []).trim().split("\r\n");
  assert.equal(head, "Name,Number,Group,Phone,Result,Detail,By hand,Why,Zone,From,To,For,Note,Rating,Question");
  assert.equal(lines.length, 10);
  assert.match(lines[0], /^Asha,,,a,Present,,,,Library,\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,Attendance,,High 100,1$/);
  assert.match(lines[1], /^'=cmd\(\),,,b,No proof,/, "a spreadsheet would run it as a formula");
  assert.match(lines[4], /,Not asked,The organisation's questions .* used up\.,/);

  // The file is named for the same day as its rows, also just after midnight.
  const late = { ...round, zoneName: "Hall B, 2nd floor", tEnd: new Date(2026, 11, 24, 0, 39).getTime() / 1000 };
  assert.equal(fileNameOf(late), "attendance-hall-b-2nd-floor-2026-12-24.csv");
});

test("a mark set by hand has its own columns, and only an answer that is final is kept", () => {
  const zone = { lat: 18.922, lon: 72.835, radiusMetres: 100 };
  const byHand = { mark: "present", why: 'Seen by "Dev"', at: 5 } as const;
  const asked = [
    { deviceId: "a", name: "Asha", number: "7", group: "Day", queryId: "1", ended: { mark: "no-proof", detail: "" }, byHand },
    { deviceId: "b", name: "Bilal", queryId: "2", ended: { mark: "denied", detail: "The proof holds, but it doesn't count.", level: "low", score: 0 } },
  ] as const;
  const round = { id: "r", zoneName: "Library", zone, purpose: "Visit", note: "Job 12", parts: 1, tStart: 0, tEnd: 60, takenAt: 70, asked: [...asked] };
  const rows = sheetOf(round, new Map(), {}, { a: "Somebody else" });
  assert.deepEqual(rows.map((r) => [r.name, r.mark, wasThere(r)]), [["Asha", "no-proof", true], ["Bilal", "denied", false]], "the name they had then, not of who has the phone now");
  const lines = csvOf([{ round, rows }], []).trim().split("\r\n");
  assert.match(lines[1], /^Asha,7,Day,a,No proof,,Present,"Seen by ""Dev""",Library,.*,Visit,Job 12,,1$/);
  assert.match(lines[2], /^Bilal,,,b,Denied,"The proof holds, but it doesn't count\.",,,Library,.*,Low 0,2$/);

  const answer = (given: object) => ({ queryId: "1", state: "proved", answeredZone: zone, proofs: [{}], assurance: { level: "high", score: 100 }, ...given }) as any;
  assert.deepEqual(endedWith(answer({}), { state: "valid" }, zone, []), { mark: "present", detail: "", level: "high", score: 100 });
  assert.deepEqual(endedWith(answer({ state: "no-proof", proofs: null, assurance: null, answeredZone: null }), undefined, zone, []), { mark: "no-proof", detail: "" });
  assert.equal(endedWith(answer({ state: "waiting", proofs: null }), undefined, zone, []), undefined);
  for (const check of [undefined, { state: "checking" }, { state: "invalid", reason: "Not checked.", again: true }] as const) assert.equal(endedWith(answer({}), check, zone, []), undefined);
  assert.deepEqual(endedWith(answer({}), { state: "invalid", reason: "The proof doesn't verify." }, zone, [])?.mark, "not-valid");
});

test("a proof that doesn't count says what it was that told against it", () => {
  const lowNearby = { root: "1", tFrom: 10, tTo: 20, level: "low" };
  const why = (given: object) => whyDenied({ score: 100, level: "high", findings: [], gate: "proceed", taintedBy: null, stepUp: null, site: null, ...given } as Assurance, 5);
  assert.match(why({ score: 0, level: "low", gate: "deny" }), /^the readings behind it were rated Low$/);
  assert.match(why({ taintedBy: lowNearby }), /^other readings .* within an hour .* rated Low$/, "its own were rated High");
  assert.match(why({ score: 70, level: "medium", gate: "step-up" }), /^the readings behind it were rated Medium, and no .* fresh fix/);
  assert.match(why({ score: 70, level: "medium", gate: "step-up", stepUp: lowNearby }), /and no good fresh fix/, "one came, but it was no better");
  assert.match(why({ site: "missing" }), /^it had no code from the screen/);
  assert.match(why({ score: 70, level: "medium", gate: "step-up", stepUp: { ...lowNearby, level: "high" }, site: "missing" }), /^it had no code/, "the fresh fix was good");
});

test("the phone on the start page's plan is in the hall exactly when the circuit would say so", () => {
  const { x, y } = HALL_AT;
  assert.deepEqual(placeAt(HALL_AT), { lat: HALL.lat, lon: HALL.lon });
  for (const [dx, dy] of [[0, 0], [99, 0], [-99, 0], [0, 99], [0, -99], [70, 70]]) assert.ok(inHall({ x: x + dx, y: y + dy }), `${dx}, ${dy}`);
  for (const [dx, dy] of [[101, 0], [-101, 0], [0, 101], [0, -101], [72, 72]]) assert.ok(!inHall({ x: x + dx, y: y + dy }), `${dx}, ${dy}`);
  const { lat, lon } = placeAt({ x: x + 50, y: y - 50 });
  assert.ok(lat > HALL.lat && lon > HALL.lon, "up is north and right is east");
});

test("the phone can't be dragged off the plan", () => {
  for (const spot of [{ x: -500, y: 10_000 }, { x: 10_000, y: -500 }]) {
    const { x, y } = keptOn(spot);
    assert.ok(x > 0 && x < PLAN.width && y > 0 && y < PLAN.height);
  }
  assert.deepEqual(keptOn(HALL_AT), HALL_AT);
});

test("the start page quotes what the attack lab found", () => {
  const load = (name: string) => JSON.parse(readFileSync(new URL(`../sim/results/${name}.json`, import.meta.url), "utf8"));
  const [simulated, real] = [load("one-moment"), load("one-moment-geolife")];
  const range = (values: number[]) => [Math.min(...values), Math.max(...values)].map(Math.round);
  const ends = (found: any, rules: string): number[] => found.series.filter((s: any) => s.rules === rules).map((s: any) => s.error.median.at(-1));
  const needed = simulated.series.filter((s: any) => s.rules === "any circle").map((s: any) => s.error.within50.findIndex((share: number) => share >= 0.9));
  assert.deepEqual(FOUND, {
    phones: simulated.phones,
    questions: simulated.questions,
    needed: range(needed),
    anyCircle: Math.max(...ends(simulated, "any circle")),
    zonesOnly: Math.round(ends(simulated, "listed zones")[0]),
    queryGuard: range(ends(simulated, "queryguard")),
    onRealTraces: range(ends(real, "queryguard")),
  });
});

test("the Go to box finds a screen by the start of its name before anything else", () => {
  const places = [
    { to: "/phone", name: "Phone", what: "Answer with proofs." },
    { to: "/phone/privacy", name: "Privacy", within: "Phone" },
    { to: "/admin", name: "Admin", what: "Decide which zones a phone answers about." },
    { to: "/admin/zones", name: "Zones", within: "Admin" },
    { to: "/connect", name: "Use a real phone" },
  ];
  const found = (typed: string) => find(places, typed).map((p) => p.to);
  assert.deepEqual(found("  "), places.map((p) => p.to), "everything, in its order, before anything is typed");
  assert.deepEqual(found("ph"), ["/phone", "/connect", "/phone/privacy", "/admin"]);
  assert.deepEqual(found("Admin  zones"), ["/admin/zones"]);
  assert.deepEqual(found("zones"), ["/admin/zones", "/admin"]);
  assert.deepEqual(found("xyz"), []);
  assert.deepEqual(find([...places].reverse(), "ph").map((p) => p.to), ["/phone", "/connect", "/phone/privacy", "/admin"], "whatever order they are listed in");
});

test("the admin sees at a glance how each verifier stands", () => {
  const now = 1_766_300_000;
  const account = { verifierId: "desk", name: "Desk", organisation: "College", publicKey: "key-1", closedAt: null };
  const approved = { verifierId: "desk", name: "Desk", organisation: "College", purposes: ["Attendance"], publicKey: "key-1", expiresAt: now + DAY };
  assert.equal(standsAs({ ...account, publicKey: null }, undefined, undefined, now), "no-key");
  assert.equal(standsAs(account, undefined, undefined, now), "waiting");
  assert.equal(standsAs(account, approved, undefined, now), "unpublished");
  assert.equal(standsAs(account, { ...approved, purposes: ["Exams"] }, approved, now), "unpublished", "a change to it isn't out yet either");
  assert.equal(standsAs(account, approved, approved, now), "approved");
  assert.equal(standsAs(account, approved, approved, now + DAY), "expired");
  assert.equal(standsAs({ ...account, publicKey: "key-2" }, approved, approved, now), "new-key");
  assert.equal(standsAs({ ...account, publicKey: "key-2" }, approved, approved, now + 2 * DAY), "new-key", "which matters more than that it ran out");
  assert.equal(standsAs(account, undefined, approved, now), "stopping");
  const closed = { ...account, closedAt: now };
  assert.deepEqual([standsAs(closed, undefined, undefined, now), standsAs(closed, approved, approved, now), standsAs(closed, undefined, approved, now)], ["closed", "closed", "stopping"]);
  assert.equal(waitingFor([closed], []), 0, "nothing to approve about a closed one");
  // Only a key that nobody approved yet, or another one than was approved, waits for the admin.
  assert.equal(waitingFor([account, { ...account, verifierId: "gate", publicKey: null }], []), 1);
  assert.equal(waitingFor([account], [approved]), 0);
  assert.equal(waitingFor([{ ...account, publicKey: "key-2" }], [approved]), 1);
});

test("the audit log can be narrowed to one kind of entry, and to words in it", () => {
  const entry = (seq: number, type: string) => ({ seq, time: 0, type, details: "{}", prevHash: "", hash: "" }) as any;
  const log = [entry(1, "authorizer"), entry(2, "registry"), entry(3, "consent"), entry(4, "question"), entry(5, "answer"), entry(6, "headcount"), entry(7, "refusal"), entry(8, "erasure"), entry(9, "batches")];
  const seqs = (kind: any, words = "") => matching(log, kind, words, (e) => `Entry about ${e.type}`).map((e) => e.seq);
  assert.deepEqual(seqs("all"), log.map((e) => e.seq));
  assert.deepEqual(seqs("questions"), [4, 5, 6, 7]);
  assert.deepEqual(seqs("permissions"), [3, 8]);
  assert.deepEqual(seqs("rules"), [1, 2]);
  assert.deepEqual(seqs("all", "  ABOUT ans "), [5]);
  assert.deepEqual(seqs("all", "entry batch"), [9], "in capitals or not, on either side");
  assert.deepEqual(seqs("rules", "answer"), []);
  assert.equal(kindOf("something new"), "all", "an entry of a type this page doesn't know is still under everything");
});

test("the audit log calls a registered zone by its name, and says where any other area is", () => {
  const library = { zoneId: "zone-1", name: "Library", lat: 18.922, lon: 72.835, radiusMetres: 150 };
  const words = (type: "question" | "answer" | "headcount", details: object, own = false) =>
    entryText({ seq: 1, time: DAY, type, details: JSON.stringify({ verifierId: "desk", deviceId: "phone-number-one", ...details }), prevHash: "", hash: "" }, () => "Attendance desk", [library], own);
  const window = { side: "inside", parts: 1, purpose: "Attendance", tStart: DAY - 900, tEnd: DAY };
  const { lat, lon, radiusMetres } = library;

  assert.match(words("question", { ...window, zone: { lat, lon, radiusMetres } }, true), /^Attendance desk asked this phone whether it was inside Library, from /);
  assert.match(words("question", { ...window, zone: { lat, lon, radiusMetres: 149 } }), /inside the circle within 149 m of 18\.92200, 72\.83500, from /);
  assert.match(words("headcount", { ...window, zone: { lat, lon, radiusMetres }, phones: 9 }), /asked for a headcount of Library, from .* 9 phones could be counted\.$/);

  const answer = { state: "proved", rating: { level: "high", score: 100 } };
  assert.match(words("answer", { ...answer, zoneId: "zone-1" }), /answered Attendance desk: proved, for Library, rated High 100\.$/);
  assert.match(words("answer", { ...answer, zoneId: "zone-9" }), /proved, for zone zone-9, rated High 100\.$/, "a zone that was taken away since");
});

test("the audit log says how it ended, whoever reads it", () => {
  const words = (type: AuditEntry["type"], details: object, { phone, own = false }: { phone?: AuditEntry["phone"]; own?: boolean } = {}) =>
    entryText({ seq: 1, time: DAY, type, details: JSON.stringify({ verifierId: "desk", ...details }), prevHash: "", hash: "", phone }, () => "Attendance desk", [], own);
  const phone = { deviceId: "phone-number-one", salt: "" };
  assert.equal(words("answer", { state: "no-proof" }, { phone }), "Attendance desk got no proof from phone phone-…-one.");
  assert.equal(words("answer", { state: "no-proof" }, { phone, own: true }), "Attendance desk got no proof from this phone.");
  assert.equal(words("answer", { state: "no-proof" }), "Attendance desk got no proof from a phone no longer on record.");
  assert.equal(words("counted", { count: null }), "Attendance desk's headcount closed: too few phones to say how many.");
  assert.equal(words("counted", { count: 6 }), "Attendance desk's headcount closed: at least 6 phones.");
  assert.match(words("refusal", { reason: "over-budget", headcountId: "h" }), /a headcount from Attendance desk: the organisation's headcounts for the day/);
  assert.match(words("refusal", { reason: "over-budget" }, { phone }), /a question from Attendance desk about phone phone-…-one: the organisation's questions about that phone/);
  assert.equal(words("consent", { action: "revoke", closed: ["q"] }, { phone, own: true }), "You stopped Attendance desk asking, which closed 1 open question.");
});

test("a log is alarming when the server went back on it, not when it can't be checked", () => {
  const reading = (problem: LogReading["problem"]) => isAlarming({ problem } as LogReading);
  for (const problem of ["rewritten", "bad-signature", "changed", "missing"] as const) assert.equal(reading(problem), true, problem);
  for (const problem of [null, "no-key", "other-key", "old"] as const) assert.equal(reading(problem), false, String(problem));
});

test("a receipt says whether the phone's batch was on record before the question", () => {
  const place = (seq: number) => ({ seq }) as LoggedJson["question"];
  const text = (batches: number[]) => onRecordText({ question: place(5), batches: batches.map(place) } as LoggedJson);
  assert.equal(text([4]), "The phone's batch was on record before the question, which is entry 5 of the server's log.");
  assert.equal(text([]), "The question is entry 5 of the server's log.");
  assert.equal(text([7]), text([]), "a batch that came after it says nothing about before");
});

test("a batch with one reading has a moment, not a span", () => {
  assert.equal(spanText({ tFrom: 1_790_000_000, tTo: 1_790_000_000 }), `at ${clock(1_790_000_000)}`);
  assert.equal(spanText({ tFrom: 1_790_000_000, tTo: 1_790_000_060 }), `from ${clock(1_790_000_000)} to ${clock(1_790_000_060)}`);
});

// Chrome's scrolling functions began to return promises, and React takes whatever an effect
// returns for its clean-up: a promise there takes the whole page down.
test("no effect hands React what a scroll returns", () => {
  const src = new URL("../apps/web/src/", import.meta.url);
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
  assert.ok(files.length > 50);
  const returned = /(?:Effect\(\s*\(\) =>(?!\s*(?:\{|void\b))|return )[^;\n]*\bscroll(?:IntoView|To|By)?\(/;
  assert.deepEqual(files.filter((f) => returned.test(readFileSync(new URL(f.replaceAll("\\", "/"), src), "utf8"))), []);
});

// Browsers number Windows 11 from 13.0.0 up, and Windows 10 from 1.0.0 to 10.0.0.
test("the speed test calls a device what its owner calls it", () => {
  const chrome = [{ brand: "Not;A=Brand", version: "8.0.0.0" }, { brand: "Chromium", version: "159.0.1.2" }, { brand: "Google Chrome", version: "159.0.1.2" }];
  assert.equal(deviceName({ platform: "Windows", platformVersion: "19.0.0", fullVersionList: chrome }, 8), "Windows 11, Google Chrome 159, 8 threads");
  assert.equal(deviceName({ platform: "Windows", platformVersion: "10.0.0", fullVersionList: chrome }, 4), "Windows 10, Google Chrome 159, 4 threads");
  assert.equal(deviceName({ platform: "Windows", platformVersion: "0.3.0" }, 4), "Windows, 4 threads");
  assert.equal(deviceName({ model: "Pixel 8", platform: "Android", platformVersion: "15.0.0", fullVersionList: chrome }, 9), "Pixel 8, Android 15, Google Chrome 159, 9 threads");
  assert.equal(deviceName({ platform: "macOS", platformVersion: "15.1.0" }, 8), "macOS 15.1, 8 threads");
  assert.equal(deviceName({ platform: "Linux", platformVersion: "" }, 8), "Linux, 8 threads");
});

test("older answers stay under the newest ones, and a deleted one doesn't", () => {
  const list = (...ids: number[]) => ids.map((n) => ({ queryId: `q${n}`, issuedAt: n }) as ResultJson);
  const ids = (results: ResultJson[]) => results.map((r) => r.issuedAt);
  assert.deepEqual(ids(joined(list(5, 4), null, true)), [5, 4]);
  assert.deepEqual(ids(joined(list(6, 5), list(5, 4), true)), [6, 5, 4], "the one that a new question pushed off the page");
  assert.deepEqual(ids(joined(list(6, 5), list(5, 4, 3, 2), true)), [6, 5, 4, 3, 2]);
  assert.deepEqual(ids(joined(list(6, 3), list(6, 5, 3, 2), true)), [6, 3, 2]);
  assert.deepEqual(ids(joined(list(6, 5), list(5, 4), false)), [6, 5], "the server says that these are all");
});

test("a question is about the last minutes, or a time that phones can still remember", () => {
  const now = Math.floor(new Date(2026, 11, 30, 12).getTime() / 1000);
  assert.deepEqual(windowOf({ span: "15", from: "", to: "" }, now, DAY), { tStart: now - 899, tEnd: now });
  const own = (from: string, to: string, back?: number) => windowOf({ span: "custom", from, to }, now, back);
  assert.deepEqual(own("2026-12-30T09:00", "2026-12-30T10:00", DAY), { tStart: now - 3 * 3600, tEnd: now - 2 * 3600 });
  assert.match(own("", "2026-12-30T10:00") as string, /both/);
  assert.match(own("2026-12-30T10:00", "2026-12-30T09:00") as string, /after the end/);
  assert.match(own("2026-12-29T09:00", "2026-12-29T12:00", DAY) as string, /forget their readings after 24 hours/);
  assert.deepEqual(own("2026-12-29T09:00", "2026-12-29T12:01", DAY), { tStart: now - 27 * 3600, tEnd: now - DAY + 60 }, "a phone still has the end of it");
});
