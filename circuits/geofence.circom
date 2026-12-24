pragma circom 2.1.6;

// QueryGuard's proof about one phone.
//
// Proves: "one of the location readings I committed to earlier (Merkle root) was inside
// this area (inside = 1), or outside it (inside = 0), at a time t with tStart <= t <= tEnd",
// bound to the verifier's nonce, without revealing lat, lon, t or which reading.
//
// The area is a circle (cLat, cLon, r) cut by up to 8 straight edges, which makes any
// convex shape with up to 8 corners.

include "templates.circom";

template Geofence(depth, edges) {
    // ---- public: the committed batch, the question and its freshness nonce ----
    signal input root;
    signal input nonce;
    signal input inside;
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

    // ---- private: the reading and where it sits in the batch ----
    signal input lat;
    signal input lon;
    signal input t;
    signal input salt;
    signal input pathElements[depth];
    signal input pathIndices[depth];

    // 1. The reading is in the batch committed in advance.
    component reading = Reading(depth);
    reading.lat <== lat;
    reading.lon <== lon;
    reading.t <== t;
    reading.salt <== salt;
    for (var i = 0; i < depth; i++) {
        reading.pathElements[i] <== pathElements[i];
        reading.pathIndices[i] <== pathIndices[i];
    }
    reading.root === root;

    // 2. It is on the side of the area the question asks about.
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
    area.out === inside;

    // 3. Its time is in the window.
    component window = InWindow();
    window.t <== t;
    window.tStart <== tStart;
    window.tEnd <== tEnd;

    // 4. Use the nonce in a constraint so the proof is explicitly tied to this question
    //    (Groth16 already binds every public input; this keeps it robust to optimisers).
    signal nonceSquared <== nonce * nonce;
}

// Depth 10 = 1,024 readings in a batch (about 2.8 hours at one every 10 s).
component main {public [root, nonce, inside, cLat, cLon, kLat, kLon, r, tStart, tEnd, a, b, c]} = Geofence(10, 8);
