import { isSegmentScheduleDate, isValidLocalDate } from '../model/dates';
import { createPlace } from '../model/factories';
import { normalizeTags } from '../model/tags';
import type { Coord, Money, Place, Segment, Trip } from '../model/types';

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

const DATE_HEADING_RE =
  /(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{4})\/(\d{1,2})\/(\d{1,2})|(\d{4})\.(\d{1,2})\.(\d{1,2})|(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日)/;

/** 解析標題中的日期（YYYY-MM-DD、YYYY/M/D、YYYY.M.D、YYYY年M月D日），正規化為零填充 YYYY-MM-DD */
function matchHeadingDate(content: string): { raw: string; date: string } | null {
  const match = DATE_HEADING_RE.exec(content);
  if (!match) return null;
  const raw = match[0];
  const groups = match.slice(1).filter((value): value is string => value !== undefined);
  if (groups.length < 3) return null;
  const [y, mo, d] = groups.map(Number);
  const date = `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return { raw, date };
}

/**
 * 解析固定模板的 AI 行程 Markdown：
 *   ## 2026-04-01（三）東京
 *   1. 淺草寺（停留 90 分，必去）
 *   2. 東京晴空塔（停留 60 分）
 *     - 備註：晚上看夜景
 * 也容忍標題用 ###、景點用半形括號或粗體、括號內寫門票與備註；
 * 日期標題另接受 2027/2/7、2027.2.7、2027年2月7日 等常見 AI 輸出格式。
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
      const dateMatch = matchHeadingDate(content);
      if (dateMatch) {
        const { raw, date } = dateMatch;
        if (!isValidLocalDate(date)) {
          warnings.push(`第 ${lineNo} 行日期無效（${raw}），已略過此日`);
          currentDay = null;
          currentPlace = null;
          return;
        }
        const title = content
          .replace(raw, '')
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

/** 把解析出的日期對應到行程的段（依排程日：非尾段 [startDate, endDate)、尾段含 endDate） */
export function planAiDays(trip: Trip, days: AiDayPlan[]): PlannedAiDay[] {
  return days.map((day) => {
    const segment = isValidLocalDate(day.date)
      ? trip.segments.find((s) => isSegmentScheduleDate(trip, s, day.date))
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

/** AI 匯入套用選項 */
export interface AiImportOptions {
  /** 是否把「未標記來源且已分配日期」的既有景點視為舊版 AI 匯入一併配對／刪除（預設 false，保留手動） */
  replaceUnmarked?: boolean;
  /** 寫入 updatedAt 的時間（僅在有實際變更時） */
  now?: Date;
}

export type AiImportChangeKind = 'added' | 'updated' | 'unchanged' | 'deleted' | 'skipped';

/** 單一景點的 diff 結果，供預覽呈現與 C7／C8 對應 */
export interface AiImportChange {
  kind: AiImportChangeKind;
  date: string;
  name: string;
  /** 變更後（新增／更新）或既有（不變／刪除）的 place id；略過沒有 */
  placeId?: string;
  /** 可讀變更摘要（僅 updated 有內容） */
  summary: string[];
  /** 略過原因（僅 skipped） */
  reason?: string;
}

export interface AiImportResult {
  trip: Trip;
  added: number;
  updated: number;
  deleted: number;
  unchanged: number;
  skipped: number;
  changes: AiImportChange[];
}

/** 既有行程中「未標記來源且已分配日期」的景點（legacy 舊資料，供預覽 checkbox 顯示數量） */
export function unmarkedAssignedPlaces(trip: Trip): Place[] {
  return trip.segments.flatMap((s) =>
    s.places.filter((p) => p.source === undefined && p.assignedDate !== null),
  );
}

/** 座標以 6 位小數比較，避免浮點／精度誤差造成誤判變更 */
function sameCoord(a: Coord, b: Coord): boolean {
  return Math.round(a.lat * 1e6) === Math.round(b.lat * 1e6) && Math.round(a.lng * 1e6) === Math.round(b.lng * 1e6);
}

function sameMoney(a: Money | null, b: Money | null): boolean {
  if (a === null || b === null) return a === null && b === null;
  return a.amount === b.amount && a.currency === b.currency;
}

function fmtNum(v: number | null): string {
  return v === null ? '—' : String(v);
}

function fmtTags(tags: string[]): string {
  return tags.length === 0 ? '（無）' : tags.join('、');
}

/** 比較舊 Place 與新檔 ready 景點的 AI 管理欄位，回傳可讀變更摘要（空陣列表示完全相同） */
function comparePlaceFields(oldPlace: Place, newPlace: ResolvedAiPlace): string[] {
  const summary: string[] = [];
  if (!sameCoord(oldPlace.coord, newPlace.coord!)) summary.push('座標變更');

  const oldStay = oldPlace.stayMinutes ?? null;
  const newStay = newPlace.stayMinutes ?? null;
  if (oldStay !== newStay) summary.push(`停留 ${fmtNum(oldStay)}→${fmtNum(newStay)} 分`);

  const oldMust = oldPlace.mustVisit === true;
  const newMust = newPlace.mustVisit === true;
  if (oldMust !== newMust) summary.push(`必去 ${oldMust ? '是' : '否'}→${newMust ? '是' : '否'}`);

  const oldTicket = oldPlace.ticketPrice ?? null;
  const newTicket = newPlace.ticketPrice ?? null;
  if (!sameMoney(oldTicket, newTicket)) {
    if (oldTicket !== null && newTicket !== null) {
      summary.push(`門票 ${oldTicket.amount} ${oldTicket.currency}→${newTicket.amount} ${newTicket.currency}`);
    } else if (newTicket !== null) {
      summary.push(`門票 新增 ${newTicket.amount} ${newTicket.currency}`);
    } else {
      summary.push('門票 移除');
    }
  }

  if ((oldPlace.notes ?? '') !== (newPlace.notes ?? '')) summary.push('備註變更');

  const oldTags = normalizeTags(oldPlace.tags ?? []);
  const newTags = normalizeTags(newPlace.tags ?? []);
  if (oldTags.length !== newTags.length || oldTags.some((t, i) => t !== newTags[i])) {
    summary.push(`標籤 ${fmtTags(oldTags)}→${fmtTags(newTags)}`);
  }
  return summary;
}

/** 覆寫舊 Place 的 AI 管理欄位（沿用 id 與 openingHours／lastEntry／actualTravel 等非 AI 欄位） */
function applyAiFields(target: Place, newPlace: ResolvedAiPlace): void {
  target.coord = { lat: newPlace.coord!.lat, lng: newPlace.coord!.lng };
  target.stayMinutes = newPlace.stayMinutes ?? null;
  target.mustVisit = newPlace.mustVisit;
  target.ticketPrice = newPlace.ticketPrice ? { ...newPlace.ticketPrice } : null;
  target.notes = newPlace.notes ?? '';
  target.tags = normalizeTags(newPlace.tags ?? []);
  target.source = 'ai-import';
}

function hasManualConflict(trip: Trip, date: string, name: string): boolean {
  return trip.segments.some((s) =>
    s.places.some((p) => p.source === undefined && p.assignedDate === date && p.name.trim() === name),
  );
}

/**
 * 以新檔取代舊版 AI 匯入景點（手動景點保留）：
 * - 舊版基準 = trip 內所有 `source === 'ai-import'` 的景點（`replaceUnmarked` 時另納入未標記且已分配者）。
 * - 以「assignedDate + trim(name)」配對，產出新增／更新（含變更摘要）／不變／刪除／略過。
 * - 受影響日期重排為「手動景點依原順序在前、新檔 AI 景點依新檔順序在後」，order 1..n。
 * - 不 mutate 輸入 trip；新檔完全沒有 ready 景點時不刪除舊版。
 */
export function applyAiItineraryImport(
  trip: Trip,
  days: ResolvedAiDay[],
  options: AiImportOptions = {},
): AiImportResult {
  const replaceUnmarked = options.replaceUnmarked === true;
  const now = options.now ?? new Date();

  // 收集新檔 ready 景點（依序）；無效／無座標／段外計入 skipped
  const newPlaces: Array<{ date: string; name: string; segmentId: string; place: ResolvedAiPlace }> = [];
  let skipped = 0;
  for (const day of days) {
    if (!day.segmentId) {
      skipped += day.resolvedPlaces.length;
      continue;
    }
    const segment = trip.segments.find((s) => s.id === day.segmentId);
    if (!segment || !isSegmentScheduleDate(trip, segment, day.date)) {
      skipped += day.resolvedPlaces.length;
      continue;
    }
    for (const rp of day.resolvedPlaces) {
      if (rp.status !== 'ready' || !rp.coord) {
        skipped++;
        continue;
      }
      newPlaces.push({ date: day.date, name: rp.name.trim(), segmentId: segment.id, place: rp });
    }
  }

  const changes: AiImportChange[] = [];
  const updated = structuredClone(trip);

  // 安全守則：新檔完全沒有 ready 景點時，不得刪除舊版（handleAiApply 的按鈕 disabled 之外再防一層）
  if (newPlaces.length === 0) {
    return { trip: updated, added: 0, updated: 0, deleted: 0, unchanged: 0, skipped, changes };
  }

  // 舊版基準：source === 'ai-import'，或 replaceUnmarked 時「未標記來源且已分配」的既有景點。
  // 同一 key 可能有多筆（舊版重複匯入留下的重複景點）：只沿用第一筆，其餘在下方刪除。
  const oldByKey = new Map<string, Array<{ place: Place; segment: Segment }>>();
  const unassignedOldAi: Place[] = [];
  for (const segment of trip.segments) {
    for (const place of segment.places) {
      const isAi = place.source === 'ai-import';
      const isUnmarkedAssigned = place.source === undefined && replaceUnmarked && place.assignedDate !== null;
      if (!isAi && !isUnmarkedAssigned) continue;
      if (place.assignedDate === null) {
        // 已標記 AI 來源但被移回候選池的舊景點：重匯時仍視為舊版移除，避免池內舊 AI 景點與新檔重複累積。
        // 未標記來源的候選池景點（手動）不受影響。
        if (isAi) unassignedOldAi.push(place);
        continue;
      }
      const key = `${place.assignedDate}:${place.name.trim()}`;
      const list = oldByKey.get(key) ?? [];
      list.push({ place, segment });
      oldByKey.set(key, list);
    }
  }
  const keptOldIds = new Set<string>();
  const processedNewKeys = new Set<string>();
  const dateAiIds = new Map<string, string[]>();
  const affectedDates = new Set<string>();

  let added = 0;
  let updatedCount = 0;
  let unchanged = 0;

  const pushAiId = (date: string, id: string): void => {
    const list = dateAiIds.get(date) ?? [];
    list.push(id);
    dateAiIds.set(date, list);
  };

  for (const np of newPlaces) {
    const key = `${np.date}:${np.name}`;
    if (processedNewKeys.has(key)) {
      skipped++;
      changes.push({
        kind: 'skipped',
        date: np.date,
        name: np.name,
        summary: [],
        reason: '新檔同一天有重複景點，略過',
      });
      continue;
    }
    processedNewKeys.add(key);
    const old = oldByKey.get(key)?.[0];
    if (old) {
      keptOldIds.add(old.place.id);
      const summary = comparePlaceFields(old.place, np.place);
      const targetSeg = updated.segments.find((s) => s.id === old.segment.id);
      const targetPlace = targetSeg?.places.find((p) => p.id === old.place.id);
      if (targetPlace) {
        pushAiId(np.date, targetPlace.id);
        if (summary.length > 0) {
          applyAiFields(targetPlace, np.place);
          changes.push({ kind: 'updated', date: np.date, name: np.name, placeId: targetPlace.id, summary });
          updatedCount++;
          affectedDates.add(np.date);
        } else if (targetPlace.source !== 'ai-import') {
          // replaceUnmarked 配對到完全相同內容的未標記舊景點：仍補上來源標記，後續匯入才會視為舊版 AI 景點
          targetPlace.source = 'ai-import';
          changes.push({ kind: 'updated', date: np.date, name: np.name, placeId: targetPlace.id, summary: ['補上 AI 來源標記'] });
          updatedCount++;
          affectedDates.add(np.date);
        } else {
          changes.push({ kind: 'unchanged', date: np.date, name: np.name, placeId: targetPlace.id, summary: [] });
          unchanged++;
        }
      } else {
        // 理論上不會發生（clone 前後 id 一致）；退化為新增
        const newId = createAddedPlace(updated, np, changes);
        if (newId !== null) {
          added++;
          pushAiId(np.date, newId);
          affectedDates.add(np.date);
        } else {
          skipped++;
        }
      }
      continue;
    }

    if (hasManualConflict(trip, np.date, np.name)) {
      skipped++;
      changes.push({
        kind: 'skipped',
        date: np.date,
        name: np.name,
        summary: [],
        reason: '同日已有同名手動景點，略過以免重複',
      });
      continue;
    }

    const newId = createAddedPlace(updated, np, changes);
    if (newId !== null) {
      added++;
      pushAiId(np.date, newId);
      affectedDates.add(np.date);
    } else {
      skipped++;
    }
  }

  // 舊版 AI 有、新檔沒有（含同 key 的重複舊景點）→ 刪除
  let deleted = 0;
  for (const entries of oldByKey.values()) {
    for (const { place } of entries) {
      if (keptOldIds.has(place.id)) continue;
      deleted++;
      affectedDates.add(place.assignedDate!);
      changes.push({ kind: 'deleted', date: place.assignedDate!, name: place.name.trim(), placeId: place.id, summary: [] });
    }
  }
  for (const place of unassignedOldAi) {
    if (keptOldIds.has(place.id)) continue;
    deleted++;
    changes.push({ kind: 'deleted', date: '', name: place.name.trim(), placeId: place.id, summary: [] });
  }
  if (deleted > 0) {
    const deleteIds = new Set(
      changes.filter((c) => c.kind === 'deleted').map((c) => c.placeId!),
    );
    for (const segment of updated.segments) {
      segment.places = segment.places.filter((p) => !deleteIds.has(p.id));
    }
  }

  // 重建受影響日期的 order：手動景點依原 order 在前，新檔 AI 景點依新檔順序在後
  if (affectedDates.size > 0) {
    for (const segment of updated.segments) {
      const manualOrder = new Map<string, Place[]>();
      for (const p of segment.places) {
        if (p.source !== undefined || p.assignedDate === null) continue;
        if (!affectedDates.has(p.assignedDate)) continue;
        const list = manualOrder.get(p.assignedDate) ?? [];
        list.push(p);
        manualOrder.set(p.assignedDate, list);
      }
      for (const list of manualOrder.values()) {
        list.sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));
      }
      for (const date of affectedDates) {
        if (!isSegmentScheduleDate(updated, segment, date)) continue;
        const ids = [...(manualOrder.get(date)?.map((p) => p.id) ?? []), ...(dateAiIds.get(date) ?? [])];
        let order = 1;
        for (const id of ids) {
          const p = segment.places.find((pl) => pl.id === id);
          if (p) p.order = order++;
        }
      }
    }
  }

  if (added > 0 || updatedCount > 0 || deleted > 0) {
    updated.updatedAt = now.toISOString();
  }

  return {
    trip: updated,
    added,
    updated: updatedCount,
    deleted,
    unchanged,
    skipped,
    changes,
  };
}

/** 建立新 Place（source='ai-import'）並加入對應段的 places，回傳新 id（找不到段回 null） */
function createAddedPlace(
  updated: Trip,
  np: { date: string; name: string; segmentId: string; place: ResolvedAiPlace },
  changes: AiImportChange[],
): string | null {
  const segment = updated.segments.find((s) => s.id === np.segmentId);
  if (!segment) return null;
  const created = createPlace({
    segmentId: segment.id,
    name: np.name,
    coord: np.place.coord!,
    assignedDate: np.date,
    order: 1,
    stayMinutes: np.place.stayMinutes,
    mustVisit: np.place.mustVisit,
  });
  created.source = 'ai-import';
  if (np.place.ticketPrice) created.ticketPrice = { ...np.place.ticketPrice };
  if (np.place.notes) created.notes = np.place.notes;
  if (np.place.tags && np.place.tags.length > 0) created.tags = normalizeTags(np.place.tags);
  segment.places.push(created);
  changes.push({ kind: 'added', date: np.date, name: np.name, placeId: created.id, summary: [] });
  return created.id;
}
