"""The people being looked for: where they really go, and what their phones record.

The first two kinds are simulated, so an experiment can have as many people as it needs and
know exactly where they were. Real traces from Microsoft's GeoLife collection can be used
instead, once they are downloaded.
"""

import datetime
from pathlib import Path as File

import numpy as np

DAY, HOUR = 86_400, 3600
MONDAY = 1_767_551_400  # 5 January 2026, midnight in India
EVERY = 10  # s between readings, as in the phone app
MARGIN = 500  # m from the region's sides: nearer than that, an attacker learns something from them
MIX = ["still", "travelling", "walking", "still", "walking", "still", "travelling", "still", "walking", "travelling"]


class Path:
    """Where someone really was: the corners of their route, in metres east and north of the
    middle of the region, and straight lines between them."""

    def __init__(self, times, places):
        self.times, self.places = np.asarray(times, dtype=float), np.asarray(places, dtype=float)

    def at(self, times):
        return np.column_stack([np.interp(times, self.times, self.places[:, i]) for i in (0, 1)])


def anywhere(region, rng):
    return rng.uniform(-1, 1, 2) * (region.side / 2 - MARGIN)


def commuter(region, rng, days):
    """Home, work, home again, some lunches out, starting on a Monday at midnight."""
    home, work = anywhere(region, rng), anywhere(region, rng)
    while np.hypot(*(work - home)) < 2000:
        work = anywhere(region, rng)
    lunch = np.clip(work + rng.uniform(-400, 400, 2), -region.side / 2 + MARGIN, region.side / 2 - MARGIN)
    times, places = [MONDAY], [home]

    def go(to, leaving, speed):
        """By one street and then another, as in a town laid out in blocks."""
        corner = [np.array([to[0], places[-1][1]]), np.array([places[-1][0], to[1]])][rng.integers(2)]
        times.append(leaving)
        places.append(places[-1])
        for place in (corner, to):
            times.append(times[-1] + max(1, np.abs(place - places[-1]).sum() / speed))
            places.append(place)

    for day in range(days):
        clock = lambda low, high: MONDAY + day * DAY + rng.uniform(low, high) * HOUR
        go(work, clock(8, 9.5), rng.uniform(4, 11))
        if rng.random() < 0.4:
            go(lunch, clock(12.5, 13.5), rng.uniform(1, 1.6))
            go(work, times[-1] + rng.uniform(1200, 2400), rng.uniform(1, 1.6))
        go(home, clock(17.5, 19.5), rng.uniform(4, 11))
    return Path(times, places)


def walker(region, rng, hours=1):
    """Someone wandering about on foot, turning a little every minute."""
    limit = region.side / 2 - MARGIN
    place, heading, places = anywhere(region, rng), rng.uniform(0, 2 * np.pi), []
    for _ in range(60 * hours + 1):
        places.append(place)
        heading += rng.normal(0, 0.6)
        step = 60 * rng.uniform(0.7, 1.7) * np.array([np.cos(heading), np.sin(heading)])
        if (np.abs(place + step) > limit).any():
            heading, step = heading + np.pi, -step
        place = place + step
    return Path(MONDAY + 60 * np.arange(len(places)), places)


def fixes(region, path, rng, start, end, accuracy=None, memory=60):
    """What a phone records on the way: rows of time, latitude, longitude, accuracy.

    `accuracy` is in metres, one for all or one for each fix. A phone means by it the distance it
    is 68% sure to be within. The error is spread to match, and lasts about `memory` seconds: GPS
    error drifts, it doesn't jump about."""
    times = np.arange(start, end + 1, EVERY)
    stated = rng.uniform(5, 15, len(times)).round(1) if accuracy is None else np.broadcast_to(np.asarray(accuracy, dtype=float), len(times))
    keep = np.exp(-EVERY / memory)
    noise = rng.standard_normal((len(times), 2))
    error = np.empty_like(noise)
    error[0] = noise[0]
    for i in range(1, len(times)):
        error[i] = keep * error[i - 1] + np.sqrt(1 - keep**2) * noise[i]
    spots = region.points(path.at(times) + error * (stated / 1.51)[:, None])
    return np.column_stack([times, spots.round(6), stated])


def moment(region, rng, kind):
    """A minute out of the day of somebody still, travelling or walking: its readings, and
    which of them to look for."""
    if kind == "walking":
        path, start = walker(region, rng), MONDAY + rng.integers(0, 59) * 60
    else:
        path = commuter(region, rng, 1)
        starts = np.arange(MONDAY, MONDAY + DAY - 60, 60)
        moving = np.abs(path.at(starts + 60) - path.at(starts)).sum(axis=1) > 60
        start = rng.choice(starts[moving if kind == "travelling" else ~moving])
    readings = fixes(region, path, rng, start, start + 5 * EVERY)
    return readings, int(rng.integers(len(readings)))


# ---------------- GeoLife ----------------


def geolife(file):
    """One GeoLife .plt file as rows of time (Unix seconds), latitude, longitude."""
    rows = []
    for line in File(file).read_text().splitlines()[6:]:
        lat, lon, _, _, _, date, clock = line.split(",")
        when = datetime.datetime.fromisoformat(f"{date}T{clock}+00:00")
        rows.append([when.timestamp(), float(lat), float(lon)])
    return np.array(rows).reshape(-1, 3)


def geolife_moments(folder, region, rng, count):
    """Moments from the real traces, a different person each time until everyone has had a turn,
    and how many people they are from. GeoLife doesn't say how accurate its fixes are: 10 m is
    assumed."""
    people = [sorted(person.glob("Trajectory/*.plt")) for person in sorted(File(folder).glob("Data/*"))]
    order, found, whose, misses = [], [], set(), 0
    while people and len(found) < count and misses < 40 * len(people):
        if not order:
            order = list(rng.permutation(len(people)))
        person = order.pop()
        files = people[person]
        rows = geolife(files[rng.integers(len(files))]) if files else np.zeros((0, 3))
        inside = np.flatnonzero((np.abs(region.metres(rows[:, 1:3])) <= region.side / 2 - MARGIN).all(axis=1))
        if len(inside) == 0:
            misses += 1
            continue
        asked = rows[rng.choice(inside), 0]
        minute = rows[(np.abs(rows[:, 0] - asked) <= 30)]
        minute = minute[np.unique(minute[:, 0], return_index=True)[1]].round(6)  # degrees, as the phone keeps them
        found.append((np.column_stack([minute, np.full(len(minute), 10.0)]), int(np.searchsorted(minute[:, 0], asked))))
        whose.add(person)
    return found, len(whose)
