"""What honest verifiers still get: how many true visits QueryGuard confirms, and how many
simpler ways to share a place could.

Everybody here really was where the verifier asks about. A visit is confirmed if the verifier
can be sure that a fix of the phone's was in the very zone it asked about.
"""

import functools

import numpy as np

from lab.geo import Circles
from lab.traces import DAY, HOUR, MONDAY, Path, anywhere, fixes

SETTINGS = [25, 50, 75, 100, None]  # QueryGuard's overlap limit, in metres. None: only the zones are limited
CELLS = [250, 500, 1000, 2000]  # m: the sides of a coarse cell
NOISE = [100, 200, 400]  # m: how far a noisy position is off, on average
SURE = 0.95  # noise is never certain, so this counts as sure
WORKING_DAYS = [0, 1, 2, 3, 4, 7, 8, 9, 10, 11]  # two weeks, from Monday
OUTCOMES = ["as asked", "wider", "daily limit", "overlap limit", "no proof"]

# ---------------- who asks about what ----------------
# Each case gives the visits of one person: day, second of the day, place, circle asked about.


def nearest(region, place, size):
    """The public grid's zone of `size` x 100 m whose middle is nearest to a place."""
    step = 1000 * size
    return [*(np.round(region.points(place) * 1e6 / step) * step / 1e6).tolist(), 100.0 * size]


def attendance(region, rng, number):
    """One site, checked four times a day. Of every three sites, one is 100 m in radius, one
    200 m and one 400 m."""
    site = anywhere(region, rng)
    zone = nearest(region, site, [1, 2, 4][number % 3])
    return [(day, hour * HOUR, site, zone) for day in WORKING_DAYS for hour in (9, 12, 14, 17)]


def home_visits(region, rng, _):
    """A carer with 15 patients, who sees five of them a day."""
    patients = [anywhere(region, rng) for _ in range(15)]
    seen = [(day, k, patients[p]) for day in WORKING_DAYS for k, p in enumerate(rng.choice(15, 5, replace=False))]
    return [(day, (9 + 1.5 * k) * HOUR, home, nearest(region, home, 1)) for day, k, home in seen]


def deliveries(region, rng, _):
    """A courier with 14 new addresses a day."""
    stops = [(day, k, anywhere(region, rng)) for day in WORKING_DAYS for k in range(14)]
    return [(day, (8 + 0.7 * k) * HOUR, door, nearest(region, door, 1)) for day, k, door in stops]


def own_circle(region, rng, _):
    """A verifier whose places aren't registered: it asks about the 50 m round each door."""
    stops = [(day, k, anywhere(region, rng)) for day in WORKING_DAYS for k in range(5)]
    return [(day, (9 + k) * HOUR, door, [*region.points(door).round(6).tolist(), 50.0]) for day, k, door in stops]


CASES = {"attendance": attendance, "home visits": home_visits, "deliveries": deliveries, "own circle": own_circle}

# Three organisations at one site: whether they ask about one zone or each about its own, and
# QueryGuard's limit in metres on what all of them are told together.
TOGETHER = [("one", 50), ("own", None), ("own", 100), ("own", 50), ("own", 25)]
FIRMS = {"owner": "The site's owner", "contractor": "The contractor", "agency": "The agency"}


def one_site(region, rng):
    """Somebody who works at one site, where three organisations check on them four times a day.
    A zone of its own is 100, 200 or 400 m in radius. Such zones cross, which is the hard case
    for a shared limit: elsewhere, organisations ask about different places."""
    site = anywhere(region, rng)
    zones = [nearest(region, site, size) for size in rng.choice([1, 2, 4], len(FIRMS))]
    return site, zones, [MONDAY + day * DAY + hour * HOUR for day in WORKING_DAYS for hour in (9, 12, 14, 17)]

# ---------------- simpler ways ----------------


def laplace(rng, mean, count):
    """Planar Laplace noise, the usual kind for hiding a place: metres east and north."""
    angle, reach = rng.uniform(0, 2 * np.pi, count), rng.gamma(2, mean / 2, count)
    return np.column_stack([np.cos(angle), np.sin(angle)]) * reach[:, None]


@functools.cache
def sure_within(mean, radius):
    """How far from a zone's middle a noisy position may be for the phone to be in the zone
    with 95% certainty. Below 0: never."""
    noise = laplace(np.random.default_rng(0), mean, 40_000)
    away = np.linspace(0, radius, 51)
    sure = [(np.hypot(noise[:, 0] + d, noise[:, 1]) <= radius).mean() >= SURE for d in away]
    return float(away[np.flatnonzero(sure)[-1]]) if any(sure) else -1.0


def confirmed(region, rng, readings, zone):
    """Which of the simpler ways could have confirmed this visit."""
    circle, points = Circles([zone]), readings[:, 1:3]
    found = {"coordinates": bool(circle.inside(points).any())}
    found["signed yes or no"] = found["coordinates"]
    at = region.metres(points)
    for cell in CELLS:  # only if the whole cell is in the zone
        low = np.floor(at / cell) * cell
        corners = low[:, None] + np.array([[0, 0], [0, cell], [cell, 0], [cell, cell]])
        found[f"cell {cell}"] = bool(circle.inside(region.points(corners).reshape(-1, 2)).reshape(-1, 4).all(axis=1).any())
    for mean in NOISE:
        reported = at[0] + laplace(rng, mean, 1)
        found[f"noise {mean}"] = bool(circle.distance(region.points(reported))[0, 0] <= sure_within(mean, zone[2]))
    return found


# ---------------- the experiment ----------------


def outcome(reply, zone):
    if reply["said"] == "yes":
        return "as asked" if reply["zone"] == zone else "wider"
    if reply["said"] == "no":
        return "no proof"
    return {"over-budget": "daily limit", "too-narrow": "overlap limit"}[reply["reason"]]


def usefulness(bench, number, _):
    found = {}
    for i, (case, plan) in enumerate(CASES.items()):
        rng = np.random.default_rng([number, i])
        visits = [(day, MONDAY + day * DAY + int(clock), place, zone) for day, clock, place, zone in plan(bench.region, rng, number)]
        minutes = [fixes(bench.region, Path([0, 1], [place, place]), rng, start, start + 50) for _, start, place, _ in visits]
        bench.phone.carry(np.vstack(minutes))
        answers = []
        for limit in SETTINGS:
            bench.rules("queryguard", limit, 10)
            answers.append([outcome(bench.phone.ask("desk", zone, start, start + 50, start + 120), zone) for _, start, _, zone in visits])
        found[case] = {
            "days": [day for day, *_ in visits],
            "answers": answers,
            "confirmed": [confirmed(bench.region, rng, minute, zone) for minute, (*_, zone) in zip(minutes, visits)],
        }
    found["together"] = together(bench, np.random.default_rng([number, len(CASES)]))
    return found


def together(bench, rng):
    """How the three organisations at one site were answered: a row for each of TOGETHER, with a
    list of answers for each organisation."""
    site, zones, times = one_site(bench.region, rng)
    # They come in ten minutes before the first question, so the phone remembers the place.
    stay = Path([0, 1], [site, site])
    bench.phone.carry(np.vstack([fixes(bench.region, stay, rng, t - (600 if t == times[0] else 0), t + 50) for t in times]))
    answers = []
    for whose, pooled in TOGETHER:
        bench.rules("queryguard", 100, 10, FIRMS, pooled=pooled)
        asked = list(zip(FIRMS, zones if whose == "own" else [zones[0]] * len(FIRMS)))
        rounds = [[outcome(bench.phone.ask(firm, zone, t, t + 50, t + 120), zone) for firm, zone in asked] for t in times]
        answers.append([list(of_one) for of_one in zip(*rounds)])
    return answers


def usefulness_summed(phones):
    cases, simpler = [], {}
    for case in CASES:
        days = np.array([day for p in phones for day in p[case]["days"]])
        for i, limit in enumerate(SETTINGS):
            answers = np.array([a for p in phones for a in p[case]["answers"][i]])
            cases.append(
                {
                    "case": case,
                    "limit": limit,
                    "questions": len(answers),
                    "share": shares(answers),
                    "as_asked_by_day": [round(float((answers[days == day] == "as asked").mean()), 3) for day in WORKING_DAYS],
                }
            )
        visits = [v for p in phones for v in p[case]["confirmed"]]
        for way in visits[0]:
            simpler.setdefault(way, {})[case] = round(float(np.mean([v[way] for v in visits])), 4)
    shared = []
    for i, (whose, limit) in enumerate(TOGETHER):
        answers = np.array([of_one for p in phones for of_one in p["together"][i]])
        shared.append(
            {
                "zones": whose,
                "limit": limit,
                "organisations": len(FIRMS),
                "questions": answers.size,
                "share": shares(answers),
                "shut_out": round(float((answers == "no proof").all(axis=1).mean()), 4),  # organisations that never got a yes
            }
        )
    return {"working_days": len(WORKING_DAYS), "cases": cases, "confirmed": simpler, "together": shared}


def shares(answers):
    return {o: round(float((answers == o).mean()), 4) for o in OUTCOMES}
