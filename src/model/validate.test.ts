import { describe, expect, it } from 'vitest';
import { makeTrip } from '../test/fixtures';
import { buildExportFile, serializeExportFile } from '../storage/export';
import { createTrip } from './factories';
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

    const zeroRate = makeTrip();
    zeroRate.exchangeRates = { JPY: 0 };
    expect(errorsOf(exportOf(zeroRate)).join('\n')).toContain('匯率必須是大於 0');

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

  it('拒絕錯誤的 Transfer 節點模式與時區格式', () => {
    const trip = makeTrip();
    trip.origin.timezone = 'Mars/Phobos';
    expect(errorsOf(exportOf(trip)).join('\n')).toContain('必須是有效的 IANA 時區');

    const trip2 = makeTrip();
    trip2.transfers[1]!.departure = '2026-04-04 09:00';
    expect(errorsOf(exportOf(trip2)).join('\n')).toContain('必須是 YYYY-MM-DDTHH:mm 或 null');
  });
});
