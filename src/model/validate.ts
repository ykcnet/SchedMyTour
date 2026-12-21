import { isValidLocalDate, isValidLocalDateTime, isValidTime, isValidTimeZone } from './dates';
import type { ExportFile } from './types';

export const SCHEMA_VERSION = '1.2';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CURRENCY_RE = /^[A-Z]{3}$/;
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const TRANSFER_MODES = ['plane', 'hsr', 'train', 'bus', 'metro', 'other'] as const;
const DAYTRIP_MODES = ['hsr', 'train', 'bus', 'metro', 'drive', 'other'] as const;
const NODE_TYPES = ['outbound', 'inter-segment', 'inbound', 'manual'] as const;

export interface ValidationSuccess {
  ok: true;
  file: ExportFile;
}

export interface ValidationFailure {
  ok: false;
  errors: string[];
}

export type ValidationResult = ValidationSuccess | ValidationFailure;

type AddError = (path: string, message: string) => void;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function isNonNegNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isPositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string';
}

function isOneOf<T extends string>(value: unknown, options: readonly T[]): value is T {
  return typeof value === 'string' && (options as readonly string[]).includes(value);
}

function compareVersions(a: string, b: string): number | null {
  if (!/^\d+(\.\d+)*$/.test(a) || !/^\d+(\.\d+)*$/.test(b)) return null;
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

function validateCoord(value: unknown, path: string, add: AddError): void {
  if (!isRecord(value)) {
    add(path, '必須是座標物件');
    return;
  }
  if (typeof value.lat !== 'number' || !Number.isFinite(value.lat) || value.lat < -90 || value.lat > 90) {
    add(`${path}.lat`, '必須是 −90 到 90 的有限數字');
  }
  if (typeof value.lng !== 'number' || !Number.isFinite(value.lng) || value.lng < -180 || value.lng > 180) {
    add(`${path}.lng`, '必須是 −180 到 180 的有限數字');
  }
}

function validateMoney(value: unknown, path: string, add: AddError): void {
  if (!isRecord(value)) {
    add(path, '必須是金額物件');
    return;
  }
  if (!isNonNegNumber(value.amount)) add(`${path}.amount`, '必須是非負有限數字');
  if (typeof value.currency !== 'string' || !CURRENCY_RE.test(value.currency)) {
    add(`${path}.currency`, '必須是 ISO 4217 三碼大寫幣別');
  }
}

function validateOpeningHours(value: unknown, path: string, add: AddError): void {
  if (!isRecord(value)) {
    add(path, '必須是物件');
    return;
  }
  for (const [key, rule] of Object.entries(value)) {
    const rulePath = `${path}.${key}`;
    if (!(WEEKDAYS as readonly string[]).includes(key)) {
      add(rulePath, '無效的星期鍵（僅接受 mon–sun）');
      continue;
    }
    if (!isRecord(rule)) {
      add(rulePath, '必須是物件');
      continue;
    }
    if (rule.closed === true) continue;
    if (rule.closed !== undefined && rule.closed !== false) {
      add(`${rulePath}.closed`, '必須是布林值');
      continue;
    }
    if (!Array.isArray(rule.intervals) || rule.intervals.length === 0) {
      add(`${rulePath}.intervals`, '必須是非空陣列');
      continue;
    }
    rule.intervals.forEach((interval, index) => {
      const p = `${rulePath}.intervals[${index}]`;
      if (!isRecord(interval)) {
        add(p, '必須是物件');
        return;
      }
      if (!isValidTime(interval.open)) add(`${p}.open`, '必須是 HH:mm');
      if (!isValidTime(interval.close)) add(`${p}.close`, '必須是 HH:mm');
      if (isValidTime(interval.open) && isValidTime(interval.close) && interval.open >= interval.close) {
        add(p, 'open 必須早於 close（不支援跨夜）');
      }
    });
  }
}

function validateUuid(value: unknown, path: string, add: AddError, seen: Set<string>): void {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    add(path, '必須是 UUID v4');
    return;
  }
  if (seen.has(value)) add(path, `id 重複：${value}`);
  seen.add(value);
}

function validateLodging(value: unknown, path: string, add: AddError, seen: Set<string>): void {
  if (!isRecord(value)) {
    add(path, '必須是物件');
    return;
  }
  validateUuid(value.id, `${path}.id`, add, seen);
  if (!isNonEmptyString(value.name)) add(`${path}.name`, '必填');
  validateCoord(value.coord, `${path}.coord`, add);
  if (!isValidLocalDate(value.checkIn)) add(`${path}.checkIn`, '必須是 YYYY-MM-DD');
  if (!isValidLocalDate(value.checkOut)) add(`${path}.checkOut`, '必須是 YYYY-MM-DD');
  if (
    isValidLocalDate(value.checkIn) &&
    isValidLocalDate(value.checkOut) &&
    value.checkOut < value.checkIn
  ) {
    add(path, '退房日期不得早於入住日期');
  }
  for (const key of ['address', 'phone', 'confirmationCode', 'notes'] as const) {
    if (!isOptionalString(value[key])) add(`${path}.${key}`, '必須是字串');
  }
  const pricing = value.pricing;
  if (pricing !== undefined && pricing !== null) {
    if (!isRecord(pricing)) {
      add(`${path}.pricing`, '必須是物件');
    } else {
      if (pricing.mode !== 'perNight' && pricing.mode !== 'total') {
        add(`${path}.pricing.mode`, '必須是 perNight 或 total');
      }
      if (!isNonNegNumber(pricing.amount)) add(`${path}.pricing.amount`, '必須是非負有限數字');
      if (typeof pricing.currency !== 'string' || !CURRENCY_RE.test(pricing.currency)) {
        add(`${path}.pricing.currency`, '必須是 ISO 4217 三碼大寫幣別');
      }
    }
  }
  const station = value.nearestStation;
  if (station !== undefined && station !== null) {
    if (!isRecord(station)) {
      add(`${path}.nearestStation`, '必須是物件');
    } else {
      if (!isNonEmptyString(station.name)) add(`${path}.nearestStation.name`, '必填');
      if (!isNonNegNumber(station.distanceKm)) {
        add(`${path}.nearestStation.distanceKm`, '必須是非負有限數字');
      }
      if (!isOneOf(station.kind, ['metro', 'rail', 'manual'] as const)) {
        add(`${path}.nearestStation.kind`, '必須是 metro、rail 或 manual');
      }
      if (station.coord !== undefined && station.coord !== null) {
        validateCoord(station.coord, `${path}.nearestStation.coord`, add);
      }
    }
  }
}

function validatePlace(value: unknown, path: string, add: AddError, segmentId: string, seen: Set<string>): void {
  if (!isRecord(value)) {
    add(path, '必須是物件');
    return;
  }
  validateUuid(value.id, `${path}.id`, add, seen);
  if (value.segmentId !== segmentId) add(`${path}.segmentId`, '必須與所屬段 id 一致');
  if (!isNonEmptyString(value.name)) add(`${path}.name`, '必填');
  validateCoord(value.coord, `${path}.coord`, add);

  if (value.assignedDate === undefined) add(`${path}.assignedDate`, '必填（未分配請填 null）');
  else if (value.assignedDate !== null && !isValidLocalDate(value.assignedDate)) {
    add(`${path}.assignedDate`, '必須是 YYYY-MM-DD 或 null');
  }
  if (value.order === undefined) add(`${path}.order`, '必填（未分配請填 null）');
  else if (value.order !== null && !(typeof value.order === 'number' && Number.isInteger(value.order) && value.order >= 1)) {
    add(`${path}.order`, '必須是 ≥ 1 的整數或 null');
  }
  if (value.assignedDate === null && value.order !== null) {
    add(`${path}.order`, '未分配景點的 order 必須為 null');
  }
  if (value.assignedDate !== null && value.assignedDate !== undefined && value.order === null) {
    add(`${path}.order`, '已分配景點必須填 order');
  }

  if (value.stayMinutes !== undefined && value.stayMinutes !== null && !isNonNegNumber(value.stayMinutes)) {
    add(`${path}.stayMinutes`, '必須是非負有限數字');
  }
  if (value.openingHours !== undefined && value.openingHours !== null) {
    validateOpeningHours(value.openingHours, `${path}.openingHours`, add);
  }
  if (value.lastEntry !== undefined && value.lastEntry !== null && !isValidTime(value.lastEntry)) {
    add(`${path}.lastEntry`, '必須是 HH:mm');
  }
  if (
    value.earliestArrivalTime !== undefined &&
    value.earliestArrivalTime !== null &&
    !isValidTime(value.earliestArrivalTime)
  ) {
    add(`${path}.earliestArrivalTime`, '必須是 HH:mm');
  }
  if (value.ticketPrice !== undefined && value.ticketPrice !== null) {
    validateMoney(value.ticketPrice, `${path}.ticketPrice`, add);
  }
  if (!isOptionalString(value.notes)) add(`${path}.notes`, '必須是字串');
  if (value.mustVisit !== undefined && typeof value.mustVisit !== 'boolean') {
    add(`${path}.mustVisit`, '必須是布林值');
  }
  if (value.tags !== undefined && (!Array.isArray(value.tags) || value.tags.some((t) => typeof t !== 'string'))) {
    add(`${path}.tags`, '必須是字串陣列');
  }
  if (value.source !== undefined && value.source !== 'ai-import') {
    add(`${path}.source`, '必須是 "ai-import" 或不填');
  }
  for (const key of ['actualTravelToNextMinutes', 'actualTravelFromAnchorMinutes', 'actualTravelToAnchorMinutes'] as const) {
    const v = value[key];
    if (v !== undefined && v !== null && !isNonNegNumber(v)) {
      add(`${path}.${key}`, '必須是非負有限數字');
    }
  }
}

function validateDayTrip(value: unknown, path: string, add: AddError, segmentId: string, seen: Set<string>): void {
  if (!isRecord(value)) {
    add(path, '必須是物件');
    return;
  }
  validateUuid(value.id, `${path}.id`, add, seen);
  if (value.segmentId !== segmentId) add(`${path}.segmentId`, '必須與所屬段 id 一致');
  if (!isValidLocalDate(value.date)) add(`${path}.date`, '必須是 YYYY-MM-DD');
  if (!isOneOf(value.mode, DAYTRIP_MODES)) add(`${path}.mode`, '必須是 hsr、train、bus、metro、drive 或 other');
  if (!isNonEmptyString(value.centerName)) add(`${path}.centerName`, '必填');
  validateCoord(value.centerCoord, `${path}.centerCoord`, add);
  if (value.radiusKm !== null && !isPositiveNumber(value.radiusKm)) {
    add(`${path}.radiusKm`, '必填（不限請填 null）；有值時必須是大於 0 的有限數字');
  }
  if (
    value.roundTripMinutes !== undefined &&
    value.roundTripMinutes !== null &&
    !isNonNegNumber(value.roundTripMinutes)
  ) {
    add(`${path}.roundTripMinutes`, '必須是非負有限數字');
  }
  if (!isOptionalString(value.notes)) add(`${path}.notes`, '必須是字串');
}

function validateSegment(
  value: unknown,
  path: string,
  add: AddError,
  seen: Set<string>,
  segmentIds: Set<string>,
): void {
  if (!isRecord(value)) {
    add(path, '必須是物件');
    return;
  }
  validateUuid(value.id, `${path}.id`, add, seen);
  if (typeof value.id === 'string') segmentIds.add(value.id);

  if (!isNonEmptyString(value.destinationName)) add(`${path}.destinationName`, '必填');
  if (!isValidLocalDate(value.startDate)) add(`${path}.startDate`, '必須是 YYYY-MM-DD');
  if (!isValidLocalDate(value.endDate)) add(`${path}.endDate`, '必須是 YYYY-MM-DD');
  if (
    isValidLocalDate(value.startDate) &&
    isValidLocalDate(value.endDate) &&
    value.startDate >= value.endDate
  ) {
    add(path, '段日期必須 startDate 早於 endDate');
  }
  if (!isValidTimeZone(value.timezone)) add(`${path}.timezone`, '必須是有效的 IANA 時區');
  if (
    value.lodgingBudgetPerNight !== undefined &&
    value.lodgingBudgetPerNight !== null
  ) {
    validateMoney(value.lodgingBudgetPerNight, `${path}.lodgingBudgetPerNight`, add);
  }
  if (value.placeRadiusKm !== null && !isPositiveNumber(value.placeRadiusKm)) {
    add(`${path}.placeRadiusKm`, '必填（不限請填 null）；有值時必須是大於 0 的有限數字');
  }

  if (value.lodging !== undefined && value.lodging !== null) {
    validateLodging(value.lodging, `${path}.lodging`, add, seen);
  }
  if (!Array.isArray(value.places)) {
    add(`${path}.places`, '必須是陣列');
  } else if (typeof value.id === 'string') {
    value.places.forEach((place, index) =>
      validatePlace(place, `${path}.places[${index}]`, add, value.id as string, seen),
    );
    // 同一天內的 order 必須由 1 起連續且不重複
    const ordersByDate = new Map<string, number[]>();
    for (const place of value.places) {
      if (!isRecord(place)) continue;
      if (typeof place.assignedDate !== 'string' || !isValidLocalDate(place.assignedDate)) continue;
      if (typeof place.order !== 'number' || !Number.isInteger(place.order) || place.order < 1) continue;
      const list = ordersByDate.get(place.assignedDate) ?? [];
      list.push(place.order);
      ordersByDate.set(place.assignedDate, list);
    }
    for (const [date, orders] of ordersByDate) {
      const sorted = [...orders].sort((a, b) => a - b);
      const sequential = sorted.every((order, index) => order === index + 1);
      if (!sequential) {
        add(`${path}.places`, `${date} 的景點 order 必須由 1 起連續且不重複`);
      }
    }
  }
  if (!Array.isArray(value.dayTrips)) {
    add(`${path}.dayTrips`, '必須是陣列');
  } else if (typeof value.id === 'string') {
    value.dayTrips.forEach((dayTrip, index) =>
      validateDayTrip(dayTrip, `${path}.dayTrips[${index}]`, add, value.id as string, seen),
    );
    const seenDates = new Set<string>();
    value.dayTrips.forEach((dayTrip, index) => {
      if (!isRecord(dayTrip) || !isValidLocalDate(dayTrip.date)) return;
      if (seenDates.has(dayTrip.date)) {
        add(`${path}.dayTrips[${index}].date`, `同一天只能有一筆當日往返設定：${dayTrip.date}`);
      }
      seenDates.add(dayTrip.date);
    });
  }
}

function validateTransfer(
  value: unknown,
  path: string,
  add: AddError,
  seen: Set<string>,
  segmentIds: Set<string>,
): void {
  if (!isRecord(value)) {
    add(path, '必須是物件');
    return;
  }
  validateUuid(value.id, `${path}.id`, add, seen);
  const nodeType = value.nodeType;
  if (!isOneOf(nodeType, NODE_TYPES)) {
    add(`${path}.nodeType`, '必須是 outbound、inter-segment、inbound 或 manual');
  } else {
    const from = value.fromSegmentId;
    const to = value.toSegmentId;
    if (from !== null && typeof from !== 'string') add(`${path}.fromSegmentId`, '必須是段 id 或 null');
    if (to !== null && typeof to !== 'string') add(`${path}.toSegmentId`, '必須是段 id 或 null');
    if (nodeType === 'manual' && from !== null) add(`${path}.fromSegmentId`, '手動交通節點的 fromSegmentId 必須為 null');
    if (nodeType === 'manual' && to !== null) add(`${path}.toSegmentId`, '手動交通節點的 toSegmentId 必須為 null');
    if (nodeType === 'outbound' && from !== null) add(`${path}.fromSegmentId`, '去程節點的 fromSegmentId 必須為 null');
    if (nodeType === 'outbound' && (typeof to !== 'string' || to === '')) {
      add(`${path}.toSegmentId`, '去程節點必須關聯第 1 段');
    }
    if (nodeType === 'inbound' && to !== null) add(`${path}.toSegmentId`, '回程節點的 toSegmentId 必須為 null');
    if (nodeType === 'inbound' && (typeof from !== 'string' || from === '')) {
      add(`${path}.fromSegmentId`, '回程節點必須關聯最後一段');
    }
    if (nodeType === 'inter-segment' && (typeof from !== 'string' || from === '' || typeof to !== 'string' || to === '')) {
      add(path, '段間節點必須同時關聯出發段與抵達段');
    }
    if (typeof from === 'string' && from !== '' && !segmentIds.has(from)) {
      add(`${path}.fromSegmentId`, `找不到對應的段：${from}`);
    }
    if (typeof to === 'string' && to !== '' && !segmentIds.has(to)) {
      add(`${path}.toSegmentId`, `找不到對應的段：${to}`);
    }
  }

  if (value.mode !== undefined && value.mode !== null && !isOneOf(value.mode, TRANSFER_MODES)) {
    add(`${path}.mode`, '必須是 plane、hsr、train、bus、metro、other 或 null');
  }
  if (!isNonEmptyString(value.originName)) add(`${path}.originName`, '必填');
  if (!isValidTimeZone(value.originTimezone)) add(`${path}.originTimezone`, '必須是有效的 IANA 時區');
  if (!isNonEmptyString(value.destinationName)) add(`${path}.destinationName`, '必填');
  if (!isValidTimeZone(value.destinationTimezone)) add(`${path}.destinationTimezone`, '必須是有效的 IANA 時區');

  for (const key of ['departure', 'arrival'] as const) {
    const v = value[key];
    if (v !== undefined && v !== null && !isValidLocalDateTime(v)) {
      add(`${path}.${key}`, '必須是 YYYY-MM-DDTHH:mm 或 null');
    }
  }
  for (const key of ['serviceNumber', 'bookingRef', 'originStation', 'destinationStation', 'notes'] as const) {
    if (!isOptionalString(value[key])) add(`${path}.${key}`, '必須是字串');
  }
  if (value.price !== undefined && value.price !== null) {
    validateMoney(value.price, `${path}.price`, add);
  }
}

function validateTrip(
  value: unknown,
  path: string,
  add: AddError,
  seenTripIds: Set<string>,
): void {
  if (!isRecord(value)) {
    add(path, '必須是物件');
    return;
  }
  validateUuid(value.id, `${path}.id`, add, seenTripIds);
  if (typeof value.updatedAt !== 'string' || Number.isNaN(Date.parse(value.updatedAt))) {
    add(`${path}.updatedAt`, '必須是有效的 ISO 8601 時間字串');
  }
  if (!isNonEmptyString(value.name)) add(`${path}.name`, '必填');

  if (!isRecord(value.origin)) {
    add(`${path}.origin`, '必須是物件');
  } else {
    if (!isNonEmptyString(value.origin.name)) add(`${path}.origin.name`, '必填');
    if (!isValidTimeZone(value.origin.timezone)) add(`${path}.origin.timezone`, '必須是有效的 IANA 時區');
    if (value.origin.coord !== undefined && value.origin.coord !== null) {
      validateCoord(value.origin.coord, `${path}.origin.coord`, add);
    }
  }

  if (!isValidLocalDate(value.startDate)) add(`${path}.startDate`, '必須是 YYYY-MM-DD');
  if (!isValidLocalDate(value.endDate)) add(`${path}.endDate`, '必須是 YYYY-MM-DD');
  if (
    isValidLocalDate(value.startDate) &&
    isValidLocalDate(value.endDate) &&
    value.startDate > value.endDate
  ) {
    add(path, '總日期區間 endDate 不得早於 startDate');
  }
  if (!(typeof value.travelers === 'number' && Number.isInteger(value.travelers) && value.travelers >= 1)) {
    add(`${path}.travelers`, '必須是正整數');
  }
  if (typeof value.primaryCurrency !== 'string' || !CURRENCY_RE.test(value.primaryCurrency)) {
    add(`${path}.primaryCurrency`, '必須是 ISO 4217 三碼大寫幣別');
  }

  if (!isRecord(value.exchangeRates)) {
    add(`${path}.exchangeRates`, '必須是物件');
  } else {
    for (const currency of Object.keys(value.exchangeRates)) {
      if (!CURRENCY_RE.test(currency)) {
        add(`${path}.exchangeRates.${currency}`, '幣別代碼必須是三碼大寫英文字母');
      }
      // 匯率值 0、負數或非數字依規格 3.7 視為未填，不阻擋匯入，由 C5 提示補填
    }
  }
  if (value.totalBudget !== undefined && value.totalBudget !== null && !isNonNegNumber(value.totalBudget)) {
    add(`${path}.totalBudget`, '必須是非負有限數字或 null');
  }
  if (value.dailyMaxMinutes !== undefined && value.dailyMaxMinutes !== null && !isPositiveNumber(value.dailyMaxMinutes)) {
    add(`${path}.dailyMaxMinutes`, '必須是大於 0 的有限數字（不限請填 null）');
  }
  if (value.dayStartTime !== undefined && !isValidTime(value.dayStartTime)) {
    add(`${path}.dayStartTime`, '必須是 HH:mm');
  }
  if (
    value.navigationProvider !== undefined &&
    !isOneOf(value.navigationProvider, ['google', 'amap', 'baidu'] as const)
  ) {
    add(`${path}.navigationProvider`, '必須是 google、amap 或 baidu');
  }

  const seenEntityIds = new Set<string>();
  const segmentIds = new Set<string>();
  const segments = value.segments;
  if (!Array.isArray(segments)) {
    add(`${path}.segments`, '必須是陣列');
  } else {
    segments.forEach((segment, index) =>
      validateSegment(segment, `${path}.segments[${index}]`, add, seenEntityIds, segmentIds),
    );
    if (
      isValidLocalDate(value.startDate) &&
      isValidLocalDate(value.endDate) &&
      value.startDate === value.endDate &&
      segments.length > 0
    ) {
      add(`${path}.segments`, '單日行程不得建立段');
    } else if (
      isValidLocalDate(value.startDate) &&
      isValidLocalDate(value.endDate) &&
      value.startDate < value.endDate &&
      segments.length > 0
    ) {
      // 有段時檢查段區間是否連續且恰好覆蓋 [startDate, endDate)
      const dated: Array<{ startDate: string; endDate: string }> = [];
      let allValid = true;
      for (const segment of segments) {
        if (
          isRecord(segment) &&
          isValidLocalDate(segment.startDate) &&
          isValidLocalDate(segment.endDate) &&
          segment.startDate < segment.endDate
        ) {
          dated.push({ startDate: segment.startDate, endDate: segment.endDate });
        } else {
          allValid = false;
          break;
        }
      }
      if (allValid) {
        dated.sort((a, b) => a.startDate.localeCompare(b.startDate));
        if (dated[0]!.startDate !== value.startDate) {
          add(`${path}.segments`, '第 1 段起始日必須等於行程起始日');
        }
        if (dated[dated.length - 1]!.endDate !== value.endDate) {
          add(`${path}.segments`, '最後一段結束日必須等於行程結束日');
        }
        for (let i = 0; i + 1 < dated.length; i++) {
          const a = dated[i]!;
          const b = dated[i + 1]!;
          if (a.endDate < b.startDate) {
            add(`${path}.segments`, `段之間有日期缺口（${a.endDate} → ${b.startDate}）`);
          } else if (a.endDate > b.startDate) {
            add(`${path}.segments`, `段之間日期重疊（${b.startDate}–${a.endDate}）`);
          }
        }
      }
    }
  }

  if (!Array.isArray(value.transfers)) {
    add(`${path}.transfers`, '必須是陣列');
  } else {
    value.transfers.forEach((transfer, index) =>
      validateTransfer(transfer, `${path}.transfers[${index}]`, add, seenEntityIds, segmentIds),
    );
    if (
      isValidLocalDate(value.startDate) &&
      isValidLocalDate(value.endDate) &&
      value.startDate !== value.endDate &&
      value.transfers.some((t) => isRecord(t) && t.nodeType === 'manual')
    ) {
      add(`${path}.transfers`, '非單日行程不得使用 manual 手動交通（僅限單日行程）');
    }
  }
}

export function validateExportFile(data: unknown): ValidationResult {
  const errors: string[] = [];
  const add: AddError = (path, message) => {
    errors.push(`${path}：${message}`);
  };

  if (!isRecord(data)) {
    return { ok: false, errors: ['根物件：必須是 JSON 物件'] };
  }

  const version = data.schemaVersion;
  if (typeof version !== 'string' || version.trim() === '') {
    add('schemaVersion', '缺少版本號');
  } else if (version !== SCHEMA_VERSION) {
    const cmp = compareVersions(version, SCHEMA_VERSION);
    if (cmp !== null && cmp > 0) {
      add('schemaVersion', `版本 ${version} 較目前支援的 ${SCHEMA_VERSION} 新，請更新 App 後再匯入`);
    } else {
      add('schemaVersion', `不支援的版本 ${version}（目前僅支援 ${SCHEMA_VERSION}）`);
    }
  }
  if (typeof data.exportedAt !== 'string' || Number.isNaN(Date.parse(data.exportedAt))) {
    add('exportedAt', '必須是有效的 ISO 8601 時間字串');
  }
  if (!Array.isArray(data.trips)) {
    add('trips', '必須是陣列');
    return { ok: false, errors };
  }

  const seenTripIds = new Set<string>();
  data.trips.forEach((trip, index) => validateTrip(trip, `trips[${index}]`, add, seenTripIds));

  return errors.length === 0 ? { ok: true, file: data as unknown as ExportFile } : { ok: false, errors };
}

export function parseExportJson(text: string): ValidationResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      errors: [`JSON 格式錯誤：${error instanceof Error ? error.message : String(error)}`],
    };
  }
  return validateExportFile(data);
}
