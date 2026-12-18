declare const __APP_VERSION__: string;
declare const __APP_BUILD_SEQ__: number;
declare const __APP_COMMIT__: string;

export interface AppVersionInfo {
  version: string;
  /** 版本序：git 提交數，每次提交自動加 1 */
  buildSeq: number;
  commit: string;
}

export const APP_VERSION_INFO: AppVersionInfo = {
  version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0',
  buildSeq: typeof __APP_BUILD_SEQ__ === 'number' ? __APP_BUILD_SEQ__ : 0,
  commit: typeof __APP_COMMIT__ === 'string' ? __APP_COMMIT__ : 'unknown',
};

/** 頂欄用的精簡標示，例如 `v0.2.0 #17` */
export function formatVersionShort(info: AppVersionInfo = APP_VERSION_INFO): string {
  return info.buildSeq > 0 ? `v${info.version} #${info.buildSeq}` : `v${info.version}`;
}

/** 頁尾用的完整標示，例如 `SchedMyTour v0.2.0・版本序 17・commit 8f0ea5c` */
export function formatVersionFull(info: AppVersionInfo = APP_VERSION_INFO): string {
  const seq = info.buildSeq > 0 ? `版本序 ${info.buildSeq}` : '版本序 未提供';
  return `SchedMyTour v${info.version}・${seq}・commit ${info.commit}`;
}
