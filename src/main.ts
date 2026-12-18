import './styles.css';
import { createTripStore } from './storage/db';
import { el } from './ui/dom';
import { mountApp } from './ui/app';
import { formatVersionShort } from './version';

const root = document.querySelector<HTMLDivElement>('#app');
if (root) {
  try {
    const store = createTripStore();
    void mountApp(root, store).catch((error: unknown) => {
      const p = document.createElement('p');
      p.className = 'banner banner-error';
      p.textContent = `無法啟動 App：${error instanceof Error ? error.message : String(error)}`;
      root.replaceChildren(p);
    });
  } catch (error) {
    const p = document.createElement('p');
    p.className = 'banner banner-error';
    p.textContent = error instanceof Error ? error.message : String(error);
    root.replaceChildren(p);
  }
}

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void initServiceWorker();
  });
}

/**
 * 註冊 Service Worker 並偵測新版本：新版 SW 安裝完成後停在 waiting，
 * 於畫面下方顯示「有新版本可用」，由使用者按「重新載入」才接手，避免使用中被換版。
 */
async function initServiceWorker(): Promise<void> {
  const sw = navigator.serviceWorker;
  let reloadOnControllerChange = false;
  let bannerShown = false;
  let waitingRegistration: ServiceWorkerRegistration | null = null;

  sw.addEventListener('controllerchange', () => {
    if (reloadOnControllerChange) window.location.reload();
  });

  const showUpdateBanner = (registration: ServiceWorkerRegistration): void => {
    waitingRegistration = registration;
    if (bannerShown) return;
    bannerShown = true;
    const banner = el('div', {
      class: 'update-banner no-print',
      role: 'status',
      dataset: { updateBanner: 'true' },
    });
    const actions = el('span', { class: 'update-banner-actions' });
    const reloadButton = el(
      'button',
      {
        type: 'button',
        class: 'btn btn-primary btn-sm',
        onclick: () => {
          reloadOnControllerChange = true;
          const waiting = waitingRegistration?.waiting;
          if (!waiting) {
            window.location.reload();
            return;
          }
          waiting.postMessage({ type: 'SKIP_WAITING' });
          // 保底：若新 SW 未在時限內觸發 controllerchange 仍重新載入
          window.setTimeout(() => window.location.reload(), 3000);
        },
      },
      '重新載入',
    );
    const dismissButton = el(
      'button',
      {
        type: 'button',
        class: 'btn btn-ghost btn-sm',
        onclick: () => {
          banner.remove();
          bannerShown = false;
        },
      },
      '稍後',
    );
    actions.append(reloadButton, dismissButton);
    banner.append(el('span', {}, `有新版本可用（目前 ${formatVersionShort()}）`), actions);
    document.body.append(banner);
  };

  const watchInstalling = (registration: ServiceWorkerRegistration, worker: ServiceWorker | null): void => {
    if (!worker) return;
    const onStateChange = (): void => {
      // 只有已被舊 SW 控制時才算「更新」；首次安裝不提示
      if (worker.state === 'installed' && sw.controller) showUpdateBanner(registration);
    };
    if (worker.state === 'installed') onStateChange();
    else worker.addEventListener('statechange', onStateChange);
  };

  try {
    const registration = await sw.register(`${import.meta.env.BASE_URL}sw.js`);
    if (registration.waiting && sw.controller) showUpdateBanner(registration);
    watchInstalling(registration, registration.installing);
    registration.addEventListener('updatefound', () => {
      watchInstalling(registration, registration.installing);
    });

    const checkForUpdate = (): void => {
      if (document.visibilityState !== 'visible') return;
      void registration.update().catch(() => {
        // 離線或暫時失敗時忽略，下次回到前景再試
      });
    };
    document.addEventListener('visibilitychange', checkForUpdate);
    window.addEventListener('focus', checkForUpdate);
    window.addEventListener('online', checkForUpdate);
    window.setInterval(checkForUpdate, 30 * 60 * 1000);
  } catch (error) {
    console.error('Service Worker 註冊失敗', error);
  }
}
