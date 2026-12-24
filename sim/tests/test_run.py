"""Running the lab from the command line."""

import json
import re

import numpy as np
import pytest

import run
from tests.test_traces import PLT


def test_an_experiment_is_run_and_kept(tmp_path, capsys):
    run.main(["watch", "--into", str(tmp_path)])
    found = json.loads((tmp_path / "watch.json").read_text(encoding="utf-8"))
    assert found["experiment"] == "watch" and found["people"] == "simulated"
    assert "watch" in capsys.readouterr().out


def test_real_traces_can_be_used_instead(tmp_path):
    for person in ("000", "001"):
        folder = tmp_path / "geolife" / "Data" / person / "Trajectory"
        folder.mkdir(parents=True)
        folder.joinpath("a.plt").write_text(PLT)
    run.main(["trade-off", "--phones", "3", "--geolife", str(tmp_path / "geolife"), "--into", str(tmp_path)])
    found = json.loads((tmp_path / "trade-off-geolife.json").read_text(encoding="utf-8"))
    assert found["people"] == "geolife" and found["phones"] == 3
    assert found["persons"] == 2, "how many people the three moments are from"
    assert found["error"]["signed yes or no"]["median"] < 5
    here = run.BEIJING.metres([39.984702, 116.318417])
    middle = (np.floor(here / 1000) + 0.5) * 1000
    assert found["error"]["cell 1000"]["median"] == pytest.approx(np.hypot(*(here - middle)), abs=5), "they were where the traces say"


def finest(text):
    """The most decimals any number in it has."""
    return max(len(decimals) for decimals in re.findall(r"\d\.(\d+)", text))


def test_results_from_real_traces_hold_no_places():
    """The traces may not be passed on, and where people went is their own business."""
    kept = {file.name: file.read_text(encoding="utf-8") for file in (run.HERE / "results").glob("*.json")}
    real = [text for name, text in kept.items() if name.endswith("-geolife.json")]
    assert len(real) == len(run.ON_REAL_TRACES)
    assert max(finest(text) for text in real) <= 3, "distances to 0.1 m and shares, where a place needs five or six"
    assert finest(kept["watch.json"]) >= 5, "as the attack on the map has, which is on a simulated phone"


@pytest.mark.parametrize("args, why", [(["wrong"], "no experiment"), (["many-nights", "--geolife", "."], "simulated"), (["trade-off", "--geolife", "nowhere"], "no GeoLife traces")])
def test_a_mistake_is_explained(args, why, tmp_path, capsys):
    with pytest.raises(SystemExit):
        run.main([*args, "--into", str(tmp_path)])
    assert why in capsys.readouterr().err
