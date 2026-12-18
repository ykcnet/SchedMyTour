import { isValidCoord } from '../check/engine';
import { createPlace } from '../model/factories';
import { normalizeTags } from '../model/tags';
import type { Coord, Trip } from '../model/types';

export interface ParsedPlace {
  name: string;
  coord: Coord;
  notes?: string;
  /** 選擇性標籤（OSM 搜尋會附推測標籤；純文字／KML／CSV／ICS 不帶） */
  tags?: string[];
}

export interface ParsedImport {
  places: ParsedPlace[];
  unparsed: string[];
  error?: string;
}

function toCoord(latText: string | undefined, lngText: string | undefined): Coord | null {
  if (latText === undefined || lngText === undefined) return null;
  const latTrim = latText.trim();
  const lngTrim = lngText.trim();
  if (latTrim === '' || lngTrim === '') return null;
  const lat = Number(latTrim);
  const lng = Number(lngTrim);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const coord = { lat, lng };
  return isValidCoord(coord) ? coord : null;
}

function decodeUriPart(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value.replace(/\+/g, ' ');
  }
}

// ---------- 貼上文字或連結 ----------

function parseMapUrl(line: string): ParsedPlace | null {
  if (!/^https?:\/\//i.test(line)) return null;
  const bang = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(line);
  const at = /@(-?\d+(?:\.\d+)?)(?:,|%2C)\s*(-?\d+(?:\.\d+)?)/i.exec(line);
  const query = /[?&](?:q|query|ll|center)=(-?\d+(?:\.\d+)?)(?:,|%2C)\s*(-?\d+(?:\.\d+)?)/i.exec(line);
  let coord: Coord | null = null;
  if (bang) coord = toCoord(bang[1], bang[2]);
  if (!coord && at) coord = toCoord(at[1], at[2]);
  if (!coord && query) coord = toCoord(query[1], query[2]);
  if (!coord) return null;

  let name = '地圖地點';
  const place = /\/place\/([^/@?]+)/.exec(line);
  if (place) {
    const decoded = decodeUriPart(place[1]!);
    if (decoded.trim() !== '') name = decoded.trim();
  }
  return { name, coord };
}

function parseCoordOnlyLine(line: string): ParsedPlace | null {
  const match = /^(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)$/.exec(line);
  if (!match) return null;
  const coord = toCoord(match[1], match[2]);
  if (!coord) return null;
  return { name: `地點 ${coord.lat}, ${coord.lng}`, coord };
}

function parseNameWithCoord(line: string): ParsedPlace | null {
  const match = /(-?\d{1,2}\.\d+)\s*[,，\s]\s*(-?\d{1,3}\.\d+)/.exec(line);
  if (!match) return null;
  const coord = toCoord(match[1], match[2]);
  if (!coord) return null;
  const name = line
    .replace(match[0], ' ')
    .replace(/\t+/g, ' ')
    .replace(/^[\s,，;；:：-]+|[\s,，;；:：-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { name: name !== '' ? name : `地點 ${coord.lat}, ${coord.lng}`, coord };
}

/**
 * 解析貼上的文字：
 * - Google Maps 連結（名稱 + @lat,lng 或 !3d/!4d 或 q=lat,lng）
 * - 單行座標字串（35.6895, 139.6917）
 * - 多行「名稱 + 座標」清單
 * 無法解析的行保留在 unparsed。
 */
export function parsePastedText(text: string): ParsedImport {
  const places: ParsedPlace[] = [];
  const unparsed: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '') continue;
    const parsed = parseMapUrl(line) ?? parseCoordOnlyLine(line) ?? parseNameWithCoord(line);
    if (parsed) {
      places.push(parsed);
    } else {
      unparsed.push(line);
    }
  }
  return { places, unparsed };
}

const SHORT_LINK_RE = /^https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs)\//i;

export function isMapsShortLink(line: string): boolean {
  return SHORT_LINK_RE.test(line.trim());
}

export interface ResolveShortLinkOptions {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

/**
 * 嘗試展開 Google Maps 短連結（maps.app.goo.gl／goo.gl/maps／g.co/kgs）：
 * 以 fetch follow redirect 取得最終網址。瀏覽器可能因跨來源（CORS）限制而失敗，
 * 失敗時回傳 null，由呼叫端在未解析清單提示使用者改貼完整連結。
 */
export async function resolveMapsShortLink(
  url: string,
  options: ResolveShortLinkOptions = {},
): Promise<string | null> {
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
    });
    const finalUrl = response.url;
    if (typeof finalUrl === 'string' && finalUrl !== '' && finalUrl !== url) return finalUrl;
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface PasteParseAsyncOptions {
  resolveShortLink?: (url: string) => Promise<string | null>;
  /** 分享標題（已清理）；短連結展開失敗時作為查詢定位的備援，僅分享匯入流程會帶入。 */
  title?: string;
  /** 以標題查詢地點；短連結展開失敗且 title 存在時呼叫。回傳 null 表示查無結果。 */
  nameResolver?: (title: string) => Promise<ParsedPlace | null>;
}

/**
 * 非同步解析貼上的文字：與 parsePastedText 相同，但會先嘗試展開 Google Maps 短連結。
 * 展開失敗或展開後沒有座標的短連結會列在 unparsed 並附原因。
 */
export async function parsePastedTextResolvingShortLinks(
  text: string,
  options: PasteParseAsyncOptions = {},
): Promise<ParsedImport> {
  const places: ParsedPlace[] = [];
  const unparsed: string[] = [];
  // 標題備援：短連結展開失敗時，最多用分享標題定位一次（避免多個短連結重複加入同一景點）
  const title = options.title?.trim() ?? '';
  const canResolveTitle = title !== '' && options.nameResolver !== undefined;
  let titleResolved: ParsedPlace | null | undefined;
  let titleUsed = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '') continue;
    if (SHORT_LINK_RE.test(line)) {
      let expanded: string | null = null;
      const resolver = options.resolveShortLink;
      if (resolver) {
        try {
          expanded = await resolver(line);
        } catch {
          expanded = null;
        }
      }
      if (expanded) {
        const parsed = parseMapUrl(expanded) ?? parseMapUrl(expanded.replace(/\\u0026/g, '&'));
        if (parsed) places.push(parsed);
        else unparsed.push(`${line}（短連結已展開但找不到座標，請開啟後改貼完整連結）`);
        continue;
      }
      // 展開失敗：先嘗試以分享標題定位（僅分享匯入流程會帶 title 與 nameResolver）
      if (canResolveTitle && !titleUsed) {
        if (titleResolved === undefined) {
          try {
            titleResolved = await options.nameResolver!(title);
          } catch {
            titleResolved = null;
          }
        }
        if (titleResolved) {
          places.push(titleResolved);
          titleUsed = true;
          continue;
        }
      }
      unparsed.push(
        `${line}（短連結無法自動展開：瀏覽器跨來源限制或網路失敗，請開啟後改貼完整連結）`,
      );
      continue;
    }
    const parsed = parseMapUrl(line) ?? parseCoordOnlyLine(line) ?? parseNameWithCoord(line);
    if (parsed) places.push(parsed);
    else unparsed.push(line);
  }
  return { places, unparsed };
}

// ---------- KML ----------

function decodeXmlEntities(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_m, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .trim();
}

export function parseKml(text: string): ParsedImport {
  const places: ParsedPlace[] = [];
  const unparsed: string[] = [];
  const blocks = text.match(/<Placemark\b[^>]*>[\s\S]*?<\/Placemark>/gi) ?? [];
  if (blocks.length === 0) {
    return { places, unparsed: ['KML 中找不到 Placemark'] };
  }
  for (const block of blocks) {
    const nameMatch = /<name>([\s\S]*?)<\/name>/i.exec(block);
    const rawName = nameMatch ? decodeXmlEntities(nameMatch[1]!) : '';
    const coordMatch = /<Point\b[^>]*>[\s\S]*?<coordinates>\s*([^<]+?)\s*<\/coordinates>/i.exec(block);
    if (!coordMatch) {
      unparsed.push(`${rawName || '未命名地點'}（KML 無 Point 座標）`);
      continue;
    }
    const parts = coordMatch[1]!.trim().split(/\s+/)[0]!.split(',');
    const coord = toCoord(parts[1], parts[0]);
    if (!coord) {
      unparsed.push(`${rawName || '未命名地點'}（KML 座標無效）`);
      continue;
    }
    places.push({ name: rawName || '未命名景點', coord });
  }
  return { places, unparsed };
}

// ---------- CSV ----------

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const input = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

const CSV_NAME_HEADERS = ['name', 'title', '名稱', '名称', '地名'];
const CSV_LAT_HEADERS = ['lat', 'latitude', '緯度'];
const CSV_LNG_HEADERS = ['lng', 'lon', 'longitude', '經度'];

export function parseCsv(text: string): ParsedImport {
  const rows = parseCsvRows(text);
  const places: ParsedPlace[] = [];
  const unparsed: string[] = [];
  if (rows.length === 0) return { places, unparsed, error: 'CSV 是空的' };

  const headers = rows[0]!.map((h) => h.trim().toLowerCase());
  const nameIndex = headers.findIndex((h) => CSV_NAME_HEADERS.includes(h));
  const latIndex = headers.findIndex((h) => CSV_LAT_HEADERS.includes(h));
  const lngIndex = headers.findIndex((h) => CSV_LNG_HEADERS.includes(h));
  if (nameIndex === -1 || latIndex === -1 || lngIndex === -1) {
    return {
      places: [],
      unparsed: rows.slice(1).map((r) => r.join(',')),
      error: 'CSV 需包含名稱與經緯度欄位（name、lat、lng）',
    };
  }

  for (const row of rows.slice(1)) {
    const name = (row[nameIndex] ?? '').trim();
    const coord = toCoord(row[latIndex]?.trim(), row[lngIndex]?.trim());
    if (name !== '' && coord) places.push({ name, coord });
    else unparsed.push(row.join(','));
  }
  return { places, unparsed };
}

// ---------- ICS ----------

function unescapeIcsText(value: string): string {
  return value
    .replace(/\\[nN]/g, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function formatIcsDateTime(raw: string): string {
  const value = raw.trim();
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?)?(Z)?$/.exec(value);
  if (!match) return value;
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  if (match[4] === undefined) return date;
  return `${date} ${match[4]}:${match[5]}${match[7] ? ' UTC' : ''}`;
}

export function parseIcs(text: string): ParsedImport {
  const places: ParsedPlace[] = [];
  const unparsed: string[] = [];
  const unfolded = text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
  const events = unfolded.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/gi) ?? [];
  if (events.length === 0) return { places, unparsed: ['ICS 中找不到 VEVENT'] };

  for (const event of events) {
    const props = new Map<string, string>();
    for (const rawLine of event.split('\n')) {
      const line = rawLine.trim();
      const colon = line.indexOf(':');
      if (colon === -1) continue;
      const key = line.slice(0, colon).split(';')[0]!.toUpperCase();
      if (!props.has(key)) props.set(key, line.slice(colon + 1));
    }
    const summary = props.has('SUMMARY') ? unescapeIcsText(props.get('SUMMARY')!) : '';
    const location = props.has('LOCATION') ? unescapeIcsText(props.get('LOCATION')!) : '';
    const start = props.has('DTSTART') ? formatIcsDateTime(props.get('DTSTART')!) : '';
    const end = props.has('DTEND') ? formatIcsDateTime(props.get('DTEND')!) : '';
    const geo = props.get('GEO')?.split(';') ?? [];
    const coord = geo.length === 2 ? toCoord(geo[0]!.trim(), geo[1]!.trim()) : null;

    const timeText = start !== '' ? (end !== '' ? `${start}–${end}` : start) : '';
    const noteParts: string[] = [];
    if (timeText !== '') noteParts.push(`時間：${timeText}`);
    if (location !== '') noteParts.push(`地點：${location}`);
    const notes = noteParts.join('；');

    if (coord) {
      places.push({ name: summary || '未命名景點', coord, notes: notes || undefined });
    } else {
      const detail = [timeText, location].filter((part) => part !== '').join('，');
      unparsed.push(`${summary || '未命名事件'}（無座標${detail ? `：${detail}` : ''}）`);
    }
  }
  return { places, unparsed };
}

export function parseImportFile(filename: string, text: string): ParsedImport {
  const lower = filename.trim().toLowerCase();
  if (lower.endsWith('.kml')) return parseKml(text);
  if (lower.endsWith('.csv')) return parseCsv(text);
  if (lower.endsWith('.ics')) return parseIcs(text);
  return { places: [], unparsed: [], error: '不支援的檔案格式（僅支援 KML、CSV、ICS）' };
}

/** 將解析出的景點加入指定段的候選池（未分配） */
export function addImportedPlaces(
  trip: Trip,
  segmentId: string,
  places: ParsedPlace[],
  now: Date = new Date(),
): { trip: Trip; added: number } {
  const updated = structuredClone(trip);
  const segment = updated.segments.find((s) => s.id === segmentId);
  if (!segment) throw new Error('找不到對應的段');
  for (const place of places) {
    const created = createPlace({ segmentId, name: place.name, coord: place.coord });
    if (place.notes) created.notes = place.notes;
    if (place.tags && place.tags.length > 0) created.tags = normalizeTags(place.tags);
    segment.places.push(created);
  }
  updated.updatedAt = now.toISOString();
  return { trip: updated, added: places.length };
}
