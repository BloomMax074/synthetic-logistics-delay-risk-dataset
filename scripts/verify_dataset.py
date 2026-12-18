"""Check the release and each cohort. Python 3.11, standard library only."""
import csv
import hashlib
import math
import re
from collections import Counter
from datetime import datetime

from common import FEATURES, GEN, META, ROOT, SEEDS, TRAIN, dataset_path


def check(condition, message):
    if not condition:
        raise ValueError(message)


def read(path):
    with path.open(encoding="utf8", newline="") as stream:
        return list(csv.DictReader(stream))


def verify_files():
    manifest = META / "checksums.sha256"
    for line in manifest.read_text(encoding="utf8").splitlines():
        digest, name = line.split("  ", 1)
        path = (ROOT / name).resolve()
        check(path.is_relative_to(ROOT.resolve()), "Invalid manifest path")
        check(hashlib.sha256(path.read_bytes()).hexdigest() == digest,
              f"Checksum mismatch: {name}")
    dictionary = read(ROOT / "data_dictionary.csv")
    check([r["column"] for r in dictionary] == GEN["metadata"] + FEATURES, "Dictionary order")
    check([r["column"] for r in dictionary if r["role"] == "feature"] == FEATURES,
          "Feature roles")
    check(len(FEATURES) == len(set(FEATURES)) == 20, "Feature count")
    check(TRAIN["threshold"] == 0.65, "Unexpected decision threshold")
    check(len(read(ROOT / "results/test_metrics.csv")) == 40, "Missing archived results")


def verify_cohort(seed, all_ids):
    item = next(f for f in GEN["files"] if f["seed"] == seed)
    expected = [r for r in read(META / "split_counts.csv") if int(r["seed"]) == seed]
    roles = {(s["split"], s["name"] if s["split"] == "validation" else ""): s["name"]
             for s in GEN["config"]["stages"]}
    ids, times, weights, counts = {}, {}, Counter(), Counter()
    first, last = {}, {}
    with dataset_path(seed).open(encoding="utf8", newline="") as stream:
        rows = csv.DictReader(stream)
        check(rows.fieldnames == GEN["metadata"] + FEATURES, "CSV header mismatch")
        for row in rows:
            cid, t = row["contract_id"], row["as_of"]
            check(re.fullmatch(r"0x[0-9a-f]{40}", cid), "Invalid synthetic ID")
            role = roles[row["split"], row["validation_role"]]
            y = int(row["label"])
            check(y in (0, 1), "Invalid outcome")
            check(ids.setdefault(cid, (role, y)) == (role, y), "Role or label changed")
            check(t.endswith("Z") and datetime.fromisoformat(t) and t > times.get(cid, ""),
                  "Duplicate or unordered observation")
            times[cid] = t
            first[role] = min(first.get(role, t), t)
            last[role] = max(last.get(role, t), t)
            counts[role] += 1
            w = float(row["order_weight"])
            check(0 < w <= 1, "Invalid weight")
            weights[cid] += w
            check(float(row["days_until_deadline"]) > 0, "Not before deadline")
            for col in TRAIN["numeric"]:
                if row[col]:
                    check(math.isfinite(float(row[col])), "Invalid numeric value")
    check(all(math.isclose(w, 1, abs_tol=1e-10) for w in weights.values()), "Weight sums")
    check(len(ids) == item["contracts"] and sum(counts.values()) == item["snapshots"],
          "Cohort size mismatch")
    check(sum(y for _, y in ids.values()) == item["late_contracts"], "Late count")
    check(not all_ids.intersection(ids), "ID reused across seeds")
    all_ids.update(ids)
    previous = ""
    for stage, ref in zip(GEN["config"]["stages"], expected, strict=True):
        role = stage["name"]
        labels = [y for key, y in ids.values() if key == role]
        check(ref["split"] == role and len(labels) == stage["count"] == int(ref["contracts"])
              and sum(labels) == int(ref["late"]) and counts[role] == int(ref["snapshots"]),
              f"Counts differ for {seed} {role}")
        check(previous < first[role] == ref["first"] and last[role] == ref["last"],
              "Inconsistent observation windows")
        previous = last[role]
    print(f"{seed}: {len(ids):,} contracts, {sum(counts.values()):,} snapshots")
    return sum(counts.values())


if __name__ == "__main__":
    verify_files()
    all_ids = set()
    total = sum(verify_cohort(seed, all_ids) for seed in SEEDS)
    check((len(all_ids), total) == (30000, 316482), "Invalid release totals")
    print("PASS: checksums, schema, roles, labels, time order and weights.")
