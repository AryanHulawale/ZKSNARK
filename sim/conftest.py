"""Puts this folder on the path, so the tests can import `lab`."""

import pytest

from lab.geo import Region
from lab.phone import Phone


@pytest.fixture(scope="session")
def phone():
    """One phone program for all the tests: starting it takes a second."""
    with Phone() as p:
        yield p


@pytest.fixture
def region():
    """10 km by 10 km around south Mumbai, as in the experiments."""
    return Region(18.96, 72.83, 10_000)
