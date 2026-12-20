"use strict";

function toNumber(value) {
  if (value == null || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function validCoord(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

function parseTimestamp(value, { unixSeconds = false } = {}) {
  if (value == null || value === "") return new Date().toISOString();
  if (unixSeconds) {
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds > 0) return new Date(seconds * 1000).toISOString();
  }
  const asNumber = Number(value);
  if (Number.isFinite(asNumber) && asNumber > 1e12) return new Date(asNumber).toISOString();
  if (Number.isFinite(asNumber) && asNumber > 1e9) return new Date(asNumber * 1000).toISOString();
  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  return new Date().toISOString();
}

function clampBattery(value) {
  const num = toNumber(value);
  if (num == null) return null;
  return Math.max(0, Math.min(100, num));
}

function fromOwnTracks(body) {
  const lat = toNumber(body.lat);
  const lng = toNumber(body.lon ?? body.lng);
  if (!validCoord(lat, lng)) return null;
  return {
    lat,
    lng,
    speed: toNumber(body.vel ?? body.speed),
    battery: clampBattery(body.batt ?? body.battery),
    accuracy: toNumber(body.acc ?? body.accuracy),
    heading: toNumber(body.cog ?? body.heading),
    altitude: toNumber(body.alt ?? body.altitude),
    recorded_at: parseTimestamp(body.tst ?? body.timestamp, { unixSeconds: true }),
    source: "owntracks",
  };
}

function fromStandardJson(body) {
  const lat = toNumber(body.lat ?? body.latitude);
  const lng = toNumber(body.lng ?? body.lon ?? body.longitude);
  if (!validCoord(lat, lng)) return null;
  return {
    lat,
    lng,
    speed: toNumber(body.speed ?? body.velocity),
    battery: clampBattery(body.battery ?? body.batt ?? body.batt_level),
    accuracy: toNumber(body.accuracy ?? body.acc ?? body.hdop),
    heading: toNumber(body.heading ?? body.bearing ?? body.cog ?? body.course),
    altitude: toNumber(body.altitude ?? body.alt),
    recorded_at: parseTimestamp(body.timestamp ?? body.recorded_at ?? body.time ?? body.tst),
    source: "json",
  };
}

function fromQuery(query) {
  const lat = toNumber(query.lat ?? query.latitude);
  const lng = toNumber(query.lon ?? query.lng ?? query.longitude);
  if (!validCoord(lat, lng)) return null;
  let speed = toNumber(query.speed);
  // OsmAnd / Traccar Client HTTP protokolünde hız knot cinsindendir.
  if (speed != null) speed = Math.round(speed * 1.852 * 10) / 10;
  return {
    lat,
    lng,
    speed,
    battery: clampBattery(query.batt ?? query.battery ?? query.batt_level),
    accuracy: toNumber(query.accuracy ?? query.hdop ?? query.acc),
    heading: toNumber(query.heading ?? query.bearing ?? query.course),
    altitude: toNumber(query.altitude ?? query.alt),
    recorded_at: parseTimestamp(query.timestamp ?? query.time),
    source: "osmand",
  };
}

function looksLikeOwnTracks(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  if (body._type === "location") return true;
  return body.lat != null && body.lon != null && (body.tst != null || body.tid != null || body.vel != null);
}

function parseIngest(req) {
  const body = req.body;
  const query = req.query || {};

  if (Array.isArray(body)) {
    const points = body
      .map((item) => (looksLikeOwnTracks(item) ? fromOwnTracks(item) : fromStandardJson(item || {})))
      .filter(Boolean);
    return { points, owntracks: true };
  }

  if (body && typeof body === "object" && Object.keys(body).length) {
    if (looksLikeOwnTracks(body)) {
      if (body._type && body._type !== "location") {
        return { points: [], owntracks: true, ignored: true };
      }
      const point = fromOwnTracks(body);
      return { points: point ? [point] : [], owntracks: true };
    }
    const point = fromStandardJson(body);
    if (point) return { points: [point], owntracks: false };
  }

  const queryPoint = fromQuery(query);
  if (queryPoint) return { points: [queryPoint], owntracks: false };

  return { points: [], owntracks: false };
}

module.exports = {
  parseIngest,
  validCoord,
  toNumber,
};
