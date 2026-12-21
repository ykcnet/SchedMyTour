import { describe, expect, it } from 'vitest';
import { makeTrip } from '../test/fixtures';
import { buildExportFile, serializeExportFile } from '../storage/export';
import { createDayTrip, createTrip } from './factories';
import { parseExportJson, SCHEMA_VERSION, validateExportFile } from './validate';

function exportOf(...trips: ReturnType<typeof makeTrip>[]) {
  return buildExportFile(trips, new Date('2026-03-01T00:00:00Z'));
}

function errorsOf(data: unknown): string[] {
  const result = validateExportFile(data);
  return result.ok ? [] : result.errors;
}

describe('JSON 匯入驗證', () => {
  it('基準行程可通過驗證且 JSON 往返一致', () => {
    const trip = makeTrip();
    const text = serializeExportFile([trip], new Date('2026-03-01T00:00:00Z'));
    const parsed: unknown = JSON.parse(text);
    expect(parsed).toMatchObject({ schemaVersion: SCHEMA_VERSION, exportedAt: '2026-03-01T00:00:00.000Z' });
    const result = parseExportJson(text);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.file.trips).toEqual([trip]);
  });

  it('參考半徑可為 null（不限）或正數；0／負數無效', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.placeRadiusKm = null;
    seg.dayTrips.push(
      createDayTrip({
        segmentId: seg.id,
        date: '2026-04-02',
        mode: 'train',
        centerName: '橫濱站',
        centerCoord: { lat: 35.4657, lng: 139.6223 },
        radiusKm: null,
      }),
    );
    expect(errorsOf(exportOf(trip))).toEqual([]);

    seg.placeRadiusKm = 0;
    expect(errorsOf(exportOf(trip)).join('\n')).toContain('placeRadiusKm');
    seg.placeRadiusKm = null;

    seg.dayTrips[0]!.radiusKm = -1;
    expect(errorsOf(exportOf(trip)).join('\n')).toContain('radiusKm');
  });

  it('每日活動時數上限可為 null（不限）或缺省；0／負數無效', () => {
    const trip = makeTrip();
    trip.dailyMaxMinutes = null;
    expect(errorsOf(exportOf(trip))).toEqual([]);
    delete trip.dailyMaxMinutes;
    expect(errorsOf(exportOf(trip))).toEqual([]);

    trip.dailyMaxMinutes = 0;
    expect(errorsOf(exportOf(trip)).join('\n')).toContain('dailyMaxMinutes');
    trip.dailyMaxMinutes = -30;
    expect(errorsOf(exportOf(trip)).join('\n')).toContain('dailyMaxMinutes');
  });

  it('缺少參考半徑欄位會被擋；舊格式數字半徑仍合法', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.placeRadiusKm = 2.5;
    seg.dayTrips.push(
      createDayTrip({
        segmentId: seg.id,
        date: '2026-04-03',
        mode: 'train',
        centerName: '橫濱站',
        centerCoord: { lat: 35.4657, lng: 139.6223 },
        radiusKm: 3,
      }),
    );
    expect(errorsOf(exportOf(trip))).toEqual([]);

    const missingSegment = JSON.parse(JSON.stringify(exportOf(trip))) as {
      trips: Array<{ segments: Array<Record<string, unknown>> }>;
    };
    delete missingSegment.trips[0]!.segments[0]!.placeRadiusKm;
    expect(errorsOf(missingSegment).join('\n')).toContain('placeRadiusKm');

    const missingDayTrip = JSON.parse(JSON.stringify(exportOf(trip))) as {
      trips: Array<{ segments: Array<{ dayTrips: Array<Record<string, unknown>> }> }>;
    };
    delete missingDayTrip.trips[0]!.segments[0]!.dayTrips[0]!.radiusKm;
    expect(errorsOf(missingDayTrip).join('\n')).toContain('radiusKm');
  });

  it('非 JSON 或非物件內容被拒絕', () => {
    expect(parseExportJson('{oops').ok).toBe(false);
    expect(validateExportFile([]).ok).toBe(false);
    expect(validateExportFile(null).ok).toBe(false);
  });

  it('版本較新或未知時拒絕並提示更新', () => {
    const file = exportOf(makeTrip());
    const newer = errorsOf({ ...file, schemaVersion: '1.3' });
    expect(newer).toHaveLength(1);
    expect(newer[0]).toContain('請更新 App');

    const unknown = errorsOf({ ...file, schemaVersion: 'abc' });
    expect(unknown[0]).toContain('不支援的版本');

    const missing = errorsOf({ ...file, schemaVersion: undefined });
    expect(missing[0]).toContain('缺少版本號');
  });

  it('單日行程不得有段', () => {
    const trip = createTrip({
      name: '一日遊',
      originName: '台北',
      originTimezone: 'Asia/Taipei',
      startDate: '2026-04-01',
      endDate: '2026-04-01',
    });
    expect(errorsOf(exportOf(trip))).toEqual([]);

    const withSegment = makeTrip();
    withSegment.startDate = '2026-04-01';
    withSegment.endDate = '2026-04-01';
    expect(errorsOf(exportOf(withSegment)).join('\n')).toContain('單日行程不得建立段');
  });

  it('拒絕無效金額、匯率與幣別', () => {
    const trip = makeTrip();
    trip.exchangeRates = { jpy: 0.215 };
    expect(errorsOf(exportOf(trip)).join('\n')).toContain('幣別代碼必須是三碼大寫');

    // 匯率 0 或負數依規格 3.7 視為未填，不阻擋匯入，由 C5 提示
    const zeroRate = makeTrip();
    zeroRate.exchangeRates = { JPY: 0 };
    expect(errorsOf(exportOf(zeroRate))).toEqual([]);

    const negativeRate = makeTrip();
    negativeRate.exchangeRates = { JPY: -0.5 };
    expect(errorsOf(exportOf(negativeRate))).toEqual([]);

    const badMoney = makeTrip();
    badMoney.segments[0]!.lodging!.pricing = { mode: 'perNight', amount: -1, currency: 'TWD' };
    expect(errorsOf(exportOf(badMoney)).join('\n')).toContain('必須是非負有限數字');
  });

  it('拒絕壞掉的景點分配與 order', () => {
    const trip = makeTrip();
    const place = trip.segments[0]!.places[0]!;
    place.order = null;
    expect(errorsOf(exportOf(trip)).join('\n')).toContain('已分配景點必須填 order');

    const trip2 = makeTrip();
    const unassigned = trip2.segments[0]!.places[0]!;
    unassigned.assignedDate = null;
    unassigned.order = 1;
    expect(errorsOf(exportOf(trip2)).join('\n')).toContain('未分配景點的 order 必須為 null');
  });

  it('拒絕無效的結構化開放時間', () => {
    const trip = makeTrip();
    trip.segments[0]!.places[0]!.openingHours = {
      // @ts-expect-error 測試非法星期鍵
      funday: { closed: true },
    };
    expect(errorsOf(exportOf(trip)).join('\n')).toContain('無效的星期鍵');

    const trip2 = makeTrip();
    trip2.segments[0]!.places[0]!.openingHours = {
      wed: { intervals: [{ open: '18:00', close: '09:00' }] },
    };
    expect(errorsOf(exportOf(trip2)).join('\n')).toContain('open 必須早於 close');

    const trip3 = makeTrip();
    trip3.segments[0]!.places[0]!.lastEntry = '25:00';
    expect(errorsOf(exportOf(trip3)).join('\n')).toContain('必須是 HH:mm');
  });

  it('拒絕重複 id 與錯誤的段參照', () => {
    const dup = makeTrip();
    dup.segments[1]!.id = dup.segments[0]!.id;
    expect(errorsOf(exportOf(dup)).join('\n')).toContain('id 重複');

    const badPlace = makeTrip();
    badPlace.segments[0]!.places[0]!.segmentId = badPlace.segments[1]!.id;
    expect(errorsOf(exportOf(badPlace)).join('\n')).toContain('必須與所屬段 id 一致');

    const badTransfer = makeTrip();
    badTransfer.transfers[0]!.toSegmentId = '00000000-0000-4000-8000-000000000000';
    expect(errorsOf(exportOf(badTransfer)).join('\n')).toContain('找不到對應的段');

    const badOutbound = makeTrip();
    badOutbound.transfers[0]!.fromSegmentId = badOutbound.segments[0]!.id;
    expect(errorsOf(exportOf(badOutbound)).join('\n')).toContain('去程節點的 fromSegmentId 必須為 null');
  });

  it('拒絕段之間的日期缺口、重疊與未覆蓋總區間', () => {
    const gap = makeTrip();
    gap.segments[0]!.endDate = '2026-04-03';
    expect(errorsOf(exportOf(gap)).join('\n')).toContain('段之間有日期缺口');

    const overlap = makeTrip();
    overlap.segments[1]!.startDate = '2026-04-03';
    expect(errorsOf(exportOf(overlap)).join('\n')).toContain('段之間日期重疊');

    const notCovered = makeTrip();
    notCovered.segments[1]!.endDate = '2026-04-04';
    expect(errorsOf(exportOf(notCovered)).join('\n')).toContain('段日期必須 startDate 早於 endDate');

    const lateStart = makeTrip();
    lateStart.segments[0]!.startDate = '2026-04-02';
    lateStart.transfers = [];
    expect(errorsOf(exportOf(lateStart)).join('\n')).toContain('第 1 段起始日必須等於行程起始日');
  });

  it('拒絕同一天重複的當日往返設定', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    for (let i = 0; i < 2; i++) {
      seg.dayTrips.push(
        createDayTrip({
          segmentId: seg.id,
          date: '2026-04-02',
          mode: 'train',
          centerName: '鎌倉站',
          centerCoord: { lat: 35.3192, lng: 139.5504 },
        }),
      );
    }
    expect(errorsOf(exportOf(trip)).join('\n')).toContain('同一天只能有一筆當日往返設定');
  });

  it('當日往返模式接受 metro（捷運）並拒絕未知模式', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.dayTrips.push(
      createDayTrip({
        segmentId: seg.id,
        date: '2026-04-02',
        mode: 'metro',
        centerName: '上野站',
        centerCoord: { lat: 35.7141, lng: 139.7774 },
      }),
    );
    expect(errorsOf(exportOf(trip))).toEqual([]);
    const bad = structuredClone(trip);
    bad.segments[0]!.dayTrips[0]!.mode = 'subway' as never;
    expect(errorsOf(exportOf(bad)).join('\n')).toContain('必須是 hsr、train、bus、metro、drive 或 other');
  });

  it('拒絕同一天 order 重複或未從 1 連號', () => {
    const duplicate = makeTrip();
    duplicate.segments[0]!.places[1]!.order = 1;
    expect(errorsOf(exportOf(duplicate)).join('\n')).toContain('order 必須由 1 起連續且不重複');

    const hole = makeTrip();
    hole.segments[0]!.places[1]!.order = 3;
    expect(errorsOf(exportOf(hole)).join('\n')).toContain('order 必須由 1 起連續且不重複');
  });

  it('單日行程接受 manual 節點（不關聯段）；manual 帶段關聯會被拒絕', () => {
    const trip = createTrip({
      name: '一日遊',
      originName: '台北',
      originTimezone: 'Asia/Taipei',
      startDate: '2026-04-01',
      endDate: '2026-04-01',
    });
    trip.transfers.push({
      id: crypto.randomUUID(),
      nodeType: 'manual',
      fromSegmentId: null,
      toSegmentId: null,
      mode: null,
      originName: '台北',
      originTimezone: 'Asia/Taipei',
      destinationName: '目的地',
      destinationTimezone: 'Asia/Taipei',
      departure: null,
      arrival: null,
    });
    expect(errorsOf(exportOf(trip))).toEqual([]);

    const badFrom = structuredClone(trip);
    badFrom.transfers[0]!.fromSegmentId = crypto.randomUUID();
    expect(errorsOf(exportOf(badFrom)).join('\n')).toContain('手動交通節點的 fromSegmentId 必須為 null');

    const badTo = structuredClone(trip);
    badTo.transfers[0]!.toSegmentId = crypto.randomUUID();
    expect(errorsOf(exportOf(badTo)).join('\n')).toContain('手動交通節點的 toSegmentId 必須為 null');
  });

  it('非單日行程含 manual 節點會被拒絕', () => {
    const trip = makeTrip();
    trip.transfers.push({
      id: crypto.randomUUID(),
      nodeType: 'manual',
      fromSegmentId: null,
      toSegmentId: null,
      mode: null,
      originName: '台北',
      originTimezone: 'Asia/Taipei',
      destinationName: '目的地',
      destinationTimezone: 'Asia/Taipei',
      departure: null,
      arrival: null,
    });
    expect(errorsOf(exportOf(trip)).join('\n')).toContain('非單日行程不得使用 manual 手動交通');
  });

  it('拒絕錯誤的 Transfer 節點模式與時區格式', () => {
    const trip = makeTrip();
    trip.origin.timezone = 'Mars/Phobos';
    expect(errorsOf(exportOf(trip)).join('\n')).toContain('必須是有效的 IANA 時區');

    const trip2 = makeTrip();
    trip2.transfers[1]!.departure = '2026-04-04 09:00';
    expect(errorsOf(exportOf(trip2)).join('\n')).toContain('必須是 YYYY-MM-DDTHH:mm 或 null');
  });

  it('Transfer 模式支援 metro 並寫入輸出', () => {
    const trip = makeTrip();
    trip.transfers[1]!.mode = 'metro';
    expect(errorsOf(exportOf(trip))).toEqual([]);
  });

  it('導航系統只接受 google／amap／baidu，未設定視為 google', () => {
    for (const provider of ['google', 'amap', 'baidu'] as const) {
      const trip = makeTrip();
      trip.navigationProvider = provider;
      expect(errorsOf(exportOf(trip))).toEqual([]);
    }
    const invalid = makeTrip();
    (invalid as { navigationProvider?: string }).navigationProvider = 'here';
    expect(errorsOf(exportOf(invalid)).join('\n')).toContain('必須是 google、amap 或 baidu');
  });
});
