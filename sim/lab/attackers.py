"""The attackers: what a verifier who wants to find a phone would ask next.

An attack has four parts:
  - a belief: where the phone could still be (belief.py);
  - a menu: the circles it may ask about. Any circle, circles centred on a grid, or the zones
    on a public list;
  - a strategy: which of them to ask about next;
  - the rules it knows the phone goes by. QueryGuard's are public, so an attacker never wastes
    a question on a refusal it can see coming, and keeps count of its own limits.
"""

from dataclasses import dataclass

import numpy as np

from lab.belief import Belief
from lab.geo import Circles, metres_per_degree

LARGEST = 5000  # m: the largest circle an attacker asks about; real zones may be larger, which tells less
DAY = 86_400
SAMPLE = 300  # places in the cloud used to compare questions
CHOICES = 200  # questions compared at a time


def entropy(p):
    """How uncertain a yes-or-no with this chance is, in bits. Asking can't tell more."""
    p = np.clip(p, 1e-12, 1 - 1e-12)
    return -(p * np.log2(p) + (1 - p) * np.log2(1 - p))


def public_grid(region, sizes=(1, 2, 4, 8, 16, 32), step=1000):
    """Zones covering the region at every size, all centred on the public grid. A size of n
    means a radius of n x 100 m, with a centre every n grid steps. This is a hard case for the
    phone: the more zones there are, the more an attacker can ask."""
    zones = []
    for size in sizes:
        low = np.ceil(region.low * 1e6 / (step * size)).astype(int)
        high = np.floor(region.high * 1e6 / (step * size)).astype(int)
        for i in range(low[0], high[0] + 1):
            for j in range(low[1], high[1] + 1):
                zones.append([i * step * size / 1e6, j * step * size / 1e6, 100 * size])
    return np.array(zones, dtype=float)


# ---------------- menus ----------------


class AnyCircle:
    """Any circle a verifier could name: centred anywhere, or on a grid of `grid` millionths of a degree."""

    free = True

    def __init__(self, smallest=10, grid=None):
        self.smallest, self.grid = smallest, grid

    def near(self, belief, skip=()):
        """Circles whose edge crosses what is left, in every direction and size."""
        rng, count = belief.rng, CHOICES
        size = np.exp(rng.uniform(np.log(max(self.smallest, belief.spread() / 2)), np.log(LARGEST), count))
        return self.through(belief.sample(count), size, rng.uniform(0, 2 * np.pi, count)), None

    def through(self, points, distance, angle):
        """Circles whose edge passes each point, with the centre this far away in this direction."""
        north, east = metres_per_degree(points[:, 0])
        centres = points + np.column_stack([distance * np.sin(angle) / north, distance * np.cos(angle) / east])
        unit = 1e6 if self.grid is None else 1e6 / self.grid
        centres = np.round(centres * unit) / unit
        spots = np.column_stack([centres, np.ones(len(centres))])
        radius = np.diagonal(Circles(spots).distance(points))
        return np.column_stack([centres, np.clip(np.round(radius), self.smallest, LARGEST)])


def GridCircles(smallest):
    """Circles of any radius from `smallest` up, but centred on the public grid."""
    return AnyCircle(smallest, grid=1000)


class Listed:
    """The zones on a public list."""

    free = False

    def __init__(self, spots):
        self.circles = Circles(spots)

    def near(self, belief, skip=()):
        """The zones whose edge crosses what is left, and their places in the list."""
        guess = belief.guess()[None]
        away = np.sort(Circles([[*guess[0], 1]]).distance(belief.sample(1000))[0])
        reach = away[-10 if belief.blur else -1] + 3 * belief.blur + 1
        crosses = np.abs(self.circles.distance(guess)[:, 0] - self.circles.spots[:, 2]) <= reach
        crosses[list(skip)] = False
        ids = np.flatnonzero(crosses)
        if len(ids) > CHOICES:  # the sizes most like what is left, or a random few of them
            unlike = np.abs(np.log(self.circles.spots[ids, 2] / (1.2 * belief.spread() + 1)))
            ids = ids[np.argsort(unlike + 0.3 * belief.rng.random(len(ids)))[:CHOICES]]
        return self.circles.spots[ids], ids


NOTHING = (np.zeros((0, 3)), None)


def _best_first(spots, ids, order):
    return spots[order], None if ids is None else ids[order]


# ---------------- strategies ----------------


class Halving:
    """Binary search: cut what is left in half, with an edge as straight as can be."""

    def options(self, belief, menu, skip=()):
        if menu.free:
            return self._across(belief)[None], None
        spots, ids = menu.near(belief, skip)
        chance = belief.chance(Circles(spots))
        order = np.lexsort([-spots[:, 2], np.round(np.abs(chance - 0.5), 1)])  # of about equal cuts, the largest circle
        return _best_first(spots, ids, order[entropy(chance[order]) > 0.02])

    @staticmethod
    def _across(belief):
        """The largest circle, with its edge across the longer side of what is left."""
        guess, scale = belief.guess(), belief.region.scale
        off = (belief.points - guess) * scale
        _, sides = np.linalg.eigh((off * belief.weights[:, None]).T @ off)
        along = sides[:, -1]
        centre = along * LARGEST
        for _ in range(8):  # shift it until half the places are inside, by the phone's own measure
            spot = np.array([*np.round(guess + centre / scale, 6), LARGEST])
            away = Circles([spot]).distance(belief.points)[0]
            order = np.argsort(away)
            middle = away[order][np.searchsorted(np.cumsum(belief.weights[order]), 0.5)]
            centre = centre - along * (middle - LARGEST)
        return spot


class Trilateration:
    """Measure the distance from one point by trying radii, then from another, and another."""

    def __init__(self):
        self.anchor, self.measured = None, 0

    def options(self, belief, menu, skip=()):
        return self._any_radius(belief) if menu.free else self._listed(belief, *menu.near(belief, skip))

    def _any_radius(self, belief):
        for _ in range(8):
            if self.anchor is not None:
                away = np.sort(Circles([[*self.anchor, 1]]).distance(belief.sample(1000))[0])
                radius = np.clip(np.round(np.median(away)), 10, LARGEST)
                well_enough = 20 if self.measured < 3 else 2
                if away[-20] - away[20] > well_enough and 0.02 < (away <= radius).mean() < 0.98:
                    return np.array([[*self.anchor, radius]]), None
                self.measured += 1
            self.anchor = self._next(belief)
        return NOTHING

    @staticmethod
    def _next(belief):
        """The place to measure from: where the distances to what is left differ most."""
        rng, count = belief.rng, 40
        distance = np.exp(rng.uniform(np.log(np.clip(belief.spread(), 30, LARGEST / 4)), np.log(LARGEST / 2), count))
        angle = rng.uniform(0, 2 * np.pi, count)
        offset = np.column_stack([np.sin(angle), np.cos(angle)]) * distance[:, None] / belief.region.scale
        places = np.round(np.vstack([belief.guess() + offset, belief.sample(count)]), 6)
        away = np.minimum(Circles(np.column_stack([places, np.ones(len(places))])).distance(belief.sample(SAMPLE)), LARGEST)
        return places[np.argmax(away.std(axis=1))]

    def _listed(self, belief, spots, ids):
        """The zones round one point, as long as any is worth asking about. Then the next point:
        the middle of the zone that cuts what is left most evenly."""
        chance = belief.chance(Circles(spots), 2 * SAMPLE)
        order = np.argsort(np.abs(chance - 0.5))
        order = order[entropy(chance[order]) > 0.02]
        here = (spots[order, :2] == self.anchor).all(axis=1) if self.anchor is not None else np.zeros(len(order), dtype=bool)
        if len(order) and not here.any():
            self.anchor = spots[order[0], :2]
            here = (spots[order, :2] == self.anchor).all(axis=1)
        return _best_first(spots, ids, order[here])


class Greedy:
    """Ask what is expected to tell the most. Of about equal ones, what leaves the tightest area."""

    def options(self, belief, menu, skip=()):
        spots, ids = menu.near(belief, skip)
        if len(spots) == 0:
            return NOTHING
        bits, spread = self.weigh(belief, spots)
        worth = np.flatnonzero(bits > (0.002 if belief.blur else 0.02))
        if len(worth) == 0:
            return NOTHING
        close = bits[worth] >= 0.9 * bits[worth].max()
        order = np.concatenate([worth[close][np.argsort(spread[worth[close]])], worth[~close][np.argsort(-bits[worth[~close]])]])
        return _best_first(spots, ids, order)

    @staticmethod
    def weigh(belief, spots):
        """For each question: the bits it is expected to tell, and how spread out it would leave the phone."""
        places = belief.sample(SAMPLE)
        yes = belief.chances(Circles(spots), places)
        chance = yes.mean(axis=1)
        bits = entropy(chance) - (entropy(yes).mean(axis=1) if belief.blur else 0)
        off = (places - places.mean(axis=0)) * belief.region.scale
        square = (off**2).sum(axis=1)

        def left(weight):  # the mean square distance from the middle, times how likely this answer is
            total = np.maximum(weight.sum(axis=1), 1e-9)
            return weight @ square - ((weight @ off) ** 2).sum(axis=1) / total

        return bits, np.sqrt(np.maximum(left(yes) + left(1 - yes), 0) / SAMPLE)


# ---------------- the rules the phone goes by ----------------


@dataclass
class Choice:
    verifier: str
    spot: np.ndarray
    zone: int | None = None  # its place in the public list


class Open:
    """Every circle is answered."""

    def may_ask(self, now):
        return True

    def skip(self, now):
        return ()

    def pick(self, belief, spots, ids, now):
        return Choice("anyone", spots[0])

    def heard(self, choice, reply, now):
        return reply["said"] == "yes"


class QueryGuardRules:
    """QueryGuard's limits, counted by the attacker for each organisation it can ask through. If
    there is a limit on what all of them are told together too, an answer that would break it reads
    as no proof. Those who pool can work out which answers that would be, and don't ask."""

    def __init__(self, phone, organisations, budget, narrowest, pooled=None):
        self.phone, self.organisations = phone, organisations  # verifier -> organisation
        self.budget, self.narrowest, self.pooled = budget, narrowest, pooled
        self.using = len(set(organisations.values()))  # how many of the organisations are in on it
        self.asked = {organisation: [] for organisation in organisations.values()}  # when
        self.told = {organisation: {} for organisation in organisations.values()}  # zone -> [yes, no]
        self.refused = {organisation: set() for organisation in organisations.values()}
        self.told_together = {}  # zone -> [yes, no], whoever heard it
        self.kept_back = set()  # the zones that nobody would get a true answer about

    def _with_room(self, now):
        """The organisations that may still ask today."""
        using = list(self.asked.items())[: self.using]
        if self.budget is None:
            return [o for o, _ in using]
        return [o for o, times in using if sum(t > now - DAY for t in times) < self.budget]

    def may_ask(self, now):
        return bool(self._with_room(now))

    def skip(self, now):
        """The zones that nobody who may still ask would get an answer about."""
        return self.kept_back | set.intersection(*(self.refused[o] for o in self._with_room(now)))

    def pick(self, belief, spots, ids, now):
        """The best question that somebody would get an answer to, or None if there is none."""
        for start in range(0, len(ids), 12):
            some = [int(z) for z in ids[start : start + 12]]
            answered = {}
            for organisation in self._with_room(now):
                unknown = [z for z in some if z not in self.refused[organisation] and z not in answered]
                for zone, allowed in zip(unknown, self._allowed(organisation, unknown)):
                    if allowed:
                        answered[zone] = organisation
                    else:
                        self.refused[organisation].add(zone)  # for good: more answers only make it stricter
            self.kept_back.update(self._withheld(list(answered)))
            for zone, spot in zip(some, spots[start : start + 12]):
                if zone in answered and zone not in self.kept_back:
                    return Choice(self._verifier(answered[zone]), spot, zone)
        return None

    def _allowed(self, organisation, zones):
        if self.narrowest is None or not zones:
            return [True] * len(zones)
        return self.phone.allowed(self._list(self.told[organisation]), zones, self.narrowest)

    def _withheld(self, zones):
        """Those of these zones that the phone would keep its answer back about. For good too."""
        if self.pooled is None or not zones:
            return []
        return [z for z, kept in zip(zones, self.phone.withheld(self._list(self.told_together), zones, self.pooled)) if kept]

    @staticmethod
    def _list(told):
        return [(zone, yes, no) for zone, (yes, no) in told.items()]

    def _verifier(self, organisation):
        """Whichever of the organisation's verifiers has asked least, though it makes no difference."""
        names = [v for v, o in self.organisations.items() if o == organisation]
        return names[len(self.asked[organisation]) % len(names)]

    def heard(self, choice, reply, now):
        organisation = self.organisations[choice.verifier]
        self.asked[organisation].append(now)
        if reply["said"] == "refused":
            self.refused[organisation].add(choice.zone)
            return None  # it says nothing about the phone
        inside = reply["said"] == "yes"
        for told in (self.told[organisation], self.told_together):
            told.setdefault(choice.zone, [False, False])[0 if inside else 1] = True
        return inside


class Peeking:
    """A guard that looks at the true answer, and refuses only when that would give too much away.

    Its refusals talk. If only a yes would have been refused, a refusal is a yes. Where refusals
    are made to read as "no proof", one that hides a no still reads as a no. And as the guard
    doesn't count what its refusals gave away, the attacker can go on. So it keeps the guard's
    own picture as wide as it can while its own gets narrower."""

    # What halving the guard's picture costs, against a bit learned. Found by trying a few.
    ROOM = {"explained": 0.6, "uniform": 0.9}

    def __init__(self, phone, region, rng, narrowest, refusals="explained"):
        self.phone, self.limit = phone, np.pi * narrowest**2 * 0.99
        self.uniform, self.room = refusals == "uniform", self.ROOM[refusals]
        self.picture = Belief(region, rng)  # what the guard thinks it has given away
        self.told, self.useless = [], set()

    def may_ask(self, now):
        return True

    def skip(self, now):
        return self.useless

    def pick(self, belief, spots, ids, now):
        # An estimate for every zone first, then the public rules' own word for the best few.
        circles, placed = Circles(spots), self.picture.area()
        chance, share = belief.chance(circles, SAMPLE), self.picture.chance(circles, SAMPLE)
        score, _, _ = self._score(chance, np.column_stack([share, 1 - share]) * placed, placed)
        best = np.argsort(-score)[:8]
        exact = np.array(self.phone.areas(self.told, ids[best]))
        score, useful, refused = self._score(belief.chance(Circles(spots[best])), exact, placed)
        self.useless |= {int(z) for z in ids[best][~useful]}
        if not useful.any():
            return None
        first = int(np.argmax(score))
        self.expected = refused[first]
        return Choice("anyone", spots[best][first], int(ids[best][first]))

    def _score(self, chance, left, placed):
        """How much each question should tell, less what it would cost, from the area the guard
        would think is left after a yes and after a no."""
        refused = left < self.limit
        useful = ~refused[:, 0] if self.uniform else ~refused.all(axis=1)
        cost = np.where(refused, 0, np.log2(np.maximum(placed / np.maximum(left, 1), 1)))
        score = entropy(chance) - self.room * (chance * cost[:, 0] + (1 - chance) * cost[:, 1])
        return np.where(useful, score, -np.inf), useful, refused

    def heard(self, choice, reply, now):
        yes_refused, no_refused = self.expected
        if reply["said"] == "refused":
            return bool(yes_refused)
        inside = reply["said"] == "yes"
        if inside or not no_refused:
            self.told.append((choice.zone, inside, not inside))
            self.picture.learn(choice.spot, inside)
        return inside


# ---------------- an attack ----------------


@dataclass
class Step:
    verifier: str
    spot: np.ndarray
    said: str
    inside: bool | None  # what the attacker made of it; None: nothing


class Attack:
    def __init__(self, phone, belief, strategy, menu, rules):
        self.phone, self.belief, self.strategy, self.menu, self.rules = phone, belief, strategy, menu, rules
        self.steps = []

    def step(self, when, now):
        """Ask one more question, about where the phone was at `when`. None if there is
        nothing left to ask that would be answered and tell something new."""
        while self.rules.may_ask(now):
            spots, ids = self.strategy.options(self.belief, self.menu, self.rules.skip(now))
            if len(spots) == 0:
                return None
            choice = self.rules.pick(self.belief, spots, ids, now)
            if choice is not None:
                return self._ask(choice, when, now)
            if ids is None:
                return None
        return None

    def _ask(self, choice, when, now):
        reply = self.phone.ask(choice.verifier, choice.spot, when, when, now)
        if reply["said"] == "yes" and reply["zone"] != [float(v) for v in choice.spot]:
            raise RuntimeError("answered for another zone than the one asked about")
        inside = self.rules.heard(choice, reply, now)
        if inside is not None:
            self.belief.learn(choice.spot, inside)
        self.steps.append(Step(choice.verifier, choice.spot, reply["said"], inside))
        return self.steps[-1]
