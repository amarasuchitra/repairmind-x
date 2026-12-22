"""Voice lock: only the person who taught RepairMind their voice reaches the live voice model.

The microphone is open for the whole conversation, so it also hears a video playing on a phone, the TV and other
people, and the voice models answer all of it (tested: both Gemini 3.1 and 3.8 Live did, whatever the prompt said).
So the choice is made here, before any sound is sent. The person reads one sentence once; from then on each stretch
of speech is compared with that voice on this computer, and only a match is passed on. Everything else, room noise
included, becomes silence.

- **No tap and no added wait** on normal sentences: speech is held while it's being compared (about a second) and
  then passed on in one go, while the person is still talking. A very short answer waits 0.4 s more.
- **It fails open.** With no taught voice, no model or an error, everything passes through, as before.
- **Only the voice model is gated.** ``listen_to_device`` records the microphone separately, so machine noises can
  still be measured.
- The voiceprint is 192 numbers in ``sessions/voice``. It never leaves this computer, and neither does the recording,
  which isn't kept.

The comparison uses NVIDIA NeMo's TitaNet-small speaker model (CC BY 4.0) through sherpa-onnx, on the CPU.
"""

from __future__ import annotations

import asyncio
import collections
import hashlib
import io
import json
import logging
import os
import re
import threading
import time
import urllib.request
import wave
from pathlib import Path
from typing import Callable

import numpy as np
from fastapi import APIRouter, File, HTTPException, UploadFile
from livekit import rtc
from livekit.agents import room_io

log = logging.getLogger("repairmind.voice_lock")

TOPIC_VOICE = "rmx.voice"  # agent -> app: {"ignored": true} when speech from someone else was left out
MODEL_URL = ("https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/"
             "nemo_en_titanet_small.onnx")
MODEL_SHA256 = "ad4a1802485d8b34c722d2a9d04249662f2ece5d28a7a039063ca22f515a789e"
ID_RE = re.compile(r"^[a-z0-9]{16,40}$")

Embed = Callable[[np.ndarray, int], np.ndarray]  # (mono float audio, sample rate) -> unit vector


def enabled() -> bool:
    return os.getenv("RMX_VOICE_LOCK", "1").strip() != "0"


# ---- the speaker model ----------------------------------------------------------------------------------------

_lock = threading.Lock()
_embed: Embed | None = None


def model_path(folder: Path) -> Path:
    return folder / "voice" / "titanet_small.onnx"


def fetch_model(folder: Path) -> Path:
    """Download the speaker model (40 MB) once, and check it is exactly the file we tested."""
    path = model_path(folder)
    with _lock:
        if path.exists():
            return path
        path.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(MODEL_URL, timeout=60) as r:
            data = r.read()
        if hashlib.sha256(data).hexdigest() != MODEL_SHA256:
            raise RuntimeError("the speaker model download was damaged")
        tmp = path.with_suffix(".part")
        tmp.write_bytes(data)
        tmp.replace(path)
    return path


def to_16k(audio: np.ndarray, rate: int) -> np.ndarray:
    """What the speaker model expects. (sherpa-onnx can resample too, but prints a notice every single time.)"""
    if rate == 16000 or not audio.size:
        return audio.astype(np.float32)
    pcm = (np.clip(audio, -1, 1) * 32767).astype(np.int16)
    r = rtc.AudioResampler(rate, 16000, num_channels=1)
    frames = [*r.push(rtc.AudioFrame(pcm.tobytes(), rate, 1, pcm.size)), *r.flush()]
    return np.concatenate([np.frombuffer(f.data, np.int16) for f in frames] or [pcm[:0]]).astype(np.float32) / 32768


def load_embedder(path: Path) -> Embed:
    global _embed
    with _lock:
        if _embed is None:
            import sherpa_onnx

            ex = sherpa_onnx.SpeakerEmbeddingExtractor(
                sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(path), num_threads=1))

            def embed(audio: np.ndarray, rate: int) -> np.ndarray:
                stream = ex.create_stream()
                stream.accept_waveform(16000, to_16k(audio, rate))
                stream.input_finished()
                v = np.asarray(ex.compute(stream), np.float32)
                return v / (np.linalg.norm(v) + 1e-9)

            _embed = embed
        return _embed


# ---- the taught voice -----------------------------------------------------------------------------------------

class TeachError(ValueError):
    """The recording can't be used; ``str(e)`` says why, for the person."""


def print_path(folder: Path, voice_id: str) -> Path:
    if not ID_RE.match(voice_id):
        raise ValueError("bad voice id")
    return folder / "voice" / f"{voice_id}.json"


def read_print(folder: Path, voice_id: str) -> np.ndarray | None:
    try:
        return np.asarray(json.loads(print_path(folder, voice_id).read_text(encoding="utf-8"))["voice"], np.float32)
    except (OSError, ValueError, KeyError, TypeError):
        return None


def forget(folder: Path, voice_id: str) -> None:
    print_path(folder, voice_id).unlink(missing_ok=True)


def read_wav(data: bytes) -> tuple[np.ndarray, int]:
    try:
        with wave.open(io.BytesIO(data)) as w:
            if w.getsampwidth() != 2 or not 8000 <= w.getframerate() <= 96000:
                raise TeachError("That recording can't be read.")
            x = np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float32) / 32768.0
            return x.reshape(-1, w.getnchannels()).mean(axis=1), w.getframerate()
    except (wave.Error, EOFError, ValueError) as e:
        raise e if isinstance(e, TeachError) else TeachError("That recording can't be read.") from e


def teach(folder: Path, voice_id: str, audio: np.ndarray, rate: int, embed: Embed) -> None:
    """Learn a voice from one read-out sentence and save it."""
    path = print_path(folder, voice_id)
    speech = speech_only(audio, rate)
    if speech.size < MIN_TEACH * rate:
        raise TeachError("I couldn't hear enough speech. Read the whole sentence out loud, close to the microphone.")
    half = speech.size // 2
    if float(embed(speech[:half], rate) @ embed(speech[half:], rate)) < SAME_TEACH:
        raise TeachError("I heard more than one voice or too much noise. Turn other sound off and read it again.")
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".part")
    tmp.write_text(json.dumps({"voice": [round(float(v), 5) for v in embed(speech, rate)], "taught": int(time.time())}),
                   encoding="utf-8")
    tmp.replace(path)


# ---- the gate -------------------------------------------------------------------------------------------------

# Seconds, unless they are scores (cosine similarity). Measured on recordings of 39 people; see the README.
MIN_TEACH = 3.0
SAME_TEACH = 0.4
CHECKS = (1.2, 1.6, 2.0, 2.4)  # speech heard so far at which a stretch is compared
ACCEPT = 0.40
ACCEPT_LATE = 0.45  # speech that keeps failing gets more tries, so each must be surer
ACCEPT_SHORT = 0.30  # a whole answer shorter than the first check, such as "yes, go ahead"
LATE_EVERY, WINDOW = 0.8, 2.0
STAY_EVERY, STAY = 2.0, 0.20  # while passing speech on, how often to compare again, and when to stop
END_JUDGING, END_OPEN = 0.4, 1.0  # quiet that ends a stretch
PREROLL = 0.3
MIN_SPEECH = 0.2  # less than this is a click
HOLD = 4.0  # most audio held back


def _rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(x * x))) if x.size else 0.0


def _threshold(floor: float) -> float:
    """Louder than this is worth comparing. Capped, so steady loud sound such as music can't hide someone talking."""
    return min(0.03, max(0.004, 2.5 * floor))


class Loudness:
    """Speech or not, by loudness against the room's own noise floor over the last few seconds."""

    def __init__(self) -> None:
        self._recent: collections.deque[float] = collections.deque(maxlen=120)

    def speech(self, x: np.ndarray) -> bool:
        level = _rms(x)
        self._recent.append(level)
        return level > _threshold(min(self._recent))


def speech_only(audio: np.ndarray, rate: int) -> np.ndarray:
    n = max(1, int(rate * 0.05))
    frames = [audio[i:i + n] for i in range(0, audio.size - n + 1, n)]
    if not frames:
        return audio[:0]
    levels = np.array([_rms(f) for f in frames])
    keep = levels > max(_threshold(float(np.quantile(levels, 0.05))), 0.1 * float(np.quantile(levels, 0.95)))
    return np.concatenate([f for f, k in zip(frames, keep) if k] or [audio[:0]])


class Gate:
    """Turns a stream of short audio frames into the same stream with every other voice silenced."""

    def __init__(self, voice: np.ndarray, embed: Embed, rate: int, on_ignored: Callable[[], None] | None = None) -> None:
        self.voice, self.embed, self.rate, self.on_ignored = voice, embed, rate, on_ignored
        self.loud = Loudness()
        self.pre: list[np.ndarray] = []
        self._reset()

    def _reset(self) -> None:
        self.state = "quiet"  # quiet -> judging -> open
        self.held: list[np.ndarray] = []
        self.spoke = self.silent = 0.0
        self.next_check = CHECKS[0]

    def _score(self, seconds: float) -> float:
        audio = np.concatenate(self.held)[-int(seconds * self.rate):]
        return float(self.embed(audio, self.rate) @ self.voice)

    def _keep(self, frames: list[np.ndarray], seconds: float) -> None:
        total = sum(f.size for f in frames)
        while frames and total - frames[0].size >= seconds * self.rate:
            total -= frames.pop(0).size

    def _open(self) -> np.ndarray:
        out = np.concatenate(self.held)
        self.state, self.spoke, self.next_check = "open", 0.0, STAY_EVERY
        self._keep(self.held, WINDOW)
        return out

    def push(self, x: np.ndarray) -> np.ndarray:
        """One frame of mono float audio in; what the voice model may hear out (held speech comes out in one go)."""
        secs, speech, nothing = x.size / self.rate, self.loud.speech(x), np.zeros_like(x)
        if self.state == "quiet":
            self.pre.append(x)
            self._keep(self.pre, PREROLL)
            if not speech:
                return nothing
            self.state, self.held, self.pre = "judging", self.pre, []
        else:
            self.held.append(x)
        self.spoke += secs if speech else 0.0
        self.silent = 0.0 if speech else self.silent + secs

        if self.state == "open":
            self._keep(self.held, WINDOW)
            if self.silent >= END_OPEN:
                self._reset()
            elif self.spoke >= self.next_check:
                self.next_check += STAY_EVERY
                if self._score(WINDOW) < STAY:  # someone else carried on without a pause
                    self._reset()
                    return nothing
            return x

        self._keep(self.held, HOLD)
        if self.silent >= END_JUDGING:
            need = ACCEPT_SHORT if self.spoke < CHECKS[0] else ACCEPT_LATE if self.spoke > CHECKS[-1] else ACCEPT
            if self.spoke >= MIN_SPEECH and self._score(HOLD) >= need:
                return self._open()
            if self.spoke >= CHECKS[0] and self.on_ignored:
                self.on_ignored()
            self._reset()
        elif speech and self.spoke >= self.next_check:
            late = self.next_check >= CHECKS[-1]
            tried_all = self.next_check > CHECKS[-1]
            self.next_check = self.next_check + LATE_EVERY if late else CHECKS[CHECKS.index(self.next_check) + 1]
            if self._score(WINDOW if tried_all else HOLD) >= (ACCEPT_LATE if tried_all else ACCEPT):
                if tried_all:
                    self._keep(self.held, WINDOW)  # what came before was somebody else
                return self._open()
        return nothing


# ---- in a live call -------------------------------------------------------------------------------------------

class VoiceLock(rtc.FrameProcessor[rtc.AudioFrame]):
    """The gate, as a processor on the audio LiveKit hands to the voice model."""

    def __init__(self, voice: np.ndarray, embed: Embed, on_ignored: Callable[[], None] | None = None) -> None:
        self._make = lambda rate: Gate(voice, embed, rate, on_ignored)
        self._gate: Gate | None = None
        self._enabled = True

    @property
    def enabled(self) -> bool:
        return self._enabled

    @enabled.setter
    def enabled(self, value: bool) -> None:
        self._enabled = value

    def _process(self, frame: rtc.AudioFrame) -> rtc.AudioFrame:
        if self._gate is None or self._gate.rate != frame.sample_rate:
            self._gate = self._make(frame.sample_rate)
        pcm = np.frombuffer(frame.data, np.int16).reshape(-1, frame.num_channels).mean(axis=1).astype(np.float32)
        out = (self._gate.push(pcm / 32768.0) * 32768.0).clip(-32768, 32767).astype(np.int16)
        return rtc.AudioFrame(np.repeat(out, frame.num_channels).tobytes(), frame.sample_rate, frame.num_channels, out.size)

    def _close(self) -> None:
        self._gate = None


def voice_id(metadata: str) -> str:
    """The browser's voice id from the dispatch metadata, or ""."""
    try:
        value = json.loads(metadata).get("voice", "")
    except (ValueError, AttributeError):
        return ""
    return value if isinstance(value, str) and ID_RE.match(value) else ""


def audio_input(folder: Path, metadata: str, on_ignored: Callable[[], None] | None = None) -> room_io.AudioInputOptions:
    """Audio options for a call: locked to the taught voice if there is one, otherwise open to everyone."""
    vid = voice_id(metadata)
    voice = read_print(folder, vid) if vid and enabled() else None
    if voice is None:
        log.info("voice lock off: no voice taught in this browser")
        return room_io.AudioInputOptions()
    try:
        lock = VoiceLock(voice, load_embedder(fetch_model(folder)), on_ignored)
    except Exception:  # a call without the lock beats no call
        log.exception("voice lock couldn't start; the voice hears everyone")
        return room_io.AudioInputOptions()
    log.info("voice lock on")
    return room_io.AudioInputOptions(noise_cancellation=lock, auto_gain_control=True)


def tell_app(room: rtc.Room, every: float = 6.0) -> Callable[[], None]:
    """A callback that tells the app someone else's speech was left out, at most once every few seconds."""
    last = -every
    tasks: set[asyncio.Task] = set()

    async def send() -> None:
        try:
            await room.local_participant.send_text(json.dumps({"ignored": True}), topic=TOPIC_VOICE)
        except Exception:  # only a hint on the screen
            log.debug("couldn't tell the app", exc_info=True)

    def ignored() -> None:
        nonlocal last
        if time.monotonic() - last < every:
            return
        last = time.monotonic()
        task = asyncio.get_running_loop().create_task(send())
        tasks.add(task)
        task.add_done_callback(tasks.discard)

    return ignored


# ---- teaching it, from the app --------------------------------------------------------------------------------

MAX_WAV = 8 * 1024 * 1024


def api_router(folder: Path) -> APIRouter:
    router = APIRouter(prefix="/api/voice")

    def checked(vid: str) -> str:
        if not ID_RE.match(vid):
            raise HTTPException(400, "Unknown voice.")
        return vid

    @router.get("/{vid}")
    def status(vid: str) -> dict:
        return {"available": enabled(), "taught": read_print(folder, checked(vid)) is not None}

    @router.post("/{vid}")
    async def teach_voice(vid: str, file: UploadFile = File(...)) -> dict:
        checked(vid)
        if not enabled():
            raise HTTPException(409, "Voice lock is switched off on this computer.")
        data = await file.read(MAX_WAV + 1)
        if len(data) > MAX_WAV:
            raise HTTPException(413, "That recording is too long.")

        def work() -> None:
            audio, rate = read_wav(data)
            teach(folder, vid, audio, rate, load_embedder(fetch_model(folder)))

        try:
            await asyncio.to_thread(work)
        except TeachError as e:
            raise HTTPException(422, str(e)) from e
        except Exception as e:
            log.exception("teaching the voice failed")
            raise HTTPException(503, "Couldn't set up the voice filter. Check the internet connection and try again.") from e
        return {"available": True, "taught": True}

    @router.post("/{vid}/forget")
    def forget_voice(vid: str) -> dict:
        forget(folder, checked(vid))
        return {"available": enabled(), "taught": False}

    return router
