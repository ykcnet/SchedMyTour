import { describe, expect, it } from 'vitest';
import { formatMinutes } from '../model/dates';
import { createDayTrip, createPlace } from '../model/factories';
import { makeTrip } from '../test/fixtures';
import { buildItineraryDays, googleMapsPlaceUrl, googleMapsQueryUrl } from './itinerary';

describe('步驟 8 每日行程模型', () => {
  it('依段與排程日展開，並以 dayStartTime 累加交通與停留時間', () => {
    const trip = makeTrip();
    const days = buildItineraryDays(trip);
    expect(days.map((d) => d.date)).toEqual([
      '2026-04-01',
      '2026-04-02',
      '2026-04-03',
      '2026-04-04',
      '2026-04-05',
    ]);

    const day1 = days[0]!;
    expect(day1.weekday).toBe('三');
    expect(day1.segment.destinationName).toBe('東京');
    expect(day1.places.map((p) => p.place.name)).toEqual(['東京站', '銀座']);
    expect(formatMinutes(day1.places[0]!.arrivalMinutes!)).toBe('09:00');
    expect(formatMinutes(day1.places[0]!.leaveMinutes!)).toBe('11:00');
    expect(formatMinutes(day1.places[1]!.arrivalMinutes!)).toBe('11:16');
    expect(formatMinutes(day1.places[1]!.leaveMinutes!)).toBe('12:46');
    expect(day1.legs).toHaveLength(3);
    expect(day1.estimateLegCount).toBe(3);
    expect(day1.transitMinutes).toBeCloseTo(
      day1.legs.reduce((sum, leg) => sum + leg.minutesUsed, 0),
      6,
    );
    expect(day1.lodging?.name).toBe('東京站前飯店');
    expect(day1.dayTrip).toBeNull();
  });

  it('可自訂每日起始時間；沒有景點的日子仍保留並帶住宿', () => {
    const trip = makeTrip();
    trip.dayStartTime = '10:30';
    const days = buildItineraryDays(trip);
    expect(formatMinutes(days[0]!.places[0]!.arrivalMinutes!)).toBe('10:30');
    expect(formatMinutes(days[0]!.places[0]!.leaveMinutes!)).toBe('12:30');
    expect(days[1]!.places).toEqual([]);
    expect(days[1]!.legs).toEqual([]);
    expect(days[1]!.lodging?.name).toBe('東京站前飯店');
    expect(days[3]!.lodging?.name).toBe('京都站前飯店');
  });

  it('缺少停留時間時該景點離開時間為 null，後續景點抵達時間也不推算', () => {
    const trip = makeTrip();
    const [p1] = trip.segments[0]!.places;
    p1!.stayMinutes = null;
    const day1 = buildItineraryDays(trip)[0]!;
    expect(day1.places[0]!.arrivalMinutes).toBe(540);
    expect(day1.places[0]!.leaveMinutes).toBeNull();
    expect(day1.places[1]!.arrivalMinutes).toBeNull();
    expect(day1.places[1]!.leaveMinutes).toBeNull();
  });

  it('景點最早抵達時間夾住抵達時間，並把後續景點往後推', () => {
    const trip = makeTrip();
    const tokyo = trip.segments[0]!.places[0]!;
    tokyo.earliestArrivalTime = '11:30';
    const day1 = buildItineraryDays(trip)[0]!;
    expect(formatMinutes(day1.places[0]!.arrivalMinutes!)).toBe('11:30');
    expect(formatMinutes(day1.places[0]!.leaveMinutes!)).toBe('13:30');
    expect(formatMinutes(day1.places[1]!.arrivalMinutes!)).toBe('13:46');
    expect(formatMinutes(day1.places[1]!.leaveMinutes!)).toBe('15:16');
  });

  it('當日往返日使用中心點路段，anchorLabel 顯示中心點', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.dayTrips.push(
      createDayTrip({
        segmentId: seg.id,
        date: '2026-04-02',
        mode: 'train',
        centerName: '鎌倉站',
        centerCoord: { lat: 35.3192, lng: 139.5504 },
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
    const day2 = buildItineraryDays(trip)[1]!;
    expect(day2.dayTrip?.centerName).toBe('鎌倉站');
    expect(day2.anchorLabel).toContain('鎌倉站');
    expect(day2.legs.map((l) => l.kind)).toEqual(['fromAnchor', 'toAnchor']);
    expect(day2.places.map((p) => p.place.name)).toEqual(['鎌倉大佛']);
    expect(day2.places[0]!.arrivalMinutes).not.toBeNull();
  });

  it('googleMapsPlaceUrl 以座標產生搜尋連結', () => {
    expect(googleMapsPlaceUrl({ lat: 35.6812, lng: 139.7671 })).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('35.6812,139.7671')}`,
    );
    expect(googleMapsQueryUrl('桃園國際機場')).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('桃園國際機場')}`,
    );
  });

  it('沒有段時回傳空陣列', () => {
    const trip = makeTrip();
    trip.segments = [];
    expect(buildItineraryDays(trip)).toEqual([]);
  });
});
