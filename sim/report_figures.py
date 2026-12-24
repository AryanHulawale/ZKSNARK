"""Draw the four figures of the written report, from the same results as the others.

    python sim/report_figures.py        reads sim/results, writes sim/figures/report

They are as wide as the report's text, use its font and its words (queries, verifiers, budget), and
have no titles: the captions in Word say what they show.
"""

import argparse
from pathlib import Path

import matplotlib.pyplot as plt
from matplotlib.ticker import FuncFormatter

import figures
from figures import GUARD, OTHER, REAL, RULES, distance_axis, legend, line, mark, percent

LOOSE, GRID, HALF = (RULES[rules][1] for rules in ("any circle", "grid centres", "listed zones"))
STRATEGIES = {"halving": "Binary search", "trilateration": "Trilateration-style", "greedy": "Entropy-greedy"}


class Figure(figures.Figure):
    WIDTH, DPI = 6.5, 300  # the report's text is 6.5 inches wide

    def __init__(self, **options):
        super().__init__("", "", **options)


def name_line(axis, height, words):
    """A line's name, beside its end."""
    axis.annotate(words, (1, height), xycoords=("axes fraction", "data"), xytext=(6, 0), textcoords="offset points", va="center", fontsize=9, linespacing=1.1)


def h1(moments, into):
    series = {(s["strategy"], s["rules"]): s["error"] for s in moments["series"]}
    figure = Figure(height=2.45, columns=3, sharey=True, left=0.115, right=0.98, top=0.82, bottom=0.175)
    figure.page.subplots_adjust(wspace=0.17)  # so that one panel's 30 and the next one's 0 don't read as 300
    for axis, (strategy, name) in zip(figure.axes, STRATEGIES.items()):
        distance_axis(axis)
        line(axis, range(moments["questions"] + 1), series[strategy, "any circle"], LOOSE)
        line(axis, range(moments["questions"] + 1), series[strategy, "queryguard"], GUARD)
        mark(axis, 50, "50 m")
        axis.set_title(name, fontsize=10, loc="left", pad=5)
        axis.set_xlim(0, moments["questions"])
        axis.set_xlabel("queries")
    figure.axes[0].set_ylabel("localization error")
    legend(figure, [("Unrestricted circles", LOOSE), ("QueryGuard", GUARD)], x=0.115, y=0.98)
    figure.save("figure-1-h1-strategies", into)


def h2(moments, into):
    series = {s["rules"]: s["error"] for s in moments["series"] if s["strategy"] == "greedy"}
    figure = Figure(height=2.75, left=0.115, right=0.8, top=0.88, bottom=0.16)
    axis, x = figure.axes, range(moments["questions"] + 1)
    distance_axis(axis)
    line(axis, x, series["any circle"], LOOSE, band=False, linewidth=5)
    line(axis, x, series["grid centres"], GRID, band=False)
    line(axis, x, series["listed zones"], HALF)
    line(axis, x, series["queryguard"], GUARD)
    mark(axis, 50, "50 m")
    axis.set_xlim(0, moments["questions"])
    axis.set_xlabel("queries")
    axis.set_ylabel("localization error")
    name_line(axis, series["queryguard"]["median"][-1], "QueryGuard")
    name_line(axis, series["listed zones"]["median"][-1], "Registry only")
    name_line(axis, 0.2, "Unrestricted, and\ngrid-centred")
    legend(figure, [("Unrestricted circles", LOOSE), ("Grid-centred, radius ≥ 100 m", GRID), ("Registry only", HALF), ("QueryGuard", GUARD)], x=0.115, y=0.98)
    figure.save("figure-2-h2-rules", into)


def h3(nights, into):
    series = {s["rules"]: s["error"] for s in nights["series"]}
    figure = Figure(height=2.45, left=0.115, right=0.8, top=0.96, bottom=0.18)
    axis, x = figure.axes, range(nights["nights"] + 1)
    distance_axis(axis, low=1)
    line(axis, x, series["daily limit only"], HALF)
    line(axis, x, series["queryguard"], GUARD)
    mark(axis, 50, "50 m")
    axis.set_xlim(0, nights["nights"])
    axis.set_xticks(range(0, nights["nights"] + 1, 2))
    axis.set_xlabel("nights")
    axis.set_ylabel("localization error")
    name_line(axis, series["queryguard"]["median"][-1], "QueryGuard")
    name_line(axis, series["daily limit only"]["median"][-1], "Registry and\nbudget only")
    figure.save("figure-3-h3-nights", into)


def trade_off(error, useful, into):
    confirmed, still = figures.weighed(error, useful)
    figure = Figure(height=3, left=0.115, right=0.98, top=0.97, bottom=0.155)
    axis = figure.axes
    distance_axis(axis, low=0.07, high=3000)
    axis.grid(axis="x", visible=True)
    # Where each name goes, so that none lies on another: a side, and points up or down.
    names = {
        "queryguard 100": ("QueryGuard, overlap limit 100 m", "left", 0),
        "queryguard 75": ("75 m", "right", 0),
        "queryguard 50": ("50 m", "left", 0),
        "queryguard 25": ("25 m", "right", 0),
        "queryguard off": ("no overlap limit", "left", 0),
        "signed yes or no": ("Raw coordinates, or a\nplatform-signed boolean", "left", 7),
        "cell 250": ("250 m cells", "right", 0),
        "cell 500": ("500 m cells", "right", 0),
        "cell 1000": ("1 km cells", "right", 0),
        "cell 2000": ("2 km cells", "right", 0),
        "noise 100": ("100 m of noise", "right", 0),
        "noise 200": ("", "right", 0),  # named with the one above it
        "noise 400": ("400 m and 200 m of noise", "right", -5),
    }
    for way, (name, side, up) in names.items():
        axis.plot(confirmed[way], still[way], "o", color=GUARD if way.startswith("queryguard") else OTHER, markersize=8, markeredgecolor="white", markeredgewidth=1.2, zorder=3)
        beside, start = (9, "left") if side == "right" else (-9, "right")
        words = {"fontsize": 9, "linespacing": 1.1, "bbox": {"facecolor": "white", "edgecolor": "none", "pad": 1}}
        axis.annotate(name, (confirmed[way], still[way]), xytext=(beside, up), textcoords="offset points", ha=start, va="center", zorder=2, **words)
    axis.set_xlim(-0.03, 1.03)
    axis.xaxis.set_major_formatter(FuncFormatter(lambda v, _: percent(v)))
    axis.set_xlabel("true visits confirmed")
    axis.set_ylabel(f"error after {error['questions']} queries")
    figure.save("figure-4-trade-off", into)


FIGURES = [(h1, REAL), (h2, "one-moment"), (h3, "many-nights"), (trade_off, "trade-off", "usefulness")]


def main(args=None):
    parser = argparse.ArgumentParser(description="Draw the figures of the written report.")
    parser.add_argument("--from", dest="results", type=Path, default=figures.HERE / "results", help="where the results are")
    parser.add_argument("--into", type=Path, default=figures.HERE / "figures" / "report", help="where to put the figures")
    asked = parser.parse_args(args)
    found = figures.load(asked.results)
    missing = sorted({name for _, *names in FIGURES for name in names} - set(found))
    if missing:
        parser.error(f"no results for {', '.join(missing)} in {asked.results}: run sim/run.py first")
    with plt.rc_context({"font.family": ["Calibri", "Segoe UI", "DejaVu Sans"], "font.size": 9.5}):
        for draw, *names in FIGURES:
            draw(*(found[name] for name in names), asked.into)
    print(f"{len(FIGURES)} figures -> {asked.into}")


if __name__ == "__main__":
    main()
