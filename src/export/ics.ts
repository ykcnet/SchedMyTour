import {
  addDays,
  formatMinutes,
  isValidLocalDate,
  isValidLocalDateTime,
  isValidTimeZone,
  localDateTimeToUtc,
} from '../model/dates';
import type { LocalDate, Trip } from '../model/types';
import {
  buildItineraryDays,
  type ItineraryDay,
} from '../ui/itinerary';
import {
  navigationCoordUrl,
  navigationProviderLabel,
  navigationQueryUrl,
  normalizeNavigationProvider,
} from '../ui/navigation';

const CRLF = '\r\n';

export function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** 依 RFC 5545 折行：每行（含 CRLF 與續行空白）不超過 75 octets，不切開 UTF-8 字元 */
export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const chunks: string[] = [];
  let current = '';
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    const limit = chunks.length === 0 ? 75 : 74;
    if (bytes + size > limit && current !== '') {
      chunks.push(current);
      current = char;
      bytes = size;
    } else {
      current += char;
      bytes += size;
    }
  }
  if (current !== '') chunks.push(current);
  return chunks.join(`${CRLF} `);
}

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0');
}

function formatUtc(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

function compactDate(date: LocalDate): string {
  return date.replace(/-/g, '');
}

function localToUtc(date: LocalDate, minutes: number, timeZone: string): number | null {
  const dayOffset = Math.floor(minutes / 1440);
  const time = formatMinutes(minutes);
  try {
    return localDateTimeToUtc(`${addDays(date, dayOffset)}T${time}`, timeZone);
  } catch {
    return null;
  }
}

interface IcsEvent {
  sortKey: number;
  lines: string[];
}

const TRANSFER_MODE_LABELS: Record<string, string> = {
  plane: '飛機',
  hsr: '高鐵',
  train: '火車',
  bus: '巴士',
  metro: '地鐵（捷運）',
  other: '其他',
};

const NODE_LABELS: Record<string, string> = {
  outbound: '去程',
  'inter-segment': '段間移動',
  inbound: '回程',
  manual: '手動交通',
};

function alarmLines(text: string): string[] {
  return [
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${text}`,
    'TRIGGER:-PT30M',
    'END:VALARM',
  ];
}

function transferEvents(trip: Trip, dtstamp: string): IcsEvent[] {
  const events: IcsEvent[] = [];
  const provider = normalizeNavigationProvider(trip.navigationProvider);
  const navLabel = navigationProviderLabel(provider);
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

    const descriptionParts: string[] = [];
    if (transfer.serviceNumber) descriptionParts.push(`班次／航班：${transfer.serviceNumber}`);
    if (transfer.originStation || transfer.destinationStation) {
      descriptionParts.push(`車站／機場：${transfer.originStation || '未填'} → ${transfer.destinationStation || '未填'}`);
    }
    if (transfer.price) descriptionParts.push(`價格：${transfer.price.amount} ${transfer.price.currency}`);
    if (transfer.bookingRef) descriptionParts.push(`訂位代號：${transfer.bookingRef}`);
    if (transfer.notes) descriptionParts.push(transfer.notes);
    const originQuery = (transfer.originStation || transfer.originName).trim();
    const destinationQuery = (transfer.destinationStation || transfer.destinationName).trim();
    const originMapsUrl = originQuery !== '' ? navigationQueryUrl(provider, originQuery) : '';
    const destinationMapsUrl = destinationQuery !== '' ? navigationQueryUrl(provider, destinationQuery) : '';
    if (originMapsUrl !== '') descriptionParts.push(`出發地 ${navLabel} 導航：${originMapsUrl}`);
    if (destinationMapsUrl !== '') descriptionParts.push(`抵達地 ${navLabel} 導航：${destinationMapsUrl}`);

    const lines: string[] = [
      'BEGIN:VEVENT',
      `UID:${trip.id}-transfer-${transfer.id}@schedmytour`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART:${formatUtc(startUtc)}`,
      `DTEND:${formatUtc(endUtc)}`,
      `SUMMARY:${escapeIcsText(`交通：${transfer.originName} → ${transfer.destinationName}（${TRANSFER_MODE_LABELS[transfer.mode] ?? transfer.mode}）`)}`,
    ];
    const location = [transfer.originStation, transfer.destinationStation].filter(Boolean).join(' → ');
    if (location !== '') lines.push(`LOCATION:${escapeIcsText(location)}`);
    if (destinationMapsUrl !== '') lines.push(`URL:${destinationMapsUrl}`);
    if (descriptionParts.length > 0) {
      lines.push(`DESCRIPTION:${escapeIcsText(`${NODE_LABELS[transfer.nodeType] ?? ''}\n${descriptionParts.join('\n')}`)}`);
    }
    lines.push(...alarmLines(escapeIcsText('交通出發提醒')), 'END:VEVENT');
    events.push({ sortKey: startUtc, lines });
  }
  return events;
}

function lodgingEvents(trip: Trip, dtstamp: string): IcsEvent[] {
  const events: IcsEvent[] = [];
  const provider = normalizeNavigationProvider(trip.navigationProvider);
  const navLabel = navigationProviderLabel(provider);
  for (const segment of trip.segments) {
    const lodging = segment.lodging;
    if (!lodging) continue;
    if (!isValidLocalDate(lodging.checkIn) || !isValidLocalDate(lodging.checkOut)) continue;
    if (lodging.checkOut <= lodging.checkIn) continue;

    const [y, m, d] = lodging.checkIn.split('-').map(Number);
    const sortKey = Date.UTC(y!, m! - 1, d!);
    const descriptionParts: string[] = [`入住 ${lodging.checkIn} → 退房 ${lodging.checkOut}`];
    if (lodging.address) descriptionParts.push(`地址：${lodging.address}`);
    if (lodging.phone) descriptionParts.push(`電話：${lodging.phone}`);
    if (lodging.confirmationCode) descriptionParts.push(`訂位代號：${lodging.confirmationCode}`);
    if (lodging.notes) descriptionParts.push(lodging.notes);
    const lodgingMapsUrl = navigationCoordUrl(provider, lodging.coord, lodging.name);
    descriptionParts.push(`${navLabel} 導航：${lodgingMapsUrl}`);

    const lines: string[] = [
      'BEGIN:VEVENT',
      `UID:${trip.id}-lodging-${lodging.id}@schedmytour`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART;VALUE=DATE:${compactDate(lodging.checkIn)}`,
      `DTEND;VALUE=DATE:${compactDate(lodging.checkOut)}`,
      `SUMMARY:${escapeIcsText(`住宿：${lodging.name}`)}`,
    ];
    if (lodging.address || lodging.name) {
      lines.push(`LOCATION:${escapeIcsText(lodging.address || lodging.name)}`);
    }
    lines.push(
      `URL:${lodgingMapsUrl}`,
      `DESCRIPTION:${escapeIcsText(descriptionParts.join('\n'))}`,
      'END:VEVENT',
    );
    events.push({ sortKey, lines });
  }
  return events;
}

function placeEventsForDay(trip: Trip, day: ItineraryDay, dtstamp: string): IcsEvent[] {
  const events: IcsEvent[] = [];
  if (!isValidTimeZone(day.segment.timezone)) return events;
  const provider = normalizeNavigationProvider(trip.navigationProvider);
  const navLabel = navigationProviderLabel(provider);
  for (const item of day.places) {
    const { place, arrivalMinutes, leaveMinutes } = item;
    if (arrivalMinutes === null) continue;
    const startUtc = localToUtc(day.date, arrivalMinutes, day.segment.timezone);
    if (startUtc === null) continue;
    const duration =
      leaveMinutes !== null && leaveMinutes > arrivalMinutes
        ? leaveMinutes - arrivalMinutes
        : leaveMinutes === null
          ? 60
          : 30;
    const endUtc = startUtc + duration * 60_000;

    const descriptionParts: string[] = [];
    descriptionParts.push(
      typeof place.stayMinutes === 'number'
        ? `預計停留 ${place.stayMinutes} 分鐘`
        : '停留時間未填，日曆預設 60 分鐘',
    );
    if (place.mustVisit) descriptionParts.push('必去景點');
    if (place.ticketPrice) {
      descriptionParts.push(`門票（每人）：${place.ticketPrice.amount} ${place.ticketPrice.currency}`);
    }
    if (place.notes) descriptionParts.push(place.notes);
    const placeMapsUrl = navigationCoordUrl(provider, place.coord, place.name);
    descriptionParts.push(`${navLabel} 導航：${placeMapsUrl}`);

    const lines: string[] = [
      'BEGIN:VEVENT',
      `UID:${trip.id}-place-${place.id}@schedmytour`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART:${formatUtc(startUtc)}`,
      `DTEND:${formatUtc(endUtc)}`,
      `SUMMARY:${escapeIcsText(`景點：${place.name}`)}`,
      `LOCATION:${escapeIcsText(place.name)}`,
      `URL:${placeMapsUrl}`,
      `DESCRIPTION:${escapeIcsText(descriptionParts.join('\n'))}`,
      ...alarmLines(escapeIcsText('景點提醒')),
      'END:VEVENT',
    ];
    events.push({ sortKey: startUtc, lines });
  }
  return events;
}

/** 產生 ICS 行事曆檔（城市間交通、住宿入住退房、每日景點排程） */
export function buildIcs(trip: Trip, now: Date = new Date()): string {
  const dtstamp = formatUtc(Number.isNaN(now.getTime()) ? Date.now() : now.getTime());

  const events: IcsEvent[] = [
    ...transferEvents(trip, dtstamp),
    ...lodgingEvents(trip, dtstamp),
  ];
  for (const day of buildItineraryDays(trip)) {
    events.push(...placeEventsForDay(trip, day, dtstamp));
  }
  events.sort((a, b) => a.sortKey - b.sortKey);

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SchedMyTour//Itinerary 1.0//ZH-TW',
    'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${escapeIcsText(trip.name)}`,
    ...events.flatMap((event) => event.lines),
    'END:VCALENDAR',
  ];
  return lines.map((line) => foldIcsLine(line)).join(CRLF) + CRLF;
}
