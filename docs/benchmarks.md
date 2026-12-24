# Circuit benchmarks

Measured with `npm run bench -- 7` on 2026-12-23.

Machine: 13th Gen Intel(R) Core(TM) i3-1315U (8 threads), win32 10.0.26300, Node v25.2.0

Proof system: Groth16 on BN254 (snarkjs 0.8).

| Measure | Where a phone was (geofence) | Counted once (headcount) |
|---|---|---|
| Constraints | 3,590 | 7,912 |
| Public / private inputs | 34 / 24 | 34 / 55 |
| Prove (median of 7) | 309 ms | 451 ms |
| Verify (median of 7) | 7 ms | 7 ms |
| Proof size | 256 bytes raw (2 G1 + 1 G2 points); 721 as JSON | 256 bytes raw (2 G1 + 1 G2 points); 721 as JSON |
| Proving key (zkey) | 2,286 KB | 4,630 KB |
| Circuit WASM | 2,309 KB | 2,611 KB |

Sealing a full batch of 1,024 readings (Poseidon leaves and Merkle tree) takes 375 ms.

These times are for Node.js on a laptop. A phone in a browser is typically several times
slower. To measure one, open the phone screen on it and choose "How fast is this phone?" on
the Records tab.

The proving keys come from a single-contributor development setup. They are fine for
tests and demos, not for production (see README).
