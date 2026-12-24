// Circuit parameters shared by every package. Changing one means recompiling the
// circuits and redoing the setup (npm run build).

// Merkle depth: must match Geofence(10, 8) in circuits/geofence.circom.
// 2^10 = 1,024 readings in a batch.
export const TREE_DEPTH = 10;

// The tree of every batch in a headcount: must match Headcount(10, 15, 8) in
// circuits/headcount.circom. 2^15 = 32,768 batches.
export const ENTRIES_DEPTH = 15;
