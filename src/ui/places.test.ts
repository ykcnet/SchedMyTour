import { describe, expect, it } from 'vitest';
import { createDayTrip, createPlace } from '../model/factories';
import { validateExportFile } from '../model/validate';
import { buildExportFile } from '../storage/export';
import { makeTrip } from '../test/fixtures';
import {
  applyAssignmentSuggestion,
  applyTagsToPlaces,
  assignPlacesToDate,
  buildPlaceUpsert,
  distanceToAnchor,
  formatOpeningHoursText,
  movePlaceToDay,
  movePlaceToPosition,
  parseOpeningHoursText,
  removePlace,
  removePlaces,
  reorderPlace,
  suggestDayForPlace,
  type PlaceFormInput,
} from './places';

function inputOf(overrides: Partial<PlaceFormInput> = {}): PlaceFormInput {
  return {
    name: '淺草寺',
    lat: '35.7148',
    lng: '139.7967',
    stayMinutes: '90',
    mustVisit: true,
    tags: '寺廟, 景點',
    ticketAmount: '0',
    ticketCurrency: 'jpy',
    openingHoursText: 'mon 06:00-17:00\nsat 06:30-17:00',
    lastEntry: '16:30',
    earliestArrivalTime: '',
    notes: '雷門',
    ...overrides,
  };
}

function ok(trip: ReturnType<typeof makeTrip>): void {
  const result = validateExportFile(buildExportFile([trip]));
  expect(result.ok, result.ok ? '' : result.errors.join('\n')).toBe(true);
}

describe('結構化開放時間文字格式', () => {
  it('解析單日、範圍、清單、多時段與公休', () => {
    const { openingHours, errors } = parseOpeningHoursText(
      'mon-fri 09:00-21:00\nsat 09:00-12:00,13:00-17:00\nsun closed\nwed 公休',
    );
    expect(errors).toEqual([]);
    expect(openingHours).not.toBeNull();
    expect(openingHours!.mon).toEqual({ intervals: [{ open: '09:00', close: '21:00' }] });
    expect(openingHours!.fri).toEqual({ intervals: [{ open: '09:00', close: '21:00' }] });
    expect(openingHours!.sat).toEqual({
      intervals: [
        { open: '09:00', close: '12:00' },
        { open: '13:00', close: '17:00' },
      ],
    });
    expect(openingHours!.sun).toEqual({ closed: true });
    // 後面的 wed 公休覆寫前面 mon-fri 的時段
    expect(openingHours!.wed).toEqual({ closed: true });
    expect(openingHours!.tue).toEqual({ intervals: [{ open: '09:00', close: '21:00' }] });
  });

  it('支援逗號分隔的星期清單', () => {
    const { openingHours, errors } = parseOpeningHoursText('mon,wed,fri 10:00-18:00');
    expect(errors).toEqual([]);
    expect(Object.keys(openingHours!).sort()).toEqual(['fri', 'mon', 'wed']);
  });

  it('空白文字回傳 null；格式化可還原', () => {
    expect(parseOpeningHoursText('  \n ')).toEqual({ openingHours: null, errors: [] });
    const text = 'mon-fri 09:00-21:00\nsat 09:00-12:00,13:00-17:00\nsun closed';
    const parsed = parseOpeningHoursText(text);
    expect(formatOpeningHoursText(parsed.openingHours)).toBe(
      'mon 09:00-21:00\ntue 09:00-21:00\nwed 09:00-21:00\nthu 09:00-21:00\nfri 09:00-21:00\nsat 09:00-12:00,13:00-17:00\nsun closed',
    );
    expect(formatOpeningHoursText(null)).toBe('');
  });

  it('回報無效的星期、時段、順序與格式', () => {
    const badWeekday = parseOpeningHoursText('funday 09:00-18:00');
    expect(badWeekday.errors.join('\n')).toContain('星期格式無效');
    expect(badWeekday.openingHours).toBeNull();

    const badTime = parseOpeningHoursText('mon 9-17');
    expect(badTime.errors.join('\n')).toContain('時段格式錯誤');

    const reversed = parseOpeningHoursText('mon 18:00-09:00');
    expect(reversed.errors.join('\n')).toContain('open 必須早於 close');

    const noRest = parseOpeningHoursText('mon');
    expect(noRest.errors.join('\n')).toContain('格式錯誤');

    const mixed = parseOpeningHoursText('mon 09:00-17:00\nbad line');
    expect(mixed.openingHours).not.toBeNull();
    expect(mixed.errors).toHaveLength(1);
  });
});

describe('景點表單新增與編輯', () => {
  it('新增景點到候選池（未分配）並通過 schema 驗證', () => {
    const trip = makeTrip();
    const before = structuredClone(trip);
    const seg = trip.segments[0]!;
    const updated = buildPlaceUpsert(trip, seg.id, null, inputOf(), new Date('2026-05-01T00:00:00Z'));

    const created = updated.segments[0]!.places[updated.segments[0]!.places.length - 1]!;
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(created).toMatchObject({
      segmentId: seg.id,
      name: '淺草寺',
      coord: { lat: 35.7148, lng: 139.7967 },
      assignedDate: null,
      order: null,
      stayMinutes: 90,
      mustVisit: true,
      tags: ['寺廟', '景點'],
      ticketPrice: { amount: 0, currency: 'JPY' },
      lastEntry: '16:30',
      notes: '雷門',
    });
    expect(created.openingHours).toEqual({
      mon: { intervals: [{ open: '06:00', close: '17:00' }] },
      sat: { intervals: [{ open: '06:30', close: '17:00' }] },
    });
    expect(updated.updatedAt).toBe('2026-05-01T00:00:00.000Z');
    expect(trip).toEqual(before);
    ok(updated);
  });

  it('編輯景點時保留分配日期、順序與實填交通時間', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const place = seg.places[0]!;
    place.actualTravelToNextMinutes = 5;
    place.actualTravelFromAnchorMinutes = 3;
    place.actualTravelToAnchorMinutes = 4;
    const updated = buildPlaceUpsert(
      trip,
      seg.id,
      place.id,
      inputOf({ name: '東京站（改）', stayMinutes: '', ticketAmount: '', mustVisit: false }),
    );
    const edited = updated.segments[0]!.places.find((p) => p.id === place.id)!;
    expect(edited).toMatchObject({
      name: '東京站（改）',
      assignedDate: '2026-04-01',
      order: 1,
      stayMinutes: null,
      mustVisit: false,
      ticketPrice: null,
      actualTravelToNextMinutes: 5,
      actualTravelFromAnchorMinutes: 3,
      actualTravelToAnchorMinutes: 4,
    });
    expect(updated.segments[0]!.places).toHaveLength(2);
    ok(updated);
  });

  it('標籤輸入去重與 trim（逗號／頓號分隔）', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const updated = buildPlaceUpsert(
      trip,
      seg.id,
      null,
      inputOf({ tags: '寺廟, 景點、 寺廟 ,美食、' }),
    );
    const created = updated.segments[0]!.places[updated.segments[0]!.places.length - 1]!;
    expect(created.tags).toEqual(['寺廟', '景點', '美食']);
  });

  it('最早抵達時間：空字串寫 null、有效 HH:mm 寫入並通過 schema 驗證', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;

    const empty = buildPlaceUpsert(trip, seg.id, null, inputOf());
    const emptyPlace = empty.segments[0]!.places[empty.segments[0]!.places.length - 1]!;
    expect(emptyPlace.earliestArrivalTime).toBeNull();
    ok(empty);

    const withTime = buildPlaceUpsert(trip, seg.id, null, inputOf({ earliestArrivalTime: '11:30' }));
    const timedPlace = withTime.segments[0]!.places[withTime.segments[0]!.places.length - 1]!;
    expect(timedPlace.earliestArrivalTime).toBe('11:30');
    ok(withTime);
  });

  it('最早抵達時間無效格式拋錯；schema 拒絕非 HH:mm 值', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    expect(() => buildPlaceUpsert(trip, seg.id, null, inputOf({ earliestArrivalTime: '25:00' }))).toThrow(
      '最早抵達時間',
    );
    expect(() => buildPlaceUpsert(trip, seg.id, null, inputOf({ earliestArrivalTime: '11:3' }))).toThrow(
      '最早抵達時間',
    );

    const bad = structuredClone(trip);
    bad.segments[0]!.places[0]!.earliestArrivalTime = '09:5';
    const result = validateExportFile(buildExportFile([bad]));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join('\n')).toContain('earliestArrivalTime');
  });

  it('拒絕無效輸入', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    expect(() => buildPlaceUpsert(trip, seg.id, null, inputOf({ name: ' ' }))).toThrow('名稱');
    expect(() => buildPlaceUpsert(trip, seg.id, null, inputOf({ lat: '91' }))).toThrow('緯度');
    expect(() => buildPlaceUpsert(trip, seg.id, null, inputOf({ lng: 'abc' }))).toThrow('座標');
    expect(() => buildPlaceUpsert(trip, seg.id, null, inputOf({ stayMinutes: '-5' }))).toThrow('停留時間');
    expect(() => buildPlaceUpsert(trip, seg.id, null, inputOf({ ticketAmount: '-1' }))).toThrow('門票');
    expect(() => buildPlaceUpsert(trip, seg.id, null, inputOf({ openingHoursText: 'mon 9-5' }))).toThrow('開放時間');
    expect(() => buildPlaceUpsert(trip, seg.id, null, inputOf({ lastEntry: '25:00' }))).toThrow('最後入場時間');
    expect(() => buildPlaceUpsert(trip, 'missing', null, inputOf())).toThrow('找不到');
    expect(() => buildPlaceUpsert(trip, seg.id, 'missing', inputOf())).toThrow('找不到景點');
  });
});

describe('每日分配、順序與刪除', () => {
  function addPoolPlace(trip: ReturnType<typeof makeTrip>, name: string, coord = { lat: 35.68, lng: 139.76 }) {
    const seg = trip.segments[0]!;
    const place = createPlace({ segmentId: seg.id, name, coord });
    seg.places.push(place);
    return place;
  }

  it('移到某天排在最後；移出後來源日重新連號', () => {
    const trip = makeTrip();
    const a = addPoolPlace(trip, 'A');
    const b = addPoolPlace(trip, 'B');
    let updated = movePlaceToDay(trip, a.id, '2026-04-02');
    updated = movePlaceToDay(updated, b.id, '2026-04-02');
    let day = updated.segments[0]!.places.filter((p) => p.assignedDate === '2026-04-02').sort((x, y) => x.order! - y.order!);
    expect(day.map((p) => [p.name, p.order])).toEqual([
      ['A', 1],
      ['B', 2],
    ]);

    updated = movePlaceToDay(updated, a.id, '2026-04-03');
    day = updated.segments[0]!.places.filter((p) => p.assignedDate === '2026-04-02');
    expect(day.map((p) => [p.name, p.order])).toEqual([['B', 1]]);
    const moved = updated.segments[0]!.places.find((p) => p.id === a.id)!;
    expect(moved).toMatchObject({ assignedDate: '2026-04-03', order: 1 });
    ok(updated);

    updated = movePlaceToDay(updated, a.id, null);
    expect(updated.segments[0]!.places.find((p) => p.id === a.id)).toMatchObject({
      assignedDate: null,
      order: null,
    });
    ok(updated);
  });

  it('分配到段排程日以外的日期會出錯', () => {
    const trip = makeTrip();
    const a = addPoolPlace(trip, 'A');
    expect(() => movePlaceToDay(trip, a.id, '2026-04-04')).toThrow('日期不在該段排程日內');
    expect(() => movePlaceToDay(trip, 'missing', '2026-04-02')).toThrow('找不到景點');
  });

  it('同一天內上移／下移，邊界不動', () => {
    const trip = makeTrip();
    const a = addPoolPlace(trip, 'A');
    const b = addPoolPlace(trip, 'B');
    let updated = movePlaceToDay(trip, a.id, '2026-04-02');
    updated = movePlaceToDay(updated, b.id, '2026-04-02');
    const orderOf = (t: ReturnType<typeof makeTrip>) =>
      t.segments[0]!.places
        .filter((p) => p.assignedDate === '2026-04-02')
        .sort((x, y) => x.order! - y.order!)
        .map((p) => p.name);

    updated = reorderPlace(updated, a.id, 1); // A: 1→2
    expect(orderOf(updated)).toEqual(['B', 'A']);
    updated = reorderPlace(updated, b.id, 1); // B: 1→2（與 A 互換）
    expect(orderOf(updated)).toEqual(['A', 'B']);
    updated = reorderPlace(updated, a.id, -1); // A 已在最前，邊界不動
    expect(orderOf(updated)).toEqual(['A', 'B']);
    ok(updated);

    // 未分配景點 reorder 不變
    const pool = addPoolPlace(updated, 'C');
    expect(reorderPlace(updated, pool.id, 1)).toEqual(updated);
  });

  it('刪除景點並重排同一天順序', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const [p1, p2] = seg.places;
    const updated = removePlace(trip, p1!.id, new Date('2026-05-01T00:00:00Z'));
    expect(updated.segments[0]!.places.map((p) => p.id)).toEqual([p2!.id]);
    expect(updated.segments[0]!.places[0]!.order).toBe(1);
    expect(updated.updatedAt).toBe('2026-05-01T00:00:00.000Z');
    expect(trip.segments[0]!.places).toHaveLength(2);
    ok(updated);
    expect(() => removePlace(trip, 'missing')).toThrow('找不到景點');
  });
});

describe('movePlaceToPosition 拖曳定位', () => {
  function placeOnDate(trip: ReturnType<typeof makeTrip>, name: string, date: string, order: number) {
    const seg = trip.segments[0]!;
    const place = createPlace({ segmentId: seg.id, name, coord: { lat: 35.68, lng: 139.76 }, assignedDate: date, order });
    seg.places.push(place);
    return place;
  }

  const orderOf = (trip: ReturnType<typeof makeTrip>, date: string): string[] =>
    trip.segments[0]!.places
      .filter((p) => p.assignedDate === date)
      .sort((a, b) => a.order! - b.order!)
      .map((p) => p.name);

  it('同日往後移多格、往前移', () => {
    const trip = makeTrip();
    const a = placeOnDate(trip, 'A', '2026-04-02', 1);
    placeOnDate(trip, 'B', '2026-04-02', 2);
    const c = placeOnDate(trip, 'C', '2026-04-02', 3);

    const movedBack = movePlaceToPosition(trip, a.id, '2026-04-02', 2)!;
    expect(orderOf(movedBack, '2026-04-02')).toEqual(['B', 'C', 'A']);
    // orders 連續重編 1..n
    expect(
      movedBack.segments[0]!.places
        .filter((p) => p.assignedDate === '2026-04-02')
        .sort((x, y) => x.order! - y.order!)
        .map((p) => p.order),
    ).toEqual([1, 2, 3]);

    const movedFront = movePlaceToPosition(movedBack, c.id, '2026-04-02', 0)!;
    expect(orderOf(movedFront, '2026-04-02')).toEqual(['C', 'B', 'A']);
  });

  it('index clamp：負數到最前、超大到尾端', () => {
    const trip = makeTrip();
    placeOnDate(trip, 'A', '2026-04-02', 1);
    const b = placeOnDate(trip, 'B', '2026-04-02', 2);
    const c = placeOnDate(trip, 'C', '2026-04-02', 3);

    let updated = movePlaceToPosition(trip, b.id, '2026-04-02', 99)!;
    expect(orderOf(updated, '2026-04-02')).toEqual(['A', 'C', 'B']);

    updated = movePlaceToPosition(updated, c.id, '2026-04-02', -5)!;
    expect(orderOf(updated, '2026-04-02')).toEqual(['C', 'A', 'B']);
  });

  it('同位置（或等效位置）回 null，不 mutate 輸入', () => {
    const trip = makeTrip();
    const a = placeOnDate(trip, 'A', '2026-04-02', 1);
    const b = placeOnDate(trip, 'B', '2026-04-02', 2);
    const before = structuredClone(trip);
    expect(movePlaceToPosition(trip, a.id, '2026-04-02', 0)).toBeNull();
    expect(movePlaceToPosition(trip, b.id, '2026-04-02', 1)).toBeNull();
    expect(trip).toEqual(before);
  });

  it('跨日移到空目標日；來源日重編', () => {
    const trip = makeTrip();
    const a = placeOnDate(trip, 'A', '2026-04-02', 1);
    const updated = movePlaceToPosition(trip, a.id, '2026-04-03', 0)!;
    expect(updated.segments[0]!.places.find((p) => p.id === a.id)).toMatchObject({
      assignedDate: '2026-04-03',
      order: 1,
    });
    expect(updated.segments[0]!.places.filter((p) => p.assignedDate === '2026-04-02')).toEqual([]);
  });

  it('跨日插到有既有景點的日期指定位置', () => {
    const trip = makeTrip();
    const a = placeOnDate(trip, 'A', '2026-04-02', 1);
    const updated = movePlaceToPosition(trip, a.id, '2026-04-01', 1)!;
    expect(orderOf(updated, '2026-04-01')).toEqual(['東京站', 'A', '銀座']);
    expect(orderOf(updated, '2026-04-02')).toEqual([]);
  });

  it('候選池 → 指定日指定位置', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const a = createPlace({ segmentId: seg.id, name: 'A', coord: { lat: 35.68, lng: 139.76 } });
    seg.places.push(a);
    const updated = movePlaceToPosition(trip, a.id, '2026-04-01', 1)!;
    expect(orderOf(updated, '2026-04-01')).toEqual(['東京站', 'A', '銀座']);
  });

  it('指定日 → 候選池；已在候選池再移回回 null', () => {
    const trip = makeTrip();
    const a = placeOnDate(trip, 'A', '2026-04-02', 1);
    const updated = movePlaceToPosition(trip, a.id, null, 0)!;
    expect(updated.segments[0]!.places.find((p) => p.id === a.id)).toMatchObject({
      assignedDate: null,
      order: null,
    });
    expect(movePlaceToPosition(updated, a.id, null, 0)).toBeNull();
  });

  it('無效日期或找不到景點拋錯', () => {
    const trip = makeTrip();
    const a = placeOnDate(trip, 'A', '2026-04-02', 1);
    expect(() => movePlaceToPosition(trip, a.id, '2026-04-04', 0)).toThrow('日期不在該段排程日內');
    expect(() => movePlaceToPosition(trip, 'missing', '2026-04-02', 0)).toThrow('找不到景點');
  });

  it('非整數 index 取整、NaN 當 0 不拋錯', () => {
    const trip = makeTrip();
    placeOnDate(trip, 'A', '2026-04-02', 1);
    placeOnDate(trip, 'B', '2026-04-02', 2);
    const c = placeOnDate(trip, 'C', '2026-04-02', 3);

    const truncated = movePlaceToPosition(trip, c.id, '2026-04-02', 1.9)!;
    expect(orderOf(truncated, '2026-04-02')).toEqual(['A', 'C', 'B']);

    const nanMoved = movePlaceToPosition(trip, c.id, '2026-04-02', Number.NaN)!;
    expect(orderOf(nanMoved, '2026-04-02')).toEqual(['C', 'A', 'B']);
  });
});

describe('中心點、分群與建議分配', () => {
  it('distanceToAnchor 與 suggestDayForPlace 使用當日往返中心點優先', () => {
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
    const kamakura = { lat: 35.3195, lng: 139.551 };
    const tokyo = seg.lodging!.coord;

    const suggestion = suggestDayForPlace(trip, seg, kamakura)!;
    expect(suggestion.date).toBe('2026-04-02');
    expect(suggestion.label).toContain('當日往返中心');
    expect(suggestion.distanceKm).toBeLessThan(0.2);

    const tokyoSuggestion = suggestDayForPlace(trip, seg, tokyo)!;
    expect(tokyoSuggestion.date).toBe('2026-04-01');
    expect(tokyoSuggestion.label).toContain('住宿');

    expect(distanceToAnchor(seg, '2026-04-02', tokyo)!).toBeGreaterThan(30);
    expect(distanceToAnchor(seg, '2026-04-01', tokyo)!).toBeCloseTo(0, 5);
  });

  it('建議分配：必去優先、按最近中心點分日、新景點以最近鄰排序接在既有順序後', () => {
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
    const kamakuraA = createPlace({
      segmentId: seg.id,
      name: '鎌倉大佛',
      coord: { lat: 35.3167, lng: 139.536 },
      mustVisit: true,
    });
    const kamakuraB = createPlace({
      segmentId: seg.id,
      name: '鶴岡八幡宮',
      coord: { lat: 35.326, lng: 139.556 },
    });
    const nearTokyo = createPlace({
      segmentId: seg.id,
      name: '東京一番街',
      coord: { lat: 35.6815, lng: 139.7675 },
    });
    const noLodgingTrip = createPlace({
      segmentId: seg.id,
      name: '無效座標',
      coord: { lat: 999, lng: 0 },
    });
    seg.places.push(kamakuraB, kamakuraA, nearTokyo, noLodgingTrip);

    const before = structuredClone(trip);
    const { trip: updated, assigned } = applyAssignmentSuggestion(trip, seg.id, new Date('2026-05-01T00:00:00Z'));
    expect(assigned).toBe(3);
    expect(trip).toEqual(before);
    expect(updated.updatedAt).toBe('2026-05-01T00:00:00.000Z');

    const newSeg = updated.segments[0]!;
    // 既有 4/1 順序保留，新景點接在後面
    const day1 = newSeg.places.filter((p) => p.assignedDate === '2026-04-01').sort((a, b) => a.order! - b.order!);
    expect(day1.map((p) => p.name)).toEqual(['東京站', '銀座', '東京一番街']);
    expect(day1.map((p) => p.order)).toEqual([1, 2, 3]);

    const day2 = newSeg.places.filter((p) => p.assignedDate === '2026-04-02').sort((a, b) => a.order! - b.order!);
    expect(day2).toHaveLength(2);
    expect(day2.map((p) => p.name).sort()).toEqual(['鎌倉大佛', '鶴岡八幡宮'].sort());
    // 從中心點出發，先到較近的鶴岡八幡宮再到大佛（或反之依實際距離）
    expect(day2.map((p) => p.order)).toEqual([1, 2]);

    const invalid = newSeg.places.find((p) => p.name === '無效座標')!;
    expect(invalid.assignedDate).toBeNull();
    // 被移動的景點緊跟在既有景點之後，順序連號；允許既有景點超半徑（由 C3 另行提示）
    const valid = structuredClone(updated);
    valid.segments[0]!.places = valid.segments[0]!.places.filter((p) => p.name !== '無效座標');
    const result = validateExportFile(buildExportFile([valid]));
    expect(result.ok, result.ok ? '' : result.errors.join('\n')).toBe(true);
  });

  it('沒有可用中心點時不分配任何景點', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.lodging = null;
    const place = createPlace({ segmentId: seg.id, name: 'A', coord: { lat: 35.68, lng: 139.76 } });
    seg.places.push(place);
    const { trip: updated, assigned } = applyAssignmentSuggestion(trip, seg.id);
    expect(assigned).toBe(0);
    expect(updated.segments[0]!.places.find((p) => p.id === place.id)!.assignedDate).toBeNull();
    expect(() => applyAssignmentSuggestion(trip, 'missing')).toThrow('找不到');
  });
});

describe('景點標籤批次編輯', () => {
  function placeOn(trip: ReturnType<typeof makeTrip>, name: string, tags: string[]) {
    const seg = trip.segments[0]!;
    const place = createPlace({ segmentId: seg.id, name, coord: { lat: 35.68, lng: 139.76 } });
    place.tags = tags;
    seg.places.push(place);
    return place;
  }

  it('跨日＋候選池多選加入，未選景點與順序不受影響', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const tokyo = seg.places.find((p) => p.name === '東京站')!;
    const ginza = seg.places.find((p) => p.name === '銀座')!;
    const pool = placeOn(trip, '候選A', []);
    const before = structuredClone(trip);

    const { trip: updated, changed } = applyTagsToPlaces(
      trip,
      [tokyo.id, ginza.id, pool.id],
      '美食, 夜景',
      'add',
      new Date('2026-05-01T00:00:00Z'),
    );
    expect(changed).toBe(3);
    const find = (id: string) => updated.segments[0]!.places.find((p) => p.id === id)!;
    expect(find(tokyo.id).tags).toEqual(['美食', '夜景']);
    expect(find(ginza.id).tags).toEqual(['美食', '夜景']);
    expect(find(pool.id).tags).toEqual(['美食', '夜景']);
    // 未選景點與分配日期／順序不變
    const kyoto = updated.segments[1]!.places.find((p) => p.name === '京都塔')!;
    expect(kyoto.tags).toEqual([]);
    expect(find(tokyo.id)).toMatchObject({ assignedDate: '2026-04-01', order: 1 });
    expect(find(ginza.id)).toMatchObject({ assignedDate: '2026-04-01', order: 2 });
    expect(find(pool.id).assignedDate).toBeNull();
    expect(updated.updatedAt).toBe('2026-05-01T00:00:00.000Z');
    expect(trip).toEqual(before);
  });

  it('已含部分標籤只補新增；重複標籤不重複加', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const ginza = seg.places.find((p) => p.name === '銀座')!;
    ginza.tags = ['美食', '購物'];

    const { trip: updated, changed } = applyTagsToPlaces(trip, [ginza.id], '美食, 夜景, 美食', 'add');
    expect(changed).toBe(1);
    expect(updated.segments[0]!.places.find((p) => p.id === ginza.id)!.tags).toEqual([
      '美食',
      '購物',
      '夜景',
    ]);
  });

  it('移除部分標籤；移除全部後保留 tags: []', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const ginza = seg.places.find((p) => p.name === '銀座')!;
    ginza.tags = ['美食', '夜景', '購物'];

    const partial = applyTagsToPlaces(trip, [ginza.id], '夜景', 'remove');
    expect(partial.changed).toBe(1);
    expect(partial.trip.segments[0]!.places.find((p) => p.id === ginza.id)!.tags).toEqual(['美食', '購物']);

    const all = applyTagsToPlaces(trip, [ginza.id], '美食, 夜景, 購物', 'remove');
    expect(all.changed).toBe(1);
    expect(all.trip.segments[0]!.places.find((p) => p.id === ginza.id)!.tags).toEqual([]);
  });

  it('trim 後完全相符才移除', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const ginza = seg.places.find((p) => p.name === '銀座')!;
    ginza.tags = [' 美食 ', '購物'];

    const { trip: updated, changed } = applyTagsToPlaces(trip, [ginza.id], '美食', 'remove');
    expect(changed).toBe(1);
    expect(updated.segments[0]!.places.find((p) => p.id === ginza.id)!.tags).toEqual(['購物']);
  });

  it('無變更時 changed=0 且 updatedAt 不變、內容相等', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const ginza = seg.places.find((p) => p.name === '銀座')!;
    ginza.tags = ['美食'];
    trip.updatedAt = '2026-01-01T00:00:00.000Z';

    const addNoop = applyTagsToPlaces(trip, [ginza.id], '美食', 'add', new Date('2026-05-01T00:00:00Z'));
    expect(addNoop.changed).toBe(0);
    expect(addNoop.trip.updatedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(addNoop.trip).toEqual(trip);

    const removeNoop = applyTagsToPlaces(trip, [ginza.id], '夜景', 'remove', new Date('2026-05-01T00:00:00Z'));
    expect(removeNoop.changed).toBe(0);
    expect(removeNoop.trip.updatedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(removeNoop.trip).toEqual(trip);
  });

  it('空 tagsText 拋錯（訊息含「標籤」）', () => {
    const trip = makeTrip();
    const id = trip.segments[0]!.places[0]!.id;
    expect(() => applyTagsToPlaces(trip, [id], '  ', 'add')).toThrow('標籤');
    expect(() => applyTagsToPlaces(trip, [id], ',,', 'remove')).toThrow('標籤');
  });

  it('不存在的 id 拋錯（含部分存在）', () => {
    const trip = makeTrip();
    const id = trip.segments[0]!.places[0]!.id;
    expect(() => applyTagsToPlaces(trip, ['missing'], '美食', 'add')).toThrow('找不到景點');
    expect(() => applyTagsToPlaces(trip, [id, 'missing'], '美食', 'add')).toThrow('找不到景點');
  });

  it('空 placeIds 回 changed=0 不動 updatedAt；移除時清掉重複與空白', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const ginza = seg.places.find((p) => p.name === '銀座')!;
    trip.updatedAt = '2026-01-01T00:00:00.000Z';
    const empty = applyTagsToPlaces(trip, [], '美食', 'add', new Date('2026-05-01T00:00:00Z'));
    expect(empty.changed).toBe(0);
    expect(empty.trip.updatedAt).toBe('2026-01-01T00:00:00.000Z');

    ginza.tags = ['美食', ' 美食 ', '購物'];
    const removed = applyTagsToPlaces(trip, [ginza.id], '購物', 'remove');
    expect(removed.changed).toBe(1);
    expect(removed.trip.segments[0]!.places.find((p) => p.id === ginza.id)!.tags).toEqual(['美食']);
  });
});

describe('批次候選池操作（分配／移回／刪除）', () => {
  function addPoolPlace(trip: ReturnType<typeof makeTrip>, name: string) {
    const seg = trip.segments[0]!;
    const place = createPlace({ segmentId: seg.id, name, coord: { lat: 35.7, lng: 139.76 } });
    seg.places.push(place);
    return place;
  }
  const dayNames = (trip: ReturnType<typeof makeTrip>, date: string): string[] =>
    trip.segments[0]!.places
      .filter((p) => p.assignedDate === date)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((p) => p.name);
  const dayOrders = (trip: ReturnType<typeof makeTrip>, date: string): number[] =>
    trip.segments[0]!.places
      .filter((p) => p.assignedDate === date)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((p) => p.order ?? 0);

  it('批次分配到空日：跨日＋候選池一起移動、接在既有景點後並重編 order', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const ginza = seg.places.find((p) => p.name === '銀座')!;
    const poolA = addPoolPlace(trip, '候選A');
    const before = structuredClone(trip);
    const { trip: updated, changed } = assignPlacesToDate(
      trip,
      [ginza.id, poolA.id],
      '2026-04-02',
      new Date('2026-05-01T00:00:00Z'),
    );
    expect(changed).toBe(2);
    expect(dayNames(updated, '2026-04-02')).toEqual(['銀座', '候選A']);
    expect(dayOrders(updated, '2026-04-02')).toEqual([1, 2]);
    expect(dayNames(updated, '2026-04-01')).toEqual(['東京站']);
    expect(updated.segments[0]!.places.find((p) => p.id === poolA.id)).toMatchObject({
      assignedDate: '2026-04-02',
      order: 2,
    });
    expect(updated.updatedAt).toBe('2026-05-01T00:00:00.000Z');
    expect(trip).toEqual(before);
  });

  it('批次分配到已有景點之日：接在後面；已在原位者 changed=0 不動 updatedAt', () => {
    const trip = makeTrip();
    const poolA = addPoolPlace(trip, '候選A');
    const appended = assignPlacesToDate(trip, [poolA.id], '2026-04-01');
    expect(appended.changed).toBe(1);
    expect(dayNames(appended.trip, '2026-04-01')).toEqual(['東京站', '銀座', '候選A']);
    expect(dayOrders(appended.trip, '2026-04-01')).toEqual([1, 2, 3]);

    const ginza = trip.segments[0]!.places.find((p) => p.name === '銀座')!;
    const unchanged = assignPlacesToDate(trip, [ginza.id], '2026-04-01');
    expect(unchanged.changed).toBe(0);
    expect(unchanged.trip.updatedAt).toBe(trip.updatedAt);
    expect(dayNames(unchanged.trip, '2026-04-01')).toEqual(['東京站', '銀座']);
  });

  it('目標日中間的選取景點會被移到該日尾端並計入 changed', () => {
    const trip = makeTrip();
    const poolA = addPoolPlace(trip, '候選A');
    const base = assignPlacesToDate(trip, [poolA.id], '2026-04-01').trip;
    const ginza = base.segments[0]!.places.find((p) => p.name === '銀座')!;
    const moved = assignPlacesToDate(base, [ginza.id], '2026-04-01', new Date('2026-05-01T00:00:00Z'));
    expect(moved.changed).toBe(1);
    expect(dayNames(moved.trip, '2026-04-01')).toEqual(['東京站', '候選A', '銀座']);
    expect(dayOrders(moved.trip, '2026-04-01')).toEqual([1, 2, 3]);
    expect(moved.trip.updatedAt).toBe('2026-05-01T00:00:00.000Z');
  });

  it('批次移回候選池：清空日期與 order、來源日重編；已在候選池 changed=0', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const tokyo = seg.places.find((p) => p.name === '東京站')!;
    const ginza = seg.places.find((p) => p.name === '銀座')!;
    const before = structuredClone(trip);
    const { trip: updated, changed } = assignPlacesToDate(trip, [tokyo.id, ginza.id], null);
    expect(changed).toBe(2);
    expect(dayNames(updated, '2026-04-01')).toEqual([]);
    for (const id of [tokyo.id, ginza.id]) {
      expect(updated.segments[0]!.places.find((p) => p.id === id)).toMatchObject({
        assignedDate: null,
        order: null,
      });
    }
    expect(trip).toEqual(before);

    const again = assignPlacesToDate(updated, [ginza.id], null);
    expect(again.changed).toBe(0);
    expect(again.trip.updatedAt).toBe(updated.updatedAt);
  });

  it('批次分配：無效日期／不存在 id 拋錯、空 placeIds 回 changed=0', () => {
    const trip = makeTrip();
    const id = trip.segments[0]!.places[0]!.id;
    expect(() => assignPlacesToDate(trip, [id], '2026-04-05')).toThrow('日期不在該段排程日內');
    expect(() => assignPlacesToDate(trip, ['missing'], '2026-04-01')).toThrow('找不到景點');
    expect(() => assignPlacesToDate(trip, [id, 'missing'], null)).toThrow('找不到景點');
    const empty = assignPlacesToDate(trip, [], '2026-04-01');
    expect(empty.changed).toBe(0);
  });

  it('批次刪除：跨日＋候選池一起刪、重編剩餘 order、缺 id 拋錯、不 mutate 輸入', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const tokyo = seg.places.find((p) => p.name === '東京站')!;
    const ginza = seg.places.find((p) => p.name === '銀座')!;
    const poolA = addPoolPlace(trip, '候選A');
    const before = structuredClone(trip);
    const { trip: updated, removed } = removePlaces(
      trip,
      [tokyo.id, poolA.id],
      new Date('2026-06-01T00:00:00Z'),
    );
    expect(removed).toBe(2);
    expect(updated.segments[0]!.places.map((p) => p.name)).toEqual(['銀座']);
    expect(dayOrders(updated, '2026-04-01')).toEqual([1]);
    expect(updated.updatedAt).toBe('2026-06-01T00:00:00.000Z');
    expect(trip).toEqual(before);
    expect(() => removePlaces(trip, [ginza.id, 'missing'])).toThrow('找不到景點');
    const none = removePlaces(trip, []);
    expect(none.removed).toBe(0);
    expect(none.trip.updatedAt).toBe(trip.updatedAt);
  });
});

describe('尾段回程日排程', () => {
  it('尾段 endDate 可批次分配與拖曳移動；非尾段的 endDate 仍不可分配', () => {
    const trip = makeTrip();
    const seg1 = trip.segments[0]!;
    const seg2 = trip.segments[1]!;
    const p = createPlace({
      segmentId: seg2.id,
      name: '回程日景點',
      coord: { lat: 34.9875, lng: 135.7592 },
      assignedDate: null,
      order: null,
    });
    const firstPool = createPlace({
      segmentId: seg1.id,
      name: '非尾段候選',
      coord: { lat: 35.6812, lng: 139.7671 },
      assignedDate: null,
      order: null,
    });
    seg2.places.push(p);
    seg1.places.push(firstPool);

    expect(() => assignPlacesToDate(trip, [firstPool.id], '2026-04-04')).toThrow('日期不在該段排程日內');
    const assigned = assignPlacesToDate(trip, [p.id], '2026-04-05');
    expect(assigned.changed).toBe(1);
    expect(assigned.trip.segments[1]!.places.find((x) => x.id === p.id)).toMatchObject({
      assignedDate: '2026-04-05',
      order: 1,
    });

    const moved = movePlaceToPosition(assigned.trip, p.id, '2026-04-04', 1);
    expect(moved).not.toBeNull();
    expect(moved!.segments[1]!.places.find((x) => x.id === p.id)?.assignedDate).toBe('2026-04-04');
    expect(() => movePlaceToPosition(moved!, firstPool.id, '2026-04-04', 1)).toThrow(
      '日期不在該段排程日內',
    );
  });

  it('尾段 endDate 的建議分配會納入最近中心點', () => {
    const trip = makeTrip();
    const seg = trip.segments[1]!;
    const suggestion = suggestDayForPlace(trip, seg, { lat: 34.9858, lng: 135.7588 })!;
    expect(suggestion).not.toBeNull();
    expect(['2026-04-04', '2026-04-05']).toContain(suggestion.date);
  });
});
