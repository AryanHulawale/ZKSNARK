// The server as a Vercel Function. scripts/vercel.ts bundles this, and says there which
// requests come here: those for /api. Everything else on the website is a file.

import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { useOneThread } from "../../../packages/core/src/groth16.ts";
import { keepFromEnvironment } from "./keep.ts";
import { Spaces } from "./spaces.ts";

const MOST_BYTES = 1024 * 1024; // the largest an edition of the rules may be; the routes have limits of their own

const spaces = new Spaces({ folder: path.join(tmpdir(), "queryguard"), keep: keepFromEnvironment(process.env) });
const ready = useOneThread();

export default async function handler(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const parts: Buffer[] = [];
  let bytes = 0;
  for await (const part of request) {
    bytes += (part as Buffer).length;
    if (bytes > MOST_BYTES) {
      response.writeHead(413).end();
      return;
    }
    parts.push(part as Buffer);
  }
  await ready;
  const { method = "GET", url = "/", headers } = request;
  const answer = await spaces.answer({ method, url, headers, body: Buffer.concat(parts) });
  const { connection: _, "transfer-encoding": __, ...rest } = answer.headers;
  response.writeHead(answer.status, rest);
  response.end(answer.body);
}
