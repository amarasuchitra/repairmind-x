"""Full-resolution photos from the phone, on demand.

The call's video is 1280 x 720, which is fine to talk over but often too coarse to read a small rating label or a
part number. For those moments the agent asks the phone for a real photo: the app takes one with the camera's
full sensor where the browser allows it (ImageCapture.takePhoto, up to 8 to 12 MP on most phones), otherwise the
sharpest copy of the live video it can get, and sends it back over the call's data channel.

If no photo arrives within a few seconds (old browser, slow network, user switched apps), the caller falls back
to the newest video frame, so asking for a photo never makes a check slower than it was.
"""

from __future__ import annotations

import asyncio
import base64
import io
import itertools
import logging
import os
import re

from PIL import Image, ImageOps

log = logging.getLogger("repairmind.stills")

TOPIC_REQUEST = "rmx.photo.req"  # agent -> app: {id, purpose}
TOPIC_PHOTO = "rmx.photo"  # app -> agent: JPEG file named "photo-<id>.jpg"
WAIT_SECONDS = float(os.getenv("RMX_PHOTO_WAIT_SECONDS", "4"))
MAX_BYTES = 12 * 1024 * 1024
MAX_SIDE = 2400  # plenty for a label; bigger only costs upload and model time

_ids = itertools.count(1)


def photo_id_from_name(name: str) -> int | None:
    m = re.fullmatch(r"photo-(\d{1,9})\.jpe?g", name or "")
    return int(m.group(1)) if m else None


def normalise(data: bytes, max_side: int = MAX_SIDE) -> str | None:
    """Any image bytes -> upright JPEG base64, longest side at most ``max_side``. None if it isn't an image."""
    try:
        im = Image.open(io.BytesIO(data))
        im = ImageOps.exif_transpose(im).convert("RGB")
        if max(im.size) > max_side:
            s = max_side / max(im.size)
            im = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=90)
        return base64.b64encode(buf.getvalue()).decode()
    except Exception:
        return None


class StillPhotos:
    """Pairs photo requests with the photos the app sends back."""

    def __init__(self) -> None:
        self._waiting: dict[int, asyncio.Future] = {}

    def attach(self, room) -> None:
        room.register_byte_stream_handler(TOPIC_PHOTO, self._on_stream)

    def _on_stream(self, reader, participant_identity: str) -> None:
        asyncio.create_task(self._receive(reader))

    async def _receive(self, reader) -> None:
        pid = photo_id_from_name(getattr(reader.info, "name", ""))
        fut = self._waiting.get(pid) if pid is not None else None
        if fut is None or fut.done():  # nobody asked, or it came too late: drain and drop it
            try:
                await reader.aclose()
            except Exception:
                pass
            return
        chunks, size = [], 0
        try:
            async for chunk in reader:
                size += len(chunk)
                if size > MAX_BYTES:
                    log.warning("photo %s too large, dropped", pid)
                    await reader.aclose()
                    return
                chunks.append(chunk)
        except Exception:
            log.exception("photo %s failed to arrive", pid)
            return
        b64 = await asyncio.to_thread(normalise, b"".join(chunks))
        if b64 and not fut.done():
            fut.set_result(b64)

    async def request(self, publish, purpose: str, wait: float = WAIT_SECONDS) -> str | None:
        """Ask the app for a full-resolution photo; JPEG base64, or None if none arrived in time.

        ``publish`` is the agent's ``publish(topic, payload)``.
        """
        pid = next(_ids)
        fut = asyncio.get_running_loop().create_future()
        self._waiting[pid] = fut
        try:
            await publish(TOPIC_REQUEST, {"id": pid, "purpose": purpose})
            return await asyncio.wait_for(fut, timeout=wait)
        except (asyncio.TimeoutError, TimeoutError):
            log.info("no photo for %s within %.1f s; using the video frame", purpose, wait)
            return None
        finally:
            self._waiting.pop(pid, None)

    def deliver(self, pid: int, data: bytes) -> bool:
        """Hand over a photo directly (tests and non-LiveKit callers)."""
        fut = self._waiting.get(pid)
        b64 = normalise(data)
        if fut is None or fut.done() or not b64:
            return False
        fut.set_result(b64)
        return True
