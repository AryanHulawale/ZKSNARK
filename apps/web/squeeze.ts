// Writes a compressed copy of each text file of the built app next to it, for the server to
// send to browsers that take it: a third of the size, over a phone's connection. A website
// host does this by itself.

import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import type { Plugin } from "vite";

const TEXT = /\.(m?js|css|svg|json|webmanifest)$/;
const SMALL = 1024; // bytes: below this it isn't worth it

export function squeeze(): Plugin {
  let folder = "";
  return {
    name: "squeeze",
    apply: "build",
    configResolved: (config) => void (folder = path.resolve(config.root, config.build.outDir)),
    closeBundle: () => squeezeFolder(folder),
  };
}

export async function squeezeFolder(folder: string): Promise<void> {
  const files = await readdir(folder, { recursive: true });
  await Promise.all(
    files.filter((name) => TEXT.test(name)).map(async (name) => {
      const file = path.join(folder, name);
      if ((await stat(file)).size < SMALL) return;
      const text = await readFile(file);
      await writeFile(`${file}.br`, await promisify(brotliCompress)(text, { params: { [constants.BROTLI_PARAM_SIZE_HINT]: text.length } }));
      await writeFile(`${file}.gz`, await promisify(gzip)(text, { level: 9 }));
    }),
  );
}
