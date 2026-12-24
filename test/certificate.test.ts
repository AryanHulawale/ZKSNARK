// The certificate the server makes for itself, so that a phone on the same network can open
// it over HTTPS. Read back here by Node's own X.509 reader, and used for a real connection.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createPrivateKey, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import https from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { keptCertificate, makeCertificate } from "../apps/api/src/certificate.ts";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 23, 12);

test("the certificate is for this computer's addresses, and nothing else", () => {
  const { cert, key } = makeCertificate(["192.168.0.7", "10.1.2.3"], NOW);
  const read = new X509Certificate(cert);
  for (const address of ["192.168.0.7", "10.1.2.3", "127.0.0.1"]) assert.equal(read.checkIP(address), address);
  assert.equal(read.checkHost("localhost"), "localhost");
  assert.equal(read.checkIP("192.168.0.8"), undefined);
  assert.equal(read.checkHost("example.com"), undefined);
  assert.ok(read.checkPrivateKey(createPrivateKey(key)));
  assert.ok(read.verify(read.publicKey), "signed with its own key");
  assert.match(read.subject, /QueryGuard/);
  assert.equal(read.subject, read.issuer);
});

test("it can vouch for a web server and for no other certificate, for a little over a year", () => {
  const read = new X509Certificate(makeCertificate(["192.168.0.7"], NOW).cert);
  assert.equal(read.ca, false);
  assert.deepEqual(read.keyUsage, ["1.3.6.1.5.5.7.3.1"]); // a web server
  const [from, to] = [Date.parse(read.validFrom), Date.parse(read.validTo)];
  assert.ok(from <= NOW - DAY / 24, "a phone whose clock is an hour slow accepts it too");
  assert.ok(to - from <= 398 * DAY && to - NOW > 300 * DAY, "phones refuse one that lasts longer than 398 days");
});

test("two certificates share neither a key nor a number", () => {
  const [a, b] = [1, 2].map(() => new X509Certificate(makeCertificate(["192.168.0.7"], NOW).cert));
  assert.notEqual(a.serialNumber, b.serialNumber);
  assert.notEqual(a.fingerprint256, b.fingerprint256);
  assert.ok(!a.publicKey.equals(b.publicKey));
});

test("dates past 2049 are written the other way X.509 has", () => {
  const read = new X509Certificate(makeCertificate(["192.168.0.7"], Date.UTC(2049, 5, 1)).cert);
  assert.equal(new Date(read.validTo).getUTCFullYear(), 2050);
});

test("a browser that trusts it gets through, one that doesn't is stopped", async () => {
  const { key, cert, fingerprint } = makeCertificate([], Date.now());
  const server = https.createServer({ key, cert }, (_, reply) => reply.end("hello"));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const get = (options: https.RequestOptions) =>
    new Promise<string>((resolve, reject) => {
      https.get({ host: "127.0.0.1", port, agent: false, ...options }, (reply) => {
        assert.equal((reply.socket as import("node:tls").TLSSocket).getPeerCertificate().fingerprint256, fingerprint);
        reply.on("data", (text) => resolve(String(text)));
      }).on("error", reject);
    });
  try {
    assert.equal(await get({ ca: cert }), "hello");
    await assert.rejects(get({}), { code: /SELF_SIGNED|UNABLE_TO_VERIFY/ });
    await assert.rejects(get({ ca: makeCertificate([], Date.now()).cert }), "another certificate of the same name is not this one");
  } finally {
    server.close();
  }
});

test("it is kept and used again, so that a phone warns its owner once", () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "queryguard-cert-"));
  const file = path.join(folder, "certificate.json");
  try {
    const first = keptCertificate(file, ["192.168.0.7"], NOW);
    assert.deepEqual(keptCertificate(file, ["192.168.0.7"], NOW + 100 * DAY), first);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).cert, first.cert);

    const moved = keptCertificate(file, ["192.168.0.9"], NOW);
    assert.notEqual(moved.cert, first.cert, "the computer has another address now");
    assert.notEqual(keptCertificate(file, ["192.168.0.9"], NOW + 396 * DAY).cert, moved.cert, "it is about to run out");

    writeFileSync(file, "{ not json");
    assert.equal(new X509Certificate(keptCertificate(file, ["192.168.0.9"], NOW).cert).checkIP("192.168.0.9"), "192.168.0.9", "a damaged file is replaced");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
