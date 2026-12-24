import { describe, expect, it } from 'vitest';
import { makeTrip } from '../test/fixtures';
import {
  buildItineraryWidgetPayload,
  buildItineraryWidgetUrl,
  type ItineraryWidgetPayload,
} from './widget';

function decodeUrlPayload(url: string): ItineraryWidgetPayload {
  const encoded = new URL(url.replace('schedmytour://', 'http://')).searchParams.get('d');
  expect(encoded).toBeTruthy();
  const base64 = encoded!.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes)) as ItineraryWidgetPayload;
}

describe('行程 widget 輸出資料', () => {
  it('包含交通、每晚住宿與景點，時間依行程時區', () => {
    const trip = makeTrip();
    const payload = buildItineraryWidgetPayload(trip, new Date('2026-03-01T00:00:00Z'));
    expect(payload.v).toBe(1);
    expect(payload.id).toBe(trip.id);
    expect(payload.name).toBe(trip.name);
    expect(payload.updatedAt).toBe('2026-03-01T00:00:00.000Z');
    expect(payload.events).toHaveLength(10);

    const lodging = payload.events.filter((event) => event.allDay);
    expect(lodging.map((event) => event.date)).toEqual(['2026-04-01', '2026-04-02', '2026-04-03', '2026-04-04']);
    expect(lodging.every((event) => event.title.startsWith('住宿：') && event.reminderMinutes === null)).toBe(true);
    expect(lodging[0]!.notes).toContain('入住 2026-04-01 → 退房 2026-04-04');

    const outbound = payload.events.find((event) => event.id.endsWith('-transfer-' + trip.transfers[0]!.id));
    expect(outbound).toMatchObject({
      date: '2026-04-01',
      start: '05:00',
      end: '08:00',
      allDay: false,
      timezone: 'Asia/Taipei',
      reminderMinutes: 30,
    });
    expect(outbound!.title).toBe('交通：台北 → 東京（飛機）');

    const place = payload.events.find((event) => event.title === '景點：東京站');
    expect(place).toMatchObject({
      date: '2026-04-01',
      endDate: '2026-04-01',
      start: '09:00',
      end: '11:00',
      timezone: 'Asia/Tokyo',
      reminderMinutes: 30,
    });
    expect(place!.notes).toContain('預計停留 120 分鐘');
  });

  it('略過未完成的交通草稿，並可用同一行程 ID 覆蓋更新', () => {
    const trip = makeTrip();
    trip.transfers[0]!.departure = '';
    const payload = buildItineraryWidgetPayload(trip);
    expect(payload.events.some((event) => event.id.endsWith('-transfer-' + trip.transfers[0]!.id))).toBe(false);
    expect(payload.events.filter((event) => !event.allDay)).toHaveLength(5);
  });

  it('產生可直接交給小祕書的 schedmytour:// URL 並可還原 UTF-8 內容', () => {
    const trip = makeTrip();
    const url = buildItineraryWidgetUrl(trip, new Date('2026-03-01T00:00:00Z'));
    expect(url.startsWith('schedmytour://widget?v=1&d=')).toBe(true);
    expect(url.split('d=')[1]).not.toMatch(/[+/=]/);
    const decoded = decodeUrlPayload(url);
    expect(decoded.id).toBe(trip.id);
    expect(decoded.events.find((event) => event.title === '景點：銀座')).toMatchObject({
      date: '2026-04-01',
      timezone: 'Asia/Tokyo',
    });
  });
});
