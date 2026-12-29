// Tables as CSV files, the way spreadsheets write and read them.

// A spreadsheet takes a cell that starts with one of these for a formula, and a name or a
// phone's id may. The mark in front makes it text, and is taken off again when read.
const FORMULA = /^[=+\-@\t\r]/;

function cell(value: string | number): string {
  if (typeof value === "number") return String(value);
  const safe = FORMULA.test(value) ? `'${value}` : value;
  return /[",;\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export const csvText = (rows: readonly (readonly (string | number)[])[]): string => rows.map((row) => `${row.map(cell).join(",")}\r\n`).join("");

// The rows of a file, without the empty ones. Programs set to some languages put semicolons
// between cells, and a table that was copied has tabs: whichever comes first is taken.
export function readCsv(text: string): string[][] {
  return rowsOf(text).map(({ cells }) => cells);
}

function rowsOf(text: string): { line: number; cells: string[] }[] {
  const source = text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
  const between = separatorOf(source);
  const rows: { line: number; cells: string[] }[] = [];
  let [cells, start, line]: [string[], number, number] = [[], 1, 1];
  const end = () => {
    if (cells.some((c) => c.trim() !== "")) rows.push({ line: start, cells: cells.map((c) => (/^'[=+\-@\t]/.test(c) ? c.slice(1) : c)) });
    cells = [];
  };
  for (let at = 0; at < source.length; ) {
    let value = "";
    if (source[at] === '"') {
      // It ends at a quote that stands alone: two in a row are one that belongs to the text.
      let close = at + 1;
      while (close < source.length && !(source[close] === '"' && source[close + 1] !== '"')) close += source[close] === '"' ? 2 : 1;
      value = source.slice(at + 1, close).replaceAll('""', '"');
      at = close + 1;
    }
    while (at < source.length && source[at] !== between && source[at] !== "\n") value += source[at++];
    cells.push(value);
    line += value.split("\n").length - 1;
    if (source[at] === between) {
      at += 1;
      if (at < source.length && source[at] !== "\n") continue;
      cells.push(""); // the row ends with an empty cell
    }
    end();
    at += 1;
    line += 1;
    start = line;
  }
  return rows;
}

function separatorOf(source: string): string {
  const head = source.slice(0, source.indexOf("\n") < 0 ? undefined : source.indexOf("\n")).replace(/"[^"]*"/g, "");
  return /[,;\t]/.exec(head)?.[0] ?? ",";
}

// ---------------- with a line of headings ----------------

const plain = (heading: string) => heading.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// The rows by column, each found by any of the names it goes by. A column that isn't there
// is `missing`, and empty in every row.
export function readTable<K extends string>(text: string, columns: Record<K, readonly string[]>): { rows: (Record<K, string> & { line: number })[]; missing: K[] } {
  const [head, ...rows] = rowsOf(text);
  const headings = (head?.cells ?? []).map(plain);
  const names = Object.keys(columns) as K[];
  const places = names.map((name) => headings.findIndex((h) => columns[name].includes(h)));
  return {
    rows: rows.map(({ line, cells }) => {
      const row = Object.fromEntries(names.map((name, i) => [name, (cells[places[i]] ?? "").trim()])) as Record<K, string>;
      return { line, ...row };
    }),
    missing: names.filter((_, i) => places[i] < 0),
  };
}
