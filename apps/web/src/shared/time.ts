// The server's clock, as near as one request tells it. The dashboard and the admin console
// sign with its time, so a computer whose clock is off isn't refused for it. (A phone
// uses its own clock, and says so when it is off.)

import { api } from "./http.ts";

let offset = 0;

export async function syncClock(): Promise<void> {
  const { status, body } = await api<{ time: number }>("GET", "/api/health");
  if (status === 200) offset = body.time - Math.floor(Date.now() / 1000);
}

export const serverNow = () => Math.floor(Date.now() / 1000) + offset;
