import type { Coord } from '../model/types';

export const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search';
export const NOMINATIM_MIN_INTERVAL_MS = 1100;
export const NOMINATIM_TIMEOUT_MS = 10000;

export interface NominatimResult {
  name: string;
  displayName: string;
  coord: Coord;
  /** Nominatim jsonv2 `category`（舊格式為 `class`）；舊快取可能缺少 */
  category?: string;
  /** Nominatim jsonv2 `type`；舊快取可能缺少 */
  type?: string;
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
}

export interface NominatimClient {
  search(query: string): Promise<NominatimSearchResult>;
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

  async function performSearch(query: string): Promise<NominatimSearchResult> {
    const trimmed = query.trim();
    if (trimmed === '') return { status: 'ok', results: [] };

    const key = nominatimCacheKey(trimmed);
    const cached = options.cache?.get(key);
    if (cached) return { status: 'ok', results: cached };

    const wait = lastRequestAt + minIntervalMs - now();
    if (wait > 0) await sleep(wait);
    lastRequestAt = now();

    const url =
      `${endpoint}?format=jsonv2&addressdetails=0&limit=${limit}` +
      `&accept-language=zh-TW%2Czh-CN%2Cen&q=${encodeURIComponent(trimmed)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchFn(url, { method: 'GET', signal: controller.signal });
      if (response.status === 429 || response.status === 504) {
        return { status: 'unavailable', reason: 'rate-limited' };
      }
      if (!response.ok) return { status: 'unavailable', reason: 'error' };
      const data: unknown = await response.json();
      const results = parseResults(data, limit);
      if (!results) return { status: 'unavailable', reason: 'error' };
      options.cache?.set(key, results);
      return { status: 'ok', results };
    } catch (error) {
      const name =
        typeof error === 'object' && error !== null && 'name' in error
          ? (error as { name?: unknown }).name
          : undefined;
      if (name === 'AbortError') return { status: 'unavailable', reason: 'timeout' };
      return { status: 'unavailable', reason: 'network' };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    search(query: string): Promise<NominatimSearchResult> {
      const next = queue.then(
        () => performSearch(query),
        () => performSearch(query),
      );
      queue = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
  };
}
