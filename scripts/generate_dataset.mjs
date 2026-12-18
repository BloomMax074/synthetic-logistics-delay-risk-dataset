/**
 * Recompute the released snapshots without a database, network or npm packages.
 * Default: verify the bytes in memory. --write also saves new, local-only copies.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG, generateContract, stageCreation } from "./simulator.mjs";
import { buildTrajectoryFeatures, completedDelayLabel, NUMERIC_FEATURES, CATEGORICAL_FEATURES } from "./features.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const protocol = JSON.parse(readFileSync(join(root, "metadata/generation_protocol.json"), "utf8"));
const features = [...NUMERIC_FEATURES, ...CATEGORICAL_FEATURES];
const args = process.argv.slice(2);
const write = args.includes("--write");
const positional = args.filter(arg => arg !== "--write");
if (positional.length > 1 || (positional.length && !protocol.seeds.includes(Number(positional[0])))) {
  throw new Error("Usage: node scripts/generate_dataset.mjs [seed] [--write]");
}
assert.deepEqual(CONFIG, protocol.config);
const selected = protocol.files.filter(file => !positional.length || file.seed === Number(positional[0]));
const dir = join(root, ".work", "regenerated");
if (write) mkdirSync(dir, { recursive: true });
for (const file of selected) {
  const { seed } = file;
  const ids = new Set();
  const lines = [[...protocol.metadata, ...features].join(",")];
  let late = 0;
  for (const [stageIndex, stage] of CONFIG.stages.entries()) {
    const next = CONFIG.stages[stageIndex + 1];
    for (let i = 0; i < stage.count; i++) {
      const { contract, snapshots } = generateContract({
        seed, stage: stage.name, index: i, creationMs: stageCreation(stage, i),
      });
      const label = completedDelayLabel(contract);
      assert(label !== null && snapshots.length > 0 && !ids.has(contract.contractAddress));
      ids.add(contract.contractAddress);
      late += label;
      if (next) {
        const lastKnown = Math.max(Date.parse(contract.completedAt), Date.parse(contract.chainSyncedAt),
                                   contract.deliveryDeadline * 1000);
        assert(lastKnown < Date.parse(next.from), "Overlapping outcome windows");
      }
      const role = stage.split === "validation" ? stage.name : "";
      for (const at of snapshots) {
        const result = buildTrajectoryFeatures(contract, at);
        assert.equal(result.availability, "ready");
        const row = [contract.contractAddress, at, stage.split, role, label,
                     1 / snapshots.length, ...features.map(key => result.features[key])];
        // All values are numbers, fixed tokens or timestamps. Null becomes an empty field.
        lines.push(row.join(","));
      }
    }
  }
  assert.equal(late, file.late_contracts);
  assert.equal(ids.size, file.contracts);
  assert.equal(lines.length - 1, file.snapshots);
  const bytes = Buffer.from(lines.join("\n") + "\n");
  assert.equal(createHash("sha256").update(bytes).digest("hex"), file.sha256,
               "CSV differs from release. Check Node.js version and platform.");
  if (write) writeFileSync(join(dir, "dataset_" + seed + ".csv"), bytes, { flag: "wx" });
  console.log(seed, ids.size, "contracts,", lines.length - 1, "snapshots. SHA-256 matches.");
}
