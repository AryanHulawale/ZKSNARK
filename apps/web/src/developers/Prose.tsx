// Draws the texts of the API's description (prose.ts).

import { blocksOf, spansOf, type Span } from "./prose.ts";

const Spans = ({ spans }: { spans: readonly Span[] }) => spans.map(({ text, code }, i) => (code ? <code key={i}>{text}</code> : text));

export const Line = ({ text }: { text: string }) => <Spans spans={spansOf(text)} />;

export function Prose({ text }: { text: string }) {
  return (
    <div className="api-prose">
      {blocksOf(text).map((block, i) => {
        if (block.is === "code") {
          return (
            <pre key={i} className="code-text" tabIndex={0}>
              <code>{block.text}</code>
            </pre>
          );
        }
        if (block.is === "text") {
          return (
            <p key={i}>
              <Spans spans={block.spans} />
            </p>
          );
        }
        return (
          <ul key={i}>
            {block.items.map((spans, j) => (
              <li key={j}>
                <Spans spans={spans} />
              </li>
            ))}
          </ul>
        );
      })}
    </div>
  );
}
