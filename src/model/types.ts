/** 當地日期 `YYYY-MM-DD`（不含時區） */
export type LocalDate = string;
/** 當地日期時間 `YYYY-MM-DDTHH:mm`（不含時區後綴） */
export type LocalDateTime = string;
/** 當地時間 `HH:mm`（24 小時制） */
export type LocalTime = string;

export interface Coord {
  lat: number;
  lng: number;
}

export interface Money {
  amount: number;
  currency: string;
}

export type TransferMode = 'plane' | 'hsr' | 'train' | 'bus' | 'metro' | 'other';
export type DayTripMode = 'hsr' | 'train' | 'bus' | 'metro' | 'drive' | 'other';
/** 導航連結使用的系統；未設定視為 google */
export type NavigationProvider = 'google' | 'amap' | 'baidu';
export type NodeType = 'outbound' | 'inter-segment' | 'inbound' | 'manual';
export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export type DayHours =
  | { closed: true }
  | { closed?: false; intervals: Array<{ open: LocalTime; close: LocalTime }> };

/** 每日開放資訊；缺少某星期 key 代表該日營業資訊未知 */
export type OpeningHours = Partial<Record<Weekday, DayHours>>;

export interface Origin {
  name: string;
  coord?: Coord | null;
  timezone: string;
}

export type LodgingPricing =
  | { mode: 'perNight'; amount: number; currency: string }
  | { mode: 'total'; amount: number; currency: string };

export type StationKind = 'metro' | 'rail' | 'manual';

export interface NearestStation {
  name: string;
  distanceKm: number;
  kind: StationKind;
  /** 車站座標（自動查詢時取得；手動輸入為 null 或省略） */
  coord?: Coord | null;
}

export interface Lodging {
  id: string;
  name: string;
  coord: Coord;
  checkIn: LocalDate;
  checkOut: LocalDate;
  address?: string;
  phone?: string;
  pricing?: LodgingPricing | null;
  confirmationCode?: string;
  notes?: string;
  /** 手動輸入的最近車站資訊（Overpass 查無資料或限流時的降級選項） */
  nearestStation?: NearestStation | null;
}

export interface Place {
  id: string;
  segmentId: string;
  name: string;
  coord: Coord;
  /** 分配到的日期；未分配為 null */
  assignedDate: LocalDate | null;
  /** 同一天內順序，從 1 起；未分配為 null */
  order: number | null;
  /** 預計停留時間（分鐘）；無預設值 */
  stayMinutes?: number | null;
  openingHours?: OpeningHours | null;
  lastEntry?: LocalTime | null;
  /** 最早抵達時間 HH:mm，選填；行程估算不會早於此時刻 */
  earliestArrivalTime?: LocalTime | null;
  /** 門票每人單價 */
  ticketPrice?: Money | null;
  notes?: string;
  mustVisit?: boolean;
  tags?: string[];
  /** 前往下一個景點的實填交通時間（分鐘） */
  actualTravelToNextMinutes?: number | null;
  /** 住宿／當日往返中心點 → 當日第一個景點的實填交通時間（分鐘） */
  actualTravelFromAnchorMinutes?: number | null;
  /** 當日最後一個景點 → 住宿／當日往返中心點的實填交通時間（分鐘） */
  actualTravelToAnchorMinutes?: number | null;
  /** 來源標記：只有 AI 行程 Markdown 匯入建立的景點帶 'ai-import'；其他流程不設此欄位 */
  source?: 'ai-import';
}

export interface DayTrip {
  id: string;
  segmentId: string;
  date: LocalDate;
  mode: DayTripMode;
  centerName: string;
  centerCoord: Coord;
  /** 參考半徑（km）；null 表示不限 */
  radiusKm: number | null;
  roundTripMinutes?: number | null;
  notes?: string;
}

export interface Segment {
  id: string;
  destinationName: string;
  startDate: LocalDate;
  endDate: LocalDate;
  timezone: string;
  lodgingBudgetPerNight?: Money | null;
  /** 景點參考半徑（km）；null 表示不限 */
  placeRadiusKm: number | null;
  lodging: Lodging | null;
  places: Place[];
  dayTrips: DayTrip[];
}

export interface Transfer {
  id: string;
  nodeType: NodeType;
  fromSegmentId: string | null;
  toSegmentId: string | null;
  mode: TransferMode | null;
  originName: string;
  originTimezone: string;
  destinationName: string;
  destinationTimezone: string;
  departure: LocalDateTime | null;
  arrival: LocalDateTime | null;
  serviceNumber?: string;
  price?: Money | null;
  bookingRef?: string;
  originStation?: string;
  destinationStation?: string;
  notes?: string;
}

export interface Trip {
  id: string;
  updatedAt: string;
  name: string;
  origin: Origin;
  startDate: LocalDate;
  endDate: LocalDate;
  travelers: number;
  primaryCurrency: string;
  exchangeRates: Record<string, number>;
  totalBudget?: number | null;
  dailyMaxMinutes?: number | null;
  dayStartTime?: LocalTime;
  /** 導航系統（景點、市區交通、住宿、城市間交通與 Markdown／ICS 匯出共用）；未設定＝google */
  navigationProvider?: NavigationProvider;
  segments: Segment[];
  transfers: Transfer[];
}

export interface ExportFile {
  schemaVersion: string;
  exportedAt: string;
  trips: Trip[];
}

export interface CheckResult {
  code: 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'C6' | 'C7' | 'C8' | 'C9' | 'R1' | 'R2';
  severity: 'error' | 'warning' | 'info';
  message: string;
  /** 點擊結果時跳轉的步驟（2–7） */
  step: number;
  segmentId?: string;
  placeId?: string;
  transferId?: string;
  date?: LocalDate;
}
