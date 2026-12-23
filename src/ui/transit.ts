import { estimateTravelMinutes, haversineKm, isValidCoord } from '../check/geo';
import { addDays, isValidLocalDate, segmentScheduleDates } from '../model/dates';
import type { Coord, LocalDate, NavigationProvider, Place, Segment, Trip } from '../model/types';
import { navigationTransitUrl, normalizeNavigationProvider } from './navigation';

export type ActualField =
  | 'actualTravelFromAnchorMinutes'
  | 'actualTravelToAnchorMinutes'
  | 'actualTravelToNextMinutes';

export type TransitLegKind = 'fromAnchor' | 'between' | 'toAnchor';

export interface TransitLeg {
  /** `${date}:${kind}:${fromId}:${toId}` */
  key: string;
  kind: TransitLegKind;
  date: LocalDate;
  segmentId: string;
  fromLabel: string;
  toLabel: string;
  fromCoord: Coord;
  toCoord: Coord;
  distanceKm: number;
  /** 依直線距離與 4.5 規則算出的粗估分鐘數 */
  estimatedMinutes: number;
  /** 實際搭乘時間（分鐘）；null 代表未填 */
  actualMinutes: number | null;
  /** 檢查與合計採用的分鐘數（實填優先） */
  minutesUsed: number;
  /** true = 使用粗估 */
  isEstimate: boolean;
  /** 實填值存放位置（景點 id + 欄位） */
  placeId: string;
  field: ActualField;
  mapsUrl: string;
}

export function googleMapsTransitUrl(from: Coord, to: Coord): string {
  return navigationTransitUrl('google', from, to);
}

function actualOf(place: Place, field: ActualField): number | null {
  const value = place[field];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

export type DayAnchorKind = 'lodging' | 'previous-lodging' | 'dayTrip';

export interface DayAnchorInfo {
  coord: Coord;
  label: string;
  kind: DayAnchorKind;
  /** 日間起點若是前一晚不同住宿，標示為前日住宿 */
  isPreviousNight?: boolean;
}

export interface DayAnchors {
  start: DayAnchorInfo | null;
  end: DayAnchorInfo | null;
}

function sortedCoordPlaces(segment: Segment, date: LocalDate): Place[] {
  return segment.places
    .filter((p) => p.assignedDate === date && isValidCoord(p.coord))
    .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));
}

function previousNightLodging(trip: Trip, date: LocalDate, current: Segment): { coord: Coord; name: string } | null {
  const prevDate = addDays(date, -1);
  for (const segment of trip.segments) {
    const lodging = segment.lodging;
    if (!lodging || !isValidCoord(lodging.coord)) continue;
    if (current.lodging?.id === lodging.id) continue;
    if (!isValidLocalDate(lodging.checkIn) || !isValidLocalDate(lodging.checkOut)) continue;
    if (!(lodging.checkIn <= prevDate && prevDate < lodging.checkOut)) continue;
    return { coord: lodging.coord, name: lodging.name };
  }
  return null;
}

/**
 * 某段某日起終點錨點：
 * - 當日往返日：中心點同時作為起終點（中心座標無效則皆 null，不退回住宿）。
 * - 一般日：終點為當日住宿；起點預設同住宿，但若前一晚住不同住宿，且當日首景點離前日晚住宿
 *   比當日住宿更近（例如隔日跨區行程先玩前一日住宿周邊再移動），起點改用前日住宿，讓市區交通、
 *   C4／C7／C8 與行程估算都正確銜接。
 */
export function dayAnchors(trip: Trip, segment: Segment, date: LocalDate): DayAnchors {
  const dayTrip = segment.dayTrips.find((d) => d.date === date);
  if (dayTrip) {
    if (!isValidCoord(dayTrip.centerCoord)) return { start: null, end: null };
    const anchor: DayAnchorInfo = {
      coord: dayTrip.centerCoord,
      label: `當日往返中心「${dayTrip.centerName}」`,
      kind: 'dayTrip',
    };
    return { start: anchor, end: anchor };
  }
  const current: DayAnchorInfo | null =
    segment.lodging && isValidCoord(segment.lodging.coord)
      ? { coord: segment.lodging.coord, label: `住宿「${segment.lodging.name}」`, kind: 'lodging' }
      : null;
  const prev = previousNightLodging(trip, date, segment);
  if (!prev) return { start: current, end: current };
  const prevAnchor: DayAnchorInfo = {
    coord: prev.coord,
    label: `前日住宿「${prev.name}」`,
    kind: 'previous-lodging',
    isPreviousNight: true,
  };
  if (!current) return { start: prevAnchor, end: null };
  const first = sortedCoordPlaces(segment, date)[0];
  if (first) {
    const fromPrev = haversineKm(prev.coord, first.coord);
    const fromCurrent = haversineKm(current.coord, first.coord);
    if (fromPrev < fromCurrent - 1e-9) return { start: prevAnchor, end: current };
  }
  return { start: current, end: current };
}

/** 某座標最近的當日起／終點錨點（用於 C8 與步驟 5 每日景點距離標示） */
export function nearestDayAnchor(
  trip: Trip,
  segment: Segment,
  date: LocalDate,
  coord: Coord,
): { anchor: DayAnchorInfo; distanceKm: number } | null {
  if (!isValidCoord(coord)) return null;
  const { start, end } = dayAnchors(trip, segment, date);
  const anchors: DayAnchorInfo[] = [];
  for (const anchor of [start, end]) {
    if (anchor && !anchors.some((a) => a.kind === anchor.kind && a.label === anchor.label)) {
      anchors.push(anchor);
    }
  }
  let best: { anchor: DayAnchorInfo; distanceKm: number } | null = null;
  for (const anchor of anchors) {
    const distanceKm = haversineKm(anchor.coord, coord);
    if (!best || distanceKm < best.distanceKm - 1e-9) best = { anchor, distanceKm };
  }
  return best;
}

function makeLeg(
  params: Omit<TransitLeg, 'distanceKm' | 'estimatedMinutes' | 'minutesUsed' | 'isEstimate' | 'mapsUrl'>,
  provider: NavigationProvider,
): TransitLeg {
  const distanceKm = haversineKm(params.fromCoord, params.toCoord);
  const estimatedMinutes = estimateTravelMinutes(distanceKm);
  const minutesUsed = params.actualMinutes ?? estimatedMinutes;
  return {
    ...params,
    distanceKm,
    estimatedMinutes,
    minutesUsed,
    isEstimate: params.actualMinutes === null,
    mapsUrl: navigationTransitUrl(
      provider,
      params.fromCoord,
      params.toCoord,
      params.fromLabel,
      params.toLabel,
    ),
  };
}

/**
 * 列出某段某天的市區交通路段（依規格 4.5）：
 * 住宿／當日往返中心 → 當日首景點、相鄰景點之間、當日末景點 → 住宿／中心。
 * 只採直線距離粗估，不呼叫外部路徑規劃 API。
 */
export function buildDayTransitLegs(trip: Trip, segmentId: string, date: LocalDate): TransitLeg[] {
  const segment = trip.segments.find((s) => s.id === segmentId);
  if (!segment) return [];
  const places = segment.places
    .filter((p) => p.assignedDate === date && isValidCoord(p.coord))
    .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));
  if (places.length === 0) return [];

  const legs: TransitLeg[] = [];
  const { start: startAnchor, end: endAnchor } = dayAnchors(trip, segment, date);
  const first = places[0]!;
  const last = places[places.length - 1]!;
  const provider: NavigationProvider = normalizeNavigationProvider(trip.navigationProvider);

  if (startAnchor) {
    legs.push(
      makeLeg(
        {
          key: `${date}:fromAnchor:${first.id}`,
          kind: 'fromAnchor',
          date,
          segmentId,
          fromLabel: startAnchor.label,
          toLabel: first.name,
          fromCoord: startAnchor.coord,
          toCoord: first.coord,
          actualMinutes: actualOf(first, 'actualTravelFromAnchorMinutes'),
          placeId: first.id,
          field: 'actualTravelFromAnchorMinutes',
        },
        provider,
      ),
    );
  }

  for (let i = 0; i + 1 < places.length; i++) {
    const from = places[i]!;
    const to = places[i + 1]!;
    legs.push(
      makeLeg(
        {
          key: `${date}:between:${from.id}:${to.id}`,
          kind: 'between',
          date,
          segmentId,
          fromLabel: from.name,
          toLabel: to.name,
          fromCoord: from.coord,
          toCoord: to.coord,
          actualMinutes: actualOf(from, 'actualTravelToNextMinutes'),
          placeId: from.id,
          field: 'actualTravelToNextMinutes',
        },
        provider,
      ),
    );
  }

  if (endAnchor) {
    legs.push(
      makeLeg(
        {
          key: `${date}:toAnchor:${last.id}`,
          kind: 'toAnchor',
          date,
          segmentId,
          fromLabel: last.name,
          toLabel: endAnchor.label,
          fromCoord: last.coord,
          toCoord: endAnchor.coord,
          actualMinutes: actualOf(last, 'actualTravelToAnchorMinutes'),
          placeId: last.id,
          field: 'actualTravelToAnchorMinutes',
        },
        provider,
      ),
    );
  }

  return legs;
}

export interface TransitDaySummary {
  date: LocalDate;
  legCount: number;
  estimateCount: number;
  totalMinutes: number;
}

export function summarizeDayTransit(legs: TransitLeg[]): TransitDaySummary | null {
  if (legs.length === 0) return null;
  const first = legs[0]!;
  let totalMinutes = 0;
  let estimateCount = 0;
  for (const leg of legs) {
    totalMinutes += leg.minutesUsed;
    if (leg.isEstimate) estimateCount++;
  }
  return { date: first.date, legCount: legs.length, estimateCount, totalMinutes };
}

/** 某段所有排程日的交通路段 */
export function buildSegmentTransitDays(
  trip: Trip,
  segmentId: string,
): Array<{ date: LocalDate; legs: TransitLeg[]; summary: TransitDaySummary | null }> {
  const segment = trip.segments.find((s) => s.id === segmentId);
  if (!segment) return [];
  return segmentScheduleDates(trip, segment).map((date) => {
    const legs = buildDayTransitLegs(trip, segmentId, date);
    return { date, legs, summary: summarizeDayTransit(legs) };
  });
}

/** 寫回實際搭乘時間（分鐘）；空字串代表清除實填、回歸粗估 */
export function buildLegActualUpdate(
  trip: Trip,
  placeId: string,
  field: ActualField,
  actualMinutesText: string,
  now: Date = new Date(),
): Trip {
  const updated = structuredClone(trip);
  let target: Place | null = null;
  for (const segment of updated.segments) {
    const place = segment.places.find((p) => p.id === placeId);
    if (place) {
      target = place;
      break;
    }
  }
  if (!target) throw new Error('找不到景點');

  const text = actualMinutesText.trim();
  if (text === '') {
    target[field] = null;
  } else {
    const value = Number(text);
    if (!Number.isFinite(value) || value < 0) {
      throw new Error('實際搭乘時間必須是非負數字');
    }
    target[field] = value;
  }
  updated.updatedAt = now.toISOString();
  return updated;
}
