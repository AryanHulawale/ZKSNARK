// The zone registry: the only places phones answer about. A zone is a circle or a shape
// with 3 to 8 corners. Both sit on grid crossings and have a smallest size, so nobody can
// be placed by nudging a zone a little at a time.

import { useMemo, useRef, useState } from "react";
import { circleAround, idFrom, reshaped, squareAround } from "#core/draft.ts";
import type { Shape } from "#core/geo.ts";
import { crossings, type Crossing } from "#core/guard.ts";
import { MAX_CIRCLE_METRES, snapToGrid, type Policy, type RegisteredZone } from "#core/registry.ts";
import type { SiteScreen } from "#core/siteScreens.ts";
import { Link } from "../router.tsx";
import { Fingerprint } from "../shared/Fingerprint.tsx";
import { metres, plural, sizeText } from "../shared/format.ts";
import { Hint } from "../shared/Hint.tsx";
import { Icon } from "../shared/Icon.tsx";
import { NumberField } from "../shared/NumberField.tsx";
import { Segmented } from "../shared/Segmented.tsx";
import { DEFAULT_VIEW } from "../shared/tiles.ts";
import { say } from "../shared/toast.tsx";
import { Badge, Empty, Note } from "../shared/ui.tsx";
import { GridMap } from "./GridMap.tsx";
import { ExportZones, ImportZones } from "./ZoneFiles.tsx";

const KINDS = [
  ["circle", "Circle"],
  ["shape", "Shape"],
] as const;

export function Zones(props: {
  zones: RegisteredZone[];
  published: RegisteredZone[];
  unpublished: ReadonlySet<string>; // ids of zones that differ from the edition in force
  policy: Policy;
  screens: SiteScreen[];
  onChange: (zones: RegisteredZone[]) => void;
}) {
  const { zones, published, unpublished, policy, screens, onChange } = props;
  const [chosen, setChosen] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null); // why the last click changed nothing
  const [left, setLeft] = useState<string | null>(null); // the zone just edited, or "removed": where the keyboard goes back to
  const [file, setFile] = useState<"import" | "export" | null>(null); // the window that is open
  const [look, setLook] = useState<readonly Shape[]>([]); // what the map should bring into view
  const view = useRef(DEFAULT_VIEW);
  const zone = chosen === null ? undefined : zones[chosen];
  const crossed = useMemo(() => crossings(zones, policy), [zones, policy]);

  const change = (patch: Partial<RegisteredZone>) => {
    setNote(null);
    onChange(zones.map((z, i) => (i === chosen ? { ...z, ...patch } : z)));
  };
  // A circle moves to the crossing; a shape gains or loses a corner there.
  const place = (lat: number, lon: number) => {
    const at = snapToGrid(Math.max(-90, Math.min(90, lat)), Math.max(-180, Math.min(180, lon)), policy.gridStep);
    const next = zone!.corners ? reshaped(zone!, at) : at;
    if (typeof next === "string") setNote(next);
    else change(next);
    return at;
  };
  const choose = (index: number | null) => {
    setNote(null);
    setChosen(index);
  };

  // A new zone's id follows its name. Once published it stays: phones answer by it.
  const newId = (name: string, except: number | null) =>
    idFrom(name, [...published, ...zones.filter((_, i) => i !== except)].map((z) => z.zoneId), "zone");
  const rename = (name: string) => {
    const fixed = published.some((z) => z.zoneId === zone!.zoneId);
    change(fixed ? { name } : { name, zoneId: newId(name, chosen) });
  };

  function add() {
    const name = "New zone";
    const at = snapToGrid(view.current.lat, view.current.lon, policy.gridStep);
    onChange([...zones, { zoneId: newId(name, null), name, ...at, radiusMetres: policy.minRadiusMetres }]);
    choose(zones.length);
  }

  function addAll(more: RegisteredZone[]) {
    onChange([...zones, ...more]);
    setLook(more);
    setFile(null);
    say(`${plural(more.length, "zone")} added`);
  }

  function done() {
    setLeft(zone!.zoneId);
    choose(null);
  }

  function remove() {
    onChange(zones.filter((_, i) => i !== chosen));
    setLeft("removed");
    choose(null);
  }

  return (
    <main className="zones">
      <div className="zones-side">
        {zone ? (
          <div className="zone-editor" key={chosen}>
            <header>
              <button className="button quiet square compact" aria-label="Back to all zones" onClick={done}>
                <Icon name="arrow" className="back" />
              </button>
              <h1>{zone.name.trim() || "A zone without a name"}</h1>
            </header>
            <div className="field">
              <label htmlFor="zone-name">Name</label>
              <input id="zone-name" type="text" maxLength={80} autoFocus value={zone.name} onFocus={(e) => e.target.select()} onChange={(e) => rename(e.target.value)} />
            </div>
            <div className="field">
              <Segmented
                label="Kind of area"
                name="kind"
                full
                value={zone.corners ? "shape" : "circle"}
                options={KINDS}
                onChange={(kind) => change(kind === "shape" ? squareAround(zone, policy.gridStep) : { ...circleAround(zone, policy.gridStep), corners: undefined })}
              />
            </div>
            {zone.corners ? (
              <div className="field">
                <p>
                  {zone.corners.length} corners, {sizeText(zone)}
                </p>
                {note && (
                  <p className="error" role="status">
                    {note}
                  </p>
                )}
              </div>
            ) : (
              <CircleFields zone={zone} policy={policy} onPlace={place} onRadius={(radiusMetres) => change({ radiusMetres })} />
            )}
            <Crossed pairs={crossed.filter((c) => c.a === zone || c.b === zone)} />
            <SiteKey zone={zone} screens={screens} onChange={(siteKey) => change({ siteKey })} />
            <div className="actions">
              <button className="button" onClick={done}>
                Done
              </button>
              <button className="button quiet" onClick={remove}>
                <Icon name="trash" />
                Remove
              </button>
            </div>
          </div>
        ) : (
          <>
            <header>
              <h1>Zones</h1>
              <Hint about="zones">
                Phones answer only about these. If a verifier asks about another circle, the phone answers for the smallest zone around it, or refuses
                if there is none.
              </Hint>
              <button className="button compact" autoFocus={left === "removed"} onClick={add}>
                <Icon name="plus" size={16} />
                Add a zone
              </button>
            </header>
            <div className="zones-files">
              <button className="button quiet compact" onClick={() => setFile("import")}>
                <Icon name="upload" size={16} />
                Import
              </button>
              {zones.length > 0 && (
                <button className="button quiet compact" onClick={() => setFile("export")}>
                  <Icon name="download" size={16} />
                  Export
                </button>
              )}
            </div>
            {file === "import" && (
              <ImportZones
                zones={zones}
                taken={[...published, ...zones].map((z) => z.zoneId)}
                policy={policy}
                onAdd={addAll}
                onClose={() => setFile(null)}
              />
            )}
            {file === "export" && <ExportZones zones={zones} onClose={() => setFile(null)} />}
            {zones.length === 0 ? (
              <Empty icon="map" title="No zones yet">
                Move the map to the place, then add one. Or import places from a map program or a list.
              </Empty>
            ) : (
              <ul className="zone-list">
                {zones.map((z, i) => (
                  <li key={z.zoneId}>
                    <button autoFocus={z.zoneId === left} onClick={() => choose(i)}>
                      <Icon name={z.corners ? "shape" : "circle"} />
                      <span>
                        <strong>{z.name}</strong>
                        <span className="sub">
                          {sizeText(z)}
                          {z.siteKey && ", with a site screen"}
                        </span>
                      </span>
                      {unpublished.has(z.zoneId) && <Badge tone="info">Not published</Badge>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <Crossed pairs={crossed} />
          </>
        )}
      </div>
      <GridMap
        zones={zones}
        chosen={zone ? chosen : null}
        unpublished={unpublished}
        gridStep={policy.gridStep}
        look={look}
        tip={zone && (zone.corners ? "Click a crossing outside the shape to stretch it there, or a corner to take it away" : "Click the map to move the centre")}
        onChoose={choose}
        onPlace={place}
        onView={(centre) => void (view.current = centre)}
      />
    </main>
  );
}

// Zones that stand in each other's way, so that the admin can change them before anybody is
// refused, or worse, reads as absent.
const SHOWN = 3;

function Crossed({ pairs }: { pairs: Crossing[] }) {
  if (pairs.length === 0) return null;
  const more = pairs.length - SHOWN;
  return (
    <Note tone="wait">
      <strong>{pairs.length === 1 ? `${pairs[0].a.name} and ${pairs[0].b.name} cross` : `${pairs.length} pairs of zones cross`}</strong>
      {pairs.length > 1 && (
        <ul className="crossed">
          {pairs.slice(0, SHOWN).map(({ a, b }) => (
            <li key={`${a.zoneId} ${b.zoneId}`}>
              {a.name} and {b.name}
            </li>
          ))}
          {more > 0 && <li>and {more} more</li>}
        </ul>
      )}
      <p className="small">
        A thin piece is left over between them, so a phone that answered about one refuses the other.
        {pairs.some((c) => c.forOthers) && " To another organisation that reads as “no proof”, even about somebody who was there."} Give a place one
        zone, or let one hold all of the other.
      </p>
    </Note>
  );
}

function CircleFields(props: { zone: RegisteredZone; policy: Policy; onPlace: (lat: number, lon: number) => { lat: number; lon: number }; onRadius: (metres: number) => void }) {
  const { zone, policy, onPlace, onRadius } = props;
  return (
    <>
      <div className="field">
        <label htmlFor="zone-radius">Radius in metres</label>
        <NumberField
          id="zone-radius"
          value={zone.radiusMetres}
          min={policy.minRadiusMetres}
          max={MAX_CIRCLE_METRES}
          step={50}
          onTake={(typed) => {
            const radius = Math.round(Math.max(policy.minRadiusMetres, Math.min(MAX_CIRCLE_METRES, typed)));
            onRadius(radius);
            return radius;
          }}
        />
        <p className="quiet small">
          From {metres(policy.minRadiusMetres)} to {metres(MAX_CIRCLE_METRES)}. A larger area has to be a shape.
        </p>
      </div>
      <div className="field zone-centre">
        <div>
          <label htmlFor="zone-lat">Latitude</label>
          <NumberField id="zone-lat" value={zone.lat} step={policy.gridStep / 1e6} onTake={(lat) => onPlace(lat, zone.lon).lat} />
        </div>
        <div>
          <label htmlFor="zone-lon">Longitude</label>
          <NumberField id="zone-lon" value={zone.lon} step={policy.gridStep / 1e6} onTake={(lon) => onPlace(zone.lat, lon).lon} />
        </div>
      </div>
    </>
  );
}

// The site's own screen. With one linked, having been inside counts only with the code it
// showed at the time.
function SiteKey({ zone, screens, onChange }: { zone: RegisteredZone; screens: SiteScreen[]; onChange: (siteKey: string | undefined) => void }) {
  const { siteKey } = zone;
  return (
    <div className="field">
      <label htmlFor="zone-site">Site screen</label>
      <select id="zone-site" value={siteKey ?? ""} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">None</option>
        {siteKey && !screens.some((s) => s.publicKey === siteKey) && <option value={siteKey}>The one linked now</option>}
        {screens.map((s) => (
          <option key={s.publicKey} value={s.publicKey}>
            {s.name}
          </option>
        ))}
      </select>
      {siteKey ? (
        <p className="quiet small">
          Its key is <Fingerprint of={siteKey} />. Check that the screen itself shows the same. A proof of being inside then counts only with a code
          scanned from it.
        </p>
      ) : (
        <p className="quiet small">
          For proof that someone was really there, open <Link to="/site">Site screen</Link> on a tablet at the place, then pick it here.
        </p>
      )}
    </div>
  );
}
