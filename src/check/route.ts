import { segmentScheduleDates } from '../model/dates';
import { DEFAULT_DAILY_MAX_MINUTES } from '../model/factories';
import type { CheckResult, Coord, LocalDate, Place, Segment, Trip } from '../model/types';
import { applyAiItineraryImport, type AiImportOptions, type ResolvedAiDay } from '../ui/aiItinerary';
import {
  buildDayTransitLegs,
  dayAnchors,
  nearestDayAnchor,
  summarizeDayTransit,
} from '../ui/transit';
import { checkC9 } from './boundary';
import { estimateTravelMinutes, haversineKm, isValidCoord } from './geo';

// ---------- C8 座標異常偵測門檻 ----------
/** 有錨點（住宿／當日往返中心）時，景點距錨點超過此距離視為疑似座標查錯 */
export const C8_ANCHOR_DISTANCE_KM = 150;
/** 無錨點時，景點距「同日其他景點座標中位數」超過此距離視為異常 */
export const C8_CLUSTER_DISTANCE_KM = 300;
/** 無錨點時，同日需至少此數量的有效座標景點才做群集離群判斷，避免誤報 */
export const C8_MIN_CLUSTER_SIZE = 3;

// ---------- C7 行程合理性門檻 ----------
/** 當日市區交通分鐘的絕對下限（與「每日上限 × 比例」取較大者） */
export const C7_TOTAL_MINUTES_ABSOLUTE = 90;
/** 當日市區交通占每日上限的比例下限 */
export const C7_TOTAL_MINUTES_RATIO = 0.3;
/** 單一腿過長的估計分鐘門檻 */
export const C7_LONG_LEG_MINUTES = 45;
/** 單一腿過長的直線距離門檻（公里） */
export const C7_LONG_LEG_KM = 12;
/** 順序最佳化「可省分鐘」絕對下限 */
export const C7_REORDER_SAVE_MINUTES = 15;
/** 順序最佳化「可省比例」下限（相對目前估計） */
export const C7_REORDER_SAVE_RATIO = 0.2;
/** 折返檢測的景點數上限（超過則不做 2-opt，避免 O(n³) 膨脹） */
export const C7_REORDER_MAX_PLACES = 12;

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isPositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function formatKm(km: number): string {
  const rounded = km >= 100 ? Math.round(km) : Math.round(km * 10) / 10;
  return rounded.toLocaleString('en-US');
}

export interface DayAnchor {
  coord: Coord;
  label: string;
}

/** 某段某日的行程錨點：當日往返中心優先，否則住宿座標；兩者皆無回 null */
export function dayAnchor(segment: Segment, date: LocalDate): DayAnchor | null {
  const dayTrip = segment.dayTrips.find((d) => d.date === date);
  if (dayTrip) {
    // 當日往返中心座標無效時不退回住宿，避免把合法遠處景點誤判或錨錯基準
    return isValidCoord(dayTrip.centerCoord)
      ? { coord: dayTrip.centerCoord, label: `當日往返中心「${dayTrip.centerName}」` }
      : null;
  }
  if (segment.lodging && isValidCoord(segment.lodging.coord)) {
    return { coord: segment.lodging.coord, label: `住宿「${segment.lodging.name}」` };
  }
  return null;
}

/** 某段某日依 order 排序、且具有效座標的景點 */
function dayPlacesWithCoord(segment: Segment, date: LocalDate): Place[] {
  return segment.places
    .filter((p) => p.assignedDate === date && isValidCoord(p.coord))
    .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));
}

/** 一組座標的中位數（經度、緯度分開取中位數，對離群值較穩健） */
export function medianCoord(coords: Coord[]): Coord {
  const lats = coords.map((c) => c.lat).sort((a, b) => a - b);
  const lngs = coords.map((c) => c.lng).sort((a, b) => a - b);
  const mid = (arr: number[]): number =>
    arr.length % 2 === 1
      ? arr[(arr.length - 1) / 2]!
      : (arr[arr.length / 2 - 1]! + arr[arr.length / 2]!) / 2;
  return { lat: mid(lats), lng: mid(lngs) };
}

export interface CoordAnomaly {
  distanceKm: number;
  reference: string;
}

/**
 * 單一座標的異常判斷：
 * - 有錨點：距錨點 > C8_ANCHOR_DISTANCE_KM → 異常；
 * - 無錨點且同日其他景點 ≥ C8_MIN_CLUSTER_SIZE：距中位數 > C8_CLUSTER_DISTANCE_KM → 異常；
 * - 其餘回 null。
 */
export function detectCoordAnomaly(
  anchor: DayAnchor | null,
  otherCoords: Coord[],
  coord: Coord,
): CoordAnomaly | null {
  if (anchor) {
    const km = haversineKm(anchor.coord, coord);
    if (km > C8_ANCHOR_DISTANCE_KM) return { distanceKm: km, reference: anchor.label };
    return null;
  }
  if (otherCoords.length >= C8_MIN_CLUSTER_SIZE) {
    const ref = medianCoord(otherCoords);
    const km = haversineKm(ref, coord);
    if (km > C8_CLUSTER_DISTANCE_KM) return { distanceKm: km, reference: '同日其他景點' };
  }
  return null;
}

/** C8：對整份行程每個已分配、有有效座標的景點做座標異常偵測 */
export function detectCoordAnomalies(trip: Trip): CheckResult[] {
  const out: CheckResult[] = [];
  for (const seg of trip.segments) {
    for (const date of segmentScheduleDates(trip, seg)) {
      const dayTrip = seg.dayTrips.find((d) => d.date === date);
      // 中心座標無效時 C3 已警告並略過，C8 不退回住宿錨點避免誤報遠景點
      if (dayTrip && !isValidCoord(dayTrip.centerCoord)) continue;
      const places = dayPlacesWithCoord(seg, date);
      if (places.length === 0) continue;
      for (const place of places) {
        const others = places.filter((p) => p.id !== place.id).map((p) => p.coord);
        const nearest = nearestDayAnchor(trip, seg, date, place.coord);
        const anchor: DayAnchor | null = nearest
          ? { coord: nearest.anchor.coord, label: nearest.anchor.label }
          : null;
        const anomaly = detectCoordAnomaly(anchor, others, place.coord);
        if (!anomaly) continue;
        out.push({
          code: 'C8',
          severity: 'warning',
          step: 5,
          message: `疑似座標查錯：景點「${place.name}」距${anomaly.reference}約 ${formatKm(anomaly.distanceKm)} km，請確認座標`,
          segmentId: seg.id,
          placeId: place.id,
          date,
        });
      }
    }
  }
  return out;
}

interface ReorderNode {
  name: string;
  coord: Coord;
}

interface ReorderSuggestion {
  currentMinutes: number;
  optimizedMinutes: number;
  order: string[];
}

function pathMinutes(nodes: ReorderNode[]): number {
  let total = 0;
  for (let i = 0; i + 1 < nodes.length; i++) {
    total += estimateTravelMinutes(haversineKm(nodes[i]!.coord, nodes[i + 1]!.coord));
  }
  return total;
}

function reverseSegment(nodes: ReorderNode[], from: number, to: number): ReorderNode[] {
  const result = [...nodes];
  let i = from;
  let j = to;
  while (i < j) {
    const tmp = result[i]!;
    result[i] = result[j]!;
    result[j] = tmp;
    i++;
    j--;
  }
  return result;
}

function twoOpt(nodes: ReorderNode[], fixedStart: boolean, fixedEnd: boolean): ReorderNode[] {
  let best = nodes;
  let bestCost = pathMinutes(best);
  const lo = fixedStart ? 1 : 0;
  const hi = fixedEnd ? best.length - 2 : best.length - 1;
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = lo; i < hi; i++) {
      for (let j = i + 1; j <= hi; j++) {
        const candidate = reverseSegment(best, i, j);
        const cost = pathMinutes(candidate);
        if (cost < bestCost - 1e-9) {
          best = candidate;
          bestCost = cost;
          improved = true;
        }
      }
    }
  }
  return best;
}

/**
 * 以直線距離粗估（不含實填，因實填綁定當前順序）比較「目前順序」與 2-opt 最佳化順序；
 * 景點數少才做，回 null 表示不需／無法判斷。
 */
export function suggestOrder(
  anchor: Coord | null,
  places: Place[],
  endAnchor: Coord | null = anchor,
): ReorderSuggestion | null {
  const n = places.length;
  if (n < 2 || n > C7_REORDER_MAX_PLACES) return null;
  const nodes: ReorderNode[] = [];
  if (anchor) nodes.push({ name: '', coord: anchor });
  for (const p of places) nodes.push({ name: p.name, coord: p.coord });
  if (endAnchor) nodes.push({ name: '', coord: endAnchor });

  const current = pathMinutes(nodes);
  const optimized = twoOpt(nodes, anchor !== null, endAnchor !== null);
  const optimizedCost = pathMinutes(optimized);
  if (optimizedCost >= current - 1e-9) return null;
  return {
    currentMinutes: current,
    optimizedMinutes: optimizedCost,
    order: optimized.filter((nd) => nd.name !== '').map((nd) => nd.name),
  };
}

/** 某段某日的市區交通分鐘（含錨點往返與當日往返來回時間；實填優先）與是否有錨點 */
export function dayTransitMinutes(
  trip: Trip,
  segmentId: string,
  date: LocalDate,
): { minutes: number; hasAnchor: boolean } | null {
  const segment = trip.segments.find((s) => s.id === segmentId);
  if (!segment) return null;
  const legs = buildDayTransitLegs(trip, segmentId, date);
  const summary = summarizeDayTransit(legs);
  const dayTrip = segment.dayTrips.find((d) => d.date === date);
  const roundTrip = dayTrip && isNonNegativeNumber(dayTrip.roundTripMinutes) ? dayTrip.roundTripMinutes : 0;
  const anchors = dayAnchors(trip, segment, date);
  return {
    minutes: (summary?.totalMinutes ?? 0) + roundTrip,
    hasAnchor: anchors.start !== null || anchors.end !== null,
  };
}

/** C7：行程合理性檢查（當日交通過高、單一腿過長、順序折返） */
export function checkRouteReasonableness(trip: Trip): CheckResult[] {
  const out: CheckResult[] = [];
  const maxMinutes = isPositiveNumber(trip.dailyMaxMinutes) ? trip.dailyMaxMinutes : DEFAULT_DAILY_MAX_MINUTES;

  for (const seg of trip.segments) {
    for (const date of segmentScheduleDates(trip, seg)) {
      const places = dayPlacesWithCoord(seg, date);
      if (places.length === 0) continue;
      const dayTrip = seg.dayTrips.find((d) => d.date === date) ?? null;
      const legs = buildDayTransitLegs(trip, seg.id, date);
      const summary = summarizeDayTransit(legs);
      const roundTrip = dayTrip && isNonNegativeNumber(dayTrip.roundTripMinutes) ? dayTrip.roundTripMinutes : 0;
      const transitTotal = (summary?.totalMinutes ?? 0) + roundTrip;

      // 1. 當日估計交通時間過高（當日往返日交通時間本來較長，已由 R2 提醒，降級為提醒）
      const threshold = Math.max(C7_TOTAL_MINUTES_ABSOLUTE, maxMinutes * C7_TOTAL_MINUTES_RATIO);
      if (transitTotal > threshold + 1e-9) {
        const pct = Math.round((transitTotal / maxMinutes) * 100);
        const isDayTrip = dayTrip !== null;
        out.push({
          code: 'C7',
          severity: isDayTrip ? 'info' : 'warning',
          step: 5,
          message: `${date} 估計市區交通約 ${Math.round(transitTotal)} 分鐘，占每日上限 ${maxMinutes} 分鐘的 ${pct}%（直線粗估、實填優先），${
            isDayTrip ? '當日往返日交通時間較長，僅提醒' : '偏高，可考慮拆日或調整住宿位置'
          }`,
          segmentId: seg.id,
          date,
        });
      }

      // 2. 單一腿過長（當日往返日已有 R2 提醒，略過）
      if (!dayTrip) {
        const longLeg = legs.find(
          (leg) => leg.minutesUsed > C7_LONG_LEG_MINUTES || leg.distanceKm > C7_LONG_LEG_KM,
        );
        if (longLeg) {
          // 有實填時間時不把實填分鐘與直線距離並列成因果（避免「13 km、5 分鐘」的矛盾感）
          const timeText = longLeg.isEstimate
            ? `估計約 ${Math.round(longLeg.estimatedMinutes)} 分鐘`
            : `實填 ${Math.round(longLeg.minutesUsed)} 分鐘（直線粗估約 ${Math.round(longLeg.estimatedMinutes)} 分鐘）`;
          out.push({
            code: 'C7',
            severity: 'info',
            step: 5,
            message: `「${longLeg.fromLabel} → ${longLeg.toLabel}」約 ${formatKm(longLeg.distanceKm)} km、${timeText}，跨區移動偏長，僅提醒（可考慮拆日或調整順序）`,
            segmentId: seg.id,
            date,
          });
        }
      }

      // 3. 順序折返（直線粗估，不含實填）
      const anchors = dayAnchors(trip, seg, date);
      const suggestion = suggestOrder(
        anchors.start?.coord ?? null,
        places,
        anchors.end?.coord ?? null,
      );
      if (suggestion) {
        const save = suggestion.currentMinutes - suggestion.optimizedMinutes;
        if (save >= C7_REORDER_SAVE_MINUTES && save >= suggestion.currentMinutes * C7_REORDER_SAVE_RATIO) {
          out.push({
            code: 'C7',
            severity: 'warning',
            step: 5,
            message: `${date} 建議調整順序為：${suggestion.order.join(' → ')}（直線粗估可省約 ${Math.round(save)} 分鐘）`,
            segmentId: seg.id,
            date,
          });
        }
      }
    }
  }
  return out;
}

/** AI 匯入預覽所需的合理性／座標異常資訊（模擬匯入後計算，不寫入行程） */
export interface AiPreviewInfo {
  c7ByDate: Map<string, CheckResult[]>;
  c8ByKey: Map<string, CheckResult>;
  /** C9 首末日與去程抵達／回程出發時間衝突（依模擬後行程計算） */
  boundaryByDate: Map<string, CheckResult[]>;
  transitByDate: Map<string, { minutes: number; hasAnchor: boolean }>;
}

export function buildAiPreviewInfo(
  trip: Trip,
  resolvedDays: ResolvedAiDay[],
  options: AiImportOptions = {},
): AiPreviewInfo {
  const { trip: simulated, changes } = applyAiItineraryImport(trip, resolvedDays, options);

  // 本次匯入景點 id → `${date}:${name}`（新增、更新與不變皆對應新檔景點）
  const keyById = new Map<string, string>();
  for (const c of changes) {
    if ((c.kind === 'added' || c.kind === 'updated' || c.kind === 'unchanged') && c.placeId) {
      keyById.set(c.placeId, `${c.date}:${c.name}`);
    }
  }

  const aiDates = new Set(resolvedDays.filter((d) => d.segmentId).map((d) => d.date));

  // 匯入前既有行程已在該日觸發的 C7 不重複顯示，避免被誤認為本次匯入造成
  const existingC7Keys = new Set(
    checkRouteReasonableness(trip).map((r) => `${r.segmentId}|${r.date}|${r.message}`),
  );
  const c7ByDate = new Map<string, CheckResult[]>();
  for (const r of checkRouteReasonableness(simulated)) {
    if (!r.date || !aiDates.has(r.date)) continue;
    if (existingC7Keys.has(`${r.segmentId}|${r.date}|${r.message}`)) continue;
    const arr = c7ByDate.get(r.date) ?? [];
    arr.push(r);
    c7ByDate.set(r.date, arr);
  }

  const c8ByKey = new Map<string, CheckResult>();
  for (const r of detectCoordAnomalies(simulated)) {
    const key = r.placeId ? keyById.get(r.placeId) : undefined;
    if (!key) continue;
    c8ByKey.set(key, r);
  }

  const boundaryByDate = new Map<string, CheckResult[]>();
  const existingC9Keys = new Set(
    checkC9(trip).map((r) => `${r.segmentId}|${r.date}|${r.message}`),
  );
  for (const r of checkC9(simulated)) {
    if (!r.date || !aiDates.has(r.date)) continue;
    if (existingC9Keys.has(`${r.segmentId}|${r.date}|${r.message}`)) continue;
    const arr = boundaryByDate.get(r.date) ?? [];
    arr.push(r);
    boundaryByDate.set(r.date, arr);
  }

  const transitByDate = new Map<string, { minutes: number; hasAnchor: boolean }>();
  for (const day of resolvedDays) {
    if (!day.segmentId) continue;
    const info = dayTransitMinutes(simulated, day.segmentId, day.date);
    if (info) transitByDate.set(day.date, info);
  }

  return { c7ByDate, c8ByKey, boundaryByDate, transitByDate };
}
