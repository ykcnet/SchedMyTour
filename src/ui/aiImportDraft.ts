import type { Coord, Trip } from '../model/types';
import type { ParsedAiItinerary, PlannedAiDay } from './aiItinerary';
import { planAiDays } from './aiItinerary';

/** 單一景點的座標查詢結果：成功帶座標、顯示名與 OSM 分類（可選），失敗帶原因 */
export type AiGeoResult =
  | { status: 'ok'; coord: Coord; displayName: string; category?: string; type?: string }
  | { status: 'failed'; reason: string };

/**
 * AI 匯入草稿：貼上的 Markdown 與解析／查座標結果。
 * - `parsed === null` → 只存了輸入文字（input-only）
 * - `parsed !== null` → 已解析並有完整 results（preview）
 */
export interface AiImportDraft {
  version: 1;
  tripId: string;
  savedAt: string;
  rawText: string;
  parsed: ParsedAiItinerary | null;
  results: Record<string, AiGeoResult>;
}

/** 步驟 5「匯入 AI 行程 Markdown」面板的即時狀態（error/progress 不持久化） */
export interface AiImportState {
  phase: 'input' | 'geocoding' | 'preview';
  parsed: ParsedAiItinerary | null;
  planned: PlannedAiDay[] | null;
  results: Record<string, AiGeoResult>;
  progress: { done: number; total: number };
  error: string | null;
  /** 是否把「未標記來源且已分配」的既有景點視為舊版 AI 匯入一併取代（預覽 checkbox，不持久化） */
  replaceUnmarked: boolean;
  /** 匯入前清除本行程所有既有景點（含手動景點與候選池；預覽 checkbox，不持久化） */
  clearExisting: boolean;
}

export const AI_IMPORT_DRAFT_KEY = 'schedmytour:ai-import-draft:v1';
export const AI_IMPORT_DRAFT_VERSION = 1;
/** rawText 上限（字元），超過會截斷，避免 localStorage 塞爆 */
export const MAX_RAW_TEXT_CHARS = 200_000;

export interface AiImportDraftStore {
  get(tripId: string): AiImportDraft | null;
  saveInput(tripId: string, rawText: string, now?: Date): void;
  saveParsed(
    tripId: string,
    rawText: string,
    parsed: ParsedAiItinerary,
    results: Record<string, AiGeoResult>,
    now?: Date,
  ): void;
  clear(tripId: string): void;
}

function truncate(rawText: string): string {
  return rawText.length > MAX_RAW_TEXT_CHARS ? rawText.slice(0, MAX_RAW_TEXT_CHARS) : rawText;
}

function makeDraft(
  tripId: string,
  rawText: string,
  parsed: ParsedAiItinerary | null,
  results: Record<string, AiGeoResult>,
  now: Date,
): AiImportDraft {
  return { version: AI_IMPORT_DRAFT_VERSION, tripId, savedAt: now.toISOString(), rawText: truncate(rawText), parsed, results };
}

function isValidCoordLike(value: unknown): value is Coord {
  if (typeof value !== 'object' || value === null) return false;
  const c = value as Record<string, unknown>;
  return (
    typeof c.lat === 'number' &&
    Number.isFinite(c.lat) &&
    c.lat >= -90 &&
    c.lat <= 90 &&
    typeof c.lng === 'number' &&
    Number.isFinite(c.lng) &&
    c.lng >= -180 &&
    c.lng <= 180
  );
}

function isValidGeoResult(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  if (r.status === 'ok') {
    if (!isValidCoordLike(r.coord) || typeof r.displayName !== 'string') return false;
    // category／type 為可選字串（舊草稿缺少可讀）；出現但非字串視為格式錯誤
    if (r.category !== undefined && typeof r.category !== 'string') return false;
    if (r.type !== undefined && typeof r.type !== 'string') return false;
    return true;
  }
  if (r.status === 'failed') return typeof r.reason === 'string';
  return false;
}

function isValidParsed(parsed: unknown): boolean {
  if (parsed === null) return true;
  if (typeof parsed !== 'object') return false;
  const p = parsed as Record<string, unknown>;
  if (!Array.isArray(p.days) || !Array.isArray(p.warnings)) return false;
  if (!p.warnings.every((w) => typeof w === 'string')) return false;
  for (const day of p.days) {
    if (typeof day !== 'object' || day === null) return false;
    const d = day as Record<string, unknown>;
    if (typeof d.date !== 'string' || typeof d.title !== 'string') return false;
    if (!Array.isArray(d.places)) return false;
    for (const place of d.places) {
      if (typeof place !== 'object' || place === null) return false;
      const pl = place as Record<string, unknown>;
      if (typeof pl.name !== 'string' || typeof pl.notes !== 'string') return false;
      if (pl.stayMinutes !== null && typeof pl.stayMinutes !== 'number') return false;
      if (typeof pl.mustVisit !== 'boolean') return false;
      if (pl.ticketPrice !== null) {
        if (typeof pl.ticketPrice !== 'object') return false;
        const ticket = pl.ticketPrice as Record<string, unknown>;
        if (
          typeof ticket.amount !== 'number' ||
          !Number.isFinite(ticket.amount) ||
          ticket.amount < 0 ||
          typeof ticket.currency !== 'string'
        ) {
          return false;
        }
      }
      if (pl.earliestArrivalTime !== undefined && typeof pl.earliestArrivalTime !== 'string') return false;
      for (const key of ['travelMinutes', 'fromAnchorMinutes', 'toAnchorMinutes'] as const) {
        const value = pl[key];
        if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
          return false;
        }
      }
    }
  }
  return true;
}

function isValidDraft(draft: unknown): draft is AiImportDraft {
  if (typeof draft !== 'object' || draft === null) return false;
  const d = draft as Record<string, unknown>;
  if (d.version !== AI_IMPORT_DRAFT_VERSION) return false;
  if (typeof d.tripId !== 'string') return false;
  if (typeof d.savedAt !== 'string' || !Number.isFinite(Date.parse(d.savedAt))) return false;
  if (typeof d.rawText !== 'string') return false;
  if (typeof d.results !== 'object' || d.results === null) return false;
  for (const value of Object.values(d.results as Record<string, unknown>)) {
    if (!isValidGeoResult(value)) return false;
  }
  return isValidParsed(d.parsed);
}

/**
 * 每個 tripId 最多一份草稿的 localStorage store；壞 JSON／格式錯誤回 null，
 * setItem 丟錯（隱私模式／配額）時安靜忽略。
 */
export function createDraftStore(storage: Storage, key: string = AI_IMPORT_DRAFT_KEY): AiImportDraftStore {
  function readAll(): Record<string, AiImportDraft> {
    try {
      const raw = storage.getItem(key);
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, AiImportDraft>;
      }
      return {};
    } catch {
      return {};
    }
  }

  function persist(all: Record<string, AiImportDraft>): void {
    try {
      storage.setItem(key, JSON.stringify(all));
    } catch {
      // 配額不足或隱私模式無法寫入時忽略
    }
  }

  return {
    get(tripId: string): AiImportDraft | null {
      const draft = readAll()[tripId];
      return draft !== undefined && isValidDraft(draft) ? draft : null;
    },

    saveInput(tripId: string, rawText: string, now: Date = new Date()): void {
      const all = readAll();
      const existing = all[tripId];
      // 永不覆寫／降級已存在的已解析草稿：只要已有 preview 草稿就保持原樣，
      // 讓面板預填後的編輯／選檔／按解析都不會毀掉舊 preview，直到重新解析成功（saveParsed）才取代。
      if (existing && existing.parsed !== null) return;
      if (rawText.trim() === '') {
        // 空白輸入等同清除 input 草稿（此處僅 input-only，preview 已於上方 return）
        delete all[tripId];
        persist(all);
        return;
      }
      all[tripId] = makeDraft(tripId, rawText, null, {}, now);
      persist(all);
    },

    saveParsed(
      tripId: string,
      rawText: string,
      parsed: ParsedAiItinerary,
      results: Record<string, AiGeoResult>,
      now: Date = new Date(),
    ): void {
      const all = readAll();
      all[tripId] = makeDraft(tripId, rawText, parsed, results, now);
      persist(all);
    },

    clear(tripId: string): void {
      const all = readAll();
      delete all[tripId];
      persist(all);
    },
  };
}

/** 草稿是否為「已解析且可預覽」（parsed 非空） */
export function isPreviewDraft(draft: AiImportDraft): boolean {
  return draft.parsed !== null;
}

/**
 * 依草稿內容還原面板狀態；日期對應段一律用「目前 trip」重新計算，
 * 不信任草稿存下的 planned——使用者改動段區間後，原本在段外的景點可自動對應。
 */
export function restoreAiImport(trip: Trip, draft: AiImportDraft): AiImportState {
  if (draft.parsed === null) {
    return {
      phase: 'input',
      parsed: null,
      planned: null,
      results: {},
      progress: { done: 0, total: 0 },
      error: null,
      replaceUnmarked: false,
      clearExisting: false,
    };
  }
  return {
    phase: 'preview',
    parsed: draft.parsed,
    planned: planAiDays(trip, draft.parsed.days),
    results: draft.results,
    progress: { done: 0, total: 0 },
    error: null,
    replaceUnmarked: false,
    clearExisting: false,
  };
}

/** 草稿預覽的「可匯入／略過」數量（依目前 trip 重算對應段） */
export function draftPreviewStats(trip: Trip, draft: AiImportDraft): { ready: number; skipped: number } {
  const planned = planAiDays(trip, draft.parsed?.days ?? []);
  let ready = 0;
  let skipped = 0;
  for (const day of planned) {
    if (!day.segmentId) {
      skipped += day.places.length;
      continue;
    }
    for (const place of day.places) {
      if (draft.results[place.name]?.status === 'ok') ready++;
      else skipped++;
    }
  }
  return { ready, skipped };
}
