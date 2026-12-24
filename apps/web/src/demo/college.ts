// The demo's college: its zones and its approval in the rules, its account on the server,
// and the key it signs its questions with.

import type { DeviceKeys } from "#core/device.ts";
import { changesBetween, draftFrom } from "#core/draft.ts";
import type { RegisteredZone, SignedRegistry } from "#core/registry.ts";
import type { AccountJson, RegistryJson } from "#core/wire.ts";
import { adminApi, lastEdition, loadKeys, openAuthorizer, publishEdition, savedDraft, saveDraft } from "../admin/authorizer.ts";
import { get, httpProblem } from "../shared/http.ts";
import { serverNow } from "../shared/time.ts";
import { fetchRules } from "../verifier/rules.ts";
import { auth, sendKey } from "../verifier/session.ts";
import { makeSigner } from "../verifier/signer.ts";
import { demoZones, hasDemo, ORGANISATION, VERIFIER_ID, VERIFIER_NAME, withDemo, withoutDemo } from "./story.ts";

export type College = { token: string; me: AccountJson; keys: DeviceKeys; registry: SignedRegistry; hall: RegisteredZone; campus: RegisteredZone };

const NOT_ADMIN = "Another browser is this server's admin, and only the admin can add the demo's zones. Run the demo there, or take over on the Admin screen first.";
const NO_ADMIN = "This server has no admin yet. Set one up on the Admin screen, then start the demo.";

// What starting would change, to say so before the button is pressed.
export async function whatStartingDoes(): Promise<{ inRules: boolean; own: boolean; problem?: string }> {
  const [keys, rules] = await Promise.all([loadKeys(), get<RegistryJson>("/api/registry")]);
  const own = rules.authorizer !== null && rules.authorizer === keys?.publicKey;
  return { own, inRules: rules.registry !== null && hasDemo(rules.registry), problem: rules.authorizer !== null && !own ? NOT_ADMIN : undefined };
}

async function admin() {
  const opened = await openAuthorizer();
  if (opened.at === "setup") throw new Error(opened.current ? NOT_ADMIN : NO_ADMIN);
  return opened;
}

export async function openCollege(): Promise<College> {
  const { keys: adminKeys, rules } = await admin();
  const keys = await makeSigner(VERIFIER_ID);
  const { token, me } = await openAccount(adminKeys, keys);
  const next = withDemo(draftFrom(rules.registry, rules.superseded), keys.publicKey, serverNow());
  if (!rules.registry?.logKey || changesBetween(draftFrom(rules.registry, null), next).length > 0) {
    // Changes the admin has made and not published stay as they are, for the edition after.
    const unpublished = await savedDraft(lastEdition(rules));
    const { version } = await publishEdition(adminKeys, next, rules);
    if (unpublished) await saveDraft(version, withDemo(unpublished, keys.publicKey, serverNow()));
  }
  // The college gets the rules from the server, as every verifier does, and with them the
  // authorizer whose signature it goes by.
  const { registry, problem } = await fetchRules();
  if (!registry) throw new Error(problem ?? "The server has no rules in force.");
  return { token, me, keys, registry, ...demoZones(registry.policy) };
}

// The account is made once. Its token is shown only when it is made, so each demo takes a
// new one.
async function openAccount(adminKeys: DeviceKeys, keys: DeviceKeys): Promise<{ token: string; me: AccountJson }> {
  const { status, body } = await adminApi<{ verifiers: AccountJson[] }>(adminKeys, "GET", "/api/admin/verifiers");
  if (status !== 200) throw new Error(httpProblem(status));
  const known = body.verifiers.some((v) => v.verifierId === VERIFIER_ID);
  const [url, about] = known
    ? [`/api/admin/verifiers/${VERIFIER_ID}/token`, {}]
    : ["/api/admin/verifiers", { verifierId: VERIFIER_ID, name: VERIFIER_NAME, organisation: ORGANISATION }];
  const reply = await adminApi<{ token?: string; message?: string }>(adminKeys, "POST", url, about);
  const token = reply.body?.token;
  if (!token) throw new Error(reply.body?.message ?? httpProblem(reply.status));
  const { me } = await sendKey(token, await get<AccountJson>("/api/me", auth(token)), keys);
  return { token, me };
}

// Publish an edition without the demo's zones and verifier.
export async function leaveRules(): Promise<void> {
  const { keys, rules } = await admin();
  if (!rules.registry || !hasDemo(rules.registry)) return;
  const unpublished = await savedDraft(lastEdition(rules));
  const { version } = await publishEdition(keys, withoutDemo(rules.registry), rules);
  if (unpublished) await saveDraft(version, withoutDemo(unpublished));
}
