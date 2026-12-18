import { isValidLocalDate } from '../model/dates';
import { createPlace } from '../model/factories';
import { normalizeTags } from '../model/tags';
import type { Coord, Money, Trip } from '../model/types';

export interface AiPlacePlan {
  name: string;
  stayMinutes: number | null;
  mustVisit: boolean;
  ticketPrice: Money | null;
  notes: string;
}

export interface AiDayPlan {
  date: string;
  title: string;
  places: AiPlacePlan[];
}

export interface ParsedAiItinerary {
  days: AiDayPlan[];
  warnings: string[];
}

function appendNote(place: AiPlacePlan, text: string): void {
  const value = text.trim();
  if (value === '') return;
  place.notes = place.notes === '' ? value : `${place.notes}；${value}`;
}

function parseMetaPart(place: AiPlacePlan, rawPart: string): void {
  const part = rawPart.trim();
  if (part === '') return;
  const stay =
    /^(?:停留\s*)?(\d+(?:\.\d+)?)\s*(?:分鐘|分)$/.exec(part) ??
    /^停留\s*(\d+(?:\.\d+)?)\s*$/.exec(part);
  if (stay && Number.isFinite(Number(stay[1])) && Number(stay[1]) >= 0) {
    place.stayMinutes = Number(stay[1]);
    return;
  }
  if (/^(?:★\s*)?必去(?:景點)?$/.test(part)) {
    place.mustVisit = true;
    return;
  }
  const ticket = /^(?:門票[:：]?\s*)?(\d+(?:\.\d+)?)\s*([A-Za-z]{3})$/.exec(part);
  if (ticket && Number.isFinite(Number(ticket[1])) && Number(ticket[1]) >= 0) {
    place.ticketPrice = { amount: Number(ticket[1]), currency: ticket[2]!.toUpperCase() };
    return;
  }
  if (part === '免費') return;
  appendNote(place, part);
}

function parsePlaceContent(content: string): AiPlacePlan {
  const clean = content.replace(/\*\*/g, '').trim();
  let name = clean;
  let meta = '';
  const paren = /^(.*?)\s*(?:（([^（）]*)）|\(([^()]*)\))\s*$/.exec(clean);
  if (paren && paren[1]!.trim() !== '') {
    name = paren[1]!.trim();
    meta = (paren[2] ?? paren[3] ?? '').trim();
  }
  name = name.replace(/^[-*]\s*/, '').replace(/[:：]\s*$/, '').trim();
  if (name === '') name = clean;

  const place: AiPlacePlan = {
    name,
    stayMinutes: null,
    mustVisit: false,
    ticketPrice: null,
    notes: '',
  };
  if (meta !== '') {
    for (const rawPart of meta.split(/[,，、;；]/)) parseMetaPart(place, rawPart);
  }
  return place;
}

/**
 * 解析固定模板的 AI 行程 Markdown：
 *   ## 2026-04-01（三）東京
 *   1. 淺草寺（停留 90 分，必去）
 *   2. 東京晴空塔（停留 60 分）
 *     - 備註：晚上看夜景
 * 也容忍標題用 ###、景點用半形括號或粗體、括號內寫門票與備註。
 */
export function parseAiItineraryMarkdown(text: string): ParsedAiItinerary {
  const days: AiDayPlan[] = [];
  const warnings: string[] = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let currentDay: AiDayPlan | null = null;
  let currentPlace: AiPlacePlan | null = null;

  lines.forEach((raw, index) => {
    const line = raw.trim();
    const lineNo = index + 1;
    if (line === '') return;

    const heading = /^\s{0,3}(#{2,6})\s+(.*)$/.exec(raw);
    if (heading) {
      const content = heading[2]!.replace(/\*\*/g, '').trim();
      const dateMatch = /(\d{4}-\d{2}-\d{2})/.exec(content);
      if (dateMatch) {
        const date = dateMatch[1]!;
        if (!isValidLocalDate(date)) {
          warnings.push(`第 ${lineNo} 行日期無效（${date}），已略過此日`);
          currentDay = null;
          currentPlace = null;
          return;
        }
        const title = content
          .replace(date, '')
          .trim()
          .replace(/^[（(]\s*[一二三四五六日天]\s*[)）]/, '')
          .replace(/^[\s\-—–:：]+/, '')
          .replace(/[\s\-—–:：]+$/, '')
          .trim();
        currentDay = { date, title, places: [] };
        days.push(currentDay);
        currentPlace = null;
        return;
      }
      currentDay = null;
      currentPlace = null;
      return;
    }

    if (!currentDay) {
      if (!line.startsWith('>') && line !== '---' && line !== '***' && !/^#{1,6}\s/.test(line)) {
        warnings.push(`第 ${lineNo} 行不在任何日期標題下，已略過：${line}`);
      }
      return;
    }

    const placeMatch = /^\s*\d+\s*[.、)）]\s+(.+)$/.exec(raw);
    if (placeMatch) {
      const place = parsePlaceContent(placeMatch[1]!);
      currentDay.places.push(place);
      currentPlace = place;
      return;
    }

    const bullet = /^\s*[-*]\s+(.+)$/.exec(raw);
    if (bullet && currentPlace) {
      const content = bullet[1]!.replace(/\*\*/g, '').trim();
      const note = /^(?:備註|註記|說明)[:：]\s*(.*)$/.exec(content);
      if (note) {
        appendNote(currentPlace, note[1]!);
        return;
      }
      const stay = /^(?:停留|停留時間)[:：]?\s*(\d+(?:\.\d+)?)\s*(?:分鐘|分)?$/.exec(content);
      if (stay) {
        currentPlace.stayMinutes = Number(stay[1]);
        return;
      }
      const ticket = /^門票[:：]?\s*(\d+(?:\.\d+)?)\s*([A-Za-z]{3})$/.exec(content);
      if (ticket) {
        currentPlace.ticketPrice = { amount: Number(ticket[1]), currency: ticket[2]!.toUpperCase() };
        return;
      }
      if (/^(?:★\s*)?必去(?:景點)?$/.test(content)) {
        currentPlace.mustVisit = true;
        return;
      }
      appendNote(currentPlace, content);
      return;
    }

    if (line === '---' || line === '***' || line.startsWith('>')) return;
    warnings.push(`第 ${lineNo} 行無法解析，已略過：${line}`);
  });

  return { days, warnings };
}

export interface PlannedAiDay extends AiDayPlan {
  segmentId: string | null;
  segmentName: string | null;
}

/** 把解析出的日期對應到行程的段（須落在該段排程日 [startDate, endDate) 內） */
export function planAiDays(trip: Trip, days: AiDayPlan[]): PlannedAiDay[] {
  return days.map((day) => {
    const segment = isValidLocalDate(day.date)
      ? trip.segments.find((s) => day.date >= s.startDate && day.date < s.endDate)
      : undefined;
    return {
      ...day,
      segmentId: segment?.id ?? null,
      segmentName: segment?.destinationName ?? null,
    };
  });
}

export interface ResolvedAiPlace extends AiPlacePlan {
  coord: Coord | null;
  status: 'ready' | 'no-coord';
  /** 依 OSM category／type 推測的標籤（buildResolvedDays 附加） */
  tags?: string[];
}

export interface ResolvedAiDay extends PlannedAiDay {
  resolvedPlaces: ResolvedAiPlace[];
}

/**
 * 將已解析且取得座標的 AI 行程景點加入對應段的對應日期：
 * 新景點接在該日既有景點之後（order 連號）；無效日期或無座標者略過。
 */
export function applyAiItineraryImport(
  trip: Trip,
  days: ResolvedAiDay[],
  now: Date = new Date(),
): { trip: Trip; added: number; skipped: number } {
  const updated = structuredClone(trip);
  let added = 0;
  let skipped = 0;

  for (const day of days) {
    if (!day.segmentId) {
      skipped += day.resolvedPlaces.length;
      continue;
    }
    const segment = updated.segments.find((s) => s.id === day.segmentId);
    if (!segment || day.date < segment.startDate || day.date >= segment.endDate) {
      skipped += day.resolvedPlaces.length;
      continue;
    }
    let nextOrder =
      segment.places
        .filter((p) => p.assignedDate === day.date)
        .reduce((max, p) => Math.max(max, p.order ?? 0), 0) + 1;
    for (const place of day.resolvedPlaces) {
      if (place.status !== 'ready' || !place.coord) {
        skipped++;
        continue;
      }
      const created = createPlace({
        segmentId: segment.id,
        name: place.name,
        coord: place.coord,
        assignedDate: day.date,
        order: nextOrder,
        stayMinutes: place.stayMinutes,
        mustVisit: place.mustVisit,
      });
      nextOrder++;
      if (place.ticketPrice) created.ticketPrice = place.ticketPrice;
      if (place.notes) created.notes = place.notes;
      if (place.tags && place.tags.length > 0) created.tags = normalizeTags(place.tags);
      segment.places.push(created);
      added++;
    }
  }

  updated.updatedAt = now.toISOString();
  return { trip: updated, added, skipped };
}
