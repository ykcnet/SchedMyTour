import { describe, expect, it } from 'vitest';
import { makeTrip } from '../test/fixtures';
import { createSegment, createTransfer } from './factories';
import { cloneTripWithNewIds, syncAutoTransfers } from './nodes';

describe('自動移動節點與複製', () => {
  it('syncAutoTransfers 建立去程、段間、回程節點並帶入名稱與時區', () => {
    const trip = makeTrip();
    trip.transfers = [];
    const transfers = syncAutoTransfers(trip);
    expect(transfers).toHaveLength(3);
    expect(transfers.map((t) => t.nodeType)).toEqual(['outbound', 'inter-segment', 'inbound']);

    const seg1 = trip.segments[0]!;
    const seg2 = trip.segments[1]!;
    expect(transfers[0]).toMatchObject({
      fromSegmentId: null,
      toSegmentId: seg1.id,
      originName: '台北',
      originTimezone: 'Asia/Taipei',
      destinationName: '東京',
      destinationTimezone: 'Asia/Tokyo',
      mode: null,
      departure: null,
      arrival: null,
    });
    expect(transfers[1]).toMatchObject({
      fromSegmentId: seg1.id,
      toSegmentId: seg2.id,
      originName: '東京',
      destinationName: '京都',
    });
    expect(transfers[2]).toMatchObject({
      fromSegmentId: seg2.id,
      toSegmentId: null,
      originName: '京都',
      destinationName: '台北',
      destinationTimezone: 'Asia/Taipei',
    });
  });

  it('重新同步時保留已填內容與 id，只更新預填欄位', () => {
    const trip = makeTrip();
    const original = trip.transfers[0]!;
    const segments = structuredClone(trip.segments);
    segments[0]!.destinationName = '東京市';
    const transfers = syncAutoTransfers(trip, segments);

    expect(transfers[0]!.id).toBe(original.id);
    expect(transfers[0]!.departure).toBe(original.departure);
    expect(transfers[0]!.mode).toBe('plane');
    expect(transfers[0]!.destinationName).toBe('東京市');
  });

  it('刪除中間段後移除不再需要的節點', () => {
    const trip = makeTrip();
    const seg1 = trip.segments[0]!;
    const seg3 = createSegment({
      destinationName: '大阪',
      startDate: '2026-04-04',
      endDate: '2026-04-05',
      timezone: 'Asia/Tokyo',
    });
    const transfers = syncAutoTransfers(trip, [seg1, seg3]);
    expect(transfers.map((t) => t.nodeType)).toEqual(['outbound', 'inter-segment', 'inbound']);
    expect(transfers[1]!.fromSegmentId).toBe(seg1.id);
    expect(transfers[1]!.toSegmentId).toBe(seg3.id);
    expect(transfers[1]!.id).not.toBe(trip.transfers[1]!.id);
  });

  it('沒有段時不產生自動節點', () => {
    const trip = makeTrip();
    expect(syncAutoTransfers(trip, [])).toEqual([]);
  });

  it('同步時保留 manual 手動交通（有段與無段皆同）', () => {
    const trip = makeTrip();
    const manual = createTransfer({
      nodeType: 'manual',
      originName: '台北',
      originTimezone: 'Asia/Taipei',
      destinationName: '台中',
      destinationTimezone: 'Asia/Taipei',
      mode: 'train',
      departure: '2026-04-01T08:00',
      arrival: '2026-04-01T10:00',
    });
    trip.transfers.push(manual);

    const withSegments = syncAutoTransfers(trip);
    expect(withSegments.map((t) => t.nodeType)).toEqual([
      'outbound',
      'inter-segment',
      'inbound',
      'manual',
    ]);
    expect(withSegments[withSegments.length - 1]!.id).toBe(manual.id);
    expect(withSegments[withSegments.length - 1]!.departure).toBe('2026-04-01T08:00');

    const withoutSegments = syncAutoTransfers(trip, []);
    expect(withoutSegments).toHaveLength(1);
    expect(withoutSegments[0]!.id).toBe(manual.id);
  });

  it('cloneTripWithNewIds 重新產生所有 id 並同步參照', () => {
    const trip = makeTrip();
    const snapshot = structuredClone(trip);
    const copy = cloneTripWithNewIds(trip, new Date('2026-05-01T00:00:00Z'));

    expect(copy.id).not.toBe(trip.id);
    expect(copy.updatedAt).toBe('2026-05-01T00:00:00.000Z');
    expect(trip).toEqual(snapshot);

    const newSegmentIds = new Set(copy.segments.map((s) => s.id));
    expect(newSegmentIds.size).toBe(2);
    for (const seg of copy.segments) {
      expect(trip.segments.some((s) => s.id === seg.id)).toBe(false);
      expect(seg.lodging).not.toBeNull();
      expect(trip.segments.some((s) => s.lodging?.id === seg.lodging?.id)).toBe(false);
      for (const place of seg.places) {
        expect(place.segmentId).toBe(seg.id);
        expect(trip.segments[0]!.places.some((p) => p.id === place.id)).toBe(false);
        expect(trip.segments[1]!.places.some((p) => p.id === place.id)).toBe(false);
      }
    }

    for (const transfer of copy.transfers) {
      if (transfer.fromSegmentId !== null) expect(newSegmentIds.has(transfer.fromSegmentId)).toBe(true);
      if (transfer.toSegmentId !== null) expect(newSegmentIds.has(transfer.toSegmentId)).toBe(true);
      expect(trip.transfers.some((t) => t.id === transfer.id)).toBe(false);
    }

    expect(copy.segments[0]!.places[0]!.name).toBe(trip.segments[0]!.places[0]!.name);
    expect(copy.transfers).toHaveLength(trip.transfers.length);
  });
});
