# QueryGuard: zero-knowledge location proofs

The software for *Privacy-Preserving Spatial Verification via Zero-Knowledge and QueryGuard*
(DJSCE IT IPD 2026-27).

A phone can prove **"I was inside this zone during this time window"** without revealing where
it actually was. QueryGuard, on the phone, rules on every question first, so a verifier can't
work out the place by asking many small ones. This folder contains:
- **Phase 1:** the zero-knowledge circuit and the shared maths library.
- **Phase 2:** signed device keys, signed batch commitments, and the question/answer
  protocol between phone, server and verifier.
- **Phase 3:** the end-to-end demo (milestone G2):
  - an HTTP server with SQLite storage;
  - verifier accounts, and phones choosing which verifiers may ask about them;
  - a phone web app that records, seals and proves in the browser;
  - a verifier dashboard that asks questions and checks the proofs itself.
- **Phase 4:** integrity checks and the assurance gate:
  - the phone checks every batch for impossible jumps, implausible accuracy, gaps and a wrong
    clock, and signs the counts with the batch;
  - the server rates each proof's evidence and decides PROCEED, STEP-UP (a fresh fix first)
    or DENY, and one bad batch denies every proof within an hour of it;
  - the verifier gets two results, the proof and its assurance, and checks both itself.
- **Phase 5:** QueryGuard's rules:
  - an admin console, where the authorizer draws the zones that may be asked about, approves
    each verifier's key and sets the limits, then signs it all as one numbered edition;
  - a ruling on the phone for every question: allow it, widen it to a registered zone, or
    refuse it;
  - two limits the phone keeps for each organisation: how many questions it may ask in a day,
    and how closely all its answers together can place the phone;
  - an audit log chained by hashes, so changing or removing an entry shows.
- **Phase 6, so far:** the attack lab. It plays the attacker against the real rules, and measures
  the report's hypotheses H1 to H4. The results are in Section 10 of the report and on slides 10
  to 12. The Android app and the full testing are still to come.

The tests make real proofs and try to break every rule.

## Try the demo

Needs Node.js 23.6 or newer. Nothing else: the circom compiler comes from npm.

```powershell
npm install
```

```powershell
npm run build
```

`npm run build` compiles the circuit and creates the development keys. It's needed once, and
can take up to about 10 minutes on a slow laptop.

```powershell
npm run admin -- setup
```

This prints a setup code for the admin console. It works once, for 15 minutes.

```powershell
npm start
```

`npm start` builds the web app and starts the server at http://localhost:3000. The demo uses
three pages, each in its own tab: the authorizer's console, a verifier's dashboard and a phone.

**Set up the rules** at http://localhost:3000/admin.html:

1. Enter the setup code. This browser now holds the authorizer's key, which signs the rules.
2. Under **Zones**, press **Add a zone** for each of these, fill in its numbers and press
   **Done**:

   | Name | Radius in metres | Latitude | Longitude |
   |---|---|---|---|
   | Gateway of India | 100 | 18.922 | 72.835 |
   | Colaba | 900 | 18.92 | 72.832 |
   | Worli north | 100 | 19.006 | 72.815 |
   | Worli south | 100 | 19.005 | 72.815 |

3. Under **Verifiers**, add an account named `Site A security desk` for the organisation
   `Site A`. Copy its token: it is shown only this once.
4. In another tab, open http://localhost:3000/verifier.html and sign in with the token. The
   dashboard makes its own key and shows the key's fingerprint.
5. Back in the console, the key appears beside the account within a few seconds. Check that
   the two fingerprints match, then press **Approve this key** and **Publish edition 1**.

**Ask a phone:**

1. Open http://localhost:3000/phone.html. The phone app makes its keys, registers, checks the
   signature on the rules, and starts recording a reading every 10 seconds from a simulated
   spot (the Gateway of India, Mumbai). Under **Who may ask**, turn on Site A security desk.
2. Wait for **Sealed and sent** (once a minute), or press **Seal now**. A question can only
   be answered from batches sealed before it was asked.
3. On the dashboard, choose **Gateway of India**, pick a time and press **Ask this phone**.
   Within a few seconds the phone makes the proof in its browser and the dashboard shows
   **Proved**, with the evidence rated **High** under **Assurance**. The dashboard then checks
   the answer itself: **Valid, checked in this browser**.
4. On the phone, turn off **Answer automatically** to answer or decline each question by hand;
   the phone then says what an answer would do before you send it. Turn Site A off, and the
   dashboard can't ask any more.

**If you ran an earlier version here:** phase 5 doesn't open a phase 4 database. Move
`data/queryguard.db` aside, or set `QG_DB` to a new file, before the setup step. Then press
**Forget this phone** at the bottom of the phone page: a phone keeps to the authorizer it knows,
and its old batches mean nothing to a new database.

### Try QueryGuard

Ask these in this order, with the four zones above and the phone where it starts. The phone
shows each question with QueryGuard's ruling and the reason for it.

| Ask about | What QueryGuard does | The dashboard shows |
|---|---|---|
| **Gateway of India** | Allows it | Proved |
| **Own circle**, about 50 m, a little west of the Gateway | Widens it. That circle isn't registered, so the phone answers for Colaba, the smallest zone around it | Proved, for Colaba |
| **Worli north** | Allows it. The phone isn't there | No proof |
| **Worli south** | Refuses it. The phone just said it wasn't in Worli north, which covers about a third of Worli south. A yes now would place it in the rest, a smaller area than the limit allows, and no larger zone covers Worli south | Refused, with the reason |
| **Own circle** out at sea | Refuses it: no zone covers it | Refused, with the reason |

Then change the limits in the console. Each change takes effect when you publish it.

- **The daily limit.** Set **Questions a day** to the number Site A has used so far; the
  dashboard shows it above the zones. The dashboard then says when the next question is free
  and turns **Ask this phone** off. The phone shows the same count under **Who may ask**, and
  how closely Site A's answers can place it: an area 200 m across, the size of one small zone.
- **Refusals that don't show.** Set **Questions a day** to 50 and **Refusals** to **Read as no
  proof**. Ask about Worli south again: the dashboard now shows **No proof**, the same as for a
  phone that wasn't there. The phone's owner still sees that it was refused, and why.
- **The audit log.** Press **Verify chain** at the bottom of the console. It works out every
  hash again and checks that the log still contains the last entry this browser saw.

### Try the gate

The phone's **Location** section has two demo settings: the accuracy each simulated fix
claims, and how the phone gets to a spot you pick (walking, driving or jumping). Every question
counts, so raise **Questions a day** in the console first if few are left.

- **Step-up.** Set **Each fix claims** to **Coarse, 80 m** and wait for two batches rated
  **Medium**. Ask about just those minutes with **Choose times**. The phone takes a fresh
  fix, seals it on its own and sends it first. While fixes are still coarse, the fresh one is
  too: **Denied**. Switch back to **Good, 8 m** and ask again: **Proved**, backed by a fresh
  fix rated High.
- **Deny.** Do this last: a Low batch denies every proof within an hour of it.
  1. Set **To a new spot it** to **Jumps**.
  2. Type the latitude `18.93198`, about 1.1 km north, and press **Move here**. A longitude left
     blank stays as it is.
  3. Wait 10 seconds, then move back with `18.92198`, and wait for the next batch. The batches
     holding the two jumps rate **Low**.
  4. Ask about the last 5 minutes: **Denied**, even though the proof itself holds, and the
     dashboard names the batch to blame. The phone's **Integrity** section shows which times are
     affected.

Readings are 10 s apart, so a jump has to be about a kilometre or more to be faster than any
road speed. A fix claiming **Too exact, 0.5 m** also rates its batch Low.

The phone shows a small seal beside each batch it sends, under **What left this phone**. The
dashboard shows the same seal beside each proof, for the batch the proof came from. A seal is
a picture of the batch's Merkle root, so people can match the two at a glance. The real
check is the proof. Each edition of the rules has a seal too, drawn from its signature: the
console, the phone and the dashboard show the same one when they have the same rules.

### See the attack lab

Open http://localhost:3000/lab.html. It needs no setup code, no account and no phone.
- At the top, step through one attack on a map. With any circle allowed it ends about a metre from
  the phone. Under QueryGuard it gets stuck, with an area over 200 m wide left.
- Below that is a chart for each hypothesis, and a table that sets the same attacks on real GPS
  traces beside the simulated ones.
- The last charts are about what honest verifiers still get, and about fake locations.

`docs/attack-lab.md` has the method, all the numbers and what they don't show.

### While developing

Run the API and Vite's dev server side by side. Vite reloads on every change and forwards
`/api` to the API.

```powershell
npm run api
```

```powershell
npm run dev:web
```

Then use http://localhost:5173/admin.html, http://localhost:5173/verifier.html and
http://localhost:5173/phone.html. Browsers keep the keys apart for each port, so a phone made on
port 5173 isn't the one on port 3000. The attack lab, http://localhost:5173/lab.html, needs only the
second command.

### On a real phone

Browsers allow the app's keys (WebCrypto) and GPS only on a secure origin: `https://` or
`localhost`. A phone on your Wi-Fi opening `http://<laptop-ip>:3000` is on neither, and the
app says so instead of starting. The console and the dashboard make keys too, so the same goes
for them. There are two ways around this:
- **Proper:** put the server behind HTTPS, for example a reverse proxy with a certificate.
- **Quick, for a test phone only:**
  1. Start the server with `$env:HOST = "0.0.0.0"` set, so other devices can reach it.
  2. In Chrome on the phone, open `chrome://flags/#unsafely-treat-insecure-origin-as-secure`.
  3. Add `http://<laptop-ip>:3000` there and relaunch Chrome.

Then switch the phone app's **Location** to **Phone GPS**.

### Settings

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | The server's port |
| `HOST` | `127.0.0.1` | `0.0.0.0` accepts other devices on the network |
| `QG_DB` | `data/queryguard.db` | The SQLite database file |

### Scripts

| Command | What it does |
|---|---|
| `npm test` | All tests (builds the circuit first if it's missing) |
| `npm run typecheck` | Type-checks the server code and the browser code |
| `npm run build` | Rebuilds the circuit and keys from scratch. Run it after you change the circuit |
| `npm run bench` | Measures the circuit; results go in `docs/benchmarks.md` |
| `npm run admin -- setup` | Prints a one-time setup code for the admin console |
| `npm run verifier -- add <id> "<name>" ["<organisation>"]` | Creates a verifier account and prints its token once. The console does this too |
| `npm run verifier -- token <id>` | Replaces an account's token. The old one stops working at once |
| `npm run verifier -- list` | Lists the verifier accounts |
| `npm run api` | Starts the server. It serves the built web app too, if there is one |
| `npm run dev:web` | Starts Vite's dev server on port 5173 |
| `npm run build:web` | Builds the web app into `apps/web/dist` |
| `npm start` | `build:web`, then `api` |
| `npm run lab` | Runs the attack lab's experiments and draws its figures, in about 20 minutes. Needs Python 3 with NumPy, SciPy and matplotlib |
| `npm run lab:test` | The attack lab's own tests. Needs pytest too |

## What's in here

```
apps/api       the HTTP server (Fastify): the API, the circuit files, the built web app
apps/web       the phone app, the verifier dashboard, the admin console, the attack lab's page and
               a landing page (React, Vite, Leaflet)
packages/core  the protocol, its rules, storage and maths, shared by server, browser and tests
circuits       the circom circuit
scripts        build, benchmark, setup codes, verifier accounts
sim            the attack lab (Python): the attackers, the experiments, results and figures
test           the tests (node:test)
docs           the protocol, the attack lab and the benchmarks
```

| Piece | File | What it does |
|---|---|---|
| Geofence circuit | `circuits/geofence.circom` | Proves that a committed location sample was inside a circle during a time window, tied to the verifier's nonce |
| Coordinates | `packages/core/src/geo.ts` | Turns GPS degrees into whole numbers the circuit can use, and checks "inside or not" exactly as the circuit does |
| Commitments | `packages/core/src/merkle.ts` | A Poseidon Merkle tree over location samples. The phone sends only the root, before anyone asks a question |
| Prove / verify | `packages/core/src/zk.ts`, `circuit.ts` | Builds circuit inputs, makes Groth16 proofs, and verifies them |
| Device keys | `packages/core/src/device.ts` | Each phone has an ECDSA P-256 key (WebCrypto) and signs everything it sends |
| Signed batches | `packages/core/src/commitment.ts` | Salts the readings, runs the integrity checks, builds the tree and signs (device, root, time span, counts) |
| Integrity and the gate | `packages/core/src/integrity.ts` | Counts jumps, coarse and too-exact fixes, gaps and a wrong clock; turns the counts into a score, a level and the gate's decision |
| Permissions | `packages/core/src/consent.ts` | The phone's signed "this verifier may ask" and "may not any more" |
| QueryGuard | `packages/core/src/guard.ts` | The phone's ruling on each question: allow, widen, refuse or ignore. Keeps the record the limits go by |
| Overlap tracking | `packages/core/src/overlap.ts` | The smallest area any combination of an organisation's answers could place the phone in |
| The rules | `packages/core/src/registry.ts`, `draft.ts` | The signed registry of zones, approved verifiers and limits, and the draft the console edits before it is published |
| Answering | `packages/core/src/answering.ts` | The order things happen in: rule, prove, save QueryGuard's record, and only then send |
| Audit log | `packages/core/src/audit.ts` | Hash-chained entries, and the check that nothing was changed or removed |
| Server rules | `packages/core/src/server.ts` | The authorizer and its editions, verifier accounts, permissions, batches, signed questions, when an answer counts, and the assurance gate. See `docs/protocol.md` |
| Storage | `packages/core/src/store.ts` | SQLite (built into Node). Each rule that must hold under load is checked and applied in one step |
| Phone side | `packages/core/src/prover.ts` | Records readings, seals batches, works out what the gate will decide, and answers with a proof or a decline |
| The verifier's check | `packages/core/src/check.ts` | Checks an answer without trusting the server: its own signed question, a zone around the circle it asked about, the phone's own signed batch, a valid proof, and the gate's decision from the phone's own signed counts |
| HTTP API | `apps/api/src/app.ts` | The routes, their input checks and status codes |
| Phone web app | `apps/web/src/phone/` | Keys and history in IndexedDB, a reading every 10 s, a sealed and rated batch every minute, QueryGuard's rulings, step-ups, proofs made in the browser |
| Verifier dashboard | `apps/web/src/verifier/` | Sign in, pick a zone or a circle, sign the question, see each answer and its assurance, and check both in the browser |
| Admin console | `apps/web/src/admin/` | Draw zones on the grid, approve verifiers' keys, set the limits, publish an edition, and check the audit log |
| Attack lab | `sim/` | Attackers that question the project's own phone code, eight experiments, their results, and the figures for slides and for the report |
| The attack lab's page | `apps/web/src/lab/` | One attack to step through on a map, and a chart for each finding |
| Setup codes | `scripts/admin.ts` | `setup` |
| Verifier accounts | `scripts/verifier.ts` | `add`, `token` and `list` |
| Build | `scripts/build.ts` | Compiles the circuit and runs a development trusted setup |
| Benchmark | `scripts/bench.ts` | Measures constraints, proving time, verify time and proof size |

## What the tests check (`test/`, 343 tests)

**The attack lab (phase 6).** The attackers are in Python, with 100 more tests in `sim/tests/`
(`npm run lab:test`). In short:
- ✅ The phone under attack keeps to the project's own rules. An attacker who knows them can tell
  before asking which questions will be refused, and switching one limit off leaves the other on.
- ✅ The attacker never rules out the place where the phone really is, and the area it has left is
  the one QueryGuard works out for itself.
- ✅ Where GPS error leaves room for doubt, it is right about as often as it thinks.
- ✅ The same run gives the same results, however many workers share it.
- ✅ Every circle on the page's map is drawn just as the circuit measures it, and nothing in a
  figure for the report runs off the page.
- ✅ The results from real GPS traces hold distances and shares only, never a place.

**QueryGuard, the rules and the audit log (phase 5).** In short:
- ✅ A question about a registered zone is answered when the authorizer approved the verifier,
  the approved key signed the question, and the phone's owner allows it.
- ✅ Any other circle is answered for the smallest registered zone around it that keeps to the
  limits. The verifier's check accepts a wider zone only if it contains the circle asked about.
  The server gives the zone's numbers only; the dashboard takes its name from the signed rules.
- ❌ The phone ignores a question that:
  - was changed after signing, or signed with a key that isn't the approved one;
  - is meant for another phone, too old, from the future, or already answered;
  - comes from a verifier that isn't approved any more, or that its owner doesn't allow,
    whatever the server says.
- 🔒 It refuses a question over the daily limit. All of an organisation's verifiers share that
  limit, and spelling the organisation's name another way doesn't give it a second one.
- 🔒 It refuses a question whose answer, put together with any of the organisation's earlier
  answers, could place the phone in less area than the limit. One test asks about 81
  overlapping zones, twice each, over 16 days. Another works out the smallest area by counting
  points on a fine grid. Without the limit, the same kind of questions place a phone in less
  than a tenth of that area.
- ❌ An edition of the rules is refused if someone else signed it, if any part changed after
  signing, if a zone is off the grid or too small, or if its number isn't the next one. A phone
  never goes back to an older edition.
- 🔒 A phone keeps to its authorizer until its owner accepts another. Accepting one ends every
  permission given under the old one, but keeps the record the limits go by.
- ✅ QueryGuard's record of an answer is saved before the answer is sent, so a closed page or a
  lost connection can't make it forget one.
- 🔒 Which batch a proof comes from is a random draw among equally good ones, so it doesn't
  show when the phone arrived. If the server has lost that batch, the phone proves from
  another, with at most three proofs for one question.
- ❌ In the audit log, changing, removing, swapping or repeating an entry breaks the chain. A
  log rewritten so that its hashes fit is caught by the last entry the admin's browser saw.
- ❌ Every admin request needs the authorizer's signature on that exact request, made in the
  last minute. A setup code works once, for 15 minutes.

**Integrity checks and the assurance gate (phase 4).** In short:
- ✅ A batch of honest readings rates HIGH, and a proof from it is PROVED.
- ✅ Coarse fixes rate a batch MEDIUM. A proof from it is PROVED only with a fresh fix rated
  HIGH, recorded and sent after the question. Without one it is DENIED, and so it is if the
  fresh fix is coarse, recorded before the question, or sent before it.
- ❌ A jump faster than 70 m/s, or a fix claiming better than 1 m, rates a batch LOW. A
  proof from it is DENIED.
- 🔒 A LOW batch denies every proof within an hour of it, whichever batch the proof comes
  from. Both ends of the hour are tested to the second.
- ✅ A DENIED answer keeps its proof and evidence, so the verifier gets both results.
- ❌ The counts can't be altered: changing any count breaks the phone's signature.
  Impossible counts get 409 `bad-integrity`, malformed ones 400.
- ❌ The verifier's check refuses each of these:
  - a rating that doesn't match the phone's signed counts;
  - a server passing off a DENIED answer as PROVED, or denying an accepted one;
  - a step-up or blamed batch the phone didn't sign, or that the server describes wrongly;
  - a blamed batch more than an hour away.
- ✅ The phone proves only from batches the server numbered before the question, so the
  server never refuses its proof for coming from a batch committed after the question.

**Who may ask, over HTTP, and the verifier's own check (phase 3).** In short:
- ✅ Over HTTP, a phone inside the zone proves it. The verifier sees PROVED and its own check
  of the answer passes.
- 🔒 A verifier can ask only about phones that turned it on.
  - Turning it off closes its open questions as NO PROOF.
  - An unknown phone and a phone that said no get the same answer, so a verifier can't probe
    which phones exist.
- ❌ Each of these cheats on permissions is rejected:
  - a permission signed by another key;
  - one signed more than five minutes from the server's clock;
  - an old "yes" replayed to undo a later "no".
- 🔒 Only the phone can read its own questions: each read is signed, and a signature stops
  working after a minute.
- 🔒 The server keeps only a hash of each verifier token, and the hash itself doesn't sign in.
- 🔒 A verifier can't see or even find another verifier's questions.
- ❌ The verifier's check refuses an answer whose proof is for:
  - another question, zone or time;
  - a batch the phone didn't sign, or time outside it;
  - a key that isn't the phone's.
- ❌ A server can't answer for a phone. It can make up readings and a valid proof from them,
  but it can't sign that batch as the phone.
- ✅ Malformed requests get 400, never a crash. Rule rejections get 409 with the rule's name.
  Only the three circuit files are served from the build folder.
- ✅ Storage survives a restart. A database from another schema version is refused.

**Protocol (phase 2).** `docs/protocol.md` lists every rule and its test. In short:
- ✅ A phone inside the zone proves it and the verifier sees PROVED.
- ✅ A phone outside the zone declines and the verifier sees NO PROOF.
- ❌ Each of these cheats is rejected:
  - two histories for the same minutes;
  - batches written long after the fact;
  - batches that reach too far back;
  - readings from the future.
- ❌ Each of these cheats on an answer is also rejected:
  - a batch made after the question;
  - a proof borrowed from another phone;
  - a proof reused for another question;
  - a reading hidden outside its batch's signed span;
  - double answers;
  - answers or declines from anyone but the phone that was asked.
- 🔒 After a full question and answer, the server has stored no coordinates.

**Circuit (phase 1):**
- ✅ A real sample inside the zone and time window gives a proof the verifier accepts.
- ❌ No proof is possible for a sample **outside the zone**.
- ❌ No proof is possible **before** or **after** the time window.
- ❌ No proof is possible for a sample that was **never committed** (invented after the question was asked).
- ❌ No proof is possible against a **root the phone never sent**.
- ❌ A valid proof **replayed** for a new question (new nonce) is rejected.
- ❌ A proof is rejected if someone **widens the zone** afterwards.
- ❌ Out-of-range coordinates are refused, so number wrap-around can't fake a short distance.

**Checked by breaking them.** Rules were weakened in the code one at a time to confirm that
a test then fails. Every change that makes a difference was caught, and the older lists were run
again on phase 5's code. `docs/protocol.md` has the details:
- 367 ways of weakening phase 5's rules. The two that no test caught change nothing: one adds
  zones that touch nothing to a measurement, and the other is already stopped by the request's
  schema;
- five of the server's protocol rules (phase 2);
- eleven permission and inbox rules;
- five HTTP rules;
- twenty-one ways of weakening the verifier's check of a proof;
- thirty-three ways of weakening the integrity checks and the rating (phase 4);
- twenty of the gate's rules on the server;
- twenty-one ways of weakening the verifier's check of the gate, or the HTTP schemas;
- eight lines of the numbering that tells the phone which batches came before a question;
- 129 ways of spoiling the attack lab: its attackers, experiments, phone program and charts. The
  three that no test caught change nothing: two take away something the attacker never meets, and
  the third switches off a limit that another line switches off as well;
- twenty-two ways of spoiling what was added or corrected when the real GPS traces came in.

The `ERROR: ... Error in template ... line: N` lines in the test output are expected. They come
from the six refusal tests and show which line of `circuits/geofence.circom` refused the
proof:
- 110 is the circle;
- 116 and 121 are the time window;
- 99 is the Merkle root;
- 75 is the coordinate range check. It also prints the `RangeCheck` and `Num2Bits` lines
  inside it.

Once the circuit is built, the whole suite can take a few minutes. On a laptop busy with other
programs, running two files at a time, it took 3 minutes 20 seconds.

## Results so far

Measured on a laptop (Intel i3-1315U). `docs/benchmarks.md` has the circuit's full table.

| Measure | Result |
|---|---|
| Circuit size | 6,454 constraints |
| Make a proof (Node.js) | about 2.5 s |
| Make a proof (in a browser on the same laptop, one run) | 0.83 s |
| Check a proof | under 100 ms |
| Proof size | 256 bytes |
| Commit a batch of 1,024 samples | about 2.3 s |
| Question to answer in the demo (one run) | 6 s. Most of it is waiting: the phone checks for questions every 4 s, and the dashboard refreshes every 3 s |
| QueryGuard's overlap check, with 200 earlier answers around the question (Node.js, median of 15) | about 0.1 s |

Phones will be slower than the laptop. Measure on a real phone before quoting numbers.

**The attack lab** (30 to 100 simulated phones in each case; `docs/attack-lab.md` has the rest). H1,
H2, H4 and the pooling part of H3 were also run on 100 moments from real GPS traces, Microsoft's
GeoLife collection, and came out the same:

| Question | Result |
|---|---|
| H1: how fast do free circles find a phone? | 15 to 19 questions place nine phones in ten within 50 m, and 14 to 19 on the real traces |
| H2: does a fixed list of zones stop that? | Only at about 11 m. With the overlap limit too, the attacker gets stuck about 91 m away |
| H3: does a daily limit hold? | Not for long: about 10 m from a home after two nights. Two organisations that pool get past the overlap limit too |
| H4: do refusals leak? | Not QueryGuard's. If the guard looked at the true answer first, 90% of phones would be placed too closely |
| What do honest verifiers still get? | As they asked: every answer for attendance, 99% for home visits, 66% for a courier with 14 stops a day |
| Are fake locations caught? | Clumsy ones always, patient ones never |

## How the circuit works

**Public inputs** (the verifier sees these):
- `root`: the Merkle root the phone committed earlier
- `nonce`: a fresh random number for this question
- the zone: centre `cLat`, `cLon`, scale factors `kLat`, `kLon`, and radius `r`
- the time window: `tStart`, `tEnd`

**Private inputs** (they never leave the phone):
- `lat`, `lon`, `t`, the per-sample `salt`
- the sample's Merkle path

**The circuit checks:**
1. Every number is in range.
2. `Poseidon(lat, lon, t, salt)` is a leaf of the tree with root `root`.
3. `(Δlat·kLat)² + (Δlon·kLon)² ≤ r²`
4. `tStart ≤ t ≤ tEnd`

**Units:**
- Coordinates are micro-degrees plus an offset, so they are never negative.
- Distances are in micrometres.
- `kLat` and `kLon` are the metres per degree at the zone's latitude, so the longitude
  shrinkage away from the equator is handled.

This is a flat-earth approximation around the zone centre. It is accurate to well under 1%
for zones up to a few kilometres across. The API accepts radii from 10 m to 5 km.

## Honest limits (read before you demo)

- **Development keys only.** `scripts/build.ts` runs a one-person trusted setup. Anyone with
  its secret could forge proofs. That is fine for tests and the demo, but a real deployment
  needs a multi-party ceremony.
- **The proof is only as good as the GPS.** A proof shows that the committed samples
  satisfy the zone. It cannot show that the GPS was honest. The integrity checks catch
  movement no road allows and accuracy no phone gives, but nothing more:
  - **On the web the counts are self-reported.** The phone app counts and signs; the server
    and the verifier can check only that the rating follows from what it signed. A changed
    copy of the app could sign clean counts. Android's mock-location flag, Play Integrity and
    hardware-backed keys (Android phase) are what make the counts trustworthy.
  - **A careful fake passes.** A fake location moved at a believable speed passes every
    check. Stopping recording and starting again somewhere else shows only as a gap, which
    lowers the score but doesn't deny on its own. The attack lab tried both, and every one was
    accepted.
  - **Simulated location.** The demo's **Simulated** mode is marked in each batch's counts
    but not penalised, so the demo works indoors.
- **QueryGuard's limits hold as long as the phone's own record does.** The record is on the
  phone, because only the phone can be sure of what it told. **Forget this phone** starts it
  afresh, as a new phone with a new id. Someone who does that, or changes the app, gives only
  themselves away. The server counts the daily limit too, but it can't see the overlap limit.
- **Organisations that pool their answers.** Each organisation has limits of its own. Two that
  share what they learn can learn more than either could alone: in the attack lab, two were enough
  to place 92 phones in 100 more closely than the limit allows. Report section 6.5 proposes a
  rate-limiting nullifier. It isn't built, and would stop one organisation behind several names, not
  two real ones.
- **GPS error gets past the overlap limit.** The limit takes every fix as exact. But near a zone's
  edge, a phone that hasn't moved says yes one night and no the next, and how often it does tells how
  near the edge is. In the attack lab, two weeks of questions at night narrowed 11 homes in 60 down to
  an area 17 to 63 m wide, where the limit promises about 200 m. Answering from one remembered
  position while the phone stays put would close this; that isn't built either.
- **The overlap limit is about where, not when.** An organisation can spend its daily questions
  on narrowing down *when* someone was in a zone, or on following them from one zone to the
  next. Only the daily limit holds that back. Nor is it differential privacy: it is a rule
  about the size of an area, and makes no promise about what else a verifier knows.
- **A refusal can't be checked.** The verifier sees the reason the phone gives. It can't tell
  whether the phone gave the right one.
- **Refusals that read as "no proof" hide the reason, not everything.** The rules are public, so
  a verifier can work out which of its own questions had to be refused. The time an answer
  takes isn't hidden either: a proof takes longer to make than a refusal.
- **The first authorizer is taken on trust.** A phone keeps to the first authorizer it meets.
  Compare the key under **The rules** on the phone with the one in the console the first time.
- **The authorizer's key is in one browser.** If that browser's data is deleted, a new setup
  code makes a new authorizer. Each phone then keeps to the rules it has until its owner accepts
  the new key, and has to allow its verifiers again.
- **The audit log is only as old as the last look.** The server could rewrite the end of the log
  and make the hashes fit. The console remembers the last entry it saw, so nothing up to there
  can be changed unnoticed. Open it now and then.
- **A new name is a new organisation.** The limits go by the organisation's name in the rules, so
  renaming one there gives it a fresh start. Only the authorizer can do that.
- **The weights are a first guess.** 100 points, less 100 for a jump, 60 for a too-exact
  fix, 30 or 10 for coarse fixes, 10 a gap up to 30, and 30 for a wrong clock. HIGH is 80
  or more, MEDIUM 50 or more. Report section 6.4 asks for them to be tuned on collected
  traces and attack runs. The attack runs are done, but with GPS noise we made up, and weights
  tuned on that would only fit our own guesses. The real traces we have (GeoLife) don't say how
  accurate each fix was, so they can't settle it either. That needs recordings from phones.
- **One bad batch costs an hour either side.** That is the session latch from report
  section 6.4, and it holds for an honest phone too: a GPS glitch that looks like a jump, or a
  flight, denies every proof within an hour of it. The phone's **Integrity** section shows which
  times.
- **A denied proof still says something.** It holds, so the verifier learns the phone claims
  it was inside, with low assurance. Answering by hand, the phone warns before sending one,
  and declining sends no proof instead. With **Answer automatically** on, the phone sends
  it anyway.
- **The web phone records only while its page is open and in front.** Closing the tab stops
  the readings. Browsers also slow down timers in a background tab, so a phone left behind
  another tab records less often, and its batches show gaps. Recording in the background
  needs the Android app.
- **NO answers are not proven.** The circuit proves "was inside". A phone that was outside, or
  whose owner says no, sends a signed decline, and the verifier sees "no proof". See
  `docs/protocol.md` for why, and for the protocol's other open points.
- **What the verifier's check takes on trust.** The dashboard checks the proof, the
  question, the phone's signature on the batch, and that the gate's decision follows from
  the phone's signed counts. Three things remain the server's word:
  - That the batch reached the server before the question was asked, and a step-up's fresh
    fix after it. Only the server sees the order things arrive in.
  - That no other LOW batch lies within an hour of the proof. A server could leave one out.
  - Which person a phone id belongs to. Get it from the phone's owner: the phone app shows
    its id at the bottom.
- **Map tiles.** All three maps load OpenStreetMap's tiles, which are for light use only; a
  real deployment needs its own tile provider. Loading tiles tells the tile server which area is
  on screen. That's why the phone shows a map only in simulated mode, never at a real
  position.
- **Download size.** On its first seal the phone downloads about 5 MB of circomlibjs.
  Nearly all of it is Poseidon's constants: for every input width, in two layouts, for two
  curves. This app needs two widths on one curve. The server doesn't compress responses
  yet either. Both are fixable later.
- **Verifier accounts.** A token is shown once and the server keeps only its hash. The
  dashboard keeps it in the tab until you sign out or close the tab. A token only signs in:
  asking also takes the key in the dashboard's browser, so another browser needs a new
  approval. An account can't be deleted yet, but without approval it can't ask anything.
- **Curve choice (BN254).** circomlibjs warns that BN254 is "not considered safe anymore".
  Improved number-field-sieve attacks put its security at roughly 100 bits instead of the
  original 128. It is still the curve most circom/snarkjs projects and Ethereum's verifier
  precompiles use, so it's a reasonable choice for this prototype; the npm scripts silence the
  repeated warning (`--disable-warning=CIRCOMLIBJS_BN128`). Moving to BLS12-381 is possible
  but means recompiling with `--prime bls12381`, a new setup, and checking that the Poseidon
  constants used in both the circuit and the JS library are the ones for that field.
- **SQLite is still marked experimental in Node.** The npm scripts silence that warning too
  (`--disable-warning=ExperimentalWarning`).
- **Stopping cleanly.** snarkjs keeps worker threads running between proofs. Call
  `shutdown()` from `packages/core/src/zk.ts` when you're done, or Node won't exit. The
  server does this when you press Ctrl+C.
- **Compiler quirk.** `circom2` (the WebAssembly build of circom) only writes output files
  when the `.circom` file is in its working folder. `scripts/build.ts` handles this by
  running it from `circuits/`.

## Next phases

1. ~~Circuit spike~~ (done)
2. ~~Device key signs each Merkle root; nonce-bound question/answer protocol~~ (done)
3. ~~Backend API + verifier dashboard (end-to-end demo, milestone G2)~~ (done)
4. ~~Integrity score and assurance gate (PROCEED / STEP-UP / DENY)~~ (done)
5. ~~QueryGuard rules: zone registry, budgets, overlap tracking + admin console~~ (done)
6. ~~Attack lab (H1–H4 charts)~~ (done), Android app, full testing (milestone G3)
