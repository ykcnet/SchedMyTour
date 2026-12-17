import { describe, expect, it } from 'vitest';
import { createPlace, createSegment } from '../model/factories';
import { makeTrip } from '../test/fixtures';
import { computeStepStatuses } from './status';

describe('步驟狀態（2.3）', () => {
  it('沒有行程時全部未開始；有行程但未開啟時步驟 1 已完成', () => {
    expect(computeStepStatuses(null, false)[1]).toBe('not-started');
    const withTrips = computeStepStatuses(null, true);
    expect(withTrips[1]).toBe('done');
    expect(withTrips[2]).toBe('not-started');
  });

  it('乾淨且完整的行程八步皆已完成', () => {
    const statuses = computeStepStatuses(makeTrip(), true);
    for (let n = 1; n <= 8; n++) expect(statuses[n]).toBe('done');
  });

  it('Transfer 草稿 → 步驟 3 進行中、步驟 7 進行中', () => {
    const trip = makeTrip();
    trip.transfers[0]!.arrival = null;
    const statuses = computeStepStatuses(trip, true);
    expect(statuses[3]).toBe('in-progress');
    expect(statuses[7]).toBe('in-progress');
    expect(statuses[8]).toBe('in-progress');
  });

  it('未填住宿 → 步驟 4 進行中', () => {
    const trip = makeTrip();
    trip.segments[0]!.lodging = null;
    const statuses = computeStepStatuses(trip, true);
    expect(statuses[4]).toBe('in-progress');
    expect(statuses[7]).toBe('in-progress');
  });

  it('景點未分配 → 步驟 5 進行中、步驟 6 進行中', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.places.push(
      createPlace({ segmentId: seg.id, name: '待排', coord: { lat: 35.68, lng: 139.76 } }),
    );
    const statuses = computeStepStatuses(trip, true);
    expect(statuses[5]).toBe('in-progress');
    expect(statuses[6]).toBe('in-progress');
    expect(statuses[7]).toBe('in-progress');
  });

  it('段日期缺口（C2 錯誤）→ 步驟 2 未完成', () => {
    const trip = makeTrip();
    trip.segments[0]!.endDate = '2026-04-03';
    const statuses = computeStepStatuses(trip, true);
    expect(statuses[2]).toBe('in-progress');
    expect(statuses[7]).toBe('in-progress');
  });

  it('必要資料填齊但有步驟 5 警告（缺停留時間）→ 步驟 5 有警告', () => {
    const trip = makeTrip();
    trip.segments[0]!.places[1]!.stayMinutes = null;
    const statuses = computeStepStatuses(trip, true);
    expect(statuses[5]).toBe('warning');
    expect(statuses[6]).toBe('done');
    expect(statuses[7]).toBe('warning');
  });

  it('只有單日行程而無段時：步驟 3–6 視為完成，步驟 7、8 可完成', () => {
    const trip = makeTrip();
    trip.startDate = '2026-04-01';
    trip.endDate = '2026-04-01';
    trip.segments = [];
    trip.transfers = [];
    const statuses = computeStepStatuses(trip, true);
    expect(statuses[2]).toBe('done');
    expect(statuses[3]).toBe('done');
    expect(statuses[4]).toBe('done');
    expect(statuses[5]).toBe('done');
    expect(statuses[6]).toBe('done');
    expect(statuses[7]).toBe('done');
    expect(statuses[8]).toBe('done');
  });

  it('單日行程的手動交通：草稿 → 步驟 3、7、8 進行中；填齊 → 全部完成', () => {
    const trip = makeTrip();
    trip.startDate = '2026-04-01';
    trip.endDate = '2026-04-01';
    trip.segments = [];
    trip.transfers = [
      {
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
      },
    ];
    let statuses = computeStepStatuses(trip, true);
    expect(statuses[3]).toBe('in-progress');
    expect(statuses[7]).toBe('in-progress');
    expect(statuses[8]).toBe('in-progress');

    trip.transfers[0]!.mode = 'train';
    trip.transfers[0]!.departure = '2026-04-01T08:00';
    trip.transfers[0]!.arrival = '2026-04-01T10:00';
    statuses = computeStepStatuses(trip, true);
    expect(statuses[3]).toBe('done');
    expect(statuses[7]).toBe('done');
    expect(statuses[8]).toBe('done');
  });

  it('新建立、尚未切段的行程：步驟 2 進行中', () => {
    const trip = makeTrip();
    trip.segments = [createSegment({ destinationName: '', startDate: '2026-04-01', endDate: '2026-04-05', timezone: 'Asia/Tokyo' })];
    expect(computeStepStatuses(trip, true)[2]).toBe('in-progress');
  });
});
