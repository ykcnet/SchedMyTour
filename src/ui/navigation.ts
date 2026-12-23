import type { Coord, NavigationProvider } from '../model/types';

export const NAVIGATION_PROVIDERS: NavigationProvider[] = ['google', 'amap', 'baidu'];

export const NAVIGATION_PROVIDER_LABELS: Record<NavigationProvider, string> = {
  google: 'Google Maps',
  amap: '高德地圖',
  baidu: '百度地圖',
};

/** 未設定或未知值一律回退 Google Maps（舊行程相容） */
export function normalizeNavigationProvider(value: unknown): NavigationProvider {
  return value === 'amap' || value === 'baidu' ? value : 'google';
}

export function navigationProviderLabel(value: unknown): string {
  return NAVIGATION_PROVIDER_LABELS[normalizeNavigationProvider(value)];
}

const PI = Math.PI;
const GCJ_A = 6378245.0;
const GCJ_EE = 0.00669342162296594323;

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function outOfChina(lat: number, lng: number): boolean {
  // 台灣使用 WGS84，不做中國大陸 GCJ-02／BD-09 偏移
  if (lat >= 21.5 && lat <= 25.5 && lng >= 119 && lng <= 122.5) return true;
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
}

function transformLat(x: number, y: number): number {
  let ret = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3;
  ret += ((20 * Math.sin(y * PI) + 40 * Math.sin((y / 3) * PI)) * 2) / 3;
  ret += ((160 * Math.sin((y / 12) * PI) + 320 * Math.sin((y * PI) / 30)) * 2) / 3;
  return ret;
}

function transformLng(x: number, y: number): number {
  let ret = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3;
  ret += ((20 * Math.sin(x * PI) + 40 * Math.sin((x / 3) * PI)) * 2) / 3;
  ret += ((150 * Math.sin((x / 12) * PI) + 300 * Math.sin((x / 30) * PI)) * 2) / 3;
  return ret;
}

/** WGS84（OSM／Google）→ GCJ-02（高德）；中國境外座標原樣回傳 */
export function wgs84ToGcj02(coord: Coord): Coord {
  if (outOfChina(coord.lat, coord.lng)) return coord;
  let dLat = transformLat(coord.lng - 105, coord.lat - 35);
  let dLng = transformLng(coord.lng - 105, coord.lat - 35);
  const radLat = (coord.lat / 180) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - GCJ_EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180) / (((GCJ_A * (1 - GCJ_EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180) / ((GCJ_A / sqrtMagic) * Math.cos(radLat) * PI);
  return { lat: round6(coord.lat + dLat), lng: round6(coord.lng + dLng) };
}

/** GCJ-02 → BD-09（百度） */
export function gcj02ToBd09(coord: Coord): Coord {
  const z =
    Math.sqrt(coord.lng * coord.lng + coord.lat * coord.lat) +
    0.00002 * Math.sin((coord.lat * PI * 3000) / 180);
  const theta =
    Math.atan2(coord.lat, coord.lng) + 0.000003 * Math.cos((coord.lng * PI * 3000) / 180);
  return { lat: round6(z * Math.sin(theta) + 0.006), lng: round6(z * Math.cos(theta) + 0.0065) };
}

/** WGS84 → BD-09（百度） */
export function wgs84ToBd09(coord: Coord): Coord {
  if (outOfChina(coord.lat, coord.lng)) return coord;
  return gcj02ToBd09(wgs84ToGcj02(coord));
}

function num(value: number): string {
  return String(round6(value));
}

/** 以文字查詢（機場、港口、車站等）開啟所選導航系統 */
export function navigationQueryUrl(provider: unknown, query: string): string {
  const kind = normalizeNavigationProvider(provider);
  const encoded = encodeURIComponent(query);
  if (kind === 'amap') return `https://uri.amap.com/search?keyword=${encoded}&callnative=0`;
  if (kind === 'baidu') {
    return `https://api.map.baidu.com/geocoder?address=${encoded}&output=html&src=webapp.schedmytour`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encoded}`;
}

/** 以座標（可附名稱）開啟所選導航系統的地點標記／導航 */
export function navigationCoordUrl(provider: unknown, coord: Coord, name = ''): string {
  const kind = normalizeNavigationProvider(provider);
  if (kind === 'amap') {
    const c = wgs84ToGcj02(coord);
    const label = encodeURIComponent(name.trim() || '目的地');
    return `https://uri.amap.com/marker?position=${num(c.lng)},${num(c.lat)}&name=${label}&coordinate=gaode&callnative=0`;
  }
  if (kind === 'baidu') {
    const c = wgs84ToBd09(coord);
    const label = encodeURIComponent(name.trim() || '目的地');
    return `https://api.map.baidu.com/marker?location=${num(c.lat)},${num(c.lng)}&title=${label}&content=${label}&output=html&coord_type=bd09ll&src=webapp.schedmytour`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${coord.lat},${coord.lng}`)}`;
}

/** 以大眾運輸開啟所選導航系統的路線規劃（起訖座標 WGS84，高德／百度自動轉換座標） */
export function navigationTransitUrl(
  provider: unknown,
  from: Coord,
  to: Coord,
  fromName = '',
  toName = '',
): string {
  const kind = normalizeNavigationProvider(provider);
  if (kind === 'amap') {
    const f = wgs84ToGcj02(from);
    const t = wgs84ToGcj02(to);
    const fromLabel = encodeURIComponent(fromName.trim() || '起點');
    const toLabel = encodeURIComponent(toName.trim() || '終點');
    return `https://uri.amap.com/navigation?from=${num(f.lng)},${num(f.lat)},${fromLabel}&to=${num(t.lng)},${num(t.lat)},${toLabel}&mode=bus&policy=1&coordinate=gaode&callnative=0`;
  }
  if (kind === 'baidu') {
    const f = wgs84ToBd09(from);
    const t = wgs84ToBd09(to);
    const origin = encodeURIComponent(`${fromName.trim() || '起點'}|${num(f.lat)},${num(f.lng)}`);
    const destination = encodeURIComponent(`${toName.trim() || '終點'}|${num(t.lat)},${num(t.lng)}`);
    return `https://api.map.baidu.com/direction?origin=${origin}&destination=${destination}&mode=transit&output=html&coord_type=bd09ll&src=webapp.schedmytour`;
  }
  const origin = encodeURIComponent(`${from.lat},${from.lng}`);
  const destination = encodeURIComponent(`${to.lat},${to.lng}`);
  return `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}&travelmode=transit`;
}
