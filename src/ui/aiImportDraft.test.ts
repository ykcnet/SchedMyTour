import { describe, expect, it } from 'vitest';
import { makeTrip } from '../test/fixtures';
import {
  createDraftStore,
  draftPreviewStats,
  isPreviewDraft,
  MAX_RAW_TEXT_CHARS,
  restoreAiImport,
  type AiImportDraft,
} from './aiImportDraft';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

/** setItem 一律丟錯（模擬隱私模式／配額不足） */
class FailingStorage extends MemoryStorage {
  setItem(): void {
    throw new Error('QuotaExceededError');
  }
}

const parsed = {
  days: [
    {
      date: '2026-04-05',
      title: '回程',
      places: [{ name: '機場', stayMinutes: null, mustVisit: false, ticketPrice: null, notes: '' }],
    },
  ],
  warnings: [],
};

const results = {
  機場: { status: 'ok' as const, coord: { lat: 35.5, lng: 139.7 }, displayName: '機場, 東京' },
};

function makeDraft(overrides: Partial<AiImportDraft> = {}): AiImportDraft {
  return {
    version: 1,
    tripId: 't1',
    savedAt: '2026-12-18T00:00:00.000Z',
    rawText: '## 2026-04-05（日）回程\n1. 機場',
    parsed,
    results,
    ...overrides,
  };
}

describe('AI 匯入草稿 store', () => {
  it('saveInput 寫入並讀回 input-only 草稿', () => {
    const store = createDraftStore(new MemoryStorage());
    store.saveInput('t1', '## 2026-04-01\n1. 淺草寺', new Date('2026-12-18T01:00:00.000Z'));
    const draft = store.get('t1')!;
    expect(draft).toMatchObject({
      version: 1,
      tripId: 't1',
      savedAt: '2026-12-18T01:00:00.000Z',
      rawText: '## 2026-04-01\n1. 淺草寺',
      parsed: null,
      results: {},
    });
    expect(isPreviewDraft(draft)).toBe(false);
  });

  it('saveParsed 寫入並讀回已解析草稿（含 results 與 warnings）', () => {
    const store = createDraftStore(new MemoryStorage());
    store.saveParsed('t1', 'raw', parsed, results, new Date('2026-12-18T02:00:00.000Z'));
    const draft = store.get('t1')!;
    expect(draft.parsed).toEqual(parsed);
    expect(draft.results).toEqual(results);
    expect(draft.savedAt).toBe('2026-12-18T02:00:00.000Z');
    expect(isPreviewDraft(draft)).toBe(true);
  });

  it('多 tripId 各自獨立一份草稿', () => {
    const store = createDraftStore(new MemoryStorage());
    store.saveInput('a', 'A 行程');
    store.saveInput('b', 'B 行程');
    expect(store.get('a')!.rawText).toBe('A 行程');
    expect(store.get('b')!.rawText).toBe('B 行程');
    store.clear('a');
    expect(store.get('a')).toBeNull();
    expect(store.get('b')!.rawText).toBe('B 行程');
  });

  it('壞 JSON 回 null，不丟錯', () => {
    const storage = new MemoryStorage();
    storage.setItem('schedmytour:ai-import-draft:v1', '{broken');
    expect(createDraftStore(storage).get('t1')).toBeNull();
  });

  it('格式錯誤（缺 rawText／version 不符／results 非物件）回 null', () => {
    const storage = new MemoryStorage();
    const cases = [
      { version: 1, tripId: 't1', savedAt: 'x', parsed: null, results: {} },
      { version: 99, tripId: 't1', savedAt: 'x', rawText: 'r', parsed: null, results: {} },
      { version: 1, tripId: 't1', savedAt: 'x', rawText: 'r', parsed: null, results: 'bad' },
      { version: 1, tripId: 't1', savedAt: 'x', rawText: 'r', parsed: { days: 'bad', warnings: [] }, results: {} },
      'not-an-object',
    ];
    for (const draft of cases) {
      storage.setItem('schedmytour:ai-import-draft:v1', JSON.stringify({ t1: draft }));
      expect(createDraftStore(storage).get('t1')).toBeNull();
    }
  });

  it('setItem 丟錯時安靜忽略，不拋出', () => {
    const store = createDraftStore(new FailingStorage());
    expect(() => store.saveInput('t1', 'text')).not.toThrow();
    expect(() => store.saveParsed('t1', 'raw', parsed, results)).not.toThrow();
    expect(() => store.clear('t1')).not.toThrow();
    expect(store.get('t1')).toBeNull();
  });

  it('savedAt 無法解析回 null', () => {
    const storage = new MemoryStorage();
    storage.setItem('schedmytour:ai-import-draft:v1', JSON.stringify({ t1: makeDraft({ savedAt: 'not-a-date' }) }));
    expect(createDraftStore(storage).get('t1')).toBeNull();
  });

  it('壞 results entry（缺 displayName／壞 coord／缺 reason／未知 status）回 null', () => {
    const storage = new MemoryStorage();
    const bads = [
      { 機場: { status: 'ok', coord: { lat: 35.5, lng: 139.7 } } },
      { 機場: { status: 'ok', coord: { lat: 'bad', lng: 139.7 }, displayName: 'x' } },
      { 機場: { status: 'failed' } },
      { 機場: { status: 'weird', reason: 'x' } },
    ];
    for (const badResults of bads) {
      storage.setItem(
        'schedmytour:ai-import-draft:v1',
        JSON.stringify({ t1: { ...makeDraft(), results: badResults } as unknown }),
      );
      expect(createDraftStore(storage).get('t1')).toBeNull();
    }
  });

  it('壞 parsed 欄位（缺 day 標題／place 缺 name／非 string warning）回 null', () => {
    const storage = new MemoryStorage();
    const badParseds = [
      { days: [{ date: '2026-04-05', places: [] }], warnings: [] },
      { days: [{ date: '2026-04-05', title: 'x', places: [{ stayMinutes: null, mustVisit: false, ticketPrice: null, notes: '' }] }], warnings: [] },
      { days: [], warnings: [42] },
    ];
    for (const badParsed of badParseds) {
      storage.setItem(
        'schedmytour:ai-import-draft:v1',
        JSON.stringify({ t1: { ...makeDraft(), parsed: badParsed } as unknown }),
      );
      expect(createDraftStore(storage).get('t1')).toBeNull();
    }
  });

  it('空白輸入清除 input 草稿', () => {
    const store = createDraftStore(new MemoryStorage());
    store.saveInput('t1', '有內容');
    store.saveInput('t1', '   ');
    expect(store.get('t1')).toBeNull();
  });

  it('空白輸入不清掉已解析草稿', () => {
    const store = createDraftStore(new MemoryStorage());
    store.saveParsed('t1', 'raw', parsed, results);
    store.saveInput('t1', '');
    expect(store.get('t1')).not.toBeNull();
    expect(store.get('t1')!.parsed).toEqual(parsed);
  });

  it('saveInput 非空文字也不覆寫已解析草稿（rawText/parsed/results/savedAt 皆不變）', () => {
    const store = createDraftStore(new MemoryStorage());
    store.saveParsed('t1', 'raw', parsed, results, new Date('2026-12-18T02:00:00.000Z'));
    const before = store.get('t1')!;
    store.saveInput('t1', '改過的文字', new Date('2026-12-18T03:00:00.000Z'));
    const after = store.get('t1')!;
    expect(after).toEqual(before);
    expect(after.rawText).toBe('raw');
    expect(after.parsed).toEqual(parsed);
    expect(after.results).toEqual(results);
    expect(after.savedAt).toBe('2026-12-18T02:00:00.000Z');
  });

  it('超過上限的 rawText 被截斷', () => {
    const store = createDraftStore(new MemoryStorage());
    const long = 'x'.repeat(MAX_RAW_TEXT_CHARS + 50);
    store.saveInput('t1', long);
    expect(store.get('t1')!.rawText).toHaveLength(MAX_RAW_TEXT_CHARS);
  });
});

describe('草稿還原（依目前 trip 重新對應段）', () => {
  it('input-only 草稿還原為 input phase', () => {
    const trip = makeTrip();
    const state = restoreAiImport(trip, makeDraft({ parsed: null, results: {} }));
    expect(state.phase).toBe('input');
    expect(state.parsed).toBeNull();
    expect(state.planned).toBeNull();
  });

  it('已解析草稿還原為 preview，尾段結束日可匯入；非尾段或改回段外則略過', () => {
    const trip = makeTrip();
    const draft = makeDraft();

    // 2026-04-05 是尾段 endDate（=trip.endDate），現在納入尾段排程日
    expect(draftPreviewStats(trip, draft)).toEqual({ ready: 1, skipped: 0 });
    expect(restoreAiImport(trip, draft).planned![0]!.segmentId).toBe(trip.segments[1]!.id);

    // 行程延長但段未跟上時，04-05 只是段的半開 endDate（非 trip 尾日）→ 略過
    trip.endDate = '2026-04-06';
    expect(draftPreviewStats(trip, draft)).toEqual({ ready: 0, skipped: 1 });
    expect(restoreAiImport(trip, draft).planned![0]!.segmentId).toBeNull();

    // 把京都段退房日延到 04-06（等於 trip.endDate），04-05 落入該段且為倒數第二天，沿用已存結果即可匯入
    trip.segments[1]!.endDate = '2026-04-06';
    const stats = draftPreviewStats(trip, draft);
    expect(stats).toEqual({ ready: 1, skipped: 0 });

    const restored = restoreAiImport(trip, draft);
    expect(restored.phase).toBe('preview');
    expect(restored.planned![0]!.segmentId).toBe(trip.segments[1]!.id);
    expect(restored.results['機場']!.status).toBe('ok');
  });

  it('查無座標的景點計入略過', () => {
    const trip = makeTrip();
    const draft = makeDraft({
      results: { 機場: { status: 'failed', reason: '查無地點' } },
    });
    trip.segments[1]!.endDate = '2026-04-06';
    expect(draftPreviewStats(trip, draft)).toEqual({ ready: 0, skipped: 1 });
  });
});
