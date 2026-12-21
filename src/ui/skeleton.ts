import { isValidLocalDate } from '../model/dates';
import { createSegment } from '../model/factories';
import { syncAutoTransfers } from '../model/nodes';
import type { Money, Segment, Trip } from '../model/types';
import { validateExportFile } from '../model/validate';
import { buildExportFile } from '../storage/export';

export interface SkeletonSegmentInput {
  id: string;
  destinationName: string;
  startDate: string;
  endDate: string;
  timezone: string;
  lodgingBudgetPerNight: Money | null;
  placeRadiusKm: number | null;
}

export interface SkeletonInput {
  name: string;
  originName: string;
  originTimezone: string;
  startDate: string;
  endDate: string;
  travelers: number;
  primaryCurrency: string;
  exchangeRates: Record<string, number>;
  totalBudget: number | null;
  dailyMaxMinutes: number | null;
  dayStartTime: string;
  navigationProvider: string;
  segments: SkeletonSegmentInput[];
}

export interface SkeletonChangeSummary {
  addedSegments: number;
  movedPlaces: number;
  removedDayTrips: number;
  deletedSegments: number;
  deletedPlaces: number;
  deletedDayTrips: number;
  deletedLodgings: number;
  removedTransfers: number;
}

export function hasDestructiveChanges(summary: SkeletonChangeSummary): boolean {
  return (
    summary.movedPlaces > 0 ||
    summary.removedDayTrips > 0 ||
    summary.deletedSegments > 0 ||
    summary.removedTransfers > 0
  );
}

export function describeSummary(summary: SkeletonChangeSummary): string[] {
  const lines: string[] = [];
  if (summary.deletedSegments > 0) {
    lines.push(
      `刪除 ${summary.deletedSegments} 段，連帶刪除 ${summary.deletedPlaces} 個景點、${summary.deletedLodgings} 筆住宿、${summary.deletedDayTrips} 筆當日往返設定、${summary.removedTransfers} 筆城市間交通記錄`,
    );
  } else if (summary.removedTransfers > 0) {
    lines.push(`有 ${summary.removedTransfers} 筆城市間交通記錄對應的節點已變更，將被移除（新節點為空白）`);
  }
  if (summary.addedSegments > 0) lines.push(`新增 ${summary.addedSegments} 段`);
  if (summary.movedPlaces > 0) lines.push(`有 ${summary.movedPlaces} 個已分配景點超出新排程日，將移回候選池`);
  if (summary.removedDayTrips > 0) lines.push(`有 ${summary.removedDayTrips} 筆當日往返設定超出新排程日，將被刪除`);
  return lines;
}

/**
 * 依骨架表單內容建立更新後的行程與變更摘要（規格 4.10 連動規則）。
 * 純函式，不寫入儲存層；UI 先顯示摘要讓使用者確認再儲存。
 */
export function buildSkeletonUpdate(
  original: Trip,
  input: SkeletonInput,
  now: Date = new Date(),
): { trip: Trip; summary: SkeletonChangeSummary } {
  const summary: SkeletonChangeSummary = {
    addedSegments: 0,
    movedPlaces: 0,
    removedDayTrips: 0,
    deletedSegments: 0,
    deletedPlaces: 0,
    deletedDayTrips: 0,
    deletedLodgings: 0,
    removedTransfers: 0,
  };

  const existingById = new Map(original.segments.map((s) => [s.id, s] as const));
  const keptIds = new Set(input.segments.map((s) => s.id));
  for (const old of original.segments) {
    if (keptIds.has(old.id)) continue;
    summary.deletedSegments++;
    summary.deletedPlaces += old.places.length;
    summary.deletedDayTrips += old.dayTrips.length;
    if (old.lodging) summary.deletedLodgings++;
  }

  const segments: Segment[] = input.segments.map((inp) => {
    const old = existingById.get(inp.id);
    const base: Segment = old
      ? structuredClone(old)
      : createSegment({
          destinationName: inp.destinationName,
          startDate: inp.startDate,
          endDate: inp.endDate,
          timezone: inp.timezone,
        });
    if (!old) summary.addedSegments++;
    base.destinationName = inp.destinationName;
    base.startDate = inp.startDate;
    base.endDate = inp.endDate;
    base.timezone = inp.timezone;
    base.lodgingBudgetPerNight = inp.lodgingBudgetPerNight;
    base.placeRadiusKm = inp.placeRadiusKm;

    const windowValid = isValidLocalDate(inp.startDate) && isValidLocalDate(inp.endDate);
    // 尾段（endDate === 行程 endDate）的回程日也屬可排程日，保留該日景點／當日往返；非尾段維持 [startDate, endDate)
    const isLast = inp.endDate === input.endDate;
    const inWindow = (date: string): boolean =>
      windowValid &&
      isValidLocalDate(date) &&
      date >= inp.startDate &&
      (date < inp.endDate || (isLast && date === inp.endDate));
    for (const place of base.places) {
      if (place.assignedDate === null) continue;
      if (!inWindow(place.assignedDate)) {
        place.assignedDate = null;
        place.order = null;
        summary.movedPlaces++;
      }
    }
    const keptDayTrips = base.dayTrips.filter((dt) => inWindow(dt.date));
    summary.removedDayTrips += base.dayTrips.length - keptDayTrips.length;
    base.dayTrips = keptDayTrips;
    return base;
  });

  segments.sort((a, b) => a.startDate.localeCompare(b.startDate));

  const draft: Trip = {
    ...original,
    name: input.name,
    origin: { ...original.origin, name: input.originName, timezone: input.originTimezone },
    startDate: input.startDate,
    endDate: input.endDate,
    travelers: input.travelers,
    primaryCurrency: input.primaryCurrency,
    exchangeRates: input.exchangeRates,
    totalBudget: input.totalBudget,
    dailyMaxMinutes: input.dailyMaxMinutes,
    dayStartTime: input.dayStartTime,
    navigationProvider: input.navigationProvider as Trip['navigationProvider'],
    segments,
    updatedAt: now.toISOString(),
  };
  const transfers = syncAutoTransfers({ ...draft, transfers: original.transfers }, segments);
  const newTransferIds = new Set(transfers.map((t) => t.id));
  summary.removedTransfers = original.transfers.filter((t) => !newTransferIds.has(t.id)).length;
  draft.transfers = transfers;

  return { trip: draft, summary };
}

/** 驗證骨架表單的結構與段區間連續性；回傳空陣列代表可儲存 */
export function validateSkeletonUpdate(original: Trip, input: SkeletonInput, now: Date = new Date()): string[] {
  const { trip } = buildSkeletonUpdate(original, input, now);
  const validation = validateExportFile(buildExportFile([trip], now));
  if (!validation.ok) {
    return validation.errors.map((e) => e.replace(/^trips\[\d+\]\.?/, ''));
  }
  if (trip.startDate === trip.endDate) return [];

  const errors: string[] = [];
  if (trip.segments.length === 0) return ['非單日行程至少需要一個段'];
  if (trip.segments[0]!.startDate !== trip.startDate) {
    errors.push('第 1 段起始日必須等於行程起始日');
  }
  for (let i = 0; i + 1 < trip.segments.length; i++) {
    const a = trip.segments[i]!;
    const b = trip.segments[i + 1]!;
    if (a.endDate < b.startDate) {
      errors.push(`段「${a.destinationName}」與「${b.destinationName}」之間有日期缺口（${a.endDate} → ${b.startDate}）`);
    } else if (a.endDate > b.startDate) {
      errors.push(`段「${a.destinationName}」與「${b.destinationName}」日期重疊（${b.startDate}–${a.endDate}）`);
    }
  }
  const last = trip.segments[trip.segments.length - 1]!;
  if (last.endDate !== trip.endDate) errors.push('最後一段結束日必須等於行程結束日');
  return errors;
}

/** 解析匯率表文字（每行「幣別=匯率」，例如 JPY=0.215） */
export function parseExchangeRatesText(text: string): { rates: Record<string, number>; errors: string[] } {
  const rates: Record<string, number> = {};
  const errors: string[] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (line === '') return;
    const match = /^([A-Za-z]{3})\s*=\s*(\S+)$/.exec(line);
    if (!match) {
      errors.push(`匯率表第 ${index + 1} 行格式錯誤（需為 幣別=匯率，例如 JPY=0.215）`);
      return;
    }
    const currency = match[1]!.toUpperCase();
    const rate = Number(match[2]);
    if (!Number.isFinite(rate) || rate <= 0) {
      errors.push(`匯率表第 ${index + 1} 行（${currency}）匯率必須是大於 0 的數字`);
      return;
    }
    rates[currency] = rate;
  });
  return { rates, errors };
}
