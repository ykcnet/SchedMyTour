import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// 版本資訊在 build 時注入：semver 來自 package.json，版本序與 commit 來自 git。
// 沒有 git（例如原始碼壓縮檔）時退回安全預設值，不讓 dev／build 失敗。
function readPackageVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
      version?: unknown;
    };
    return typeof pkg.version === 'string' && pkg.version !== '' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function gitValue(args: string[], fallback: string): string {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim() || fallback;
  } catch {
    return fallback;
  }
}

const version = readPackageVersion();
const buildSeqRaw = gitValue(['rev-list', '--count', 'HEAD'], '0');
const buildSeq = /^\d+$/.test(buildSeqRaw) ? Number(buildSeqRaw) : 0;
const commit = gitValue(['rev-parse', '--short', 'HEAD'], 'unknown');

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __APP_BUILD_SEQ__: JSON.stringify(buildSeq),
    __APP_COMMIT__: JSON.stringify(commit),
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
