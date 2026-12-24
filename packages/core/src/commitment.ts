// Batches and signed commitments.
//
// The phone groups its readings into a batch, gives every sample a fresh random salt,
// builds the Poseidon Merkle tree, runs the integrity checks over the readings, and signs
// (deviceId, root, tFrom, tTo, integrity counts, witness). Only that signed commitment
// leaves the phone. The samples and salts stay on the device and are needed later to
// answer questions about that batch. So does a site code the phone scanned: the witness is
// a salted hash of it, or random if there was none (siteCode.ts).

import { hashLeaf, buildTree, type Sample, type Tree } from "./merkle.ts";
import { TREE_DEPTH } from "./params.ts";
import { randomFieldElement } from "./bytes.ts";
import { verifySignature, type DeviceKeys } from "./device.ts";
import type { Point } from "./geo.ts";
import { checkReadings, integrityLine, type Integrity } from "./integrity.ts";
import { blankWitness, sealCode, type SealedCode, type SiteCode } from "./siteCode.ts";

// An encoded point, as the GPS gave it, and its time in Unix seconds. `at` is the
// remembered place it is sealed at instead, if the phone is in one (places.ts). The rest
// feeds the integrity checks and isn't hashed: the fix's accuracy in metres, whether it
// came from the simulator, and whether the motion sensor says the phone has lain still
// since the reading before.
export type Reading = Point & { t: number; at?: Point; accuracy?: number; simulated?: boolean; still?: boolean };

// The longest time one batch may cover, in seconds. The server refuses more.
export const MAX_BATCH_SECONDS = 3600;

export type Batch = { samples: Sample[]; tree: Tree; tFrom: number; tTo: number; integrity: Integrity; witness: string; code?: SealedCode };

export type Commitment = { deviceId: string; root: string; tFrom: number; tTo: number; integrity: Integrity; witness: string };
export type SignedCommitment = Commitment & { signature: string };

// `previous` is the last reading of the batch before, so the step into this batch is
// checked too, and `rest` the one the phone had come to rest at; `clockOff` says the phone's
// clock was off when it sealed; `code` is a site code scanned while it was being filled.
type SealOptions = { previous?: Reading; rest?: Reading; clockOff?: boolean; code?: SiteCode };

export async function makeBatch(readings: Reading[], options: SealOptions = {}): Promise<Batch> {
  if (readings.length === 0) throw new RangeError("a batch needs at least one reading");
  const samples: Sample[] = readings.map((r) => {
    const { lat, lon } = r.at ?? r;
    return { lat, lon, t: BigInt(r.t), salt: randomFieldElement() };
  });
  const tree = buildTree(samples.map(hashLeaf), TREE_DEPTH);
  const times = readings.map((r) => r.t);
  const integrity = checkReadings(readings, options.previous, options.clockOff, options.rest);
  const batch = { samples, tree, tFrom: Math.min(...times), tTo: Math.max(...times), integrity };
  return options.code ? { ...batch, ...(await sealCode(options.code)) } : { ...batch, witness: blankWitness() };
}

// The exact text a device signs. The prefix keeps a commitment signature from ever
// being valid for another kind of message.
export function commitmentMessage(c: Commitment): string {
  return ["queryguard/commitment/v3", c.deviceId, c.root, c.tFrom, c.tTo, integrityLine(c.integrity), c.witness].join("\n");
}

export async function signCommitment(keys: DeviceKeys, batch: Batch): Promise<SignedCommitment> {
  const { tFrom, tTo, integrity, witness } = batch;
  const c: Commitment = { deviceId: keys.deviceId, root: batch.tree.root.toString(), tFrom, tTo, integrity, witness };
  return { ...c, signature: await keys.sign(commitmentMessage(c)) };
}

export function verifyCommitment(publicKey: string, c: SignedCommitment): Promise<boolean> {
  return verifySignature(publicKey, commitmentMessage(c), c.signature);
}
