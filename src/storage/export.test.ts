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

  it('saveAsNew 全部重新產生 id 後附加；同名時自動加序號', () => {
    const existing = makeTrip();
    const incoming = makeTrip();
    const merged = applyImport([existing], [incoming], 'saveAsNew', new Date('2026-06-01T00:00:00Z'));
    expect(merged).toHaveLength(2);
    expect(merged[0]).toEqual(existing);
    expect(merged[1]!.id).not.toBe(incoming.id);
    expect(merged[1]!.name).toBe(`${incoming.name}（1）`);
    expect(merged[1]!.segments[0]!.id).not.toBe(incoming.segments[0]!.id);

    const fresh = makeTrip();
    fresh.name = '沒有衝突';
    const merged2 = applyImport([existing], [fresh], 'saveAsNew');
    expect(merged2[1]!.name).toBe('沒有衝突');
  });

  it('overwrite 只取代一筆同名行程，不影響其他同名資料', () => {
    const a = makeTrip();
    const b = makeTrip();
    a.name = '同名';
    b.name = '同名';
    const incoming = makeTrip();
    incoming.name = '同名';
    incoming.travelers = 7;
    const merged = applyImport([a, b], [incoming], 'overwrite');
    expect(merged.filter((t) => t.name === '同名')).toHaveLength(2);
    expect(merged.some((t) => t.travelers === 7)).toBe(true);
    expect(merged.some((t) => t.id === a.id)).toBe(false);
    expect(merged.some((t) => t.id === b.id)).toBe(true);
  });

  it('先用 saveAsNew 再 overwrite 同名不會一次刪掉多筆', () => {
    const existing = makeTrip();
    const incoming = makeTrip();
    const afterSave = applyImport([existing], [incoming], 'saveAsNew');
    expect(afterSave).toHaveLength(2);
    const third = makeTrip();
    const afterOverwrite = applyImport(afterSave, [third], 'overwrite');
    expect(afterOverwrite).toHaveLength(2);
    expect(afterOverwrite.some((t) => t.id === third.id)).toBe(true);
    expect(afterOverwrite.some((t) => t.id === afterSave[1]!.id)).toBe(true);
  });
});
