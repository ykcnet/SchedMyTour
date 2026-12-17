import { cloneTripWithNewIds } from '../model/nodes';
import type { ExportFile, Trip } from '../model/types';
import { SCHEMA_VERSION } from '../model/validate';

export function buildExportFile(trips: Trip[], now: Date = new Date()): ExportFile {
  return {
    schemaVersion: SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    trips,
  };
}

export function serializeExportFile(trips: Trip[], now: Date = new Date()): string {
  return JSON.stringify(buildExportFile(trips, now), null, 2);
}

export interface ImportConflict {
  trip: Trip;
  matchedId: boolean;
  matchedName: boolean;
}

export function findImportConflicts(existing: Trip[], incoming: Trip[]): ImportConflict[] {
  const conflicts: ImportConflict[] = [];
  for (const trip of incoming) {
    const matchedId = existing.some((t) => t.id === trip.id);
    const matchedName = existing.some((t) => t.name === trip.name);
    if (matchedId || matchedName) conflicts.push({ trip, matchedId, matchedName });
  }
  return conflicts;
}

export type ImportResolution = 'overwrite' | 'saveAsNew';

function uniqueName(base: string, taken: Trip[]): string {
  const names = new Set(taken.map((t) => t.name));
  if (!names.has(base)) return base;
  for (let i = 1; i < 1000; i++) {
    const candidate = `${base}（${i}）`;
    if (!names.has(candidate)) return candidate;
  }
  return `${base}（新）`;
}

/**
 * 將匯入行程合併進現有清單：
 * - overwrite：先找同 id 的現有行程覆蓋，沒有才找同名行程（只取代一筆）
 * - saveAsNew：全部重新產生內部 id 後附加；名稱與現有行程重複時自動加序號
 */
export function applyImport(
  existing: Trip[],
  incoming: Trip[],
  resolution: ImportResolution,
  now: Date = new Date(),
): Trip[] {
  if (resolution === 'saveAsNew') {
    const result = [...existing];
    for (const trip of incoming) {
      const copy = cloneTripWithNewIds(trip, now);
      copy.name = uniqueName(trip.name, result);
      result.push(copy);
    }
    return result;
  }
  const result = [...existing];
  for (const trip of incoming) {
    const updated: Trip = { ...trip, updatedAt: now.toISOString() };
    let index = result.findIndex((t) => t.id === trip.id);
    if (index === -1) index = result.findIndex((t) => t.name === trip.name);
    if (index !== -1) result.splice(index, 1);
    result.push(updated);
  }
  return result;
}
