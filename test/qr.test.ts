// QR codes, checked against values printed in the standard (ISO/IEC 18004) and read back by
// a decoder written only for this test.

import { test } from "node:test";
import assert from "node:assert/strict";
import { errorCorrection, formatBits, qrCode, versionBits } from "../apps/web/src/shared/qr.ts";

const bin = (n: number, length: number) => n.toString(2).padStart(length, "0");

test("the parts match the standard's own examples", () => {
  // Annex I: the symbol for "01234567", version 1-M.
  const data = [0x10, 0x20, 0x0c, 0x56, 0x61, 0x80, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11];
  assert.deepEqual(errorCorrection(data, 10), [0xa5, 0x24, 0xd4, 0xc1, 0xed, 0x36, 0xc7, 0x87, 0x2c, 0x55]);
  // Annex C: the format information of level M with each mask.
  const formats = ["101010000010010", "101000100100101", "101111001111100", "101101101001011", "100010111111001", "100000011001110", "100111110010111", "100101010100000"];
  assert.deepEqual(formats.map((_, mask) => bin(formatBits(mask), 15)), formats);
  // Annex D: the version information of versions 7 to 10.
  const versions = ["000111110010010100", "001000010110111100", "001001101010011001", "001010010011010011"];
  assert.deepEqual(versions.map((_, i) => bin(versionBits(7 + i), 18)), versions);
});

// ---- a decoder ----

const [EXP, LOG] = [[] as number[], [] as number[]];
for (let i = 0, x = 1; i < 255; i += 1) {
  [EXP[i], LOG[x]] = [x, i];
  x = x * 2 >= 256 ? (x * 2) ^ 0x11d : x * 2;
}
const times = (a: number, b: number) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

// [data codewords, error correction codewords] of each block at level M, from table 9.
const BLOCKS: Record<number, [number, number][]> = {
  1: [[16, 10]], 2: [[28, 16]], 3: [[44, 26]], 4: [[32, 18], [32, 18]], 5: [[43, 24], [43, 24]],
  6: Array(4).fill([27, 16]), 7: Array(4).fill([31, 18]), 8: [[38, 22], [38, 22], [39, 22], [39, 22]],
  9: [[36, 22], [36, 22], [36, 22], [37, 22], [37, 22]], 10: [[43, 26], [43, 26], [43, 26], [43, 26], [44, 26]],
};
const ALIGNED: Record<number, number[]> = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };
const MASKS = [
  (r: number, c: number) => (r + c) % 2 === 0, (r: number) => r % 2 === 0, (_: number, c: number) => c % 3 === 0, (r: number, c: number) => (r + c) % 3 === 0,
  (r: number, c: number) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r: number, c: number) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r: number, c: number) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r: number, c: number) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function read(m: boolean[][]): { version: number; text: string } {
  const n = m.length;
  const version = (n - 17) / 4;
  // Finder patterns, with their light border, and the timing pattern.
  const FINDER = ["1111111", "1000001", "1011101", "1011101", "1011101", "1000001", "1111111"];
  for (const [top, left] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
    FINDER.forEach((row, r) => assert.equal(m[top + r].slice(left, left + 7).map(Number).join(""), row));
    for (let i = -1; i <= 7; i += 1) for (const [r, c] of [[top - 1, left + i], [top + 7, left + i], [top + i, left - 1], [top + i, left + 7]]) assert.ok(!m[r]?.[c]);
  }
  for (let i = 8; i < n - 8; i += 1) assert.deepEqual([m[6][i], m[i][6]], [i % 2 === 0, i % 2 === 0]);
  // Which modules hold no data.
  const taken = m.map((row, r) => row.map((_, c) => r === 6 || c === 6 || (r < 9 && c < 9) || (r < 9 && c >= n - 8) || (r >= n - 8 && c < 9)));
  for (const r of ALIGNED[version]) for (const c of ALIGNED[version]) {
    if ((r === 6 && c === 6) || (r === 6 && c === n - 7) || (r === n - 7 && c === 6)) continue;
    assert.equal(m.slice(r - 2, r + 3).map((row) => row.slice(c - 2, c + 3).map(Number).join("")).join(" "), "11111 10001 10101 10001 11111");
    for (let i = -2; i <= 2; i += 1) for (let j = -2; j <= 2; j += 1) taken[r + i][c + j] = true;
  }
  if (version >= 7) {
    const [right, below] = [[] as boolean[], [] as boolean[]];
    for (let i = 17; i >= 0; i -= 1) {
      const [a, b] = [Math.floor(i / 3), n - 11 + (i % 3)];
      right.push(m[a][b]);
      below.push(m[b][a]);
      taken[a][b] = taken[b][a] = true;
    }
    for (const copy of [right, below]) assert.equal(copy.map(Number).join(""), bin(versionBits(version), 18));
  }
  // The format, both copies, highest bit first.
  const first = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]].map(([r, c]) => Number(m[r][c])).join("");
  const second = [...[1, 2, 3, 4, 5, 6, 7].map((i) => m[n - i][8]), ...[8, 7, 6, 5, 4, 3, 2, 1].map((i) => m[8][n - i])].map(Number).join("");
  assert.equal(first, second);
  assert.equal(m[n - 8][8], true, "the module that is always dark");
  const mask = MASKS.findIndex((_, i) => bin(formatBits(i), 15) === first);
  assert.ok(mask >= 0, "level M");
  // The codewords, two columns at a time, up and down, from the right.
  const bits: number[] = [];
  let up = true;
  for (let c = n - 1; c > 0; c -= 2) {
    if (c === 6) c -= 1;
    for (let i = 0; i < n; i += 1) for (const col of [c, c - 1]) {
      const r = up ? n - 1 - i : i;
      if (!taken[r][col]) bits.push(Number(m[r][col] !== MASKS[mask](r, col)));
    }
    up = !up;
  }
  const words = Array.from({ length: Math.floor(bits.length / 8) }, (_, i) => parseInt(bits.slice(8 * i, 8 * i + 8).join(""), 2));
  const blocks = BLOCKS[version].map(([data, ec]) => ({ data, ec, words: [] as number[] }));
  assert.equal(words.length, blocks.reduce((sum, b) => sum + b.data + b.ec, 0));
  for (let i = 0; i < 50; i += 1) for (const b of blocks) if (i < b.data) b.words.push(words.shift()!);
  for (let i = 0; i < 30; i += 1) for (const b of blocks) if (i < b.ec) b.words.push(words.shift()!);
  for (const b of blocks) for (let i = 0; i < b.ec; i += 1) assert.equal(b.words.reduce((sum, w) => times(sum, EXP[i]) ^ w, 0), 0, "an error in a block");
  // The text, as bytes.
  const stream = blocks.flatMap((b) => b.words.slice(0, b.data)).map((w) => bin(w, 8)).join("");
  assert.equal(stream.slice(0, 4), "0100");
  const wide = version < 10 ? 8 : 16;
  const length = parseInt(stream.slice(4, 4 + wide), 2);
  const bytes = Array.from({ length }, (_, i) => parseInt(stream.slice(4 + wide + 8 * i, 12 + wide + 8 * i), 2));
  return { version, text: new TextDecoder().decode(new Uint8Array(bytes)) };
}

test("a code reads back as the text it was made from, at every size", () => {
  const largest = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213]; // bytes that fit at level M, from table 7
  for (const [i, bytes] of largest.entries()) {
    const text = Array.from({ length: bytes }, (_, k) => String.fromCharCode(33 + ((k * 37 + i) % 90))).join("");
    assert.deepEqual(read(qrCode(text)), { version: i + 1, text });
    if (i > 0) assert.equal(read(qrCode(text.slice(0, largest[i - 1] + 1))).version, i + 1);
  }
  assert.equal(read(qrCode("https://192.168.1.5:3000/phone#site=कक्षा")).text, "https://192.168.1.5:3000/phone#site=कक्षा");
  assert.throws(() => qrCode("x".repeat(214)), /too long/);
});
