import { describe, expect, it } from 'vitest';
import {
  COMMON_PLACE_TAGS,
  collectPlaceTags,
  completeTagToken,
  filterPlacesByTag,
  formatTagsText,
  inferTagsFromOsm,
  normalizeTags,
  parseTagsText,
} from './tags';

describe('parseTagsText／formatTagsText／normalizeTags', () => {
  it('逗號、頓號、全形逗號分隔，trim、去空、去重且保留順序', () => {
    expect(parseTagsText('寺廟, 夜市、美食， 寺廟 ,,  ')).toEqual(['寺廟', '夜市', '美食']);
    expect(parseTagsText('')).toEqual([]);
    expect(parseTagsText('   ')).toEqual([]);
    expect(parseTagsText('單一')).toEqual(['單一']);
  });

  it('formatTagsText 回傳「a, b, c」，去重', () => {
    expect(formatTagsText(['寺廟', ' 夜市 ', '寺廟', ''])).toBe('寺廟, 夜市');
    expect(formatTagsText([])).toBe('');
  });

  it('normalizeTags 去重＋trim，保留首次順序', () => {
    expect(normalizeTags([' a ', 'b', 'a', '  ', 'c'])).toEqual(['a', 'b', 'c']);
  });
});

describe('inferTagsFromOsm', () => {
  it('餐廳類 → 美食', () => {
    for (const type of ['restaurant', 'cafe', 'fast_food', 'bar', 'pub', 'ice_cream', 'food_court', 'biergarten']) {
      expect(inferTagsFromOsm('amenity', type)).toEqual(['美食']);
    }
  });

  it('marketplace → 街市；shop 任意 type → 購物', () => {
    expect(inferTagsFromOsm('amenity', 'marketplace')).toEqual(['街市']);
    expect(inferTagsFromOsm('shop', 'supermarket')).toEqual(['購物']);
    expect(inferTagsFromOsm('shop', '')).toEqual(['購物']);
  });

  it('museum／gallery／arts_centre → 博物館', () => {
    expect(inferTagsFromOsm('tourism', 'museum')).toEqual(['博物館']);
    expect(inferTagsFromOsm('tourism', 'gallery')).toEqual(['博物館']);
    expect(inferTagsFromOsm('amenity', 'arts_centre')).toEqual(['博物館']);
  });

  it('viewpoint → 觀景；attraction／theme_park／zoo／aquarium → 地標', () => {
    expect(inferTagsFromOsm('tourism', 'viewpoint')).toEqual(['觀景']);
    expect(inferTagsFromOsm('tourism', 'attraction')).toEqual(['地標']);
    expect(inferTagsFromOsm('tourism', 'theme_park')).toEqual(['地標']);
    expect(inferTagsFromOsm('tourism', 'zoo')).toEqual(['地標']);
    expect(inferTagsFromOsm('tourism', 'aquarium')).toEqual(['地標']);
  });

  it('historic 非寺廟類型 → 地標；historic 寺廟類型 → 寺廟', () => {
    expect(inferTagsFromOsm('historic', 'castle')).toEqual(['地標']);
    expect(inferTagsFromOsm('historic', 'monument')).toEqual(['地標']);
    expect(inferTagsFromOsm('historic', 'monastery')).toEqual(['寺廟']);
  });

  it('temple／shrine／monastery／place_of_worship／religion → 寺廟', () => {
    expect(inferTagsFromOsm('tourism', 'temple')).toEqual(['寺廟']);
    expect(inferTagsFromOsm('amenity', 'place_of_worship')).toEqual(['寺廟']);
    expect(inferTagsFromOsm('religion', 'buddhist')).toEqual(['寺廟']);
    expect(inferTagsFromOsm('amenity', 'shrine')).toEqual(['寺廟']);
  });

  it('leisure park／garden／nature_reserve、natural 任意 → 自然', () => {
    expect(inferTagsFromOsm('leisure', 'park')).toEqual(['自然']);
    expect(inferTagsFromOsm('leisure', 'garden')).toEqual(['自然']);
    expect(inferTagsFromOsm('leisure', 'nature_reserve')).toEqual(['自然']);
    expect(inferTagsFromOsm('natural', 'beach')).toEqual(['自然']);
    expect(inferTagsFromOsm('natural', 'peak')).toEqual(['自然']);
  });

  it('住宿類 tourism → 住宿', () => {
    for (const type of ['hotel', 'hostel', 'guest_house', 'motel', 'apartment']) {
      expect(inferTagsFromOsm('tourism', type)).toEqual(['住宿']);
    }
  });

  it('交通類 → 交通', () => {
    expect(inferTagsFromOsm('railway', 'station')).toEqual(['交通']);
    expect(inferTagsFromOsm('railway', 'halt')).toEqual(['交通']);
    expect(inferTagsFromOsm('railway', 'tram_stop')).toEqual(['交通']);
    expect(inferTagsFromOsm('public_transport', 'station')).toEqual(['交通']);
    expect(inferTagsFromOsm('highway', 'bus_stop')).toEqual(['交通']);
    expect(inferTagsFromOsm('aeroway', 'aerodrome')).toEqual(['交通']);
    expect(inferTagsFromOsm('aeroway', 'terminal')).toEqual(['交通']);
    expect(inferTagsFromOsm('amenity', 'ferry_terminal')).toEqual(['交通']);
  });

  it('大小寫正規化與空值', () => {
    expect(inferTagsFromOsm('AMENITY', 'RESTAURANT')).toEqual(['美食']);
    expect(inferTagsFromOsm(' Tourism ', ' Museum ')).toEqual(['博物館']);
    expect(inferTagsFromOsm(null, null)).toEqual([]);
    expect(inferTagsFromOsm(undefined, undefined)).toEqual([]);
    expect(inferTagsFromOsm('unknown', 'whatever')).toEqual([]);
    expect(inferTagsFromOsm('amenity', 'toilet')).toEqual([]);
  });

  it('多標籤去重：amenity=place_of_worship 不重複', () => {
    // 寺廟優先，且 amenity 的 place_of_worship 只推寺廟，不落入其他類別
    expect(inferTagsFromOsm('amenity', 'place_of_worship')).toEqual(['寺廟']);
  });
});

describe('collectPlaceTags／filterPlacesByTag', () => {
  it('常用標籤順序優先，其餘依 localeCompare', () => {
    const tags = collectPlaceTags([
      { tags: ['購物', '自訂甲', '美食'] },
      { tags: ['寺廟', '自訂乙'] },
    ]);
    // 常用順序：美食、寺廟、購物 在前；其餘字母排序
    const commonPart = tags.filter((t) => COMMON_PLACE_TAGS.includes(t as (typeof COMMON_PLACE_TAGS)[number]));
    expect(commonPart).toEqual(['美食', '寺廟', '購物']);
    const customPart = tags.filter((t) => !COMMON_PLACE_TAGS.includes(t as (typeof COMMON_PLACE_TAGS)[number]));
    expect(customPart).toEqual([...customPart].sort((a, b) => a.localeCompare(b)));
    expect(customPart).toContain('自訂甲');
    expect(customPart).toContain('自訂乙');
  });

  it('無標籤或空陣列不產生任何標籤', () => {
    expect(collectPlaceTags([{ tags: [] }, {}, { tags: ['', '  '] }])).toEqual([]);
  });

  it('filterPlacesByTag：null 不篩選、比對單一標籤', () => {
    const places = [
      { name: 'A', tags: ['美食', '寺廟'] },
      { name: 'B', tags: ['寺廟'] },
      { name: 'C', tags: ['自然'] },
    ];
    expect(filterPlacesByTag(places, null).map((p) => p.name)).toEqual(['A', 'B', 'C']);
    expect(filterPlacesByTag(places, '寺廟').map((p) => p.name)).toEqual(['A', 'B']);
    expect(filterPlacesByTag(places, '不存在').map((p) => p.name)).toEqual([]);
  });
});

describe('completeTagToken 表單自動完成', () => {
  it('無分隔時直接以 tag 取代整段並補逗號空白', () => {
    expect(completeTagToken('', '美食')).toBe('美食, ');
    expect(completeTagToken('美', '美食')).toBe('美食, ');
  });

  it('有半形逗號時保留前段與空格', () => {
    expect(completeTagToken('美食, 寺', '寺廟')).toBe('美食, 寺廟, ');
    expect(completeTagToken('美食,', '寺廟')).toBe('美食, 寺廟, ');
  });

  it('全形逗號與頓號同樣視為分隔', () => {
    expect(completeTagToken('美食，寺', '寺廟')).toBe('美食， 寺廟, ');
    expect(completeTagToken('美食、 購', '購物')).toBe('美食、 購物, ');
  });
});
