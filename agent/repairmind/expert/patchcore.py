"""PatchCore defect detector in plain PyTorch, so a detector can be trained and run without Anomalib.

PatchCore (Roth et al., 2022) learns what "good" looks like from photos of good units only:

1. A frozen ImageNet backbone (Wide ResNet-50) turns each photo into a grid of patch features (layers 2 and 3,
   smoothed over 3x3 neighbours, averaged down to ``DIM`` numbers each).
2. A small, representative subset of all good-patch features is kept as the memory bank (greedy coreset).
3. A new photo's patches are compared with the bank. A patch far from every good patch is anomalous. The image
   score is the largest patch distance, and the distances form the heatmap.

The backbone weights are not part of the detector folder (they are large and the same for every product): set
``RMX_WRN50_WEIGHTS`` to a ``wide_resnet50_2`` ImageNet state dict, or put ``backbone.pth`` in the detector folder.

Folder layout written by ``scripts/train_patchcore.py``::

    memory_bank.npy   float16 [N, DIM]
    meta.json         image size, layers, DIM, how it was trained
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import numpy as np
from PIL import Image

DIM = 1024
LAYERS = ("layer2", "layer3")
MEAN = (0.485, 0.456, 0.406)
STD = (0.229, 0.224, 0.225)


def backbone_path(folder: Path | None = None) -> Path:
    env = os.getenv("RMX_WRN50_WEIGHTS", "")
    if env:
        return Path(env)
    if folder is not None and (folder / "backbone.pth").exists():
        return folder / "backbone.pth"
    raise FileNotFoundError("PatchCore needs Wide ResNet-50 ImageNet weights: set RMX_WRN50_WEIGHTS "
                            "or put backbone.pth in the detector folder")


class Extractor:
    """Frozen backbone -> [patches, DIM] features for one or more images."""

    def __init__(self, weights: Path, image_size: int = 256, threads: int | None = None) -> None:
        import torch
        import torchvision

        if threads:
            torch.set_num_threads(threads)
        self.torch = torch
        self.size = image_size
        net = torchvision.models.wide_resnet50_2()
        net.load_state_dict(torch.load(weights, map_location="cpu", weights_only=True))
        net.eval()
        self.net = net
        self.mean = torch.tensor(MEAN).view(1, 3, 1, 1)
        self.std = torch.tensor(STD).view(1, 3, 1, 1)

    def tensor(self, images: list[Image.Image]):
        t = self.torch
        arr = np.stack([np.asarray(im.convert("RGB").resize((self.size, self.size), Image.BILINEAR), np.float32)
                        for im in images]) / 255.0
        x = t.from_numpy(arr).permute(0, 3, 1, 2)
        return (x - self.mean) / self.std

    def features(self, images: list[Image.Image]) -> tuple[np.ndarray, tuple[int, int]]:
        """Returns ([B * H * W, DIM] float32, (H, W)) with H = W = image_size / 8."""
        t = self.torch
        F = t.nn.functional
        with t.inference_mode():
            x = self.tensor(images)
            n = self.net
            x = n.maxpool(n.relu(n.bn1(n.conv1(x))))
            f1 = n.layer1(x)
            f2 = n.layer2(f1)
            f3 = n.layer3(f2)
            h, w = f2.shape[-2:]
            f2 = F.avg_pool2d(f2, 3, 1, 1)
            f3 = F.interpolate(F.avg_pool2d(f3, 3, 1, 1), size=(h, w), mode="bilinear", align_corners=False)
            feats = t.cat([f2, f3], 1)  # [B, 1536, h, w]
            b, c = feats.shape[:2]
            feats = feats.permute(0, 2, 3, 1).reshape(-1, c)
            feats = F.adaptive_avg_pool1d(feats.unsqueeze(1), DIM).squeeze(1)  # [B*h*w, DIM]
        return feats.numpy().astype(np.float32), (int(h), int(w))


def greedy_coreset(features: np.ndarray, n_keep: int, proj_dim: int = 128, seed: int = 0) -> np.ndarray:
    """Indices of a subset that covers the feature space (farthest-point sampling on a random projection)."""
    import torch

    n = features.shape[0]
    n_keep = max(1, min(n_keep, n))
    g = torch.Generator().manual_seed(seed)
    x = torch.from_numpy(features)
    proj = torch.randn(x.shape[1], proj_dim, generator=g) / proj_dim ** 0.5
    z = x @ proj
    zz = (z * z).sum(1)

    def sq_dist(i: int):  # squared distance of every point to point i: one matrix-vector product, ~13x cdist
        return (zz - 2 * (z @ z[i]) + zz[i]).clamp_min(0)

    chosen = [int(torch.randint(n, (1,), generator=g))]
    dist = sq_dist(chosen[-1])
    for _ in range(n_keep - 1):
        i = int(torch.argmax(dist))
        chosen.append(i)
        dist = torch.minimum(dist, sq_dist(i))
    return np.asarray(chosen, dtype=np.int64)


def nearest_distances(feats: np.ndarray, bank: np.ndarray, chunk: int = 4096) -> np.ndarray:
    import torch

    b = torch.from_numpy(bank.astype(np.float32))
    out = []
    for i in range(0, feats.shape[0], chunk):
        q = torch.from_numpy(feats[i:i + chunk])
        out.append(torch.cdist(q, b).min(dim=1).values.numpy())
    return np.concatenate(out)


def _smooth(m: np.ndarray, sigma: float = 4.0) -> np.ndarray:
    """Gaussian blur of a heatmap (PatchCore smooths the upsampled map with sigma 4)."""
    from PIL import ImageFilter

    lo, hi = float(m.min()), float(m.max())
    if hi <= lo:
        return m
    im = Image.fromarray(((m - lo) / (hi - lo) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(sigma))
    return np.asarray(im, np.float32) / 255 * (hi - lo) + lo


class PatchCoreBackend:
    """Detector backend: ``score(image) -> (score, heatmap)``. ``weights`` is the detector folder."""

    def __init__(self, folder: Path, image_size: int = 256) -> None:
        meta = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
        self.bank = np.load(folder / "memory_bank.npy").astype(np.float32)
        self.extractor = Extractor(backbone_path(folder), int(meta.get("image_size", image_size)))

    def score(self, image: Image.Image) -> tuple[float, np.ndarray | None]:
        feats, (h, w) = self.extractor.features([image])
        d = nearest_distances(feats, self.bank).reshape(h, w)
        heat = np.asarray(Image.fromarray(d).resize((self.extractor.size, self.extractor.size), Image.BILINEAR))
        return float(d.max()), _smooth(heat)
