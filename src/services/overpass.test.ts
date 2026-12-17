import { describe, expect, it } from 'vitest';
import { haversineKm } from '../check/engine';
import {
  buildStationQuery,
  classifyStationKind,
  findNearestStations,
  LocalStorageStationCache,
  lookupNearestStation,
  OVERPASS_ENDPOINTS,
  regionalOverpassEndpoints,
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
  calls: Array<{ url: string; query: string }>;
}

type Responder = (url: string) => Response | Promise<Response>;

function mockFetch(responders: Responder[] | Responder): MockFetch {
  const calls: Array<{ url: string; query: string }> = [];
  const list = Array.isArray(responders) ? responders : [responders];
  let index = 0;
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === 'string' ? init.body : '';
    calls.push({ url, query: decodeURIComponent(body.replace(/^data=/, '')) });
    const responder = list[Math.min(index, list.length - 1)]!;
    index++;
    return responder(url);
  }) as typeof fetch;
  return { fetchFn, calls };
}

const HOTEL = { lat: 35.6812, lng: 139.7671 };
const ENDPOINTS = ['https://a.test/api', 'https://b.test/api'];

describe('Overpass 最近車站查詢', () => {
  it('查詢參數：半徑 5 km、timeout 15 秒、單一查詢取得站點與地鐵出入口', () => {
    const query = buildStationQuery(HOTEL);
    expect(query).toContain('[timeout:15]');
    expect(query).toContain('around:5000,35.6812,139.7671');
    expect(query).toContain('station|halt|subway_entrance');
    expect(query).toContain('out center tags;');
    expect(OVERPASS_ENDPOINTS).toContain('https://overpass-api.de/api/interpreter');
    expect(OVERPASS_ENDPOINTS).toContain('https://maps.mail.ru/osm/tools/overpass/api/interpreter');
    expect(OVERPASS_ENDPOINTS).toContain('https://overpass.private.coffee/api/interpreter');
    expect(OVERPASS_ENDPOINTS.length).toBeGreaterThan(1);
  });

  it('regionalOverpassEndpoints 依座標選 ovp 區域端點，不在涵蓋範圍時回傳空陣列', () => {
    expect(regionalOverpassEndpoints({ lat: 35.6812, lng: 139.7671 })).toEqual([
      'https://ovp.dresel.systems/api-as/interpreter',
    ]);
    expect(regionalOverpassEndpoints({ lat: 25.033, lng: 121.5654 })).toEqual([
      'https://ovp.dresel.systems/api-as/interpreter',
    ]);
    expect(regionalOverpassEndpoints({ lat: 48.8566, lng: 2.3522 })).toEqual([
      'https://ovp.dresel.systems/api/interpreter',
    ]);
    expect(regionalOverpassEndpoints({ lat: 40.7128, lng: -74.006 })).toEqual([
      'https://ovp.dresel.systems/api-na/interpreter',
    ]);
    expect(regionalOverpassEndpoints({ lat: -33.8688, lng: 151.2093 })).toEqual([
      'https://ovp.dresel.systems/api-oc/interpreter',
    ]);
    expect(regionalOverpassEndpoints({ lat: -23.5505, lng: -46.6333 })).toEqual([
      'https://ovp.dresel.systems/api-sa/interpreter',
    ]);
    expect(regionalOverpassEndpoints({ lat: 26.8206, lng: 30.8025 })).toEqual([
      'https://ovp.dresel.systems/api-af/interpreter',
    ]);
    expect(regionalOverpassEndpoints({ lat: 14.6349, lng: -90.5069 })).toEqual([
      'https://ovp.dresel.systems/api-ca/interpreter',
    ]);
    expect(regionalOverpassEndpoints({ lat: -70, lng: -100 })).toEqual([]);
  });

  it('預設端點順序：先試區域 ovp 端點（東京→api-as），成功即回傳', async () => {
    const mock = mockFetch(() =>
      jsonResponse({
        elements: [{ lat: 35.682, lon: 139.768, tags: { name: '東京站', railway: 'station', station: 'subway' } }],
      }),
    );
    const result = await lookupNearestStation(HOTEL, { fetchFn: mock.fetchFn });
    expect(result.status).toBe('found');
    expect(mock.calls[0]!.url).toBe('https://ovp.dresel.systems/api-as/interpreter');
    expect(mock.calls).toHaveLength(1);
  });

  it('區域端點回空結果時繼續試全域端點；全部失敗但區域端點回過合法空結果 → none 並快取', async () => {
    const mock = mockFetch([
      () => jsonResponse({ elements: [] }),
      () =>
        jsonResponse({
          elements: [{ lat: 35.682, lon: 139.768, tags: { name: '東京站', railway: 'station' } }],
        }),
    ]);
    const found = await lookupNearestStation(HOTEL, { fetchFn: mock.fetchFn });
    expect(found.status).toBe('found');
    expect(mock.calls[0]!.url).toBe('https://ovp.dresel.systems/api-as/interpreter');
    expect(mock.calls[1]!.url).toBe(OVERPASS_ENDPOINTS[0]);

    const cache = new MapCache();
    const allFailAfterEmpty = mockFetch([
      () => jsonResponse({ elements: [] }),
      () => new Response('capacity', { status: 502 }),
    ]);
    const none = await lookupNearestStation(HOTEL, {
      fetchFn: allFailAfterEmpty.fetchFn,
      cache,
    });
    expect(none).toEqual({ status: 'none' });
    expect(cache.get(stationCacheKey(HOTEL))).toEqual({ status: 'none' });
  });

  it('站點分類：subway_entrance 與 station=subway 為捷運；station/halt 其餘為火車', () => {
    expect(classifyStationKind({ tags: { railway: 'subway_entrance' } })).toBe('metro');
    expect(classifyStationKind({ tags: { railway: 'station', station: 'subway' } })).toBe('metro');
    expect(classifyStationKind({ tags: { railway: 'station' } })).toBe('rail');
    expect(classifyStationKind({ tags: { railway: 'halt' } })).toBe('rail');
    expect(classifyStationKind({ tags: { railway: 'tram_stop' } })).toBeNull();
    expect(classifyStationKind({})).toBeNull();
  });

  it('有捷運站時優先回傳最近捷運站（即使火車站更近），計算直線距離並寫入快取', async () => {
    const nearestMetro = { lat: 35.682, lon: 139.768 };
    const mock = mockFetch(() =>
      jsonResponse({
        elements: [
          { lat: 35.6813, lon: 139.7672, tags: { name: '東京站', railway: 'station', station: 'railway' } },
          { lat: 35.70, lon: 139.79, tags: { name: '較遠捷運站', railway: 'station', station: 'subway' } },
          { lat: nearestMetro.lat, lon: nearestMetro.lon, tags: { name: '東京地下鐵站', railway: 'station', station: 'subway' } },
          { lat: 35.6811, lon: 139.767, tags: { name: '出口', railway: 'subway_entrance' } },
        ],
      }),
    );
    const cache = new MapCache();
    const result = await lookupNearestStation(HOTEL, { fetchFn: mock.fetchFn, endpoints: ENDPOINTS, cache });

    expect(result.status).toBe('found');
    if (result.status === 'found') {
      expect(result.station).toMatchObject({ name: '出口', kind: 'metro' });
      expect(result.station.distanceKm).toBe(
        Math.round(haversineKm(HOTEL, { lat: 35.6811, lng: 139.767 }) * 100) / 100,
      );
    }
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]!.url).toBe(ENDPOINTS[0]);

    const cached = await lookupNearestStation(HOTEL, { fetchFn: mock.fetchFn, endpoints: ENDPOINTS, cache });
    expect(cached).toEqual(result);
    expect(mock.calls).toHaveLength(1);
  });

  it('沒有捷運站時 fallback 最近火車站（支援 way center 與未命名車站）', async () => {
    const mock = mockFetch(() =>
      jsonResponse({
        elements: [
          { center: { lat: 34.9858, lon: 135.7588 }, tags: { name: '京都站', railway: 'station' } },
          { center: { lat: 34.98, lon: 135.75 }, tags: { railway: 'halt' } },
        ],
      }),
    );
    const result = await lookupNearestStation({ lat: 34.986, lng: 135.759 }, { fetchFn: mock.fetchFn, endpoints: ENDPOINTS });
    expect(result.status).toBe('found');
    if (result.status === 'found') {
      expect(result.station).toMatchObject({ name: '京都站', kind: 'rail' });
      expect(result.station.distanceKm).toBe(
        Math.round(haversineKm({ lat: 34.986, lng: 135.759 }, { lat: 34.9858, lng: 135.7588 }) * 100) / 100,
      );
      expect(result.station.coord).toEqual({ lat: 34.9858, lng: 135.7588 });
    }
    expect(mock.calls).toHaveLength(1);
  });

  it('周邊沒有任何車站（合法空 elements）→ 確認過端點後回 none 並快取', async () => {
    const mock = mockFetch(() => jsonResponse({ elements: [] }));
    const cache = new MapCache();
    const single = [ENDPOINTS[0]!];
    const result = await lookupNearestStation(HOTEL, { fetchFn: mock.fetchFn, endpoints: single, cache });
    expect(result).toEqual({ status: 'none' });
    expect(cache.get(stationCacheKey(HOTEL))).toEqual({ status: 'none' });
    await lookupNearestStation(HOTEL, { fetchFn: mock.fetchFn, endpoints: single, cache });
    expect(mock.calls).toHaveLength(1);
  });

  it('單一端點 502 或回傳 HTTP 200 的 HTML 錯誤頁時，自動改用下一個端點', async () => {
    const gateway = new Response('capacity', { status: 502 });
    const htmlError = new Response('<!DOCTYPE html><html><body>runtime error</body></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html' },
    });
    const ok = jsonResponse({
      elements: [{ lat: 35.682, lon: 139.768, tags: { name: '東京站', railway: 'station' } }],
    });
    const mock = mockFetch([
      () => gateway,
      () => htmlError,
      () => ok,
    ]);
    const result = await lookupNearestStation(HOTEL, {
      fetchFn: mock.fetchFn,
      endpoints: ['https://a.test/api', 'https://b.test/api', 'https://c.test/api'],
    });
    expect(result.status).toBe('found');
    expect(mock.calls.map((c) => c.url)).toEqual([
      'https://a.test/api',
      'https://b.test/api',
      'https://c.test/api',
    ]);
  });

  it('全部端點失敗回傳 unavailable（429/504 為 rate-limited，失敗不快取可重試）', async () => {
    for (const status of [429, 504]) {
      const cache = new MapCache();
      const failing = mockFetch(() => new Response('busy', { status }));
      const first = await lookupNearestStation(HOTEL, {
        fetchFn: failing.fetchFn,
        endpoints: ENDPOINTS,
        cache,
      });
      expect(first).toEqual({ status: 'unavailable', reason: 'rate-limited' });
      expect(failing.calls).toHaveLength(2);

      const recovered = mockFetch(() =>
        jsonResponse({ elements: [{ lat: 35.682, lon: 139.768, tags: { name: '東京站', railway: 'station' } }] }),
      );
      const second = await lookupNearestStation(HOTEL, {
        fetchFn: recovered.fetchFn,
        endpoints: ENDPOINTS,
        cache,
      });
      expect(second.status).toBe('found');
    }
  });

  it('單一端點逾時 → timeout；網路失敗 → network；格式錯誤 → error', async () => {
    const hanging = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      })) as typeof fetch;
    expect(
      await lookupNearestStation(HOTEL, { fetchFn: hanging, endpoints: [ENDPOINTS[0]!], timeoutMs: 10 }),
    ).toEqual({ status: 'unavailable', reason: 'timeout' });

    const network = mockFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(
      await lookupNearestStation(HOTEL, {
        fetchFn: network.fetchFn,
        endpoints: [ENDPOINTS[0]!],
        timeoutMs: 10,
      }),
    ).toEqual({ status: 'unavailable', reason: 'network' });

    const badShape = mockFetch(() => jsonResponse({ nope: true }));
    expect(
      await lookupNearestStation(HOTEL, {
        fetchFn: badShape.fetchFn,
        endpoints: [ENDPOINTS[0]!],
        timeoutMs: 10,
      }),
    ).toEqual({ status: 'unavailable', reason: 'error' });
  });

  it('同時有捷運與火車時 findNearestStations 取最近捷運；只有無效座標時回傳 null', () => {
    const nearest = findNearestStations(
      [
        { lat: 35.6812, lon: 139.7671, tags: { name: '超近火車站', railway: 'station' } },
        { lat: 35.69, lon: 139.77, tags: { name: '較遠捷運站', railway: 'subway_entrance' } },
      ],
      HOTEL,
    );
    expect(nearest).toMatchObject({ name: '較遠捷運站', kind: 'metro' });
    expect(findNearestStations([{ lat: 999, lon: 0, tags: { railway: 'station' } }], HOTEL)).toBeNull();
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
      station: {
        name: '東京站',
        distanceKm: 0.12,
        kind: 'metro',
        coord: { lat: 35.682, lng: 139.768 },
      },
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
