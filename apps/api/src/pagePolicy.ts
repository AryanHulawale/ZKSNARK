// What a page from this server may run and load, sent with it as a Content-Security-Policy.
//
// The pages hold private keys and take tokens. So they run only this server's scripts, send
// nothing anywhere else, and load nothing from elsewhere but map pictures. Making a proof
// needs WebAssembly, in workers that the proving library starts from memory (blob:).

import { createHash } from "node:crypto";

export function pagePolicy(page: string): string {
  // The script written in the page itself is allowed by its hash. A browser reads every
  // line end as "\n" before it works that out.
  const scripts = [...page.replace(/\r\n?/g, "\n").matchAll(/<script>([^]*?)<\/script>/g)];
  const hashes = scripts.map(([, script]) => ` 'sha256-${createHash("sha256").update(script).digest("base64")}'`);
  return [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval'${hashes.join("")}`,
    "worker-src 'self' blob:",
    "connect-src 'self'",
    "img-src 'self' data: https://tile.openstreetmap.org",
    ...["object-src", "base-uri", "form-action", "frame-ancestors"].map((none) => `${none} 'none'`),
  ].join("; ");
}
