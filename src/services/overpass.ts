import { haversineKm, isValidCoord } from '../check/engine';
import { roundDistanceKm } from '../model/distance';
import type { Coord } from '../model/types';

/**
 * 全球 Overpass 備援端點（依序嘗試；全部失敗才降級）。
 * 官方 overpass-api.de 常因容量回 502／406；private.coffee（前 kumi.systems）與 maps.mail.ru 為其他全域鏡像。
 */
export const OVERPASS_ENDPOINTS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.osm.jp/api/interpreter',
  'https://overpass.openstreetmap.ru/api/interpreter',
] as const;
export const OVERPASS_ENDPOINT = OVERPASS_ENDPOINTS[0];

const OVP_BASE = 'https://ovp.dresel.systems';

/**
 * 依座標選擇 ovp.dresel.systems（開放、免金鑰、CORS 開放）的區域 Overpass 端點；
 * 區域資料為 Geofabrik 抽取、通常隔日更新。座標不在涵蓋範圍時回傳空陣列，只用全域端點。
 */
export function regionalOverpassEndpoints(coord: Coord): string[] {
  const { lat, lng } = coord;
  if (lat >= -10 && lat <= 85 && lng >= 60 && lng <= 180) return [`${OVP_BASE}/api-as/interpreter`];
  if (lat >= -50 && lat <= 0 && lng >= 100 && lng <= 180) return [`${OVP_BASE}/api-oc/interpreter`];
  if (lat >= -60 && lat <= 15 && lng >= -85 && lng <= -30) return [`${OVP_BASE}/api-sa/interpreter`];
  if (lat >= 7 && lat <= 18 && lng >= -92 && lng <= -77) return [`${OVP_BASE}/api-ca/interpreter`];
  if (lat >= 7 && lat <= 85 && lng >= -170 && lng <= -50) return [`${OVP_BASE}/api-na/interpreter`];
  if (lat >= -36 && lat <= 38 && lng >= -20 && lng <= 60) return [`${OVP_BASE}/api-af/interpreter`];
  if (lat >= 34 && lat <= 75 && lng >= -25 && lng <= 65) return [`${OVP_BASE}/api/interpreter`];
  // 亞洲其餘範圍（例如中亞／中東部分地區）仍可走亞洲抽取
  if (lat >= -10 && lat <= 85 && lng >= 25 && lng <= 60) return [`${OVP_BASE}/api-as/interpreter`];
  return [];
}
export const OVERPASS_RADIUS_M = 5000;
export const OVERPASS_TIMEOUT_MS = 15000;
export const OVERPASS_OVERALL_TIMEOUT_MS = 30000;

export type StationKind = 'metro' | 'rail';

export interface StationInfo {
  name: string;
  distanceKm: number;
  kind: StationKind;
  coord: Coord;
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

/**
 * 單一查詢取得半徑內所有軌道車站（站點、招呼站、地鐵出入口），
 * 由客戶端依標籤分類最近捷運站與火車站，避免兩次請求。
 */
export function buildStationQuery(coord: Coord, radiusM: number = OVERPASS_RADIUS_M): string {
  return `[out:json][timeout:15];
(
  node(around:${radiusM},${coord.lat},${coord.lng})["railway"~"^(station|halt|subway_entrance)$"];
  way(around:${radiusM},${coord.lat},${coord.lng})["railway"~"^(station|halt)$"];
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

export function classifyStationKind(element: OverpassElement): StationKind | null {
  const railway = element.tags?.railway;
  const station = element.tags?.station;
  if (railway === 'subway_entrance') return 'metro';
  if (railway === 'station') return station === 'subway' ? 'metro' : 'rail';
  if (railway === 'halt') return 'rail';
  return null;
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

/** 分別找最近捷運站與最近火車站；規格優先序：有捷運站就用捷運站，否則才用火車站 */
export function findNearestStations(
  elements: OverpassElement[],
  coord: Coord,
): StationInfo | null {
  let bestMetro: StationInfo | null = null;
  let bestRail: StationInfo | null = null;
  let bestMetroRaw = Number.POSITIVE_INFINITY;
  let bestRailRaw = Number.POSITIVE_INFINITY;
  for (const element of elements) {
    const kind = classifyStationKind(element);
    if (!kind) continue;
    const stationCoord = elementCoord(element);
    if (!stationCoord || !isValidCoord(stationCoord)) continue;
    const name = element.tags?.name?.trim() || '未命名車站';
    // 以未四捨五入的距離比較最近者，儲存的距離四捨五入到小數 2 位
    const rawDistanceKm = haversineKm(coord, stationCoord);
    const candidate: StationInfo = {
      name,
      distanceKm: roundDistanceKm(rawDistanceKm),
      kind,
      coord: stationCoord,
    };
    if (kind === 'metro') {
      if (!bestMetro || rawDistanceKm < bestMetroRaw) {
        bestMetro = candidate;
        bestMetroRaw = rawDistanceKm;
      }
    } else if (!bestRail || rawDistanceKm < bestRailRaw) {
      bestRail = candidate;
      bestRailRaw = rawDistanceKm;
    }
  }
  return bestMetro ?? bestRail;
}

type QueryOutcome =
  | { ok: true; elements: OverpassElement[] }
  | { ok: false; result: Extract<StationLookupResult, { status: 'unavailable' }> };

export interface StationLookupOptions {
  fetchFn?: typeof fetch;
  cache?: StationCache;
  /** 單一端點（測試或自訂用）；有值時取代 endpoints 清單 */
  endpoint?: string;
  /** 自訂端點清單，依序嘗試 */
  endpoints?: readonly string[];
  /** 單一端點請求逾時（毫秒），預設 15000 */
  timeoutMs?: number;
  /** 全部端點合計上限（毫秒），預設 30000 */
  overallTimeoutMs?: number;
  radiusM?: number;
}

async function queryOverpass(
  query: string,
  fetchFn: typeof fetch,
  endpoint: string,
  timeoutMs: number,
): Promise<QueryOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
  try {
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });
    if (response.status === 429 || response.status === 502 || response.status === 503 || response.status === 504) {
      return { ok: false, result: { status: 'unavailable', reason: 'rate-limited' } };
    }
    if (!response.ok) {
      return { ok: false, result: { status: 'unavailable', reason: 'error' } };
    }
    const text = await response.text();
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      // 鏡像有時以 HTTP 200 回傳 HTML 錯誤頁（資料庫維護等），視為該端點失敗
      return { ok: false, result: { status: 'unavailable', reason: 'error' } };
    }
    if (!isRecord(data) || !Array.isArray(data.elements)) {
      return { ok: false, result: { status: 'unavailable', reason: 'error' } };
    }
    return { ok: true, elements: data.elements.filter(isRecord) as OverpassElement[] };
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
 * 查詢住宿座標最近的軌道車站（半徑 5 km）：
 * 先找捷運／地鐵站，查無結果才 fallback 火車站；皆無 → none。
 * 依序嘗試多個 Overpass 端點，單一端點逾時／限流／回傳錯誤頁／網路錯誤時換下一個；
 * 全部失敗 → unavailable（不快取，可重試）。found／none 依座標快取於本機。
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
  const defaultEndpoints = [
    ...regionalOverpassEndpoints(coord),
    ...OVERPASS_ENDPOINTS,
  ].filter((endpoint, index, list) => list.indexOf(endpoint) === index);
  const endpoints =
    options.endpoints ?? (options.endpoint ? [options.endpoint] : defaultEndpoints);
  const timeoutMs = options.timeoutMs ?? OVERPASS_TIMEOUT_MS;
  const overallDeadline = Date.now() + (options.overallTimeoutMs ?? OVERPASS_OVERALL_TIMEOUT_MS);
  const radiusM = options.radiusM ?? OVERPASS_RADIUS_M;
  const query = buildStationQuery(coord, radiusM);

  let lastFailure: Extract<StationLookupResult, { status: 'unavailable' }> = {
    status: 'unavailable',
    reason: 'error',
  };
  let sawValidEmpty = false;

  for (const endpoint of endpoints) {
    const remaining = overallDeadline - Date.now();
    if (remaining <= 0) {
      lastFailure = { status: 'unavailable', reason: 'timeout' };
      break;
    }
    const outcome = await queryOverpass(query, fetchFn, endpoint, Math.min(timeoutMs, remaining));
    if (!outcome.ok) {
      lastFailure = outcome.result;
      continue;
    }
    const station = findNearestStations(outcome.elements, coord);
    if (station) {
      const result: StationLookupResult = { status: 'found', station };
      cache?.set(key, result);
      return result;
    }
    // 合法空結果：可能是真的沒有車站，也可能是區域端點不含此座標；繼續試下一個端點確認
    sawValidEmpty = true;
  }

  if (sawValidEmpty) {
    const result: StationLookupResult = { status: 'none' };
    cache?.set(key, result);
    return result;
  }
  return lastFailure;
}
