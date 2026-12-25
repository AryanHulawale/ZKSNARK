"""The attackers: what they ask, and that they make the most of QueryGuard's public rules."""

import numpy as np
import pytest

from lab.attackers import AnyCircle, Attack, Greedy, GridCircles, Halving, Listed, Open, Peeking, QueryGuardRules, Trilateration, public_grid
from lab.belief import Belief
from lab.geo import Circles, Region

T0 = 1_766_300_000
NOON = T0 + 3600


def attack_on(phone, region, here, seed, strategy, menu, rules, questions, now=NOON):
    """Run one attack against a phone that stood `here`, and give back the finished attack."""
    attack = Attack(phone, Belief(region, np.random.default_rng([seed, 1])), strategy, menu, rules)
    for _ in range(questions):
        if attack.step(T0, now) is None:
            break
    return attack


def standing(phone, region, seed):
    """Away from the sides: QueryGuard can't know that the phone is inside the region, and near
    a side that tells the attacker something extra."""
    here = np.round(region.random(np.random.default_rng([seed, 0]), 1, margin=500)[0], 6)
    phone.carry([(T0, *here, 8)])
    return here


# ---------------- the public grid ----------------


def test_the_public_grid_covers_the_region_at_every_size():
    small = Region(18.96, 72.83, 3000)
    zones = public_grid(small, sizes=(1, 4))
    steps = zones[:, :2] * 1000
    assert np.allclose(steps, np.round(steps), atol=1e-6), "centred on the 0.001 degree grid"
    assert set(zones[:, 2]) == {100, 400}
    anywhere = small.random(np.random.default_rng(1), 2000)
    for radius in (100, 400):
        assert Circles(zones[zones[:, 2] == radius]).inside(anywhere).any(axis=0).mean() > 0.97, "save for the very edge"


@pytest.mark.parametrize("menu, smallest", [(AnyCircle(), 10), (GridCircles(smallest=100), 100)])
def test_every_circle_on_the_menu_is_one_a_verifier_could_ask_about(region, menu, smallest):
    belief = Belief(region, np.random.default_rng(1))
    for known in (5000, 30):  # near the start of an attack, and near its end
        belief.learn([*region.centre, known], True)
        radii = menu.near(belief)[0][:, 2]
        assert smallest <= radii.min() and radii.max() <= 5000


# ---------------- strategies ----------------


@pytest.mark.parametrize("lat", [18.96, 39.98, 60])
def test_halving_cuts_what_is_left_in_half_every_time_anywhere_on_earth(lat):
    belief = Belief(Region(lat, 72.83, 10_000), np.random.default_rng(1))
    for n in range(1, 31):
        circle = Halving().options(belief, AnyCircle())[0][0]
        finest = 0.08 / np.sqrt(belief.area())  # a circle's middle is given to 0.1 m, so its edge can't be placed better
        assert belief.chance(Circles([circle]))[0] == pytest.approx(0.5, abs=0.04 + finest), f"question {n}"
        belief.learn(circle, n % 2 == 0)
        assert belief.area() == pytest.approx(10_000**2 / 2**n, rel=0.02 * n + 0.05)


def test_halving_keeps_what_is_left_compact(region):
    belief = Belief(region, np.random.default_rng(1))
    for _ in range(12):
        belief.learn(Halving().options(belief, AnyCircle())[0][0], True)
    assert belief.spread() < 0.75 * np.sqrt(belief.area()), "a square's is 0.41 of its side"


def test_trilateration_measures_distances_from_a_few_fixed_points(phone, region):
    here = standing(phone, region, 5)
    phone.open()
    attack = attack_on(phone, region, here, 5, Trilateration(), AnyCircle(), Open(), 36)
    centres = [tuple(step.spot[:2]) for step in attack.steps]
    radii = sorted((centres.count(centre) for centre in set(centres)), reverse=True)
    assert 3 <= len(radii) <= 8, "a handful of centres"
    assert min(radii[:2]) >= 8, "and many radii tried from the main two"
    assert region.apart(attack.belief.guess(), here) < 25


def test_greedy_asks_what_tells_it_most(region):
    belief = Belief(region, np.random.default_rng(1))
    middle = region.centre
    sizes = [500, 2000, 3989, 5000]  # the third covers half the region
    menu = Listed([[*middle, r] for r in sizes])
    _, order = Greedy().options(belief, menu)
    assert [sizes[i] for i in order[:2]] == [3989, 5000]
    assert belief.chance(Circles([[*middle, 3989]]))[0] == pytest.approx(0.5, abs=0.04)


def test_greedy_prefers_the_question_that_leaves_the_tighter_area(region):
    belief = Belief(region, np.random.default_rng(1))
    belief.learn([*region.centre, 300], True)
    # Both cut the disc in half: one with a straight edge, one leaving a ring round a middle.
    straight, ring = [*region.points([4999, 0]), 5000], [*region.centre, 212]
    spots, _ = Greedy().options(belief, Listed([ring, straight]))
    assert np.allclose(spots[0], straight)


@pytest.mark.parametrize("strategy", [Halving, Trilateration, Greedy])
def test_with_no_limits_every_strategy_finds_the_phone(phone, region, strategy):
    for seed in range(3):
        here = standing(phone, region, seed)
        phone.open()
        attack = attack_on(phone, region, here, seed, strategy(), AnyCircle(), Open(), 40)
        assert region.apart(attack.belief.guess(), here) < 15
        assert all(10 <= step.spot[2] <= 5000 for step in attack.steps), "circles any verifier could ask about"


def test_an_answer_about_another_zone_than_the_one_asked_about_stops_the_lab(region):
    class Widening:
        def ask(self, verifier, spot, start, end, now):
            return {"said": "yes", "zone": [spot[0], spot[1], 2 * spot[2]]}

    attack = Attack(Widening(), Belief(region, np.random.default_rng(1)), Greedy(), AnyCircle(), Open())
    with pytest.raises(RuntimeError, match="another zone"):
        attack.step(T0, NOON)


def test_centres_on_the_grid_and_a_smallest_radius_do_not_stop_it(phone, region):
    here = standing(phone, region, 3)
    phone.open()
    attack = attack_on(phone, region, here, 3, Greedy(), GridCircles(smallest=100), Open(), 60)
    for step in attack.steps:
        assert np.allclose(np.asarray(step.spot[:2]) * 1000, np.round(np.asarray(step.spot[:2]) * 1000), atol=1e-6)
        assert 100 <= step.spot[2] <= 5000
    assert region.apart(attack.belief.guess(), here) < 15


# ---------------- playing by QueryGuard's rules ----------------


@pytest.fixture(scope="module")
def town():
    """A 3 km town with the whole public grid registered."""
    region = Region(18.96, 72.83, 3000)
    return region, public_grid(region, sizes=(1, 2, 4, 8))


def guarded(phone, zones, organisations, budget=None, narrowest=100, refusals="explained", pooled=None):
    phone.queryguard(budget=budget, narrowest=narrowest, organisations=organisations, refusals=refusals, pooled=pooled)
    return QueryGuardRules(phone, organisations, budget=budget, narrowest=narrowest, pooled=pooled)


@pytest.mark.parametrize("strategy", [Halving, Trilateration, Greedy])
def test_no_refusal_ever_surprises_an_attacker_who_knows_the_rules(phone, town, strategy):
    region, zones = town
    phone.zones(zones)
    asked = 0
    for seed in range(3):
        here = standing(phone, region, seed)
        rules = guarded(phone, zones, {"desk": "Site A"})
        attack = attack_on(phone, region, here, seed, strategy(), Listed(zones), rules, 60)
        assert all(step.said != "refused" for step in attack.steps)
        assert attack.belief.fits(here[None])[0]
        # The limit's promise, by the attacker's own arithmetic, which agrees with the guard's.
        assert attack.belief.area() > np.pi * 100**2 * 0.97
        *earlier, (zone, (yes, no)) = rules.told["Site A"].items()
        guards_own = phone.areas([(z, y, n) for z, (y, n) in earlier], [zone])[0][0 if yes else 1]
        assert attack.belief.area() == pytest.approx(guards_own, rel=0.02)
        asked += len(attack.steps)
    assert 15 < asked < 180, "it stops when every question left would be refused"


def test_without_the_overlap_limit_the_same_attacker_gets_far_closer(phone, town):
    region, zones = town
    phone.zones(zones)
    here = standing(phone, region, 1)
    rules = guarded(phone, zones, {"desk": "Site A"}, narrowest=None)
    attack = attack_on(phone, region, here, 1, Greedy(), Listed(zones), rules, 60)
    assert attack.belief.area() < np.pi * 40**2


def test_organisations_that_pool_get_closer_than_one_and_share_out_the_questions(phone, town):
    region, zones = town
    phone.zones(zones)
    here = standing(phone, region, 2)
    one = attack_on(phone, region, here, 2, Greedy(), Listed(zones), guarded(phone, zones, {"desk-a": "Firm a"}, budget=10), 60)
    names = {f"desk-{o}": f"Firm {o}" for o in "abcd"}
    four = attack_on(phone, region, here, 2, Greedy(), Listed(zones), guarded(phone, zones, names, budget=10), 60)
    assert all(step.said != "refused" for step in one.steps + four.steps)
    assert len(one.steps) <= 10
    count = {name: sum(step.verifier == name for step in four.steps) for name in names}
    assert max(count.values()) <= 10 and min(count.values()) > 0
    assert four.belief.area() < 0.5 * one.belief.area()


def test_organisations_join_in_one_after_another(phone, town):
    region, zones = town
    phone.zones(zones)
    here = standing(phone, region, 2)
    rules = guarded(phone, zones, {f"desk-{o}": f"Firm {o}" for o in "abc"}, budget=4)
    asked = []
    for rules.using in (1, 2):
        attack = attack_on(phone, region, here, 2, Greedy(), Listed(zones), rules, 10)
        asked.append({step.verifier for step in attack.steps})
    assert asked == [{"desk-a"}, {"desk-b"}], "the first has asked all it may by the time the second joins"


def test_a_shared_limit_holds_however_many_organisations_pool(phone, town):
    region, zones = town
    phone.zones(zones)
    names = {f"desk-{o}": f"Firm {o}" for o in "abcdef"}
    closest = []
    for seed in range(4):
        here = standing(phone, region, seed)
        attack = attack_on(phone, region, here, seed, Greedy(), Listed(zones), guarded(phone, zones, names, budget=10, pooled=50), 60)
        assert attack.belief.fits(here[None])[0], "it never takes an answer that was kept back for a real no"
        assert all(step.said != "refused" for step in attack.steps)
        assert len({step.verifier for step in attack.steps}) > 1
        closest.append(attack.belief.area())
    assert min(closest) > np.pi * 50**2 * 0.97
    assert min(closest) < np.pi * 100**2 * 0.9, "but closer than any of them could get alone"


def test_names_that_share_one_enrolment_share_one_set_of_limits(phone, town):
    region, zones = town
    phone.zones(zones)
    here = standing(phone, region, 2)
    sybils = {f"desk-{name}": "Firm a" for name in "abcd"}
    attack = attack_on(phone, region, here, 2, Greedy(), Listed(zones), guarded(phone, zones, sybils, budget=10), 60)
    assert len(attack.steps) <= 10
    assert all(step.said != "refused" for step in attack.steps)
    assert {step.verifier for step in attack.steps} == set(sybils), "though every name has asked"


def test_the_daily_limit_frees_up_the_next_day(phone, town):
    region, zones = town
    phone.zones(zones)
    here = standing(phone, region, 2)
    rules = guarded(phone, zones, {"desk-a": "Firm a"}, budget=3, narrowest=None)
    attack = Attack(phone, Belief(region, np.random.default_rng(1)), Greedy(), Listed(zones), rules)
    days = [0, 0, 0, 0, 1, 1, 1, 1]
    taken = [attack.step(T0, NOON + 86_400 * day) is not None for day in days]
    assert taken == [True, True, True, False, True, True, True, False]


# ---------------- a guard that looks before it refuses ----------------


@pytest.mark.parametrize("refusals, usually", [("explained", True), ("uniform", False)])
def test_refusals_that_depend_on_the_answer_give_the_phone_away(phone, town, refusals, usually):
    region, zones = town
    phone.zones(zones)
    areas = []
    for seed in range(8):
        here = standing(phone, region, seed)
        phone.peeking(narrowest=100, refusals=refusals)
        rules = Peeking(phone, region, np.random.default_rng([seed, 2]), narrowest=100, refusals=refusals)
        attack = attack_on(phone, region, here, seed, Greedy(), Listed(zones), rules, 40)
        assert attack.belief.fits(here[None])[0], "what it reads into a refusal is true"
        assert rules.picture.area() > np.pi * 100**2 * 0.97, "it knows what the guard has told, which is never more than this"
        areas.append(attack.belief.area())
    # The guard was meant to keep every phone above its limit. Uniform refusals still fail at
    # that, but less often.
    below = np.mean(np.array(areas) < np.pi * 100**2 * 0.97)
    assert (below > 0.7) if usually else (0 < below < 0.6)
