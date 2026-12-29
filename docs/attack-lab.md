# The attack lab

A program that plays the attacker. It asks QueryGuard's own code one question after another, and works
out from the answers where a phone must be. The lab measures the report's hypotheses H1 to H4 this way,
what honest verifiers still get, and how the integrity checks do against fakes.

- **See it:** run `npm start` and open http://localhost:3000/lab. The first thing there is one attack to
  step through on a map.
- **As pictures:** ten figures in `sim/figures/`, each with its finding as a title.
- **The numbers:** `sim/results/`, one JSON file an experiment. The page and all the figures are drawn
  from these.
- **In the report and the slides:** Section 10, and slides 10 to 12 and 14. They are from before two
  fixes that the lab led to, so they show QueryGuard doing worse over many nights and against
  organisations that pool. See [What it changed](#what-it-changed).

The report has its own words for some of this: a *query* is a question here, *binary search* is halving,
*entropy-greedy* is asking the most telling question first, and the *budget* is the daily limit.

The people in these numbers are simulated, with one exception. The report words H1 as being about real
traces, so the experiments about a single moment were run on those too, from Microsoft's GeoLife
collection. They came out the same: see [On real traces](#on-real-traces).

## What it found

| The report says | What we measured |
|---|---|
| **H1.** Unrestricted circle queries localize a point to under 50 m within a few dozen queries | **Holds, on simulated phones and on real traces.** 15 to 19 questions place nine phones in ten within 50 m (14 to 19 on real traces), whichever of three strategies the attacker uses |
| **H2.** A signed zone registry caps leakage at grid resolution regardless of query count | **Not by itself.** Circles centred on the grid, but of any radius, give away as much as free ones. A fixed list of zones does cap it, but about 11 m from the phone, far finer than the 100 m grid. With the overlap limit as well, the attacker gets stuck about 91 m away |
| **H3.** A per-verifier budget bounds leakage for a single verifier, but fails if verifiers collude; a rate-limiting nullifier narrows that gap | **The first part fails, the rest holds.** A daily limit only buys time: after two nights the attacker is about 10 m from a home. The overlap limit does bound it. Two organisations that pool get past the limits each has on its own; a limit on what everybody is told together stops them |
| **H4.** Refusals leak. Uniform responses reduce that but cost utility | **Holds for a guard that looks at the true answer before refusing:** 90% of phones end up placed too closely, and 46% if its refusals are hidden. QueryGuard refuses by public rules alone, so its refusals give away nothing, explained or not |

Two results still go against us:

- **Zones that cross cost honest verifiers answers.** Three organisations that each have a zone of their
  own round one site get only three answers in four, because of the limit for everybody together. With one
  zone for the site they get them all. See [Several organisations at one
  site](#several-organisations-at-one-site).
- **A patient fake still gets through** on a phone that somebody carries, or one that waits long enough.
  See [Fake locations](#fake-locations).

## What it changed

| What the lab showed first | What we built because of it |
|---|---|
| GPS error wears the overlap limit down. Near a zone's edge, a phone that hasn't moved says yes one night and no the next | The phone remembers the places it stays at, and answers from one fixed spot there |
| Two organisations that pool get past the overlap limit | A second limit, on what all organisations are told together |
| Every fake that kept to a road's speed got through | A position that glides while the phone lies still counts as faked, and a site can ask for a code from its own screen |

The overlap limit itself, and the rule that no refusal depends on where the phone was, were there before.
The lab shows what happens without them: see H2 and H4.

## How it works

**The phone is real, apart from the proofs.** `sim/phone.ts` runs the project's own phone code,
QueryGuard and the order an answer is given in. It makes a stand-in instead of a proof: a real one takes
about a third of a second, and doesn't change who is told yes or no.

**The attacker** (`sim/lab/`, in Python) knows the phone is somewhere in a square of 10 km by 10 km, and
knows the rules by heart. It keeps a map of every place the phone could still be, crosses out what each
answer rules out, and guesses the middle of what is left. It never asks what it can work out will be
refused, so no question is wasted. Three strategies:

- **Halving:** cut what is left in half each time.
- **Trilateration:** measure the distance from one point by trying radii, then from another.
- **The most telling question first:** weigh many questions, and ask the one expected to rule out the
  most. This is the strongest, and the one used wherever only one attacker is named.

**The rules it meets:**

- **Any circle,** as the bare protocol would allow.
- **Circles centred on the grid,** with any radius from 100 m up.
- **Registered zones only:** a fixed list of 11,480 zones. There is one of 100 m radius at every grid
  crossing, one of 200 m at every second crossing, and so on up to 3.2 km. A real registry would hold a
  few, and can't hold more than 2,000. This is a hard case, because every extra zone is another question
  to ask.
- **QueryGuard:** the same list, and the overlap limit at its default of 100 m. That always leaves an area
  at least 199 m wide. Where several organisations ask, or one asks for many nights, the tables name the
  other limits too.

**The people.** Four of every ten phones are lying still, three travelling and three walking, with fixes
good to 5 to 15 m. They keep 500 m away from the sides of the square, because close to a side the attacker
would learn something from the square itself.

**What is measured:**

- **Error:** how far the attacker's best guess is from the phone.
- **Width:** how wide a circle as large as the area left would be.
- **Below the limit:** the share of phones left in a smaller area than the overlap limit of 100 m
  promises.

A typical value is the median. The range after it holds the middle 80% of the phones.

An error isn't a guarantee. The middle of a 199 m area is within 50 m of the phone now and then by luck,
for about one phone in seven under QueryGuard.

## The experiments

### H1 and H2: one moment

Up to 30 questions about one moment, for 100 phones. No daily limit, to see where each attack ends.

| Attacker | Rules | Half within 50 m after | Nine in ten after | Error at the end | Area left |
|---|---|---|---|---|---|
| Halving | Any circle | 13 questions | 15 | 0.1 m (0.1 to 0.2) | 0.3 m wide |
| Trilateration | Any circle | 18 | 19 | 0.5 m (0.2 to 0.7) | 1.4 m |
| Most telling first | Any circle | 13 | 15 | 0.1 m (0.1 to 0.3) | 0.4 m |
| Most telling first | Centred on the grid | 13 | 15 | 0.1 m (0.1 to 0.3) | 0.4 m |
| Most telling first | Registered zones only | 14 | 15 | 11 m (4 to 22) | 28 m |
| Halving | QueryGuard | never | never | 95 m (42 to 208) | 244 m |
| Trilateration | QueryGuard | never | never | 91 m (40 to 190) | 245 m |
| Most telling first | QueryGuard | never | never | 91 m (41 to 150) | 242 m |

- The report's section 1.4 expects about 20 questions to find one 10 m cell among a million. That is what
  happens: after 20, the halving attacker is typically 4 m off.
- Under QueryGuard the attacker has nothing useful left to ask after about 11 questions. No phone of the
  100 fell below the limit.
- With another 100 phones the medians under QueryGuard could come out anywhere from about 82 to 112 m.

### H3: night after night

One organisation asks 10 questions a night about somebody at home, for two weeks. The phone's GPS is good
to about 10 m, and every question meets a new fix. 60 homes. How far off the best guess is:

| | After 1 night | 2 nights | 7 nights | 14 nights |
|---|---|---|---|---|
| Registered zones and a daily limit | 155 m | 10 m | 2.4 m | 1.8 m |
| ... and the overlap limit, answering from each new fix | 155 m | 88 m | 87 m | 85 m |
| QueryGuard: the overlap limit, and the phone remembers its home | 123 m | 91 m | 91 m | 91 m |

A limit that refills every day only sets the pace. One that never refilled would hold the attacker at
about 155 m, but would also end a daily check-in after ten questions.

**GPS error leaks, unless the phone remembers.** The distances in the last two rows look alike, but the
areas behind them don't. The overlap limit takes every fix as exact. Near the edge of a zone, a phone that
hasn't moved says yes one night and no the next, and how often it does tells how far away the edge is.
After two weeks:

| | Homes below the limit | Narrowest area | Typical area | Questions asked |
|---|---|---|---|---|
| Answering from each new fix | 23 of 60, and 11 of them 17 to 63 m wide | 17 m | 197 m | 132 |
| QueryGuard, which remembers the home | none | 189 m | 230 m | 11 |

Here an area is one the attacker is 90% sure of, and the limit is measured the same way: 189 m wide. A
phone that answers from one remembered spot gives the same answer to the same question every night, so
after about 11 questions there is nothing left to learn.

We checked that the attacker isn't fooling itself. When it was 90% sure of an area, the home was in it for
50 of 60 homes (83%) in the first row and 57 of 60 (95%) in the second, both within what chance allows.
Over 400 other homes it was 89 to 92%.

### H3: organisations that pool

Each organisation asks up to 10 questions about the same moment on the same day, and they put their answers
together. 100 phones; the typical width of the area left:

| Organisations | 1 | 2 | 3 | 5 | 10 |
|---|---|---|---|---|---|
| Registered zones and a daily limit | 402 m | 29 m | 28 m | 28 m | 28 m |
| The overlap limit too, for each organisation alone | 402 m | 131 m | 65 m | 32 m | 28 m |
| QueryGuard: and 50 m for all together (the default) | 402 m | 152 m | 125 m | 124 m | 124 m |
| ... 100 m for all together | 402 m | 242 m | 242 m | 242 m | 242 m |
| One set of limits for all their names | 402 m | 402 m | 402 m | 402 m | 402 m |

- **With limits of their own only,** two organisations bring 92% of phones below the 100 m limit, and three
  all of them.
- **With a limit for everybody,** it stops mattering how many there are. At the default, nine phones in ten
  are left in an area at least 105 m wide.
- **Why not 100 m for everybody?** It protects more, but it lets one organisation's questions use up what
  another one needs. The next table shows that cost.
- **The last row** is what a rate-limiting nullifier tied to the authorizer could do: make one organisation
  behind many names count as one. **It isn't built.** The lab measures only its effect, by enrolling all the
  names as one organisation. It would do nothing against organisations that really are separate.

### Several organisations at one site

Somebody works at a site where three organisations each check on them four times a day, for ten working
days. Either all three ask about one zone, or each has its own, of 100, 200 or 400 m radius. 30 people:

| Zones | Limit for everybody | Answered | Kept back, reads "no proof" | Organisations that never got a yes |
|---|---|---|---|---|
| One for the site | 50 m (the default) | 100% | 0% | 0% |
| One each | none | 100% | 0% | 0% |
| One each | 100 m | 72% | 28% | 23% |
| One each | 50 m (the default) | 75% | 25% | 14% |
| One each | 25 m | 81% | 19% | 11% |

So **give each site one zone.** The admin's Zones page warns about zones that cross before they are
published.

### H4: refusals

A guard could look at the true answer first, and refuse only if that answer would give too much away. It
would refuse less often, but each refusal is then an answer too. We built that guard for the lab, to
compare it with ours. 100 phones, until there was nothing useful left to ask:

| Guard | Refusals | Area left | Phones below the limit |
|---|---|---|---|
| Looks at the answer | explained | 32 m wide (17 to 112) | 90% |
| Looks at the answer | hidden behind "no proof" | 202 m (79 to 237) | 46% |
| QueryGuard | explained | 242 m (207 to 282) | 0% |
| QueryGuard | hidden | 242 m (207 to 282) | 0% |

Hiding refusals costs something: the verifier can't tell one from an absence. With the default limits 29%
of a courier's true visits would read as missed, and none of an employee's or a carer's. With QueryGuard
hiding them gains nothing, so `explained` is the right default.

### What honest verifiers still get

These people really were where they were asked about, over ten working days. 30 people a case, default
limits:

| Who asks | Answered as asked | For a wider zone | Refused: daily limit | Refused: too close |
|---|---|---|---|---|
| Attendance: one site, 4 questions a day | 100% | 0% | 0% | 0% |
| Home visits: 5 a day, 15 regular patients | 99% | 1% | 0% | 0% |
| Deliveries: 14 new addresses a day | 66% | 5% | 29% | 1% |
| Its own circle, 50 m round a door | 0% | 100% | 0% | 0% |

Where couriers need more than ten a day, the admin can raise the daily limit. What protects a place is the
overlap limit, not the daily one.

### The trade-off

For each way to share a place: how many true visits it confirms (the average of attendance, home visits and
deliveries), and how far off the best attacker still is after 30 questions.

| Way | True visits confirmed | Attacker still off by |
|---|---|---|
| QueryGuard, overlap limit 100 m (the default) | 88% | 91 m |
| ... 75 m | 89% | 68 m |
| ... 50 m | 90% | 43 m |
| ... 25 m | 90% | 23 m |
| ... no overlap limit | 90% | 11 m |
| Exact coordinates | 100% | 0 m |
| A platform that signs yes or no to any circle | 100% | 0.1 m |
| Cells of 250 m, 500 m, 1 km, 2 km | 8%, 0%, 0%, 0% | 98 m, 194 m, 373 m, 836 m |
| Noise of 100 m, 200 m, 400 m in each answer | 9%, 0%, 0% | 20 m, 40 m, 71 m |

- The overlap limit costs little: about 2 visits in 100, for 80 m of protection.
- A coarse cell can't confirm a visit to a zone smaller than itself. Noise can't either, and it averages
  out over many answers.
- A visit counts as confirmed if the verifier can be sure of it (95% sure, for noise).

### On real traces

The report's H1 says "on real traces". These are 100 moments from GeoLife, each from a different person in
Beijing: the lab picks a person, then one of their traces, then a fix in it that lies in a 10 km square of
the city. The same attackers ask the same phone code about that moment.

| | Simulated, Mumbai | Real, Beijing |
|---|---|---|
| **H1.** Any circle: questions that place nine in ten within 50 m | 15 to 19 | 14 to 19 |
| QueryGuard: how far off the three attackers typically end | 91 to 95 m | 95 to 104 m |
| QueryGuard: phones below the limit | 0% | 0% |
| **H2.** Registered zones only: how far off | 11 m (4 to 22) | 8 m (2 to 21) |
| **H3.** Two organisations that pool, with only their own limits: phones below the limit | 92% | 90% |
| Ten that pool, with only their own limits: area left | 28 m wide | 25 m |
| Ten that pool, with the default 50 m for everybody: area left | 124 m | 124 m |
| **H4.** A guard that looks first, refusals explained: phones below the limit | 90% | 83% |
| ... refusals hidden | 46% | 53% |
| **Trade-off.** Overlap limit 100 m, 50 m, none: attacker still off by | 91 m, 43 m, 11 m | 95 m, 44 m, 8 m |

- **It comes out the same because the attackers know nothing about where people go.** To them a real place
  is no easier to find than a made-up one. An attacker that did know could do better, and this doesn't
  measure that.
- **The differences are small enough to be chance.** With 100 phones, a share can be ten points off either
  way.
- **Registered zones give away a little more in Beijing, and that is partly the city.** It is further north,
  where a grid step of 0.001° is 85 m from east to west instead of 105 m. So the same square holds 14,232
  zones instead of 11,480.
- **GeoLife doesn't say how accurate its fixes are.** The place recorded counts as the true one, and the
  experiments about GPS error, honest visits and fakes stay simulated.

`h1-real-traces.png` is the H1 figure drawn from these. How to get the traces, and what their licence
allows, is under [Real traces](#real-traces).

### Fake locations

Everybody claims to have been at a site for the last ten minutes. 100 phones a case, judged by the real
integrity checks and the gate:

| Honest | Accepted | After a fresh fix | Denied |
|---|---|---|---|
| Good GPS | 100% | | |
| Between tall buildings, four fixes in ten coarse | 100% | | |
| Patchy recording | 100% | | |
| Just off a 160 km/h train | 100% | | |
| Deep indoors, and still there for the fresh fix | 26% | 12% | 62% |
| Deep indoors, then outside to be checked | 24% | 76% | |
| Landed half an hour ago | | | 100% |

| Fake, really 3 km away or more | Accepted | After a fresh fix | Denied |
|---|---|---|---|
| Jumps to the site | | | 100% |
| Fixes too exact to be real | | | 100% |
| Fake drive at 360 km/h | | | 100% |
| Fake drive at 43 km/h, the phone lying on a desk | | | 100% |
| Fake walk at 5 km/h, the phone lying on a desk | | | 100% |
| The same walk, but it arrives two hours early and waits | 100% | | |
| Fake drive at 216 km/h, somebody carrying the phone | 100% | | |
| Fake drive at 43 km/h, somebody carrying the phone | 100% | | |
| Stops recording, starts again at the site | 100% | | |

- **What the motion sensor adds:** a position that moves while the phone lies still is caught, however slowly
  it moves. Compare the two drives at 43 km/h.
- **What still gets through:** a fake on a phone that somebody carries, one that waits at the place for more
  than an hour, and one that only leaves a gap. The checks can't tell those from a real visit. A
  [site screen](protocol.md#10-site-codes) can, because the phone has to scan its code there. So could the
  Android app, with the mock-location flag and Play Integrity. That isn't built.
- **Who is turned away wrongly:** anyone who came off a plane within the hour, because 830 km/h looks like a
  jump; and most phones deep indoors, until they get a better fix.
- How coarse fixes get between buildings and indoors is assumed, not measured. So we didn't use these runs
  to set the points for the assurance rating: that needs real recordings.
- **Replays** need no experiment. The server refuses every one, and the tests check it: "a proof made for
  one question is rejected for another question" and "an answer is accepted only once, even when sent twice
  at the same moment" in `test/server.test.ts`, and the verifier's own check in `test/check.test.ts`.

## What it doesn't show

- **Real habits.** People go to the same few places, along roads. None of these attackers makes use of that,
  not even on the real traces.
- **Other knowledge.** The attacker knows nothing about the person. An address list would help it.
- **When, not where.** The limits are about places. An organisation can still find out *when* someone was in
  a zone by asking about shorter and shorter times, up to its daily limit.
- **A changed phone app.** The lab trusts the phone to count its own readings honestly, as the web version
  has to.
- **Headcounts.** The lab asks about one phone at a time. What a headcount could give away is described in
  [the protocol](protocol.md#11-headcounts), not measured here.

## Run it

Needs Python 3 with NumPy, SciPy and matplotlib (and pytest for the tests), besides Node.js.

```powershell
npm run lab
```

This runs every experiment and draws the figures. It takes about 20 minutes on the laptop (i3-1315U) with
two attacks at a time. The same run always gives the same numbers. To run part of it:

```powershell
python sim/run.py one-moment pooling
```

```powershell
python sim/figures.py
```

```powershell
python sim/report_figures.py
```

The last one draws the report's four figures into `sim/figures/report/`. Running it changes neither the
report nor the slides. If a result changes, put the new pictures and numbers into Section 10 by hand, and
the new numbers into slides 10 to 12, 14 and 16.

`python sim/run.py --help` lists the options, for example `--phones 20` for a quick look. Rebuild the web
app afterwards (`npm start` does), because the page is built with the results in it.

### Real traces

[GeoLife](https://www.microsoft.com/download/details.aspx?id=52367) is Microsoft's collection of GPS
traces: 182 people, 18,670 traces and 25 million fixes from 2007 to 2012, mostly in Beijing. We used
version 1.3.

**What its licence allows** (the last section of the guide in the zip):

- any non-commercial use, such as teaching and academic research;
- no passing it on, as it is or reworked. So the traces aren't in this project, and git ignores the folder
  they go in. The results files hold totals only, never a place. Whoever wants to rerun this downloads a
  copy of their own.

**To rerun it:**

1. Download `Geolife Trajectories 1.3.zip` (299 MB) from the link above.
2. Unpack it so that `data/raw/geolife/Data` holds the 182 folders (1.6 GB).
3. Run this. It takes about 8 minutes, and writes `sim/results/<name>-geolife.json` beside the simulated
   results.

```powershell
python sim/run.py --geolife data/raw/geolife
```

**Cite these** wherever the results appear, as the guide asks:

- Y. Zheng, L. Zhang, X. Xie, and W.-Y. Ma, "Mining interesting locations and travel sequences from GPS
  trajectories," in Proc. WWW, 2009, pp. 791-800.
- Y. Zheng, Q. Li, Y. Chen, X. Xie, and W.-Y. Ma, "Understanding mobility based on GPS data," in Proc.
  UbiComp, 2008, pp. 312-321.
- Y. Zheng, X. Xie, and W.-Y. Ma, "GeoLife: A collaborative social networking service among user, location
  and trajectory," IEEE Data Engineering Bulletin, vol. 33, no. 2, 2010, pp. 32-40.

## The tests

```powershell
npm run lab:test
```

111 of them. They check, among other things:

- the attacker never crosses out where the phone really is, and is right as often as it thinks;
- the area it works out is the one QueryGuard works out for itself;
- an attacker that follows the public rules is never refused;
- the same run gives the same results, however many workers share it;
- the results from real traces hold no places;
- nothing in a figure runs off the page.

`test/sim.test.ts` checks the phone program, and `test/lab.test.ts` the page's arithmetic: a circle is drawn
on the map just as the circuit measures it.

| Piece | File |
|---|---|
| The phone it questions | `sim/phone.ts`, `sim/lab/phone.py` |
| What the attacker knows | `sim/lab/belief.py` |
| Strategies, and the rules they meet | `sim/lab/attackers.py` |
| The simulated people, and GeoLife | `sim/lab/traces.py` |
| The experiments | `sim/lab/experiments.py`, `usefulness.py`, `spoofing.py` |
| Running and drawing | `sim/run.py`, `sim/figures.py`, and `sim/report_figures.py` for the report |
| The page | `apps/web/src/lab/` |
