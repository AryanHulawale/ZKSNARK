// What a dashboard has on its desk beside the server's answers: the people it asks about, and
// the rounds it took or planned. Both are in this browser's storage. Several tabs may be open
// on the same account, so each tells the others when it has changed something.

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { DeviceKeys } from "#core/device.ts";
import { keepingFor } from "#core/keeping.ts";
import type { Window } from "#core/protocol.ts";
import type { SignedRegistry } from "#core/registry.ts";
import type { PhonesJson, QueriesJson, ResultJson } from "#core/wire.ts";
import { api, get, httpProblem } from "../shared/http.ts";
import { serverNow } from "../shared/time.ts";
import { checkOnce } from "./check.ts";
import { attach, inTurn, loadPeople, namesOf, savePeople, type Names, type Person } from "./people.ts";
import { Rounds, type Asker } from "./rounds.ts";
import { auth } from "./session.ts";
import type { Round } from "./sheet.ts";
import { signedQuestion, storage } from "./signer.ts";

const TICK_MS = 15_000;
const PAGE = 500;

const lock = <T>(name: string, work: () => Promise<T>) => navigator.locks.request(name, work) as Promise<T>;

type Told = "people" | "rounds";

// ---------------- the server, as a round needs it ----------------

export type Office = {
  token: string;
  keys: DeviceKeys | null;
  registry: SignedRegistry | null;
  people: readonly Person[] | null; // null until they are loaded
  allowed: readonly { deviceId: string }[];
  may: boolean;
  onSignOut: () => void;
};

function askerFor(verifierId: string, office: () => Office): Asker {
  const headers = () => auth(office().token);
  return {
    now: serverNow,
    ready: () => office().may && office().people !== null,
    team: () => ({ people: office().people ?? [], allowed: new Set(office().allowed.map((d) => d.deviceId)) }),
    zones: () => office().registry?.zones ?? [],
    remember: () => keepingFor(office().registry?.policy).phone,
    ask: async (about) => {
      const { keys, onSignOut } = office();
      if (!keys) throw new Error("This browser doesn't have the key to ask with.");
      const body = await signedQuestion(keys, { verifierId, ...about });
      const reply = await api<ResultJson & { reason?: string }>("POST", "/api/queries", { headers: headers(), body });
      if (reply.status === 201) return { queryId: reply.body.queryId };
      if (reply.status === 401) onSignOut();
      if (reply.status === 401 || reply.status >= 500) throw new Error(reply.status === 401 ? "You were signed out." : httpProblem(reply.status));
      return { problem: reply.body?.reason ?? "" };
    },
    answersAbout: ({ tStart, tEnd }: Window) => allAnswers(office().token, { from: tStart, to: tEnd }),
    check: (answer) => checkOnce(office().token, answer, office().keys),
  };
}

// `tell` is for this account's other tabs.
export const roundsFor = (verifierId: string, office: () => Office, tell: () => void = () => {}) => new Rounds(verifierId, { storage, lock, asker: askerFor(verifierId, office), tell });

// Every answer about a time, however many pages they are on.
async function allAnswers(token: string, { from, to }: { from: number; to: number }): Promise<ResultJson[]> {
  const found: ResultJson[] = [];
  for (let before = ""; ; ) {
    const page = await get<QueriesJson>(`/api/queries?limit=${PAGE}&from=${from}&to=${to}${before}`, auth(token));
    found.push(...page.queries);
    if (page.next === null) return found;
    before = `&before=${page.next}`;
  }
}

// ---------------- on the desk ----------------

export type Desk = {
  people: Person[];
  twice: ReadonlySet<string>; // whose invitation more than one phone has taken up
  names: Names;
  setPeople: (change: (people: Person[]) => Person[]) => Promise<void>;
  rounds: Rounds;
  reload: () => void; // after a copy from another browser was put in its storage
};

export function useDesk(verifierId: string, given: Omit<Office, "people"> & { phones: PhonesJson; results: ResultJson[] | null }): Desk {
  const { phones, results, registry } = given;
  const [people, setPeople] = useState<Person[] | null>(null);
  const [twice, setTwice] = useState<ReadonlySet<string>>(NOBODY);
  const office = useRef<Office>({ ...given, people });
  office.current = { ...given, people };

  const tabs = useRef<BroadcastChannel | null>(null);
  const rounds = useMemo(() => roundsFor(verifierId, () => office.current, () => tabs.current?.postMessage("rounds" satisfies Told)), [verifierId]);

  useEffect(() => {
    const load = () => void loadPeople(verifierId).then(setPeople);
    const channel = new BroadcastChannel(`queryguard-desk ${verifierId}`);
    channel.onmessage = ({ data }: MessageEvent<Told>) => (data === "people" ? load() : rounds.changed());
    tabs.current = channel;
    load();
    return () => {
      tabs.current = null;
      channel.close();
    };
  }, [verifierId, rounds]);

  const change = useCallback(
    (make: (people: Person[]) => Person[] | Promise<Person[]>) =>
      inTurn(verifierId, async () => {
        const now = await loadPeople(verifierId);
        const next = await make(now);
        if (next === now) return;
        await savePeople(verifierId, next);
        setPeople(next);
        tabs.current?.postMessage("people" satisfies Told);
      }),
    [verifierId],
  );

  const reload = useCallback(() => {
    void loadPeople(verifierId).then(setPeople);
    rounds.changed();
    for (const told of ["people", "rounds"] satisfies Told[]) tabs.current?.postMessage(told);
  }, [verifierId, rounds]);

  // Phones that take up an invitation become that person's.
  const { devices } = phones;
  const taken = devices.map((d) => `${d.deviceId} ${d.invite}`).join();
  useEffect(() => {
    if (!people) return;
    let current = true;
    void (async () => {
      const found = await attach(people, devices);
      if (!current) return;
      setTwice((before) => (found.twice.size === 0 && before.size === 0 ? before : found.twice));
      if (found.people !== people) await change(async (now) => (await attach(now, devices)).people);
    })();
    return () => void (current = false);
  }, [people, taken, change]);

  const ready = people !== null && registry !== null && given.may;
  const keep = keepingFor(registry?.policy).answers;
  useEffect(() => {
    if (!ready) return;
    const run = () => void rounds.tick().catch(() => {}); // the server is away: tried again
    void rounds.open(keep).then(run);
    const timer = setInterval(run, TICK_MS);
    return () => clearInterval(timer);
  }, [rounds, ready, keep]);

  useEffect(() => {
    if (results) void rounds.hear(results).catch(() => {});
  }, [rounds, results]);

  const names = useMemo(() => namesOf(people ?? []), [people]);
  return { people: people ?? NO_PEOPLE, twice, names, setPeople: change, rounds, reload };
}

const NOBODY: ReadonlySet<string> = new Set();
const NO_PEOPLE: Person[] = [];

// The rounds that end within these times, and again whenever one changes. Null until read.
export function useBetween(rounds: Rounds, from: number, to: number): Round[] | null {
  const version = useSyncExternalStore(rounds.subscribe, rounds.getVersion);
  const [found, setFound] = useState<{ of: string; list: Round[] } | null>(null);
  const of = `${from} ${to}`;
  useEffect(() => {
    let current = true;
    void rounds.between(from, to).then((list) => current && setFound({ of: `${from} ${to}`, list }));
    return () => void (current = false);
  }, [rounds, version, from, to]);
  return found?.of === of ? found.list : null;
}
