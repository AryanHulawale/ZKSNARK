// The client as a command (packages/client/src/cli.ts): what somebody types, or a scheduled
// task runs, to get a list of who was there.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { main, momentIn, stretchFrom } from "../packages/client/src/cli.ts";
import { fingerprint } from "../packages/core/src/device.ts";
import { keysFromText } from "../packages/core/src/keyText.ts";
import { shutdown } from "../packages/core/src/zk.ts";
import { PURPOSE, T0 } from "./helpers.ts";
import { date, running } from "./program.ts";

const folder = mkdtempSync(path.join(os.tmpdir(), "queryguard-cli-"));
after(() => rmSync(folder, { recursive: true, force: true }));
after(shutdown);
const inFolder = (name: string) => path.join(folder, name);
const iso = (t: number) => date(t).toISOString();

// Runs the command as this program, and says what it wrote and its exit status.
async function run(w: Pick<Awaited<ReturnType<typeof running>>, "url" | "token" | "key"> | null, args: string[], env: Record<string, string> = {}) {
  let [out, err] = ["", ""];
  const settings = w ? { QG_SERVER: w.url, QG_TOKEN: w.token, QG_KEY: w.key } : {};
  const status = await main(args, { env: { ...settings, ...env }, out: (line) => void (out += `${line}\n`), err: (line) => void (err += `${line}\n`), every: 0.02 });
  return { status, out, err };
}

test("times are typed the way people say them", () => {
  const now = new Date(2026, 11, 29, 14, 30, 20);
  const at = (text: string) => momentIn(text, now)?.toString();
  assert.equal(at("now"), now.toString());
  assert.equal(at("9:05"), new Date(2026, 11, 29, 9, 5).toString(), "today, by this computer's clock");
  assert.equal(at("09:05:30"), new Date(2026, 11, 29, 9, 5, 30).toString());
  assert.equal(at("2026-12-28T17:00"), new Date(2026, 11, 28, 17).toString());
  assert.equal(at("2026-12-28 17:00"), new Date(2026, 11, 28, 17).toString());
  assert.equal(at("2026-12-28T17:00Z"), new Date(Date.UTC(2026, 11, 28, 17)).toString());
  assert.equal(at("2026-12-28"), new Date(2026, 11, 28).toString(), "the day begins here, not in Greenwich");
  for (const wrong of ["", "25:00", "9:61", "9", "yesterday", "28/12/2026", "2026-13-01"]) assert.equal(at(wrong), undefined, wrong);
  assert.deepEqual(["90s", "15m", "15 min", "2h", "1.5h", "300"].map((text) => stretchFrom(text)), [90, 900, 900, 7200, 5400, undefined]);
  for (const wrong of ["", "m", "-5m", "0m", "5d"]) assert.equal(stretchFrom(wrong), undefined, wrong);
});

test("a key is made once, kept in a file, and sent to the admin", async () => {
  const w = await running({ approved: false });
  const file = inFolder("hr.key");
  const settings = { QG_SERVER: w.url, QG_TOKEN: w.token };
  const first = await run(null, ["key", file], settings);
  assert.equal(first.status, 0, first.err);
  const text = readFileSync(file, "utf8");
  const its = await fingerprint((await keysFromText(text)).publicKey);
  assert.ok(first.out.includes(its));
  assert.ok(!first.out.includes(text.trim()), "the key itself isn't shown");
  assert.equal((await w.guard.account()).key, its);
  const again = await run(null, ["key", file], settings);
  assert.deepEqual([again.status, readFileSync(file, "utf8")], [0, text], "never written over");
  await w.approve((await keysFromText(text)).publicKey);
  assert.match((await run(null, ["key"], { ...settings, QG_KEY_FILE: file })).out, /approved/);

  writeFileSync(inFolder("notes.txt"), "not a key");
  const wrong = await run(null, ["key", inFolder("notes.txt")], settings);
  assert.deepEqual([wrong.status, readFileSync(inFolder("notes.txt"), "utf8")], [1, "not a key"]);
  // Without a server it is made all the same.
  const alone = await run(null, ["key", inFolder("alone.key")]);
  assert.equal(alone.status, 0);
  assert.match(alone.out, /QG_SERVER/);
  assert.ok(existsSync(inFolder("alone.key")));
});

test("what the account may do, and the zones and phones there are", async () => {
  const w = await running();
  const phone = await w.phoneAt(30);
  const status = await run(w, ["status"]);
  assert.equal(status.status, 0, status.err);
  assert.match(status.out, /HR system[\s\S]*Site A[\s\S]*for Attendance/);
  assert.ok(status.out.includes(await fingerprint(w.publicKey)));
  assert.ok(status.out.includes(await fingerprint(w.office.authorizer.publicKey)));
  assert.match((await run(w, ["zones"])).out, /site-a +Site A[\s\S]*bandra +Bandra/);
  assert.match((await run(w, ["phones"])).out, new RegExp(`${phone.deviceId}.*10 of 10`));
});

test("asking everybody on a list, and the list of who was there", async () => {
  const w = await running();
  const [asha, bilal, chitra, dev] = await Promise.all([1, 2, 3, 4].map(() => w.guard.invitation()));
  const [first, second, third] = [await w.phoneAt(30, {}, asha.code), await w.phoneAt(30, { accuracy: 80 }, bilal.code), await w.phoneAt(3000, {}, chitra.code)];
  w.at(T0 + 400);
  const people = inFolder("people.csv");
  writeFileSync(people, ["Name,Number,Group,Invitation", `Asha Rao,N-01,Nurses,${asha.code}`, `Bilal Khan,N-02,Nurses,${bilal.code}`, `Chitra Iyer,N-03,Nurses,${chitra.code}`, `Dev Shah,D-01,Drivers,${dev.code}`, ""].join("\r\n"));
  const csv = inFolder("there-{date}.csv"); // one file for each day it runs
  const asking = run(w, ["ask", "--people", people, "--zone", "site-a", "--from", iso(T0 + 60), "--to", iso(T0 + 240), "--csv", csv]);
  for (let answered = 0; answered < 3; ) {
    answered += (await w.answer(first)) + (await w.answer(second)) + (await w.answer(third, "decline"));
    await new Promise((r) => setTimeout(r, 20));
  }
  const { status, out, err } = await asking;
  assert.match(out, /Asha Rao +Present/);
  assert.match(out, /Bilal Khan +Denied +Medium \d+ +The readings behind it were rated Medium/);
  assert.match(out, /Chitra Iyer +No proof/);
  assert.match(out, /Dev Shah +Not asked +.*haven't opened their invitation/);
  assert.match(out, /1 of 4 present/);
  assert.match(err, /Asked 3 phones/);
  assert.equal(status, 1, "somebody couldn't be asked");
  const saved = readdirSync(folder).filter((name) => /^there-20\d\d-\d\d-\d\d\.csv$/.test(name));
  assert.equal(saved.length, 1);
  assert.ok(err.includes(`Saved in ${inFolder(saved[0])}.`), err);
  const [head, ...rows] = readFileSync(inFolder(saved[0]), "utf8").replace("\uFEFF", "").trim().split("\r\n");
  assert.equal(head, "Name,Number,Group,Phone,Result,Detail,Zone,From,To,For,Rating,Question");
  assert.equal(rows.length, 4);
  assert.match(rows[0], new RegExp(`^Asha Rao,N-01,Nurses,'?${first.deviceId},Present,,Site A,.*,${PURPOSE},High 100,`));

  const nurses = run(w, ["ask", "--people", people, "--group", "Nurses", "--zone", "site-a", "--from", iso(T0 + 60), "--to", iso(T0 + 240), "--json"]);
  for (let answered = 0; answered < 3; ) {
    for (const phone of [first, second, third]) answered += await w.answer(phone, "decline");
    await new Promise((r) => setTimeout(r, 20));
  }
  const got = await nurses;
  assert.equal(got.status, 0, "everybody was asked, whatever they answered");
  const list = JSON.parse(got.out) as { name: string; result: string; answer: { state: string } }[];
  assert.deepEqual(list.map((l) => [l.name, l.result, l.answer.state]), [["Asha Rao", "No proof", "no-proof"], ["Bilal Khan", "No proof", "no-proof"], ["Chitra Iyer", "No proof", "no-proof"]]);

  const earlier = await run(w, ["answers", "--from", iso(T0), "--to", iso(T0 + 300), "--people", people]);
  assert.equal(earlier.out.match(/Asha Rao/g)?.length, 2);
});

test("one phone, every phone, and where the phone was asked not to be", async () => {
  const w = await running();
  const phones = [await w.phoneAt(3000), await w.phoneAt(3000)];
  w.at(T0 + 400);
  const about = ["--zone", "site-a", "--from", iso(T0 + 60), "--to", iso(T0 + 240)];
  const answerAll = async (count: number) => {
    for (let answered = 0; answered < count; ) {
      for (const phone of phones) answered += await w.answer(phone);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const one = run(w, ["ask", "--phone", phones[0].deviceId, ...about, "--outside"]);
  await answerAll(1);
  assert.match((await one).out, /1 of 1 was elsewhere/);
  const all = run(w, ["ask", "--everybody", ...about, "--outside"]);
  await answerAll(2);
  assert.match((await all).out, /2 of 2 were elsewhere/);
});

test("a receipt is saved, and checked without a server", async () => {
  const w = await running();
  const phone = await w.phoneAt(30);
  w.at(T0 + 400);
  const { id } = await w.guard.ask({ phone: phone.deviceId, zone: "site-a", from: date(T0 + 60), to: date(T0 + 240) });
  await w.answer(phone);
  const file = inFolder("receipt.json");
  assert.equal((await run(w, ["receipt", id, "--out", file])).status, 0);
  const good = await run(null, ["check", file]);
  assert.equal(good.status, 0, good.out);
  assert.match(good.out, /It holds\.[\s\S]*HR system, Site A/);
  const other = await run(null, ["check", file], { QG_ADMIN: "0000 1111 2222 3333 4444" });
  assert.equal(other.status, 1);
  assert.match(other.out, /another admin/);
  assert.equal((await run(null, ["check", inFolder("nothing.json")])).status, 2);
});

// They are random, so one in 64 begins with a dash, as an option does.
test("an id that begins with a dash is still an id", async () => {
  const w = await running();
  const [question, phone] = ["-kE2x9_aLq7Zt0bV4mNc8w", `--${"aB3-".repeat(10)}x`];
  for (const args of [["receipt", question], ["receipt", question, "--out", inFolder("dash.json")]]) {
    const { status, err } = await run(w, args);
    assert.equal(status, 1, err); // understood, but there's no such question
  }
  const asked = await run(w, ["ask", "--phone", phone, "--zone", "site-a", "--last", "15m"]);
  assert.equal(asked.status, 1, asked.err);
  assert.equal((await run(w, ["receipt", "-k"])).status, 2);
});

test("what it doesn't understand, it says, with status 2", async () => {
  const w = await running();
  const wrong = async (args: string[], says: RegExp, settings: typeof w | null = w) => {
    const { status, out, err } = await run(settings, args);
    assert.equal(status, 2, args.join(" "));
    assert.equal(out, "");
    assert.match(err, says);
  };
  await wrong(["aks"], /no command "aks"/);
  await wrong(["ask"], /--zone/);
  await wrong(["ask", "--zone", "site-a", "--from", "9:00", "--to", "9:05"], /--phone|--people|--everybody/);
  await wrong(["ask", "--zone", "site-a", "--everybody"], /--from/);
  await wrong(["ask", "--zone", "site-a", "--everybody", "--from", "nine", "--to", "9:05"], /--from/);
  await wrong(["ask", "--zone", "site-a", "--everybody", "--last", "soon"], /--last/);
  await wrong(["ask", "--zoen", "site-a"], /zoen/);
  await wrong(["status"], /QG_SERVER/, null);
  await wrong(["receipt"], /question/);
  assert.equal((await run(null, [])).status, 0);
  assert.match((await run(null, ["help"])).out, /QG_SERVER/);
  // What the server doesn't like is another matter.
  const refused = await run(w, ["ask", "--everybody", "--zone", "site-b", "--last", "15m"]);
  assert.equal(refused.status, 1);
  assert.match(refused.err, /no zone "site-b"/);
});
