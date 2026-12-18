# Synthetic Logistics Contract Dataset for Late Delivery Risk Prediction in Blockchain-Based Systems

**Version 1.0** · [Tiếng Việt](README.vi.md) · [Dataset guide (PDF)](dataset_description.pdf) · [Bilingual data dictionary](data_dictionary.csv)

At a given point in transit, how likely is a logistics contract to record completion after its deadline? This dataset contains **316,482 observations of 30,000 simulated contracts**. The prediction uses only information available at the observation time. Each contract has one final outcome shared by all its rows.

## Which file should I use?

Start with the original experiment to reproduce the model used by the system. Use all five files separately to study how the results vary across simulation runs. **Do not concatenate the files for the published comparison.**

| CSV by random seed | Experiment | Contracts | Observations | Late contracts |
|---|---|---:|---:|---:|
| [20261113](data/dataset_20261113.csv) | Original | 6,000 | 63,132 | 3,576 |
| [26000001](data/dataset_26000001.csv) | Replication 1 | 6,000 | 63,613 | 3,567 |
| [26000002](data/dataset_26000002.csv) | Replication 2 | 6,000 | 63,531 | 3,507 |
| [26000003](data/dataset_26000003.csv) | Replication 3 | 6,000 | 63,094 | 3,484 |
| [26000004](data/dataset_26000004.csv) | Replication 4 | 6,000 | 63,112 | 3,592 |
| **Total** | | **30,000** | **316,482** | **17,726** |

All five runs use the same simulator. It sets a deadline from planned transport and handling times, then simulates execution, disruptions, delays and position reports. It covers road, sea, air, rail and multimodal transport. The [generation protocol](metadata/generation_protocol.json) records the parameters, stage dates and seed selection. See the [simulator](scripts/simulator.mjs) and [feature definitions](scripts/features.mjs) for the exact rules.

**Scope.** All simulated contracts eventually complete. These data exclude the separate 50-contract Sepolia experiment, customer shipments and live blockchain records. Variation across seeds measures stability under shared assumptions. It cannot establish accuracy on commercial shipments, the effect of an alert on delivery, or the costs of false alarms.

## How to read a row

The CSV files are UTF-8 with comma delimiters and a header. Each row has 26 fields.

- `contract_id` and `as_of` jointly identify a snapshot. The ID is a synthetic digest formatted like an address. Times are UTC. Observation starts at transport start, repeats every eighth of the promised duration (bounded between 15 minutes and 6 hours) and stops strictly before completion or the deadline, whichever comes first.
- `label` is 1 if completion occurs strictly after the deadline. Completion exactly at the deadline counts as 0. Count distinct contracts when estimating the fraction that finish late.
- `order_weight` equals one divided by the contract's observation count. A contract with ten observations contributes 0.1 per row. Its eventual observation count depends on future events, so use this column only as a weight.
- `split` and `validation_role` assign the experimental partitions. Preserve these assignments and keep every observation of a contract together.
- The remaining 17 numeric and 3 categorical fields are model inputs. Blank numeric fields indicate missing measurements. `none` and `no_update` are explicit categories. See [column counts and categories](metadata/column_profile.csv).

### Chronological partitions

| `split` | `validation_role` | Contracts per file | Purpose |
|---|---|---:|---|
| train | | 3,600 | Fit preprocessing and candidate models |
| validation | selection | 600 | Choose a configuration per model family |
| validation | calibration_fit | 300 | Fit sigmoid calibration |
| validation | calibration_check | 300 | Decide whether to calibrate and select a family |
| test | | 1,200 | Evaluate the frozen decisions |

[Counts and observation windows](metadata/split_counts.csv) lists each stage by seed. In that table the three validation stages appear under their role names.

## Reproduce the experiments

Run the commands from the directory containing this README. The reference environment used Python 3.11.0. The integrity check uses only the Python standard library.

```sh
python scripts/verify_dataset.py
```

This checks the [SHA-256 manifest](metadata/checksums.sha256), schema, counts, partition boundaries, label consistency and weights. Preserve the original line endings. Editing a distributed file changes its checksum.

For training, create a virtual environment with `python -m venv .venv`. Activate it with `.\.venv\Scripts\Activate.ps1` in PowerShell or `source .venv/bin/activate` in Bash. Then run the following commands.

```sh
python -m pip install -r requirements.txt
python scripts/train_models.py
python scripts/evaluate_models.py
```

By default the scripts process all five files independently. For just the original experiment, use the same options on both commands.

```sh
python scripts/train_models.py --seed 20261113 --run original
python scripts/evaluate_models.py --seed 20261113 --run original
```

Training writes `decisions.json` and `test_predictions.csv` per seed under `.work/<run>/`. The default run name is `reproduction`. Choose a fresh `--run` name for each retraining. Evaluation writes a metrics CSV there and checks the selected configurations, calibration decisions and scores against the archived tables with absolute tolerance `1e-6`. The scripts do not deploy or export model binaries.

### Optional regeneration

Node.js 22.21.0 was used to regenerate the data. No npm packages, wallet or database are required. The first command computes and verifies the hashes in memory. The second also writes a separate copy of one file under `.work/regenerated/` and refuses to overwrite it.

```sh
node scripts/generate_dataset.mjs
node scripts/generate_dataset.mjs 20261113 --write
```

## Reference results

The [training protocol](metadata/training_protocol.json) lists the inputs, preprocessing, nine configurations and five baselines. Training weights have mean one. Within each family, the highest weighted average precision (AP) on `selection` determines the configuration. Sigmoid calibration is retained only when it lowers the weighted Brier score on `calibration_check`. The family with the highest AP on that partition is selected. HGB was selected in all five runs. The deployed model came from the original run and used its raw probabilities.

The alert rule is **score ≥ 0.65**. The original test was re-evaluated retrospectively at this threshold. The threshold was fixed before the four replications. ROC AUC and AP summarize ranking. Brier measures probability error. F1 depends on the threshold.

| Model | ROC AUC | AP | Brier | F1 at 0.65 |
|---|---:|---:|---:|---:|
| Logistic regression (LR) | 0.7683 ± 0.0072 | 0.8106 ± 0.0098 | 0.1906 ± 0.0024 | 0.6988 ± 0.0128 |
| Random forest (RF) | 0.8146 ± 0.0062 | 0.8514 ± 0.0050 | 0.1721 ± 0.0027 | 0.7134 ± 0.0206 |
| Histogram-based gradient boosting (HGB) | 0.8427 ± 0.0044 | 0.8822 ± 0.0052 | 0.1579 ± 0.0023 | 0.7401 ± 0.0087 |

Each entry is the mean ± sample standard deviation of five test scores. The metrics weight observations so each contract contributes equally. Confusion matrix entries may be fractional. These scores assess repeated predictions during transit. They do not measure time to first alert.

On the original test, HGB achieved AP 0.8858 and F1 0.7455. Always predicting late gave F1 0.7461 but flagged every on-time contract. Interpret F1 together with precision, recall and the false positive rate.

- [Selection](results/selection.csv) records the 15 model decisions. Brier scores and `check_ap` refer to `calibration_check`.
- [Test metrics](results/test_metrics.csv) lists eight methods per seed. Brier and expected calibration error (ECE, ten equal-width bins) apply only to probability estimates. Precision is blank when no alert is issued.
- [Summary](results/summary.csv) reports the mean, sample standard deviation, minimum and maximum for each defined metric across seeds.

## Citation and rights

> *Synthetic Logistics Contract Dataset for Late Delivery Risk Prediction in Blockchain-Based Systems*. Version 1.0 [Dataset].

When citing, append the permanent link to the exact repository commit used. Identify the seed if reporting one experiment.

All rights reserved. No open license is granted for the compilation, documentation or code. See the [rights notice](LICENSE).
