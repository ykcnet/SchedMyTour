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

  it('主要交通方式支援地鐵（捷運）', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const updated = buildDayTripUpsert(trip, seg.id, inputOf({ mode: 'metro' }));
    expect(updated.segments[0]!.dayTrips[0]!.mode).toBe('metro');
    const validation = validateExportFile(buildExportFile([updated]));
    expect(validation.ok, validation.ok ? '' : validation.errors.join('\n')).toBe(true);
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

  it('半徑留空存為 null（不限）', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const updated = buildDayTripUpsert(trip, seg.id, inputOf({ radiusKm: '' }));
    expect(updated.segments[0]!.dayTrips[0]!.radiusKm).toBeNull();
    expect(validateExportFile(buildExportFile([updated])).ok).toBe(true);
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
    expect(() => buildDayTripUpsert(trip, seg.id, inputOf({ radiusKm: 'abc' }))).toThrow('半徑');
    expect(() => buildDayTripUpsert(trip, seg.id, inputOf({ roundTripMinutes: '-1' }))).toThrow('來回交通時間');
    expect(() =>
      buildDayTripUpsert(trip, seg.id, inputOf({ mode: 'plane' as unknown as DayTripFormInput['mode'] })),
    ).toThrow('交通方式');
    expect(() => buildDayTripUpsert(trip, 'missing', inputOf())).toThrow('找不到');
  });

  it('編輯既有設定：保留 id、更新欄位與 updatedAt，其他設定不受影響', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const withTwo = buildDayTripUpsert(trip, seg.id, inputOf({ date: '2026-04-02' }));
    const withBoth = buildDayTripUpsert(withTwo, seg.id, inputOf({ date: '2026-04-03', centerName: '日光站' }));
    const editing = withBoth.segments[0]!.dayTrips.find((d) => d.date === '2026-04-02')!;
    const before = structuredClone(withBoth);

    const updated = buildDayTripUpsert(
      withBoth,
      seg.id,
      inputOf({
        date: '2026-04-02',
        mode: 'bus',
        centerName: '鎌倉站（改）',
        centerLat: '35.32',
        centerLng: '139.55',
        radiusKm: '4',
        roundTripMinutes: '',
        notes: '',
      }),
      new Date('2026-05-01T00:00:00Z'),
      editing.id,
    );
    const edited = updated.segments[0]!.dayTrips.find((d) => d.date === '2026-04-02')!;
    expect(edited).toMatchObject({
      id: editing.id,
      mode: 'bus',
      centerName: '鎌倉站（改）',
      centerCoord: { lat: 35.32, lng: 139.55 },
      radiusKm: 4,
      roundTripMinutes: null,
      notes: '',
    });
    expect(edited.id).toBe(editing.id);
    expect(updated.updatedAt).toBe('2026-05-01T00:00:00.000Z');
    expect(withBoth).toEqual(before);
    expect(updated.segments[0]!.dayTrips.find((d) => d.date === '2026-04-03')?.id).toBe(
      withBoth.segments[0]!.dayTrips.find((d) => d.date === '2026-04-03')!.id,
    );
    expect(updated.segments[0]!.dayTrips).toHaveLength(2);
    expect(validateExportFile(buildExportFile([updated])).ok).toBe(true);
  });

  it('編輯時可改日期；不可改到已有其他設定的日期；找不到 id 會出錯', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const withTwo = buildDayTripUpsert(trip, seg.id, inputOf({ date: '2026-04-02' }));
    const withBoth = buildDayTripUpsert(withTwo, seg.id, inputOf({ date: '2026-04-03', centerName: '日光站' }));
    const first = withBoth.segments[0]!.dayTrips.find((d) => d.date === '2026-04-02')!;

    expect(() =>
      buildDayTripUpsert(withBoth, seg.id, inputOf({ date: '2026-04-03' }), new Date(), first.id),
    ).toThrow('已有當日往返設定');
    expect(() =>
      buildDayTripUpsert(trip, seg.id, inputOf(), new Date(), 'missing-id'),
    ).toThrow('找不到當日往返設定');
  });

  it('編輯時把日期改到沒有設定的日期（先移除其他設定）', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const withOne = buildDayTripUpsert(trip, seg.id, inputOf({ date: '2026-04-02' }));
    const dayTrip = withOne.segments[0]!.dayTrips[0]!;
    const moved = buildDayTripUpsert(
      withOne,
      seg.id,
      inputOf({ date: '2026-04-03', centerName: '日光站' }),
      new Date(),
      dayTrip.id,
    );
    expect(moved.segments[0]!.dayTrips).toHaveLength(1);
    expect(moved.segments[0]!.dayTrips[0]).toMatchObject({ id: dayTrip.id, date: '2026-04-03', centerName: '日光站' });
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

  it('尾段 endDate 可新增當日往返；非尾段 endDate 仍不可', () => {
    const trip = makeTrip();
    const seg1 = trip.segments[0]!;
    const seg2 = trip.segments[1]!;
    const withTrip = buildDayTripUpsert(
      trip,
      seg2.id,
      inputOf({ date: '2026-04-05', centerName: '回程日中心' }),
    );
    expect(withTrip.segments[1]!.dayTrips.map((d) => d.date)).toEqual(['2026-04-05']);
    expect(() => buildDayTripUpsert(trip, seg1.id, inputOf({ date: '2026-04-04' }))).toThrow(
      '當日往返日日期必須落在該段排程日內',
    );
  });
});
