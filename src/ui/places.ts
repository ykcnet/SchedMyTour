import { haversineKm, isValidCoord } from '../check/engine';
import { isSegmentScheduleDate, isValidTime, segmentScheduleDates } from '../model/dates';
import { createPlace } from '../model/factories';
import { normalizeTags, parseTagsText } from '../model/tags';
import type {
  Coord,
  DayHours,
  LocalDate,
  OpeningHours,
  Place,
  Segment,
  Trip,
  Weekday,
} from '../model/types';

const WEEKDAYS: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const WEEKDAY_LABELS: Record<Weekday, string> = {
  mon: '一',
  tue: '二',
  wed: '三',
  thu: '四',
  fri: '五',
  sat: '六',
  sun: '日',
};

export function weekdayLabel(date: LocalDate): string {
  const [y, m, d] = date.split('-').map(Number);
  const index = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
  const map = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as Weekday[];
  return WEEKDAY_LABELS[map[index]!];
}

// ---------- 結構化開放時間的文字格式 ----------

export interface ParsedOpeningHours {
  openingHours: OpeningHours | null;
  errors: string[];
}

function parseDaySpec(spec: string): Weekday[] | null {
  const days: Weekday[] = [];
  for (const part of spec.split(',')) {
    const token = part.trim().toLowerCase();
    if (token === '') return null;
    const range = /^([a-z]{3})\s*[-~]\s*([a-z]{3})$/.exec(token);
    if (range) {
      const start = WEEKDAYS.indexOf(range[1] as Weekday);
      const end = WEEKDAYS.indexOf(range[2] as Weekday);
      if (start === -1 || end === -1 || start > end) return null;
      for (let i = start; i <= end; i++) days.push(WEEKDAYS[i]!);
    } else {
      if (!WEEKDAYS.includes(token as Weekday)) return null;
      days.push(token as Weekday);
    }
  }
  return days;
}

/**
 * 解析開放時間文字：每行 `<星期> <時段>`
 * - 星期：`mon`、`mon-fri`、`mon,wed,fri`
 * - 時段：`09:00-21:00`、多段以逗號分隔 `09:00-12:00,13:00-17:00`，或 `closed`（公休）
 */
export function parseOpeningHoursText(text: string): ParsedOpeningHours {
  const errors: string[] = [];
  const hours: OpeningHours = {};
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (line === '') return;
    const lineNo = index + 1;
    const match = /^(\S+)\s+(.+)$/.exec(line);
    if (!match) {
      errors.push(`開放時間第 ${lineNo} 行格式錯誤（範例：mon-fri 09:00-21:00）`);
      return;
    }
    const days = parseDaySpec(match[1]!);
    if (!days) {
      errors.push(`開放時間第 ${lineNo} 行的星期格式無效：${match[1]}`);
      return;
    }
    const rest = match[2]!.trim();
    if (rest.toLowerCase() === 'closed' || rest === '公休') {
      const rule: DayHours = { closed: true };
      for (const day of days) hours[day] = rule;
      return;
    }
    const intervals: Array<{ open: string; close: string }> = [];
    for (const part of rest.split(/[,，]/)) {
      const intervalMatch = /^([0-2]\d:[0-5]\d)\s*[-~–]\s*([0-2]\d:[0-5]\d)$/.exec(part.trim());
      if (!intervalMatch || !isValidTime(intervalMatch[1]) || !isValidTime(intervalMatch[2])) {
        errors.push(`開放時間第 ${lineNo} 行時段格式錯誤：${part.trim()}`);
        return;
      }
      if (intervalMatch[1]! >= intervalMatch[2]!) {
        errors.push(`開放時間第 ${lineNo} 行 open 必須早於 close（不支援跨夜）`);
        return;
      }
      intervals.push({ open: intervalMatch[1]!, close: intervalMatch[2]! });
    }
    const rule: DayHours = { intervals };
    for (const day of days) hours[day] = rule;
  });
  return {
    openingHours: Object.keys(hours).length > 0 ? hours : null,
    errors,
  };
}

export function formatOpeningHoursText(hours: OpeningHours | null | undefined): string {
  if (!hours) return '';
  const lines: string[] = [];
  for (const day of WEEKDAYS) {
    const rule = hours[day];
    if (!rule) continue;
    if ('closed' in rule && rule.closed === true) lines.push(`${day} closed`);
    else if ('intervals' in rule) {
      lines.push(`${day} ${rule.intervals.map((i) => `${i.open}-${i.close}`).join(',')}`);
    }
  }
  return lines.join('\n');
}

// ---------- 景點表單 ----------

export interface PlaceFormInput {
  name: string;
  lat: string;
  lng: string;
  stayMinutes: string;
  mustVisit: boolean;
  tags: string;
  ticketAmount: string;
  ticketCurrency: string;
  openingHoursText: string;
  lastEntry: string;
  earliestArrivalTime: string;
  notes: string;
}

function parseCoord(latText: string, lngText: string): Coord {
  const lat = Number(latText);
  const lng = Number(lngText);
  if (latText.trim() === '' || lngText.trim() === '' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new Error('座標必須是有效數字');
  }
  if (lat < -90 || lat > 90) throw new Error('緯度必須介於 -90 到 90');
  if (lng < -180 || lng > 180) throw new Error('經度必須介於 -180 到 180');
  return { lat, lng };
}

/** 新增（placeId === null）或更新景點；更新時保留分配日期、順序與實填交通時間 */
export function buildPlaceUpsert(
  trip: Trip,
  segmentId: string,
  placeId: string | null,
  input: PlaceFormInput,
  now: Date = new Date(),
): Trip {
  const segment = trip.segments.find((s) => s.id === segmentId);
  if (!segment) throw new Error('找不到對應的段');

  const clean = (value: string): string => value.trim();
  const name = clean(input.name);
  if (name === '') throw new Error('景點名稱必填');
  const coord = parseCoord(clean(input.lat), clean(input.lng));

  const stayText = clean(input.stayMinutes);
  let stayMinutes: number | null = null;
  if (stayText !== '') {
    const value = Number(stayText);
    if (!Number.isFinite(value) || value < 0) throw new Error('停留時間必須是非負數字');
    stayMinutes = value;
  }

  const tags = parseTagsText(clean(input.tags));

  const ticketText = clean(input.ticketAmount);
  let ticketPrice: Place['ticketPrice'] = null;
  if (ticketText !== '') {
    const amount = Number(ticketText);
    if (!Number.isFinite(amount) || amount < 0) throw new Error('門票金額必須是非負數字');
    ticketPrice = { amount, currency: clean(input.ticketCurrency).toUpperCase() };
  }

  const parsedHours = parseOpeningHoursText(input.openingHoursText);
  if (parsedHours.errors.length > 0) throw new Error(parsedHours.errors.join('；'));

  const lastEntryText = clean(input.lastEntry);
  if (lastEntryText !== '' && !isValidTime(lastEntryText)) {
    throw new Error('最後入場時間格式必須是 HH:mm');
  }

  const earliestArrivalText = clean(input.earliestArrivalTime);
  if (earliestArrivalText !== '' && !isValidTime(earliestArrivalText)) {
    throw new Error('最早抵達時間格式必須是 HH:mm');
  }

  const existing = placeId !== null ? segment.places.find((p) => p.id === placeId) : undefined;
  if (placeId !== null && !existing) throw new Error('找不到景點');

  const updatedTrip = structuredClone(trip);
  const targetSegment = updatedTrip.segments.find((s) => s.id === segmentId)!;

  const base: Place =
    existing !== undefined
      ? targetSegment.places.find((p) => p.id === placeId)!
      : createPlace({ segmentId, name, coord });

  Object.assign(base, {
    name,
    coord,
    stayMinutes,
    mustVisit: input.mustVisit,
    tags,
    ticketPrice,
    openingHours: parsedHours.openingHours,
    lastEntry: lastEntryText === '' ? null : lastEntryText,
    earliestArrivalTime: earliestArrivalText === '' ? null : earliestArrivalText,
    notes: clean(input.notes),
  });

  if (existing === undefined) targetSegment.places.push(base);
  updatedTrip.updatedAt = now.toISOString();
  return updatedTrip;
}

/**
 * 對多個景點批次加入／移除標籤。回傳新 trip 與「實際變更的景點數」；不 mutate 輸入。
 * - tagsText 以 parseTagsText 解析；空陣列拋錯。
 * - placeIds 去重；任一 id 不存在於行程景點中即拋「找不到景點」。
 * - add：依現有順序＋新標籤去重，只有實際新增至少一個標籤的景點計入 changed。
 * - remove：trim 後完全相符才移除，空結果保留 tags: []；實際移除者計入 changed。
 * - changed > 0 才更新 updatedAt；changed === 0 時內容與 updatedAt 不變（呼叫端以 changed 判斷不存檔）。
 */
export function applyTagsToPlaces(
  trip: Trip,
  placeIds: string[],
  tagsText: string,
  mode: 'add' | 'remove',
  now: Date = new Date(),
): { trip: Trip; changed: number } {
  const tags = parseTagsText(tagsText);
  if (tags.length === 0) throw new Error('請輸入要加入或移除的標籤');

  const ids = [...new Set(placeIds)];
  const updated = structuredClone(trip);
  const allIds = new Set(updated.segments.flatMap((s) => s.places.map((p) => p.id)));
  for (const id of ids) {
    if (!allIds.has(id)) throw new Error('找不到景點');
  }
  const idSet = new Set(ids);

  let changed = 0;
  for (const segment of updated.segments) {
    for (const place of segment.places) {
      if (!idSet.has(place.id)) continue;
      const current = place.tags ?? [];
      if (mode === 'add') {
        const existing = new Set(normalizeTags(current));
        if (!tags.some((tag) => !existing.has(tag))) continue;
        place.tags = normalizeTags([...current, ...tags]);
        changed++;
      } else {
        const tagSet = new Set(tags);
        const normalized = normalizeTags(current);
        const next = normalized.filter((tag) => !tagSet.has(tag));
        if (next.length === normalized.length) continue;
        place.tags = normalizeTags(next);
        changed++;
      }
    }
  }

  if (changed > 0) updated.updatedAt = now.toISOString();
  return { trip: updated, changed };
}

/**
 * 批次把景點分配到指定日期（date 非 null：接在該日既有景點後，順序沿用 segment.places 原順序）
 * 或移回候選池（date = null）；只 clone 不 mutate 輸入，changed 為實際改變日期或順序的景點數。
 */
export function assignPlacesToDate(
  trip: Trip,
  placeIds: string[],
  date: LocalDate | null,
  now: Date = new Date(),
): { trip: Trip; changed: number } {
  const ids = [...new Set(placeIds)];
  const updated = structuredClone(trip);
  if (ids.length === 0) return { trip: updated, changed: 0 };
  const allIds = new Set(updated.segments.flatMap((s) => s.places.map((p) => p.id)));
  for (const id of ids) {
    if (!allIds.has(id)) throw new Error('找不到景點');
  }
  const idSet = new Set(ids);
  let changed = 0;

  for (const segment of updated.segments) {
    const selected = segment.places.filter((p) => idSet.has(p.id));
    if (selected.length === 0) continue;
    if (date !== null) {
      if (!isSegmentScheduleDate(updated, segment, date)) throw new Error('日期不在該段排程日內');
    }
    const before = new Map(
      selected.map((p) => [p.id, { assignedDate: p.assignedDate, order: p.order }] as const),
    );
    if (date === null) {
      for (const place of selected) {
        place.assignedDate = null;
        place.order = null;
      }
    } else {
      const kept = segment.places
        .filter((p) => !idSet.has(p.id) && p.assignedDate === date)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      let nextOrder = kept.reduce((max, p) => Math.max(max, p.order ?? 0), 0) + 1;
      for (const place of selected) {
        place.assignedDate = date;
        place.order = nextOrder;
        nextOrder++;
      }
    }
    normalizeOrders(segment.places);
    for (const place of selected) {
      const old = before.get(place.id)!;
      if (old.assignedDate !== place.assignedDate || old.order !== place.order) changed++;
    }
  }

  if (changed > 0) updated.updatedAt = now.toISOString();
  return { trip: updated, changed };
}

/** 批次刪除景點；任一 id 不存在拋錯，只 clone 不 mutate 輸入，回傳實際刪除數量 */
export function removePlaces(
  trip: Trip,
  placeIds: string[],
  now: Date = new Date(),
): { trip: Trip; removed: number } {
  const ids = [...new Set(placeIds)];
  const updated = structuredClone(trip);
  if (ids.length === 0) return { trip: updated, removed: 0 };
  const idSet = new Set(ids);
  const allIds = new Set(updated.segments.flatMap((s) => s.places.map((p) => p.id)));
  for (const id of ids) {
    if (!allIds.has(id)) throw new Error('找不到景點');
  }
  let removed = 0;
  for (const segment of updated.segments) {
    const beforeLength = segment.places.length;
    if (beforeLength === 0) continue;
    segment.places = segment.places.filter((p) => !idSet.has(p.id));
    if (segment.places.length !== beforeLength) {
      removed += beforeLength - segment.places.length;
      normalizeOrders(segment.places);
    }
  }
  if (removed > 0) updated.updatedAt = now.toISOString();
  return { trip: updated, removed };
}

/** 刪除景點並重排同一天順序 */
export function removePlace(trip: Trip, placeId: string, now: Date = new Date()): Trip {
  const updated = structuredClone(trip);
  for (const segment of updated.segments) {
    const index = segment.places.findIndex((p) => p.id === placeId);
    if (index === -1) continue;
    segment.places.splice(index, 1);
    normalizeOrders(segment.places);
    updated.updatedAt = now.toISOString();
    return updated;
  }
  throw new Error('找不到景點');
}

// ---------- 每日分配、順序與分群建議 ----------

function normalizeOrders(places: Place[]): void {
  const byDate = new Map<string, Place[]>();
  for (const place of places) {
    if (place.assignedDate === null) continue;
    const list = byDate.get(place.assignedDate) ?? [];
    list.push(place);
    byDate.set(place.assignedDate, list);
  }
  for (const list of byDate.values()) {
    list.sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));
    list.forEach((place, index) => {
      place.order = index + 1;
    });
  }
}

function findPlaceLocation(trip: Trip, placeId: string): { segment: Segment; place: Place } {
  for (const segment of trip.segments) {
    const place = segment.places.find((p) => p.id === placeId);
    if (place) return { segment, place };
  }
  throw new Error('找不到景點');
}

/** 將景點移到指定日期（排在該日最後）或移回候選池（date = null） */
export function movePlaceToDay(
  trip: Trip,
  placeId: string,
  date: LocalDate | null,
  now: Date = new Date(),
): Trip {
  const updated = structuredClone(trip);
  const { segment, place } = findPlaceLocation(updated, placeId);
  if (date !== null) {
    if (!isSegmentScheduleDate(updated, segment, date)) throw new Error('日期不在該段排程日內');
    const siblings = segment.places.filter((p) => p.id !== placeId && p.assignedDate === date);
    const maxOrder = siblings.reduce((max, p) => Math.max(max, p.order ?? 0), 0);
    place.assignedDate = date;
    place.order = maxOrder + 1;
  } else {
    place.assignedDate = null;
    place.order = null;
  }
  normalizeOrders(segment.places);
  updated.updatedAt = now.toISOString();
  return updated;
}

/** 在同一天內上移／下移一個位置 */
export function reorderPlace(
  trip: Trip,
  placeId: string,
  direction: -1 | 1,
  now: Date = new Date(),
): Trip {
  const updated = structuredClone(trip);
  const { segment, place } = findPlaceLocation(updated, placeId);
  if (place.assignedDate === null) return updated;
  const sameDay = segment.places
    .filter((p) => p.assignedDate === place.assignedDate)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const index = sameDay.findIndex((p) => p.id === placeId);
  const swapIndex = index + direction;
  if (index === -1 || swapIndex < 0 || swapIndex >= sameDay.length) return updated;
  const other = sameDay[swapIndex]!;
  const placeOrder = place.order ?? index + 1;
  const otherOrder = other.order ?? swapIndex + 1;
  place.order = otherOrder;
  other.order = placeOrder;
  normalizeOrders(segment.places);
  updated.updatedAt = now.toISOString();
  return updated;
}

/**
 * 把景點移到目標日的指定位置，或移回候選池（targetDate = null）。
 * - targetDate 非 null 時必須落在該景點所屬段的排程日內，否則拋錯。
 * - targetIndex 是「目標日排除自己後的插入位置 0..n」，超出範圍 clamp。
 * - 同日在原位（或等效位置）視為無變更，回傳 null 讓呼叫端不存檔。
 * - 由候選池（assignedDate = null）拖到某日指定位置也支援。
 * - 不 mutate 輸入 trip。
 */
export function movePlaceToPosition(
  trip: Trip,
  placeId: string,
  targetDate: LocalDate | null,
  targetIndex: number,
  now: Date = new Date(),
): Trip | null {
  const updated = structuredClone(trip);
  const { segment, place } = findPlaceLocation(updated, placeId);

  if (targetDate === null) {
    if (place.assignedDate === null) return null; // 已在候選池
    place.assignedDate = null;
    place.order = null;
    normalizeOrders(segment.places);
    updated.updatedAt = now.toISOString();
    return updated;
  }

  if (!isSegmentScheduleDate(updated, segment, targetDate)) throw new Error('日期不在該段排程日內');

  const byDate = (date: string): Place[] =>
    segment.places
      .filter((p) => p.assignedDate === date)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const targetSiblings = byDate(targetDate).filter((p) => p.id !== placeId);
  // Number.isFinite 先擋 NaN（Math.trunc(NaN) 仍是 NaN 會讓後面索引讀取爆掉）
  const safeIndex = Number.isFinite(targetIndex) ? Math.trunc(targetIndex) : 0;
  const index = Math.max(0, Math.min(safeIndex, targetSiblings.length));

  if (place.assignedDate === targetDate) {
    const currentIndex = byDate(targetDate).findIndex((p) => p.id === placeId);
    if (index === currentIndex) return null; // 同位置（或等效）→ 無變更
  }

  place.assignedDate = targetDate;
  // 給一個落在相鄰 sibling order 之間的 order，讓 normalizeOrders 排進正確位置
  if (targetSiblings.length === 0) {
    place.order = 1;
  } else if (index <= 0) {
    place.order = (targetSiblings[0]!.order ?? 1) - 0.5;
  } else if (index >= targetSiblings.length) {
    place.order = (targetSiblings[targetSiblings.length - 1]!.order ?? 1) + 0.5;
  } else {
    place.order = ((targetSiblings[index - 1]!.order ?? 0) + (targetSiblings[index]!.order ?? 0)) / 2;
  }
  normalizeOrders(segment.places);
  updated.updatedAt = now.toISOString();
  return updated;
}

export interface DayAnchor {
  coord: Coord;
  label: string;
  isDayTrip: boolean;
  dayTripId?: string;
}

/** 某一天採用的中心點：當日往返中心點優先，否則住宿點 */
export function dayAnchor(segment: Segment, date: LocalDate | null): DayAnchor | null {
  if (date !== null) {
    const dayTrip = segment.dayTrips.find((d) => d.date === date);
    if (dayTrip) {
      if (!isValidCoord(dayTrip.centerCoord)) return null;
      return {
        coord: dayTrip.centerCoord,
        label: `當日往返中心「${dayTrip.centerName}」`,
        isDayTrip: true,
        dayTripId: dayTrip.id,
      };
    }
  }
  if (segment.lodging && isValidCoord(segment.lodging.coord)) {
    return { coord: segment.lodging.coord, label: `住宿「${segment.lodging.name}」`, isDayTrip: false };
  }
  return null;
}

export function distanceToAnchor(
  segment: Segment,
  date: LocalDate | null,
  coord: Coord,
): number | null {
  const anchor = dayAnchor(segment, date);
  if (!anchor || !isValidCoord(coord)) return null;
  return haversineKm(anchor.coord, coord);
}

export interface SuggestedDay {
  date: LocalDate;
  label: string;
  distanceKm: number;
}

/** 找距離景點最近的排程日（含當日往返中心點），作為分群／分配參考 */
export function suggestDayForPlace(trip: Trip, segment: Segment, coord: Coord): SuggestedDay | null {
  if (!isValidCoord(coord)) return null;
  let best: SuggestedDay | null = null;
  for (const date of segmentScheduleDates(trip, segment)) {
    const anchor = dayAnchor(segment, date);
    if (!anchor) continue;
    const distanceKm = haversineKm(anchor.coord, coord);
    if (!best || distanceKm < best.distanceKm - 1e-9) {
      best = { date, label: anchor.label, distanceKm };
    }
  }
  return best;
}

/**
 * 分群建議分配：把所有未分配且座標有效的景點分配到「最近的排程日中心點」，
 * 必去景點優先處理；每天已配置的景點順序不動，新景點以「從最後一個既有景點出發的最近鄰居」排序接在後面。
 */
export function applyAssignmentSuggestion(
  trip: Trip,
  segmentId: string,
  now: Date = new Date(),
): { trip: Trip; assigned: number } {
  const updated = structuredClone(trip);
  const segment = updated.segments.find((s) => s.id === segmentId);
  if (!segment) throw new Error('找不到對應的段');

  const dates = segmentScheduleDates(updated, segment);
  const anchors = dates
    .map((date) => ({ date, anchor: dayAnchor(segment, date) }))
    .filter((entry): entry is { date: LocalDate; anchor: DayAnchor } => entry.anchor !== null);
  if (anchors.length === 0) return { trip: updated, assigned: 0 };

  const unassigned = segment.places
    .filter((p) => p.assignedDate === null && isValidCoord(p.coord))
    .sort(
      (a, b) =>
        Number(Boolean(b.mustVisit)) - Number(Boolean(a.mustVisit)) || a.name.localeCompare(b.name),
    );
  if (unassigned.length === 0) return { trip: updated, assigned: 0 };

  const newByDate = new Map<string, Place[]>();
  for (const date of dates) newByDate.set(date, []);

  for (const place of unassigned) {
    let bestDate = anchors[0]!.date;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const { date, anchor } of anchors) {
      const distance = haversineKm(anchor.coord, place.coord);
      if (distance < bestDistance - 1e-9) {
        bestDistance = distance;
        bestDate = date;
      }
    }
    newByDate.get(bestDate)!.push(place);
  }

  for (const [date, fresh] of newByDate) {
    if (fresh.length === 0) continue;
    const anchor = dayAnchor(segment, date)!;
    const existing = segment.places
      .filter((p) => p.assignedDate === date)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    let cursor: Coord = existing.length > 0 && isValidCoord(existing[existing.length - 1]!.coord)
      ? existing[existing.length - 1]!.coord
      : anchor.coord;
    let nextOrder = existing.reduce((max, p) => Math.max(max, p.order ?? 0), 0) + 1;
    const remaining = [...fresh];
    while (remaining.length > 0) {
      let bestIndex = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      remaining.forEach((place, index) => {
        const distance = haversineKm(cursor, place.coord);
        if (distance < bestDistance - 1e-9) {
          bestDistance = distance;
          bestIndex = index;
        }
      });
      const [chosen] = remaining.splice(bestIndex, 1);
      chosen!.assignedDate = date;
      chosen!.order = nextOrder++;
      cursor = chosen!.coord;
    }
  }

  normalizeOrders(segment.places);
  updated.updatedAt = now.toISOString();
  return { trip: updated, assigned: unassigned.length };
}
