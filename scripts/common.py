"""Shared paths, configuration and integrity checks for the five released cohorts."""
import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
META = ROOT / "metadata"
GEN = json.loads((META / "generation_protocol.json").read_text(encoding="utf8"))
TRAIN = json.loads((META / "training_protocol.json").read_text(encoding="utf8"))
FEATURES = TRAIN["numeric"] + TRAIN["categorical"]
SEEDS = GEN["seeds"]


def arguments(description):
    parser = argparse.ArgumentParser(description=description)
    parser.add_argument("--seed", type=int, choices=SEEDS, help="Default: all five seeds")
    parser.add_argument("--run", default="reproduction", help="Run name inside .work/")
    args = parser.parse_args()
    if not args.run.isidentifier():
        parser.error("Use a simple run name, e.g. trial_2")
    return ([args.seed] if args.seed else SEEDS), ROOT / ".work" / args.run


def dataset_path(seed):
    item = next(item for item in GEN["files"] if item["seed"] == seed)
    path = ROOT / item["file"]
    if hashlib.sha256(path.read_bytes()).hexdigest() != item["sha256"]:
        raise ValueError(f"SHA-256 mismatch for {path.name}. Use the original CSV.")
    return path
