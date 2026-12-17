import { roundDistanceKm } from '../model/distance';
import { newId } from '../model/factories';
import type { Coord, Lodging, LodgingPricing, NearestStation, StationKind, Trip } from '../model/types';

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
  /** 自動查詢帶入的車站類型；未提供時依是否與既有相同判斷，否則視為手動輸入 */
  stationKind?: StationKind;
  stationCoord?: Coord | null;
}

export function pricingModeOf(lodging: Lodging | null): 'none' | 'perNight' | 'total' {
  return lodging?.pricing?.mode ?? 'none';
}

export function stationKindLabel(kind: StationKind): string {
  switch (kind) {
    case 'metro':
      return '捷運／地鐵站';
    case 'rail':
      return '火車站';
    default:
      return '手動輸入';
  }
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

  const existing = segment.lodging;
  const stationName = clean(input.stationName);
  let nearestStation: NearestStation | null = null;
  if (stationName !== '') {
    const distText = clean(input.stationDistanceKm);
    if (distText === '') throw new Error('已填最近車站名稱，請填寫直線距離');
    const rawDistanceKm = Number(distText);
    if (!Number.isFinite(rawDistanceKm) || rawDistanceKm < 0) {
      throw new Error('車站直線距離必須是非負數字');
    }
    const distanceKm = roundDistanceKm(rawDistanceKm);
    const sameAsExisting =
      existing?.nearestStation != null &&
      existing.nearestStation.name === stationName &&
      existing.nearestStation.distanceKm === distanceKm;
    let kind: StationKind;
    let coord: Coord | null;
    if (sameAsExisting) {
      kind = input.stationKind ?? existing!.nearestStation!.kind;
      coord = input.stationCoord !== undefined ? input.stationCoord : (existing!.nearestStation!.coord ?? null);
    } else {
      kind = input.stationKind ?? 'manual';
      coord = input.stationCoord ?? null;
    }
    nearestStation = { name: stationName, distanceKm, kind, coord };
  }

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

/**
 * 把自動查詢到的最近車站寫入住宿資料並保存（查詢步驟 4「查詢最近車站」按鈕用）。
 * 傳 null 可清除車站資訊。
 */
export function setLodgingStation(
  trip: Trip,
  segmentId: string,
  station: NearestStation | null,
  now: Date = new Date(),
): Trip {
  const segment = trip.segments.find((s) => s.id === segmentId);
  if (!segment) throw new Error('找不到對應的段');
  if (!segment.lodging) throw new Error('此段尚未填寫住宿');
  const normalized = station
    ? { ...station, distanceKm: roundDistanceKm(station.distanceKm) }
    : null;
  return {
    ...trip,
    segments: trip.segments.map((s) =>
      s.id === segmentId
        ? { ...s, lodging: { ...s.lodging!, nearestStation: normalized } }
        : s,
    ),
    updatedAt: now.toISOString(),
  };
}
