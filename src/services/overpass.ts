import { haversineKm, isValidCoord } from '../check/engine';
import type { Coord } from '../model/types';

export const OVERPASS_ENDPOINT = 'https://overpass-api.de/api/interpreter';
export const OVERPASS_RADIUS_M = 5000;
export const OVERPASS_TIMEOUT_MS = 15000;

export type StationKind = 'metro' | 'rail';

export interface StationInfo {
  name: string;
  distanceKm: number;
  kind: StationKind;
}

export type StationLookupResult =
  | { status: 'found'; station: StationInfo }
  | { status: 'none' }
  | { status: 'unavailable'; reason: 'rate-limited' | 'timeout' | 'network' | 'error' };

export interface StationCache {
  get(key: string): StationLookupResult | null;
  set(key: string, result: StationLookupResult): void;
}

/** 座標快取 key：取到小數第 4 位（約 11 公尺） */
export function stationCacheKey(coord: Coord): string {
  return `${coord.lat.toFixed(4)},${coord.lng.toFixed(4)}`;
}

const CACHE_KEY = 'schedmytour:station-cache:v1';

export class LocalStorageStationCache implements StationCache {
  constructor(
    private readonly storage: Storage,
    private readonly key: string = CACHE_KEY,
  ) {}

  private readAll(): Record<string, StationLookupResult> {
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, StationLookupResult>;
      }
      return {};
    } catch {
      return {};
    }
  }

  get(key: string): StationLookupResult | null {
    return this.readAll()[key] ?? null;
  }

  set(key: string, result: StationLookupResult): void {
    const all = this.readAll();
    all[key] = result;
    try {
      this.storage.setItem(this.key, JSON.stringify(all));
    } catch {
      // 配額不足或隱私模式無法寫入時忽略，仍可正常查詢
    }
  }
}

export function buildMetroQuery(coord: Coord, radiusM: number = OVERPASS_RADIUS_M): string {
  return `[out:json][timeout:15];
(
  node(around:${radiusM},${coord.lat},${coord.lng})["railway"="station"]["station"="subway"];
  way(around:${radiusM},${coord.lat},${coord.lng})["railway"="station"]["station"="subway"];
  node(around:${radiusM},${coord.lat},${coord.lng})["railway"="subway_entrance"];
);
out center tags;`;
}

export function buildRailQuery(coord: Coord, radiusM: number = OVERPASS_RADIUS_M): string {
  return `[out:json][timeout:15];
(
  node(around:${radiusM},${coord.lat},${coord.lng})["railway"~"^(station|halt)$"]["station"!="subway"];
  way(around:${radiusM},${coord.lat},${coord.lng})["railway"~"^(station|halt)$"]["station"!="subway"];
);
out center tags;`;
}

interface OverpassElement {
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseElements(data: unknown): OverpassElement[] | null {
  if (!isRecord(data) || !Array.isArray(data.elements)) return null;
  return data.elements.filter(isRecord) as OverpassElement[];
}

function elementCoord(element: OverpassElement): Coord | null {
  if (typeof element.lat === 'number' && typeof element.lon === 'number') {
    return { lat: element.lat, lng: element.lon };
  }
  if (
    element.center &&
    typeof element.center.lat === 'number' &&
    typeof element.center.lon === 'number'
  ) {
    return { lat: element.center.lat, lng: element.center.lon };
  }
  return null;
}

function findNearest(elements: OverpassElement[], coord: Coord, kind: StationKind): StationInfo | null {
  let best: StationInfo | null = null;
  for (const element of elements) {
    const stationCoord = elementCoord(element);
    if (!stationCoord || !isValidCoord(stationCoord)) continue;
    const name = element.tags?.name?.trim() || '未命名車站';
    const distanceKm = haversineKm(coord, stationCoord);
    if (!best || distanceKm < best.distanceKm) {
      best = { name, distanceKm, kind };
    }
  }
  return best;
}

type QueryOutcome =
  | { ok: true; elements: OverpassElement[] }
  | { ok: false; result: Extract<StationLookupResult, { status: 'unavailable' }> };

export interface StationLookupOptions {
  fetchFn?: typeof fetch;
  cache?: StationCache;
  endpoint?: string;
  timeoutMs?: number;
  radiusM?: number;
}

async function queryOverpass(
  query: string,
  fetchFn: typeof fetch,
  endpoint: string,
  timeoutMs: number,
): Promise<QueryOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });
    if (response.status === 429 || response.status === 504) {
      return { ok: false, result: { status: 'unavailable', reason: 'rate-limited' } };
    }
    if (!response.ok) {
      return { ok: false, result: { status: 'unavailable', reason: 'error' } };
    }
    const data: unknown = await response.json();
    const elements = parseElements(data);
    if (!elements) {
      return { ok: false, result: { status: 'unavailable', reason: 'error' } };
    }
    return { ok: true, elements };
  } catch (error) {
    const name =
      typeof error === 'object' && error !== null && 'name' in error
        ? (error as { name?: unknown }).name
        : undefined;
    if (name === 'AbortError') {
      return { ok: false, result: { status: 'unavailable', reason: 'timeout' } };
    }
    return { ok: false, result: { status: 'unavailable', reason: 'network' } };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 查詢住宿座標最近的捷運／地鐵站（5 km 內），查無結果時 fallback 火車站；
 * 仍查無 → none；429／504／逾時／網路錯誤 → unavailable（不快取，可重試）。
 * 查詢成功（found／none）依座標快取於本機。
 */
export async function lookupNearestStation(
  coord: Coord,
  options: StationLookupOptions = {},
): Promise<StationLookupResult> {
  if (!isValidCoord(coord)) return { status: 'unavailable', reason: 'error' };

  const cache = options.cache;
  const key = stationCacheKey(coord);
  if (cache) {
    const cached = cache.get(key);
    if (cached) return cached;
  }

  const fetchFn = options.fetchFn ?? fetch;
  const endpoint = options.endpoint ?? OVERPASS_ENDPOINT;
  const timeoutMs = options.timeoutMs ?? OVERPASS_TIMEOUT_MS;
  const radiusM = options.radiusM ?? OVERPASS_RADIUS_M;

  const metro = await queryOverpass(buildMetroQuery(coord, radiusM), fetchFn, endpoint, timeoutMs);
  if (!metro.ok) return metro.result;
  const metroStation = findNearest(metro.elements, coord, 'metro');
  if (metroStation) {
    const result: StationLookupResult = { status: 'found', station: metroStation };
    cache?.set(key, result);
    return result;
  }

  const rail = await queryOverpass(buildRailQuery(coord, radiusM), fetchFn, endpoint, timeoutMs);
  if (!rail.ok) return rail.result;
  const railStation = findNearest(rail.elements, coord, 'rail');
  if (railStation) {
    const result: StationLookupResult = { status: 'found', station: railStation };
    cache?.set(key, result);
    return result;
  }

  const result: StationLookupResult = { status: 'none' };
  cache?.set(key, result);
  return result;
}
