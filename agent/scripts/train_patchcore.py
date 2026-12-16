"""Train, calibrate and score a PatchCore defect detector (plain PyTorch, no Anomalib).

Two kinds of data:

    # VisA (CC BY 4.0, commercial use allowed with attribution): one category, its own train/test split
    python scripts/train_patchcore.py --visa /data/VisA --category pcb1 --out /models/visa-pcb1

    # Your own photos of one product, same layout as train_detector.py
    #   data/<id>/train/good/*.jpg   data/<id>/val/good/*.jpg   data/<id>/val/defect/<type>/*.jpg
    python scripts/train_patchcore.py --data data/my-product --out products/my-product/detector

Needs torch, torchvision and Wide ResNet-50 ImageNet weights (RMX_WRN50_WEIGHTS=/path/wide_resnet50.pth).

The labelled hold-out images are split in two (stratified, fixed seed): one half picks the thresholds, the other
half is only used to report how well the detector does on images it never saw. Thresholds follow the same rule as
train_detector.py (99% coverage on each side, an "uncertain" band between); if good and defective can't be
separated that way, the script says so and writes no detector config.
"""

from __future__ import annotations

import argparse
import csv
import json
import random
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from repairmind.expert import patchcore  # noqa: E402

IMG = {".jpg", ".jpeg", ".png", ".bmp", ".JPG"}


def pick_thresholds(good: np.ndarray, defect: np.ndarray, coverage: float = 0.99) -> tuple[float, float] | None:
    t_good = float(np.quantile(good, coverage))
    t_def = float(np.quantile(defect, 1 - coverage))
    if t_def <= t_good:
        return None
    return t_good, t_def


def auroc(good: np.ndarray, defect: np.ndarray) -> float:
    """Probability that a random defective image scores above a random good one (ties count half)."""
    g, d = np.asarray(good)[:, None], np.asarray(defect)[None, :]
    return float(((d > g).sum() + 0.5 * (d == g).sum()) / (g.size * d.size))


def best_f1_threshold(good: np.ndarray, defect: np.ndarray) -> float:
    best, best_t = -1.0, float(np.median(np.concatenate([good, defect])))
    for t in np.unique(np.concatenate([good, defect])):
        tp, fp = (defect >= t).sum(), (good >= t).sum()
        fn = (defect < t).sum()
        f1 = 2 * tp / max(1, 2 * tp + fp + fn)
        if f1 > best:
            best, best_t = f1, float(t)
    return best_t


def visa_split(root: Path, category: str, seed: int) -> tuple[list[Path], list[Path], list[Path], list[Path], list[Path]]:
    rows = list(csv.DictReader(open(root / "split_csv" / "1cls.csv", encoding="utf-8")))
    rows = [r for r in rows if r["object"] == category]
    train = [root / r["image"] for r in rows if r["split"] == "train" and r["label"] == "normal"]
    good = [root / r["image"] for r in rows if r["split"] == "test" and r["label"] == "normal"]
    bad = [root / r["image"] for r in rows if r["split"] == "test" and r["label"] == "anomaly"]
    rng = random.Random(seed)
    rng.shuffle(good)
    rng.shuffle(bad)
    return train, good[: len(good) // 2], bad[: len(bad) // 2], good[len(good) // 2:], bad[len(bad) // 2:]


def folder_split(root: Path, seed: int):
    files = lambda d: sorted(p for p in d.rglob("*") if p.suffix in IMG)  # noqa: E731
    train, good, bad = files(root / "train/good"), files(root / "val/good"), files(root / "val/defect")
    rng = random.Random(seed)
    rng.shuffle(good)
    rng.shuffle(bad)
    return train, good[: len(good) // 2], bad[: len(bad) // 2], good[len(good) // 2:], bad[len(bad) // 2:]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--visa", type=Path)
    ap.add_argument("--category", default="")
    ap.add_argument("--data", type=Path)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--image-size", type=int, default=256)
    ap.add_argument("--coreset", type=float, default=0.01, help="share of training patches kept in the bank")
    ap.add_argument("--patches-per-image", type=int, default=256, help="random patches per training image")
    ap.add_argument("--max-train", type=int, default=0)
    ap.add_argument("--batch", type=int, default=8)
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()

    if args.visa:
        train, val_g, val_d, test_g, test_d = visa_split(args.visa, args.category, args.seed)
        source = f"VisA {args.category} (CC BY 4.0, Amazon Science)"
    elif args.data:
        train, val_g, val_d, test_g, test_d = folder_split(args.data, args.seed)
        source = str(args.data)
    else:
        ap.error("give --visa and --category, or --data")
    if args.max_train:
        train = train[: args.max_train]
    if not train or not val_g or not val_d:
        print("Not enough images: need good training photos and labelled good and defective hold-out photos.")
        return 1
    print(f"train {len(train)} | thresholds on {len(val_g)} good + {len(val_d)} defective | "
          f"report on {len(test_g)} good + {len(test_d)} defective")

    ext = patchcore.Extractor(patchcore.backbone_path(), args.image_size)
    rng = np.random.default_rng(args.seed)
    t0 = time.time()
    keep = []
    for i in range(0, len(train), args.batch):
        imgs = [Image.open(p) for p in train[i:i + args.batch]]
        f, (h, w) = ext.features(imgs)
        per = h * w
        for j in range(len(imgs)):
            idx = rng.choice(per, size=min(args.patches_per_image, per), replace=False)
            keep.append(f[j * per:(j + 1) * per][idx])
        if (i // args.batch) % 20 == 0:
            print(f"  features {i + len(imgs)}/{len(train)}  {time.time() - t0:.0f} s", flush=True)
    feats = np.concatenate(keep)
    n_bank = max(1000, int(args.coreset * len(train) * h * w))
    t1 = time.time()
    bank = feats[patchcore.greedy_coreset(feats, n_bank, seed=args.seed)]
    print(f"memory bank {bank.shape[0]} patches (from {feats.shape[0]}) in {time.time() - t1:.0f} s")
    args.out.mkdir(parents=True, exist_ok=True)
    np.save(args.out / "memory_bank.npy", bank.astype(np.float16))
    meta = {"image_size": args.image_size, "layers": list(patchcore.LAYERS), "dim": patchcore.DIM,
            "backbone": "wide_resnet50_2 ImageNet", "source": source, "train_images": len(train),
            "bank_patches": int(bank.shape[0]), "seed": args.seed}
    (args.out / "meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")

    be = patchcore.PatchCoreBackend(args.out, args.image_size)
    be.extractor = ext
    times: list[float] = []

    def scores(paths: list[Path]) -> np.ndarray:
        out = []
        for p in paths:
            im = Image.open(p)
            s = time.perf_counter()
            out.append(be.score(im)[0])
            times.append(time.perf_counter() - s)
        return np.asarray(out)

    vg, vd, tg, td = scores(val_g), scores(val_d), scores(test_g), scores(test_d)
    report = {
        "source": source,
        "test_images": {"good": len(tg), "defective": len(td)},
        "image_auroc_test": round(auroc(tg, td), 4),
        "image_auroc_val": round(auroc(vg, vd), 4),
        "cpu_seconds_per_image_p50": round(float(np.median(times)), 3),
        "cpu_seconds_per_image_p95": round(float(np.quantile(times, 0.95)), 3),
    }
    t_f1 = best_f1_threshold(vg, vd)
    report["single_threshold_on_test"] = {
        "threshold": round(t_f1, 4),
        "good_passed_pct": round(100 * float((tg < t_f1).mean()), 1),
        "defects_caught_pct": round(100 * float((td >= t_f1).mean()), 1),
    }
    th = pick_thresholds(vg, vd)
    if th is None:
        report["two_thresholds"] = ("NOT SEPARABLE at 99% coverage on each side: the detector must not give verdicts "
                                    "on its own for this category; use it only as a hint, or collect more data.")
    else:
        g, d = th
        report["two_thresholds"] = {
            "threshold_good": round(g, 4), "threshold_defective": round(d, 4),
            "test_good_called_good_pct": round(100 * float((tg <= g).mean()), 1),
            "test_good_called_defective_pct": round(100 * float((tg >= d).mean()), 1),
            "test_defects_caught_pct": round(100 * float((td >= d).mean()), 1),
            "test_defects_called_good_pct": round(100 * float((td <= g).mean()), 1),
            "test_uncertain_pct": round(100 * float(np.concatenate([(tg > g) & (tg < d), (td > g) & (td < d)]).mean()), 1),
        }
    (args.out / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    if th is not None:
        print(f"\nPaste into product.yaml:\n\ndetector:\n  backend: patchcore\n  weights: {args.out}\n"
              f"  threshold_good: {th[0]:.4f}\n  threshold_defective: {th[1]:.4f}\n  image_size: {args.image_size}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
