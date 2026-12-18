import type {
  Coord,
  DayTrip,
  DayTripMode,
  Lodging,
  LodgingPricing,
  LocalDate,
  Money,
  NodeType,
  Place,
  Segment,
  Transfer,
  Trip,
} from './types';

export const DEFAULT_DAILY_MAX_MINUTES = 600;
export const DEFAULT_DAY_START_TIME = '09:00';

export function newId(): string {
  return crypto.randomUUID();
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export interface TripInit {
  name: string;
  originName: string;
  originTimezone?: string;
  startDate: LocalDate;
  endDate: LocalDate;
  travelers?: number;
  primaryCurrency?: string;
}

export function createTrip(init: TripInit): Trip {
  return {
    id: newId(),
    updatedAt: new Date().toISOString(),
    name: init.name,
    origin: { name: init.originName, coord: null, timezone: init.originTimezone ?? browserTimeZone() },
    startDate: init.startDate,
    endDate: init.endDate,
    travelers: init.travelers ?? 2,
    primaryCurrency: init.primaryCurrency ?? 'TWD',
    exchangeRates: {},
    totalBudget: null,
    dailyMaxMinutes: DEFAULT_DAILY_MAX_MINUTES,
    dayStartTime: DEFAULT_DAY_START_TIME,
    segments: [],
    transfers: [],
  };
}

export interface SegmentInit {
  destinationName: string;
  startDate: LocalDate;
  endDate: LocalDate;
  timezone: string;
  placeRadiusKm?: number | null;
  lodgingBudgetPerNight?: Money | null;
}

export function createSegment(init: SegmentInit): Segment {
  return {
    id: newId(),
    destinationName: init.destinationName,
    startDate: init.startDate,
    endDate: init.endDate,
    timezone: init.timezone,
    lodgingBudgetPerNight: init.lodgingBudgetPerNight ?? null,
    // 只補 null 預設；0／NaN 等無效值由 validate 擋下，不在此靜默修正
    placeRadiusKm: init.placeRadiusKm ?? null,
    lodging: null,
    places: [],
    dayTrips: [],
  };
}

export interface LodgingInit {
  name: string;
  coord: Coord;
  checkIn: LocalDate;
  checkOut: LocalDate;
  pricing?: LodgingPricing | null;
}

export function createLodging(init: LodgingInit): Lodging {
  return {
    id: newId(),
    name: init.name,
    coord: init.coord,
    checkIn: init.checkIn,
    checkOut: init.checkOut,
    pricing: init.pricing ?? null,
  };
}

export interface PlaceInit {
  segmentId: string;
  name: string;
  coord: Coord;
  assignedDate?: LocalDate | null;
  order?: number | null;
  stayMinutes?: number | null;
  mustVisit?: boolean;
}

export function createPlace(init: PlaceInit): Place {
  return {
    id: newId(),
    segmentId: init.segmentId,
    name: init.name,
    coord: init.coord,
    assignedDate: init.assignedDate ?? null,
    order: init.order ?? null,
    stayMinutes: init.stayMinutes ?? null,
    openingHours: null,
    lastEntry: null,
    ticketPrice: null,
    mustVisit: init.mustVisit ?? false,
    tags: [],
  };
}

export interface DayTripInit {
  segmentId: string;
  date: LocalDate;
  mode: DayTripMode;
  centerName: string;
  centerCoord: Coord;
  radiusKm?: number | null;
  roundTripMinutes?: number | null;
}

export function createDayTrip(init: DayTripInit): DayTrip {
  return {
    id: newId(),
    segmentId: init.segmentId,
    date: init.date,
    mode: init.mode,
    centerName: init.centerName,
    centerCoord: init.centerCoord,
    // 只補 null 預設；0／NaN 等無效值由 validate 擋下，不在此靜默修正
    radiusKm: init.radiusKm ?? null,
    roundTripMinutes: init.roundTripMinutes ?? null,
  };
}

export interface TransferInit {
  nodeType: NodeType;
  fromSegmentId?: string | null;
  toSegmentId?: string | null;
  originName: string;
  originTimezone: string;
  destinationName: string;
  destinationTimezone: string;
  mode?: Transfer['mode'];
  departure?: string | null;
  arrival?: string | null;
  price?: Money | null;
}

export function createTransfer(init: TransferInit): Transfer {
  return {
    id: newId(),
    nodeType: init.nodeType,
    fromSegmentId: init.fromSegmentId ?? null,
    toSegmentId: init.toSegmentId ?? null,
    mode: init.mode ?? null,
    originName: init.originName,
    originTimezone: init.originTimezone,
    destinationName: init.destinationName,
    destinationTimezone: init.destinationTimezone,
    departure: init.departure ?? null,
    arrival: init.arrival ?? null,
    price: init.price ?? null,
  };
}
