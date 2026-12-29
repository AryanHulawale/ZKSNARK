// Whoever asks in a demo: their zones and their approval in the rules, their account on the
// server, and the key they sign their questions with.

import type { DeviceKeys } from "#core/device.ts";
import { changesBetween, draftFrom } from "#core/draft.ts";
import type { RegisteredZone, SignedRegistry } from "#core/registry.ts";
import type { AccountJson, RegistryJson } from "#core/wire.ts";
import { adminApi, loadKeys, openAuthorizer, publishEdition } from "../admin/authorizer.ts";
import type { IndustryId } from "../industries/list.ts";
import { get, httpProblem } from "../shared/http.ts";
import { serverNow } from "../shared/time.ts";
import { fetchRules } from "../verifier/rules.ts";
import { auth, sendKey } from "../verifier/session.ts";
import { makeSigner } from "../verifier/signer.ts";
import { SCENES, type Scene } from "./scenes.ts";
import { demoZones, hasDemo, withDemo, withoutDemo } from "./story.ts";

export type DemoOffice = { industry: IndustryId; scene: Scene; token: string; me: AccountJson; keys: DeviceKeys; registry: SignedRegistry; inner: RegisteredZone; outer: RegisteredZone };

const NOT_ADMIN = "Another browser is this server's admin, and only the admin can add a demo's zones. Run the demo there, or take over on the Admin screen first.";
const NO_ADMIN = "This server has no admin yet. Set one up on the Admin screen, then start the demo.";

// What starting would change, to say so before the button is pressed. `inRules`: whether this
// demo, or another one, is in the rules already.
export async function whatStartingDoes({ verifierId }: Scene): Promise<{ inRules?: "this" | "another"; own: boolean; problem?: string }> {
  const [keys, { authorizer, registry }] = await Promise.all([loadKeys(), get<RegistryJson>("/api/registry")]);
  const own = authorizer !== null && authorizer === keys?.publicKey;
  const inRules = registry?.verifiers.some((v) => v.verifierId === verifierId) ? "this" : registry && hasDemo(registry) ? "another" : undefined;
  return { own, inRules, problem: authorizer !== null && !own ? NOT_ADMIN : undefined };
}

async function admin() {
  const opened = await openAuthorizer();
  if (opened.at === "setup") throw new Error(opened.current ? NOT_ADMIN : NO_ADMIN);
  return opened;
}

export async function openOffice(industry: IndustryId): Promise<DemoOffice> {
  const scene = SCENES[industry];
  const { keys: adminKeys, rules } = await admin();
  const keys = await makeSigner(scene.verifierId);
  const { token, me } = await openAccount(scene, adminKeys, keys);
  const next = withDemo(draftFrom(rules.registry, rules.superseded), scene, keys.publicKey, serverNow());
  if (!rules.registry?.logKey || changesBetween(draftFrom(rules.registry, null), next).length > 0) {
    // Changes the admin has made and not published wait for the edition after this one.
    await publishEdition(adminKeys, next, rules);
  }
  // The office gets the rules from the server, as every verifier does, and with them the
  // authorizer whose signature it goes by.
  const { registry, problem } = await fetchRules();
  if (!registry) throw new Error(problem ?? "The server has no rules in force.");
  return { industry, scene, token, me, keys, registry, ...demoZones(scene, registry.policy) };
}

// The account is made once. Its token is shown only when it is made, so each demo takes a
// new one.
async function openAccount({ verifierId, desk: name, organisation }: Scene, adminKeys: DeviceKeys, keys: DeviceKeys): Promise<{ token: string; me: AccountJson }> {
  const { status, body } = await adminApi<{ verifiers: AccountJson[] }>(adminKeys, "GET", "/api/admin/verifiers");
  if (status !== 200) throw new Error(httpProblem(status));
  const known = body.verifiers.some((v) => v.verifierId === verifierId);
  const [url, about] = known ? [`/api/admin/verifiers/${verifierId}/token`, {}] : ["/api/admin/verifiers", { verifierId, name, organisation }];
  const reply = await adminApi<{ token?: string; message?: string }>(adminKeys, "POST", url, about);
  const token = reply.body?.token;
  if (!token) throw new Error(reply.body?.message ?? httpProblem(reply.status));
  const { me } = await sendKey(token, await get<AccountJson>("/api/me", auth(token)), keys);
  return { token, me };
}

// Publish an edition without a demo's zones and verifier.
export async function leaveRules(): Promise<void> {
  const { keys, rules } = await admin();
  if (!rules.registry || !hasDemo(rules.registry)) return;
  await publishEdition(keys, withoutDemo(rules.registry), rules);
}
