/**
 * 景點分類標籤工具（純函式）：
 * - 文字欄位的逗號／頓號解析與格式化
 * - 依 Nominatim jsonv2 `category`／`type` 推測分類標籤
 * - 篩選與建議清單用的彙整／過濾
 */

/** 常用分類標籤（依常用程度排序；建議清單與篩選列皆以此順序優先） */
export const COMMON_PLACE_TAGS = [
  '美食',
  '寺廟',
  '自然',
  '博物館',
  '購物',
  '街市',
  '交通',
  '觀景',
  '住宿',
  '地標',
] as const;

const TAG_SEPARATOR = /[,，、]/;

/** 去重＋trim，保留首次出現順序 */
export function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim();
    if (tag === '' || seen.has(tag)) continue;
    seen.add(tag);
    result.push(tag);
  }
  return result;
}

/** 逗號／頓號分隔、trim、去空、去重（保留順序） */
export function parseTagsText(text: string): string[] {
  return normalizeTags(text.split(TAG_SEPARATOR));
}

/** tags 陣列 → 「a, b, c」逗號分隔文字 */
export function formatTagsText(tags: string[]): string {
  return normalizeTags(tags).join(', ');
}

const RESTAURANT_TYPES = new Set([
  'restaurant',
  'cafe',
  'fast_food',
  'bar',
  'pub',
  'ice_cream',
  'food_court',
  'biergarten',
]);
const LODGING_TYPES = new Set(['hotel', 'hostel', 'guest_house', 'motel', 'apartment']);
const MUSEUM_TYPES = new Set(['museum', 'gallery']);
const LANDMARK_TOURISM_TYPES = new Set(['attraction', 'theme_park', 'zoo', 'aquarium']);
const TEMPLE_TYPES = new Set(['temple', 'shrine', 'monastery', 'place_of_worship']);
const NATURE_LEISURE_TYPES = new Set(['park', 'garden', 'nature_reserve']);
const STATION_TYPES = new Set(['station', 'halt', 'tram_stop']);
const AEROWAY_TYPES = new Set(['aerodrome', 'terminal']);

/**
 * 依 Nominatim jsonv2 `category`／`type` 推測分類標籤（去重、大小寫正規化、未知回空陣列）。
 * 寺廟優先於地標（tourism／historic 的 temple 類型不歸地標）。
 */
export function inferTagsFromOsm(category?: string | null, type?: string | null): string[] {
  const cat = (category ?? '').trim().toLowerCase();
  const typ = (type ?? '').trim().toLowerCase();
  if (cat === '' && typ === '') return [];

  const tags: string[] = [];
  const push = (tag: string): void => {
    if (!tags.includes(tag)) tags.push(tag);
  };

  if (TEMPLE_TYPES.has(typ) || cat === 'religion') push('寺廟');

  if (cat === 'amenity' && RESTAURANT_TYPES.has(typ)) push('美食');
  if (cat === 'amenity' && typ === 'marketplace') push('街市');
  if (cat === 'shop') push('購物');
  if ((cat === 'tourism' && MUSEUM_TYPES.has(typ)) || (cat === 'amenity' && typ === 'arts_centre')) {
    push('博物館');
  }
  if (cat === 'tourism' && typ === 'viewpoint') push('觀景');
  if (cat === 'tourism' && LANDMARK_TOURISM_TYPES.has(typ)) push('地標');
  if (cat === 'historic' && !TEMPLE_TYPES.has(typ)) push('地標');
  if (cat === 'leisure' && NATURE_LEISURE_TYPES.has(typ)) push('自然');
  if (cat === 'natural') push('自然');
  if (cat === 'tourism' && LODGING_TYPES.has(typ)) push('住宿');
  if (cat === 'railway' && STATION_TYPES.has(typ)) push('交通');
  if (cat === 'public_transport') push('交通');
  if (cat === 'highway' && typ === 'bus_stop') push('交通');
  if (cat === 'aeroway' && AEROWAY_TYPES.has(typ)) push('交通');
  if (cat === 'amenity' && typ === 'ferry_terminal') push('交通');

  return tags;
}

interface Tagged {
  tags?: string[];
}

/** 彙整景點出現過的標籤，去重排序：常用標籤順序優先，其餘依 localeCompare。 */
export function collectPlaceTags(places: ReadonlyArray<Tagged>): string[] {
  const present = new Set<string>();
  for (const place of places) {
    for (const tag of normalizeTags(place.tags ?? [])) present.add(tag);
  }
  const commonIndex = new Map<string, number>(COMMON_PLACE_TAGS.map((tag, index) => [tag, index]));
  return [...present].sort((a, b) => {
    const ia = commonIndex.get(a);
    const ib = commonIndex.get(b);
    if (ia !== undefined && ib !== undefined) return ia - ib;
    if (ia !== undefined) return -1;
    if (ib !== undefined) return 1;
    return a.localeCompare(b);
  });
}

/**
 * 表單標籤自動完成：用 tag 取代最後一個逗號／頓號後的輸入片段，
 * 保留前面的分隔（含原本空白）並以 `, ` 結尾方便繼續輸入下一個。
 */
export function completeTagToken(text: string, tag: string): string {
  const lastSep = Math.max(text.lastIndexOf(','), text.lastIndexOf('，'), text.lastIndexOf('、'));
  const prefix = text.slice(0, lastSep + 1).trim();
  return prefix === '' ? `${tag}, ` : `${prefix} ${tag}, `;
}

/** 依單一標籤過濾；tag 為 null 時不篩選。 */
export function filterPlacesByTag<T extends Tagged>(places: T[], tag: string | null): T[] {
  if (!tag) return places;
  return places.filter((place) => normalizeTags(place.tags ?? []).includes(tag));
}
