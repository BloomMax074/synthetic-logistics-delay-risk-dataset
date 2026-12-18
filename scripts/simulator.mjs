import { createHash } from "node:crypto";
import { geodesicKm } from "./features.mjs";

export const CONFIG = {
  version: "trajectory_v1", featureVersion: "trajectory-v1", seed: 20261113,
  contracts: 6000, maxSnapshotIntervalHours: 6, shortTripIntervals: 8,
  modes: ["road", "sea", "air", "rail", "multimodal"],
  // These are explicit engineering assumptions, NOT measured transport statistics.
  speedKmh: { road: [35, 65], sea: [20, 35], air: [550, 780], rail: [30, 60] },
  routeFactor: { road: 1.35, sea: 1.25, air: 1.05, rail: 1.3 },
  handlingHours: { road: [0.4, 3], sea: [4, 16], air: [1, 4], rail: [1, 5] },
  deadlineFactor: [0.85, 1.45], legDisruptionProbability: 0.16,
  extraQueueProbability: 0.18, deletionProbability: 0.06,
  stages: [
    { name: "train", split: "train", count: 3600, from: "2024-01-01T00:00:00Z", days: 60 },
    { name: "selection", split: "validation", count: 600, from: "2024-06-01T00:00:00Z", days: 14 },
    { name: "calibration_fit", split: "validation", count: 300, from: "2024-10-01T00:00:00Z", days: 14 },
    { name: "calibration_check", split: "validation", count: 300, from: "2025-02-01T00:00:00Z", days: 14 },
    { name: "test", split: "test", count: 1200, from: "2025-06-01T00:00:00Z", days: 30 },
  ],
};
export const digest = value => createHash("sha256").update(String(value)).digest("hex");
export function random(seed) {
  let s = seed >>> 0;
  return () => { s += 0x6D2B79F5; let t = Math.imul(s ^ s >>> 15, 1 | s); t ^= t + Math.imul(t ^ t >>> 7, 61 | t); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const HOUR = 3600000, DAY = 24 * HOUR;
const iso = n => new Date(Math.round(n)).toISOString();
const sites = [
  ["Hải Phòng", 20.8651, 106.6838], ["Hà Nội", 21.0285, 105.8542],
  ["Đà Nẵng", 16.0544, 108.2022], ["TP. Hồ Chí Minh", 10.7626, 106.6601],
  ["Cần Thơ", 10.0452, 105.7469], ["Quảng Châu", 23.1291, 113.2644],
  ["Thượng Hải", 31.2304, 121.4737], ["Singapore", 1.3521, 103.8198], ["Bangkok", 13.7563, 100.5018],
].map(([address, lat, lng]) => ({ address, lat, lng }));
const corridors = {
  road: [[0, 1], [1, 2], [2, 3], [3, 4], [5, 1]],
  sea: [[0, 2], [0, 3], [0, 5], [3, 7], [6, 0]],
  air: [[1, 3], [1, 6], [3, 7], [2, 8]],
  rail: [[1, 2], [1, 3], [5, 1]],
  multimodal: [[5, 3], [6, 3], [0, 7]],
};
export function generateContract({ seed = CONFIG.seed, stage, index, creationMs, config = CONFIG }) {
  // Independent per-contract stream: changing train size cannot alter test trips.
  const key = `${seed}:${stage}:${index}`;
  const rng = random(parseInt(digest(key).slice(0, 8), 16));
  const uniform = (a, b) => a + rng() * (b - a);
  const pick = a => a[Math.floor(rng() * a.length)];
  const normal = () => Math.sqrt(-2 * Math.log(Math.max(rng(), 1e-12))) * Math.cos(2 * Math.PI * rng());
  const mode = pick(config.modes), pair = pick(corridors[mode]);
  const origin = { ...sites[pair[0]] }, destination = { ...sites[pair[1]] };
  const legCount = 2 + Math.floor(rng() * 3), nodes = [origin];
  for (let j = 1; j < legCount; j++) {
    const f = j / legCount, bend = Math.sin(Math.PI * f) * uniform(-0.12, 0.12);
    nodes.push({ address: `Kho trung chuyển ${j}`, lat: origin.lat + (destination.lat - origin.lat) * f + bend,
      lng: origin.lng + (destination.lng - origin.lng) * f - bend });
  }
  nodes.push(destination);
  const modes = Array.from({ length: legCount }, (_, i) => mode === "multimodal" ? (i === 0 || i === legCount - 1 ? "road" : "sea") : mode);
  const plannedLegs = modes.map((m, i) => ({ mode: m,
    travelHours: geodesicKm(nodes[i], nodes[i + 1]) * config.routeFactor[m] / uniform(...config.speedKmh[m]),
    handlingHours: uniform(...config.handlingHours[m]) }));
  const start = Math.round(creationMs + uniform(0.25, 18) * HOUR);
  const plannedHours = plannedLegs.reduce((s, p) => s + p.travelHours + p.handlingHours, 0) + 1;
  // Deadline is chosen before future duration shocks; no outcome quota/relabeling.
  const budgetHours = plannedHours * uniform(...config.deadlineFactor);
  const deadlineSeconds = Math.floor((start + budgetHours * HOUR) / 1000);
  const efficiency = Math.max(0.55, Math.min(2.8, Math.exp(normal() * 0.25)));
  const reportProbability = uniform(0.2, 0.95);
  const originReceived = start + Math.round(uniform(1, 60) * 1000);
  let cursor = start;
  const phases = [], candidates = [];
  const phase = (kind, from, to, hours, transportMode, eventType) => {
    const begin = cursor, end = begin + Math.max(0.01, hours) * HOUR;
    phases.push({ kind, begin: iso(begin), end: iso(end), from, to, transportMode });
    candidates.push({ at: begin, point: from, mode: transportMode, eventType });
    cursor = end;
    return { begin, end };
  };
  for (let i = 0; i < legCount; i++) {
    const p = plannedLegs[i], at = nodes[i];
    phase("handling", at, at, p.handlingHours * efficiency * uniform(0.6, 1.5), p.mode, "loading_started");
    candidates.push({ at: cursor - 1, point: at, mode: p.mode, eventType: "loading_completed" });
    if (rng() < config.extraQueueProbability) phase("queue", at, at, uniform(1, mode === "sea" ? 36 : 12), p.mode, "waiting");
    candidates.push({ at: cursor, point: at, mode: p.mode, eventType: i ? "warehouse_departed" : "departed" });
    const shock = rng() < config.legDisruptionProbability ? uniform(1.25, 2.4) : 1;
    const move = phase("moving", at, nodes[i + 1], p.travelHours * efficiency * uniform(0.75, 1.3) * shock, p.mode, "in_transit");
    for (let k = 0, count = Math.floor(rng() * 4); k < count; k++) {
      const f = uniform(0.05, 0.95);
      candidates.push({ at: move.begin + (move.end - move.begin) * f,
        point: { address: "Đang trên hành trình", lat: at.lat + (nodes[i + 1].lat - at.lat) * f, lng: at.lng + (nodes[i + 1].lng - at.lng) * f },
        mode: p.mode, eventType: "in_transit" });
    }
    candidates.push({ at: cursor, point: nodes[i + 1], mode: p.mode, eventType: i === legCount - 1 ? "arrived" : "warehouse_arrived" });
  }
  phase("handover", destination, destination, uniform(0.1, 2), modes.at(-1), "loading_started");
  const end = Math.round(cursor), id = `0x${digest(key).slice(0, 40)}`;
  const provider = `0x${digest(`provider:${index % 50}`).slice(0, 40)}`;
  const receiver = `0x${digest(`receiver:${index % 100}`).slice(0, 40)}`;
  const startHash = `0x${digest(`${key}:start`)}`, endHash = `0x${digest(`${key}:end`)}`;
  const points = [{ _id: digest(`${key}:point:0`).slice(0, 24), locationName: origin.address,
    note: "Bắt đầu giao hàng tại điểm nhận hàng", lat: origin.lat, lng: origin.lng,
    occurredAt: iso(start), timestamp: iso(originReceived), eventType: "in_transit", transportMode: mode,
    source: "start_origin", statusTxHash: startHash, reportedBy: provider }];
  let pointIndex = 1;
  for (const event of candidates.sort((a, b) => a.at - b.at)) {
    if (event.at <= originReceived || event.at >= end || rng() > reportProbability) continue;
    const timestamp = iso(event.at);
    points.push({ _id: digest(`${key}:point:${pointIndex++}`).slice(0, 24), lat: event.point.lat, lng: event.point.lng,
      locationName: event.point.address, eventType: event.eventType, transportMode: event.mode,
      note: "Cập nhật hành trình mô phỏng", timestamp, occurredAt: timestamp, source: "provider_update", reportedBy: provider });
  }
  const archived = [];
  const history = points.filter(p => {
    if (p.source === "start_origin" || rng() >= config.deletionProbability) return true;
    const received = +new Date(p.timestamp);
    archived.push({ ...p, deletedAt: iso(received + (end - received) * uniform(0.1, 0.9)), deletedBy: provider, deletionReason: "Mốc thử nghiệm được đính chính" });
    return false;
  });
  const confirmed = rng() < 0.9, confirmedAt = iso(end + uniform(0.05, 24) * HOUR);
  const contract = {
    contractAddress: id, client: `0x${digest(`client:${index % 100}`).slice(0, 40)}`, provider, receiver,
    amount: "1", penaltyAmount: "0.1", terms: "Dữ liệu mô phỏng, không phải giao dịch thật",
    createdOnChainAt: iso(creationMs), createdAt: iso(creationMs + 2000), createdBlockNumber: 1000 + index,
    origin, destination, transportMode: mode, deliveryDeadline: deadlineSeconds,
    inProgressAt: iso(start), transportStartedAt: iso(start), inProgressTxHash: startHash,
    completedAt: iso(end), deliveryOccurredAt: iso(end), completedTxHash: endHash,
    contractVersion: 2, chainSyncedAt: confirmedAt, updatedAt: confirmedAt,
    status: rng() < 0.5 ? 3 : 4, isLate: end > deadlineSeconds * 1000,
    dataSource: "simulation", deliveryConfirmationStatus: confirmed ? "confirmed" : "pending",
    ...(confirmed ? { deliveryConfirmedAt: confirmedAt, deliveryConfirmedBy: receiver } : {}),
    trackingHistory: history, trackingArchive: archived, transportAudit: [],
    transportRevision: points.length + archived.length,
  };
  const step = Math.max(0.25, Math.min(config.maxSnapshotIntervalHours, budgetHours / config.shortTripIntervals)) * HOUR;
  const snapshots = [];
  for (let at = start; at < Math.min(end, deadlineSeconds * 1000); at += step) snapshots.push(iso(at));
  return { contract, snapshots: [...new Set(snapshots)], latent: { contract_id: id, plannedHours, budgetHours, efficiency, reportProbability, phases } };
}

export function stageCreation(stage, index) {
  return +new Date(stage.from) + Math.floor((index + 0.25) / stage.count * stage.days * DAY);
}
