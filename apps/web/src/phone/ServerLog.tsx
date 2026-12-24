// The other side of "What left this phone": what the server wrote down about it. The phone
// reads it every few minutes, and each time this opens.

import { useEffect, useState } from "react";
import { entryText } from "../shared/auditText.ts";
import { LogCheck } from "../shared/LogCheck.tsx";
import { Card, Empty } from "../shared/ui.tsx";
import type { PhoneEngine, Snapshot } from "./engine.ts";
import { LedgerTime } from "./PhoneApp.tsx";

const PAGE = 10;

export function ServerLog({ s, engine }: { s: Snapshot; engine: PhoneEngine }) {
  const [shown, setShown] = useState(PAGE);
  useEffect(() => void engine.readLog(), [engine]);
  const { registry } = s.rules;
  const reading = s.serverLog;
  const nameOf = (verifierId: string) => registry?.verifiers.find((v) => v.verifierId === verifierId)?.name ?? verifierId;
  return (
    <Card
      title="What the server wrote down"
      about="Who asked, and what came of it. The server signs this log as it grows, so it can't change what it says about you without this phone noticing."
      flush
      foot={
        reading &&
        reading.entries.length > shown && (
          <button className="text-button" onClick={() => setShown(shown + 5 * PAGE)}>
            Show older entries
          </button>
        )
      }
    >
      {reading && (
        <div className="ledger-check">
          <LogCheck reading={reading} whose="this phone was asked" />
        </div>
      )}
      {!reading || reading.entries.length === 0 ? (
        <Empty icon="log" title={reading ? "Nothing about this phone yet" : "Not read yet"}>
          {!registry && "This phone can check the log once it has the admin's rules."}
        </Empty>
      ) : (
        <ol className="rows ledger unmarked">
          {reading.entries.slice(0, shown).map((entry) => (
            <li key={entry.seq} className={reading.wrong.includes(entry.seq) ? "broken" : undefined}>
              <LedgerTime at={entry.time} />
              <span>{entryText(entry, nameOf, registry?.zones ?? [], true)}</span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
