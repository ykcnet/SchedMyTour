import { describe, expect, it } from 'vitest';
import { createLodging, createPlace } from '../model/factories';
import type { Coord, Place, Trip } from '../model/types';
import { makeTrip } from '../test/fixtures';
import type { ResolvedAiDay } from '../ui/aiItinerary';
import {
  buildAiPreviewInfo,
  checkRouteReasonableness,
  C8_ANCHOR_DISTANCE_KM,
  C8_CLUSTER_DISTANCE_KM,
  dayTransitMinutes,
  detectCoordAnomalies,
  medianCoord,
  suggestOrder,
} from './route';

/** 清空基準行程第 1 段既有景點，換成給定座標鏈與可選錨點 */
function chainTrip(coords: Coord[], anchor: Coord | null, date = '2026-04-01'): Trip {
  const trip = makeTrip();
  const seg = trip.segments[0]!;
  seg.places = [];
  seg.lodging = anchor
    ? createLodging({ name: '測試住宿', coord: anchor, checkIn: seg.startDate, checkOut: seg.endDate })
    : null;
  coords.forEach((coord, i) => {
    seg.places.push(
      createPlace({ segmentId: seg.id, name: `景點${i + 1}`, coord, assignedDate: date, order: i + 1, stayMinutes: 30 }),
    );
  });
  return trip;
}

describe('C8 座標異常偵測', () => {
  it('有錨點：距住宿遠於門檻 → 警告；近景點不誤報', () => {
    const trip = chainTrip(
      [
        { lat: 22.2819, lng: 114.158 }, // 中環（近）
        { lat: 40.29, lng: 140.56 }, // 大館查錯到秋田
        { lat: 34.1, lng: -118.34 }, // 星光大道查錯到洛杉磯
      ],
      { lat: 22.2864, lng: 114.1491 }, // 上環住宿
    );
    const results = detectCoordAnomalies(trip);
    const flagged = results.filter((r) => r.message.includes('座標查錯'));
    expect(flagged).toHaveLength(2);
    expect(flagged[0]!.placeId).toBe(trip.segments[0]!.places[1]!.id);
    expect(flagged[0]!.message).toContain('景點2');
    expect(flagged[0]!.message).toContain('住宿「測試住宿」');
    // 近景點中環不報
    expect(flagged.some((r) => r.placeId === trip.segments[0]!.places[0]!.id)).toBe(false);
  });

  it('正常景點（含大嶼山昂坪 < 30 km）不誤報', () => {
    const trip = chainTrip(
      [
        { lat: 22.2819, lng: 114.158 }, // 中環
        { lat: 22.2552, lng: 113.9006 }, // 昂坪（大嶼山）
      ],
      { lat: 22.2864, lng: 114.1491 },
    );
    expect(detectCoordAnomalies(trip)).toEqual([]);
  });

  it('無錨點：同日群集 ≥3 個時抓到離群值；≤2 個時略過', () => {
    const hk = [
      { lat: 22.2819, lng: 114.158 },
      { lat: 22.2947, lng: 114.1722 },
      { lat: 22.2552, lng: 113.9006 },
    ];
    // 3 個香港景點 + 1 個俄羅斯離群值
    const withOutlier = chainTrip([...hk, { lat: 53.14, lng: 140.72 }], null);
    const flagged = detectCoordAnomalies(withOutlier).filter((r) => r.message.includes('座標查錯'));
    expect(flagged).toHaveLength(1);
    expect(flagged[0]!.message).toContain('同日其他景點');

    // 只有 2 個景點、距離很遠也不報（避免誤報）
    const two = chainTrip(
      [
        { lat: 22.28, lng: 114.15 },
        { lat: 53.14, lng: 140.72 },
      ],
      null,
    );
    expect(detectCoordAnomalies(two)).toEqual([]);
  });

  it('當日往返日以中心點為錨點', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const center: Coord = { lat: 35.3192, lng: 139.5504 }; // 鎌倉
    seg.dayTrips.push({
      id: 'dt1',
      segmentId: seg.id,
      date: '2026-04-02',
      mode: 'train',
      centerName: '鎌倉站',
      centerCoord: center,
      radiusKm: 3,
    });
    seg.places.push(
      createPlace({ segmentId: seg.id, name: '大佛', coord: { lat: 35.3195, lng: 139.551 }, assignedDate: '2026-04-02', order: 1, stayMinutes: 60 }),
      createPlace({ segmentId: seg.id, name: '查錯點', coord: { lat: 40.29, lng: 140.56 }, assignedDate: '2026-04-02', order: 2, stayMinutes: 30 }),
    );
    const flagged = detectCoordAnomalies(trip).filter((r) => r.message.includes('查錯點'));
    expect(flagged).toHaveLength(1);
    expect(flagged[0]!.message).toContain('當日往返中心「鎌倉站」');
  });

  it('當日往返中心座標無效時略過 C8，不退回住宿錨點誤報遠處景點', () => {
    const trip = chainTrip([{ lat: 40.29, lng: 140.56 }], { lat: 22.2864, lng: 114.1491 });
    const seg = trip.segments[0]!;
    seg.dayTrips.push({
      id: 'dt-invalid',
      segmentId: seg.id,
      date: '2026-04-01',
      mode: 'train',
      centerName: '無效中心',
      centerCoord: { lat: 999, lng: 999 },
      radiusKm: 3,
    });
    expect(detectCoordAnomalies(trip)).toEqual([]);
  });
});

describe('C8 常數與中位數', () => {
  it('medianCoord 取經緯度中位數', () => {
    const m = medianCoord([
      { lat: 10, lng: 100 },
      { lat: 20, lng: 200 },
      { lat: 30, lng: 300 },
    ]);
    expect(m).toEqual({ lat: 20, lng: 200 });
  });

  it('門檻常數符合規格', () => {
    expect(C8_ANCHOR_DISTANCE_KM).toBe(150);
    expect(C8_CLUSTER_DISTANCE_KM).toBe(300);
  });
});

describe('C7 行程合理性', () => {
  // 環狀 8 點（錨點在圓心，半徑約 8 km）：每腿 < 12 km／45 分，但總交通 > 180 分，
  // 用於「只觸發當日交通過高、不觸發跨區移動／折返」的情境。
  const LOOP: Coord[] = [
    { lat: 0.072, lng: 0 },
    { lat: 0.051, lng: 0.051 },
    { lat: 0, lng: 0.072 },
    { lat: -0.051, lng: 0.051 },
    { lat: -0.072, lng: 0 },
    { lat: -0.051, lng: -0.051 },
    { lat: 0, lng: -0.072 },
    { lat: 0.051, lng: -0.051 },
  ];

  it('當日交通過高：環狀多景點 → 警告（不含跨區移動，避免誤報門檻）', () => {
    const trip = chainTrip(LOOP, { lat: 0, lng: 0 });
    const results = checkRouteReasonableness(trip);
    expect(results.some((r) => r.message.includes('估計市區交通'))).toBe(true);
    expect(results.some((r) => r.message.includes('跨區移動'))).toBe(false);
    expect(results.some((r) => r.message.includes('建議調整順序'))).toBe(false);
  });

  it('單一腿過長：單一遠景點 → 跨區移動警告，但不觸發交通過高', () => {
    const trip = chainTrip([{ lat: 0, lng: 0.15 }], { lat: 0, lng: 0 }); // ≈16.7 km
    const results = checkRouteReasonableness(trip);
    expect(results.some((r) => r.message.includes('跨區移動'))).toBe(true);
    expect(results.some((r) => r.message.includes('估計市區交通'))).toBe(false);
  });

  it('實填優先：實填交通時間很小時不觸發交通過高', () => {
    const trip = chainTrip(LOOP, { lat: 0, lng: 0 });
    for (const p of trip.segments[0]!.places) {
      p.actualTravelFromAnchorMinutes = 5;
      p.actualTravelToNextMinutes = 5;
      p.actualTravelToAnchorMinutes = 5;
    }
    expect(checkRouteReasonableness(trip)).toEqual([]);
  });

  it('直線 > 12 km 但實填很短：仍報跨區移動，訊息分開呈現實填與直線粗估', () => {
    const trip = chainTrip([{ lat: 0, lng: 0.15 }], { lat: 0, lng: 0 });
    const place = trip.segments[0]!.places[0]!;
    place.actualTravelFromAnchorMinutes = 5;
    place.actualTravelToAnchorMinutes = 5;
    const longLeg = checkRouteReasonableness(trip).find((r) => r.message.includes('跨區移動'));
    expect(longLeg).toBeDefined();
    expect(longLeg!.message).toContain('實填 5 分鐘');
    expect(longLeg!.message).toContain('直線粗估');
  });

  it('順序折返：目前順序繞路 → 建議調整順序；好順序不誤報', () => {
    const bad = chainTrip(
      [
        { lat: 0, lng: 0.09 }, // 遠
        { lat: 0, lng: 0.005 }, // 近
        { lat: 0, lng: 0.095 }, // 遠
        { lat: 0, lng: 0.003 }, // 近
      ],
      { lat: 0, lng: 0 },
    );
    const badResults = checkRouteReasonableness(bad);
    const reorder = badResults.find((r) => r.message.includes('建議調整順序'));
    expect(reorder).toBeDefined();
    expect(reorder!.message).toContain('直線粗估可省約');
    // 每腿 < 12 km／45 分，不觸發跨區移動
    expect(badResults.some((r) => r.message.includes('跨區移動'))).toBe(false);

    // 已依距離由近到遠排序 → 不報折返
    const good = chainTrip(
      [
        { lat: 0, lng: 0.01 },
        { lat: 0, lng: 0.02 },
        { lat: 0, lng: 0.03 },
      ],
      { lat: 0, lng: 0 },
    );
    expect(checkRouteReasonableness(good).some((r) => r.message.includes('建議調整順序'))).toBe(false);
  });

  it('當日往返日不觸發跨區移動（已有 R2 提醒）', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.dayTrips.push({
      id: 'dt1',
      segmentId: seg.id,
      date: '2026-04-02',
      mode: 'train',
      centerName: '鎌倉站',
      centerCoord: { lat: 35.3192, lng: 139.5504 },
      radiusKm: 3,
      roundTripMinutes: 120,
    });
    seg.places.push(
      createPlace({ segmentId: seg.id, name: '遠點', coord: { lat: 35.0, lng: 135.0 }, assignedDate: '2026-04-02', order: 1, stayMinutes: 30 }),
    );
    const results = checkRouteReasonableness(trip);
    // 該日是當日往返日，即使中心到景點很遠也不報「跨區移動」
    expect(results.some((r) => r.date === '2026-04-02' && r.message.includes('跨區移動'))).toBe(false);
  });

  it('隔日跨區旅遊：前日住宿→當日首景點短腿，池上/東京景點→新區景點長腿產生跨區警告；C8 以最近錨點不誤報', () => {
    const trip = makeTrip();
    const seg2 = trip.segments[1]!;
    seg2.places = [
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
    ];
    const c7 = checkRouteReasonableness(trip);
    const longLeg = c7.find((r) => r.date === '2026-04-04' && r.message.includes('跨區移動'));
    expect(longLeg).toBeDefined();
    expect(longLeg!.message).toContain('東京景點');
    expect(longLeg!.message).toContain('京都景點');
    expect(longLeg!.message).toContain('僅提醒');
    expect(longLeg!.severity).toBe('info');
    // 東京景點靠近前日住宿、京都景點靠近當日住宿 → 皆不應被 C8 判為座標查錯
    expect(detectCoordAnomalies(trip)).toEqual([]);
  });

  it('當日往返日估計交通偏高由警告降級為提醒；一般日仍為警告', () => {
    const normal = chainTrip(LOOP, { lat: 0, lng: 0 });
    const normalHigh = checkRouteReasonableness(normal).find((r) => r.message.includes('估計市區交通'));
    expect(normalHigh).toMatchObject({ code: 'C7', severity: 'warning', date: '2026-04-01' });

    const dayTrip = chainTrip(LOOP, { lat: 0, lng: 0 });
    const seg = dayTrip.segments[0]!;
    seg.dayTrips.push({
      id: 'dt1',
      segmentId: seg.id,
      date: '2026-04-01',
      mode: 'train',
      centerName: '中心站',
      centerCoord: { lat: 0, lng: 0 },
      radiusKm: null,
      roundTripMinutes: 120,
    });
    const dayTripHigh = checkRouteReasonableness(dayTrip).find((r) => r.message.includes('估計市區交通'));
    expect(dayTripHigh).toMatchObject({ code: 'C7', severity: 'info', date: '2026-04-01' });
    expect(dayTripHigh!.message).toContain('僅提醒');
  });
});

describe('suggestOrder 順序最佳化', () => {
  function place(name: string, coord: Coord, order: number): Place {
    return createPlace({ segmentId: 's', name, coord, assignedDate: '2026-04-01', order });
  }

  it('繞路順序可省時間；對稱順序（2 點）無改善回 null', () => {
    const anchor: Coord = { lat: 0, lng: 0 };
    const bad = suggestOrder(anchor, [
      place('A', { lat: 0, lng: 0.09 }, 1),
      place('B', { lat: 0, lng: 0.005 }, 2),
      place('C', { lat: 0, lng: 0.095 }, 3),
      place('D', { lat: 0, lng: 0.003 }, 4),
    ]);
    expect(bad).not.toBeNull();
    expect(bad!.optimizedMinutes).toBeLessThan(bad!.currentMinutes);
    expect(bad!.order).toHaveLength(4);
    expect(new Set(bad!.order)).toEqual(new Set(['A', 'B', 'C', 'D']));

    // 2 個景點時兩種順序總長相同 → 無改善 → null
    const good = suggestOrder(anchor, [
      place('A', { lat: 0, lng: 0.01 }, 1),
      place('B', { lat: 0, lng: 0.02 }, 2),
    ]);
    expect(good).toBeNull();
  });

  it('少於 2 個景點或無錨點少於 2 個景點回 null', () => {
    expect(suggestOrder(null, [place('A', { lat: 0, lng: 0.01 }, 1)])).toBeNull();
  });
});

describe('dayTransitMinutes', () => {
  it('含錨點往返；無錨點時只算景點間且標記 hasAnchor=false', () => {
    const withAnchor = chainTrip(
      [
        { lat: 0, lng: 0.01 },
        { lat: 0, lng: 0.02 },
      ],
      { lat: 0, lng: 0 },
    );
    const a = dayTransitMinutes(withAnchor, withAnchor.segments[0]!.id, '2026-04-01')!;
    expect(a.hasAnchor).toBe(true);
    expect(a.minutes).toBeGreaterThan(0);

    const noAnchor = chainTrip(
      [
        { lat: 0, lng: 0.01 },
        { lat: 0, lng: 0.02 },
      ],
      null,
    );
    const b = dayTransitMinutes(noAnchor, noAnchor.segments[0]!.id, '2026-04-01')!;
    expect(b.hasAnchor).toBe(false);
    expect(b.minutes).toBeGreaterThan(0);
  });
});

describe('buildAiPreviewInfo（AI 匯入預覽模擬）', () => {
  function resolvedDay(segmentId: string, places: Array<{ name: string; coord: Coord }>): ResolvedAiDay {
    return {
      date: '2026-04-01',
      title: '香港',
      segmentId,
      segmentName: '香港',
      places: places.map((p) => ({
        name: p.name,
        stayMinutes: 60,
        mustVisit: false,
        ticketPrice: null,
        notes: '',
      })),
      resolvedPlaces: places.map((p) => ({
        name: p.name,
        stayMinutes: 60,
        mustVisit: false,
        ticketPrice: null,
        notes: '',
        coord: p.coord,
        status: 'ready',
      })),
    };
  }

  it('座標異常的新景點進 c8ByKey；交通分鐘進 transitByDate', () => {
    const trip = makeTrip();
    const segId = trip.segments[0]!.id;
    // 換成香港住宿並清空既有景點，模擬乾淨的 AI 匯入
    trip.segments[0]!.places = [];
    trip.segments[0]!.lodging = createLodging({
      name: '上環住宿',
      coord: { lat: 22.2864, lng: 114.1491 },
      checkIn: '2026-04-01',
      checkOut: '2026-04-04',
    });
    const days = [
      resolvedDay(segId, [
        { name: '中環', coord: { lat: 22.2819, lng: 114.158 } },
        { name: '查錯點', coord: { lat: 40.29, lng: 140.56 } },
      ]),
    ];
    const info = buildAiPreviewInfo(trip, days);
    expect(info.c8ByKey.get('2026-04-01:查錯點')).toBeDefined();
    expect(info.c8ByKey.get('2026-04-01:中環')).toBeUndefined();
    expect(info.transitByDate.get('2026-04-01')!.hasAnchor).toBe(true);
    expect(info.transitByDate.get('2026-04-01')!.minutes).toBeGreaterThan(0);
    // C7：中環→查錯點距離很遠，會觸發跨區移動
    expect(info.c7ByDate.get('2026-04-01')!.some((r) => r.message.includes('跨區移動'))).toBe(true);
  });

  it('匯入前既有的 C7 不混入預覽，只有新景點帶來的新警告才顯示', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.places = [];
    seg.lodging = createLodging({
      name: '測試住宿',
      coord: { lat: 0, lng: 0 },
      checkIn: '2026-04-01',
      checkOut: '2026-04-04',
    });
    seg.places.push(
      createPlace({
        segmentId: seg.id,
        name: '既有遠點',
        coord: { lat: 0, lng: 0.15 },
        assignedDate: '2026-04-01',
        order: 1,
        stayMinutes: 30,
      }),
    );
    expect(checkRouteReasonableness(trip).some((r) => r.message.includes('→ 既有遠點'))).toBe(true);

    const nearDay = resolvedDay(seg.id, [{ name: '新近點', coord: { lat: 0, lng: 0.15 } }]);
    const infoNear = buildAiPreviewInfo(trip, [nearDay]);
    const nearMessages = (infoNear.c7ByDate.get('2026-04-01') ?? []).map((r) => r.message);
    expect(nearMessages).toEqual([]);

    const farDay = resolvedDay(seg.id, [{ name: '新遠點', coord: { lat: 0, lng: 0.3 } }]);
    const infoFar = buildAiPreviewInfo(trip, [farDay]);
    const farMessages = (infoFar.c7ByDate.get('2026-04-01') ?? []).map((r) => r.message);
    // 新增遠點後總交通變成 230 分（新警告）；既有的第一條長腿警告不重複顯示
    expect(farMessages.some((m) => m.includes('估計市區交通'))).toBe(true);
    expect(farMessages.some((m) => m.includes('→ 既有遠點'))).toBe(false);
  });

  it('AI 預覽：首日新景點早於去程抵達時間時顯示 C9 錯誤', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.places = [];
    trip.transfers[0]!.arrival = '2026-04-01T10:00';
    const info = buildAiPreviewInfo(trip, [
      resolvedDay(seg.id, [{ name: '首日新景點', coord: { lat: 35.6812, lng: 139.7671 } }]),
    ]);
    const c9 = info.boundaryByDate.get('2026-04-01') ?? [];
    expect(c9).toHaveLength(1);
    expect(c9[0]).toMatchObject({ code: 'C9', severity: 'error', date: '2026-04-01' });
    expect(c9[0]!.message).toContain('首日新景點');
  });

  it('AI 預覽：匯入前既有相同 C9 不重複顯示', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    trip.transfers[0]!.arrival = '2026-04-01T10:00';
    // 既有首景點 東京站 09:00 早於 10:00，匯入新景點不改變首景點 → 不列預覽 C9
    const info = buildAiPreviewInfo(trip, [
      resolvedDay(seg.id, [{ name: '下午新景點', coord: { lat: 35.6812, lng: 139.7671 } }]),
    ]);
    expect(info.boundaryByDate.get('2026-04-01')).toBeUndefined();
  });
});
