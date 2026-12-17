import { describe, expect, it } from 'vitest';
import { makeTrip } from '../test/fixtures';
import { validateExportFile } from '../model/validate';
import { buildExportFile } from '../storage/export';
import { buildSearchLinks, buildLinkParams } from './searchLinks';
import {
  addManualTransfer,
  buildTransferUpdate,
  isCompleteTransfer,
  type TransferFormInput,
} from './transfer';

describe('城市間交通表單更新', () => {
  function inputOf(overrides: Partial<TransferFormInput> = {}): TransferFormInput {
    return {
      mode: 'plane',
      originName: '台北',
      originTimezone: 'Asia/Taipei',
      destinationName: '東京',
      destinationTimezone: 'Asia/Tokyo',
      departure: '2026-04-01T08:00',
      arrival: '2026-04-01T12:00',
      serviceNumber: ' CI100 ',
      priceAmount: '12345.5',
      priceCurrency: 'twd',
      bookingRef: 'ABC123',
      originStation: '桃園機場 T1',
      destinationStation: '成田機場 T2',
      notes: '靠窗',
      ...overrides,
    };
  }

  it('更新指定 Transfer、保留其他行程資料並更新 updatedAt', () => {
    const trip = makeTrip();
    const before = structuredClone(trip);
    const outbound = trip.transfers[0]!;
    const updated = buildTransferUpdate(trip, outbound.id, inputOf(), new Date('2026-05-01T00:00:00Z'));

    expect(updated.updatedAt).toBe('2026-05-01T00:00:00.000Z');
    expect(updated.transfers[0]).toMatchObject({
      id: outbound.id,
      nodeType: 'outbound',
      fromSegmentId: null,
      toSegmentId: trip.segments[0]!.id,
      mode: 'plane',
      departure: '2026-04-01T08:00',
      arrival: '2026-04-01T12:00',
      serviceNumber: 'CI100',
      price: { amount: 12345.5, currency: 'TWD' },
      bookingRef: 'ABC123',
      originStation: '桃園機場 T1',
      destinationStation: '成田機場 T2',
      notes: '靠窗',
    });
    expect(updated.transfers.slice(1)).toEqual(trip.transfers.slice(1));
    expect(trip).toEqual(before);
    expect(validateExportFile(buildExportFile([updated])).ok).toBe(true);
  });

  it('允許存成草稿：未選交通方式、時間留空、價格留空', () => {
    const trip = makeTrip();
    const outbound = trip.transfers[0]!;
    const updated = buildTransferUpdate(
      trip,
      outbound.id,
      inputOf({ mode: null, departure: '', arrival: '', priceAmount: '', serviceNumber: '' }),
    );
    const t = updated.transfers[0]!;
    expect(t.mode).toBeNull();
    expect(t.departure).toBeNull();
    expect(t.arrival).toBeNull();
    expect(t.price).toBeNull();
    expect(t.serviceNumber).toBe('');
    expect(isCompleteTransfer(t)).toBe(false);
    expect(validateExportFile(buildExportFile([updated])).ok).toBe(true);
  });

  it('只填出發或抵達其中之一仍是草稿且可通過 schema 驗證', () => {
    const trip = makeTrip();
    const outbound = trip.transfers[0]!;
    const updated = buildTransferUpdate(trip, outbound.id, inputOf({ arrival: '' }));
    expect(isCompleteTransfer(updated.transfers[0]!)).toBe(false);
    expect(validateExportFile(buildExportFile([updated])).ok).toBe(true);
  });

  it('價格無效或找不到記錄時丟出錯誤', () => {
    const trip = makeTrip();
    const outbound = trip.transfers[0]!;
    expect(() => buildTransferUpdate(trip, outbound.id, inputOf({ priceAmount: '-5' }))).toThrow('價格');
    expect(() => buildTransferUpdate(trip, outbound.id, inputOf({ priceAmount: 'abc' }))).toThrow('價格');
    expect(() => buildTransferUpdate(trip, 'no-such-id', inputOf())).toThrow('找不到');
  });

  it('空字串價格幣別不影響無價格的草稿', () => {
    const trip = makeTrip();
    const updated = buildTransferUpdate(
      trip,
      trip.transfers[1]!.id,
      inputOf({ priceAmount: '', priceCurrency: '' }),
    );
    expect(updated.transfers[1]!.price).toBeNull();
  });
});

describe('手動城市間交通（manual，單日行程）', () => {
  function manualInputOf(overrides: Partial<TransferFormInput> = {}): TransferFormInput {
    return {
      mode: 'train',
      originName: '台北',
      originTimezone: 'Asia/Taipei',
      destinationName: '台中',
      destinationTimezone: 'Asia/Taipei',
      departure: '2026-04-01T08:00',
      arrival: '2026-04-01T10:00',
      serviceNumber: '',
      priceAmount: '',
      priceCurrency: '',
      bookingRef: '',
      originStation: '',
      destinationStation: '',
      notes: '',
      ...overrides,
    };
  }

  it('建立 manual 草稿、不關聯任何段，並可用同一表單填寫成完整記錄', () => {
    const base = makeTrip();
    const single = {
      ...base,
      startDate: '2026-04-01',
      endDate: '2026-04-01',
      segments: [],
      transfers: [],
    };
    const { trip: withManual, transfer } = addManualTransfer(single, new Date('2026-05-01T00:00:00Z'));
    expect(transfer).toMatchObject({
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
      price: null,
    });
    expect(isCompleteTransfer(transfer)).toBe(false);
    expect(withManual.updatedAt).toBe('2026-05-01T00:00:00.000Z');
    expect(withManual.transfers).toHaveLength(1);
    expect(validateExportFile(buildExportFile([withManual])).ok).toBe(true);

    const filled = buildTransferUpdate(withManual, transfer.id, manualInputOf());
    const filledTransfer = filled.transfers[0]!;
    expect(filledTransfer).toMatchObject({
      id: transfer.id,
      nodeType: 'manual',
      fromSegmentId: null,
      toSegmentId: null,
      mode: 'train',
      destinationName: '台中',
      price: null,
    });
    expect(isCompleteTransfer(filledTransfer)).toBe(true);
    expect(validateExportFile(buildExportFile([filled])).ok).toBe(true);
  });
});

describe('外部搜尋連結模板', () => {
  it('航班連結帶入出發地、目的地與日期', () => {
    const trip = makeTrip();
    const links = buildSearchLinks(trip.transfers[0]!);
    expect(links.flight).toHaveLength(2);

    const google = links.flight.find((l) => l.label === 'Google Flights')!;
    expect(google.url).toBe(
      `https://www.google.com/travel/flights?q=${encodeURIComponent('Flights from 台北 to 東京 on 2026-04-01')}`,
    );

    const skyscanner = links.flight.find((l) => l.label === 'Skyscanner')!;
    // 名稱 slug 以 URL 編碼帶入（中文地名會是編碼後字串；模板可改成機場代碼）
    expect(skyscanner.url).toBe(
      `https://www.skyscanner.com/transport/flights/${encodeURIComponent('台北')}/${encodeURIComponent('東京')}/20260401/`,
    );
  });

  it('未填或無效出發日期時間時不產生航班連結，但仍有訂票與搜尋連結', () => {
    const trip = makeTrip();
    const transfer = { ...trip.transfers[0]!, departure: null };
    const links = buildSearchLinks(transfer);
    expect(links.flight).toEqual([]);
    expect(links.booking.length).toBeGreaterThan(0);
    expect(links.booking[links.booking.length - 1]!.label).toContain('Google 搜尋');
    expect(buildLinkParams('台北', '東京', '2026-04-01 08:00')).toBeNull();
    expect(buildLinkParams('', '東京', '2026-04-01T08:00')).toBeNull();
  });

  it('依目的地時區提供區域訂票連結；未知時區仍提供 Google 搜尋', () => {
    const trip = makeTrip();
    const inbound = trip.transfers[2]!;
    const toTaipei = buildSearchLinks(inbound);
    expect(toTaipei.booking.some((l) => l.label.includes('台灣高鐵'))).toBe(true);
    expect(toTaipei.flight).toHaveLength(2);

    const unknown = buildSearchLinks({ ...inbound, destinationTimezone: 'Europe/Paris', originTimezone: 'Europe/Paris' });
    expect(unknown.booking).toHaveLength(1);
    expect(unknown.booking[0]!.url).toContain('https://www.google.com/search?q=');
  });

  it('模板全部是 https 外部連結且不包含 API 金鑰', () => {
    const trip = makeTrip();
    for (const transfer of trip.transfers) {
      const links = buildSearchLinks(transfer);
      for (const link of [...links.flight, ...links.booking]) {
        expect(link.url.startsWith('https://')).toBe(true);
        expect(link.url).not.toMatch(/key=|token=|api[_-]?key/i);
      }
    }
  });
});
