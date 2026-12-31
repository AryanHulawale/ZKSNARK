// Whoever asks in a demo, and the server they and the simulated phones talk to: one made for
// this demo inside the page, with zones, a verifier and an admin of its own. So a demo works
// for everybody, on any device, and changes nothing in anybody's real rules.

import type { DeviceKeys } from "#core/device.ts";
import { draftFrom, nextEdition } from "#core/draft.ts";
import { signRegistry, type RegisteredZone, type SignedRegistry } from "#core/registry.ts";
import type { AccountJson } from "#core/wire.ts";
import type { IndustryId } from "../industries/list.ts";
import { passingServer } from "../local/pageServer.ts";
import { tokenIsFrom, type Call } from "../shared/http.ts";
import { loadOrMakeKeys } from "../shared/keyring.ts";
import { needSecurePage, openStorage } from "../shared/storage.ts";
import { serverNow } from "../shared/time.ts";
import { allRounds } from "../verifier/rounds.ts";
import { fetchRules } from "../verifier/rules.ts";
import { makeSigner, storage as desk } from "../verifier/signer.ts";
import { SCENES, type Scene } from "./scenes.ts";
import { demoZones, withDemo } from "./story.ts";

export type DemoOffice = {
  industry: IndustryId;
  scene: Scene;
  call: Call;
  token: string;
  me: AccountJson;
  keys: DeviceKeys;
  registry: SignedRegistry;
  inner: RegisteredZone;
  outer: RegisteredZone;
};

const keep = openStorage("queryguard-demo"); // its admin's key, the same one every time

export async function openOffice(industry: IndustryId): Promise<DemoOffice> {
  needSecurePage();
  const scene = SCENES[industry];
  const { verifierId, desk: name, organisation } = scene;
  const { service, call } = passingServer(serverNow);
  const [admin, keys] = await Promise.all([loadOrMakeKeys(keep, "admin"), makeSigner(verifierId)]);
  await service.claimHere(admin.publicKey);
  const token = await service.createVerifier(verifierId, name, organisation);
  tokenIsFrom(token, call);
  await service.submitKey(verifierId, keys.publicKey);
  const draft = withDemo(draftFrom(null, null), scene, keys.publicKey, serverNow());
  const published = await service.publish(await signRegistry(admin, nextEdition(draft, 0, serverNow(), await service.logKey())));
  if (!published.ok) throw new Error("The demo's rules weren't accepted.");
  await forgetRounds(verifierId);

  // The office gets the rules from the server, as every verifier does, and with them the
  // authorizer whose signature it goes by.
  const [{ registry, problem }, { body: me }] = await Promise.all([fetchRules(token), call<AccountJson>("GET", "/api/me", { headers: { authorization: `Bearer ${token}` } })]);
  if (!registry) throw new Error(problem ?? "The demo's server has no rules in force.");
  return { industry, scene, call, token, me, keys, registry, ...demoZones(scene, registry.policy) };
}

// The attendance an earlier demo took: its server is gone, and the answers with it.
async function forgetRounds(verifierId: string): Promise<void> {
  const old = await desk.readAll(allRounds(verifierId));
  if (old.size > 0) await desk.writeAll(new Map([...old.keys()].map((key) => [key, undefined])));
}
