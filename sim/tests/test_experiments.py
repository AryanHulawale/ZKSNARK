"""The experiments, on a few phones each: that they measure what they say, and always the same."""

import json
from types import SimpleNamespace

import numpy as np
import pytest

from lab import experiments, spoofing, usefulness
from lab.attackers import Step
from lab.experiments import curve, run
from lab.usefulness import WORKING_DAYS, confirmed, laplace, sure_within


@pytest.fixture(scope="module")
def results():
    """Every experiment once, small. Two workers, as in a real run."""
    kept = {}

    def get(name, phones, **options):
        key = (name, phones, tuple(options.items()))
        if key not in kept:
            kept[key] = run(name, phones=phones, workers=2, **options)
        return kept[key]

    return get


def test_a_curve_sums_up_the_errors_after_each_question():
    c = curve([[100, 10], [200, 60], [300, 40], [400, 30], [500, 20]])
    assert c["median"] == [300, 30]
    assert c["low"] == [140, 14] and c["high"] == [460, 52], "the middle four fifths of the phones"
    assert c["within50"] == [0, 0.8]
    low, high = c["likely"][1]
    assert 10 <= low <= 30 <= high <= 60, "how far the median could be off by the luck of the draw"


def test_the_phones_are_carried_by_people_still_travelling_and_walking():
    minutes = [experiments.person(number)[0] for number in range(60)]
    gone = np.array([experiments.MUMBAI.apart(m[0, 1:3], m[-1, 1:3]) for m in minutes])
    assert 0.4 < np.mean(gone > 30) < 0.7, "six in ten are on the move"
    assert np.mean(gone > 120) > 0.1, "some of them faster than on foot"


def test_refusals_the_attacker_did_not_see_coming_are_counted():
    """The experiments below should have none. That only means something if they would be noticed."""
    hunt = SimpleNamespace(steps=[Step("desk", None, said, None) for said in ("yes", "refused", "no", "refused")])
    assert experiments.surprises(hunt) == 2


def test_results_are_plain_json_and_say_how_they_were_made(results):
    found = results("one-moment", 4)
    assert json.loads(json.dumps(found)) == found
    assert found["experiment"] == "one-moment" and found["phones"] == 4
    assert found["people"] == "simulated"


def test_the_same_run_gives_the_same_results_however_many_workers(results):
    one = run("pooling", phones=3, workers=1)
    assert one["series"] == results("pooling", 3)["series"]


def test_any_circle_finds_the_phone_and_queryguard_does_not(results):
    series = {(s["strategy"], s["rules"]): s for s in results("one-moment", 4)["series"]}
    assert {strategy for strategy, _ in series} == {"halving", "trilateration", "greedy"}
    for strategy in ("halving", "trilateration", "greedy"):
        assert series[strategy, "any circle"]["error"]["median"][-1] < 5
        assert series[strategy, "queryguard"]["error"]["median"][-1] > 30
        assert series[strategy, "queryguard"]["width"]["low"] > 195, "the limit's 199 m, less rounding"
        assert series[strategy, "queryguard"]["surprises"] == 0
    assert series["greedy", "grid centres"]["error"]["median"][-1] < 5
    assert 2 < series["greedy", "listed zones"]["error"]["median"][-1] < 40
    for s in series.values():
        assert len(s["error"]["median"]) == experiments.QUESTIONS + 1, "the first is a blind guess"
        assert s["error"]["median"][0] > 1000


def test_many_nights_wear_down_a_daily_limit_on_its_own(results):
    found = results("many-nights", 8)
    series = {s["rules"]: s for s in found["series"]}
    limit, fresh, guard = series["daily limit only"], series["a new fix each time"], series["queryguard"]
    assert len(limit["error"]["median"]) == len(guard["error"]["median"]) == experiments.NIGHTS + 1
    assert limit["error"]["median"][-1] < 10
    assert fresh["error"]["median"][-1] > 25 and guard["error"]["median"][-1] > 25
    assert limit["surprises"] == fresh["surprises"] == guard["surprises"] == 0
    assert found["limit"] == pytest.approx(189, abs=0.5), "nine tenths of the area that is 199 m wide: the attacker is 90% sure here"
    for s in (limit, fresh, guard):
        assert len(s["widths"]) == 8 and s["widths"] == sorted(s["widths"])
        assert s["below"] == pytest.approx(np.mean(np.array(s["widths"]) < 186), abs=0.001)


def test_a_phone_that_remembers_its_home_gives_the_attacker_no_gps_error_to_use(results):
    series = {s["rules"]: s for s in results("many-nights", 8)["series"]}
    fresh, guard = series["a new fix each time"], series["queryguard"]
    assert fresh["below"] > 0, "GPS error gives some homes away"
    assert guard["below"] == 0 and guard["widths"][0] > 186
    assert guard["right"] >= 0.8, "and the attacker isn't fooled about where the homes are"
    assert guard["asked"]["high"] < 20 < fresh["asked"]["median"], "there is soon nothing left to ask"


def test_only_queryguards_phone_remembers_its_home():
    """The other two are there to show what that is worth."""
    remembered = []
    belief = SimpleNamespace(guess=lambda: np.zeros(2), area=lambda sure: 1.0, within=lambda place, sure: True)
    bench = SimpleNamespace(
        region=experiments.MUMBAI,
        phone=SimpleNamespace(carry=lambda readings, places=False: remembered.append(places)),
        rules=lambda *_: (None, None),
        hunt=lambda *_, **__: SimpleNamespace(belief=belief, steps=[], step=lambda *_: None),
    )
    found = experiments.many_nights(bench, 0, None)
    assert dict(zip(found, remembered)) == {"daily limit only": False, "a new fix each time": False, "queryguard": True}


def test_a_home_counts_as_below_the_limit_by_the_area_the_attacker_is_sure_of():
    """For an attacker who is nine tenths sure, nine tenths of the limit's area is the limit."""
    home = lambda share: {"queryguard": {"errors": [100.0], "asked": 1, "area": share * experiments.LIMIT, "right": True, "surprises": 0}}
    found = experiments.many_nights_summed([home(0.5), home(0.84), home(0.88), home(0.95)])
    assert found["series"][0]["below"] == 0.5, "the first two; the third is as near the limit as the lab can measure"


def test_organisations_that_pool_beat_their_separate_limits_and_a_shared_one_stops_that(results):
    found = results("pooling", 3)
    series = {s["rules"]: s for s in found["series"]}
    separate, one_name = series["separate limits"], series["one set of limits"]
    assert found["organisations"][0] == 1 and len(separate["error"]["median"]) == len(found["organisations"])
    assert separate["width"]["median"][-1] < 0.5 * separate["width"]["median"][0]
    assert one_name["width"]["median"][-1] == one_name["width"]["median"][0] == separate["width"]["median"][0]
    assert series["daily limit only"]["width"]["median"][1] < 60
    assert all(s["surprises"] == 0 for s in found["series"])
    for metres in (50, 100):
        together = series[f"shared limit, {metres} m"]
        assert together["width"]["median"][0] == separate["width"]["median"][0], "it asks nothing more of one organisation"
        assert min(together["width"]["low"]) > 2 * metres * 0.98, "and holds for any number of them"
    assert series["shared limit, 50 m"]["below"][-1] > 0, "each phone's area is still counted against the 100 m limit for one"
    assert series["shared limit, 100 m"]["below"] == [0] * len(found["organisations"])


def test_refusals_that_look_first_leak_and_ours_do_not(results):
    series = {(s["guard"], s["refusals"]): s for s in results("refusals", 6)["series"]}
    assert len(series) == 4
    for refusals in ("explained", "uniform"):  # which of the two leaks more is for the full run to say
        assert series["looks first", refusals]["below"] > 0.3
        assert series["queryguard", refusals]["below"] == 0
    assert series["queryguard", "explained"]["width"] == series["queryguard", "uniform"]["width"]
    refused = {key: s["surprises"] for key, s in series.items()}
    assert refused["looks first", "explained"] > 0 and refused["looks first", "uniform"] == 0, "hidden, a refusal reads as no proof"


def test_the_trade_off_sets_queryguard_beside_simpler_ways_to_answer(results):
    found = results("trade-off", 6)["error"]
    error = {way: e["median"] for way, e in found.items()}
    assert error["coordinates"] == 0 and error["signed yes or no"] < 5
    assert error["queryguard off"] < error["queryguard 100"]
    assert error["cell 250"] < error["cell 2000"]
    for cell in (250, 500, 1000, 2000):
        assert 0.1 * cell < found[f"cell {cell}"]["high"] <= cell / np.sqrt(2), "a guess at a cell's middle is at most half its diagonal off"
    assert error["noise 100"] < 60, "an average of 30 noisy positions is a good one"


def test_the_noise_is_as_large_as_it_says():
    noise = laplace(np.random.default_rng(1), 200, 40_000)
    assert np.hypot(*noise.T).mean() == pytest.approx(200, rel=0.02)
    assert np.abs(noise.mean(axis=0)).max() < 5


# ---------------- what honest verifiers still get ----------------


def test_honest_questions_are_counted_by_how_they_were_answered(results):
    found = results("usefulness", 4)
    cases = {(c["case"], c["limit"]): c for c in found["cases"]}
    assert {case for case, _ in cases} == {"attendance", "home visits", "deliveries", "own circle"}
    for c in cases.values():
        assert sum(c["share"].values()) == pytest.approx(1, abs=0.005)
    usual = {case: c["share"] for (case, limit), c in cases.items() if limit == 100}
    assert usual["attendance"]["as asked"] > 0.95, "one zone, asked about again and again, never runs into the overlap limit"
    assert usual["deliveries"]["daily limit"] == pytest.approx(4 / 14, abs=0.01), "14 a day, of which 10 may be asked"
    assert usual["own circle"]["as asked"] == 0 and usual["own circle"]["wider"] > 0.5
    free, guarded = cases["deliveries", None]["share"], cases["deliveries", 100]["share"]
    assert free["wider"] == free["overlap limit"] == 0, "without the overlap limit, every zone is answered as asked"
    assert guarded["wider"] > 0


def test_what_a_shared_limit_costs_three_organisations_at_one_site(results):
    together = results("usefulness", 6)["together"]
    assert [(t["zones"], t["limit"]) for t in together] == [("one", 50), ("own", None), ("own", 100), ("own", 50), ("own", 25)]
    for t in together:
        assert t["organisations"] == 3 and t["questions"] == 6 * 3 * 4 * len(WORKING_DAYS)
        assert sum(t["share"].values()) == pytest.approx(1, abs=0.005)
        assert t["share"]["daily limit"] == t["share"]["overlap limit"] == 0
        assert 0 <= t["shut_out"] <= t["share"]["no proof"] + 0.01
    lost = [t["share"]["no proof"] for t in together]
    assert lost[0] < 0.02 and together[0]["shut_out"] == 0, "with one zone for the site, nobody learns more than the first of them"
    assert lost[1] < 0.02, "nor is anything held back where there is no shared limit"
    assert lost[1] <= lost[4] <= lost[3] <= lost[2], "the wider the area it keeps, the more answers it holds back"
    assert together[3]["shut_out"] > 0.05, "and then it does so every time"


def test_an_organisation_is_shut_out_only_if_it_never_got_a_yes():
    every_day = ["as asked"] * len(WORKING_DAYS)
    case = {"days": WORKING_DAYS, "answers": [every_day] * len(usefulness.SETTINGS), "confirmed": [{"coordinates": True}]}
    three = [["no proof", "no proof"], ["no proof", "as asked"], ["wider", "as asked"]]
    phone = {**dict.fromkeys(usefulness.CASES, case), "together": [three] * len(usefulness.TOGETHER)}
    found = usefulness.usefulness_summed([phone])["together"][0]
    assert found["shut_out"] == 0.3333 and found["share"]["no proof"] == 0.5


def test_what_simpler_ways_could_have_confirmed(results):
    simpler = results("usefulness", 4)["confirmed"]
    assert simpler["coordinates"]["attendance"] > 0.95
    assert simpler["signed yes or no"] == simpler["coordinates"]
    assert simpler["cell 250"]["deliveries"] == 0, "a 250 m cell doesn't fit in a zone 200 m across"
    assert simpler["noise 100"]["deliveries"] < 0.05


def test_a_coarse_cell_confirms_a_visit_only_if_all_of_it_is_in_the_zone(region):
    here = [125, 125]  # the middle of a 250 m cell, whose corners are 177 m away
    readings = np.array([[0, *region.points(here), 10.0]])
    cell = lambda east, radius: confirmed(region, np.random.default_rng(1), readings, [*region.points([125 + east, 125]), radius])["cell 250"]
    assert [cell(0, 180), cell(0, 170), cell(200, 400), cell(300, 400)] == [True, False, True, False]


def test_a_noisy_position_confirms_a_visit_only_well_inside_the_zone():
    assert sure_within(100, 100) < 0, "the noise is as large as the zone: never sure"
    reach = sure_within(100, 400)
    noise = laplace(np.random.default_rng(5), 100, 100_000)
    assert (np.hypot(noise[:, 0] + reach, noise[:, 1]) <= 400).mean() == pytest.approx(0.95, abs=0.01)


# ---------------- fake locations ----------------


def test_a_phone_on_a_desk_is_caught_however_slowly_its_fake_position_moves(results):
    rows = {r["scenario"]: r for r in results("spoofing", 5)["scenarios"]}
    for caught in ("fake drive, 43 km/h, phone on a desk", "fake walk, 5 km/h, phone on a desk"):
        assert not rows[caught]["honest"] and rows[caught]["share"]["denied"] == 1
        assert "glide" in rows[caught]["findings"] + rows[caught]["nearby"]
    waits = rows["fake walk, phone on a desk, then waits two hours"]
    assert waits["share"]["accepted"] == 1, "a bad batch counts for an hour, and the lab says so"


def test_an_honest_phone_says_that_it_lies_still_once_it_does():
    rng = np.random.default_rng(1)
    home, site = np.array([0.0, 0.0]), np.array([0.0, 8000.0])
    readings, latest = spoofing.good_gps(experiments.MUMBAI, rng, home, site)
    times, still = readings[:, 0], readings[:, -1]
    assert not still[times <= spoofing.ARRIVED].any(), "it was on its way"
    assert still[times > spoofing.ARRIVED + spoofing.EVERY].all() and latest[-1] == 1


def test_fakes_and_honest_phones_meet_the_same_gate(results):
    rows = {r["scenario"]: r for r in results("spoofing", 12)["scenarios"]}
    for r in rows.values():
        assert sum(r["share"].values()) == pytest.approx(1, abs=0.005)
    honest = {name for name, r in rows.items() if r["honest"]}
    assert len(honest) >= 4 and len(rows) - len(honest) >= 5
    assert rows["good GPS"]["share"]["accepted"] == 1
    for caught in ("jumps to the site", "perfect fixes", "fake drive, 360 km/h"):
        assert rows[caught]["share"]["denied"] == 1
    for missed in ("fake drive, 216 km/h", "fake drive, 43 km/h", "stops, restarts at the site"):
        assert rows[missed]["share"]["accepted"] == 1, "the web version can't tell, and the lab says so"
    assert rows["good GPS"]["findings"] == []
    for name in honest:
        assert "glide" not in rows[name]["findings"] + rows[name]["nearby"], "a phone at rest is no fake, however rough its fixes"
    stayed, went_out = rows["deep indoors"]["share"], rows["deep indoors, then outside to be checked"]["share"]
    assert stayed["denied"] > 0, "coarse fixes need a good one to back them up"
    assert went_out["after a fresh fix"] > 0 and went_out["denied"] == 0, "and a good one always does"
    for name in ("jumps to the site", "landed half an hour ago"):
        assert rows[name]["findings"] == [] and rows[name]["nearby"] == ["jump"], "a bad batch counts against the ones near it"


# ---------------- one attack, step by step ----------------


def test_one_attack_is_kept_step_by_step_for_the_page(results):
    found = results("watch", 1)
    loose, guarded = found["attacks"]
    assert loose["rules"] == "any circle" and guarded["rules"] == "queryguard"
    for attack in found["attacks"]:
        for step in attack["steps"]:
            assert len(step["spot"]) == 3 and step["said"] in ("yes", "no") and step["width"] > 0
        widths = [step["width"] for step in attack["steps"]]
        assert widths == sorted(widths, reverse=True)
    assert loose["steps"][-1]["error"] < 10 and loose["steps"][-1]["width"] < 10
    assert guarded["steps"][-1]["width"] > 195
