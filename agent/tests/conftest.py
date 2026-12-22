"""Shared test setup."""

import pytest


@pytest.fixture(autouse=True)
def _no_backoff_waits(monkeypatch):
    """Model retries back off for seconds in real use; tests don't need to wait for them."""
    from repairmind import checker

    async def no_wait(_seconds):
        return None

    monkeypatch.setattr(checker, "_sleep", no_wait)


@pytest.fixture(autouse=True)
def _own_reminders(monkeypatch, tmp_path):
    """Reminders are read into every assistant prompt; tests must not see or touch the real ones."""
    from repairmind.reminders import store

    monkeypatch.setattr(store, "folder", lambda: tmp_path / "reminders")
