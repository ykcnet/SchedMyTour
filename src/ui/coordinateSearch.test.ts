import { describe, expect, it } from 'vitest';
import type { NominatimResult } from '../services/nominatim';
import { applyDayTripSearchPick, applyLodgingSearchPick, applyPlaceSearchPick } from './coordinateSearch';

const RESULT: NominatimResult = {
  name: '東京站',
  displayName: '東京站, 丸之內, 千代田區, 東京, 日本',
  coord: { lat: 35.681236, lng: 139.767125 },
};

describe('OSM 搜尋結果帶入表單', () => {
  it('住宿：空白名稱與地址一併帶入，座標一定更新', () => {
    expect(
      applyLodgingSearchPick({ name: '', address: '  ', lat: '', lng: '' }, RESULT),
    ).toEqual({
      name: '東京站',
      address: '東京站, 丸之內, 千代田區, 東京, 日本',
      lat: '35.681236',
      lng: '139.767125',
    });
  });

  it('住宿：已輸入的名稱與地址不被覆蓋，只更新座標', () => {
    expect(
      applyLodgingSearchPick(
        { name: '我的飯店', address: '手動地址', lat: '35.0', lng: '139.0' },
        RESULT,
      ),
    ).toEqual({
      name: '我的飯店',
      address: '手動地址',
      lat: '35.681236',
      lng: '139.767125',
    });
  });

  it('當日往返中心點：空白名稱帶入，座標更新；已填名稱保留', () => {
    expect(applyDayTripSearchPick({ centerName: '', centerLat: '', centerLng: '' }, RESULT)).toEqual({
      centerName: '東京站',
      centerLat: '35.681236',
      centerLng: '139.767125',
    });
    expect(
      applyDayTripSearchPick({ centerName: '鎌倉站', centerLat: '35.3', centerLng: '139.5' }, RESULT),
    ).toEqual({
      centerName: '鎌倉站',
      centerLat: '35.681236',
      centerLng: '139.767125',
    });
  });

  it('景點：空白名稱帶入，座標更新；已填名稱保留', () => {
    expect(applyPlaceSearchPick({ name: '', lat: '', lng: '' }, RESULT)).toEqual({
      name: '東京站',
      lat: '35.681236',
      lng: '139.767125',
    });
    expect(applyPlaceSearchPick({ name: '淺草寺', lat: '35.7', lng: '139.7' }, RESULT)).toEqual({
      name: '淺草寺',
      lat: '35.681236',
      lng: '139.767125',
    });
  });
});
