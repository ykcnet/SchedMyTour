import {
  datePart,
  diffDays,
  formatMinutes,
  isValidLocalDate,
  isValidLocalDateTime,
  isValidTime,
  isValidTimeZone,
  localDateTimeToUtc,
  minutesOfTime,
  scheduleDates,
  weekdayOf,
} from '../model/dates';
import {
  DEFAULT_DAILY_MAX_MINUTES,
  DEFAULT_DAYTRIP_RADIUS_KM,
  DEFAULT_DAY_START_TIME,
  DEFAULT_PLACE_RADIUS_KM,
} from '../model/factories';
import type {
  CheckResult,
  Coord,
  LocalDate,
  LocalTime,
  Place,
  Segment,
  Transfer,
  Trip,
} from '../model/types';

export const WALK_SPEED_KMH = 4;
export const WALK_THRESHOLD_KM = 1.2;
export const TRANSIT_SPEED_KMH = 20;
export const TRANSIT_WAIT_MINUTES = 10;

const EARTH_RADIUS_KM = 6371;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function isValidCoord(coord: unknown): coord is Coord {
  if (typeof coord !== 'object' || coord === null) return false;
  const { lat, lng } = coord as { lat?: unknown; lng?: unknown };
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function haversineKm(a: Coord, b: Coord): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function estimateTravelMinutes(km: number): number {
  if (km <= 0) return 0;
  if (km <= WALK_THRESHOLD_KM) return (km / WALK_SPEED_KMH) * 60;
  return (km / TRANSIT_SPEED_KMH) * 60 + TRANSIT_WAIT_MINUTES;
}

type ResultExtra = Pick<Partial<CheckResult>, 'segmentId' | 'placeId' | 'transferId' | 'date'>;

function error(
  code: CheckResult['code'],
  step: number,
  message: string,
  extra: ResultExtra = {},
): CheckResult {
  return { code, severity: 'error', step, message, ...extra };
}

function warning(
  code: CheckResult['code'],
  step: number,
  message: string,
  extra: ResultExtra = {},
): CheckResult {
  return { code, severity: 'warning', step, message, ...extra };
}

function info(code: CheckResult['code'], step: number, message: string, extra: ResultExtra = {}): CheckResult {
  return { code, severity: 'info', step, message, ...extra };
}

function isPositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isSingleDay(trip: Trip): boolean {
  return trip.startDate === trip.endDate;
}

function sortedSegments(trip: Trip): Segment[] {
  return [...trip.segments].sort((a, b) => a.startDate.localeCompare(b.startDate));
}

function isDraft(t: Transfer): boolean {
  return !t.mode || !t.departure || !t.arrival;
}

interface TransferTimes {
  transfer: Transfer;
  depUtc: number;
  arrUtc: number;
  depDate: LocalDate;
  arrDate: LocalDate;
  durationMinutes: number;
}

function transferTimes(t: Transfer): TransferTimes | null {
  if (isDraft(t)) return null;
  const { departure, arrival, originTimezone, destinationTimezone } = t;
  if (!isValidLocalDateTime(departure) || !isValidLocalDateTime(arrival)) return null;
  if (!isValidTimeZone(originTimezone) || !isValidTimeZone(destinationTimezone)) return null;
  try {
    const depUtc = localDateTimeToUtc(departure, originTimezone);
    const arrUtc = localDateTimeToUtc(arrival, destinationTimezone);
    return {
      transfer: t,
      depUtc,
      arrUtc,
      depDate: datePart(departure),
      arrDate: datePart(arrival),
      durationMinutes: (arrUtc - depUtc) / 60_000,
    };
  } catch {
    return null;
  }
}

function completeTransferTimes(trip: Trip): TransferTimes[] {
  const times: TransferTimes[] = [];
  for (const t of trip.transfers) {
    const tt = transferTimes(t);
    if (tt) times.push(tt);
  }
  return times;
}

function legMinutes(from: Coord, to: Coord, actualMinutes?: number | null): number {
  if (isNonNegativeNumber(actualMinutes)) return actualMinutes;
  return estimateTravelMinutes(haversineKm(from, to));
}

function checkC1(trip: Trip): CheckResult[] {
  if (isSingleDay(trip)) return [];
  const out: CheckResult[] = [];
  const ordered = sortedSegments(trip);

  for (const seg of ordered) {
    if (!seg.lodging) {
      out.push(error('C1', 4, `「${seg.destinationName}」尚未填寫住宿`, { segmentId: seg.id }));
      continue;
    }
    const { checkIn, checkOut } = seg.lodging;
    if (isValidLocalDate(checkIn) && checkIn > seg.startDate) {
      out.push(
        error('C1', 4, `「${seg.destinationName}」住宿入住日 ${checkIn} 晚於段起始日 ${seg.startDate}`, {
          segmentId: seg.id,
          date: seg.startDate,
        }),
      );
    }
    if (isValidLocalDate(checkOut) && checkOut < seg.endDate) {
      out.push(
        error('C1', 4, `「${seg.destinationName}」住宿退房日 ${checkOut} 早於段結束日 ${seg.endDate}`, {
          segmentId: seg.id,
          date: seg.endDate,
        }),
      );
    }
  }

  const first = ordered[0];
  if (first?.lodging) {
    for (const t of trip.transfers) {
      if (t.nodeType !== 'outbound') continue;
      const tt = transferTimes(t);
      if (!tt) continue;
      if (tt.arrDate < first.startDate && first.lodging.checkIn > tt.arrDate) {
        out.push(
          error(
            'C1',
            4,
            `去程於 ${tt.arrDate} 抵達，但「${first.destinationName}」住宿入住日為 ${first.lodging.checkIn}，未涵蓋提早抵達的夜晚`,
            { segmentId: first.id, date: tt.arrDate },
          ),
        );
      }
    }
  }
  return out;
}

function checkC2(trip: Trip): CheckResult[] {
  const out: CheckResult[] = [];
  const ordered = sortedSegments(trip);
  const singleDay = isSingleDay(trip);

  // 1. 草稿與格式
  for (const t of trip.transfers) {
    const label = `「${t.originName} → ${t.destinationName}」`;
    if (isDraft(t)) {
      out.push(warning('C2', 3, `城市間交通${label}尚未填寫完整（草稿）`, { transferId: t.id }));
      continue;
    }
    const invalidTime = !isValidLocalDateTime(t.departure) || !isValidLocalDateTime(t.arrival);
    const invalidTz = !isValidTimeZone(t.originTimezone) || !isValidTimeZone(t.destinationTimezone);
    if (invalidTime || invalidTz) {
      out.push(error('C2', 3, `城市間交通${label}的日期時間或時區格式無效`, { transferId: t.id }));
    }
  }

  if (!singleDay && ordered.length > 0) {
    if (!trip.transfers.some((t) => t.nodeType === 'outbound')) {
      out.push(warning('C2', 3, '缺少去程城市間交通記錄', {}));
    }
    if (!trip.transfers.some((t) => t.nodeType === 'inbound')) {
      out.push(warning('C2', 3, '缺少回程城市間交通記錄', {}));
    }
    for (let i = 0; i + 1 < ordered.length; i++) {
      const from = ordered[i]!;
      const to = ordered[i + 1]!;
      const exists = trip.transfers.some(
        (t) => t.nodeType === 'inter-segment' && t.fromSegmentId === from.id && t.toSegmentId === to.id,
      );
      if (!exists) {
        out.push(
          warning('C2', 3, `缺少段間城市間交通記錄（${from.destinationName} → ${to.destinationName}）`, {
            segmentId: from.id,
          }),
        );
      }
    }
  }

  // 2. 段區間
  if (singleDay) {
    if (trip.segments.length > 0) out.push(error('C2', 2, '單日行程不得建立段', {}));
  } else if (ordered.length === 0) {
    out.push(error('C2', 2, '行程尚未切段，無法對應住宿與排程日', {}));
  } else {
    const first = ordered[0]!;
    const last = ordered[ordered.length - 1]!;
    for (const seg of ordered) {
      if (seg.startDate < trip.startDate || seg.endDate > trip.endDate) {
        out.push(
          error('C2', 2, `「${seg.destinationName}」段日期 ${seg.startDate}–${seg.endDate} 超出總日期區間 ${trip.startDate}–${trip.endDate}`, {
            segmentId: seg.id,
          }),
        );
      }
    }
    if (first.startDate !== trip.startDate) {
      out.push(
        error('C2', 2, `第 1 段起始日 ${first.startDate} 與行程起始日 ${trip.startDate} 不一致`, {
          segmentId: first.id,
        }),
      );
    }
    if (last.endDate !== trip.endDate) {
      out.push(
        error('C2', 2, `最後一段結束日 ${last.endDate} 與行程結束日 ${trip.endDate} 不一致`, {
          segmentId: last.id,
        }),
      );
    }
    for (let i = 0; i + 1 < ordered.length; i++) {
      const a = ordered[i]!;
      const b = ordered[i + 1]!;
      if (a.endDate < b.startDate) {
        out.push(
          error('C2', 2, `「${a.destinationName}」與「${b.destinationName}」之間有日期缺口（${a.endDate} → ${b.startDate}）`, {
            segmentId: b.id,
          }),
        );
      } else if (a.endDate > b.startDate) {
        out.push(
          error('C2', 2, `「${a.destinationName}」與「${b.destinationName}」日期重疊（${b.startDate}–${a.endDate}）`, {
            segmentId: b.id,
          }),
        );
      }
    }
  }

  // 3–6. 日期銜接、時間有效性與重疊
  const byId = new Map(trip.segments.map((s) => [s.id, s] as const));
  const indexById = new Map(ordered.map((s, i) => [s.id, i] as const));
  const validTimes: TransferTimes[] = [];

  for (const t of trip.transfers) {
    const tt = transferTimes(t);
    if (!tt) continue;
    validTimes.push(tt);
    const label = `「${t.originName} → ${t.destinationName}」`;

    if (tt.arrUtc <= tt.depUtc) {
      out.push(error('C2', 3, `城市間交通${label}抵達時間必須晚於出發時間`, { transferId: t.id }));
    }

    // 手動交通（單日行程）沒有關聯段，略過日期銜接檢查；時序與重疊仍由下方檢查
    if (t.nodeType === 'manual') continue;

    if (t.nodeType === 'outbound') {
      if (tt.depDate !== trip.startDate) {
        out.push(error('C2', 3, `去程出發日 ${tt.depDate} 與行程起始日 ${trip.startDate} 不一致`, { transferId: t.id }));
      }
      const first = ordered[0];
      if (first && !singleDay) {
        const delta = diffDays(first.startDate, tt.arrDate);
        if (Math.abs(delta) > 1) {
          out.push(
            error('C2', 3, `去程抵達日 ${tt.arrDate} 與第 1 段入住日 ${first.startDate} 相差超過 1 天`, {
              transferId: t.id,
              segmentId: first.id,
            }),
          );
        }
      }
    } else if (t.nodeType === 'inbound') {
      const last = ordered[ordered.length - 1];
      if (tt.depDate !== trip.endDate) {
        out.push(error('C2', 3, `回程出發日 ${tt.depDate} 與行程結束日 ${trip.endDate} 不一致`, { transferId: t.id }));
      }
      if (last && tt.depDate !== last.endDate) {
        out.push(
          error('C2', 3, `回程出發日 ${tt.depDate} 與最後一段退房日 ${last.endDate} 不一致`, {
            transferId: t.id,
            segmentId: last.id,
          }),
        );
      }
    } else {
      const fromSeg = t.fromSegmentId ? byId.get(t.fromSegmentId) : undefined;
      const toSeg = t.toSegmentId ? byId.get(t.toSegmentId) : undefined;
      if (!fromSeg || !toSeg) {
        out.push(error('C2', 3, `段間城市間交通${label}關聯的段不存在`, { transferId: t.id }));
      } else {
        const fromIndex = indexById.get(fromSeg.id);
        const toIndex = indexById.get(toSeg.id);
        if (fromIndex === undefined || toIndex === undefined || toIndex !== fromIndex + 1) {
          out.push(
            error('C2', 3, `段間城市間交通「${fromSeg.destinationName} → ${toSeg.destinationName}」並非相鄰段`, {
              transferId: t.id,
            }),
          );
        }
        if (tt.depDate !== fromSeg.endDate) {
          out.push(
            error('C2', 3, `段間交通出發日 ${tt.depDate} 與「${fromSeg.destinationName}」退房日 ${fromSeg.endDate} 不一致`, {
              transferId: t.id,
              segmentId: fromSeg.id,
            }),
          );
        }
        if (tt.arrDate !== toSeg.startDate) {
          out.push(
            error('C2', 3, `段間交通抵達日 ${tt.arrDate} 與「${toSeg.destinationName}」入住日 ${toSeg.startDate} 不一致`, {
              transferId: t.id,
              segmentId: toSeg.id,
            }),
          );
        }
      }
    }
  }

  const sortedTimes = [...validTimes].sort((a, b) => a.depUtc - b.depUtc);
  for (let i = 1; i < sortedTimes.length; i++) {
    const prev = sortedTimes[i - 1]!;
    const curr = sortedTimes[i]!;
    if (prev.arrUtc > curr.depUtc) {
      out.push(
        error(
          'C2',
          3,
          `城市間交通時間重疊：「${prev.transfer.originName} → ${prev.transfer.destinationName}」與「${curr.transfer.originName} → ${curr.transfer.destinationName}」`,
          { transferId: curr.transfer.id },
        ),
      );
    }
  }

  return out;
}

function checkC3(trip: Trip): CheckResult[] {
  const out: CheckResult[] = [];

  for (const seg of trip.segments) {
    const dayTripByDate = new Map<string, (typeof seg.dayTrips)[number]>();
    for (const dt of seg.dayTrips) {
      if (!isValidLocalDate(dt.date) || dt.date < seg.startDate || dt.date >= seg.endDate) {
        out.push(
          error('C3', 5, `當日往返日 ${dt.date} 不在「${seg.destinationName}」的排程日內`, {
            segmentId: seg.id,
            date: dt.date,
          }),
        );
        continue;
      }
      if (dayTripByDate.has(dt.date)) {
        out.push(
          error('C3', 5, `「${seg.destinationName}」${dt.date} 有多筆當日往返設定`, {
            segmentId: seg.id,
            date: dt.date,
          }),
        );
      } else {
        dayTripByDate.set(dt.date, dt);
      }
    }

    const segRadius = isPositiveNumber(seg.placeRadiusKm) ? seg.placeRadiusKm : DEFAULT_PLACE_RADIUS_KM;

    for (const place of seg.places) {
      if (place.mustVisit && place.assignedDate === null) {
        out.push(
          warning('C3', 5, `必去景點「${place.name}」尚未分配到任何一天`, {
            segmentId: seg.id,
            placeId: place.id,
          }),
        );
      }
      if (place.assignedDate === null) continue;

      const { assignedDate } = place;
      if (!isValidLocalDate(assignedDate) || assignedDate < seg.startDate || assignedDate >= seg.endDate) {
        out.push(
          error('C3', 5, `景點「${place.name}」分配日期 ${assignedDate} 不在「${seg.destinationName}」的排程日內`, {
            segmentId: seg.id,
            placeId: place.id,
            date: assignedDate,
          }),
        );
        continue;
      }
      if (!isValidCoord(place.coord)) {
        out.push(
          warning('C3', 5, `景點「${place.name}」缺少有效座標，無法檢查距離`, {
            segmentId: seg.id,
            placeId: place.id,
            date: assignedDate,
          }),
        );
        continue;
      }

      const dayTrip = dayTripByDate.get(assignedDate);
      let center: Coord | null = null;
      let limit = segRadius;
      let centerLabel = '';
      if (dayTrip && !isValidCoord(dayTrip.centerCoord)) {
        out.push(
          warning('C3', 5, `當日往返中心「${dayTrip.centerName}」座標無效，無法檢查景點「${place.name}」的距離`, {
            segmentId: seg.id,
            placeId: place.id,
            date: assignedDate,
          }),
        );
        continue;
      }
      if (dayTrip) {
        center = dayTrip.centerCoord;
        limit = isPositiveNumber(dayTrip.radiusKm) ? dayTrip.radiusKm : DEFAULT_DAYTRIP_RADIUS_KM;
        centerLabel = `當日往返中心「${dayTrip.centerName}」`;
      } else if (seg.lodging && isValidCoord(seg.lodging.coord)) {
        center = seg.lodging.coord;
        centerLabel = `住宿「${seg.lodging.name}」`;
      }

      if (!center) {
        out.push(
          warning('C3', 5, `「${seg.destinationName}」缺少住宿座標，無法檢查景點「${place.name}」的距離`, {
            segmentId: seg.id,
            placeId: place.id,
            date: assignedDate,
          }),
        );
        continue;
      }

      const distance = haversineKm(center, place.coord);
      if (distance > limit + 1e-9) {
        out.push(
          error(
            'C3',
            5,
            `景點「${place.name}」距離${centerLabel} ${distance.toFixed(1)} km，超過上限 ${limit} km`,
            { segmentId: seg.id, placeId: place.id, date: assignedDate },
          ),
        );
      }
    }
  }

  return out;
}

function checkC4(trip: Trip): CheckResult[] {
  const out: CheckResult[] = [];
  const maxMinutes = isPositiveNumber(trip.dailyMaxMinutes)
    ? trip.dailyMaxMinutes
    : DEFAULT_DAILY_MAX_MINUTES;
  const allTimes = completeTransferTimes(trip);

  for (const seg of trip.segments) {
    for (const date of scheduleDates(seg.startDate, seg.endDate)) {
      const dayTrip = seg.dayTrips.find((d) => d.date === date);
      const places = seg.places
        .filter((p) => p.assignedDate === date)
        .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));

      const anchorCoord: Coord | null = dayTrip
        ? isValidCoord(dayTrip.centerCoord)
          ? dayTrip.centerCoord
          : null
        : seg.lodging && isValidCoord(seg.lodging.coord)
          ? seg.lodging.coord
          : null;

      let total = 0;
      let missingStay = 0;

      if (anchorCoord && places.length > 0) {
        const first = places[0]!;
        if (isValidCoord(first.coord)) {
          total += legMinutes(anchorCoord, first.coord, first.actualTravelFromAnchorMinutes);
        }
      }

      for (let i = 0; i < places.length; i++) {
        const place = places[i]!;
        if (isNonNegativeNumber(place.stayMinutes)) {
          total += place.stayMinutes;
        } else {
          missingStay++;
        }
        if (i > 0) {
          const prev = places[i - 1]!;
          if (isValidCoord(prev.coord) && isValidCoord(place.coord)) {
            total += legMinutes(prev.coord, place.coord, prev.actualTravelToNextMinutes);
          }
        }
      }

      if (anchorCoord && places.length > 0) {
        const last = places[places.length - 1]!;
        if (isValidCoord(last.coord)) {
          total += legMinutes(last.coord, anchorCoord, last.actualTravelToAnchorMinutes);
        }
      }

      if (dayTrip) {
        if (isNonNegativeNumber(dayTrip.roundTripMinutes)) {
          total += dayTrip.roundTripMinutes;
        } else {
          out.push(
            warning('C4', 5, `${date} 為當日往返日（${dayTrip.centerName}），未填來回交通時間，以 0 分鐘計`, {
              segmentId: seg.id,
              date,
            }),
          );
        }
      }

      for (const tt of allTimes) {
        if (tt.durationMinutes > 0 && (tt.depDate === date || tt.arrDate === date)) {
          total += tt.durationMinutes;
        }
      }

      const hours = (minutes: number): string => (minutes / 60).toFixed(1);
      if (missingStay > 0) {
        out.push(
          warning(
            'C4',
            5,
            `${date} 有 ${missingStay} 個景點未填停留時間，無法完整檢查（目前已知時數為 ${hours(total)} 小時）`,
            { segmentId: seg.id, date },
          ),
        );
      } else if (total > maxMinutes + 1e-9) {
        out.push(
          error(
            'C4',
            5,
            `${date} 活動時數 ${hours(total)} 小時超過每日上限 ${Number((maxMinutes / 60).toFixed(2))} 小時`,
            { segmentId: seg.id, date },
          ),
        );
      }
    }
  }

  return out;
}

function checkC5(trip: Trip): CheckResult[] {
  const out: CheckResult[] = [];
  const primary = trip.primaryCurrency;

  const rateOf = (currency: string): number | null => {
    if (currency === primary) return 1;
    const rate = trip.exchangeRates[currency];
    return isPositiveNumber(rate) ? rate : null;
  };
  const convert = (amount: number, currency: string): number | null => {
    const rate = rateOf(currency);
    return rate === null ? null : amount * rate;
  };
  const fmt = (amount: number, currency: string): string => `${amount.toFixed(2)} ${currency}`;

  const currencies = new Set<string>();
  for (const seg of trip.segments) {
    if (seg.lodgingBudgetPerNight) currencies.add(seg.lodgingBudgetPerNight.currency);
    if (seg.lodging?.pricing) currencies.add(seg.lodging.pricing.currency);
    for (const place of seg.places) {
      if (place.ticketPrice) currencies.add(place.ticketPrice.currency);
    }
  }
  for (const transfer of trip.transfers) {
    if (transfer.price) currencies.add(transfer.price.currency);
  }
  for (const currency of [...currencies].sort()) {
    if (currency !== primary && rateOf(currency) === null) {
      out.push(error('C5', 2, `幣別 ${currency} 缺少有效匯率，無法換算為 ${primary}`, {}));
    }
  }

  // 單段住宿上限
  for (const seg of trip.segments) {
    const cap = seg.lodgingBudgetPerNight;
    const pricing = seg.lodging?.pricing;
    if (!cap || !pricing) continue;
    const nights = diffDays(seg.startDate, seg.endDate);
    if (nights <= 0) continue;
    if (!isNonNegativeNumber(pricing.amount) || !isNonNegativeNumber(cap.amount)) continue;
    const perNight = pricing.mode === 'perNight' ? pricing.amount : pricing.amount / nights;
    const priceMain = convert(perNight, pricing.currency);
    const capMain = convert(cap.amount, cap.currency);
    if (priceMain === null || capMain === null) continue;
    if (priceMain > capMain + 1e-9) {
      out.push(
        error(
          'C5',
          4,
          `「${seg.destinationName}」住宿每晚均價折合 ${fmt(priceMain, primary)}，超過每晚住宿預算上限 ${fmt(capMain, primary)}`,
          { segmentId: seg.id },
        ),
      );
    }
  }

  // 行程總預算
  if (trip.totalBudget !== undefined && trip.totalBudget !== null && Number.isFinite(trip.totalBudget)) {
    let sum = 0;

    for (const seg of trip.segments) {
      const pricing = seg.lodging?.pricing;
      if (!pricing || !isNonNegativeNumber(pricing.amount)) continue;
      const nights = diffDays(seg.startDate, seg.endDate);
      if (nights <= 0) continue;
      const totalOriginal = pricing.mode === 'perNight' ? pricing.amount * nights : pricing.amount;
      const main = convert(totalOriginal, pricing.currency);
      if (main !== null) sum += main;
    }

    for (const transfer of trip.transfers) {
      if (!transfer.price || !isNonNegativeNumber(transfer.price.amount)) continue;
      const main = convert(transfer.price.amount, transfer.price.currency);
      if (main !== null) sum += main;
    }

    let candidateSubtotal: number | null = null;
    for (const seg of trip.segments) {
      for (const place of seg.places) {
        if (!place.ticketPrice || !isNonNegativeNumber(place.ticketPrice.amount)) continue;
        const main = convert(place.ticketPrice.amount * trip.travelers, place.ticketPrice.currency);
        if (place.assignedDate !== null) {
          if (main !== null) sum += main;
        } else if (main !== null) {
          candidateSubtotal = (candidateSubtotal ?? 0) + main;
        }
      }
    }

    if (sum > trip.totalBudget + 1e-9) {
      out.push(
        error(
          'C5',
          2,
          `行程總額折合 ${fmt(sum, primary)}，超過總預算上限 ${fmt(trip.totalBudget, primary)}`,
          {},
        ),
      );
    }
    if (candidateSubtotal !== null && candidateSubtotal > 0) {
      out.push(
        info('C5', 5, `候選池未分配景點的門票參考小計：${fmt(candidateSubtotal, primary)}（未計入總預算）`, {}),
      );
    }
  }

  return out;
}

interface ArrivalInfo {
  arrival: number | null;
  stayKnown: boolean;
}

function sortedDayPlaces(seg: Segment, date: LocalDate): Place[] {
  return seg.places
    .filter((p) => p.assignedDate === date)
    .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));
}

function estimateDayArrivals(trip: Trip, seg: Segment, date: LocalDate): Map<string, ArrivalInfo> {
  const result = new Map<string, ArrivalInfo>();
  const startTime: LocalTime = isValidTime(trip.dayStartTime) ? trip.dayStartTime : DEFAULT_DAY_START_TIME;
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

function checkC6(trip: Trip): CheckResult[] {
  const out: CheckResult[] = [];

  for (const seg of trip.segments) {
    const arrivalCache = new Map<string, Map<string, ArrivalInfo>>();

    for (const date of scheduleDates(seg.startDate, seg.endDate)) {
      for (const place of sortedDayPlaces(seg, date)) {
        const hasHours = place.openingHours != null && Object.keys(place.openingHours).length > 0;
        const hasLastEntry = isValidTime(place.lastEntry);
        if (!hasHours && !hasLastEntry) continue;

        const weekday = weekdayOf(date);
        const rule = place.openingHours?.[weekday];
        if (!rule) continue; // 該日營業資訊未知

        const extra: ResultExtra = { segmentId: seg.id, placeId: place.id, date };

        if ('closed' in rule && rule.closed === true) {
          out.push(error('C6', 5, `景點「${place.name}」在 ${date}（${weekday}）公休`, extra));
          continue;
        }

        const intervals = 'intervals' in rule ? rule.intervals : [];
        let arrivals = arrivalCache.get(date);
        if (!arrivals) {
          arrivals = estimateDayArrivals(trip, seg, date);
          arrivalCache.set(date, arrivals);
        }
        const arrivalInfo = arrivals.get(place.id);
        if (!arrivalInfo || arrivalInfo.arrival === null) continue;
        const arrival = arrivalInfo.arrival;
        const arrivalText = formatMinutes(arrival);

        let insideInterval = false;
        let closeMinute: number | null = null;
        for (const interval of intervals) {
          if (!isValidTime(interval.open) || !isValidTime(interval.close)) continue;
          const openMin = minutesOfTime(interval.open);
          const closeMin = minutesOfTime(interval.close);
          if (arrival >= openMin && arrival < closeMin) {
            insideInterval = true;
            closeMinute = closeMin;
            break;
          }
        }

        if (intervals.length > 0 && !insideInterval) {
          out.push(error('C6', 5, `景點「${place.name}」預估抵達時間 ${arrivalText} 不在 ${date} 的開放時段內`, extra));
        } else if (insideInterval && closeMinute !== null && arrivalInfo.stayKnown && isNonNegativeNumber(place.stayMinutes)) {
          const leave = arrival + place.stayMinutes;
          if (leave > closeMinute) {
            out.push(
              warning(
                'C6',
                5,
                `景點「${place.name}」預估停留至 ${formatMinutes(leave)}，可能超過營業時間（${formatMinutes(closeMinute)} 關閉）`,
                extra,
              ),
            );
          }
        }

        if (hasLastEntry && isValidTime(place.lastEntry) && arrival > minutesOfTime(place.lastEntry)) {
          out.push(
            error('C6', 5, `景點「${place.name}」預估抵達時間 ${arrivalText} 晚於最後入場時間 ${place.lastEntry}`, extra),
          );
        }
      }
    }
  }

  return out;
}

function reminders(): CheckResult[] {
  return [
    info('R1', 3, '抵達日與離開日請自行確認已預留足夠的機場／車站往返與寄放行李時間。', {}),
    info('R2', 5, '當日往返日請自行確認末班車時間，以及長途來回交通是否過度壓縮當地遊玩時間。', {}),
  ];
}

export function runChecks(trip: Trip): CheckResult[] {
  return [
    ...checkC1(trip),
    ...checkC2(trip),
    ...checkC3(trip),
    ...checkC4(trip),
    ...checkC5(trip),
    ...checkC6(trip),
    ...reminders(),
  ];
}
