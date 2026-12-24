// The server's audit log, as far as it is about this verifier, and what this browser found
// when it checked that.

import type { LogReading } from "#core/log.ts";
import type { RegisteredZone } from "#core/registry.ts";
import { AuditList } from "../shared/AuditList.tsx";
import { LogCheck } from "../shared/LogCheck.tsx";
import { Card, Empty, Note } from "../shared/ui.tsx";

export function History({ name, zones, reading, problem }: { name: string; zones: RegisteredZone[]; reading: LogReading | null; problem: string | null }) {
  return (
    <>
      {problem && <Note tone="bad">{problem}</Note>}
      {reading && <LogCheck reading={reading} whose="you asked" />}
      {reading && (
        <Card flush>
          {reading.entries.length === 0 ? (
            <Empty icon="log" title="Nothing about you yet">
              It starts when a phone's owner lets you ask.
            </Empty>
          ) : (
            <AuditList entries={reading.entries} nameOf={() => name} zones={zones} broken={reading.wrong} />
          )}
        </Card>
      )}
    </>
  );
}
