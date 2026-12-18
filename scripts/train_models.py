"""Fit the nine candidate configurations and score held-out rows for each seed."""
import json
import os
for variable in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ.setdefault(variable, "4" if variable == "OMP_NUM_THREADS" else "1")

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss
from sklearn.pipeline import Pipeline, make_pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from common import FEATURES, GEN, TRAIN, arguments, dataset_path

FAMILIES = {"LR": LogisticRegression, "RF": RandomForestClassifier,
            "HGB": HistGradientBoostingClassifier}


def candidate(name, cls, seed, params):
    steps = [("impute", SimpleImputer(strategy="median", add_indicator=True,
                                      keep_empty_features=True))]
    if name == "LR":
        steps.append(("scale", StandardScaler()))
    prep = ColumnTransformer([
        ("numeric", Pipeline(steps), TRAIN["numeric"]),
        ("category", OneHotEncoder(handle_unknown="ignore", sparse_output=False),
         TRAIN["categorical"]),
    ], sparse_threshold=0)
    return Pipeline([("preprocess", prep), ("model", cls(random_state=seed, **params))])


def logit(p):
    eps = TRAIN["calibration"]["clip"]
    p = np.clip(p, eps, 1 - eps)
    return np.log(p / (1 - p)).reshape(-1, 1)


def baselines(train, test, weights, seed):
    prior = np.average(train.label, weights=train.order_weight)
    days = ["days_until_deadline"]
    model = make_pipeline(SimpleImputer(strategy="median"), StandardScaler(),
                          LogisticRegression(C=1., max_iter=2000, random_state=seed))
    model.fit(train[days], train.label, logisticregression__sample_weight=weights)
    elapsed = test.days_since_start
    total = elapsed + test.days_until_deadline
    u = (elapsed / total).clip(0, 1)
    r = test.remaining_distance_ratio.fillna(1 - u)
    stale = test.hours_since_last_update.fillna(24 * elapsed) > 6 * total
    rule = (.5 + .5 * (r + u - 1) + .15 * (test.last_event_type == "waiting")
            + .10 * stale).clip(0, 1)
    return dict(Majority=int(prior >= .5), Prior=prior, Remaining=u, Rule=rule,
                TimeLR=model.predict_proba(test[days])[:, 1])


def fit(seed, run):
    out = run / str(seed)
    out.mkdir(parents=True, exist_ok=False)
    frame = pd.read_csv(dataset_path(seed), low_memory=False)
    roles = frame.validation_role.fillna(frame.split)
    parts = {stage["name"]: frame.loc[roles == stage["name"]] for stage in GEN["config"]["stages"]}
    tr, sel = parts["train"], parts["selection"]
    cf, check = parts["calibration_fit"], parts["calibration_check"]
    weights = (tr.order_weight / tr.order_weight.mean()).to_numpy()
    selected, decisions, trials = {}, {}, []
    for name, cls in FAMILIES.items():
        highest = -1
        for params in TRAIN["grids"][cls.__name__]:
            model = candidate(name, cls, seed, params)
            model.fit(tr[FEATURES], tr.label, model__sample_weight=weights)
            scores = model.predict_proba(sel[FEATURES])[:, 1]
            ap = average_precision_score(sel.label, scores, sample_weight=sel.order_weight)
            trials.append(dict(method=name, params=params, selection_ap=float(ap)))
            if ap > highest:
                highest, best, config = ap, model, params
        cal = TRAIN["calibration"]
        sigmoid = LogisticRegression(C=cal["C"], max_iter=cal["max_iter"], random_state=seed)
        sigmoid.fit(logit(best.predict_proba(cf[FEATURES])[:, 1]), cf.label,
                    sample_weight=cf.order_weight)
        raw = best.predict_proba(check[FEATURES])[:, 1]
        adjusted = sigmoid.predict_proba(logit(raw))[:, 1]
        raw_bs, cal_bs = [brier_score_loss(check.label, p, sample_weight=check.order_weight)
                          for p in (raw, adjusted)]
        use = bool(cal_bs < raw_bs)
        score = average_precision_score(check.label, adjusted if use else raw,
                                        sample_weight=check.order_weight)
        decisions[name] = dict(params=config, selection_ap=float(highest), raw_brier=float(raw_bs),
                               sigmoid_brier=float(cal_bs), sigmoid=use, check_ap=float(score))
        selected[name] = best, sigmoid if use else None
        print(f"{seed} {name}: check AP={score:.6f}, sigmoid={use}", flush=True)

    winner = max(decisions, key=lambda name: decisions[name]["check_ap"])
    record = dict(seed=seed, threshold=TRAIN["threshold"], winner=winner,
                  models=decisions, candidates=trials)
    (out / "decisions.json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf8")
    # Only after freezing all decisions do we score the test partition.
    test = parts["test"]
    output = test[["contract_id", "as_of", "label", "order_weight"]].copy()
    for key, value in baselines(tr, test, weights, seed).items():
        output[key] = value
    for name, (model, calibrator) in selected.items():
        p = model.predict_proba(test[FEATURES])[:, 1]
        output[name] = p if calibrator is None else calibrator.predict_proba(logit(p))[:, 1]
    output.to_csv(out / "test_predictions.csv", index=False, mode="x")
    print(f"{seed}: selected {winner}, {len(test)} test snapshots", flush=True)


if __name__ == "__main__":
    seeds, run = arguments(__doc__)
    for seed in seeds:
        if (run / str(seed)).exists():
            raise SystemExit(f"{seed} already exists. Choose a fresh --run name.")
    for seed in seeds:
        fit(seed, run)
