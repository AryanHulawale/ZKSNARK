"""Run the attack lab.

    python sim/run.py                      every experiment (about 20 minutes)
    python sim/run.py one-moment pooling   only these
    python sim/run.py one-moment --geolife data/raw/geolife    on real traces

What they find is written to sim/results. Then draw it with: python sim/figures.py
"""

import argparse
import json
import time
from pathlib import Path

import numpy as np

from lab.experiments import EXPERIMENTS, MUMBAI, run
from lab.geo import Region
from lab.traces import geolife_moments

HERE = Path(__file__).resolve().parent
PHONES = {
    "one-moment": 100,
    "many-nights": 60,
    "pooling": 100,
    "refusals": 100,
    "trade-off": 100,
    "usefulness": 30,
    "spoofing": 100,
    "watch": 1,
}
ON_REAL_TRACES = ["one-moment", "pooling", "refusals", "trade-off"]  # the ones about a single moment
BEIJING = Region(39.98, 116.33, 10_000)  # where most of GeoLife was recorded


def main(args=None):
    parser = argparse.ArgumentParser(description="Run the attack lab.")
    parser.add_argument("experiments", nargs="*", help=", ".join(PHONES))
    parser.add_argument("--phones", type=int, help="how many phones, instead of the usual number")
    parser.add_argument("--workers", type=int, default=2, help="how many attacks to run at once (2)")
    parser.add_argument("--geolife", type=Path, help="the unpacked GeoLife folder, to use its traces")
    parser.add_argument("--into", type=Path, default=HERE / "results", help="where to write the results")
    asked = parser.parse_args(args)

    names = asked.experiments or [name for name in PHONES if not asked.geolife or name in ON_REAL_TRACES]
    for name in names:
        if name not in EXPERIMENTS:
            parser.error(f"there is no experiment called {name}. There are: {', '.join(PHONES)}")
        if asked.geolife and name not in ON_REAL_TRACES:
            parser.error(f"{name} only works with simulated people")

    for name in names:
        phones, started = asked.phones or PHONES[name], time.monotonic()
        if asked.geolife:
            people, persons = geolife_moments(asked.geolife, BEIJING, np.random.default_rng(0), phones)
            if len(people) < phones:
                parser.error(f"no GeoLife traces inside the region in {asked.geolife}" if not people else f"only {len(people)} moments found")
            found = run(name, phones, asked.workers, BEIJING, people) | {"persons": persons}
        else:
            found = run(name, phones, asked.workers, MUMBAI)
        file = asked.into / f"{name}{'-geolife' if asked.geolife else ''}.json"
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(json.dumps(found, indent=1) + "\n", encoding="utf-8")
        print(f"{name}: {phones} phones in {time.monotonic() - started:.0f} s -> {file.relative_to(HERE.parent) if file.is_relative_to(HERE.parent) else file}", flush=True)


if __name__ == "__main__":
    main()
