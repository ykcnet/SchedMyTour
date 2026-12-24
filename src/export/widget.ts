import {
  addDays,
  formatMinutes,
  isValidLocalDate,
  isValidLocalDateTime,
  isValidTimeZone,
  localDateTimeToUtc,
} from '../model/dates';
import type { Trip } from '../model/types';
import { buildItineraryDays } from '../ui/itinerary';

export const WIDGET_URL_SCHEME = 'schedmytour';
export const WIDGET_URL_HOST = 'widget';
export const WIDGET_REMINDER_MINUTES = 30;

export interface ItineraryWidgetEvent {
  id: string;
  date: string;
  endDate: string;
  start: string;
  end: string;
  allDay: boolean;
  title: string;
  place: string;
  notes: string;
  timezone: string;
  reminderMinutes: number | null;
}

function widgetNotes(parts: Array<string | null | undefined>): string {
  return parts.filter((part): part is string => typeof part === 'string' && part.trim() !== '').join('\n').slice(0, 1000);
}

export interface ItineraryWidgetPayload {
  v: 1;
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  updatedAt: string;
  events: ItineraryWidgetEvent[];
}

const TRANSFER_MODE_LABELS: Record<string, string> = {
  plane: '飛機',
  hsr: '高鐵',
  train: '火車',
  bus: '巴士',
  metro: '地鐵（捷運）',
  other: '其他',
};

function localToUtc(date: string, minutes: number, timeZone: string): number | null {
  const dayOffset = Math.floor(minutes / 1440);
  const time = formatMinutes(minutes);
  try {
    return localDateTimeToUtc(`${addDays(date, dayOffset)}T${time}`, timeZone);
  } catch {
    return null;
  }
}

/** 建立小祕書「行程 widget」的資料（與 ICS 輸出同一套交通／住宿／景點規則）。 */
export function buildItineraryWidgetPayload(trip: Trip, now: Date = new Date()): ItineraryWidgetPayload {
  const events: ItineraryWidgetEvent[] = [];

  for (const transfer of trip.transfers) {
    if (!transfer.mode || !transfer.departure || !transfer.arrival) continue;
    if (!isValidLocalDateTime(transfer.departure) || !isValidLocalDateTime(transfer.arrival)) continue;
    if (!isValidTimeZone(transfer.originTimezone) || !isValidTimeZone(transfer.destinationTimezone)) continue;
    let startUtc: number;
    let endUtc: number;
    try {
      startUtc = localDateTimeToUtc(transfer.departure, transfer.originTimezone);
      endUtc = localDateTimeToUtc(transfer.arrival, transfer.destinationTimezone);
    } catch {
      continue;
    }
    if (endUtc <= startUtc) continue;
    const [date, start] = transfer.departure.split('T');
    const [endDate, end] = transfer.arrival.split('T');
    const location = [transfer.originStation, transfer.destinationStation].filter(Boolean).join(' → ');
    const noteParts: string[] = [];
    if (transfer.serviceNumber) noteParts.push(`班次／航班：${transfer.serviceNumber}`);
    if (transfer.originStation || transfer.destinationStation) {
      noteParts.push(`車站／機場：${transfer.originStation || '未填'} → ${transfer.destinationStation || '未填'}`);
    }
    if (transfer.price) noteParts.push(`價格：${transfer.price.amount} ${transfer.price.currency}`);
    if (transfer.bookingRef) noteParts.push(`訂位代號：${transfer.bookingRef}`);
    if (transfer.notes) noteParts.push(transfer.notes);
    events.push({
      id: `${trip.id}-transfer-${transfer.id}`,
      date: date!,
      endDate: endDate!,
      start: start!,
      end: end!,
      allDay: false,
      title: `交通：${transfer.originName} → ${transfer.destinationName}（${TRANSFER_MODE_LABELS[transfer.mode] ?? transfer.mode}）`,
      place: location || `${transfer.originName} → ${transfer.destinationName}`,
      notes: widgetNotes(noteParts),
      timezone: transfer.originTimezone,
      reminderMinutes: WIDGET_REMINDER_MINUTES,
    });
  }

  for (const segment of trip.segments) {
    const lodging = segment.lodging;
    if (!lodging) continue;
    if (!isValidLocalDate(lodging.checkIn) || !isValidLocalDate(lodging.checkOut)) continue;
    if (lodging.checkOut <= lodging.checkIn) continue;
    const timezone = isValidTimeZone(segment.timezone) ? segment.timezone : 'Asia/Taipei';
    const noteParts: string[] = [`入住 ${lodging.checkIn} → 退房 ${lodging.checkOut}`];
    if (lodging.address) noteParts.push(`地址：${lodging.address}`);
    if (lodging.phone) noteParts.push(`電話：${lodging.phone}`);
    if (lodging.confirmationCode) noteParts.push(`訂位代號：${lodging.confirmationCode}`);
    if (lodging.notes) noteParts.push(lodging.notes);
    const notes = widgetNotes(noteParts);
    for (let date = lodging.checkIn; date < lodging.checkOut; date = addDays(date, 1)) {
      events.push({
        id: `${trip.id}-lodging-${lodging.id}-${date}`,
        date,
        endDate: date,
        start: '00:00',
        end: '00:00',
        allDay: true,
        title: `住宿：${lodging.name}`,
        place: lodging.address || lodging.name,
        notes,
        timezone,
        reminderMinutes: null,
      });
      if (events.length > 5000) break;
    }
  }

  for (const day of buildItineraryDays(trip)) {
    if (!isValidTimeZone(day.segment.timezone)) continue;
    for (const item of day.places) {
      const { place, arrivalMinutes, leaveMinutes } = item;
      if (arrivalMinutes === null) continue;
      if (localToUtc(day.date, arrivalMinutes, day.segment.timezone) === null) continue;
      const duration =
        leaveMinutes !== null && leaveMinutes > arrivalMinutes
          ? leaveMinutes - arrivalMinutes
          : leaveMinutes === null
            ? 60
            : 30;
      const endMinutes = arrivalMinutes + duration;
      const noteParts: string[] = [
        typeof place.stayMinutes === 'number'
          ? `預計停留 ${place.stayMinutes} 分鐘`
          : '停留時間未填，預設 60 分鐘',
      ];
      if (place.mustVisit) noteParts.push('必去景點');
      if (place.ticketPrice) noteParts.push(`門票（每人）：${place.ticketPrice.amount} ${place.ticketPrice.currency}`);
      if (place.notes) noteParts.push(place.notes);
      events.push({
        id: `${trip.id}-place-${place.id}`,
        date: addDays(day.date, Math.floor(arrivalMinutes / 1440)),
        endDate: addDays(day.date, Math.floor(endMinutes / 1440)),
        start: formatMinutes(arrivalMinutes),
        end: formatMinutes(endMinutes),
        allDay: false,
        title: `景點：${place.name}`,
        place: place.name,
        notes: widgetNotes(noteParts),
        timezone: day.segment.timezone,
        reminderMinutes: WIDGET_REMINDER_MINUTES,
      });
    }
  }

  events.sort((a, b) => `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`) || a.title.localeCompare(b.title));
  return {
    v: 1,
    id: trip.id,
    name: trip.name,
    startDate: trip.startDate,
    endDate: trip.endDate,
    updatedAt: now.toISOString(),
    events,
  };
}

function base64UrlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const base64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : // Node 測試環境沒有 btoa 時使用 Buffer（型別以 any 存取，瀏覽器不會走到這裡）
        ((globalThis as { Buffer?: { from(data: Uint8Array): { toString(encoding: string): string } } }).Buffer?.from(bytes).toString('base64') ?? '');
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function encodeItineraryWidgetPayload(payload: ItineraryWidgetPayload): string {
  return base64UrlEncode(JSON.stringify(payload));
}

export function buildItineraryWidgetUrl(trip: Trip, now: Date = new Date()): string {
  const payload = buildItineraryWidgetPayload(trip, now);
  return `${WIDGET_URL_SCHEME}://${WIDGET_URL_HOST}?v=1&d=${encodeItineraryWidgetPayload(payload)}`;
}
