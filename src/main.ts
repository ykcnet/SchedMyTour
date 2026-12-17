import './styles.css';
import { SCHEMA_VERSION } from './model/validate';

function renderShell(): void {
  const app = document.querySelector<HTMLDivElement>('#app');
  if (!app) return;
  app.innerHTML = `
    <main class="shell">
      <header class="hero">
        <p class="eyebrow">旅遊行程規劃</p>
        <h1>SchedMyTour</h1>
        <p class="lede">核心模組已就緒：資料模型、JSON 驗證、C1–C6 檢查引擎與本機儲存。</p>
      </header>
      <section class="card">
        <h2>目前階段</h2>
        <p>第一里程碑（T1–T4）完成；下一步接上步驟 1–2 的行程骨架介面。</p>
        <p class="meta">JSON schemaVersion ${SCHEMA_VERSION}・可離線使用</p>
      </section>
    </main>
  `;
}

renderShell();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((error: unknown) => {
      console.error('Service Worker 註冊失敗', error);
    });
  });
}
