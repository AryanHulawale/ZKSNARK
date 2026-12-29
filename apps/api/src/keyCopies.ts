// The proving keys, beside the copies of the database.
//
// They are random, and made once for a server (scripts/build.ts). An answer can be checked
// only with the keys it was proved with, so whoever moves a server to another computer needs
// them as much as the database. They stay the same from one copy to the next, so they are
// saved only when they have changed. Nothing in them is secret: phones and dashboards get
// them all.

import { cpSync, existsSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { CIRCUITS } from "../../../packages/core/src/circuit.ts";

const vkey = (name: string) => `${name}_vkey.json`;
const FILES = CIRCUITS.flatMap((name) => [`${name}_js/${name}.wasm`, `${name}.zkey`, vkey(name), `${name}.stamp`]);

const complete = (dir: string) => FILES.every((file) => existsSync(path.join(dir, file)));
const same = (a: string, b: string) => CIRCUITS.every((name) => readFileSync(path.join(a, vkey(name))).equals(readFileSync(path.join(b, vkey(name)))));

// All of them or none: under their own name only once they are all there.
function copyKeys(from: string, to: string): void {
  const half = `${to}.part`;
  rmSync(half, { recursive: true, force: true });
  for (const file of FILES) cpSync(path.join(from, file), path.join(half, file));
  renameSync(half, to);
}

const stampOf = (ms: number) => `${new Date(ms).toISOString().slice(0, 19).replace(/:/g, "-")}Z`;
const NAME = /^keys-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)Z$/;
const timeIn = (name: string, as: RegExp) => {
  const m = as.exec(name);
  return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) : undefined;
};

// The oldest first.
function keysIn(folder: string): { dir: string; at: number }[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .flatMap((name) => {
      const at = timeIn(name, NAME);
      return at === undefined || !complete(path.join(folder, name)) ? [] : [{ dir: path.join(folder, name), at }];
    })
    .sort((a, b) => a.at - b.at);
}

// Saves the keys in `from` among the copies, unless the last ones saved are the same. Returns
// where they went.
export function saveKeys(from: string, folder: string, now: number): string | undefined {
  if (!complete(from)) return undefined;
  const last = keysIn(folder).at(-1);
  if (last && same(last.dir, from)) return undefined;
  const to = path.join(folder, `keys-${stampOf(now)}`);
  copyKeys(from, to);
  return to;
}

// The keys that went with a copy of the database when it was made, if they were saved.
export function keysFor(copy: string): string | undefined {
  const all = keysIn(path.dirname(copy));
  const at = timeIn(path.basename(copy), /^queryguard-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)Z\.db$/) ?? Infinity;
  return (all.findLast((keys) => keys.at <= at) ?? all[0])?.dir;
}

// Puts them in the place of the ones that are there, which are kept in a folder beside them.
export function putKeysBack(from: string, to: string): { changed: boolean; setAside?: string } {
  const were = complete(to);
  if (were && same(from, to)) return { changed: false };
  let setAside: string | undefined;
  if (were) {
    setAside = path.join(to, `before ${stampOf(Date.now())}`);
    copyKeys(to, setAside);
  }
  for (const file of FILES) cpSync(path.join(from, file), path.join(to, file));
  return { changed: true, setAside };
}
