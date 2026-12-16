"""Train and score a normal-sound model for one machine type (MIMII DG / DCASE layout, or your own recordings).

    # MIMII DG (CC BY 4.0), one machine type unzipped from dev_<machine>.zip
    python scripts/train_sound.py --data /data/mimii_dg/dev_data/fan --out /models/sound-fan

Folder layout: train/*.wav are recordings of NORMAL machines; test/*.wav are labelled by name, "_normal_" or
"_anomaly_" (the DCASE naming, e.g. section_00_source_test_anomaly_0003_...wav). Your own recordings can follow
the same names. 16-bit PCM WAV, any sample rate (resampled to 16 kHz).

As with the image detector, the labelled test clips are split in half: one half picks the two thresholds (99%
coverage on each side), the other half is only used to report. If normal and abnormal can't be separated that
way, the script says so: the model can then be used only as a hint, not for verdicts.
"""

from __future__ import annotations

import argparse
import json
import random
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from repairmind import sound  # noqa: E402


def pick_thresholds(good: np.ndarray, bad: np.ndarray, coverage: float = 0.99):
    g, b = float(np.quantile(good, coverage)), float(np.quantile(bad, 1 - coverage))
    return (g, b) if b > g else None


def auroc(good: np.ndarray, bad: np.ndarray) -> float:
    g, d = np.asarray(good)[:, None], np.asarray(bad)[None, :]
    return float(((d > g).sum() + 0.5 * (d == g).sum()) / (g.size * d.size))


def features(paths: list[Path]) -> np.ndarray:
    out = []
    for i, p in enumerate(paths):
        x, rate = sound.read_wav(p)
        out.append(sound.clip_features(x, rate))
        if i % 200 == 0:
            print(f"  {i}/{len(paths)}", flush=True)
    return np.stack(out)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()
    train = sorted((args.data / "train").glob("*.wav"))
    test = sorted((args.data / "test").glob("*.wav"))
    good = [p for p in test if "_normal_" in p.name]
    bad = [p for p in test if "_anomaly_" in p.name]
    if not train or not good or not bad:
        print("Need train/*.wav (normal) and labelled test/*.wav (_normal_ and _anomaly_).")
        return 1
    rng = random.Random(args.seed)
    rng.shuffle(good)
    rng.shuffle(bad)
    vg, vb, tg, tb = good[: len(good) // 2], bad[: len(bad) // 2], good[len(good) // 2:], bad[len(bad) // 2:]
    print(f"train {len(train)} | thresholds on {len(vg)}+{len(vb)} | report on {len(tg)}+{len(tb)}")
    t0 = time.time()
    model = sound.SoundModel.fit(features(train), machine=args.data.name)
    sc = lambda ps: np.array([model.score(f) for f in features(ps)])  # noqa: E731
    svg, svb, stg, stb = sc(vg), sc(vb), sc(tg), sc(tb)
    report = {"machine": args.data.name, "train_clips": len(train), "auroc_test": round(auroc(stg, stb), 4),
              "auroc_val": round(auroc(svg, svb), 4), "seconds": round(time.time() - t0)}
    th = pick_thresholds(svg, svb)
    if th is None:
        report["two_thresholds"] = "NOT SEPARABLE at 99% coverage: use only as a hint, never for verdicts."
        model.threshold_good, model.threshold_defective = float("-inf"), float("inf")  # every verdict "uncertain"
    else:
        model.threshold_good, model.threshold_defective = th
        report["two_thresholds"] = {
            "threshold_good": round(th[0], 3), "threshold_defective": round(th[1], 3),
            "test_normal_called_normal_pct": round(100 * float((stg <= th[0]).mean()), 1),
            "test_normal_called_abnormal_pct": round(100 * float((stg >= th[1]).mean()), 1),
            "test_abnormal_caught_pct": round(100 * float((stb >= th[1]).mean()), 1),
        }
    model.save(args.out, report)
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
