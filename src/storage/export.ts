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

/**
 * 將匯入行程合併進現有清單：
 * - overwrite：同 id 或同名的現有行程被覆蓋
 * - saveAsNew：全部重新產生內部 id 後附加
 */
export function applyImport(
  existing: Trip[],
  incoming: Trip[],
  resolution: ImportResolution,
  now: Date = new Date(),
): Trip[] {
  if (resolution === 'saveAsNew') {
    return [...existing, ...incoming.map((trip) => cloneTripWithNewIds(trip, now))];
  }
  const result = [...existing];
  for (const trip of incoming) {
    const updated: Trip = { ...trip, updatedAt: now.toISOString() };
    for (let i = result.length - 1; i >= 0; i--) {
      const current = result[i]!;
      if (current.id === trip.id || current.name === trip.name) result.splice(i, 1);
    }
    result.push(updated);
  }
  return result;
}
