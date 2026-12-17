import { describe, expect, it } from 'vitest';
import { makeTrip } from '../test/fixtures';
import { applyImport, buildExportFile, findImportConflicts, serializeExportFile } from './export';

describe('JSON 匯出、衝突與合併', () => {
  it('buildExportFile 帶入 schemaVersion 與匯出時間', () => {
    const trip = makeTrip();
    const now = new Date('2026-03-01T12:34:56Z');
    const file = buildExportFile([trip], now);
    expect(file.schemaVersion).toBe('1.2');
    expect(file.exportedAt).toBe('2026-03-01T12:34:56.000Z');
    expect(file.trips).toEqual([trip]);
    expect(JSON.parse(serializeExportFile([trip], now))).toEqual(file);
  });

  it('findImportConflicts 依 id 或名稱找出衝突', () => {
    const existing = makeTrip();
    const byName = makeTrip();
    byName.name = existing.name;
    const byId = makeTrip();
    byId.id = existing.id;
    byId.name = '不同名字';
    const fresh = makeTrip();
    fresh.name = '全新行程';

    const conflicts = findImportConflicts([existing], [byName, byId, fresh]);
    expect(conflicts).toHaveLength(2);
    expect(conflicts[0]).toMatchObject({ matchedId: false, matchedName: true });
    expect(conflicts[1]).toMatchObject({ matchedId: true, matchedName: false });
  });

  it('overwrite 覆蓋同 id 或同名的現有行程，其餘保留', () => {
    const existingA = makeTrip();
    existingA.name = 'A';
    const existingB = makeTrip();
    existingB.name = 'B';
    const other = makeTrip();
    other.name = '其他';

    const incomingSameName = makeTrip();
    incomingSameName.name = 'A';
    incomingSameName.travelers = 5;

    const now = new Date('2026-06-01T00:00:00Z');
    const merged = applyImport([existingA, existingB, other], [incomingSameName], 'overwrite', now);
    expect(merged).toHaveLength(3);
    expect(merged.find((t) => t.name === 'A')?.travelers).toBe(5);
    expect(merged.find((t) => t.name === 'A')?.updatedAt).toBe('2026-06-01T00:00:00.000Z');
    expect(merged.some((t) => t.name === 'B')).toBe(true);
    expect(merged.some((t) => t.name === '其他')).toBe(true);
  });

  it('saveAsNew 全部重新產生 id 後附加', () => {
    const existing = makeTrip();
    const incoming = makeTrip();
    const merged = applyImport([existing], [incoming], 'saveAsNew', new Date('2026-06-01T00:00:00Z'));
    expect(merged).toHaveLength(2);
    expect(merged[0]).toEqual(existing);
    expect(merged[1]!.id).not.toBe(incoming.id);
    expect(merged[1]!.name).toBe(incoming.name);
    expect(merged[1]!.segments[0]!.id).not.toBe(incoming.segments[0]!.id);
  });
});
