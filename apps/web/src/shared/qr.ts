// QR codes, for links a phone's camera opens: text as bytes, at error correction level M,
// in versions 1 to 10, which hold up to 213 bytes. Follows ISO/IEC 18004.

const EC_CODEWORDS = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26]; // in each block, for versions 1 to 10
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5];

const bit = (n: number, i: number) => ((n >>> i) & 1) === 1;

// The modules, row by row: true is dark. Leave four light ones around it.
export function qrCode(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const version = EC_CODEWORDS.findIndex((_, i) => dataLength(i + 1) - (i + 1 < 10 ? 2 : 3) >= bytes.length) + 1;
  if (version === 0) throw new RangeError("the text is too long for a QR code");
  const codewords = withErrorCorrection(dataCodewords(bytes, version), version);
  let best: { modules: boolean[][]; penalty: number } | undefined;
  for (let mask = 0; mask < 8; mask += 1) {
    const modules = draw(version, codewords, mask);
    const penalty = penaltyOf(modules);
    if (!best || penalty < best.penalty) best = { modules, penalty };
  }
  return best!.modules;
}

// ---------------- the codewords ----------------

// Codewords in a symbol of this version, data and error correction together.
function totalLength(version: number): number {
  let modules = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const n = alignedAt(version).length;
    modules -= (25 * n - 10) * n - 55;
  }
  return Math.floor((version >= 7 ? modules - 36 : modules) / 8);
}

const dataLength = (version: number) => totalLength(version) - EC_CODEWORDS[version - 1] * BLOCKS[version - 1];

function dataCodewords(bytes: Uint8Array, version: number): number[] {
  const room = dataLength(version);
  const byte = (n: number) => n.toString(2).padStart(8, "0");
  const length = bytes.length.toString(2).padStart(version < 10 ? 8 : 16, "0");
  let bits = `0100${length}${Array.from(bytes, byte).join("")}`;
  bits += "0".repeat(Math.min(4, 8 * room - bits.length));
  bits = bits.padEnd(Math.ceil(bits.length / 8) * 8, "0");
  const data = bits.match(/.{8}/g)!.map((b) => parseInt(b, 2));
  for (let i = 0; data.length < room; i += 1) data.push(i % 2 === 0 ? 0xec : 0x11);
  return data;
}

// Cut into blocks, each with error correction of its own, and dealt out in turn.
function withErrorCorrection(data: number[], version: number): number[] {
  const count = BLOCKS[version - 1];
  const short = Math.floor(data.length / count);
  const shorter = count - (data.length % count); // the first blocks are one codeword shorter
  let from = 0;
  const blocks = Array.from({ length: count }, (_, i) => {
    const block = data.slice(from, (from += short + (i < shorter ? 0 : 1)));
    return { data: block, ec: errorCorrection(block, EC_CODEWORDS[version - 1]) };
  });
  const dealt = (part: "data" | "ec", length: number) =>
    Array.from({ length }, (_, i) => blocks.flatMap((b) => (i < b[part].length ? [b[part][i]] : []))).flat();
  return [...dealt("data", short + 1), ...dealt("ec", EC_CODEWORDS[version - 1])];
}

// Reed-Solomon over GF(256) with the polynomial 0x11d: the remainder of the data divided by
// (x - 1)(x - 2)(x - 4)...
export function errorCorrection(data: readonly number[], length: number): number[] {
  const divisor = [...Array<number>(length - 1).fill(0), 1];
  for (let i = 0, root = 1; i < length; i += 1, root = multiply(root, 2)) {
    for (let j = 0; j < length; j += 1) divisor[j] = multiply(divisor[j], root) ^ (divisor[j + 1] ?? 0);
  }
  const rest = Array<number>(length).fill(0);
  for (const d of data) {
    const factor = d ^ rest.shift()!;
    rest.push(0);
    for (let j = 0; j < length; j += 1) rest[j] ^= multiply(divisor[j], factor);
  }
  return rest;
}

function multiply(a: number, b: number): number {
  let product = 0;
  for (let i = 7; i >= 0; i -= 1) product = (product << 1) ^ (bit(product, 7) ? 0x11d : 0) ^ (bit(b, i) ? a : 0);
  return product;
}

// ---------------- the drawing ----------------

// A number followed by the remainder of its division, so that a reader can correct it.
function withRemainder(n: number, bits: number, polynomial: number): number {
  let rest = n;
  for (let i = 0; i < bits; i += 1) rest = (rest << 1) ^ (bit(rest, bits - 1) ? polynomial : 0);
  return (n << bits) | rest;
}

export const formatBits = (mask: number) => withRemainder(mask, 10, 0x537) ^ 0x5412; // level M is 00
export const versionBits = (version: number) => withRemainder(version, 12, 0x1f25);

// The rows, and columns, that alignment patterns are centred on.
function alignedAt(version: number): number[] {
  if (version === 1) return [];
  const last = 4 * version + 10;
  return version < 7 ? [6, last] : [6, (6 + last) / 2, last];
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function draw(version: number, codewords: number[], mask: number): boolean[][] {
  const size = 4 * version + 17;
  const modules = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const fixed = modules.map((row) => [...row]); // what isn't data
  const set = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y][x] = dark;
    fixed[y][x] = true;
  };
  const rings = (cx: number, cy: number, radius: number, light: number[]) => {
    for (let y = -radius; y <= radius; y += 1) {
      for (let x = -radius; x <= radius; x += 1) set(cx + x, cy + y, !light.includes(Math.max(Math.abs(x), Math.abs(y))));
    }
  };

  for (let i = 0; i < size; i += 1) [set(6, i, i % 2 === 0), set(i, 6, i % 2 === 0)];
  for (const [x, y] of [[3, 3], [size - 4, 3], [3, size - 4]]) rings(x, y, 4, [2, 4]);
  const aligned = alignedAt(version);
  for (const x of aligned) for (const y of aligned) if (!fixed[y][x] || (x > 8 && x < size - 9) || (y > 8 && y < size - 9)) rings(x, y, 2, [1]);

  const format = formatBits(mask);
  for (let i = 0; i < 15; i += 1) {
    set(8, i < 6 ? i : i < 8 ? i + 1 : size - 15 + i, bit(format, i));
    set(i < 8 ? size - 1 - i : i === 8 ? 7 : 14 - i, 8, bit(format, i));
  }
  set(8, size - 8, true);
  if (version >= 7) {
    for (let i = 0; i < 18; i += 1) {
      const [a, b] = [size - 11 + (i % 3), Math.floor(i / 3)];
      [set(a, b, bit(versionBits(version), i)), set(b, a, bit(versionBits(version), i))];
    }
  }

  // The data goes up and down in pairs of columns from the right, past the timing column.
  let next = 0;
  for (let right = size - 1; right > 0; right -= right === 8 ? 3 : 2) {
    const upward = ((right + (right < 6 ? 1 : 0)) / 2) % 2 === ((size - 1) / 2) % 2;
    for (let i = 0; i < size; i += 1) {
      for (const x of [right, right - 1]) {
        const y = upward ? size - 1 - i : i;
        if (fixed[y][x]) continue;
        const dark = next < 8 * codewords.length && bit(codewords[next >>> 3], 7 - (next & 7));
        modules[y][x] = dark !== MASKS[mask](x, y);
        next += 1;
      }
    }
  }
  return modules;
}

// How hard a code would be to read, by the standard's four rules: long runs, square
// blocks, anything like a finder pattern, and more of one colour than the other.
function penaltyOf(modules: boolean[][]): number {
  const size = modules.length;
  const rows = modules.map((row) => row.map(Number).join(""));
  const columns = modules.map((_, x) => modules.map((row) => Number(row[x])).join(""));
  let penalty = 0;
  for (const line of [...rows, ...columns]) {
    for (const run of line.match(/0{5,}|1{5,}/g) ?? []) penalty += run.length - 2;
    penalty += 40 * (line.match(/(?=10111010000|00001011101)/g)?.length ?? 0);
  }
  for (let y = 1; y < size; y += 1) {
    for (let x = 1; x < size; x += 1) {
      const m = modules[y][x];
      if (m === modules[y - 1][x] && m === modules[y][x - 1] && m === modules[y - 1][x - 1]) penalty += 3;
    }
  }
  const dark = rows.join("").replaceAll("0", "").length / size ** 2;
  return penalty + 10 * Math.floor(Math.abs(dark - 0.5) * 20);
}
