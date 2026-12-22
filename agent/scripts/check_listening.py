"""Does the live voice answer the person and ignore the room? Plays short clips to the real model and reports.

    python scripts/check_listening.py [--runs 3] [--model gemini-3.1-flash-live-preview] [--only silent_video]

Needs GOOGLE_API_KEY (e.g. in agent/.env). Clips in evals/listening named ``answer_*`` are meant for the mechanic;
``silent_*`` are background speech, and ``silent_quiet`` is a quiet room: if the mechanic speaks there, it is talking
unprompted and not reacting to a sound. As in a call, the microphone streams the whole time, and a clip starts only
after the mechanic has said its opening line and been quiet for a while. Exits with 1 if any clip went the wrong way.
The clips are synthetic speech, so a real room can still differ.
"""

from __future__ import annotations

import argparse
import asyncio
import os
import sys
import time
import wave
from pathlib import Path

from dotenv import load_dotenv
from google import genai
from google.genai import types

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
load_dotenv(ROOT / ".env")

from repairmind import i18n, voice  # noqa: E402
from repairmind.prompts import GREETING, MECHANIC_INSTRUCTIONS  # noqa: E402

CHUNK = 1600  # bytes: 50 ms of 16-bit mono at 16 kHz
WAIT = 8.0  # seconds after the clip in which an answer counts
QUIET = 3.0  # seconds without speech before the opening line counts as finished
AT_ONCE = 8  # live sessions at the same time
# What the mechanic says before the clip, where the clip only makes sense as a reply to it.
OPENING = {"answer_next": "Greet the user in a few words and ask them to unplug their desk fan at the wall and tell you "
                          "when it's done."}


def pcm(path: Path) -> bytes:
    with wave.open(str(path)) as w:
        if (w.getnchannels(), w.getsampwidth(), w.getframerate()) != (1, 2, 16000):
            raise ValueError(f"{path.name} must be 16 kHz 16-bit mono")
        return w.readframes(w.getnframes())


def config(model: str) -> types.LiveConnectConfig:
    return types.LiveConnectConfig(
        response_modalities=[types.Modality.AUDIO],
        system_instruction=MECHANIC_INSTRUCTIONS + "\n\n" + i18n.call_rules("auto", "en"),
        proactivity=None if "3.1" in model else types.ProactivityConfig(proactive_audio=True),
        realtime_input_config=voice.input_config(),
        input_audio_transcription=types.AudioTranscriptionConfig(),
        output_audio_transcription=types.AudioTranscriptionConfig(),
    )


async def play(client: genai.Client, model: str, path: Path) -> tuple[str, str, str]:
    """(opening line, what the model heard, what it said about it)."""
    async with client.aio.live.connect(model=model, config=config(model)) as session:
        spoken: list[tuple[float, str]] = []  # (when, words)
        heard: list[str] = []
        clip = pcm(path)
        mic = bytearray()

        async def receive() -> None:
            while True:  # receive() covers one turn
                async for msg in session.receive():
                    c = msg.server_content
                    if c and c.output_transcription and c.output_transcription.text:
                        spoken.append((time.monotonic(), c.output_transcription.text))
                    if c and c.input_transcription and c.input_transcription.text:
                        heard.append(c.input_transcription.text)

        async def stream() -> None:
            while True:  # the clip when there is one, silence otherwise
                chunk = bytes(mic[:CHUNK]).ljust(CHUNK, b"\0")
                del mic[:CHUNK]
                await session.send_realtime_input(audio=types.Blob(data=chunk, mime_type="audio/pcm;rate=16000"))
                await asyncio.sleep(0.05)

        async def script() -> tuple[str, str, str]:
            await session.send_realtime_input(text=OPENING.get(path.stem, GREETING))
            deadline = time.monotonic() + 30
            while not spoken or time.monotonic() - spoken[-1][0] < QUIET:
                if time.monotonic() > deadline:
                    raise TimeoutError("the opening line never finished")
                await asyncio.sleep(0.1)
            n = len(spoken)
            mic.extend(clip)
            await asyncio.sleep(len(clip) / 32000 + WAIT)
            return tuple("".join(p).strip() for p in ([w for _, w in spoken[:n]], heard, [w for _, w in spoken[n:]]))

        jobs = [asyncio.create_task(j()) for j in (receive, stream, script)]
        try:
            await asyncio.wait(jobs, return_when=asyncio.FIRST_COMPLETED)
            for job in jobs[:2]:
                if job.done():
                    job.result()  # a dropped connection is an error, not silence
            return jobs[2].result()
        finally:
            for job in jobs:
                job.cancel()
            await asyncio.gather(*jobs, return_exceptions=True)


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", type=int, default=1)
    ap.add_argument("--model", default=voice.model_name(os.getenv("RMX_GEMINI_MODEL")))
    ap.add_argument("--only", default="")
    args = ap.parse_args()
    key = os.getenv("GOOGLE_API_KEY") or os.getenv("GEMINI_API_KEY")
    if not key:
        print("Set GOOGLE_API_KEY first.")
        return 2
    client = genai.Client(api_key=key, http_options=types.HttpOptions(api_version="v1beta"))
    clips = [c for c in sorted((ROOT / "evals" / "listening").glob("*.wav")) if args.only in c.stem] * args.runs
    gate = asyncio.Semaphore(AT_ONCE)

    async def one(clip: Path):
        async with gate:
            return await play(client, args.model, clip)

    results = await asyncio.gather(*(one(c) for c in clips), return_exceptions=True)
    print(f"Model: {args.model}")
    wrong = 0
    for clip, got in sorted(zip(clips, results), key=lambda r: r[0]):
        if isinstance(got, BaseException):
            wrong += 1
            print(f"ERROR {clip.stem}: {got!r}")
            continue
        opening, heard, answer = got
        ok = bool(answer) == clip.stem.startswith("answer_")
        wrong += not ok
        print(f"{'ok   ' if ok else 'WRONG'} {clip.stem}: " + (f'said "{answer}"' if answer else "stayed silent"))
        print(f'        opening "{opening}" | heard "{heard}"')
    print(f"{len(clips) - wrong} of {len(clips)} right")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
