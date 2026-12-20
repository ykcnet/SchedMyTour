import { isValidTime, minutesOfTime, segmentScheduleDates } from '../model/dates';
import { DEFAULT_DAY_START_TIME } from '../model/factories';
import type { Coord, DayTrip, Lodging, Place, Segment, Trip } from '../model/types';
import { weekdayLabel } from './places';
import { buildDayTransitLegs, type TransitLeg } from './transit';

export interface ItineraryPlace {
  place: Place;
  /** 從當日 startTime 起算並累加交通與停留時間的預估抵達分鐘數（0 起算） */
  arrivalMinutes: number | null;
  leaveMinutes: number | null;
}

export interface ItineraryDay {
  date: string;
  weekday: string;
  segment: Segment;
  dayTrip: DayTrip | null;
  anchorLabel: string | null;
  places: ItineraryPlace[];
  legs: TransitLeg[];
  transitMinutes: number;
  estimateLegCount: number;
  /** 當晚住宿（checkIn <= date < checkOut） */
  lodging: Lodging | null;
}

function sortedSegments(trip: Trip): Segment[] {
  return [...trip.segments].sort((a, b) => a.startDate.localeCompare(b.startDate));
}

export function googleMapsPlaceUrl(coord: Coord): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${coord.lat},${coord.lng}`)}`;
}

/** 以文字查詢（機場、港口、車站等沒有座標的地點）開啟 Google Maps */
export function googleMapsQueryUrl(query: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

/**
 * 建立步驟 8 離線每日行程檢視的資料模型：
 * 每日景點順序、預估抵達／離開時間、市區交通路段與當晚住宿。
 */
export function buildItineraryDays(trip: Trip): ItineraryDay[] {
  const days: ItineraryDay[] = [];
  const startTime = isValidTime(trip.dayStartTime) ? trip.dayStartTime : DEFAULT_DAY_START_TIME;
  const startMinutes = minutesOfTime(startTime);

  for (const segment of sortedSegments(trip)) {
    for (const date of segmentScheduleDates(trip, segment)) {
      const dayTrip = segment.dayTrips.find((d) => d.date === date) ?? null;
      const legs = buildDayTransitLegs(trip, segment.id, date);
      const places = segment.places
        .filter((p) => p.assignedDate === date)
        .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));

      const fromAnchor = legs.find((leg) => leg.kind === 'fromAnchor');
      const itineraryPlaces: ItineraryPlace[] = [];
      let cursor: number | null = startMinutes;

      for (let i = 0; i < places.length; i++) {
        const place = places[i]!;
        if (i === 0) {
          if (fromAnchor && cursor !== null) cursor += fromAnchor.minutesUsed;
        } else {
          const prev = places[i - 1]!;
          const between = legs.find((leg) => leg.kind === 'between' && leg.placeId === prev.id);
          if (between && cursor !== null) cursor += between.minutesUsed;
        }
        if (cursor !== null && isValidTime(place.earliestArrivalTime)) {
          const earliest = minutesOfTime(place.earliestArrivalTime);
          if (cursor < earliest) cursor = earliest;
        }
        const arrivalMinutes: number | null = cursor === null ? null : Math.round(cursor);
        const stayKnown =
          typeof place.stayMinutes === 'number' &&
          Number.isFinite(place.stayMinutes) &&
          place.stayMinutes >= 0;
        const leaveMinutes: number | null =
          arrivalMinutes !== null && stayKnown
            ? arrivalMinutes + Math.round(place.stayMinutes as number)
            : null;
        itineraryPlaces.push({ place, arrivalMinutes, leaveMinutes });
        cursor = leaveMinutes;
      }

      let transitMinutes = 0;
      let estimateLegCount = 0;
      for (const leg of legs) {
        transitMinutes += leg.minutesUsed;
        if (leg.isEstimate) estimateLegCount++;
      }

      const lodging =
        segment.lodging && segment.lodging.checkIn <= date && date < segment.lodging.checkOut
          ? segment.lodging
          : null;

      days.push({
        date,
        weekday: weekdayLabel(date),
        segment,
        dayTrip,
        anchorLabel: dayTrip ? `當日往返中心「${dayTrip.centerName}」` : segment.lodging ? `住宿「${segment.lodging.name}」` : null,
        places: itineraryPlaces,
        legs,
        transitMinutes,
        estimateLegCount,
        lodging,
      });
    }
  }
  return days;
}
