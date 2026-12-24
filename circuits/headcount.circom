pragma circom 2.1.6;

// QueryGuard's proof for an anonymous headcount.
//
// The verifier asks how many phones were inside an area during a window. The server lists
// every batch that counts for it, each as Poseidon(member, batch root), in one Merkle
// tree, where member = Poseidon(secret) is what a phone registered. A phone proves:
//   "I know the secret behind one of these entries, and a reading in that entry's batch
//    was inside this area at a time t with tStart <= t <= tEnd",
// without revealing which entry, so not which phone either.
//
// nullifier = Poseidon(secret, headcountId) comes out the same however often a phone
// proves, and different for every headcount: each phone counts once, and nobody can tell
// that the same phone was counted in two.

include "templates.circom";

template Headcount(depth, entriesDepth, edges) {
    // ---- public: the headcount and this phone's one mark in it ----
    signal input entriesRoot;
    signal input headcountId;
    signal input nullifier;
    signal input cLat;
    signal input cLon;
    signal input kLat;
    signal input kLon;
    signal input r;
    signal input tStart;
    signal input tEnd;
    signal input a[edges];
    signal input b[edges];
    signal input c[edges];

    // ---- private: who, the reading, and where both sit ----
    signal input secret;
    signal input lat;
    signal input lon;
    signal input t;
    signal input salt;
    signal input pathElements[depth];
    signal input pathIndices[depth];
    signal input entryElements[entriesDepth];
    signal input entryIndices[entriesDepth];

    // 1. The reading is in a batch, and that batch is this phone's entry in the headcount.
    component reading = Reading(depth);
    reading.lat <== lat;
    reading.lon <== lon;
    reading.t <== t;
    reading.salt <== salt;
    for (var i = 0; i < depth; i++) {
        reading.pathElements[i] <== pathElements[i];
        reading.pathIndices[i] <== pathIndices[i];
    }

    component member = Poseidon(1);
    member.inputs[0] <== secret;

    component entry = Poseidon(2);
    entry.inputs[0] <== member.out;
    entry.inputs[1] <== reading.root;

    component entries = MerkleRoot(entriesDepth);
    entries.leaf <== entry.out;
    for (var i = 0; i < entriesDepth; i++) {
        entries.pathElements[i] <== entryElements[i];
        entries.pathIndices[i] <== entryIndices[i];
    }
    entries.root === entriesRoot;

    // 2. One mark for each phone in each headcount.
    component mark = Poseidon(2);
    mark.inputs[0] <== secret;
    mark.inputs[1] <== headcountId;
    mark.out === nullifier;

    // 3. The reading is inside the area, in the window.
    component area = InArea(edges);
    area.lat <== lat;
    area.lon <== lon;
    area.cLat <== cLat;
    area.cLon <== cLon;
    area.kLat <== kLat;
    area.kLon <== kLon;
    area.r <== r;
    for (var i = 0; i < edges; i++) {
        area.a[i] <== a[i];
        area.b[i] <== b[i];
        area.c[i] <== c[i];
    }
    area.out === 1;

    component window = InWindow();
    window.t <== t;
    window.tStart <== tStart;
    window.tEnd <== tEnd;
}

// Depth 15 = 32,768 batches in one headcount.
component main {public [entriesRoot, headcountId, nullifier, cLat, cLon, kLat, kLon, r, tStart, tEnd, a, b, c]} = Headcount(10, 15, 8);
