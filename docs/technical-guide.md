# QueryGuard: the complete technical guide

Everything technical about this project, in easy words: what it is built from, how the parts fit
together, and how every algorithm works.

You don't need to know any cryptography to start. Each hard idea gets a plain explanation first, then
the exact details, then the file it lives in. If a word is new, look in the [glossary](#25-glossary).

**Part A. The big picture**
1. [The project in one page](#1-the-project-in-one-page)
2. [The architecture](#2-the-architecture)
3. [The tech stack, and why each piece was chosen](#3-the-tech-stack-and-why-each-piece-was-chosen)
4. [The code, folder by folder](#4-the-code-folder-by-folder)
5. [One question, from start to finish](#5-one-question-from-start-to-finish)

**Part B. The algorithms**

6. [All the algorithms in one table](#6-all-the-algorithms-in-one-table)
7. [Turning a place into whole numbers](#7-turning-a-place-into-whole-numbers)
8. [Hashing: SHA-256 and Poseidon](#8-hashing-sha-256-and-poseidon)
9. [Merkle trees: sealing many readings with one number](#9-merkle-trees-sealing-many-readings-with-one-number)
10. [Digital signatures](#10-digital-signatures)
11. [The zero-knowledge proof](#11-the-zero-knowledge-proof)
12. [QueryGuard: stopping many small questions](#12-queryguard-stopping-many-small-questions)
13. [Remembered places](#13-remembered-places)
14. [The trust score: catching fake GPS](#14-the-trust-score-catching-fake-gps)
15. [Site codes](#15-site-codes)
16. [Counting people without knowing who](#16-counting-people-without-knowing-who)
17. [The log nobody can quietly change](#17-the-log-nobody-can-quietly-change)
18. [The smaller algorithms](#18-the-smaller-algorithms)

**Part C. The software**

19. [The server and the database](#19-the-server-and-the-database)
20. [The website](#20-the-website)
21. [The attack lab](#21-the-attack-lab)
22. [Running it: laptop, Docker, Vercel](#22-running-it-laptop-docker-vercel)
23. [How it was built and tested](#23-how-it-was-built-and-tested)
24. [What it can't do](#24-what-it-cant-do)
25. [Glossary](#25-glossary)
26. [Questions you may be asked](#26-questions-you-may-be-asked)

---

# Part A. The big picture

## 1. The project in one page

**The problem.** An employer wants to know whether a worker was at the site. A college wants to know
whether a student was in class. Today the usual way is to share the live location, and that tells far
more than was asked: the home, the hospital visit, the whole day.

**The first idea: prove it without showing it.** The phone keeps its location to itself. When somebody
asks "were you inside this zone between 10 and 11?", the phone sends a **zero-knowledge proof**. That
is a small piece of maths which convinces the other side that the answer is yes, and says nothing
about where in the zone the phone was, or at which minute.

**The second idea: that alone isn't enough.** Suppose you may ask about any circle you like. Ask "in
the north half of the city?", then "in the north-east quarter?", and so on. Each answer is private, but
together they find the phone. In our tests, 15 to 19 questions placed nine phones in ten within 50 m.

**So there is a guard.** **QueryGuard** runs on the phone, in front of the proof maker. It looks at
every question together with the answers given before, and refuses when the answers put together would
give the place away. This is the new part of the project, and the reason for its name.

| Without QueryGuard | With QueryGuard |
|---|---|
| Any circle, as many questions as you like | Only zones an admin has published, a limited number a day |
| The attacker ends up 0.1 m from the phone | The attacker gets stuck, typically 91 m away |

## 2. The architecture

There are four kinds of people or devices, and one server between them.

```
                         +---------------------------+
                         |           ADMIN           |
                         |  draws zones, approves    |
                         |  verifiers, sets limits   |
                         +-------------+-------------+
                                       | signed rules
                                       v
 +--------------------+      +---------------------+      +--------------------+
 |       PHONE        |      |       SERVER        |      |      VERIFIER      |
 |                    |      |                     |      |                    |
 | GPS readings       | seal | keeps the seals     |  ask | asks the question  |
 |   (never leave)    +----->| checks every rule   |<-----+ and signs it       |
 | QueryGuard         |      | checks proofs       |      |                    |
 | proof maker        |<-----+ rates the evidence  +----->| checks the answer  |
 |                    |      | writes a signed log |answer| again, by itself   |
 +---------^----------+      +---------------------+      +--------------------+
           | scans a code
 +---------+----------+
 |    SITE SCREEN     |  optional: a QR code at the place, new every 30 s
 +--------------------+
```

**What each one holds:**

| Who | What it holds | What it never gets |
|---|---|---|
| Phone | GPS readings, its private key, its record of past answers | |
| Server | Signed seals, questions, answers, proofs, the log | The phone's coordinates |
| Verifier | Its private key, the names of its people | The phone's coordinates |
| Admin | The key that signs the rules | The phone's coordinates |

**The main design rule: trust as little as possible.** Every important message is signed by whoever
made it. The phone checks the admin's rules itself. The verifier's browser checks the proof again
itself. So the server is mostly a postman with a rule book. If it lies about an answer, the verifier's
browser notices.

**The layers of the software:**

```
 +------------------------------------------------------------------------+
 | SCREENS          React website: phone, verifier, admin, site, lab, ... |
 +------------------------------------------------------------------------+
 | WAYS IN          HTTP API (Fastify)  |  client for programs  |  hooks  |
 +------------------------------------------------------------------------+
 | THE RULES        packages/core: protocol, QueryGuard, trust score, log |
 |                  the same code runs in the browser and on the server   |
 +------------------------------------------------------------------------+
 | THE MATHS        Circom circuits, snarkjs, Poseidon, WebCrypto         |
 +------------------------------------------------------------------------+
 | STORAGE          SQLite on the server  |  IndexedDB in the browser     |
 +------------------------------------------------------------------------+
```

The third layer matters most. The phone, the server and the verifier have to agree exactly on what
"inside" means, or on how a score is worked out. So that code is written once, in `packages/core`, and
all of them use it.

## 3. The tech stack, and why each piece was chosen

### Languages

| Language | Where | Why |
|---|---|---|
| **TypeScript 5.9** | Website, server, shared rules, scripts | One language for browser and server, so the rules are written once. Types catch mistakes early |
| **Circom 2** | The two proof circuits | A small language made for zero-knowledge circuits |
| **Python 3** | The attack lab | NumPy is good at the maths of many places at once |
| **CSS** | The look of the website | Written by hand, no framework |
| **SQL** | The database | Runs inside the server through SQLite |

### The server

| Piece | What it does | Why this one |
|---|---|---|
| **Node.js** (24 or newer) | Runs the server | It runs TypeScript files directly, so the server needs no build step. It also has SQLite built in |
| **Fastify 5** | Receives web requests | Fast, and checks each request against a schema before our code sees it |
| **SQLite** through `node:sqlite` | The database | One file, nothing to install, and real transactions |

### The website

| Piece | What it does | Why this one |
|---|---|---|
| **React 19** | Draws every screen | Popular and well understood |
| **Vite 8** | Bundles the website, and reloads it while you work | Fast |
| **Leaflet 1.9** | Maps | Small, free, no account needed |
| **Overpass** and **Overpass Mono** | The fonts | Served by our own server, so no font company sees the visitors |
| **IndexedDB** | Storage inside the browser | Can hold keys that can't be read out |
| **Service worker** | Opens the pages without a connection | A phone in a basement still works |

We didn't use a component library, a CSS framework, or a state library. The router and the QR code maker
are small files of our own.

### The cryptography

| Piece | What it does | Why this one |
|---|---|---|
| **circom2** | Compiles the circuits | Runs as WebAssembly, so nobody has to install a compiler |
| **snarkjs 0.8** | Makes and checks the proofs | Works both in the browser and in Node.js |
| **circomlib** | Ready-made circuit parts: Poseidon, "less than" | Widely used. Writing your own is risky |
| **WebCrypto** | Signatures, SHA-256, AES, random numbers | Built into every browser and Node.js. Private keys can be locked in |
| **Poseidon in TypeScript** | The same hash outside the circuit | Our own short version. The library would have added about 5 MB to each phone's download |

### The attack lab

**NumPy** and **SciPy** for the maths, **Matplotlib** for the figures, **pytest** for the tests.

### Running it

**Docker** with **Caddy** (a web server that arranges HTTPS by itself), or **Vercel** for the public
website, with **Supabase** (a hosted PostgreSQL database) for its accounts. **GitHub Actions** can run every check on each push.

### What we chose against

| We could have used | We didn't, because |
|---|---|
| A blockchain | Nothing here needs one. Signatures and a signed log do the job without fees or public data |
| PostgreSQL | SQLite is enough for thousands of phones on one server. All storage goes through one interface, so it can be swapped later |
| PLONK or STARK proofs | Groth16 proofs are the smallest (256 bytes) and quick to check. The price is a [setup step](#the-setup-and-its-weak-spot) |
| Adding random noise to the location | It gets averaged away over many answers, and honest visits stop being provable. The attack lab measured this |

## 4. The code, folder by folder

| Folder | Files | Lines | What is in it |
|---|---|---|---|
| `circuits/` | 3 | 318 | The two proof circuits and their shared parts |
| `packages/core/src/` | 46 | 7,195 | The rules: everything phone, server and verifier share |
| `packages/client/src/` | 8 | 1,215 | A client for other programs |
| `apps/api/src/` | 20 | 2,980 | The server: HTTP, limits, backups, webhooks |
| `apps/web/src/` | 199 | 26,457 | The website |
| `scripts/` | 11 | 669 | Commands: build, admin, backup, benchmark |
| `sim/` | | | The attack lab, in Python |
| `test/` | 77 | 15,380 | The tests in TypeScript |
| `docs/` | | | This guide and the others |

(Counted on 29 December 2026.)

The most important files in `packages/core/src/`:

| File | Job |
|---|---|
| `geo.ts` | Degrees to whole numbers, distances, shapes |
| `poseidon.ts`, `merkle.ts` | The hash and the tree for readings |
| `commitment.ts` | Sealing readings into a signed batch |
| `device.ts` | Keys and signatures |
| `circuit.ts`, `groth16.ts`, `zk.ts` | Feeding the circuits, making and checking proofs |
| `prover.ts` | The phone's side |
| `guard.ts`, `overlap.ts` | **QueryGuard** |
| `places.ts` | Remembered places |
| `integrity.ts` | The trust score and the gate |
| `registry.ts` | The admin's signed rules |
| `siteCode.ts`, `headcount.ts` | Site codes, anonymous counting |
| `audit.ts`, `hashTree.ts`, `log.ts`, `logbook.ts` | The signed log |
| `check.ts`, `receipt.ts` | The verifier's own check, and receipts |
| `server.ts`, `store.ts` | The server's rules and its database |

## 5. One question, from start to finish

**Before anybody asks**

1. The **admin** publishes rules: "College campus" is a zone, "Attendance office" may ask, at most 10
   questions a day. The admin's key signs the whole document.
2. The **phone** makes a key pair, registers its public half, and its owner allows the attendance office
   to ask.
3. The phone takes a GPS reading **every 10 seconds**. **Once a minute** it seals the new readings: it
   turns them into one number (a Merkle root), signs it, and sends only that. The server stores it with
   a serial number.

**The question**

4. The **verifier** asks: "Was this phone in College campus between 10:00 and 11:00?" Its browser signs
   the question and adds a random number, the **nonce**.
5. The **server** checks the rules (approved? allowed by the owner? daily limit?) and puts the question
   in the phone's inbox.

**The answer**

6. The **phone** looks in its inbox every 4 seconds. **QueryGuard** decides: allow, widen to a larger
   zone, or refuse.
7. If allowed, the phone picks a sealed batch from *before* the question that has a reading in the zone
   and the time, and makes a **proof**. On a laptop that takes about a third of a second.
8. The **server** checks the proof, then works out the **trust score** of the batch behind it.
9. The **verifier's browser** checks all of it again: the signatures, the zone, the proof, the score.
10. The screen says one of these:

| Result | Meaning |
|---|---|
| **Proved** | The phone was there, and the evidence is good |
| **Denied** | The proof holds, but the evidence looks bad (for example, the position jumped) |
| **Refused** | QueryGuard said no, because of its limits |
| **No proof** | Not there, or the owner didn't want to say. Nobody can tell which |

The order matters. The seal in step 3 comes **before** the question in step 4. So a phone can't look at the question first and then make up a location that fits.

---

# Part B. The algorithms

## 6. All the algorithms in one table

| Algorithm | Used for | File |
|---|---|---|
| Fixed-point encoding | GPS degrees to whole numbers | `geo.ts` |
| Equirectangular projection | Distance on a small flat map | `geo.ts` |
| Haversine formula | Distance on the round earth, for the jump check | `geo.ts` |
| Half-plane test | Is a point inside a shape with corners? | `geo.ts`, `templates.circom` |
| Convex hull (Andrew's monotone chain) | Cleaning up a drawn shape | `geo.ts` |
| Poseidon hash | Hashing inside the circuit | `poseidon.ts` |
| SHA-256 | All other hashing | `bytes.ts` |
| Merkle tree | Sealing readings; headcount lists | `merkle.ts` |
| ECDSA on P-256 | Signatures | `device.ts` |
| Groth16 on BN254 | The zero-knowledge proof | `groth16.ts` |
| Scan-line area measuring | The overlap limit | `overlap.ts` |
| Sliding 24-hour count | The daily limit | `guard.ts`, `store.ts` |
| Median of a cluster | Remembered places | `places.ts` |
| Rule-based scoring | The trust score | `integrity.ts` |
| Nullifier | Counting each phone once | `headcount.ts` |
| Hash chain | The log | `audit.ts` |
| Certificate Transparency tree (RFC 9162) | Short proofs about the log | `hashTree.ts` |
| HMAC-SHA-256 | Signing webhooks | `hooks.ts` |
| PBKDF2 and AES-256-GCM | Locked recovery files | `sealed.ts` |
| Token bucket | Limiting requests | `limits.ts` |
| Reed-Solomon codes | QR codes | `qr.ts` |
| Bayesian grid search, entropy | The simulated attacker | `sim/lab/` |

## 7. Turning a place into whole numbers

**The problem.** A circuit has no decimals and no negative numbers. It only knows whole numbers. But
GPS gives something like `19.0772, 72.8775`.

**The trick.** Count in millionths of a degree, and add an offset so that nothing is negative:

```
lat number = round(lat x 1,000,000) +  90,000,000
lon number = round(lon x 1,000,000) + 180,000,000
```

One step is about 11 cm, so rounding moves a point by at most 6 cm. GPS itself is off by metres.

### Distance

The earth is round, but a small piece of it is nearly flat. So we measure on a flat map around the
centre of the zone. This is the **equirectangular projection**:

```
dy = (lat number - centre lat) x kLat        kLat, kLon = how many micrometres
dx = (lon number - centre lon) x kLon        one step is, at this latitude

inside the circle, if   dx² + dy² <= r²
```

There is no square root, because comparing squares gives the same answer and is far cheaper in a
circuit. `kLon` is smaller than `kLat` away from the equator, because the lines of longitude come
closer together there.

**Worked example,** calculated with the project's own code. A zone of 200 m around `19.076, 72.877`
in Mumbai, and a phone at `19.0772, 72.8775`:

| Step | Value |
|---|---|
| Centre as numbers | 109,076,000 and 252,877,000 |
| Phone as numbers | 109,077,200 and 252,877,500 |
| kLat, kLon | 110,693 and 105,244 |
| dy = 1,200 × 110,693 | 132,831,600 µm = 132.8 m |
| dx = 500 × 105,244 | 52,622,000 µm = 52.6 m |
| Distance | 142.9 m, so **inside** |

The haversine formula, which treats the earth as a ball, gives 143.4 m. Half a metre apart: far less
than the GPS error.

### Shapes with corners

A zone can also have 3 to 8 corners. Imagine walking around it with the inside always on your left. A
point is inside if it is on your left **along every edge**. Each edge is one check:

```
a·dx + b·dy <= c
```

The whole shape is a circle around it, cut by up to 8 straight lines. That works only for shapes
without dents (**convex** shapes). If somebody draws one with a dent, **Andrew's monotone chain**
algorithm finds its outer outline: sort the corners from west to east, walk along them, and drop every
corner where you would turn the wrong way.

## 8. Hashing: SHA-256 and Poseidon

A **hash** is a fingerprint of data. The same data always gives the same fingerprint, a tiny change
gives a completely different one, and you can't get from the fingerprint back to the data.

We use two:

| | SHA-256 | Poseidon |
|---|---|---|
| Good at | Ordinary computers | Zero-knowledge circuits |
| Works on | Bits | Big numbers |
| Cost inside a circuit | Tens of thousands of constraints | A few hundred |
| Used for | Ids, the log, signatures, tokens | Readings, their tree, headcounts |

**How Poseidon works.** It keeps a short row of numbers and repeats three steps:

1. **add** a fixed constant to each number;
2. raise numbers to the **fifth power** (this scrambles them);
3. **mix** them all together with a matrix.

It does this for 8 full rounds, where every number is raised to the fifth power, and 56 to 60 partial
rounds, where only the first one is. All the arithmetic is done modulo one fixed prime number of 254
bits.

`poseidon.ts` hashes 1, 2 or 4 numbers. A test compares it with the version in circomlib, because the
two must agree to the last digit.

## 9. Merkle trees: sealing many readings with one number

**The idea.** Put each reading in an envelope, and seal all the envelopes with one stamp. Later you can
show that one envelope was in the pile, without opening the others.

```
                    ROOT              <- only this leaves the phone
                 /        \
              H12          H34
             /   \        /   \
           L1     L2    L3     L4     <- one leaf per reading
```

- Each **leaf** is `Poseidon(lat, lon, time, salt)`.
- Each number above is the hash of the two below it.
- The top one is the **root**. Change any reading, and the root changes.

**What is the salt for?** It is a big random number for each reading. Without it, somebody could try
every place in the city, hash each, and compare. With it, guessing is hopeless.

**Showing that a reading is in the tree** takes only its neighbours on the way up. For L3 these are L4
and H12. Our tree has 10 levels, so it holds up to 2¹⁰ = 1,024 readings, and the way up is always 10
hashes. Empty places count as 0.

**The seal** (in the code: the *commitment*) is the root, the first and last time, and the counts from
the [trust checks](#14-the-trust-score-catching-fake-gps), signed by the phone. The server takes it
only if:

- it arrives within 10 minutes of the last reading, so nobody writes yesterday's history today (the admin
  can allow later ones for phones without a connection, but they are marked as late and score less);
- it starts after the previous seal ended, so nobody keeps two versions of the same minutes;
- it covers an hour at most, and isn't from the future.

## 10. Digital signatures

A signature shows who wrote a message, and that nobody changed it. The writer has two keys: a
**private** one to sign, which stays secret, and a **public** one to check, which anybody may have.

We use **ECDSA on the curve P-256**, for everybody: phones, verifiers, admin, site screens and the
server's log.

**Why P-256?** Every browser has it, and the secure chips in Android phones and iPhones can hold it. So
an Android app could later keep the key in hardware without changing anything else.

**Private keys can't be read out.** The browser makes them with a flag called *non-extractable*. Our own
code can say "sign this", but can't see the key.

**What exactly is signed?** Always a text that starts with what it is, for example:

```
queryguard/consent/v1
<phone's id>
<verifier's id>
grant
1767000000
```

(One given through an invitation has a `v2` in the first line and a line more.) The first line stops a
trick: a signature made for one kind of message can't be passed off as another.

**An id is a hash of the public key.** So a phone can't pretend to have another phone's id.

## 11. The zero-knowledge proof

### The idea, without maths

Your friend is colour-blind, and holds a red ball and a green ball that look the same to them. You want
to prove that they differ, without saying which is which. The friend hides the balls behind their back,
swaps them or doesn't, and shows them again. You say whether they were swapped. Guessing, you would be
right half the time. After 20 rounds without a mistake, the friend is convinced, and still doesn't know
which one is red.

That is a zero-knowledge proof: it **convinces**, and tells **nothing else**. Ours needs no back and
forth. The phone sends one short message, once.

### What our proof says

> "I know a reading that is in the tree with this root, lies inside this area, and was taken between
> these two times. This proof is for your question, number so-and-so."

| Public: everybody sees it | Private: stays on the phone |
|---|---|
| The root of the sealed batch | Latitude and longitude |
| The zone | The exact time |
| The start and end of the time | The salt |
| The nonce of the question | Which reading it is, and the way up the tree |
| Inside or outside | |

### The circuit

A **circuit** is a list of equations that all have to be true. It isn't a program that runs step by
step. Ours, `circuits/geofence.circom`, checks four things:

1. **The reading is in the tree.** Hash it, climb 10 levels, compare with the root.
2. **It is on the right side of the area.** The circle test, and up to 8 edge tests, all from section 7.
3. **The time is in the window.** `start <= t` and `t <= end`.
4. **It belongs to this question.** The nonce is part of the equations.

That is **3,590 constraints** (single equations of the form A × B = C).

**One trap we had to avoid.** The arithmetic wraps around at the big prime, like a clock after 12. A
cheater could use a giant number that wraps around and seems to be near. So the circuit first checks
that latitude and longitude fit in 29 bits and the time in 40. This is called a **range check**.

### Groth16, step by step

Groth16 is the method that turns "I know numbers that satisfy these equations" into a proof of 256
bytes.

1. **Write the problem as equations** of the form A × B = C. Circom does that.
2. **Bundle them all into one polynomial equation.** If every single equation holds, a certain
   polynomial can be divided by another without a remainder. If even one is wrong, it can't.
3. **Check it at one secret point.** Two different polynomials almost never agree at a random point. So
   one check at a point nobody knows is as good as checking them all.
4. **Do it hidden.** The numbers are placed as points on an **elliptic curve** (BN254), where you can
   add them but not read them. A special operation called a **pairing** lets the checker multiply two
   hidden numbers once, which is just enough to test the equation.
5. **Add randomness.** Two proofs of the same fact look completely different, so they give nothing away.

| Measured on a laptop (Intel i3-1315U) | Geofence | Headcount |
|---|---|---|
| Constraints | 3,590 | 7,912 |
| Time to make a proof | 309 ms | 451 ms |
| Time to check it | 7 ms | 7 ms |
| Size of a proof | 256 bytes | 256 bytes |
| Files the phone downloads, once | 4.6 MB | 7.2 MB |

Checking takes the same short time however large the circuit is. That is the strength of Groth16.

### The setup and its weak spot

Step 3 needs a secret point that nobody knows. Making it is called the **trusted setup**:

1. **Powers of tau:** a part that any circuit can share. Ours is for up to 2¹³ = 8,192 equations.
2. **The circuit's own keys:** a proving key for phones and a checking key for everybody else.

The random numbers used must be thrown away. Whoever kept them could make **false proofs**. (They still
couldn't see anybody's location.) `scripts/build.ts` does the setup on one computer. That is fine for a
demo, but real use needs a **ceremony**, where several people each add randomness. It is then safe as
long as one of them is honest.

### Who works out the public numbers

The checker takes **nothing** from the phone about the zone, the time or the nonce. It works them all
out itself from the question. Otherwise a phone could prove "I was in *some* zone" and pass it off as an
answer about yours. This is in `circuit.ts` and `check.ts`.

## 12. QueryGuard: stopping many small questions

This is the heart of the project (`guard.ts`, `overlap.ts`).

### The attack

Every yes or no halves what is left. A city of 10 × 10 km has a million cells of 10 × 10 m, and 2²⁰ is
about a million, so about 20 questions are enough.

### The order of the checks

QueryGuard goes through these, and stops at the first that fails:

```
 question arrives
   |
   +-- verifier approved, signature right, owner allows it, not expired?   no -> ignored
   +-- asked for a purpose it is approved for?                             no -> ignored
   +-- questions left today?                                               no -> refused
   +-- a registered zone that covers the area asked about?                 no -> refused
   +-- would a yes OR a no place the phone too closely?       try a larger zone, or refuse
   +-- would all organisations together learn too much?      yes -> "no proof"
   |
   v
 ALLOW (this zone)   or   COARSEN (answer for a larger zone)
```

| Defence | How it works | Default |
|---|---|---|
| **Registered zones** | Only zones the admin has published, placed on a grid of about 111 m. A free circle is widened to the smallest zone around it | Smallest zone: 100 m radius |
| **Daily limit** | Questions from one organisation about one phone, in any 24 hours | 10 |
| **Overlap limit** | An organisation's answers, all together, never leave less than a circle of this radius | 100 m |
| **Limit for everybody** | The same for all organisations together, in case they share | 50 m |

### The overlap limit, with a picture

```
      zone A          zone B
     .-------.       .-------.
    /     .---\-----/---.     \         yes to A and yes to B:
   |     |    |#####|    |     |        the phone is in the ##### part,
    \     '---/-----\---'     /         which is much smaller than A or B
     '-------'       '-------'
```

Two answers can also be a yes and a no: then the phone is in what is left of A after taking B away.

**What the algorithm does.** Before each answer it asks: *if I say yes, or if I say no, what is the
smallest area anybody could get by combining that with any of my earlier answers?* If it is smaller than
a circle of 100 m radius (31,416 m²), QueryGuard doesn't answer.

**How it measures the areas.** It cuts the map along horizontal **scan lines**, 64 in each strip between
two corners or circle ends. Along one line, each zone starts at one point and ends at another. Sorting
those points shows which pieces of the line are in which zones. Length times thickness, added up over
all lines, gives the area of every piece. The lines are closer together near the top and bottom of a
circle, because its width changes fastest there.

**Examples from the code.** The phone has said yes to a zone of 200 m radius. Now somebody asks about
another of the same size, further east:

| Centre moved by | Smallest area a yes or no would leave | Decision |
|---|---|---|
| 105 m | As large as a circle of 115 m radius | Allowed |
| 210 m | 120 m | Allowed |
| 316 m | 67 m | **Refused**: below 100 m |

### The most important rule: never look at the real answer

QueryGuard never looks at **where the phone was** when it decides whether to refuse. Suppose it refused
only when the true answer would give too much away. Then the refusal itself would be a clue. We built
such a "peeking" guard in the attack lab to see: 90% of the phones were found too closely. With ours it
was none.

### Why the "everybody" limit stays silent

If two organisations together would learn too much, the phone sends an ordinary "no proof". Saying
"refused, because others asked too" would reveal that others had asked. The price is that an honest
verifier sometimes reads "no proof" about somebody who was there. Giving each site one zone avoids it.

## 13. Remembered places

**The problem the lab found.** GPS wobbles by some metres. A phone lying still near the edge of a zone
says yes on Monday and no on Tuesday. Over many nights, *how often* it says yes shows how near the edge
it is. After two weeks, 11 homes of 60 were narrowed to an area 17 to 63 m wide.

**The fix** (`places.ts`):

1. When a phone stays within **50 m for 3 minutes** (at least 5 readings), take the **median** of those
   readings. That is a remembered place.
2. From then on, every reading within 50 m of it is sealed as exactly that spot.
3. The phone leaves the place only when it is more than **75 m** away. Two different distances stop it
   from flickering between in and out. This is called **hysteresis**.
4. A short stop is forgotten after a day, other places 90 days after the last visit.

Now the same question gets the same answer every night, and there is nothing to average. After the fix,
none of the 60 homes fell below the limit.

**Why the median and not the average?** One wild GPS reading pulls an average away, but hardly moves the
middle value.

## 14. The trust score: catching fake GPS

A proof shows that a sealed reading was in the zone. It can't show that the reading was honest. So the
phone checks its readings while sealing them (`integrity.ts`):

| Check | It counts when | Points lost |
|---|---|---|
| **Jump** | Faster than 70 m/s (250 km/h) between two readings, after allowing for GPS error | 100 |
| **Glide** | The position moves more than 100 m while the motion sensor says the phone lies still | 60 |
| **Too exact** | Claims to be accurate to under 1 m, which phones aren't | 60 |
| **Coarse** | Accuracy worse than 50 m | 30 if half the readings or more, else 10 |
| **Gap** | More than 2 minutes without a reading | 10 each, at most 30 |
| **Clock off** | More than 30 s off the server's clock | 30 |

Start from 100 and subtract. A batch that reached the server late can't score more than 70.

| Score | Level | The gate says |
|---|---|---|
| 80 to 100 | High | **PROCEED:** proved |
| 50 to 79 | Medium | **STEP-UP:** proved only with a fresh good reading, taken after the question |
| 0 to 49 | Low | **DENY:** denied, though the proof is shown |

**Examples:** 5 coarse readings of 6 give 100 − 30 = 70, Medium. One jump gives 0, Low. A few coarse
readings and one gap give 100 − 10 − 10 = 80, still High.

**One bad batch spoils an hour around it.** Otherwise somebody could jump to the site, wait a minute for
the next clean batch, and answer from that one.

Only the counts leave the phone, never the positions. The points are a first guess, and need tuning with
recordings from real phones. In a browser, a changed app could report false counts. An Android app with
Play Integrity could close that gap, and isn't built.

## 15. Site codes

A patient cheater can fake a slow walk to the site. No check on the readings notices that. So a site can
put up a screen that shows a **QR code, new every 30 seconds** (`siteCode.ts`):

1. The code is the screen's **signature** over the zone and the current half minute. Nobody can make one
   without the screen's private key.
2. The phone scans it, and seals a hash of it into its next batch at once. That batch must reach the
   server within 180 seconds.
3. When it answers about that zone, it opens the hash and shows the code.

Batches **without** a code carry a random number in the same place. So the server can't tell from the
seals who has scanned something.

What it can't stop: a friend at the site who sends the code on right away.

## 16. Counting people without knowing who

"How many phones reached the assembly point?" shouldn't need a list of names (`headcount.ts`,
`headcount.circom`).

**The trick is a nullifier:** a stamp that is always the same for one phone in one count, and that
nobody can link to the phone.

```
member    = Poseidon(secret)                 registered with the server once
entry     = Poseidon(member, batch root)     the server lists all entries in a tree
nullifier = Poseidon(secret, headcount id)   sent with the proof
```

The phone proves: *"One of the entries on this list is mine, a reading in it was in the zone, and this
nullifier is made from the same secret."* It doesn't say **which** entry.

- The same phone counting twice gives the same nullifier, so it counts **once**.
- Another headcount gives another nullifier, so nobody can **follow** a phone from one count to the
  next.
- The tree has 15 levels, so up to 32,768 batches fit in.

**More protection around it:**

- Each phone waits for a **random moment** before it answers, and sends no name, key or signature.
- At least **7** phones must be countable.
- Fewer than **5** is shown as "too few".
- The number stays **2 below** the total, because "everybody was there" says something about each one.

## 17. The log nobody can quietly change

The server writes down every question, answer, refusal and change of rules. How do you know that it
doesn't rewrite the past?

**1. A hash chain** (`audit.ts`). Every entry contains the hash of the one before it. Change an old
entry, and every hash after it stops matching.

```
 entry 1  --hash-->  entry 2  --hash-->  entry 3  --hash-->  ...
```

**2. A hash tree over the entries** (`hashTree.ts`), as **Certificate Transparency** does for website
certificates (RFC 9162). With a chain you would have to read everything to check one entry. With a tree,
a few hashes are enough to check that:

- an entry **is in the log** (inclusion proof);
- the log today **begins with** the log of yesterday (consistency proof).

For a million entries, that is about 20 hashes.

**3. A signed head.** At most once a minute the server signs "the log has this many entries, and this
root". If it ever shows two people different logs, they hold two signed statements that can't both be
true.

**Privacy in the log.** A phone appears only as a salted hash. When a phone is erased, the salt is
deleted, and the entry can't be matched to it any more. The chain still holds.

## 18. The smaller algorithms

**Token bucket** (`limits.ts`), against too many requests. Each sender has a bucket of tokens. A request
takes one, and the bucket refills at a steady rate. When it is empty, the answer is 429 with the number
of seconds to wait. Short bursts are fine, constant hammering isn't.

**HMAC-SHA-256** (`hooks.ts`), for webhooks. Server and receiver share a secret. The message is hashed
together with it, so the receiver knows who sent it and that nobody changed it. Messages older than 5
minutes are turned down, so copies are useless.

**Retrying with growing waits** (`hooks.ts`). A webhook that fails is tried again after 5 seconds, 5
minutes, 30 minutes, then hours: nine times in about three days. A system that is down isn't flooded.

**PBKDF2 and AES-256-GCM** (`sealed.ts`), for recovery files. PBKDF2 turns a passphrase into a key by
hashing it 1,000,000 times. For you that is a moment. For somebody trying a billion passphrases it is a
million times more work. AES-GCM then encrypts the file, and notices any change.

**Signing in without telling the password** (`account.ts`). The browser runs the password through PBKDF2,
600,000 times, and makes two values from the result with **HKDF**. One goes to the server as the proof,
which stores only a hash of it. The other never leaves the browser: it locks the user's signing keys
with AES-GCM. The server keeps the locked keys, so the same admin can sign on any computer, and can't
open them itself. The session is a random cookie that scripts can't read. The server keeps only its hash.

**Blocking private addresses** (`post.ts`). A verifier chooses where webhooks go, so it could name a
computer inside the server's own network. That attack is called **SSRF**. The server looks the name up,
refuses private addresses, and connects to exactly the address it checked.

**Invitations** (`invite.ts`). How does a verifier know whose phone it is, if the server must not? Each
person gets a link with a random code behind the `#`. Browsers never send that part to a server. The
phone sends back a hash of the code and its own id. Only the verifier, who knows the codes, can match
it.

**QR codes** (`qr.ts`). Our own maker, after the standard ISO 18004: text to bits, **Reed-Solomon** error
correction so that a dirty code still reads, then eight mask patterns, of which the one with the fewest
confusing areas wins.

**Fitting zones from files** (`zoneFiles.ts`). A GeoJSON file rarely fits our grid and its 8 corners. So
each place becomes the small allowed shape that goes **around** all of it. Nobody who was there is left
out.

**A secret draw** (`prover.ts`). Often several sealed batches would do. Taking the earliest would tell
when the phone arrived. So the phone picks by comparing random salts that only it knows.

**Compare and set** (`keep.ts`), on Vercel. Several copies of the server may work on the same data. A
change is saved only if the version is still the one it was made from. Otherwise the request is done
again on top of the newer one.

---

# Part C. The software

## 19. The server and the database

**The API** is a thin layer (`app.ts`). The path of a request:

```
 request -> token bucket -> schema check -> token or signature -> rule in server.ts
         -> SQLite transaction (change + log entry together) -> JSON answer
```

It describes itself: `/api/openapi.json` lists every address and field in the OpenAPI format, and the
**Developers** page shows the same.

**Who proves who they are, and how:**

| Who | How |
|---|---|
| Somebody with an account | A password, of which the server gets only a derived value, then a cookie |
| Verifier | A token, of which the server stores only a hash, plus a signature on each question |
| Phone and admin | A signature on each request, good for one minute |
| Phone in a headcount | Not at all, on purpose |

**The main tables:**

| Table | Holds |
|---|---|
| `devices` | Phones: id and public key |
| `verifiers` | Accounts, with the hash of the token |
| `registries` | Every edition of the admin's rules |
| `consents` | Who may ask about which phone |
| `commitments` | The sealed batches. **No coordinates** |
| `queries` | Questions and their answers |
| `headcounts`, `members`, `marks` | Anonymous counting |
| `audit`, `log_nodes`, `log_key` | The signed log |
| `hooks`, `deliveries` | Webhooks and what is still to be sent |

**Why transactions matter.** If two requests arrive together, both could see "1 question left" and both
be let through. So checking and changing happen in one transaction: everything, or nothing.

**Safe against crashes.** SQLite runs with a write-ahead log and full syncing. Copies of the database are
made while the server works, and are checked before they are put back.

A test runs a complete question and answer, and then searches every table for the phone's coordinates.
It must find none.

**How much it carries.** On the laptop, with 4,000 simulated phones: 1,066 requests a second, 99% of them
answered within 10 ms, none failed. That was a ten-second run on an empty database.

## 20. The website

One **React** app. The screens:

| Address | For |
|---|---|
| `/phone` | The phone: recording, permissions, answers, private places |
| `/verifier` | Asking, attendance, planned rounds, people, reports |
| `/admin` | Zones, verifiers, limits, publishing, the log |
| `/site` | The screen with the changing QR code |
| `/check` | Checking a receipt |
| `/demo` | A live demo with simulated phones |
| `/industries` | Ready setups for 12 fields of work |
| `/developers` | For programmers |
| `/lab` | The attack lab's results |
| `/connect` | Opening the site on a phone |
| `/account` | Signing in, a new organisation, changing a password |

**How it is made:**

- **Each screen loads when it is first opened**, so the first page is quick.
- **The phone's engine is separate from its screen** (`phone/engine.ts`). It records, seals, polls and
  answers, one task at a time. React only shows its state, so it keeps going while you look at another
  screen.
- **Only one tab may be the phone.** Two would each keep a record of answers, and the limits would
  fail. A browser lock makes sure of that.
- **The record is saved before the answer is sent.** If the page closes in between, it may count an
  answer that nobody got. It never forgets one that somebody did.
- **Without a connection** the phone keeps recording, and a service worker opens the pages.
- **Security:** a strict *Content Security Policy* lets the pages run only our own scripts and send data
  only to our own server.
- **Light and dark**, for phones and computers.

## 21. The attack lab

Claims about privacy are cheap, so we attack our own system and measure (`sim/`).

**How it works.** The attacker is a Python program. It talks to the **real** phone code: the same
QueryGuard as in the website. Only the proof itself is replaced by a stand-in, because that doesn't
change who hears yes or no.

**How the attacker thinks** (`belief.py`):

1. Cut the city into small cells. At first the phone may be in any of them.
2. After each answer, drop the cells that don't fit. If GPS error matters, make them less likely instead.
   That is **Bayesian** reasoning.
3. When few cells are left, cut each in four and go on more finely.
4. The best guess is the middle of what is left.

**Its three strategies** (`attackers.py`):

| Strategy | Idea |
|---|---|
| **Halving** (binary search) | Always cut what is left in half |
| **Trilateration** | Find the distance from one point by trying radii, then from another. GPS itself works with distances too |
| **The most telling question** | Work out the **entropy** of many possible questions, and ask the one whose answer is most uncertain. It teaches most |

**What it found:**

| | Result |
|---|---|
| Any circle allowed | 15 to 19 questions place nine phones in ten within 50 m |
| Registered zones only | Still found, to about 11 m |
| Full QueryGuard | Stuck, typically 91 m away |
| Two organisations that share, without the common limit | 92% of phones placed too closely |
| The same, with it | They get stuck too |
| Honest attendance checks | 100% answered |
| Home visits | 99% answered as asked |
| A courier with 14 stops a day | 66% as asked and 5% for a wider zone. The daily limit stops the rest |

It was also run on 100 moments from **real GPS traces** (Microsoft's GeoLife collection), with nearly the
same results. [attack-lab.md](attack-lab.md) has every number.

**It changed the design.** Remembered places, the limit for everybody, the glide check and the site codes
all exist because the lab found a hole.

## 22. Running it: laptop, Docker, Vercel

| Where | How | Good for |
|---|---|---|
| **Laptop** | `npm start`, then http://localhost:3000 | Trying it, demos |
| **Own server** | Docker, with Caddy for HTTPS | Real use |
| **Vercel** | A push to GitHub deploys it | A public website with accounts |

**What the build does:** compile the circuits, make their keys (a few minutes, once), then bundle the
website.

**Vercel is different.** Its servers start and stop all the time and keep no files. So:

- without an account, the whole server runs **inside the visitor's page** (`apps/web/src/local/`). It is
  the same rules on a store in memory, kept in IndexedDB. A test sends the same requests to this one and
  to the real one, and compares the answers. The live demo always works this way;
- with an account, an **organisation** has a server of its own, kept in a **Supabase** database: one table, with a row for each
  organisation and each user;
- webhooks and client programs don't work there, because nothing keeps running.

**HTTPS is a must for phones.** Browsers give GPS, camera and keys only to secure pages. On a local
network the server can make its own certificate and open a second, secure address for phones.

[operations.md](operations.md) explains settings, backups and monitoring.

## 23. How it was built and tested

It was built in steps, each one working before the next began:

| Step | What was added |
|---|---|
| 1 | The circuit, the Merkle tree, and a first proof |
| 2 and 3 | Phone, server and verifier talking to each other in the browser, with signed batches and permissions |
| 4 | The trust score and the gate |
| 5 | **QueryGuard**: the admin's rules, limits, overlap tracking, the log |
| 6 | The attack lab, then real GPS traces |
| 7 | One React app, a new look, site codes, headcounts, receipts, the signed log |
| 8 | Deployment on Vercel |
| 9 | Ready for real use: backups, limits, teams, industries, webhooks, a client for programs, Docker |
| 10 | Accounts on the public website, and a server that runs inside the page |

**Three kinds of testing:**

1. **Automatic tests.** 919 in TypeScript and 111 in Python. Many run a whole question with a
   real proof.
2. **Breaking it on purpose.** A test that can't fail is worthless. So we put mistakes into the code, one
   at a time ("skip the signature check"), and see whether a test notices. This is called **mutation
   testing**. In the
   latest round there were 650 mistakes. Tests caught 649, and the last one changes nothing: the
   cryptography library already refuses what our own check refuses.
3. **Attacking it,** in the attack lab.

**Test it yourself:**

```powershell
npm test
```

```powershell
npm run lab:test
```

```powershell
npm run bench
```

## 24. What it can't do

Know these before somebody asks:

- **It isn't checked by outsiders.** No independent expert has reviewed the security.
- **The circuit keys come from one computer.** Real use needs a ceremony with several people.
- **Fake GPS isn't fully solved.** A patient fake, on a phone that is carried, gets through. Site codes
  help. An Android app would help more, and isn't built.
- **The phone's page must stay open** to record. That is a limit of browsers.
- **It says which phone, not which person.** Somebody can leave their phone with a friend.
- **"Outside" means outside at some moment,** not all the time.
- **Nobody has tried it on a real phone yet.**
- **It isn't legal advice.** Rules about location at work differ from country to country.

## 25. Glossary

| Word | In easy words |
|---|---|
| **Batch** | About a minute of readings, sealed together |
| **BN254** | The elliptic curve our proofs use |
| **Circuit** | A list of equations that describes what is to be proved |
| **Commitment, seal** | A signed fingerprint of readings, sent before any question |
| **Constraint** | One equation in a circuit |
| **Convex** | A shape without dents |
| **Edition** | One published version of the admin's rules |
| **Entropy** | How uncertain something is. An uncertain answer teaches most |
| **Groth16** | The method that makes our short proofs |
| **Hash** | A fingerprint of data |
| **Merkle root** | One hash that stands for many things |
| **Nonce** | A random number used once, so that old answers can't be used again |
| **Nullifier** | A stamp that shows "already counted", without saying who |
| **Pairing** | An operation on curve points that lets a checker test hidden numbers |
| **Prover, verifier** | Who makes a proof, and who checks it |
| **Replay** | Sending an old message again, to cheat |
| **Salt** | Random data mixed in, so that nobody can guess what was hashed |
| **Service worker** | A small script in the browser that opens pages without a connection |
| **Step-up** | Asking for a fresh reading when the evidence is only so-so |
| **Token** | A long random password for an account |
| **Trusted setup** | The step that makes the proof system's keys |
| **Webhook** | A message from one server to another when something has happened |
| **Zero-knowledge proof** | Convinces you that something is true, and tells you nothing else |

## 26. Questions you may be asked

**Why not just send yes or no?** Because then you have to trust the phone. A proof can be checked.

**Can the server see where I am?** No. It gets hashes, signatures and proofs. It does see when a phone is
connected, and its internet address.

**What is new here? Zero-knowledge location proofs exist.** Yes, they do. What we add is the guard over
**many** questions: the overlap limit, the limit for everybody together, and refusals that give nothing
away. And we measured it with attacks.

**Why do you need a seal before the question?** Otherwise the phone could read the question and then
invent a fitting location.

**Can somebody reuse an old proof?** No. Every question has its own nonce, and the proof is tied to it.

**Can two verifiers work together?** They can share answers, but the phone also counts what it has told
everybody, and stops at a common limit.

**What if somebody fakes their GPS?** Crude fakes (jumps, impossible accuracy, moving while lying still)
are caught. Patient ones aren't, unless the site uses a code screen.

**Why no blockchain?** Nobody here needs one. The signed log gives the same "you can't change the past",
without fees and without publishing anything.

**How long does a proof take?** About 0.3 seconds on a laptop, and 7 milliseconds to check. A phone is
usually several times slower. We haven't measured one.

**Where can I read more?**

- [protocol.md](protocol.md): every message, rule and number
- [attack-lab.md](attack-lab.md): the attacks and their results
- [website.md](website.md): every screen
- [operations.md](operations.md): running a server
- [research.md](research.md): the papers and products behind the design
