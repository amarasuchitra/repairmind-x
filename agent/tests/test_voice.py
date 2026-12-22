"""The shared live voice: always listening, but able to stay silent, and still held back by the gates."""

import wave
from pathlib import Path

import pytest
from google.genai import types

from repairmind import agent, voice
from repairmind.coach.live import Coach
from repairmind.guide.live import instructions
from repairmind.prompts import WHO_TO_ANSWER
from repairmind.session import RepairSession


@pytest.mark.parametrize("setting", [None, "", " ", "gemini-3.1-flash-live-preview", "models/gemini-3.1-flash-live-preview"])
def test_a_model_that_answers_everything_is_never_used(setting):
    assert voice.model_name(setting) == "gemini-3.8-live"


def test_another_model_can_be_chosen():
    assert voice.model_name("gemini-3.8-live-extended-thinking") == "gemini-3.8-live-extended-thinking"


def test_the_voice_may_stay_silent_and_tools_block(monkeypatch):
    monkeypatch.setenv("GOOGLE_API_KEY", "test")
    monkeypatch.setenv("RMX_GEMINI_MODEL", "gemini-3.1-flash-live-preview")  # an .env copied from the old example
    opts = voice.live_model(0.4)._opts
    assert opts.model == "gemini-3.8-live" and opts.proactivity is True
    assert opts.tool_behavior == types.Behavior.BLOCKING  # speech waits for propose_step and the other gates
    vad = opts.realtime_input_config.automatic_activity_detection
    assert not vad.disabled and vad.start_of_speech_sensitivity == types.StartSensitivity.START_SENSITIVITY_LOW


def test_all_three_voices_know_who_to_answer(tmp_path):
    mechanic = agent.Mechanic(object(), RepairSession(session_id="v"), None)
    coach = Coach(object(), None, tmp_path, "")
    for text in (mechanic.instructions, coach.instructions, instructions("", "", "")):
        assert WHO_TO_ANSWER in text


def test_the_listening_clips_are_playable():
    clips = list((Path(__file__).parents[1] / "evals" / "listening").glob("*.wav"))
    assert {c.stem.split("_")[0] for c in clips} == {"answer", "silent"}
    for c in clips:
        with wave.open(str(c)) as w:
            assert (w.getnchannels(), w.getsampwidth(), w.getframerate()) == (1, 2, 16000)
