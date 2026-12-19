import {
  datePart,
  formatMinutes,
  isLastSegment,
  isSegmentScheduleDate,
  isValidLocalDateTime,
  isValidTimeZone,
  localDateTimeToUtc,
  minutesOfTime,
} from '../model/dates';
import type { CheckResult, Transfer, Trip } from '../model/types';
import { estimateDayArrivals, isNonNegativeNumber, sortedDayPlaces } from './dayTiming';

interface BoundaryTransferTimes {
  departure: string;
  arrival: string;
  depDate: string;
  arrDate: string;
}

function boundaryTransferTimes(t: Transfer): BoundaryTransferTimes | null {
  if (!t.mode || !t.departure || !t.arrival) return null;
  const { departure, arrival, originTimezone, destinationTimezone } = t;
  if (!isValidLocalDateTime(departure) || !isValidLocalDateTime(arrival)) return null;
  if (!isValidTimeZone(originTimezone) || !isValidTimeZone(destinationTimezone)) return null;
  try {
    localDateTimeToUtc(departure, originTimezone);
    localDateTimeToUtc(arrival, destinationTimezone);
    return {
      departure,
      arrival,
      depDate: datePart(departure),
      arrDate: datePart(arrival),
    };
  } catch {
    return null;
  }
}

function timeOf(local: string): string {
  return local.slice(11, 16);
}

function minuteLabel(minutes: number): string {
  return `${minutes >= 1440 ? '翌日 ' : ''}${formatMinutes(minutes)}`;
}

/**
 * C9 首末日行程時間衝突：以既有的去程／回程 Transfer 抵達／出發當地時間，比對首日首景點
 * 預估抵達與末日末景點預估離開（沿用 C6 的 estimateDayArrivals 推算方式）。
 * - 首日（trip.startDate）：去程抵達日期 = 首日且該日有已分配景點時，首景點預估抵達早於去程抵達 → error。
 * - 末日（trip.endDate，尾段新增的排程日）：回程出發日期 = 末日且該日有已分配景點時，末景點預估離開晚於回程出發 → error。
 * - 單日行程、Transfer 不完整／無效或日期不符、該日無景點、停留時間未知無法推算離開時不報（交由既有 C2 處理）。
 */
export function checkC9(trip: Trip): CheckResult[] {
  if (trip.startDate === trip.endDate) return [];
  const out: CheckResult[] = [];

  // 首日
  const outbound = trip.transfers.find((t) => t.nodeType === 'outbound');
  const ob = outbound ? boundaryTransferTimes(outbound) : null;
  if (ob && ob.arrDate === trip.startDate) {
    const firstSeg = trip.segments.find((s) => isSegmentScheduleDate(trip, s, trip.startDate));
    if (firstSeg) {
      const places = sortedDayPlaces(firstSeg, trip.startDate);
      if (places.length > 0) {
        const arrivals = estimateDayArrivals(trip, firstSeg, trip.startDate);
        const first = places[0]!;
        const arrivalMin = arrivals.get(first.id)?.arrival ?? null;
        const transferArrMin = minutesOfTime(timeOf(ob.arrival));
        if (arrivalMin !== null && arrivalMin < transferArrMin) {
          out.push({
            code: 'C9',
            severity: 'error',
            step: 5,
            message: `首日去程 ${timeOf(ob.arrival)} 抵達，但行程預估 ${minuteLabel(arrivalMin)} 抵達「${first.name}」，早於抵達時間`,
            segmentId: firstSeg.id,
            placeId: first.id,
            date: trip.startDate,
          });
        }
      }
    }
  }

  // 末日
  const inbound = trip.transfers.find((t) => t.nodeType === 'inbound');
  const ib = inbound ? boundaryTransferTimes(inbound) : null;
  if (ib && ib.depDate === trip.endDate) {
    const lastSeg = trip.segments.find((s) => isLastSegment(trip, s));
    if (lastSeg) {
      const places = sortedDayPlaces(lastSeg, trip.endDate);
      if (places.length > 0) {
        const arrivals = estimateDayArrivals(trip, lastSeg, trip.endDate);
        const last = places[places.length - 1]!;
        const info = arrivals.get(last.id);
        if (
          info &&
          info.arrival !== null &&
          info.stayKnown &&
          isNonNegativeNumber(last.stayMinutes)
        ) {
          const leaveMin = info.arrival + last.stayMinutes;
          const transferDepMin = minutesOfTime(timeOf(ib.departure));
          if (leaveMin > transferDepMin) {
            out.push({
              code: 'C9',
              severity: 'error',
              step: 5,
              message: `回程日 ${timeOf(ib.departure)} 出發，但行程預估 ${minuteLabel(leaveMin)} 離開「${last.name}」，晚於出發時間`,
              segmentId: lastSeg.id,
              placeId: last.id,
              date: trip.endDate,
            });
          }
        }
      }
    }
  }

  return out;
}
