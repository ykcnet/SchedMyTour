import type { LocalDate, LocalDateTime, LocalTime, Weekday } from './types';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;

const DAY_MS = 86_400_000;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isValidLocalDate(value: unknown): value is LocalDate {
  if (typeof value !== 'string') return false;
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12) return false;
  return day >= 1 && day <= daysInMonth(year, month);
}

export function isValidTime(value: unknown): value is LocalTime {
  return typeof value === 'string' && TIME_RE.test(value);
}

export function isValidLocalDateTime(value: unknown): value is LocalDateTime {
  if (typeof value !== 'string') return false;
  const m = DATETIME_RE.exec(value);
  if (!m) return false;
  return isValidLocalDate(`${m[1]}-${m[2]}-${m[3]}`);
}

export function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim() === '') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function datePart(localDateTime: string): LocalDate {
  return localDateTime.slice(0, 10);
}

function parseParts(date: LocalDate): [number, number, number] {
  const m = DATE_RE.exec(date);
  if (!m) throw new Error(`無效日期：${date}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function addDays(date: LocalDate, days: number): LocalDate {
  const [y, mo, d] = parseParts(date);
  const next = new Date(Date.UTC(y, mo - 1, d) + days * DAY_MS);
  const yy = String(next.getUTCFullYear()).padStart(4, '0');
  const mm = String(next.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(next.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/** 回傳 b − a 的天數（皆視為當地日曆日） */
export function diffDays(a: LocalDate, b: LocalDate): number {
  const [ay, am, ad] = parseParts(a);
  const [by, bm, bd] = parseParts(b);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / DAY_MS);
}

const WEEKDAYS: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export function weekdayOf(date: LocalDate): Weekday {
  const [y, mo, d] = parseParts(date);
  return WEEKDAYS[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()] as Weekday;
}

/** 列出段排程日 `[startDate, endDate)` */
export function scheduleDates(startDate: LocalDate, endDate: LocalDate): LocalDate[] {
  const dates: LocalDate[] = [];
  const nights = diffDays(startDate, endDate);
  for (let i = 0; i < nights; i++) dates.push(addDays(startDate, i));
  return dates;
}

export function minutesOfTime(time: LocalTime): number {
  const m = TIME_RE.exec(time);
  if (!m) throw new Error(`無效時間：${time}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

export function formatMinutes(minutes: number): LocalTime {
  const rounded = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h = String(Math.floor(rounded / 60)).padStart(2, '0');
  const m = String(rounded % 60).padStart(2, '0');
  return `${h}:${m}`;
}

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function getDtf(timeZone: string): Intl.DateTimeFormat {
  let dtf = dtfCache.get(timeZone);
  if (!dtf) {
    dtf = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    dtfCache.set(timeZone, dtf);
  }
  return dtf;
}

/** 指定時區在某一瞬間的 UTC 偏移（毫秒） */
function tzOffsetMs(instantMs: number, timeZone: string): number {
  const parts = getDtf(timeZone).formatToParts(new Date(instantMs));
  const get = (type: Intl.DateTimeFormatPartTypes): number => {
    const part = parts.find((p) => p.type === type);
    return part ? Number(part.value) : NaN;
  };
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return asUtc - instantMs;
}

/** 將「當地日期時間 + IANA 時區」轉為 UTC 時間戳（毫秒） */
export function localDateTimeToUtc(local: LocalDateTime, timeZone: string): number {
  const m = DATETIME_RE.exec(local);
  if (!m) throw new Error(`無效日期時間：${local}`);
  const guess = Date.UTC(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
  );
  const offset1 = tzOffsetMs(guess, timeZone);
  let ts = guess - offset1;
  const offset2 = tzOffsetMs(ts, timeZone);
  if (offset2 !== offset1) ts = guess - offset2;
  return ts;
}
