// The Poseidon hash over BN254's scalar field, exactly as circomlib's circuits compute it
// (test/poseidon.test.ts compares the two). Only for 1, 2 or 4 numbers, which is all the
// circuits hash.
//
// Each round adds constants, raises numbers to the fifth power (all of them in the first
// and last four rounds, only the first number in between), and mixes them with a matrix.

import { CONSTANTS } from "./poseidonConstants.ts";

export const FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;

const FULL_ROUNDS = 8;
const PARTIAL_ROUNDS: Record<number, number> = { 1: 56, 2: 57, 4: 60 }; // by how many numbers are hashed

type Setting = { width: number; rounds: number; add: bigint[]; mix: bigint[] };
const settings = new Map<number, Setting>();

function settingFor(size: number): Setting {
  const known = settings.get(size);
  if (known) return known;
  const constants = Object.hasOwn(CONSTANTS, size) ? CONSTANTS[size] : undefined;
  if (!constants) throw new RangeError(`can't hash ${size} numbers, only 1, 2 or 4`);
  const parse = (hex: string) => (hex.match(/.{64}/g) ?? []).map((digits) => BigInt(`0x${digits}`));
  const setting = { width: size + 1, rounds: FULL_ROUNDS + PARTIAL_ROUNDS[size], add: parse(constants.add), mix: parse(constants.mix) };
  settings.set(size, setting);
  return setting;
}

const fifthPower = (n: bigint) => {
  const square = (n * n) % FIELD;
  return (((square * square) % FIELD) * n) % FIELD;
};

export function poseidon(inputs: readonly bigint[]): bigint {
  const { width, rounds, add, mix } = settingFor(inputs.length);
  for (const n of inputs) if (n < 0n || n >= FIELD) throw new RangeError("a number to hash is outside the field");
  let state = [0n, ...inputs];
  for (let round = 0; round < rounds; round += 1) {
    const full = round < FULL_ROUNDS / 2 || round >= rounds - FULL_ROUNDS / 2;
    for (let i = 0; i < width; i += 1) {
      const n = state[i] + add[round * width + i];
      state[i] = full || i === 0 ? fifthPower(n) : n;
    }
    const mixed: bigint[] = [];
    for (let i = 0; i < width; i += 1) {
      let sum = 0n;
      for (let j = 0; j < width; j += 1) sum += mix[i * width + j] * state[j];
      mixed.push(sum % FIELD);
    }
    state = mixed;
  }
  return state[0];
}
