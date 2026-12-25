// A site's own screen: a QR code that is new every 30 seconds. A phone that scans it seals
// the code in with its readings, and only then does a proof that it was here count.
//
// The screen makes its own key, and the admin links that key to a zone. Until then there is
// nothing to show but the key's fingerprint.

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { DeviceKeys } from "#core/device.ts";
import { verifyRegistry, type RegisteredZone } from "#core/registry.ts";
import { makeSiteCode, siteCodeLink, SLOT_SECONDS, slotAt } from "#core/siteCode.ts";
import type { RegistryJson } from "#core/wire.ts";
import { Link } from "../router.tsx";
import { useDoor } from "../shared/door.ts";
import { Fingerprint } from "../shared/Fingerprint.tsx";
import { api, describe, get, httpProblem } from "../shared/http.ts";
import { Icon } from "../shared/Icon.tsx";
import { loadOrMakeKeys } from "../shared/keyring.ts";
import { QrCode } from "../shared/QrCode.tsx";
import { canInvite } from "../shared/server.ts";
import { currentSpace, hosted } from "../shared/space.ts";
import { needSecurePage, openStorage } from "../shared/storage.ts";
import { useStayAwake } from "../shared/stayAwake.ts";
import { serverNow, syncClock } from "../shared/time.ts";
import { copy, warn } from "../shared/toast.tsx";
import { Gate, Loading, Note, PageHead } from "../shared/ui.tsx";
import "./site.css";

const CHECK_IN_MS = 10_000;
const storage = openStorage("queryguard-site");

// This screen says it is here, and reads which zones it is linked to.
async function checkIn(keys: DeviceKeys, name: string): Promise<RegisteredZone[]> {
  const { status } = await api("POST", "/api/sites", { body: { publicKey: keys.publicKey, name } });
  if (status !== 200) throw new Error(httpProblem(status));
  const { authorizer, registry } = await get<RegistryJson>("/api/registry");
  if (!authorizer || !registry || !(await verifyRegistry(authorizer, registry))) return [];
  return registry.zones.filter((z) => z.siteKey === keys.publicKey);
}

export function SiteScreen() {
  const [keys, setKeys] = useState<DeviceKeys | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [zones, setZones] = useState<RegisteredZone[]>([]);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      needSecurePage();
      setKeys(await loadOrMakeKeys(storage, "pair"));
      setName((await storage.read<string>("name")) ?? "");
    })().catch((error: unknown) => setProblem(describe(error)));
  }, []);

  useEffect(() => {
    if (!keys || !name) return;
    let current = true;
    const look = async () => {
      try {
        await syncClock();
        const linked = await checkIn(keys, name);
        if (current) [setZones(linked), setProblem(null)];
      } catch (error) {
        if (current) setProblem(describe(error)); // it goes on showing codes: phones may still reach the server
      }
    };
    void look();
    const timer = setInterval(() => void look(), CHECK_IN_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [keys, name]);

  const rename = useCallback((next: string) => {
    void storage.write("name", next);
    setName(next);
  }, []);

  if (!keys || name === null) {
    return problem ? (
      <Gate title="This screen can't open">
        <p>{problem}</p>
      </Gate>
    ) : (
      <Loading>Opening…</Loading>
    );
  }
  if (name && zones.length > 0) return <Linked keys={keys} zones={zones} />;
  return name ? <Waiting of={keys.publicKey} name={name} problem={problem} onRename={rename} /> : <Setup onTake={rename} />;
}

function Setup({ onTake }: { onTake: (name: string) => void }) {
  return (
    <Gate title="Set up a site screen">
      <p>
        Leave this open on a tablet or a monitor at a place people visit. It shows a code that changes every {SLOT_SECONDS} seconds. A phone has to scan
        it to show that its owner was really here, so faking GPS isn't enough.
      </p>
      <Name name="" onTake={onTake} />
    </Gate>
  );
}

function Waiting({ of, name, problem, onRename }: { of: string; name: string; problem: string | null; onRename: (name: string) => void }) {
  const [renaming, setRenaming] = useState(false);
  return (
    <Gate title="Waiting for the admin">
      <p>
        The admin opens the zone this screen stands in, and picks <strong>{name}</strong> as its site screen. The fingerprint there must be this one:
      </p>
      <p className="site-key">
        <Fingerprint of={of} />
      </p>
      {problem ? (
        <p className="error" role="alert">
          {problem}
        </p>
      ) : (
        <p className="site-wait" role="status">
          <span className="spinner" /> This changes by itself once it's linked.
        </p>
      )}
      {renaming ? (
        <Name
          name={name}
          onTake={(next) => {
            onRename(next);
            setRenaming(false);
          }}
        />
      ) : (
        <div className="actions">
          {canInvite() && (
            <Link className="button" to="/admin/zones">
              Open the admin's zones
            </Link>
          )}
          <button className="button secondary" onClick={() => setRenaming(true)}>
            Change the name
          </button>
        </div>
      )}
    </Gate>
  );
}

function Name({ name, onTake }: { name: string; onTake: (name: string) => void }) {
  const [text, setText] = useState(name);
  const typed = text.trim();
  function take(event: FormEvent) {
    event.preventDefault();
    if (typed) onTake(typed);
  }
  return (
    <form onSubmit={take}>
      <div className="field">
        <label htmlFor="screen-name">Name of this screen</label>
        <input id="screen-name" type="text" maxLength={80} placeholder="Library front desk" value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <button className="button wide" disabled={!typed || typed === name}>
        {name ? "Save the name" : "Use this screen"}
      </button>
    </form>
  );
}

function Linked({ keys, zones }: { keys: DeviceKeys; zones: RegisteredZone[] }) {
  const [zoneId, setZoneId] = useState(zones[0].zoneId);
  const zone = zones.find((z) => z.zoneId === zoneId) ?? zones[0];
  const [now, setNow] = useState(serverNow);
  const [link, setLink] = useState<{ slot: number; text: string } | null>(null);
  const sign = useRef<HTMLElement>(null);
  const slot = slotAt(now);
  // A phone can't open "localhost": that would be the phone itself. It comes in by the door.
  const { state: door } = useDoor();
  const origin = door?.open?.addresses[0] ?? location.origin;

  useEffect(() => {
    const timer = setInterval(() => setNow(serverNow()), 250);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    let current = true;
    void makeSiteCode(keys, zone.zoneId, slot * SLOT_SECONDS).then((code) => current && setLink({ slot, text: siteCodeLink(origin, code, hosted ? currentSpace() : undefined) }));
    return () => void (current = false);
  }, [keys, zone.zoneId, slot, origin]);
  useStayAwake();

  const left = (slot + 1) * SLOT_SECONDS - now;
  return (
    <main className="page">
      <PageHead
        title="Site screen"
        actions={
          <>
            {zones.length > 1 && (
              <select aria-label="Which place" value={zone.zoneId} onChange={(e) => setZoneId(e.target.value)}>
                {zones.map((z) => (
                  <option key={z.zoneId} value={z.zoneId}>
                    {z.name}
                  </option>
                ))}
              </select>
            )}
            <button className="button secondary" disabled={!link} onClick={() => void copy(link!.text, "Link")}>
              <Icon name="copy" size={16} />
              Copy the link
            </button>
            {document.fullscreenEnabled && (
              <button className="button" onClick={() => void sign.current?.requestFullscreen().catch(() => warn("This browser didn't let the page fill the screen."))}>
                <Icon name="wide" />
                Fill the screen
              </button>
            )}
          </>
        }
      >
        Put this at the door of {zone.name}. Scanning it shows that a phone was really there.
      </PageHead>
      <div className="stack">
        {door?.open === null && (
          <Note
            tone="wait"
            actions={
              <Link className="button secondary compact" to="/connect">
                Let phones in
              </Link>
            }
          >
            Only this computer can open this code. Phones can scan it once they are let in. To try it without a phone, copy the link and paste it on the
            Phone screen.
          </Note>
        )}
        <section className="card sign" ref={sign} aria-label={`The code for ${zone.name}`}>
          <h2>{zone.name}</h2>
          {link && <QrCode text={link.text} label={`A code for ${zone.name}`} />}
          <p className="sign-what">Scan this with your phone's camera to show you were here.</p>
          <p className="sign-left numbers">
            <span className="meter" aria-hidden="true">
              <span style={{ width: `${(100 * left) / SLOT_SECONDS}%` }} />
            </span>
            A new code in {left} s
          </p>
        </section>
      </div>
    </main>
  );
}
