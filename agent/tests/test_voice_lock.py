"""The voice lock: the taught voice gets through, everything else is silenced, and it fails open.

A stand-in "speaker model" is used here (a voice is its pitch), so no download is needed. How well the real model
tells people apart was measured separately; see the README.
"""

import io
import json
import wave

import numpy as np
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from livekit import rtc

from repairmind import voice_lock as vl

R = 16000
FRAME = R // 20
VID = "abcdef0123456789"


def tone(hz: float, secs: float, level: float = 0.2) -> np.ndarray:
    return (level * np.sin(2 * np.pi * hz * np.arange(int(secs * R)) / R)).astype(np.float32)


def quiet(secs: float) -> np.ndarray:
    return np.random.default_rng(0).normal(0, 0.0005, int(secs * R)).astype(np.float32)


def embed(audio: np.ndarray, rate: int) -> np.ndarray:
    spec = np.abs(np.fft.rfft(audio, rate))  # 1 Hz bins
    v = np.array([spec[180:220].sum(), spec[380:420].sum(), 1e-6], np.float32)
    return v / np.linalg.norm(v)


ME, OTHER = 200, 400
VOICE = embed(tone(ME, 3), R)


def run(audio: np.ndarray, **kw) -> list[np.ndarray]:
    gate = vl.Gate(VOICE, embed, R, **kw)
    return [gate.push(audio[i:i + FRAME]) for i in range(0, audio.size - FRAME + 1, FRAME)]


def heard(out: list[np.ndarray], hz: float) -> float:
    """Seconds of this tone that came through."""
    x = np.concatenate(out)
    return sum(np.abs(np.fft.rfft(x[i:i + R // 10], R))[hz] > 50 for i in range(0, x.size, R // 10)) / 10


def test_my_sentence_gets_through_whole_and_before_it_ends():
    out = run(np.concatenate([quiet(1), tone(ME, 3), quiet(1.5)]))
    assert heard(out, ME) == pytest.approx(3, abs=0.2)
    first = next(i for i, f in enumerate(out) if f.size > FRAME)
    assert first * 0.05 < 1 + 1.4  # released while still talking


def test_another_voice_is_silenced_and_reported_once_per_stretch():
    told = []
    out = run(np.concatenate([quiet(1), tone(OTHER, 6), quiet(1)]), on_ignored=lambda: told.append(1))
    assert not np.concatenate(out).any() and told == [1]


def test_room_noise_and_clicks_never_reach_the_model():
    assert not np.concatenate(run(np.concatenate([quiet(2), tone(ME, 0.1), quiet(2)]))).any()


def test_a_short_answer_gets_through():
    assert heard(run(np.concatenate([quiet(1), tone(ME, 0.6), quiet(1)])), ME) >= 0.5


def test_i_can_speak_right_after_a_video_and_the_video_stays_out():
    out = run(np.concatenate([quiet(1), tone(OTHER, 5), tone(ME, 4), quiet(1.5)]))
    assert heard(out, ME) >= 2.5 and heard(out, OTHER) <= 1.5


def test_a_video_that_carries_on_after_me_is_cut_off():
    out = run(np.concatenate([quiet(1), tone(ME, 2), tone(OTHER, 20), quiet(1)]))
    assert heard(out, OTHER) <= 4.1


def test_the_processor_keeps_the_audio_format():
    lock = vl.VoiceLock(embed(tone(ME, 3), R), embed)
    pcm = (np.concatenate([quiet(1), tone(ME, 2)]) * 32767).astype(np.int16)
    n = 0
    for i in range(0, pcm.size, FRAME):
        f = lock._process(rtc.AudioFrame(pcm[i:i + FRAME].tobytes(), R, 1, FRAME))
        assert (f.sample_rate, f.num_channels) == (R, 1) and f.samples_per_channel % FRAME == 0
        n += bool(np.frombuffer(f.data, np.int16).any())
    assert n


def test_without_a_taught_voice_or_a_model_everyone_is_heard(tmp_path, monkeypatch):
    meta = json.dumps({"voice": VID})
    assert not vl.audio_input(tmp_path, meta).noise_cancellation
    vl.teach(tmp_path, VID, tone(ME, 5), R, embed)

    def broken(_folder):
        raise OSError("offline")

    monkeypatch.setattr(vl, "fetch_model", broken)
    assert not vl.audio_input(tmp_path, meta).noise_cancellation
    monkeypatch.setattr(vl, "fetch_model", lambda f: f)
    monkeypatch.setattr(vl, "load_embedder", lambda _p: embed)
    assert isinstance(vl.audio_input(tmp_path, meta).noise_cancellation, vl.VoiceLock)
    for other in ("", "not json", "[]", json.dumps({"voice": "../../etc/passwd"}), json.dumps({"voice": "f" * 16})):
        assert not vl.audio_input(tmp_path, other).noise_cancellation
    monkeypatch.setenv("RMX_VOICE_LOCK", "0")
    assert not vl.audio_input(tmp_path, meta).noise_cancellation


def test_a_damaged_model_download_is_not_used(tmp_path, monkeypatch):
    monkeypatch.setattr(vl.urllib.request, "urlopen", lambda *_a, **_k: io.BytesIO(b"not the model"))
    with pytest.raises(RuntimeError):
        vl.fetch_model(tmp_path)
    assert not vl.model_path(tmp_path).exists()


def wav(x: np.ndarray) -> bytes:
    b = io.BytesIO()
    with wave.open(b, "wb") as w:
        w.setparams((1, 2, R, 0, "NONE", ""))
        w.writeframes((x * 32767).astype("<i2").tobytes())
    return b.getvalue()


def test_teaching_and_forgetting_over_the_api(tmp_path, monkeypatch):
    monkeypatch.setattr(vl, "fetch_model", lambda f: f)
    monkeypatch.setattr(vl, "load_embedder", lambda _p: embed)
    app = FastAPI()
    app.include_router(vl.api_router(tmp_path))
    c = TestClient(app)
    url = f"/api/voice/{VID}"
    send = lambda x: c.post(url, files={"file": ("v.wav", x)})  # noqa: E731
    assert c.get(url).json() == {"available": True, "taught": False}
    assert send(b"junk").status_code == 422
    assert "enough speech" in send(wav(np.concatenate([quiet(3), tone(ME, 1)]))).json()["detail"]
    assert "more than one voice" in send(wav(np.concatenate([quiet(1), tone(ME, 3), tone(OTHER, 3)]))).json()["detail"]
    assert not c.get(url).json()["taught"]
    assert send(wav(np.concatenate([quiet(1), tone(ME, 6), quiet(1)]))).json()["taught"]
    assert c.get(url).json()["taught"]
    assert [p.name for p in (tmp_path / "voice").iterdir()] == [f"{VID}.json"]  # the recording isn't kept
    assert not c.post(url + "/forget").json()["taught"] and not c.get(url).json()["taught"]
    assert c.get("/api/voice/..%2Fx").status_code in (400, 404)


def test_the_model_gets_16_khz_audio():
    t = np.arange(48000) / 48000
    out = vl.to_16k(0.5 * np.sin(2 * np.pi * 440 * t), 48000)
    assert abs(out.size - 16000) < 200
    peak = np.argmax(np.abs(np.fft.rfft(out))) * 16000 / out.size
    assert abs(peak - 440) < 10
