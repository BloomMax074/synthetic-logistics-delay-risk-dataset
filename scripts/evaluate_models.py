"""Evaluate predictions and compare with the archived contract-weighted test scores."""
import ast
import json

import numpy as np
import pandas as pd
from sklearn.metrics import average_precision_score, confusion_matrix, roc_auc_score

from common import ROOT, SEEDS, TRAIN, arguments, dataset_path

METHODS = ["Majority", "Prior", "Remaining", "Rule", "TimeLR", "LR", "RF", "HGB"]
PROBABILITIES = {"Prior", "TimeLR", "LR", "RF", "HGB"}


def evaluate(seed, folder):
    df = pd.read_csv(folder / "test_predictions.csv")
    truth = pd.read_csv(dataset_path(seed), usecols=["contract_id", "as_of", "split",
                                                   "label", "order_weight"])
    truth = truth[truth.split == "test"].drop(columns="split").reset_index(drop=True)
    pd.testing.assert_frame_equal(df[truth.columns], truth, atol=1e-12, rtol=0)
    y, w = df.label.to_numpy(), df.order_weight.to_numpy()
    for method in METHODS:
        p = df[method].to_numpy()
        if not np.all((p >= 0) & (p <= 1)):
            raise ValueError(f"Invalid score: {method}")
        tn, fp, fn, tp = confusion_matrix(y, p >= TRAIN["threshold"], sample_weight=w,
                                          labels=[0, 1]).ravel()
        row = dict(seed=seed, method=method, contracts=truth.contract_id.nunique(),
                   rows=len(df), late_fraction=np.average(y, weights=w),
                   tn=tn, fp=fp, fn=fn, tp=tp, accuracy=(tp + tn) / w.sum(),
                   precision=tp / (tp + fp) if tp + fp else np.nan, recall=tp / (tp + fn),
                   fpr=fp / (fp + tn), f1=2 * tp / (2 * tp + fp + fn),
                   roc_auc=roc_auc_score(y, p, sample_weight=w),
                   ap=average_precision_score(y, p, sample_weight=w))
        if method in PROBABILITIES:
            bins = np.minimum((10 * p).astype(int), 9)
            row["brier"] = np.average((p - y) ** 2, weights=w)
            row["ece"] = np.abs(np.bincount(bins, weights=w * (p - y))).sum() / w.sum()
        yield row


def compare_selection(seed, folder):
    record = json.loads((folder / "decisions.json").read_text(encoding="utf8"))
    expected = pd.read_csv(ROOT / "results/selection.csv")
    for row in expected[expected.seed == seed].itertuples():
        model = record["models"][row.method]
        if (record["seed"] != seed or record["threshold"] != TRAIN["threshold"]
                or (record["winner"] == row.method) != row.winner
                or model["sigmoid"] != row.sigmoid
                or model["params"] != ast.literal_eval(row.params)):
            raise ValueError(f"Selection changed for {seed} {row.method}")
        for key in ("selection_ap", "raw_brier", "sigmoid_brier", "check_ap"):
            np.testing.assert_allclose(model[key], getattr(row, key), rtol=0, atol=1e-6,
                                       err_msg=f"{seed} {row.method} {key}")


def main():
    seeds, run = arguments(__doc__)
    scores = pd.DataFrame([row for seed in seeds for row in evaluate(seed, run / str(seed))])
    columns = ["seed", "method", "roc_auc", "ap", "brier", "f1"]
    print(scores[scores.method.isin(["LR", "RF", "HGB"])][columns].round(6).to_string(index=False))
    target = run / ("test_metrics.csv" if seeds == SEEDS else f"test_metrics_{seeds[0]}.csv")
    scores.to_csv(target, index=False)
    for seed in seeds:
        compare_selection(seed, run / str(seed))
    archived = pd.read_csv(ROOT / "results/test_metrics.csv")
    keys = ["seed", "method"]
    ref = archived[archived.seed.isin(seeds)].set_index(keys).sort_index()
    actual = scores.set_index(keys).sort_index()
    # Weighted counts are in contract units. Allow only small numerical differences.
    pd.testing.assert_frame_equal(actual[ref.columns], ref, check_dtype=False,
                                  atol=1e-6, rtol=0)
    if seeds == SEEDS:
        summary = scores.groupby("method")[["roc_auc", "ap", "brier", "f1"]].agg(["mean", "std"])
        print("\nTest scores over five seeds (sample SD)\n", summary.round(6).to_string())
    print(f"Verified selection and {len(scores)} test rows against results/ (atol=1e-6).")


if __name__ == "__main__":
    main()
