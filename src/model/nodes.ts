import { createTransfer, newId } from './factories';
import type { Segment, Transfer, Trip } from './types';

function sortSegments(segments: Segment[]): Segment[] {
  return [...segments].sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/**
 * 依段列表同步自動移動節點（去程、段間、回程）。
 * 既有節點保留已填內容，只更新預填的名稱與時區；不再需要的節點移除。
 */
export function syncAutoTransfers(trip: Trip, segments: Segment[] = trip.segments): Transfer[] {
  const ordered = sortSegments(segments);
  const existing = trip.transfers;
  // 手動交通（單日行程用）不屬於自動節點，同步時一律保留
  const manual = existing.filter((t) => t.nodeType === 'manual');
  if (ordered.length === 0) return manual;

  const originTz = trip.origin.timezone;
  const take = (nodeType: Transfer['nodeType'], fromId: string | null, toId: string | null): Transfer | undefined =>
    existing.find((t) => t.nodeType === nodeType && t.fromSegmentId === fromId && t.toSegmentId === toId);

  const result: Transfer[] = [];

  const outbound = take('outbound', null, ordered[0]!.id);
  result.push(
    outbound
      ? {
          ...outbound,
          originName: trip.origin.name,
          originTimezone: originTz,
          destinationName: ordered[0]!.destinationName,
          destinationTimezone: ordered[0]!.timezone,
        }
      : createTransfer({
          nodeType: 'outbound',
          fromSegmentId: null,
          toSegmentId: ordered[0]!.id,
          originName: trip.origin.name,
          originTimezone: originTz,
          destinationName: ordered[0]!.destinationName,
          destinationTimezone: ordered[0]!.timezone,
        }),
  );

  for (let i = 0; i + 1 < ordered.length; i++) {
    const from = ordered[i]!;
    const to = ordered[i + 1]!;
    const transfer = take('inter-segment', from.id, to.id);
    result.push(
      transfer
        ? {
            ...transfer,
            originName: from.destinationName,
            originTimezone: from.timezone,
            destinationName: to.destinationName,
            destinationTimezone: to.timezone,
          }
        : createTransfer({
            nodeType: 'inter-segment',
            fromSegmentId: from.id,
            toSegmentId: to.id,
            originName: from.destinationName,
            originTimezone: from.timezone,
            destinationName: to.destinationName,
            destinationTimezone: to.timezone,
          }),
    );
  }

  const last = ordered[ordered.length - 1]!;
  const inbound = take('inbound', last.id, null);
  result.push(
    inbound
      ? {
          ...inbound,
          originName: last.destinationName,
          originTimezone: last.timezone,
          destinationName: trip.origin.name,
          destinationTimezone: originTz,
        }
      : createTransfer({
          nodeType: 'inbound',
          fromSegmentId: last.id,
          toSegmentId: null,
          originName: last.destinationName,
          originTimezone: last.timezone,
          destinationName: trip.origin.name,
          destinationTimezone: originTz,
        }),
  );

  result.push(...manual);
  return result;
}

/**
 * 深層複製行程並重新產生所有內部 id 與參照（複製行程、匯入「另存為新行程」用）。
 */
export function cloneTripWithNewIds(trip: Trip, now: Date = new Date()): Trip {
  const copy = structuredClone(trip);
  copy.id = newId();
  copy.updatedAt = now.toISOString();

  const segmentIdMap = new Map<string, string>();
  for (const segment of copy.segments) {
    const oldSegmentId = segment.id;
    const newSegmentId = newId();
    segmentIdMap.set(oldSegmentId, newSegmentId);
    segment.id = newSegmentId;

    if (segment.lodging) segment.lodging.id = newId();
    for (const place of segment.places) {
      place.id = newId();
      place.segmentId = newSegmentId;
    }
    for (const dayTrip of segment.dayTrips) {
      dayTrip.id = newId();
      dayTrip.segmentId = newSegmentId;
    }
  }

  for (const transfer of copy.transfers) {
    transfer.id = newId();
    if (transfer.fromSegmentId !== null) {
      transfer.fromSegmentId = segmentIdMap.get(transfer.fromSegmentId) ?? transfer.fromSegmentId;
    }
    if (transfer.toSegmentId !== null) {
      transfer.toSegmentId = segmentIdMap.get(transfer.toSegmentId) ?? transfer.toSegmentId;
    }
  }

  return copy;
}
