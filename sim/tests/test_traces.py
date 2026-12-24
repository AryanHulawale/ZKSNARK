"""The people being looked for: simulated commuters and walkers, and GeoLife's real traces."""

import numpy as np
import pytest

from lab.traces import DAY, MIX, MONDAY, Path, commuter, fixes, geolife, geolife_moments, moment, walker

HOUR = 3600


def make(seed):
    return np.random.default_rng(seed)


def speeds(path, start, end):
    steps = np.diff(path.at(np.arange(start, end, 10)), axis=0)
    return np.hypot(steps[:, 0], steps[:, 1]) / 10


def test_a_path_runs_straight_between_its_corners():
    path = Path([0, 100, 200], [[0, 0], [100, 0], [100, 50]])
    assert path.at([50, 100, 150, 900]).tolist() == [[50, 0], [100, 0], [100, 25], [100, 50]]


def test_a_commuter_sleeps_at_home_and_works_somewhere_else(region):
    for seed in range(20):
        path = commuter(region, make(seed), days=3)
        hours = lambda hour: path.at([MONDAY + day * DAY + hour * HOUR for day in range(3)])
        home, work = hours(3), hours(11)
        assert np.allclose(home, home[0]) and np.allclose(work, work[0])
        assert np.hypot(*(home[0] - work[0])) >= 2000


def test_nobody_goes_faster_than_city_traffic(region):
    for seed in range(20):
        travel = speeds(commuter(region, make(seed), days=1), MONDAY, MONDAY + DAY)
        assert 3 < travel.max() < 14
        assert (travel == 0).mean() > 0.6, "still most of the day"
        walk = speeds(walker(region, make(seed)), MONDAY, MONDAY + HOUR)
        assert 0.5 < walk.mean() < 2 and walk.max() < 2


def test_everyone_stays_well_inside_the_region(region):
    times = np.arange(MONDAY, MONDAY + DAY, 10)
    for seed in range(20):
        assert np.abs(commuter(region, make(seed), days=1).at(times)).max() <= 4500
        assert np.abs(walker(region, make(seed)).at(times)).max() <= 4500


def test_fixes_are_as_accurate_as_they_say(region):
    still = Path([0, 1], [[1200, -300], [1200, -300]])
    readings = fixes(region, still, make(1), MONDAY, MONDAY + 10 * DAY, accuracy=20)
    assert (np.diff(readings[:, 0]) == 10).all() and (readings[:, 3] == 20).all()
    off = region.metres(readings[:, 1:3]) - [1200, -300]
    assert (np.hypot(*off.T) <= 20).mean() == pytest.approx(0.68, abs=0.02), "what a phone means by accuracy"
    together = lambda steps: np.corrcoef(off[:-steps, 0], off[steps:, 0])[0, 1]
    assert together(1) > 0.8, "a fix ten seconds later is wrong in the same direction"
    assert abs(together(60)) < 0.05, "ten minutes later it is a fresh error"


def test_moments_are_of_people_still_travelling_and_walking(region):
    assert sorted(MIX) == ["still"] * 4 + ["travelling"] * 3 + ["walking"] * 3
    places = []
    for number in range(200):
        kind = MIX[number % len(MIX)]
        readings, index = moment(region, make(number), kind)
        assert len(readings) == 6 and (np.diff(readings[:, 0]) == 10).all(), "one sealed minute"
        gone = region.apart(readings[0, 1:3], readings[-1, 1:3])
        assert gone < {"still": 80, "walking": 160, "travelling": 700}[kind]
        assert kind != "travelling" or gone > 20
        places.append(region.metres(readings[index, 1:3]))
    assert np.abs(places).max() < 4600, "clear of the sides"
    assert np.std(places) > 1500, "all over the region"


# ---------------- GeoLife ----------------

PLT = """Geolife trajectory
WGS 84
Altitude is in Feet
Reserved 3
0,2,255,My Track,0,0,2,8421376
0
39.984702,116.318417,0,492,39744.1201851852,2008-10-23,02:53:04
39.984683,116.31845,0,492,39744.1202546296,2008-10-23,02:53:10
39.984686,116.318417,0,-777,39744.1203125,2008-10-23,02:53:15
"""


def test_a_geolife_file_is_read(tmp_path):
    file = tmp_path / "a.plt"
    file.write_text(PLT)
    rows = geolife(file)
    assert rows[:, 0].tolist() == [1224730384, 1224730390, 1224730395]  # its times are UTC
    assert rows[0, 1:].tolist() == [39.984702, 116.318417]


def test_moments_from_geolife_take_people_in_turn(tmp_path):
    from lab.geo import Region

    beijing = Region(39.98, 116.33, 10_000)
    for person, shift in [("000", 0), ("001", 0.01), ("002", 3)]:  # the third is in another city
        folder = tmp_path / "Data" / person / "Trajectory"
        folder.mkdir(parents=True)
        folder.joinpath("a.plt").write_text(PLT.replace("39.98", f"{39.98 + shift:.2f}"))
    found, persons = geolife_moments(tmp_path, beijing, make(1), 4)
    assert len(found) == 4 and persons == 2, "two moments each from the two who were there"
    assert {round(float(readings[index, 1]), 2) for readings, index in found[:2]} == {39.98, 39.99}
    for readings, index in found:
        assert np.abs(beijing.metres(readings[index, 1:3])).max() <= 4500, "clear of the sides, like the simulated ones"


def test_a_place_from_geolife_is_the_one_the_phone_would_keep(tmp_path):
    from lab.geo import Region

    folder = tmp_path / "Data" / "000" / "Trajectory"
    folder.mkdir(parents=True)
    folder.joinpath("a.plt").write_text(PLT.replace("39.984702", "39.98470249").replace("116.318417", "116.31841658"))
    [(readings, index)], _ = geolife_moments(tmp_path, Region(39.98, 116.33, 10_000), make(1), 1)
    assert readings[0, 1:3].tolist() == [39.984702, 116.318417], "the phone keeps millionths of a degree"
