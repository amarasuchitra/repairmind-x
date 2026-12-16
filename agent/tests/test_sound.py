"""Listening to the machine: measurements on synthetic sounds, and the trained normal-sound model."""

import io
import wave

import numpy as np

from repairmind import sound

R = sound.RATE
t = np.arange(4 * R) / R
rng = np.random.default_rng(0)


def test_mains_hum_is_recognised_as_electrical():
    x = 0.3 * np.sin(2 * np.pi * 100 * t) + 0.1 * np.sin(2 * np.pi * 200 * t) + 0.005 * rng.normal(size=t.size)
    m = sound.measure(x)
    assert abs(m.dominant_hz - 100) < 5 and m.tonal > 0.5
    assert m.hum == "50 Hz mains" and any(abs(h - 200) < 6 for h in m.harmonics_hz)
    assert "electrical" in m.for_model()


def test_grinding_is_broadband():
    m = sound.measure(0.2 * rng.normal(size=t.size))
    assert m.tonal < 0.2 and "broadband" in m.for_model()


def test_regular_clicks_give_a_rate():
    x = 0.002 * rng.normal(size=t.size)
    for k in range(int(4 * 5)):  # 5 clicks a second
        i = int(k * R / 5)
        x[i:i + 80] += 0.8 * np.exp(-np.arange(80) / 15)
    m = sound.measure(x)
    assert abs(m.repeats_per_second - 5) < 0.5 and m.repeat_strength > 0.3


def test_silence_asks_to_get_closer():
    m = sound.measure(np.zeros(t.size))
    assert m.too_quiet and "close to where the noise" in m.for_model()


def test_wav_round_trip_and_resampling():
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(2), w.setsampwidth(2), w.setframerate(44100)
        tone = (0.5 * np.sin(2 * np.pi * 440 * np.arange(44100) / 44100) * 32767).astype("<i2")
        w.writeframes(np.repeat(tone, 2).tobytes())
    x, rate = sound.read_wav(buf.getvalue())
    assert rate == 44100 and x.size == 44100
    m = sound.measure(x, rate)
    assert abs(m.dominant_hz - 440) < 6


def test_normal_sound_model_flags_an_abnormal_clip(tmp_path):
    def clip(abnormal=False):
        x = 0.1 * rng.normal(size=2 * R) * (1 + 0.1 * rng.random())
        if abnormal:
            x += 0.05 * np.sin(2 * np.pi * 2300 * np.arange(2 * R) / R)  # a new whine
        return sound.clip_features(x)

    model = sound.SoundModel.fit(np.stack([clip() for _ in range(60)]))
    normal = [model.score(clip()) for _ in range(10)]
    bad = [model.score(clip(True)) for _ in range(10)]
    assert min(bad) > max(normal)
    model.threshold_good, model.threshold_defective = max(normal), min(bad)
    model.save(tmp_path)
    again = sound.SoundModel.load(tmp_path)
    assert again.verdict(max(normal)) == "normal" and again.verdict(min(bad) + 1) == "abnormal"


def test_recorder_keeps_only_the_latest_seconds():
    r = sound.SoundRecorder(keep_seconds=1)
    r.push(np.ones(R // 2))
    r.push(np.zeros(R))
    assert r.last(1).size == R and r.last(1).max() == 0


def test_the_listen_tool_measures_and_records_a_test(monkeypatch, tmp_path):
    import asyncio

    from repairmind import agent
    from repairmind.session import RepairSession

    monkeypatch.setattr(agent, "SESSIONS_DIR", tmp_path)

    async def no_sleep(_s):
        return None

    ears = sound.SoundRecorder()
    ears.push((0.3 * np.sin(2 * np.pi * 100 * t)).astype(np.float32))
    m = agent.Mechanic(object(), RepairSession(session_id="snd"), None, ears=ears)

    async def no_publish(*_a):
        return None

    m.publish = no_publish
    real_sleep = asyncio.sleep
    monkeypatch.setattr(agent.asyncio, "sleep", no_sleep)
    try:
        out = asyncio.run(m.listen_to_device(None, 3))
    finally:
        monkeypatch.setattr(agent.asyncio, "sleep", real_sleep)
    assert "50 Hz mains" in out and m.state.tests and "Listened" in m.state.tests[-1].description
