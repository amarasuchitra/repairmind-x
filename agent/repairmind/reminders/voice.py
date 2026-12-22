"""The same reminders for the live repair and build calls, which run apart from the page."""

from __future__ import annotations

import asyncio

from livekit.agents import RunContext, function_tool

from . import store


def tool(about):
    """The calls' reminder tool. `about` gives the device or project being worked on when it is called."""

    @function_tool
    async def reminder(context: RunContext, action: str, text: str = "", in_minutes: float = 0, day: str = "",
                       time: str = "", repeat: str = "", every: int = 1, id: str = "") -> str:
        """Save, list or change the person's tasks and reminders. Only when they ask for one, or say yes to your offer.
        Pass on the time they said; never work out a date yourself. Afterwards tell them only what was saved and when
        it rings. It never replaces a repair step or a check.

        Args:
            action: add, list, change, done, snooze or remove.
            text: What to be reminded of, short, in their language, e.g. "Check if the glue has set".
            in_minutes: Minutes from now, for "in 20 minutes" or "in two hours". 0 if they gave a day or a clock time.
            day: today, tomorrow, a weekday in English, or YYYY-MM-DD.
            time: 24-hour HH:MM.
            repeat: daily, weekdays, weekly, monthly or yearly. Empty for once.
            every: 3 with monthly means every three months.
            id: Which one, from list, for change, done, snooze and remove.
        """
        args = {"text": text, "in_minutes": str(in_minutes) if in_minutes else "", "day": day, "time": time,
                "repeat": repeat, "every": str(every), "id": id, "about": about() or ""}
        try:
            return await asyncio.to_thread(store.act, action, args)
        except store.ReminderError as e:
            return f"Not saved: {e}"

    return reminder
