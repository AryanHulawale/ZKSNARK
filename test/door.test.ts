// The door: a second address, over HTTPS, that lets phones on the same network in. It is
// shut until somebody at the server's own computer opens it.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import tls from "node:tls";
import { buildApp } from "../apps/api/src/app.ts";
import { Door, isOwnAddress, networkAddresses, type DoorOptions } from "../apps/api/src/door.ts";
import { createDeviceKeys } from "../packages/core/src/device.ts";
import { Server } from "../packages/core/src/server.ts";

const folder = mkdtempSync(path.join(os.tmpdir(), "queryguard-door-"));
const webRoot = path.join(folder, "web");
mkdirSync(webRoot);
writeFileSync(path.join(webRoot, "index.html"), "<title>the app</title>");
const doors: Door[] = [];
after(async () => {
  await Promise.all(doors.map((door) => door.close()));
  rmSync(folder, { recursive: true, force: true });
});

function world(options: Partial<DoorOptions> = {}) {
  const server = new Server({ now: () => Math.floor(Date.now() / 1000) });
  const door = new Door({
    app: (tls) => buildApp({ server, webRoot, https: tls }),
    file: path.join(folder, "certificate.json"),
    port: 0, // any free one
    host: "127.0.0.1", // so that no firewall asks about the tests
    addresses: () => ["127.0.0.1"],
    here: () => false,
    ...options,
  });
  doors.push(door);
  const app = buildApp({ server, webRoot, localAdmin: true, door });
  const ask = async (method: "GET" | "POST", payload?: object, from: object = {}) => {
    const reply = await app.inject({ method, url: "/api/door", payload, ...from });
    return { status: reply.statusCode, body: reply.json() };
  };
  return { server, door, ask };
}

// A request the way a phone that accepted the warning makes it: whatever the certificate.
function fetchFrom(address: string, options: https.RequestOptions = {}, body?: object) {
  return new Promise<{ status: number; text: string; fingerprint: string }>((resolve, reject) => {
    const request = https.request(address, { rejectUnauthorized: false, agent: false, headers: body && { "content-type": "application/json" }, ...options }, (reply) => {
      const { fingerprint256 } = (reply.socket as import("node:tls").TLSSocket).getPeerCertificate();
      let text = "";
      reply.on("data", (part) => (text += part)).on("end", () => resolve({ status: reply.statusCode!, text, fingerprint: fingerprint256 }));
    });
    request.on("error", reject).end(body && JSON.stringify(body));
  });
}

test("shut at first; opened from this computer, it serves the app and the API over HTTPS", async () => {
  const { ask } = world();
  assert.deepEqual(await ask("GET"), { status: 200, body: { open: null } });
  const { status, body } = await ask("POST", { open: true });
  assert.equal(status, 200);
  assert.equal(body.open.addresses.length, 1);
  const [address] = body.open.addresses;
  assert.match(address, /^https:\/\/127\.0\.0\.1:\d+$/);
  const page = await fetchFrom(`${address}/phone`);
  assert.deepEqual([page.status, page.text, page.fingerprint], [200, "<title>the app</title>", body.open.fingerprint]);
  assert.equal(JSON.parse((await fetchFrom(`${address}/api/health`)).text).ok, true);
  assert.deepEqual((await ask("GET")).body.open.addresses, [address]);
});

test("opening it twice leaves it as it was; shut again, nobody gets in", async () => {
  const { ask } = world();
  const [first, second] = [await ask("POST", { open: true }), await ask("POST", { open: true })];
  assert.deepEqual(second.body, first.body);
  const [address] = first.body.open.addresses;
  assert.deepEqual(await ask("POST", { open: false }), { status: 200, body: { open: null } });
  await assert.rejects(fetchFrom(`${address}/`), { code: "ECONNREFUSED" });
  assert.deepEqual((await ask("GET")).body, { open: null });
});

test("shutting it cuts off whoever is still in the middle of something", async () => {
  const { ask, door } = world();
  const [address] = (await ask("POST", { open: true })).body.open.addresses;
  const { hostname, port } = new URL(address);
  const inside = tls.connect({ host: hostname, port: Number(port), rejectUnauthorized: false });
  await once(inside, "secureConnect");
  inside.on("error", () => {}); // cut off
  inside.write("POST /api/devices HTTP/1.1\r\nHost: here\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{");
  await delay(50);
  const gone = once(inside, "close");
  const shut = await Promise.race([Promise.all([door.close(), gone]).then(() => "shut"), delay(3000, "still open", { ref: false })]);
  assert.equal(shut, "shut");
});

test("nobody elsewhere can open it, shut it, or see that it is there", async () => {
  const { ask, door } = world();
  const elsewhere = [
    { remoteAddress: "192.168.1.9" },
    { headers: { host: "rebound.example:3000" } },
    { headers: { host: "localhost:3000", origin: "https://elsewhere.example" } },
  ];
  for (const from of elsewhere) {
    for (const sent of [{ open: true }, { what: "is this" }]) {
      assert.deepEqual(await ask("POST", sent, from), { status: 404, body: { error: "not-found" } });
    }
    assert.equal((await ask("GET", undefined, from)).status, 404);
  }
  assert.equal(door.state().open, null);
  const [address] = (await ask("POST", { open: true })).body.open.addresses;
  assert.equal((await fetchFrom(`${address}/api/door`)).status, 404, "nor somebody who came in by it");
  assert.equal((await fetchFrom(`${address}/api/door`, { method: "POST" }, { open: false })).status, 404);
  assert.notEqual(door.state().open, null);
});

test("whoever comes in by it needs a setup code to become the admin, even from this computer", async () => {
  const { ask, server } = world();
  const [address] = (await ask("POST", { open: true })).body.open.addresses;
  const as = { method: "POST", headers: { host: "localhost", "content-type": "application/json" } };
  assert.deepEqual(JSON.parse((await fetchFrom(`${address}/api/admin/setup`, { headers: { host: "localhost" } })).text), { needsCode: true });
  assert.equal((await fetchFrom(`${address}/api/admin/claim`, as, { publicKey: (await createDeviceKeys()).publicKey })).status, 409);
  assert.equal(await server.authorizer(), undefined);
});

test("it says how many other devices have come in", async () => {
  const from = world();
  const [address] = (await from.ask("POST", { open: true })).body.open.addresses;
  assert.equal((await from.ask("GET")).body.open.visitors, 0);
  await Promise.all([fetchFrom(`${address}/phone`), fetchFrom(`${address}/api/health`)]);
  assert.equal((await from.ask("GET")).body.open.visitors, 1, "one device, however often it asks");
  const mine = world({ here: (ip) => ip === "127.0.0.1" });
  const [own] = (await mine.ask("POST", { open: true })).body.open.addresses;
  await fetchFrom(`${own}/phone`);
  assert.equal((await mine.ask("GET")).body.open.visitors, 0, "this computer itself isn't one");
});

test("if another program has the port, it takes the next free one", async () => {
  const busy = net.createServer();
  await new Promise<void>((resolve) => busy.listen(0, "127.0.0.1", resolve));
  const { port } = busy.address() as net.AddressInfo;
  const server = new Server({ now: () => 0 });
  let [made, closed] = [0, 0];
  const app = (https: { key: string; cert: string }) => {
    const one = buildApp({ server, webRoot, https });
    one.addHook("onClose", async () => void (closed += 1));
    made += 1;
    return one;
  };
  try {
    const { ask } = world({ port, app });
    const [address] = (await ask("POST", { open: true })).body.open.addresses;
    assert.ok(Number(new URL(address).port) > port);
    assert.equal((await fetchFrom(`${address}/api/health`)).status, 200);
    assert.ok(made > 1 && closed === made - 1, "nothing is left of the ones that found no free port");
  } finally {
    busy.close();
  }
});

test("without a network there is nothing to open, and it says so", async () => {
  const { ask, door } = world({ addresses: () => [] });
  assert.deepEqual(await ask("POST", { open: true }), { status: 409, body: { ok: false, reason: "no-network" } });
  assert.equal(door.state().open, null);
});

test("when this computer moves to another network, the door follows", async () => {
  let addresses = ["127.0.0.1"];
  const { ask } = world({ addresses: () => addresses });
  const { fingerprint } = (await ask("POST", { open: true })).body.open;
  addresses = ["127.0.0.1", "127.0.0.2"];
  const { open } = (await ask("GET")).body;
  assert.equal(open.addresses.length, 2);
  assert.notEqual(open.fingerprint, fingerprint, "its certificate has to name the new address");
  assert.equal((await fetchFrom(`${open.addresses[1].replace("127.0.0.2", "127.0.0.1")}/api/health`)).fingerprint, open.fingerprint);
  addresses = [];
  assert.deepEqual((await ask("GET")).body, { open: null }, "with no network left, it shuts");
});

test("a server without a door has no such route", async () => {
  const app = buildApp({ server: new Server({ now: () => 0 }), localAdmin: true });
  assert.equal((await app.inject({ method: "GET", url: "/api/door" })).statusCode, 404);
});

test("the addresses are those a phone could reach, real networks before made-up ones", () => {
  const v4 = (address: string, internal = false) => ({ address, family: "IPv4", internal }) as os.NetworkInterfaceInfo;
  const v6 = { address: "fe80::1", family: "IPv6", internal: false } as os.NetworkInterfaceInfo;
  assert.deepEqual(
    networkAddresses({
      "vEthernet (WSL)": [v4("172.29.0.1")],
      "Loopback Pseudo-Interface 1": [v4("127.0.0.1", true)],
      "VirtualBox Host-Only Network": [v4("192.168.56.1")],
      "Wi-Fi": [v6, v4("192.168.0.7")],
      Ethernet: [v4("10.0.0.4")],
      "Local Area Connection* 2": [v4("169.254.10.1")], // no network gave it one
    }),
    ["192.168.0.7", "10.0.0.4", "172.29.0.1", "192.168.56.1"],
  );
  assert.deepEqual(networkAddresses({}), []);
});

test("this computer knows its own addresses, whichever way they are written", () => {
  for (const own of ["127.0.0.1", "::1", "::ffff:127.0.0.1", ...networkAddresses()]) assert.equal(isOwnAddress(own), true, own);
  for (const other of ["192.0.2.7", "::ffff:192.0.2.7", "2001:db8::7", ""]) assert.equal(isOwnAddress(other), false, other); // addresses kept for examples
});

test("the network this computer is on comes before a hotspot it runs itself", () => {
  const v4 = (address: string) => ({ address, family: "IPv4", internal: false }) as os.NetworkInterfaceInfo;
  const networks = { "vEthernet (WSL)": [v4("172.29.0.1")], "Local Area Connection* 12": [v4("192.168.137.1")], "Wi-Fi": [v4("192.168.0.7")] };
  assert.deepEqual(networkAddresses(networks), ["192.168.0.7", "192.168.137.1", "172.29.0.1"]);
});
