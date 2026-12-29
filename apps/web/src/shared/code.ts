// A program's text in pieces, so that its comments, its strings and its language's own words
// can be told apart by their colour.

export type Language = "js" | "python" | "shell" | "json";
export type Piece = { text: string; is?: "comment" | "string" | "word" };

const STRING = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/.source;
const RULES: Record<Language, { comment?: string; string: string; words: string }> = {
  js: { comment: String.raw`\/\/.*`, string: STRING, words: "async await const else for from if import let new of return" },
  python: { comment: "#.*", string: `"""[\\s\\S]*?"""|${STRING}`, words: "abs and as def for from if import in not or return with False True None" },
  shell: { comment: "^#.*", string: STRING, words: "" },
  json: { string: STRING, words: "true false null" },
};

export function piecesOf(text: string, language: Language): Piece[] {
  const { comment = "(?!)", string, words } = RULES[language];
  const pattern = new RegExp(`(?<comment>${comment})|(?<string>${string})|\\b(?<word>${words.replaceAll(" ", "|") || "(?!)"})\\b`, "gm");
  const pieces: Piece[] = [];
  let at = 0;
  for (const found of text.matchAll(pattern)) {
    if (found.index > at) pieces.push({ text: text.slice(at, found.index) });
    const { comment, string } = found.groups!;
    pieces.push({ text: found[0], is: comment !== undefined ? "comment" : string !== undefined ? "string" : "word" });
    at = found.index + found[0].length;
  }
  if (at < text.length) pieces.push({ text: text.slice(at) });
  return pieces;
}
