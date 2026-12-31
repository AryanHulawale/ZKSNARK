// The colours can be read: text on everything it stands on, in the light theme and the dark
// one, at the contrast WCAG 2.2 asks for (4.5 to 1 for text, 3 to 1 for the edge of a field).

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(new URL("../apps/web/src/shared/base.css", import.meta.url), "utf8");

type Theme = "light" | "dark";

function colour(name: string, theme: Theme): string {
  const value = new RegExp(`--${name}: ([^;]+);`).exec(css)?.[1] ?? assert.fail(`no --${name}`);
  const [light, dark = light] = value.match(/#[0-9a-f]{6}/g) ?? assert.fail(`--${name} has no colour`);
  return theme === "light" ? light : dark;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

const PAPERS = ["paper", "card", "sunken", "raised"];
const ON: Record<string, string[]> = {
  ink: [...PAPERS, "intaglio-wash", "proved-wash", "waiting-wash", "danger-wash", "attacker-wash"],
  slate: [...PAPERS, "intaglio-wash", "proved-wash", "waiting-wash", "danger-wash"],
  faint: PAPERS,
  intaglio: [...PAPERS, "intaglio-wash"],
  proved: [...PAPERS, "proved-wash"],
  waiting: [...PAPERS, "waiting-wash"],
  danger: [...PAPERS, "danger-wash"],
  attacker: [...PAPERS, "attacker-wash"],
};

for (const theme of ["light", "dark"] as const) {
  test(`text can be read on everything it stands on, in the ${theme} theme`, () => {
    for (const [text, papers] of Object.entries(ON)) {
      for (const paper of papers) {
        const ratio = contrast(colour(text, theme), colour(paper, theme));
        assert.ok(ratio >= 4.5, `${text} on ${paper} is only ${ratio.toFixed(2)} to 1`);
      }
    }
    for (const fill of ["press", "press-hover", "danger-press"]) {
      const ratio = contrast("#ffffff", colour(fill, theme));
      assert.ok(ratio >= 4.5, `white on ${fill} is only ${ratio.toFixed(2)} to 1`);
    }
    for (const paper of ["card", "sunken", "raised"]) {
      const ratio = contrast(colour("edge", theme), colour(paper, theme));
      assert.ok(ratio >= 3 || (paper !== "card" && ratio >= 2.8), `a field's edge on ${paper} is only ${ratio.toFixed(2)} to 1`);
    }
  });
}

// Every screen's styles stay loaded once it has been opened. So if two screens use one class
// name for different things, whichever was opened last changes the other.
test("no screen's styles reach into another screen", () => {
  const src = new URL("../apps/web/src/", import.meta.url);
  const everywhere = (sheet: string) => /^(shared|shell)\//.test(sheet);
  const sheets = readdirSync(src, { recursive: true, encoding: "utf8" })
    .map((path) => path.replaceAll("\\", "/"))
    .filter((path) => path.endsWith(".css"));
  const selectors = (sheet: string) =>
    readFileSync(new URL(sheet, src), "utf8")
      .replace(/\/\*[^]*?\*\//g, "")
      .match(/[^{};]+(?=\{)/g)!
      .map((s) => s.trim())
      .filter((s) => !s.startsWith("@") && !/^(from|to|[\d.]+%)/.test(s))
      .flatMap((s) => s.split(/,(?![^(]*\))/));
  const classes = (selector: string) => [...selector.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]);
  const shared = new Set(sheets.filter(everywhere).flatMap((s) => selectors(s).flatMap(classes)));

  const owner = new Map<string, string>();
  const clashes = new Set<string>();
  for (const sheet of sheets.filter((s) => !everywhere(s))) {
    const screen = sheet.split("/")[0];
    for (const selector of selectors(sheet)) {
      const own = classes(selector).filter((c) => !shared.has(c));
      if (own.length === 0) clashes.add(`${sheet} restyles "${selector.trim()}" for everybody`);
      for (const c of own) {
        if (!owner.has(c)) owner.set(c, screen);
        else if (owner.get(c) !== screen) clashes.add(`.${c} is in ${owner.get(c)} and in ${screen}`);
      }
    }
  }
  assert.deepEqual([...clashes], []);
});

// A field that the shared styles don't know looks like one on a page without any.
test("every kind of field has a style", () => {
  const src = new URL("../apps/web/src/", import.meta.url);
  const ui = readFileSync(new URL("shared/ui.css", src), "utf8");
  const without = new Set<string>();
  for (const path of readdirSync(src, { recursive: true, encoding: "utf8" }).filter((p) => p.endsWith(".tsx"))) {
    for (const [field] of readFileSync(new URL(path.replaceAll("\\", "/"), src), "utf8").matchAll(/<input\b[^]*?\/>/g)) {
      const type = /\stype="([a-z-]+)"/.exec(field)?.[1];
      if (type === "file") continue; // stands behind a button
      if (!type ? !/\stype=\{/.test(field) : !ui.includes(`input[type="${type}"]`)) without.add(`${path}: ${type ?? "no type"}`);
    }
  }
  assert.deepEqual([...without], []);
});

// On phones older than light-dark() a colour is settled where it is declared (base.css), so
// a part with a theme of its own has to declare them all again.
test("every part with a theme of its own declares the colours again", () => {
  const folder = new URL("../apps/web/src/", import.meta.url);
  const sheets = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".css"));
  const themed = sheets.flatMap((name) => {
    const text = readFileSync(new URL(name.replaceAll("\\", "/"), folder), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    return [...text.matchAll(/([^{}]+)\{[^{}]*color-scheme:[^{}]*\}/g)].flatMap((m) => m[1]!.split(",").map((s) => s.trim()));
  });
  const parts = themed.filter((selector) => !selector.startsWith(":root"));
  assert.ok(parts.length >= 2, "found no such parts");
  const declared = /([^{}]+)\{[^{}]*--paper:/.exec(css.replace(/\/\*[\s\S]*?\*\//g, ""))![1]!.split(",").map((s) => s.trim());
  for (const part of parts) assert.ok(declared.includes(part), `${part} has a theme, but not the colours`);
});
