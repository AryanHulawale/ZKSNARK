"""Points, circles and distances, measured the way the circuit does.

A point is (latitude, longitude) in degrees. A circle is (latitude, longitude, radius in
metres). Distances from a circle's centre use the circuit's flat map around that centre
(packages/core/src/geo.ts), so an attacker's arithmetic agrees with the phone's answers.
"""

import numpy as np


def metres_per_degree(lat):
    """The length of a degree of latitude and of longitude at `lat`, in whole metres."""
    phi = np.radians(np.asarray(lat, dtype=float))
    north = 111132.92 - 559.82 * np.cos(2 * phi) + 1.175 * np.cos(4 * phi) - 0.0023 * np.cos(6 * phi)
    east = 111412.84 * np.cos(phi) - 93.5 * np.cos(3 * phi) + 0.118 * np.cos(5 * phi)
    return np.round(north), np.round(east)


class Circles:
    """A list of circles, one a row: latitude, longitude, radius."""

    def __init__(self, spots):
        self.spots = np.asarray(spots, dtype=float).reshape(-1, 3)
        self.north, self.east = metres_per_degree(self.spots[:, 0])

    def __len__(self):
        return len(self.spots)

    def distance(self, points):
        """Metres from each circle's centre (rows) to each point (columns)."""
        dy = (points[None, :, 0] - self.spots[:, 0, None]) * self.north[:, None]
        dx = (points[None, :, 1] - self.spots[:, 1, None]) * self.east[:, None]
        return np.sqrt(dx * dx + dy * dy)

    def inside(self, points):
        return self.distance(points) <= self.spots[:, 2, None]


class Region:
    """A square of `side` metres: all the attacker knows at the start is that the phone is in it."""

    def __init__(self, lat, lon, side):
        self.side = float(side)
        self.centre = np.array([lat, lon], dtype=float)
        self.scale = np.array([float(v) for v in metres_per_degree(lat)])  # metres per degree north, east
        reach = side / 2 / self.scale
        self.low, self.high = self.centre - reach, self.centre + reach

    def points(self, metres):
        """Points from metres east and north of the middle."""
        return self.centre + np.asarray(metres, dtype=float)[..., ::-1] / self.scale

    def metres(self, points):
        """Metres east and north of the middle."""
        return ((np.asarray(points, dtype=float) - self.centre) * self.scale)[..., ::-1]

    def random(self, rng, count, margin=0):
        """Points anywhere in it, at least `margin` metres from its sides."""
        return rng.uniform(self.low + margin / self.scale, self.high - margin / self.scale, (count, 2))

    def apart(self, a, b):
        """Metres between two points."""
        return float(np.hypot(*((np.asarray(a) - np.asarray(b)) * self.scale)))
