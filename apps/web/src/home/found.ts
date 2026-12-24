// What the attack lab found, as the start page quotes it. test/web.test.ts checks every
// number against the lab's results, which are too much to load on this page.

export const FOUND = {
  phones: 100,
  questions: 30, // that the attacker asks about each phone
  needed: [15, 19], // questions that place nine phones in ten within 50 m, if any circle may be asked about
  anyCircle: 0.5, // m: how far off the best guess typically ends, at most
  zonesOnly: 11,
  queryGuard: [91, 95],
  onRealTraces: [95, 104],
};
