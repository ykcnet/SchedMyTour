import './styles.css';
import { createTripStore } from './storage/db';
import { mountApp } from './ui/app';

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
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((error: unknown) => {
      console.error('Service Worker 註冊失敗', error);
    });
  });
}
