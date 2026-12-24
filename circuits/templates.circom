pragma circom 2.1.6;

// What both circuits are built from: a leaf's place in a Merkle tree, and whether a
// reading was inside an area at a time.
//
// Units (see packages/core/src/geo.ts):
//   lat, lon, cLat, cLon : offset micro-degrees, each < 2^29
//   kLat, kLon           : micrometres per micro-degree at the zone centre, < 2^17
//   r                    : radius in micrometres, < 2^40 (about 1,100 km)
//   t, tStart, tEnd      : Unix seconds, < 2^40
//   a, b                 : an edge's direction, in centimetres, plus 2^21
//   c                    : where the edge lies, plus 2^68
//
// Only what the prover makes up is range-checked here: lat, lon and t. Everything else is
// public, and whoever checks a proof works those numbers out for itself from the question
// and the registered zone (packages/core/src/circuit.ts), so they are in range by
// construction. A checker that took them from the prover would have to check them.

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/bitify.circom";

template MerkleRoot(depth) {
    signal input leaf;
    signal input pathElements[depth];
    signal input pathIndices[depth];
    signal output root;

    signal node[depth + 1];
    signal left[depth];
    signal right[depth];
    component hash[depth];

    node[0] <== leaf;
    for (var i = 0; i < depth; i++) {
        // each index must be a bit: 0 = current node is on the left
        pathIndices[i] * (pathIndices[i] - 1) === 0;
        left[i] <== node[i] + pathIndices[i] * (pathElements[i] - node[i]);
        right[i] <== pathElements[i] + node[i] - left[i];
        hash[i] = Poseidon(2);
        hash[i].inputs[0] <== left[i];
        hash[i].inputs[1] <== right[i];
        node[i + 1] <== hash[i].out;
    }
    root <== node[depth];
}

// The root of the batch that holds this reading. The reading's numbers are range-checked,
// so field wrap-around can't fake a small distance or an early time.
template Reading(depth) {
    signal input lat;
    signal input lon;
    signal input t;
    signal input salt;
    signal input pathElements[depth];
    signal input pathIndices[depth];
    signal output root;

    component latBits = Num2Bits(29);
    latBits.in <== lat;
    component lonBits = Num2Bits(29);
    lonBits.in <== lon;
    component tBits = Num2Bits(40);
    tBits.in <== t;

    component leaf = Poseidon(4);
    leaf.inputs[0] <== lat;
    leaf.inputs[1] <== lon;
    leaf.inputs[2] <== t;
    leaf.inputs[3] <== salt;

    component tree = MerkleRoot(depth);
    tree.leaf <== leaf.out;
    for (var i = 0; i < depth; i++) {
        tree.pathElements[i] <== pathElements[i];
        tree.pathIndices[i] <== pathIndices[i];
    }
    root <== tree.root;
}

// 1 if the point is in the area, 0 if it isn't: inside the circle, and on the inner side
// of every edge. An edge of zeros has everything on its inner side, so a plain circle has
// only those.
//
// Bounds: |dLat * kLat| < 2^46, so dx^2 + dy^2 < 2^93 and r^2 < 2^80; and
// |a * dx + b * dy| < 2^21 * 2^47 = 2^68. All far below the field size.
template InArea(edges) {
    signal input lat;
    signal input lon;
    signal input cLat;
    signal input cLon;
    signal input kLat;
    signal input kLon;
    signal input r;
    signal input a[edges];
    signal input b[edges];
    signal input c[edges];
    signal output out;

    signal dy <== (lat - cLat) * kLat;
    signal dx <== (lon - cLon) * kLon;
    signal dy2 <== dy * dy;
    signal dx2 <== dx * dx;
    signal r2 <== r * r;
    component inCircle = LessEqThan(96);
    inCircle.in[0] <== dx2 + dy2;
    inCircle.in[1] <== r2;

    signal ax[edges];
    signal by[edges];
    component within[edges];
    signal all[edges + 1];
    all[0] <== inCircle.out;
    for (var i = 0; i < edges; i++) {
        ax[i] <== (a[i] - (1 << 21)) * dx;
        by[i] <== (b[i] - (1 << 21)) * dy;
        within[i] = LessEqThan(70);
        within[i].in[0] <== ax[i] + by[i] + (1 << 68);
        within[i].in[1] <== c[i];
        all[i + 1] <== all[i] * within[i].out;
    }
    out <== all[edges];
}

// tStart <= t <= tEnd.
template InWindow() {
    signal input t;
    signal input tStart;
    signal input tEnd;

    component afterStart = LessEqThan(40);
    afterStart.in[0] <== tStart;
    afterStart.in[1] <== t;
    afterStart.out === 1;

    component beforeEnd = LessEqThan(40);
    beforeEnd.in[0] <== t;
    beforeEnd.in[1] <== tEnd;
    beforeEnd.out === 1;
}
