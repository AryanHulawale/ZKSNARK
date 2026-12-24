// Everything there is about a phone's owner, as a file they can read: the readings with
// their positions, what each organisation was told and their own choices, all from the
// phone, and what the server has. Made on the phone and saved on it. The keys aren't in it.

import type { Sample } from "#core/merkle.ts";
import type { GuardState } from "#core/guard.ts";
import type { Privacy } from "#core/privacy.ts";
import type { ProverState } from "#core/prover.ts";
import type { PhoneDataJson } from "#core/wire.ts";
import type { LogEntry } from "./engine.ts";

const time = (t: number | bigint) => new Date(Number(t) * 1000).toISOString();
const place = ({ lat, lon }: Pick<Sample, "lat" | "lon">) => ({ latitude: Number(lat - 90_000_000n) / 1e6, longitude: Number(lon - 180_000_000n) / 1e6 });

// `onServer` is what the server says it has, if it could be asked.
export function keepsake(deviceId: string, now: number, phone: ProverState, guard: GuardState, privacy: Privacy, log: LogEntry[], onServer?: PhoneDataJson | "nothing"): object {
  return {
    about: "What the QueryGuard phone app keeps on this phone, and what its server has about it. Whoever has this file can see where the phone has been.",
    phone: deviceId,
    made: time(now),
    waiting: phone.open.map((r) => ({ time: time(r.t), ...place(r), accuracyMetres: r.accuracy })),
    batches: [...phone.batches, ...phone.unsent].map((b) => ({
      seal: b.tree.root.toString(),
      from: time(b.tFrom),
      to: time(b.tTo),
      counts: b.integrity,
      siteCode: b.code ? { zone: b.code.zoneId, time: time(b.code.slot * 30) } : undefined,
      readings: b.samples.map((s) => ({ time: time(s.t), ...place(s) })),
    })),
    rememberedPlaces: phone.places?.places.map((p) => ({ ...place(p), lastThere: time(p.last) })),
    told: guard.told.map((t) => ({ organisation: t.organisation, area: t.zone, thatYouWereThere: t.yes, noProof: t.no, keptBack: t.withheld ?? false })),
    headcounts: guard.counted.map((c) => ({ organisation: c.organisation, asked: time(c.time) })),
    allowed: Object.entries(guard.consents).map(([verifier, c]) => ({ verifier, allowed: c.granted, since: time(c.time) })),
    keptToYourself: privacy,
    sent: log.map((entry) => ({ time: time(entry.at), what: entry.text, message: entry.sent })),
    onTheServer:
      onServer === undefined
        ? "The server couldn't be asked, so what it has isn't in this file."
        : onServer === "nothing"
          ? "The server has nothing about this phone."
          : { about: "Everything the server has about this phone, as it sent it. Times are in seconds since 1970. The seals don't say where the phone was.", ...onServer },
  };
}
