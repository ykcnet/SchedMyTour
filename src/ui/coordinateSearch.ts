import type { NominatimResult, NominatimSearchResult } from '../services/nominatim';
import { el } from './dom';

export interface LodgingSearchValues {
  name: string;
  address: string;
  lat: string;
  lng: string;
}

/** 從 OSM 搜尋結果帶入住宿：座標一定更新，名稱與地址只在原本空白時帶入 */
export function applyLodgingSearchPick(
  values: LodgingSearchValues,
  result: NominatimResult,
): LodgingSearchValues {
  return {
    name: values.name.trim() === '' ? result.name : values.name,
    address: values.address.trim() === '' ? result.displayName : values.address,
    lat: String(result.coord.lat),
    lng: String(result.coord.lng),
  };
}

export interface DayTripSearchValues {
  centerName: string;
  centerLat: string;
  centerLng: string;
}

/** 從 OSM 搜尋結果帶入當日往返中心點：座標一定更新，名稱只在空白時帶入 */
export function applyDayTripSearchPick(
  values: DayTripSearchValues,
  result: NominatimResult,
): DayTripSearchValues {
  return {
    centerName: values.centerName.trim() === '' ? result.name : values.centerName,
    centerLat: String(result.coord.lat),
    centerLng: String(result.coord.lng),
  };
}

export interface PlaceSearchValues {
  name: string;
  lat: string;
  lng: string;
}

/** 從 OSM 搜尋結果帶入景點：座標一定更新，名稱只在原本空白時帶入（不覆蓋既有標籤、停留時間、備註等） */
export function applyPlaceSearchPick(
  values: PlaceSearchValues,
  result: NominatimResult,
): PlaceSearchValues {
  return {
    name: values.name.trim() === '' ? result.name : values.name,
    lat: String(result.coord.lat),
    lng: String(result.coord.lng),
  };
}

function unavailableText(reason: string): string {
  switch (reason) {
    case 'rate-limited':
      return '伺服器限流';
    case 'timeout':
      return '連線逾時';
    case 'network':
      return '網路錯誤';
    default:
      return '服務錯誤';
  }
}

export interface CoordinateSearchOptions {
  placeholder: string;
  search: (query: string) => Promise<NominatimSearchResult>;
  onPick: (result: NominatimResult) => void;
}

/**
 * 表單內嵌的 OSM 地點搜尋框（住宿、當日往返中心點、景點共用）。
 * 只有按下「搜尋地點」或在搜尋框按 Enter 才會送出請求；不自動 autocomplete。
 */
export function createCoordinateSearchBox(options: CoordinateSearchOptions): HTMLElement {
  const input = el('input', { type: 'text', name: 'coordSearch', placeholder: options.placeholder });
  const status = el('p', { class: 'field-hint', role: 'status' }, '');
  const resultsBox = el('div', { class: 'search-results' });
  let loading = false;

  async function run(): Promise<void> {
    if (loading) return;
    const query = input.value.trim();
    if (query === '') {
      status.textContent = '請輸入搜尋關鍵字';
      resultsBox.replaceChildren();
      return;
    }
    loading = true;
    status.textContent = '搜尋中…';
    resultsBox.replaceChildren();
    try {
      const response = await options.search(query);
      if (response.status === 'ok') {
        if (response.results.length === 0) {
          status.textContent = '找不到符合的地點';
          return;
        }
        status.textContent = '';
        resultsBox.replaceChildren(
          el(
            'ul',
            { class: 'result-list' },
            ...response.results.map((result) =>
              el(
                'li',
                { class: 'search-result' },
                el(
                  'div',
                  { class: 'search-result-info' },
                  el('strong', {}, result.name),
                  result.approximate
                    ? el('span', { class: 'badge sev-warning' }, '無法查找・以鄰近為參照')
                    : result.regionMatched === true
                      ? el('span', { class: 'badge badge-done' }, '區域內')
                      : result.regionMatched === false
                        ? el('span', { class: 'badge badge-draft' }, '其他區域（參考）')
                        : null,
                  el('span', { class: 'meta' }, result.displayName),
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    class: 'btn btn-sm',
                    onclick: () => {
                      options.onPick(result);
                      status.textContent = result.approximate
                        ? `已帶入鄰近參照（無法查找）：${result.name}（${result.coord.lat}, ${result.coord.lng}）`
                        : `已帶入：${result.name}（${result.coord.lat}, ${result.coord.lng}）`;
                    },
                  },
                  '帶入',
                ),
              ),
            ),
          ),
        );
      } else {
        status.textContent = `搜尋失敗：${unavailableText(response.reason)}，請稍後再試`;
      }
    } catch {
      status.textContent = '搜尋失敗：網路錯誤，請稍後再試';
    } finally {
      loading = false;
    }
  }

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void run();
    }
  });

  return el(
    'div',
    { class: 'coord-search' },
    el(
      'div',
      { class: 'search-row' },
      input,
      el('button', { type: 'button', class: 'btn btn-sm', onclick: () => void run() }, '搜尋地點'),
    ),
    el(
      'p',
      { class: 'field-hint' },
      '使用 OSM Nominatim（查無結果自動備援 Photon／ArcGIS）：按搜尋才送出，兩次搜尋至少間隔 1.1 秒，結果會快取。同名地點會優先列出目前段區域，其他區域標為參考；都找不到時提供鄰近參照座標。',
    ),
    status,
    resultsBox,
  );
}
