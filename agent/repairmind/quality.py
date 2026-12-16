"""Is this camera frame good enough to send to a vision model?

A blurry, dark or blown-out frame costs a full model call (several seconds) and comes back "unclear" anyway, and
the user then waits again. This check takes a few milliseconds and catches the clearly bad frames first, so the
mechanic can ask for a steadier or brighter view straight away.

It is deliberately lenient: it only rejects frames that are clearly unusable. A frame that passes still goes to the
model, which makes the real judgement. Thresholds can be tuned with env vars; every result is recorded in the call
timings (sharpness, brightness, contrast), so they can be set from real calls.
"""

from __future__ import annotations

import base64
import io
import os
from dataclasses import dataclass

import numpy as np
from PIL import Image

WORK_WIDTH = 640  # blur is measured at this width: small enough to be fast, big enough to still see blur

# Variance of the Laplacian at WORK_WIDTH. Sharp phone photos are usually in the hundreds or thousands.
MIN_SHARPNESS = float(os.getenv("RMX_MIN_SHARPNESS", "20"))
# Mean brightness 0..255 and contrast (standard deviation). A dark frame is only rejected when it is ALSO flat,
# because a dark-but-detailed scene (black appliance, dark workshop) can still be read.
MAX_DARK_MEAN = float(os.getenv("RMX_MAX_DARK_MEAN", "28"))
MAX_BRIGHT_MEAN = float(os.getenv("RMX_MAX_BRIGHT_MEAN", "235"))
MIN_CONTRAST = float(os.getenv("RMX_MIN_CONTRAST", "12"))


@dataclass
class Quality:
    ok: bool
    problem: str  # "", "blurry", "dark", "bright", "unreadable"
    sharpness: float = 0.0
    brightness: float = 0.0
    contrast: float = 0.0

    def advice(self) -> str:
        return ADVICE.get(self.problem, "")

    def info(self) -> dict:
        return {"sharpness": round(self.sharpness, 1), "brightness": round(self.brightness, 1),
                "contrast": round(self.contrast, 1), "quality": self.problem or "ok"}


ADVICE = {
    "blurry": "The picture is too blurry to judge (camera moving or out of focus). Ask the user to hold the camera "
              "still, about a hand's width further back, and tap the screen to focus, then try again.",
    "dark": "The picture is too dark to judge. Ask the user to turn on a light or the phone's torch, then try again.",
    "bright": "The picture is washed out (too bright or glare). Ask the user to tilt the camera to avoid the glare "
              "or move out of direct light, then try again.",
    "unreadable": "The camera frame couldn't be read. Ask the user to point the camera at it again.",
}


def measure(gray: np.ndarray) -> Quality:
    """``gray``: 2-D array of 0..255 values."""
    a = np.asarray(gray, dtype=np.float32)
    if a.ndim != 2 or a.shape[0] < 3 or a.shape[1] < 3:
        return Quality(False, "unreadable")
    lap = 4 * a[1:-1, 1:-1] - a[:-2, 1:-1] - a[2:, 1:-1] - a[1:-1, :-2] - a[1:-1, 2:]
    sharp, mean, std = float(lap.var()), float(a.mean()), float(a.std())
    problem = ""
    if mean <= MAX_DARK_MEAN and std < MIN_CONTRAST:
        problem = "dark"
    elif mean >= MAX_BRIGHT_MEAN and std < MIN_CONTRAST:
        problem = "bright"
    elif sharp < MIN_SHARPNESS:
        problem = "blurry"
    return Quality(not problem, problem, sharp, mean, std)


def assess_image(image: Image.Image) -> Quality:
    g = image.convert("L")
    if g.width > WORK_WIDTH:
        g = g.resize((WORK_WIDTH, max(3, round(g.height * WORK_WIDTH / g.width))), Image.BILINEAR)
    return measure(np.asarray(g))


def assess_b64(jpeg_b64: str) -> Quality:
    try:
        return assess_image(Image.open(io.BytesIO(base64.b64decode(jpeg_b64))))
    except Exception:
        return Quality(False, "unreadable")
