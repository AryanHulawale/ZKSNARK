"""The figures: that every one is drawn, and that nothing runs off the page."""

import shutil

import matplotlib.image
import pytest

import figures

SIMULATED = {"h1-strategies", "h2-rules", "h3-many-nights", "h3-gps-error", "h3-pooling", "h4-refusals", "trade-off", "usefulness", "spoofing"}


def test_every_figure_is_drawn_from_the_results_kept_here(tmp_path, capsys):
    figures.main(["--into", str(tmp_path)])
    drawn = {file.stem for file in tmp_path.glob("*.png")}
    assert drawn == SIMULATED | {"h1-real-traces"}
    assert capsys.readouterr().out.startswith("10 figures")
    for file in tmp_path.glob("*.png"):
        height, width = matplotlib.image.imread(file).shape[:2]
        assert width == 1440 and height > 500, "7.2 inches wide, at 200 dots an inch"


def test_the_others_are_drawn_without_results_from_real_traces(tmp_path, capsys):
    """Nobody has to download GeoLife to draw the figures."""
    results = tmp_path / "results"
    shutil.copytree(figures.HERE / "results", results, ignore=shutil.ignore_patterns("*-geolife.json"))
    figures.main(["--from", str(results), "--into", str(tmp_path / "figures")])
    assert {file.stem for file in (tmp_path / "figures").glob("*.png")} == SIMULATED
    assert capsys.readouterr().out.startswith("9 figures")


def test_a_figure_from_real_traces_says_so(tmp_path, monkeypatch):
    titles = []

    class Noted(figures.Figure):
        def __init__(self, title, note, **options):
            titles.append(f"{title} {note}")
            super().__init__(title, note, **options)

    monkeypatch.setattr(figures, "Figure", Noted)
    found = figures.load(figures.HERE / "results")
    figures.h1(found["one-moment"], tmp_path)
    figures.h1(found["one-moment"] | {"people": "geolife"}, tmp_path)
    simulated, real = titles
    assert "simulated phones" in simulated and "real" not in simulated.lower()
    assert real.startswith("Real GPS traces") and "GeoLife" in real and "simulated" not in real


def test_words_that_run_off_the_page_are_an_error(tmp_path):
    figures.Figure("A title that fits", "and a note").save("fits", tmp_path)
    with pytest.raises(ValueError, match="runs off the page"):
        figures.Figure("A title that goes on and on, " * 6, "and a note").save("cut-off", tmp_path)
    tight = figures.Figure("A title that fits", "and a note")
    tight.page.text(0.999, 0.5, "but this ends at the very edge", ha="right")
    with pytest.raises(ValueError, match="runs off the page"):
        tight.save("tight", tmp_path)
    assert [file.stem for file in tmp_path.glob("*.png")] == ["fits"]


def test_every_phone_has_a_dot_of_its_own():
    widths = [12, 14] + [201] * 30
    places = figures.stacked(widths)
    assert all(abs(at - w) <= 3 for (at, _), w in zip(places, widths, strict=True)), "in a column within 3 m of its width"
    assert len(set(places)) == 32, "thirty phones in one spot are thirty dots high, however little room there is"
    assert max(up for _, up in places) <= 0.7, "and stay in their row"


def test_the_number_on_a_bar_can_be_read():
    assert figures.contrast("white", "black") == pytest.approx(21)
    for _, colour in figures.OUTCOMES.values():
        assert figures.contrast(figures.readable_on(colour), colour) >= 4.5, "what the web's accessibility rules ask of small text"


@pytest.mark.parametrize("metres, words", [(0.04, "under 0.1 m"), (0.26, "0.3 m"), (1.0, "1 m"), (13.4, "13 m"), (94.5, "95 m"), (999.6, "1 km"), (1204, "1.2 km")])
def test_lengths_are_given_as_people_say_them(metres, words):
    assert figures.about(metres) == words, "the web page says it the same way: scale.ts"


def test_shares_are_rounded_as_on_the_web_page():
    assert [figures.percent(share) for share in (0, 0.125, 0.664, 0.885, 1)] == ["0%", "13%", "66%", "89%", "100%"]
