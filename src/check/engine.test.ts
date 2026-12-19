import { describe, expect, it } from 'vitest';
import {
  createDayTrip,
  createPlace,
  createSegment,
  createTrip,
} from '../model/factories';
import type { CheckResult, Transfer, Trip } from '../model/types';
import { makeTrip } from '../test/fixtures';
import { estimateTravelMinutes, haversineKm, runChecks } from './engine';

function byCode(results: CheckResult[], code: CheckResult['code']): CheckResult[] {
  return results.filter((r) => r.code === code);
}

function withSeverity(results: CheckResult[], severity: CheckResult['severity']): CheckResult[] {
  return results.filter((r) => r.severity === severity);
}

function text(results: CheckResult[]): string {
  return results.map((r) => r.message).join('\n');
}

function addDayTrip(trip: Trip, date = '2026-04-02') {
  const seg = trip.segments[0]!;
  const dayTrip = createDayTrip({
    segmentId: seg.id,
    date,
    mode: 'train',
    centerName: '鎌倉站',
    centerCoord: { lat: 35.3192, lng: 139.5504 },
  });
  seg.dayTrips.push(dayTrip);
  return dayTrip;
}

describe('檢查引擎：基準行程', () => {
  it('乾淨行程只有 R1、R2 提醒，沒有任何錯誤或警告', () => {
    const results = runChecks(makeTrip());
    expect(results.map((r) => r.code)).toEqual(['R1', 'R2']);
    expect(results[0]).toMatchObject({ code: 'R1', severity: 'info', step: 3 });
    expect(results[1]).toMatchObject({ code: 'R2', severity: 'info', step: 5 });
  });
});

describe('C1 住宿涵蓋所有夜晚', () => {
  it('未填住宿 → 錯誤', () => {
    const trip = makeTrip();
    trip.segments[0]!.lodging = null;
    const c1 = byCode(runChecks(trip), 'C1');
    expect(c1).toHaveLength(1);
    expect(c1[0]).toMatchObject({ severity: 'error', step: 4, segmentId: trip.segments[0]!.id });
    expect(c1[0]!.message).toContain('尚未填寫住宿');
  });

  it('入住日晚於段起始日 → 錯誤', () => {
    const trip = makeTrip();
    trip.segments[0]!.lodging!.checkIn = '2026-04-02';
    const c1 = byCode(runChecks(trip), 'C1');
    expect(c1.some((r) => r.severity === 'error' && r.message.includes('入住日'))).toBe(true);
  });

  it('退房日早於段結束日 → 錯誤', () => {
    const trip = makeTrip();
    trip.segments[0]!.lodging!.checkOut = '2026-04-03';
    const c1 = byCode(runChecks(trip), 'C1');
    expect(c1.some((r) => r.severity === 'error' && r.message.includes('退房日'))).toBe(true);
  });

  it('去程提早一天抵達但住宿未涵蓋前一晚 → 錯誤', () => {
    const trip = makeTrip();
    trip.segments[0]!.timezone = 'America/Los_Angeles';
    const outbound = trip.transfers[0]!;
    outbound.destinationTimezone = 'America/Los_Angeles';
    outbound.departure = '2026-04-01T00:30';
    outbound.arrival = '2026-03-31T20:30';
    const c1 = byCode(runChecks(trip), 'C1');
    expect(c1.some((r) => r.severity === 'error' && r.message.includes('未涵蓋提早抵達的夜晚'))).toBe(
      true,
    );
  });

  it('去程提早一天抵達且住宿已涵蓋 → 不報 C1', () => {
    const trip = makeTrip();
    trip.segments[0]!.timezone = 'America/Los_Angeles';
    trip.segments[0]!.lodging!.checkIn = '2026-03-31';
    const outbound = trip.transfers[0]!;
    outbound.destinationTimezone = 'America/Los_Angeles';
    outbound.departure = '2026-04-01T00:30';
    outbound.arrival = '2026-03-31T20:30';
    expect(byCode(runChecks(trip), 'C1')).toEqual([]);
  });
});

describe('C2 日期與交通銜接', () => {
  it('Transfer 草稿 → 警告，不當作有效時間', () => {
    const trip = makeTrip();
    trip.transfers[0]!.arrival = null;
    const c2 = byCode(runChecks(trip), 'C2');
    expect(c2.some((r) => r.severity === 'warning' && r.message.includes('草稿'))).toBe(true);
    expect(withSeverity(c2, 'error')).toEqual([]);
  });

  it('缺少自動節點 → 警告', () => {
    const trip = makeTrip();
    trip.transfers = trip.transfers.filter((t) => t.nodeType !== 'inbound');
    const c2 = byCode(runChecks(trip), 'C2');
    expect(c2.some((r) => r.severity === 'warning' && r.message.includes('缺少回程'))).toBe(true);
  });

  it('去程出發日與行程起始日不一致 → 錯誤', () => {
    const trip = makeTrip();
    trip.transfers[0]!.departure = '2026-03-31T23:00';
    trip.transfers[0]!.arrival = '2026-04-01T03:00';
    const c2 = byCode(runChecks(trip), 'C2');
    expect(c2.some((r) => r.severity === 'error' && r.message.includes('去程出發日'))).toBe(true);
  });

  it('去程抵達與第 1 段入住相差超過 1 天 → 錯誤', () => {
    const trip = makeTrip();
    trip.transfers[0]!.arrival = '2026-04-03T12:00';
    const c2 = byCode(runChecks(trip), 'C2');
    expect(c2.some((r) => r.severity === 'error' && r.message.includes('相差超過 1 天'))).toBe(true);
  });

  it('去程晚 1 天抵達 → 不報 C2 日期錯誤', () => {
    const trip = makeTrip();
    trip.transfers[0]!.arrival = '2026-04-02T12:00';
    expect(withSeverity(byCode(runChecks(trip), 'C2'), 'error')).toEqual([]);
  });

  it('去程提早 1 天抵達（時區換日）→ C2 不報日期錯誤', () => {
    const trip = makeTrip();
    trip.segments[0]!.timezone = 'America/Los_Angeles';
    const outbound = trip.transfers[0]!;
    outbound.destinationTimezone = 'America/Los_Angeles';
    outbound.departure = '2026-04-01T00:30';
    outbound.arrival = '2026-03-31T20:30';
    expect(withSeverity(byCode(runChecks(trip), 'C2'), 'error')).toEqual([]);
  });

  it('段之間有日期缺口 → 錯誤', () => {
    const trip = makeTrip();
    trip.segments[0]!.endDate = '2026-04-03';
    const c2 = byCode(runChecks(trip), 'C2');
    expect(c2.some((r) => r.severity === 'error' && r.message.includes('日期缺口'))).toBe(true);
  });

  it('段之間日期重疊 → 錯誤', () => {
    const trip = makeTrip();
    trip.segments[1]!.startDate = '2026-04-03';
    const c2 = byCode(runChecks(trip), 'C2');
    expect(c2.some((r) => r.severity === 'error' && r.message.includes('日期重疊'))).toBe(true);
  });

  it('段超出總日期區間 → 錯誤', () => {
    const trip = makeTrip();
    trip.startDate = '2026-04-02';
    const c2 = byCode(runChecks(trip), 'C2');
    expect(c2.some((r) => r.severity === 'error' && r.message.includes('超出總日期區間'))).toBe(true);
  });

  it('最後一段結束日與行程結束日不一致 → 錯誤', () => {
    const trip = makeTrip();
    trip.endDate = '2026-04-06';
    const c2 = byCode(runChecks(trip), 'C2');
    expect(c2.some((r) => r.severity === 'error' && r.message.includes('最後一段結束日'))).toBe(true);
  });

  it('段間出發日與前段退房日不一致 → 錯誤', () => {
    const trip = makeTrip();
    const inter = trip.transfers[1]!;
    inter.departure = '2026-04-03T09:00';
    inter.arrival = '2026-04-04T11:00';
    const c2 = byCode(runChecks(trip), 'C2');
    expect(c2.some((r) => r.severity === 'error' && r.message.includes('段間交通出發日'))).toBe(true);
  });

  it('段間抵達日與下一段入住日不一致 → 錯誤', () => {
    const trip = makeTrip();
    trip.transfers[1]!.arrival = '2026-04-05T11:00';
    const c2 = byCode(runChecks(trip), 'C2');
    expect(c2.some((r) => r.severity === 'error' && r.message.includes('段間交通抵達日'))).toBe(true);
  });

  it('回程出發日與最後一段退房日不一致 → 錯誤', () => {
    const trip = makeTrip();
    const inbound = trip.transfers[2]!;
    inbound.departure = '2026-04-04T14:00';
    inbound.arrival = '2026-04-04T17:00';
    const c2 = byCode(runChecks(trip), 'C2');
    expect(c2.some((r) => r.severity === 'error' && r.message.includes('回程出發日'))).toBe(true);
  });

  it('抵達 UTC 未晚於出發 UTC → 錯誤', () => {
    const trip = makeTrip();
    trip.transfers[0]!.departure = '2026-04-01T12:00';
    trip.transfers[0]!.arrival = '2026-04-01T08:00';
    const c2 = byCode(runChecks(trip), 'C2');
    expect(c2.some((r) => r.severity === 'error' && r.message.includes('抵達時間必須晚於出發時間'))).toBe(
      true,
    );
  });

  it('各筆城市間交通時間重疊 → 錯誤', () => {
    const trip = makeTrip();
    const inter = trip.transfers[1]!;
    // 去程 08:00 東京抵達；段間 07:00–08:30 東京出發與去程重疊
    inter.departure = '2026-04-01T07:00';
    inter.arrival = '2026-04-01T08:30';
    const c2 = byCode(runChecks(trip), 'C2');
    expect(c2.some((r) => r.severity === 'error' && r.message.includes('時間重疊'))).toBe(true);
  });

  it('前一筆抵達時間等於下一筆出發時間 → 不算重疊', () => {
    const trip = makeTrip();
    // 去程抵達 2026-04-01T08:00 東京（23:00Z）；段間改為同日 08:00 東京出發（23:00Z）
    const inter = trip.transfers[1]!;
    inter.departure = '2026-04-01T08:00';
    inter.arrival = '2026-04-01T10:00';
    const c2 = byCode(runChecks(trip), 'C2');
    expect(c2.some((r) => r.message.includes('時間重疊'))).toBe(false);
  });

  it('日期時間格式無效 → 錯誤', () => {
    const trip = makeTrip();
    trip.transfers[0]!.departure = '2026-04-01 08:00';
    const c2 = byCode(runChecks(trip), 'C2');
    expect(c2.some((r) => r.severity === 'error' && r.message.includes('格式無效'))).toBe(true);
  });

  it('單日行程（無段）不產生任何錯誤或警告', () => {
    const trip = createTrip({
      name: '一日遊',
      originName: '台北',
      originTimezone: 'Asia/Taipei',
      startDate: '2026-04-01',
      endDate: '2026-04-01',
    });
    const results = runChecks(trip);
    expect(withSeverity(results, 'error')).toEqual([]);
    expect(withSeverity(results, 'warning')).toEqual([]);
    expect(byCode(results, 'C1')).toEqual([]);
  });

  it('單日行程建立段 → 錯誤', () => {
    const trip = createTrip({
      name: '一日遊',
      originName: '台北',
      originTimezone: 'Asia/Taipei',
      startDate: '2026-04-01',
      endDate: '2026-04-01',
    });
    trip.segments.push(
      createSegment({
        destinationName: '台北',
        startDate: '2026-04-01',
        endDate: '2026-04-02',
        timezone: 'Asia/Taipei',
      }),
    );
    const c2 = byCode(runChecks(trip), 'C2');
    expect(c2.some((r) => r.severity === 'error' && r.message.includes('單日行程不得建立段'))).toBe(
      true,
    );
  });
});

describe('手動城市間交通 manual（單日行程）', () => {
  function singleDayTrip(): Trip {
    const trip = makeTrip();
    trip.startDate = '2026-04-01';
    trip.endDate = '2026-04-01';
    trip.segments = [];
    trip.transfers = [];
    return trip;
  }

  function manualTransfer(overrides: Partial<Transfer> = {}): Transfer {
    return {
      id: crypto.randomUUID(),
      nodeType: 'manual',
      fromSegmentId: null,
      toSegmentId: null,
      mode: 'train',
      originName: '台北',
      originTimezone: 'Asia/Taipei',
      destinationName: '台中',
      destinationTimezone: 'Asia/Taipei',
      departure: '2026-04-01T08:00',
      arrival: '2026-04-01T10:00',
      price: null,
      ...overrides,
    };
  }

  it('manual 草稿 → C2 警告，不報日期銜接錯誤', () => {
    const trip = singleDayTrip();
    trip.transfers.push(manualTransfer({ arrival: null }));
    const results = runChecks(trip);
    expect(withSeverity(results, 'error')).toEqual([]);
    expect(byCode(results, 'C2').some((r) => r.severity === 'warning' && r.message.includes('草稿'))).toBe(true);
  });

  it('單日行程完整 manual 記錄：無錯誤或警告（只剩 R1／R2 提醒）', () => {
    const trip = singleDayTrip();
    trip.transfers.push(manualTransfer());
    const results = runChecks(trip);
    expect(withSeverity(results, 'error')).toEqual([]);
    expect(withSeverity(results, 'warning')).toEqual([]);
    expect(byCode(results, 'R1')).toHaveLength(1);
    expect(byCode(results, 'R2')).toHaveLength(1);
  });

  it('manual 抵達未晚於出發 → 錯誤；與其他 Transfer 重疊 → 錯誤', () => {
    const trip = singleDayTrip();
    trip.transfers.push(manualTransfer({ arrival: '2026-04-01T07:00' }));
    expect(
      byCode(runChecks(trip), 'C2').some((r) => r.severity === 'error' && r.message.includes('抵達時間必須晚於出發時間')),
    ).toBe(true);

    const multi = makeTrip();
    multi.transfers.push(
      manualTransfer({
        originName: '東京',
        destinationName: '橫濱',
        originTimezone: 'Asia/Tokyo',
        destinationTimezone: 'Asia/Tokyo',
        departure: '2026-04-04T09:30',
        arrival: '2026-04-04T10:30',
      }),
    );
    expect(
      byCode(runChecks(multi), 'C2').some((r) => r.severity === 'error' && r.message.includes('時間重疊')),
    ).toBe(true);
  });
});

describe('C3 景點距離範圍', () => {
  it('景點超出參考半徑 → 警告（僅提醒）', () => {
    const trip = makeTrip();
    trip.segments[0]!.placeRadiusKm = 2.5;
    const silver = trip.segments[0]!.places[1]!;
    silver.coord = { lat: 35.75, lng: 139.7671 };
    const c3 = byCode(runChecks(trip), 'C3');
    expect(
      c3.some((r) => r.severity === 'warning' && r.message.includes('超過參考半徑 2.5 km')),
    ).toBe(true);
    expect(withSeverity(c3, 'error')).toEqual([]);
  });

  it('半徑 null（不限）時，遠處景點不報 C3 距離警告', () => {
    const trip = makeTrip();
    const silver = trip.segments[0]!.places[1]!;
    silver.coord = { lat: 35.75, lng: 139.7671 };
    const c3 = byCode(runChecks(trip), 'C3');
    expect(c3.filter((r) => r.message.includes('參考半徑'))).toEqual([]);
  });

  it('調整段半徑後以新半徑判定', () => {
    const trip = makeTrip();
    trip.segments[0]!.placeRadiusKm = 2.5;
    const silver = trip.segments[0]!.places[1]!;
    silver.coord = { lat: 35.705, lng: 139.7671 };
    expect(byCode(runChecks(trip), 'C3').some((r) => r.severity === 'warning')).toBe(true);

    trip.segments[0]!.placeRadiusKm = 5;
    expect(byCode(runChecks(trip), 'C3').some((r) => r.severity === 'warning')).toBe(false);
  });

  it('必去景點未分配 → 警告', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.places.push(
      createPlace({
        segmentId: seg.id,
        name: '待排景點',
        coord: { lat: 35.68, lng: 139.76 },
        mustVisit: true,
      }),
    );
    const c3 = byCode(runChecks(trip), 'C3');
    expect(c3.some((r) => r.severity === 'warning' && r.message.includes('必去景點'))).toBe(true);
  });

  it('景點分配日期不在該段排程日內 → 錯誤', () => {
    const trip = makeTrip();
    trip.segments[0]!.places[0]!.assignedDate = '2026-04-04';
    const c3 = byCode(runChecks(trip), 'C3');
    expect(c3.some((r) => r.severity === 'error' && r.message.includes('分配日期'))).toBe(true);
  });

  it('當日往返日改以中心點與獨立半徑檢查', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const dayTrip = addDayTrip(trip, '2026-04-02');
    dayTrip.radiusKm = 3;
    const near = createPlace({
      segmentId: seg.id,
      name: '鎌倉大佛',
      coord: { lat: 35.3195, lng: 139.551 },
      assignedDate: '2026-04-02',
      order: 1,
      stayMinutes: 60,
    });
    const far = createPlace({
      segmentId: seg.id,
      name: '東京站',
      coord: { lat: 35.6812, lng: 139.7671 },
      assignedDate: '2026-04-02',
      order: 2,
      stayMinutes: 30,
    });
    seg.places.push(near, far);

    const c3 = byCode(runChecks(trip), 'C3');
    expect(c3.some((r) => r.placeId === near.id)).toBe(false);
    expect(
      c3.some(
        (r) =>
          r.placeId === far.id &&
          r.severity === 'warning' &&
          r.message.includes('當日往返中心') &&
          r.message.includes('3 km'),
      ),
    ).toBe(true);
  });

  it('當日往返日半徑 null 不 fallback 段半徑（不限）', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.placeRadiusKm = 2.5;
    const dayTrip = addDayTrip(trip, '2026-04-02');
    dayTrip.radiusKm = null;
    seg.places.push(
      createPlace({
        segmentId: seg.id,
        name: '遠點',
        coord: { lat: 35.0, lng: 135.0 },
        assignedDate: '2026-04-02',
        order: 1,
        stayMinutes: 30,
      }),
    );
    const c3 = byCode(runChecks(trip), 'C3');
    expect(c3.some((r) => r.message.includes('參考半徑'))).toBe(false);
  });

  it('當日往返日日期不在段排程日內 → 錯誤', () => {
    const trip = makeTrip();
    addDayTrip(trip, '2026-04-04');
    const c3 = byCode(runChecks(trip), 'C3');
    expect(c3.some((r) => r.severity === 'error' && r.message.includes('當日往返日'))).toBe(true);
  });

  it('缺少住宿座標（有設定半徑）時無法檢查距離 → 警告', () => {
    const trip = makeTrip();
    trip.segments[0]!.placeRadiusKm = 2.5;
    trip.segments[0]!.lodging = null;
    const c3 = byCode(runChecks(trip), 'C3');
    expect(c3.some((r) => r.severity === 'warning' && r.message.includes('缺少住宿座標'))).toBe(true);
  });

  it('半徑 null（不限）時，缺少住宿座標不報 C3 距離警告', () => {
    const trip = makeTrip();
    trip.segments[0]!.lodging = null;
    const c3 = byCode(runChecks(trip), 'C3');
    expect(c3.some((r) => r.message.includes('缺少住宿座標'))).toBe(false);
  });

  it('當日往返中心座標無效 → 警告，不退回住宿座標', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const dayTrip = addDayTrip(trip, '2026-04-02');
    dayTrip.radiusKm = 3;
    dayTrip.centerCoord = { lat: 999, lng: 0 };
    const place = createPlace({
      segmentId: seg.id,
      name: '景點',
      coord: { lat: 35.68, lng: 139.76 },
      assignedDate: '2026-04-02',
      order: 1,
      stayMinutes: 60,
    });
    seg.places.push(place);
    const c3 = byCode(runChecks(trip), 'C3');
    expect(
      c3.some(
        (r) =>
          r.placeId === place.id &&
          r.severity === 'warning' &&
          r.message.includes('當日往返中心「鎌倉站」座標無效'),
      ),
    ).toBe(true);
    // C4 也不得改用餐與住宿錨點：沒有錨點移動，只剩停留 60 分，不應因超時報錯
    const c4 = byCode(runChecks(trip), 'C4');
    expect(c4.some((r) => r.severity === 'error' && r.date === '2026-04-02')).toBe(false);
  });
});

describe('C4 每日活動時數', () => {
  it('已知總時數超過每日上限 → 錯誤', () => {
    const trip = makeTrip();
    trip.segments[0]!.places[0]!.stayMinutes = 700;
    const c4 = byCode(runChecks(trip), 'C4');
    expect(
      c4.some(
        (r) =>
          r.severity === 'error' &&
          r.date === '2026-04-01' &&
          r.message.includes('超過每日上限 10 小時'),
      ),
    ).toBe(true);
  });

  it('未填每日上限（null）＝不設限，略過 C4 檢查', () => {
    const trip = makeTrip();
    trip.segments[0]!.places[0]!.stayMinutes = 1000;
    trip.segments[0]!.places[1]!.stayMinutes = null;
    trip.dailyMaxMinutes = null;
    expect(byCode(runChecks(trip), 'C4')).toEqual([]);
    // 未設定欄位（undefined）同樣視為不設限
    delete trip.dailyMaxMinutes;
    expect(byCode(runChecks(trip), 'C4')).toEqual([]);
  });

  it('景點缺停留時間 → 警告，不判定超時', () => {
    const trip = makeTrip();
    trip.segments[0]!.places[0]!.stayMinutes = 900;
    trip.segments[0]!.places[1]!.stayMinutes = null;
    const c4 = byCode(runChecks(trip), 'C4');
    expect(
      c4.some(
        (r) =>
          r.severity === 'warning' &&
          r.date === '2026-04-01' &&
          r.message.includes('有 1 個景點未填停留時間'),
      ),
    ).toBe(true);
    expect(withSeverity(c4, 'error')).toEqual([]);
  });

  it('住宿到首景點與末景點回住宿的移動時間都計入', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const spot = createPlace({
      segmentId: seg.id,
      name: '半公里外景點',
      coord: { lat: 35.6857, lng: 139.7671 },
      assignedDate: '2026-04-02',
      order: 1,
      stayMinutes: 60,
    });
    seg.places.push(spot);
    const anchor = seg.lodging!.coord;
    const leg = estimateTravelMinutes(haversineKm(anchor, spot.coord));
    const expected = leg + 60 + leg;
    const errorsOn0402 = (t: Trip) =>
      byCode(runChecks(t), 'C4').filter((r) => r.severity === 'error' && r.date === '2026-04-02');

    trip.dailyMaxMinutes = expected - 1;
    expect(errorsOn0402(trip)).toHaveLength(1);

    trip.dailyMaxMinutes = expected + 0.5;
    expect(errorsOn0402(trip)).toHaveLength(0);
  });

  it('相鄰景點交通時間：實填優先，未填用粗估', () => {
    const trip = makeTrip();
    const first = trip.segments[0]!.places[0]!;
    // 4/1 另含去程交通 120 分：粗估 242.2 + 120 = 362.2；實填 5 分則為 231.1 + 120 = 351.1
    trip.dailyMaxMinutes = 360;

    first.actualTravelToNextMinutes = null;
    expect(
      byCode(runChecks(trip), 'C4').some((r) => r.severity === 'error' && r.date === '2026-04-01'),
    ).toBe(true);

    first.actualTravelToNextMinutes = 5;
    expect(
      byCode(runChecks(trip), 'C4').some((r) => r.severity === 'error' && r.date === '2026-04-01'),
    ).toBe(false);
  });

  it('住宿→首景點與末景點→住宿也採實填時間', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const spot = createPlace({
      segmentId: seg.id,
      name: '半公里外景點',
      coord: { lat: 35.6857, lng: 139.7671 },
      assignedDate: '2026-04-02',
      order: 1,
      stayMinutes: 60,
    });
    spot.actualTravelFromAnchorMinutes = 3;
    spot.actualTravelToAnchorMinutes = 4;
    seg.places.push(spot);
    // 實填合計 = 3 + 60 + 4 = 67
    trip.dailyMaxMinutes = 66;
    const errors0402 = (limit: number) => {
      trip.dailyMaxMinutes = limit;
      return byCode(runChecks(trip), 'C4').filter((r) => r.severity === 'error' && r.date === '2026-04-02');
    };
    expect(errors0402(66)).toHaveLength(1);
    expect(errors0402(67)).toHaveLength(0);
  });

  it('當日往返來回交通時間計入；未填則警告並以 0 計', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const dayTrip = addDayTrip(trip, '2026-04-02');
    seg.places.push(
      createPlace({
        segmentId: seg.id,
        name: '鎌倉站前',
        coord: dayTrip.centerCoord,
        assignedDate: '2026-04-02',
        order: 1,
        stayMinutes: 60,
      }),
    );

    const missing = byCode(runChecks(trip), 'C4');
    expect(
      missing.some(
        (r) =>
          r.severity === 'warning' &&
          r.date === '2026-04-02' &&
          r.message.includes('未填來回交通時間'),
      ),
    ).toBe(true);
    expect(
      missing.some((r) => r.severity === 'error' && r.date === '2026-04-02'),
    ).toBe(false);

    dayTrip.roundTripMinutes = 1200;
    const over = byCode(runChecks(trip), 'C4');
    expect(
      over.some(
        (r) => r.severity === 'error' && r.date === '2026-04-02' && r.message.includes('超過每日上限'),
      ),
    ).toBe(true);
  });

  it('城市間交通時長計入出發或抵達當地日期', () => {
    const trip = makeTrip();
    trip.dailyMaxMinutes = 150;
    const c4 = byCode(runChecks(trip), 'C4');
    // 4/4 若不含段間交通（120 分）只有約 66 分，不會超時
    expect(
      c4.some((r) => r.severity === 'error' && r.date === '2026-04-04' && r.message.includes('超過每日上限')),
    ).toBe(true);
  });
});

describe('C5 預算與匯率', () => {
  it('使用外幣但缺匯率 → 錯誤', () => {
    const trip = makeTrip();
    trip.exchangeRates = {};
    trip.segments[0]!.lodging!.pricing = { mode: 'perNight', amount: 23000, currency: 'JPY' };
    const c5 = byCode(runChecks(trip), 'C5');
    expect(c5.some((r) => r.severity === 'error' && r.message.includes('幣別 JPY 缺少有效匯率'))).toBe(
      true,
    );
  });

  it('匯率為 0 或負數視為無效（未填）', () => {
    const trip = makeTrip();
    trip.exchangeRates = { JPY: 0 };
    trip.segments[0]!.lodging!.pricing = { mode: 'perNight', amount: 23000, currency: 'JPY' };
    const c5 = byCode(runChecks(trip), 'C5');
    expect(c5.some((r) => r.severity === 'error' && r.message.includes('幣別 JPY 缺少有效匯率'))).toBe(
      true,
    );

    trip.exchangeRates = { JPY: -0.2 };
    expect(
      byCode(runChecks(trip), 'C5').some((r) => r.severity === 'error' && r.message.includes('幣別 JPY 缺少有效匯率')),
    ).toBe(true);
  });

  it('補上匯率後正確換算，不報錯誤', () => {
    const trip = makeTrip();
    trip.segments[0]!.lodging!.pricing = { mode: 'perNight', amount: 23000, currency: 'JPY' };
    const c5 = byCode(runChecks(trip), 'C5');
    expect(withSeverity(c5, 'error')).toEqual([]);
  });

  it('每晚單價直接比對每晚上限', () => {
    const trip = makeTrip();
    trip.segments[0]!.lodgingBudgetPerNight = { amount: 4000, currency: 'TWD' };
    const c5 = byCode(runChecks(trip), 'C5');
    expect(
      c5.some((r) => r.severity === 'error' && r.message.includes('每晚住宿預算上限')),
    ).toBe(true);
  });

  it('住宿總價以總價 ÷ 晚數換算每晚均價再比對上限', () => {
    const trip = makeTrip();
    trip.segments[1]!.lodgingBudgetPerNight = { amount: 5000, currency: 'TWD' };
    expect(
      byCode(runChecks(trip), 'C5').some((r) => r.severity === 'error' && r.message.includes('京都')),
    ).toBe(true);

    trip.segments[1]!.lodgingBudgetPerNight = { amount: 6000, currency: 'TWD' };
    expect(byCode(runChecks(trip), 'C5').some((r) => r.severity === 'error')).toBe(false);
  });

  it('多晚住宿總價除以晚數', () => {
    const trip = makeTrip();
    trip.segments[0]!.lodgingBudgetPerNight = { amount: 5000, currency: 'TWD' };
    trip.segments[0]!.lodging!.pricing = { mode: 'total', amount: 15000, currency: 'TWD' };
    expect(byCode(runChecks(trip), 'C5').some((r) => r.severity === 'error')).toBe(false);

    trip.segments[0]!.lodging!.pricing = { mode: 'total', amount: 16000, currency: 'TWD' };
    expect(byCode(runChecks(trip), 'C5').some((r) => r.severity === 'error')).toBe(true);
  });

  it('外幣計價的上限與單價都換算為主要幣別再比較', () => {
    const trip = makeTrip();
    trip.segments[0]!.lodgingBudgetPerNight = { amount: 23000, currency: 'JPY' };
    trip.segments[0]!.lodging!.pricing = { mode: 'perNight', amount: 24000, currency: 'JPY' };
    expect(
      byCode(runChecks(trip), 'C5').some(
        (r) => r.severity === 'error' && r.message.includes('JPY') === false && r.message.includes('TWD'),
      ),
    ).toBe(true);
  });

  it('總預算超額 → 錯誤；門票每人單價乘 travelers', () => {
    const trip = makeTrip();
    trip.totalBudget = 20000;
    expect(
      byCode(runChecks(trip), 'C5').some((r) => r.severity === 'error' && r.message.includes('總預算上限')),
    ).toBe(true);

    const withTicket = makeTrip();
    withTicket.segments[1]!.places[0]!.ticketPrice = { amount: 1000, currency: 'JPY' };
    withTicket.totalBudget = 21429;
    expect(
      byCode(runChecks(withTicket), 'C5').some(
        (r) => r.severity === 'error' && r.message.includes('總預算上限'),
      ),
    ).toBe(true);

    withTicket.totalBudget = 21430;
    expect(
      byCode(runChecks(withTicket), 'C5').some(
        (r) => r.severity === 'error' && r.message.includes('總預算上限'),
      ),
    ).toBe(false);
  });

  it('未分配景點的門票不計入總預算，另列資訊小計', () => {
    const trip = makeTrip();
    trip.totalBudget = 21000;
    const seg = trip.segments[1]!;
    seg.places.push(
      createPlace({
        segmentId: seg.id,
        name: '未排景點',
        coord: { lat: 34.987, lng: 135.759 },
      }),
    );
    const unassigned = seg.places[seg.places.length - 1]!;
    unassigned.ticketPrice = { amount: 500, currency: 'JPY' };

    const c5 = byCode(runChecks(trip), 'C5');
    expect(
      c5.some((r) => r.severity === 'error' && r.message.includes('總預算上限')),
    ).toBe(false);
    const info = c5.find((r) => r.severity === 'info' && r.message.includes('候選池'));
    expect(info).toBeDefined();
    expect(info!.message).toContain('215.00 TWD');
  });
});

describe('C6 開放時間與公休日', () => {
  it('公休日 → 錯誤', () => {
    const trip = makeTrip();
    trip.segments[0]!.places[0]!.openingHours = { wed: { closed: true } };
    const c6 = byCode(runChecks(trip), 'C6');
    expect(c6.some((r) => r.severity === 'error' && r.message.includes('公休'))).toBe(true);
  });

  it('預估抵達時間不在開放時段內 → 錯誤', () => {
    const trip = makeTrip();
    trip.segments[0]!.places[0]!.openingHours = {
      wed: { intervals: [{ open: '10:00', close: '20:00' }] },
    };
    const c6 = byCode(runChecks(trip), 'C6');
    expect(
      c6.some(
        (r) => r.severity === 'error' && r.message.includes('預估抵達時間 09:00 不在 2026-04-01 的開放時段內'),
      ),
    ).toBe(true);
  });

  it('停留可能超過閉館時間 → 警告', () => {
    const trip = makeTrip();
    trip.segments[0]!.places[0]!.openingHours = {
      wed: { intervals: [{ open: '09:00', close: '10:30' }] },
    };
    const c6 = byCode(runChecks(trip), 'C6');
    const warn = c6.find((r) => r.severity === 'warning' && r.message.includes('可能超過營業時間'));
    expect(warn).toBeDefined();
    expect(warn!.message).toContain('10:30 關閉');
    expect(c6.some((r) => r.severity === 'error')).toBe(false);
  });

  it('晚於最後入場時間 → 錯誤', () => {
    const trip = makeTrip();
    trip.segments[0]!.places[1]!.lastEntry = '11:00';
    const c6 = byCode(runChecks(trip), 'C6');
    expect(c6.some((r) => r.severity === 'error' && r.message.includes('晚於最後入場時間 11:00'))).toBe(
      true,
    );
  });

  it('該日營業資訊未知則略過', () => {
    const trip = makeTrip();
    trip.segments[0]!.places[0]!.openingHours = { thu: { closed: true } };
    trip.segments[0]!.places[1]!.openingHours = { thu: { closed: true } };
    trip.segments[0]!.places[0]!.lastEntry = '08:00';
    // 僅有 lastEntry 但無該日開放資料 → 略過
    expect(byCode(runChecks(trip), 'C6')).toEqual([]);
  });

  it('缺少停留時間無法推算後續景點時段 → 略過時段檢查', () => {
    const trip = makeTrip();
    const [p1, p2] = trip.segments[0]!.places;
    p1!.stayMinutes = null;
    p1!.openingHours = { wed: { intervals: [{ open: '09:00', close: '21:00' }] } };
    p2!.openingHours = { wed: { intervals: [{ open: '10:00', close: '20:00' }] } };
    p2!.lastEntry = '10:00';
    expect(byCode(runChecks(trip), 'C6')).toEqual([]);
  });

  it('抵達時間恰等於開放時間 → 允許；恰等於閉館時間 → 錯誤', () => {
    const trip = makeTrip();
    const p1 = trip.segments[0]!.places[0]!;
    p1.openingHours = { wed: { intervals: [{ open: '09:00', close: '21:00' }] } };
    expect(byCode(runChecks(trip), 'C6').some((r) => r.placeId === p1.id)).toBe(false);

    p1.openingHours = { wed: { intervals: [{ open: '08:00', close: '09:00' }] } };
    p1.stayMinutes = 0;
    expect(
      byCode(runChecks(trip), 'C6').some(
        (r) => r.placeId === p1.id && r.severity === 'error' && r.message.includes('不在 2026-04-01 的開放時段內'),
      ),
    ).toBe(true);
  });

  it('以 trip.dayStartTime 作為當日起算時間', () => {
    const trip = makeTrip();
    trip.dayStartTime = '11:00';
    trip.segments[0]!.places[0]!.openingHours = {
      wed: { intervals: [{ open: '09:00', close: '10:30' }] },
    };
    const c6 = byCode(runChecks(trip), 'C6');
    expect(
      c6.some(
        (r) => r.severity === 'error' && r.message.includes('預估抵達時間 11:00 不在'),
      ),
    ).toBe(true);
  });
});

describe('C9 首末日行程與交通抵達／出發時間衝突', () => {
  it('乾淨行程沒有 C9；首日落後於抵達時間才報錯', () => {
    const clean = makeTrip();
    expect(byCode(runChecks(clean), 'C9')).toHaveLength(0);

    const trip = makeTrip();
    trip.transfers[0]!.arrival = '2026-04-01T10:00';
    const c9 = byCode(runChecks(trip), 'C9');
    expect(c9).toHaveLength(1);
    expect(c9[0]).toMatchObject({
      code: 'C9',
      severity: 'error',
      step: 5,
      segmentId: trip.segments[0]!.id,
      placeId: trip.segments[0]!.places[0]!.id,
      date: '2026-04-01',
    });
    expect(c9[0]!.message).toContain('10:00');
    expect(c9[0]!.message).toContain('東京站');
    expect(c9[0]!.message).toContain('早於抵達時間');
  });

  it('首景點有最早抵達時間時估算被夾住，不再報 C9；無此欄位仍報', () => {
    const trip = makeTrip();
    trip.transfers[0]!.arrival = '2026-04-01T10:10';
    // 無欄位：預估 09:00 早於 10:10 → 報 C9
    expect(byCode(runChecks(trip), 'C9')).toHaveLength(1);

    // 加上最早抵達 11:30：估算夾到 11:30，晚於 10:10 → 不報
    trip.segments[0]!.places[0]!.earliestArrivalTime = '11:30';
    expect(byCode(runChecks(trip), 'C9')).toHaveLength(0);
  });

  it('首日無景點、Transfer 不完整或日期不符時不產生 C9', () => {
    const noPlaces = makeTrip();
    noPlaces.segments[0]!.places = [];
    noPlaces.transfers[0]!.arrival = '2026-04-01T10:00';
    expect(byCode(runChecks(noPlaces), 'C9')).toHaveLength(0);

    const draftTransfer = makeTrip();
    draftTransfer.transfers[0]!.arrival = null;
    expect(byCode(runChecks(draftTransfer), 'C9')).toHaveLength(0);

    const missingTransfer = makeTrip();
    missingTransfer.transfers = [];
    expect(byCode(runChecks(missingTransfer), 'C9')).toHaveLength(0);

    const otherDate = makeTrip();
    otherDate.transfers[0]!.arrival = '2026-04-02T10:00';
    expect(byCode(runChecks(otherDate), 'C9')).toHaveLength(0);

    // 抵達時間恰好等於首景點預估抵達（09:00）不報
    const sameTime = makeTrip();
    sameTime.transfers[0]!.arrival = '2026-04-01T09:00';
    expect(byCode(runChecks(sameTime), 'C9')).toHaveLength(0);

    // 末日景點缺停留時間無法推算離開，保守不報
    const unknownStay = makeTrip();
    const lastSeg = unknownStay.segments[1]!;
    lastSeg.places.push(
      createPlace({
        segmentId: lastSeg.id,
        name: '停留未填',
        coord: { lat: 34.9858, lng: 135.7588 },
        assignedDate: '2026-04-05',
        order: 1,
      }),
    );
    expect(byCode(runChecks(unknownStay), 'C9')).toHaveLength(0);
  });

  it('單日行程不產生 C9', () => {
    const trip = createTrip({
      name: '一日遊',
      originName: '台北',
      originTimezone: 'Asia/Taipei',
      startDate: '2026-04-01',
      endDate: '2026-04-01',
    });
    trip.transfers.push({
      id: '00000000-0000-4000-8000-000000000001',
      nodeType: 'manual',
      fromSegmentId: null,
      toSegmentId: null,
      originName: '台北',
      originTimezone: 'Asia/Taipei',
      destinationName: '台北',
      destinationTimezone: 'Asia/Taipei',
      mode: 'other',
      departure: '2026-04-01T09:00',
      arrival: '2026-04-01T10:00',
    });
    expect(byCode(runChecks(trip), 'C9')).toHaveLength(0);
  });

  it('末日景點預估離開晚於回程出發時間才報錯；早於出發不報', () => {
    const trip = makeTrip();
    const lastSeg = trip.segments[1]!;
    const late = createPlace({
      segmentId: lastSeg.id,
      name: '機場前最後採買',
      coord: { lat: 34.9858, lng: 135.7588 },
      assignedDate: '2026-04-05',
      order: 1,
      stayMinutes: 420,
    });
    lastSeg.places.push(late);
    const c9 = byCode(runChecks(trip), 'C9');
    expect(c9).toHaveLength(1);
    expect(c9[0]).toMatchObject({
      code: 'C9',
      severity: 'error',
      step: 5,
      segmentId: lastSeg.id,
      placeId: late.id,
      date: '2026-04-05',
    });
    expect(c9[0]!.message).toContain('14:00');
    expect(c9[0]!.message).toContain('機場前最後採買');
    expect(c9[0]!.message).toContain('晚於出發時間');

    late.stayMinutes = 60;
    expect(byCode(runChecks(trip), 'C9')).toHaveLength(0);
  });

  it('末日有多個景點時以最後一個景點的預估離開時間判斷', () => {
    const trip = makeTrip();
    const lastSeg = trip.segments[1]!;
    const first = createPlace({
      segmentId: lastSeg.id,
      name: '上午景點',
      coord: { lat: 34.9858, lng: 135.7588 },
      assignedDate: '2026-04-05',
      order: 1,
      stayMinutes: 60,
    });
    const last = createPlace({
      segmentId: lastSeg.id,
      name: '下午景點',
      coord: { lat: 34.9858, lng: 135.7588 },
      assignedDate: '2026-04-05',
      order: 2,
      stayMinutes: 300,
    });
    lastSeg.places.push(first, last);
    const c9 = byCode(runChecks(trip), 'C9');
    expect(c9).toHaveLength(1);
    expect(c9[0]!.placeId).toBe(last.id);
    expect(c9[0]!.message).toContain('下午景點');
  });
});

describe('R1 / R2 人工提醒', () => {
  it('不論行程內容，R1、R2 一律列為提醒', () => {
    const trip = createTrip({
      name: '一日遊',
      originName: '台北',
      originTimezone: 'Asia/Taipei',
      startDate: '2026-04-01',
      endDate: '2026-04-01',
    });
    const results = runChecks(trip);
    expect(byCode(results, 'R1')).toHaveLength(1);
    expect(byCode(results, 'R2')).toHaveLength(1);
    expect(byCode(results, 'R2')[0]).toMatchObject({ severity: 'info', step: 5 });
    expect(byCode(results, 'R2')[0]!.message).toContain('末班車');
  });

  it('交通時間估算：1.2 km（含）步行、超過改大眾運輸加候車 10 分鐘', () => {
    expect(estimateTravelMinutes(0)).toBe(0);
    expect(estimateTravelMinutes(1.2)).toBeCloseTo(18, 5);
    expect(estimateTravelMinutes(1.21)).toBeCloseTo((1.21 / 20) * 60 + 10, 5);
  });

  it('回傳結果附帶可跳轉的 code 與 step', () => {
    const trip = makeTrip();
    trip.segments[0]!.lodging = null;
    const results = runChecks(trip);
    for (const result of results) {
      expect(result.code).toMatch(/^C[1-9]$|^R[12]$/);
      expect(result.step).toBeGreaterThanOrEqual(2);
      expect(result.step).toBeLessThanOrEqual(7);
      expect(result.message.length).toBeGreaterThan(0);
    }
    expect(text(results)).toContain('尚未填寫住宿');
  });
});
