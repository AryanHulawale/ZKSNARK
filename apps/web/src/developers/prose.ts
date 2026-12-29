// The little of Markdown that the API's description is written in: paragraphs, lists, code
// between lines, and code in a line.

export type Span = { text: string; code?: true };
export type Block = { is: "text"; spans: Span[] } | { is: "list"; items: Span[][] } | { is: "code"; text: string };

export const spansOf = (text: string): Span[] => text.split(/`([^`]+)`/).flatMap((part, i): Span[] => (part === "" ? [] : i % 2 === 1 ? [{ text: part, code: true }] : [{ text: part }]));

export function blocksOf(markdown: string): Block[] {
  return markdown.split(/^```\n([\s\S]*?)\n```$/m).flatMap((part, i): Block[] => {
    if (i % 2 === 1) return [{ is: "code", text: part }];
    const paragraphs = part.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    return paragraphs.map((p) => (p.startsWith("- ") ? { is: "list", items: p.split(/^- /m).slice(1).map((item) => spansOf(item.trim())) } : { is: "text", spans: spansOf(p) }));
  });
}
