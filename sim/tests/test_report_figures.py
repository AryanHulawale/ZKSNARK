"""The figures for the written report: as wide as its text, in its own words, and without titles."""

import re
import shutil

import matplotlib.image
import matplotlib.pyplot as plt
import matplotlib.text
import pytest

import figures
import report_figures

NAMES = ["figure-1-h1-strategies", "figure-2-h2-rules", "figure-3-h3-nights", "figure-4-trade-off"]


@pytest.fixture
def said(monkeypatch):
    """Every word drawn in each figure, by its name."""
    words, save = {}, figures.Figure.save

    def noted(self, name, into):
        words[name] = [t.get_text() for t in self.page.findobj(matplotlib.text.Text) if t.get_text().strip()]
        save(self, name, into)

    monkeypatch.setattr(figures.Figure, "save", noted)
    return words


def test_the_four_figures_are_as_wide_as_the_reports_text(tmp_path, capsys):
    report_figures.main(["--into", str(tmp_path)])
    assert sorted(file.stem for file in tmp_path.glob("*.png")) == NAMES
    assert capsys.readouterr().out.startswith("4 figures")
    for file in tmp_path.glob("*.png"):
        height, width = matplotlib.image.imread(file).shape[:2]
        assert width == 1950, "6.5 inches, at 300 dots an inch"
        assert 600 < height < 1200


def test_they_use_the_reports_words_and_leave_the_titles_to_word(tmp_path, said):
    report_figures.main(["--into", str(tmp_path)])
    assert sorted(said) == NAMES
    for name, words in said.items():
        text = " ".join(words)
        assert not re.search("question|organisation|daily limit|registered zones|halving|telling", text, re.I), f"{name}: {text}"
        assert "error" in text, "an axis says what it measures"
        assert max(map(len, words)) < 60, "a caption has the sentences"
    assert {"Binary search", "Trilateration-style", "Entropy-greedy"} <= set(said[NAMES[0]])


def test_the_first_is_drawn_from_real_traces_and_says_what_is_missing_without_them(tmp_path, capsys):
    results = tmp_path / "results"
    shutil.copytree(figures.HERE / "results", results, ignore=shutil.ignore_patterns("*-geolife.json"))
    with pytest.raises(SystemExit):
        report_figures.main(["--from", str(results), "--into", str(tmp_path / "out")])
    assert "one-moment-geolife" in capsys.readouterr().err


def test_the_reports_font_stays_in_the_report(tmp_path):
    before = list(plt.rcParams["font.family"])
    report_figures.main(["--into", str(tmp_path)])
    assert list(plt.rcParams["font.family"]) == before
