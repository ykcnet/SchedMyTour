import { describe, expect, it } from 'vitest';
import { validateExportFile } from '../model/validate';
import { buildExportFile } from '../storage/export';
import { makeTrip } from '../test/fixtures';
import {
  buildLodgingUpdate,
  pricingModeOf,
  setLodgingStation,
  stationKindLabel,
  type LodgingFormInput,
} from './lodging';

function inputOf(overrides: Partial<LodgingFormInput> = {}): LodgingFormInput {
  return {
    name: '東京站前飯店',
    lat: '35.6812',
    lng: '139.7671',
    checkIn: '2026-04-01',
    checkOut: '2026-04-04',
    address: '東京都千代田區',
    phone: '03-0000-0000',
    pricingMode: 'perNight',
    pricingAmount: '5000',
    pricingCurrency: 'twd',
    confirmationCode: 'CONF-1',
    notes: '含早餐',
    stationName: '',
    stationDistanceKm: '',
    ...overrides,
  };
}

describe('住宿表單更新', () => {
  it('更新既有住宿：保留 id 與其他資料、更新 updatedAt、通過 schema 驗證', () => {
    const trip = makeTrip();
    const before = structuredClone(trip);
    const seg = trip.segments[0]!;
    const lodgingId = seg.lodging!.id;

    const updated = buildLodgingUpdate(trip, seg.id, inputOf(), new Date('2026-05-01T00:00:00Z'));
    const lodging = updated.segments[0]!.lodging!;
    expect(lodging.id).toBe(lodgingId);
    expect(lodging).toMatchObject({
      name: '東京站前飯店',
      coord: { lat: 35.6812, lng: 139.7671 },
      checkIn: '2026-04-01',
      checkOut: '2026-04-04',
      address: '東京都千代田區',
      phone: '03-0000-0000',
      pricing: { mode: 'perNight', amount: 5000, currency: 'TWD' },
      confirmationCode: 'CONF-1',
      notes: '含早餐',
      nearestStation: null,
    });
    expect(updated.updatedAt).toBe('2026-05-01T00:00:00.000Z');
    expect(trip).toEqual(before);
    expect(updated.segments[1]).toEqual(trip.segments[1]);
    expect(validateExportFile(buildExportFile([updated])).ok).toBe(true);
  });

  it('段原本沒有住宿時新增一筆（新 UUID）', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.lodging = null;
    const updated = buildLodgingUpdate(trip, seg.id, inputOf({ pricingMode: 'none', pricingAmount: '' }));
    const lodging = updated.segments[0]!.lodging!;
    expect(lodging.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(lodging.pricing).toBeNull();
    expect(pricingModeOf(lodging)).toBe('none');
    expect(validateExportFile(buildExportFile([updated])).ok).toBe(true);
  });

  it('支援每晚單價與整段總價兩種計價方式', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const total = buildLodgingUpdate(
      trip,
      seg.id,
      inputOf({ pricingMode: 'total', pricingAmount: '16000', pricingCurrency: 'jpy' }),
    );
    expect(total.segments[0]!.lodging!.pricing).toEqual({
      mode: 'total',
      amount: 16000,
      currency: 'JPY',
    });
    expect(pricingModeOf(total.segments[0]!.lodging)).toBe('total');
  });

  it('手動車站資訊：名稱＋距離存為 manual；兩者皆空則清除', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const manual = buildLodgingUpdate(
      trip,
      seg.id,
      inputOf({ stationName: ' 東京站 ', stationDistanceKm: '0.35' }),
    );
    expect(manual.segments[0]!.lodging!.nearestStation).toEqual({
      name: '東京站',
      distanceKm: 0.35,
      kind: 'manual',
      coord: null,
    });
    expect(validateExportFile(buildExportFile([manual])).ok).toBe(true);

    // 距離四捨五入到小數點後 2 位
    const rounded = buildLodgingUpdate(
      trip,
      seg.id,
      inputOf({ stationName: '東京站', stationDistanceKm: '0.126' }),
    );
    expect(rounded.segments[0]!.lodging!.nearestStation!.distanceKm).toBe(0.13);

    const cleared = buildLodgingUpdate(manual, seg.id, inputOf());
    expect(cleared.segments[0]!.lodging!.nearestStation).toBeNull();
  });

  it('自動查詢的車站類型與座標可儲存；編輯不改車站欄位保留，改了就變手動', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const coord = { lat: 35.682, lng: 139.768 };
    const updated = buildLodgingUpdate(
      trip,
      seg.id,
      inputOf({ stationName: '東京站', stationDistanceKm: '0.12', stationKind: 'metro', stationCoord: coord }),
    );
    expect(updated.segments[0]!.lodging!.nearestStation).toEqual({
      name: '東京站',
      distanceKm: 0.12,
      kind: 'metro',
      coord,
    });
    expect(validateExportFile(buildExportFile([updated])).ok).toBe(true);

    const again = buildLodgingUpdate(
      updated,
      seg.id,
      inputOf({ stationName: '東京站', stationDistanceKm: '0.12' }),
    );
    expect(again.segments[0]!.lodging!.nearestStation).toEqual({
      name: '東京站',
      distanceKm: 0.12,
      kind: 'metro',
      coord,
    });

    const manual = buildLodgingUpdate(
      again,
      seg.id,
      inputOf({ stationName: '別站', stationDistanceKm: '0.12' }),
    );
    expect(manual.segments[0]!.lodging!.nearestStation).toEqual({
      name: '別站',
      distanceKm: 0.12,
      kind: 'manual',
      coord: null,
    });
  });

  it('setLodgingStation 寫入與清除最近車站、更新 updatedAt，且通過 schema 驗證', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const coord = { lat: 35.682, lng: 139.768 };
    const withStation = setLodgingStation(
      trip,
      seg.id,
      { name: '東京站', distanceKm: 0.12, kind: 'metro', coord },
      new Date('2026-05-01T00:00:00Z'),
    );
    expect(withStation.segments[0]!.lodging!.nearestStation).toEqual({
      name: '東京站',
      distanceKm: 0.12,
      kind: 'metro',
      coord,
    });
    expect(withStation.updatedAt).toBe('2026-05-01T00:00:00.000Z');
    expect(trip.segments[0]!.lodging!.nearestStation).toBeUndefined();
    expect(validateExportFile(buildExportFile([withStation])).ok).toBe(true);

    const cleared = setLodgingStation(withStation, seg.id, null);
    expect(cleared.segments[0]!.lodging!.nearestStation).toBeNull();

    const seg2 = trip.segments[1]!;
    expect(() => setLodgingStation(trip, seg2.id, null)).not.toThrow();
    const noLodging = makeTrip();
    const noLodgingSeg = noLodging.segments[0]!;
    noLodgingSeg.lodging = null;
    expect(() => setLodgingStation(noLodging, noLodgingSeg.id, null)).toThrow('尚未填寫住宿');
    expect(() => setLodgingStation(trip, 'missing', null)).toThrow('找不到');
  });

  it('stationKindLabel 顯示中文名稱', () => {
    expect(stationKindLabel('metro')).toBe('捷運／地鐵站');
    expect(stationKindLabel('rail')).toBe('火車站');
    expect(stationKindLabel('manual')).toBe('手動輸入');
  });

  it('錯誤輸入丟出對應錯誤', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    expect(() => buildLodgingUpdate(trip, seg.id, inputOf({ name: '  ' }))).toThrow('名稱');
    expect(() => buildLodgingUpdate(trip, seg.id, inputOf({ lat: '' }))).toThrow('座標');
    expect(() => buildLodgingUpdate(trip, seg.id, inputOf({ lng: 'abc' }))).toThrow('座標');
    expect(() => buildLodgingUpdate(trip, seg.id, inputOf({ pricingMode: 'perNight', pricingAmount: '' }))).toThrow('金額');
    expect(() => buildLodgingUpdate(trip, seg.id, inputOf({ pricingAmount: '-1' }))).toThrow('金額');
    expect(() => buildLodgingUpdate(trip, seg.id, inputOf({ stationName: '東京站', stationDistanceKm: '' }))).toThrow('距離');
    expect(() => buildLodgingUpdate(trip, seg.id, inputOf({ stationName: '東京站', stationDistanceKm: '-0.2' }))).toThrow('距離');
    expect(() => buildLodgingUpdate(trip, 'missing', inputOf())).toThrow('找不到');
  });

  it('無效的手動車站資料會被 schema 驗證擋下', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const updated = buildLodgingUpdate(trip, seg.id, inputOf({ stationName: '東京站', stationDistanceKm: '30' }));
    updated.segments[0]!.lodging!.nearestStation = { name: '', distanceKm: -1, kind: 'metro' };
    const result = validateExportFile(buildExportFile([updated]));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const text = result.errors.join('\n');
      expect(text).toContain('nearestStation.name');
      expect(text).toContain('nearestStation.distanceKm');
    }
  });
});
