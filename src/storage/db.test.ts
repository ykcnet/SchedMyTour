import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { makeTrip } from '../test/fixtures';
import { IdbTripStore, LocalStorageTripStore } from './db';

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

describe('IndexedDB 儲存層', () => {
  function newStore(): IdbTripStore {
    const factory = new IDBFactory() as unknown as globalThis.IDBFactory;
    return new IdbTripStore(factory);
  }

  it('儲存、讀取、列出（依更新時間新到舊）與刪除', async () => {
    const store = newStore();
    const older = makeTrip();
    older.updatedAt = '2026-01-01T00:00:00.000Z';
    const newer = makeTrip();
    newer.updatedAt = '2026-02-01T00:00:00.000Z';

    await store.saveTrip(older);
    await store.saveTrip(newer);

    expect(await store.getTrip(older.id)).toEqual(older);
    expect((await store.listTrips()).map((t) => t.id)).toEqual([newer.id, older.id]);

    await store.deleteTrip(older.id);
    expect(await store.getTrip(older.id)).toBeUndefined();
    expect((await store.listTrips()).map((t) => t.id)).toEqual([newer.id]);
  });

  it('同一份資料庫可被新 store 實例讀到（重新開啟後仍在）', async () => {
    const factory = new IDBFactory() as unknown as globalThis.IDBFactory;
    const trip = makeTrip();
    await new IdbTripStore(factory).saveTrip(trip);
    const reloaded = await new IdbTripStore(factory).getTrip(trip.id);
    expect(reloaded).toEqual(trip);
  });

  it('同 id 再次儲存會覆蓋', async () => {
    const store = newStore();
    const trip = makeTrip();
    await store.saveTrip(trip);
    trip.travelers = 4;
    await store.saveTrip(trip);
    expect((await store.listTrips())).toHaveLength(1);
    expect((await store.getTrip(trip.id))?.travelers).toBe(4);
  });
});

describe('localStorage 備援儲存層', () => {
  it('儲存、讀取、列出與刪除', async () => {
    const storage = new MemoryStorage();
    const store = new LocalStorageTripStore(storage);
    const trip = makeTrip();
    await store.saveTrip(trip);

    expect(await store.getTrip(trip.id)).toEqual(trip);
    expect(await store.listTrips()).toHaveLength(1);

    await store.deleteTrip(trip.id);
    expect(await store.getTrip(trip.id)).toBeUndefined();
    expect(await store.listTrips()).toEqual([]);
  });

  it('損壞的 JSON 不會讓列表崩潰', async () => {
    const storage = new MemoryStorage();
    storage.setItem('schedmytour:trips', '{broken');
    const store = new LocalStorageTripStore(storage);
    expect(await store.listTrips()).toEqual([]);
  });
});
