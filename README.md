# QueryGuard

Ask a phone "were you inside this place, at this time?" and get a proof, not its location.

This is the software for *Privacy-Preserving Spatial Verification via Zero-Knowledge and
QueryGuard* (DJSCE IT IPD 2026-27).

- **The phone** seals its location readings as it records them, and keeps the readings to itself.
  Asked about a place and a time, it answers with a zero-knowledge proof.
- **QueryGuard**, on the phone, rules on every question first. It answers for places the admin
  has published, widens a smaller one, and refuses when its answers put together would place the
  phone too closely.
- **The verifier** asks, and checks every proof in its own browser.
- **The admin** publishes which places may be asked about, who may ask, and the limits.

<p>
  <img src="apps/web/src/home/shots/verifier-light.webp" width="560" alt="The verifier's dashboard: a question about a zone on the map, and the phone's answer, proved">
  <img src="apps/web/src/home/shots/phone-light.webp" width="300" alt="The phone's screen: its position, the last batch it sealed, and the question it was asked">
</p>

## Start it

You need Node.js 24 or newer. Run these in this folder:

```powershell
npm install
```

```powershell
npm run build
```

```powershell
npm start
```

`npm run build` compiles the two circuits and makes their keys. It takes a minute or two, and is
needed once: run again, it keeps what is there. `npm start` builds the web app and starts the server.

Then open http://localhost:3000 and press **See it work**, then **Start the demo**. A college
with ten phones runs inside that page, with real keys, questions and proofs.

A database from an older version that the server can't bring up to date is kept under another
name, such as `queryguard (version 3).db`, and an empty one takes its place. The server says so
when it starts.

**For real use, on a server of your own**, read [docs/operations.md](docs/operations.md): Docker or
not, backups, monitoring, and what to settle first.

## The screens

| Address | What it's for |
|---|---|
| `/` | What QueryGuard does, with a phone to drag around and a real proof to make |
| `/industries` | Twelve kinds of use, from schools to fire drills: what it answers there, what it can't, and a setup to fill in |
| `/demo` | A demo for each of them, such as a college with ten phones: attendance, a headcount, and an attempt to pin one of them down |
| `/phone` | The phone: it records, seals, rules on questions and proves. Its owner's choices are here too |
| `/verifier` | Ask one phone, take attendance of many, or count heads without names. Lists of people, planned rounds and reports |
| `/admin` | Draw or import zones, approve verifiers, set the limits, read the audit log |
| `/developers` | Ask from your own software, or have it told: a client in one file, webhooks, the API |
| `/site` | A screen for the wall of a site. Its code changes every 30 seconds |
| `/check` | Check a receipt that a verifier saved |
| `/connect` | Let a real phone in |
| `/lab` | What the attack lab found, with an attack to step through on a map |

[docs/website.md](docs/website.md) is the guide to all of them.

**Ctrl+K** goes to any of them from any other. There is a light and a dark look, at the bottom of
the sidebar.

## Set it up by hand

One browser tab is enough: the phone goes on recording and answering while you are on the other
screens.

1. **Become the admin.** Open `/admin` on the computer that runs the server. The first browser to
   do so becomes the admin. It makes the key that signs the rules, and keeps it.
2. **Add a place.** Press **Open the map**, then **Add a zone**. The new zone is a circle 200 m
   across in the middle of the map. That is the Gateway of India, where the simulated phone starts
   as well. Name it `Gateway` and press **Done**.
3. **Add a verifier.** On **Verifiers**, press **Add a verifier**, give it a name and an
   organisation, and press **Add it**. Copy the token: it is shown only once.
4. **Sign in as the verifier.** Open `/verifier`, paste the token and press **Sign in**. This
   browser makes the verifier's key.
5. **Approve that key.** Back on **Verifiers**, press **Approve**. Compare the fingerprint, choose
   what the verifier may ask for, and press **Approve this key**.
6. **Publish.** Press **Review and publish**, then **Publish edition 1**. Nothing counts before
   this.
7. **Allow it on the phone.** Open `/phone`, go to **Privacy**, and switch the verifier on under
   **Who may ask**.
8. **Ask.** On `/verifier`, press **Ask this phone**. In a few seconds it says **Proved**, and
   under it **Valid, checked in this browser**.

### Things to try next

| Do this | What happens |
|---|---|
| Choose **Own circle**, click the map inside Gateway, set about 50 m, and ask | QueryGuard widens the circle to Gateway, and the phone proves that |
| Add a zone called `Jetty` that crosses Gateway (longitude 72.836), publish, and ask about it | The admin's map warns that the two cross. The phone refuses: with its answer about Gateway, this one could place it too closely |
| On the phone's **Privacy** page, press **Keep where I am now private**, and ask about Gateway | **No proof**, and the verifier can't tell why. The phone tells its owner |
| On the phone, open **Try to fool the checks** and choose **Jumps**. Move a few kilometres away and back, press **Seal now**, and ask | **Denied**. The proof holds, but readings within an hour of it were rated Low |
| Open an answer, press **Save a receipt**, and open the file on `/check` | The page checks everything again, by itself |

## On a real phone

Open `/connect` on the computer and press **Let phones in**. The page shows a code for the phone's
camera, and what to tap. The phone has to be on the same Wi-Fi.

- Windows may ask whether Node.js may use the network. Allow it, or no phone gets through.
- The phone warns that the connection isn't private, because this computer made its certificate
  itself. The page shows the certificate's fingerprint to compare.
- College Wi-Fi often keeps devices apart. Connect the computer to the phone's hotspot instead.

**Not tried on a real phone yet.** Chrome and Edge on a computer allow all it needs after that
warning: keys, GPS and the camera.

## On the internet

Push the repository to GitHub and import it on Vercel. `vercel.json` has the settings. The demo and
everything else then work in each visitor's browser, without an account. Once a Supabase database is
connected, people can also sign up, and use the same organisation from any computer or phone, with a
username for each person: [Put it on Vercel](docs/website.md#14-put-it-on-vercel) has the steps.

## Commands and settings

| Command | What it does |
|---|---|
| `npm run dev` | The server and the pages, reloading as you edit: http://localhost:5173 |
| `npm test` | The tests |
| `npm run backup` | Copy the database and the circuits' keys. `-- list` and `-- check <copy>` as well |
| `npm run restore -- <copy>` | Put a copy back. Stop the server first |
| `npm run build -- --again` | New keys for the circuits. Answers and receipts from before no longer check out |
| `npm run load` | How many phones this computer can serve |
| `npm run typecheck` | The type checks, for the server and for the web app |
| `npm run build:vercel` | Build what Vercel gets, in `.vercel/output` |
| `npm run preview:vercel` | Serve that on this computer: http://localhost:3100 |
| `npm run bench` | Measure the circuits on this computer, and write `docs/benchmarks.md` |
| `npm run admin -- setup` | Print a setup code, to become the admin from another computer or to replace the admin |
| `npm run verifier -- list` | List the verifiers' accounts. `add` and `token` work here too |
| `npm run check -- receipt.json` | Check a receipt without a browser |
| `npm run lab` | Run the attack lab again. Needs Python with NumPy, SciPy and matplotlib |
| `npm run lab:test` | The attack lab's tests. Needs pytest as well |

| Setting (environment) | If not set | What it does |
|---|---|---|
| `PORT`, `HOST` | `3000`, `127.0.0.1` | Where the server listens |
| `QG_DB` | `data/queryguard.db` | The database file |
| `DOOR_PORT`, `DOOR_HOST` | `3443`, `0.0.0.0` | Where phones come in, once you let them |
| `NODE_ENV` | | Set it to `production` behind another web server: becoming the admin then always takes a setup code |
| `QG_LOG` | `error` | How much the server writes to the terminal. `info` shows every request |

Backups, request limits, webhooks inside your own network, another source of maps and monitoring have
settings too: [all of them](docs/operations.md#4-settings).

## How it works

1. **Seal.** The phone takes a reading every 10 seconds. Once a minute it hashes the new ones with
   Poseidon, each with a random salt, into a Merkle tree, and signs the tree's root. Only the root
   leaves the phone. The server puts it on record in a signed log.
2. **Ask.** The verifier's browser signs a question: a place, a time, and what it's for.
3. **Rule.** QueryGuard goes by the rules the admin signed and by what it answered before. It
   never looks at where the phone was, so a refusal gives nothing away.
4. **Prove.** The phone shows, in zero knowledge, that one of its sealed readings lies in that
   place and time. The proof is 256 bytes and doesn't say which reading.
5. **Rate.** The phone also counts what looks wrong in each batch: jumps, gliding while it lies
   still, fixes that are too coarse or too exact, gaps, a wrong clock. The server turns the counts
   into High, Medium or Low. High counts, Low doesn't, and Medium needs a good fresh fix first.
6. **Check.** The verifier's browser repeats all of it: the proof, the signatures, the rating, and
   that the readings were on record before the question.

**[docs/technical-guide.md](docs/technical-guide.md) explains the whole project in easy words**: the
architecture, the tech stack, and how every algorithm works.
[docs/website.md](docs/website.md) explains the website, screen by screen.
[docs/protocol.md](docs/protocol.md) has every message, rule and limit.
[docs/research.md](docs/research.md) says which papers and products shaped the design.

| Folder | What's in it |
|---|---|
| `circuits/` | The two circuits, in Circom: "a reading was here" and "count me once" |
| `packages/core/` | The rules, for browser and server alike: hashing, signing, QueryGuard, the gate, the log |
| `packages/client/` | The client for programs, handed out as one file |
| `apps/api/` | The HTTP server, on Fastify and SQLite |
| `apps/web/` | The web app: one React app for every screen |
| `scripts/` | The commands above |
| `sim/` | The attack lab, in Python. It plays against the real rules |
| `test/` | The tests |
| `docs/` | The technical guide, the website, running a server, the protocol, the attack lab, the research, the measurements |

## Results

Measured on a laptop with an Intel i3-1315U ([docs/benchmarks.md](docs/benchmarks.md)). A phone
will be slower. **Records**, then **How fast is this phone?** measures one.

| | Where a phone was | Count me once |
|---|---|---|
| Constraints | 3,590 | 7,912 |
| Make a proof | 0.31 s | 0.45 s |
| Check a proof | 7 ms | 7 ms |
| Size of a proof | 256 bytes | 256 bytes |

The attack lab plays a verifier who asks one clever question after another, against simulated
phones. Most of it was repeated on real GPS traces, from Microsoft's GeoLife collection, with much
the same result. [docs/attack-lab.md](docs/attack-lab.md) has the method and every number.

| The report's hypothesis | What the lab found |
|---|---|
| **H1:** free circles find a phone fast | True. After 15 to 19 questions, nine phones in ten are placed within 50 m |
| **H2:** a fixed list of zones caps that | Not alone: it still ends about 11 m away. With the overlap limit the attacker gets stuck about 91 m away |
| **H3:** a daily limit holds one verifier, but not several together | A daily limit alone only slows one down. With the overlap limit, 14 nights of questions placed none of 60 homes too closely. Several organisations together are held by a shared limit |
| **H4:** refusals leak | Only if the guard looks at the answer first: that placed 90% of phones too closely. QueryGuard doesn't look, and placed none |

Honest verifiers still get their answers: all of them for attendance, 99% for home visits, and 66%
for a courier with 14 stops a day, who runs into the daily limit.

## Tests

`npm test` runs 919 tests, and `npm run lab:test` another 111. Each takes a few minutes. They make real
proofs and try to break every rule. To see whether they would notice a mistake, we put 650 mistakes
into the code, one at a time. For 649 of them a test failed, and the last one changes nothing.

Lines such as `ERROR: 4 Error in template Geofence_159` in the output are expected. They come from
tests that ask the circuit for a proof it must refuse.

## What it can't do

**What a proof can't tell**

- **Whether the GPS was honest.** In a browser the phone app counts its own suspicious readings,
  so a changed app could sign clean counts. Patient fakes get past an honest app as well: one that
  moves at road speed while the phone is carried, one that starts recording at the place, or one
  that arrives and waits over an hour. A site screen stops these, unless a friend at the site
  passes its code on at once.
- **Who carried the phone.** The server knows phones, not people.
- **That a phone was elsewhere.** "No proof" can mean that it was elsewhere, that its owner said
  no or keeps the place private, or that it didn't answer in time.

**What QueryGuard can't stop**

- **What a verifier knows already.** The limits are about how small an area the answers leave. They
  are not differential privacy.
- **Asking about times.** An organisation can use up its daily questions to learn when somebody was
  in a zone.
- **False alarms from its own limits.** An answer that would tell all organisations together too
  much reads as a plain "no". Give each site one zone, not two that cross. The admin's map warns
  about these.
- **A denied proof still says something:** that the phone claims to have been there.
- **Small doubts about headcounts.** Somebody with two phones counts twice, and the server could
  tell from the network address who sent what.

**What is taken on trust**

- **The first admin a phone meets.** Compare the fingerprint in **The rules in force** with the
  admin's.
- **The server, for a few things:** when a site code arrived, and that no Low batch was left out.
  It can't change its log unnoticed. It could show two people different logs, until they compare
  receipts.
- **The verifier, about the reason for a question.** It has to give one, and the phone shows it.

**What still stands between this and important use**

- **The circuits' keys were made on one computer.** Whoever kept the secret from that could forge
  proofs. Real use needs a ceremony with several people.
- **The curve, BN254,** gives about 100 bits of security, not 128.
- **A web page can't record in the background.** The phone's page has to stay open and in front.
- **The points behind High, Medium and Low** are a first guess. Setting them properly takes
  recordings from real phones.
- **Maps come from OpenStreetMap's servers** unless you name others. Those are for light use, and they
  learn the area on screen. That is why the phone shows no map while it uses its real position.
- **On Vercel each organisation is stored whole** after every change. That suits a class or an office,
  not thousands of phones.
- **Accounts are for the public website.** A server of your own has one admin's browser, and a recovery
  file to go on in another.
- **There is no password reset by email.** Another admin gives a new password.
- **SQLite in Node.js** is still marked experimental.
- **Nobody independent has checked the security,** and no lawyer the suggested setups.

## What's next

1. An Android app: recording in the background, keys in the phone's secure hardware, and Google's
   Play Integrity to vouch for the app.
2. A trial with real phones, and the rating's points set from its recordings.
3. A key ceremony with several people.
4. PostgreSQL, for more than one server.
