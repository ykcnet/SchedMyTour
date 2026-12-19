import {
  createLodging,
  createPlace,
  createSegment,
  createTransfer,
  createTrip,
} from '../model/factories';
import type { Trip } from '../model/types';

/** 乾淨的基準行程：2 段、3 筆城市間交通、住宿與景點齊全，檢查結果只有 R1。 */
export function makeTrip(): Trip {
  const trip = createTrip({
    name: '東京京都之旅',
    originName: '台北',
    originTimezone: 'Asia/Taipei',
    startDate: '2026-04-01',
    endDate: '2026-04-05',
    travelers: 2,
    primaryCurrency: 'TWD',
  });
  trip.totalBudget = 30000;
  trip.exchangeRates = { JPY: 0.215 };

  const seg1 = createSegment({
    destinationName: '東京',
    startDate: '2026-04-01',
    endDate: '2026-04-04',
    timezone: 'Asia/Tokyo',
  });
  seg1.lodging = createLodging({
    name: '東京站前飯店',
    coord: { lat: 35.6812, lng: 139.7671 },
    checkIn: '2026-04-01',
    checkOut: '2026-04-04',
    pricing: { mode: 'perNight', amount: 5000, currency: 'TWD' },
  });
  const p1 = createPlace({
    segmentId: seg1.id,
    name: '東京站',
    coord: { lat: 35.6812, lng: 139.7671 },
    assignedDate: '2026-04-01',
    order: 1,
    stayMinutes: 120,
  });
  p1.openingHours = { wed: { intervals: [{ open: '09:00', close: '21:00' }] } };
  const p2 = createPlace({
    segmentId: seg1.id,
    name: '銀座',
    coord: { lat: 35.6717, lng: 139.765 },
    assignedDate: '2026-04-01',
    order: 2,
    stayMinutes: 90,
  });
  p2.openingHours = { wed: { intervals: [{ open: '10:00', close: '20:00' }] } };
  seg1.places.push(p1, p2);

  const seg2 = createSegment({
    destinationName: '京都',
    startDate: '2026-04-04',
    endDate: '2026-04-05',
    timezone: 'Asia/Tokyo',
  });
  seg2.lodging = createLodging({
    name: '京都站前飯店',
    coord: { lat: 34.9858, lng: 135.7588 },
    checkIn: '2026-04-04',
    checkOut: '2026-04-05',
    pricing: { mode: 'total', amount: 6000, currency: 'TWD' },
  });
  const p3 = createPlace({
    segmentId: seg2.id,
    name: '京都塔',
    coord: { lat: 34.9875, lng: 135.7592 },
    assignedDate: '2026-04-04',
    order: 1,
    stayMinutes: 60,
  });
  seg2.places.push(p3);

  trip.segments = [seg1, seg2];
  trip.transfers = [
    createTransfer({
      nodeType: 'outbound',
      fromSegmentId: null,
      toSegmentId: seg1.id,
      originName: '台北',
      originTimezone: 'Asia/Taipei',
      destinationName: '東京',
      destinationTimezone: 'Asia/Tokyo',
      mode: 'plane',
      departure: '2026-04-01T05:00',
      arrival: '2026-04-01T08:00',
    }),
    createTransfer({
      nodeType: 'inter-segment',
      fromSegmentId: seg1.id,
      toSegmentId: seg2.id,
      originName: '東京',
      originTimezone: 'Asia/Tokyo',
      destinationName: '京都',
      destinationTimezone: 'Asia/Tokyo',
      mode: 'hsr',
      departure: '2026-04-04T09:00',
      arrival: '2026-04-04T11:00',
    }),
    createTransfer({
      nodeType: 'inbound',
      fromSegmentId: seg2.id,
      toSegmentId: null,
      originName: '京都',
      originTimezone: 'Asia/Tokyo',
      destinationName: '台北',
      destinationTimezone: 'Asia/Taipei',
      mode: 'plane',
      departure: '2026-04-05T14:00',
      arrival: '2026-04-05T17:00',
    }),
  ];
  return trip;
}
