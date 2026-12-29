# The QueryGuard protocol

How a phone, the server, a verifier and the admin talk to each other, what each of them checks, and
what every rule is there to stop. The code is in `packages/core/src/` and the HTTP routes are in
`apps/api/src/app.ts`. Every rule has a test in `test/`.

1. [Who's who](#1-whos-who)
2. [The flow](#2-the-flow)
3. [The rules the admin signs](#3-the-rules-the-admin-signs)
4. [What the phone records and seals](#4-what-the-phone-records-and-seals)
5. [Who may ask](#5-who-may-ask)
6. [Questions](#6-questions)
7. [QueryGuard, on the phone](#7-queryguard-on-the-phone)
8. [Answers](#8-answers)
9. [How far the evidence is trusted](#9-how-far-the-evidence-is-trusted)
10. [Site codes](#10-site-codes)
11. [Headcounts](#11-headcounts)
12. [The signed log](#12-the-signed-log)
13. [The verifier's own check, and receipts](#13-the-verifiers-own-check-and-receipts)
14. [What the phone's owner can do](#14-what-the-phones-owner-can-do)
15. [HTTP](#15-http)
16. [Storage](#16-storage)
17. [Numbers](#17-numbers)
18. [Breaking the rules on purpose](#18-breaking-the-rules-on-purpose)
19. [Not covered](#19-not-covered)

In the signed texts below, ⏎ is a line break. Names and purposes are written as JSON, so no text in
one can pass for another field.

## 1. Who's who

| Who | Holds | Does |
|---|---|---|
| **Admin** (in the code: the authorizer) | A signing key, in one browser | Signs the rules: the zones, the approved verifiers and the limits |
| **Verifier** | A token to sign in with, and a signing key in its browser | Signs questions, and checks the answers itself |
| **Phone** | A signing key, its readings, and QueryGuard's record of what it has answered | Signs batches, permissions and answers |
| **Site screen** | A signing key, on the screen itself | Shows a new signed code every 30 seconds |
| **Server** | What the others signed, and a key for its log | Applies the same rules first, passes things on, verifies proofs, rates the evidence, and signs its log |

Every key is ECDSA P-256. In a browser it is made with WebCrypto, and its private half can't be read
out. A key's fingerprint is the first 80 bits of its SHA-256, as five groups of four hex digits.

## 2. The flow

```mermaid
sequenceDiagram
    participant A as Admin
    participant P as Phone
    participant S as Server
    participant V as Verifier
    A->>S: edition n of the rules (zones, approved keys, limits, the log's key), signed
    P->>S: register(public key)
    S->>P: the edition
    Note over P: checks it, and keeps to this admin from now on
    P->>S: permission for a verifier, signed
    loop once a minute
        P->>S: commit(root, tFrom, tTo, counts, witness), signed
        S->>P: the batch's number
    end
    V->>S: question(area, side, time, parts, purpose, nonce), signed
    Note over S: checks it, writes it in the log, names the entry
    P->>S: read inbox, signed
    S->>P: open questions
    Note over P: QueryGuard rules on each
    opt the evidence is Medium
        P->>S: commit(one fresh reading)
    end
    P->>S: one proof for each part, or a decline, or a refusal, signed
    Note over S: verifies the proofs, then rates the evidence
    S->>V: proved, denied, refused or no proof
    Note over V: checks all of it itself
    S->>V: a signed head of the log, with the entries behind this answer
    Note over V: checks what came first
```

## 3. The rules the admin signs

One document, the **registry**, holds the limits, the zones and the approved verifiers. The admin
signs the whole of it. Each version is an **edition** with the next number, so taking a zone or a
verifier away means publishing an edition without it.

```
queryguard/registry/v2 ⏎ version ⏎ issuedAt
⏎ [gridStep, minRadiusMetres, budget, narrowestMetres, pooledMetres, refusals, keepDays, phoneDays, acceptLate]
⏎ [[zoneId, name, area, siteKey or null], …]
⏎ [[verifierId, name, organisation, purposes, publicKey, expiresAt], …]
⏎ logKey ⏎ [name, contact, notice or null]
```

The three last limits and the last line are left out of the text if the edition doesn't have them, so
older editions still check out.

| Limit | Default | Choices | What it means |
|---|---|---|---|
| `gridStep` | 1000 | 500, 1000, 2000, 5000 or 10,000 | Zones are centred on the crossings of a grid, or have their corners there. In millionths of a degree: 1000 is 0.001°, about 111 m of latitude |
| `minRadiusMetres` | 100 | 50 to 2000 | No zone is smaller |
| `budget` | 10 | 1 to 200 | Questions one organisation may ask one phone in any 24 hours |
| `narrowestMetres` | 100 | 10 to `minRadiusMetres` | One organisation's answers, put together, never place a phone in less area than a circle of this radius |
| `pooledMetres` | 50 | 0 (no limit), or 10 to `narrowestMetres` | The same for the answers of all organisations together |
| `refusals` | `explained` | `explained`, `uniform` | Say why a question was refused, or let a refusal read as "no proof" |
| `keepDays` | 365 | 7 to 3650 | How long the server keeps questions and answers |
| `phoneDays` | 1 | 1 to 7 | How long a phone keeps its readings, and so how far back it can answer |
| `acceptLate` | no | yes, no | Take batches from a phone that was out of touch, [marked as late](#a-phone-out-of-touch) |

**A zone** is a circle with a radius of whole metres, or a shape with 3 to 8 corners and no dents. A
shape has at least the area of the smallest circle, and is at least `minRadiusMetres` across in every
direction. A circle's radius is at most 50 km, because the circuit measures on a flat map: at that
size the edge can be some 100 m off, or 500 m far from the equator. A shape's edges don't have that
problem. It reaches at most 1,000 km from its middle, enough for a state. A zone can have a site key (see [Site codes](#10-site-codes)).

**An approved verifier** has a name, an organisation, one to six purposes it may ask for, its public
key, and the time its approval runs out.

**Name, contact and notice** say who runs the server, how to reach whoever answers for people's data,
and what they want to tell the phones' owners. The phone shows them before it lets anybody ask.

**`logKey`** is the key the server signs its log with, so phones and verifiers know whose word to hold
it to.

| Rule for an edition | What it stops | Rejection |
|---|---|---|
| There is an admin, and that key signed the edition | Rules from anyone else | `no-authorizer`, `bad-signature` |
| Limits, zones, names, keys and purposes are as described above. Ids are used once, and no two zones cover exactly the same area | A mistake, or a careless admin, giving away more than the rules mean to | `bad-registry`, with the problem in words |
| An organisation's name is spelled one way | A second spelling with a daily limit of its own | `bad-registry` |
| Every approved verifier has an account here, and `logKey` is this server's | An approval nobody could use; a log nobody signs | `bad-registry` |
| Its number is one more than the last one's | Bringing back an old edition | `not-next-version` |

The server checks an edition when it is published. Every phone and dashboard checks the signature and
the edition's own rules again. A phone takes an edition only from the admin it knows, and only with a
higher number than the one it has. Whatever it doesn't take, it keeps to the rules it has.

**Zones that cross.** If two zones cross so that a thin piece is left over between them, whoever was
told about one is refused the other. The admin's **Zones** page finds such pairs before they are
published (`crossings` in `guard.ts`). Give each site one zone.

### Becoming the admin

The first browser that opens `/admin` on the server's own computer becomes the admin: it makes a key
and the server takes it. From another computer, or once there is an admin, this takes a **setup
code**: `npm run admin -- setup` prints one, `qga_` and 18 random bytes. Only the latest one works,
once, for 15 minutes, and the server keeps only its SHA-256. Behind another web server every request
looks as if it came from this computer, so set `NODE_ENV=production` there: a code is then always
needed.

A new admin replaces the old one:

- **On the server,** the old one's rules stop counting at once, and no question gets through until
  the new one publishes. The console fills in the old zones and limits to start from, but not the
  verifiers: approving a key vouches for it, so the new admin has to do that again.
- **On a phone,** nothing changes until its owner accepts the new key. When they do, the old rules go
  and so does every permission, because the new admin may use the same id for somebody else.
  QueryGuard's record stays, so the limits don't start afresh.

**The same admin in two browsers.** The console can save its key as a recovery file and open it
elsewhere ([Sealed files](#sealed-files)). That is the same key, so phones notice nothing. If both
publish, the second is told that its number is taken, moves its own changes onto the newer edition, and
shows them for review again.

### Approving a verifier

1. The admin adds an account, in the console or with `npm run verifier -- add`, and hands over its
   token: `qgv_` and 32 random bytes. It is shown once. The server keeps only its SHA-256.
2. At its first sign-in the dashboard makes a key pair and sends in the public half.
3. The console shows that key's fingerprint, and the verifier reads out the one on its own screen. If
   they match, the admin approves the key, for 180 days unless the date is changed, and publishes.

So a stolen token isn't enough to ask: the thief's browser has another key.

## 4. What the phone records and seals

The phone takes a reading every 10 seconds. Once a minute it seals the new ones as a **batch**: it
gives each reading a random salt, hashes `Poseidon(lat, lon, t, salt)` into a Merkle tree of up to
1,024 readings, and signs a commitment. Only the commitment leaves the phone.

```
queryguard/commitment/v3 ⏎ deviceId ⏎ root ⏎ tFrom ⏎ tTo
⏎ readings=N simulated=N jumps=N glides=N coarse=N too-precise=N gaps=N clock-off=0|1
⏎ witness
```

`tFrom` and `tTo` are the times of the first and last reading. The counts are explained under
[How far the evidence is trusted](#9-how-far-the-evidence-is-trusted). The witness holds a hidden site
code, or is random (see [Site codes](#10-site-codes)).

**Remembered places.** Two GPS fixes at one spot differ by some metres. Over many nights that wears
the overlap limit down: near a zone's edge the phone says yes one night and no the next, and how often
it does shows how near the edge is. So once a phone has stayed within 50 m for three minutes (at least
five fixes), the middle of those fixes becomes a remembered place. From then on every reading within
50 m of it is sealed at that one spot, until the phone is more than 75 m away. The integrity checks
still run on the real fixes. The cost: near such a place the phone can be up to 75 m from where it
answers. Short stops are forgotten after a day, other places 90 days after the last visit.

| Rule for a batch, on the server | What it stops | Rejection |
|---|---|---|
| Signed with the key of a registered phone | Forged batches; one phone posing as another | `unknown-device`, `bad-signature` |
| The counts are possible, and the root is a number the circuit can hold | Counts no phone's checks could produce; one root written two ways | `bad-integrity`, `bad-number` |
| Times are whole seconds, `tFrom ≤ tTo`, and the batch covers at most an hour | One batch claiming to cover all of yesterday | `bad-span`, `span-too-long` |
| The last reading is at most 60 s in the future | Committing "predicted" readings | `from-the-future` |
| It arrives within 10 minutes of its last reading, or [is marked as late](#a-phone-out-of-touch) | Writing history later, once you know what will be asked | `committed-too-late` |
| It starts after the phone's last batch ended | Keeping two histories for the same minutes and picking one later | `overlaps-earlier-batch` |
| A root is accepted once per phone | The same batch again under another span | `duplicate-root` |

The very same commitment sent again gets the same receipt, however late it comes, so a phone that
never got the first one isn't stuck. The receipt holds the batch's number. Batches and questions are
numbered in one row, so "before the question" is exact.

### A phone out of touch

Without a connection the phone goes on recording and sealing, and sends its batches once it is back.
What comes more than ten minutes after its last reading could have been written afterwards. The admin
chooses with `acceptLate`:

- **No**, the usual choice: the server refuses it, and nothing can be proved about that time.
- **Yes**, for work in cellars, forests and at sea: it is taken for up to `phoneDays`, and marked as
  late. An answer that rests on it is rated Medium at best, so it needs a good fresh reading too. It
  still has to be there before the question.

That a batch came on time is the server's word.

## 5. Who may ask

A verifier needs an account, a key the admin has approved, and **the owner's permission**, signed by
the phone at each change:

```
queryguard/consent/v1 ⏎ deviceId ⏎ verifierId ⏎ grant|revoke ⏎ time
queryguard/consent/v2 ⏎ deviceId ⏎ verifierId ⏎ grant|revoke ⏎ time ⏎ invitation
```

| Rule | What it stops | Rejection |
|---|---|---|
| Signed by the phone it is about | Letting somebody ask about another person's phone | `unknown-device`, `bad-signature` |
| Names a verifier that exists | Permissions for nobody | `unknown-verifier` |
| Signed within 5 minutes of the server's clock, and after the phone's last change for this verifier | Replaying an old "yes" to undo a later "no" | `stale-consent` |

A "no" closes that verifier's open questions as "no proof". A verifier can list only the phones that
let it ask now. The phone goes by its own record of who may ask, not by the server's.

**Whose phone is it?** A phone's id says nothing about its owner. So the verifier makes a random code
of 16 bytes for each person and hands it over as a link, with the code behind the `#`, where no server
sees it. A phone that takes it up names the invitation in its permission: 16 characters of a hash of
the code, a dot, and a hash of the code and the phone's id (`invite.ts`). The dashboard, which knows its
codes, can tell from that who it is. The server can't: it never hears a name, and can't put another
phone in that place. Whoever gets hold of a link before its owner can take it up in their stead.

## 6. Questions

A question asks: was this phone inside this area, or outside it, at some moment of this time? With
several **parts**, it asks that for each of 2 to 12 equal stretches of the time, each at least a minute
long, and needs a proof for every one. The verifier signs all of it:

```
queryguard/question/v2 ⏎ verifierId ⏎ deviceId ⏎ area ⏎ inside|outside ⏎ parts ⏎ purpose
⏎ tStart ⏎ tEnd ⏎ nonce ⏎ issuedAt ⏎ expiresAt
```

The area is written in the circuit's own whole numbers, so everybody writes the same text. The nonce is
random, below 2²⁴⁸. The question's id is the first 16 bytes of the text's SHA-256, and the phone signs
its answer over that id, so an answer can't be moved to a question that says something else.

| Rule, on the server | What it stops | Rejection |
|---|---|---|
| The times and parts are possible, and the nonce fits the circuit | Questions no batch could answer | `bad-window`, `bad-nonce` (HTTP 400) |
| There are rules in force, and this verifier is approved in them | Asking with only an account | `no-rules`, `not-approved` |
| The approved key signed exactly this question | A stolen token; a question changed on the way | `bad-signature` |
| Its purpose is one the verifier is approved for | Asking for reasons nobody agreed to | `wrong-purpose` |
| Signed within the last minute, and open for at most 10 minutes | A signed question kept and used later | `stale-question` |
| The phone lets this verifier ask | Questions its owner never agreed to | `not-allowed` |
| It hasn't been asked before | The same question twice | `repeated` |
| The organisation has questions left for this phone | Asking until the answers add up | `over-budget` |

An unknown phone gets the same `not-allowed` as one that said no, so nobody can find out which phones
exist.

**Reading the inbox.** Only the phone may read its questions, because a question shows what a verifier
is interested in. It signs `queryguard/inbox/v1 ⏎ deviceId ⏎ time`, which works for a minute.

## 7. QueryGuard, on the phone

One proof says little: "inside this zone at some moment of that time". Many together can say a lot. A
verifier that may ask about any circle, as often as it likes, finds a phone in 15 to 19 questions
([the attack lab](attack-lab.md) does it). QueryGuard stands in front of the prover, on the phone, and
stops that. The admin sets the rules and the phone applies them itself, so neither the server nor a
verifier can get around them.

It checks a question in this order, and stops at the first thing that fails:

| Check | If it fails |
|---|---|
| The phone has rules | Ignored: `no-rules` |
| The verifier is approved in them, and the approval hasn't run out | Ignored: `not-approved` |
| The approved key signed exactly this question, for this phone | Ignored: `bad-signature` |
| The owner lets this verifier ask | Ignored: `not-allowed` |
| It hasn't run out, wasn't asked more than 5 minutes in the future, and is open for at most 10 minutes | Ignored: `stale` |
| It hasn't been answered. If the answer may not have arrived, the earlier ruling stands | Ignored: `repeated` |
| The verifier is approved for this purpose | Ignored: `wrong-purpose` |
| The organisation has questions left today | **DENY**: `over-budget` |
| A registered zone covers all of the area asked about | **DENY**: `no-zone` |
| One of those zones can be answered for without placing the phone too closely. The smallest one is used | **DENY**: `too-narrow` |
| The answer doesn't tell all organisations together too much | **WITHHOLD** |

If everything passes, the ruling is **ALLOW** when the zone is exactly the area asked about, and
**COARSEN** when it is a wider one.

An ignored question gets no answer at all, because nobody entitled to one asked it. No check looks at
where the phone was. If it did, the refusal itself would tell.

### The overlap limit

Put together, answers can place a phone more closely than any one zone: two yeses place it where the
zones overlap, and a yes and a no place it in what is left of the first. "No proof" may only mean that
its owner said no, but a verifier will read it as "it wasn't there", so QueryGuard does too.

Which answers belong to the same place, only the owner knows. Somebody at home on Monday night and
again on Tuesday night is in the same place, whatever they answered from work in between. So QueryGuard
doesn't guess. Before it answers, it works out the smallest area that a yes **or** a no could leave,
together with **any** choice of the organisation's earlier answers. If that is less than a circle of
`narrowestMetres` (less 1% for rounding), it tries the next larger zone, and refuses if none passes.

- **Answers count for good,** not for a day.
- **An answer that earlier ones already give away adds nothing,** so asking the same thing again
  passes. It still uses up a question.
- **A denied proof counts as a yes:** it holds, so the verifier knows. A refusal counts as nothing.
- **A yes to "was it outside?"** counts as a no about the zone.

The areas are measured line by line across the zones, not estimated from points.

### The limit for everybody together

Two organisations that share what they learn could get past a limit that each has on its own. So the
phone also adds up what it told everybody, against the looser `pooledMetres`.

Failing this check says something about other organisations' questions, so nothing may show that it
failed. The verifier gets an ordinary "no proof", as from a phone that wasn't there. No proof is tried,
the zone isn't widened, and the server isn't told. Only the phone's owner sees that it was kept back
(ruling **WITHHOLD**).

This has a price. An honest organisation can read "no proof" about somebody who was there. It happens
where several organisations have different, overlapping zones for one site, and goes away when the site
has one zone. A few organisations that share can also be misled: if the reason was yet another one's
answers, they may believe a "no" that isn't true.

### The daily limit

All verifiers of an organisation share one allowance for each phone, over the last 24 hours. A question
refused for this limit doesn't use it up; one refused for another reason does. The phone counts a
question from its ruling, and the server from the answer, or from its expiry while there is none, so
the server never frees one before the phone does.

### Refusals

With `explained`, the verifier sees REFUSED and the reason. Each reason follows from the public rules
and the verifier's own questions and answers, so it gives nothing away.

With `uniform`, the phone sends an ordinary decline, and the server isn't told either. The verifier
then sees "no proof" only when the question runs out, like one that no phone ever answered. That hides
the reason, not everything: the rules are public, so a verifier can work out which of its questions
had to be refused.

### Sending an answer

1. rule on the question;
2. make the answer;
3. write it in QueryGuard's record, and save the record;
4. send it;
5. mark the question as dealt with once the server has taken the answer.

If the page closes after step 3, the record may count an answer nobody received, but it never misses
one that somebody did. Only one tab can run the phone, because two would each keep a record.

- **Answering by hand.** The owner's yes covers only the ruling they were shown. If another answer has
  changed it since, nothing is sent and the phone shows the new one.
- **A lost batch.** If the server no longer has the batch behind a proof, the phone forgets it and
  proves from another, at most three times for one question: each try shows one more time it was there.
- **A proof the server won't take** is followed by a decline, so the question doesn't hang.
- **Which batch.** Among batches the gate would treat the same, with the same score, the phone picks by
  a secret draw. The earliest would tell when it arrived.

## 8. Answers

The proof is Groth16 on BN254, 256 bytes. The circuit `circuits/geofence.circom` has 3,590 constraints
and shows, without saying which reading it is:

1. a reading `(lat, lon, t, salt)` is a leaf of the batch with this root;
2. it is inside the area, or outside it, as asked. An area is a circle cut by up to eight straight
   edges;
3. `tStart ≤ t ≤ tEnd`;
4. all of that for this question's nonce.

The window in the proof is the question's (or the part's) clipped to the span the phone signed for the
batch, so a reading hidden outside that span is useless. Whoever checks a proof works out all of its
public numbers from the question and the registered zone, and takes none from the prover.

"Outside" is proven the same way: some reading in that time was outside the zone. It isn't a proof that
the phone was **never** inside.

```
queryguard/response/v4 ⏎ queryId ⏎ proof ⏎ zoneId ⏎ number of proofs ⏎ root and points, for each
⏎ step-up root, or nothing ⏎ site code: root slot code salt, or nothing
queryguard/response/v1 ⏎ queryId ⏎ decline
queryguard/response/v1 ⏎ queryId ⏎ refuse ⏎ reason
```

| Rule, on the server | What it stops | Rejection |
|---|---|---|
| The question exists and is still open | Answering made-up, answered or old questions | `unknown-query`, `not-pending`, `expired` |
| Signed by the phone that was asked | Others answering for it, or closing its question | `bad-signature` |
| One well-formed proof for each part | Leaving out a stretch it can't prove | `invalid-proof` |
| The zone is in the rules in force, and contains the area asked about | A proof about some other place | `unknown-zone`, `wrong-zone` |
| Each batch is one this phone committed | Borrowing a proof from a phone that was there | `unknown-commitment`, with the batch's root |
| It was committed before the question | Making up a batch after seeing the question | `committed-after-query` |
| It covers some of the time asked about | Using other minutes | `window-not-covered` |
| Each proof verifies | A proof for another question, zone or time | `invalid-proof` |
| Only the first answer counts, even if two arrive at once | Double answers | `not-pending` |

A rejected answer leaves the question open, so junk from somebody else can't close it. An accepted one
goes on to the gate, below.

## 9. How far the evidence is trusted

A proof shows that a committed reading was inside the zone. It can't show that the reading was honest.
So the phone checks its readings as it seals them and signs the counts with the batch. The server turns
the counts into a rating, and the rating into a decision.

| Check, on the phone | Counted when |
|---|---|
| Jump | Two readings are further apart than any road speed allows: the distance, less both fixes' accuracy, over the time between them, is above 70 m/s |
| Glide | The position has moved more than 100 m, after allowing three times both fixes' accuracy, while the phone's motion sensor says it has lain still all along |
| Too exact | A fix claims to be accurate to better than 1 m, which phone GPS isn't |
| Coarse | A fix claims worse than 50 m |
| Gap | More than 2 minutes pass between two readings |
| Clock off | The phone's clock is more than 30 s off the server's |
| Simulated | The reading came from the demo's simulated position. Named, not scored |

The checks run on from the last batch, so a jump between two batches counts too.

| Finding | Points, from 100 |
|---|---|
| Any jump | −100 |
| Any glide, or any too-exact fix | −60 |
| Coarse fixes: half of them or more, or fewer | −30, or −10 |
| Gaps | −10 each, at most −30 |
| Clock off | −30 |

**High** is 80 or more, **Medium** 50 to 79, **Low** below 50. An answer with several proofs is as good
as the worst batch behind them.

| Rated | What the gate does | Outcome |
|---|---|---|
| High | PROCEED | Proved |
| Medium | STEP-UP | Proved if the answer names a fresh batch: committed after the question, every reading taken after it, and rated High. Otherwise denied |
| Low | DENY | Denied |

- **One Low batch taints an hour either side.** If another batch of this phone, rated Low, lies within
  an hour of a proof's time, the answer is denied whatever its own rating. Otherwise a phone could make
  up for a jump by proving from the clean batch next to it.
- **A denied answer keeps its proof,** so the verifier learns both things: whether the proof holds, and
  how far its evidence can be trusted. Answering by hand, the owner is told before sending one.
- **The points are a first guess.** [The attack lab](attack-lab.md#fake-locations) shows what they catch
  and what they let through. Setting them properly takes recordings from real phones.

## 10. Site codes

Patient fakes get past every check on readings. A site can close that gap with a screen of its own, at
`/site`, that shows a QR code, a new one every 30 seconds:

```
code    = signature over  queryguard/site/v1 ⏎ zoneId ⏎ slot        (slot = time / 30 s)
witness = SHA-256 of      queryguard/witness/v1 ⏎ zoneId ⏎ slot ⏎ code ⏎ salt
```

The admin links the screen to a zone by comparing fingerprints, which puts its key in the rules. From
then on, "inside this zone" counts only with a code scanned there.

1. The phone scans the code, checks it against the rules, and seals it: the next batch's commitment
   carries the witness. Every other batch carries a random one, so the server can't tell which hold a
   code.
2. The batch has to reach the server within 180 seconds of the start of the code's half minute.
3. An answer about that zone opens the witness: it names the batch, the slot, the code and the salt.
   The code has to be from the time asked about, and its batch from before the question.

Without a code the answer is denied. Nobody can look a code up afterwards, or bring one along later.
What it can't stop is a friend at the site who passes the code on at once.

## 11. Headcounts

"At least how many phones were in this zone, in that time?", without learning which ones.

1. A phone whose owner agrees makes a secret number, and signs its hash, the **member number**:
   `queryguard/member/v1 ⏎ deviceId ⏎ member|none ⏎ time`.
2. The verifier signs a headcount: a registered zone, a time that is over, a purpose, and how long it
   stays open. `queryguard/headcount/v1 ⏎ verifierId ⏎ area ⏎ purpose ⏎ tStart ⏎ tEnd ⏎ issuedAt ⏎
   closesAt`. Its id is the first 31 bytes of the text's SHA-256.
3. The server lists every batch that could count, as `Poseidon(member, root)`: rated High, reaching
   into that time, and not within an hour of a Low one.
4. Each phone waits for a random moment before the headcount closes, and fetches the list whether or
   not it was there. If it was, it sends a proof (`circuits/headcount.circom`, 7,912 constraints) that
   one entry on the list is its own and holds a reading in that zone and time. It sends no name, key or
   signature.
5. With the proof goes a **mark**, `Poseidon(secret, headcount id)`. It is the same however often one
   phone proves, so a phone counts once, and different in every headcount, so nobody can tell that two
   marks are the same phone's.

| Rule | What it stops | Rejection |
|---|---|---|
| The time is over, 5 minutes to 24 hours long, and the headcount is open for 1 to 60 minutes | Watching people arrive | `bad-window`, `stale-question` |
| Approval, signature, purpose and the owner's permission, as for a question | As for a question | As for a question |
| The area is a registered zone without a site key | Counting in a small circle; counting without the codes a site asks for | `unknown-zone`, `needs-code` |
| At least 7 phones could be counted | A number that points at somebody | `too-few-phones` |
| At most 32,768 batches, 2,000 from one phone | One phone filling the list | `too-many-batches` |
| The organisation's daily limit, counted apart from its questions | Comparing many headcounts to see who came and went | `over-budget` |

A number below 5 is shown only as "too few". The number shown also stays 2 short of all the phones that
could count, because "everybody" says something about each of them. When a headcount closes, the
server deletes the list, and the marks beyond the number it shows. A phone sends nothing if the list
has too few entries of others to hide among.

## 12. The signed log

The server writes down what happens, and each entry holds the hash of the one before it:
`queryguard/audit/v1 ⏎ number ⏎ time ⏎ type ⏎ previous hash ⏎ details`. An entry is written in the same
transaction as the change it describes.

| Entry | What it holds |
|---|---|
| `authorizer` | The new admin's key |
| `registry` | The edition's number, how many zones and verifiers it has, and its signature |
| `consent` | The verifier, the yes or no, a hash of its signature, and the questions a no closed |
| `batches` | How many batches came in since the last such entry, and the root of a hash tree over them |
| `question`, `headcount` | Who asked, for what, about which area and time |
| `answer`, `counted` | How it ended |
| `refusal` | A question the server didn't pass on, and why |
| `erasure` | That a phone was erased, and how much went |

A phone appears only as a salted hash. Its id and the salt are kept beside the entry, and are forgotten
after a year or when the phone is erased. What is left can't be matched to it any more, and the hashes
still hold.

**Signed heads.** Over the entries the server builds a Merkle tree, as Certificate Transparency does
(RFC 9162). At most once a minute, when somebody asks, it signs how far the log has come:
`queryguard/log-head/v1 ⏎ size ⏎ root ⏎ time`, with the key named in the admin's rules. With a head and
a few hashes, a phone, a verifier, or anybody with a receipt can check that an entry is in the log word
for word, and that the log only grew since they last looked. If it didn't, they hold two heads that
can't both be true, both signed by the server.

**What came first.** Just before every other entry, the batches that came in since are put on record.
So "this batch was there before the question" is the order of two entries, not the server's word. The
server names a question's entry when it takes the question, and that entry's hash covers everything
before it.

**What it can't show** is that the server wrote down everything it should have, or that it shows
everybody the same log. Two people find that out by comparing heads. The `batches` counts and the log's
size also show roughly how busy the server is.

## 13. The verifier's own check, and receipts

The dashboard doesn't take the server's word for an answer. `checkAnswer` in `check.ts` runs in the
browser, and checks, in order:

1. This verifier signed this question, word for word, with the key in this browser.
2. There is one proof for each part of it.
3. The zone is in the edition the answer names, which the admin signed, and contains the area asked
   about.
4. The public key gives this phone's id.
5. For each part: the batch is one this phone signed and covers some of that part's time, and the proof
   verifies against numbers worked out here.
6. The rating (score, level, findings, gate) is what the phone's own signed counts give for the worst
   batch.
7. A step-up is a batch this phone signed, as described. A batch blamed for a denial is one too, is
   rated Low, and lies within an hour of a proof's time.
8. A site code is mentioned exactly if the zone needs one, and is genuine, from that time, and sealed by
   this phone.
9. The outcome is the one the gate's rules give for all of that. A server can't pass off a denied answer
   as proved, or deny an accepted one.

Once the server has signed that far, `checkLogged` in `log.ts` checks the rest: the question and its
ending are on record, the batches were there before the question, and a step-up's came after it and
before the answer.

A **headcount** is checked the same way: signed by this verifier, in a zone from the rules, with as many
different marks as the number says, each with a proof that verifies.

**Receipts.** `Save a receipt` puts all of this in one file: the question, the answer, the edition, and
the log's part. `/check` and `npm run check -- <file>` check it again without the dashboard or the
account. A receipt convinces anybody who trusts the admin's key, so it should be kept as carefully as
any other record about a person.

**What stays the server's word:** when a site code's batch arrived, that no other Low batch lies near a
proof, that no site code came, and the list behind a headcount. An answer without a proof can't be
checked at all: a server can always hold one back. And which person a phone belongs to is for its owner
to say. The phone shows its id.

## 14. What the phone's owner can do

- **Allow and stop** each verifier, and answer by hand instead of automatically.
- **Private places.** A circle of 250 m around where the phone is, moved 40 to 150 m aside so that the
  circle wouldn't give away the spot. Readings there are recorded and sealed like any other, but never
  used for an answer or a headcount. The verifier sees "no proof".
- **Quiet hours.** The same for a time of day.
- **Pause.** Records nothing. That leaves a gap, which does show.
- **See what left the phone,** message by message, and what the server's log says about it. The phone
  checks the log against its own record: a question it was asked has to be in there.
- **Take a copy** of everything the server has about the phone, and **erase** it. Erasing ends all
  permissions, deletes the batches, and closes the phone's account for good. Answers that verifiers
  already have are kept until their year is over, and the page says how many.
- **Read how the location is used,** in English, Hindi or Marathi, and who runs the server.

These requests are signed as `queryguard/own/v1 ⏎ log|data|erase ⏎ deviceId ⏎ time`.

| What | Kept for |
|---|---|
| Readings | On the phone only, for `phoneDays`: a day, unless the admin chose up to 7 |
| A phone's sealed batches | A day longer than that |
| Questions, answers and what they rest on, closed headcounts, and which phone a log entry is about | `keepDays`: a year, unless the admin chose otherwise |

## 15. HTTP

The server describes every address itself, with the fields and refusals of each, as OpenAPI 3.1 at
`/api/openapi.json`. **Developers** on the website shows the same.

| Method and path | Who calls it | What it does |
|---|---|---|
| `GET /api/health`, `GET /api/ready` | anyone | The server's clock; whether it can use its database |
| `GET /api/metrics` | a monitor, with a token of its own | Figures ([operations.md](operations.md#7-watch-it)) |
| `GET /api/map`, `GET /api/openapi.json` | anyone | Where map pictures come from; what all of these take and answer |
| `GET /api/registry`, `GET /api/registry/:version` | anyone | The edition in force, or an earlier one, and who signed it |
| `POST /api/registry` | the admin, by the edition's own signature | Publishes an edition |
| `GET /api/log?since=` | anyone | The log's latest head, and that it continues the one of that size |
| `GET /circuit/:file` | anyone | `geofence` and `headcount`, each as `.wasm`, `.zkey` and `_vkey.json` |
| `POST /api/sites` | a site screen | Says that it is there. It counts for nothing until the admin links it |
| `POST /api/devices` | phone | Registers a key |
| `POST /api/consents` | phone | A signed yes or no for a verifier |
| `POST /api/members` | phone | The number it is counted by, or none |
| `POST /api/commitments` | phone | A signed batch. The reply holds its number |
| `GET /api/devices/:id/inbox` | phone, signed | Open questions and headcounts, its permissions, the edition's number |
| `POST /api/responses` | phone | A signed answer. The reply says how it closed the question |
| `GET /api/devices/:id/log?since=`, `GET /api/devices/:id/data`, `POST /api/devices/:id/erase` | phone, signed | What the log says about it; everything the server has; erase it |
| `GET /api/headcounts/:id/entries`, `POST /api/headcounts/:id/marks` | a phone, without saying which | The list; one phone's mark and proof |
| `GET /api/me`, `POST /api/me/key` | verifier | Its account; the key its dashboard signs with |
| `GET /api/me/audit?since=` | verifier | The log's entries about it |
| `GET /api/devices` | verifier | The phones that let it ask, and how many questions are left for each |
| `POST /api/queries`, `GET /api/queries`, `GET /api/queries/:id` | verifier | Ask; its questions with their answers |
| `GET /api/queries/:id/log` | verifier | The log's part in one answer |
| `POST /api/headcounts`, `GET /api/headcounts`, `GET /api/headcounts/:id` | verifier | The same for headcounts |
| `GET /api/hook`, `PUT /api/hook`, `DELETE /api/hook`, `POST /api/hook/test` | verifier | Its [webhook](#webhooks) |
| `GET /api/admin/setup`, `POST /api/admin/claim` | whoever wants to be the admin | Whether it takes a setup code; becoming the admin |
| `GET /api/admin/verifiers`, `POST /api/admin/verifiers`, `POST /api/admin/verifiers/:id/token` | admin, signed | The accounts; a new one; a new token for one |
| `POST /api/admin/verifiers/:id/close` | admin, signed | Ends an account: its token stops working and its permissions end |
| `GET /api/admin/sites` | admin, signed | The site screens heard from in the last hour |
| `GET /api/admin/audit?after=` | admin, signed | The whole log, 1,000 entries at a time |
| `GET /api/door`, `POST /api/door` | a page on the server's own computer | The door for phones, below |

- **A verifier** sends its token as `Authorization: Bearer <token>`.
- **A phone and the admin** send `x-qg-time` and `x-qg-signature`. The admin's covers
  `queryguard/admin/v1 ⏎ method and address ⏎ time ⏎ body`. Both work for a minute.
- **Status codes:** 400 malformed, 401 not signed in or no fresh signature, 403 not approved or not
  allowed, 404 not found (another verifier's question reads the same), 409 refused by a rule, whose name
  is in `reason`, 410 for a phone that was erased, 429 for too many requests, with `Retry-After`.
- **Input** is checked against a schema. Nothing is converted, and unknown fields are refused. A request
  is at most 64 KB, an edition 1 MB with at most 2,000 zones and 1,000 verifiers. Big numbers travel as
  decimal strings.
- **Every answer** says `nosniff`, `no-referrer` and `X-Frame-Options: DENY`. A page also gets a
  Content-Security-Policy: it runs only this server's scripts, sends nothing anywhere else, and loads
  nothing from elsewhere but map pictures.
- **Any other address** gets the app's page.

### Programs

A program is a verifier like any other: it has an account, a key the admin approved, and signs each
question. `queryguard-client.mjs`, which every server hands out with its own circuit keys in it, does
that and checks each answer as the dashboard does. Its key is a text to keep like a password: `qgk_`
and 96 bytes in base64url, the private number and the public point (`keyText.ts`).

### Webhooks

When a question has ended, or a headcount has closed, the server can tell the verifier's own system. It
sends a message by the [Standard Webhooks](https://www.standardwebhooks.com) rules: `webhook-id`,
`webhook-timestamp`, and `webhook-signature`, an HMAC-SHA-256 with a secret that only the two have. The
message holds the question's id and how it ended, and nothing about the phone. It is only the server's
word: the receiver fetches the answer and checks it.

- What doesn't get through is tried again nine times, over about three days.
- Messages go only to public https addresses, or to computers named in `QG_HOOK_HOSTS`. The server looks
  the name up once and connects to exactly that address, and follows no redirects. So nobody can use it
  to reach into the network it stands in.
- On Vercel there are none, because nothing keeps running there between requests.

### Sealed files

The admin's recovery file and the copy of a dashboard are locked with a passphrase: PBKDF2 with SHA-256
and 1,000,000 rounds, then AES-256-GCM (`sealed.ts`). What the file is for stands in the clear and is
part of what is checked. Whoever has both the admin's file and its passphrase is the admin.

### The door for phones

A browser gives a page GPS, the camera and keys only over HTTPS or on `localhost`. So for phones on the
same network the server can open a second address over HTTPS, with a certificate it makes itself for
this computer's addresses (396 days, renewed 30 days before it ends). It is shut until somebody opens it
on `/connect`, on this computer. Whoever comes in by it can't become the admin without a code, and can't
work the door. A page counts as "on this computer" only if both the connection and the address it asked
for are local, so a website can't reach in through a name that points here.

## 16. Storage

Everything is in one SQLite file, through Node's own `node:sqlite`. Each rule that must hold when
requests arrive at the same moment is checked and applied in one transaction, together with its entry
in the log: a batch's order, a permission and the questions it closes, a question and the daily limit,
the first answer, a setup code, an edition's number.

The schema has a version, now 7. Files from version 4 on are brought up to date in place. Older ones
are set aside as `<name> (version N).db`, and an empty one is started. Everything goes through the
`Store` interface, so moving to PostgreSQL wouldn't touch the rules.

The server never receives a phone's coordinates. A test runs a full question and answer, then searches
every table for them.

## 17. Numbers

| Name | Value | Where |
|---|---|---|
| `maxClockSkew` | 60 s: how far a phone's clock may run ahead | `server.ts` |
| `LATE_AFTER` | 600 s: how long after its last reading a batch counts as on time | `integrity.ts` |
| `MAX_BATCH_SECONDS` | 3600 s: the longest time one batch covers | `commitment.ts` |
| `queryTtl`, `MAX_QUESTION_SECONDS` | 600 s: the longest a question stays open, for the server and for the phone | `server.ts`, `guard.ts` |
| `maxConsentAge` | 300 s: how old a permission's signature may be | `server.ts` |
| `maxRequestAge` | 60 s: the same for a question, or a signed request | `server.ts` |
| `setupCodeTtl` | 900 s | `server.ts` |
| `signLogEvery` | 60 s: how often the log is signed, at most | `server.ts` |
| `BUDGET_SECONDS` | 24 hours | `registry.ts` |
| `MAX_TRIES` | 3 proofs for one question | `answering.ts` |
| `TAINT_SECONDS` | 3600 s: how far a Low batch reaches | `integrity.ts` |
| `CHECKS` | The integrity checks' limits | `integrity.ts` |
| `SLOT_SECONDS`, `CODE_ARRIVAL_SECONDS` | 30 s and 180 s, for site codes | `siteCode.ts` |
| `LEAST_SHOWN`, `SPARE`, `MOST_FROM_ONE` | 5, 2 and 2,000, for headcounts | `headcount.ts` |
| `RETRY_AFTER` | 5 s to 24 hours: when a webhook that failed is tried again | `hooks.ts` |
| `ADDRESS`, `ROUTES`, `PHONE`, `VERIFIER` | How often one sender may ask | `limits.ts` |

## 18. Breaking the rules on purpose

A passing test says little unless it can fail. So we changed the code one rule at a time, to something
wrong, and ran the tests: 650 changes. A test failed for 649. The last one took out the check that the two
halves of a signing key belong together, and there the import of the key refuses it already.

| What was changed | Changes |
|---|---|
| The server and its storage | 115 |
| The HTTP routes, the door, its certificate, the pages' policy | 94 |
| The signed log: its hash tree, its signatures, what readers check and are told | 87 |
| The phone: sealing, remembered places, GPS, motion, the integrity checks | 78 |
| Headcounts, and when a phone sends its mark | 48 |
| QueryGuard's rulings | 44 |
| The screens' own logic: the attendance sheet, the admin's draft, search, formats | 36 |
| Site codes and receipts | 33 |
| The attack lab | 30 |
| Recovery files and copies, keys as text, webhooks, request limits, the client, reports, working offline | 85 |

That is the latest round, for everything that was new or had been touched. Earlier versions had rounds
of their own: 491 changes to the rules for batches, permissions, questions, the gate and the registry,
and 151 to the attack lab. The five that no test caught there make no difference to what the code does.

## 19. Not covered

- **Self-reported counts.** In a browser, the phone app checks its own readings. Server and verifier can
  see that the rating follows from what it signed, not that the counts are true. Android's mock-location
  flag, Play Integrity and keys in the phone's hardware would change that. They need the Android app.
- **Patient fakes.** A fake location that moves at road speed while the phone is carried, or that starts
  at the place, looks like an honest one. So does one that glides there and then waits over an hour: a
  Low batch taints only an hour. A site screen stops these.
- **Phones without a motion sensor.** Glides are seen only where the browser reports motion. iPhones
  don't here.
- **When, not where.** The overlap limit is about area. An organisation can spend its daily questions on
  ever shorter times for one zone, or on following a phone from zone to zone. Only the daily limit holds
  that back.
- **What a verifier knows already.** The limits are rules about area, not differential privacy.
- **Traffic.** The server sees network addresses, so a dishonest one could tell which phone sent a mark
  in a headcount. It could also put made-up entries on the list.
- **The phone's record.** QueryGuard's limits go by it. Somebody who wipes their phone, or changes the
  app, gives away only themselves.
- **Proving "never there".** That needs a circuit that checks every reading of a batch: hundreds of
  thousands of constraints instead of 3,590.
- **One organisation under several names.** The limits go by the name in the rules. Only the admin can
  give one organisation two.
- **The circuits' keys** come from one computer (`scripts/build.ts`). Whoever kept its secret could
  forge proofs. Real use needs a ceremony with several people. Each server makes its own, so an answer
  can be checked only with the keys of the server it came from.
