// The client as a command, for whoever would rather not write a program: a scheduled task can
// ask everybody on a list, and save who was there.
//
// What it prints is for people, on the output; what it says about its own work goes to the
// error output. --json is for programs.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs, type ParseArgsConfig } from "node:util";
import { onRecordText, ORDER_UNSHOWN } from "../../../apps/web/src/shared/auditText.ts";
import { gateText, provedText } from "../../../apps/web/src/shared/answerText.ts";
import { day, dayClock, findingsText, hookResultText, hourMinute, isoDay, LEVEL, plural, sentence, sizeText, whenText } from "../../../apps/web/src/shared/format.ts";
import { csvText } from "../../core/src/csv.ts";
import { circuitFingerprint, fingerprint } from "../../core/src/device.ts";
import { keysFromText, newKeyText } from "../../core/src/keyText.ts";
import { attach, byName, listFromFile, type Person } from "../../core/src/people.ts";
import { checkReceipt, readReceipt, type Receipt } from "../../core/src/receipt.ts";
import { adminFrom, isAdmin, type Answer, type State } from "./answer.ts";
import { QueryGuard, type Question, type Webhook } from "./client.ts";
import { keyOf } from "./keys.ts";
import { QueryGuardError } from "./problems.ts";
import { verifierOf } from "./proofs.ts";

const HELP = `QueryGuard, from the command line.

  key [file]        make a key for this program, and send its public half to the admin
  status            the account, and what the admin lets it ask
  zones             the zones in the rules
  phones            the phones that let this account ask
  ask               ask phones whether they were in a zone, and wait for the answers
  answers           earlier answers
  headcount         how many phones were in a zone, and not which
  receipt <id>      save one answer with everything it takes to check it
  check <receipt>   check such a file, without a server
  webhook           where the server tells you about answers: also "webhook set <address>",
                    "webhook test" and "webhook remove"

Asking:
  --zone <id>       a zone's id, from "zones"
  --from, --to      a time today such as 09:00, or 2026-12-29T09:00
  --last <time>     or the time until now: 15m, 2h
  --phone <id>      whom to ask: one phone (give it again for more),
  --people <file>   the people in a list from the dashboard (Export, under People),
  --group <name>    only those of them in this group,
  --everybody       or every phone that lets this account ask
  --purpose <text>  what for, if the admin approved more than one purpose
  --parts <number>  ask about each of so many equal parts of the time
  --within <time>   how long phones have to answer: 10m
  --outside         ask whether they were outside the zone all that time

The result:
  --csv <file>      also save it as a table: {date} in the name becomes the day
  --json            print it for a program

Settings, from the environment (or node --env-file=<file>):
  QG_SERVER         the server's address, such as https://location.example.com
  QG_TOKEN          the account's token
  QG_KEY_FILE       the file with this program's key (or QG_KEY, the key itself)
  QG_ADMIN          the fingerprint of the admin's key. Without it, whose rules count is
                    the server's word

It ends with status 0 if all went well, 1 if something didn't, and 2 if it didn't
understand what you typed.`;

export type Surroundings = { env?: Record<string, string | undefined>; out?: (text: string) => void; err?: (text: string) => void; every?: number };
type Context = Required<Surroundings> & { file?: string };

// Something is wrong with what was typed, rather than with what came of it.
class Usage extends Error {
  readonly help: boolean; // whether the list of commands would help

  constructor(message: string, help = true) {
    super(message);
    this.help = help;
  }
}

export async function main(args: string[], { env = process.env, out = console.log, err = console.error, every = 2 }: Surroundings = {}): Promise<number> {
  const [command = "help", ...rest] = args;
  try {
    if (["help", "--help", "-h"].includes(command)) {
      out(HELP);
      return 0;
    }
    const run = COMMANDS[command];
    if (!run) throw new Usage(`There is no command "${command}".`);
    return await run(rest, { env, out, err, every });
  } catch (error) {
    if (!(error instanceof Usage || error instanceof QueryGuardError)) throw error;
    err(error.message);
    if (error instanceof QueryGuardError) return 1;
    if (error.help) err('"help" shows what there is.');
    return 2;
  }
}

// ---------------- what was typed ----------------

const OPTIONS = {
  zone: { type: "string" },
  from: { type: "string" },
  to: { type: "string" },
  last: { type: "string" },
  phone: { type: "string", multiple: true },
  people: { type: "string" },
  group: { type: "string" },
  everybody: { type: "boolean" },
  purpose: { type: "string" },
  parts: { type: "string" },
  within: { type: "string" },
  outside: { type: "boolean" },
  csv: { type: "string" },
  json: { type: "boolean" },
  out: { type: "string" },
} satisfies ParseArgsConfig["options"];
type Option = keyof typeof OPTIONS;

// Ids are random, so some begin with a dash and would be taken for options.
const ID_LIKE_AN_OPTION = /^-(?:[\w-]{21}|[\w-]{42})$/;

function withIds(args: string[]): string[] {
  const [before, ids]: [string[], string[]] = [[], []];
  for (const arg of args) {
    const last = before.at(-1)?.replace(/^--/, "") as Option | undefined;
    if (!ID_LIKE_AN_OPTION.test(arg)) before.push(arg);
    else if (last && before.at(-1)!.startsWith("--") && OPTIONS[last]?.type === "string") before.push(`${before.pop()}=${arg}`);
    else ids.push(arg);
  }
  return ids.length > 0 && !before.includes("--") ? [...before, "--", ...ids] : [...before, ...ids];
}

function read(args: string[], allowed: Option[], names: string[] = []) {
  try {
    const { values, positionals } = parseArgs({ args: withIds(args), options: Object.fromEntries(allowed.map((name) => [name, OPTIONS[name]])) as typeof OPTIONS, allowPositionals: true });
    if (positionals.length > names.length) throw new Usage(`There is one word too many: "${positionals[names.length]}".`);
    return { ...values, words: positionals };
  } catch (error) {
    if (error instanceof Usage) throw error;
    throw new Usage((error as Error).message.split(". ")[0] + ".");
  }
}

// A time as people type it: today's if there's no day, and by this computer's clock if it
// doesn't say which.
export function momentIn(text: string, now = new Date()): Date | undefined {
  if (text === "now") return now;
  const [, h, m, s = "0"] = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text) ?? [];
  if (h !== undefined) return Number(h) < 24 && Number(m) < 60 && Number(s) < 60 ? new Date(now.getFullYear(), now.getMonth(), now.getDate(), Number(h), Number(m), Number(s)) : undefined;
  if (!/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}.*)?$/.test(text)) return undefined;
  const time = new Date(text.length === 10 ? `${text}T00:00` : text.replace(" ", "T"));
  return Number.isNaN(time.getTime()) ? undefined : time;
}

// "15m", in seconds.
export function stretchFrom(text: string): number | undefined {
  const [, number, unit] = /^(\d+(?:\.\d+)?) ?(s|m|min|h)$/.exec(text) ?? [];
  const seconds = Number(number) * { s: 1, m: 60, min: 60, h: 3600 }[unit as "s" | "m" | "min" | "h"];
  return seconds > 0 ? Math.round(seconds) : undefined;
}

function timeIn(name: string, text: string | undefined, now?: Date): Date {
  if (text === undefined) throw new Usage(`Say which time: --from and --to, or --last.`);
  const time = momentIn(text, now);
  if (!time) throw new Usage(`--${name} needs a time such as 09:00 or 2026-12-29T09:00, not "${text}".`);
  return time;
}

function stretchIn(name: string, text: string): number {
  const seconds = stretchFrom(text);
  if (!seconds) throw new Usage(`--${name} needs a length of time such as 90s, 15m or 2h, not "${text}".`);
  return seconds;
}

function windowIn({ from, to, last }: { from?: string; to?: string; last?: string }): { from: Date; to: Date } {
  const now = new Date();
  if (last === undefined) return { from: timeIn("from", from, now), to: timeIn("to", to, now) };
  if (from !== undefined || to !== undefined) throw new Usage("Give either --last, or --from and --to.");
  return { from: new Date(now.getTime() - stretchIn("last", last) * 1000), to: now };
}

function guardFrom({ env, every }: Context, { asks = false } = {}): QueryGuard {
  const { QG_SERVER: server, QG_TOKEN: token, QG_KEY_FILE: file, QG_ADMIN: admin } = env;
  if (!server || !token) throw new Usage("Set QG_SERVER to the server's address, and QG_TOKEN to the account's token.");
  const key = env.QG_KEY || (file && textOf(file)) || undefined;
  if (asks && !key) throw new Usage('Asking takes a key: make one with "key", and set QG_KEY_FILE to its file.');
  return new QueryGuard({ server, token, key: key?.trim(), admin: admin || undefined, every });
}

function textOf(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    throw new Usage(`Can't read ${file}: ${(error as Error).message}`, false);
  }
}

// ---------------- the commands ----------------

const COMMANDS: Record<string, (args: string[], io: Context) => Promise<number>> = { key, status, zones, phones, ask, answers, headcount, receipt, check, webhook };

async function key(args: string[], io: Context): Promise<number> {
  const { env, out, every } = io;
  const file = read(args, [], ["file"]).words[0] ?? env.QG_KEY_FILE ?? "queryguard.key";
  if (existsSync(file)) {
    await keysFromText(textOf(file)).catch(() => {
      throw new QueryGuardError("not-a-key", `There is something else in ${file} already, and it is left as it is. Give another name for the key's file.`);
    });
    out(`Using the key in ${file}.`);
  } else {
    writeFileSync(file, `${await newKeyText()}\n`, { flag: "wx", mode: 0o600 });
    out(`Made a key, and saved it in ${file}. Keep it as secret as a password.`);
  }
  const text = textOf(file).trim();
  const { publicKey } = await keysFromText(text);
  out(`Its fingerprint: ${await fingerprint(publicKey)}`);
  const { QG_SERVER: server, QG_TOKEN: token } = env;
  if (!server || !token) {
    out("Set QG_SERVER and QG_TOKEN, and run this again to send its public half to the admin.");
    return 0;
  }
  const guard = new QueryGuard({ server, token, key: text, every });
  const before = await guard.account();
  if (before.key !== (await fingerprint(publicKey))) await guard.submitKey();
  const { approvedUntil, name } = await guard.account();
  out(approvedUntil ? `The admin has approved it until ${day(approvedUntil.getTime() / 1000)}.` : `The server has its public half now. The admin approves it under Verifiers, at "${name}", once you have told them the fingerprint.`);
  return 0;
}

async function status(args: string[], io: Context): Promise<number> {
  read(args, []);
  const guard = guardFrom(io);
  const [account, rules] = await Promise.all([guard.account(), guard.rules().catch(problemOf("no-rules"))]);
  const { key: its, approvedUntil, purposes } = account;
  show(io, [
    ["Server", `${io.env.QG_SERVER}${rules?.organisation ? `, run by ${rules.organisation}` : ""}`],
    ["Account", `${account.name}, ${account.organisation} (${account.id})`],
    ["Its key", its ?? 'none yet. "key" makes one'],
    ["Approved", approvedUntil ? `until ${day(approvedUntil.getTime() / 1000)}, for ${purposes.join(" and ")}` : "not yet"],
    ["Rules", rules ? `edition ${rules.edition}, with ${plural(rules.zones.length, "zone")}, signed by ${rules.admin}` : "none yet"],
  ]);
  if (rules && !io.env.QG_ADMIN) io.out("Compare the last fingerprint with what the admin console shows, and set QG_ADMIN to it: then this program takes no other rules.");
  return 0;
}

async function zones(args: string[], io: Context): Promise<number> {
  const { json } = read(args, ["json"]);
  const { zones } = await guardFrom(io).rules();
  if (json) io.out(JSON.stringify(zones, null, 2));
  else table(io, [["Id", "Zone", "Size", ""], ...zones.map((z) => [z.id, z.name, sizeText(z), z.needsCode ? "needs a code from its screen" : ""])]);
  return 0;
}

async function phones(args: string[], io: Context): Promise<number> {
  const { json, people: file } = read(args, ["json", "people"]);
  const guard = guardFrom(io);
  const [list, { questionsPerDay }] = await Promise.all([guard.phones(), guard.rules()]);
  const nameOf = namesIn(await peopleFrom(file, list));
  if (json) io.out(JSON.stringify(list, null, 2));
  else if (list.length === 0) io.out("No phone lets this account ask yet.");
  else table(io, [["Phone", ...(file ? ["Name"] : []), "Lets you ask since", "Questions left today"], ...list.map((p) => [p.id, ...(file ? [nameOf(p.id)] : []), dayClock(p.since.getTime() / 1000), `${p.left} of ${questionsPerDay}`])]);
  return 0;
}

// ---------------- asking ----------------

// The same words as the dashboard's lists have (verifier/sheet.ts).
const RESULT: Record<State, string> = { proved: "Present", wider: "In a wider zone only", "no-proof": "No proof", denied: "Denied", refused: "Refused", waiting: "Waiting", invalid: "Not valid" };

type Line = { person?: Person; phone?: string; answer?: Answer; problem?: string };

async function ask(args: string[], io: Context): Promise<number> {
  const o = read(args, ["zone", "from", "to", "last", "phone", "people", "group", "everybody", "purpose", "parts", "within", "outside", "csv", "json"]);
  if (!o.zone) throw new Usage("Say which zone: --zone, with an id from \"zones\".");
  if ([o.phone, o.people, o.everybody].filter(Boolean).length !== 1) throw new Usage("Say whom to ask: --phone, --people or --everybody.");
  const parts = o.parts === undefined ? 1 : Number(o.parts);
  if (!Number.isInteger(parts) || parts < 1) throw new Usage("--parts needs a whole number.");
  const about: Omit<Question, "phone"> = { ...windowIn(o), zone: o.zone, parts, purpose: o.purpose, side: o.outside ? "outside" : "inside", within: o.within === undefined ? undefined : stretchIn("within", o.within) };

  const guard = guardFrom(io, { asks: true });
  const rules = await guard.rules();
  const zone = rules.zones.find((z) => z.id === o.zone);
  if (!zone) throw new QueryGuardError("unknown-zone", `There is no zone "${o.zone}" in the rules. "zones" lists them.`);
  const lines = await linesFor(guard, o);
  if (lines.length === 0) throw new QueryGuardError("nobody", o.group ? `Nobody in the list is in the group "${o.group}".` : "No phone lets this account ask yet.");

  const asked = lines.filter((line) => line.phone);
  let first: QueryGuardError | undefined;
  await Promise.all(
    asked.map(async (line) => {
      try {
        line.answer = await guard.ask({ ...about, phone: line.phone! });
      } catch (error) {
        if (!(error instanceof QueryGuardError)) throw error;
        first ??= error;
        line.problem = error.message;
      }
    }),
  );
  const sent = asked.filter((line) => line.answer);
  if (sent.length === 0 && first) throw first;
  const until = Math.max(...sent.map((line) => line.answer!.until.getTime() / 1000));
  if (sent.length > 0) io.err(`Asked ${plural(sent.length, "phone")} whether ${sent.length === 1 ? "it was" : "they were"} ${about.side} ${zone.name}, ${whenText({ tStart: seconds(about.from as Date), tEnd: seconds(about.to as Date) })}. ${sent.length === 1 ? "It has" : "They have"} until ${hourMinute(until)} to answer.`);
  await Promise.all(sent.map(async (line) => void (line.answer = await guard.wait(line.answer!.id))));

  report(io, lines, o);
  if (!o.json) {
    const there = lines.filter((line) => line.answer?.state === "proved").length;
    io.out(about.side === "inside" ? `${there} of ${lines.length} present.` : `${there} of ${lines.length} ${lines.length === 1 ? "was" : "were"} elsewhere.`);
  }
  return lines.every((line) => line.answer && line.answer.state !== "invalid") ? 0 : 1;
}

async function linesFor(guard: QueryGuard, o: { phone?: string[]; people?: string; group?: string }): Promise<Line[]> {
  if (o.phone) return o.phone.map((phone) => ({ phone }));
  const list = await guard.phones();
  if (!o.people) return list.map(({ id }) => ({ phone: id }));
  const allowed = new Set(list.map((p) => p.id));
  const people = (await peopleFrom(o.people, list)).filter((p) => o.group === undefined || p.group.toLowerCase() === o.group.trim().toLowerCase());
  return people.sort(byName).map((person): Line => {
    const { deviceId, code } = person;
    if (deviceId && allowed.has(deviceId)) return { person, phone: deviceId };
    const problem = deviceId ? "Their phone doesn't let this account ask any more." : code ? "They haven't opened their invitation yet." : "The list has no phone or invitation for them.";
    return { person, problem };
  });
}

// The people in a file, with the phones of those who have taken up their invitation by now.
async function peopleFrom(file: string | undefined, phones: { id: string; since: Date; invitation: string | null }[]): Promise<Person[]> {
  if (!file) return [];
  try {
    const { people } = listFromFile(textOf(file), []);
    return (await attach(people, phones.map((p) => ({ deviceId: p.id, since: seconds(p.since), invite: p.invitation })))).people;
  } catch (error) {
    if (error instanceof Usage) throw error;
    throw new Usage(`${file} isn't a list of people. ${(error as Error).message}`, false);
  }
}

const namesIn = (people: Person[]) => {
  const names = new Map(people.map((p) => [p.deviceId, p.name]));
  return (phone: string) => names.get(phone) ?? "";
};

async function answers(args: string[], io: Context): Promise<number> {
  const o = read(args, ["from", "to", "last", "people", "csv", "json"]);
  const about = o.from === undefined && o.to === undefined && o.last === undefined ? {} : windowIn(o);
  const guard = guardFrom(io);
  const people = await peopleFrom(o.people, o.people ? await guard.phones() : []);
  const owner = new Map(people.map((p) => [p.deviceId, p]));
  const lines: Line[] = [];
  for await (const answer of guard.answers(about)) lines.push({ phone: answer.phone, person: owner.get(answer.phone), answer });
  if (lines.length === 0 && !o.json) io.out("There are no answers.");
  else report(io, lines, o, { times: true });
  return lines.every((line) => line.answer!.state !== "invalid") ? 0 : 1;
}

async function headcount(args: string[], io: Context): Promise<number> {
  const o = read(args, ["zone", "from", "to", "last", "purpose", "within", "json"]);
  if (!o.zone) throw new Usage("Say which zone: --zone, with an id from \"zones\".");
  const about = windowIn(o);
  const guard = guardFrom(io, { asks: true });
  const open = await guard.askHeadcount({ ...about, zone: o.zone, purpose: o.purpose, ...(o.within !== undefined && { within: stretchIn("within", o.within) }) });
  io.err(`Counting in ${open.zone?.name ?? o.zone}. The number is there after ${hourMinute(seconds(open.until))}.`);
  const h = await guard.waitHeadcount(open.id);
  if (o.json) io.out(JSON.stringify(h, null, 2));
  else io.out(h.state === "closed" && h.count !== null ? `At least ${h.count} of ${plural(h.phones, "phone")} ${h.count === 1 ? "was" : "were"} there.` : h.reason!);
  return h.state === "invalid" ? 1 : 0;
}

// ---------------- the result ----------------

const seconds = (time: Date) => Math.floor(time.getTime() / 1000);
const two = (n: number) => String(n).padStart(2, "0");
const stamp = (d: Date) => `${isoDay(d)} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;

const ratingOf = (a?: Answer) => (a?.rating ? `${LEVEL[a.rating.level]} ${a.rating.score}` : "");

function report(io: Context, lines: Line[], { csv, json }: { csv?: string; json?: boolean }, { times = false } = {}): void {
  const cells = lines.map(({ person, phone = "", answer: a, problem }) => {
    const result = !a ? "Not asked" : a.state === "proved" && a.side === "outside" ? "Elsewhere" : RESULT[a.state];
    return { name: person?.name ?? "", number: person?.number ?? "", group: person?.group ?? "", phone, result, detail: a ? (a.reason ?? "") : (problem ?? ""), answer: a };
  });
  if (csv) {
    const file = csv.replaceAll("{date}", isoDay(new Date()));
    const rows = cells.map(({ answer: a, ...c }) => [c.name, c.number, c.group, c.phone, c.result, c.detail, a?.zone?.name ?? "", a ? stamp(a.from) : "", a ? stamp(a.to) : "", a?.purpose ?? "", ratingOf(a), a?.id ?? ""]);
    writeFileSync(file, `\uFEFF${csvText([["Name", "Number", "Group", "Phone", "Result", "Detail", "Zone", "From", "To", "For", "Rating", "Question"], ...rows])}`);
    io.err(`Saved in ${file}.`);
  }
  if (json) return io.out(JSON.stringify(cells, null, 2));
  const named = cells.some((c) => c.name);
  table(io, [
    [...(times ? ["When", "Zone"] : []), named ? "Name" : "Phone", "Result", "", ""],
    ...cells.map(({ answer: a, ...c }) => [...(times ? [whenText({ tStart: seconds(a!.from), tEnd: seconds(a!.to) }), a!.zone?.name ?? ""] : []), c.name || c.phone, c.result, ratingOf(a), c.detail]),
  ]);
}

function table({ out }: Context, rows: string[][]): void {
  const wide = rows[0].map((_, i) => Math.max(...rows.map((row) => row[i].length)));
  for (const row of rows) out(row.map((cell, i) => cell.padEnd(wide[i])).filter((_, i) => wide[i] > 0).join("  ").trimEnd());
}

const show = (io: Context, rows: [string, string][]) => rows.forEach(([name, value]) => io.out(`${name.padEnd(12)}${value}`));

const problemOf = (reason: string) => (error: unknown): undefined => {
  if (!(error instanceof QueryGuardError) || error.reason !== reason) throw error;
};

// ---------------- receipts ----------------

async function receipt(args: string[], io: Context): Promise<number> {
  const { words, out } = read(args, ["out"], ["question"]);
  if (!words[0]) throw new Usage("Say which question: receipt <id>. A list saved with --csv has the ids.");
  const file = out ?? `receipt-${words[0]}.json`;
  writeFileSync(file, `${JSON.stringify(await guardFrom(io).receipt(words[0]), null, 2)}\n`);
  io.out(`Saved in ${file}. Anybody can check it: with "check", or on the server's Check a receipt page.`);
  return 0;
}

async function check(args: string[], io: Context): Promise<number> {
  const { words } = read(args, [], ["receipt"]);
  if (!words[0]) throw new Usage("Say which file: check <receipt>.");
  const found = readReceipt(textOf(words[0]));
  if (!found) throw new Usage("That file isn't a QueryGuard receipt.", false);
  const verdict = await checkReceipt(found, verifierOf("geofence"));
  const problem = !verdict.valid ? verdict.reason : (await isAdmin(adminFrom(io.env.QG_ADMIN || undefined), verdict.authorizer)) ? null : "The rules in it were signed by another admin than the one in QG_ADMIN.";
  if (!verdict.valid || problem) {
    io.out(`It doesn't hold. ${problem}`);
    return 1;
  }
  await describe(found, verdict, io);
  return 0;
}

async function describe({ result, edition, log }: Receipt, { verifier, authorizer, head }: Extract<Awaited<ReturnType<typeof checkReceipt>>, { valid: true }>, io: Context): Promise<void> {
  const a = result.assurance!;
  const row = (name: string, value: string) => io.out(`  ${name.padEnd(14)}${value}`);
  io.out(result.state === "proved" ? "It holds." : "It holds, and the answer was Denied: the proof is right, but the evidence behind it wasn't good enough.");
  row("Asked by", `${verifier.name}, ${verifier.organisation} (${verifier.verifierId}), for ${result.purpose}`);
  row("Asked on", day(result.issuedAt));
  row("Phone", result.deviceId);
  row("Proved", provedText(result, edition.registry.zones));
  row("Assurance", `${LEVEL[a.level]}, ${a.score} of 100${a.findings.length ? `. Found ${findingsText(a.findings)}` : ""}`);
  const gate = gateText(a, result.issuedAt);
  if (gate) row("", gate);
  if (a.site) row("Site code", sentence(a.site === "seen" ? "scanned on the site's screen" : "none came, and this zone needs one"));
  row("Order", head ? onRecordText(log!) : ORDER_UNSHOWN);
  io.out("Compare these with what the admin tells you:");
  row("Rules", `edition ${edition.registry.version}, signed by ${await fingerprint(authorizer)}`);
  if (head) row("Server's log", `signed by ${await fingerprint(edition.registry.logKey!)}, up to entry ${head.size} on ${day(head.time)}`);
  row("Circuit key", await circuitFingerprint(keyOf("geofence")));
}

// ---------------- webhooks ----------------

async function webhook(args: string[], io: Context): Promise<number> {
  const [what, address] = read(args, [], ["what", "address"]).words;
  const guard = guardFrom(io);
  if (what === "set") {
    if (!address) throw new Usage("Say which address: webhook set https://…");
    const { secret } = await guard.setWebhook(address);
    io.out(`The server tells ${address} from now on.`);
    io.out(`The secret its messages are signed with, which is only shown now: ${secret}`);
    return 0;
  }
  if (what === "remove") {
    await guard.removeWebhook();
    io.out("The server tells nobody any more.");
    return 0;
  }
  if (what === "test") {
    const result = await guard.testWebhook();
    io.out(`Sent a message to try it out. ${hookResultText(result)}`);
    return /^2/.test(result) ? 0 : 1;
  }
  if (what !== undefined) throw new Usage(`"webhook ${what}" isn't one of its commands: set, test and remove are.`);
  const now = await guard.webhook();
  if (!now) io.out('There is none. "webhook set <address>" makes one.');
  else show(io, hookRows(now));
  return 0;
}

function hookRows({ url, lastAt, lastResult, failingSince, stoppedAt, waiting }: Webhook): [string, string][] {
  const at = (time: Date) => dayClock(seconds(time));
  return [
    ["Address", url],
    ["Last message", lastAt ? `${at(lastAt)}. ${hookResultText(lastResult ?? "")}` : "none yet"],
    ["Waiting", plural(waiting, "message")],
    ...(stoppedAt ? [["Stopped", `${at(stoppedAt)}, after days without success. "webhook test" starts it again if that works`] as [string, string]] : failingSince ? [["Failing", `since ${at(failingSince)}`] as [string, string]] : []),
  ];
}
