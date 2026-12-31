// Where a dashboard finds the token it signs in with: in this tab, for somebody who typed one
// in, and in this browser, for somebody who signed in with a password.

import { storage } from "./signer.ts";

export const TOKEN = "queryguard-verifier-token";

export const typedToken = () => sessionStorage.getItem(TOKEN);
export const savedToken = async (): Promise<string | null> => typedToken() ?? (await storage.read<string>(TOKEN)) ?? null;
export const rememberToken = (token: string) => sessionStorage.setItem(TOKEN, token);

export async function forgetToken(): Promise<void> {
  sessionStorage.removeItem(TOKEN);
  await storage.write(TOKEN, undefined);
}
