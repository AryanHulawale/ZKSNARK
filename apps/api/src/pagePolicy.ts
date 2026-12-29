// What a page from this server may run and load, sent with it as a Content-Security-Policy.
//
// The pages hold private keys and take tokens. So they run only this server's scripts, send
// nothing anywhere else, and load nothing from elsewhere but map pictures. Making a proof
// needs WebAssembly, in workers that the proving library starts from memory (blob:).

import { createHash } from "node:crypto";

// Where the pictures under the maps come from: an address with {z}, {x} and {y} in it, and
// whose maps they are. OpenStreetMap's own servers are for light use.
export type Tiles = { url: string; credit: string };
export const OPEN_STREET_MAP: Tiles = { url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", credit: "© OpenStreetMap contributors" };

// Sent with everything. A page here uses the phone's location and motion sensor, the camera
// to scan a code, and keeps the screen on; nothing it loads can ask for more, and no other
// site can open it in a frame or hold on to its window.
export const SAFE_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy":
    "geolocation=(self), camera=(self), screen-wake-lock=(self), accelerometer=(self), gyroscope=(self), autoplay=(), bluetooth=(), display-capture=(), encrypted-media=(), hid=(), magnetometer=(), microphone=(), midi=(), payment=(), publickey-credentials-get=(), serial=(), usb=()",
};

export function pagePolicy(page: string, tiles: Tiles | null = OPEN_STREET_MAP): string {
  // The script written in the page itself is allowed by its hash. A browser reads every
  // line end as "\n" before it works that out.
  const scripts = [...page.replace(/\r\n?/g, "\n").matchAll(/<script>([^]*?)<\/script>/g)];
  const hashes = scripts.map(([, script]) => ` 'sha256-${createHash("sha256").update(script).digest("base64")}'`);
  return [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval'${hashes.join("")}`,
    "worker-src 'self' blob:",
    "connect-src 'self'",
    ["img-src 'self' data:", ...(tiles ? [/^https:\/\/[^/]+/.exec(tiles.url)![0].replace("{s}", "*")] : [])].join(" "),
    ...["object-src", "base-uri", "form-action", "frame-ancestors"].map((none) => `${none} 'none'`),
  ].join("; ");
}
