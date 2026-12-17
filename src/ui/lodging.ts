import { newId } from '../model/factories';
import type { Lodging, LodgingPricing, NearestStation, Trip } from '../model/types';

export interface LodgingFormInput {
  name: string;
  lat: string;
  lng: string;
  checkIn: string;
  checkOut: string;
  address: string;
  phone: string;
  pricingMode: 'none' | 'perNight' | 'total';
  pricingAmount: string;
  pricingCurrency: string;
  confirmationCode: string;
  notes: string;
  stationName: string;
  stationDistanceKm: string;
}

export function pricingModeOf(lodging: Lodging | null): 'none' | 'perNight' | 'total' {
  return lodging?.pricing?.mode ?? 'none';
}

/** 將住宿表單套用到指定段；已有住宿時保留原 id */
export function buildLodgingUpdate(
  trip: Trip,
  segmentId: string,
  input: LodgingFormInput,
  now: Date = new Date(),
): Trip {
  const segment = trip.segments.find((s) => s.id === segmentId);
  if (!segment) throw new Error('找不到對應的段');

  const clean = (value: string): string => value.trim();

  const name = clean(input.name);
  if (name === '') throw new Error('住宿名稱必填');

  const latText = clean(input.lat);
  const lngText = clean(input.lng);
  const lat = Number(latText);
  const lng = Number(lngText);
  if (latText === '' || lngText === '' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new Error('座標必須是有效數字');
  }

  let pricing: LodgingPricing | null = null;
  if (input.pricingMode !== 'none') {
    const amountText = clean(input.pricingAmount);
    if (amountText === '') throw new Error('已選計價方式，請填寫金額');
    const amount = Number(amountText);
    if (!Number.isFinite(amount) || amount < 0) throw new Error('住宿金額必須是非負數字');
    const currency = clean(input.pricingCurrency).toUpperCase();
    pricing =
      input.pricingMode === 'perNight'
        ? { mode: 'perNight', amount, currency }
        : { mode: 'total', amount, currency };
  }

  const stationName = clean(input.stationName);
  let nearestStation: NearestStation | null = null;
  if (stationName !== '') {
    const distText = clean(input.stationDistanceKm);
    if (distText === '') throw new Error('已填手動車站名稱，請填寫直線距離');
    const distanceKm = Number(distText);
    if (!Number.isFinite(distanceKm) || distanceKm < 0) {
      throw new Error('車站直線距離必須是非負數字');
    }
    nearestStation = { name: stationName, distanceKm, kind: 'manual' };
  }

  const existing = segment.lodging;
  const lodging: Lodging = {
    id: existing?.id ?? newId(),
    name,
    coord: { lat, lng },
    checkIn: clean(input.checkIn),
    checkOut: clean(input.checkOut),
    address: clean(input.address),
    phone: clean(input.phone),
    pricing,
    confirmationCode: clean(input.confirmationCode),
    notes: clean(input.notes),
    nearestStation,
  };

  return {
    ...trip,
    segments: trip.segments.map((s) => (s.id === segmentId ? { ...s, lodging } : s)),
    updatedAt: now.toISOString(),
  };
}
