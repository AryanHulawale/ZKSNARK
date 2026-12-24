// What the "Go to" box finds for a few letters: names that begin with them first, then
// names with a word that does, then whatever has them anywhere.

export type Place = { to: string; name: string; within?: string; what?: string };

function rank({ name, within = "", what = "" }: Place, wanted: string): number {
  const [n, w] = [name.toLowerCase(), within.toLowerCase()];
  if (n.startsWith(wanted)) return 0;
  if (n.split(" ").some((word) => word.startsWith(wanted))) return 1;
  if (w.startsWith(wanted) || `${w} ${n}`.includes(wanted)) return 2;
  if (n.includes(wanted)) return 3;
  return what.toLowerCase().includes(wanted) ? 4 : 5;
}

export function find<P extends Place>(places: readonly P[], typed: string): P[] {
  const wanted = typed.trim().toLowerCase().replace(/\s+/g, " ");
  if (!wanted) return [...places];
  return places
    .map((place, i) => ({ place, i, rank: rank(place, wanted) }))
    .filter((r) => r.rank < 5)
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((r) => r.place);
}
