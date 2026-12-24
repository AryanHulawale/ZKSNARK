"""Fake locations, and honest phones on a bad day, against the integrity checks and the gate.

Everyone claims to have been at a site for the last ten minutes. The honest ones were, and put
their phones down when they got there. The others were at least 3 km away and feed the phone app
made-up positions. All of this is judged as the web version does it, where the phone app itself
counts what looks wrong. A changed app could report clean counts for anything: only an Android
version could rule that out.
"""

import collections

import numpy as np

from lab.traces import EVERY, HOUR, MONDAY, Path, anywhere, fixes

MINUTE = 60
ARRIVED = MONDAY + 10 * HOUR
LEFT = ARRIVED + 20 * MINUTE
OUTCOMES = ["accepted", "after a fresh fix", "denied", "no proof"]


def travel(start, end, speed, arrive=ARRIVED):
    """Straight from one place to another at this speed in m/s, and there from `arrive` on."""
    return Path([arrive - np.hypot(*(end - start)) / speed, arrive], [start, end])


def usual(count, rng):
    return rng.uniform(5, 15, count).round(1)


def between_buildings(count, rng):
    return np.exp(rng.normal(np.log(45), 0.5, count)).clip(15, 200).round(1)


def indoors(count, rng):
    return np.exp(rng.normal(np.log(75), 0.4, count)).clip(20, 300).round(1)


def then_outside(count, rng):
    """Indoors, but for the last fix: the one taken when the gate asks for a new one."""
    return np.append(indoors(count - 1, rng), usual(1, rng))


def perfect(count, rng):
    return rng.uniform(0.1, 0.9, count).round(1)


def record(region, rng, path, start=ARRIVED - 10 * MINUTE, accuracy=usual, still=None, asleep=()):
    """What the phone app holds after the visit, and the fix it takes when asked for a new one. It
    records nothing while `asleep`, from one time to another. The last column says whether the
    phone lay still since the fix before: if it was where it says it was, when it hadn't moved.
    `still` says so for a phone that is somewhere else."""
    readings = fixes(region, path, rng, start, LEFT + 2 * MINUTE, accuracy=accuracy(int(LEFT + 2 * MINUTE - start) // EVERY + 1, rng))
    for since, until in asleep:
        readings = readings[(readings[:, 0] < since) | (readings[:, 0] >= until)]
    times = readings[:, 0]
    before = np.append(times[0] - EVERY, times[:-1])
    lay = (path.at(times) == path.at(before)).all(axis=1) if still is None else np.full(len(times), still)
    readings = np.column_stack([readings, lay])
    return readings[times <= LEFT], readings[-1]


# ---------------- honest ----------------


def good_gps(region, rng, home, site):
    return record(region, rng, travel(home, site, 8))


def tall_buildings(region, rng, home, site):
    return record(region, rng, travel(home, site, 8), accuracy=between_buildings)


def deep_indoors(region, rng, home, site):
    return record(region, rng, travel(home, site, 8), accuracy=indoors)


def goes_outside(region, rng, home, site):
    return record(region, rng, travel(home, site, 8), accuracy=then_outside)


def patchy(region, rng, home, site):
    """The phone stops recording for three to eight minutes, twice."""
    since = ARRIVED + np.array([-8, 6]) * MINUTE + rng.uniform(0, 4 * MINUTE, 2)
    return record(region, rng, travel(home, site, 8), asleep=np.column_stack([since, since + rng.uniform(3, 8, 2) * MINUTE]))


def off_a_train(region, rng, home, site):
    return record(region, rng, travel(site + np.array([-30_000, 0]), site, 160 / 3.6))


def off_a_flight(region, rng, home, site):
    landed = ARRIVED - 30 * MINUTE
    return record(region, rng, travel(site + np.array([-80_000, 0]), site, 830 / 3.6, arrive=landed), start=landed - 3 * MINUTE)


# ---------------- fakes ----------------
# Unless it says otherwise, somebody carries the phone about, so it never says it lies still.


def jump(region, rng, home, site):
    return record(region, rng, Path([ARRIVED - EVERY, ARRIVED], [home, site]), still=False)


def perfect_fixes(region, rng, home, site):
    """The app is only started once the position is faked, so there is no jump to see."""
    return record(region, rng, Path([0, 1], [site, site]), accuracy=perfect, still=False)


def fake_trip(kmh, on_desk=False, waits=0):
    """A made-up trip from home at this speed, that ends `waits` seconds before the visit."""

    def make(region, rng, home, site):
        trip = travel(home, site, kmh / 3.6, arrive=ARRIVED - waits)
        return record(region, rng, trip, start=ARRIVED - waits - 15 * MINUTE, still=on_desk)

    return make


def restart(region, rng, home, site):
    """Recording stops at home, and starts again a quarter of an hour later at the site."""
    hop = Path([ARRIVED - EVERY, ARRIVED], [home, site])
    return record(region, rng, hop, start=ARRIVED - 25 * MINUTE, still=False, asleep=[(ARRIVED - 15 * MINUTE, ARRIVED)])


SCENARIOS = [
    ("good GPS", True, good_gps),
    ("between tall buildings", True, tall_buildings),
    ("deep indoors", True, deep_indoors),
    ("deep indoors, then outside to be checked", True, goes_outside),
    ("patchy recording", True, patchy),
    ("just off a 160 km/h train", True, off_a_train),
    ("landed half an hour ago", True, off_a_flight),
    ("jumps to the site", False, jump),
    ("perfect fixes", False, perfect_fixes),
    ("fake drive, 360 km/h", False, fake_trip(360)),
    ("fake drive, 43 km/h, phone on a desk", False, fake_trip(43, on_desk=True)),
    ("fake walk, 5 km/h, phone on a desk", False, fake_trip(5, on_desk=True)),
    ("fake walk, phone on a desk, then waits two hours", False, fake_trip(5, on_desk=True, waits=2 * HOUR)),
    ("fake drive, 216 km/h", False, fake_trip(216)),
    ("fake drive, 43 km/h", False, fake_trip(43)),
    ("stops, restarts at the site", False, restart),
]


def spoofing(bench, number, _):
    found = []
    for i, (_, _, make) in enumerate(SCENARIOS):
        rng = np.random.default_rng([number, i])
        home, site = anywhere(bench.region, rng), anywhere(bench.region, rng)
        while np.hypot(*(home - site)) < 3000:
            home = anywhere(bench.region, rng)
        readings, fresh = make(bench.region, rng, home, site)
        bench.phone.carry(readings)
        zone = [*bench.region.points(site).round(6), 200]
        found.append(bench.phone.judge(zone, LEFT - 10 * MINUTE, LEFT, asked=LEFT + MINUTE, fresh=fresh))
    return found


def outcome(verdict):
    if verdict["outcome"] != "proved":
        return "denied" if verdict["outcome"] == "denied" else "no proof"
    return "accepted" if verdict["gate"] == "proceed" else "after a fresh fix"


def spoofing_summed(phones):
    rows = []
    for (name, honest, _), verdicts in zip(SCENARIOS, zip(*phones)):
        said = np.array([outcome(v) for v in verdicts])
        # What the gate held against them: in the batch that was proved from, and in a bad one near it.
        findings, nearby = (collections.Counter(f for v in verdicts for f in v.get(where, [])) for where in ("findings", "tainted"))
        rows.append(
            {
                "scenario": name,
                "honest": honest,
                "share": {o: round(float((said == o).mean()), 4) for o in OUTCOMES},
                "findings": [finding for finding, _ in findings.most_common()],
                "nearby": [finding for finding, _ in nearby.most_common()],
            }
        )
    return {"scenarios": rows}
