"""PatchCore pieces that don't need the backbone weights: coreset, distances, scoring maths, config."""

import importlib.util
import sys
from pathlib import Path

import numpy as np
import pytest

from repairmind.expert.products import Detector

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
spec = importlib.util.spec_from_file_location("train_patchcore", Path(__file__).resolve().parents[1] / "scripts" / "train_patchcore.py")


def test_patchcore_is_a_valid_detector_backend():
    d = Detector(backend="patchcore", weights="detector", threshold_good=10, threshold_defective=20)
    assert d.backend == "patchcore"


def test_auroc_and_thresholds():
    torch = pytest.importorskip("torch")  # noqa: F841  (the script imports the torch-based module)
    tp = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tp)
    assert tp.auroc(np.array([1, 2, 3]), np.array([4, 5])) == 1.0
    assert tp.auroc(np.array([1, 2]), np.array([1, 2])) == 0.5
    good, bad = np.linspace(0, 1, 100), np.linspace(2, 3, 100)
    g, d = tp.pick_thresholds(good, bad)
    assert 0.98 < g < 1.0 and 2.0 < d < 2.02
    assert tp.pick_thresholds(good, good) is None  # overlapping: refuse


def test_coreset_covers_every_cluster_and_distances_are_right():
    pytest.importorskip("torch")
    from repairmind.expert import patchcore

    rng = np.random.default_rng(0)
    centres = rng.normal(0, 50, (5, 16)).astype(np.float32)
    pts = np.concatenate([c + rng.normal(0, 0.1, (200, 16)).astype(np.float32) for c in centres])
    idx = patchcore.greedy_coreset(pts, 5, proj_dim=8)
    labels = {int(i) // 200 for i in idx}
    assert labels == {0, 1, 2, 3, 4}  # farthest-point sampling picks one per cluster
    d = patchcore.nearest_distances(np.zeros((1, 16), np.float32), pts[idx])
    assert np.isclose(d[0], np.linalg.norm(pts[idx], axis=1).min(), rtol=1e-4)
