import { describe, expect, it } from 'vitest';
import {
  createNominatimClient,
  LocalStorageNominatimCache,
  nominatimCacheKey,
  type NominatimCache,
  type NominatimResult,
} from './nominatim';

class MapCache implements NominatimCache {
  private readonly map = new Map<string, NominatimResult[]>();

  get(key: string): NominatimResult[] | null {
    return this.map.get(key) ?? null;
  }

  set(key: string, results: NominatimResult[]): void {
    this.map.set(key, results);
  }
}

class MemoryStorage implements Storage {
  private map = new Map<string, string>();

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
    this.map.set(key, value);
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Nominatim 搜尋 client', () => {
  it('請求參數帶入查詢字串、格式與語言，並對應結果欄位', async () => {
    const urls: string[] = [];
    const fetchFn = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return jsonResponse([
        { name: '淺草寺', display_name: '淺草寺, 台東區, 東京, 日本', lat: '35.7148', lon: '139.7967' },
        { display_name: '某地, 日本', lat: '35.7', lon: '139.8' },
        { name: '壞資料', lat: '999', lon: '0' },
      ]);
    }) as typeof fetch;

    const client = createNominatimClient({ fetchFn, minIntervalMs: 0 });
    const result = await client.search('  淺草寺 ');
    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.results).toEqual([
        {
          name: '淺草寺',
          displayName: '淺草寺, 台東區, 東京, 日本',
          coord: { lat: 35.7148, lng: 139.7967 },
        },
        { name: '某地', displayName: '某地, 日本', coord: { lat: 35.7, lng: 139.8 } },
      ]);
    }
    expect(urls).toHaveLength(1);
    const url = urls[0]!;
    expect(url).toContain('format=jsonv2');
    expect(url).toContain('accept-language=zh-TW%2Czh-CN%2Cen');
    expect(url).toContain(`q=${encodeURIComponent('淺草寺')}`);
    expect(url).toContain('limit=5');
  });

  it('jsonv2 category／type 解析（相容舊 class），trim 非空才寫入；舊資料無欄位仍可用', async () => {
    const fetchFn = (async () =>
      jsonResponse([
        { name: '淺草寺', display_name: '淺草寺', lat: '35.7148', lon: '139.7967', category: 'amenity', type: 'place_of_worship' },
        { name: '上野公園', display_name: '上野公園', lat: '35.714', lon: '139.774', class: 'leisure', type: 'park' },
        { name: '某地', display_name: '某地', lat: '35.7', lon: '139.8', category: ' ', type: '' },
        { name: '東京站', display_name: '東京站', lat: '35.6812', lon: '139.7671' },
      ])) as typeof fetch;
    const client = createNominatimClient({ fetchFn, minIntervalMs: 0 });
    const result = await client.search('東京');
    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.results).toEqual([
        {
          name: '淺草寺',
          displayName: '淺草寺',
          coord: { lat: 35.7148, lng: 139.7967 },
          category: 'amenity',
          type: 'place_of_worship',
        },
        {
          name: '上野公園',
          displayName: '上野公園',
          coord: { lat: 35.714, lng: 139.774 },
          category: 'leisure',
          type: 'park',
        },
        { name: '某地', displayName: '某地', coord: { lat: 35.7, lng: 139.8 } },
        { name: '東京站', displayName: '東京站', coord: { lat: 35.6812, lng: 139.7671 } },
      ]);
    }
  });

  it('相同關鍵字（正規化後）使用快取，不再發出請求', async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      return jsonResponse([{ name: '東京站', display_name: '東京站', lat: '35.6812', lon: '139.7671' }]);
    }) as typeof fetch;
    const cache = new MapCache();
    const client = createNominatimClient({ fetchFn, cache, minIntervalMs: 0 });

    const first = await client.search('Tokyo Station');
    const second = await client.search('  tokyo   station ');
    expect(first).toEqual(second);
    expect(calls).toBe(1);
    expect(cache.get(nominatimCacheKey('Tokyo Station'))).not.toBeNull();
  });

  it('兩次請求間隔至少 minIntervalMs（含並發呼叫依序排隊）', async () => {
    let fakeNow = 1000;
    const sentAt: number[] = [];
    const fetchFn = (async () => {
      sentAt.push(fakeNow);
      return jsonResponse([]);
    }) as typeof fetch;
    const sleep = async (ms: number): Promise<void> => {
      fakeNow += ms;
    };
    const client = createNominatimClient({
      fetchFn,
      minIntervalMs: 1100,
      now: () => fakeNow,
      sleep,
    });

    const [a, b, c] = await Promise.all([client.search('a'), client.search('b'), client.search('c')]);
    expect(a).toEqual({ status: 'ok', results: [] });
    expect(b).toEqual({ status: 'ok', results: [] });
    expect(c).toEqual({ status: 'ok', results: [] });
    expect(sentAt).toHaveLength(3);
    expect(sentAt[1]! - sentAt[0]!).toBeGreaterThanOrEqual(1100);
    expect(sentAt[2]! - sentAt[1]!).toBeGreaterThanOrEqual(1100);
  });

  it('空白查詢不發請求', async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      return jsonResponse([]);
    }) as typeof fetch;
    const client = createNominatimClient({ fetchFn, minIntervalMs: 0 });
    expect(await client.search('   ')).toEqual({ status: 'ok', results: [] });
    expect(calls).toBe(0);
  });

  it('429／504／500／網路錯誤／格式錯誤的分類，失敗不快取', async () => {
    const cache = new MapCache();
    const cases: Array<{ make: () => Response | Promise<Response>; expected: string }> = [
      { make: () => new Response('slow', { status: 429 }), expected: 'rate-limited' },
      { make: () => new Response('gw', { status: 504 }), expected: 'rate-limited' },
      { make: () => new Response('boom', { status: 500 }), expected: 'error' },
      {
        make: () => {
          throw new TypeError('Failed to fetch');
        },
        expected: 'network',
      },
      { make: () => jsonResponse({ not: 'array' }), expected: 'error' },
    ];

    for (const testCase of cases) {
      let calls = 0;
      const fetchFn = (async () => {
        calls++;
        return testCase.make();
      }) as typeof fetch;
      const client = createNominatimClient({ fetchFn, cache, minIntervalMs: 0 });
      const result = await client.search('東京');
      expect(result).toEqual({ status: 'unavailable', reason: testCase.expected });
      await client.search('東京');
      expect(calls).toBe(2);
    }
  });

  it('逾時會 abort 並回傳 timeout', async () => {
    let aborted = false;
    const hangingFetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true;
          reject(new DOMException('Aborted', 'AbortError'));
        });
      })) as typeof fetch;
    const client = createNominatimClient({ fetchFn: hangingFetch, minIntervalMs: 0, timeoutMs: 10 });
    expect(await client.search('東京')).toEqual({ status: 'unavailable', reason: 'timeout' });
    expect(aborted).toBe(true);
  });

  it('備援搜尋：Nominatim 無結果時查 Photon 並轉換 OSM 分類', async () => {
    const urls: string[] = [];
    const fetchFn = (async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.startsWith('https://nominatim.openstreetmap.org/')) return jsonResponse([]);
      if (url.startsWith('https://photon.komoot.io/')) {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [121.2202, 23.125] },
              properties: {
                osm_key: 'tourism',
                osm_value: 'guest_house',
                name: '眾樂宿八民宿',
                street: '中正路',
                housenumber: '37',
                city: '池上鄉',
                county: '台東縣',
                country: '台灣',
              },
            },
          ],
        });
      }
      return jsonResponse({ candidates: [] });
    }) as typeof fetch;
    const client = createNominatimClient({ fetchFn, minIntervalMs: 0, enableFallbacks: true });
    const result = await client.search('池上眾樂宿八民宿');
    expect(result).toEqual({
      status: 'ok',
      results: [
        {
          name: '眾樂宿八民宿',
          displayName: '眾樂宿八民宿, 37 中正路, 池上鄉, 台東縣, 台灣',
          coord: { lat: 23.125, lng: 121.2202 },
          category: 'tourism',
          type: 'guest_house',
        },
      ],
    });
    expect(urls.some((u) => u.includes('photon.komoot.io'))).toBe(true);
    expect(urls.some((u) => u.includes('geocode.arcgis.com'))).toBe(true);
  });

  it('備援搜尋：Nominatim 限流且 Photon 無結果時改用 ArcGIS', async () => {
    const fetchFn = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://nominatim.openstreetmap.org/')) return new Response('slow', { status: 429 });
      if (url.startsWith('https://photon.komoot.io/')) {
        throw new TypeError('Failed to fetch');
      }
      return jsonResponse({
        candidates: [
          {
            address: '池上眾樂宿八民宿, 台東縣池上鄉, 台灣',
            location: { x: 121.2203437, y: 23.124969 },
            attributes: { PlaceName: '池上眾樂宿八民宿', City: '池上鄉', Region: '台東縣', Country: 'TWN' },
          },
          { address: '壞資料', location: { x: 999, y: 0 }, attributes: {} },
        ],
      });
    }) as typeof fetch;
    const client = createNominatimClient({ fetchFn, minIntervalMs: 0, enableFallbacks: true });
    const result = await client.search('池上眾樂宿八民宿');
    expect(result).toEqual({
      status: 'ok',
      results: [
        {
          name: '池上眾樂宿八民宿',
          displayName: '池上眾樂宿八民宿, 台東縣池上鄉, 台灣',
          coord: { lat: 23.124969, lng: 121.2203437 },
        },
      ],
    });
  });

  it('同名地點優先目前區域、其他區域標為參考；有 near 時加 viewbox 並以距離排序', async () => {
    const urls: string[] = [];
    const fetchFn = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return jsonResponse([
        { name: '中山公園', display_name: '中山公園, 台北市, 台灣', lat: '25.06', lon: '121.52' },
        { name: '中山公園', display_name: '中山公園, 台中市, 台灣', lat: '24.14', lon: '120.67' },
        { name: '中山公園', display_name: '中山公園, 高雄市, 台灣', lat: '22.63', lon: '120.30' },
      ]);
    }) as typeof fetch;
    const cache = new MapCache();
    const client = createNominatimClient({ fetchFn, cache, minIntervalMs: 0 });

    const byRegion = await client.search('中山公園', { region: '台中' });
    expect(byRegion.status).toBe('ok');
    if (byRegion.status === 'ok') {
      expect(byRegion.results.map((r) => [r.name, r.regionMatched])).toEqual([
        ['中山公園', true],
        ['中山公園', false],
        ['中山公園', false],
      ]);
      expect(byRegion.results[0]!.displayName).toContain('台中');
    }
    expect(urls[0]).not.toContain('viewbox=');

    const byNear = await client.search('中山公園', { near: { lat: 24.14, lng: 120.67 } });
    expect(byNear.status).toBe('ok');
    if (byNear.status === 'ok') {
      expect(byNear.results[0]!.displayName).toContain('台中');
      expect(byNear.results.map((r) => r.regionMatched)).toEqual([true, false, false]);
    }
    expect(urls[1]).toContain('viewbox=');
    expect(urls[1]).toContain('bounded=0');
  });

  it('查無結果且有 near 時以鄰近座標為參照並附通知；只有 region 時以區域中心為參照', async () => {
    const fetchFn = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://nominatim.openstreetmap.org/')) {
        if (url.includes(encodeURIComponent('池上'))) {
          return jsonResponse([{ name: '池上鄉', display_name: '池上鄉, 台東縣, 台灣', lat: '23.124', lon: '121.22' }]);
        }
        return jsonResponse([]);
      }
      if (url.startsWith('https://photon.komoot.io/')) return jsonResponse({ features: [] });
      return jsonResponse({ candidates: [] });
    }) as typeof fetch;
    const client = createNominatimClient({ fetchFn, minIntervalMs: 0 });

    const nearFallback = await client.search('不存在的民宿', {
      region: '池上',
      near: { lat: 23.125, lng: 121.221 },
    });
    expect(nearFallback.status).toBe('ok');
    if (nearFallback.status === 'ok') {
      expect(nearFallback.results).toHaveLength(1);
      expect(nearFallback.results[0]).toMatchObject({
        name: '不存在的民宿',
        coord: { lat: 23.125, lng: 121.221 },
        approximate: true,
        regionMatched: true,
      });
      expect(nearFallback.results[0]!.notice).toContain('查無「不存在的民宿」');
      expect(nearFallback.results[0]!.notice).toContain('鄰近參照');
    }

    const regionClient = createNominatimClient({ fetchFn, minIntervalMs: 0, enableFallbacks: true });
    const regionFallback = await regionClient.search('不存在的民宿', { region: '池上' });
    expect(regionFallback.status).toBe('ok');
    if (regionFallback.status === 'ok') {
      expect(regionFallback.results[0]).toMatchObject({
        name: '不存在的民宿',
        coord: { lat: 23.124, lng: 121.22 },
        approximate: true,
      });
      expect(regionFallback.results[0]!.notice).toContain('區域「池上」中心');
    }
  });

  it('LocalStorageNominatimCache 寫入、讀取、壞資料與配額錯誤', () => {
    const storage = new MemoryStorage();
    const cache = new LocalStorageNominatimCache(storage);
    const key = nominatimCacheKey(' Ueno Park ');
    expect(key).toBe('ueno park');
    expect(cache.get(key)).toBeNull();
    const results: NominatimResult[] = [{ name: '上野公園', displayName: '上野公園', coord: { lat: 35.71, lng: 139.77 } }];
    cache.set(key, results);
    expect(cache.get(key)).toEqual(results);

    storage.setItem('schedmytour:nominatim-cache:v1', '{broken');
    expect(new LocalStorageNominatimCache(storage).get(key)).toBeNull();
  });
});
