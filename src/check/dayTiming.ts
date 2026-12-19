import { isValidTime, minutesOfTime } from '../model/dates';
import { DEFAULT_DAY_START_TIME } from '../model/factories';
import type { Coord, LocalDate, Place, Segment, Trip } from '../model/types';
import { estimateTravelMinutes, haversineKm, isValidCoord } from './geo';

export function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function legMinutes(from: Coord, to: Coord, actualMinutes?: number | null): number {
  if (isNonNegativeNumber(actualMinutes)) return actualMinutes;
  return estimateTravelMinutes(haversineKm(from, to));
}

export interface ArrivalInfo {
  arrival: number | null;
  stayKnown: boolean;
}

export function sortedDayPlaces(seg: Segment, date: LocalDate): Place[] {
  return seg.places
    .filter((p) => p.assignedDate === date)
    .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));
}

export function estimateDayArrivals(
  trip: Trip,
  seg: Segment,
  date: LocalDate,
): Map<string, ArrivalInfo> {
  const result = new Map<string, ArrivalInfo>();
  const startTime = isValidTime(trip.dayStartTime) ? trip.dayStartTime : DEFAULT_DAY_START_TIME;
  let cursor: number | null = minutesOfTime(startTime);

  const dayTrip = seg.dayTrips.find((d) => d.date === date);
  const anchorCoord: Coord | null = dayTrip
    ? isValidCoord(dayTrip.centerCoord)
      ? dayTrip.centerCoord
      : null
    : seg.lodging && isValidCoord(seg.lodging.coord)
      ? seg.lodging.coord
      : null;
  const places = sortedDayPlaces(seg, date);

  for (let i = 0; i < places.length; i++) {
    const place = places[i]!;
    if (cursor !== null) {
      let travel = 0;
      if (i === 0) {
        if (anchorCoord && isValidCoord(place.coord)) {
          travel = legMinutes(anchorCoord, place.coord, place.actualTravelFromAnchorMinutes);
        }
      } else {
        const prev = places[i - 1]!;
        if (isValidCoord(prev.coord) && isValidCoord(place.coord)) {
          travel = legMinutes(prev.coord, place.coord, prev.actualTravelToNextMinutes);
        }
      }
      cursor += travel;
    }
    if (cursor !== null && isValidTime(place.earliestArrivalTime)) {
      const earliest = minutesOfTime(place.earliestArrivalTime);
      if (cursor < earliest) cursor = earliest;
    }
    const stayKnown = isNonNegativeNumber(place.stayMinutes);
    result.set(place.id, {
      arrival: cursor === null ? null : Math.round(cursor),
      stayKnown,
    });
    if (cursor !== null && stayKnown) {
      cursor += place.stayMinutes as number;
    } else {
      cursor = null;
    }
  }

  return result;
}
