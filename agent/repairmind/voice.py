"""The live voice shared by the assistant, the build coach and the repair call: which model, and who it answers.

The microphone is open for the whole conversation (no tap to talk), so the voice also hears the room: a video
playing on a phone, the TV, other people. Gemini 3.1 Flash Live had to answer everything it heard. Gemini 3.8 Live
has "proactive audio": it may stay silent when what it hears isn't meant for it. ``prompts.WHO_TO_ANSWER`` tells
it what is, and low start sensitivity keeps faint sounds from opening a turn or cutting the voice off.
"""

from __future__ import annotations

import logging
import os

from google.genai import types
from livekit.plugins import google

log = logging.getLogger("repairmind.voice")

DEFAULT_MODEL = "gemini-3.8-live"
# Can't stay silent, and .env files copied from the old example name it, so it is replaced rather than obeyed.
ANSWERS_EVERYTHING = "gemini-3.1-flash-live-preview"

def model_name(configured: str | None) -> str:
    """The Live model to use for the RMX_GEMINI_MODEL setting."""
    name = (configured or "").strip().removeprefix("models/")
    if name == ANSWERS_EVERYTHING:
        log.warning("RMX_GEMINI_MODEL=%s answers every sound it hears; using %s instead", name, DEFAULT_MODEL)
        return DEFAULT_MODEL
    return name or DEFAULT_MODEL


def input_config() -> types.RealtimeInputConfig:
    return types.RealtimeInputConfig(automatic_activity_detection=types.AutomaticActivityDetection(
        start_of_speech_sensitivity=types.StartSensitivity.START_SENSITIVITY_LOW))


def live_model(temperature: float, language: str = "") -> google.realtime.RealtimeModel:
    return google.realtime.RealtimeModel(
        model=model_name(os.getenv("RMX_GEMINI_MODEL")),
        voice=os.getenv("RMX_GEMINI_VOICE", "Charon"),
        # google-genai 3.x defaults to the "v1" API, which has no Live endpoint (WebSocket 404).
        api_version=os.getenv("RMX_GEMINI_API_VERSION", "v1beta"),
        temperature=temperature,
        proactivity=True,
        realtime_input_config=input_config(),
        # 3.8 runs tools in the background by default. The voice must wait for the safety gates' answer before it
        # speaks, so every tool blocks, as it did on 3.1.
        tool_behavior=types.Behavior.BLOCKING,
        **({"language": language} if language else {}),
    )
