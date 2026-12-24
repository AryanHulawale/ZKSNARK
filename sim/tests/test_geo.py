"""The attacker measures distances exactly as the phone does."""

import numpy as np

from lab.geo import Circles, Region


def test_a_region_is_as_large_as_it_says(region):
    corners = region.points(np.array([[-5000.0, -5000.0], [5000.0, 5000.0]]))
    assert np.allclose(corners, [region.low, region.high])
    middle_west, middle_east = region.points(np.array([[-5000.0, 0.0], [5000.0, 0.0]]))
    assert Circles([[*middle_west, 1]]).distance(middle_east[None])[0, 0] == region.apart(middle_west, middle_east)
    assert abs(region.apart(middle_west, middle_east) - 10_000) < 1


def test_metres_and_degrees_go_both_ways(region):
    spots = np.random.default_rng(1).uniform(-5000, 5000, (100, 2))
    assert np.allclose(region.metres(region.points(spots)), spots, atol=1e-6)


def test_random_points_fill_the_region_evenly(region):
    points = region.metres(region.random(np.random.default_rng(2), 20_000))
    assert np.abs(points).max() <= 5000
    assert np.allclose(points.mean(axis=0), 0, atol=60)
    assert np.allclose(points.std(axis=0), 10_000 / np.sqrt(12), rtol=0.02)
    inner = region.metres(region.random(np.random.default_rng(2), 20_000, margin=500))
    assert 4490 < np.abs(inner).max() <= 4500


def test_the_phone_agrees_about_who_is_inside_to_within_the_width_of_a_hand(phone, region):
    """Circles whose edge passes within half a metre of the phone, in any direction and size."""
    rng = np.random.default_rng(3)
    now, checked = 1_766_300_000, 0
    for _ in range(12):
        here = np.round(region.random(rng, 1)[0], 6)
        phone.carry([(now, here[0], here[1], 8)])
        phone.open()
        for _ in range(15):
            radius = float(np.round(np.exp(rng.uniform(np.log(10), np.log(5000)))))
            angle, gap = rng.uniform(0, 2 * np.pi), rng.uniform(-0.5, 0.5)
            offset = (radius + gap) * np.array([np.cos(angle), np.sin(angle)])
            centre = np.round(region.points(region.metres(here[None]) + offset)[0], 6)
            ours = Circles([[*centre, radius]])
            edge = ours.distance(here[None])[0, 0] - radius
            if abs(edge) < 0.02:
                continue  # the phone counts in whole millionths of a degree
            said = phone.ask("anyone", [*centre, radius], now, now, now + 100)["said"]
            assert (said == "yes") == bool(ours.inside(here[None])[0, 0]), f"{edge:+.3f} m from the edge of {radius:.0f} m"
            checked += 1
    assert checked > 100


def test_a_region_elsewhere_works_too():
    beijing = Region(39.98, 116.33, 10_000)
    assert abs(beijing.apart(beijing.low, beijing.high) - 10_000 * np.sqrt(2)) < 10
