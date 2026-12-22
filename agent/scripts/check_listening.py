"""Does the live voice answer the person and ignore the room? Plays short clips to the real model and reports.

    python scripts/check_listening.py            (needs GOOGLE_API_KEY, e.g. in agent/.env)

Clips in evals/listening named ``answer_*`` are meant for the mechanic; ``silent_*`` are background speech. Each one
plays in its own session, after the mechanic's greeting, with the model, rules and settings the repair call uses.
Exits with 1 if any clip went the wrong way. The clips are synthetic speech, so a real room can still differ.
"""

from __future__ import annotations

import asyncio
import os
import sys
import wave
from pathlib import Path

from dotenv import load_dotenv
from google import genai
from google.genai import types

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
load_dotenv(ROOT / ".env")

from repairmind import voice  # noqa: E402
from repairmind.prompts import GREETING, MECHANIC_INSTRUCTIONS  # noqa: E402

CHUNK = 1600  # bytes: 50 ms of 16-bit mono at 16 kHz
WAIT = 8.0  # seconds of quiet after the clip in which an answer counts


def pcm(path: Path) -> bytes:
    with wave.open(str(path)) as w:
        if (w.getnchannels(), w.getsampwidth(), w.getframerate()) != (1, 2, 16000):
            raise ValueError(f"{path.name} must be 16 kHz 16-bit mono")
        return w.readframes(w.getnframes())


def config() -> types.LiveConnectConfig:
    return types.LiveConnectConfig(
        response_modalities=[types.Modality.AUDIO],
        system_instruction=MECHANIC_INSTRUCTIONS,
        proactivity=types.ProactivityConfig(proactive_audio=True),
        realtime_input_config=voice.input_config(),
        output_audio_transcription=types.AudioTranscriptionConfig(),
    )


async def said(session) -> str:
    """One turn of the model's speech, as text."""
    words = ""
    async for msg in session.receive():
        content = msg.server_content
        if content and content.output_transcription and content.output_transcription.text:
            words += content.output_transcription.text
    return words.strip()


async def play(client: genai.Client, model: str, path: Path) -> str:
    async with client.aio.live.connect(model=model, config=config()) as session:
        await session.send_realtime_input(text=GREETING)
        await asyncio.wait_for(said(session), 30)

        async def send() -> None:
            data = pcm(path) + bytes(int(WAIT * 32000))
            for i in range(0, len(data), CHUNK):
                await session.send_realtime_input(audio=types.Blob(data=data[i:i + CHUNK], mime_type="audio/pcm;rate=16000"))
                await asyncio.sleep(0.05)

        async def heard() -> str:
            while not (words := await said(session)):  # a turn it chose not to answer has no words
                pass
            return words

        answer = asyncio.create_task(heard())
        try:
            await send()
            return await asyncio.wait_for(answer, 5)
        except asyncio.TimeoutError:
            return ""


async def main() -> int:
    key = os.getenv("GOOGLE_API_KEY") or os.getenv("GEMINI_API_KEY")
    if not key:
        print("Set GOOGLE_API_KEY first.")
        return 2
    model = voice.model_name(os.getenv("RMX_GEMINI_MODEL"))
    client = genai.Client(api_key=key, http_options=types.HttpOptions(api_version="v1beta"))
    clips = sorted((ROOT / "evals" / "listening").glob("*.wav"))
    results = await asyncio.gather(*(play(client, model, c) for c in clips), return_exceptions=True)
    print(f"Model: {model}")
    wrong = 0
    for clip, got in zip(clips, results):
        if isinstance(got, BaseException):
            ok, what = False, f"error: {got!r}"
        else:
            ok = bool(got) == clip.stem.startswith("answer_")
            what = f'said "{got}"' if got else "stayed silent"
        wrong += not ok
        print(f"{'ok   ' if ok else 'WRONG'} {clip.stem}: {what}")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
