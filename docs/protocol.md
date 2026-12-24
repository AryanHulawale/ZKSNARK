# The QueryGuard protocol (phases 2 to 5)

How a phone, the server, a verifier and the authorizer talk to each other, the rules that stop
each kind of cheating, how QueryGuard decides which questions get an answer, and how the server
judges how far a proof's evidence can be trusted. The code is in `packages/core/src/`:
- `device.ts`
- `registry.ts`
- `guard.ts`
- `overlap.ts`
- `answering.ts`
- `commitment.ts`
- `integrity.ts`
- `consent.ts`
- `protocol.ts`
- `server.ts`
- `store.ts`
- `audit.ts`
- `prover.ts`
- `check.ts`
- `wire.ts`

The HTTP routes are in `apps/api/src/app.ts`.

Every rule below has a test. They are in `test/`, in files named after the code they check, with
these besides:
- `test/authorizer.test.ts`: the authorizer, its editions and the verifiers' accounts
- `test/gate.test.ts`: the assurance gate on the server
- `test/api.test.ts`: the HTTP routes
- `test/cli.test.ts`: the two command-line tools

## Who's who

| Who | Holds | Does |
|---|---|---|
| **Authorizer** | A signing key, in the admin's browser | Signs the rules: the zones, the verifiers it approves and the limits |
| **Verifier** | A token to sign in with, and a signing key in its dashboard's browser | Signs questions, and checks the answers itself |
| **Phone** | A signing key, its readings, and QueryGuard's record of what it has answered | Signs batches, permissions and answers |
| **Server** | What the others signed, and the audit log. No signing key | Applies the same rules first, passes things on, verifies proofs and runs the assurance gate |

Every key is ECDSA P-256. In a browser it is made with WebCrypto, and its private half can't be
read out.

## The flow

```mermaid
sequenceDiagram
    participant A as Authorizer (admin console)
    participant P as Phone (prover)
    participant S as Server
    participant V as Verifier
    A->>S: claim(setup code, public key)
    V->>S: sign in, send the key its questions will be signed with
    A->>S: publish edition n (zones, approved keys, limits, signature)
    P->>S: register(public key)
    S->>P: the edition, and the authorizer's key
    Note over P: checks the signature, keeps to this authorizer from now on
    P->>S: permission(verifier, grant, time, signature)
    loop every batch (at most 1 hour of readings)
        Note over P: integrity checks on the batch's readings
        P->>S: commit(deviceId, root, tFrom, tTo, integrity counts, signature)
        S->>P: receipt with the batch's number
    end
    V->>S: question(phone, circle, tStart, tEnd, nonce, times, signature)
    Note over S: checks the approval, the signature, the permission and the daily limit, gives it a number
    P->>S: read inbox (signed, time-stamped)
    S->>P: open questions, each with its number
    Note over P: QueryGuard: ALLOW, COARSEN or DENY, or ignore it
    opt the gate will want a step-up
        P->>S: commit(the readings so far, then one fresh fix sealed on its own)
    end
    P->>S: proof for a registered zone (naming the fresh fix, if any), or a decline, or a refusal, signed
    Note over S: verifies the proof, then the assurance gate: PROCEED, STEP-UP or DENY
    S->>V: PROVED or DENIED (proof, public inputs, assurance, evidence), REFUSED or NO PROOF
    Note over V: checks the answer itself, the gate's decision included
```

1. **Set the rules.** The authorizer publishes an edition: the zones that may be asked about,
   the verifiers allowed to ask, each with its key, and the limits.
2. **Register.** The phone creates its key pair. Its device id is the first 128 bits of SHA-256
   of the public key. It fetches the edition in force and checks it.
3. **Allow.** The phone signs a permission for each verifier its owner lets ask, and a
   withdrawal when they change their mind.
4. **Commit.** Readings are grouped into batches; the web app seals one a minute. For each
   batch the phone runs the integrity checks (below) on its readings, gives every reading a
   random salt, builds a Poseidon Merkle tree, and signs `(deviceId, root, tFrom, tTo,
   counts)`. `tFrom` and `tTo` are the times of the first and last reading. Only this signed
   commitment leaves the phone. The server's receipt gives the batch's number.
5. **Ask.** The verifier's dashboard writes the question itself: the phone, a circle, a time
   window, a random 248-bit nonce, and when it was asked and runs out. It signs all of that.
   The server applies the rules below and gives the question a number.
6. **Rule.** The phone reads its inbox. QueryGuard checks the question and rules on it: answer
   for the zone asked about, answer for a wider one, refuse, or ignore it.
7. **Answer.** For the zone QueryGuard picked, the phone looks for a committed reading that is
   inside it and inside the **effective window**: the question's window clipped to the batch's
   signed span. It looks only in batches numbered before the question, and of those it picks
   the one the gate will treat best.
   - If it finds one, it sends a proof bound to the nonce and signs the answer with its
     device key. If the gate will want a step-up, it first seals the readings it has so far
     (batches can't overlap, so they must go first), then one fresh fix in a batch of its
     own. It sends both and names the fresh one in the answer.
   - Otherwise it sends a signed decline.
8. **Judge.** The server verifies the proof, then applies the assurance gate (below). A
   denied answer keeps its proof, so the verifier gets both results: whether the proof holds,
   and how far its evidence can be trusted.
9. **Result.** The verifier sees `waiting`, `proved`, `denied`, `refused` or `no-proof`. It
   never sees coordinates.
10. **Check.** For a proof, proved or denied, the verifier's dashboard checks the answer
    itself instead of taking the server's word for it. See "The verifier's own check" below.

## QueryGuard (phase 5)

One proof says little: "inside this zone at some moment in that time". Many together can say a
lot. A verifier that may ask about any circle, as often as it likes, can move a small circle
around until the answers give the place away. QueryGuard stands in front of the prover, on the
phone, and stops that. The authorizer sets the rules, and the phone applies them itself, so
neither the server nor a verifier can get around them.

### The rules: one signed registry

The registry is one document: the limits, the zones and the approved verifiers. The authorizer
signs the whole of it. Each version is an **edition** with the next number, so taking a zone or
a verifier away means publishing an edition without it.

| Limit | Default | Choices | What it means |
|---|---|---|---|
| `gridStep` | 1000 | 500, 1000, 2000, 5000 or 10,000 | Zones are centred where the lines of a grid cross. The step is in millionths of a degree: 1000 is 0.001°, about 111 m of latitude |
| `minRadiusMetres` | 100 | 50 to 2000 | No zone has a smaller radius |
| `budget` | 10 | 1 to 200 | Questions one organisation may ask one phone in any 24 hours |
| `narrowestMetres` | 100 | 10 to `minRadiusMetres` | An organisation's answers, put together, never place a phone in less area than a circle of this radius |
| `refusals` | `explained` | `explained`, `uniform` | Say why a question was refused, or let a refusal read as "no proof" |

A zone has an id, a name, a centre on the grid and a radius of whole metres, at most 5 km. A
verifier has an id, a name, an organisation, its public key and the time its approval runs out.

The signed text is `queryguard/registry/v1 ⏎ version ⏎ issuedAt ⏎ limits ⏎ zones ⏎ verifiers`,
where ⏎ is a line break. The last three are written as JSON arrays, so nothing in a name can pass
for another field.

The server checks an edition when it is published. Every phone and dashboard checks the
signature and the edition's own rules again for itself.

| Rule | What it stops | Rejection |
|---|---|---|
| There is an authorizer, and it signed the edition | Rules from anyone else | `no-authorizer`, `bad-signature` |
| The limits are among the choices above; each zone is on the grid, no smaller than the smallest and at most 5 km; ids are used once; names are 1 to 80 characters; keys look like keys | A mistake, or a careless authorizer, giving away more than the rules mean to | `bad-registry`, with the problem in words |
| An organisation's name is spelled one way | A second spelling with a daily limit of its own | `bad-registry` |
| Each approved verifier has an account on this server | An approval nobody could use | `bad-registry` |
| Its number is one more than the last edition's | Bringing back an old edition | `not-next-version` |

A phone takes an edition only from the authorizer it knows, and only with a higher number than
the one it has. Whatever it doesn't take, it keeps to the rules it has.

### Approving a verifier

An account lets a verifier sign in. Asking takes the authorizer's approval too:

1. The admin adds the account, in the console or with `npm run verifier -- add`, and hands over
   its token.
2. At its first sign-in, the dashboard makes a key pair and sends in the public half.
3. The console shows the key's fingerprint: the first 80 bits of its SHA-256, as five groups of
   four hex digits. The verifier reads out the one on its own screen. If they match, the admin
   approves the key, for 180 days unless the date is changed, and publishes.

So a stolen token isn't enough to ask: the thief's browser has another key. The console shows
when an account sends in a key other than the approved one, and the dashboard warns its owner.
Accounts, tokens and keys take effect at once; an approval counts from the edition it is in.

### The authorizer, and changing it

`npm run admin -- setup` prints a setup code: `qga_` and 18 random bytes. Whoever enters it in
the console becomes the authorizer, with a key made in that browser. Only the latest code works,
once, for 15 minutes, and the server keeps only its SHA-256.

Entering another code replaces the authorizer:
- **On the server,** the old one's rules stop counting at once, so no question gets through until
  the new one publishes. Its first edition carries on the numbers. The console fills in the old
  zones and limits to start from, but not the verifiers: approving a key vouches for it, so the
  new authorizer has to do that itself.
- **On a phone,** nothing changes until its owner accepts the new key. A phone keeps to the first
  authorizer it meets, so whoever takes over a server can't change the rules on the phones. Until
  then the phone goes by the edition it has, and still answers a verifier approved there. When
  the owner accepts, the old rules go and so does every permission, because the new authorizer may
  use the same id for someone else. QueryGuard's record stays, so the limits don't start afresh.

### What the phone checks

QueryGuard checks each question in this order and stops at the first that fails.

| Check | If it fails |
|---|---|
| The phone has rules | Ignored: `no-rules` |
| The verifier is approved in them, and the approval hasn't run out | Ignored: `not-approved` |
| The approved key signed exactly this question, for this phone, and its id is its own | Ignored: `bad-signature` |
| The phone's owner lets this verifier ask, by the phone's own record | Ignored: `not-allowed` |
| It hasn't run out, wasn't asked more than 5 minutes in the future, and stays open at most 10 minutes | Ignored: `stale` |
| It hasn't been answered. If the answer may not have arrived, the ruling is the one made before | Ignored: `repeated` |
| The organisation has asked this phone fewer questions than the limit in the last 24 hours | **DENY**: `over-budget` |
| A registered zone covers all of the circle asked about | **DENY**: `no-zone` |
| The answer for one of those zones can't place the phone in too small an area. The smallest that passes is used | **DENY**: `too-narrow` |

If all of them pass, the ruling is **ALLOW** when the zone is exactly the circle asked about, and
**COARSEN** when it is a wider one. The fourth answer in the report, **STEP-UP**, belongs to the
assurance gate: it is about how far the evidence can be trusted, not about who is asking.

An ignored question gets no answer at all, because nobody entitled to one asked for it. The
server applies the same checks first, so the phone seldom sees one: mostly when it goes by
another edition than the server, say because its owner hasn't accepted a new authorizer.

The clock is the phone's own.

### The overlap limit

A proof says the phone was in a zone. "No proof" may only mean its owner said no, but a verifier
will read it as "it wasn't there", so QueryGuard does too. Put together, answers can place a phone
more closely than any one zone:
- a yes for two zones that overlap places it where they overlap;
- a yes for one and a no for the other places it in what is left of the first.

Which answers belong to the same place, only the phone's owner knows. Someone at home on Monday
night and again on Tuesday night is in the same place, whatever they answered from work in
between. So QueryGuard doesn't guess. Before it answers, it works out the smallest area that a
yes **or** a no could leave together with **any** choice of the organisation's earlier answers.
If that is less than a circle of `narrowestMetres` (less 1%, for rounding), it tries the next
larger zone around the question, and refuses if none passes.

- **Answers count for good,** not for a day. The phone keeps, for each organisation and zone,
  whether it has said yes and whether it has said no.
- **An answer that earlier ones already give away adds nothing,** so asking the same question
  again passes this check. It still uses up a question.
- **A denied proof counts as a yes:** it holds, so the verifier knows. A refusal counts as nothing.
- **It never looks at where the phone is,** only at zones asked about and answers given. The
  verifier knows both already, so a refusal tells it nothing new.
- **It takes every fix as exact,** and that is its weak spot. Near the edge of a zone, GPS error makes
  a phone that hasn't moved say yes one night and no the next, and how often it does tells how near the
  edge is. The limit counts only that both were said. In the attack lab, two weeks of nightly questions
  got past it for 23 homes in 60, and far past it for 11 of them: see
  [the attack lab](attack-lab.md#h3-night-after-night).

The areas are measured line by line across the circles, not estimated from points. With 200
earlier answers around the question it takes about 0.1 s on the laptop.

### The daily limit

All of an organisation's verifiers share one limit for each phone, counted over the last 24 hours.
A question refused for this limit doesn't use it up; one refused for any other reason does.

The phone counts a question from the moment it rules on it. The server counts it from its answer,
or from its expiry while there is none, so it never frees a question before the phone does. A
question left to run out unanswered counts on the server only.

The organisation is the one named in the registry. Renaming it there starts its limits afresh.

### Refusals

With `explained`, the verifier sees REFUSED and the reason. That gives nothing away: each reason
follows from the public rules and the verifier's own questions and answers.

With `uniform`, the phone sends an ordinary decline instead. The verifier's dashboard and the audit
log then say NO PROOF, and the server isn't told either. What this hides is the reason, not
everything: a verifier can still work out from the rules which of its questions had to be refused,
and a proof takes longer to make than a refusal. The phone's owner always sees the real ruling.

### Sending an answer

The order matters, because the limits are only as good as the phone's record:

1. rule on the question;
2. make the answer;
3. put it in the record, and save the record;
4. send it;
5. mark the question as dealt with once the server has taken the answer.

If the page is closed or the connection drops after step 3, the record may count an answer nobody
received, but it never misses one that somebody did. Only one tab can run the phone, because two
would each keep a record of their own.

- **Answering by hand.** The owner's yes covers only the ruling they were shown. If another answer
  has changed it since, nothing is sent and the phone shows the new one. Refusals go out by
  themselves.
- **A proof the server won't take** is followed by a decline, so the question doesn't hang. Both go
  in the record.
- **A lost batch.** If the server says it doesn't have the batch a proof came from (it was
  restored from a backup, say), the phone forgets that batch and proves from another. Each proof
  shows one more time the phone was in the zone, so a question gets at most three.
- **Which batch.** A proof shows which batch it came from. Among batches the gate would treat
  the same, with the same score, the phone picks by a secret draw. Taking the earliest would tell
  the verifier when the phone arrived. The draw is the random salt of each batch's first reading,
  so it comes out the same every time.

### The audit log

The server keeps a log, and each entry holds the hash of the one before it:
`queryguard/audit/v1 ⏎ number ⏎ time ⏎ type ⏎ previous hash ⏎ details`, hashed with SHA-256. An
entry is written in the same transaction as the change it describes.

| Entry | What it holds |
|---|---|
| `authorizer` | The new authorizer's public key |
| `registry` | The edition's number, how many zones and verifiers it has, and its signature |
| `consent` | The phone, the verifier, the yes or no with its time and signature, and any open questions a no closed |
| `question` | The question's id, the verifier, the phone, the circle and the times |
| `refusal` | The same, for a question the server didn't pass on, and why: `not-allowed` or `over-budget` |
| `answer` | The question's id, the outcome, the zone it is about, the reason for a refusal, and the rating and root behind a proof |

It never holds a phone's coordinates. It doesn't list batches, accounts, tokens, questions without
a valid signature from an approved verifier, or questions that ran out unanswered.

**Verify chain** in the console works out every hash again. A server could still rewrite the end
of the log and make the hashes fit, so the console also remembers the last entry it saw: the log
has to contain that entry. A verifier sees the entries about its own questions and permissions,
which aren't enough to check the chain.

## Integrity checks and the assurance gate (phase 4)

A proof shows that a committed reading was inside the zone. It can't show that the reading
was honest. So the phone checks each batch's readings as it seals them and signs the counts
with the batch; the server turns the counts into a rating, and the rating into a decision.
Only counts leave the phone, never readings.

### The checks, on the phone

| Check | Counted when | Constant |
|---|---|---|
| Jump | Two readings are further apart than any road speed allows: the distance, less both fixes' accuracy, over the time between them, is above 70 m/s. Two readings in the same second at different places count too | `maxSpeed` 70 m/s |
| Coarse fix | The fix claims an accuracy worse than 50 m | `coarseMetres` 50 m |
| Too exact | The fix claims an accuracy better than 1 m, which phone GPS doesn't give | `preciseMetres` 1 m |
| Gap | More than 2 minutes pass between two readings | `maxGap` 120 s |
| Simulated | The reading came from the demo's simulated mode | none |
| Clock off | The phone's clock was more than 30 s off the server's when the batch was sealed | `maxClockSkew` 30 s |

The readings are checked in time order, starting from the previous batch's last reading, so
a jump between two batches is still caught. A fix whose accuracy isn't a usable number is
treated as a fix with no accuracy.

The counts are part of what the phone signs:
`queryguard/commitment/v2 ⏎ deviceId ⏎ root ⏎ tFrom ⏎ tTo ⏎ counts`, where ⏎ is a line
break and the counts read
`readings=N simulated=N jumps=N coarse=N too-precise=N gaps=N clock-off=0|1`. Changing any
count breaks the signature.

### The rating

The score starts at 100:

| Finding | Score |
|---|---|
| Any jump | −100 |
| Any too-exact fix | −60 |
| Coarse fixes, half the readings or more | −30 |
| Coarse fixes, fewer than half | −10 |
| Gaps | −10 each, at most −30 |
| Clock off | −30 |
| Simulated readings | named, not scored |

The score never goes below 0. **HIGH** is 80 or more, **MEDIUM** 50 to 79, **LOW** below 50.
These weights are a first guess. Report section 6.4 asks for weights and thresholds tuned on
collected traces and attack runs. [The attack lab](attack-lab.md#fake-locations) shows what they
catch and what they let through, but on simulated fixes. The tuning waits for recordings from phones
that say how accurate each fix was; the public GeoLife traces don't.

### The gate, on the server

| The proof's batch is rated | Gate | Outcome |
|---|---|---|
| HIGH | PROCEED | PROVED |
| MEDIUM | STEP-UP | PROVED if the answer names a fresh batch that passes the step-up rules; otherwise DENIED |
| LOW | DENY | DENIED |

**Step-up.** The fresh batch must:
- be one the server holds for this phone, numbered after the question;
- start at or after the moment the question was asked, so every reading in it is new;
- be rated HIGH.

A step-up that names anything else counts as no step-up, so a MEDIUM proof is DENIED; the
answer isn't refused. A HIGH proof needs no step-up, and one named anyway is ignored.
The proof's signed text names the step-up, so nobody else can add or swap it:
`queryguard/response/v3 ⏎ queryId ⏎ proof ⏎ zoneId ⏎ root ⏎ proof points ⏎ step-up root, or
nothing`.

**One LOW batch taints the hour around it.** If another batch of this phone, rated LOW, lies
within an hour of the proof's effective window, on either side, the answer is DENIED whatever
its own rating. This is the session latch from report section 6.4: a phone can't make up for
a jump by proving from the clean batch next to it. The gate decides once, when the answer
arrives, from the batches the server holds then; a LOW batch that arrives later doesn't
change an earlier result.

**A denied answer keeps its proof.** A DENIED result still carries the proof, its public
inputs, the assurance and the evidence. The phone works out what the gate will make of a
proof before its owner answers by hand, and declining sends no proof instead. With
automatic answers on, the phone sends the proof anyway.

**What the verifier is told.** The assurance in each result holds the score, level, findings
and gate, and two references, each a root, a span and a level:
- `stepUp`: the fresh batch behind a step-up, if the server counted one;
- `taintedBy`: the LOW batch that denied the answer, if any.

The evidence carries the phone's signed commitments for both.

### Numbers

Batches and questions take their numbers from one counter. The receipt for an accepted batch
gives its number, and the phone's inbox gives each question's. The phone answers only from
batches numbered before the question, which is the server's `committed-after-query` rule
exactly. So the server never refuses its proof as `committed-after-query`, and a batch it
seals during a step-up is never taken for the proof's own.

## Rules the server enforces

The rules for publishing an edition are under "The rules: one signed registry" above.

### When a batch is committed

| Rule | What it stops | Rejection |
|---|---|---|
| Signed with the key of a registered phone | Forged batches; one phone posing as another | `unknown-device`, `bad-signature` |
| The integrity counts are possible: whole numbers, 1 to 1,024 readings, no count above the number of readings, a true or false clock flag | Counts no phone's checks could produce | `bad-integrity` |
| Times are whole seconds and `tFrom ≤ tTo` | Malformed spans that would break the ordering rule | `bad-span` |
| The batch covers at most 1 hour | Backfilling, e.g. one batch claiming to cover yesterday | `span-too-long` |
| The last reading is at most 60 s in the future | Committing "predicted" readings ahead of time | `from-the-future` |
| The batch arrives within 10 min of its last reading | Writing history later, once you know what will be asked | `committed-too-late` |
| The batch starts after the phone's previous batch ended | Keeping two histories for the same minutes and picking one later | `overlaps-earlier-batch` |
| A root is accepted once per phone | Sending the same batch again under a later span | `duplicate-root` |

**The same batch sent again** gets the same receipt, with the same number, however late it
comes. A phone that never got the first receipt then keeps a batch the server has. "The same"
means the whole signed text; if anything in it changed, the rules above apply.

**After a long pause.** If more than an hour has passed since the first reading in the open batch
(the computer slept, say), the phone seals what it has before it records the next reading. Added
to the old batch, the new reading would make it too long, and the server would refuse them both.

### Who may ask

A verifier needs three things: an account to sign in with, a key the authorizer has approved, and
the phone owner's permission.

**The account** is made in the console, or on the server:

```powershell
npm run verifier -- add <id> "<name>" "<organisation>"
```

- **Id:** 3–40 characters, made of lowercase letters, digits and inner dashes.
- **Organisation:** whose daily limit the verifier shares. Without one, the verifier's name is
  used. A name that differs from an existing one only in spaces or capitals becomes that one.
- **Token:** `qgv_` followed by 32 random bytes in base64url. It is shown once. The console, or
  `npm run verifier -- token <id>`, replaces it, and the old one stops working at once.
- **What's stored:** only the token's SHA-256.
- **Signing in:** the dashboard sends the token as `Authorization: Bearer <token>`.

**The key** is covered under "Approving a verifier" above.

**The permission** is signed by the phone at each change. The signed text is
`queryguard/consent/v1 ⏎ deviceId ⏎ verifierId ⏎ grant|revoke ⏎ time`.

| Rule | What it stops | Rejection |
|---|---|---|
| Signed by the registered phone it's about | Someone letting a verifier ask about a phone that isn't theirs | `unknown-device`, `bad-signature` |
| Names an existing verifier | Permissions for accounts that don't exist | `unknown-verifier` |
| Signed within 5 minutes of the server's clock | A signed message kept and used much later | `stale-consent` |
| Signed after the phone's last change for that verifier | Replaying an old "yes" to undo a later "no" | `stale-consent` |
| A "no" closes that verifier's open questions to the phone as NO PROOF | Answers to questions after permission was withdrawn | — |
| A verifier lists only the phones that currently allow it | Seeing phones that said no | — |

The phone goes by its own record of who may ask, not the server's. Where the two differ, it tells
the server again.

### When a verifier asks

The verifier signs the whole question:
`queryguard/question/v1 ⏎ verifierId ⏎ deviceId ⏎ latitude ⏎ longitude ⏎ radius ⏎ tStart ⏎ tEnd ⏎
nonce ⏎ issuedAt ⏎ expiresAt`. The circle's three numbers are written as the circuit's own whole
numbers, so everyone writes the same text. The question's id is the first 16 bytes of the text's
SHA-256. The phone signs its answer over that id, so an answer can't be moved to a question that
says something else.

| Rule | What it stops | Rejection |
|---|---|---|
| The times asked about are whole seconds, and don't end before they start | Questions no batch could answer | `bad-window` (HTTP 400) |
| The nonce is below 2²⁴⁸ | A number the circuit can't hold | `bad-nonce` (HTTP 400) |
| There are rules in force | Questions no phone would answer | `no-rules` |
| The verifier is approved in them, and the approval hasn't run out | Asking with only an account | `not-approved` (HTTP 403) |
| The approved key signed exactly this question | A stolen token; a question changed on the way | `bad-signature` |
| It was signed within the last minute, and stays open at most 10 minutes | A signed question kept and used later | `stale-question` |
| It hasn't been asked before | The same question sent twice | `repeated` |
| The phone currently lets this verifier ask | Questions its owner never agreed to | `not-allowed` (HTTP 403) |
| The organisation has asked this phone fewer questions than the limit in the last 24 hours | Asking until the answers add up | `over-budget` |

An unknown phone gets the same `not-allowed` as a phone that said no, so a verifier can't find out
which phones exist. The last two rejections go in the audit log.

### Reading the inbox

The phone reads its questions with:

```
GET /api/devices/<deviceId>/inbox
x-qg-time: <now, in Unix seconds>
x-qg-signature: <signature>
```

The signature is over `queryguard/inbox/v1 ⏎ deviceId ⏎ time`, and is accepted only within
60 s of the server's clock. The answer lists the phone's open questions, each with its
number, its current permissions, and the number of the edition in force, so the phone knows when
to fetch a new one. Anyone else gets 401: a question reveals which zone a verifier is interested
in, so only the phone may read it.

### When a phone answers

| Rule | What it stops | Rejection |
|---|---|---|
| The question exists and is still open | Answering made-up, already answered or stale questions | `unknown-query`, `not-pending`, `expired` |
| The answer is signed by the phone that was asked | Others answering, declining or refusing for it, which would close the question | `bad-signature` |
| The zone it names is in the edition in force | An answer about a place nobody registered | `unknown-zone` |
| That zone contains the circle asked about | A proof about some other place | `wrong-zone` |
| The batch is one this phone committed | Borrowing a proof from a phone that really was on site | `unknown-commitment` |
| The batch was committed before the question | Making up a batch after seeing the question | `committed-after-query` |
| The question's window overlaps the batch's signed span | Using a batch from other minutes | `window-not-covered` |
| The server builds the proof's public inputs itself: root, nonce, the named zone and the effective window | Reusing a proof for another question or a wider zone; using a hidden reading outside the signed span | `invalid-proof` |
| Only the first valid answer counts, even if two arrive at once | Double answers | `not-pending` |
| The gate decides from the counts the phone signed: PROVED or DENIED | Trusting a proof whose evidence the phone's own checks flagged | — (DENIED) |
| A step-up counts only if it names a fresh batch of this phone's, numbered after the question, started after it was asked, rated HIGH | Passing off an old batch, or another phone's, as the fresh fix | — (DENIED) |
| Another batch of this phone, rated LOW, within an hour of the proof's time denies it | Making up for a jump with the clean batch next to it | — (DENIED) |

A rejected answer leaves the question open, so junk sent by someone else can't close it. A
denied answer closes the question, like a proved one.

The texts for an answer without a proof are `queryguard/response/v1 ⏎ queryId ⏎ decline` and
`queryguard/response/v1 ⏎ queryId ⏎ refuse ⏎ reason`.

### What the admin does

Every request to the admin routes is signed with the authorizer's key, in the same two headers as
an inbox read. The signature is over `queryguard/admin/v1 ⏎ method and address ⏎ time ⏎ body, or
nothing`, and is accepted only within 60 s of the server's clock. Anyone else gets 401. Publishing
an edition isn't signed twice: the edition's own signature is the one that counts.

## The verifier's own check

A result with a proof, proved or denied, carries the zone it was answered for, the proof, its
public inputs, the **assurance**, and **evidence**: the phone's public key and the commitments it
signed for the proof's root, for the step-up batch and for the batch that tainted the answer. The
dashboard runs `checkAnswer` from `check.ts` in the browser; `test/check.test.ts` runs the same
function. It checks, in order:

1. This verifier signed this question, word for word, with the key in this browser.
2. The nonce is this question's.
3. The proof's five zone numbers are those of the zone the answer gives.
4. That zone contains the circle asked about.
5. The proof's time lies inside the question's window, and its start isn't after its end.
6. The public key hashes to the phone's id, and the commitment names that phone.
7. The commitment's root is the proof's root, and the phone's signature on it verifies.
8. The proof's time lies inside the batch's signed span.
9. The Groth16 proof verifies against the circuit's verification key.
10. The rating (score, level, findings and gate) is what the phone's signed counts give.
11. A step-up is a batch this phone signed, with the root, span and rating the assurance
    gives.
12. A batch blamed for a denial is one this phone signed, rated LOW, within an hour of the
    proof's time.
13. The outcome is the one the gate's rules give for all of that. A server can't pass off a
    denied answer as proved, or deny an accepted one.

So a server can't answer for a phone. It could make up readings inside the zone and a
valid proof from them, but it can't sign that batch as the phone. A test does exactly this
and the check refuses it.

A proof is about numbers, so the server sends the zone's numbers and no name. The dashboard takes
the name from the edition it checked. If no zone there is that circle any more, it shows the
numbers.

Five things stay the server's word:
- **Arrival order.** That the proof's batch reached the server before the question was
  asked, and a step-up's after it. Only the server sees the order things arrive in.
- **Nothing left out.** That no other batch rated LOW lies within an hour of the proof. A
  server could leave one out and turn a denial into a proof.
- **An answer without a proof.** "No proof" and "refused" can't be checked: a server can always
  hold an answer back.
- **Who the authorizer is.** The dashboard checks an edition's signature against the key the
  server gives, and shows that key's fingerprint. Compare it with the console's.
- **Whose phone it is.** Which person a phone id belongs to. The phone app shows its id; the
  verifier should get it from the phone's owner.

And one thing nobody checks yet: whether the counts are true. See "Not covered yet".

## Checked by breaking them

We weakened the code one rule at a time and confirmed that a test then fails. Every change that
makes a difference was caught. The lists for phases 2 to 4 were run again on the code as phase 5
left it, and every change in them was caught too.

**Server (phase 2), five rules:**
- one history per phone;
- committed before the question;
- the clipped window;
- only one answer counts;
- the batch belongs to the phone that was asked.

**Who may ask and the inbox (phase 3), eleven rules:**
- the permission's signature;
- the verifier must exist;
- the permission's age;
- an old "yes" can't undo a "no";
- a "no" closes open questions;
- asking needs a permission;
- asking needs a current "yes", not just any permission;
- the inbox signature;
- the inbox signature's age;
- the phone list shows only current permissions;
- a token's stored hash doesn't work as a token.

**HTTP (phase 3), five rules:**
- another verifier's question stays hidden;
- only the three circuit files are served from the build folder;
- an inbox refusal is a 401, not an empty 200;
- a token only counts after `Bearer `;
- unknown fields are refused.

**The verifier's check of the proof (phase 3), twenty-one variants:**
- steps 2, 3, 5, 6, 8 and 9 deleted outright;
- step 7's two checks deleted one at a time;
- each of the zone's five numbers on its own;
- the question window's start, end and order, each on its own;
- the batch span's start and end, each on its own;
- hashing the key to the phone's id;
- refusing an answer with no proof, and refusing a malformed one.

**The integrity checks (phase 4), thirty-three variants:**
- each check left out: jumps, same-second jumps, the accuracy allowance, the step from the
  previous batch, time order, coarse and too-exact fixes, simulated readings, gaps, the
  clock flag, and trusting an unusable accuracy;
- the coarse and gap limits made to count fixes exactly at the limit;
- each penalty left out, simulated readings not named, coarse fixes always cheap, gaps
  uncapped, the score not clamped, each level threshold lowered;
- MEDIUM proceeding, each step-up rule, each side of the taint, the decision ignoring a taint
  or letting a failed step-up through;
- the signed line dropping a count, and each of the three limits on well-formed counts.

**The gate on the server (phase 4), twenty rules:**
- counts not checked on commit; the step-up left out of the signed text;
- the gate ignored, or not taken from the rating;
- the taint: on one side only, from the proof's own batch, from a MEDIUM batch, not recorded,
  its search bounds swapped, touching spans not counted, batches found newest first;
- a step-up sent before the question accepted; references always rated HIGH;
- a denied answer without its evidence, missing step-up or taint evidence, the outcome hidden
  on close, the assurance or the counts not stored.

**The verifier's check of the gate, and the HTTP schemas (phase 4), twenty-one variants:**
- an answer with no assurance passing;
- the score, level, findings and gate, each not compared;
- the step-up not checked; references not checked for the phone's signature, or for their
  root, start, end or rating, each on its own; the question's time ignored;
- a blamed batch of any rating, not checked, or at any distance;
- the outcome not checked;
- the schemas letting through fractional counts, oversized batches, empty batches, a clock
  flag of any type, or a step-up that isn't a decimal string.

**Numbers (phase 4), eight lines:** the phone's check of a batch's number against the
question's; saving the number with the batch; leaving the step-up batch out; the number in
the receipt, in the inbox and in the store; and the number's trip through JSON, both ways.

**QueryGuard, the rules and the audit log (phase 5), 367 variants.** Two of them weren't caught,
because they change nothing: one adds zones that touch nothing to a measurement, and the other is
already stopped by the request's schema.

| Area | Variants | What was weakened |
|---|---|---|
| The registry | 73 | each field left out of the signed text; each rule for the limits, zones, verifiers, names and keys; which zones cover a circle, and in what order; when an approval runs out; how the 24 hours are counted |
| The console's draft | 30 | what a new edition starts from, its number, the list of changes, the id made from a zone's name, moving the zones to a new grid |
| QueryGuard's ruling | 48 | each check on a question left out or moved; which zone is picked; what counts against the daily limit; whose record an answer lands in; what a change of authorizer ends and what it keeps |
| The overlap limit | 17 | forgetting earlier answers; putting together only all of them at once; what counts as narrowing; how finely the area is measured |
| Circles | 7 | when one circle contains another, and when two are the same |
| Sending an answer | 27 | the order of proving, saving and sending; the owner's say; the step-up; the retry after a lost batch, and its limit |
| The phone's batches | 14 | which batch a proof comes from and which zone it is made for; forgetting a batch; sealing before a late reading |
| Signed texts | 27 | each field left out of a question, a proof, a refusal or an admin request; a question's id and number |
| The server's rules | 45 | setup codes, the authorizer, accounts and keys; each rule for asking; answers for a wider zone; a batch sent again; what a verifier is told |
| The database | 48 | counting questions; using a setup code once; the order of editions; permissions; what the audit log records, and who may read it |
| The audit chain | 11 | each field left out of the hash; each link not checked; a log rewritten or cut short |
| HTTP | 16 | each admin route left open; the status codes; the limits on a request's size and fields |
| The verifier's check | 4 | its own signature, and the zone |

## HTTP API

| Method and path | Who calls it | What it does |
|---|---|---|
| `GET /api/health` | anyone | The server's clock. A phone uses it to spot a wrong clock; the dashboard and the console sign with it |
| `GET /api/registry` | anyone | The authorizer's public key and the edition in force. After a change of authorizer, also the last edition of the one before (`superseded`), until the new one publishes |
| `POST /api/registry` | the authorizer, by its signature on the edition | Publishes an edition: at most 1 MB, 2000 zones and 1000 verifiers |
| `GET /circuit/geofence.wasm`, `geofence.zkey`, `verification_key.json` | anyone | The files the phone proves with and the dashboard verifies with |
| `POST /api/devices` | phone | Registers a public key. Repeating it is harmless |
| `POST /api/consents` | phone | A signed "yes" or "no" for a verifier |
| `POST /api/commitments` | phone | A signed batch with its integrity counts. The reply is `{ ok: true, seq }`: the batch's number |
| `GET /api/devices/:deviceId/inbox` | phone, signed headers | Open questions, each with its number (`seq`), current permissions, and the number of the edition in force |
| `POST /api/responses` | phone | A signed proof naming its zone (`zoneId`) and optionally a step-up batch (`stepUp`, a root as a decimal string); a signed decline; or a signed refusal with its reason. The reply's `state` is `proved`, `denied`, `refused` or `no-proof` |
| `GET /api/me` | verifier | Its account, with the last key sent in for it |
| `POST /api/me/key` | verifier | Sends in the key its dashboard signs with, for the authorizer to approve |
| `GET /api/me/audit` | verifier | The audit log's entries about it, newest first, at most 200 |
| `GET /api/devices` | verifier | The phones that currently allow it, and how much of its organisation's daily limit for each is used |
| `POST /api/queries` | verifier | Asks a signed question. The circle is a centre in degrees and a radius of 10–5000 m |
| `GET /api/queries` | verifier | Its questions, newest first, at most 200, each with its state, the zone it was answered for, the assurance and the evidence |
| `GET /api/queries/:queryId` | verifier | One of its questions. Another verifier's reads as not found |
| `POST /api/admin/claim` | whoever has a setup code | Makes a key the authorizer's |
| `GET /api/admin/verifiers` | authorizer, signed headers | The verifier accounts, with their keys |
| `POST /api/admin/verifiers` | authorizer, signed headers | Adds an account. The reply holds its token |
| `POST /api/admin/verifiers/:verifierId/token` | authorizer, signed headers | Replaces an account's token |
| `GET /api/admin/audit?after=N` | authorizer, signed headers | The audit log from after entry N, at most 1,000 entries at a time |

A batch's counts must be whole numbers from 0 to 1,024 (`readings` from 1) and a true or
false `clockOff`; anything else is a 400. Counts that are well-formed but impossible, such as
more jumps than readings, are a 409 `bad-integrity`.

| Status | Meaning |
|---|---|
| 400 | Malformed: too large, or it doesn't match its schema, or a question's times or nonce can't be right, or an account's id is taken. Nothing is converted on the way in, and unknown fields are refused |
| 401 | Missing or wrong token, or a signature on an inbox read or an admin request that doesn't check out |
| 403 | The authorizer hasn't approved this verifier, or the phone doesn't let it ask |
| 404 | Not found, including another verifier's question |
| 409 | A protocol rule refused it. `reason` names the rule, as in the tables above |

Big integers (zone numbers, nonces) travel as decimal strings. Request bodies are limited to
64 KB, an edition to 1 MB. Every response says `nosniff`, `no-referrer` and
`X-Frame-Options: DENY`.

## Storage

The server keeps everything in one SQLite file, through Node's built-in `node:sqlite`, so
there's nothing to install. `QG_DB` picks the file.

Each rule that must hold even when requests arrive at the same moment is checked and
applied in one step, together with its entry in the audit log:
- a batch's ordering check, and storing it;
- a permission change, and closing the open questions it affects;
- checking a question against the permission and the daily limit, and storing it;
- closing a question, with one conditional update, so only the first answer counts;
- using up a setup code, and changing the authorizer;
- checking an edition's number, and storing it.

Batches and questions share one sequence number, so "committed before the question" is
exact. The schema has a version number, and a database file from a different version is
refused rather than silently reused. Phase 5 is schema version 3, so a phase 4 file is refused:
move it aside and start a new one. Everything goes through the `Store` interface, so moving to
PostgreSQL later doesn't touch the rules.

The server stores:
- the authorizer's public key, and the hash of the latest setup code;
- every edition of the rules;
- device public keys;
- verifier accounts, with token hashes only, and the last key each dashboard sent in;
- each phone's current permission per verifier, with the phone's signature;
- signed roots with their time spans and integrity counts;
- questions (circle, window, nonce), with the verifier's signature;
- results with their proofs and assurance;
- the audit log.

It never receives a phone's coordinates. A test runs a full question and answer, then checks
every table: none of them appear anywhere.

## Settings

The server's rules, in `server.ts`:

| Setting | Default | Meaning |
|---|---|---|
| `maxClockSkew` | 60 s | How far a phone's clock may run ahead of the server's |
| `maxCommitDelay` | 600 s | A batch must arrive this soon after its last reading |
| `maxBatchSpan` | 3600 s | The longest time one batch may cover. The phone goes by the same number: `MAX_BATCH_SECONDS` in `commitment.ts` |
| `queryTtl` | 600 s | The longest a question may stay open |
| `maxConsentAge` | 300 s | A permission change must be signed this close to the server's clock |
| `maxRequestAge` | 60 s | The same for a question, an inbox read and an admin request |
| `setupCodeTtl` | 900 s | How long a setup code works |

A phone that is offline for longer than `maxCommitDelay` can't commit those minutes later,
so it can never prove anything about them. That's the price of the no-backfilling rule.

QueryGuard's limits aren't here: they are in the registry, because the authorizer sets them. A few
numbers are fixed in the code:
- the daily limit's 24 hours: `BUDGET_SECONDS` in `registry.ts`;
- the largest zone, 5 km: `MAX_RADIUS_METRES` in `registry.ts`;
- the phone's own 10 minutes for a question, and the 5 minutes a verifier's clock may be ahead:
  `MAX_QUESTION_SECONDS` and `MAX_CLOCK_SKEW` in `guard.ts`;
- three proofs for one question: `MAX_PROOFS` in `answering.ts`.

The integrity checks and the gate, in `integrity.ts`: the checks' constants are in the table
under "The checks, on the phone", and `TAINT_SECONDS` (3600 s) is how far a LOW batch's
taint reaches. The phone marks a batch "clock off" at 30 s, half the server's 60 s limit, so
a drifting clock shows in the rating before batches start being refused.

## Not covered yet

- **Organisations that pool their answers.** Each organisation has a daily limit and an overlap
  limit of its own, so two that share what they learn can go further than either alone: in the attack
  lab, two placed 92 phones in 100 more closely than the overlap limit allows. Report section 6.5
  proposes a rate-limiting nullifier tied to the authorizer. It isn't built. It would make one
  organisation behind many names count as one, and do nothing about two that really are separate.
- **GPS error.** The overlap limit takes every fix as exact, so an organisation that asks for many
  nights can get past it for some homes (see [The overlap limit](#the-overlap-limit)). Answering from
  one remembered position for as long as the phone stays put would close this.
- **When, not where.** The overlap limit is about area. A verifier can spend its daily questions
  on ever shorter times for one zone, to learn when someone arrived or left, or on following a
  phone from one zone to the next. Only the daily limit holds that back.
- **What the choice of batch shows.** The phone proves from the best-rated batch it can, so a proof
  from a lower-rated one shows that no better one in that time had a reading in the zone.
- **The phone's record.** QueryGuard's limits go by the record on the phone. **Forget this phone**
  starts it afresh, and a changed copy of the app could ignore it. Either gives away only that
  phone's own owner.
- **Self-reported counts.** On the web, the phone app reports its own counts. The server and
  the verifier can check that the rating follows from what the phone signed, but a changed
  copy of the app could sign clean counts. Android's mock-location flag, Play Integrity and
  hardware-backed keys are what make the counts trustworthy; they come with the Android app.
- **What the checks can't see.** A fake location moved at a believable speed passes every
  check. Stopping recording and starting again somewhere else shows only as a gap, which
  costs 10 points and doesn't deny on its own. In the attack lab both were accepted every time.
- **GPS against the network's location.** The blueprint also suggests comparing GPS with the
  rough location of the phone's network. It isn't done: an IP address says little about
  where a phone is, and the server would have to log it.
- **Software keys.** In a browser a private key can't be exported, but it isn't held in
  hardware, so someone with full control of the device could copy it. Android Keystore keys fix
  this for the phones. The verifiers' and the authorizer's keys are in browsers too.
- **Proving NO.** The circuit proves "was inside". A phone that was outside declines, and
  so does one whose owner says no. Either way the verifier sees "no proof".

  Proving "was never inside" would need a circuit that checks every reading in a batch:
  hundreds of thousands of constraints instead of about 6,500. Decide later whether that's
  needed.
- **A replayed request.** Within its minute, a signed inbox read or admin request that someone
  captured could be sent again: to read the same questions, or to get a new token for an account.
  HTTPS stops the capture.
- **Deleting an account.** There's no way yet to delete a verifier's account. Leaving it out of the
  next edition stops it asking.
