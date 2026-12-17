import { describe, expect, it } from 'vitest';
import type { CheckResult } from '../model/types';
import { planCheckNavigation } from './checkNav';

function result(overrides: Partial<CheckResult>): CheckResult {
  return {
    code: 'C1',
    severity: 'error',
    message: '測試訊息',
    step: 4,
    ...overrides,
  };
}

describe('檢查結果跳轉規劃（4.7）', () => {
  it('C1 與 C5 住宿上限 → 步驟 4 並開啟該段住宿表單', () => {
    expect(planCheckNavigation(result({ code: 'C1', segmentId: 'seg1', step: 4 }))).toEqual({
      step: 4,
      editingLodgingSegmentId: 'seg1',
      focusSelector: '[data-lodging-form="seg1"]',
    });
    expect(
      planCheckNavigation(
        result({ code: 'C5', segmentId: 'seg2', step: 4, message: '住宿每晚均價超過上限' }),
      ),
    ).toEqual({
      step: 4,
      editingLodgingSegmentId: 'seg2',
      focusSelector: '[data-lodging-form="seg2"]',
    });
  });

  it('帶 transferId 的 C2（草稿、格式、時序、重疊）→ 步驟 3 並開啟該筆 Transfer 表單', () => {
    for (const message of ['草稿', '格式無效', '時間重疊', '抵達時間必須晚於出發時間']) {
      expect(
        planCheckNavigation(result({ code: 'C2', step: 3, transferId: 't1', message })),
      ).toEqual({
        step: 3,
        editingTransferId: 't1',
        focusSelector: '[data-transfer-form="t1"]',
      });
    }
  });

  it('C2 缺節點警告（無 transferId）→ 只跳到步驟 3', () => {
    expect(
      planCheckNavigation(result({ code: 'C2', severity: 'warning', step: 3, message: '缺少回程' })),
    ).toEqual({ step: 3 });
  });

  it('C2 段區間錯誤（步驟 2）→ 步驟 2 聚焦段列表', () => {
    expect(planCheckNavigation(result({ code: 'C2', step: 2, message: '日期缺口' }))).toEqual({
      step: 2,
      focusSelector: '[data-segments-section]',
    });
  });

  it('C5 匯率缺漏 → 步驟 2 聚焦匯率表；總預算超額 → 聚焦總預算欄位', () => {
    expect(
      planCheckNavigation(result({ code: 'C5', step: 2, message: '幣別 JPY 缺少有效匯率' })),
    ).toEqual({ step: 2, focusSelector: '[name="exchangeRates"]' });
    expect(
      planCheckNavigation(result({ code: 'C5', step: 2, message: '行程總額超過總預算上限' })),
    ).toEqual({ step: 2, focusSelector: '[name="totalBudget"]' });
  });

  it('有 placeId 的步驟 5 結果（C3、C4 缺停留時間、C6）→ 步驟 5 開啟該景點表單', () => {
    for (const code of ['C3', 'C4', 'C6'] as const) {
      expect(planCheckNavigation(result({ code, step: 5, placeId: 'p1', segmentId: 's1' }))).toEqual({
        step: 5,
        editingPlaceId: 'p1',
        focusSelector: '[data-place-form="p1"]',
      });
    }
  });

  it('步驟 5 無 placeId 的結果：有日期聚焦當日區塊，有段聚焦該段卡片', () => {
    expect(
      planCheckNavigation(
        result({ code: 'C4', severity: 'warning', step: 5, segmentId: 's1', date: '2026-04-02' }),
      ),
    ).toEqual({ step: 5, focusSelector: '[data-day-date="2026-04-02"]' });
    expect(planCheckNavigation(result({ code: 'C2', step: 5, segmentId: 's1' }))).toEqual({
      step: 5,
      focusSelector: '[data-place-card="s1"]',
    });
    expect(
      planCheckNavigation(result({ code: 'C5', severity: 'info', step: 5, message: '候選池小計' })),
    ).toEqual({ step: 5 });
  });

  it('提示 R1／R2 與預設情況只跳步驟', () => {
    expect(planCheckNavigation(result({ code: 'R1', severity: 'info', step: 3 }))).toEqual({ step: 3 });
    expect(planCheckNavigation(result({ code: 'R2', severity: 'info', step: 5 }))).toEqual({ step: 5 });
  });
});
