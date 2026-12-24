// Whether a request was made by a page opened on the server's own computer.
//
// The address it came from isn't enough. A web page elsewhere can point a name of its own at
// 127.0.0.1 (DNS rebinding), or have the visitor's browser send a request here, so the name
// the browser used and the page's origin must be this computer's too. And a server in front
// of this one (the pages' own, in development) says whom it speaks for: every hop must be here.

import type { FastifyRequest } from "fastify";

const ADDRESS = /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/;
const NAME = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export function fromThisComputer(request: FastifyRequest): boolean {
  const { host = "", origin, "x-forwarded-for": forwarded = "" } = request.headers;
  const hops = String(forwarded).split(",").map((hop) => hop.trim()).filter(Boolean);
  return [request.ip, ...hops].every((hop) => ADDRESS.test(hop)) && NAME.test(host) && (origin === undefined || NAME.test(origin.replace(/^https?:\/\//, "")));
}
