// What came of checking one's own part of the server's log. If the server changed its log,
// the two heads it signed can be saved: anybody can check that both signatures are its own.

import type { LogReading } from "#core/log.ts";
import { isAlarming, readingText } from "./auditText.ts";
import { saveFile } from "./files.ts";
import { Icon } from "./Icon.tsx";
import { Note } from "./ui.tsx";

export function LogCheck({ reading, whose }: { reading: LogReading; whose: string }) {
  const { key, heads, problem } = reading;
  const alarming = isAlarming(reading);
  const evidence = heads && JSON.stringify({ about: "Two heads of one QueryGuard server's log, both signed by it. The later log doesn't begin with the earlier one.", key, heads }, null, 2);
  return (
    <Note
      tone={alarming ? "bad" : problem ? "wait" : "good"}
      alert={alarming}
      actions={
        evidence && (
          <button className="button secondary compact" onClick={() => saveFile("queryguard-changed-log.json", evidence)}>
            <Icon name="download" size={16} />
            Save both signatures
          </button>
        )
      }
    >
      {readingText(reading, whose)}
    </Note>
  );
}
