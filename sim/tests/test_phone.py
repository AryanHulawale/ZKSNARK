"""Talking to the phone program."""

import pytest

from lab.phone import Phone

T0 = 1_766_300_000
HERE, BESIDE, AWAY = [18.922, 72.835, 100], [18.922, 72.836, 100], [18.95, 72.835, 100]


def standing(phone):
    phone.zones([HERE, BESIDE, AWAY])
    phone.carry([(T0 + 10 * i, 18.922, 72.8352, 8) for i in range(12)])


def test_answers_come_back_as_a_verifier_would_see_them(phone):
    standing(phone)
    phone.queryguard(budget=3, narrowest=100, organisations={"desk": "Site A"})
    ask = lambda spot: phone.ask("desk", spot, T0, T0 + 100, T0 + 200)
    assert ask(HERE) == {"said": "yes", "zone": HERE}
    assert ask(BESIDE) == {"said": "refused", "reason": "too-narrow"}
    assert ask(AWAY) == {"said": "no"}
    assert ask(HERE) == {"said": "refused", "reason": "over-budget"}


def test_the_public_rules_can_be_worked_out_without_the_phone(phone):
    standing(phone)
    assert phone.allowed([], [0, 1, 2], narrowest=100) == [True, True, True]
    assert phone.allowed([(0, True, False)], [0, 1, 2], narrowest=100) == [True, False, True]
    lens, crescent = phone.areas([(0, True, False)], [1])[0]
    assert lens < crescent < 31_416
    assert phone.areas([], [0])[0][1] == float("inf")


def test_a_phone_remembers_where_it_stays_unless_that_is_switched_off(phone):
    phone.zones([HERE])
    stay = [(T0 + 10 * i, 18.922, 72.835, 8) for i in range(31)]
    drifted = (T0 + 400, 18.922, 72.8353, 8)  # 32 m to the east
    for places, said in ((True, "yes"), (False, "no")):
        phone.carry([*stay, drifted], places=places)
        phone.open()
        assert phone.ask("anyone", [18.922, 72.835, 10], T0 + 400, T0 + 400, T0 + 900)["said"] == said


def test_an_answer_kept_back_reads_as_a_plain_no_and_can_be_worked_out(phone):
    phone.zones([HERE, BESIDE])
    phone.carry([(T0 + 10 * i, 18.922, 72.8355, 8) for i in range(12)])  # in both
    firms = {"one": "One", "two": "Two"}
    ask = lambda desk, spot: phone.ask(desk, spot, T0, T0 + 100, T0 + 200)["said"]
    phone.queryguard(budget=3, narrowest=100, organisations=firms)
    assert [ask("one", HERE), ask("two", BESIDE)] == ["yes", "yes"]
    phone.queryguard(budget=3, narrowest=100, organisations=firms, pooled=100)
    assert [ask("one", HERE), ask("two", BESIDE)] == ["yes", "no"]
    assert phone.withheld([(0, True, False)], [0, 1], pooled=100) == [False, True]
    assert phone.withheld([(0, True, False)], [0, 1], pooled=10) == [False, False]


def test_a_phone_that_lies_still_goes_nowhere(phone):
    phone.zones([HERE])
    drive = [(T0 - 300 + 10 * i, 18.922, 72.841 - 0.0002 * i, 8) for i in range(30)]
    there = [(T0 + 10 * i, 18.922, 72.835, 8) for i in range(12)]
    for still, outcome in ((False, "proved"), (True, "denied")):
        phone.carry([(*reading, still) for reading in drive + there])
        assert phone.judge(HERE, T0 + 60, T0 + 100, asked=T0 + 200)["outcome"] == outcome


def test_evidence_is_judged_by_the_gate(phone):
    standing(phone)
    assert phone.judge(HERE, T0, T0 + 100, asked=T0 + 200)["outcome"] == "proved"
    assert phone.judge(AWAY, T0, T0 + 100, asked=T0 + 200)["outcome"] == "no-proof"


def test_a_mistake_in_the_lab_stops_it(phone):
    phone.zones([HERE])
    phone.carry([(T0, 18.922, 72.835, 8)])
    phone.queryguard(budget=3, narrowest=100, organisations={"desk": "Site A"})
    with pytest.raises(RuntimeError, match="not-approved"):
        phone.ask("stranger", HERE, T0, T0, T0 + 10)
    with pytest.raises(RuntimeError, match="no phone would take this registry"):
        phone.zones([[18.9221, 72.835, 100]])  # not centred on the grid
        phone.queryguard(budget=3, narrowest=100, organisations={"desk": "Site A"})


def test_the_program_ends_with_the_connection():
    with Phone() as p:
        assert p.zones([HERE]) == 1
        program = p.program
    assert program.returncode == 0
