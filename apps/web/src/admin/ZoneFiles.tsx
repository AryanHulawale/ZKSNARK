// Zones in and out of files: from a map program or a list, and back.

import { useState } from "react";
import { idFrom } from "#core/draft.ts";
import { sameShape } from "#core/geo.ts";
import type { Policy, RegisteredZone } from "#core/registry.ts";
import { zonesFromFile, zonesToCsv, zonesToGeoJson, type Found, type FoundZone } from "#core/zoneFiles.ts";
import { Dialog } from "../shared/Dialog.tsx";
import { FileBox, openFile, type Opened } from "../shared/FilePick.tsx";
import { saveFile } from "../shared/files.ts";
import { plural, sizeText } from "../shared/format.ts";
import { describe } from "../shared/http.ts";
import { Icon } from "../shared/Icon.tsx";
import { Note } from "../shared/ui.tsx";

const MANY = 5; // problems told one by one

export function ImportZones(props: { zones: RegisteredZone[]; taken: string[]; policy: Policy; onAdd: (zones: RegisteredZone[]) => void; onClose: () => void }) {
  const { zones, taken, policy, onAdd, onClose } = props;
  const [opened, setOpened] = useState<(Opened & Found) | null>(null);
  const [without, setWithout] = useState<ReadonlySet<number>>(new Set()); // places in the file that aren't to be added
  const [problem, setProblem] = useState<string | null>(null);

  const isThere = ({ area }: FoundZone, i: number) => zones.some((z) => sameShape(z, area)) || opened!.zones.slice(0, i).some((z) => sameShape(z.area, area));
  async function take(file: File) {
    setProblem(null);
    try {
      const read = await openFile(file);
      setOpened({ ...read, ...zonesFromFile(read.text, policy) });
      setWithout(new Set());
    } catch (error) {
      setOpened(null);
      setProblem(describe(error));
    }
  }

  const adding = opened?.zones.filter((z, i) => !without.has(i) && !isThere(z, i)) ?? [];
  function add() {
    const ids = [...taken];
    onAdd(
      adding.map(({ name, area }) => {
        const zoneId = idFrom(name, ids, "zone");
        ids.push(zoneId);
        return { zoneId, name, ...area };
      }),
    );
  }

  const boxText = "A GeoJSON file from a map program, or a CSV list with the columns name, latitude, longitude and radius.";
  return (
    <Dialog
      title="Import zones"
      onClose={onClose}
      foot={
        opened && (
          <>
            <button className="button secondary" onClick={() => setOpened(null)}>
              Another file
            </button>
            <button className="button" disabled={adding.length === 0} onClick={add}>
              Add {plural(adding.length, "zone")}
            </button>
          </>
        )
      }
    >
      {problem && <Note tone="bad">{problem}</Note>}
      {!opened ? (
        <FileBox icon="map" title="Open a file with places" accept=".geojson,.json,.csv,.txt,application/geo+json,application/json,text/csv" onTake={(file) => void take(file)}>
          {boxText}
        </FileBox>
      ) : (
        <>
          {opened.zones.length > 0 && (
            <p className="quiet">
              Each place becomes the smallest zone on the grid that holds all of it, so whoever is there can prove it. You can still change them before you
              publish.
            </p>
          )}
          <ul className="import-list">
            {opened.zones.map((zone, i) => {
              const there = isThere(zone, i);
              return (
                <li key={i}>
                  <label>
                    <input
                      type="checkbox"
                      checked={!there && !without.has(i)}
                      disabled={there}
                      onChange={() => setWithout((now) => new Set(now.has(i) ? [...now].filter((n) => n !== i) : [...now, i]))}
                    />
                    <span>
                      <strong>{zone.name}</strong>
                      <span className="sub">{there ? "There is a zone just like it already" : aboutFound(zone)}</span>
                    </span>
                    <Icon name={zone.area.corners ? "shape" : "circle"} />
                  </label>
                </li>
              );
            })}
          </ul>
          <Problems of={opened} />
        </>
      )}
    </Dialog>
  );
}

function aboutFound({ area, grew, filled }: FoundZone): string {
  const larger = grew < 1.1 ? "" : `, ${grew < 10 ? grew.toFixed(1) : Math.round(grew)} times as large as in the file`;
  return `${sizeText(area)}${larger}${filled ? ", with its dents and holes filled in" : ""}`;
}

function Problems({ of: { name, problems, zones } }: { of: Opened & Found }) {
  if (problems.length === 0) return null;
  const more = problems.length - MANY;
  return (
    <Note tone={zones.length > 0 ? "wait" : "bad"}>
      <strong>{zones.length > 0 ? `${plural(problems.length, "place")} in ${name} can't become a zone` : `No zone can be made from ${name}`}</strong>
      <ul className="import-problems">
        {problems.slice(0, MANY).map((p) => (
          <li key={p}>{p}</li>
        ))}
        {more > 0 && <li>and {more} more</li>}
      </ul>
    </Note>
  );
}

export function ExportZones({ zones, onClose }: { zones: RegisteredZone[]; onClose: () => void }) {
  const shapes = zones.filter((z) => z.corners).length;
  const save = (name: string, text: string, type: string) => {
    saveFile(name, text, type);
    onClose();
  };
  return (
    <Dialog title="Export zones" onClose={onClose}>
      <p className="quiet">As they are here, with your changes that aren't published yet. Both kinds of file can be imported again.</p>
      <div className="export-kinds">
        <button className="button secondary" onClick={() => save("zones.geojson", zonesToGeoJson(zones), "application/geo+json")}>
          <Icon name="map" />
          <span>
            <strong>For map programs</strong>
            <span className="sub">GeoJSON, with all {zones.length}</span>
          </span>
        </button>
        <button className="button secondary" disabled={shapes === zones.length} onClick={() => save("zones.csv", zonesToCsv(zones), "text/csv")}>
          <Icon name="list" />
          <span>
            <strong>For spreadsheets</strong>
            <span className="sub">CSV, {shapes === 0 ? `with all ${zones.length}` : `circles only: it leaves out ${plural(shapes, "shape")}`}</span>
          </span>
        </button>
      </div>
    </Dialog>
  );
}
