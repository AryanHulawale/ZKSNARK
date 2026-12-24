"""What an attacker knows: every place the phone could be, given the answers so far.

The map is kept as small, equal cells. An answer removes the cells that disagree with it, or
makes them less likely, when GPS error means they could still be right. When few are left,
each is cut in four. So what is left is always drawn finely, however small it gets, and no
place is ever lost by chance. The attacker's best guess is the middle of what is left.
"""

import numpy as np
from scipy.special import log_ndtr, ndtr

from lab.geo import Circles

UNLIKELY = 16  # a cell e^16 (9 million) times less likely than the best one is dropped
TOO_MANY = 400_000  # cells: only answers that contradict each other ever need so many
AT_ONCE = 8192  # cells compared with the answers at a time, to keep memory use low


class Belief:
    """`blur` is how far a GPS fix is off, in metres in each direction, if every answer comes
    from a new fix. At 0, all the answers are about one and the same fix. `size` is how many
    cells to draw what is left with, at least."""

    def __init__(self, region, rng, blur=0.0, size=1500):
        self.region, self.rng, self.blur, self.size = region, rng, float(blur), size
        self.circles = Circles([])  # every circle heard about, once
        self.heard = np.zeros((0, 2))  # how often the answer about it was yes, and no
        across = int(np.ceil(np.sqrt(size)))
        self.cell = (region.high - region.low) / across  # the sides of a cell, in degrees
        places = np.stack(np.meshgrid(np.arange(across), np.arange(across), indexing="ij"), axis=-1)
        self.cells = region.low + (places.reshape(-1, 2) + 0.5) * self.cell  # their middles
        self.score = self.best = np.zeros(len(self.cells))
        self._weigh()

    # ---------------- learning ----------------

    def learn(self, spot, inside):
        """The phone was inside this circle, or it wasn't."""
        circle, answer = Circles([spot]), np.array([[inside, not inside]], dtype=float)
        known = np.flatnonzero((self.circles.spots == circle.spots).all(axis=1))
        if len(known):
            self.heard[known[0]] += answer[0]
        else:
            self.circles = Circles(np.vstack([self.circles.spots, circle.spots]))
            self.heard = np.vstack([self.heard, answer])
        self._take_in(circle, answer)
        while self.count < self.size:
            self._cut()

    def _take_in(self, circles, heard):
        """Weigh the cells by these answers too, and drop the ones that can't be right."""
        corner = np.hypot(*(self.cell * self.region.scale)) / 2  # metres from a cell's middle
        self.score = self.score + self._agree(circles, heard, self.cells)
        self.best = self.best + self._agree(circles, heard, self.cells, corner)
        possible = self.best > self.score.max() - UNLIKELY
        if not possible.any() or possible.sum() > TOO_MANY:
            raise LookupError("no place in the region fits all the answers")
        self.cells, self.score, self.best = self.cells[possible], self.score[possible], self.best[possible]
        self._weigh()

    def _cut(self):
        """Cut every cell in four, and weigh the new ones by all the answers."""
        quarter = self.cell / 4
        corners = np.array([[-1, -1], [-1, 1], [1, -1], [1, 1]]) * quarter
        self.cells = (self.cells[:, None] + corners).reshape(-1, 2)
        self.cell = self.cell / 2
        self.score = self.best = np.zeros(len(self.cells))
        self._take_in(self.circles, self.heard)

    def _agree(self, circles, heard, points, slack=0.0):
        """How well each point explains these answers: a log-likelihood, -inf if it can't.
        With `slack`, how well any point within that many metres of it could."""
        score = np.zeros(len(points))
        yes, no = heard[:, 0, None], heard[:, 1, None]
        for start in range(0, len(points), AT_ONCE):
            part = slice(start, start + AT_ONCE)
            room = circles.spots[:, 2, None] - circles.distance(points[part])
            if self.blur:
                fit = yes * log_ndtr((room + slack) / self.blur) + no * log_ndtr((slack - room) / self.blur)
                score[part] = fit.sum(axis=0)
            else:
                wrong = ((yes > 0) & (room < -slack)) | ((no > 0) & (room >= slack))
                score[part] = np.where(wrong.any(axis=0), -np.inf, 0)
        return score

    def _weigh(self):
        """The cells whose middle fits the answers, and how likely each is."""
        fits = self.score > -np.inf
        self.points, score = self.cells[fits], self.score[fits]
        weights = np.exp(score - score.max()) if len(score) else score
        self.weights = weights / weights.sum()
        self.count = 1 / (self.weights**2).sum() if len(score) else 0  # how many equal cells it amounts to

    # ---------------- what it says ----------------

    def chances(self, circles, points):
        """How likely a yes is about each circle (rows) if the phone is at each point (columns)."""
        room = circles.spots[:, 2, None] - circles.distance(points)
        return ndtr(room / self.blur) if self.blur else (room >= 0).astype(float)

    def chance(self, circles, sample=None):
        """How likely a yes is about each circle, as far as the attacker knows. From a
        `sample` of the places it is quicker, and less exact."""
        if sample is None:
            return self.chances(circles, self.points) @ self.weights
        return self.chances(circles, self.sample(sample)).mean(axis=1)

    def fits(self, points):
        """Whether each point agrees with every answer."""
        return self._agree(self.circles, self.heard, points) > -np.inf

    def sample(self, count):
        """Places the phone could be, drawn by how likely they are. Each fits every answer."""
        ticks = (self.rng.random() + np.arange(count)) / count
        drawn = np.minimum(np.searchsorted(np.cumsum(self.weights), ticks), len(self.points) - 1)
        return self.points[drawn]

    def guess(self):
        """Where the attacker would say the phone is."""
        return self.weights @ self.points

    def spread(self):
        """How far the phone typically is from the guess, in metres, as far as the attacker knows."""
        off = (self.points - self.guess()) * self.region.scale
        return float(np.sqrt(self.weights @ (off**2).sum(axis=1)))

    def area(self, share=1.0):
        """The smallest area, in m², that holds this share of where the phone could be."""
        return float(self._likeliest(share) * np.prod(self.cell * self.region.scale))

    def within(self, point, share):
        """Whether a point lies in that area."""
        least = np.sort(self.score[self.score > -np.inf])[::-1][self._likeliest(share) - 1]
        return bool(self._agree(self.circles, self.heard, np.asarray(point)[None])[0] >= least)

    def _likeliest(self, share):
        """How many of the likeliest cells hold this share."""
        count = np.searchsorted(np.cumsum(np.sort(self.weights)[::-1]), share * (1 - 1e-12)) + 1
        return min(int(count), len(self.points))
