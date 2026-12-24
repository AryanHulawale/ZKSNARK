// Entries of the audit log, newest first. Each shows the start of its own hash and of the
// one it follows, so the chain can be seen.

import { useState } from "react";
import type { AuditEntry } from "#core/audit.ts";
import type { RegisteredZone } from "#core/registry.ts";
import { entryText } from "./auditText.ts";
import { dayClock } from "./format.ts";

const PAGE = 25;

type Props = { entries: AuditEntry[]; nameOf: (verifierId: string) => string; zones: RegisteredZone[]; broken?: number[] };

export function AuditList({ entries, nameOf, zones, broken = [] }: Props) {
  const [shown, setShown] = useState(PAGE);
  return (
    <>
      <div className="table-scroll">
        <table className="table audit">
          <thead>
            <tr>
              <th scope="col">Entry</th>
              <th scope="col">When</th>
              <th scope="col">What happened</th>
              <th scope="col" className="follows">
                Follows
              </th>
              <th scope="col">Hash</th>
            </tr>
          </thead>
          <tbody>
            {entries.slice(0, shown).map((e) => (
              <tr key={e.seq} className={broken.includes(e.seq) ? "broken" : undefined}>
                <td className="numbers">{e.seq}</td>
                <td className="numbers nowrap">{dayClock(e.time)}</td>
                <td className="what">{entryText(e, nameOf, zones)}</td>
                <td className="id quiet follows">{e.prevHash.slice(0, 8) || "nothing"}</td>
                <td className="id">{e.hash.slice(0, 8)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {entries.length > shown && (
        <div className="card-foot">
          <button className="text-button" onClick={() => setShown(shown + 4 * PAGE)}>
            Show older entries
          </button>
        </div>
      )}
    </>
  );
}
