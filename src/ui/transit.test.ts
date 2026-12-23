import { describe, expect, it } from 'vitest';
import { estimateTravelMinutes, haversineKm } from '../check/engine';
import { createDayTrip, createPlace } from '../model/factories';
import { validateExportFile } from '../model/validate';
import { buildExportFile } from '../storage/export';
import { makeTrip } from '../test/fixtures';
import {
  buildDayTransitLegs,
  buildLegActualUpdate,
  buildSegmentTransitDays,
  dayAnchors,
  googleMapsTransitUrl,
  nearestDayAnchor,
  summarizeDayTransit,
  type ActualField,
} from './transit';

describe('市區交通路段建立（步驟 6）', () => {
  it('4/1：住宿→首景點、相鄰景點、末景點→住宿三段，未填實填時用粗估', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const [p1, p2] = seg.places;
    const legs = buildDayTransitLegs(trip, seg.id, '2026-04-01');

    expect(legs.map((l) => l.kind)).toEqual(['fromAnchor', 'between', 'toAnchor']);
    const fromAnchor = legs[0]!;
    expect(fromAnchor.fromLabel).toBe('住宿「東京站前飯店」');
    expect(fromAnchor.toLabel).toBe('東京站');
    expect(fromAnchor.distanceKm).toBeCloseTo(0, 6);
    expect(fromAnchor.estimatedMinutes).toBe(0);
    expect(fromAnchor.actualMinutes).toBeNull();
    expect(fromAnchor.isEstimate).toBe(true);
    expect(fromAnchor.placeId).toBe(p1!.id);
    expect(fromAnchor.field).toBe('actualTravelFromAnchorMinutes');

    const between = legs[1]!;
    const expectedDistance = haversineKm(p1!.coord, p2!.coord);
    expect(between.distanceKm).toBeCloseTo(expectedDistance, 6);
    expect(between.estimatedMinutes).toBeCloseTo(estimateTravelMinutes(expectedDistance), 6);
    expect(between.minutesUsed).toBeCloseTo(between.estimatedMinutes, 6);
    expect(between.placeId).toBe(p1!.id);
    expect(between.field).toBe('actualTravelToNextMinutes');

    const toAnchor = legs[2]!;
    expect(toAnchor.fromLabel).toBe('銀座');
    expect(toAnchor.toLabel).toBe('住宿「東京站前飯店」');
    expect(toAnchor.distanceKm).toBeCloseTo(expectedDistance, 6);
    expect(toAnchor.placeId).toBe(p2!.id);
    expect(toAnchor.field).toBe('actualTravelToAnchorMinutes');

    for (const leg of legs) {
      expect(leg.mapsUrl).toContain('https://www.google.com/maps/dir/?api=1');
      expect(leg.mapsUrl).toContain('travelmode=transit');
      expect(leg.mapsUrl).toContain(`origin=${encodeURIComponent(`${leg.fromCoord.lat},${leg.fromCoord.lng}`)}`);
      expect(leg.mapsUrl).toContain(`destination=${encodeURIComponent(`${leg.toCoord.lat},${leg.toCoord.lng}`)}`);
    }
  });

  it('隔日跨區旅遊：新段首日景點靠近前日住宿時，起點改用前日住宿、終點仍為當日住宿', () => {
    const trip = makeTrip();
    const seg2 = trip.segments[1]!;
    seg2.places = [];
    seg2.places.push(
      createPlace({
        segmentId: seg2.id,
        name: '東京景點',
        coord: { lat: 35.6815, lng: 139.7673 },
        assignedDate: '2026-04-04',
        order: 1,
        stayMinutes: 30,
      }),
      createPlace({
        segmentId: seg2.id,
        name: '京都景點',
        coord: { lat: 34.9875, lng: 135.7592 },
        assignedDate: '2026-04-04',
        order: 2,
        stayMinutes: 30,
      }),
    );
    const anchors = dayAnchors(trip, seg2, '2026-04-04');
    expect(anchors.start).toMatchObject({
      label: '前日住宿「東京站前飯店」',
      kind: 'previous-lodging',
    });
    expect(anchors.end).toMatchObject({ label: '住宿「京都站前飯店」', kind: 'lodging' });
    const legs = buildDayTransitLegs(trip, seg2.id, '2026-04-04');
    expect(legs.map((l) => l.kind)).toEqual(['fromAnchor', 'between', 'toAnchor']);
    expect(legs[0]).toMatchObject({ fromLabel: '前日住宿「東京站前飯店」', toLabel: '東京景點' });
    expect(legs[1]!.distanceKm).toBeGreaterThan(300);
    expect(legs[2]).toMatchObject({ fromLabel: '京都景點', toLabel: '住宿「京都站前飯店」' });
    expect(nearestDayAnchor(trip, seg2, '2026-04-04', { lat: 35.6815, lng: 139.7673 })?.anchor.kind).toBe(
      'previous-lodging',
    );
  });

  it('新段首日首景點靠近當日住宿時，起點仍使用當日住宿', () => {
    const trip = makeTrip();
    const seg2 = trip.segments[1]!;
    const anchors = dayAnchors(trip, seg2, '2026-04-04');
    expect(anchors.start).toMatchObject({ label: '住宿「京都站前飯店」', kind: 'lodging' });
    expect(anchors.end).toMatchObject({ label: '住宿「京都站前飯店」', kind: 'lodging' });
  });

  it('導航系統設定套用到市區交通路線 URL（高德／百度）', () => {
    const amapTrip = makeTrip();
    amapTrip.navigationProvider = 'amap';
    const amapSeg = amapTrip.segments[0]!;
    const amapLegs = buildDayTransitLegs(amapTrip, amapSeg.id, '2026-04-01');
    expect(amapLegs[0]!.mapsUrl).toContain('https://uri.amap.com/navigation?from=');
    expect(amapLegs[0]!.mapsUrl).toContain('mode=bus');

    const baiduTrip = makeTrip();
    baiduTrip.navigationProvider = 'baidu';
    const baiduSeg = baiduTrip.segments[0]!;
    const baiduLegs = buildDayTransitLegs(baiduTrip, baiduSeg.id, '2026-04-01');
    expect(baiduLegs[0]!.mapsUrl).toContain('https://api.map.baidu.com/direction?origin=');
    expect(baiduLegs[0]!.mapsUrl).toContain('mode=transit');
  });

  it('實填時間優先於粗估，並標示 isEstimate = false', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const [p1, p2] = seg.places;
    p1!.actualTravelFromAnchorMinutes = 2;
    p1!.actualTravelToNextMinutes = 5;
    p2!.actualTravelToAnchorMinutes = 4;

    const legs = buildDayTransitLegs(trip, seg.id, '2026-04-01');
    expect(legs.map((l) => l.actualMinutes)).toEqual([2, 5, 4]);
    expect(legs.map((l) => l.minutesUsed)).toEqual([2, 5, 4]);
    expect(legs.every((l) => !l.isEstimate)).toBe(true);
    // 粗估仍保留作為參考
    expect(legs[1]!.estimatedMinutes).toBeGreaterThan(5);
  });

  it('只填部分實填時，其餘路段仍為估算', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.places[0]!.actualTravelToNextMinutes = 5;
    const legs = buildDayTransitLegs(trip, seg.id, '2026-04-01');
    expect(legs.map((l) => l.isEstimate)).toEqual([true, false, true]);
    expect(legs[1]!.minutesUsed).toBe(5);
    expect(legs[0]!.minutesUsed).toBeCloseTo(legs[0]!.estimatedMinutes, 6);
  });

  it('當日往返日以中心點取代住宿作為錨點', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const center = { lat: 35.3192, lng: 139.5504 };
    seg.dayTrips.push(
      createDayTrip({
        segmentId: seg.id,
        date: '2026-04-02',
        mode: 'train',
        centerName: '鎌倉站',
        centerCoord: center,
      }),
    );
    seg.places.push(
      createPlace({
        segmentId: seg.id,
        name: '鎌倉大佛',
        coord: { lat: 35.3167, lng: 139.536 },
        assignedDate: '2026-04-02',
        order: 1,
        stayMinutes: 60,
      }),
    );
    const legs = buildDayTransitLegs(trip, seg.id, '2026-04-02');
    expect(legs).toHaveLength(2);
    expect(legs[0]).toMatchObject({
      kind: 'fromAnchor',
      fromLabel: '當日往返中心「鎌倉站」',
      toLabel: '鎌倉大佛',
      fromCoord: center,
    });
    expect(legs[1]).toMatchObject({
      kind: 'toAnchor',
      fromLabel: '鎌倉大佛',
      toLabel: '當日往返中心「鎌倉站」',
      toCoord: center,
    });
    expect(legs[0]!.mapsUrl).toContain(encodeURIComponent('35.3192,139.5504'));
  });

  it('沒有中心點時仍產生景點之間的路段；沒有景點時沒有路段', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.lodging = null;
    const legs = buildDayTransitLegs(trip, seg.id, '2026-04-01');
    expect(legs.map((l) => l.kind)).toEqual(['between']);

    expect(buildDayTransitLegs(trip, seg.id, '2026-04-03')).toEqual([]);
    expect(buildDayTransitLegs(trip, 'missing', '2026-04-01')).toEqual([]);
  });

  it('googleMapsTransitUrl 使用座標與預設 travelmode=transit', () => {
    const url = googleMapsTransitUrl({ lat: 35.6812, lng: 139.7671 }, { lat: 35.6717, lng: 139.765 });
    expect(url).toBe(
      'https://www.google.com/maps/dir/?api=1&origin=35.6812%2C139.7671&destination=35.6717%2C139.765&travelmode=transit',
    );
  });
});

describe('每日合計與整段整理', () => {
  it('summarizeDayTransit 合計採實填優先並計算估算段數', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.places[0]!.actualTravelToNextMinutes = 5;
    const legs = buildDayTransitLegs(trip, seg.id, '2026-04-01');
    const summary = summarizeDayTransit(legs)!;
    expect(summary.date).toBe('2026-04-01');
    expect(summary.legCount).toBe(3);
    expect(summary.estimateCount).toBe(2);
    expect(summary.totalMinutes).toBeCloseTo(
      legs[0]!.estimatedMinutes + 5 + legs[2]!.estimatedMinutes,
      6,
    );
    expect(summarizeDayTransit([])).toBeNull();
  });

  it('buildSegmentTransitDays 列出所有排程日', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const days = buildSegmentTransitDays(trip, seg.id);
    expect(days.map((d) => d.date)).toEqual(['2026-04-01', '2026-04-02', '2026-04-03']);
    expect(days[0]!.legs).toHaveLength(3);
    expect(days[1]!.legs).toEqual([]);
    expect(days[1]!.summary).toBeNull();
    expect(buildSegmentTransitDays(trip, 'missing')).toEqual([]);
  });
});

describe('寫回實際搭乘時間', () => {
  const FIELD: ActualField = 'actualTravelToNextMinutes';

  it('設定與清除實填時間，保留其他資料並通過 schema 驗證', () => {
    const trip = makeTrip();
    const place = trip.segments[0]!.places[0]!;
    const before = structuredClone(trip);

    const updated = buildLegActualUpdate(trip, place.id, FIELD, ' 12.5 ', new Date('2026-05-01T00:00:00Z'));
    expect(updated.segments[0]!.places[0]!.actualTravelToNextMinutes).toBe(12.5);
    expect(updated.updatedAt).toBe('2026-05-01T00:00:00.000Z');
    expect(trip).toEqual(before);
    expect(validateExportFile(buildExportFile([updated])).ok).toBe(true);

    const cleared = buildLegActualUpdate(updated, place.id, FIELD, '   ');
    expect(cleared.segments[0]!.places[0]!.actualTravelToNextMinutes).toBeNull();
    expect(validateExportFile(buildExportFile([cleared])).ok).toBe(true);

    const zero = buildLegActualUpdate(trip, place.id, 'actualTravelFromAnchorMinutes', '0');
    expect(zero.segments[0]!.places[0]!.actualTravelFromAnchorMinutes).toBe(0);
  });

  it('拒絕無效數字與不存在的景點', () => {
    const trip = makeTrip();
    const placeId = trip.segments[0]!.places[0]!.id;
    expect(() => buildLegActualUpdate(trip, placeId, FIELD, '-1')).toThrow('非負數字');
    expect(() => buildLegActualUpdate(trip, placeId, FIELD, 'abc')).toThrow('非負數字');
    expect(() => buildLegActualUpdate(trip, 'missing', FIELD, '5')).toThrow('找不到景點');
  });
});
