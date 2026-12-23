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
  /** 最早抵達時間 HH:mm（AI 管理欄位；行程估算不會早於此時間） */
  earliestArrivalTime?: string;
  /** 抵達此景點前的交通時間（分鐘，generic；當日第一個景點視為從住宿／中心點出發） */
  travelMinutes?: number;
  /** 明確從住宿（或當日往返中心）出發到這個景點的交通時間（分鐘） */
  fromAnchorMinutes?: number;
  /** 明確回住宿（或當日往返中心）的交通時間（分鐘） */
  toAnchorMinutes?: number;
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

/** 交通工具／步行等 generic 交通關鍵字（交通、車程、步行、捷運、地鐵、巴士、公車、開車、的士） */
const GENERIC_TRAVEL_RE =
  /^(?:約\s*)?(?:交通(?:時間)?|車程|步行|捷運|地鐵|港鐵|輕鐵|電車|渡輪|巴士|公車|火車|高鐵|開車|計程車|的士|腳踏車|單車|機車|摩托車|接駁車|船)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(?:分鐘|分)$/;

/** 住宿／當日往返中心等錨點關鍵字 */
const ANCHOR_WORDS = '酒店|住宿|住處|飯店|旅館|民宿|當日往返中心';
const TRANSPORT_WORDS =
  '(?:(?:步行|搭乘|搭車|開車|轉乘|出發|前往|坐|乘|搭|地鐵|捷運|港鐵|輕鐵|電車|渡輪|巴士|公車|火車|高鐵|計程車|的士|腳踏車|單車|機車|摩托車|接駁車|船)\\s*){0,3}';

/** 「從酒店步行約 8 分鐘」→ fromAnchor；子項目與括號 meta 共用 */
const FROM_ANCHOR_RE = new RegExp(
  `^從(?:${ANCHOR_WORDS})\\s*${TRANSPORT_WORDS}(?:約\\s*)?(\\d+(?:\\.\\d+)?)\\s*(?:分鐘|分)$`,
);

/** 「回程 20 分」「返回住宿 20 分」「回酒店步行約 8 分鐘」→ toAnchor */
const TO_ANCHOR_RE = new RegExp(
  `^(?:回程|返回住宿|回(?:${ANCHOR_WORDS}))\\s*[:：]?\\s*${TRANSPORT_WORDS}(?:約\\s*)?(\\d+(?:\\.\\d+)?)\\s*(?:分鐘|分)$`,
);

function travelMinutesOf(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/** 剝除「交通：」「交通時間：」等標籤前綴（沒有前綴時原樣回傳） */
function stripTravelPrefix(text: string): string {
  const prefixed =
    /^(?:交通(?:時間)?|車程|步行|捷運|地鐵|港鐵|輕鐵|電車|渡輪|巴士|公車|火車|高鐵|開車|計程車|的士|腳踏車|單車|機車|摩托車|接駁車|船)\s*[:：]\s*(.+)$/.exec(text);
  return prefixed ? prefixed[1]!.trim() : text;
}

/** 把一段純交通文字解析成交通欄位（generic／從住宿／回住宿），非交通文字回 null */
function parseTravelPart(text: string): { fromAnchor?: number; toAnchor?: number; travel?: number } | null {
  let s = stripTravelPrefix(text.trim());
  let m: RegExpExecArray | null;
  m = FROM_ANCHOR_RE.exec(s);
  if (m) {
    const v = travelMinutesOf(m[1]);
    if (v !== null) return { fromAnchor: v };
  }
  m = TO_ANCHOR_RE.exec(s);
  if (m) {
    const v = travelMinutesOf(m[1]);
    if (v !== null) return { toAnchor: v };
  }
  m = GENERIC_TRAVEL_RE.exec(s);
  if (m) {
    const v = travelMinutesOf(m[1]);
    if (v !== null) return { travel: v };
  }
  if (s !== text.trim()) {
    const bare = /^(?:約\s*)?(\d+(?:\.\d+)?)\s*(?:分鐘|分)$/.exec(s);
    if (bare) {
      const v = travelMinutesOf(bare[1]);
      if (v !== null) return { travel: v };
    }
  }
  return null;
}

/** 把解析出的交通欄位寫回 place（只在尚未設定時寫入） */
function applyTravelPart(place: AiPlacePlan, travel: { fromAnchor?: number; toAnchor?: number; travel?: number }): void {
  if (travel.fromAnchor !== undefined && place.fromAnchorMinutes === undefined) {
    place.fromAnchorMinutes = travel.fromAnchor;
  }
  if (travel.toAnchor !== undefined && place.toAnchorMinutes === undefined) {
    place.toAnchorMinutes = travel.toAnchor;
  }
  if (travel.travel !== undefined && place.travelMinutes === undefined) {
    place.travelMinutes = travel.travel;
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 去城市後綴：把名稱結尾的「城市名」移除（例如「蓮香樓 香港」→「蓮香樓」） */
function stripCitySuffix(name: string, cityName: string): string {
  const trimmed = name.trim();
  if (cityName === '') return trimmed;
  return trimmed.replace(new RegExp(`${escapeRegExp(cityName)}\\s*$`), '').trim();
}

/** 從當日標題擷取城市名（例如「香港｜年初二」→「香港」） */
function cityNameFromTitle(title: string): string {
  return title.split(/[｜|（(]/)[0]!.trim();
}

/** 「從<前一個景點名稱>步行約 8 分鐘」→ generic travelMinutes（前一個景點名稱或去城市後綴主名） */
function parseFromPrevious(text: string, prev: AiPlacePlan, cityName: string): number | null {
  const candidates = new Set<string>();
  const full = prev.name.trim();
  if (full !== '') candidates.add(full);
  const main = stripCitySuffix(full, cityName);
  if (main !== '' && main !== full) candidates.add(main);
  for (const name of candidates) {
    const re = new RegExp(
      `^從${escapeRegExp(name)}\\s*${TRANSPORT_WORDS}(?:約\\s*)?(\\d+(?:\\.\\d+)?)\\s*(?:分鐘|分)$`,
    );
    const m = re.exec(text);
    if (m) {
      const v = travelMinutesOf(m[1]);
      if (v !== null) return v;
    }
  }
  return null;
}

/** 把 `9:05`、`11:30` 正規化為 `09:05`；非法 00:00–23:59 之外回 null */
function normalizeEarliestTime(raw: string): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/**
 * 從自然語言文字擷取「最早抵達時間」。依序嘗試：
 * 1. `<時間>以後/之後/後<才/再?><抵達/到達>`（例如「最快 11:30 以後抵達」）
 * 2. `<最早/最快><抵達/到達><時間?><冒號?><時間>`
 * 3. `<抵達/到達><時間?><冒號><時間>`（需有冒號，避免抓到「預估抵達 09:08」）
 * 時間需為合法 00:00–23:59；不可誤抓「建議 09:00 前抵達」「開放至 18:00」「10:10 抵港」
 * 「10:00 後上行方向運行」「09:08 預估」「18:00 前抵達機場」。
 */
function earliestArrivalFromText(text: string): string | null {
  let m: RegExpExecArray | null;
  const afterRe = /(\d{1,2}:\d{2})\s*(?:以後|之後|後)\s*(?:才|再)?\s*(?:抵達|到達)/g;
  while ((m = afterRe.exec(text)) !== null) {
    const value = normalizeEarliestTime(m[1]!);
    if (value !== null) return value;
  }
  const earliestRe = /(?:最早|最快)\s*(?:抵達|到達)(?:時間)?\s*[:：]?\s*(\d{1,2}:\d{2})/g;
  while ((m = earliestRe.exec(text)) !== null) {
    const value = normalizeEarliestTime(m[1]!);
    if (value !== null) return value;
  }
  const labelRe = /(?:抵達|到達)(?:時間)?\s*[:：]\s*(\d{1,2}:\d{2})/g;
  while ((m = labelRe.exec(text)) !== null) {
    const before = text.slice(Math.max(0, m.index - 2), m.index);
    if (before === '預估' || before === '估計' || before === '預計') continue;
    const value = normalizeEarliestTime(m[1]!);
    if (value !== null) return value;
  }
  return null;
}

/** 只在尚未設定時寫入最早抵達時間（先出現者優先）；回傳是否真的寫入 */
function applyEarliestArrival(place: AiPlacePlan, text: string): boolean {
  if (place.earliestArrivalTime !== undefined) return false;
  const value = earliestArrivalFromText(text);
  if (value === null) return false;
  place.earliestArrivalTime = value;
  return true;
}

function parseMetaPart(place: AiPlacePlan, rawPart: string): void {
  const part = rawPart.trim();
  if (part === '') return;
  if (applyEarliestArrival(place, part)) return;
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
  const travel = parseTravelPart(part);
  if (travel) {
    applyTravelPart(place, travel);
    return;
  }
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
  const preamble: string[] = [];
  let sawDateHeading = false;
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
        sawDateHeading = true;
        days.push(currentDay);
        currentPlace = null;
        return;
      }
      currentDay = null;
      currentPlace = null;
      return;
    }

    if (!currentDay) {
      if (!sawDateHeading && line.startsWith('>')) preamble.push(line.replace(/^>\s?/, ''));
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
      const travel = parseTravelPart(content);
      if (travel) {
        applyTravelPart(currentPlace, travel);
        return;
      }
      appendNote(currentPlace, content);
      return;
    }

    if (line === '---' || line === '***' || line.startsWith('>')) return;
    warnings.push(`第 ${lineNo} 行無法解析，已略過：${line}`);
  });

  // 第二階段：掃描每日景點的備註，保守解析自然語言交通時間（「從酒店步行約 8 分鐘」→ fromAnchor；
  // 「從<前一個景點>步行約 8 分鐘」→ generic travelMinutes）。不可誤抓站口步行距離等無「從」起頭的文字。
  for (const day of days) {
    const cityName = cityNameFromTitle(day.title);
    day.places.forEach((place, i) => {
      if (place.notes === '') return;
      const prev = i > 0 ? day.places[i - 1]! : null;
      for (const raw of place.notes.split(/[；;。\n，,]/)) {
        const text = stripTravelPrefix(raw.trim());
        if (text === '') continue;
        if (applyEarliestArrival(place, text)) continue;
        if (place.fromAnchorMinutes === undefined) {
          const m = FROM_ANCHOR_RE.exec(text);
          if (m) {
            const v = travelMinutesOf(m[1]);
            if (v !== null) {
              place.fromAnchorMinutes = v;
              continue;
            }
          }
        }
        if (place.toAnchorMinutes === undefined) {
          const m = TO_ANCHOR_RE.exec(text);
          if (m) {
            const v = travelMinutesOf(m[1]);
            if (v !== null) {
              place.toAnchorMinutes = v;
              continue;
            }
          }
        }
        if (place.travelMinutes === undefined && prev) {
          const v = parseFromPrevious(text, prev, cityName);
          if (v !== null) {
            place.travelMinutes = v;
            continue;
          }
        }
      }
    });
  }

  // 前言引用（>）若有班機抵達時間，且首日首景點未另指定最早抵達時間，作為最早抵達時間
  // （例：「> 2/3 航班 10:10 抵達香港機場…第一天行程由抵港後開始」→ 首景點最早抵達 10:10）；景點自身寫明者優先
  // 只認句子內同時有「航班／班機／飛機」的抵達時間；句中有回程／返程或日期與首日不符則略過
  if (days.length > 0 && days[0]!.places.length > 0 && preamble.length > 0) {
    const firstDay = days[0]!;
    const firstPlace = firstDay.places[0]!;
    if (firstPlace.earliestArrivalTime === undefined) {
      const [firstYear, firstMonth, firstDayOfMonth] = firstDay.date.split('-').map(Number);
      let flightTime: string | null = null;
      for (const line of preamble) {
        for (const sentence of line.split('。')) {
          if (flightTime !== null) break;
          if (/回程|返程/.test(sentence)) continue;
          const fullDate = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(sentence);
          const slashDate = fullDate ? null : /(?:^|\D)(\d{1,2})\/(\d{1,2})(?!\d)/.exec(sentence);
          const zhDate = fullDate || slashDate ? null : /(\d{1,2})\s*月\s*(\d{1,2})\s*日/.exec(sentence);
          if (fullDate || slashDate || zhDate) {
            const [year, month, day] = fullDate
              ? [Number(fullDate[1]), Number(fullDate[2]), Number(fullDate[3])]
              : slashDate
                ? [firstYear, Number(slashDate[1]), Number(slashDate[2])]
                : [firstYear, Number(zhDate![1]), Number(zhDate![2])];
            if (year !== firstYear || month !== firstMonth || day !== firstDayOfMonth) continue;
          }
          const m = /(?:航班|班機|飛機)[^。\n；;]*?(\d{1,2}:\d{2})\s*(?:抵達|到達)/.exec(sentence);
          if (m) {
            const value = normalizeEarliestTime(m[1]!);
            if (value !== null) flightTime = value;
          }
        }
      }
      if (flightTime !== null) firstPlace.earliestArrivalTime = flightTime;
    }
  }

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
  /** 匯入前清除本行程所有既有景點（含手動景點與候選池），再全部以新檔建立 */
  clearExisting?: boolean;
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

  // 最早抵達時間視為可手動調整欄位：新檔未提供（undefined）時不覆蓋，也不列「移除」
  const newEarliest = newPlace.earliestArrivalTime;
  if (newEarliest !== undefined) {
    const oldEarliest = oldPlace.earliestArrivalTime ?? null;
    if (oldEarliest !== newEarliest) {
      summary.push(oldEarliest === null ? `最早抵達 新增 ${newEarliest}` : `最早抵達 ${oldEarliest}→${newEarliest}`);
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
  if (newPlace.earliestArrivalTime !== undefined) {
    target.earliestArrivalTime = newPlace.earliestArrivalTime;
  }
  target.tags = normalizeTags(newPlace.tags ?? []);
  target.source = 'ai-import';
}

/** 依解析出的交通時間算出的實填交通欄位指派（僅含新檔有提供的值） */
interface TravelAssignments {
  /** 寫入該景點 actualTravelFromAnchorMinutes（fromAnchorMinutes 或當日首景點的 generic） */
  fromAnchor?: number;
  /** 寫入該景點 actualTravelToNextMinutes（後一個景點的 generic） */
  toNext?: number;
  /** 寫入該景點 actualTravelToAnchorMinutes（toAnchorMinutes） */
  toAnchor?: number;
}

/** 舊交通值因所屬路段已變（首／末景點或下一景點改變）而不再適用時標記清除 */
interface TravelClears {
  fromAnchor?: boolean;
  toNext?: boolean;
  toAnchor?: boolean;
}

/**
 * 把交通指派套用到既有景點，回傳可讀變更摘要（值相同或未提供則不更動）。
 * clears 只用於 AI 來源景點在新檔重排／刪除後、該段關係已改變且新檔未提供新值時清除舊值。
 */
function applyTravelTimes(
  target: Place,
  desired: TravelAssignments | undefined,
  clears: TravelClears = {},
): string[] {
  const summary: string[] = [];
  if (desired?.fromAnchor !== undefined) {
    const old = target.actualTravelFromAnchorMinutes ?? null;
    if (old !== desired.fromAnchor) {
      target.actualTravelFromAnchorMinutes = desired.fromAnchor;
      summary.push(old === null ? `住宿→景點 ${desired.fromAnchor} 分` : `住宿→景點 ${old}→${desired.fromAnchor} 分`);
    }
  } else if (clears.fromAnchor && target.actualTravelFromAnchorMinutes != null) {
    target.actualTravelFromAnchorMinutes = null;
    summary.push('住宿→景點 清除');
  }
  if (desired?.toNext !== undefined) {
    const old = target.actualTravelToNextMinutes ?? null;
    if (old !== desired.toNext) {
      target.actualTravelToNextMinutes = desired.toNext;
      summary.push(old === null ? `交通 ${desired.toNext} 分` : `交通 ${old}→${desired.toNext} 分`);
    }
  } else if (clears.toNext && target.actualTravelToNextMinutes != null) {
    target.actualTravelToNextMinutes = null;
    summary.push('交通 清除');
  }
  if (desired?.toAnchor !== undefined) {
    const old = target.actualTravelToAnchorMinutes ?? null;
    if (old !== desired.toAnchor) {
      target.actualTravelToAnchorMinutes = desired.toAnchor;
      summary.push(old === null ? `景點→住宿 ${desired.toAnchor} 分` : `景點→住宿 ${old}→${desired.toAnchor} 分`);
    }
  } else if (clears.toAnchor && target.actualTravelToAnchorMinutes != null) {
    target.actualTravelToAnchorMinutes = null;
    summary.push('景點→住宿 清除');
  }
  return summary;
}

/** 把交通指派直接寫到新建景點（新增不需變更摘要） */
function applyTravelToNewPlace(target: Place, desired: TravelAssignments | undefined): void {
  if (!desired) return;
  if (desired.fromAnchor !== undefined) target.actualTravelFromAnchorMinutes = desired.fromAnchor;
  if (desired.toNext !== undefined) target.actualTravelToNextMinutes = desired.toNext;
  if (desired.toAnchor !== undefined) target.actualTravelToAnchorMinutes = desired.toAnchor;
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
  const clearExisting = options.clearExisting === true;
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

  // 勾選「匯入前清除舊景點」：先清空本行程所有既有景點（含手動景點、其他段與候選池），新檔成為唯一來源
  const clearedOldPlaces: Place[] = [];
  if (clearExisting) {
    for (const segment of updated.segments) {
      clearedOldPlaces.push(...segment.places);
      segment.places = [];
    }
  }

  // 舊版基準：source === 'ai-import'，或 replaceUnmarked 時「未標記來源且已分配」的既有景點。
  // 同一 key 可能有多筆（舊版重複匯入留下的重複景點）：只沿用第一筆，其餘在下方刪除。
  const oldByKey = new Map<string, Array<{ place: Place; segment: Segment }>>();
  const unassignedOldAi: Place[] = [];
  if (!clearExisting) {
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
  }
  const keptOldIds = new Set<string>();
  const processedNewKeys = new Set<string>();
  const appliedIds = new Map<string, string>();
  const dateAiIds = new Map<string, string[]>();
  const newOrderIdsByDate = new Map<string, string[]>();
  const affectedDates = new Set<string>();

  let added = 0;
  let updatedCount = 0;
  let unchanged = 0;

  const pushAiId = (date: string, id: string): void => {
    const list = dateAiIds.get(date) ?? [];
    list.push(id);
    dateAiIds.set(date, list);
    const fileList = newOrderIdsByDate.get(date) ?? [];
    fileList.push(id);
    newOrderIdsByDate.set(date, fileList);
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
        appliedIds.set(key, targetPlace.id);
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
          appliedIds.set(key, newId);
          pushAiId(np.date, newId);
          affectedDates.add(np.date);
        } else {
          skipped++;
        }
      }
      continue;
    }

    if (!clearExisting && hasManualConflict(trip, np.date, np.name)) {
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
      appliedIds.set(key, newId);
      pushAiId(np.date, newId);
      affectedDates.add(np.date);
    } else {
      skipped++;
    }
  }

  // 舊版 AI 有、新檔沒有（含同 key 的重複舊景點）→ 刪除；勾選清除舊景點時全部既有景點都列刪除
  let deleted = 0;
  if (clearExisting) {
    for (const place of clearedOldPlaces) {
      deleted++;
      changes.push({
        kind: 'deleted',
        date: place.assignedDate ?? '',
        name: place.name.trim(),
        placeId: place.id,
        summary: [],
      });
    }
  }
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

  // 舊檔索引（供舊順序比對與交通值清除）；source 以舊檔為準，避免把未標記的手動景點當 AI 景點處理
  const oldById = new Map<string, Place>();
  for (const segment of trip.segments) {
    for (const place of segment.places) oldById.set(place.id, place);
  }

  // 新檔景點相對順序（僅既有 AI 景點之間）與舊順序不同 → 列為受影響日並記「順序變更」
  const orderChangedDates = new Set<string>();
  for (const [date, ids] of newOrderIdsByDate) {
    const newKeptOld = ids.filter((id) => oldById.get(id)?.source === 'ai-import');
    if (newKeptOld.length < 2) continue;
    const newSet = new Set(newKeptOld);
    const oldSeq: string[] = [];
    for (const segment of trip.segments) {
      const list = segment.places
        .filter((p) => p.source === 'ai-import' && p.assignedDate === date && newSet.has(p.id))
        .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));
      for (const p of list) oldSeq.push(p.id);
    }
    if (oldSeq.length !== newKeptOld.length || oldSeq.some((id, i) => id !== newKeptOld[i])) {
      orderChangedDates.add(date);
      affectedDates.add(date);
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

  // 交通時間：依新檔每日順序寫入對應 actualTravel 欄位；既有景點僅交通時間／順序變更時也要列 updated
  for (const date of orderChangedDates) {
    for (const id of newOrderIdsByDate.get(date) ?? []) {
      if (!oldById.has(id)) continue;
      const change = changes.find(
        (c) => c.placeId === id && (c.kind === 'unchanged' || c.kind === 'updated'),
      );
      if (!change || change.summary.includes('順序變更')) continue;
      change.summary.push('順序變更');
      if (change.kind === 'unchanged') {
        change.kind = 'updated';
        unchanged--;
        updatedCount++;
      }
    }
  }

  const desiredTravel = new Map<string, TravelAssignments>();
  const desiredFor = (placeId: string): TravelAssignments => {
    let desired = desiredTravel.get(placeId);
    if (!desired) {
      desired = {};
      desiredTravel.set(placeId, desired);
    }
    return desired;
  };
  const newById = new Map<string, Place>();
  for (const segment of updated.segments) {
    for (const place of segment.places) newById.set(place.id, place);
  }
  const validMinutes = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0;
  const seenTravelKeys = new Set<string>();
  for (const day of days) {
    if (!day.segmentId) continue;
    const segment = updated.segments.find((s) => s.id === day.segmentId);
    if (!segment || !isSegmentScheduleDate(updated, segment, day.date)) continue;
    const orderedPlaces = segment.places
      .filter((p) => p.assignedDate === day.date)
      .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));
    for (const rp of day.resolvedPlaces) {
      if (rp.status !== 'ready' || !rp.coord) continue;
      const key = `${day.date}:${rp.name.trim()}`;
      if (seenTravelKeys.has(key)) continue;
      const id = appliedIds.get(key);
      if (!id) continue;
      const current = newById.get(id);
      if (!current) continue;
      seenTravelKeys.add(key);
      const index = orderedPlaces.findIndex((p) => p.id === id);
      if (index < 0) continue;
      if (validMinutes(rp.travelMinutes)) {
        const prev = index > 0 ? orderedPlaces[index - 1] : undefined;
        if (index === 0) {
          desiredFor(current.id).fromAnchor = rp.travelMinutes;
        } else if (prev && prev.source === 'ai-import') {
          // 只把交通時間寫到 AI 景點，避免覆蓋手動景點既有值
          desiredFor(prev.id).toNext = rp.travelMinutes;
        }
      }
      if (validMinutes(rp.fromAnchorMinutes)) desiredFor(current.id).fromAnchor = rp.fromAnchorMinutes;
      if (validMinutes(rp.toAnchorMinutes)) desiredFor(current.id).toAnchor = rp.toAnchorMinutes;
    }
  }

  // 重排或刪除後，AI 來源既有景點的舊交通值若仍指向已不存在的路段，且新檔未提供新值 → 清除避免殘留
  const clearsTravel = new Map<string, TravelClears>();
  for (const day of days) {
    if (!day.segmentId) continue;
    const segment = updated.segments.find((s) => s.id === day.segmentId);
    const oldSegment = trip.segments.find((s) => s.id === day.segmentId);
    if (!segment || !oldSegment || !isSegmentScheduleDate(updated, segment, day.date)) continue;
    const byOrder = (a: Place, b: Place) =>
      (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER);
    const newOrdered = segment.places.filter((p) => p.assignedDate === day.date).sort(byOrder);
    const oldOrdered = oldSegment.places.filter((p) => p.assignedDate === day.date).sort(byOrder);
    const dayKeys = new Set<string>();
    for (const rp of day.resolvedPlaces) {
      if (rp.status !== 'ready' || !rp.coord) continue;
      const key = `${day.date}:${rp.name.trim()}`;
      if (dayKeys.has(key)) continue;
      dayKeys.add(key);
      const id = appliedIds.get(key);
      if (!id || !oldById.has(id)) continue;
      const current = newById.get(id);
      // 以套用後 source 判斷：舊版 AI 景點與本次 replaceUnmarked 配對到的舊景點都已標為 ai-import，才清除失效交通值
      if (!current || current.source !== 'ai-import') continue;
      const oldIdx = oldOrdered.findIndex((p) => p.id === id);
      const newIdx = newOrdered.findIndex((p) => p.id === id);
      if (oldIdx < 0 || newIdx < 0) continue;
      const desired = desiredTravel.get(id);
      const clears = clearsTravel.get(id) ?? {};
      let changed = false;
      if (
        desired?.fromAnchor === undefined &&
        (oldIdx === 0) !== (newIdx === 0) &&
        current.actualTravelFromAnchorMinutes != null
      ) {
        clears.fromAnchor = true;
        changed = true;
      }
      if (
        desired?.toAnchor === undefined &&
        (oldIdx === oldOrdered.length - 1) !== (newIdx === newOrdered.length - 1) &&
        current.actualTravelToAnchorMinutes != null
      ) {
        clears.toAnchor = true;
        changed = true;
      }
      if (
        desired?.toNext === undefined &&
        (oldOrdered[oldIdx + 1]?.id ?? null) !== (newOrdered[newIdx + 1]?.id ?? null) &&
        current.actualTravelToNextMinutes != null
      ) {
        clears.toNext = true;
        changed = true;
      }
      if (changed) clearsTravel.set(id, clears);
    }
  }

  let travelChanged = false;
  if (desiredTravel.size > 0 || clearsTravel.size > 0) {
    const changeByPlaceId = new Map<string, AiImportChange>();
    for (const change of changes) {
      if (
        change.placeId &&
        (change.kind === 'added' || change.kind === 'updated' || change.kind === 'unchanged')
      ) {
        changeByPlaceId.set(change.placeId, change);
      }
    }
    for (const id of new Set([...desiredTravel.keys(), ...clearsTravel.keys()])) {
      const target = newById.get(id);
      if (!target) continue;
      if (!oldById.has(id)) {
        applyTravelToNewPlace(target, desiredTravel.get(id));
        continue;
      }
      const summary = applyTravelTimes(target, desiredTravel.get(id), clearsTravel.get(id));
      if (summary.length === 0) continue;
      travelChanged = true;
      const change = changeByPlaceId.get(id);
      if (change) {
        change.summary.push(...summary);
        if (change.kind === 'unchanged') {
          change.kind = 'updated';
          unchanged--;
          updatedCount++;
        }
      } else {
        changes.push({
          kind: 'updated',
          date: target.assignedDate ?? '',
          name: target.name.trim(),
          placeId: id,
          summary,
        });
        updatedCount++;
      }
    }
  }

  if (added > 0 || updatedCount > 0 || deleted > 0 || travelChanged) {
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
  if (np.place.earliestArrivalTime) created.earliestArrivalTime = np.place.earliestArrivalTime;
  if (np.place.tags && np.place.tags.length > 0) created.tags = normalizeTags(np.place.tags);
  segment.places.push(created);
  changes.push({ kind: 'added', date: np.date, name: np.name, placeId: created.id, summary: [] });
  return created.id;
}
