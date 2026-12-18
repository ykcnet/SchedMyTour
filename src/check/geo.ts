import type { Coord } from '../model/types';

export const WALK_SPEED_KMH = 4;
export const WALK_THRESHOLD_KM = 1.2;
export const TRANSIT_SPEED_KMH = 20;
export const TRANSIT_WAIT_MINUTES = 10;

const EARTH_RADIUS_KM = 6371;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function isValidCoord(coord: unknown): coord is Coord {
  if (typeof coord !== 'object' || coord === null) return false;
  const { lat, lng } = coord as { lat?: unknown; lng?: unknown };
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/** 兩座標的直線距離（公里） */
export function haversineKm(a: Coord, b: Coord): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 依直線距離粗估交通時間（分鐘）：≤1.2 km 步行 4 km/h；超過改 20 km/h + 候車 10 分 */
export function estimateTravelMinutes(km: number): number {
  if (km <= 0) return 0;
  if (km <= WALK_THRESHOLD_KM) return (km / WALK_SPEED_KMH) * 60;
  return (km / TRANSIT_SPEED_KMH) * 60 + TRANSIT_WAIT_MINUTES;
}
