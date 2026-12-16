"""Listening to the machine: measure a noise, and (with a trained model) say whether it sounds faulty.

Users describe noises badly ("a weird grinding"), and the live voice model hears the call audio but can't measure
it. This module does two things with a few seconds of the user's microphone:

1. **Measure** (works for any device, no training): loudness, the dominant tone and its harmonics (a 50/100 Hz
   mains hum, a motor whine), whether the sound repeats (clicks or knocks per second, which ties a noise to a
   rotation speed), and how noisy versus tonal it is (grinding and hiss are broadband). These come back as plain
   facts for the mechanic, never as a diagnosis.
2. **Judge** (only for a machine type with a trained model, see ``scripts/train_sound.py``): an anomaly score
   from a Gaussian model of normal sounds (log-mel statistics, Mahalanobis distance), the method of the DCASE
   machine-sound baselines that MIMII DG was made for. Like the image detector it has two thresholds and an
   "uncertain" band between, and "uncertain" means "listen again", never an answer.

Pure numpy, no audio libraries.
"""

from __future__ import annotations

import io
import json
import wave
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

RATE = 16000
N_FFT = 1024
HOP = 512
N_MELS = 64


# ---- signal basics --------------------------------------------------------------------------------------------

def read_wav(data: bytes | Path) -> tuple[np.ndarray, int]:
    """16-bit PCM WAV -> (mono float32 in -1..1, sample rate)."""
    raw = data.read_bytes() if isinstance(data, Path) else data
    with wave.open(io.BytesIO(raw)) as w:
        n, ch, width, rate = w.getnframes(), w.getnchannels(), w.getsampwidth(), w.getframerate()
        frames = w.readframes(n)
    if width != 2:
        raise ValueError("only 16-bit PCM WAV is supported")
    x = np.frombuffer(frames, dtype="<i2").astype(np.float32) / 32768.0
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    return x, rate


def resample(x: np.ndarray, rate: int, to: int = RATE) -> np.ndarray:
    if rate == to or x.size == 0:
        return x.astype(np.float32)
    n = int(round(x.size * to / rate))
    return np.interp(np.linspace(0, x.size - 1, n), np.arange(x.size), x).astype(np.float32)


def stft_power(x: np.ndarray, n_fft: int = N_FFT, hop: int = HOP) -> np.ndarray:
    """[frames, n_fft // 2 + 1] power spectrogram, Hann window."""
    if x.size < n_fft:
        x = np.pad(x, (0, n_fft - x.size))
    win = np.hanning(n_fft).astype(np.float32)
    n = 1 + (x.size - n_fft) // hop
    idx = np.arange(n_fft)[None, :] + hop * np.arange(n)[:, None]
    return (np.abs(np.fft.rfft(x[idx] * win, axis=1)) ** 2).astype(np.float32)


def mel_filters(rate: int = RATE, n_fft: int = N_FFT, n_mels: int = N_MELS) -> np.ndarray:
    def hz_to_mel(f):
        return 2595 * np.log10(1 + f / 700)

    def mel_to_hz(m):
        return 700 * (10 ** (m / 2595) - 1)

    freqs = np.linspace(0, rate / 2, n_fft // 2 + 1)
    pts = mel_to_hz(np.linspace(hz_to_mel(0), hz_to_mel(rate / 2), n_mels + 2))
    fb = np.zeros((n_mels, freqs.size), np.float32)
    for i in range(n_mels):
        lo, mid, hi = pts[i], pts[i + 1], pts[i + 2]
        up = (freqs - lo) / max(mid - lo, 1e-9)
        down = (hi - freqs) / max(hi - mid, 1e-9)
        fb[i] = np.clip(np.minimum(up, down), 0, None)
    return fb


_MEL = mel_filters()


def log_mel(x: np.ndarray) -> np.ndarray:
    """[frames, N_MELS] log-mel energies (dB-like)."""
    return 10 * np.log10(stft_power(x) @ _MEL.T + 1e-10)


# ---- 1. measurements ------------------------------------------------------------------------------------------

@dataclass
class Measurement:
    seconds: float
    loudness_db: float  # RMS in dBFS (0 = full scale)
    too_quiet: bool
    dominant_hz: float
    tonal: float  # 0 = noise-like (grinding, hiss), 1 = a clean tone (hum, whine)
    harmonics_hz: list[float] = field(default_factory=list)
    repeats_per_second: float = 0.0  # clicks or knocks; 0 if nothing repeats clearly
    repeat_strength: float = 0.0
    hum: str = ""  # "50 Hz mains", "60 Hz mains" or ""

    def for_model(self) -> str:
        if self.too_quiet:
            return ("Too quiet to measure. Ask the user to hold the phone close to where the noise comes from, run "
                    "the device, stay quiet themselves, and try again.")
        parts = [f"Measured {self.seconds:.1f} s of sound, loudness {self.loudness_db:.0f} dBFS."]
        kind = "a clear tone" if self.tonal > 0.5 else "mostly broadband noise (grinding, rubbing, hiss or air)" \
            if self.tonal < 0.2 else "a mix of tone and noise"
        parts.append(f"It is {kind}; strongest frequency about {self.dominant_hz:.0f} Hz.")
        if self.harmonics_hz:
            parts.append("Harmonics at " + ", ".join(f"{h:.0f}" for h in self.harmonics_hz) + " Hz.")
        if self.hum:
            parts.append(f"That pattern matches {self.hum} hum (electrical: transformer, motor winding or a "
                         "loose laminated core), not a mechanical noise.")
        if self.repeats_per_second:
            parts.append(f"A sound repeats about {self.repeats_per_second:.1f} times a second (strength "
                         f"{self.repeat_strength:.2f}): compare with how fast the part turns; once per turn "
                         "points to something on that part (a chipped blade, a flat spot, a loose screw).")
        parts.append("These are measurements, not a diagnosis: use them as evidence with what you see and hear.")
        return " ".join(parts)


def measure(x: np.ndarray, rate: int = RATE) -> Measurement:
    x = resample(np.asarray(x, np.float32), rate)
    secs = x.size / RATE
    rms = float(np.sqrt(np.mean(x ** 2))) if x.size else 0.0
    db = 20 * np.log10(rms + 1e-9)
    if db < -55 or secs < 0.5:
        return Measurement(secs, db, True, 0.0, 0.0)
    p = stft_power(x, 4096, 1024).mean(axis=0)  # fine frequency resolution (~4 Hz)
    freqs = np.fft.rfftfreq(4096, 1 / RATE)
    band = (freqs >= 30) & (freqs <= 7500)
    pb, fb = p[band], freqs[band]
    k = int(np.argmax(pb))
    dom = float(fb[k])
    # tonality: spectral flatness, inverted (flat spectrum = noise)
    flat = float(np.exp(np.mean(np.log(pb + 1e-12))) / (np.mean(pb) + 1e-12))
    tonal = float(np.clip(1 - flat ** 0.25, 0, 1))
    # harmonics: peaks near integer multiples of the dominant (or of its sub-multiples for hum)
    peak = pb[k]
    harmonics = []
    for m in range(2, 6):
        target = dom * m
        if target > 7500:
            break
        near = np.abs(fb - target) <= max(6.0, target * 0.02)
        if near.any() and pb[near].max() > peak * 0.05:
            harmonics.append(float(fb[near][np.argmax(pb[near])]))
    hum = ""
    for mains in (50.0, 60.0):
        if any(abs(dom - mains * m) <= 3 for m in (1, 2)):
            hum = f"{mains:.0f} Hz mains"
    # repetition: autocorrelation of the onset envelope between 1 and 40 per second
    env = np.sqrt(stft_power(x, 512, 160).sum(axis=1))
    onset = np.clip(np.diff(env), 0, None)
    reps, strength = 0.0, 0.0
    if onset.size > 50 and onset.std() > 0:
        o = (onset - onset.mean()) / onset.std()
        ac = np.correlate(o, o, "full")[o.size - 1:] / o.size
        fps = RATE / 160
        lo, hi = int(fps / 40), min(int(fps / 1), ac.size - 1)
        if hi > lo:
            lag = lo + int(np.argmax(ac[lo:hi]))
            strength = float(ac[lag])
            if strength > 0.3:
                reps = fps / lag
    return Measurement(secs, db, False, dom, tonal, harmonics, round(reps, 2), round(strength, 2), hum)


# ---- 2. trained anomaly model ---------------------------------------------------------------------------------

def clip_features(x: np.ndarray, rate: int = RATE) -> np.ndarray:
    """Mean and standard deviation of each log-mel band: a fixed-size summary of a clip."""
    m = log_mel(resample(x, rate))
    return np.concatenate([m.mean(axis=0), m.std(axis=0)]).astype(np.float64)


@dataclass
class SoundModel:
    mean: np.ndarray
    inv_cov: np.ndarray
    threshold_good: float = 0.0
    threshold_defective: float = 0.0
    machine: str = ""

    @classmethod
    def fit(cls, feats: np.ndarray, shrink: float = 0.1, machine: str = "") -> "SoundModel":
        mu = feats.mean(axis=0)
        cov = np.cov(feats - mu, rowvar=False)
        cov = (1 - shrink) * cov + shrink * np.eye(cov.shape[0]) * np.trace(cov) / cov.shape[0]
        return cls(mu, np.linalg.inv(cov), machine=machine)

    def score(self, feat: np.ndarray) -> float:
        d = feat - self.mean
        return float(np.sqrt(max(0.0, d @ self.inv_cov @ d)))

    def verdict(self, score: float) -> str:
        if score <= self.threshold_good:
            return "normal"
        if score >= self.threshold_defective:
            return "abnormal"
        return "uncertain"

    def save(self, folder: Path, report: dict | None = None) -> None:
        folder.mkdir(parents=True, exist_ok=True)
        np.savez(folder / "sound_model.npz", mean=self.mean, inv_cov=self.inv_cov)
        meta = {"machine": self.machine, "threshold_good": self.threshold_good,
                "threshold_defective": self.threshold_defective, "features": f"log-mel {N_MELS} mean+std",
                "rate": RATE, **({"report": report} if report else {})}
        (folder / "meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")

    @classmethod
    def load(cls, folder: Path) -> "SoundModel":
        z = np.load(folder / "sound_model.npz")
        meta = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
        return cls(z["mean"], z["inv_cov"], float(meta["threshold_good"]), float(meta["threshold_defective"]),
                   meta.get("machine", ""))


# ---- live call: the last few seconds of the user's microphone -------------------------------------------------

class SoundRecorder:
    """Keeps the most recent ``keep_seconds`` of the user's microphone at 16 kHz mono."""

    def __init__(self, keep_seconds: float = 12.0) -> None:
        self.keep = int(keep_seconds * RATE)
        self._buf = np.zeros(0, np.float32)
        self._task = None
        self.samples_seen = 0

    def push(self, pcm: np.ndarray) -> None:
        self._buf = np.concatenate([self._buf, pcm.astype(np.float32)])[-self.keep:]
        self.samples_seen += pcm.size

    def last(self, seconds: float) -> np.ndarray:
        return self._buf[-int(seconds * RATE):].copy()

    def attach(self, room) -> None:
        import asyncio

        from livekit import rtc

        def start(track) -> None:
            if self._task and not self._task.done():
                self._task.cancel()
            self._task = asyncio.create_task(self._run(rtc.AudioStream(track, sample_rate=RATE, num_channels=1)))

        @room.on("track_subscribed")
        def _on_track(track, pub, participant):
            if track.kind == rtc.TrackKind.KIND_AUDIO and not participant.identity.startswith("agent"):
                start(track)

        for p in room.remote_participants.values():
            for pub in p.track_publications.values():
                if pub.track and pub.track.kind == rtc.TrackKind.KIND_AUDIO:
                    start(pub.track)

    async def _run(self, stream) -> None:
        import asyncio

        try:
            async for ev in stream:
                f = ev.frame
                self.push(np.frombuffer(f.data, dtype=np.int16).astype(np.float32) / 32768.0)
        except asyncio.CancelledError:
            pass
        finally:
            await stream.aclose()
