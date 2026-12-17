import { createTransfer } from '../model/factories';
import type { Money, Transfer, TransferMode, Trip } from '../model/types';

export interface TransferFormInput {
  mode: TransferMode | null;
  originName: string;
  originTimezone: string;
  destinationName: string;
  destinationTimezone: string;
  /** `YYYY-MM-DDTHH:mm` 或空字串（草稿） */
  departure: string;
  /** `YYYY-MM-DDTHH:mm` 或空字串（草稿） */
  arrival: string;
  serviceNumber: string;
  priceAmount: string;
  priceCurrency: string;
  bookingRef: string;
  originStation: string;
  destinationStation: string;
  notes: string;
}

export function isCompleteTransfer(transfer: Transfer): boolean {
  return Boolean(transfer.mode && transfer.departure && transfer.arrival);
}

/**
 * 新增一筆手動城市間交通（單日行程用；不關聯任何段，fromSegmentId／toSegmentId 皆為 null）。
 * 以草稿建立，目的地名稱先放佔位文字，使用者在表單中填入實際內容。
 */
export function addManualTransfer(
  trip: Trip,
  now: Date = new Date(),
): { trip: Trip; transfer: Transfer } {
  const transfer = createTransfer({
    nodeType: 'manual',
    fromSegmentId: null,
    toSegmentId: null,
    originName: trip.origin.name,
    originTimezone: trip.origin.timezone,
    destinationName: '目的地',
    destinationTimezone: trip.origin.timezone,
    mode: null,
    departure: null,
    arrival: null,
  });
  return {
    trip: { ...trip, transfers: [...trip.transfers, transfer], updatedAt: now.toISOString() },
    transfer,
  };
}

/** 將表單內容套用到指定的城市間交通記錄；未填的選填欄位存為 null 或空字串 */
export function buildTransferUpdate(
  trip: Trip,
  transferId: string,
  input: TransferFormInput,
  now: Date = new Date(),
): Trip {
  const target = trip.transfers.find((t) => t.id === transferId);
  if (!target) throw new Error('找不到城市間交通記錄');

  const clean = (value: string): string => value.trim();
  const amountText = input.priceAmount.trim();
  let price: Money | null = null;
  if (amountText !== '') {
    const amount = Number(amountText);
    if (!Number.isFinite(amount) || amount < 0) throw new Error('價格必須是非負數字');
    price = { amount, currency: clean(input.priceCurrency).toUpperCase() };
  }

  const updated: Transfer = {
    ...target,
    mode: input.mode,
    originName: clean(input.originName),
    originTimezone: clean(input.originTimezone),
    destinationName: clean(input.destinationName),
    destinationTimezone: clean(input.destinationTimezone),
    departure: clean(input.departure) === '' ? null : clean(input.departure),
    arrival: clean(input.arrival) === '' ? null : clean(input.arrival),
    price,
    serviceNumber: clean(input.serviceNumber),
    bookingRef: clean(input.bookingRef),
    originStation: clean(input.originStation),
    destinationStation: clean(input.destinationStation),
    notes: clean(input.notes),
  };

  return {
    ...trip,
    transfers: trip.transfers.map((t) => (t.id === transferId ? updated : t)),
    updatedAt: now.toISOString(),
  };
}
