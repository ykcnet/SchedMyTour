import type { Trip } from '../model/types';

export interface TripStore {
  listTrips(): Promise<Trip[]>;
  getTrip(id: string): Promise<Trip | undefined>;
  saveTrip(trip: Trip): Promise<void>;
  deleteTrip(id: string): Promise<void>;
}

const DB_NAME = 'schedmytour';
const DB_VERSION = 1;
const STORE_NAME = 'trips';
const LS_KEY = 'schedmytour:trips';

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB 請求失敗'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB 交易失敗'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB 交易中止'));
  });
}

function byUpdatedAtDesc(a: Trip, b: Trip): number {
  return b.updatedAt.localeCompare(a.updatedAt);
}

export class IdbTripStore implements TripStore {
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(private readonly factory: IDBFactory) {}

  private open(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      const attempt = new Promise<IDBDatabase>((resolve, reject) => {
        const request = this.factory.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('無法開啟 IndexedDB'));
      });
      // 開啟失敗時清掉快取的 rejected promise，下次操作可重試
      this.dbPromise = attempt.catch((error: unknown) => {
        this.dbPromise = null;
        throw error;
      });
    }
    return this.dbPromise;
  }

  async listTrips(): Promise<Trip[]> {
    const db = await this.open();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const trips = (await requestToPromise(tx.objectStore(STORE_NAME).getAll())) as Trip[];
    return trips.sort(byUpdatedAtDesc);
  }

  async getTrip(id: string): Promise<Trip | undefined> {
    const db = await this.open();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const trip = (await requestToPromise(tx.objectStore(STORE_NAME).get(id))) as Trip | undefined;
    return trip;
  }

  async saveTrip(trip: Trip): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const done = transactionDone(tx);
    await requestToPromise(tx.objectStore(STORE_NAME).put(trip));
    await done;
  }

  async deleteTrip(id: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const done = transactionDone(tx);
    await requestToPromise(tx.objectStore(STORE_NAME).delete(id));
    await done;
  }
}

export class LocalStorageTripStore implements TripStore {
  constructor(
    private readonly storage: Storage,
    private readonly key: string = LS_KEY,
  ) {}

  private readAll(): Record<string, Trip> {
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, Trip>;
      }
      return {};
    } catch {
      return {};
    }
  }

  private writeAll(trips: Record<string, Trip>): void {
    this.storage.setItem(this.key, JSON.stringify(trips));
  }

  async listTrips(): Promise<Trip[]> {
    return Object.values(this.readAll()).sort(byUpdatedAtDesc);
  }

  async getTrip(id: string): Promise<Trip | undefined> {
    return this.readAll()[id];
  }

  async saveTrip(trip: Trip): Promise<void> {
    const all = this.readAll();
    all[trip.id] = trip;
    this.writeAll(all);
  }

  async deleteTrip(id: string): Promise<void> {
    const all = this.readAll();
    delete all[id];
    this.writeAll(all);
  }
}

export function createTripStore(): TripStore {
  if (typeof indexedDB !== 'undefined') return new IdbTripStore(indexedDB);
  if (typeof localStorage !== 'undefined') return new LocalStorageTripStore(localStorage);
  throw new Error('此環境不支援本機儲存（IndexedDB／localStorage 均不可用）');
}
