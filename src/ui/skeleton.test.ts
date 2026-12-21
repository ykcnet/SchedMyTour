import { describe, expect, it } from 'vitest';
import { createDayTrip, createPlace } from '../model/factories';
import type { Trip } from '../model/types';
import { makeTrip } from '../test/fixtures';
import {
  buildSkeletonUpdate,
  describeSummary,
  hasDestructiveChanges,
  parseExchangeRatesText,
  validateSkeletonUpdate,
  type SkeletonInput,
} from './skeleton';

function toInput(trip: Trip, overrides: Partial<SkeletonInput> = {}): SkeletonInput {
  return {
    name: trip.name,
    originName: trip.origin.name,
    originTimezone: trip.origin.timezone,
    startDate: trip.startDate,
    endDate: trip.endDate,
    travelers: trip.travelers,
    primaryCurrency: trip.primaryCurrency,
    exchangeRates: { ...trip.exchangeRates },
    totalBudget: trip.totalBudget ?? null,
    dailyMaxMinutes: trip.dailyMaxMinutes ?? null,
    dayStartTime: trip.dayStartTime ?? '09:00',
    navigationProvider: trip.navigationProvider ?? 'google',
    segments: trip.segments.map((s) => ({
      id: s.id,
      destinationName: s.destinationName,
      startDate: s.startDate,
      endDate: s.endDate,
      timezone: s.timezone,
      lodgingBudgetPerNight: s.lodgingBudgetPerNight ?? null,
      placeRadiusKm: s.placeRadiusKm,
    })),
    ...overrides,
  };
}

describe('骨架更新（4.10 編輯連動）', () => {
  it('未改動內容時驗證通過、無破壞性變更、保留所有資料與 id', () => {
    const trip = makeTrip();
    const input = toInput(trip);
    expect(validateSkeletonUpdate(trip, input)).toEqual([]);
    const { trip: updated, summary } = buildSkeletonUpdate(trip, input, new Date('2026-05-01T00:00:00Z'));
    expect(hasDestructiveChanges(summary)).toBe(false);
    expect(updated.name).toBe(trip.name);
    expect(updated.segments[0]!.lodging).toEqual(trip.segments[0]!.lodging);
    expect(updated.segments[0]!.places).toEqual(trip.segments[0]!.places);
    expect(updated.transfers.map((t) => t.id)).toEqual(trip.transfers.map((t) => t.id));
    expect(updated.transfers[0]!.mode).toBe('plane');
    expect(updated.updatedAt).toBe('2026-05-01T00:00:00.000Z');
  });

  it('修改基本欄位、匯率與段半徑', () => {
    const trip = makeTrip();
    const input = toInput(trip, {
      name: '新名稱',
      originName: '高雄',
      travelers: 4,
      totalBudget: 50000,
      dailyMaxMinutes: 540,
      dayStartTime: '08:30',
      navigationProvider: 'amap',
      exchangeRates: { JPY: 0.22 },
    });
    input.segments[0]!.placeRadiusKm = 4;
    const { trip: updated } = buildSkeletonUpdate(trip, input);
    expect(updated.name).toBe('新名稱');
    expect(updated.navigationProvider).toBe('amap');
    expect(updated.origin.name).toBe('高雄');
    expect(updated.origin.timezone).toBe(trip.origin.timezone);
    expect(updated.travelers).toBe(4);
    expect(updated.exchangeRates).toEqual({ JPY: 0.22 });
    expect(updated.totalBudget).toBe(50000);
    expect(updated.dailyMaxMinutes).toBe(540);
    expect(updated.dayStartTime).toBe('08:30');
    expect(updated.segments[0]!.placeRadiusKm).toBe(4);
    // 去程節點預填名稱同步更新
    expect(updated.transfers[0]!.originName).toBe('高雄');
  });

  it('每日活動時數上限可清為 null（不設限）並通過驗證', () => {
    const trip = makeTrip();
    const input = toInput(trip, { dailyMaxMinutes: null });
    expect(validateSkeletonUpdate(trip, input)).toEqual([]);
    const { trip: updated } = buildSkeletonUpdate(trip, input);
    expect(updated.dailyMaxMinutes).toBeNull();
  });

  it('縮短段日期：超出窗口的已分配景點移回候選池、DayTrip 刪除並回報摘要', () => {
    const trip = makeTrip();
    const seg1 = trip.segments[0]!;
    const p2 = seg1.places[1]!;
    const p1 = seg1.places[0]!;
    p1.assignedDate = '2026-04-01';
    p1.order = 1;
    p2.assignedDate = '2026-04-03';
    p2.order = 1;
    const dayTrip = createDayTrip({
      segmentId: seg1.id,
      date: '2026-04-03',
      mode: 'train',
      centerName: '鎌倉站',
      centerCoord: { lat: 35.3192, lng: 139.5504 },
    });
    seg1.dayTrips.push(dayTrip);
    const p3 = trip.segments[1]!.places[0]!;
    p3.assignedDate = '2026-04-04';
    p3.order = 1;

    const input = toInput(trip);
    input.segments[0]!.endDate = '2026-04-02';
    input.segments[1]!.startDate = '2026-04-02';

    expect(validateSkeletonUpdate(trip, input)).toEqual([]);
    const { trip: updated, summary } = buildSkeletonUpdate(trip, input);
    expect(summary.movedPlaces).toBe(1);
    expect(summary.removedDayTrips).toBe(1);
    expect(summary.deletedSegments).toBe(0);
    expect(hasDestructiveChanges(summary)).toBe(true);
    expect(describeSummary(summary).join('\n')).toContain('移回候選池');

    const newSeg1 = updated.segments[0]!;
    expect(newSeg1.dayTrips).toEqual([]);
    const keptPlace = newSeg1.places.find((p) => p.id === p1.id)!;
    const movedPlace = newSeg1.places.find((p) => p.id === p2.id)!;
    expect(keptPlace.assignedDate).toBe('2026-04-01');
    expect(keptPlace.order).toBe(1);
    expect(movedPlace.assignedDate).toBeNull();
    expect(movedPlace.order).toBeNull();

    // 第二段窗口內（4/2–4/5）原本 4/4 的景點不受影響
    expect(updated.segments[1]!.places[0]!.assignedDate).toBe('2026-04-04');
    // Transfer 節點仍存在、id 不變、已填內容保留
    expect(updated.transfers.map((t) => t.id)).toEqual(trip.transfers.map((t) => t.id));
    expect(updated.transfers[1]!.departure).toBe('2026-04-04T09:00');
    expect(summary.removedTransfers).toBe(0);
  });

  it('刪除段：連帶移除該段景點、住宿、DayTrip 與對應 Transfer，其他段保留', () => {
    const trip = makeTrip();
    const seg1 = trip.segments[0]!;
    const seg2 = trip.segments[1]!;
    seg2.dayTrips.push(
      createDayTrip({
        segmentId: seg2.id,
        date: '2026-04-04',
        mode: 'bus',
        centerName: '嵐山',
        centerCoord: { lat: 35.0094, lng: 135.6668 },
      }),
    );
    const input = toInput(trip);
    input.segments = input.segments.filter((s) => s.id === seg1.id);
    input.segments[0]!.endDate = '2026-04-05';

    expect(validateSkeletonUpdate(trip, input)).toEqual([]);
    const { trip: updated, summary } = buildSkeletonUpdate(trip, input);
    expect(summary.deletedSegments).toBe(1);
    expect(summary.deletedPlaces).toBe(1);
    expect(summary.deletedLodgings).toBe(1);
    expect(summary.deletedDayTrips).toBe(1);
    expect(summary.removedTransfers).toBe(2);
    expect(hasDestructiveChanges(summary)).toBe(true);
    expect(updated.segments).toHaveLength(1);
    expect(updated.segments[0]!.places.map((p) => p.id)).toEqual(seg1.places.map((p) => p.id));
    expect(updated.transfers.map((t) => t.nodeType)).toEqual(['outbound', 'inbound']);
    expect(updated.transfers[0]!.id).toBe(trip.transfers[0]!.id);
    expect(updated.transfers[1]!.fromSegmentId).toBe(seg1.id);
    expect(updated.transfers[1]!.destinationName).toBe('台北');
  });

  it('新增段：產生新的段間與回程節點，既有去程保留', () => {
    const trip = makeTrip();
    const input = toInput(trip, { endDate: '2026-04-06' });
    input.segments[1]!.endDate = '2026-04-05';
    input.segments.push({
      id: '11111111-1111-4111-8111-111111111111',
      destinationName: '大阪',
      startDate: '2026-04-05',
      endDate: '2026-04-06',
      timezone: 'Asia/Tokyo',
      lodgingBudgetPerNight: null,
      placeRadiusKm: 2.5,
    });

    expect(validateSkeletonUpdate(trip, input)).toEqual([]);
    const { trip: updated, summary } = buildSkeletonUpdate(trip, input);
    expect(summary.addedSegments).toBe(1);
    expect(updated.segments.map((s) => s.destinationName)).toEqual(['東京', '京都', '大阪']);
    expect(updated.transfers.map((t) => t.nodeType)).toEqual([
      'outbound',
      'inter-segment',
      'inter-segment',
      'inbound',
    ]);
    expect(updated.transfers[0]!.id).toBe(trip.transfers[0]!.id);
    expect(updated.transfers[1]!.id).toBe(trip.transfers[1]!.id);
    expect(summary.removedTransfers).toBe(1);
    expect(updated.transfers[3]!.originName).toBe('大阪');
  });

  it('段參考半徑 null 保留不限，舊值可由表單清為 null', () => {
    const trip = makeTrip();
    expect(trip.segments[0]!.placeRadiusKm).toBeNull();
    const kept = buildSkeletonUpdate(trip, toInput(trip)).trip;
    expect(kept.segments[0]!.placeRadiusKm).toBeNull();

    const withRadius = structuredClone(trip);
    withRadius.segments[0]!.placeRadiusKm = 2.5;
    const cleared = toInput(withRadius);
    cleared.segments[0]!.placeRadiusKm = null;
    const result = buildSkeletonUpdate(withRadius, cleared).trip;
    expect(result.segments[0]!.placeRadiusKm).toBeNull();
  });
});

describe('骨架表單驗證', () => {
  it('段之間有缺口、重疊或未覆蓋總區間 → 錯誤', () => {
    const trip = makeTrip();

    const gap = toInput(trip);
    gap.segments[0]!.endDate = '2026-04-03';
    expect(validateSkeletonUpdate(trip, gap).join('\n')).toContain('日期缺口');

    const overlap = toInput(trip);
    overlap.segments[1]!.startDate = '2026-04-03';
    expect(validateSkeletonUpdate(trip, overlap).join('\n')).toContain('重疊');

    const lateStart = toInput(trip);
    lateStart.segments[0]!.startDate = '2026-04-02';
    expect(validateSkeletonUpdate(trip, lateStart).join('\n')).toContain('第 1 段起始日');

    const shortEnd = toInput(trip);
    shortEnd.segments[1]!.endDate = '2026-04-04';
    expect(validateSkeletonUpdate(trip, shortEnd).length).toBeGreaterThan(0);
  });

  it('非單日行程沒有段 → 錯誤；單日行程不得有段；單日無段 → 通過', () => {
    const trip = makeTrip();
    const empty = toInput(trip, { segments: [] });
    expect(validateSkeletonUpdate(trip, empty).join('\n')).toContain('至少需要一個段');

    const singleNoSeg = toInput(trip, {
      startDate: '2026-04-01',
      endDate: '2026-04-01',
      segments: [],
    });
    expect(validateSkeletonUpdate(trip, singleNoSeg)).toEqual([]);

    const singleWithSeg = toInput(trip, { startDate: '2026-04-01', endDate: '2026-04-01' });
    expect(validateSkeletonUpdate(trip, singleWithSeg).join('\n')).toContain('單日行程不得建立段');
  });

  it('拒絕無效的數字、幣別、時區與匯率', () => {
    const trip = makeTrip();

    const badTravelers = toInput(trip, { travelers: 0 });
    expect(validateSkeletonUpdate(trip, badTravelers).join('\n')).toContain('travelers');

    const badCurrency = toInput(trip, { primaryCurrency: 'twd' });
    expect(validateSkeletonUpdate(trip, badCurrency).join('\n')).toContain('primaryCurrency');

    const badTz = toInput(trip);
    badTz.segments[0]!.timezone = 'Mars/Phobos';
    expect(validateSkeletonUpdate(trip, badTz).join('\n')).toContain('時區');

    const badTime = toInput(trip, { dayStartTime: '25:00' });
    expect(validateSkeletonUpdate(trip, badTime).join('\n')).toContain('dayStartTime');

    const badRadius = toInput(trip);
    badRadius.segments[0]!.placeRadiusKm = 0;
    expect(validateSkeletonUpdate(trip, badRadius).join('\n')).toContain('placeRadiusKm');
  });
});

describe('匯率表文字解析', () => {
  it('解析多行、忽略空行、幣別轉大寫', () => {
    const { rates, errors } = parseExchangeRatesText('jpy=0.215\n\n  USD = 31.5  \n');
    expect(errors).toEqual([]);
    expect(rates).toEqual({ JPY: 0.215, USD: 31.5 });
  });

  it('回報格式錯誤與無效匯率', () => {
    const { rates, errors } = parseExchangeRatesText('JPY=0\nABC\nUSD=abc\nKRW=0.024');
    expect(rates).toEqual({ KRW: 0.024 });
    expect(errors).toHaveLength(3);
  });
});

describe('骨架更新：尾段 endDate 排程日', () => {
  it('尾段 endDate 的景點與當日往返在骨架未變時保留', () => {
    const trip = makeTrip();
    const seg = trip.segments[1]!;
    const lastPlace = createPlace({
      segmentId: seg.id,
      name: '回程日景點',
      coord: { lat: 34.9875, lng: 135.7592 },
      assignedDate: '2026-04-05',
      order: 1,
      stayMinutes: 30,
    });
    seg.places.push(lastPlace);
    seg.dayTrips.push(
      createDayTrip({
        segmentId: seg.id,
        date: '2026-04-05',
        mode: 'train',
        centerName: '回程日中心',
        centerCoord: { lat: 34.98, lng: 135.75 },
      }),
    );
    const { trip: updated, summary } = buildSkeletonUpdate(trip, toInput(trip));
    expect(summary.movedPlaces).toBe(0);
    expect(summary.removedDayTrips).toBe(0);
    expect(updated.segments[1]!.places.find((p) => p.id === lastPlace.id)?.assignedDate).toBe(
      '2026-04-05',
    );
    expect(updated.segments[1]!.dayTrips.find((d) => d.date === '2026-04-05')).toBeDefined();
  });
});
