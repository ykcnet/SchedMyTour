import { describe, expect, it } from 'vitest';
import { haversineKm } from '../check/engine';
import {
  buildMetroQuery,
  buildRailQuery,
  LocalStorageStationCache,
  lookupNearestStation,
  stationCacheKey,
  type StationCache,
  type StationLookupResult,
} from './overpass';

class MapCache implements StationCache {
  private readonly map = new Map<string, StationLookupResult>();

  get(key: string): StationLookupResult | null {
    return this.map.get(key) ?? null;
  }

  set(key: string, result: StationLookupResult): void {
    this.map.set(key, result);
  }
}

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  throwOnSet = false;

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  setItem(key: string, value: string): void {
    if (this.throwOnSet) throw new Error('QuotaExceededError');
    this.map.set(key, value);
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

interface MockFetch {
  fetchFn: typeof fetch;
  queries: string[];
}

function mockFetch(responses: Array<() => Response | Promise<Response>>): MockFetch {
  let index = 0;
  const queries: string[] = [];
  const fetchFn = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? init.body : '';
    queries.push(decodeURIComponent(body.replace(/^data=/, '')));
    const maker = responses[Math.min(index, responses.length - 1)]!;
    index++;
    return maker();
  }) as typeof fetch;
  return { fetchFn, queries };
}

const HOTEL = { lat: 35.6812, lng: 139.7671 };

describe('Overpass 最近車站查詢', () => {
  it('查詢參數：半徑 5 km、timeout 15 秒、先捷運後火車', () => {
    const metroQuery = buildMetroQuery(HOTEL);
    expect(metroQuery).toContain('[timeout:15]');
    expect(metroQuery).toContain('around:5000,35.6812,139.7671');
    expect(metroQuery).toContain('"station"="subway"');
    expect(metroQuery).toContain('subway_entrance');

    const railQuery = buildRailQuery(HOTEL);
    expect(railQuery).toContain('around:5000,35.6812,139.7671');
    expect(railQuery).toContain('station|halt');
    expect(railQuery).toContain('"station"!="subway"');
  });

  it('找到捷運站：回傳最近者、計算直線距離、不再查火車站並寫入快取', async () => {
    const station = { lat: 35.682, lon: 139.768 };
    const { fetchFn, queries } = mockFetch([
      () =>
        jsonResponse({
          elements: [
            { lat: 35.7, lon: 139.79, tags: { name: '較遠站' } },
            { lat: station.lat, lon: station.lon, tags: { name: '東京站' } },
          ],
        }),
    ]);
    const cache = new MapCache();
    const result = await lookupNearestStation(HOTEL, { fetchFn, cache });

    expect(result.status).toBe('found');
    if (result.status === 'found') {
      expect(result.station).toMatchObject({ name: '東京站', kind: 'metro' });
      expect(result.station.distanceKm).toBeCloseTo(
        haversineKm(HOTEL, { lat: station.lat, lng: station.lon }),
        6,
      );
    }
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain('"station"="subway"');

    const cached = await lookupNearestStation(HOTEL, { fetchFn, cache });
    expect(cached).toEqual(result);
    expect(queries).toHaveLength(1);
  });

  it('查無捷運站時 fallback 火車站（支援 way 的 center 座標與未命名車站）', async () => {
    const railCoord = { lat: 34.9858, lon: 135.7588 };
    const { fetchFn, queries } = mockFetch([
      () => jsonResponse({ elements: [] }),
      () => jsonResponse({ elements: [{ center: railCoord, tags: { name: '京都站' } }] }),
    ]);
    const cache = new MapCache();
    const result = await lookupNearestStation({ lat: 34.986, lng: 135.759 }, { fetchFn, cache });

    expect(result.status).toBe('found');
    if (result.status === 'found') {
      expect(result.station).toMatchObject({ name: '京都站', kind: 'rail' });
      expect(result.station.distanceKm).toBeGreaterThan(0);
    }
    expect(queries).toHaveLength(2);
    expect(queries[1]).toContain('"station"!="subway"');
    expect(cache.get(stationCacheKey({ lat: 34.986, lng: 135.759 }))).toEqual(result);
  });

  it('未命名車站以「未命名車站」呈現', async () => {
    const { fetchFn } = mockFetch([
      () => jsonResponse({ elements: [{ lat: 35.682, lon: 139.768 }] }),
    ]);
    const result = await lookupNearestStation(HOTEL, { fetchFn });
    expect(result.status).toBe('found');
    if (result.status === 'found') expect(result.station.name).toBe('未命名車站');
  });

  it('捷運與火車站皆查無 → none 並快取', async () => {
    const { fetchFn, queries } = mockFetch([
      () => jsonResponse({ elements: [] }),
      () => jsonResponse({ elements: [] }),
    ]);
    const cache = new MapCache();
    const result = await lookupNearestStation(HOTEL, { fetchFn, cache });
    expect(result).toEqual({ status: 'none' });
    expect(queries).toHaveLength(2);

    const again = await lookupNearestStation(HOTEL, { fetchFn, cache });
    expect(again).toEqual({ status: 'none' });
    expect(queries).toHaveLength(2);
  });

  it('429 與 504 → unavailable rate-limited，且不快取', async () => {
    for (const status of [429, 504]) {
      const cache = new MapCache();
      const mock = mockFetch([() => new Response('busy', { status })]);
      const first = await lookupNearestStation(HOTEL, { fetchFn: mock.fetchFn, cache });
      expect(first).toEqual({ status: 'unavailable', reason: 'rate-limited' });
      expect(mock.queries).toHaveLength(1);

      const recovered = mockFetch([
        () => jsonResponse({ elements: [{ lat: 35.682, lon: 139.768, tags: { name: '東京站' } }] }),
      ]);
      const second = await lookupNearestStation(HOTEL, { fetchFn: recovered.fetchFn, cache });
      expect(second.status).toBe('found');
      expect(recovered.queries).toHaveLength(1);
    }
  });

  it('其他 HTTP 錯誤 → error；網路失敗 → network；格式錯誤 → error', async () => {
    const http500 = mockFetch([() => new Response('boom', { status: 500 })]);
    expect(await lookupNearestStation(HOTEL, { fetchFn: http500.fetchFn })).toEqual({
      status: 'unavailable',
      reason: 'error',
    });

    const network = mockFetch([
      () => {
        throw new TypeError('Failed to fetch');
      },
    ]);
    expect(await lookupNearestStation(HOTEL, { fetchFn: network.fetchFn })).toEqual({
      status: 'unavailable',
      reason: 'network',
    });

    const badJson = mockFetch([() => jsonResponse({ nope: true })]);
    expect(await lookupNearestStation(HOTEL, { fetchFn: badJson.fetchFn })).toEqual({
      status: 'unavailable',
      reason: 'error',
    });
  });

  it('請求逾時 → 中止連線並回傳 timeout', async () => {
    let aborted = false;
    const hangingFetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true;
          reject(new DOMException('Aborted', 'AbortError'));
        });
      })) as typeof fetch;

    const result = await lookupNearestStation(HOTEL, { fetchFn: hangingFetch, timeoutMs: 10 });
    expect(result).toEqual({ status: 'unavailable', reason: 'timeout' });
    expect(aborted).toBe(true);
  });

  it('快取 key 依座標取到小數第 4 位', () => {
    expect(stationCacheKey({ lat: 35.68121, lng: 139.76713 })).toBe(
      stationCacheKey({ lat: 35.68124, lng: 139.76709 }),
    );
    expect(stationCacheKey({ lat: 35.68121, lng: 139.76713 })).not.toBe(
      stationCacheKey({ lat: 35.6826, lng: 139.76713 }),
    );
  });

  it('LocalStorageStationCache 寫入、讀取、壞資料與配額錯誤', () => {
    const storage = new MemoryStorage();
    const cache = new LocalStorageStationCache(storage);
    const key = stationCacheKey(HOTEL);
    expect(cache.get(key)).toBeNull();

    const result: StationLookupResult = {
      status: 'found',
      station: { name: '東京站', distanceKm: 0.12, kind: 'metro' },
    };
    cache.set(key, result);
    expect(cache.get(key)).toEqual(result);

    storage.throwOnSet = true;
    expect(() => cache.set('other', { status: 'none' })).not.toThrow();

    const brokenStorage = new MemoryStorage();
    brokenStorage.setItem('schedmytour:station-cache:v1', '{broken');
    const brokenCache = new LocalStorageStationCache(brokenStorage);
    expect(brokenCache.get(key)).toBeNull();
    brokenCache.set(key, result);
    expect(brokenCache.get(key)).toEqual(result);
  });
});
