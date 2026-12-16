"""The quick frame check that runs before any vision model call."""

import base64
import io
import time

import numpy as np
from PIL import Image, ImageEnhance, ImageFilter

from repairmind import quality


def scene(w=1280, h=720, seed=3) -> Image.Image:
    """A detailed, well-lit test scene: shapes, edges and some texture, like a device on a bench."""
    rng = np.random.default_rng(seed)
    a = np.full((h, w), 120, np.float32)
    for _ in range(60):
        x, y = rng.integers(0, w - 80), rng.integers(0, h - 80)
        a[y:y + rng.integers(10, 80), x:x + rng.integers(10, 80)] = rng.integers(20, 230)
    a += rng.normal(0, 4, a.shape)
    return Image.fromarray(a.clip(0, 255).astype(np.uint8)).convert("RGB")


def b64(im: Image.Image) -> str:
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=85)
    return base64.b64encode(buf.getvalue()).decode()


def test_a_sharp_well_lit_frame_passes():
    q = quality.assess_b64(b64(scene()))
    assert q.ok and q.problem == "" and q.sharpness > quality.MIN_SHARPNESS * 2


def test_a_mildly_soft_frame_still_passes():
    # lenient on purpose: the model makes the real call
    assert quality.assess_image(scene().filter(ImageFilter.GaussianBlur(1))).ok


def test_a_motion_blurred_frame_is_caught():
    q = quality.assess_image(scene().filter(ImageFilter.GaussianBlur(8)))
    assert not q.ok and q.problem == "blurry" and "still" in q.advice()


def test_a_dark_frame_is_caught_but_a_dark_detailed_one_is_not():
    dark = quality.assess_image(ImageEnhance.Brightness(scene()).enhance(0.08))
    assert dark.problem == "dark" and "light" in dark.advice()
    # a black appliance in a dim room: low mean, but plenty of detail
    rng = np.random.default_rng(1)
    dim = (rng.random((720, 1280)) * 60).astype(np.uint8)
    assert quality.assess_image(Image.fromarray(dim)).ok


def test_a_washed_out_frame_is_caught():
    q = quality.assess_image(Image.new("L", (1280, 720), 250))
    assert q.problem == "bright"


def test_garbage_is_unreadable_not_a_crash():
    assert quality.assess_b64("not an image").problem == "unreadable"


def test_it_is_fast():
    frame = b64(scene())
    start = time.perf_counter()
    for _ in range(5):
        quality.assess_b64(frame)
    assert (time.perf_counter() - start) / 5 < 0.05  # well under one model round trip
