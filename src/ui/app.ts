import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { runChecks, isValidCoord } from '../check/engine';
import { buildAiPreviewInfo } from '../check/route';
import { addDays, formatMinutes, isLastSegment, isValidLocalDate, segmentScheduleDates } from '../model/dates';
import {
  collectPlaceTags,
  completeTagToken,
  filterPlacesByTag,
  formatTagsText,
  inferTagsFromOsm,
  normalizeTags,
  parseTagsText,
  COMMON_PLACE_TAGS,
} from '../model/tags';
import {
  browserTimeZone,
  createTrip,
  DEFAULT_DAY_START_TIME,
  newId,
} from '../model/factories';
import { cloneTripWithNewIds } from '../model/nodes';
import type {
  CheckResult,
  Coord,
  DayTrip,
  DayTripMode,
  Money,
  Place,
  Segment,
  StationKind,
  Transfer,
  TransferMode,
  Trip,
} from '../model/types';
import {
  createNominatimClient,
  LocalStorageNominatimCache,
  type NominatimCache,
  type NominatimResult,
} from '../services/nominatim';
import {
  LocalStorageStationCache,
  lookupNearestStation,
  type StationCache,
  type StationLookupResult,
} from '../services/overpass';
import { parseExportJson, SCHEMA_VERSION, validateExportFile } from '../model/validate';
import type { TripStore } from '../storage/db';
import {
  applyImport,
  buildExportFile,
  findImportConflicts,
  serializeExportFile,
  type ImportConflict,
  type ImportResolution,
} from '../storage/export';
import { buildDayTripUpsert, DAYTRIP_MODE_LABELS, removeDayTrip, type DayTripFormInput } from './dayTrip';
import { tripExportFileName } from '../export/filenames';
import { buildIcs } from '../export/ics';
import { buildMarkdown } from '../export/markdown';
import { buildItineraryWidgetUrl } from '../export/widget';
import {
  applyAiItineraryImport,
  parseAiItineraryMarkdown,
  planAiDays,
  unmarkedAssignedPlaces,
  type AiImportChange,
  type ResolvedAiDay,
} from './aiItinerary';
import {
  createDraftStore,
  draftPreviewStats,
  isPreviewDraft,
  restoreAiImport,
  type AiGeoResult,
  type AiImportDraftStore,
  type AiImportState,
} from './aiImportDraft';
import { planCheckNavigation } from './checkNav';
import {
  applyDayTripSearchPick,
  applyLodgingSearchPick,
  applyPlaceSearchPick,
  createCoordinateSearchBox,
} from './coordinateSearch';
import { el, type ElProps } from './dom';
import { downloadText, exportFileName, openExternalUrl } from './files';
import {
  addImportedPlaces,
  parseImportFile,
  parsePastedTextResolvingShortLinks,
  resolveMapsShortLink,
  type ParsedImport,
  type ParsedPlace,
} from './importPlaces';
import { buildItineraryDays } from './itinerary';
import {
  navigationCoordUrl,
  navigationProviderLabel,
  navigationQueryUrl,
  normalizeNavigationProvider,
} from './navigation';
import {
  buildLodgingUpdate,
  pricingModeOf,
  setLodgingStation,
  stationKindLabel,
  type LodgingFormInput,
} from './lodging';
import { buildLodgingSearchLinks } from './lodgingLinks';
import {
  applyAssignmentSuggestion,
  applyTagsToPlaces,
  assignPlacesToDate,
  buildPlaceUpsert,
  distanceToAnchor,
  formatOpeningHoursText,
  movePlaceToDay,
  movePlaceToPosition,
  removePlace,
  removePlaces,
  reorderPlace,
  suggestDayForPlace,
  weekdayLabel,
  type PlaceFormInput,
} from './places';
import { buildSearchLinks, type SearchLink } from './searchLinks';
import { sharedTextFromParams, sharedTitleFromParams } from './shareTarget';
import {
  buildSkeletonUpdate,
  describeSummary,
  hasDestructiveChanges,
  parseExchangeRatesText,
  validateSkeletonUpdate,
  type SkeletonInput,
  type SkeletonSegmentInput,
} from './skeleton';
import { computeStepStatuses, STEP_STATUS_TEXT, STEP_TITLES } from './status';
import { formatVersionFull, formatVersionShort } from '../version';
import {
  addManualTransfer,
  buildTransferUpdate,
  isCompleteTransfer,
  type TransferFormInput,
} from './transfer';
import {
  buildLegActualUpdate,
  buildSegmentTransitDays,
  nearestDayAnchor,
  type ActualField,
  type TransitLeg,
} from './transit';

const TRANSFER_NODE_LABELS: Record<Transfer['nodeType'], string> = {
  outbound: '去程',
  'inter-segment': '段間移動',
  inbound: '回程',
  manual: '手動交通',
};

const TRANSFER_MODE_LABELS: Record<TransferMode, string> = {
  plane: '飛機',
  hsr: '高鐵',
  train: '火車',
  bus: '巴士',
  metro: '地鐵（捷運）',
  other: '其他',
};

let stationCacheInstance: StationCache | null | undefined;

function getStationCache(): StationCache | undefined {
  if (stationCacheInstance !== undefined) return stationCacheInstance ?? undefined;
  try {
    stationCacheInstance = typeof localStorage === 'undefined' ? null : new LocalStorageStationCache(localStorage);
  } catch {
    stationCacheInstance = null;
  }
  return stationCacheInstance ?? undefined;
}

function stationUnavailableText(reason: string): string {
  switch (reason) {
    case 'rate-limited':
      return '伺服器忙碌或限流';
    case 'timeout':
      return '連線逾時';
    case 'network':
      return '網路錯誤';
    default:
      return '服務錯誤';
  }
}

let nominatimClientInstance: ReturnType<typeof createNominatimClient> | null = null;

function getNominatimClient(): ReturnType<typeof createNominatimClient> {
  if (!nominatimClientInstance) {
    let cache: NominatimCache | undefined;
    try {
      cache = typeof localStorage === 'undefined' ? undefined : new LocalStorageNominatimCache(localStorage);
    } catch {
      cache = undefined;
    }
    nominatimClientInstance = createNominatimClient({ cache, enableFallbacks: true });
  }
  return nominatimClientInstance;
}

/** 以分享標題查詢定位：用 Nominatim 搜尋，取第一名結果建立預覽景點（分享短連結展開失敗時的備援） */
async function resolvePlaceBySharedTitle(title: string): Promise<ParsedPlace | null> {
  const result = await getNominatimClient().search(title);
  if (result.status !== 'ok' || result.results.length === 0) return null;
  const first = result.results[0]!;
  return {
    name: title,
    coord: first.coord,
    notes: `依分享標題定位：${first.displayName}`,
  };
}

let aiDraftStoreInstance: AiImportDraftStore | null | undefined;

function getAiDraftStore(): AiImportDraftStore | null {
  if (aiDraftStoreInstance !== undefined) return aiDraftStoreInstance;
  try {
    aiDraftStoreInstance = typeof localStorage === 'undefined' ? null : createDraftStore(localStorage);
  } catch {
    aiDraftStoreInstance = null;
  }
  return aiDraftStoreInstance;
}

interface ImportPending {
  incoming: Trip[];
  conflicts: ImportConflict[];
}

interface PlaceSearchState {
  segmentId: string;
  query: string;
  loading: boolean;
  results: NominatimResult[];
  error: string | null;
}

/** 景點拖曳排序的即時狀態（pointerdown/move/up/cancel） */
interface DragState {
  placeId: string;
  segmentId: string;
  sourceDate: string | null;
  placeName: string;
  sourceEl: HTMLElement;
  startX: number;
  startY: number;
  pointerX: number;
  pointerY: number;
  active: boolean;
  ghost: HTMLElement | null;
  indicator: HTMLElement | null;
  targetZone: HTMLElement | null;
  targetIndex: number;
  scrollDir: -1 | 0 | 1;
  raf: number | null;
  pointerId: number;
  handle: HTMLElement;
}

interface AppState {
  trips: Trip[];
  activeTripId: string | null;
  step: number;
  loading: boolean;
  error: string | null;
  notice: string | null;
  creating: boolean;
  editingTransferId: string | null;
  editingLodgingSegmentId: string | null;
  stationQueryingSegmentId: string | null;
  addingPlaceSegmentId: string | null;
  editingPlaceId: string | null;
  importSegmentId: string | null;
  importPreview: (ParsedImport & { segmentId: string }) | null;
  placeSearch: PlaceSearchState | null;
  aiImport: AiImportState | null;
  dayTripForm: { segmentId: string; date: string; dayTripId?: string } | null;
  checkFilter: 'all' | 'error' | 'warning' | 'info';
  importPending: ImportPending | null;
  importErrors: string[];
  /** Web Share Target 收到、尚未匯入的文字 */
  sharedText: string | null;
  /** Web Share Target 收到的分享標題（已清理；短連結展開失敗時用來定位） */
  sharedTitle: string | null;
  /** 步驟 5 匯入面板 textarea 預填文字 */
  importDraftText: string;
  /** 步驟 5 每段景點標籤篩選（segmentId → 選取標籤，null＝全部）；不持久化 */
  placeTagFilters: Record<string, string | null>;
  /** 步驟 5 每段已選取景點 id（批次標籤編輯）；不持久化 */
  placeSelections: Record<string, string[]>;
  /** 步驟 5 每段批次標籤輸入草稿；不持久化（oninput 更新、不 render） */
  batchTagTexts: Record<string, string>;
  /** 步驟 8 總覽的標籤篩選（僅影響畫面與列印；不持久化） */
  overviewTagFilter: string | null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function showErrors(box: HTMLElement, errors: string[]): void {
  box.replaceChildren(
    el('ul', { class: 'error-list' }, ...errors.map((message) => el('li', {}, message))),
  );
  box.hidden = false;
}

function timezoneList(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  const values = intl.supportedValuesOf?.('timeZone') ?? [];
  const set = new Set(values);
  set.add(browserTimeZone());
  set.add('UTC');
  return [...set].sort();
}

function uniqueCopyName(base: string, trips: Trip[]): string {
  const names = new Set(trips.map((t) => t.name));
  const first = `${base}（複製）`;
  if (!names.has(first)) return first;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base}（複製 ${i}）`;
    if (!names.has(candidate)) return candidate;
  }
  return `${base}（複製 新）`;
}

/** 半徑顯示：null（不限）顯示「不限」，有值顯示 X km */
function radiusText(km: number | null | undefined): string {
  return km == null ? '不限' : `${km} km`;
}

export async function mountApp(root: HTMLElement, store: TripStore): Promise<void> {
  const initialSharedText = sharedTextFromParams(window.location.search);
  const initialSharedTitle = sharedTitleFromParams(window.location.search);
  if (initialSharedText !== '') {
    // 讀完即從網址移除分享參數，重新整理不會重複觸發
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
  }
  const state: AppState = {
    trips: [],
    activeTripId: null,
    step: 1,
    loading: true,
    error: null,
    notice: null,
    creating: false,
    editingTransferId: null,
    editingLodgingSegmentId: null,
    stationQueryingSegmentId: null,
    addingPlaceSegmentId: null,
    editingPlaceId: null,
    importSegmentId: null,
    importPreview: null,
    placeSearch: null,
    aiImport: null,
    dayTripForm: null,
    checkFilter: 'all',
    importPending: null,
    importErrors: [],
    sharedText: initialSharedText !== '' ? initialSharedText : null,
    sharedTitle: initialSharedTitle !== '' ? initialSharedTitle : null,
    importDraftText: '',
    placeTagFilters: {},
    placeSelections: {},
    batchTagTexts: {},
    overviewTagFilter: null,
  };

  let activeMaps: L.Map[] = [];
  let pendingFocusSelector: string | null = null;
  /** 重新 render 後要捲到畫面的元素（例如從每日清單點「編輯」時，把上方景點表單捲進視窗） */
  let pendingScrollSelector: string | null = null;
  /** 貼上解析序號：非同步展開短連結期間若使用者又解析／切換，只採用最後一次結果 */
  let importParseSeq = 0;
  /** AI 行程 Markdown 匯入的查詢序號：取消或切換時讓進行中的地理編碼失效 */
  let aiImportSeq = 0;
  /** 景點拖曳排序的即時狀態（Pointer Events） */
  let drag: DragState | null = null;

  function applyPendingFocus(): void {
    if (!pendingFocusSelector) return;
    const selector = pendingFocusSelector;
    pendingFocusSelector = null;
    const target = root.querySelector<HTMLElement>(selector);
    if (!target) return;
    target.scrollIntoView({ block: 'center' });
    if (target.matches('input, select, textarea')) {
      target.focus({ preventScroll: true });
      return;
    }
    const field = target.querySelector<HTMLElement>('input:not([type="hidden"]), select, textarea');
    if (field) {
      field.focus({ preventScroll: true });
    } else {
      if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    }
  }

  function applyPendingScroll(): void {
    if (!pendingScrollSelector) return;
    const selector = pendingScrollSelector;
    pendingScrollSelector = null;
    root.querySelector<HTMLElement>(selector)?.scrollIntoView({ block: 'center' });
  }

  /** 頁面捲離頂端後顯示「回到上方」浮動按鈕，方便回到頂欄與步驟選區 */
  function updateBackToTop(): void {
    const button = root.querySelector<HTMLButtonElement>('.back-to-top');
    if (!button) return;
    button.hidden = window.scrollY <= 480;
  }

  window.addEventListener('scroll', updateBackToTop, { passive: true });

  function disposeMaps(): void {
    for (const map of activeMaps) {
      try {
        map.remove();
      } catch {
        // 忽略已移除容器的錯誤
      }
    }
    activeMaps = [];
  }

  function resetPlaceUi(): void {
    state.addingPlaceSegmentId = null;
    state.editingPlaceId = null;
    state.importSegmentId = null;
    state.importPreview = null;
    state.importDraftText = '';
    importParseSeq++;
    aiImportSeq++;
    state.placeSearch = null;
    state.aiImport = null;
    state.dayTripForm = null;
    state.placeTagFilters = {};
    state.placeSelections = {};
    state.batchTagTexts = {};
    state.overviewTagFilter = null;
  }

  function clearMessages(): void {
    state.error = null;
    state.notice = null;
  }

  function render(): void {
    if (drag) cleanupDrag(); // 拖曳中若發生重新 render（切換行程等），乾淨取消
    disposeMaps();
    const trip = state.trips.find((t) => t.id === state.activeTripId) ?? null;
    const banner = state.error
      ? el('div', { class: 'banner banner-error', role: 'alert' }, state.error)
      : state.notice
        ? el('div', { class: 'banner banner-ok', role: 'status' }, state.notice)
        : null;
    const header = el(
      'header',
      { class: 'topbar no-print' },
      el(
        'div',
        { class: 'brand-wrap' },
        el(
          'button',
          {
            type: 'button',
            class: 'brand',
            onclick: () => {
              state.activeTripId = null;
              state.step = 1;
              state.editingTransferId = null;
              state.editingLodgingSegmentId = null;
              resetPlaceUi();
              clearMessages();
              render();
            },
          },
          'SchedMyTour',
        ),
        el(
          'span',
          {
            class: 'app-version',
            title: formatVersionFull(),
            dataset: { appVersion: formatVersionShort() },
          },
          formatVersionShort(),
        ),
      ),
      el(
        'button',
        {
          type: 'button',
          class: 'btn btn-ghost',
          disabled: state.trips.length === 0,
          onclick: exportAll,
        },
        '匯出 JSON 備份',
      ),
    );
    const body =
      state.loading
        ? el('main', { class: 'shell' }, el('p', {}, '載入中…'))
        : !trip || state.step === 1
          ? renderList()
          : renderTripView(trip);
    root.replaceChildren(
      el(
        'div',
        { class: 'app' },
        header,
        el('datalist', { id: 'tz-list' }, ...timezoneList().map((tz) => el('option', { value: tz }))),
        banner ? el('div', { class: 'shell banner-wrap no-print' }, banner) : null,
        body,
        el('footer', { class: 'app-footer no-print', 'aria-label': '版本資訊' }, formatVersionFull()),
        el(
          'button',
          {
            type: 'button',
            class: 'btn back-to-top no-print',
            title: '回到上方步驟選區',
            'aria-label': '回到上方步驟選區',
            onclick: () => window.scrollTo({ top: 0, behavior: 'smooth' }),
          },
          '↑ 回到上方',
        ),
      ),
    );
    if (trip && state.step === 5) initStep5Maps(trip);
    applyPendingFocus();
    applyPendingScroll();
    updateBackToTop();
  }

  function exportAll(): void {
    if (state.trips.length === 0) return;
    downloadText(exportFileName(), serializeExportFile(state.trips));
    state.error = null;
    state.notice = `已匯出 ${state.trips.length} 筆行程的 JSON 備份`;
    render();
  }

  async function syncStore(nextTrips: Trip[]): Promise<void> {
    const nextIds = new Set(nextTrips.map((t) => t.id));
    for (const old of state.trips) {
      if (!nextIds.has(old.id)) await store.deleteTrip(old.id);
    }
    for (const trip of nextTrips) await store.saveTrip(trip);
  }

  // ---------- 步驟 1：行程列表 ----------

  function renderList(): HTMLElement {
    const sections: Node[] = [];
    sections.push(
      el(
        'section',
        { class: 'hero' },
        el('p', { class: 'eyebrow' }, '旅遊行程規劃'),
        el('h1', {}, '我的行程'),
        el('p', { class: 'lede' }, '所有資料只存在這台裝置的瀏覽器；請定期匯出 JSON 備份。'),
      ),
    );

    if (state.sharedText) {
      const shared = state.sharedText;
      sections.push(
        el(
          'section',
          { class: 'card share-card' },
          el('h2', {}, '收到分享的內容'),
          el(
            'p',
            { class: 'meta' },
            '從其他 App 分享進來的文字或連結。選擇要匯入的行程，會進入該行程步驟 5 的「匯入景點」並自動解析（預設第一段，可在步驟 5 取消後改選其他段）。',
          ),
          el('pre', { class: 'share-text' }, shared),
          state.trips.length === 0
            ? el('p', { class: 'meta' }, '目前沒有行程，請先新增行程並建立段後再匯入。')
            : el(
                'div',
                { class: 'actions' },
                ...state.trips.map((trip) =>
                  el(
                    'button',
                    {
                      type: 'button',
                      class: 'btn btn-sm',
                      onclick: () => handleSharedImport(trip.id),
                    },
                    `匯入到「${trip.name}」`,
                  ),
                ),
              ),
          el(
            'div',
            { class: 'actions' },
            el(
              'button',
              {
                type: 'button',
                class: 'btn btn-ghost btn-sm',
                onclick: () => {
                  state.sharedText = null;
                  state.sharedTitle = null;
                  render();
                },
              },
              '忽略',
            ),
          ),
        ),
      );
    }

    sections.push(
      el(
        'div',
        { class: 'toolbar' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary',
            onclick: () => {
              state.creating = true;
              state.importPending = null;
              state.importErrors = [];
              clearMessages();
              render();
            },
          },
          '新增行程',
        ),
        el(
          'label',
          { class: 'btn file-btn' },
          '匯入 JSON',
          el('input', {
            type: 'file',
            accept: 'application/json,.json',
            class: 'sr-only',
            onchange: (ev) => void handleImportFile(ev),
          }),
        ),
      ),
    );

    if (state.creating) sections.push(renderCreateForm());

    if (state.importErrors.length > 0) {
      const box = el('div', { class: 'banner banner-error', role: 'alert' });
      showErrors(box, state.importErrors);
      sections.push(box);
    }
    if (state.importPending) sections.push(renderImportConflict());

    if (state.trips.length === 0) {
      sections.push(
        el('section', { class: 'card' }, el('p', {}, '還沒有行程，點「新增行程」開始規劃第一趟旅行。')),
      );
    } else {
      sections.push(
        el(
          'div',
          { class: 'trip-list' },
          ...state.trips.map((trip) => renderTripCard(trip)),
        ),
      );
    }

    return el('main', { class: 'shell' }, ...sections);
  }

  function renderTripCard(trip: Trip): HTMLElement {
    return el(
      'article',
      { class: 'card trip-card' },
      el(
        'div',
        { class: 'trip-card-head' },
        el('h2', {}, trip.name),
        el('span', { class: 'meta' }, `${trip.startDate} ～ ${trip.endDate}`),
      ),
      el(
        'p',
        { class: 'meta' },
        `${trip.origin.name} 出發・${trip.travelers} 人・${trip.segments.length} 段`,
      ),
      el(
        'div',
        { class: 'actions' },
        el('button', { type: 'button', class: 'btn btn-primary', onclick: () => openTrip(trip.id) }, '開啟'),
        el('button', { type: 'button', class: 'btn', onclick: () => void duplicateTrip(trip) }, '複製'),
        el('button', { type: 'button', class: 'btn btn-danger', onclick: () => void deleteTrip(trip) }, '刪除'),
      ),
    );
  }

  function renderImportConflict(): HTMLElement {
    const pending = state.importPending!;
    return el(
      'section',
      { class: 'card' },
      el('h2', {}, '匯入衝突'),
      el('p', {}, '以下匯入行程與現有行程 id 或名稱相同，請選擇處理方式：'),
      el(
        'ul',
        {},
        ...pending.conflicts.map((c) =>
          el(
            'li',
            {},
            `${c.trip.name}（${c.matchedId ? '相同 id' : '同名'}${c.matchedId && c.matchedName ? '、同名' : ''}）`,
          ),
        ),
      ),
      el(
        'div',
        { class: 'actions' },
        el(
          'button',
          { type: 'button', class: 'btn btn-primary', onclick: () => void finishImport(pending.incoming, 'overwrite') },
          '覆蓋現有行程',
        ),
        el(
          'button',
          { type: 'button', class: 'btn', onclick: () => void finishImport(pending.incoming, 'saveAsNew') },
          '另存為新行程',
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost',
            onclick: () => {
              state.importPending = null;
              render();
            },
          },
          '取消',
        ),
      ),
    );
  }

  function renderCreateForm(): HTMLElement {
    const errBox = el('div', { class: 'banner banner-error', hidden: true, role: 'alert' });
    const field = (label: string, control: HTMLElement): HTMLElement =>
      el('label', { class: 'field' }, el('span', { class: 'field-label' }, label), control);
    const input = (name: string, type: string, value: string, extra: ElProps = {}): HTMLElement =>
      el('input', { type, name, value, ...extra });

    const form = el(
      'form',
      {
        class: 'card form',
        onsubmit: (ev) => {
          ev.preventDefault();
          errBox.hidden = true;
          const value = (name: string): string =>
            form.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value.trim() ?? '';
          const candidate = createTrip({
            name: value('name'),
            originName: value('originName'),
            originTimezone: value('originTimezone'),
            startDate: value('startDate'),
            endDate: value('endDate'),
            travelers: Number(value('travelers')),
            primaryCurrency: value('primaryCurrency').toUpperCase(),
          });
          const result = validateExportFile(buildExportFile([candidate]));
          if (!result.ok) {
            showErrors(
              errBox,
              result.errors.map((e) => e.replace(/^trips\[\d+\]\.?/, '')),
            );
            return;
          }
          void (async () => {
            try {
              await store.saveTrip(candidate);
              state.trips = [...state.trips, candidate];
              state.creating = false;
              state.activeTripId = candidate.id;
              state.step = 2;
              state.error = null;
              state.notice = '已建立行程，接著設定骨架與預算';
              render();
            } catch (error) {
              showErrors(errBox, [errorMessage(error)]);
            }
          })();
        },
      },
      el('h2', {}, '新增行程'),
      el(
        'div',
        { class: 'grid-2' },
        field('行程名稱', input('name', 'text', '', { placeholder: '例如：東京京都五日', required: true })),
        field('出發地名稱', input('originName', 'text', '', { placeholder: '例如：台北', required: true })),
        field(
          '出發地時區',
          input('originTimezone', 'text', browserTimeZone(), { list: 'tz-list', required: true }),
        ),
        field('主要幣別', input('primaryCurrency', 'text', 'TWD', { maxlength: 3, required: true })),
        field('開始日期', input('startDate', 'date', '', { required: true })),
        field('結束日期', input('endDate', 'date', '', { required: true })),
        field('同行人數', input('travelers', 'number', '2', { min: 1, step: 1, required: true })),
      ),
      errBox,
      el(
        'div',
        { class: 'actions' },
        el('button', { type: 'submit', class: 'btn btn-primary' }, '建立並開啟'),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost',
            onclick: () => {
              state.creating = false;
              render();
            },
          },
          '取消',
        ),
      ),
    );
    return form;
  }

  function handleSharedImport(tripId: string): void {
    const trip = state.trips.find((t) => t.id === tripId);
    const shared = state.sharedText;
    if (!trip || !shared) return;
    const sharedTitle = state.sharedTitle;
    state.sharedText = null;
    state.sharedTitle = null;
    if (trip.segments.length === 0) {
      if (trip.startDate === trip.endDate) {
        state.activeTripId = trip.id;
        state.step = 3;
        state.error = null;
        state.notice = '此行程為單日行程，沒有段；分享的內容無法自動帶入匯入面板，請至步驟 5 所屬流程或改用多日行程。';
        render();
        return;
      }
      state.activeTripId = trip.id;
      state.step = 2;
      state.error = null;
      state.notice = '此行程尚無段，請先建立段；之後可到步驟 5 用「匯入景點」貼上分享內容。';
      render();
      return;
    }

    const segment = trip.segments[0]!;
    state.activeTripId = trip.id;
    state.step = 5;
    state.editingTransferId = null;
    state.editingLodgingSegmentId = null;
    resetPlaceUi();
    state.importSegmentId = segment.id;
    state.importDraftText = shared;
    clearMessages();
    render();

    const seq = ++importParseSeq;
    void (async () => {
      const parsed = await parsePastedTextResolvingShortLinks(shared, {
        resolveShortLink: (url) => resolveMapsShortLink(url),
        title: sharedTitle ?? undefined,
        nameResolver: sharedTitle ? resolvePlaceBySharedTitle : undefined,
      });
      if (seq !== importParseSeq || state.importSegmentId !== segment.id) return;
      setImportPreview(segment.id, parsed);
    })();
  }

  function openTrip(id: string): void {
    state.activeTripId = id;
    state.step = 2;
    state.creating = false;
    state.editingTransferId = null;
    state.editingLodgingSegmentId = null;
    resetPlaceUi();
    clearMessages();
    render();
  }

  async function duplicateTrip(trip: Trip): Promise<void> {
    try {
      const copy = cloneTripWithNewIds(trip);
      copy.name = uniqueCopyName(trip.name, state.trips);
      await store.saveTrip(copy);
      state.trips = [...state.trips, copy];
      state.error = null;
      state.notice = `已複製為「${copy.name}」`;
      render();
    } catch (error) {
      state.error = errorMessage(error);
      render();
    }
  }

  async function deleteTrip(trip: Trip): Promise<void> {
    if (!window.confirm(`確定刪除行程「${trip.name}」？此動作無法復原，建議先匯出 JSON 備份。`)) return;
    try {
      await store.deleteTrip(trip.id);
      state.trips = state.trips.filter((t) => t.id !== trip.id);
      if (state.activeTripId === trip.id) {
        state.activeTripId = null;
        state.step = 1;
      }
      getAiDraftStore()?.clear(trip.id);
      state.error = null;
      state.notice = `已刪除行程「${trip.name}」`;
      render();
    } catch (error) {
      state.error = errorMessage(error);
      render();
    }
  }

  async function handleImportFile(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    state.importErrors = [];
    state.importPending = null;
    clearMessages();
    if (!file) return;
    try {
      const text = await file.text();
      const result = parseExportJson(text);
      if (!result.ok) {
        state.importErrors = result.errors.slice(0, 20);
        render();
        return;
      }
      const conflicts = findImportConflicts(state.trips, result.file.trips);
      if (conflicts.length > 0) {
        state.importPending = { incoming: result.file.trips, conflicts };
        render();
        return;
      }
      await finishImport(result.file.trips, 'overwrite');
    } catch (error) {
      state.importErrors = [errorMessage(error)];
      render();
    }
  }

  async function finishImport(incoming: Trip[], resolution: ImportResolution): Promise<void> {
    try {
      const oldTrips = state.trips;
      const merged = applyImport(oldTrips, incoming, resolution);
      await syncStore(merged);
      state.trips = merged;
      if (resolution === 'overwrite') {
        // 覆蓋後清掉對應行程的 AI 匯入草稿，避免殘留：incoming 的 id + 被移除舊行程的 id
        const draftStore = getAiDraftStore();
        if (draftStore) {
          const mergedIds = new Set(merged.map((t) => t.id));
          for (const trip of incoming) draftStore.clear(trip.id);
          for (const old of oldTrips) {
            if (!mergedIds.has(old.id)) draftStore.clear(old.id);
          }
        }
      }
      state.importPending = null;
      state.importErrors = [];
      state.error = null;
      state.notice = `已匯入 ${incoming.length} 筆行程（${resolution === 'overwrite' ? '覆蓋同名／同 id 行程' : '另存為新行程'}）`;
      render();
    } catch (error) {
      state.importErrors = [errorMessage(error)];
      render();
    }
  }

  // ---------- 行程內檢視 ----------

  function renderTripView(trip: Trip): HTMLElement {
    const statuses = computeStepStatuses(trip, true);
    const nav = el(
      'nav',
      { class: 'step-nav no-print', 'aria-label': '步驟' },
      ...Array.from({ length: 8 }, (_, index) => {
        const step = index + 1;
        const status = statuses[step]!;
        return el(
          'button',
          {
            type: 'button',
            class: `step-btn${state.step === step ? ' is-current' : ''}`,
            onclick: () => {
              state.step = step;
              state.editingTransferId = null;
              state.editingLodgingSegmentId = null;
              resetPlaceUi();
              clearMessages();
              render();
            },
          },
          el('span', { class: 'step-num' }, String(step)),
          el('span', { class: 'step-name' }, STEP_TITLES[step]!),
          el('span', { class: `step-status status-${status}` }, STEP_STATUS_TEXT[status]),
        );
      }),
    );

    let content: HTMLElement;
    if (state.step === 2) content = renderStep2(trip);
    else if (state.step === 3) content = renderStep3(trip);
    else if (state.step === 4) content = renderStep4(trip);
    else if (state.step === 5) content = renderStep5(trip);
    else if (state.step === 6) content = renderStep6(trip);
    else if (state.step === 7) content = renderStep7(trip);
    else if (state.step === 8) content = renderStep8(trip);
    else content = renderPlaceholder(state.step);

    return el(
      'main',
      { class: 'shell' },
      el(
        'div',
        { class: 'trip-header no-print' },
        el(
          'div',
          {},
          el('p', { class: 'eyebrow' }, '目前行程'),
          el('h1', {}, trip.name),
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost',
            onclick: () => {
              state.activeTripId = null;
              state.step = 1;
              clearMessages();
              render();
            },
          },
          '‹ 行程列表',
        ),
      ),
      nav,
      content,
    );
  }

  // ---------- 步驟 3：城市間交通 ----------

  async function handleAddManualTransfer(): Promise<void> {
    const trip = currentTrip();
    if (!trip) return;
    const { trip: updated, transfer } = addManualTransfer(trip);
    state.editingTransferId = transfer.id;
    state.error = null;
    await saveTripUpdate(updated, '已新增手動交通（請填寫交通方式與時間）');
  }

  async function handleRemoveManualTransfer(transfer: Transfer): Promise<void> {
    if (transfer.nodeType !== 'manual') return;
    if (!window.confirm('確定刪除這筆手動交通記錄？')) return;
    const trip = currentTrip();
    if (!trip) return;
    const updated: Trip = {
      ...trip,
      transfers: trip.transfers.filter((t) => t.id !== transfer.id),
      updatedAt: new Date().toISOString(),
    };
    await saveTripUpdate(updated, '已刪除手動交通記錄');
  }

  function renderStep3(trip: Trip): HTMLElement {
    const singleDay = trip.startDate === trip.endDate;
    const intro = el(
      'div',
      { class: 'card' },
      el('h2', {}, '步驟 3：城市間交通'),
      el(
        'p',
        { class: 'meta' },
        '不串接任何票價 API：先用搜尋／訂票連結查詢，選定後手動填回。未填齊交通方式與時間的節點標示為「草稿」，檢查引擎只提示警告。',
      ),
      singleDay
        ? el(
            'div',
            { class: 'actions' },
            el(
              'button',
              {
                type: 'button',
                class: 'btn btn-sm',
                onclick: () => void handleAddManualTransfer(),
              },
              '新增手動交通',
            ),
          )
        : null,
    );
    if (trip.transfers.length === 0) {
      return el(
        'section',
        { class: 'step-section' },
        intro,
        el(
          'div',
          { class: 'card' },
          el(
            'p',
            {},
            singleDay
              ? '單日行程不會自動產生城市間交通節點；可用上方「新增手動交通」手動記錄班次或車程。'
              : '此行程目前沒有城市間交通節點。非單日行程請先到步驟 2 建立段，系統會自動產生去程、段間與回程節點。',
          ),
        ),
      );
    }
    return el(
      'section',
      { class: 'step-section' },
      intro,
      ...trip.transfers.map((transfer) => renderTransferCard(trip, transfer)),
    );
  }

  function renderTransferCard(trip: Trip, transfer: Transfer): HTMLElement {
    if (state.editingTransferId === transfer.id) return renderTransferForm(trip, transfer);
    const complete = isCompleteTransfer(transfer);
    const links = buildSearchLinks(transfer);
    const details: string[] = [
      `出發：${transfer.departure ? transfer.departure.replace('T', ' ') : '未填'}（${transfer.originTimezone}）`,
      `抵達：${transfer.arrival ? transfer.arrival.replace('T', ' ') : '未填'}（${transfer.destinationTimezone}）`,
    ];
    if (transfer.serviceNumber) details.push(`班次／航班：${transfer.serviceNumber}`);
    if (transfer.price) details.push(`價格：${transfer.price.amount} ${transfer.price.currency}`);
    if (transfer.originStation || transfer.destinationStation) {
      details.push(`車站／機場：${transfer.originStation || '未填'} → ${transfer.destinationStation || '未填'}`);
    }
    if (transfer.bookingRef) details.push(`訂位代號：${transfer.bookingRef}`);
    if (transfer.notes) details.push(`備註：${transfer.notes}`);

    const linkButton = (link: SearchLink): HTMLElement =>
      el(
        'a',
        { class: 'btn btn-sm', href: link.url, target: '_blank', rel: 'noopener noreferrer' },
        link.label,
      );

    return el(
      'article',
      { class: 'card transfer-card' },
      el(
        'div',
        { class: 'transfer-head' },
        el(
          'div',
          {},
          el('span', { class: 'tag' }, TRANSFER_NODE_LABELS[transfer.nodeType]),
          el('h3', {}, `${transfer.originName} → ${transfer.destinationName}`),
        ),
        el('span', { class: `badge ${complete ? 'badge-done' : 'badge-draft'}` }, complete ? '已完成' : '草稿'),
      ),
      el('p', { class: 'meta' }, transfer.mode ? TRANSFER_MODE_LABELS[transfer.mode] : '交通方式未選'),
      el('ul', { class: 'detail-list' }, ...details.map((line) => el('li', {}, line))),
      links.flight.length > 0
        ? el(
            'div',
            { class: 'link-group' },
            el('span', { class: 'link-label' }, '航班搜尋'),
            ...links.flight.map(linkButton),
          )
        : el(
            'p',
            { class: 'field-hint' },
            '填入有效的出發日期時間後，會產生 Google Flights／Skyscanner 搜尋連結。',
          ),
      el(
        'div',
        { class: 'link-group' },
        el('span', { class: 'link-label' }, '鐵路／巴士訂票'),
        ...links.booking.map(linkButton),
      ),
      el(
        'div',
        { class: 'actions' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary',
            onclick: () => {
              state.editingTransferId = transfer.id;
              clearMessages();
              render();
            },
          },
          '編輯／填寫',
        ),
        transfer.nodeType === 'manual'
          ? el(
              'button',
              {
                type: 'button',
                class: 'btn btn-danger btn-sm',
                onclick: () => void handleRemoveManualTransfer(transfer),
              },
              '刪除',
            )
          : null,
      ),
    );
  }

  function renderTransferForm(trip: Trip, transfer: Transfer): HTMLElement {
    const errBox = el('div', { class: 'banner banner-error', hidden: true, role: 'alert' });
    const field = (label: string, control: HTMLElement, hint?: string): HTMLElement =>
      el(
        'label',
        { class: 'field' },
        el('span', { class: 'field-label' }, label),
        control,
        hint ? el('span', { class: 'field-hint' }, hint) : null,
      );
    const textInput = (name: string, value: string, extra: ElProps = {}): HTMLElement =>
      el('input', { type: 'text', name, value, ...extra });
    const numberInput = (name: string, value: string, extra: ElProps = {}): HTMLElement =>
      el('input', { type: 'number', name, value, ...extra });
    const modeOptions: Array<[string, string]> = [
      ['', '未選（草稿）'],
      ['plane', '飛機'],
      ['hsr', '高鐵'],
      ['train', '火車'],
      ['bus', '巴士'],
      ['metro', '地鐵（捷運）'],
      ['other', '其他'],
    ];

    const form = el(
      'form',
      {
        class: 'card form',
        dataset: { transferForm: transfer.id },
        onsubmit: (ev) => {
          ev.preventDefault();
          errBox.hidden = true;
          const valueOf = (name: string): string =>
            form.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
              `[name="${name}"]`,
            )?.value.trim() ?? '';
          const modeRaw = valueOf('mode');
          const input: TransferFormInput = {
            mode: modeRaw === '' ? null : (modeRaw as TransferMode),
            originName: valueOf('originName'),
            originTimezone: valueOf('originTimezone'),
            destinationName: valueOf('destinationName'),
            destinationTimezone: valueOf('destinationTimezone'),
            departure: valueOf('departure'),
            arrival: valueOf('arrival'),
            serviceNumber: valueOf('serviceNumber'),
            priceAmount: valueOf('priceAmount'),
            priceCurrency: valueOf('priceCurrency'),
            bookingRef: valueOf('bookingRef'),
            originStation: valueOf('originStation'),
            destinationStation: valueOf('destinationStation'),
            notes: valueOf('notes'),
          };
          let updated: Trip;
          try {
            updated = buildTransferUpdate(trip, transfer.id, input);
          } catch (error) {
            showErrors(errBox, [errorMessage(error)]);
            return;
          }
          const validation = validateExportFile(buildExportFile([updated]));
          if (!validation.ok) {
            showErrors(
              errBox,
              validation.errors.map((e) => e.replace(/^trips\[\d+\]\.?/, '')),
            );
            return;
          }
          void (async () => {
            try {
              await store.saveTrip(updated);
              state.trips = state.trips.map((t) => (t.id === updated.id ? updated : t));
              state.editingTransferId = null;
              state.error = null;
              state.notice = `已儲存${TRANSFER_NODE_LABELS[transfer.nodeType]}城市間交通`;
              render();
            } catch (error) {
              showErrors(errBox, [errorMessage(error)]);
            }
          })();
        },
      },
      el('h2', {}, `編輯${TRANSFER_NODE_LABELS[transfer.nodeType]}：${transfer.originName} → ${transfer.destinationName}`),
      el(
        'div',
        { class: 'grid-2' },
        field(
          '交通方式',
          el(
            'select',
            { name: 'mode' },
            ...modeOptions.map(([value, label]) =>
              el('option', { value, selected: (transfer.mode ?? '') === value }, label),
            ),
          ),
        ),
        field('班次／航班編號', textInput('serviceNumber', transfer.serviceNumber ?? '')),
        field('出發地名稱', textInput('originName', transfer.originName, { required: true })),
        field('出發地時區', textInput('originTimezone', transfer.originTimezone, { list: 'tz-list', required: true })),
        field('目的地名稱', textInput('destinationName', transfer.destinationName, { required: true })),
        field('目的地時區', textInput('destinationTimezone', transfer.destinationTimezone, { list: 'tz-list', required: true })),
        field(
          '出發日期時間（出發地當地）',
          el('input', { type: 'datetime-local', name: 'departure', value: transfer.departure ?? '' }),
        ),
        field(
          '抵達日期時間（抵達地當地）',
          el('input', { type: 'datetime-local', name: 'arrival', value: transfer.arrival ?? '' }),
        ),
        field('出發車站／機場', textInput('originStation', transfer.originStation ?? '')),
        field('抵達車站／機場', textInput('destinationStation', transfer.destinationStation ?? '')),
        field(
          '價格（選填）',
          numberInput('priceAmount', transfer.price ? String(transfer.price.amount) : '', {
            min: '0',
            step: '0.01',
            placeholder: '0',
          }),
        ),
        field('價格幣別', textInput('priceCurrency', transfer.price?.currency ?? trip.primaryCurrency, { maxlength: 3 })),
        field('訂位代號', textInput('bookingRef', transfer.bookingRef ?? '')),
      ),
      field('備註', el('textarea', { name: 'notes', rows: 2, value: transfer.notes ?? '' })),
      el('p', { class: 'field-hint' }, '日期時間依各端當地時間填寫，跨時區由系統換算；可先只填一部分存成草稿。'),
      errBox,
      el(
        'div',
        { class: 'actions' },
        el('button', { type: 'submit', class: 'btn btn-primary' }, '儲存'),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost',
            onclick: () => {
              state.editingTransferId = null;
              render();
            },
          },
          '取消',
        ),
      ),
    );
    return form;
  }

  // ---------- 步驟 4：住宿 ----------

  function renderStep4(trip: Trip): HTMLElement {
    if (trip.segments.length === 0) {
      return el(
        'section',
        { class: 'card' },
        el('h2', {}, '步驟 4：住宿'),
        el('p', {}, '此行程沒有段；單日行程不需住宿。請先到步驟 2 建立段。'),
      );
    }
    return el(
      'section',
      { class: 'step-section' },
      el(
        'div',
        { class: 'card' },
        el('h2', {}, '步驟 4：住宿'),
        el(
          'p',
          { class: 'meta' },
          '每段一筆住宿（一地一宿）。先用訂房連結查詢（Trip.com、Booking.com、Agoda、Google 住宿），選定後手動填回；「查詢最近車站」會以 Overpass 查詢並把結果儲存到住宿資料（之後在步驟 5 規劃景點時可參考）；查無資料或伺服器異常時可在「編輯住宿」按「自動查詢帶入」或直接輸入車站名稱與距離。',
        ),
      ),
      ...trip.segments.map((segment) => renderLodgingCard(trip, segment)),
    );
  }

  async function handleAutoQueryStation(segmentId: string): Promise<void> {
    if (state.stationQueryingSegmentId !== null) return;
    const trip = currentTrip();
    const segment = trip?.segments.find((s) => s.id === segmentId);
    const lodging = segment?.lodging;
    if (!trip || !segment || !lodging) return;
    state.stationQueryingSegmentId = segmentId;
    state.error = null;
    state.notice = `正在查詢「${segment.destinationName}」最近車站…`;
    render();
    let result: StationLookupResult;
    try {
      result = await lookupNearestStation(lodging.coord, { cache: getStationCache() });
    } catch {
      result = { status: 'unavailable', reason: 'network' };
    }
    state.stationQueryingSegmentId = null;
    if (result.status === 'found') {
      const updated = setLodgingStation(trip, segmentId, result.station);
      await saveTripUpdate(updated, `已查到並儲存最近車站：${result.station.name}`);
      return;
    }
    if (result.status === 'none') {
      state.error = null;
      state.notice = '查無最近車站資料；可在「編輯住宿」按「自動查詢帶入」或直接輸入車站名稱與距離';
      render();
      return;
    }
    state.error = `無法取得車站資料（${stationUnavailableText(result.reason)}）；請稍後再試，或在「編輯住宿」直接輸入車站名稱與距離`;
    state.notice = null;
    render();
  }

  function renderLodgingCard(trip: Trip, segment: Segment): HTMLElement {
    if (state.editingLodgingSegmentId === segment.id) return renderLodgingForm(trip, segment);
    const lodging = segment.lodging;
    const links = buildLodgingSearchLinks({
      destinationName: segment.destinationName,
      checkIn: lodging?.checkIn ?? segment.startDate,
      checkOut: lodging?.checkOut ?? segment.endDate,
      travelers: trip.travelers,
      budgetPerNight: segment.lodgingBudgetPerNight ?? null,
    });
    const budget = segment.lodgingBudgetPerNight;

    const details: string[] = [];
    if (lodging) {
      details.push(`入住 ${lodging.checkIn} → 退房 ${lodging.checkOut}`);
      details.push(`座標 ${lodging.coord.lat}, ${lodging.coord.lng}`);
      if (lodging.address) details.push(`地址：${lodging.address}`);
      if (lodging.phone) details.push(`電話：${lodging.phone}`);
      if (lodging.pricing) {
        details.push(
          `價格：${lodging.pricing.amount} ${lodging.pricing.currency}（${lodging.pricing.mode === 'perNight' ? '每晚單價' : '整段總價'}）`,
        );
      }
      if (lodging.confirmationCode) details.push(`訂位代號：${lodging.confirmationCode}`);
      if (lodging.notes) details.push(`備註：${lodging.notes}`);
    }

    const stationBox = el('div', { class: 'station-box' });
    if (lodging) {
      const station = lodging.nearestStation;
      if (station) {
        stationBox.append(
          el(
            'p',
            {},
            `最近車站：${station.name}（${stationKindLabel(station.kind)}，直線距離 ${station.distanceKm.toFixed(2)} km）`,
          ),
        );
      } else {
        stationBox.append(el('p', { class: 'meta' }, '尚未查詢最近車站'));
      }
      const querying = state.stationQueryingSegmentId === segment.id;
      stationBox.append(
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-sm',
            disabled: state.stationQueryingSegmentId !== null,
            onclick: () => void handleAutoQueryStation(segment.id),
          },
          querying ? '查詢中…' : station ? '重新查詢最近車站' : '查詢最近車站',
        ),
      );
    }

    const linkNodes =
      links.length > 0
        ? el(
            'div',
            { class: 'link-group' },
            el('span', { class: 'link-label' }, '訂房搜尋'),
            ...links.map((link) =>
              el(
                'a',
                { class: 'btn btn-sm', href: link.url, target: '_blank', rel: 'noopener noreferrer' },
                link.label,
              ),
            ),
          )
        : el('p', { class: 'field-hint' }, '填入目的地與有效日期後會產生訂房搜尋連結。');

    return el(
      'article',
      { class: 'card lodging-card' },
      el(
        'div',
        { class: 'transfer-head' },
        el(
          'div',
          {},
          el('span', { class: 'tag' }, '住宿'),
          el('h3', {}, segment.destinationName),
        ),
        el('span', { class: `badge ${lodging ? 'badge-done' : 'badge-draft'}` }, lodging ? '已填' : '未填'),
      ),
      el('p', { class: 'meta' }, `排程日 ${segment.startDate} ～ ${segment.endDate}（退房日）・時區 ${segment.timezone}`),
      lodging
        ? el('ul', { class: 'detail-list' }, ...details.map((line) => el('li', {}, line)))
        : el(
            'p',
            { class: 'meta' },
            `尚未填寫住宿；入住日預設 ${segment.startDate}、退房日預設 ${segment.endDate}。`,
          ),
      linkNodes,
      budget
        ? el(
            'p',
            { class: 'field-hint' },
            `每晚住宿預算上限：${budget.amount} ${budget.currency}（各訂房網站查詢參數不一，預算請於網站上手動篩選）。`,
          )
        : null,
      lodging ? stationBox : null,
      el(
        'div',
        { class: 'actions' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary',
            onclick: () => {
              state.editingLodgingSegmentId = segment.id;
              clearMessages();
              render();
            },
          },
          lodging ? '編輯住宿' : '新增住宿',
        ),
      ),
    );
  }

  function renderLodgingForm(trip: Trip, segment: Segment): HTMLElement {
    const lodging = segment.lodging;
    const errBox = el('div', { class: 'banner banner-error', hidden: true, role: 'alert' });
    const field = (label: string, control: HTMLElement, hint?: string): HTMLElement =>
      el(
        'label',
        { class: 'field' },
        el('span', { class: 'field-label' }, label),
        control,
        hint ? el('span', { class: 'field-hint' }, hint) : null,
      );
    const textInput = (name: string, value: string, extra: ElProps = {}): HTMLElement =>
      el('input', { type: 'text', name, value, ...extra });
    const numberInput = (name: string, value: string, extra: ElProps = {}): HTMLElement =>
      el('input', { type: 'number', name, value, ...extra });

    const pricingMode = pricingModeOf(lodging);
    const modeOptions: Array<[LodgingFormInput['pricingMode'], string]> = [
      ['none', '不填價格'],
      ['perNight', '每晚單價'],
      ['total', '整段住宿總價'],
    ];

    const coordSearchBox = createCoordinateSearchBox({
      placeholder: '搜尋住宿地點（例如：東京站前飯店）',
      search: (query) =>
        getNominatimClient().search(query, {
          region: segment.destinationName,
          near: segment.lodging?.coord,
        }),
      onPick: (result) => {
        const nameInput = form.querySelector<HTMLInputElement>('[name="name"]');
        const addressInput = form.querySelector<HTMLInputElement>('[name="address"]');
        const latInput = form.querySelector<HTMLInputElement>('[name="lat"]');
        const lngInput = form.querySelector<HTMLInputElement>('[name="lng"]');
        if (!nameInput || !addressInput || !latInput || !lngInput) return;
        const picked = applyLodgingSearchPick(
          { name: nameInput.value, address: addressInput.value, lat: latInput.value, lng: lngInput.value },
          result,
        );
        nameInput.value = picked.name;
        addressInput.value = picked.address;
        latInput.value = picked.lat;
        lngInput.value = picked.lng;
      },
    });

    const existingStation = lodging?.nearestStation ?? null;
    let autoStationKind: StationKind | null =
      existingStation && existingStation.kind !== 'manual' ? existingStation.kind : null;
    let autoStationCoord: Coord | null = existingStation?.coord ?? null;
    let autoStationName: string | null = existingStation?.name ?? null;
    let autoStationDistance: number | null = existingStation?.distanceKm ?? null;
    let stationQuerying = false;
    const stationStatus = el(
      'p',
      { class: 'field-hint', role: 'status' },
      existingStation
        ? `目前儲存：${existingStation.name}（${stationKindLabel(existingStation.kind)}，${existingStation.distanceKm.toFixed(2)} km）`
        : '可按「自動查詢帶入」用 Overpass 查詢並填入欄位，或自行輸入車站名稱與距離。',
    );
    const stationQueryBtn = el(
      'button',
      { type: 'button', class: 'btn btn-sm', onclick: () => void runAutoStationQuery() },
      '自動查詢帶入',
    );

    async function runAutoStationQuery(): Promise<void> {
      if (stationQuerying) return;
      const latText = form.querySelector<HTMLInputElement>('[name="lat"]')?.value.trim() ?? '';
      const lngText = form.querySelector<HTMLInputElement>('[name="lng"]')?.value.trim() ?? '';
      const lat = Number(latText);
      const lng = Number(lngText);
      if (
        latText === '' ||
        lngText === '' ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        stationStatus.textContent = '請先填寫有效的緯度與經度，再按自動查詢。';
        return;
      }
      stationQuerying = true;
      stationQueryBtn.disabled = true;
      stationStatus.textContent = '查詢最近車站中…';
      let result: StationLookupResult;
      try {
        result = await lookupNearestStation({ lat, lng }, { cache: getStationCache() });
      } catch {
        result = { status: 'unavailable', reason: 'network' };
      }
      stationQuerying = false;
      stationQueryBtn.disabled = false;
      const nameInput = form.querySelector<HTMLInputElement>('[name="stationName"]');
      const distInput = form.querySelector<HTMLInputElement>('[name="stationDistanceKm"]');
      if (!nameInput || !distInput) return;
      if (result.status === 'found') {
        const station = result.station;
        nameInput.value = station.name;
        distInput.value = station.distanceKm.toFixed(2);
        autoStationKind = station.kind;
        autoStationCoord = station.coord;
        autoStationName = station.name;
        autoStationDistance = station.distanceKm;
        stationStatus.textContent = `已帶入：${station.name}（${stationKindLabel(station.kind)}，${station.distanceKm.toFixed(2)} km）；按「儲存」後寫入住宿資料。`;
      } else if (result.status === 'none') {
        stationStatus.textContent = '查無車站資料；請自行輸入最近車站名稱與直線距離。';
      } else {
        stationStatus.textContent = `無法取得車站資料（${stationUnavailableText(result.reason)}）；請稍後再試或自行輸入車站名稱與距離。`;
      }
    }

    const form = el(
      'form',
      {
        class: 'card form',
        dataset: { lodgingForm: segment.id },
        onsubmit: (ev) => {
          ev.preventDefault();
          errBox.hidden = true;
          const valueOf = (name: string): string =>
            form.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
              `[name="${name}"]`,
            )?.value.trim() ?? '';
          const stationNameValue = valueOf('stationName');
          const stationDistanceValue = valueOf('stationDistanceKm');
          const stationDistanceNumber = Number(stationDistanceValue);
          let stationKind: StationKind | undefined;
          let stationCoord: Coord | null | undefined;
          if (
            stationNameValue !== '' &&
            stationDistanceValue !== '' &&
            Number.isFinite(stationDistanceNumber) &&
            autoStationKind !== null &&
            stationNameValue === autoStationName &&
            stationDistanceNumber === autoStationDistance
          ) {
            stationKind = autoStationKind;
            stationCoord = autoStationCoord;
          }
          const input: LodgingFormInput = {
            name: valueOf('name'),
            lat: valueOf('lat'),
            lng: valueOf('lng'),
            checkIn: valueOf('checkIn'),
            checkOut: valueOf('checkOut'),
            address: valueOf('address'),
            phone: valueOf('phone'),
            pricingMode: (valueOf('pricingMode') || 'none') as LodgingFormInput['pricingMode'],
            pricingAmount: valueOf('pricingAmount'),
            pricingCurrency: valueOf('pricingCurrency'),
            confirmationCode: valueOf('confirmationCode'),
            notes: valueOf('notes'),
            stationName: stationNameValue,
            stationDistanceKm: stationDistanceValue,
            stationKind,
            stationCoord,
          };
          let updated: Trip;
          try {
            updated = buildLodgingUpdate(trip, segment.id, input);
          } catch (error) {
            showErrors(errBox, [errorMessage(error)]);
            return;
          }
          const validation = validateExportFile(buildExportFile([updated]));
          if (!validation.ok) {
            showErrors(
              errBox,
              validation.errors.map((e) => e.replace(/^trips\[\d+\]\.?/, '')),
            );
            return;
          }
          void (async () => {
            try {
              await store.saveTrip(updated);
              state.trips = state.trips.map((t) => (t.id === updated.id ? updated : t));
              state.editingLodgingSegmentId = null;
              state.error = null;
              state.notice = `已儲存「${segment.destinationName}」住宿`;
              render();
            } catch (error) {
              showErrors(errBox, [errorMessage(error)]);
            }
          })();
        },
      },
      el('h2', {}, `住宿：${segment.destinationName}`),
      el(
        'div',
        { class: 'coord-search-field' },
        el('span', { class: 'field-label' }, '用 OSM 搜尋住宿地點帶入座標與地址'),
        coordSearchBox,
      ),
      el(
        'div',
        { class: 'grid-2' },
        field('住宿名稱', textInput('name', lodging?.name ?? '', { required: true })),
        field('地址（選填）', textInput('address', lodging?.address ?? '')),
      ),
      el(
        'div',
        { class: 'grid-2' },
        field(
          '緯度（十進位度數）',
          numberInput('lat', lodging ? String(lodging.coord.lat) : '', {
            step: 'any',
            placeholder: '35.6812',
            required: true,
          }),
        ),
        field(
          '經度（十進位度數）',
          numberInput('lng', lodging ? String(lodging.coord.lng) : '', {
            step: 'any',
            placeholder: '139.7671',
            required: true,
          }),
        ),
      ),
      el(
        'div',
        { class: 'grid-2' },
        field(
          '入住日期',
          el('input', { type: 'date', name: 'checkIn', value: lodging?.checkIn ?? segment.startDate, required: true }),
        ),
        field(
          '退房日期',
          el('input', { type: 'date', name: 'checkOut', value: lodging?.checkOut ?? segment.endDate, required: true }),
        ),
      ),
      el(
        'div',
        { class: 'grid-2' },
        field('電話（選填）', textInput('phone', lodging?.phone ?? '')),
        field('訂位代號（選填）', textInput('confirmationCode', lodging?.confirmationCode ?? '')),
      ),
      el(
        'div',
        { class: 'grid-3' },
        field(
          '計價方式',
          el(
            'select',
            { name: 'pricingMode' },
            ...modeOptions.map(([value, label]) =>
              el('option', { value, selected: pricingMode === value }, label),
            ),
          ),
        ),
        field(
          '金額（選填）',
          numberInput('pricingAmount', lodging?.pricing ? String(lodging.pricing.amount) : '', {
            min: '0',
            step: '0.01',
            placeholder: '0',
          }),
        ),
        field('幣別', textInput('pricingCurrency', lodging?.pricing?.currency ?? trip.primaryCurrency, { maxlength: 3 })),
      ),
      el(
        'div',
        { class: 'grid-2' },
        field(
          '最近車站名稱',
          textInput('stationName', existingStation?.name ?? '', {
            placeholder: '按下方自動查詢帶入，或手動輸入',
          }),
        ),
        field(
          '最近車站直線距離（km）',
          numberInput(
            'stationDistanceKm',
            existingStation ? String(existingStation.distanceKm) : '',
            { min: '0', step: '0.01', placeholder: '0.35' },
          ),
        ),
      ),
      el('div', { class: 'actions' }, stationQueryBtn),
      stationStatus,
      field('備註', el('textarea', { name: 'notes', rows: 2, value: lodging?.notes ?? '' })),
      el(
        'p',
        { class: 'field-hint' },
        '「自動查詢帶入」會用目前表單的緯經度查 Overpass 並填入名稱與距離；查無資料或伺服器異常時，直接自行輸入車站名稱與距離即可。儲存後車站資訊會保存，並在步驟 5 地圖與行程中顯示。',
      ),
      errBox,
      el(
        'div',
        { class: 'actions' },
        el('button', { type: 'submit', class: 'btn btn-primary' }, '儲存'),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost',
            onclick: () => {
              state.editingLodgingSegmentId = null;
              render();
            },
          },
          '取消',
        ),
      ),
    );
    return form;
  }

  // ---------- 步驟 5：景點 ----------

  async function saveTripUpdate(updated: Trip, notice: string, onSuccess?: () => void): Promise<void> {
    try {
      await store.saveTrip(updated);
      onSuccess?.();
      state.trips = state.trips.map((t) => (t.id === updated.id ? updated : t));
      state.error = null;
      state.notice = notice;
      render();
    } catch (error) {
      state.error = errorMessage(error);
      render();
    }
  }

  function currentTrip(): Trip | null {
    return state.trips.find((t) => t.id === state.activeTripId) ?? null;
  }

  function initStep5Maps(trip: Trip): void {
    for (const segment of trip.segments) {
      const container = root.querySelector<HTMLElement>(`[data-map-segment="${segment.id}"]`);
      if (!container) continue;
      try {
        const map = L.map(container, { scrollWheelZoom: false });
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        }).addTo(map);
        const bounds = L.latLngBounds([]);
        const addMarker = (coord: Coord, label: string, color: string, radius = 8): void => {
          if (!isValidCoord(coord)) return;
          const point = L.latLng(coord.lat, coord.lng);
          const content = document.createElement('span');
          content.textContent = label;
          L.circleMarker(point, { radius, color, fillColor: color, fillOpacity: 0.85, weight: 2 })
            .addTo(map)
            .bindPopup(content);
          bounds.extend(point);
        };
        if (segment.lodging) {
          addMarker(segment.lodging.coord, `住宿：${segment.lodging.name}`, '#2563eb', 10);
          const station = segment.lodging.nearestStation;
          if (station?.coord && isValidCoord(station.coord)) {
            addMarker(station.coord, `最近車站：${station.name}`, '#7c3aed', 9);
          }
        }
        for (const dayTrip of segment.dayTrips) {
          addMarker(dayTrip.centerCoord, `當日往返中心：${dayTrip.centerName}`, '#d97706', 10);
        }
        for (const place of segment.places) {
          addMarker(
            place.coord,
            `${place.assignedDate ? `${place.assignedDate} ` : '候選 '}${place.name}`,
            place.assignedDate ? '#16a34a' : '#64748b',
          );
        }
        if (bounds.isValid()) map.fitBounds(bounds.pad(0.25), { maxZoom: 14 });
        else map.setView([20, 0], 2);
        activeMaps.push(map);
      } catch {
        container.textContent = '地圖載入失敗';
      }
    }
  }

  async function handleSuggestion(segmentId: string): Promise<void> {
    const trip = currentTrip();
    if (!trip) return;
    try {
      const { trip: updated, assigned } = applyAssignmentSuggestion(trip, segmentId);
      if (assigned === 0) {
        state.error = null;
        state.notice = '沒有可分配的景點（需要未分配景點、有效座標與中心點）';
        render();
        return;
      }
      await saveTripUpdate(updated, `已依分群建議分配 ${assigned} 個景點`);
    } catch (error) {
      state.error = errorMessage(error);
      render();
    }
  }

  async function handleAssign(placeId: string, date: string | null): Promise<void> {
    const trip = currentTrip();
    if (!trip) return;
    try {
      const updated = movePlaceToDay(trip, placeId, date);
      await saveTripUpdate(updated, date === null ? '已移回候選池' : `已分配到 ${date}`);
    } catch (error) {
      state.error = errorMessage(error);
      render();
    }
  }

  async function handleReorder(placeId: string, direction: -1 | 1): Promise<void> {
    const trip = currentTrip();
    if (!trip) return;
    try {
      await saveTripUpdate(reorderPlace(trip, placeId, direction), '已調整景點順序');
    } catch (error) {
      state.error = errorMessage(error);
      render();
    }
  }

  // ---------- 景點拖曳排序（Pointer Events，同時支援滑鼠與觸控） ----------

  const DRAG_ACTIVATE_PX = 6;
  const AUTO_SCROLL_EDGE_PX = 56;

  function startDrag(ev: PointerEvent, place: Place, segmentId: string): void {
    if (drag || !ev.isPrimary) return; // 拖曳中或多指的第二指不覆蓋現有狀態
    if (ev.pointerType === 'mouse' && ev.button !== 0) return; // 僅滑鼠左鍵
    ev.preventDefault();
    const handle = ev.currentTarget as HTMLElement;
    const sourceEl = handle.closest<HTMLElement>('[data-drag-item]');
    if (!sourceEl) return;
    try {
      // 滑鼠拖出視窗外放開時仍能收到 pointerup，避免拖曳卡死
      handle.setPointerCapture(ev.pointerId);
    } catch {
      // 不支援 pointer capture 的環境仍靠 document 監聽
    }
    drag = {
      placeId: place.id,
      segmentId,
      sourceDate: place.assignedDate,
      placeName: place.name,
      sourceEl,
      startX: ev.clientX,
      startY: ev.clientY,
      pointerX: ev.clientX,
      pointerY: ev.clientY,
      active: false,
      ghost: null,
      indicator: null,
      targetZone: null,
      targetIndex: 0,
      scrollDir: 0,
      raf: null,
      pointerId: ev.pointerId,
      handle,
    };
    document.addEventListener('pointermove', onDragMove, { passive: false });
    document.addEventListener('pointerup', onDragEnd, true);
    document.addEventListener('pointercancel', onDragCancel, true);
    document.addEventListener('keydown', onDragKey, true);
  }

  function activateDrag(): void {
    if (!drag) return;
    drag.active = true;
    const ghost = el('div', { class: 'drag-ghost' }, drag.placeName);
    ghost.style.left = `${drag.pointerX}px`;
    ghost.style.top = `${drag.pointerY}px`;
    document.body.append(ghost);
    drag.ghost = ghost;
    drag.indicator = el('div', { class: 'drop-indicator' });
    document.body.append(drag.indicator);
    drag.sourceEl.classList.add('dragging');
    drag.raf = requestAnimationFrame(dragLoop);
  }

  function dragLoop(): void {
    if (!drag || !drag.active) return;
    if (drag.scrollDir !== 0) window.scrollBy(0, drag.scrollDir * 16);
    updateDropTarget();
    drag.raf = requestAnimationFrame(dragLoop);
  }

  function onDragMove(ev: PointerEvent): void {
    if (!drag || ev.pointerId !== drag.pointerId) return;
    ev.preventDefault();
    if (!drag.active) {
      if (Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY) < DRAG_ACTIVATE_PX) return;
      activateDrag();
    }
    drag.pointerX = ev.clientX;
    drag.pointerY = ev.clientY;
    if (drag.ghost) {
      drag.ghost.style.left = `${ev.clientX}px`;
      drag.ghost.style.top = `${ev.clientY}px`;
    }
    if (ev.clientY < AUTO_SCROLL_EDGE_PX) drag.scrollDir = -1;
    else if (ev.clientY > window.innerHeight - AUTO_SCROLL_EDGE_PX) drag.scrollDir = 1;
    else drag.scrollDir = 0;
  }

  interface DropTarget {
    zone: HTMLElement;
    date: string | null;
    index: number;
  }

  function resolveDropTarget(x: number, y: number): DropTarget | null {
    if (!drag) return null;
    const elUnder = document.elementFromPoint(x, y);
    const zone = (elUnder?.closest?.('[data-drop-zone]') ?? null) as HTMLElement | null;
    if (!zone || zone.dataset.segmentId !== drag.segmentId) return null;
    const isPool = zone.dataset.dropZone === 'pool';
    const date = isPool ? null : (zone.dataset.date ?? null);
    if (!isPool && date === null) return null; // 日期區缺 data-date 不誤當候選池
    const items = Array.from(zone.querySelectorAll<HTMLElement>('[data-drag-item]')).filter(
      (item) => item.dataset.dragId !== drag!.placeId,
    );
    let index = items.length;
    for (let i = 0; i < items.length; i++) {
      const rect = items[i]!.getBoundingClientRect();
      if (y < rect.top + rect.height / 2) {
        index = i;
        break;
      }
    }
    return { zone, date, index };
  }

  function updateDropTarget(): void {
    if (!drag) return;
    const target = resolveDropTarget(drag.pointerX, drag.pointerY);
    if (drag.targetZone && drag.targetZone !== target?.zone) {
      drag.targetZone.classList.remove('drop-active');
    }
    drag.targetZone = target?.zone ?? null;
    drag.targetIndex = target?.index ?? 0;
    if (target) target.zone.classList.add('drop-active');
    positionIndicator(target);
  }

  function positionIndicator(target: DropTarget | null): void {
    if (!drag?.indicator) return;
    if (!target || target.date === null) {
      drag.indicator.style.display = 'none';
      return;
    }
    const zoneRect = target.zone.getBoundingClientRect();
    const items = Array.from(target.zone.querySelectorAll<HTMLElement>('[data-drag-item]')).filter(
      (item) => item.dataset.dragId !== drag!.placeId,
    );
    let top: number;
    if (target.index < items.length) {
      top = items[target.index]!.getBoundingClientRect().top;
    } else if (items.length > 0) {
      top = items[items.length - 1]!.getBoundingClientRect().bottom;
    } else {
      top = zoneRect.top + 4;
    }
    drag.indicator.style.display = 'block';
    drag.indicator.style.top = `${top}px`;
    drag.indicator.style.left = `${zoneRect.left}px`;
    drag.indicator.style.width = `${zoneRect.width}px`;
  }

  function onDragEnd(ev: PointerEvent): void {
    if (!drag || ev.pointerId !== drag.pointerId) return;
    const target = drag.active ? resolveDropTarget(ev.clientX, ev.clientY) : null;
    endDrag(target, true);
  }

  function onDragCancel(ev: PointerEvent): void {
    if (!drag || ev.pointerId !== drag.pointerId) return;
    endDrag(null, false);
  }

  function onDragKey(ev: KeyboardEvent): void {
    if (ev.key === 'Escape') endDrag(null, false);
  }

  function endDrag(target: DropTarget | null, commit: boolean): void {
    const d = drag;
    if (!d) return;
    const placeId = d.placeId;
    const sourceDate = d.sourceDate;
    const name = d.placeName;
    cleanupDrag();
    if (commit && target) void commitDrop(placeId, sourceDate, name, target.date, target.index);
  }

  function cleanupDrag(): void {
    const d = drag;
    if (!d) return;
    document.removeEventListener('pointermove', onDragMove);
    document.removeEventListener('pointerup', onDragEnd, true);
    document.removeEventListener('pointercancel', onDragCancel, true);
    document.removeEventListener('keydown', onDragKey, true);
    if (d.raf !== null) cancelAnimationFrame(d.raf);
    try {
      if (d.handle.hasPointerCapture(d.pointerId)) d.handle.releasePointerCapture(d.pointerId);
    } catch {
      // 元素已移除或 capture 已釋放時忽略
    }
    d.ghost?.remove();
    d.indicator?.remove();
    d.sourceEl.classList.remove('dragging');
    d.targetZone?.classList.remove('drop-active');
    drag = null;
  }

  async function commitDrop(
    placeId: string,
    sourceDate: string | null,
    name: string,
    date: string | null,
    index: number,
  ): Promise<void> {
    const trip = currentTrip();
    if (!trip) return;
    try {
      const updated = movePlaceToPosition(trip, placeId, date, index);
      if (!updated) return; // 無變更（同位置）不存檔
      let notice: string;
      if (date === null) notice = `已將「${name}」移回候選池`;
      else if (sourceDate === date) notice = `已調整「${name}」順序`;
      else notice = `已將「${name}」移到 ${date}`;
      await saveTripUpdate(updated, notice);
    } catch (error) {
      state.error = errorMessage(error);
      render();
    }
  }

  async function handleDeletePlace(place: Place): Promise<void> {
    if (!window.confirm(`確定刪除景點「${place.name}」？此動作無法復原。`)) return;
    const trip = currentTrip();
    if (!trip) return;
    try {
      await saveTripUpdate(removePlace(trip, place.id), `已刪除景點「${place.name}」`);
    } catch (error) {
      state.error = errorMessage(error);
      render();
    }
  }

  async function runNominatimSearch(segmentId: string, query: string): Promise<void> {
    const q = query.trim();
    if (q === '') {
      state.placeSearch = { segmentId, query: '', loading: false, results: [], error: '請輸入搜尋關鍵字' };
      render();
      return;
    }
    state.placeSearch = { segmentId, query: q, loading: true, results: [], error: null };
    render();
    let response: Awaited<ReturnType<ReturnType<typeof createNominatimClient>['search']>>;
    try {
      const segment = currentTrip()?.segments.find((s) => s.id === segmentId);
      response = await getNominatimClient().search(
        q,
        segment ? { region: segment.destinationName, near: segment.lodging?.coord } : undefined,
      );
    } catch {
      response = { status: 'unavailable', reason: 'network' };
    }
    if (state.placeSearch?.segmentId !== segmentId || state.placeSearch.query !== q) return;
    if (response.status === 'ok') {
      state.placeSearch = {
        segmentId,
        query: q,
        loading: false,
        results: response.results,
        error: response.results.length === 0 ? '找不到符合的地點' : null,
      };
    } else {
      state.placeSearch = {
        segmentId,
        query: q,
        loading: false,
        results: [],
        error: `搜尋失敗：${stationUnavailableText(response.reason)}，請稍後再試`,
      };
    }
    render();
  }

  async function handleAddSearchResult(segmentId: string, result: NominatimResult): Promise<void> {
    const trip = currentTrip();
    if (!trip) return;
    try {
      const { trip: updated } = addImportedPlaces(trip, segmentId, [
        {
          name: result.name,
          coord: result.coord,
          tags: inferTagsFromOsm(result.category, result.type),
        },
      ]);
      await saveTripUpdate(updated, `已加入「${result.name}」到候選池`);
    } catch (error) {
      state.error = errorMessage(error);
      render();
    }
  }

  function setImportPreview(segmentId: string, parsed: ParsedImport): void {
    importParseSeq++;
    state.importPreview = { segmentId, ...parsed };
    render();
  }

  async function handleImportFileChange(segmentId: string, ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const seq = ++importParseSeq;
    state.importPreview = null;
    try {
      const text = await file.text();
      if (seq !== importParseSeq || state.importSegmentId !== segmentId) return;
      setImportPreview(segmentId, parseImportFile(file.name, text));
    } catch (error) {
      if (seq !== importParseSeq || state.importSegmentId !== segmentId) return;
      setImportPreview(segmentId, { places: [], unparsed: [], error: errorMessage(error) });
    }
  }

  function handlePasteParse(segmentId: string, text: string): void {
    if (text.trim() === '') {
      setImportPreview(segmentId, { places: [], unparsed: [], error: '請先貼上文字或連結' });
      return;
    }
    const seq = ++importParseSeq;
    state.importDraftText = text;
    state.importPreview = null;
    void (async () => {
      const parsed = await parsePastedTextResolvingShortLinks(text, {
        resolveShortLink: (url) => resolveMapsShortLink(url),
      });
      if (seq !== importParseSeq || state.importSegmentId !== segmentId) return;
      setImportPreview(segmentId, parsed);
    })();
  }

  async function handleConfirmImport(segmentId: string): Promise<void> {
    const preview = state.importPreview;
    if (!preview || preview.segmentId !== segmentId || preview.places.length === 0) return;
    const trip = currentTrip();
    if (!trip) return;
    try {
      const { trip: updated, added } = addImportedPlaces(trip, segmentId, preview.places);
      state.importPreview = null;
      state.importDraftText = '';
      state.importSegmentId = null;
      await saveTripUpdate(updated, `已新增 ${added} 個景點到候選池`);
    } catch (error) {
      state.error = errorMessage(error);
      render();
    }
  }

  async function handleRemoveDayTrip(segmentId: string, date: string): Promise<void> {
    if (!window.confirm(`確定移除 ${date} 的當日往返設定？該日景點將回歸以住宿點半徑檢查。`)) return;
    const trip = currentTrip();
    if (!trip) return;
    try {
      await saveTripUpdate(removeDayTrip(trip, segmentId, date), `已移除 ${date} 的當日往返設定`);
    } catch (error) {
      state.error = errorMessage(error);
      render();
    }
  }

  function openAiImportPanel(): void {
    resetPlaceUi();
    state.aiImport = {
      phase: 'input',
      parsed: null,
      planned: null,
      results: {},
      progress: { done: 0, total: 0 },
      error: null,
      replaceUnmarked: false,
      clearExisting: false,
    };
    pendingScrollSelector = '.ai-import-panel .file-btn';
    clearMessages();
    render();
  }

  function handleAiParse(trip: Trip, text: string): void {
    const panel = state.aiImport;
    if (!panel) return;
    if (text.trim() === '') {
      state.aiImport = { ...panel, error: '請先貼上或選擇 AI 行程 Markdown 檔' };
      render();
      return;
    }
    getAiDraftStore()?.saveInput(trip.id, text);
    const parsed = parseAiItineraryMarkdown(text);
    if (parsed.days.length === 0) {
      state.aiImport = {
        ...panel,
        error: '找不到可解析的行程：需要「## YYYY-MM-DD」日期標題與「1. 景點名稱」編號行。',
        parsed,
        planned: null,
        results: {},
        progress: { done: 0, total: 0 },
      };
      render();
      return;
    }
    const planned = planAiDays(trip, parsed.days);
    const uniqueNames = new Set<string>();
    const nameContexts = new Map<string, { region?: string; near?: { lat: number; lng: number } }>();
    for (const day of planned) {
      const segment = day.segmentId ? trip.segments.find((s) => s.id === day.segmentId) : undefined;
      // 段外的日期也一併查座標：草稿還原時若使用者把段延長，這些景點可沿用已查結果直接匯入
      for (const place of day.places) {
        if (place.name.trim() === '') continue;
        uniqueNames.add(place.name);
        if (!nameContexts.has(place.name)) {
          nameContexts.set(place.name, {
            region: day.segmentName ?? segment?.destinationName ?? undefined,
            near: segment?.lodging?.coord,
          });
        }
      }
    }
    const names = [...uniqueNames];
    const total = names.length;
    const seq = ++aiImportSeq;
    state.aiImport = {
      phase: 'geocoding',
      parsed,
      planned,
      results: {},
      progress: { done: 0, total },
      error: null,
      replaceUnmarked: false,
      clearExisting: false,
    };
    render();

    void (async () => {
      const results: Record<string, AiGeoResult> = {};
      for (let i = 0; i < names.length; i++) {
        const name = names[i]!;
        let entry: AiGeoResult;
        try {
          const response = await getNominatimClient().search(name, nameContexts.get(name));
          if (response.status === 'ok') {
            const first = response.results[0];
            entry = first
              ? {
                  status: 'ok',
                  coord: first.coord,
                  displayName: first.displayName,
                  ...(first.category !== undefined ? { category: first.category } : {}),
                  ...(first.type !== undefined ? { type: first.type } : {}),
                }
              : { status: 'failed', reason: '查無地點' };
          } else {
            entry = { status: 'failed', reason: `搜尋失敗：${stationUnavailableText(response.reason)}` };
          }
        } catch {
          entry = { status: 'failed', reason: '搜尋失敗：網路錯誤' };
        }
        if (seq !== aiImportSeq) return;
        results[name] = entry;
        state.aiImport = {
          phase: 'geocoding',
          parsed,
          planned,
          results: { ...results },
          progress: { done: i + 1, total },
          error: null,
          replaceUnmarked: false,
          clearExisting: false,
        };
        render();
      }
      if (seq !== aiImportSeq) return;
      getAiDraftStore()?.saveParsed(trip.id, text, parsed, { ...results });
      state.aiImport = {
        phase: 'preview',
        parsed,
        planned,
        results: { ...results },
        progress: { done: total, total },
        error: null,
        replaceUnmarked: false,
        clearExisting: false,
      };
      render();
    })();
  }

  /** 把 AI 預覽的 planned + results 轉成可套用的 ResolvedAiDay（座標 ok 才 ready） */
  function buildResolvedDays(ai: AiImportState): ResolvedAiDay[] {
    return (ai.planned ?? []).map((day) => ({
      ...day,
      resolvedPlaces: day.places.map((place) => {
        const result = ai.results[place.name];
        const ok = result?.status === 'ok';
        return {
          ...place,
          coord: ok ? result.coord : null,
          status: ok ? 'ready' : 'no-coord',
          tags: ok ? inferTagsFromOsm(result.category, result.type) : [],
        };
      }),
    }));
  }

  async function handleAiApply(): Promise<void> {
    const ai = state.aiImport;
    const trip = currentTrip();
    if (!ai || ai.phase !== 'preview' || !ai.planned || !trip) return;
    const resolvedDays = buildResolvedDays(ai);
    const result = applyAiItineraryImport(trip, resolvedDays, {
      replaceUnmarked: ai.replaceUnmarked,
      clearExisting: ai.clearExisting,
    });
    const { trip: updated, added, updated: updatedCount, deleted, skipped } = result;
    if (added === 0 && updatedCount === 0 && deleted === 0) {
      state.aiImport = {
        ...ai,
        error: '沒有變更：新檔與目前行程一致，或沒有可匯入的景點（日期不在任何段內或查無座標）。',
      };
      render();
      return;
    }
    const validation = validateExportFile(buildExportFile([updated]));
    if (!validation.ok) {
      state.aiImport = {
        ...ai,
        error: validation.errors.map((e) => e.replace(/^trips\[\d+\]\.?/, '')).join('；'),
      };
      render();
      return;
    }
    aiImportSeq++;
    state.aiImport = null;
    const notice = `已從 AI 行程匯入：新增 ${added}、更新 ${updatedCount}、刪除 ${deleted}${skipped > 0 ? `（略過 ${skipped} 個）` : ''}`;
    try {
      await store.saveTrip(updated);
      state.trips = state.trips.map((t) => (t.id === updated.id ? updated : t));
      state.error = null;
      state.notice = notice;
      getAiDraftStore()?.clear(trip.id);
      render();
    } catch (error) {
      state.error = errorMessage(error);
      render();
    }
  }

  function renderAiImportPanel(trip: Trip): HTMLElement {
    const ai = state.aiImport!;
    const box = el('div', { class: 'card ai-import-panel' }, el('h3', {}, '匯入 AI 行程 Markdown'));
    if (ai.error) box.append(el('div', { class: 'banner banner-error', role: 'alert' }, ai.error));

    if (ai.phase === 'input') {
      const template =
        '## 2026-04-01（三）東京\n1. 淺草寺（停留 90 分，必去）\n2. 東京晴空塔（停留 60 分，最早抵達 10:30）\n  - 交通：從淺草寺搭地鐵約 15 分鐘；路線：淺草站 → 押上站\n  - 備註：晚上看夜景';
      const textarea = el('textarea', {
        name: 'aiMdText',
        rows: 8,
        placeholder: template,
        value: getAiDraftStore()?.get(trip.id)?.rawText ?? '',
        oninput: (ev) => {
          // 輸入即存草稿（不逐字 render）；空白輸入由 saveInput 依規則清除
          getAiDraftStore()?.saveInput(trip.id, (ev.target as HTMLTextAreaElement).value);
        },
      });
      const fileInput = el('input', {
        type: 'file',
        accept: '.md,.markdown,.txt,text/markdown,text/plain',
        class: 'sr-only',
        onchange: (ev) => {
          const input = ev.target as HTMLInputElement;
          const file = input.files?.[0];
          input.value = '';
          if (!file) return;
          void (async () => {
            try {
              textarea.value = await file.text();
              getAiDraftStore()?.saveInput(trip.id, textarea.value);
            } catch (error) {
              if (state.aiImport !== ai) return; // 已取消或切換行程，不再回寫舊閉包
              state.aiImport = { ...ai, error: errorMessage(error) };
              render();
            }
          })();
        },
      });
      box.append(
        el(
          'p',
          { class: 'meta' },
          '可貼上其他 AI 產生的行程 Markdown 或選擇 .md 檔。格式：以「## YYYY-MM-DD（星期）標題」開頭，底下用 1. 2. 編號景點；括號內可寫「停留 90 分」「交通 15 分」（抵達此景點前）「必去」「門票 500 JPY」「最早抵達 10:30」（行程估算不會早於此時間），下一行縮排「- 備註：…」或「- 交通：從住宿／上一個景點搭捷運約 8 分鐘；路線：…」（路線文字保留在備註並換算實際交通時間）；也支援「從酒店步行約 8 分鐘」等描述與備註中「最快 11:30 以後抵達」。',
        ),
        el('pre', { class: 'share-text' }, template),
        el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Markdown 內容'), textarea),
        el(
          'div',
          { class: 'actions' },
          el('label', { class: 'btn btn-sm file-btn' }, '選擇 .md 檔', fileInput),
          el(
            'button',
            { type: 'button', class: 'btn btn-primary btn-sm', onclick: () => handleAiParse(trip, textarea.value) },
            '解析並查詢座標',
          ),
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-ghost btn-sm',
              onclick: () => {
                aiImportSeq++;
                state.aiImport = null;
                render();
              },
            },
            '取消',
          ),
        ),
        el(
          'p',
          { class: 'field-hint' },
          '模板沒有座標欄位；沒有座標的景點會用 OSM Nominatim 逐一查詢（每次間隔 ≥ 1.1 秒，需要網路），匯入前會先顯示預覽供確認。日期會自動對應到包含該日的段；交通時間（「交通 N 分」「從酒店／前一個景點步行約 N 分鐘」「回住宿 N 分」）會帶入景點的實際交通欄位，未寫則不覆蓋既有值。',
        ),
      );
      return box;
    }

    if (ai.phase === 'geocoding') {
      box.append(
        el(
          'p',
          {},
          `解析完成：共 ${ai.progress.total} 個景點，正在用 OSM（Nominatim，查無結果自動備援 Photon／ArcGIS）查詢座標… 已完成 ${ai.progress.done} / ${ai.progress.total}`,
        ),
        el('p', { class: 'field-hint' }, '每次查詢至少間隔 1.1 秒，景點較多時請稍候；已查過的關鍵字會用快取。'),
        el(
          'div',
          { class: 'actions' },
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-ghost btn-sm',
              onclick: () => {
                aiImportSeq++;
                state.aiImport = null;
                render();
              },
            },
            '取消',
          ),
        ),
      );
      return box;
    }

    const planned = ai.planned ?? [];
    const resolvedDays = buildResolvedDays(ai);
    // 計算本次 diff（新增／更新／刪除／不變／略過）與模擬套用後的最終 trip（不寫入行程）
    const importOptions = {
      replaceUnmarked: ai.replaceUnmarked,
      clearExisting: ai.clearExisting,
    };
    const diff = applyAiItineraryImport(trip, resolvedDays, importOptions);
    const previewInfo = buildAiPreviewInfo(trip, resolvedDays, importOptions);
    // 同一天同名景點可能重複（第一筆新增／更新、第二筆略過）：依 changes 產生順序以佇列配對，避免後面的略過覆蓋前面的狀態
    const changeQueues = new Map<string, AiImportChange[]>();
    for (const c of diff.changes) {
      if (c.kind === 'deleted') continue;
      const key = `${c.date}:${c.name}`;
      const queue = changeQueues.get(key) ?? [];
      queue.push(c);
      changeQueues.set(key, queue);
    }
    const changeOccurrences = new Map<string, number>();

    const dayNodes: HTMLElement[] = [];
    for (const day of planned) {
      const dayBadge = day.segmentId
        ? el('span', { class: 'badge badge-done' }, `對應段：${day.segmentName}`)
        : el('span', { class: 'badge badge-draft' }, '不在任何段的排程日（略過）');
      const dayBox = el(
        'div',
        { class: 'day-box' },
        el(
          'div',
          { class: 'day-head' },
          el('strong', {}, `${day.date}（週${weekdayLabel(day.date)}）${day.title ? `・${day.title}` : ''}`),
          dayBadge,
        ),
      );
      if (day.places.length === 0) {
        dayBox.append(el('p', { class: 'meta' }, '此日沒有可解析的景點'));
      } else {
        const list = el('ol', { class: 'detail-list' });
        // 同一天若有手動景點，重匯排序會把 AI 景點接在手動景點後；當日首個 AI 景點的 generic 交通時間不會套用
        const hasManualOnDate =
          !ai.clearExisting &&
          day.segmentId !== null &&
          day.segmentId !== undefined &&
          trip.segments.some(
            (s) =>
              s.id === day.segmentId &&
              s.places.some((p) => p.source === undefined && p.assignedDate === day.date),
          );
        let earlierReadyOnDate = false;
        for (const place of day.places) {
          const result = ai.results[place.name];
          const trimmedName = place.name.trim();
          const ready = day.segmentId !== null && day.segmentId !== undefined && result?.status === 'ok';
          const firstReadyOnDate = ready && !earlierReadyOnDate;
          if (ready) earlierReadyOnDate = true;
          const changeKey = `${day.date}:${trimmedName}`;
          const occurrence = changeOccurrences.get(changeKey) ?? 0;
          const change = ready ? changeQueues.get(changeKey)?.[occurrence] : undefined;
          if (ready) changeOccurrences.set(changeKey, occurrence + 1);
          const anomaly = day.segmentId ? previewInfo.c8ByKey.get(`${day.date}:${trimmedName}`) : undefined;
          const metaParts: string[] = [];
          if (place.stayMinutes !== null) metaParts.push(`停留 ${place.stayMinutes} 分`);
          if (typeof place.fromAnchorMinutes === 'number') {
            metaParts.push(`從住宿 ${place.fromAnchorMinutes} 分`);
          } else if (typeof place.travelMinutes === 'number') {
            const dropped = firstReadyOnDate && hasManualOnDate;
            metaParts.push(
              dropped
                ? `交通 ${place.travelMinutes} 分（未套用：前有手動景點）`
                : `交通 ${place.travelMinutes} 分`,
            );
          }
          if (typeof place.toAnchorMinutes === 'number') {
            metaParts.push(`回住宿 ${place.toAnchorMinutes} 分`);
          }
          if (place.mustVisit) metaParts.push('★必去');
          if (place.ticketPrice) {
            metaParts.push(`門票 ${place.ticketPrice.amount} ${place.ticketPrice.currency}`);
          }
          if (place.earliestArrivalTime) metaParts.push(`最早抵達 ${place.earliestArrivalTime}`);
          if (place.notes) metaParts.push(`備註：${place.notes}`);
          let geoText: string;
          if (!day.segmentId) {
            geoText = '略過（日期無對應段）';
          } else if (result?.status === 'ok') {
            geoText = change?.kind === 'skipped' ? change.reason ?? '略過' : `座標 ${result.coord.lat}, ${result.coord.lng}（${result.displayName}）`;
          } else {
            geoText = `查無座標：${result?.reason ?? '未查詢'}（略過）`;
          }
          const inferredTags = ready ? inferTagsFromOsm(result!.category, result!.type) : [];
          const statusBadge =
            change?.kind === 'added'
              ? el('span', { class: 'badge badge-done' }, '新增')
              : change?.kind === 'updated'
                ? el('span', { class: 'badge badge-done' }, '更新')
                : change?.kind === 'unchanged'
                  ? el('span', { class: 'badge' }, '不變')
                  : change?.kind === 'skipped'
                    ? el('span', { class: 'badge badge-draft' }, '略過')
                    : null;
          const changeSummary =
            change?.kind === 'updated' && change.summary.length > 0
              ? el('div', { class: 'field-hint' }, '變更：', change.summary.join('、'))
              : null;
          list.append(
            el(
              'li',
              {},
              el('strong', {}, place.name),
              statusBadge,
              renderTagChips(inferredTags),
              metaParts.length > 0 ? `（${metaParts.join('，')}）` : null,
              el(
                'div',
                { class: !day.segmentId || result?.status !== 'ok' || change?.kind === 'skipped' ? 'field-hint' : 'meta' },
                geoText,
              ),
              changeSummary,
              anomaly
                ? el(
                    'div',
                    { class: 'field-hint' },
                    el('span', { class: 'badge sev-warning' }, 'C8'),
                    ` ${anomaly.message}`,
                  )
                : null,
            ),
          );
        }
        dayBox.append(list);
        // 當日概況：估計交通與本次匯入景點觸發的 C7 警告
        if (day.segmentId && day.places.some((p) => ai.results[p.name]?.status === 'ok')) {
          const transit = previewInfo.transitByDate.get(day.date);
          const c7 = previewInfo.c7ByDate.get(day.date) ?? [];
          if (transit) {
            dayBox.append(
              el(
                'p',
                { class: 'meta' },
                `估計市區交通：約 ${Math.round(transit.minutes)} 分鐘（直線粗估）${transit.hasAnchor ? '' : '；無住宿／中心座標，僅估算景點間'}`,
              ),
            );
          }
          for (const r of c7) {
            dayBox.append(
              el(
                'div',
                { class: 'field-hint' },
                el('span', { class: `badge sev-${r.severity}` }, r.code),
                ` ${r.message}`,
              ),
            );
          }
          for (const r of previewInfo.boundaryByDate.get(day.date) ?? []) {
            dayBox.append(
              el(
                'div',
                { class: 'field-hint' },
                el('span', { class: `badge sev-${r.severity}` }, r.code),
                ` ${r.message}`,
              ),
            );
          }
        }
      }
      dayNodes.push(dayBox);
    }

    const existingPlacesCount = trip.segments.reduce((sum, segment) => sum + segment.places.length, 0);
    box.append(
      el(
        'p',
        { class: 'meta' },
        `新增 ${diff.added}、更新 ${diff.updated}、刪除 ${diff.deleted}、不變 ${diff.unchanged}${diff.skipped > 0 ? `、略過 ${diff.skipped}` : ''}；${
          ai.clearExisting
            ? `匯入前清除本行程所有既有景點（含手動景點與候選池），新檔內容將成為唯一清單。`
            : '以新檔取代舊版 AI 匯入景點；手動景點保留。'
        }`,
      ),
    );

    if (existingPlacesCount > 0) {
      box.append(
        el(
          'label',
          { class: 'field' },
          el('input', {
            type: 'checkbox',
            name: 'clearExisting',
            checked: ai.clearExisting,
            onchange: (ev) => {
              ai.clearExisting = (ev.target as HTMLInputElement).checked;
              if (ai.clearExisting) ai.replaceUnmarked = false;
              render();
            },
          }),
          el(
            'span',
            { class: 'field-label' },
            `匯入前先清除本行程所有 ${existingPlacesCount} 個既有景點（含手動景點、其他段與候選池，適合整份重新匯入避免新舊干擾）`,
          ),
        ),
        el(
          'p',
          { class: 'field-hint' },
          ai.clearExisting
            ? `已勾選：將先刪除全部 ${existingPlacesCount} 個既有景點，再建立新檔景點（預覽下方「將刪除」清單會列出全部）；無法復原，確認套用前請先備份。`
            : '未勾選：保留手動景點；只取代舊版 AI 匯入景點（可在下方預覽差異）。',
        ),
      );
    }

    const unmarked = unmarkedAssignedPlaces(trip);
    if (unmarked.length > 0 && !ai.clearExisting) {
      box.append(
        el(
          'label',
          { class: 'field' },
          el('input', {
            type: 'checkbox',
            name: 'replaceUnmarked',
            checked: ai.replaceUnmarked,
            onchange: (ev) => {
              ai.replaceUnmarked = (ev.target as HTMLInputElement).checked;
              render();
            },
          }),
          el(
            'span',
            { class: 'field-label' },
            `同時取代目前既有、未標記來源的 ${unmarked.length} 個景點（可能含手動景點，確認預覽清單）`,
          ),
        ),
        el(
          'p',
          { class: 'field-hint' },
          ai.replaceUnmarked
            ? `已勾選：這 ${unmarked.length} 個未標記來源的既有景點會視為舊版 AI 匯入，一併配對／刪除。`
            : `未勾選：這 ${unmarked.length} 個既有景點會保留不動。`,
        ),
      );
    }

    if (diff.deleted > 0) {
      const deletedChanges = diff.changes.filter((c) => c.kind === 'deleted');
      box.append(
        el(
          'div',
          { class: 'card' },
          el('h4', {}, ai.clearExisting ? '將刪除的既有景點（全部清除）' : '將刪除的舊版景點'),
          el(
            'ul',
            { class: 'detail-list' },
            ...deletedChanges.map((c) => el('li', {}, c.date === '' ? `候選池・${c.name}` : `${c.date}・${c.name}`)),
          ),
        ),
      );
    }

    if (ai.parsed && ai.parsed.warnings.length > 0) {
      box.append(
        el(
          'div',
          { class: 'banner' },
          el(
            'ul',
            { class: 'error-list' },
            ...ai.parsed.warnings.map((warning) => el('li', {}, warning)),
          ),
        ),
      );
    }
    box.append(
      ...dayNodes,
      el(
        'div',
        { class: 'actions' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary btn-sm',
            disabled: diff.added + diff.updated + diff.deleted === 0,
            onclick: () => void handleAiApply(),
          },
          '確認套用',
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost btn-sm',
            onclick: () => {
              aiImportSeq++;
              state.aiImport = null;
              render();
            },
          },
          '取消',
        ),
      ),
    );
    return box;
  }

  /** 步驟 5 的檢查摘要：只列本步驟（step === 5）的錯誤／警告，點擊跳到步驟 7 */
  function renderStep5CheckSummary(trip: Trip): HTMLElement | null {
    const results = runChecks(trip).filter(
      (r) => r.step === 5 && (r.severity === 'error' || r.severity === 'warning'),
    );
    if (results.length === 0) return null;
    const errCount = results.filter((r) => r.severity === 'error').length;
    const warnCount = results.filter((r) => r.severity === 'warning').length;
    return el(
      'div',
      { class: 'card step-check-summary' },
      el('p', { class: 'meta' }, `本步驟有 ${errCount} 個錯誤、${warnCount} 個警告：`),
      el(
        'ul',
        { class: 'error-list' },
        ...results.slice(0, 5).map((r) =>
          el('li', {}, el('span', { class: `badge sev-${r.severity}` }, r.code), ` ${r.message}`),
        ),
      ),
      el(
        'div',
        { class: 'actions' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-sm',
            onclick: () => {
              state.step = 7;
              state.editingTransferId = null;
              state.editingLodgingSegmentId = null;
              resetPlaceUi();
              clearMessages();
              state.checkFilter = 'all';
              render();
            },
          },
          '查看全部檢查（步驟 7）',
        ),
      ),
    );
  }

  /** 未開啟面板時，顯示目前行程的 AI 匯入草稿卡片（輸入或已解析兩種變體） */
  function renderAiDraftCard(trip: Trip): HTMLElement | null {
    const draft = getAiDraftStore()?.get(trip.id);
    if (!draft) return null;
    const savedText = new Date(draft.savedAt).toLocaleString();
    const discard = el(
      'button',
      {
        type: 'button',
        class: 'btn btn-ghost btn-sm',
        onclick: () => {
          getAiDraftStore()?.clear(trip.id);
          aiImportSeq++;
          state.aiImport = null;
          clearMessages();
          render();
        },
      },
      '捨棄草稿',
    );
    if (isPreviewDraft(draft)) {
      const { ready, skipped } = draftPreviewStats(trip, draft);
      return el(
        'div',
        { class: 'card ai-draft-card' },
        el('h3', {}, '未完成的 AI 匯入草稿'),
        el('p', { class: 'meta' }, `可匯入 ${ready}、略過 ${skipped}（${savedText}）`),
        el(
          'div',
          { class: 'actions' },
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-sm',
              onclick: () => {
                aiImportSeq++;
                state.aiImport = restoreAiImport(trip, draft);
                clearMessages();
                render();
              },
            },
            '繼續預覽',
          ),
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-sm',
              onclick: () => {
                aiImportSeq++;
                state.aiImport = {
                  phase: 'input',
                  parsed: null,
                  planned: null,
                  results: {},
                  progress: { done: 0, total: 0 },
                  error: null,
                  replaceUnmarked: false,
                  clearExisting: false,
                };
                clearMessages();
                handleAiParse(trip, draft.rawText);
              },
            },
            '重新解析',
          ),
          discard,
        ),
      );
    }
    return el(
      'div',
      { class: 'card ai-draft-card' },
      el('h3', {}, '未完成的 AI 匯入輸入'),
      el('p', { class: 'meta' }, savedText),
      el(
        'div',
        { class: 'actions' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-sm',
            onclick: () => {
              aiImportSeq++;
              state.aiImport = {
                phase: 'input',
                parsed: null,
                planned: null,
                results: {},
                progress: { done: 0, total: 0 },
                error: null,
                replaceUnmarked: false,
                clearExisting: false,
              };
              clearMessages();
              render();
            },
          },
          '繼續編輯',
        ),
        discard,
      ),
    );
  }

  function renderStep5(trip: Trip): HTMLElement {
    if (trip.segments.length === 0) {
      return el(
        'section',
        { class: 'card' },
        el('h2', {}, '步驟 5：景點'),
        el('p', {}, '此行程沒有段；單日行程目前不提供景點排程。請先到步驟 2 建立段。'),
      );
    }
    return el(
      'section',
      { class: 'step-section' },
      el(
        'div',
        { class: 'card' },
        el('h2', {}, '步驟 5：景點'),
        el(
          'p',
          { class: 'meta' },
          '每段的候選池、OSM 搜尋、匯入、地圖、每日分配與當日往返日。景點與住宿（當日往返日為中心）的直線距離僅供參考；可在步驟 2 選填參考半徑，超出只提醒。C7／C4 檢查維持。可先按「套用分群建議」再手動微調。',
        ),
        el(
          'div',
          { class: 'actions' },
          el(
            'button',
            { type: 'button', class: 'btn btn-sm', onclick: openAiImportPanel },
            '匯入 AI 行程 Markdown',
          ),
        ),
      ),
      renderStep5CheckSummary(trip),
      state.aiImport ? null : renderAiDraftCard(trip),
      ...(state.aiImport ? [renderAiImportPanel(trip)] : []),
      ...trip.segments.map((segment) => renderPlaceSegmentCard(trip, segment)),
    );
  }

  /** 標籤 chips 容器（無標籤回 null）；沿用 .tag 樣式，卡片／搜尋／AI 預覽共用 */
  function renderTagChips(tags: string[]): HTMLElement | null {
    const normalized = normalizeTags(tags);
    if (normalized.length === 0) return null;
    return el('div', { class: 'place-tags' }, ...normalized.map((tag) => el('span', { class: 'tag' }, tag)));
  }

  function renderSearchResults(segment: Segment): HTMLElement {
    const search = state.placeSearch!;
    if (search.loading) return el('p', { class: 'meta' }, '搜尋中…');
    if (search.error) return el('p', { class: 'field-hint' }, search.error);
    void segment;
    return el(
      'ul',
      { class: 'result-list search-results' },
      ...search.results.map((result) =>
        el(
          'li',
          { class: 'search-result' },
          el(
            'div',
            { class: 'search-result-info' },
            el('strong', {}, result.name),
            result.approximate
              ? el('span', { class: 'badge sev-warning' }, '無法查找・以鄰近為參照')
              : result.regionMatched === true
                ? el('span', { class: 'badge badge-done' }, '區域內')
                : result.regionMatched === false
                  ? el('span', { class: 'badge badge-draft' }, '其他區域（參考）')
                  : null,
            el('span', { class: 'meta' }, result.displayName),
            renderTagChips(inferTagsFromOsm(result.category, result.type)),
          ),
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-sm',
              onclick: () => void handleAddSearchResult(search.segmentId, result),
            },
            '加入候選池',
          ),
        ),
      ),
    );
  }

  function renderImportPanel(segment: Segment): HTMLElement {
    const preview = state.importPreview?.segmentId === segment.id ? state.importPreview : null;
    const textarea = el('textarea', {
      name: 'pasteText',
      rows: 4,
      value: state.importDraftText,
      placeholder: '貼上 Google Maps 連結、座標（35.6895, 139.6917）或每行「名稱 緯度, 經度」',
    });
    const box = el(
      'div',
      { class: 'import-panel' },
      el('h4', {}, `匯入景點到「${segment.destinationName}」候選池`),
      el('label', { class: 'field' }, el('span', { class: 'field-label' }, '貼上文字或連結'), textarea),
      el(
        'div',
        { class: 'actions' },
        el(
          'button',
          { type: 'button', class: 'btn btn-sm', onclick: () => handlePasteParse(segment.id, textarea.value) },
          '解析貼上文字',
        ),
        el(
          'label',
          { class: 'btn btn-sm file-btn' },
          '選擇檔案（KML／CSV／ICS）',
          el('input', {
            type: 'file',
            accept: '.kml,.csv,.ics',
            class: 'sr-only',
            onchange: (ev) => void handleImportFileChange(segment.id, ev),
          }),
        ),
      ),
    );
    if (preview) {
      if (preview.error) box.append(el('div', { class: 'banner banner-error', role: 'alert' }, preview.error));
      box.append(el('p', {}, `可匯入 ${preview.places.length} 個景點（進入候選池，不自動分配）：`));
      if (preview.places.length > 0) {
        box.append(
          el(
            'ul',
            { class: 'detail-list' },
            ...preview.places.map((place) =>
              el(
                'li',
                {},
                `${place.name}（${place.coord.lat}, ${place.coord.lng}）${place.notes ? `－${place.notes}` : ''}`,
              ),
            ),
          ),
        );
      }
      if (preview.unparsed.length > 0) {
        box.append(el('p', { class: 'meta' }, `無法自動解析 ${preview.unparsed.length} 筆（不建立景點）：`));
        box.append(
          el(
            'ul',
            { class: 'detail-list' },
            ...preview.unparsed.map((line) => el('li', {}, line)),
          ),
        );
      }
      box.append(
        el(
          'div',
          { class: 'actions' },
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-primary btn-sm',
              disabled: preview.places.length === 0,
              onclick: () => void handleConfirmImport(segment.id),
            },
            '確認匯入',
          ),
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-ghost btn-sm',
              onclick: () => {
                importParseSeq++;
                state.importPreview = null;
                state.importDraftText = '';
                state.importSegmentId = null;
                render();
              },
            },
            '取消',
          ),
        ),
      );
    } else {
      box.append(
        el(
          'p',
          { class: 'field-hint' },
          '支援 Google Maps 分享連結（maps.app.goo.gl 等短連結會嘗試線上展開；若被瀏覽器跨來源限制擋住，請開啟後改貼完整連結）、經緯度座標、「名稱 + 座標」多行清單、KML、CSV（name／lat／lng 欄）與 ICS（含 GEO 的事件；無 GEO 只列預覽）。',
        ),
      );
    }
    return box;
  }

  function renderPlaceSegmentCard(trip: Trip, segment: Segment): HTMLElement {
    const dates = segmentScheduleDates(trip, segment);
    const unassignedCount = segment.places.filter((p) => p.assignedDate === null).length;
    const children: Node[] = [];
    // 步驟 5 每日清單直接顯示與步驟 8 相同的預估抵達／離開時間（含交通、最早抵達夾住與停留時間）
    const placeTimes = new Map<string, { arrivalMinutes: number | null; leaveMinutes: number | null }>();
    for (const day of buildItineraryDays(trip)) {
      if (day.segment.id !== segment.id) continue;
      for (const item of day.places) {
        placeTimes.set(item.place.id, {
          arrivalMinutes: item.arrivalMinutes,
          leaveMinutes: item.leaveMinutes,
        });
      }
    }

    children.push(
      el(
        'div',
        { class: 'transfer-head' },
        el('div', {}, el('span', { class: 'tag' }, '景點'), el('h3', {}, segment.destinationName)),
        el('span', { class: 'badge badge-draft' }, `${segment.places.length} 個景點`),
      ),
    );
    const nearestStation = segment.lodging?.nearestStation ?? null;
    const stationText = nearestStation
      ? `${nearestStation.name}（${stationKindLabel(nearestStation.kind)}，距住宿 ${nearestStation.distanceKm.toFixed(2)} km）`
      : '未設定（可到步驟 4 查詢或手動輸入）';
    const scheduleRange = isLastSegment(trip, segment)
      ? `排程日 ${segment.startDate} ～ ${segment.endDate}（含退房／回程日 ${segment.endDate}）`
      : `排程日 ${segment.startDate} ～ ${addDays(segment.endDate, -1)}（退房日 ${segment.endDate}）`;
    children.push(
      el(
        'p',
        { class: 'meta' },
        `${scheduleRange}・景點參考半徑 ${radiusText(segment.placeRadiusKm)}・候選池 ${unassignedCount} 個`,
      ),
    );
    children.push(
      el('p', { class: 'meta station-info' }, `最近車站：${stationText}（地圖以紫色標記；可作為挑選景點與交通規劃參考）`),
    );
    children.push(
      el(
        'div',
        { class: 'actions' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary btn-sm',
            onclick: () => {
              state.addingPlaceSegmentId = segment.id;
              state.editingPlaceId = null;
              state.importSegmentId = null;
              state.importPreview = null;
              pendingScrollSelector = '.place-form';
              clearMessages();
              render();
            },
          },
          '新增景點',
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-sm',
            onclick: () => {
              importParseSeq++;
              state.importSegmentId = segment.id;
              state.importPreview = null;
              state.importDraftText = '';
              state.addingPlaceSegmentId = null;
              state.editingPlaceId = null;
              clearMessages();
              render();
            },
          },
          '匯入景點',
        ),
        el(
          'button',
          { type: 'button', class: 'btn btn-sm', onclick: () => void handleSuggestion(segment.id) },
          '套用分群建議',
        ),
      ),
    );

    const searchValue = state.placeSearch?.segmentId === segment.id ? state.placeSearch.query : '';
    const searchInput = el('input', {
      type: 'text',
      name: 'osmQuery',
      value: searchValue,
      placeholder: '用 OSM（Nominatim）搜尋景點，例如：淺草寺',
    });
    children.push(
      el(
        'form',
        {
          class: 'search-row',
          onsubmit: (ev) => {
            ev.preventDefault();
            void runNominatimSearch(segment.id, searchInput.value);
          },
        },
        searchInput,
        el('button', { type: 'submit', class: 'btn btn-sm' }, 'OSM 搜尋'),
      ),
    );
    children.push(
      el('p', { class: 'field-hint' }, '按下搜尋才會送出 Nominatim 請求；查無結果或不可用時會自動以 Photon／ArcGIS 加強搜尋（民宿等商家較容易找到）。同名地點會優先顯示目前段區域、其他區域標為參考；仍找不到時提供鄰近參照座標。兩次搜尋至少間隔 1.1 秒，結果會快取。'),
    );
    if (state.placeSearch?.segmentId === segment.id) children.push(renderSearchResults(segment));
    if (state.importSegmentId === segment.id) children.push(renderImportPanel(segment));
    if (state.addingPlaceSegmentId === segment.id) {
      children.push(renderPlaceForm(trip, segment, null));
    } else if (state.editingPlaceId !== null) {
      const editing = segment.places.find((p) => p.id === state.editingPlaceId);
      if (editing) children.push(renderPlaceForm(trip, segment, editing));
    }

    children.push(el('div', { class: 'map-box', dataset: { mapSegment: segment.id } }));
    const selectedIds = new Set(validPlaceSelection(segment));
    const tagFilter = renderTagFilter(segment);
    if (tagFilter) children.push(tagFilter);
    const batchBar = renderBatchTagBar(trip, segment, selectedIds);
    if (batchBar) children.push(batchBar);
    for (const date of dates) children.push(renderDayBox(trip, segment, date, selectedIds, placeTimes));
    children.push(renderCandidatePool(trip, segment, selectedIds));

    return el('article', { class: 'card place-card', dataset: { placeCard: segment.id } }, ...children);
  }

  /** 目前有效的標籤篩選：若該標籤已不存在於段內（景點改標籤／刪除）視同全部 */
  function activeTagFor(segment: Segment): string | null {
    const tag = state.placeTagFilters[segment.id] ?? null;
    if (!tag) return null;
    return collectPlaceTags(segment.places).includes(tag) ? tag : null;
  }

  /** 該段目前有效選取：只保留仍存在於 segment.places 的 id（排除已刪除殘留） */
  function validPlaceSelection(segment: Segment): string[] {
    const ids = new Set(segment.places.map((p) => p.id));
    return (state.placeSelections[segment.id] ?? []).filter((id) => ids.has(id));
  }

  function placeSelectCheckbox(segment: Segment, place: Place, selectedIds: Set<string>): HTMLElement {
    const selector = `[data-place-select="${place.id}"]`;
    return el('input', {
      type: 'checkbox',
      class: 'place-select',
      'aria-label': `選取 ${place.name}（${place.assignedDate ?? '候選池'}）`,
      checked: selectedIds.has(place.id),
      dataset: { placeSelect: place.id },
      onchange: (ev) => {
        const checked = (ev.target as HTMLInputElement).checked;
        const current = state.placeSelections[segment.id] ?? [];
        state.placeSelections[segment.id] = checked
          ? (current.includes(place.id) ? current : [...current, place.id])
          : current.filter((id) => id !== place.id);
        render();
        // 重建 DOM 後把焦點還給同一核取方塊，避免鍵盤連續勾選時焦點掉回 body
        root.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
      },
    });
  }

  /** 批次標籤列：有效選取 ≥ 1 才顯示；放在標籤篩選列之後、每日清單之前 */
  function renderBatchTagBar(trip: Trip, segment: Segment, selectedIds: Set<string>): HTMLElement | null {
    if (selectedIds.size === 0) return null;
    const commonSet = new Set<string>(COMMON_PLACE_TAGS);
    const customTags = collectPlaceTags(segment.places)
      .filter((tag) => !commonSet.has(tag))
      .sort((a, b) => a.localeCompare(b));
    const datalistId = `batch-tag-list-${segment.id}`;
    const value = state.batchTagTexts[segment.id] ?? '';
    const input = el('input', {
      type: 'text',
      name: 'batchTags',
      class: 'batch-tags-input',
      placeholder: '批次標籤，逗號分隔（例：美食, 購物）',
      list: datalistId,
      value,
      oninput: (ev) => {
        state.batchTagTexts[segment.id] = (ev.target as HTMLInputElement).value;
      },
    });
    const action = (label: string, mode: 'add' | 'remove'): HTMLElement =>
      el(
        'button',
        {
          type: 'button',
          class: 'btn btn-sm',
          'aria-label': `${label}（作用於已選取景點）`,
          onclick: () => void handleBatchTag(segment.id, mode),
        },
        label,
      );
    const clear = el(
      'button',
      {
        type: 'button',
        class: 'btn btn-sm btn-ghost',
        onclick: () => {
          state.placeSelections[segment.id] = [];
          state.batchTagTexts[segment.id] = '';
          render();
        },
      },
      '清除選取',
    );
    const dates = segmentScheduleDates(trip, segment);
    const assignSelect = el(
      'select',
      {
        name: 'batchAssignDate',
        class: 'batch-assign-select',
        'aria-label': '批次分配所選景點到日期',
        onchange: (ev) => {
          const date = (ev.target as HTMLSelectElement).value;
          if (date !== '') void handleBatchAssign(segment.id, date);
        },
      },
      el('option', { value: '', selected: true }, '批次分配到…'),
      ...dates.map((date) =>
        el(
          'option',
          { value: date },
          `${date}（週${weekdayLabel(date)}）${segment.dayTrips.some((d) => d.date === date) ? ' 當日往返' : ''}`,
        ),
      ),
    );
    const secondary = (label: string, ariaLabel: string, onclick: () => void): HTMLElement =>
      el('button', { type: 'button', class: 'btn btn-sm', 'aria-label': ariaLabel, onclick }, label);
    return el(
      'div',
      { class: 'batch-tag-bar', role: 'group', 'aria-label': '批次編輯已選景點' },
      el('span', { class: 'batch-count' }, `已選取 ${selectedIds.size} 個景點`),
      input,
      el('datalist', { id: datalistId }, ...COMMON_PLACE_TAGS.map((tag) => el('option', { value: tag })), ...customTags.map((tag) => el('option', { value: tag }))),
      el(
        'div',
        { class: 'batch-actions-row' },
        action('加入標籤', 'add'),
        action('移除標籤', 'remove'),
        clear,
      ),
      el(
        'div',
        { class: 'batch-actions-row' },
        assignSelect,
        secondary('移回候選池', '移回候選池（作用於已選取景點）', () => void handleBatchMoveToPool(segment.id)),
        secondary('刪除所選', '刪除所選景點', () => void handleBatchDelete(segment.id)),
      ),
    );
  }

  async function handleBatchAssign(segmentId: string, date: string): Promise<void> {
    const trip = currentTrip();
    if (!trip) return;
    const segment = trip.segments.find((s) => s.id === segmentId);
    if (!segment) return;
    const selected = validPlaceSelection(segment);
    if (selected.length === 0) {
      state.error = '請先選取景點';
      render();
      return;
    }
    try {
      const { trip: updated, changed } = assignPlacesToDate(trip, selected, date);
      if (changed > 0) {
        await saveTripUpdate(updated, `已將 ${changed} 個景點分配到 ${date}`, () => {
          state.placeSelections[segmentId] = [];
          state.batchTagTexts[segmentId] = '';
        });
      } else {
        state.error = null;
        state.notice = `沒有變更（所選景點已在 ${date}）`;
        render();
      }
    } catch (error) {
      state.error = errorMessage(error);
      render();
    }
  }

  async function handleBatchMoveToPool(segmentId: string): Promise<void> {
    const trip = currentTrip();
    if (!trip) return;
    const segment = trip.segments.find((s) => s.id === segmentId);
    if (!segment) return;
    const selected = validPlaceSelection(segment);
    if (selected.length === 0) {
      state.error = '請先選取景點';
      render();
      return;
    }
    try {
      const { trip: updated, changed } = assignPlacesToDate(trip, selected, null);
      if (changed > 0) {
        await saveTripUpdate(updated, `已將 ${changed} 個景點移回候選池`, () => {
          state.placeSelections[segmentId] = [];
          state.batchTagTexts[segmentId] = '';
        });
      } else {
        state.error = null;
        state.notice = '沒有變更（所選景點已在候選池）';
        render();
      }
    } catch (error) {
      state.error = errorMessage(error);
      render();
    }
  }

  async function handleBatchDelete(segmentId: string): Promise<void> {
    const trip = currentTrip();
    if (!trip) return;
    const segment = trip.segments.find((s) => s.id === segmentId);
    if (!segment) return;
    const selected = validPlaceSelection(segment);
    if (selected.length === 0) {
      state.error = '請先選取景點';
      render();
      return;
    }
    const names = selected.map((id) => segment.places.find((p) => p.id === id)?.name ?? '').filter(Boolean);
    const preview = names.slice(0, 6).join('、') + (names.length > 6 ? '…' : '');
    if (!window.confirm(`確定刪除所選 ${selected.length} 個景點？\n${preview}\n此動作無法復原。`)) return;
    try {
      const { trip: updated, removed } = removePlaces(trip, selected);
      if (removed > 0) {
        await saveTripUpdate(updated, `已刪除 ${removed} 個景點`, () => {
          state.placeSelections[segmentId] = [];
          state.batchTagTexts[segmentId] = '';
        });
      } else {
        state.error = null;
        state.notice = '沒有變更（沒有可刪除的景點）';
        render();
      }
    } catch (error) {
      state.error = errorMessage(error);
      render();
    }
  }

  async function handleBatchTag(segmentId: string, mode: 'add' | 'remove'): Promise<void> {
    const trip = currentTrip();
    if (!trip) return;
    const segment = trip.segments.find((s) => s.id === segmentId);
    if (!segment) return;
    const selected = validPlaceSelection(segment);
    if (selected.length === 0) {
      state.error = '請先選取景點';
      render();
      return;
    }
    const tagsText = state.batchTagTexts[segmentId] ?? '';
    try {
      const { trip: updated, changed } = applyTagsToPlaces(trip, selected, tagsText, mode);
      const parsed = parseTagsText(tagsText);
      if (changed > 0) {
        const notice =
          mode === 'add'
            ? `已為 ${changed} 個景點加入標籤：${parsed.join('、')}`
            : `已從 ${changed} 個景點移除標籤：${parsed.join('、')}`;
        await saveTripUpdate(updated, notice, () => {
          // 寫入成功後才清空選取與草稿；存檔失敗保留讓使用者重試
          state.placeSelections[segmentId] = [];
          state.batchTagTexts[segmentId] = '';
        });
      } else {
        state.error = null;
        state.notice = mode === 'add' ? '沒有變更（所選景點已含這些標籤）' : '沒有變更（所選景點沒有這些標籤）';
        render();
      }
    } catch (error) {
      state.error = errorMessage(error);
      render();
    }
  }

  /** 段卡片標籤篩選列：全部＋該段（含候選池）出現過的標籤；點擊切換、同標籤再點回全部 */
  function renderTagFilter(segment: Segment): HTMLElement | null {
    const tags = collectPlaceTags(segment.places);
    if (tags.length === 0) return null;
    const active = activeTagFor(segment);
    const counts = new Map<string, number>();
    for (const place of segment.places) {
      for (const tag of normalizeTags(place.tags ?? [])) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    const makeButton = (label: string, tag: string | null): HTMLElement =>
      el(
        'button',
        {
          type: 'button',
          class: 'btn btn-sm tag-filter-btn' + (active === tag ? ' is-active' : ''),
          'aria-pressed': active === tag ? 'true' : 'false',
          onclick: () => {
            const next = active === tag ? null : tag;
            // 只在篩選實際改變時清空選取；本來就沒有篩選時按「全部」不應誤清
            if (next !== active) state.placeSelections[segment.id] = [];
            state.placeTagFilters[segment.id] = next;
            render();
          },
        },
        label,
      );
    const box = el(
      'div',
      { class: 'tag-filter', role: 'group', 'aria-label': '景點標籤篩選' },
      makeButton('全部', null),
      ...tags.map((tag) => makeButton(`${tag} ${counts.get(tag) ?? 0}`, tag)),
    );
    if (active) {
      box.append(
        el('p', { class: 'field-hint' }, '標籤篩選中：排序與拖曳暫停，切回「全部」即可調整。'),
      );
    }
    return box;
  }

  function renderDayBox(
    trip: Trip,
    segment: Segment,
    date: string,
    selectedIds: Set<string>,
    placeTimes: Map<string, { arrivalMinutes: number | null; leaveMinutes: number | null }>,
  ): HTMLElement {
    const dayTrip = segment.dayTrips.find((d) => d.date === date);
    const activeTag = activeTagFor(segment);
    const allAssigned = segment.places
      .filter((p) => p.assignedDate === date)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const assigned = activeTag ? filterPlacesByTag(allAssigned, activeTag) : allAssigned;
    const filterActive = activeTag !== null;

    const box = el(
      'div',
      { class: 'day-box', dataset: { dayDate: date, daySegment: segment.id } },
      el(
        'div',
        { class: 'day-head' },
        el('strong', {}, `${date}（週${weekdayLabel(date)}）`),
        dayTrip ? el('span', { class: 'badge badge-draft' }, `當日往返：${dayTrip.centerName}`) : null,
      ),
    );
    if (dayTrip) {
      box.append(
        el(
          'p',
          { class: 'meta' },
          `${DAYTRIP_MODE_LABELS[dayTrip.mode]}・中心參考半徑 ${radiusText(dayTrip.radiusKm)}・來回交通 ${
            dayTrip.roundTripMinutes !== null && dayTrip.roundTripMinutes !== undefined
              ? `${dayTrip.roundTripMinutes} 分鐘`
              : '未填'
          }${dayTrip.notes ? `・${dayTrip.notes}` : ''}`,
        ),
      );
    }
    box.append(
      el(
        'div',
        { class: 'actions' },
        dayTrip
          ? el(
              'button',
              {
                type: 'button',
                class: 'btn btn-sm',
                onclick: () => {
                  state.dayTripForm = { segmentId: segment.id, date, dayTripId: dayTrip.id };
                  state.addingPlaceSegmentId = null;
                  state.editingPlaceId = null;
                  clearMessages();
                  render();
                },
              },
              '編輯當日往返',
            )
          : null,
        dayTrip
          ? el(
              'button',
              {
                type: 'button',
                class: 'btn btn-ghost btn-sm',
                onclick: () => void handleRemoveDayTrip(segment.id, date),
              },
              '移除當日往返',
            )
          : el(
              'button',
              {
                type: 'button',
                class: 'btn btn-sm',
                onclick: () => {
                  state.dayTripForm = { segmentId: segment.id, date };
                  state.addingPlaceSegmentId = null;
                  state.editingPlaceId = null;
                  clearMessages();
                  render();
                },
              },
              '設為當日往返日',
            ),
      ),
    );
    if (state.dayTripForm?.segmentId === segment.id && state.dayTripForm.date === date) {
      const editingDayTrip = state.dayTripForm.dayTripId
        ? (segment.dayTrips.find((d) => d.id === state.dayTripForm!.dayTripId) ?? null)
        : null;
      box.append(renderDayTripForm(trip, segment, date, editingDayTrip));
    }

    const dropZone = el('div', {
      class: 'day-drop-zone',
      dataset: { dropZone: 'day', date, segmentId: segment.id },
    });
    if (allAssigned.length === 0) {
      dropZone.append(el('p', { class: 'meta day-drop-hint' }, '拖曳到這裡安排景點'));
    } else if (assigned.length === 0) {
      dropZone.append(el('p', { class: 'meta day-drop-hint' }, `無符合「${activeTag}」標籤的景點`));
    } else {
      const list = el('ol', { class: 'assigned-list' });
      for (const place of assigned) {
        const nearAnchor = nearestDayAnchor(trip, segment, date, place.coord);
        const anchorPrefix = nearAnchor
          ? nearAnchor.anchor.kind === 'dayTrip'
            ? '中心點'
            : nearAnchor.anchor.kind === 'previous-lodging'
              ? '前日住宿'
              : '住宿'
          : '';
        const distanceText = nearAnchor
          ? `距${anchorPrefix} ${nearAnchor.distanceKm.toFixed(2)} km`
          : '無中心點';
        const stayText =
          typeof place.stayMinutes === 'number' ? `停留 ${place.stayMinutes} 分` : '停留時間未填';
        const timeInfo = placeTimes.get(place.id);
        const timeText =
          timeInfo && timeInfo.arrivalMinutes !== null
            ? `${formatMinutes(timeInfo.arrivalMinutes)}${
                timeInfo.leaveMinutes !== null ? `～${formatMinutes(timeInfo.leaveMinutes)}` : ' 起'
              }（預估）`
            : '預估時間未定';
        list.append(
          el(
            'li',
            { class: 'assigned-item', dataset: { dragItem: 'true', dragId: place.id } },
            placeSelectCheckbox(segment, place, selectedIds),
            el(
              'button',
              {
                type: 'button',
                class: 'drag-handle',
                tabindex: -1,
                disabled: filterActive,
                'aria-label': `拖曳排序：${place.name}`,
                title: '拖曳調整順序或移到其他日期（鍵盤請用 ↑／↓ 按鈕）',
                onpointerdown: (ev) => startDrag(ev, place, segment.id),
              },
              '⠿',
            ),
            el(
              'div',
              { class: 'assigned-info' },
              el('strong', {}, `${place.order ?? ''}. ${place.name}`),
              place.mustVisit ? el('span', { class: 'tag' }, '★ 必去') : null,
              renderTagChips(place.tags ?? []),
              el('span', { class: 'meta' }, `${timeText}・${distanceText}・${stayText}`),
            ),
            el(
              'div',
              { class: 'row-actions' },
              el(
                'button',
                {
                  type: 'button',
                  class: 'btn btn-sm',
                  title: '上移',
                  disabled: filterActive,
                  onclick: () => void handleReorder(place.id, -1),
                },
                '↑',
              ),
              el(
                'button',
                {
                  type: 'button',
                  class: 'btn btn-sm',
                  title: '下移',
                  disabled: filterActive,
                  onclick: () => void handleReorder(place.id, 1),
                },
                '↓',
              ),
              el(
                'button',
                {
                  type: 'button',
                  class: 'btn btn-sm',
                  onclick: () => {
                    state.editingPlaceId = place.id;
                    state.addingPlaceSegmentId = null;
                    pendingScrollSelector = '.place-form';
                    clearMessages();
                    render();
                  },
                },
                '編輯',
              ),
              el(
                'button',
                {
                  type: 'button',
                  class: 'btn btn-sm btn-ghost',
                  onclick: () => void handleAssign(place.id, null),
                },
                '移回候選池',
              ),
            ),
          ),
        );
      }
      dropZone.append(list);
    }
    box.append(dropZone);
    return box;
  }

  function renderCandidatePool(
    trip: Trip,
    segment: Segment,
    selectedIds: Set<string>,
  ): HTMLElement {
    const activeTag = activeTagFor(segment);
    const filterActive = activeTag !== null;
    const unassigned = segment.places.filter((p) => p.assignedDate === null);
    const visible = activeTag ? filterPlacesByTag(unassigned, activeTag) : unassigned;
    const box = el('div', {
      class: 'pool-box',
      dataset: { dropZone: 'pool', segmentId: segment.id },
    }, el('h4', {}, `候選池（未分配 ${unassigned.length}）`));
    if (unassigned.length === 0) {
      box.append(el('p', { class: 'meta' }, '候選池目前沒有未分配景點。'));
      return box;
    }
    if (visible.length === 0) {
      box.append(el('p', { class: 'meta' }, `無符合「${activeTag}」標籤的景點`));
      return box;
    }
    const dates = segmentScheduleDates(trip, segment);
    for (const place of visible) {
      const lodgingDistance = distanceToAnchor(segment, null, place.coord);
      const suggested = suggestDayForPlace(trip, segment, place.coord);
      const info: string[] = [];
      info.push(lodgingDistance === null ? '距住宿：無法計算' : `距住宿 ${lodgingDistance.toFixed(2)} km`);
      if (suggested) {
        info.push(
          `最近中心：${suggested.date}（${suggested.label}，${suggested.distanceKm.toFixed(2)} km）`,
        );
      }
      const select = el(
        'select',
        {
          name: `assign-${place.id}`,
          'aria-label': `分配 ${place.name} 到日期`,
          onchange: (ev) => {
            const value = (ev.target as HTMLSelectElement).value;
            if (value !== '') void handleAssign(place.id, value);
          },
        },
        el('option', { value: '', selected: true }, '分配到…'),
        ...dates.map((date) =>
          el(
            'option',
            { value: date },
            `${date}（週${weekdayLabel(date)}）${segment.dayTrips.some((d) => d.date === date) ? ' 當日往返' : ''}`,
          ),
        ),
      );
      box.append(
        el(
          'div',
          { class: 'pool-item', dataset: { dragItem: 'true', dragId: place.id } },
          placeSelectCheckbox(segment, place, selectedIds),
          el(
            'button',
            {
              type: 'button',
              class: 'drag-handle',
              tabindex: -1,
              disabled: filterActive,
              'aria-label': `拖曳「${place.name}」到日期清單`,
              title: '拖到日期清單以安排景點（鍵盤請用「分配到…」選單）',
              onpointerdown: (ev) => startDrag(ev, place, segment.id),
            },
            '⠿',
          ),
          el(
            'div',
            { class: 'assigned-info' },
            el('strong', {}, place.name),
            place.mustVisit ? el('span', { class: 'tag' }, '★ 必去') : null,
            renderTagChips(place.tags ?? []),
            el('span', { class: 'meta' }, `座標 ${place.coord.lat}, ${place.coord.lng}`),
            el('span', { class: 'meta' }, info.join('・')),
            el(
              'span',
              { class: 'meta' },
              typeof place.stayMinutes === 'number' ? `停留 ${place.stayMinutes} 分` : '停留時間未填',
            ),
          ),
          el(
            'div',
            { class: 'row-actions' },
            select,
            el(
              'button',
              {
                type: 'button',
                class: 'btn btn-sm',
                onclick: () => {
                  state.editingPlaceId = place.id;
                  state.addingPlaceSegmentId = null;
                  state.importSegmentId = null;
                  state.importPreview = null;
                  pendingScrollSelector = '.place-form';
                  clearMessages();
                  render();
                },
              },
              '編輯',
            ),
            el(
              'button',
              { type: 'button', class: 'btn btn-sm btn-ghost', onclick: () => void handleDeletePlace(place) },
              '刪除',
            ),
          ),
        ),
      );
    }
    return box;
  }

  function renderPlaceForm(trip: Trip, segment: Segment, place: Place | null): HTMLElement {
    const errBox = el('div', { class: 'banner banner-error', hidden: true, role: 'alert' });
    const field = (label: string, control: HTMLElement, hint?: string): HTMLElement =>
      el(
        'label',
        { class: 'field' },
        el('span', { class: 'field-label' }, label),
        control,
        hint ? el('span', { class: 'field-hint' }, hint) : null,
      );
    const textInput = (name: string, value: string, extra: ElProps = {}): HTMLElement =>
      el('input', { type: 'text', name, value, ...extra });
    const numberInput = (name: string, value: string, extra: ElProps = {}): HTMLElement =>
      el('input', { type: 'number', name, value, ...extra });

    // 類型標籤：文字欄位為表單值來源，其下附建議 chips（點擊不重建表單，直接改 input.value）
    const tagsInput = el('input', {
      type: 'text',
      id: `place-tags-${place?.id ?? 'new'}`,
      name: 'tags',
      value: (place?.tags ?? []).join(', '),
      placeholder: '寺廟, 夜市',
    });
    const tagSuggestions = el('div', { class: 'tag-suggestions' });
    const usedTags = normalizeTags(
      trip.segments.flatMap((s) => s.places).flatMap((p) => p.tags ?? []),
    );
    const commonSet = new Set<string>(COMMON_PLACE_TAGS);
    const customTags = usedTags
      .filter((tag) => !commonSet.has(tag))
      .sort((a, b) => a.localeCompare(b));
    const suggestionPool = [...COMMON_PLACE_TAGS, ...customTags];
    const renderTagSuggestions = (): void => {
      const value = tagsInput.value;
      const current = parseTagsText(value);
      const lastSep = Math.max(value.lastIndexOf(','), value.lastIndexOf('，'), value.lastIndexOf('、'));
      const partial = value.slice(lastSep + 1).trim();
      tagSuggestions.replaceChildren();
      if (partial === '') {
        for (const tag of suggestionPool) {
          const active = current.includes(tag);
          tagSuggestions.append(
            el(
              'button',
              {
                type: 'button',
                class: 'tag-suggestion' + (active ? ' is-active' : ''),
                'aria-label': `${active ? '移除' : '加入'}標籤 ${tag}`,
                'aria-pressed': active ? 'true' : 'false',
                onclick: () => {
                  const next = active ? current.filter((t) => t !== tag) : [...current, tag];
                  tagsInput.value = formatTagsText(next);
                  tagsInput.focus();
                  renderTagSuggestions();
                },
              },
              tag,
            ),
          );
        }
        return;
      }
      const lower = partial.toLowerCase();
      const candidates = suggestionPool
        .filter((tag) => tag.toLowerCase().includes(lower))
        .sort((a, b) => {
          const ap = a.toLowerCase().startsWith(lower) ? 0 : 1;
          const bp = b.toLowerCase().startsWith(lower) ? 0 : 1;
          if (ap !== bp) return ap - bp;
          return suggestionPool.indexOf(a) - suggestionPool.indexOf(b);
        })
        .slice(0, 9);
      if (candidates.length === 0) {
        tagSuggestions.append(
          el('span', { class: 'field-hint' }, '沒有符合的建議，可直接輸入自訂標籤並以逗號分隔'),
        );
        return;
      }
      for (const tag of candidates) {
        tagSuggestions.append(
          el(
            'button',
            {
              type: 'button',
              class: 'tag-suggestion',
              'aria-label': `選取標籤 ${tag}`,
              onclick: () => {
                tagsInput.value = completeTagToken(value, tag);
                tagsInput.focus();
                renderTagSuggestions();
              },
            },
            tag,
          ),
        );
      }
    };
    tagsInput.addEventListener('input', renderTagSuggestions);
    renderTagSuggestions();
    const tagsFieldId = `place-tags-${place?.id ?? 'new'}`;
    const tagsField = el(
      'div',
      { class: 'field' },
      el('label', { class: 'field-label', for: tagsFieldId }, '類型標籤（逗號分隔）'),
      tagsInput,
      el(
        'span',
        { class: 'field-hint' },
        '可從建議點選或自行輸入，逗號分隔；OSM 搜尋與 AI 匯入會自動代入推測標籤',
      ),
      tagSuggestions,
    );

    const coordSearchBox = createCoordinateSearchBox({
      placeholder: '搜尋景點帶入名稱與座標（例如：淺草寺）',
      search: (query) =>
        getNominatimClient().search(query, {
          region: segment.destinationName,
          near: segment.lodging?.coord,
        }),
      onPick: (result) => {
        const nameInput = form.querySelector<HTMLInputElement>('[name="name"]');
        const latInput = form.querySelector<HTMLInputElement>('[name="lat"]');
        const lngInput = form.querySelector<HTMLInputElement>('[name="lng"]');
        if (!nameInput || !latInput || !lngInput) return;
        const picked = applyPlaceSearchPick(
          { name: nameInput.value, lat: latInput.value, lng: lngInput.value },
          result,
        );
        nameInput.value = picked.name;
        latInput.value = picked.lat;
        lngInput.value = picked.lng;
      },
    });

    const form = el(
      'form',
      {
        class: 'form place-form',
        dataset: { placeForm: place?.id ?? 'new' },
        onsubmit: (ev) => {
          ev.preventDefault();
          errBox.hidden = true;
          const valueOf = (name: string): string =>
            form.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
              `[name="${name}"]`,
            )?.value ?? '';
          const input: PlaceFormInput = {
            name: valueOf('name').trim(),
            lat: valueOf('lat').trim(),
            lng: valueOf('lng').trim(),
            stayMinutes: valueOf('stayMinutes').trim(),
            mustVisit: form.querySelector<HTMLInputElement>('[name="mustVisit"]')?.checked ?? false,
            tags: valueOf('tags').trim(),
            ticketAmount: valueOf('ticketAmount').trim(),
            ticketCurrency: valueOf('ticketCurrency').trim(),
            openingHoursText: valueOf('openingHours').replace(/\r\n/g, '\n'),
            lastEntry: valueOf('lastEntry').trim(),
            earliestArrivalTime: valueOf('earliestArrivalTime').trim(),
            notes: valueOf('notes').trim(),
          };
          let updated: Trip;
          try {
            updated = buildPlaceUpsert(trip, segment.id, place?.id ?? null, input);
          } catch (error) {
            showErrors(errBox, [errorMessage(error)]);
            return;
          }
          const validation = validateExportFile(buildExportFile([updated]));
          if (!validation.ok) {
            showErrors(
              errBox,
              validation.errors.map((e) => e.replace(/^trips\[\d+\]\.?/, '')),
            );
            return;
          }
          void (async () => {
            try {
              await store.saveTrip(updated);
              state.trips = state.trips.map((t) => (t.id === updated.id ? updated : t));
              state.addingPlaceSegmentId = null;
              state.editingPlaceId = null;
              state.error = null;
              state.notice = place ? `已更新景點「${input.name}」` : `已新增景點「${input.name}」`;
              render();
            } catch (error) {
              showErrors(errBox, [errorMessage(error)]);
            }
          })();
        },
      },
      el('h4', {}, place ? `編輯景點：${place.name}` : `新增景點到「${segment.destinationName}」候選池`),
      el(
        'div',
        { class: 'coord-search-field' },
        el('span', { class: 'field-label' }, '用 OSM 搜尋景點帶入名稱與座標'),
        coordSearchBox,
      ),
      el(
        'div',
        { class: 'grid-2' },
        field('景點名稱', textInput('name', place?.name ?? '', { required: true })),
        tagsField,
      ),
      el(
        'div',
        { class: 'grid-2' },
        field(
          '緯度（十進位度數）',
          numberInput('lat', place ? String(place.coord.lat) : '', { step: 'any', placeholder: '35.7148', required: true }),
        ),
        field(
          '經度（十進位度數）',
          numberInput('lng', place ? String(place.coord.lng) : '', { step: 'any', placeholder: '139.7967', required: true }),
        ),
      ),
      el(
        'div',
        { class: 'grid-3' },
        field(
          '預計停留時間（分鐘）',
          numberInput('stayMinutes', place?.stayMinutes !== null && place?.stayMinutes !== undefined ? String(place.stayMinutes) : '', {
            min: '0',
            step: '5',
            placeholder: '未填',
          }),
        ),
        field(
          '門票（每人單價）',
          numberInput('ticketAmount', place?.ticketPrice ? String(place.ticketPrice.amount) : '', {
            min: '0',
            step: '0.01',
            placeholder: '免費／未填',
          }),
        ),
        field('門票幣別', textInput('ticketCurrency', place?.ticketPrice?.currency ?? trip.primaryCurrency, { maxlength: 3 })),
      ),
      el(
        'div',
        { class: 'grid-2' },
        field('最後入場時間', el('input', { type: 'time', name: 'lastEntry', value: place?.lastEntry ?? '' })),
        el(
          'label',
          { class: 'checkbox-field' },
          el('input', { type: 'checkbox', name: 'mustVisit', checked: place?.mustVisit ?? false }),
          el('span', {}, '標記為必去景點（建議分配優先）'),
        ),
      ),
      field(
        '最早抵達時間（選填）',
        el('input', { type: 'time', name: 'earliestArrivalTime', value: place?.earliestArrivalTime ?? '' }),
        '行程估算、C6 與 C9 不會早於此時間；AI 匯入可由「最早 11:30 以後抵達」自動帶入',
      ),
      field(
        '開放時間（選填）',
        el('textarea', {
          name: 'openingHours',
          rows: 3,
          value: formatOpeningHoursText(place?.openingHours),
          placeholder: 'mon-fri 09:00-21:00\nsat 09:00-12:00,13:00-17:00\nsun closed',
        }),
        '每行 <星期> <時段>：星期可用 mon、mon-fri、mon,wed,fri；公休寫 closed。未列出的星期視為未知（C6 不檢查）。',
      ),
      field('備註', el('textarea', { name: 'notes', rows: 2, value: place?.notes ?? '' })),
      el('p', { class: 'field-hint' }, '可用上方 OSM 搜尋直接加入候選池，再編輯這裡的停留時間與其他欄位。'),
      errBox,
      el(
        'div',
        { class: 'actions' },
        el('button', { type: 'submit', class: 'btn btn-primary' }, place ? '儲存變更' : '新增景點'),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost',
            onclick: () => {
              state.addingPlaceSegmentId = null;
              state.editingPlaceId = null;
              render();
            },
          },
          '取消',
        ),
      ),
    );
    return form;
  }

  function renderDayTripForm(
    trip: Trip,
    segment: Segment,
    date: string,
    editing: DayTrip | null = null,
  ): HTMLElement {
    const errBox = el('div', { class: 'banner banner-error', hidden: true, role: 'alert' });
    const field = (label: string, control: HTMLElement, hint?: string): HTMLElement =>
      el(
        'label',
        { class: 'field' },
        el('span', { class: 'field-label' }, label),
        control,
        hint ? el('span', { class: 'field-hint' }, hint) : null,
      );
    const textInput = (name: string, value: string, extra: ElProps = {}): HTMLElement =>
      el('input', { type: 'text', name, value, ...extra });
    const numberInput = (name: string, value: string, extra: ElProps = {}): HTMLElement =>
      el('input', { type: 'number', name, value, ...extra });
    const currentMode: DayTripMode = editing?.mode ?? 'train';
    const modeSelect = el(
      'select',
      { name: 'dtMode' },
      ...(['hsr', 'train', 'bus', 'metro', 'drive', 'other'] as DayTripMode[]).map((mode) =>
        el('option', { value: mode, selected: mode === currentMode }, DAYTRIP_MODE_LABELS[mode]),
      ),
    );

    const coordSearchBox = createCoordinateSearchBox({
      placeholder: '搜尋中心點（例如：鎌倉站）',
      search: (query) =>
        getNominatimClient().search(query, {
          region: segment.destinationName,
          near: segment.lodging?.coord,
        }),
      onPick: (result) => {
        const nameInput = form.querySelector<HTMLInputElement>('[name="dtCenterName"]');
        const latInput = form.querySelector<HTMLInputElement>('[name="dtCenterLat"]');
        const lngInput = form.querySelector<HTMLInputElement>('[name="dtCenterLng"]');
        if (!nameInput || !latInput || !lngInput) return;
        const picked = applyDayTripSearchPick(
          { centerName: nameInput.value, centerLat: latInput.value, centerLng: lngInput.value },
          result,
        );
        nameInput.value = picked.centerName;
        latInput.value = picked.centerLat;
        lngInput.value = picked.centerLng;
      },
    });

    const form = el(
      'form',
      {
        class: 'form daytrip-form',
        dataset: { daytripForm: `${segment.id}:${date}` },
        onsubmit: (ev) => {
          ev.preventDefault();
          errBox.hidden = true;
          const valueOf = (name: string): string =>
            form.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
              `[name="${name}"]`,
            )?.value.trim() ?? '';
          const input: DayTripFormInput = {
            date,
            mode: valueOf('dtMode') as DayTripMode,
            centerName: valueOf('dtCenterName'),
            centerLat: valueOf('dtCenterLat'),
            centerLng: valueOf('dtCenterLng'),
            radiusKm: valueOf('dtRadiusKm'),
            roundTripMinutes: valueOf('dtRoundTripMinutes'),
            notes: valueOf('dtNotes'),
          };
          let updated: Trip;
          try {
            updated = buildDayTripUpsert(trip, segment.id, input, new Date(), editing?.id);
          } catch (error) {
            showErrors(errBox, [errorMessage(error)]);
            return;
          }
          const validation = validateExportFile(buildExportFile([updated]));
          if (!validation.ok) {
            showErrors(
              errBox,
              validation.errors.map((e) => e.replace(/^trips\[\d+\]\.?/, '')),
            );
            return;
          }
          void (async () => {
            try {
              await store.saveTrip(updated);
              state.trips = state.trips.map((t) => (t.id === updated.id ? updated : t));
              state.dayTripForm = null;
              state.error = null;
              state.notice = editing
                ? `已更新 ${date} 的當日往返設定`
                : `已設定 ${date} 為當日往返日`;
              render();
            } catch (error) {
              showErrors(errBox, [errorMessage(error)]);
            }
          })();
        },
      },
      el('h5', {}, editing ? `編輯當日往返日：${date}` : `當日往返日設定：${date}`),
      el(
        'div',
        { class: 'coord-search-field' },
        el('span', { class: 'field-label' }, '用 OSM 搜尋中心點帶入名稱與座標'),
        coordSearchBox,
      ),
      el(
        'div',
        { class: 'grid-2' },
        field('主要交通方式', modeSelect),
        field(
          '目的地中心點名稱',
          textInput('dtCenterName', editing?.centerName ?? '', { placeholder: '例如：鎌倉站', required: true }),
        ),
        field(
          '中心點緯度',
          numberInput('dtCenterLat', editing ? String(editing.centerCoord.lat) : '', {
            step: 'any',
            placeholder: '35.3192',
            required: true,
          }),
        ),
        field(
          '中心點經度',
          numberInput('dtCenterLng', editing ? String(editing.centerCoord.lng) : '', {
            step: 'any',
            placeholder: '139.5504',
            required: true,
          }),
        ),
        field(
          '當日往返參考半徑（km，留空＝不限）',
          numberInput('dtRadiusKm', editing && editing.radiusKm != null ? String(editing.radiusKm) : '', {
            min: '0.1',
            step: '0.1',
            placeholder: '不限',
          }),
          '該天景點改以中心點為圓心檢查；留空表示不限，超出僅提醒。',
        ),
        field(
          '來回交通時間（分鐘，選填）',
          numberInput(
            'dtRoundTripMinutes',
            editing && editing.roundTripMinutes !== null && editing.roundTripMinutes !== undefined
              ? String(editing.roundTripMinutes)
              : '',
            { min: '0', step: '5', placeholder: '未填' },
          ),
          '未填時 C4 會發出警告並以 0 計。',
        ),
      ),
      field('備註', el('textarea', { name: 'dtNotes', rows: 2, value: editing?.notes ?? '' })),
      errBox,
      el(
        'div',
        { class: 'actions' },
        el('button', { type: 'submit', class: 'btn btn-primary btn-sm' }, '儲存當日往返設定'),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost btn-sm',
            onclick: () => {
              state.dayTripForm = null;
              render();
            },
          },
          '取消',
        ),
      ),
    );
    return form;
  }

  // ---------- 步驟 6：市區交通 ----------

  async function handleLegActual(placeId: string, field: ActualField, text: string): Promise<void> {
    const trip = currentTrip();
    if (!trip) return;
    try {
      const updated = buildLegActualUpdate(trip, placeId, field, text);
      await saveTripUpdate(
        updated,
        text.trim() === '' ? '已清除實填時間（改用粗估）' : '已更新實際搭乘時間（檢查將優先採用）',
      );
    } catch (error) {
      state.error = errorMessage(error);
      render();
    }
  }

  function renderTransitLeg(leg: TransitLeg): HTMLElement {
    const estimatedRounded = Math.round(leg.estimatedMinutes);
    const form = el(
      'form',
      {
        class: 'leg-actual-form',
        onsubmit: (ev) => {
          ev.preventDefault();
          const input = form.querySelector<HTMLInputElement>('[name="actualMinutes"]');
          void handleLegActual(leg.placeId, leg.field, input?.value ?? '');
        },
      },
      el('input', {
        type: 'number',
        name: 'actualMinutes',
        value: leg.actualMinutes !== null ? String(leg.actualMinutes) : '',
        min: '0',
        step: '1',
        placeholder: `粗估 ${estimatedRounded}`,
        'aria-label': `${leg.fromLabel} 到 ${leg.toLabel} 實際搭乘時間（分鐘）`,
      }),
      el('button', { type: 'submit', class: 'btn btn-sm' }, '儲存'),
      leg.actualMinutes !== null
        ? el(
            'button',
            {
              type: 'button',
              class: 'btn btn-sm btn-ghost',
              onclick: () => void handleLegActual(leg.placeId, leg.field, ''),
            },
            '清除',
          )
        : null,
    );

    return el(
      'div',
      { class: 'leg-item' },
      el(
        'div',
        { class: 'leg-head' },
        el('strong', {}, `${leg.fromLabel} → ${leg.toLabel}`),
        el(
          'span',
          { class: `badge ${leg.isEstimate ? 'badge-draft' : 'badge-done'}` },
          leg.isEstimate ? '估算（粗估）' : '實填',
        ),
      ),
      el(
        'p',
        { class: 'meta' },
        `直線 ${leg.distanceKm.toFixed(2)} km・粗估 ${estimatedRounded} 分鐘${
          leg.actualMinutes !== null
            ? `・實填 ${leg.actualMinutes} 分鐘（採用實填）`
            : '・未填實際時間（暫用粗估）'
        }`,
      ),
      el(
        'div',
        { class: 'leg-actions' },
        el(
          'a',
          { class: 'btn btn-sm', href: leg.mapsUrl, target: '_blank', rel: 'noopener noreferrer' },
          `${navigationProviderLabel(currentTrip()?.navigationProvider)} 路線`,
        ),
        form,
      ),
    );
  }

  function renderStep6(trip: Trip): HTMLElement {
    if (trip.segments.length === 0) {
      return el(
        'section',
        { class: 'card' },
        el('h2', {}, '步驟 6：市區交通'),
        el('p', {}, '此行程沒有段；單日行程目前不提供市區交通估算。請先到步驟 2 建立段。'),
      );
    }
    const intro = el(
      'div',
      { class: 'card' },
      el('h2', {}, '步驟 6：市區交通'),
      el(
        'p',
        { class: 'meta' },
        '只做提醒與粗估：以 OSM 座標直線距離換算，步行 4 km/h；超過 1.2 km 改以大眾運輸粗估 20 km/h + 候車緩衝 10 分鐘，皆為粗估參考值。填回實際搭乘時間後，C4／C6 優先採用實填值；未填則標示「估算」。捷運／地鐵優先為人工規劃原則，不自動計算路網。',
      ),
    );
    const cards = trip.segments.map((segment) => {
      const days = buildSegmentTransitDays(trip, segment.id);
      const card = el(
        'article',
        { class: 'card transit-card' },
        el(
          'div',
          { class: 'transfer-head' },
          el('div', {}, el('span', { class: 'tag' }, '市區交通'), el('h3', {}, segment.destinationName)),
          el('span', { class: 'meta' }, `${segment.startDate} ～ ${segment.endDate}`),
        ),
      );
      const daysWithLegs = days.filter((day) => day.legs.length > 0);
      if (daysWithLegs.length === 0) {
        card.append(el('p', { class: 'meta' }, '尚未安排任何景點；請先到步驟 5 分配景點。'));
        return card;
      }
      for (const day of daysWithLegs) {
        const dayTrip = segment.dayTrips.find((d) => d.date === day.date);
        const box = el(
          'div',
          { class: 'day-box' },
          el(
            'div',
            { class: 'day-head' },
            el('strong', {}, `${day.date}（週${weekdayLabel(day.date)}）`),
            dayTrip
              ? el('span', { class: 'badge badge-draft' }, `當日往返中心：${dayTrip.centerName}`)
              : null,
            day.summary
              ? el(
                  'span',
                  { class: 'meta' },
                  `交通合計約 ${Math.round(day.summary.totalMinutes)} 分鐘${
                    day.summary.estimateCount > 0
                      ? `（${day.summary.estimateCount} 段估算）`
                      : '（全部實填）'
                  }`,
                )
              : null,
          ),
        );
        for (const leg of day.legs) box.append(renderTransitLeg(leg));
        card.append(box);
      }
      return card;
    });
    return el('section', { class: 'step-section' }, intro, ...cards);
  }

  // ---------- 步驟 8：總覽與定案 ----------

  function renderStep8(trip: Trip): HTMLElement {
    const days = buildItineraryDays(trip);
    const provider = normalizeNavigationProvider(trip.navigationProvider);
    const navLabel = navigationProviderLabel(provider);
    const overview = el('div', { class: 'card print-area overview-card' });
    overview.append(el('h2', { class: 'print-title' }, trip.name));
    overview.append(
      el(
        'p',
        { class: 'meta' },
        `${trip.startDate} ～ ${trip.endDate}・${trip.origin.name} 出發・${trip.travelers} 人・主要幣別 ${trip.primaryCurrency}`,
      ),
    );

    if (trip.transfers.length > 0) {
      overview.append(el('h3', {}, '城市間交通'));
      const transferList = el('ul', { class: 'detail-list itinerary-list' });
      for (const transfer of trip.transfers) {
        const title = `${TRANSFER_NODE_LABELS[transfer.nodeType]}：${transfer.originName} → ${transfer.destinationName}${
          transfer.mode ? `（${TRANSFER_MODE_LABELS[transfer.mode]}）` : '（草稿）'
        }`;
        const bits: string[] = [
          `${transfer.departure ? transfer.departure.replace('T', ' ') : '未填'}（${transfer.originTimezone}）→ ${
            transfer.arrival ? transfer.arrival.replace('T', ' ') : '未填'
          }（${transfer.destinationTimezone}）`,
        ];
        if (transfer.serviceNumber) bits.push(`班次 ${transfer.serviceNumber}`);
        if (transfer.originStation || transfer.destinationStation) {
          bits.push(`${transfer.originStation || '未填'} → ${transfer.destinationStation || '未填'}`);
        }
        if (transfer.price) bits.push(`${transfer.price.amount} ${transfer.price.currency}`);
        if (transfer.bookingRef) bits.push(`訂位代號 ${transfer.bookingRef}`);
        const originQuery = (transfer.originStation || transfer.originName).trim();
        const destinationQuery = (transfer.destinationStation || transfer.destinationName).trim();
        transferList.append(
          el(
            'li',
            {},
            el('strong', {}, title),
            el('div', { class: 'meta' }, bits.join('・')),
            transfer.notes ? el('div', { class: 'meta' }, `備註：${transfer.notes}`) : null,
            el(
              'div',
              { class: 'meta' },
              `${navLabel} 導航：`,
              ...(originQuery !== '' && destinationQuery !== ''
                ? [
                    el(
                      'a',
                      { href: navigationQueryUrl(provider, originQuery), target: '_blank', rel: 'noopener noreferrer' },
                      `出發（${originQuery}）`,
                    ),
                    '・',
                    el(
                      'a',
                      { href: navigationQueryUrl(provider, destinationQuery), target: '_blank', rel: 'noopener noreferrer' },
                      `抵達（${destinationQuery}）`,
                    ),
                  ]
                : originQuery !== ''
                  ? [
                      el(
                        'a',
                        { href: navigationQueryUrl(provider, originQuery), target: '_blank', rel: 'noopener noreferrer' },
                        `出發（${originQuery}）`,
                      ),
                    ]
                  : destinationQuery !== ''
                    ? [
                        el(
                          'a',
                          { href: navigationQueryUrl(provider, destinationQuery), target: '_blank', rel: 'noopener noreferrer' },
                          `抵達（${destinationQuery}）`,
                        ),
                      ]
                    : []),
            ),
          ),
        );
      }
      overview.append(transferList);
    }

    const assignedPlaces = days.flatMap((day) => day.places.map((item) => item.place));
    const overviewTags = collectPlaceTags(assignedPlaces);
    const activeOverviewTag =
      state.overviewTagFilter !== null && overviewTags.includes(state.overviewTagFilter)
        ? state.overviewTagFilter
        : null;
    if (overviewTags.length > 0) {
      const counts = new Map<string, number>();
      for (const place of assignedPlaces) {
        for (const tag of normalizeTags(place.tags ?? [])) counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
      const makeFilterButton = (label: string, tag: string | null): HTMLElement =>
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-sm tag-filter-btn' + (activeOverviewTag === tag ? ' is-active' : ''),
            'aria-pressed': activeOverviewTag === tag ? 'true' : 'false',
            onclick: () => {
              state.overviewTagFilter = activeOverviewTag === tag ? null : tag;
              render();
            },
          },
          label,
        );
      const filterBar = el(
        'div',
        {
          class: 'tag-filter overview-tag-filter no-print',
          role: 'group',
          'aria-label': '總覽標籤篩選',
        },
        makeFilterButton('全部', null),
        ...overviewTags.map((tag) => makeFilterButton(`${tag} ${counts.get(tag) ?? 0}`, tag)),
      );
      if (activeOverviewTag) {
        filterBar.append(
          el(
            'p',
            { class: 'field-hint' },
            '標籤篩選中：僅列出符合的景點（不顯示市區交通路段）；Markdown／ICS 匯出仍包含全部景點。',
          ),
        );
      }
      overview.append(filterBar);
    }

    overview.append(el('h3', {}, '每日行程'));
    if (activeOverviewTag) {
      overview.append(
        el(
          'p',
          { class: 'meta print-only' },
          `（列印內容僅含「${activeOverviewTag}」標籤的景點；完整行程請見 Markdown／ICS 匯出或切回全部）`,
        ),
      );
    }
    if (days.length === 0) overview.append(el('p', { class: 'meta' }, '此行程尚無排程日。'));
    for (const day of days) {
      const visiblePlaces = activeOverviewTag
        ? day.places.filter((item) => normalizeTags(item.place.tags ?? []).includes(activeOverviewTag))
        : day.places;
      const dayBox = el(
        'div',
        { class: 'itinerary-day' },
        el('h4', {}, `${day.date}（週${day.weekday}）・${day.segment.destinationName}`),
      );
      if (day.dayTrip) {
        dayBox.append(
          el(
            'p',
            { class: 'meta' },
            `當日往返：${day.dayTrip.centerName}（${DAYTRIP_MODE_LABELS[day.dayTrip.mode]}，半徑 ${radiusText(day.dayTrip.radiusKm)}${
              typeof day.dayTrip.roundTripMinutes === 'number'
                ? `，來回交通 ${day.dayTrip.roundTripMinutes} 分鐘`
                : ''
            }）`,
          ),
        );
      }
      if (day.places.length === 0) {
        dayBox.append(el('p', { class: 'meta' }, '本日未安排景點'));
      } else if (visiblePlaces.length === 0) {
        dayBox.append(el('p', { class: 'meta' }, `本日無符合「${activeOverviewTag}」標籤的景點`));
      } else {
        const list = el('ol', { class: 'itinerary-places' });
        for (const item of visiblePlaces) {
          const place = item.place;
          const timeText =
            item.arrivalMinutes !== null
              ? `${formatMinutes(item.arrivalMinutes)}${
                  item.leaveMinutes !== null ? `～${formatMinutes(item.leaveMinutes)}` : ' 起'
                }`
              : '時間未定';
          const bits = [
            `${timeText}（預估）`,
            typeof place.stayMinutes === 'number' ? `停留 ${place.stayMinutes} 分鐘` : '停留時間未填',
          ];
          if (place.ticketPrice) bits.push(`門票 ${place.ticketPrice.amount} ${place.ticketPrice.currency}`);
          list.append(
            el(
              'li',
              {},
              el('strong', {}, place.name),
              place.mustVisit ? el('span', { class: 'tag' }, ' ★必去') : null,
              renderTagChips(place.tags ?? []),
              el('div', { class: 'meta' }, bits.join('・')),
              place.notes ? el('div', { class: 'meta' }, `備註：${place.notes}`) : null,
              el(
                'a',
                {
                  href: navigationCoordUrl(provider, place.coord, place.name),
                  target: '_blank',
                  rel: 'noopener noreferrer',
                },
                `${navLabel} 導航`,
              ),
            ),
          );
        }
        dayBox.append(list);
      }
      if (!activeOverviewTag && day.legs.length > 0) {
        dayBox.append(
          el(
            'p',
            { class: 'meta' },
            `本日市區交通合計約 ${Math.round(day.transitMinutes)} 分鐘（${day.estimateLegCount} 段估算；實填優先）`,
          ),
        );
        const legList = el('ul', { class: 'detail-list itinerary-legs' });
        for (const leg of day.legs) {
          legList.append(
            el(
              'li',
              {},
              `${leg.fromLabel} → ${leg.toLabel}：約 ${Math.round(leg.minutesUsed)} 分鐘（${
                leg.isEstimate ? '粗估' : '實填'
              }）`,
              ' ',
              el(
                'a',
                { href: leg.mapsUrl, target: '_blank', rel: 'noopener noreferrer' },
                `${navLabel} 路線`,
              ),
            ),
          );
        }
        dayBox.append(legList);
      }
      if (day.lodging) {
        const lodging = day.lodging;
        const bits = [`入住 ${lodging.checkIn} → 退房 ${lodging.checkOut}`];
        if (lodging.address) bits.push(`地址：${lodging.address}`);
        if (lodging.phone) bits.push(`電話：${lodging.phone}`);
        if (lodging.confirmationCode) bits.push(`訂位代號：${lodging.confirmationCode}`);
        if (lodging.nearestStation) {
          bits.push(
            `最近車站：${lodging.nearestStation.name}（${stationKindLabel(lodging.nearestStation.kind)}，${lodging.nearestStation.distanceKm.toFixed(2)} km）`,
          );
        }
        if (lodging.notes) bits.push(`備註：${lodging.notes}`);
        dayBox.append(
          el(
            'div',
            { class: 'itinerary-lodging' },
            el('strong', {}, `住宿：${lodging.name}`),
            el('div', { class: 'meta' }, bits.join('・')),
            el(
              'a',
              {
                href: navigationCoordUrl(provider, lodging.coord, lodging.name),
                target: '_blank',
                rel: 'noopener noreferrer',
              },
              `${navLabel} 導航`,
            ),
          ),
        );
      }
      overview.append(dayBox);
    }

    const exportCard = el(
      'div',
      { class: 'card no-print' },
      el('h2', {}, '步驟 8：總覽與定案'),
      el(
        'p',
        { class: 'meta' },
        '以下每日檢視可離線查看；輸出共用同一份行程資料：ICS 可匯入行事曆並含鬧鐘提醒、Markdown 方便備份分享、列印可存成 PDF、行程 widget 會把小祕書桌面小工具更新為目前行程並排入提醒。',
      ),
      el(
        'div',
        { class: 'actions' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary',
            onclick: () => {
              downloadText(tripExportFileName(trip.name, 'ics'), buildIcs(trip), 'text/calendar');
              state.error = null;
              state.notice = '已匯出 ICS 行事曆檔';
              render();
            },
          },
          '下載 ICS',
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn',
            onclick: () => {
              downloadText(tripExportFileName(trip.name, 'md'), buildMarkdown(trip), 'text/markdown');
              state.error = null;
              state.notice = '已匯出 Markdown 行程檔';
              render();
            },
          },
          '下載 Markdown',
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn',
            onclick: () => {
              openExternalUrl(buildItineraryWidgetUrl(trip));
              state.error = null;
              state.notice = '已將目前行程輸出到小祕書行程 widget';
              render();
            },
          },
          '輸出到行程 widget',
        ),
        el('button', { type: 'button', class: 'btn', onclick: () => window.print() }, '列印／存成 PDF'),
      ),
    );
    return el('section', { class: 'step-section' }, exportCard, overview);
  }

  function renderPlaceholder(step: number): HTMLElement {
    const descriptions: Record<number, string> = {
      3: '城市間交通記錄與外部搜尋連結',
      4: '住宿記錄與最近軌道車站查詢',
      5: '景點候選池、地圖與每日排程',
      6: '市區交通粗估與實際時間回填',
      8: '總覽、定案與輸出（ICS／Markdown／列印／行程 widget）',
    };
    return el(
      'section',
      { class: 'card' },
      el('h2', {}, `步驟 ${step}：${STEP_TITLES[step]}`),
      el('p', {}, `${descriptions[step] ?? ''} 將於後續任務實作。`),
      el('p', { class: 'meta' }, `核心資料模型、檢查引擎與本機儲存已就緒（JSON schemaVersion ${SCHEMA_VERSION}）。`),
    );
  }

  function handleResultJump(result: CheckResult): void {
    const plan = planCheckNavigation(result);
    state.step = plan.step;
    state.editingTransferId = plan.editingTransferId ?? null;
    state.editingLodgingSegmentId = plan.editingLodgingSegmentId ?? null;
    state.addingPlaceSegmentId = null;
    state.editingPlaceId = plan.editingPlaceId ?? null;
    state.importSegmentId = null;
    state.importPreview = null;
    state.dayTripForm = null;
    state.placeSearch = null;
    clearMessages();
    pendingFocusSelector = plan.focusSelector ?? null;
    render();
  }

  function renderStep7(trip: Trip): HTMLElement {
    const results = runChecks(trip);
    const counts = {
      error: results.filter((r) => r.severity === 'error').length,
      warning: results.filter((r) => r.severity === 'warning').length,
      info: results.filter((r) => r.severity === 'info').length,
    };
    const filter = state.checkFilter;
    const filterDefs: Array<[typeof filter, string]> = [
      ['all', `全部（${results.length}）`],
      ['error', `錯誤（${counts.error}）`],
      ['warning', `警告（${counts.warning}）`],
      ['info', `提醒（${counts.info}）`],
    ];
    const filterBar = el(
      'div',
      { class: 'filter-bar', role: 'group', 'aria-label': '依嚴重程度篩選' },
      ...filterDefs.map(([value, label]) =>
        el(
          'button',
          {
            type: 'button',
            class: `btn btn-sm${filter === value ? ' is-active' : ''}`,
            onclick: () => {
              state.checkFilter = value;
              render();
            },
          },
          label,
        ),
      ),
    );

    const groups: Array<{
      severity: CheckResult['severity'];
      title: string;
      items: CheckResult[];
    }> = [
      { severity: 'error', title: '錯誤', items: results.filter((r) => r.severity === 'error') },
      { severity: 'warning', title: '警告', items: results.filter((r) => r.severity === 'warning') },
      { severity: 'info', title: '提醒（人工確認）', items: results.filter((r) => r.severity === 'info') },
    ];
    const shown = groups.filter((group) => filter === 'all' || group.severity === filter);

    const sections = shown.map((group) =>
      el(
        'div',
        { class: 'check-group' },
        el('h3', { class: `check-group-title sev-${group.severity}` }, `${group.title}（${group.items.length}）`),
        group.items.length === 0
          ? el('p', { class: 'meta' }, '此分類目前沒有項目。')
          : el(
              'ul',
              { class: 'result-list' },
              ...group.items.map((result) =>
                el(
                  'li',
                  { class: `result-item sev-${result.severity}` },
                  el(
                    'button',
                    {
                      type: 'button',
                      class: 'result-btn',
                      onclick: () => handleResultJump(result),
                    },
                    el('span', { class: `badge sev-${result.severity}` }, result.code),
                    el('span', { class: 'result-message' }, result.message),
                    el('span', { class: 'result-jump' }, `步驟 ${result.step} ›`),
                  ),
                ),
              ),
            ),
      ),
    );

    return el(
      'section',
      { class: 'card check-card' },
      el('h2', {}, '步驟 7：檢查'),
      el(
        'p',
        { class: 'meta' },
        '自動檢查 C1–C9 與人工提醒 R1–R2；點擊任一結果會跳到對應步驟並開啟可編輯的欄位，步驟列狀態也會即時更新。',
      ),
      el(
        'div',
        { class: 'check-summary' },
        el('span', { class: 'badge sev-error' }, `錯誤 ${counts.error}`),
        el('span', { class: 'badge sev-warning' }, `警告 ${counts.warning}`),
        el('span', { class: 'badge sev-info' }, `提醒 ${counts.info}`),
      ),
      filterBar,
      ...sections,
    );
  }

  // ---------- 步驟 2：骨架與預算設定 ----------

  function renderStep2(trip: Trip): HTMLElement {
    const errBox = el('div', { class: 'banner banner-error', hidden: true, role: 'alert' });
    const confirmBox = el('div', { class: 'confirm-panel', hidden: true });

    const field = (label: string, control: HTMLElement, hint?: string): HTMLElement =>
      el(
        'label',
        { class: 'field' },
        el('span', { class: 'field-label' }, label),
        control,
        hint ? el('span', { class: 'field-hint' }, hint) : null,
      );
    const textInput = (name: string, value: string, extra: ElProps = {}): HTMLElement =>
      el('input', { type: 'text', name, value, ...extra });

    const segList = el('div', { class: 'seg-list', dataset: { segmentsSection: 'true' } });

    interface SegmentCardValues {
      id: string;
      destinationName: string;
      startDate: string;
      endDate: string;
      timezone: string;
      budgetAmount: string;
      budgetCurrency: string;
      radius: string;
    }

    const makeSegmentCard = (values: SegmentCardValues): HTMLElement =>
      el(
        'div',
        { class: 'segment-card', dataset: { segmentCard: 'true', segmentId: values.id } },
        el(
          'div',
          { class: 'segment-head' },
          el('strong', {}, '段'),
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-ghost btn-sm',
              onclick: (ev) => {
                (ev.currentTarget as HTMLElement).closest('[data-segment-card]')?.remove();
              },
            },
            '移除此段',
          ),
        ),
        el(
          'div',
          { class: 'grid-2' },
          field('目的地', textInput('segDest', values.destinationName, { placeholder: '例如：東京' })),
          field('時區', textInput('segTimezone', values.timezone, { list: 'tz-list' })),
        ),
        el(
          'div',
          { class: 'grid-2' },
          field('起始日（入住）', el('input', { type: 'date', name: 'segStart', value: values.startDate })),
          field('結束日（退房）', el('input', { type: 'date', name: 'segEnd', value: values.endDate })),
        ),
        el(
          'div',
          { class: 'grid-3' },
          field(
            '每晚住宿上限（選填）',
            el('input', {
              type: 'number',
              name: 'segBudgetAmount',
              value: values.budgetAmount,
              min: '0',
              step: '0.01',
              placeholder: '不設限',
            }),
          ),
          field('上限幣別', textInput('segBudgetCurrency', values.budgetCurrency, { maxlength: 3 })),
          field(
            '景點參考半徑（km，留空＝不限）',
            el('input', {
              type: 'number',
              name: 'segRadius',
              value: values.radius,
              min: '0.1',
              step: '0.1',
              placeholder: '不限',
            }),
          ),
        ),
      );

    for (const seg of trip.segments) {
      segList.append(
        makeSegmentCard({
          id: seg.id,
          destinationName: seg.destinationName,
          startDate: seg.startDate,
          endDate: seg.endDate,
          timezone: seg.timezone,
          budgetAmount: seg.lodgingBudgetPerNight ? String(seg.lodgingBudgetPerNight.amount) : '',
          budgetCurrency: seg.lodgingBudgetPerNight?.currency ?? trip.primaryCurrency,
          radius: seg.placeRadiusKm == null ? '' : String(seg.placeRadiusKm),
        }),
      );
    }

    const nextSegmentValues = (): SegmentCardValues => {
      const cards = Array.from(segList.querySelectorAll<HTMLElement>('[data-segment-card]'));
      let start = trip.startDate;
      let timezone = trip.origin.timezone;
      const last = cards[cards.length - 1];
      if (last) {
        const lastEnd = last.querySelector<HTMLInputElement>('[name="segEnd"]')?.value ?? '';
        const lastTz = last.querySelector<HTMLInputElement>('[name="segTimezone"]')?.value ?? '';
        if (isValidLocalDate(lastEnd)) start = lastEnd;
        if (lastTz.trim() !== '') timezone = lastTz.trim();
      }
      const end =
        isValidLocalDate(start) && isValidLocalDate(trip.endDate) && start < trip.endDate
          ? trip.endDate
          : isValidLocalDate(start)
            ? addDays(start, 1)
            : '';
      return {
        id: newId(),
        destinationName: '',
        startDate: start,
        endDate: end,
        timezone,
        budgetAmount: '',
        budgetCurrency: trip.primaryCurrency,
        radius: '',
      };
    };

    const rateLines = Object.entries(trip.exchangeRates)
      .map(([currency, rate]) => `${currency}=${rate}`)
      .join('\n');

    const form = el(
      'form',
      {
        class: 'card form',
        onsubmit: (ev) => {
          ev.preventDefault();
          errBox.hidden = true;
          confirmBox.hidden = true;
          confirmBox.replaceChildren();

          const valueOf = (name: string): string =>
            form.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)?.value.trim() ?? '';
          const errors: string[] = [];

          const travelersRaw = valueOf('travelers');
          const travelers = Number(travelersRaw);
          if (travelersRaw === '' || !Number.isFinite(travelers)) errors.push('同行人數必須是數字');

          const budgetRaw = valueOf('totalBudget');
          let totalBudget: number | null = null;
          if (budgetRaw !== '') {
            const parsed = Number(budgetRaw);
            if (!Number.isFinite(parsed)) errors.push('總預算上限必須是數字');
            else totalBudget = parsed;
          }

          const hoursRaw = valueOf('dailyMaxHours');
          let dailyMaxMinutes: number | null = null;
          if (hoursRaw !== '') {
            const hours = Number(hoursRaw);
            if (!Number.isFinite(hours) || hours <= 0 || Math.round(hours * 60) <= 0) {
              errors.push('每日活動時數上限必須是大於 0 的數字（留空表示不設限）');
            } else {
              dailyMaxMinutes = Math.round(hours * 60);
            }
          }

          const rateResult = parseExchangeRatesText(
            form.querySelector<HTMLTextAreaElement>('[name="exchangeRates"]')?.value ?? '',
          );
          errors.push(...rateResult.errors);

          const cards = Array.from(segList.querySelectorAll<HTMLElement>('[data-segment-card]'));
          const segments: SkeletonSegmentInput[] = [];
          for (const card of cards) {
            const cardValue = (name: string): string =>
              card.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value.trim() ?? '';
            const budgetAmountRaw = cardValue('segBudgetAmount');
            let lodgingBudgetPerNight: Money | null = null;
            if (budgetAmountRaw !== '') {
              const amount = Number(budgetAmountRaw);
              const currency = cardValue('segBudgetCurrency').toUpperCase();
              if (!Number.isFinite(amount)) {
                errors.push(`段「${cardValue('segDest') || '未命名'}」的每晚住宿上限必須是數字`);
              } else {
                lodgingBudgetPerNight = { amount, currency };
              }
            }
            const radiusRaw = cardValue('segRadius');
            let placeRadiusKm: number | null = null;
            if (radiusRaw !== '') {
              const radius = Number(radiusRaw);
              if (!Number.isFinite(radius) || radius <= 0) {
                errors.push(`段「${cardValue('segDest') || '未命名'}」的景點參考半徑必須是大於 0 的數字（留空表示不限）`);
              } else {
                placeRadiusKm = radius;
              }
            }
            segments.push({
              id: card.dataset.segmentId ?? newId(),
              destinationName: cardValue('segDest'),
              startDate: cardValue('segStart'),
              endDate: cardValue('segEnd'),
              timezone: cardValue('segTimezone'),
              lodgingBudgetPerNight,
              placeRadiusKm,
            });
          }

          if (errors.length > 0) {
            showErrors(errBox, errors);
            return;
          }

          const input: SkeletonInput = {
            name: valueOf('name'),
            originName: valueOf('originName'),
            originTimezone: valueOf('originTimezone'),
            startDate: valueOf('startDate'),
            endDate: valueOf('endDate'),
            travelers,
            primaryCurrency: valueOf('primaryCurrency').toUpperCase(),
            exchangeRates: rateResult.rates,
            totalBudget,
            dailyMaxMinutes,
            dayStartTime: valueOf('dayStartTime'),
            navigationProvider: valueOf('navigationProvider'),
            segments,
          };

          const validationErrors = validateSkeletonUpdate(trip, input);
          if (validationErrors.length > 0) {
            showErrors(errBox, validationErrors);
            return;
          }

          const { trip: preview, summary } = buildSkeletonUpdate(trip, input);
          if (hasDestructiveChanges(summary)) {
            confirmBox.replaceChildren(
              el('h3', {}, '確認套用變更'),
              el('p', {}, '以下變更將影響既有資料：'),
              el('ul', {}, ...describeSummary(summary).map((line) => el('li', {}, line))),
              el(
                'div',
                { class: 'actions' },
                el(
                  'button',
                  { type: 'button', class: 'btn btn-danger', onclick: () => void commitSkeleton(preview) },
                  '確認套用',
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    class: 'btn btn-ghost',
                    onclick: () => {
                      confirmBox.hidden = true;
                      confirmBox.replaceChildren();
                    },
                  },
                  '取消',
                ),
              ),
            );
            confirmBox.hidden = false;
            confirmBox.scrollIntoView({ block: 'nearest' });
            return;
          }
          void commitSkeleton(preview);
        },
      },
      el('h2', {}, '步驟 2：骨架與預算設定'),
      el(
        'div',
        { class: 'grid-2' },
        field('行程名稱', textInput('name', trip.name, { required: true })),
        field('出發地名稱', textInput('originName', trip.origin.name, { required: true })),
        field('出發地時區', textInput('originTimezone', trip.origin.timezone, { list: 'tz-list', required: true })),
        field('主要幣別', textInput('primaryCurrency', trip.primaryCurrency, { maxlength: 3, required: true })),
        field('開始日期', el('input', { type: 'date', name: 'startDate', value: trip.startDate, required: true })),
        field('結束日期', el('input', { type: 'date', name: 'endDate', value: trip.endDate, required: true })),
        field('同行人數', el('input', { type: 'number', name: 'travelers', value: trip.travelers, min: 1, step: 1, required: true })),
        field(
          '總預算上限（主要幣別，選填）',
          el('input', {
            type: 'number',
            name: 'totalBudget',
            value: trip.totalBudget ?? '',
            min: '0',
            step: '0.01',
            placeholder: '不設限',
          }),
        ),
        field(
          '每日活動時數上限（小時，留空＝不設限）',
          el('input', {
            type: 'number',
            name: 'dailyMaxHours',
            value:
              typeof trip.dailyMaxMinutes === 'number' && trip.dailyMaxMinutes > 0
                ? trip.dailyMaxMinutes / 60
                : '',
            min: '0.5',
            step: '0.5',
            placeholder: '不設限',
          }),
        ),
        field(
          '每日起始時間',
          el('input', { type: 'time', name: 'dayStartTime', value: trip.dayStartTime ?? DEFAULT_DAY_START_TIME, required: true }),
        ),
        field(
          '導航系統',
          el(
            'select',
            { name: 'navigationProvider' },
            ...(
              [
                ['google', 'Google Maps'],
                ['amap', '高德地圖'],
                ['baidu', '百度地圖'],
              ] as const
            ).map(([value, label]) =>
              el(
                'option',
                { value, selected: (trip.navigationProvider ?? 'google') === value },
                label,
              ),
            ),
          ),
          '景點、市區交通、住宿、城市間交通與 Markdown／ICS 匯出的導航連結都會使用此系統；高德／百度會自動轉換座標。',
        ),
      ),
      field(
        '匯率表',
        el('textarea', {
          name: 'exchangeRates',
          rows: 3,
          value: rateLines,
          placeholder: 'JPY=0.215',
        }),
        '每行一筆：幣別=匯率（1 外幣 = X 主要幣別），例如 JPY=0.215。主要幣別不需填。',
      ),
      el(
        'div',
        { class: 'section-head' },
        el('h3', {}, '段列表'),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-sm',
            onclick: () => segList.append(makeSegmentCard(nextSegmentValues())),
          },
          '新增一段',
        ),
      ),
      el('p', { class: 'meta' }, '各段日期採半開區間：起始日含入住、結束日為退房／移動日；需連續且完整覆蓋總日期區間。'),
      segList,
      confirmBox,
      errBox,
      el('div', { class: 'actions' }, el('button', { type: 'submit', class: 'btn btn-primary' }, '儲存骨架與預算設定')),
    );

    async function commitSkeleton(updated: Trip): Promise<void> {
      try {
        await store.saveTrip(updated);
        state.trips = state.trips.map((t) => (t.id === updated.id ? updated : t));
        state.error = null;
        state.notice = '骨架與預算設定已儲存';
        render();
      } catch (error) {
        showErrors(errBox, [errorMessage(error)]);
      }
    }

    return form;
  }

  render();
  try {
    state.trips = await store.listTrips();
  } catch (error) {
    state.error = `無法讀取本機行程：${errorMessage(error)}`;
  }
  state.loading = false;
  render();
}
