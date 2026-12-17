import { describe, expect, it } from 'vitest';
import { exportFileName } from './files';

describe('備份檔名', () => {
  it('依本地時間產生含日期時間的 JSON 檔名', () => {
    const local = new Date(2026, 3, 5, 9, 7, 0);
    expect(exportFileName(local)).toBe('schedmytour-backup-20260405-0907.json');
  });
});
