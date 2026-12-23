import type { Coord } from '../model/types';

export const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search';
export const NOMINATIM_MIN_INTERVAL_MS = 1100;
export const NOMINATIM_TIMEOUT_MS = 10000;
/** Nominatim 查無結果或不可用時的備援 geocoder（加強民宿／商家等 POI 搜尋） */
export const PHOTON_ENDPOINT = 'https://photon.komoot.io/api/';
export const ARCGIS_ENDPOINT =
  'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates';

export interface NominatimResult {
  name: string;
  displayName: string;
  coord: Coord;
  /** Nominatim jsonv2 `category`（舊格式為 `class`）；舊快取可能缺少 */
  category?: string;
  /** Nominatim jsonv2 `type`；舊快取可能缺少 */
  type?: string;
  /** 有區域／鄰近座標情境時：是否位於優先區域（false 代表其他區域，僅供參考） */
  regionMatched?: boolean;
  /** 查無精確結果，改以鄰近座標／區域中心作為參照 */
  approximate?: boolean;
  /** 鄰近參照或查無結果時給使用者看的說明 */
  notice?: string;
}

/** 地名搜尋情境：region 為目前段的目的地（同名優先），near 為目前住宿／中心座標（鄰近優先與查無時參照） */
export interface NominatimSearchContext {
  region?: string;
  near?: Coord;
}

/** 座標距離（km），用於鄰近優先排序與參照門檻 */
export function coordDistanceKm(a: Coord, b: Coord): number {
  const rad = (value: number): number => (value * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

export type NominatimSearchResult =
  | { status: 'ok'; results: NominatimResult[] }
  | { status: 'unavailable'; reason: 'rate-limited' | 'timeout' | 'network' | 'error' };

export interface NominatimCache {
  get(key: string): NominatimResult[] | null;
  set(key: string, results: NominatimResult[]): void;
}

export function nominatimCacheKey(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, ' ');
}

const CACHE_KEY = 'schedmytour:nominatim-cache:v1';

export class LocalStorageNominatimCache implements NominatimCache {
  constructor(
    private readonly storage: Storage,
    private readonly key: string = CACHE_KEY,
  ) {}

  private readAll(): Record<string, NominatimResult[]> {
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, NominatimResult[]>;
      }
      return {};
    } catch {
      return {};
    }
  }

  get(key: string): NominatimResult[] | null {
    return this.readAll()[key] ?? null;
  }

  set(key: string, results: NominatimResult[]): void {
    const all = this.readAll();
    all[key] = results;
    try {
      this.storage.setItem(this.key, JSON.stringify(all));
    } catch {
      // 配額不足或隱私模式無法寫入時忽略
    }
  }
}

export interface NominatimClientOptions {
  fetchFn?: typeof fetch;
  cache?: NominatimCache;
  endpoint?: string;
  timeoutMs?: number;
  /** 兩次請求的最小間隔（毫秒），規格要求 ≥ 1 秒，預設 1100 */
  minIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  limit?: number;
  /** 啟用 Photon／ArcGIS 備援搜尋（Nominatim 無結果或不可用時；預設 false 保持既有測試／行為） */
  enableFallbacks?: boolean;
}

export interface NominatimClient {
  search(query: string, context?: NominatimSearchContext): Promise<NominatimSearchResult>;
}

function parseResults(data: unknown, limit: number): NominatimResult[] | null {
  if (!Array.isArray(data)) return null;
  const results: NominatimResult[] = [];
  for (const item of data) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    const lat = Number(record.lat);
    const lon = Number(record.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      continue;
    }
    const displayName = typeof record.display_name === 'string' ? record.display_name : '';
    const rawName = typeof record.name === 'string' ? record.name.trim() : '';
    const name = rawName !== '' ? rawName : displayName.split(',')[0]?.trim() || '未命名地點';
    const result: NominatimResult = { name, displayName, coord: { lat, lng: lon } };
    // jsonv2 會回 category／type；舊格式用 class。trim 非空才寫入，避免 category: undefined 讓既有 toEqual 失敗。
    const rawCategory =
      typeof record.category === 'string' ? record.category : typeof record.class === 'string' ? record.class : '';
    const category = rawCategory.trim();
    const rawType = typeof record.type === 'string' ? record.type : '';
    const type = rawType.trim();
    if (category !== '') result.category = category;
    if (type !== '') result.type = type;
    results.push(result);
  }
  return results.slice(0, limit);
}

function parsePhotonResults(data: unknown, limit: number): NominatimResult[] | null {
  if (typeof data !== 'object' || data === null) return null;
  const features = (data as { features?: unknown }).features;
  if (!Array.isArray(features)) return null;
  const results: NominatimResult[] = [];
  for (const feature of features) {
    if (typeof feature !== 'object' || feature === null) continue;
    const record = feature as Record<string, unknown>;
    const geometry = record.geometry as Record<string, unknown> | undefined;
    const coords = geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      continue;
    }
    const props = (typeof record.properties === 'object' && record.properties !== null
      ? record.properties
      : {}) as Record<string, unknown>;
    const text = (key: string): string => (typeof props[key] === 'string' ? (props[key] as string).trim() : '');
    const street = [text('housenumber'), text('street')].filter(Boolean).join(' ');
    const name = text('name') || street || text('city') || text('county') || text('state') || '未命名地點';
    const displayParts = [
      name,
      street,
      text('postcode'),
      text('district'),
      text('city'),
      text('county'),
      text('state'),
      text('country'),
    ].filter((part, index, list) => part !== '' && list.indexOf(part) === index);
    const result: NominatimResult = {
      name,
      displayName: displayParts.join(', '),
      coord: { lat, lng },
    };
    if (text('osm_key') !== '') result.category = text('osm_key');
    if (text('osm_value') !== '') result.type = text('osm_value');
    results.push(result);
    if (results.length >= limit) break;
  }
  return results;
}

function parseArcgisResults(data: unknown, limit: number): NominatimResult[] | null {
  if (typeof data !== 'object' || data === null) return null;
  const candidates = (data as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates)) return null;
  const results: NominatimResult[] = [];
  for (const candidate of candidates) {
    if (typeof candidate !== 'object' || candidate === null) continue;
    const record = candidate as Record<string, unknown>;
    const location = (typeof record.location === 'object' && record.location !== null
      ? record.location
      : {}) as Record<string, unknown>;
    const lng = Number(location.x);
    const lat = Number(location.y);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      continue;
    }
    const attributes = (typeof record.attributes === 'object' && record.attributes !== null
      ? record.attributes
      : {}) as Record<string, unknown>;
    const attr = (key: string): string =>
      typeof attributes[key] === 'string' ? (attributes[key] as string).trim() : '';
    const address = typeof record.address === 'string' ? record.address.trim() : '';
    const name = attr('PlaceName') || address.split(',')[0]?.trim() || '未命名地點';
    const displayName =
      address ||
      [name, attr('City'), attr('Region'), attr('Country')].filter((part) => part !== '').join(', ');
    results.push({ name, displayName, coord: { lat, lng } });
    if (results.length >= limit) break;
  }
  return results;
}

function validNear(coord: Coord | undefined): Coord | null {
  if (!coord) return null;
  if (!Number.isFinite(coord.lat) || !Number.isFinite(coord.lng)) return null;
  if (coord.lat < -90 || coord.lat > 90 || coord.lng < -180 || coord.lng > 180) return null;
  return coord;
}

function normalizeCompare(text: string): string {
  return text.toLowerCase().replace(/\s+/g, '');
}

function contextCacheSuffix(context: NominatimSearchContext | undefined): string {
  const region = context?.region?.trim().toLowerCase() ?? '';
  const near = validNear(context?.near);
  if (region === '' && !near) return '';
  const nearPart = near ? `${near.lat.toFixed(3)},${near.lng.toFixed(3)}` : '';
  return `::r=${region}::n=${nearPart}`;
}

/** 同名／相近地名：目前段目的地區域名稱或住宿／中心 50 km 內優先，其餘標為其他區域參考 */
export function rankByContext(
  results: NominatimResult[],
  context: NominatimSearchContext | undefined,
): NominatimResult[] {
  const region = context?.region?.trim() ?? '';
  const near = validNear(context?.near);
  if (region === '' && !near) return results;
  const needle = normalizeCompare(region);
  const entries = results.map((result, index) => {
    const textMatch =
      needle !== '' && normalizeCompare(`${result.name} ${result.displayName}`).includes(needle);
    const distanceKm = near ? coordDistanceKm(near, result.coord) : Number.POSITIVE_INFINITY;
    const regionMatched = textMatch || (near !== null && distanceKm <= 50);
    return { result, index, regionMatched, distanceKm };
  });
  entries.sort((a, b) => {
    if (a.regionMatched !== b.regionMatched) return a.regionMatched ? -1 : 1;
    if (near) {
      const diff = a.distanceKm - b.distanceKm;
      if (Math.abs(diff) > 1e-9) return diff;
    }
    return a.index - b.index;
  });
  return entries.map((entry) => ({ ...entry.result, regionMatched: entry.regionMatched }));
}

/**
 * Nominatim 搜尋 client：
 * - 請求序列化並確保間隔 ≥ minIntervalMs（預設 1100 ms，符合 ≤ 1 次／秒）
 * - 不自動送出按鍵請求（由 UI 以明確搜尋動作觸發）
 * - 查詢結果依正規化關鍵字快取於本機；429／504／逾時／網路錯誤不快取
 * - 瀏覽器無法自訂 User-Agent，依賴自動帶入的 Referer 與標準 fetch 標頭
 */
export function createNominatimClient(options: NominatimClientOptions = {}): NominatimClient {
  const fetchFn = options.fetchFn ?? fetch;
  const endpoint = options.endpoint ?? NOMINATIM_ENDPOINT;
  const timeoutMs = options.timeoutMs ?? NOMINATIM_TIMEOUT_MS;
  const minIntervalMs = options.minIntervalMs ?? NOMINATIM_MIN_INTERVAL_MS;
  const limit = options.limit ?? 5;
  const now = options.now ?? ((): number => Date.now());
  const sleep =
    options.sleep ?? ((ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)));
  let lastRequestAt = Number.NEGATIVE_INFINITY;
  let queue: Promise<void> = Promise.resolve();
  const verifiedEmptyKeys = new Set<string>();

  async function fetchJsonData(url: string): Promise<unknown | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchFn(url, { method: 'GET', signal: controller.signal });
      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function fallbackSearch(query: string, context?: NominatimSearchContext): Promise<NominatimResult[]> {
    const near = validNear(context?.near);
    let photonUrl = `${PHOTON_ENDPOINT}?q=${encodeURIComponent(query)}&limit=${limit}`;
    if (near) photonUrl += `&lat=${near.lat}&lon=${near.lng}`;
    const arcgisUrl =
      `${ARCGIS_ENDPOINT}?f=json&SingleLine=${encodeURIComponent(query)}&maxLocations=${limit}` +
      '&outFields=PlaceName,City,Region,Country&forStorage=false';
    const [photonData, arcgisData] = await Promise.all([fetchJsonData(photonUrl), fetchJsonData(arcgisUrl)]);
    const merged: NominatimResult[] = [];
    const pushUnique = (list: NominatimResult[] | null): void => {
      if (!list) return;
      for (const result of list) {
        if (merged.length >= limit) return;
        const duplicate = merged.some(
          (existing) =>
            Math.abs(existing.coord.lat - result.coord.lat) < 1e-5 &&
            Math.abs(existing.coord.lng - result.coord.lng) < 1e-5,
        );
        if (!duplicate) merged.push(result);
      }
    };
    pushUnique(parsePhotonResults(photonData, limit));
    pushUnique(parseArcgisResults(arcgisData, limit));
    return merged.slice(0, limit);
  }

  async function buildApproximateResult(
    query: string,
    context: NominatimSearchContext,
  ): Promise<NominatimResult | null> {
    const near = validNear(context.near);
    const region = context.region?.trim() ?? '';
    if (near) {
      const where = region !== '' ? `「${region}」附近` : '目前住宿／中心附近';
      const notice = `查無「${query}」；以${where}座標為鄰近參照，請確認實際位置`;
      return {
        name: query,
        displayName: notice,
        coord: { lat: near.lat, lng: near.lng },
        approximate: true,
        notice,
        regionMatched: true,
      };
    }
    if (region === '') return null;
    const regionResponse = await runQuery(region, undefined, false, true);
    const base = regionResponse.status === 'ok' ? regionResponse.results[0] : undefined;
    if (!base) return null;
    const notice = `查無「${query}」；以區域「${region}」中心（${base.name}）為鄰近參照，請確認實際位置`;
    return {
      name: query,
      displayName: notice,
      coord: { lat: base.coord.lat, lng: base.coord.lng },
      approximate: true,
      notice,
      regionMatched: true,
    };
  }

  async function runQuery(
    query: string,
    context: NominatimSearchContext | undefined,
    allowApprox: boolean,
    skipThrottle: boolean,
  ): Promise<NominatimSearchResult> {
    const trimmed = query.trim();
    if (trimmed === '') return { status: 'ok', results: [] };

    const fallbackEnabled = options.enableFallbacks === true;
    const key = `${nominatimCacheKey(trimmed)}${contextCacheSuffix(context)}`;
    const cached = options.cache?.get(key);
    // 舊版快取的空結果第一次會重試 Photon／ArcGIS；本次已確認無結果則記在 verifiedEmptyKeys 避免重複查詢
    if (cached && (cached.length > 0 || !fallbackEnabled || verifiedEmptyKeys.has(key))) {
      return { status: 'ok', results: cached };
    }

    if (!skipThrottle) {
      const wait = lastRequestAt + minIntervalMs - now();
      if (wait > 0) await sleep(wait);
      lastRequestAt = now();
    }

    const near = validNear(context?.near);
    let url =
      `${endpoint}?format=jsonv2&addressdetails=0&limit=${limit}` +
      `&accept-language=zh-TW%2Czh-CN%2Cen&q=${encodeURIComponent(trimmed)}`;
    if (near) {
      // Nominatim viewbox 順序：左、上、右、下（bounded=0 僅偏好，不排除其他區域）
      const d = 0.8;
      const viewbox = `${(near.lng - d).toFixed(4)},${(near.lat + d).toFixed(4)},${(near.lng + d).toFixed(4)},${(near.lat - d).toFixed(4)}`;
      url += `&viewbox=${viewbox}&bounded=0`;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let primary: NominatimSearchResult;
    try {
      const response = await fetchFn(url, { method: 'GET', signal: controller.signal });
      if (response.status === 429 || response.status === 504) {
        primary = { status: 'unavailable', reason: 'rate-limited' };
      } else if (!response.ok) {
        primary = { status: 'unavailable', reason: 'error' };
      } else {
        const data: unknown = await response.json();
        const results = parseResults(data, limit);
        primary = results ? { status: 'ok', results } : { status: 'unavailable', reason: 'error' };
      }
    } catch (error) {
      const name =
        typeof error === 'object' && error !== null && 'name' in error
          ? (error as { name?: unknown }).name
          : undefined;
      primary = { status: 'unavailable', reason: name === 'AbortError' ? 'timeout' : 'network' };
    } finally {
      clearTimeout(timer);
    }

    let rawResults: NominatimResult[] | null =
      primary.status === 'ok' && primary.results.length > 0 ? primary.results : null;
    if (!rawResults && fallbackEnabled) {
      const fallbackResults = await fallbackSearch(trimmed, context);
      if (fallbackResults.length > 0) rawResults = fallbackResults;
    }
    if (rawResults && rawResults.length > 0) {
      const ranked = rankByContext(rawResults, context);
      options.cache?.set(key, ranked);
      return { status: 'ok', results: ranked };
    }
    if (allowApprox && context && (context.region?.trim() || near)) {
      const approximate = await buildApproximateResult(trimmed, context);
      if (approximate) {
        options.cache?.set(key, [approximate]);
        return { status: 'ok', results: [approximate] };
      }
    }
    if (primary.status === 'ok') {
      options.cache?.set(key, []);
      if (fallbackEnabled) verifiedEmptyKeys.add(key);
      return primary;
    }
    return primary;
  }

  return {
    search(query: string, context?: NominatimSearchContext): Promise<NominatimSearchResult> {
      const next = queue.then(
        () => runQuery(query, context, true, false),
        () => runQuery(query, context, true, false),
      );
      queue = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
  };
}
