import { runChecks } from '../check/engine';
import { addDays, isValidLocalDate } from '../model/dates';
import {
  browserTimeZone,
  createTrip,
  DEFAULT_DAY_START_TIME,
  DEFAULT_DAILY_MAX_MINUTES,
  DEFAULT_PLACE_RADIUS_KM,
  newId,
} from '../model/factories';
import { cloneTripWithNewIds } from '../model/nodes';
import type { CheckResult, Coord, Money, Segment, Transfer, TransferMode, Trip } from '../model/types';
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
import { el, type ElProps } from './dom';
import { downloadText, exportFileName } from './files';
import { buildLodgingUpdate, pricingModeOf, type LodgingFormInput } from './lodging';
import { buildLodgingSearchLinks } from './lodgingLinks';
import { buildSearchLinks, type SearchLink } from './searchLinks';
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
import { buildTransferUpdate, isCompleteTransfer, type TransferFormInput } from './transfer';

const TRANSFER_NODE_LABELS: Record<Transfer['nodeType'], string> = {
  outbound: '去程',
  'inter-segment': '段間移動',
  inbound: '回程',
};

const TRANSFER_MODE_LABELS: Record<TransferMode, string> = {
  plane: '飛機',
  hsr: '高鐵',
  train: '火車',
  bus: '巴士',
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
      return '伺服器限流';
    case 'timeout':
      return '連線逾時';
    case 'network':
      return '網路錯誤';
    default:
      return '服務錯誤';
  }
}

interface ImportPending {
  incoming: Trip[];
  conflicts: ImportConflict[];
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
  stationLookups: Record<string, StationLookupResult | 'loading'>;
  importPending: ImportPending | null;
  importErrors: string[];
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

export async function mountApp(root: HTMLElement, store: TripStore): Promise<void> {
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
    stationLookups: {},
    importPending: null,
    importErrors: [],
  };

  function clearMessages(): void {
    state.error = null;
    state.notice = null;
  }

  function render(): void {
    const trip = state.trips.find((t) => t.id === state.activeTripId) ?? null;
    const banner = state.error
      ? el('div', { class: 'banner banner-error', role: 'alert' }, state.error)
      : state.notice
        ? el('div', { class: 'banner banner-ok', role: 'status' }, state.notice)
        : null;
    const header = el(
      'header',
      { class: 'topbar' },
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
            clearMessages();
            render();
          },
        },
        'SchedMyTour',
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
        banner ? el('div', { class: 'shell banner-wrap' }, banner) : null,
        body,
      ),
    );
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

  function openTrip(id: string): void {
    state.activeTripId = id;
    state.step = 2;
    state.creating = false;
    state.editingTransferId = null;
    state.editingLodgingSegmentId = null;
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
      const merged = applyImport(state.trips, incoming, resolution);
      await syncStore(merged);
      state.trips = merged;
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
      { class: 'step-nav', 'aria-label': '步驟' },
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
    else if (state.step === 7) content = renderCheckPreview(trip);
    else content = renderPlaceholder(state.step);

    return el(
      'main',
      { class: 'shell' },
      el(
        'div',
        { class: 'trip-header' },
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

  function renderStep3(trip: Trip): HTMLElement {
    if (trip.transfers.length === 0) {
      return el(
        'section',
        { class: 'card' },
        el('h2', {}, '步驟 3：城市間交通'),
        el(
          'p',
          {},
          '此行程目前沒有城市間交通節點。非單日行程請先到步驟 2 建立段，系統會自動產生去程、段間與回程節點。',
        ),
      );
    }
    return el(
      'section',
      { class: 'step-section' },
      el(
        'div',
        { class: 'card' },
        el('h2', {}, '步驟 3：城市間交通'),
        el(
          'p',
          { class: 'meta' },
          '不串接任何票價 API：先用搜尋／訂票連結查詢，選定後手動填回。未填齊交通方式與時間的節點標示為「草稿」，檢查引擎只提示警告。',
        ),
      ),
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
          '每段一筆住宿（一地一宿）。先用訂房連結查詢（Trip.com、Booking.com、Agoda、Google 住宿），選定後手動填回；最近軌道車站以 Overpass 查詢，查無資料或限流時可手動輸入車站名稱與距離。',
        ),
      ),
      ...trip.segments.map((segment) => renderLodgingCard(trip, segment)),
    );
  }

  async function queryStation(segmentId: string, coord: Coord): Promise<void> {
    state.stationLookups = { ...state.stationLookups, [segmentId]: 'loading' };
    render();
    let result: StationLookupResult;
    try {
      result = await lookupNearestStation(coord, { cache: getStationCache() });
    } catch {
      result = { status: 'unavailable', reason: 'network' };
    }
    state.stationLookups = { ...state.stationLookups, [segmentId]: result };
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
      const manual = lodging.nearestStation;
      if (manual) {
        stationBox.append(
          el('p', {}, `最近軌道車站（手動輸入）：${manual.name}，直線距離 ${manual.distanceKm.toFixed(1)} km`),
        );
      } else {
        const lookup = state.stationLookups[segment.id];
        if (lookup === 'loading') {
          stationBox.append(el('p', { class: 'meta' }, '查詢最近車站中…'));
        } else if (lookup?.status === 'found') {
          const kindLabel = lookup.station.kind === 'metro' ? '捷運／地鐵站' : '火車站';
          stationBox.append(
            el('p', {}, `最近${kindLabel}：${lookup.station.name}，直線距離 ${lookup.station.distanceKm.toFixed(2)} km`),
          );
        } else if (lookup?.status === 'none') {
          stationBox.append(el('p', {}, '無車站資料'));
        } else if (lookup?.status === 'unavailable') {
          stationBox.append(
            el(
              'p',
              { class: 'meta' },
              `無法取得車站資料（${stationUnavailableText(lookup.reason)}）；可在「編輯住宿」手動輸入車站名稱與距離。`,
            ),
          );
        }
        stationBox.append(
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-sm',
              disabled: lookup === 'loading',
              onclick: () =>
                void queryStation(segment.id, {
                  lat: lodging.coord.lat,
                  lng: lodging.coord.lng,
                }),
            },
            lookup ? '重新查詢最近車站' : '查詢最近車站',
          ),
        );
      }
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
            stationName: valueOf('stationName'),
            stationDistanceKm: valueOf('stationDistanceKm'),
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
              const nextLookups = { ...state.stationLookups };
              delete nextLookups[segment.id];
              state.stationLookups = nextLookups;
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
          '手動車站名稱（選填）',
          textInput('stationName', lodging?.nearestStation?.name ?? '', {
            placeholder: '查無資料時再填',
          }),
        ),
        field(
          '手動車站直線距離（km）',
          numberInput(
            'stationDistanceKm',
            lodging?.nearestStation ? String(lodging.nearestStation.distanceKm) : '',
            { min: '0', step: '0.01', placeholder: '0.35' },
          ),
        ),
      ),
      field('備註', el('textarea', { name: 'notes', rows: 2, value: lodging?.notes ?? '' })),
      el(
        'p',
        { class: 'field-hint' },
        '手動車站欄位留空時，儲存後可按「查詢最近車站」用 Overpass 查詢；填了車站名稱就必須同時填距離。',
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

  function renderPlaceholder(step: number): HTMLElement {
    const descriptions: Record<number, string> = {
      3: '城市間交通記錄與外部搜尋連結',
      4: '住宿記錄與最近軌道車站查詢',
      5: '景點候選池、地圖與每日排程',
      6: '市區交通粗估與實際時間回填',
      8: '總覽、定案與輸出（ICS／Markdown／列印）',
    };
    return el(
      'section',
      { class: 'card' },
      el('h2', {}, `步驟 ${step}：${STEP_TITLES[step]}`),
      el('p', {}, `${descriptions[step] ?? ''} 將於後續任務實作。`),
      el('p', { class: 'meta' }, `核心資料模型、檢查引擎與本機儲存已就緒（JSON schemaVersion ${SCHEMA_VERSION}）。`),
    );
  }

  function renderCheckPreview(trip: Trip): HTMLElement {
    const results = runChecks(trip);
    const sevText: Record<CheckResult['severity'], string> = {
      error: '錯誤',
      warning: '警告',
      info: '提醒',
    };
    const list =
      results.length === 0
        ? el('p', {}, '目前沒有檢查結果。')
        : el(
            'ul',
            { class: 'result-list' },
            ...results.map((result) =>
              el(
                'li',
                { class: `result-item sev-${result.severity}` },
                el(
                  'button',
                  {
                    type: 'button',
                    class: 'result-btn',
                    onclick: () => {
                      state.step = Math.min(8, Math.max(2, result.step));
                      render();
                    },
                  },
                  el('span', { class: `badge sev-${result.severity}` }, `${result.code} ${sevText[result.severity]}`),
                  el('span', {}, result.message),
                ),
              ),
            ),
          );
    return el(
      'section',
      { class: 'card' },
      el('h2', {}, '步驟 7：檢查'),
      el('p', { class: 'meta' }, '檢查引擎已接上（唯讀預覽）；完整檢查頁與編輯跳轉於後續任務完成。'),
      list,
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

    const segList = el('div', { class: 'seg-list' });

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
            '景點半徑（km）',
            el('input', { type: 'number', name: 'segRadius', value: values.radius, min: '0.1', step: '0.1' }),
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
          radius: String(seg.placeRadiusKm),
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
        radius: String(DEFAULT_PLACE_RADIUS_KM),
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
          const hours = Number(hoursRaw);
          if (hoursRaw === '' || !Number.isFinite(hours)) errors.push('每日活動時數上限必須是數字');
          const dailyMaxMinutes = Math.round(hours * 60);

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
            const radius = Number(cardValue('segRadius'));
            segments.push({
              id: card.dataset.segmentId ?? newId(),
              destinationName: cardValue('segDest'),
              startDate: cardValue('segStart'),
              endDate: cardValue('segEnd'),
              timezone: cardValue('segTimezone'),
              lodgingBudgetPerNight,
              placeRadiusKm: radius,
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
          '每日活動時數上限（小時）',
          el('input', {
            type: 'number',
            name: 'dailyMaxHours',
            value: (trip.dailyMaxMinutes ?? DEFAULT_DAILY_MAX_MINUTES) / 60,
            min: '0.5',
            step: '0.5',
            required: true,
          }),
        ),
        field(
          '每日起始時間',
          el('input', { type: 'time', name: 'dayStartTime', value: trip.dayStartTime ?? DEFAULT_DAY_START_TIME, required: true }),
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
