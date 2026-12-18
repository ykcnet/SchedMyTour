import { runChecks } from '../check/engine';
import { isValidLocalDate, isValidTimeZone } from '../model/dates';
import type { Trip } from '../model/types';

export type StepStatus = 'not-started' | 'in-progress' | 'warning' | 'done';

export const STEP_TITLES: Record<number, string> = {
  1: '行程列表',
  2: '骨架與預算',
  3: '城市間交通',
  4: '住宿',
  5: '景點',
  6: '市區交通',
  7: '檢查',
  8: '總覽定案',
};

export const STEP_STATUS_TEXT: Record<StepStatus, string> = {
  'not-started': '未開始',
  'in-progress': '進行中',
  warning: '有警告',
  done: '已完成',
};

function skeletonFieldsValid(trip: Trip): boolean {
  if (trip.name.trim() === '') return false;
  if (trip.origin.name.trim() === '' || !isValidTimeZone(trip.origin.timezone)) return false;
  if (!isValidLocalDate(trip.startDate) || !isValidLocalDate(trip.endDate)) return false;
  if (trip.startDate > trip.endDate) return false;
  if (!Number.isInteger(trip.travelers) || trip.travelers < 1) return false;
  if (!/^[A-Z]{3}$/.test(trip.primaryCurrency)) return false;
  if (trip.startDate === trip.endDate) return trip.segments.length === 0;
  if (trip.segments.length === 0) return false;
  return trip.segments.every(
    (s) =>
      s.destinationName.trim() !== '' &&
      isValidLocalDate(s.startDate) &&
      isValidLocalDate(s.endDate) &&
      s.startDate < s.endDate &&
      isValidTimeZone(s.timezone) &&
      (s.placeRadiusKm === null || (Number.isFinite(s.placeRadiusKm) && s.placeRadiusKm > 0)),
  );
}

function isCompleteTransfer(t: Trip['transfers'][number]): boolean {
  return Boolean(t.mode && t.departure && t.arrival);
}

/** 依規格 2.3 計算八個步驟的狀態 */
export function computeStepStatuses(trip: Trip | null, hasTrips: boolean): Record<number, StepStatus> {
  const statuses: Record<number, StepStatus> = {
    1: hasTrips ? 'done' : 'not-started',
    2: 'not-started',
    3: 'not-started',
    4: 'not-started',
    5: 'not-started',
    6: 'not-started',
    7: 'not-started',
    8: 'not-started',
  };
  if (!trip) return statuses;

  const results = runChecks(trip);
  const hasIssue = (step: number): boolean =>
    results.some((r) => r.step === step && (r.severity === 'error' || r.severity === 'warning'));
  const finish = (step: number, started: boolean, complete: boolean): StepStatus => {
    if (!started) return 'not-started';
    if (!complete) return 'in-progress';
    return hasIssue(step) ? 'warning' : 'done';
  };

  const skeletonOk =
    skeletonFieldsValid(trip) &&
    !results.some((r) => r.code === 'C2' && r.severity === 'error' && r.step === 2);
  statuses[2] = finish(2, true, skeletonOk);

  const singleDay = trip.startDate === trip.endDate;
  const allTransfersComplete =
    trip.transfers.length > 0 && trip.transfers.every((t) => isCompleteTransfer(t));
  if (singleDay) {
    // 單日行程沒有自動節點；沒有手動交通時步驟 3 視為完成，有手動交通則看是否填齊
    statuses[3] =
      trip.transfers.length === 0 ? 'done' : finish(3, true, allTransfersComplete);
    // 步驟 4–6 依賴段，單日行程一律略過（視為已完成，讓步驟 7／8 可完成）
    statuses[4] = 'done';
    statuses[5] = 'done';
    statuses[6] = 'done';
  } else {
    statuses[3] = finish(3, trip.transfers.length > 0, allTransfersComplete);

    const lodgingStarted = trip.segments.some((s) => s.lodging !== null);
    const lodgingComplete = trip.segments.length > 0 && trip.segments.every((s) => s.lodging !== null);
    statuses[4] = finish(4, lodgingStarted, lodgingComplete);

    const hasPlaces = trip.segments.some((s) => s.places.length > 0);
    const allAssigned =
      hasPlaces && trip.segments.every((s) => s.places.every((p) => p.assignedDate !== null));
    statuses[5] = finish(5, hasPlaces, allAssigned);

    statuses[6] =
      statuses[5] === 'not-started' ? 'not-started' : statuses[5] === 'in-progress' ? 'in-progress' : 'done';
  }

  const mainSteps = [2, 3, 4, 5].every((n) => statuses[n] === 'done' || statuses[n] === 'warning');
  if (!mainSteps) {
    statuses[7] = 'in-progress';
  } else {
    const hasAny = results.some((r) => r.severity === 'error' || r.severity === 'warning');
    statuses[7] = hasAny ? 'warning' : 'done';
  }

  if (statuses[7] === 'done') statuses[8] = 'done';
  else if (statuses[3] === 'not-started' && statuses[5] === 'not-started') statuses[8] = 'not-started';
  else statuses[8] = 'in-progress';

  return statuses;
}
