import { describe, expect, it } from 'vitest';
import { validateExportFile } from '../model/validate';
import { buildExportFile } from '../storage/export';
import { makeTrip } from '../test/fixtures';
import {
  applyAiItineraryImport,
  parseAiItineraryMarkdown,
  planAiDays,
  type ResolvedAiDay,
} from './aiItinerary';

const SAMPLE = `# 東京五日 AI 行程

> 以下是每日安排

## 2026-04-01（三）東京
1. 淺草寺（停留 90 分，必去）
2. 東京晴空塔（停留 60 分）
  - 備註：晚上看夜景
  - 門票：2100 JPY

## 2026-04-03 (五) 東京
1. **明治神宮** (停留 60 分鐘，必去，免費)
  - 說明：早上人較少
`;

describe('AI 行程 Markdown 解析（固定模板）', () => {
  it('解析日期標題、編號景點、停留時間、必去、門票與備註', () => {
    const parsed = parseAiItineraryMarkdown(SAMPLE);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.days).toHaveLength(2);

    expect(parsed.days[0]).toMatchObject({ date: '2026-04-01', title: '東京' });
    expect(parsed.days[0]!.places).toEqual([
      { name: '淺草寺', stayMinutes: 90, mustVisit: true, ticketPrice: null, notes: '' },
      {
        name: '東京晴空塔',
        stayMinutes: 60,
        mustVisit: false,
        ticketPrice: { amount: 2100, currency: 'JPY' },
        notes: '晚上看夜景',
      },
    ]);

    expect(parsed.days[1]).toMatchObject({ date: '2026-04-03', title: '東京' });
    expect(parsed.days[1]!.places).toEqual([
      { name: '明治神宮', stayMinutes: 60, mustVisit: true, ticketPrice: null, notes: '早上人較少' },
    ]);
  });

  it('無括號景點、未知括號文字放進備註、多個備註以分號連接', () => {
    const parsed = parseAiItineraryMarkdown(
      ['## 2026-04-01', '1. 東京站', '2. 銀座（逛街，停留 45 分）', '  - 備註：傍晚去'].join('\n'),
    );
    expect(parsed.days[0]!.places[0]).toEqual({
      name: '東京站',
      stayMinutes: null,
      mustVisit: false,
      ticketPrice: null,
      notes: '',
    });
    expect(parsed.days[0]!.places[1]).toEqual({
      name: '銀座',
      stayMinutes: 45,
      mustVisit: false,
      ticketPrice: null,
      notes: '逛街；傍晚去',
    });
  });

  it('支援粗體、半形括號、### 標題與「停留：」子項目', () => {
    const parsed = parseAiItineraryMarkdown(
      ['### 2026-04-02 京都', '1. **金閣寺** (停留 50 分鐘)', '  - 停留：80 分', '  - 必去'].join('\n'),
    );
    expect(parsed.days[0]!.places[0]).toEqual({
      name: '金閣寺',
      stayMinutes: 80,
      mustVisit: true,
      ticketPrice: null,
      notes: '',
    });
  });

  it('回報無效日期、不在日期下的文字與無法解析的行', () => {
    const parsed = parseAiItineraryMarkdown(
      ['前言文字', '## 2026-02-30（一）東京', '## 2026-04-01（三）東京', '1. 淺草寺', '莫名其妙一行'].join('\n'),
    );
    expect(parsed.days).toHaveLength(1);
    expect(parsed.days[0]!.date).toBe('2026-04-01');
    expect(parsed.warnings.join('\n')).toContain('不在任何日期標題下');
    expect(parsed.warnings.join('\n')).toContain('日期無效');
    expect(parsed.warnings.join('\n')).toContain('無法解析');
  });

  it('沒有日期標題時回傳空 days', () => {
    const parsed = parseAiItineraryMarkdown('# 行程\n1. 淺草寺');
    expect(parsed.days).toEqual([]);
  });
});

describe('AI 行程對應段與匯入', () => {
  it('匯入時附上 tags（去重）；空 tags 保持空陣列', () => {
    const trip = makeTrip();
    const parsed = parseAiItineraryMarkdown(
      ['## 2026-04-01（三）東京', '1. 淺草寺（停留 90 分）', '2. 上野公園（停留 60 分）'].join('\n'),
    );
    const planned = planAiDays(trip, parsed.days);
    const resolved: ResolvedAiDay[] = planned.map((day) => ({
      ...day,
      resolvedPlaces: day.places.map((place) =>
        place.name === '淺草寺'
          ? { ...place, coord: { lat: 35.7148, lng: 139.7967 }, status: 'ready', tags: ['寺廟', '地標', '寺廟'] }
          : { ...place, coord: { lat: 35.71, lng: 139.77 }, status: 'ready', tags: [] },
      ),
    }));
    const { trip: updated, added } = applyAiItineraryImport(trip, resolved);
    expect(added).toBe(2);
    const sensoji = updated.segments[0]!.places.find((p) => p.name === '淺草寺')!;
    expect(sensoji.tags).toEqual(['寺廟', '地標']);
    const ueno = updated.segments[0]!.places.find((p) => p.name === '上野公園')!;
    expect(ueno.tags).toEqual([]);
    expect(validateExportFile(buildExportFile([updated])).ok).toBe(true);
  });

  it('planAiDays 把日期對應到排程日所屬段；不在範圍內的日期為 null', () => {
    const trip = makeTrip();
    const planned = planAiDays(trip, [
      { date: '2026-04-01', title: '東京', places: [] },
      { date: '2026-04-04', title: '京都', places: [] },
      { date: '2026-04-05', title: '回程日', places: [] },
      { date: '2026-03-31', title: '前一天', places: [] },
    ]);
    expect(planned.map((d) => [d.date, d.segmentName])).toEqual([
      ['2026-04-01', '東京'],
      ['2026-04-04', '京都'],
      ['2026-04-05', null],
      ['2026-03-31', null],
    ]);
  });

  it('匯入：指派日期與順序接在既有景點後，保留停留/必去/門票/備註；無效與無座標者略過', () => {
    const trip = makeTrip();
    const parsed = parseAiItineraryMarkdown(
      ['## 2026-04-01（三）東京', '1. 淺草寺（停留 90 分，必去）', '  - 備註：早上', '2. 查無座標（停留 30 分）', '## 2026-04-02（四）東京', '1. 上野公園（停留 60 分）', '## 2026-04-05（日）回程', '1. 機場'].join('\n'),
    );
    const planned = planAiDays(trip, parsed.days);
    const resolved: ResolvedAiDay[] = planned.map((day) => ({
      ...day,
      resolvedPlaces: day.places.map((place) => {
        if (place.name === '查無座標') return { ...place, coord: null, status: 'no-coord' };
        return { ...place, coord: { lat: 35.71, lng: 139.79 }, status: 'ready' };
      }),
    }));

    const { trip: updated, added, skipped } = applyAiItineraryImport(
      trip,
      resolved,
      new Date('2026-05-01T00:00:00Z'),
    );
    expect(added).toBe(2);
    expect(skipped).toBe(2);
    expect(updated.updatedAt).toBe('2026-05-01T00:00:00.000Z');

    // 4/1 既有東京站(1)、銀座(2)，新景點接在後面成為 order 3
    const day1 = updated.segments[0]!.places
      .filter((p) => p.assignedDate === '2026-04-01')
      .sort((a, b) => a.order! - b.order!);
    expect(day1.map((p) => [p.name, p.order])).toEqual([
      ['東京站', 1],
      ['銀座', 2],
      ['淺草寺', 3],
    ]);
    const newPlace = day1[2]!;
    expect(newPlace).toMatchObject({
      segmentId: trip.segments[0]!.id,
      coord: { lat: 35.71, lng: 139.79 },
      stayMinutes: 90,
      mustVisit: true,
      notes: '早上',
    });
    expect(newPlace.ticketPrice).toBeNull();

    // 4/2 原本沒有景點，新景點 order 1
    const day2 = updated.segments[0]!.places.filter((p) => p.assignedDate === '2026-04-02');
    expect(day2.map((p) => [p.name, p.order])).toEqual([['上野公園', 1]]);

    // 原 trip 未被改動
    expect(trip.segments[0]!.places).toHaveLength(2);
    const validation = validateExportFile(buildExportFile([updated]));
    expect(validation.ok, validation.ok ? '' : validation.errors.join('\n')).toBe(true);
  });
});
