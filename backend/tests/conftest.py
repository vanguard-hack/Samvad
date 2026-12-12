"""Shared test setup: the internet counts as reachable (offline mode is tested explicitly), so
no test opens a real connection to check it."""

import pytest

from app.core import connectivity


@pytest.fixture(autouse=True)
def _online(monkeypatch):
    async def online() -> bool:
        return True

    connectivity.reset()
    monkeypatch.setattr(connectivity, "_probe", online)
    yield
    connectivity.reset()
