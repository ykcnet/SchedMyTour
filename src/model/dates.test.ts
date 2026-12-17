import { describe, expect, it } from 'vitest';
import {
  addDays,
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
} from './dates';

describe('日期與時間工具', () => {
  it('驗證當地日期格式與真實日曆日', () => {
    expect(isValidLocalDate('2026-04-01')).toBe(true);
    expect(isValidLocalDate('2024-02-29')).toBe(true);
    expect(isValidLocalDate('2026-02-29')).toBe(false);
    expect(isValidLocalDate('2026-13-01')).toBe(false);
    expect(isValidLocalDate('2026-4-1')).toBe(false);
    expect(isValidLocalDate('')).toBe(false);
  });

  it('驗證 HH:mm 與當地日期時間', () => {
    expect(isValidTime('09:05')).toBe(true);
    expect(isValidTime('24:00')).toBe(false);
    expect(isValidTime('9:05')).toBe(false);
    expect(isValidLocalDateTime('2026-04-01T08:00')).toBe(true);
    expect(isValidLocalDateTime('2026-04-01 08:00')).toBe(false);
    expect(isValidLocalDateTime('2026-04-01T08:00Z')).toBe(false);
    expect(isValidLocalDateTime('2026-02-30T08:00')).toBe(false);
  });

  it('addDays 與 diffDays 跨月、跨年與閏年正確', () => {
    expect(addDays('2026-04-01', 3)).toBe('2026-04-04');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(diffDays('2026-04-01', '2026-04-04')).toBe(3);
    expect(diffDays('2026-04-04', '2026-04-01')).toBe(-3);
    expect(diffDays('2026-12-31', '2027-01-01')).toBe(1);
  });

  it('星期與排程日', () => {
    expect(weekdayOf('2026-04-01')).toBe('wed');
    expect(weekdayOf('2026-04-04')).toBe('sat');
    expect(weekdayOf('2026-04-05')).toBe('sun');
    expect(scheduleDates('2026-04-01', '2026-04-04')).toEqual([
      '2026-04-01',
      '2026-04-02',
      '2026-04-03',
    ]);
    expect(scheduleDates('2026-04-01', '2026-04-01')).toEqual([]);
  });

  it('時區轉換：日本、台灣、紐約（含夏令時間）', () => {
    expect(localDateTimeToUtc('2026-04-01T12:00', 'Asia/Tokyo')).toBe(Date.UTC(2026, 3, 1, 3, 0));
    expect(localDateTimeToUtc('2026-04-01T08:00', 'Asia/Taipei')).toBe(Date.UTC(2026, 3, 1, 0, 0));
    // 紐約 7 月為 EDT（UTC−4）、1 月為 EST（UTC−5）
    expect(localDateTimeToUtc('2026-07-01T12:00', 'America/New_York')).toBe(
      Date.UTC(2026, 6, 1, 16, 0),
    );
    expect(localDateTimeToUtc('2026-01-15T12:00', 'America/New_York')).toBe(
      Date.UTC(2026, 1 - 1, 15, 17, 0),
    );
    // 夏令時間開始日（2026-03-08 02:00 跳至 03:00）
    expect(localDateTimeToUtc('2026-03-08T03:00', 'America/New_York')).toBe(
      Date.UTC(2026, 2, 8, 7, 0),
    );
  });

  it('檢驗 IANA 時區名稱', () => {
    expect(isValidTimeZone('Asia/Tokyo')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Mars/Phobos')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });

  it('時間分鐘換算與格式化', () => {
    expect(minutesOfTime('09:45')).toBe(585);
    expect(formatMinutes(585)).toBe('09:45');
    expect(formatMinutes(1440)).toBe('00:00');
    expect(datePart('2026-04-01T08:00')).toBe('2026-04-01');
  });
});
