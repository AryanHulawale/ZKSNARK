"""Draw what the attack lab found, for slides and for docs/attack-lab.md. Each says in its title what
was found. The written report has its own, without titles: report_figures.py.

    python sim/figures.py        reads sim/results, writes sim/figures

The web page draws the same results from the same files (apps/web/src/lab).
"""

import argparse
import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.colors import to_rgb
from matplotlib.lines import Line2D
from matplotlib.patches import Patch
from matplotlib.ticker import FuncFormatter

HERE = Path(__file__).resolve().parent
INK, QUIET, RULE = "#1c2733", "#5c6874", "#e1e5e0"
GUARD, LOOSE, HALF, GRID, LESS, OTHER = "#2f5bc4", "#ec6a2b", "#00a383", "#b0388f", "#84a7ea", "#8b969f"
MARGIN = 0.04  # inches: how near the edge of the page anything may come
LIMIT = 199  # m: how wide an area QueryGuard always leaves, by default

# A colour stands for the rules in force, the same in every chart and on the web page.
RULES = {
    "any circle": ("Any circle", LOOSE),
    "grid centres": ("Any radius from 100 m, centred on the grid", GRID),
    "listed zones": ("Registered zones only", HALF),
    "daily limit only": ("Registered zones and a daily limit", HALF),
    "a new fix each time": ("Overlap limit, a new fix each time", LESS),
    "separate limits": ("An overlap limit for each", LESS),
    "shared limit, 50 m": ("QueryGuard: for each, and for all together", GUARD),
    "queryguard": ("QueryGuard", GUARD),
}
OUTCOMES = {  # an ordered scale: from what was asked for to nothing at all
    "as asked": ("Answered as asked", GUARD),
    "wider": ("Answered for a wider zone", LESS),
    "daily limit": ("Refused: daily limit", "#8b969f"),
    "overlap limit": ("Refused: too close", "#5c6874"),
    "no proof": ("No proof", "#d5dbd6"),
    "accepted": ("Accepted", GUARD),
    "after a fresh fix": ("Accepted after a fresh fix", LESS),
    "denied": ("Denied", "#8b969f"),
}

plt.rcParams.update(
    {
        "font.family": ["Segoe UI", "DejaVu Sans"],
        "font.size": 9,
        "text.color": INK,
        "axes.edgecolor": "#aab4ad",
        "axes.linewidth": 0.8,
        "axes.labelcolor": QUIET,
        "axes.spines.top": False,
        "axes.spines.right": False,
        "axes.grid": True,
        "axes.axisbelow": True,
        "grid.color": RULE,
        "grid.linewidth": 0.8,
        "xtick.color": QUIET,
        "ytick.color": QUIET,
        "xtick.major.size": 0,
        "ytick.major.size": 0,
        "ytick.minor.size": 0,
        "lines.solid_capstyle": "round",
        "lines.solid_joinstyle": "round",
        "legend.frameon": False,
    }
)


def metres(value, _=None):
    return f"{value / 1000:g} km" if value >= 1000 else f"{value:g} m"


def nearest(value):
    """The nearest whole number, halves up, as the web page rounds: Python would take 94.5 to 94."""
    return int(np.floor(value + 0.5))


def about(value):
    """A length as a person would say it."""
    if value < 0.1:
        return "under 0.1 m"
    if value < 10:
        return f"{round(value, 1):g} m"
    return f"{nearest(value)} m" if nearest(value) < 1000 else f"{round(value / 1000, 1):g} km"


def percent(share):
    return f"{nearest(100 * share)}%"


class Figure:
    """A page with a title that says what was found, and a note that says how."""

    WIDTH, DPI = 7.2, 200  # inches, dots an inch

    def __init__(self, title, note, height=3.7, columns=1, left=0.09, right=0.98, top=0.76, bottom=0.2, **options):
        self.page, self.axes = plt.subplots(1, columns, figsize=(self.WIDTH, height), **options)
        self.page.subplots_adjust(left=left, right=right, top=top, bottom=bottom, wspace=0.08)
        self.page.text(0.015, 0.965, title, fontsize=11.5, fontweight="bold", va="top", linespacing=1.25)
        self.page.text(0.015, 0.015, note, fontsize=7.5, color=QUIET, va="bottom", linespacing=1.35)

    def save(self, name, into):
        used, (width, height) = self.page.get_tightbbox(), self.page.get_size_inches()
        if min(used.x0, used.y0, width - used.x1, height - used.y1) < MARGIN:
            raise ValueError(f"{name}: something runs off the page, which is {width} by {height} inches: {used}")
        into.mkdir(parents=True, exist_ok=True)
        self.page.savefig(into / f"{name}.png", dpi=self.DPI)
        plt.close(self.page)


def distance_axis(axis, low=0.1, high=12_000):
    axis.set_yscale("log")
    axis.set_ylim(low, high)
    axis.set_yticks([v for v in (0.1, 1, 10, 100, 1000, 10_000) if low <= v <= high])
    axis.yaxis.set_major_formatter(FuncFormatter(metres))
    axis.minorticks_off()
    axis.grid(axis="x", visible=False)


def line(axis, x, error, colour, band=True, linewidth=2, **options):
    if band:
        axis.fill_between(x, [max(v, 1e-3) for v in error["low"]], error["high"], color=colour, alpha=0.12, linewidth=0)
    axis.plot(x, [max(v, 1e-3) for v in error["median"]], color=colour, linewidth=linewidth, **options)


def mark(axis, value, text):
    """A reference line across the plot, named at its start, where the curves are still far above."""
    axis.axhline(value, color=QUIET, linewidth=1.1, dashes=(5, 3.5), zorder=1.5)
    axis.annotate(text, (0, value), xycoords=("axes fraction", "data"), xytext=(4, -3), textcoords="offset points", va="top", color=QUIET, fontsize=8)


def legend(figure, keys, y=0.85, x=0.0155, lines=True):
    handles = [Line2D([], [], color=c, linewidth=2.4) if lines else Patch(color=c) for _, c in keys]
    figure.page.legend(handles, [name for name, _ in keys], loc="upper left", bbox_to_anchor=(x, y), ncols=len(keys), handlelength=1.5, handletextpad=0.6, columnspacing=1.6, borderpad=0, borderaxespad=0, fontsize=8.5)


def who(found):
    return f"{found['phones']} {'moments from GeoLife traces' if found['people'] == 'geolife' else 'simulated phones'}"


def stacked(widths, slot=6):
    """A place for each phone's dot: the column its width falls in, and how far up its row."""
    level, places = {}, []
    for w in widths:
        at = round(w / slot) * slot
        level[at] = level.get(at, -1) + 1
        places.append((at, level[at]))
    rise = min(0.07, 0.68 / max(1, *level.values()))
    return [(at, rise * up) for at, up in places]


def strips(axis, rows, limit, high):
    """A row for each kind of guard, with a dot for every phone: how wide an area it was left in."""
    for y, (_, widths, colour) in enumerate(rows):
        places = stacked(widths)
        axis.plot([w for w, _ in places], [y + 0.32 - up for _, up in places], "o", color=colour, markersize=3.4, alpha=0.75, markeredgewidth=0)
    axis.axvline(limit, color=QUIET, linewidth=1.1, dashes=(5, 3.5), zorder=1.5)
    axis.annotate(f"the limit, {limit:.0f} m", (limit, -0.55), xytext=(4, 0), textcoords="offset points", color=QUIET, fontsize=8, va="center")
    axis.set_yticks(range(len(rows)), [name for name, *_ in rows])
    axis.tick_params(axis="y", colors=INK, labelsize=8.5)
    axis.set_ylim(len(rows) - 0.4, -0.75)
    axis.set_xlim(0, high)
    axis.xaxis.set_major_formatter(FuncFormatter(metres))
    axis.set_xlabel("width of the area left")
    axis.grid(axis="y", visible=False)


def contrast(one, other):
    """How well one colour stands out on another, as the web's accessibility rules count it: 1 to 21."""
    rgb = np.array([to_rgb(one), to_rgb(other)])
    light = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4) @ [0.2126, 0.7152, 0.0722] + 0.05
    return light.max() / light.min()


def readable_on(colour):
    return max(INK, "white", key=lambda words: contrast(words, colour))


def bars(axis, rows, names):
    """Rows of parts that add up to a whole, each a thin bar."""
    for y, (_, share) in enumerate(rows):
        start = 0
        for outcome in names:
            if share[outcome] > 0:
                colour = OUTCOMES[outcome][1]
                axis.barh(y, share[outcome], left=start, height=0.5, color=colour, edgecolor="white", linewidth=1.2)
                if share[outcome] >= 0.07:
                    axis.text(start + share[outcome] / 2, y + 0.02, percent(share[outcome]), ha="center", va="center", fontsize=8, color=readable_on(colour))
            start += share[outcome]
    axis.set_yticks(range(len(rows)), [name for name, _ in rows])
    axis.set_ylim(len(rows) - 0.5, -0.6)
    axis.set_xlim(0, 1)
    axis.set_xticks([])
    axis.grid(visible=False)
    axis.tick_params(axis="y", colors=INK, labelsize=8.5, pad=6)
    for side in ("left", "bottom"):
        axis.spines[side].set_visible(False)


# ---------------- the figures ----------------


def h1(found, into):
    series = {(s["strategy"], s["rules"]): s for s in found["series"]}
    names = {"halving": "Halving what is left", "trilateration": "Trilateration", "greedy": "Most telling question first"}
    ends = [series[s, "queryguard"]["error"]["median"][-1] for s in names]
    needed = [next(i for i, share in enumerate(series[s, "any circle"]["error"]["within50"]) if share >= 0.9) for s in names]
    questions, stuck = f"{min(needed)} to {max(needed)} questions", f"typically {about(min(ends))} to {about(max(ends))} away"
    if found["people"] == "geolife":
        file, title = "h1-real-traces", f"Real GPS traces: with any circle allowed, {questions} place nine phones in ten\nwithin 50 m. Under QueryGuard every attacker gets stuck, {stuck}."
    else:
        file, title = "h1-strategies", f"With any circle allowed, {questions} place nine phones in ten within 50 m.\nUnder QueryGuard every attacker gets stuck, {stuck}."
    figure = Figure(
        title,
        f"Distance from the attacker's best guess to the phone, by number of questions about one moment. Lines: median of {who(found)};\n"
        "shading: the middle 80%. QueryGuard has its daily limit switched off here, to show where each attack ends however long it goes on.",
        height=3.9, columns=3, sharey=True, top=0.69, bottom=0.235,
    )
    legend(figure, [RULES["any circle"], RULES["queryguard"]], y=0.825)
    x = range(found["questions"] + 1)
    for axis, (strategy, name) in zip(figure.axes, names.items()):
        distance_axis(axis)
        for rules in ("any circle", "queryguard"):
            line(axis, x, series[strategy, rules]["error"], RULES[rules][1])
        mark(axis, 50, "50 m")
        axis.set_title(name, fontsize=9.5, loc="left", color=INK, pad=5)
        axis.set_xlim(0, found["questions"])
        axis.set_xlabel("questions asked")
    figure.save(file, into)


def h2(found, into):
    series = {s["rules"]: s for s in found["series"] if s["strategy"] == "greedy"}
    listed, guard = series["listed zones"], series["queryguard"]
    figure = Figure(
        "Circles centred on a grid are no help. A fixed list of zones stops the attacker\n"
        f"about {about(listed['error']['median'][-1])} away, and QueryGuard's overlap limit about {about(guard['error']['median'][-1])} away.",
        f"Distance from the best guess to the phone, for the attacker that asks the most telling question first. Lines: median of {who(found)};\n"
        "shading: the middle 80%, for two of the four. No daily limits. The list has a 100 m zone at every grid crossing and larger ones further apart: a hard case.",
        height=4.1, top=0.72, bottom=0.22, right=0.79,
    )
    axis, x = figure.axes, range(found["questions"] + 1)
    distance_axis(axis)
    for rules in ("any circle", "grid centres", "listed zones", "queryguard"):
        line(axis, x, series[rules]["error"], RULES[rules][1], band=rules in ("listed zones", "queryguard"), **({"linewidth": 5} if rules == "any circle" else {}))
    mark(axis, 50, "50 m")
    axis.set_xlim(0, found["questions"])
    axis.set_xlabel("questions asked")
    for rules, name in [("queryguard", "QueryGuard"), ("listed zones", "Registered\nzones only"), ("any circle", "Any circle, and circles\ncentred on the grid")]:
        axis.annotate(name, (1, max(series[rules]["error"]["median"][-1], 0.1)), xycoords=("axes fraction", "data"), xytext=(8, 0), textcoords="offset points", va="center", fontsize=8.5, linespacing=1.15)
    legend(figure, [RULES[r] for r in ("any circle", "grid centres", "listed zones", "queryguard")], y=0.845)
    figure.save("h2-rules", into)


def h3_nights(found, into):
    series = {s["rules"]: s for s in found["series"]}
    limit, guard = series["daily limit only"], series["queryguard"]
    ends = [s["error"]["median"][-1] for s in (limit, guard)]
    figure = Figure(
        f"A daily limit only slows an attacker down: after {found['nights']} nights it is typically within {about(ends[0])}\n"
        f"of a home. With QueryGuard it is typically still {about(ends[1])} off.",
        f"Distance from the best guess to the home, for one organisation that asks {found['budget']} questions a night. Lines: median of {found['phones']} simulated homes;\n"
        "shading: the middle 80%. GPS is good to about 10 m.",
        height=3.7, top=0.73, bottom=0.225, right=0.8,
    )
    axis, x = figure.axes, range(found["nights"] + 1)
    distance_axis(axis, low=1)
    for rules, name in [("daily limit only", "Daily limit only"), ("queryguard", "QueryGuard")]:
        line(axis, x, series[rules]["error"], RULES[rules][1])
        axis.annotate(name, (1, series[rules]["error"]["median"][-1]), xycoords=("axes fraction", "data"), xytext=(8, 0), textcoords="offset points", va="center", fontsize=8.5)
    mark(axis, 50, "50 m")
    axis.set_xlim(0, found["nights"])
    axis.set_xticks(range(0, found["nights"] + 1, 2))
    axis.set_xlabel("nights")
    legend(figure, [RULES["daily limit only"], RULES["queryguard"]], y=0.845)
    figure.save("h3-many-nights", into)


def h3_gps_error(found, into):
    series = {s["rules"]: s for s in found["series"]}
    fresh, guard = series["a new fix each time"], series["queryguard"]
    caught = [w for w in fresh["widths"] if w < found["limit"] / 2]
    past = round(guard["below"] * found["phones"])
    figure = Figure(
        f"Remembering a place keeps GPS error from giving homes away: after {found['nights']} nights, {past or 'none'}\n"
        f"of {found['phones']} {'was' if past < 2 else 'were'} placed too closely. With a new fix each time, {len(caught)} were down to {about(caught[0])} to {about(caught[-1])}.",
        "Each dot is a simulated home: how wide an area the attacker was 90% sure of. The limit is measured the same way. Near a zone's edge,\n"
        "a phone that answers from a new fix says yes one night and no the next, which tells how near the edge is. QueryGuard keeps to one spot.",
        height=3.5, left=0.24, right=0.96, top=0.77, bottom=0.25,
    )
    rows = [("Daily limit only", "daily limit only"), ("Overlap limit,\na new fix each time", "a new fix each time"), ("QueryGuard", "queryguard")]
    strips(figure.axes, [(name, series[rules]["widths"], RULES[rules][1]) for name, rules in rows], found["limit"], 300)
    figure.save("h3-gps-error", into)


def h3_pooling(found, into):
    series = {s["rules"]: s["width"] for s in found["series"]}
    apart, guard, single = series["separate limits"], series["shared limit, 50 m"], series["one set of limits"]
    counts = found["organisations"]
    figure = Figure(
        f"With only a limit for each, {counts[-1]} organisations that pool their answers leave an area {about(apart['median'][-1])} wide.\n"
        f"QueryGuard's limit for everybody together leaves {about(guard['median'][-1])}, however many there are.",
        f"How wide an area is left when each organisation asks up to {found['budget']} questions about one moment in a day. Lines: median of {who(found)};\n"
        "shading: the middle 80%. The dashed line is one organisation under many names, held to one set of limits, as a rate-limiting nullifier could do.",
        height=3.8, top=0.73, bottom=0.225, right=0.79,
    )
    axis = figure.axes
    distance_axis(axis, low=10, high=1500)
    for rules, name, shift in [("daily limit only", "Daily limit only", -9), ("separate limits", "A limit for each", 7), ("shared limit, 50 m", "QueryGuard", 0)]:
        line(axis, counts, series[rules], RULES[rules][1], band=rules != "separate limits", marker="o", markersize=6, markeredgecolor="white", markeredgewidth=1.2)
        axis.annotate(name, (1, series[rules]["median"][-1]), xycoords=("axes fraction", "data"), xytext=(8, shift), textcoords="offset points", va="center", fontsize=8.5)
    axis.axhline(single["median"][-1], color=QUIET, linewidth=1.1, dashes=(5, 3.5), zorder=1.5)
    axis.annotate("One set of limits\nfor all the names", (1, single["median"][-1]), xycoords=("axes fraction", "data"), xytext=(8, 0), textcoords="offset points", va="center", fontsize=8.5, linespacing=1.15)
    axis.set_xlim(0.7, counts[-1] + 0.3)
    axis.set_xticks(counts)
    axis.set_xlabel("organisations pooling")
    legend(figure, [RULES[r] for r in ("daily limit only", "separate limits", "shared limit, 50 m")], y=0.845)
    figure.save("h3-pooling", into)


def h4(found, useful, into):
    series = {(s["guard"], s["refusals"]): s for s in found["series"]}
    explained, uniform = series["looks first", "explained"], series["looks first", "uniform"]
    figure = Figure(
        f"When a guard looks at the answer before refusing, {percent(explained['below'])} of phones end up placed too\n"
        f"closely ({percent(uniform['below'])} if its refusals are hidden). With QueryGuard, which doesn't look, none do.",
        f"Each dot is one of {who(found)}: how wide an area was left when the attacker had nothing useful left to ask.\n"
        "The dashed line is the limit both guards are meant to keep. Right: visits that did happen, and that a verifier would read as absences.",
        height=3.9, columns=2, left=0.2, top=0.73, bottom=0.235, gridspec_kw={"width_ratios": [3, 1.25], "wspace": 0.42},
    )
    axis, side = figure.axes
    guards = [("looks first", "Looks first", LOOSE), ("queryguard", "QueryGuard", GUARD)]
    shown = [(f"{name},\nrefusals {words}", series[guard, style]["widths"], colour) for guard, name, colour in guards for style, words in [("explained", "explained"), ("uniform", "hidden")]]
    strips(axis, shown, LIMIT, 400)
    cases = [("Attendance", "attendance"), ("Home visits", "home visits"), ("Deliveries", "deliveries")]
    usual = {c["case"]: c["share"] for c in useful["cases"] if c["limit"] == 100}
    lost = [usual[case]["daily limit"] + usual[case]["overlap limit"] for _, case in cases]
    side.barh(range(3), lost, height=0.42, color=GUARD)
    for y, share in enumerate(lost):
        side.annotate(percent(share), (share, y), xytext=(4, 0), textcoords="offset points", va="center", fontsize=8.5)
    side.set_yticks(range(3), [name for name, _ in cases])
    side.tick_params(axis="y", colors=INK, labelsize=8.5)
    side.set_ylim(2.6, -0.6)
    side.set_xlim(0, max(lost) * 1.35)
    side.set_xticks([])
    side.grid(visible=False)
    side.spines["bottom"].set_visible(False)
    side.set_title("The price of hiding\nrefusals: true visits\nread as absences", fontsize=8.5, loc="left", color=INK, linespacing=1.2)
    figure.save("h4-refusals", into)


def weighed(found, useful):
    """For each way to share a place: the share of true visits it confirms, as the average of the three
    kinds of work, and how far off the attacker typically still is."""
    cases = ("attendance", "home visits", "deliveries")
    asked = {}
    for c in useful["cases"]:
        if c["case"] in cases:
            asked.setdefault(f"queryguard {c['limit'] or 'off'}", []).append(c["share"]["as asked"])
    confirmed = {way: sum(shares) / len(shares) for way, shares in asked.items()}
    confirmed |= {way: sum(share[case] for case in cases) / len(cases) for way, share in useful["confirmed"].items()}
    return confirmed, {way: e["median"] for way, e in found["error"].items()}


def trade_off(found, useful, into):
    confirmed, error = weighed(found, useful)
    guard = error["queryguard 100"], confirmed["queryguard 100"]
    figure = Figure(
        f"QueryGuard confirms {percent(guard[1])} of true visits and keeps the attacker {about(guard[0])} away.\n"
        "Simpler ways either give the place away or can't confirm a visit.",
        "Across: true visits confirmed for the very zone asked about (average of attendance, home visits and deliveries). Up: how far off the best\n"
        f"attacker typically still is after {found['questions']} questions about one moment, for {who(found)}. Exact coordinates are off by 0, a signed\n"
        f"yes or no by {about(error['signed yes or no'])}. Beside each blue dot: its overlap limit, by default 100 m.",
        height=4.5, top=0.81, bottom=0.225,
    )
    axis = figure.axes
    distance_axis(axis, low=0.07, high=3000)
    axis.grid(axis="x", visible=True)
    # Where each name goes, so that none lies on another: a side, and points up or down.
    names = {
        "queryguard 100": ("QueryGuard: 100 m", "left", 0),
        "queryguard 75": ("75 m", "right", 0),
        "queryguard 50": ("50 m", "left", 0),
        "queryguard 25": ("25 m", "right", 0),
        "queryguard off": ("no overlap limit", "left", 0),
        "signed yes or no": ("Exact coordinates, or a signed\nyes or no to any circle", "left", 7),
        "cell 250": ("250 m cells", "right", 0),
        "cell 500": ("500 m cells", "right", 0),
        "cell 1000": ("1 km cells", "right", 0),
        "cell 2000": ("2 km cells", "right", 0),
        "noise 100": ("100 m of noise", "right", 0),
        "noise 200": ("", "right", 0),  # named with the one above it
        "noise 400": ("400 m and 200 m of noise", "right", -5),
    }
    for way, (name, side, up) in names.items():
        x, y = confirmed[way], error[way]
        axis.plot(x, y, "o", color=GUARD if way.startswith("queryguard") else OTHER, markersize=8, markeredgecolor="white", markeredgewidth=1.2, zorder=3)
        axis.annotate(name, (x, y), xytext=(9 if side == "right" else -9, up), textcoords="offset points", ha="left" if side == "right" else "right", va="center", fontsize=8.5, linespacing=1.1)
    axis.set_xlim(-0.03, 1.03)
    axis.xaxis.set_major_formatter(FuncFormatter(lambda v, _: percent(v)))
    axis.set_xlabel("true visits confirmed")
    figure.save("trade-off", into)


def usefulness(useful, into):
    names = ["as asked", "wider", "daily limit", "overlap limit", "no proof"]
    labels = {
        "attendance": "Attendance: one site,\n4 questions a day",
        "home visits": "Home visits: 5 a day,\n15 regular patients",
        "deliveries": "Deliveries: 14 new\naddresses a day",
        "own circle": "A circle of its own,\n50 m round a door",
    }
    usual = {c["case"]: c for c in useful["cases"] if c["limit"] == 100}
    figure = Figure(
        f"Everyday questions still get answers: {percent(usual['attendance']['share']['as asked'])} for attendance and {percent(usual['home visits']['share']['as asked'])} for home visits.\n"
        "Couriers run into the daily limit.",
        f"How QueryGuard answered questions about visits that did happen, over {useful['working_days']} working days, with its default limits. {useful['phones']} simulated people in each case.",
        height=3.3, left=0.2, top=0.7, bottom=0.12,
    )
    bars(figure.axes, [(labels[case], usual[case]["share"]) for case in labels], names)
    legend(figure, [OUTCOMES[n] for n in names if any(usual[c]["share"][n] >= 0.005 for c in labels)], y=0.8, lines=False)
    figure.save("usefulness", into)


def spoofing(found, into):
    names = ["accepted", "after a fresh fix", "denied", "no proof"]
    rows = found["scenarios"]
    figure = Figure(
        "Clumsy fakes are caught every time, and so is any move on a phone that lies still.\n"
        "Patient fakes on a phone that somebody carries are not.",
        f"What the assurance gate made of a claim to have been at a site for ten minutes, for {found['phones']} simulated phones in each case. Honest phones were there;\n"
        "the others were at least 3 km away.",
        height=6.2, left=0.4, top=0.84, bottom=0.08,
    )
    axis = figure.axes
    order = [r for r in rows if r["honest"]] + [r for r in rows if not r["honest"]]
    honest = sum(r["honest"] for r in rows)
    bars(axis, [(r["scenario"][0].upper() + r["scenario"][1:], r["share"]) for r in order], names)
    for y, text in [(0, "Honest"), (honest, "Fake")]:
        axis.annotate(text, (-0.64, y), xycoords=("axes fraction", "data"), va="center", fontsize=9, fontweight="bold", annotation_clip=False)
    axis.axhline(honest - 0.5, xmin=-0.65, color=RULE, linewidth=0.8, clip_on=False)
    legend(figure, [OUTCOMES[n] for n in names if any(r["share"][n] > 0 for r in rows)], y=0.9, lines=False)
    figure.save("spoofing", into)


def load(results):
    """What the experiments found, by the name of the file."""
    return {file.stem: json.loads(file.read_text(encoding="utf-8")) for file in results.glob("*.json")}


REAL = "one-moment-geolife"  # only there if somebody ran it on real traces
FIGURES = [
    (h1, "one-moment"),
    (h1, REAL),
    (h2, "one-moment"),
    (h3_nights, "many-nights"),
    (h3_gps_error, "many-nights"),
    (h3_pooling, "pooling"),
    (h4, "refusals", "usefulness"),
    (trade_off, "trade-off", "usefulness"),
    (usefulness, "usefulness"),
    (spoofing, "spoofing"),
]


def main(args=None):
    parser = argparse.ArgumentParser(description="Draw what the attack lab found.")
    parser.add_argument("--from", dest="results", type=Path, default=HERE / "results", help="where the results are")
    parser.add_argument("--into", type=Path, default=HERE / "figures", help="where to put the figures")
    asked = parser.parse_args(args)
    found = load(asked.results)
    drawn = [(draw, names) for draw, *names in FIGURES if names != [REAL] or REAL in found]
    for draw, names in drawn:
        draw(*(found[name] for name in names), asked.into)
    print(f"{len(drawn)} figures -> {asked.into}")


if __name__ == "__main__":
    main()
