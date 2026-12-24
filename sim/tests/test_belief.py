"""What an attacker can conclude from the answers, checked against formulas."""

import numpy as np
import pytest
from scipy.special import ndtr

from lab.belief import Belief
from lab.geo import Circles


def at(region, east, north, radius):
    """A circle this many metres from the middle of the region."""
    return [*region.points([east, north]), radius]


def disc(radius):
    return np.pi * radius**2


def lens(apart, r, s):
    """The area two circles share."""
    part = lambda a, b: a * a * np.arccos((apart**2 + a * a - b * b) / (2 * apart * a))
    root = np.sqrt((-apart + r + s) * (apart + r - s) * (apart - r + s) * (apart + r + s))
    return part(r, s) + part(s, r) - root / 2


def test_before_any_answer_the_phone_could_be_anywhere(region):
    belief = Belief(region, np.random.default_rng(1))
    assert belief.area() == pytest.approx(10_000**2, rel=0.01)
    assert region.apart(belief.guess(), region.centre) < 1
    half = belief.chance(Circles([at(region, 0, 0, np.sqrt(0.5 / np.pi) * 10_000)]))
    assert half[0] == pytest.approx(0.5, abs=0.04)


def test_a_yes_leaves_the_circle(region):
    belief = Belief(region, np.random.default_rng(1))
    belief.learn(at(region, 1000, -2000, 700), True)
    assert belief.area() == pytest.approx(disc(700), rel=0.01)
    assert region.apart(belief.guess(), region.points([1000, -2000])) < 40
    assert belief.spread() == pytest.approx(700 / np.sqrt(2), rel=0.05), "the typical distance from the middle of a disc"


def test_a_no_leaves_everything_else(region):
    belief = Belief(region, np.random.default_rng(1))
    belief.learn(at(region, 0, 0, 3000), False)
    assert belief.area() == pytest.approx(10_000**2 - disc(3000), rel=0.01)


def test_answers_add_up_to_what_they_have_in_common(region):
    belief = Belief(region, np.random.default_rng(1))
    belief.learn(at(region, 0, 0, 400), True)
    belief.learn(at(region, 500, 0, 300), True)
    assert belief.area() == pytest.approx(lens(500, 400, 300), rel=0.01)
    other = Belief(region, np.random.default_rng(1))
    other.learn(at(region, 0, 0, 400), True)
    other.learn(at(region, 500, 0, 300), False)
    assert other.area() == pytest.approx(disc(400) - lens(500, 400, 300), rel=0.01)


def test_it_never_rules_out_where_the_phone_really_is(region):
    rng = np.random.default_rng(4)
    for _ in range(6):
        here = region.random(rng, 1)
        belief = Belief(region, rng)
        for _ in range(30):
            middle = belief.points[rng.integers(len(belief.points))]
            circle = [*middle, max(5.0, belief.spread() * rng.uniform(0.3, 1.2))]
            belief.learn(circle, bool(Circles([circle]).inside(here)[0, 0]))
        assert belief.fits(here)[0]
        assert region.apart(belief.guess(), here[0]) < 60
        assert belief.fits(belief.points[belief.weights > 0]).all()


def test_two_places_that_fit_equally_well_both_stay(region):
    """Knowing the distance from two points leaves two places, one either side."""
    for seed in range(5):
        belief = Belief(region, np.random.default_rng(seed))
        for east in (-2000, 2000):
            low, high = 0, 5000
            while high - low > 10:  # the phone is at (0, 3000): 3,606 m from both
                middle = (low + high) / 2
                inside = np.hypot(2000, 3000) <= middle
                belief.learn(at(region, east, 0, middle), bool(inside))
                low, high = (low, middle) if inside else (middle, high)
        north = region.metres(belief.sample(4000))[:, 1]
        assert (np.abs(np.abs(north) - 3000) < 30).all()
        assert (north > 0).mean() == pytest.approx(0.5, abs=0.03)


def test_a_small_place_is_drawn_as_finely_as_a_large_one(region):
    belief = Belief(region, np.random.default_rng(1))
    for radius in (25, 0.5):  # 1 part in 50,000 of the region, and 1 in 130 million
        belief.learn(at(region, 3000, 3000, radius), True)
        assert belief.area() == pytest.approx(disc(radius), rel=0.02)
        assert len(np.unique(belief.points, axis=0)) >= 1000


def test_answers_nothing_can_explain_are_an_error(region):
    for contradiction in (at(region, 0, 0, 300), at(region, 0, 0, 200)):  # a larger circle, and the same one
        belief = Belief(region, np.random.default_rng(1))
        belief.learn(at(region, 0, 0, 200), True)
        with pytest.raises(LookupError):
            belief.learn(contradiction, False)


# ---------------- a GPS fix that differs a little each time ----------------


def test_with_gps_error_an_answer_near_the_edge_is_a_coin_toss(region):
    belief = Belief(region, np.random.default_rng(1), blur=7)
    circle = Circles([at(region, 0, 0, 100)])
    points = region.points(np.array([[0.0, 0.0], [93.0, 0.0], [100.0, 0.0], [107.0, 0.0], [130.0, 0.0]]))
    assert np.allclose(belief.chances(circle, points)[0], [1, 0.841, 0.5, 0.159, 0], atol=0.02)
    # The same, by drawing fixes: the error is `blur` metres in each direction.
    rng = np.random.default_rng(2)
    fixes = region.points(np.array([93.0, 0.0]) + rng.normal(0, 7, (40_000, 2)))
    assert circle.inside(fixes).mean() == pytest.approx(0.841, abs=0.02)


def test_mixed_answers_about_one_zone_place_the_phone_at_its_edge(region):
    belief = Belief(region, np.random.default_rng(1), blur=7)
    zone = at(region, 0, 0, 100)
    for i in range(40):
        belief.learn(zone, i % 2 == 0)
    from_middle = np.hypot(*region.metres(belief.sample(2000)).T)
    assert np.median(np.abs(from_middle - 100)) < 3
    ring = belief.area(0.9)
    assert ring < 0.4 * disc(100), "a ring is a much smaller area than the zone"
    assert belief.spread() > 90, "but the ring is as wide as the zone, so a guess is no better"


def test_a_steady_yes_moves_the_phone_a_little_away_from_the_edge(region):
    belief = Belief(region, np.random.default_rng(1), blur=7)
    for _ in range(60):
        belief.learn(at(region, 0, 0, 100), True)
    from_middle = np.hypot(*region.metres(belief.sample(4000)).T)
    assert 85 < np.quantile(from_middle, 0.99) < 100


def test_the_area_it_is_nine_tenths_sure_of(region):
    sharp = Belief(region, np.random.default_rng(1))
    sharp.learn(at(region, 0, 0, 500), True)
    assert sharp.area(0.9) == pytest.approx(0.9 * disc(500), rel=0.02)
    # Weighed by normal errors all round, the nine tenths are a disc of 2.146 standard deviations.
    blurred = Belief(region, np.random.default_rng(1), blur=1000)
    for east, north in [(-1500, 0), (1500, 0), (0, -1500), (0, 1500)]:
        blurred.learn(at(region, east, north, 1500), True)
    reach = blurred.spread() / np.sqrt(2) * 2.146
    assert blurred.area(0.9) == pytest.approx(disc(reach), rel=0.1)


@pytest.mark.parametrize("said", [True, False])
def test_with_gps_error_no_place_by_an_edge_is_dropped(region, said):
    # The right answer, worked out on every square metre: a small circle cut by the edge of a
    # large one that passes 3 m from its middle, both blurred. The phone was inside the large
    # one, or it wasn't.
    east, north = np.meshgrid(np.arange(-150, 150) + 0.5, np.arange(-150, 150) + 0.5)
    room = (3003 - np.hypot(east + 3000, north)) / 7
    fit = ndtr(room if said else -room) * ndtr((50 - np.hypot(east, north)) / 7)
    likeliest = np.cumsum(np.sort(fit.ravel())[::-1]) / fit.sum()
    exact, middle = np.searchsorted(likeliest, 0.95), (fit * east).sum() / fit.sum()
    for place in range(1000, 1260, 20):  # wherever the edge falls among the cells
        belief = Belief(region, np.random.default_rng(1), blur=7)
        belief.learn(at(region, place - 3000, 500, 3003), said)
        belief.learn(at(region, place, 500, 50), True)
        assert region.apart(belief.guess(), region.points([place + middle, 500])) < 0.3
        assert belief.area(0.95) == pytest.approx(exact, rel=0.02)


def test_the_attacker_is_as_right_as_it_thinks(region):
    """Nine times in ten, the phone is in the area the attacker is nine tenths sure of."""
    rng = np.random.default_rng(3)
    right = []
    for _ in range(120):
        here = region.points(rng.uniform(-150, 150, 2))
        belief = Belief(region, rng, blur=7)
        belief.learn(at(region, 0, 0, 5000), True)
        for _ in range(12):
            circle = [*region.points(rng.uniform(-250, 250, 2)), rng.uniform(80, 250)]
            belief.learn(circle, bool(rng.random() < belief.chances(Circles([circle]), here[None])[0, 0]))
        right.append(belief.within(here, 0.9))
    assert np.mean(right) == pytest.approx(0.9, abs=0.07)
