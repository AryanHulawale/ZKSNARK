// The programs, commands and messages that the Developers screen shows. test/samples.test.ts
// runs every one of them.

import type { HookEvent } from "#core/hooks.ts";

export const CLIENT = "queryguard-client.mjs";

// Asks every phone about the last half hour, and waits for the answers.
export const askSample = (server: string, zone = "site-a") => `import { readFileSync } from "node:fs";
import { QueryGuard } from "./${CLIENT}";

const guard = new QueryGuard({
  server: "${server}",
  token: process.env.QG_TOKEN,
  key: readFileSync("queryguard.key", "utf8"),
});

// Who was there in the last half hour?
const to = new Date();
const from = new Date(to.getTime() - 30 * 60 * 1000);

const phones = await guard.phones();
const asked = await Promise.all(
  phones.map((phone) => guard.ask({ phone: phone.id, zone: "${zone}", from, to })),
);

for (const { id } of asked) {
  const answer = await guard.wait(id);
  console.log(answer.phone, answer.state, answer.rating?.level ?? "");
}
`;

export const readSample = (server: string) => `import { QueryGuard } from "./${CLIENT}";

const guard = new QueryGuard({
  server: "${server}",
  token: process.env.QG_TOKEN,
});

// Every answer the server still has, newest first. Each one is
// checked here before you get it.
for await (const answer of guard.answers()) {
  console.log(answer.from, answer.zone?.name, answer.phone, answer.state);
}
`;

export const readPython = (server: string) => `import json
import os
import urllib.request

request = urllib.request.Request(
    "${server}/api/queries",
    headers={"Authorization": "Bearer " + os.environ["QG_TOKEN"]},
)
with urllib.request.urlopen(request) as response:
    questions = json.load(response)["queries"]

for question in questions:
    print(question["deviceId"], question["state"])
`;

export const hookSample = (server: string) => `import { createServer } from "node:http";
import { QueryGuard, readHook } from "./${CLIENT}";

const guard = new QueryGuard({
  server: "${server}",
  token: process.env.QG_TOKEN,
});

createServer(async (request, response) => {
  let body = "";
  for await (const part of request) body += part;

  const message = await readHook({
    secret: process.env.QG_HOOK_SECRET,
    headers: request.headers,
    body,
  });
  response.writeHead(message.ok ? 204 : 401).end();

  if (message.ok && message.event.type === "question.ended") {
    const answer = await guard.answer(message.event.data.queryId);
    console.log(answer.phone, answer.state);
  }
}).listen(8080);
`;

export const hookPython = () => `import base64
import hashlib
import hmac
import time


def is_genuine(secret, headers, body):
    """body is the request's body as it came, in bytes."""
    if abs(time.time() - int(headers["webhook-timestamp"])) > 300:
        return False
    start = headers["webhook-id"] + "." + headers["webhook-timestamp"] + "."
    key = base64.b64decode(secret.removeprefix("whsec_"))
    made = hmac.new(key, start.encode() + body, hashlib.sha256).digest()
    expected = "v1," + base64.b64encode(made).decode()
    return any(
        hmac.compare_digest(expected, signature)
        for signature in headers["webhook-signature"].split()
    )
`;

// What the server sends.
export const messages: { [K in HookEvent["type"]]: HookEvent & { type: K } } = {
  "question.ended": { type: "question.ended", timestamp: "2026-12-29T09:15:00Z", data: { queryId: "55Raq2zHAZC4crIp4CWr9g", state: "proved" } },
  "headcount.closed": { type: "headcount.closed", timestamp: "2026-12-29T09:20:00Z", data: { headcountId: "Jb0mD5dV7hXxjZp3m9Kq2sYw8LrTnCe4aUoBvGfHiQk", count: 12 } },
  test: { type: "test", timestamp: "2026-12-29T09:25:00Z", data: {} },
};

const RUN = `node --env-file=queryguard.env ${CLIENT}`;

// Everything the client does as a command.
export const COMMANDS: readonly (readonly [name: string, what: string])[] = [
  ["key", "Makes the program's key, and sends its public half to the admin."],
  ["status", "Shows the account, and what the admin lets it ask."],
  ["zones", "Lists the zones, with the ids that the other commands take."],
  ["phones", "Lists the phones that let this account ask."],
  ["ask", "Asks one phone, a list of people or everybody, and waits for the answers."],
  ["answers", "Lists earlier answers."],
  ["headcount", "Finds out how many phones were in a zone, and not which."],
  ["receipt", "Saves one answer with everything it takes to check it."],
  ["check", "Checks such a file, without a server."],
  ["webhook", "Sets, tries out or removes the address that is told about answers."],
];

// `admin` is the fingerprint of the key that signs the rules.
export function commandSamples(server: string, { zone = "site-a", admin }: { zone?: string; admin?: string } = {}) {
  const everyMorning = `${RUN} ask --zone ${zone} --from 09:00 --to 09:30 --everybody --csv {date}.csv`;
  return {
    settings: `QG_SERVER=${server}
QG_TOKEN=qgv_…
QG_KEY_FILE=queryguard.key
${admin ? `QG_ADMIN=${admin}\n` : ""}`,
    run: "node --env-file=queryguard.env ask.mjs",
    steps: [`${RUN} key`, `${RUN} status`, `${RUN} ask --zone ${zone} --last 30m --everybody`],
    windows: `schtasks /Create /TN "QueryGuard attendance" /SC WEEKLY /D MON,TUE,WED,THU,FRI /ST 09:35 /TR "cmd /c cd /d C:\\queryguard && ${everyMorning}"`,
    cron: `35 9 * * 1-5  cd /opt/queryguard && ${everyMorning}`,
  };
}
