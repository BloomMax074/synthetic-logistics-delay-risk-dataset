export const TRANSPORT_MODES = ["road", "sea", "air", "rail", "multimodal"];
export const TRANSPORT_EVENTS = ["arrived", "departed", "warehouse_arrived", "warehouse_departed", "in_transit", "loading_started", "loading_completed", "waiting", "position_update"];

// Explicit timezone is mandatory. Never let Date silently normalize invalid days
// or 24:00, or interpret a browser/server-local timestamp as UTC.
export function parseTransportTimestamp(value) {
  if (typeof value !== "string") throw new Error("Thời gian phải là ISO 8601 có múi giờ");
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(\.\d{1,3})?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/);
  if (!m) throw new Error("Thời gian phải là ISO 8601 có múi giờ và giờ hợp lệ");
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  const calendar = new Date(`${day}T00:00:00Z`);
  const result = new Date(value);
  if (!Number.isFinite(+calendar) || calendar.toISOString().slice(0, 10) !== day || !Number.isFinite(+result)) throw new Error("Ngày không tồn tại");
  return result;
}

export const FEATURE_VERSION = "trajectory-v1";
export const NUMERIC_FEATURES = [
  "days_until_deadline", "days_since_start", "days_since_creation",
  "origin_to_destination_km", "last_report_to_destination_km", "remaining_distance_ratio",
  "has_known_position", "provider_update_count", "warehouse_arrival_count", "warehouse_departure_count",
  "loading_completed_count", "waiting_update_count", "updates_last_24h", "hours_since_last_update",
  "last_reported_displacement_km", "total_reported_displacement_km", "hours_between_last_updates",
];
export const CATEGORICAL_FEATURES = ["last_event_type", "current_transport_mode", "last_location_source"];
const HOUR = 3600000, DAY = 24 * HOUR;
const stamp = value => parseTransportTimestamp(value instanceof Date && Number.isFinite(+value) ? value.toISOString() : value);
const coords = p => p && typeof p.lat === "number" && Number.isFinite(p.lat) && Math.abs(p.lat) <= 90
  && typeof p.lng === "number" && Number.isFinite(p.lng) && Math.abs(p.lng) <= 180;
const proof = h => typeof h === "string" && /^0x[0-9a-f]{64}$/i.test(h);
const round = n => n == null ? null : Math.round(n * 1e6) / 1e6;

// Great-circle distance between reported points. Never road distance, vehicle
// speed, real distance traveled, or a certified percentage of progress.
export function geodesicKm(a, b) {
  if (!coords(a) || !coords(b)) throw new TypeError("Invalid coordinates");
  const rad = n => n * Math.PI / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 6371.0088 * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

export function buildTrajectoryFeatures(contract, asOf) {
  const unavailable = (availability, reason) => ({ featureVersion: FEATURE_VERSION, availability, features: null, ...(reason ? { reason } : {}) });
  try {
    const at = stamp(asOf);
    if (contract.status === 5) return unavailable("cancelled"); // cancellation timestamps are not stored
    const created = stamp(contract.createdOnChainAt), start = stamp(contract.inProgressAt);
    if (!proof(contract.inProgressTxHash) || +stamp(contract.transportStartedAt) !== +start
      || created > start || !coords(contract.origin) || !coords(contract.destination)
      || !TRANSPORT_MODES.includes(contract.transportMode)) return unavailable("invalid_contract_data");
    if (typeof contract.deliveryDeadline !== "number" || !Number.isSafeInteger(contract.deliveryDeadline) || contract.deliveryDeadline <= 0) return unavailable("invalid_contract_data");
    const deadline = new Date(contract.deliveryDeadline * 1000);
    if (!Number.isFinite(+deadline) || deadline <= start) return unavailable("invalid_contract_data");
    if (at < start) return unavailable("not_started");
    // Final completion only defines the at-risk observation window, never a feature.
    if (contract.completedAt != null && stamp(contract.completedAt) <= at) return unavailable("finished");
    if (at >= deadline) return unavailable(+at === +deadline ? "due_now" : "overdue");
    if (!Array.isArray(contract.trackingHistory ?? []) || !Array.isArray(contract.trackingArchive ?? [])) return unavailable("invalid_history");
    const observed = [], ids = new Set();
    for (const [archived, points] of [[false, contract.trackingHistory || []], [true, contract.trackingArchive || []]]) {
      for (const p of points) {
        const received = stamp(p?.timestamp);
        if (received > at) continue; // do not inspect future event values
        const deleted = archived ? stamp(p.deletedAt) : null;
        if (deleted && deleted < received) return unavailable("invalid_history", "deletion_before_receipt");
        if (deleted && deleted <= at) continue;
        const occurred = stamp(p.occurredAt), id = p._id == null ? "" : String(p._id);
        if (!id || ids.has(id) || !coords(p) || occurred > received || occurred < start
          || !TRANSPORT_EVENTS.includes(p.eventType) || !TRANSPORT_MODES.includes(p.transportMode)) return unavailable("invalid_history");
        if (p.source === "provider_update") {
          if (+occurred !== +received) return unavailable("invalid_history", "automatic_time_mismatch");
        } else if (p.source === "start_origin") {
          if (+occurred !== +start || p.lat !== contract.origin.lat || p.lng !== contract.origin.lng
            || p.statusTxHash?.toLowerCase() !== contract.inProgressTxHash.toLowerCase()) return unavailable("invalid_history", "invalid_departure");
        } else return unavailable("unsupported_legacy_checkpoint");
        ids.add(id); observed.push({ ...(p.toObject ? p.toObject() : p), id, occurred, received });
      }
    }
    observed.sort((a, b) => +a.occurred - +b.occurred
      || Number(b.source === "start_origin") - Number(a.source === "start_origin") || a.id.localeCompare(b.id));
    const last = observed.at(-1), previous = observed.at(-2);
    const updates = observed.filter(p => p.source === "provider_update");
    const initial = geodesicKm(contract.origin, contract.destination);
    const remaining = last ? geodesicKm(last, contract.destination) : null;
    let displacement = 0;
    for (let i = 1; i < observed.length; i++) displacement += geodesicKm(observed[i - 1], observed[i]);
    const values = [
      (+deadline - +at) / DAY, (+at - +start) / DAY, (+at - +created) / DAY,
      initial, remaining, initial > 0 && remaining != null ? remaining / initial : null,
      Number(!!last), updates.length, updates.filter(p => p.eventType === "warehouse_arrived").length,
      updates.filter(p => p.eventType === "warehouse_departed").length,
      updates.filter(p => p.eventType === "loading_completed").length,
      updates.filter(p => p.eventType === "waiting").length,
      updates.filter(p => +p.received >= +at - DAY).length,
      last ? (+at - +last.received) / HOUR : null,
      previous ? geodesicKm(previous, last) : null, last ? displacement : null,
      previous ? (+last.received - +previous.received) / HOUR : null,
    ];
    // A recovered origin can arrive later than newer events, so receipt-time gaps
    // between event-ordered points may be negative. That is not a travel duration.
    if (values.at(-1) < 0) values[values.length - 1] = null;
    const features = Object.fromEntries(NUMERIC_FEATURES.map((name, i) => [name, round(values[i])]));
    Object.assign(features, { last_event_type: last?.eventType ?? "no_update",
      current_transport_mode: last?.transportMode ?? contract.transportMode,
      last_location_source: last?.source ?? "none" });
    return { featureVersion: FEATURE_VERSION, availability: "ready", asOf: at.toISOString(), features };
  } catch {
    return unavailable("invalid_data", "missing_invalid_or_timezone_less_timestamp");
  }
}

// Kept separate so outcome fields cannot accidentally enter the model matrix.
export function completedDelayLabel(contract) {
  try {
    if (![3, 4].includes(contract.status)) return null;
    const end = stamp(contract.completedAt);
    if (+stamp(contract.deliveryOccurredAt) !== +end || typeof contract.deliveryDeadline !== "number"
      || !Number.isSafeInteger(contract.deliveryDeadline) || contract.deliveryDeadline <= 0 || !Number.isFinite(+new Date(contract.deliveryDeadline * 1000))
      || (!proof(contract.completedTxHash) && !(contract.contractVersion === 2 && stamp(contract.chainSyncedAt) >= end))) return null;
    return Number(+end > contract.deliveryDeadline * 1000);
  } catch { return null; }
}
