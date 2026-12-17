import type { CheckResult } from '../model/types';

export interface CheckNavigation {
  step: number;
  editingTransferId?: string;
  editingLodgingSegmentId?: string;
  editingPlaceId?: string;
  /** 跳到步驟後要捲動並聚焦的元素選擇器 */
  focusSelector?: string;
}

/**
 * 依檢查結果決定點擊後要跳到的步驟、要開啟的編輯表單與要聚焦的欄位（規格 4.7 呈現方式）。
 */
export function planCheckNavigation(result: CheckResult): CheckNavigation {
  if (result.code === 'C1' || (result.code === 'C5' && result.step === 4 && result.segmentId)) {
    if (result.segmentId) {
      return {
        step: 4,
        editingLodgingSegmentId: result.segmentId,
        focusSelector: `[data-lodging-form="${result.segmentId}"]`,
      };
    }
    return { step: 4 };
  }

  if (result.transferId) {
    return {
      step: 3,
      editingTransferId: result.transferId,
      focusSelector: `[data-transfer-form="${result.transferId}"]`,
    };
  }

  if (result.code === 'C5' && result.step === 2) {
    return {
      step: 2,
      focusSelector: result.message.includes('匯率') ? '[name="exchangeRates"]' : '[name="totalBudget"]',
    };
  }

  if (result.step === 2) {
    return { step: 2, focusSelector: '[data-segments-section]' };
  }

  if (result.placeId) {
    return {
      step: 5,
      editingPlaceId: result.placeId,
      focusSelector: `[data-place-form="${result.placeId}"]`,
    };
  }

  if (result.step === 5) {
    if (result.date) return { step: 5, focusSelector: `[data-day-date="${result.date}"]` };
    if (result.segmentId) return { step: 5, focusSelector: `[data-place-card="${result.segmentId}"]` };
    return { step: 5 };
  }

  const step = Math.min(8, Math.max(2, result.step));
  return { step };
}
