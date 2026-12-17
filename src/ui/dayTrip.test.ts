import { describe, expect, it } from 'vitest';
import { validateExportFile } from '../model/validate';
import { buildExportFile } from '../storage/export';
import { makeTrip } from '../test/fixtures';
import { buildDayTripUpsert, removeDayTrip, type DayTripFormInput } from './dayTrip';

function inputOf(overrides: Partial<DayTripFormInput> = {}): DayTripFormInput {
  return {
    date: '2026-04-02',
    mode: 'train',
    centerName: '鎌倉站',
    centerLat: '35.3192',
    centerLng: '139.5504',
    radiusKm: '3',
    roundTripMinutes: '120',
    notes: '末班車 21:00',
    ...overrides,
  };
}

describe('當日往返日設定', () => {
  it('新增當日往返設定並通過 schema 驗證', () => {
    const trip = makeTrip();
    const before = structuredClone(trip);
    const seg = trip.segments[0]!;
    const updated = buildDayTripUpsert(trip, seg.id, inputOf(), new Date('2026-05-01T00:00:00Z'));

    expect(updated.segments[0]!.dayTrips).toHaveLength(1);
    const dayTrip = updated.segments[0]!.dayTrips[0]!;
    expect(dayTrip).toMatchObject({
      segmentId: seg.id,
      date: '2026-04-02',
      mode: 'train',
      centerName: '鎌倉站',
      centerCoord: { lat: 35.3192, lng: 139.5504 },
      radiusKm: 3,
      roundTripMinutes: 120,
      notes: '末班車 21:00',
    });
    expect(dayTrip.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(updated.updatedAt).toBe('2026-05-01T00:00:00.000Z');
    expect(trip).toEqual(before);
    expect(validateExportFile(buildExportFile([updated])).ok).toBe(true);
  });

  it('來回交通時間留空存為 null；半徑可自訂', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const updated = buildDayTripUpsert(
      trip,
      seg.id,
      inputOf({ date: '2026-04-03', roundTripMinutes: '', radiusKm: '4.5', centerName: ' 日光站 ' }),
    );
    expect(updated.segments[0]!.dayTrips[0]).toMatchObject({
      date: '2026-04-03',
      radiusKm: 4.5,
      roundTripMinutes: null,
      centerName: '日光站',
    });
  });

  it('拒絕重複日期、段外日期與無效欄位', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const once = buildDayTripUpsert(trip, seg.id, inputOf());
    expect(() => buildDayTripUpsert(once, seg.id, inputOf())).toThrow('已有當日往返設定');
    expect(() => buildDayTripUpsert(trip, seg.id, inputOf({ date: '2026-04-04' }))).toThrow('排程日內');
    expect(() => buildDayTripUpsert(trip, seg.id, inputOf({ date: '2026-03-31' }))).toThrow('排程日內');
    expect(() => buildDayTripUpsert(trip, seg.id, inputOf({ centerName: ' ' }))).toThrow('中心點名稱');
    expect(() => buildDayTripUpsert(trip, seg.id, inputOf({ centerLat: '91' }))).toThrow('緯度');
    expect(() => buildDayTripUpsert(trip, seg.id, inputOf({ centerLng: 'abc' }))).toThrow('座標');
    expect(() => buildDayTripUpsert(trip, seg.id, inputOf({ radiusKm: '0' }))).toThrow('半徑');
    expect(() => buildDayTripUpsert(trip, seg.id, inputOf({ roundTripMinutes: '-1' }))).toThrow('來回交通時間');
    expect(() =>
      buildDayTripUpsert(trip, seg.id, inputOf({ mode: 'plane' as unknown as DayTripFormInput['mode'] })),
    ).toThrow('交通方式');
    expect(() => buildDayTripUpsert(trip, 'missing', inputOf())).toThrow('找不到');
  });

  it('移除當日往返設定', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const withTrip = buildDayTripUpsert(trip, seg.id, inputOf());
    const removed = removeDayTrip(withTrip, seg.id, '2026-04-02', new Date('2026-05-02T00:00:00Z'));
    expect(removed.segments[0]!.dayTrips).toEqual([]);
    expect(removed.updatedAt).toBe('2026-05-02T00:00:00.000Z');
    expect(withTrip.segments[0]!.dayTrips).toHaveLength(1);
    expect(validateExportFile(buildExportFile([removed])).ok).toBe(true);
    expect(() => removeDayTrip(trip, 'missing', '2026-04-02')).toThrow('找不到');
  });
});
