"""The line to the phone program, sim/phone.ts, which runs the project's real code."""

import json
import subprocess
from pathlib import Path

PROGRAM = Path(__file__).resolve().parents[1] / "phone.ts"
QUIET = ["--disable-warning=ExperimentalWarning"]


class Phone:
    """One phone at a time, questioned over a pipe. Use it in a `with`."""

    def __init__(self):
        self.program = subprocess.Popen(
            ["node", *QUIET, str(PROGRAM)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf-8", bufsize=1
        )

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.program.stdin.close()
        self.program.wait(timeout=30)
        self.program.stdout.close()

    def _say(self, **command):
        self.program.stdin.write(json.dumps(command) + "\n")
        line = self.program.stdout.readline()
        if not line:
            raise RuntimeError("the phone program stopped")
        reply = json.loads(line)
        if "error" in reply:
            raise RuntimeError(reply["error"])
        return reply

    def zones(self, spots):
        """Register these zones, in this order. Returns how many there are."""
        return self._say(do="zones", zones=[[float(v) for v in spot] for spot in spots])["zones"]

    def carry(self, readings, places=True):
        """A new phone that recorded these (time, latitude, longitude, accuracy) readings. A fifth
        value says whether it lay still since the one before. Without `places`, the phone doesn't
        remember where it stays."""
        return self._say(do="phone", readings=[_reading(r) for r in readings], places=places)["batches"]

    def open(self):
        """No guard: any circle is answered."""
        self._say(do="guard", kind="open")

    def queryguard(self, budget, narrowest, organisations, refusals="explained", pooled=None):
        """The real QueryGuard. `None` switches off the daily limit, the overlap limit, or the
        limit on what all organisations are told together."""
        self._say(do="guard", kind="queryguard", budget=budget, narrowest=narrowest, pooled=pooled, refusals=refusals, verifiers=organisations)

    def peeking(self, narrowest, refusals="explained"):
        """A guard that looks at the true answer before it refuses. Not ours."""
        self._say(do="guard", kind="peeking", narrowest=narrowest, refusals=refusals)

    def ask(self, verifier, spot, start, end, now):
        """Was the phone in this circle at some moment from `start` to `end`? Asked at `now`."""
        return self._say(do="ask", verifier=verifier, zone=[float(v) for v in spot], **{"from": int(start)}, to=int(end), now=int(now))

    def judge(self, spot, start, end, asked, fresh=None):
        """What the assurance gate makes of the phone's evidence for this circle and time."""
        extra = {} if fresh is None else {"fresh": _reading(fresh)}
        return self._say(do="judge", zone=[float(v) for v in spot], **{"from": int(start)}, to=int(end), asked=int(asked), **extra)

    # The three below use only the public rules and what the attacker was told: (zone, was it
    # told yes, was it told no) for each zone, by its place in the list.

    def allowed(self, told, zones, narrowest):
        """Whether QueryGuard's overlap limit would let each of these zones be asked about."""
        return self._say(do="allowed", told=_heard(told), zones=[int(z) for z in zones], narrowest=narrowest)["allowed"]

    def withheld(self, told, zones, pooled):
        """Whether the phone would keep back its answer about each of these zones, if this is what
        all organisations were told together. An answer kept back reads as no proof."""
        return self._say(do="withheld", told=_heard(told), zones=[int(z) for z in zones], pooled=pooled)["withheld"]

    def areas(self, told, zones):
        """The smallest area in m² the answers would place the phone in after a yes, and after a no."""
        replies = self._say(do="areas", told=_heard(told), zones=[int(z) for z in zones])["areas"]
        return [tuple(float("inf") if area is None else area for area in pair) for pair in replies]


def _reading(values):
    t, lat, lon, accuracy, *still = values
    return [int(t), float(lat), float(lon), float(accuracy), *(bool(s) for s in still)]


def _heard(told):
    return [[int(zone), bool(yes), bool(no)] for zone, yes, no in told]
