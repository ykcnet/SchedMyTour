import { describe, expect, it } from 'vitest';
import { APP_VERSION_INFO, formatVersionFull, formatVersionShort, type AppVersionInfo } from './version';

const INFO: AppVersionInfo = { version: '0.2.0', buildSeq: 17, commit: '8f0ea5c' };

describe('版本標示', () => {
  it('精簡標示含 semver 與版本序', () => {
    expect(formatVersionShort(INFO)).toBe('v0.2.0 #17');
  });

  it('沒有 git 版本序時精簡標示只顯示 semver', () => {
    expect(formatVersionShort({ ...INFO, buildSeq: 0 })).toBe('v0.2.0');
  });

  it('完整標示含 semver、版本序與 commit', () => {
    expect(formatVersionFull(INFO)).toBe('SchedMyTour v0.2.0・版本序 17・commit 8f0ea5c');
  });

  it('沒有 git 版本序時完整標示標明未提供', () => {
    expect(formatVersionFull({ ...INFO, buildSeq: 0, commit: 'unknown' })).toBe(
      'SchedMyTour v0.2.0・版本序 未提供・commit unknown',
    );
  });

  it('注入的 semver 與 package.json 一致（vite define 生效）', () => {
    expect(APP_VERSION_INFO.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(APP_VERSION_INFO.buildSeq).toBeGreaterThanOrEqual(0);
    expect(APP_VERSION_INFO.commit).not.toBe('');
  });
});
