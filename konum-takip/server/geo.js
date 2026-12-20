"use strict";

const EARTH_RADIUS_M = 6371000;

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

function haversineKm(lat1, lng1, lat2, lng2) {
  return haversineMeters(lat1, lng1, lat2, lng2) / 1000;
}

function isInsideGeofence(lat, lng, fence) {
  return haversineMeters(lat, lng, fence.lat, fence.lng) <= Number(fence.radius_m);
}

function routeStats(points) {
  let totalKm = 0;
  let maxSpeed = 0;
  for (let i = 0; i < points.length; i += 1) {
    const speed = Number(points[i].speed);
    if (Number.isFinite(speed) && speed > maxSpeed) maxSpeed = speed;
    if (i === 0) continue;
    totalKm += haversineKm(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng);
  }
  return {
    total_km: Math.round(totalKm * 1000) / 1000,
    max_speed: Math.round(maxSpeed * 10) / 10,
  };
}

function deviceStatus(lastSeen) {
  if (!lastSeen) return "never";
  const age = Date.now() - new Date(lastSeen).getTime();
  if (!Number.isFinite(age) || age < 0) return "offline";
  if (age <= 2 * 60 * 1000) return "live";
  if (age <= 15 * 60 * 1000) return "recent";
  return "offline";
}

function statusLabel(status) {
  if (status === "live") return "Canlı";
  if (status === "recent") return "Yakın zamanda";
  if (status === "offline") return "Çevrimdışı";
  return "Konum yok";
}

module.exports = {
  haversineMeters,
  haversineKm,
  isInsideGeofence,
  routeStats,
  deviceStatus,
  statusLabel,
};
