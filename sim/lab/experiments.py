"""The experiments. Each asks the same of many phones and sums up how they fared.

    one-moment    H1, H2: how close each attacker gets, question by question, as the rules tighten
    many-nights   H3: one organisation that keeps asking about somebody's home, and what
                  remembering that home does for the phone
    pooling       H3: organisations that put their answers together, and a limit on what all of
                  them are told
    refusals      H4: what a refusal gives away
    trade-off     how close an attacker gets with other limits, and with simpler ways to share a place
    watch         one attack, step by step, for the web page
    usefulness    what honest verifiers still get (usefulness.py)
    spoofing      fake locations, against the integrity checks (spoofing.py)

A phone's number decides everything about its run: who carries it, where it is and what the
attacker happens to try. So a run gives the same results however many workers share it.
"""

import json
from concurrent.futures import ProcessPoolExecutor

import numpy as np

from lab.attackers import AnyCircle, Attack, Greedy, GridCircles, Halving, Listed, Open, Peeking, QueryGuardRules, Trilateration, public_grid
from lab.belief import Belief
from lab.geo import Region
from lab.phone import Phone
from lab.spoofing import spoofing, spoofing_summed
from lab.traces import DAY, EVERY, HOUR, MIX, MONDAY, Path, anywhere, fixes, moment
from lab.usefulness import CELLS, NOISE, SETTINGS, laplace, usefulness, usefulness_summed

MUMBAI = Region(18.96, 72.83, 10_000)  # 10 km by 10 km. An attacker knows the phone is in it, and no more
QUESTIONS = 30  # about one moment. Every attacker has learned what it can by then
NARROWEST = 100  # m: QueryGuard's default limit on what answers may give away together
LIMIT = np.pi * NARROWEST**2  # the same, as an area
MEASURING = 0.96  # an area counts as below the limit from here: 1% is QueryGuard's allowance, 3% the map's
BUDGET = 10  # QueryGuard's default: questions a day for each organisation
NIGHTS = 14
EVENING = 600  # s at home before the first question: long enough for a phone to remember the place
GPS = 10.0  # m: the accuracy of a phone lying at home
SURE = 0.9  # GPS error leaves no place quite ruled out, so there what counts is the area an attacker is this sure of
ORGANISATIONS = [1, 2, 3, 5, 10]
DESK = {"desk": "Site A"}


class Bench:
    """What a worker has to hand: a region, a phone program, and the public grid registered with it."""

    def __init__(self, region):
        self.region, self.phone = region, Phone()
        self.grid = public_grid(region)
        self.phone.zones(self.grid)
        self.listed = Listed(self.grid)

    def rules(self, name, narrowest=NARROWEST, budget=None, organisations=DESK, refusals="explained", pooled=None):
        """Set the phone's rules. Gives the circles they let an attacker ask about, and what it
        knows of them."""
        if name in ("any circle", "grid centres"):
            self.phone.open()
            return (AnyCircle() if name == "any circle" else GridCircles(NARROWEST)), Open()
        self.phone.queryguard(budget, narrowest, organisations, refusals, pooled)
        return self.listed, QueryGuardRules(self.phone, organisations, budget, narrowest, pooled)

    def hunt(self, number, menu, rules, strategy=None, blur=0.0):
        """An attacker about to look for phone `number`."""
        return Attack(self.phone, Belief(self.region, np.random.default_rng([number, 1]), blur), strategy or Greedy(), menu, rules)

    def look(self, hunt, person, questions=QUESTIONS):
        """Ask about one moment, until there is nothing worth asking. How far off the guess was
        before the first question and after each, and what was left at the end."""
        readings, index = person
        when, here = readings[index, 0], readings[index, 1:3]
        errors = [self.region.apart(hunt.belief.guess(), here)]
        while len(errors) <= questions and hunt.step(when, when + HOUR):
            errors.append(self.region.apart(hunt.belief.guess(), here))
        asked = len(errors) - 1
        return {"errors": errors + errors[-1:] * (questions - asked), "asked": asked, "area": hunt.belief.area(), "surprises": surprises(hunt)}


def surprises(hunt):
    """Refusals the attacker didn't see coming. With rules that are public, there should be none."""
    return sum(step.said == "refused" for step in hunt.steps)


def person(number, region=MUMBAI):
    """Who carries phone `number`: a minute of their readings, and which of them to look for."""
    return moment(region, np.random.default_rng([number, 0]), MIX[number % len(MIX)])


# ---------------- summing up ----------------


def middle(values, digits=1):
    """The median, and the middle four fifths."""
    low, median, high = np.quantile(np.asarray(values, dtype=float), [0.1, 0.5, 0.9])
    return {"median": round(float(median), digits), "low": round(float(low), digits), "high": round(float(high), digits)}


def curve(errors):
    """Errors in metres, a phone a row, summed up at each step. `likely` is how far the median
    could be off by the luck of which phones were drawn (a 95% interval, by redrawing them)."""
    errors = np.asarray(errors, dtype=float)
    redrawn = np.random.default_rng(0).integers(len(errors), size=(1000, len(errors)))
    likely = np.quantile(np.median(errors[redrawn], axis=1), [0.025, 0.975], axis=0)
    low, median, high = np.quantile(errors, [0.1, 0.5, 0.9], axis=0).round(1)
    return {
        "median": median.tolist(),
        "low": low.tolist(),
        "high": high.tolist(),
        "within50": (errors < 50).mean(axis=0).round(3).tolist(),
        "likely": likely.round(1).T.tolist(),
    }


def width(area):
    """How wide a circle with this area is."""
    return 2 * np.sqrt(np.asarray(area) / np.pi)


def below(areas):
    """The share of phones placed in a smaller area than QueryGuard's limit."""
    return round(float(np.mean(np.asarray(areas) < LIMIT * MEASURING)), 3)


def ended(looks):
    """How a set of attacks ended."""
    return {
        "width": middle(width([k["area"] for k in looks])),
        "below": below([k["area"] for k in looks]),
        "asked": middle([k["asked"] for k in looks], 0),
        "surprises": sum(k["surprises"] for k in looks),
    }


# ---------------- H1 and H2: one moment ----------------

STRATEGIES = {"halving": Halving, "trilateration": Trilateration, "greedy": Greedy}
LADDER = [  # which attackers meet which rules. None of these has a daily limit, to see where the attacks end
    ("halving", "any circle"),
    ("trilateration", "any circle"),
    ("greedy", "any circle"),
    ("greedy", "grid centres"),
    ("greedy", "listed zones"),
    ("halving", "queryguard"),
    ("trilateration", "queryguard"),
    ("greedy", "queryguard"),
]


def one_moment(bench, number, who):
    bench.phone.carry(who[0])
    looks = []
    for strategy, name in LADDER:
        menu, rules = bench.rules(name, narrowest=None if name == "listed zones" else NARROWEST)
        looks.append(bench.look(bench.hunt(number, menu, rules, STRATEGIES[strategy]()), who))
    return looks


def one_moment_summed(phones):
    return {
        "questions": QUESTIONS,
        "series": [
            {"strategy": strategy, "rules": rules, "error": curve([k["errors"] for k in looks]), **ended(looks)}
            for (strategy, rules), looks in zip(LADDER, zip(*phones))
        ],
    }


# ---------------- H3: the same home, night after night ----------------

HOMES = [  # the overlap limit, and whether the phone remembers the places it stays at
    ("daily limit only", None, False),
    ("a new fix each time", NARROWEST, False),
    ("queryguard", NARROWEST, True),
]


def at_home(region, number):
    """Two weeks of evenings at home: where that is, when the phone is asked about, and what it
    records. Ten moments a night, 45 minutes apart, so each has a GPS error of its own."""
    rng = np.random.default_rng([number, 0])
    home = anywhere(region, rng)
    times = MONDAY + 22.5 * HOUR + DAY * np.arange(NIGHTS)[:, None] + 45 * 60 * np.arange(BUDGET)
    still = Path([0, 1], [home, home])
    asked = [fixes(region, still, rng, t, t + 50, accuracy=GPS) for t in times.ravel()]
    evening = fixes(region, still, np.random.default_rng([number, 4]), times[0, 0] - EVENING, times[0, 0] - EVERY, accuracy=GPS)
    return region.points(home), times, np.vstack([evening, *asked])


def many_nights(bench, number, _):
    place, times, readings = at_home(bench.region, number)
    found = {}
    for name, narrowest, places in HOMES:
        bench.phone.carry(readings, places=places)
        menu, rules = bench.rules("queryguard", narrowest, BUDGET)
        # A phone that remembers its home answers every question about one and the same spot.
        hunt = bench.hunt(number, menu, rules, blur=0 if places else GPS / 1.51)
        errors = [bench.region.apart(hunt.belief.guess(), place)]
        for night in range(NIGHTS):
            for when in times[night]:
                if not hunt.step(when + 20, MONDAY + (night + 1) * DAY + 8 * HOUR):
                    break
            errors.append(bench.region.apart(hunt.belief.guess(), place))
        found[name] = {
            "errors": errors,
            "asked": len(hunt.steps),
            "area": hunt.belief.area(SURE),
            "right": hunt.belief.within(place, SURE),
            "surprises": surprises(hunt),
        }
    return found


def many_nights_summed(phones):
    series = []
    for name in phones[0]:
        looks = [p[name] for p in phones]
        areas = np.array([k["area"] for k in looks])
        series.append(
            {
                "rules": name,
                "error": curve([k["errors"] for k in looks]),
                **ended(looks),
                "below": below(areas / SURE),  # like with like: nine tenths of the limit
                "widths": sorted(width(areas).round(1).tolist()),
                "right": round(float(np.mean([k["right"] for k in looks])), 3),  # checks the attacker: it should be as sure as this
            }
        )
    return {"nights": NIGHTS, "budget": BUDGET, "limit": round(float(width(SURE * 0.99 * LIMIT)), 1), "series": series}


# ---------------- H3: organisations that pool ----------------

POOLS = [  # the overlap limit for one organisation, and for all of them together
    ("daily limit only", None, None),
    ("separate limits", NARROWEST, None),
    ("shared limit, 100 m", NARROWEST, 100),
    ("shared limit, 50 m", NARROWEST, 50),
]


def pooling(bench, number, who):
    bench.phone.carry(who[0])
    found = {}
    everyone = {f"desk-{i}": f"Firm {i}" for i in range(max(ORGANISATIONS))}
    for name, narrowest, pooled in POOLS:
        # The organisations take turns: each carries on where the ones before it had to stop.
        menu, rules = bench.rules("queryguard", narrowest, BUDGET, everyone, pooled=pooled)
        hunt, looks = bench.hunt(number, menu, rules), []
        for rules.using in ORGANISATIONS:
            looks.append(bench.look(hunt, who, BUDGET * rules.using))
        found[name] = looks
    # As many names, but all of them enrolled as one organisation. This is the most that a
    # rate-limiting nullifier tied to enrolment could do.
    found["one set of limits"] = []
    for count in ORGANISATIONS:
        menu, rules = bench.rules("queryguard", NARROWEST, BUDGET, {f"desk-{i}": "Firm 0" for i in range(count)})
        found["one set of limits"].append(bench.look(bench.hunt(number, menu, rules), who, BUDGET * count))
    return found


def pooling_summed(phones):
    series = []
    for name in phones[0]:
        steps = list(zip(*(p[name] for p in phones)))  # by number of organisations
        widths = [middle(width([k["area"] for k in looks])) for looks in steps]
        series.append(
            {
                "rules": name,
                "error": curve([[k["errors"][-1] for k in p[name]] for p in phones]),
                "width": {part: [w[part] for w in widths] for part in ("median", "low", "high")},
                "below": [below([k["area"] for k in looks]) for looks in steps],
                "surprises": sum(k["surprises"] for looks in steps for k in looks),
            }
        )
    return {"organisations": ORGANISATIONS, "budget": BUDGET, "series": series}


# ---------------- H4: what a refusal gives away ----------------

GUARDS = [("looks first", "explained"), ("looks first", "uniform"), ("queryguard", "explained"), ("queryguard", "uniform")]


def refusals(bench, number, who):
    bench.phone.carry(who[0])
    looks = []
    for guard, style in GUARDS:
        if guard == "looks first":
            bench.phone.peeking(NARROWEST, style)
            menu, rules = bench.listed, Peeking(bench.phone, bench.region, np.random.default_rng([number, 2]), NARROWEST, style)
        else:
            menu, rules = bench.rules("queryguard", refusals=style)
        looks.append(bench.look(bench.hunt(number, menu, rules), who, 40))
    return looks


def refusals_summed(phones):
    return {
        "series": [
            {"guard": guard, "refusals": style, "error": middle([k["errors"][-1] for k in looks]), **ended(looks), "widths": sorted(width([k["area"] for k in looks]).round(1).tolist())}
            for (guard, style), looks in zip(GUARDS, zip(*phones))
        ]
    }


# ---------------- the trade-off ----------------

def trade_off(bench, number, who):
    """The best attacker's error after 30 questions about one moment, for every way to answer."""
    readings, index = who
    bench.phone.carry(readings)
    errors = {}
    for narrowest in SETTINGS:
        menu, rules = bench.rules("queryguard", narrowest)
        errors[f"queryguard {narrowest or 'off'}"] = bench.look(bench.hunt(number, menu, rules), who)["errors"][-1]
    menu, rules = bench.rules("any circle")
    errors["signed yes or no"] = bench.look(bench.hunt(number, menu, rules), who)["errors"][-1]
    here, rng = bench.region.metres(readings[index, 1:3]), np.random.default_rng([number, 3])
    errors["coordinates"] = 0.0
    for cell in CELLS:  # the same cell each time, so asking again tells nothing new
        errors[f"cell {cell}"] = float(np.hypot(*(here - (np.floor(here / cell) + 0.5) * cell)))
    for mean in NOISE:  # new noise each time, so the average gets closer and closer
        errors[f"noise {mean}"] = float(np.hypot(*laplace(rng, mean, QUESTIONS).mean(axis=0)))
    return errors


def trade_off_summed(phones):
    return {"questions": QUESTIONS, "error": {way: middle([p[way] for p in phones]) for way in phones[0]}}


# ---------------- one attack to watch ----------------

STATION = [18.9398, 72.8355]  # outside Mumbai's main station


def watch(bench, number, _):
    """The same phone and the same attacker, without a guard and with one."""
    noon = MONDAY + 12 * HOUR
    bench.phone.carry([[noon, *STATION, 8]])
    attacks = []
    for name in ("any circle", "queryguard"):
        hunt, steps = bench.hunt(number, *bench.rules(name)), []
        while (not steps or steps[-1]["width"] > 5) and (step := hunt.step(noon, noon + HOUR)):
            error, wide = bench.region.apart(hunt.belief.guess(), STATION), width(hunt.belief.area())
            steps.append({"spot": step.spot.tolist(), "said": step.said, "guess": hunt.belief.guess().round(6).tolist(), "error": round(error, 1), "width": round(float(wide), 1)})
        attacks.append({"rules": name, "steps": steps})
    return attacks


def watch_summed(phones):
    return {"place": STATION, "region": [*MUMBAI.low.tolist(), *MUMBAI.high.tolist()], "attacks": phones[0]}


# ---------------- running them ----------------

EXPERIMENTS = {
    "one-moment": (one_moment, one_moment_summed),
    "many-nights": (many_nights, many_nights_summed),
    "pooling": (pooling, pooling_summed),
    "refusals": (refusals, refusals_summed),
    "trade-off": (trade_off, trade_off_summed),
    "usefulness": (usefulness, usefulness_summed),
    "spoofing": (spoofing, spoofing_summed),
    "watch": (watch, watch_summed),
}

_bench = None


def _start(region):
    global _bench
    _bench = Bench(region)


def _one(job):
    name, number, who = job
    return EXPERIMENTS[name][0](_bench, number, who)


def run(name, phones, workers=2, region=MUMBAI, people=None):
    """Run an experiment with this many phones. `people` are real traces to use instead of
    simulated ones, each a set of readings and which of them to look for."""
    jobs = [(name, number, people[number] if people else person(number, region)) for number in range(phones)]
    with ProcessPoolExecutor(workers, initializer=_start, initargs=(region,)) as pool:
        found = list(pool.map(_one, jobs))
    summed = EXPERIMENTS[name][1](found)
    return json.loads(json.dumps({"experiment": name, "phones": phones, "people": "geolife" if people else "simulated", **summed}))
