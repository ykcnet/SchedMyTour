import { describe, expect, it } from 'vitest';
import { isSegmentScheduleDate } from '../model/dates';
import { validateExportFile } from '../model/validate';
import { createPlace } from '../model/factories';
import { buildExportFile } from '../storage/export';
import { makeTrip } from '../test/fixtures';
import {
  applyAiItineraryImport,
  parseAiItineraryMarkdown,
  planAiDays,
  unmarkedAssignedPlaces,
  type ResolvedAiDay,
  type ResolvedAiPlace,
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

  it('日期標題支援 YYYY/M/D、YYYY.M.D、YYYY年M月D日 並正規化為零填充', () => {
    const parsed = parseAiItineraryMarkdown(
      [
        '## 2027/2/7（日）香港｜年初二',
        '1. 星光大道 香港',
        '## 2027.2.6（六）香港｜年初一',
        '1. 黃大仙祠 香港',
        '## 2027年2月5日（五）香港｜赤柱',
        '1. 赤柱大街 香港',
      ].join('\n'),
    );
    expect(parsed.warnings).toEqual([]);
    expect(parsed.days.map((d) => [d.date, d.title, d.places[0]?.name])).toEqual([
      ['2027-02-07', '香港｜年初二', '星光大道 香港'],
      ['2027-02-06', '香港｜年初一', '黃大仙祠 香港'],
      ['2027-02-05', '香港｜赤柱', '赤柱大街 香港'],
    ]);
  });

  it('日期標題變體日期無效時仍回報警告並略過該日', () => {
    const parsed = parseAiItineraryMarkdown(
      ['## 2027/2/30（二）香港', '1. 不存在的一天', '## 2027-02-07（日）香港', '1. 星光大道'].join('\n'),
    );
    expect(parsed.days.map((d) => d.date)).toEqual(['2027-02-07']);
    expect(parsed.warnings.join('\n')).toContain('日期無效（2027/2/30）');
    expect(parsed.warnings.join('\n')).toContain('第 2 行不在任何日期標題下');
  });

  it('括號與子項目的交通時間：generic、從住宿、回住宿', () => {
    const parsed = parseAiItineraryMarkdown(
      [
        '## 2027-02-03（三）香港',
        '1. 蓮香樓 香港（停留 75 分，必去，交通 8 分）',
        '2. 文武廟 香港（停留 45 分，車程：10 分鐘）',
        '  - 交通時間：從酒店步行約 12 分鐘',
        '3. 大館 香港（停留 90 分）',
        '  - 回程 15 分',
      ].join('\n'),
    );
    const [a, b, c] = parsed.days[0]!.places;
    expect(a).toMatchObject({ name: '蓮香樓 香港', travelMinutes: 8 });
    expect(b).toMatchObject({ name: '文武廟 香港', travelMinutes: 10 });
    expect(b!.fromAnchorMinutes).toBe(12);
    expect(c!.toAnchorMinutes).toBe(15);
    expect(parsed.warnings).toEqual([]);
  });

  it('自然語言備註交通時間：從酒店、從前一個景點；不誤抓站口步行與無時間文字', () => {
    const parsed = parseAiItineraryMarkdown(
      [
        '## 2027-02-03（三）香港｜抵達',
        '1. 蓮香樓 香港（停留 75 分，必去）',
        '  - 備註：上環德輔道中 249–253 號，從酒店步行約 8 分鐘；百年老茶樓',
        '2. 文武廟 香港（停留 45 分，必去）',
        '  - 備註：上環荷李活道，從蓮香樓步行約 8 分鐘；開放至 18:00',
        '3. 珍妮曲奇 香港（停留 20 分）',
        '  - 備註：上環站 E2 出口步行約 2 分鐘；從大館步行可接',
      ].join('\n'),
    );
    const [a, b, c] = parsed.days[0]!.places;
    expect(a!.fromAnchorMinutes).toBe(8);
    expect(a!.travelMinutes).toBeUndefined();
    expect(b!.travelMinutes).toBe(8);
    expect(c!.travelMinutes).toBeUndefined();
    expect(c!.fromAnchorMinutes).toBeUndefined();
  });

  it('交通時間邊界：0 與小數、標籤前綴、非法值不解析', () => {
    const parsed = parseAiItineraryMarkdown(
      [
        '## 2027-02-03（三）香港',
        '1. 蓮香樓 香港（停留 30 分，交通 0 分）',
        '2. 文武廟 香港（停留 30 分，交通 7.5 分）',
        '  - 交通：從酒店出發步行約 6 分鐘',
        '3. 大館 香港（停留 30 分，交通 很多分）',
        '  - 備註：交通：從文武廟步行約 9 分鐘',
        '4. 無效 香港（停留 30 分，交通 -5 分，步行 分）',
      ].join('\n'),
    );
    const [a, b, c, d] = parsed.days[0]!.places;
    expect(a!.travelMinutes).toBe(0);
    expect(b!.travelMinutes).toBe(7.5);
    expect(b!.fromAnchorMinutes).toBe(6);
    expect(c!.travelMinutes).toBe(9);
    expect(d!.travelMinutes).toBeUndefined();
    expect(parsed.warnings).toEqual([]);
  });

  it('最早抵達時間：括號 meta、子項目、備註與小數點時間正規化', () => {
    const parsed = parseAiItineraryMarkdown(
      [
        '## 2027-02-03（三）香港',
        '1. 蓮香樓 香港（最早抵達 9:05，停留 30 分）',
        '2. 文武廟 香港（停留 30 分）',
        '  - 最早抵達：11:30',
        '3. 大館 香港（停留 30 分）',
        '  - 備註：最快 11:30 以後抵達',
      ].join('\n'),
    );
    const [a, b, c] = parsed.days[0]!.places;
    expect(a!.earliestArrivalTime).toBe('09:05');
    expect(b!.earliestArrivalTime).toBe('11:30');
    expect(c!.earliestArrivalTime).toBe('11:30');
    expect(parsed.warnings).toEqual([]);
  });

  it('最早抵達時間：從 v4 實際備註句子解析出 11:30，且備註內容保留', () => {
    const parsed = parseAiItineraryMarkdown(
      [
        '## 2027-02-03（三）香港｜抵達',
        '1. 蓮香樓 香港（停留 75 分，必去）',
        '  - 備註：10:10 抵港，出海關及至富薈尚乘上環酒店寄放行李後，最快 11:30 以後抵達（修正原 09:08 預估）；上環德輔道中 249–253 號，從酒店步行約 8 分鐘；百年老茶樓',
      ].join('\n'),
    );
    const place = parsed.days[0]!.places[0]!;
    expect(place.earliestArrivalTime).toBe('11:30');
    expect(place.notes).toContain('10:10 抵港');
    expect(place.notes).toContain('最快 11:30 以後抵達');
    expect(place.fromAnchorMinutes).toBe(8);
    expect(parsed.warnings).toEqual([]);
  });

  it('最早抵達時間不誤抓：建議前抵達、開放至、抵港、後上行、預估、前抵達機場', () => {
    const parsed = parseAiItineraryMarkdown(
      [
        '## 2027-02-03（三）香港',
        '1. 蓮香樓 香港（停留 30 分）',
        '  - 備註：建議 09:00 前抵達；開放至 18:00；10:10 抵港；10:00 後上行方向運行；09:08 預估；預估抵達：09:08；18:00 前抵達機場',
      ].join('\n'),
    );
    expect(parsed.days[0]!.places[0]!.earliestArrivalTime).toBeUndefined();
    expect(parsed.warnings).toEqual([]);
  });

  it('最早抵達時間：非法時間繼續找後方合法時間；meta 優先於備註', () => {
    const parsed = parseAiItineraryMarkdown(
      [
        '## 2027-02-03（三）香港',
        '1. 蓮香樓 香港（停留 30 分，最早抵達 10:30）',
        '  - 備註：最快 11:30 以後抵達',
        '2. 文武廟 香港（停留 30 分）',
        '  - 備註：25:00 以後抵達 最早抵達 11:45',
      ].join('\n'),
    );
    const [a, b] = parsed.days[0]!.places;
    expect(a!.earliestArrivalTime).toBe('10:30');
    expect(b!.earliestArrivalTime).toBe('11:45');
  });

  it('前言引用有班機抵達時間：套用首日首景點最早抵達；景點自身指定者優先', () => {
    const header = '> 2/3 航班 10:10 抵達香港機場。預留入境、領取行李及前往酒店寄放行李時間；第一天行程由抵港後開始，不安排上午景點。';
    const parsed = parseAiItineraryMarkdown(
      [
        '# 香港行程',
        '',
        header,
        '',
        '## 2027-02-03（三）香港：抵港',
        '1. 蓮香樓 中環 香港（停留 75 分）',
        '2. 文武廟 上環 香港（停留 45 分）',
        '## 2027-02-04（四）深圳',
        '1. 華強電子世界 華強北 深圳（停留 90 分）',
      ].join('\n'),
    );
    expect(parsed.days[0]!.places[0]!.earliestArrivalTime).toBe('10:10');
    expect(parsed.days[0]!.places[1]!.earliestArrivalTime).toBeUndefined();
    expect(parsed.days[1]!.places[0]!.earliestArrivalTime).toBeUndefined();

    const explicit = parseAiItineraryMarkdown(
      [header, '', '## 2027-02-03（三）香港', '1. 蓮香樓 中環 香港（停留 75 分，最早抵達 11:30）'].join('\n'),
    );
    expect(explicit.days[0]!.places[0]!.earliestArrivalTime).toBe('11:30');

    // 前言日期與首日不符（如回程航班）或非首日日期時，不套用
    const mismatch = parseAiItineraryMarkdown(
      [
        '> 2/6 航班 08:00 抵達大阪機場。2/3 航班 10:10 抵達香港機場。',
        '## 2027-02-03（三）香港',
        '1. 蓮香樓 中環 香港（停留 75 分）',
      ].join('\n'),
    );
    expect(mismatch.days[0]!.places[0]!.earliestArrivalTime).toBe('10:10');

    const noMatchDate = parseAiItineraryMarkdown(
      [
        '> 2/7 回程航班 08:00 抵達桃園機場。',
        '## 2027-02-03（三）香港',
        '1. 蓮香樓 中環 香港（停留 75 分）',
      ].join('\n'),
    );
    expect(noMatchDate.days[0]!.places[0]!.earliestArrivalTime).toBeUndefined();
  });
  it('交通路線子項目：保留路線文字在備註並解析時間（含港鐵、回住宿路線）', () => {
    const parsed = parseAiItineraryMarkdown(
      [
        '## 2027-02-03（三）東京',
        '1. 淺草寺 東京（停留 90 分）',
        '  - 交通：從住宿步行約 15 分鐘；路線：經雷門通り',
        '2. 東京晴空塔 東京（停留 60 分）',
        '  - 交通：從淺草寺搭地鐵約 8 分鐘；路線：淺草站 → 押上站',
        '3. 上野公園 東京（停留 60 分）',
        '  - 交通：從東京晴空塔搭港鐵約 12 分鐘；路線：押上站 → 上野站',
        '  - 交通：回住宿搭腳踏車約 20 分鐘；路線：上野站 → 飯店',
      ].join('\n'),
    );
    const [a, b, c] = parsed.days[0]!.places;
    expect(a).toMatchObject({ name: '淺草寺 東京', fromAnchorMinutes: 15 });
    expect(a!.notes).toContain('路線：經雷門通り');
    expect(b).toMatchObject({ name: '東京晴空塔 東京', travelMinutes: 8 });
    expect(b!.notes).toContain('路線：淺草站 → 押上站');
    expect(c).toMatchObject({ name: '上野公園 東京', travelMinutes: 12, toAnchorMinutes: 20 });
    expect(c!.notes).toContain('路線：押上站 → 上野站');
    expect(c!.notes).toContain('路線：上野站 → 飯店');
    expect(parsed.warnings).toEqual([]);
  });

  it('交通時間關鍵字：火車、高鐵、計程車、船', () => {
    const parsed = parseAiItineraryMarkdown(
      [
        '## 2027-02-03（三）東京',
        '1. A 東京（停留 30 分，火車 30 分）',
        '2. B 東京（停留 30 分，高鐵 20 分）',
        '3. C 東京（停留 30 分，計程車 10 分）',
        '4. D 東京（停留 30 分，船 15 分）',
      ].join('\n'),
    );
    expect(parsed.days[0]!.places.map((p) => p.travelMinutes)).toEqual([30, 20, 10, 15]);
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
      ['2026-04-05', '京都'],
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
      { now: new Date('2026-05-01T00:00:00Z') },
    );
    expect(added).toBe(3);
    expect(skipped).toBe(1);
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

    // 4/5 是尾段 endDate（回程日），現在也納入可排程日
    const dayLast = updated.segments[1]!.places.filter((p) => p.assignedDate === '2026-04-05');
    expect(dayLast.map((p) => [p.name, p.order])).toEqual([['機場', 1]]);

    // 原 trip 未被改動
    expect(trip.segments[0]!.places).toHaveLength(2);
    const validation = validateExportFile(buildExportFile([updated]));
    expect(validation.ok, validation.ok ? '' : validation.errors.join('\n')).toBe(true);
  });
});

function resolvedDays(
  trip: ReturnType<typeof makeTrip>,
  entries: Array<{ date: string; places: Array<Partial<ResolvedAiPlace> & { name: string }> }>,
): ResolvedAiDay[] {
  return entries.map(({ date, places }) => {
    const seg = trip.segments.find((s) => isSegmentScheduleDate(trip, s, date));
    const normalized = places.map((p) => ({
      name: p.name,
      stayMinutes: p.stayMinutes ?? null,
      mustVisit: p.mustVisit ?? false,
      ticketPrice: p.ticketPrice ?? null,
      notes: p.notes ?? '',
    }));
    return {
      date,
      title: '',
      segmentId: seg?.id ?? null,
      segmentName: seg?.destinationName ?? null,
      places: normalized,
      resolvedPlaces: places.map((p, i) => ({
        ...p,
        ...normalized[i]!,
        coord: p.coord ?? { lat: 35.7148, lng: 139.7967 },
        status: p.status ?? 'ready',
        tags: p.tags ?? [],
      })),
    };
  });
}

describe('AI 行程重新匯入差異與取代舊版', () => {
  it('首次匯入標記 source="ai-import"；重匯相同新檔為不變且不重複、不改 updatedAt', () => {
    const trip = makeTrip();
    const days = resolvedDays(trip, [
      { date: '2026-04-03', places: [{ name: '淺草寺', stayMinutes: 90, mustVisit: true, notes: '早' }] },
    ]);
    const first = applyAiItineraryImport(trip, days, { now: new Date('2026-05-01T00:00:00Z') });
    expect(first.added).toBe(1);
    expect(first.updated).toBe(0);
    expect(first.deleted).toBe(0);
    const sensoji = first.trip.segments[0]!.places.find((p) => p.name === '淺草寺')!;
    expect(sensoji.source).toBe('ai-import');
    expect(first.trip.updatedAt).toBe('2026-05-01T00:00:00.000Z');
    expect(validateExportFile(buildExportFile([first.trip])).ok).toBe(true);

    const second = applyAiItineraryImport(first.trip, days, { now: new Date('2026-06-01T00:00:00Z') });
    expect(second.added).toBe(0);
    expect(second.updated).toBe(0);
    expect(second.deleted).toBe(0);
    expect(second.unchanged).toBe(1);
    expect(second.changes.map((c) => c.kind)).toEqual(['unchanged']);
    expect(second.trip.updatedAt).toBe('2026-05-01T00:00:00.000Z');
    expect(second.trip.segments[0]!.places.filter((p) => p.name === '淺草寺')).toHaveLength(1);
  });

  it('重匯新版：更新欄位摘要、刪除舊版不再存在景點、新增新景點，保留手動景點與順序', () => {
    const trip = makeTrip();
    const first = applyAiItineraryImport(
      trip,
      resolvedDays(trip, [
        {
          date: '2026-04-01',
          places: [
            { name: '淺草寺', stayMinutes: 90 },
            { name: '東京晴空塔', stayMinutes: 60 },
          ],
        },
      ]),
      { now: new Date('2026-05-01T00:00:00Z') },
    );
    const oldSensoji = first.trip.segments[0]!.places.find((p) => p.name === '淺草寺')!;
    expect(oldSensoji.source).toBe('ai-import');

    const second = applyAiItineraryImport(
      first.trip,
      resolvedDays(first.trip, [
        {
          date: '2026-04-01',
          places: [
            { name: '淺草寺', stayMinutes: 120, mustVisit: true, notes: '新備註', tags: ['寺廟'] },
            { name: '上野公園', stayMinutes: 60 },
          ],
        },
      ]),
      { now: new Date('2026-06-01T00:00:00Z') },
    );
    expect(second.added).toBe(1);
    expect(second.updated).toBe(1);
    expect(second.deleted).toBe(1);
    expect(second.unchanged).toBe(0);
    const upd = second.changes.find((c) => c.kind === 'updated')!;
    expect(upd.name).toBe('淺草寺');
    expect(upd.summary).toEqual(expect.arrayContaining(['停留 90→120 分', '必去 否→是', '備註變更']));
    expect(upd.placeId).toBe(oldSensoji.id);

    const day1 = second.trip.segments[0]!.places
      .filter((p) => p.assignedDate === '2026-04-01')
      .sort((a, b) => a.order! - b.order!);
    expect(day1.map((p) => [p.name, p.order])).toEqual([
      ['東京站', 1],
      ['銀座', 2],
      ['淺草寺', 3],
      ['上野公園', 4],
    ]);
    const updatedSensoji = day1.find((p) => p.name === '淺草寺')!;
    expect(updatedSensoji.id).toBe(oldSensoji.id);
    expect(updatedSensoji.source).toBe('ai-import');
    expect(updatedSensoji.stayMinutes).toBe(120);
    expect(updatedSensoji.mustVisit).toBe(true);
    expect(updatedSensoji.notes).toBe('新備註');
    expect(updatedSensoji.tags).toEqual(['寺廟']);
    expect(day1.some((p) => p.name === '東京晴空塔')).toBe(false);
    expect(second.trip.segments[0]!.places.some((p) => p.name === '東京站' || p.name === '銀座')).toBe(true);
    expect(second.trip.updatedAt).toBe('2026-06-01T00:00:00.000Z');

    // 原 trip 未被改動
    expect(first.trip.segments[0]!.places.some((p) => p.name === '東京晴空塔')).toBe(true);
  });

  it('舊版整日移除或景點跨日移動：刪除舊日期景點並在新日期新增', () => {
    const trip = makeTrip();
    const first = applyAiItineraryImport(
      trip,
      resolvedDays(trip, [
        { date: '2026-04-01', places: [{ name: '淺草寺' }] },
        { date: '2026-04-02', places: [{ name: '上野公園' }] },
      ]),
    );
    const second = applyAiItineraryImport(
      first.trip,
      resolvedDays(first.trip, [{ date: '2026-04-03', places: [{ name: '淺草寺' }] }]),
    );
    expect(second.added).toBe(1);
    expect(second.updated).toBe(0);
    expect(second.deleted).toBe(2);
    const deleted = second.changes.filter((c) => c.kind === 'deleted').map((c) => [c.date, c.name]);
    expect(deleted).toEqual([
      ['2026-04-01', '淺草寺'],
      ['2026-04-02', '上野公園'],
    ]);
    const aiPlaces = second.trip.segments.flatMap((s) => s.places).filter((p) => p.source === 'ai-import');
    expect(aiPlaces.map((p) => [p.assignedDate, p.name, p.order])).toEqual([['2026-04-03', '淺草寺', 1]]);
  });

  it('同日同名的手動景點存在時略過新檔景點，不重複也不刪手動景點', () => {
    const trip = makeTrip();
    const result = applyAiItineraryImport(
      trip,
      resolvedDays(trip, [{ date: '2026-04-01', places: [{ name: '東京站', stayMinutes: 30 }] }]),
      { now: new Date('2026-06-01T00:00:00Z') },
    );
    expect(result.added).toBe(0);
    expect(result.updated).toBe(0);
    expect(result.deleted).toBe(0);
    expect(result.skipped).toBe(1);
    expect(result.changes).toEqual([
      {
        kind: 'skipped',
        date: '2026-04-01',
        name: '東京站',
        summary: [],
        reason: '同日已有同名手動景點，略過以免重複',
      },
    ]);
    expect(result.trip.updatedAt).toBe(trip.updatedAt);
    const day1 = result.trip.segments[0]!.places.filter((p) => p.assignedDate === '2026-04-01');
    expect(day1.find((p) => p.name === '東京站')!.stayMinutes).toBe(120);
    expect(day1).toHaveLength(2);
  });

  it('replaceUnmarked：未勾選保留既有未標記景點；勾選後視為舊版取代、保留候選池未分配景點', () => {
    const trip = makeTrip();
    const seg1 = trip.segments[0]!;
    const pool = createPlace({
      segmentId: seg1.id,
      name: '候選池景點',
      coord: { lat: 35.7, lng: 139.7 },
      assignedDate: null,
      order: null,
    });
    seg1.places.push(pool);
    expect(unmarkedAssignedPlaces(trip).map((p) => p.name)).toEqual(['東京站', '銀座', '京都塔']);

    const days = resolvedDays(trip, [
      { date: '2026-04-01', places: [{ name: '淺草寺' }] },
      { date: '2026-04-02', places: [{ name: '上野公園' }] },
    ]);

    const keep = applyAiItineraryImport(trip, days);
    expect(keep.added).toBe(2);
    expect(keep.deleted).toBe(0);
    expect(keep.trip.segments[0]!.places.filter((p) => p.source === undefined).map((p) => p.name)).toEqual([
      '東京站',
      '銀座',
      '候選池景點',
    ]);
    expect(keep.trip.segments[1]!.places.some((p) => p.name === '京都塔')).toBe(true);

    const replace = applyAiItineraryImport(trip, days, { replaceUnmarked: true });
    expect(replace.added).toBe(2);
    expect(replace.deleted).toBe(3);
    expect(replace.changes.filter((c) => c.kind === 'deleted').map((c) => [c.date, c.name])).toEqual([
      ['2026-04-01', '東京站'],
      ['2026-04-01', '銀座'],
      ['2026-04-04', '京都塔'],
    ]);
    const seg1Names = replace.trip.segments[0]!.places.map((p) => p.name);
    expect(seg1Names).toContain('候選池景點');
    expect(seg1Names).not.toContain('東京站');
    expect(seg1Names).not.toContain('銀座');
    expect(replace.trip.segments[1]!.places).toHaveLength(0);
    const day1 = replace.trip.segments[0]!.places.find((p) => p.name === '淺草寺')!;
    expect(day1).toMatchObject({ assignedDate: '2026-04-01', order: 1, source: 'ai-import' });
    expect(replace.trip.segments[0]!.places.find((p) => p.name === '候選池景點')!.source).toBeUndefined();
  });

  it('replaceUnmarked 配對到完全相同內容的未標記景點：補上 source 標記、不重複建立', () => {
    const trip = makeTrip();
    const oldId = trip.segments[0]!.places.find((p) => p.name === '東京站')!.id;
    const result = applyAiItineraryImport(
      trip,
      resolvedDays(trip, [
        {
          date: '2026-04-01',
          places: [
            {
              name: '東京站',
              stayMinutes: 120,
              coord: { lat: 35.6812, lng: 139.7671 },
            },
          ],
        },
      ]),
      { replaceUnmarked: true, now: new Date('2026-06-01T00:00:00Z') },
    );
    expect(result.added).toBe(0);
    expect(result.updated).toBe(1);
    expect(result.deleted).toBe(2);
    expect(result.unchanged).toBe(0);
    expect(result.changes.find((c) => c.kind === 'updated')).toMatchObject({
      name: '東京站',
      summary: ['補上 AI 來源標記'],
    });
    expect(result.changes.filter((c) => c.kind === 'deleted').map((c) => c.name)).toEqual(['銀座', '京都塔']);
    const stations = result.trip.segments[0]!.places.filter((p) => p.name === '東京站');
    expect(stations).toHaveLength(1);
    expect(stations[0]!.id).toBe(oldId);
    expect(stations[0]!.source).toBe('ai-import');
    expect(result.trip.updatedAt).toBe('2026-06-01T00:00:00.000Z');
  });

  it('舊版重複景點清理：同日期同名的兩筆舊 AI 景點只留一筆，其餘刪除', () => {
    const trip = makeTrip();
    const first = applyAiItineraryImport(
      trip,
      resolvedDays(trip, [{ date: '2026-04-03', places: [{ name: '淺草寺', stayMinutes: 90 }] }]),
    );
    const withDuplicate = structuredClone(first.trip);
    const original = withDuplicate.segments[0]!.places.find((p) => p.name === '淺草寺')!;
    withDuplicate.segments[0]!.places.push({
      ...structuredClone(original),
      id: crypto.randomUUID(),
      order: (original.order ?? 1) + 1,
    });
    expect(withDuplicate.segments[0]!.places.filter((p) => p.name === '淺草寺')).toHaveLength(2);

    const second = applyAiItineraryImport(
      withDuplicate,
      resolvedDays(withDuplicate, [{ date: '2026-04-03', places: [{ name: '淺草寺', stayMinutes: 90 }] }]),
    );
    expect(second.added).toBe(0);
    expect(second.updated).toBe(0);
    expect(second.unchanged).toBe(1);
    expect(second.deleted).toBe(1);
    const remaining = second.trip.segments[0]!.places.filter((p) => p.name === '淺草寺');
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.id).toBe(original.id);
    expect(remaining[0]!.order).toBe(1);
  });

  it('新檔同一天同名重複景點只建立一筆，另一筆略過', () => {
    const trip = makeTrip();
    const result = applyAiItineraryImport(
      trip,
      resolvedDays(trip, [
        { date: '2026-04-03', places: [{ name: '淺草寺' }, { name: '淺草寺' }] },
      ]),
    );
    expect(result.added).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.changes.map((c) => c.kind)).toEqual(['added', 'skipped']);
    expect(result.trip.segments[0]!.places.filter((p) => p.name === '淺草寺')).toHaveLength(1);
  });

  it('手動景點順序重建依原 order 而非陣列順序；無 ready 新景點時不刪除舊版', () => {
    const trip = makeTrip();
    const seg1 = trip.segments[0]!;
    const [tokyo, ginza] = seg1.places;
    seg1.places = [ginza!, tokyo!]; // 陣列順序反轉，但 order 仍為東京站 1、銀座 2
    const added = applyAiItineraryImport(
      trip,
      resolvedDays(trip, [{ date: '2026-04-01', places: [{ name: '淺草寺' }] }]),
    );
    const day1 = added.trip.segments[0]!.places
      .filter((p) => p.assignedDate === '2026-04-01')
      .sort((a, b) => a.order! - b.order!);
    expect(day1.map((p) => [p.name, p.order])).toEqual([
      ['東京站', 1],
      ['銀座', 2],
      ['淺草寺', 3],
    ]);

    const noReady = applyAiItineraryImport(
      added.trip,
      resolvedDays(added.trip, [
        { date: '2026-04-01', places: [{ name: '淺草寺', status: 'no-coord', coord: null }] },
      ]),
      { now: new Date('2026-07-01T00:00:00Z') },
    );
    expect(noReady.added).toBe(0);
    expect(noReady.updated).toBe(0);
    expect(noReady.deleted).toBe(0);
    expect(noReady.skipped).toBe(1);
    expect(noReady.changes).toEqual([]);
    expect(noReady.trip.segments[0]!.places.some((p) => p.name === '淺草寺')).toBe(true);
    expect(noReady.trip.updatedAt).toBe(added.trip.updatedAt);
  });

  it('舊版 source="ai-import" 被移回候選池仍會在新版重匯時移除；未標記手動候選池景點保留', () => {
    const trip = makeTrip();
    const first = applyAiItineraryImport(
      trip,
      resolvedDays(trip, [
        { date: '2026-04-03', places: [{ name: '淺草寺' }, { name: '上野公園' }] },
      ]),
    );
    const moved = structuredClone(first.trip);
    const seg = moved.segments[0]!;
    const ueno = seg.places.find((p) => p.name === '上野公園')!;
    ueno.assignedDate = null;
    ueno.order = null;
    const manualPool = createPlace({
      segmentId: seg.id,
      name: '手動候選',
      coord: { lat: 35.7, lng: 139.7 },
      assignedDate: null,
      order: null,
    });
    seg.places.push(manualPool);

    const second = applyAiItineraryImport(
      moved,
      resolvedDays(moved, [{ date: '2026-04-03', places: [{ name: '淺草寺' }] }]),
    );
    expect(second.added).toBe(0);
    expect(second.updated).toBe(0);
    expect(second.deleted).toBe(1);
    expect(second.unchanged).toBe(1);
    expect(second.changes.find((c) => c.kind === 'deleted')).toMatchObject({
      date: '',
      name: '上野公園',
    });
    expect(second.trip.segments[0]!.places.some((p) => p.name === '上野公園')).toBe(false);
    expect(
      second.trip.segments[0]!.places.some((p) => p.name === '手動候選' && p.source === undefined),
    ).toBe(true);
    expect(second.trip.segments[0]!.places.filter((p) => p.name === '淺草寺')).toHaveLength(1);
  });

  it('source 只接受 "ai-import" 或缺省，非法值會被 schema 驗證擋下', () => {
    const trip = makeTrip();
    const updated = applyAiItineraryImport(
      trip,
      resolvedDays(trip, [{ date: '2026-04-03', places: [{ name: '淺草寺' }] }]),
    ).trip;
    expect(validateExportFile(buildExportFile([updated])).ok).toBe(true);
    const invalid = structuredClone(updated);
    const place = invalid.segments[0]!.places.find((p) => p.source === 'ai-import')!;
    (place as { source?: string }).source = 'manual';
    const validation = validateExportFile(buildExportFile([invalid]));
    expect(validation.ok).toBe(false);
    if (!validation.ok) expect(validation.errors.join('\n')).toContain('source');
  });

  it('交通時間：首次匯入寫入實填欄位、相同重匯不變、只改交通時間列更新', () => {
    const trip = makeTrip();
    const days1 = resolvedDays(trip, [
      {
        date: '2026-04-03',
        places: [
          { name: '淺草寺', stayMinutes: 60, fromAnchorMinutes: 12, toAnchorMinutes: 20 },
          { name: '上野公園', stayMinutes: 45, travelMinutes: 8 },
        ],
      },
    ]);
    const first = applyAiItineraryImport(trip, days1, { now: new Date('2026-05-01T00:00:00Z') });
    expect(first.added).toBe(2);
    const find = (t: typeof first.trip, name: string) =>
      t.segments[0]!.places.find((p) => p.name === name)!;
    expect(find(first.trip, '淺草寺')).toMatchObject({
      actualTravelFromAnchorMinutes: 12,
      actualTravelToAnchorMinutes: 20,
      actualTravelToNextMinutes: 8,
    });
    expect(find(first.trip, '上野公園').actualTravelToNextMinutes).toBeUndefined();
    expect(validateExportFile(buildExportFile([first.trip])).ok).toBe(true);

    const second = applyAiItineraryImport(first.trip, days1, { now: new Date('2026-06-01T00:00:00Z') });
    expect(second.updated).toBe(0);
    expect(second.unchanged).toBe(2);
    expect(second.trip.updatedAt).toBe(first.trip.updatedAt);

    const days2 = resolvedDays(first.trip, [
      {
        date: '2026-04-03',
        places: [
          { name: '淺草寺', stayMinutes: 60, fromAnchorMinutes: 12, toAnchorMinutes: 20 },
          { name: '上野公園', stayMinutes: 45, travelMinutes: 15 },
        ],
      },
    ]);
    const third = applyAiItineraryImport(first.trip, days2, { now: new Date('2026-07-01T00:00:00Z') });
    expect(third.updated).toBe(1);
    expect(third.unchanged).toBe(1);
    const changed = third.changes.find((c) => c.kind === 'updated')!;
    expect(changed.name).toBe('淺草寺');
    expect(changed.summary).toEqual(['交通 8→15 分']);
    expect(find(third.trip, '淺草寺').actualTravelToNextMinutes).toBe(15);
    expect(third.trip.updatedAt).toBe('2026-07-01T00:00:00.000Z');
  });

  it('新檔未寫交通時間時保留既有實填值，不列更新；重排後失效的舊值會清除', () => {
    const trip = makeTrip();
    const first = applyAiItineraryImport(trip, resolvedDays(trip, [
      {
        date: '2026-04-03',
        places: [
          { name: '淺草寺', stayMinutes: 60, travelMinutes: 10, toAnchorMinutes: 20 },
          { name: '上野公園', stayMinutes: 45, travelMinutes: 8 },
        ],
      },
    ]));
    const find = (t: typeof first.trip, name: string) =>
      t.segments[0]!.places.find((p) => p.name === name)!;
    expect(find(first.trip, '淺草寺')).toMatchObject({
      actualTravelFromAnchorMinutes: 10,
      actualTravelToNextMinutes: 8,
      actualTravelToAnchorMinutes: 20,
    });

    const kept = applyAiItineraryImport(first.trip, resolvedDays(first.trip, [
      {
        date: '2026-04-03',
        places: [
          { name: '淺草寺', stayMinutes: 60 },
          { name: '上野公園', stayMinutes: 45 },
        ],
      },
    ]));
    expect(kept.unchanged).toBe(2);
    expect(find(kept.trip, '淺草寺')).toMatchObject({
      actualTravelFromAnchorMinutes: 10,
      actualTravelToNextMinutes: 8,
      actualTravelToAnchorMinutes: 20,
    });

    const reordered = applyAiItineraryImport(first.trip, resolvedDays(first.trip, [
      {
        date: '2026-04-03',
        places: [
          { name: '上野公園', stayMinutes: 45, travelMinutes: 5 },
          { name: '淺草寺', stayMinutes: 60 },
        ],
      },
    ]));
    expect(reordered.updated).toBe(2);
    expect(find(reordered.trip, '上野公園').actualTravelFromAnchorMinutes).toBe(5);
    expect(find(reordered.trip, '淺草寺').actualTravelFromAnchorMinutes).toBeNull();
    expect(find(reordered.trip, '淺草寺').actualTravelToNextMinutes).toBeNull();
    expect(find(reordered.trip, '淺草寺').actualTravelToAnchorMinutes).toBeNull();
    const clr = reordered.changes.find((c) => c.name === '淺草寺' && c.kind === 'updated')!;
    expect(clr.summary).toEqual(
      expect.arrayContaining(['住宿→景點 清除', '交通 清除', '景點→住宿 清除']),
    );
    expect(validateExportFile(buildExportFile([reordered.trip])).ok).toBe(true);
  });

  it('replaceUnmarked 配對到的舊景點重排時也清除失效的交通值', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.places[0]!.actualTravelFromAnchorMinutes = 9;
    seg.places[0]!.actualTravelToNextMinutes = 4;
    const result = applyAiItineraryImport(
      trip,
      resolvedDays(trip, [
        {
          date: '2026-04-01',
          places: [
            { name: '銀座', stayMinutes: 90 },
            { name: '東京站', stayMinutes: 120 },
          ],
        },
      ]),
      { replaceUnmarked: true },
    );
    const tokyo = result.trip.segments[0]!.places.find((p) => p.name === '東京站')!;
    expect(tokyo.source).toBe('ai-import');
    expect(tokyo.actualTravelFromAnchorMinutes).toBeNull();
    expect(tokyo.actualTravelToNextMinutes).toBeNull();
  });

  it('clearExisting：先清除本行程全部既有景點（含手動與候選池）再匯入；無 ready 景點時不清除', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.places.push(
      createPlace({
        segmentId: seg.id,
        name: '手動候選',
        coord: { lat: 35.7, lng: 139.7 },
        assignedDate: null,
        order: null,
      }),
    );
    const oldCount = trip.segments.reduce((sum, s) => sum + s.places.length, 0);
    const result = applyAiItineraryImport(
      trip,
      resolvedDays(trip, [
        { date: '2026-04-03', places: [{ name: '淺草寺', stayMinutes: 60 }] },
      ]),
      { clearExisting: true, now: new Date('2026-05-01T00:00:00Z') },
    );
    expect(result.added).toBe(1);
    expect(result.updated).toBe(0);
    expect(result.unchanged).toBe(0);
    expect(result.deleted).toBe(oldCount);
    const remaining = result.trip.segments.flatMap((s) => s.places);
    expect(remaining.map((p) => p.name)).toEqual(['淺草寺']);
    expect(remaining[0]).toMatchObject({
      assignedDate: '2026-04-03',
      order: 1,
      source: 'ai-import',
    });
    const deletedChanges = result.changes.filter((c) => c.kind === 'deleted');
    expect(deletedChanges).toHaveLength(oldCount);
    expect(deletedChanges.some((c) => c.name === '東京站' && c.date === '2026-04-01')).toBe(true);
    expect(deletedChanges.some((c) => c.name === '手動候選' && c.date === '')).toBe(true);
    expect(result.trip.segments[1]!.places).toEqual([]);
    expect(validateExportFile(buildExportFile([result.trip])).ok).toBe(true);

    const noneReady = applyAiItineraryImport(
      trip,
      resolvedDays(trip, [
        { date: '2026-04-03', places: [{ name: '查無座標', status: 'no-coord' }] },
      ]),
      { clearExisting: true },
    );
    expect(noneReady.deleted).toBe(0);
    expect(noneReady.trip.segments.flatMap((s) => s.places)).toHaveLength(oldCount);
  });

  it('最早抵達時間：首次匯入寫入、重匯相同不變、只改最早抵達列更新、新檔未提供時保留', () => {
    const trip = makeTrip();
    const days1 = resolvedDays(trip, [
      { date: '2026-04-03', places: [{ name: '淺草寺', stayMinutes: 60, earliestArrivalTime: '11:30' }] },
    ]);
    const first = applyAiItineraryImport(trip, days1, { now: new Date('2026-05-01T00:00:00Z') });
    expect(first.added).toBe(1);
    const find = (t: typeof first.trip, name: string) =>
      t.segments[0]!.places.find((p) => p.name === name)!;
    expect(find(first.trip, '淺草寺').earliestArrivalTime).toBe('11:30');
    expect(validateExportFile(buildExportFile([first.trip])).ok).toBe(true);

    const second = applyAiItineraryImport(first.trip, days1, { now: new Date('2026-06-01T00:00:00Z') });
    expect(second.updated).toBe(0);
    expect(second.unchanged).toBe(1);
    expect(second.trip.updatedAt).toBe(first.trip.updatedAt);

    const days2 = resolvedDays(first.trip, [
      { date: '2026-04-03', places: [{ name: '淺草寺', stayMinutes: 60, earliestArrivalTime: '12:00' }] },
    ]);
    const third = applyAiItineraryImport(first.trip, days2, { now: new Date('2026-07-01T00:00:00Z') });
    expect(third.updated).toBe(1);
    const changed = third.changes.find((c) => c.kind === 'updated')!;
    expect(changed.name).toBe('淺草寺');
    expect(changed.summary).toEqual(['最早抵達 11:30→12:00']);
    expect(find(third.trip, '淺草寺').earliestArrivalTime).toBe('12:00');
    expect(third.trip.updatedAt).toBe('2026-07-01T00:00:00.000Z');

    const days3 = resolvedDays(third.trip, [
      { date: '2026-04-03', places: [{ name: '淺草寺', stayMinutes: 60 }] },
    ]);
    const fourth = applyAiItineraryImport(third.trip, days3, { now: new Date('2026-08-01T00:00:00Z') });
    expect(fourth.updated).toBe(0);
    expect(fourth.unchanged).toBe(1);
    expect(find(fourth.trip, '淺草寺').earliestArrivalTime).toBe('12:00');
    expect(fourth.trip.updatedAt).toBe(third.trip.updatedAt);
  });
});
