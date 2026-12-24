// Minimal typings for the untyped ZK libraries this project uses.

declare module "circomlibjs" {
  type FieldElement = Uint8Array;
  export interface Poseidon {
    (inputs: (bigint | number | FieldElement)[]): FieldElement;
    F: { toObject(e: FieldElement): bigint; e(v: bigint | number | string): FieldElement };
  }
  export function buildPoseidon(curve: "bn128" | "bls12381"): Promise<Poseidon>;
}

declare module "snarkjs" {
  export type Groth16Proof = {
    pi_a: string[];
    pi_b: string[][];
    pi_c: string[];
    protocol: string;
    curve: string;
  };
  export type PublicSignals = string[];
  type Logger = { info?: (...a: unknown[]) => void; debug?: (...a: unknown[]) => void } | undefined;
  export const groth16: {
    fullProve(
      input: Record<string, unknown>,
      wasmFile: string | Uint8Array,
      zkeyFile: string | Uint8Array,
      logger?: Logger,
      witnessOptions?: { memorySize?: number }, // in pages of 64 KB; 0 means the default, 32,767
    ): Promise<{ proof: Groth16Proof; publicSignals: PublicSignals }>;
    verify(vkey: object, publicSignals: PublicSignals, proof: Groth16Proof, logger?: Logger): Promise<boolean>;
  };
  export const wtns: {
    calculate(input: Record<string, unknown>, wasmFile: string, out: string | { type: "mem" }): Promise<void>;
  };
  export const powersOfTau: {
    newAccumulator(curve: unknown, power: number, fileName: string, logger?: Logger): Promise<unknown>;
    contribute(oldPtau: string, newPtau: string, name: string, entropy: string, logger?: Logger): Promise<unknown>;
    preparePhase2(oldPtau: string, newPtau: string, logger?: Logger): Promise<unknown>;
  };
  export const zKey: {
    newZKey(r1cs: string, ptau: string, zkey: string, logger?: Logger): Promise<unknown>;
    contribute(oldZkey: string, newZkey: string, name: string, entropy: string, logger?: Logger): Promise<unknown>;
    exportVerificationKey(zkey: string, logger?: Logger): Promise<object>;
  };
  export const curves: {
    getCurveFromName(name: string, options?: { singleThread?: boolean }): Promise<{ terminate(): Promise<void> }>;
  };
  export const r1cs: {
    info(r1csFile: string, logger?: Logger): Promise<{ nConstraints: number; nPubInputs: number; nPrvInputs: number; nOutputs: number; nVars: number }>;
  };
}
