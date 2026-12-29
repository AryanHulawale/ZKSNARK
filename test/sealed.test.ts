// A file that only its passphrase opens: the admin's recovery file, and a dashboard's copy.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv, pbkdf2Sync } from "node:crypto";
import { fromBase64url, toBase64url } from "../packages/core/src/bytes.ts";
import { aboutOf, newPassphrase, passphraseProblem, seal, unseal } from "../packages/core/src/sealed.ts";

const PASSPHRASE = "correct horse battery";
const ABOUT = { server: "https://location.example.com", made: "2026-12-29" };

test("a sealed file opens with its passphrase, and shows only what it is about", async () => {
  const file = await seal("admin-key", ABOUT, "the secret é", PASSPHRASE);
  assert.ok(!file.includes("secret") && !file.includes("horse"));
  assert.deepEqual(aboutOf("admin-key", file), ABOUT, "before anybody types a passphrase");
  assert.equal(await unseal("admin-key", file, PASSPHRASE), "the secret é");
  assert.equal(await unseal("admin-key", `\uFEFF${file}\r\n`, ` ${PASSPHRASE}\n`), "the secret é", "as an editor or a password manager may leave them");
  assert.notEqual(await seal("admin-key", ABOUT, "the secret é", PASSPHRASE), file, "never the same twice");

  const composed = await seal("dashboard", {}, "x", "caf\u00e9 caf\u00e9 caf\u00e9");
  assert.equal(await unseal("dashboard", composed, "cafe\u0301 cafe\u0301 cafe\u0301"), "x", "however the keyboard writes an accent");
});

test("a file is locked as its description says, with a salt and a nonce of its own", async () => {
  const files = await Promise.all([1, 2].map(async () => JSON.parse(await seal("admin-key", ABOUT, "the secret", PASSPHRASE)) as Record<"salt" | "nonce" | "sealed", string>));
  assert.notEqual(files[0].salt, files[1].salt);
  assert.notEqual(files[0].nonce, files[1].nonce);
  // Opened without the project's own code: a million rounds, whatever a later version does.
  const [salt, nonce, sealed] = [files[0].salt, files[0].nonce, files[0].sealed].map((part) => Buffer.from(part, "base64url"));
  const opening = createDecipheriv("aes-256-gcm", pbkdf2Sync(PASSPHRASE, salt, 1_000_000, 32, "sha256"), nonce);
  opening.setAAD(Buffer.from(JSON.stringify(["queryguard/sealed", 1, "admin-key", ABOUT])));
  opening.setAuthTag(sealed.subarray(-16));
  assert.equal(Buffer.concat([opening.update(sealed.subarray(0, -16)), opening.final()]).toString(), "the secret");
});

test("any other passphrase, and any change to the file, keeps it shut", async () => {
  const file = await seal("admin-key", ABOUT, "the secret", PASSPHRASE);
  const wrong = /passphrase is wrong|was changed/;
  for (const other of ["", "correct horse batterY", `${PASSPHRASE}!`]) await assert.rejects(unseal("admin-key", file, other), wrong, other);

  const parts = JSON.parse(file) as Record<string, unknown>;
  const flipped = (text: unknown) => {
    const bytes = fromBase64url(text as string);
    bytes[0] ^= 1;
    return toBase64url(bytes);
  };
  for (const [part, value] of Object.entries({ about: { ...ABOUT, server: "https://evil.example.com" }, salt: flipped(parts.salt), nonce: flipped(parts.nonce), sealed: flipped(parts.sealed) })) {
    await assert.rejects(unseal("admin-key", JSON.stringify({ ...parts, [part]: value }), PASSPHRASE), wrong, part);
  }
  // Nor does it pass for a file of the other kind.
  await assert.rejects(unseal("dashboard", file, PASSPHRASE), /admin's recovery file/);
  await assert.rejects(unseal("dashboard", JSON.stringify({ ...parts, queryguard: "dashboard" }), PASSPHRASE), wrong);
});

test("what isn't such a file is told apart from a wrong passphrase", async () => {
  const file = await seal("dashboard", ABOUT, "the secret", PASSPHRASE);
  const parts = JSON.parse(file) as Record<string, unknown>;
  const { sealed: _, ...without } = parts;
  for (const text of ["", "hello", "[]", "null", "{}", file.slice(0, -20), JSON.stringify(without), JSON.stringify({ ...parts, salt: 7 }), JSON.stringify({ ...parts, about: ["x"] }), JSON.stringify({ ...parts, about: { a: 1 } }), JSON.stringify({ ...parts, queryguard: "other" })]) {
    assert.throws(() => aboutOf("dashboard", text), /isn't a file that QueryGuard saved|not a whole one/, text.slice(0, 40));
    await assert.rejects(unseal("dashboard", text, PASSPHRASE), /isn't a file that QueryGuard saved|not a whole one/);
  }
  await assert.rejects(unseal("dashboard", JSON.stringify({ ...parts, version: 2 }), PASSPHRASE), /newer version/);
});

test("a passphrase has to be long, and one that is made up is", async () => {
  assert.match(passphraseProblem("short")!, /12 characters/);
  assert.match(passphraseProblem("     eleven char     ")!, /12 characters/, "spaces around it don't count");
  assert.equal(passphraseProblem("twelve chars"), undefined);
  await assert.rejects(seal("dashboard", {}, "x", "short"), /12 characters/);
  const made = Array.from({ length: 50 }, newPassphrase);
  assert.equal(new Set(made).size, 50);
  for (const one of made) {
    assert.match(one, /^([a-hjkmnp-z2-9]{5}-){4}[a-hjkmnp-z2-9]{5}$/, "nothing that looks like something else");
    assert.equal(passphraseProblem(one), undefined);
  }
});
