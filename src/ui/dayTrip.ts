import { isValidLocalDate } from '../model/dates';
import { newId } from '../model/factories';
import type { DayTrip, DayTripMode, Trip } from '../model/types';

export interface DayTripFormInput {
  date: string;
  mode: DayTripMode;
  centerName: string;
  centerLat: string;
  centerLng: string;
  radiusKm: string;
  roundTripMinutes: string;
  notes: string;
}

const DAYTRIP_MODES: DayTripMode[] = ['hsr', 'train', 'bus', 'drive', 'other'];

/**
 * 新增或更新當日往返設定：
 * - 不傳 editingDayTripId：新增一筆，日期不可與既有設定重複
 * - 傳 editingDayTripId：更新該筆（保留 id），可改到沒有其他設定的日期
 */
export function buildDayTripUpsert(
  trip: Trip,
  segmentId: string,
  input: DayTripFormInput,
  now: Date = new Date(),
  editingDayTripId?: string,
): Trip {
  const updated = structuredClone(trip);
  const segment = updated.segments.find((s) => s.id === segmentId);
  if (!segment) throw new Error('找不到對應的段');

  const existing =
    editingDayTripId !== undefined
      ? segment.dayTrips.find((d) => d.id === editingDayTripId)
      : undefined;
  if (editingDayTripId !== undefined && !existing) throw new Error('找不到當日往返設定');

  if (!isValidLocalDate(input.date) || input.date < segment.startDate || input.date >= segment.endDate) {
    throw new Error('當日往返日日期必須落在該段排程日內');
  }
  if (segment.dayTrips.some((d) => d.date === input.date && d.id !== editingDayTripId)) {
    throw new Error('該日期已有當日往返設定，請先移除再新增');
  }

  const clean = (value: string): string => value.trim();
  if (!DAYTRIP_MODES.includes(input.mode)) throw new Error('主要交通方式無效');

  const centerName = clean(input.centerName);
  if (centerName === '') throw new Error('目的地中心點名稱必填');

  const lat = Number(input.centerLat);
  const lng = Number(input.centerLng);
  if (
    clean(input.centerLat) === '' ||
    clean(input.centerLng) === '' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng)
  ) {
    throw new Error('中心點座標必須是有效數字');
  }
  if (lat < -90 || lat > 90) throw new Error('緯度必須介於 -90 到 90');
  if (lng < -180 || lng > 180) throw new Error('經度必須介於 -180 到 180');

  const radiusText = clean(input.radiusKm);
  let radiusKm: number | null = null;
  if (radiusText !== '') {
    const radius = Number(radiusText);
    if (!Number.isFinite(radius) || radius <= 0) {
      throw new Error('當日往返半徑必須是大於 0 的數字（留空表示不限）');
    }
    radiusKm = radius;
  }

  let roundTripMinutes: number | null = null;
  const tripText = clean(input.roundTripMinutes);
  if (tripText !== '') {
    const value = Number(tripText);
    if (!Number.isFinite(value) || value < 0) {
      throw new Error('來回交通時間必須是非負數字');
    }
    roundTripMinutes = value;
  }

  const dayTrip: DayTrip = {
    id: existing?.id ?? newId(),
    segmentId,
    date: input.date,
    mode: input.mode,
    centerName,
    centerCoord: { lat, lng },
    radiusKm,
    roundTripMinutes,
    notes: clean(input.notes),
  };
  if (existing) {
    segment.dayTrips = segment.dayTrips.map((d) => (d.id === existing.id ? dayTrip : d));
  } else {
    segment.dayTrips.push(dayTrip);
  }
  segment.dayTrips.sort((a, b) => a.date.localeCompare(b.date));
  updated.updatedAt = now.toISOString();
  return updated;
}

export function removeDayTrip(
  trip: Trip,
  segmentId: string,
  date: string,
  now: Date = new Date(),
): Trip {
  const updated = structuredClone(trip);
  const segment = updated.segments.find((s) => s.id === segmentId);
  if (!segment) throw new Error('找不到對應的段');
  segment.dayTrips = segment.dayTrips.filter((d) => d.date !== date);
  updated.updatedAt = now.toISOString();
  return updated;
}

export const DAYTRIP_MODE_LABELS: Record<DayTripMode, string> = {
  hsr: '高鐵',
  train: '火車',
  bus: '巴士',
  drive: '自駕',
  other: '其他',
};
