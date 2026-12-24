// 端對端煙霧測試：以系統 Chrome／Edge（headless）跑 dist 建置成果。
// 用法：npm run build && npm run smoke
import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(rootDir, 'dist');
const BASE_PATH = '/SchedMyTour/';

if (!existsSync(path.join(distDir, 'index.html'))) {
  console.error('找不到 dist/index.html，請先執行 npm run build');
  process.exit(1);
}

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) ?? null;
}

const executablePath = findBrowser();
if (!executablePath) {
  console.error('找不到 Chrome／Edge，請設定環境變數 CHROME_PATH');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

let swOverride = null;

const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (!pathname.startsWith(BASE_PATH)) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    let rel = pathname.slice(BASE_PATH.length);
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const file = path.join(distDir, rel);
    if (!file.startsWith(distDir) || !existsSync(file)) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    res.end(rel === 'sw.js' && swOverride !== null ? swOverride : await readFile(file));
  } catch (error) {
    res.writeHead(500);
    res.end(String(error));
  }
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const baseUrl = `http://localhost:${port}${BASE_PATH}`;

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext({ acceptDownloads: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
});
// 地圖圖磚以 1x1 透明 PNG 回應，避免測試依賴外網
await context.route('https://*.tile.openstreetmap.org/**', (route) =>
  route.fulfill({ status: 200, contentType: 'image/png', body: TINY_PNG }),
);
// Nominatim 搜尋以固定回應模擬，驗證 OSM 搜尋帶入表單與 AI 行程地理編碼流程
await context.route('https://nominatim.openstreetmap.org/**', (route) => {
  const url = route.request().url();
  const isSensoji = url.includes(encodeURIComponent('淺草寺'));
  const body = isSensoji
    ? [
        {
          name: '淺草寺',
          display_name: '淺草寺, 台東區, 東京, 日本',
          lat: '35.7148',
          lon: '139.7967',
          category: 'amenity',
          type: 'place_of_worship',
        },
      ]
    : [{ name: '東京站前飯店', display_name: '東京站前飯店, 千代田區, 東京, 日本', lat: '35.6812', lon: '139.7671' }];
  route.fulfill({
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify(body),
  });
});
// Overpass 最近車站查詢固定回應（優先端點 ovp.dresel.systems 亞洲區）
await context.route('https://ovp.dresel.systems/**', (route) =>
  route.fulfill({
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify({
      elements: [
        {
          lat: 35.6816,
          lon: 139.7672,
          tags: { name: '東京站前站', railway: 'station', station: 'subway' },
        },
      ],
    }),
  }),
);

const log = (message) => console.log(`[smoke] ${message}`);
const navTo = async (label) => {
  await page.locator('.step-nav button', { hasText: label }).click();
};

try {
  log(`開啟 ${baseUrl}`);
  await page.goto(baseUrl, { waitUntil: 'load' });
  await page.waitForSelector('h1:has-text("我的行程")');
  const versionBadge = (await page.locator('.app-version').innerText()).trim();
  if (!/^v\d+\.\d+\.\d+(?: #\d+)?$/.test(versionBadge)) {
    throw new Error(`頂欄版本標示格式異常：${versionBadge}`);
  }
  const footerVersion = (await page.locator('.app-footer').innerText()).trim();
  if (!footerVersion.includes('版本序') || !footerVersion.includes('commit')) {
    throw new Error(`頁尾版本資訊不完整：${footerVersion}`);
  }
  log(`版本標示：${versionBadge}｜${footerVersion}`);

  const iconCheck = await page.evaluate(async () => {
    const manifest = await (await fetch('./manifest.webmanifest')).json();
    const icons = manifest.icons ?? [];
    const missing = [];
    for (const icon of icons) {
      const res = await fetch(icon.src, { cache: 'no-store' });
      if (!res.ok) missing.push(icon.src);
    }
    const appleHref = document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href') ?? '';
    const appleRes = appleHref ? await fetch(appleHref, { cache: 'no-store' }) : null;
    return {
      count: icons.length,
      hasMaskable: icons.some((icon) => (icon.purpose ?? '').includes('maskable')),
      missing,
      appleOk: Boolean(appleRes && appleRes.ok),
    };
  });
  if (iconCheck.count < 4 || !iconCheck.hasMaskable || iconCheck.missing.length > 0) {
    throw new Error(`manifest 圖示不完整：${JSON.stringify(iconCheck)}`);
  }
  if (!iconCheck.appleOk) throw new Error('apple-touch-icon 無法讀取');

  log('步驟 1：新增行程');
  await page.getByRole('button', { name: '新增行程' }).click();
  await page.fill('input[name="name"]', '東京五日');
  await page.fill('input[name="originName"]', '台北');
  await page.fill('input[name="originTimezone"]', 'Asia/Taipei');
  await page.fill('input[name="startDate"]', '2026-04-01');
  await page.fill('input[name="endDate"]', '2026-04-05');
  await page.fill('input[name="travelers"]', '2');
  await page.fill('input[name="primaryCurrency"]', 'TWD');
  await page.getByRole('button', { name: '建立並開啟' }).click();
  await page.waitForSelector('h2:has-text("步驟 2：骨架與預算設定")');

  log('步驟 2：切段並儲存草稿骨架');
  const navSelect = page.locator('select[name="navigationProvider"]');
  if ((await navSelect.inputValue()) !== 'google') throw new Error('導航系統預設不是 Google Maps');
  const navOptions = await navSelect.locator('option').allTextContents();
  if (!navOptions.includes('高德地圖') || !navOptions.includes('百度地圖')) {
    throw new Error(`導航系統選項不完整：${navOptions.join('、')}`);
  }
  await page.getByRole('button', { name: '新增一段' }).click();
  let cards = page.locator('[data-segment-card]');
  await cards.nth(0).locator('[name="segDest"]').fill('東京');
  await cards.nth(0).locator('[name="segStart"]').fill('2026-04-01');
  await cards.nth(0).locator('[name="segEnd"]').fill('2026-04-04');
  await cards.nth(0).locator('[name="segTimezone"]').fill('Asia/Tokyo');
  await cards.nth(0).locator('[name="segBudgetAmount"]').fill('5000');
  await cards.nth(0).locator('[name="segBudgetCurrency"]').fill('TWD');
  await page.getByRole('button', { name: '新增一段' }).click();
  cards = page.locator('[data-segment-card]');
  await cards.nth(1).locator('[name="segDest"]').fill('京都');
  await cards.nth(1).locator('[name="segStart"]').fill('2026-04-04');
  await cards.nth(1).locator('[name="segEnd"]').fill('2026-04-05');
  await cards.nth(1).locator('[name="segTimezone"]').fill('Asia/Tokyo');
  await page.getByRole('button', { name: '儲存骨架與預算設定' }).click();
  await page.waitForSelector('.banner-ok:has-text("骨架與預算設定已儲存")');

  log('步驟 3：填寫去程城市間交通');
  await navTo('城市間交通');
  await page.waitForSelector('h2:has-text("步驟 3：城市間交通")');
  const transferCards = page.locator('.transfer-card');
  if ((await transferCards.count()) !== 3) throw new Error('應有 3 筆自動城市間交通節點');
  await transferCards.nth(0).getByRole('button', { name: '編輯／填寫' }).click();
  let form = page.locator('[data-transfer-form]');
  await form.locator('select[name="mode"]').selectOption('plane');
  await form.locator('input[name="departure"]').fill('2026-04-01T08:00');
  await form.locator('input[name="arrival"]').fill('2026-04-01T12:00');
  await form.getByRole('button', { name: '儲存' }).click();
  await page.waitForSelector('.banner-ok:has-text("已儲存去程城市間交通")');
  await transferCards.nth(0).locator('a', { hasText: 'Google Flights' }).waitFor();

  log('步驟 4：以 OSM 搜尋帶入住宿座標並儲存東京住宿');
  await navTo('住宿');
  await page.waitForSelector('h2:has-text("步驟 4：住宿")');
  await page.locator('.lodging-card').nth(0).getByRole('button', { name: '新增住宿' }).click();
  form = page.locator('[data-lodging-form]');
  await form.locator('[name="coordSearch"]').fill('東京站前飯店');
  await form.getByRole('button', { name: '搜尋地點' }).click();
  await form.locator('.search-result').getByRole('button', { name: '帶入' }).click();
  const pickedLat = await form.locator('[name="lat"]').inputValue();
  const pickedLng = await form.locator('[name="lng"]').inputValue();
  const pickedName = await form.locator('[name="name"]').inputValue();
  const pickedAddress = await form.locator('[name="address"]').inputValue();
  if (pickedLat !== '35.6812' || pickedLng !== '139.7671') {
    throw new Error(`OSM 搜尋未帶入座標：${pickedLat},${pickedLng}`);
  }
  if (pickedName !== '東京站前飯店' || !pickedAddress.includes('千代田區')) {
    throw new Error('OSM 搜尋未帶入名稱或地址');
  }
  await form.locator('select[name="pricingMode"]').selectOption('perNight');
  await form.locator('[name="pricingAmount"]').fill('5000');
  await form.locator('[name="pricingCurrency"]').fill('TWD');
  await form.getByRole('button', { name: '儲存' }).click();
  await page.waitForSelector('.banner-ok:has-text("已儲存「東京」住宿")');
  await page.locator('.lodging-card').nth(0).getByRole('button', { name: '查詢最近車站' }).click();
  await page.waitForSelector('.lodging-card:has-text("最近車站：東京站前站（捷運／地鐵站")');
  await page.waitForSelector('.banner-ok:has-text("已查到並儲存最近車站")');

  log('步驟 5：新增景點、初始化 Leaflet 地圖並分配到 4/1');
  await navTo('景點');
  await page.waitForSelector('h2:has-text("步驟 5：景點")');
  await page.waitForSelector('.place-card .station-info:has-text("東京站前站")');
  const placeCard = page.locator('.place-card').nth(0);
  await placeCard.getByRole('button', { name: '新增景點', exact: true }).click();
  form = page.locator('[data-place-form]');
  await form.locator('[name="name"]').fill('淺草寺');
  await form.locator('[name="lat"]').fill('35.7148');
  await form.locator('[name="lng"]').fill('139.7967');
  await form.locator('[name="stayMinutes"]').fill('90');
  await form.locator('[name="mustVisit"]').check();
  await form.getByRole('button', { name: '新增景點' }).click();
  await page.waitForSelector('.banner-ok:has-text("已新增景點「淺草寺」")');
  await page.waitForTimeout(300);
  if ((await page.locator('.place-card .leaflet-container').count()) === 0) {
    throw new Error('Leaflet 地圖未初始化');
  }
  const poolItem = page.locator('.pool-item').filter({ hasText: '淺草寺' });
  await poolItem.locator('select').selectOption('2026-04-01');
  await page.waitForSelector('.banner-ok:has-text("已分配到 2026-04-01")');
  await page.locator('.assigned-item').filter({ hasText: '淺草寺' }).waitFor();

  log('步驟 5：新增第二個景點「銀座」供拖曳排序測試');
  await placeCard.getByRole('button', { name: '新增景點', exact: true }).click();
  form = page.locator('[data-place-form]');
  await form.locator('[name="name"]').fill('銀座');
  await form.locator('[name="lat"]').fill('35.6717');
  await form.locator('[name="lng"]').fill('139.765');
  await form.locator('[name="stayMinutes"]').fill('60');
  await form.locator('.tag-suggestions').getByRole('button', { name: '加入標籤 美食' }).click();
  if ((await form.locator('input[name="tags"]').inputValue()) !== '美食') {
    throw new Error('標籤建議未帶入輸入框');
  }
  await form.locator('input[name="tags"]').fill('');
  await form.getByRole('button', { name: '新增景點' }).click();
  await page.waitForSelector('.banner-ok:has-text("已新增景點「銀座」")');
  await page.locator('.pool-item').filter({ hasText: '銀座' }).locator('select').selectOption('2026-04-01');
  await page.waitForSelector('.banner-ok:has-text("已分配到 2026-04-01")');
  await page.locator('.assigned-item').filter({ hasText: '銀座' }).waitFor();
  const step5PlaceText = await page
    .locator('[data-day-date="2026-04-01"] .assigned-item')
    .filter({ hasText: '淺草寺' })
    .innerText();
  if (!/\d{2}:\d{2}～\d{2}:\d{2}（預估）/.test(step5PlaceText)) {
    throw new Error(`步驟 5 每日景點未顯示預估時間：${step5PlaceText}`);
  }

  log('回到上方浮動按鈕：向下捲動後出現、點擊後回到頂端並隱藏');
  await page.evaluate(() => window.scrollTo(0, 1200));
  await page.waitForFunction(() => {
    const button = document.querySelector('.back-to-top');
    return button instanceof HTMLElement && !button.hidden;
  });
  await page.locator('.back-to-top').click();
  await page.waitForFunction(() => window.scrollY < 5, null, { timeout: 5000 });
  await page.waitForFunction(() => {
    const button = document.querySelector('.back-to-top');
    return button instanceof HTMLElement && button.hidden;
  });

  log('步驟 5：從每日清單點「編輯」會開啟景點表單並捲進畫面；最早抵達時間可儲存');
  {
    const editItem = page.locator('.assigned-item').filter({ hasText: '淺草寺' });
    await editItem.evaluate((node) => node.scrollIntoView({ block: 'center' }));
    await editItem.getByRole('button', { name: '編輯', exact: true }).click();
    let editForm = page.locator('[data-place-form]');
    await editForm.waitFor();
    const heading = await editForm.locator('h4').textContent();
    if (!heading || !heading.includes('編輯景點：淺草寺')) {
      throw new Error(`點擊編輯未開啟對應景點表單：${heading ?? '(無標題)'}`);
    }
    const inView = await editForm.evaluate((node) => {
      const r = node.getBoundingClientRect();
      return r.bottom > 0 && r.top < window.innerHeight;
    });
    if (!inView) throw new Error('點擊編輯後表單未捲入畫面');
    await editForm.locator('input[name="earliestArrivalTime"]').fill('11:30');
    await editForm.getByRole('button', { name: '儲存變更' }).click();
    await page.waitForSelector('.banner-ok:has-text("已更新景點「淺草寺」")');
    await editItem.getByRole('button', { name: '編輯', exact: true }).click();
    editForm = page.locator('[data-place-form]');
    await editForm.waitFor();
    const savedEarliest = await editForm.locator('input[name="earliestArrivalTime"]').inputValue();
    if (savedEarliest !== '11:30') throw new Error(`最早抵達時間未儲存：${savedEarliest}`);
    await editForm.locator('input[name="earliestArrivalTime"]').fill('');
    await editForm.getByRole('button', { name: '儲存變更' }).click();
    await page.waitForSelector('.banner-ok:has-text("已更新景點「淺草寺」")');
    await editItem.getByRole('button', { name: '編輯', exact: true }).click();
    editForm = page.locator('[data-place-form]');
    await editForm.waitFor();
    const clearedEarliest = await editForm.locator('input[name="earliestArrivalTime"]').inputValue();
    if (clearedEarliest !== '') throw new Error(`最早抵達時間未清除：${clearedEarliest}`);
    await editForm.getByRole('button', { name: '取消' }).click();
  }

  log('步驟 5：拖曳排序（Pointer Events）— 把「銀座」拖到「淺草寺」之前');
  {
    const day1 = page.locator('[data-day-date="2026-04-01"]');
    await day1.evaluate((node) => node.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(150);
    const handle = day1.locator('.assigned-item').filter({ hasText: '銀座' }).locator('.drag-handle');
    const handleBox = await handle.boundingBox();
    const firstBox = await day1.locator('.assigned-item').first().boundingBox();
    if (!handleBox || !firstBox) throw new Error('拖曳把手或目標項目不存在');
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    // 先小幅移動通過拖曳啟動門檻，再移到第一項上半部（插入最前）
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2 + 10, {
      steps: 4,
    });
    await page.mouse.move(firstBox.x + 24, firstBox.y + firstBox.height * 0.25, { steps: 12 });
    await page.mouse.up();
    await page.waitForSelector('.banner-ok:has-text("已調整「銀座」順序")');
    const firstItemText = await day1.locator('.assigned-item').nth(0).innerText();
    if (!firstItemText.includes('銀座')) throw new Error(`拖曳後 4/1 首項應為銀座，實際：${firstItemText}`);
  }

  log('步驟 5：AI 行程 Markdown 匯入（解析、地理編碼、草稿、分配）');
  await page.getByRole('button', { name: '匯入 AI 行程 Markdown' }).click();
  const aiFileBtn = page.locator('.ai-import-panel .file-btn');
  await aiFileBtn.waitFor();
  const aiFileInView = await aiFileBtn.evaluate((node) => {
    const r = node.getBoundingClientRect();
    return r.bottom > 0 && r.top < window.innerHeight;
  });
  if (!aiFileInView) throw new Error('點擊匯入 AI 行程 Markdown 後未捲到「選擇 .md 檔」位置');
  await page.locator('.ai-import-panel textarea[name="aiMdText"]').fill(
    '## 2026-04-03（五）東京\n1. 淺草寺（停留 90 分，必去）\n  - 備註：AI 匯入測試',
  );
  await page.getByRole('button', { name: '解析並查詢座標' }).click();
  await page.waitForSelector('.ai-import-panel button:has-text("確認套用")', { timeout: 15000 });
  const clearExistingBox = page.locator('.ai-import-panel input[name="clearExisting"]');
  if ((await clearExistingBox.count()) !== 1) throw new Error('AI 匯入預覽缺少清除舊景點選項');
  if (await clearExistingBox.isChecked()) throw new Error('清除舊景點選項預設應未勾選');
  await clearExistingBox.check();
  await page.waitForSelector('.ai-import-panel .field-hint:has-text("已勾選：將先刪除全部")');
  await page.locator('.ai-import-panel input[name="clearExisting"]').uncheck();
  await page.waitForSelector('.ai-import-panel .field-hint:has-text("未勾選：保留手動景點")');

  log('步驟 5：切到其他步驟再回步驟 5，驗證 AI 匯入草稿卡片');
  await navTo('檢查');
  await page.waitForSelector('h2:has-text("步驟 7：檢查")');
  await navTo('景點');
  await page.waitForSelector('.ai-draft-card');
  await page.locator('.ai-draft-card').getByRole('button', { name: '繼續預覽' }).click();
  await page.waitForSelector('.ai-import-panel button:has-text("確認套用")', { timeout: 5000 });

  await page.getByRole('button', { name: '確認套用' }).click();
  await page.waitForSelector('.banner-ok:has-text("已從 AI 行程匯入：新增 1、更新 0、刪除 0")');
  const draftLeftover = await page.evaluate(() => localStorage.getItem('schedmytour:ai-import-draft:v1'));
  if (draftLeftover !== null && draftLeftover !== '{}') {
    throw new Error(`匯入後草稿未清除：${draftLeftover}`);
  }
  await navTo('檢查');
  await navTo('景點');
  await page.waitForSelector('h2:has-text("步驟 5：景點")');
  if ((await page.locator('.ai-draft-card').count()) !== 0) throw new Error('匯入後草稿卡片仍存在');
  await page.locator('[data-day-date="2026-04-03"] .assigned-item:has-text("淺草寺")').waitFor();
  await page
    .locator('[data-day-date="2026-04-03"] .assigned-item:has-text("淺草寺") .place-tags .tag')
    .filter({ hasText: '寺廟' })
    .waitFor();

  log('步驟 5：標籤篩選（寺廟）');
  await page.locator('.tag-filter').first().getByRole('button', { name: '寺廟 1' }).click();
  await page.waitForSelector('.tag-filter .field-hint:has-text("標籤篩選中")');
  if ((await page.locator('.assigned-item').filter({ hasText: '銀座' }).count()) !== 0) {
    throw new Error('標籤篩選後非寺廟景點仍顯示');
  }
  await page.locator('[data-day-date="2026-04-03"] .assigned-item:has-text("淺草寺")').waitFor();
  if (!(await page.locator('.drag-handle').first().isDisabled())) {
    throw new Error('標籤篩選中拖曳把手未停用');
  }
  if (!(await page.locator('.assigned-item button[title="上移"]').first().isDisabled())) {
    throw new Error('標籤篩選中上移按鈕未停用');
  }
  await page.locator('.tag-filter').first().getByRole('button', { name: '全部' }).click();
  await page.locator('.assigned-item').filter({ hasText: '銀座' }).waitFor();
  if ((await page.locator('.tag-filter .field-hint').count()) !== 0) {
    throw new Error('切回全部後篩選提示仍在');
  }

  log('步驟 5：標籤批次編輯（加入／移除）');
  const batchSelect = async () => {
    await page.getByRole('checkbox', { name: '選取 銀座' }).check();
    await page.locator('[data-day-date="2026-04-03"]').getByRole('checkbox', { name: '選取 淺草寺' }).check();
    await page.waitForSelector('.batch-tag-bar:has-text("已選取 2 個景點")');
  };
  await batchSelect();
  await page.locator('.batch-tag-bar input[name="batchTags"]').fill('美食, 夜景');
  await page.locator('.batch-tag-bar').getByRole('button', { name: '加入標籤' }).click();
  await page.waitForSelector('.banner-ok:has-text("已為 2 個景點加入標籤：美食、夜景")');
  for (const item of [
    page.locator('[data-day-date="2026-04-01"] .assigned-item').filter({ hasText: '銀座' }),
    page.locator('[data-day-date="2026-04-03"] .assigned-item').filter({ hasText: '淺草寺' }),
  ]) {
    const tagText = await item.locator('.place-tags').innerText();
    if (!tagText.includes('美食') || !tagText.includes('夜景')) {
      throw new Error(`批次加入標籤未套用：${tagText}`);
    }
  }
  const unselectedTagText = await page
    .locator('[data-day-date="2026-04-01"] .assigned-item')
    .filter({ hasText: '淺草寺' })
    .locator('.place-tags')
    .count();
  if (unselectedTagText !== 0) throw new Error('未選取的景點不應被加入標籤');
  if ((await page.locator('.batch-tag-bar').count()) !== 0) throw new Error('批次操作後批次列應消失');

  await batchSelect();
  await page.locator('.batch-tag-bar input[name="batchTags"]').fill('夜景');
  await page.locator('.batch-tag-bar').getByRole('button', { name: '移除標籤' }).click();
  await page.waitForSelector('.banner-ok:has-text("已從 2 個景點移除標籤：夜景")');
  for (const item of [
    page.locator('[data-day-date="2026-04-01"] .assigned-item').filter({ hasText: '銀座' }),
    page.locator('[data-day-date="2026-04-03"] .assigned-item').filter({ hasText: '淺草寺' }),
  ]) {
    const tagText = await item.locator('.place-tags').innerText();
    if (!tagText.includes('美食') || tagText.includes('夜景')) {
      throw new Error(`批次移除標籤結果不正確：${tagText}`);
    }
  }

  log('步驟 5：批次候選池操作（分配日期／移回／刪除）');
  await placeCard.getByRole('button', { name: '新增景點', exact: true }).click();
  form = page.locator('[data-place-form]');
  await form.locator('[name="name"]').fill('上野公園');
  await form.locator('[name="lat"]').fill('35.7141');
  await form.locator('[name="lng"]').fill('139.7744');
  await form.getByRole('button', { name: '新增景點' }).click();
  await page.waitForSelector('.banner-ok:has-text("已新增景點「上野公園」")');
  await page.getByRole('checkbox', { name: /選取 上野公園/ }).check();
  await page.waitForSelector('.batch-tag-bar:has-text("已選取 1 個景點")');
  await page.locator('.batch-tag-bar select[name="batchAssignDate"]').selectOption('2026-04-02');
  await page.waitForSelector('.banner-ok:has-text("已將 1 個景點分配到 2026-04-02")');
  await page.locator('[data-day-date="2026-04-02"] .assigned-item').filter({ hasText: '上野公園' }).waitFor();
  await page.locator('[data-day-date="2026-04-02"]').getByRole('checkbox', { name: /選取 上野公園/ }).check();
  await page.waitForSelector('.batch-tag-bar:has-text("已選取 1 個景點")');
  await page.locator('.batch-tag-bar').getByRole('button', { name: '移回候選池' }).click();
  await page.waitForSelector('.banner-ok:has-text("已將 1 個景點移回候選池")');
  await page.locator('.pool-item').filter({ hasText: '上野公園' }).waitFor();
  await page.locator('.pool-item').filter({ hasText: '上野公園' }).getByRole('checkbox').check();
  await page.waitForSelector('.batch-tag-bar:has-text("已選取 1 個景點")');
  page.once('dialog', (dialog) => void dialog.accept());
  await page.locator('.batch-tag-bar').getByRole('button', { name: '刪除所選' }).click();
  await page.waitForSelector('.banner-ok:has-text("已刪除 1 個景點")');
  if ((await page.locator('.pool-item').filter({ hasText: '上野公園' }).count()) !== 0) {
    throw new Error('批次刪除後景點仍存在');
  }

  log('步驟 6：檢查市區交通路段');
  await navTo('市區交通');
  await page.waitForSelector('h2:has-text("步驟 6：市區交通")');
  await page.locator('.leg-item').first().waitFor();

  log('步驟 7：檢查頁分組');
  await navTo('檢查');
  await page.waitForSelector('h2:has-text("步驟 7：檢查")');
  await page.locator('.check-summary').waitFor();
  await page.locator('.filter-bar .btn').first().waitFor();

  log('步驟 8：每日檢視、下載 ICS／Markdown、列印樣式');
  await navTo('總覽定案');
  await page.waitForSelector('h2:has-text("東京五日")');
  await page.locator('.overview-card').waitFor();
  await page.locator('.overview-card .place-tags .tag').filter({ hasText: '美食' }).first().waitFor();
  await page.locator('.overview-card a').filter({ hasText: /^出發（.+/ }).first().waitFor();
  await page.locator('.overview-card a').filter({ hasText: /^抵達（.+/ }).first().waitFor();
  await page.locator('.overview-card .itinerary-lodging a:has-text("Google Maps 導航")').first().waitFor();

  log('步驟 8：總覽標籤篩選（美食）');
  await page.locator('.overview-tag-filter').getByRole('button', { name: '美食 2' }).click();
  await page.waitForSelector('.overview-tag-filter .field-hint:has-text("Markdown／ICS 匯出仍包含全部景點")');
  const overviewDay0401 = page.locator('.itinerary-day:has(h4:has-text("2026-04-01"))');
  if ((await overviewDay0401.locator('.itinerary-places li').count()) !== 1) {
    throw new Error('總覽標籤篩選後 4/1 景點數不正確');
  }
  const overviewDay0401Text = await overviewDay0401.innerText();
  if (!overviewDay0401Text.includes('銀座') || overviewDay0401Text.includes('淺草寺')) {
    throw new Error(`總覽標籤篩選結果不正確：${overviewDay0401Text}`);
  }
  await page.locator('.overview-tag-filter').getByRole('button', { name: '全部' }).click();
  await overviewDay0401.locator('.itinerary-places li').filter({ hasText: '淺草寺' }).waitFor();

  await page.emulateMedia({ media: 'print' });
  const topbarDisplay = await page.locator('.topbar').evaluate((node) => getComputedStyle(node).display);
  const overviewDisplay = await page.locator('.overview-card').evaluate((node) => getComputedStyle(node).display);
  const overviewFilterDisplay = await page
    .locator('.overview-tag-filter')
    .evaluate((node) => getComputedStyle(node).display);
  await page.emulateMedia({ media: 'screen' });
  if (topbarDisplay !== 'none') throw new Error('列印樣式未隱藏頂欄');
  if (overviewDisplay === 'none') throw new Error('列印樣式把總覽區塊隱藏了');
  if (overviewFilterDisplay !== 'none') throw new Error('列印樣式未隱藏總覽標籤篩選列');
  if ((await page.getByRole('button', { name: '輸出到行程 widget' }).count()) !== 1) {
    throw new Error('步驟 8 缺少「輸出到行程 widget」按鈕');
  }

  const [icsDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '下載 ICS' }).click(),
  ]);
  const icsText = readFileSync(await icsDownload.path(), 'utf8');
  const icsUnfolded = icsText.replace(/\r\n /g, '');
  if (!icsText.startsWith('BEGIN:VCALENDAR') || !icsText.includes('SUMMARY:景點：淺草寺')) {
    throw new Error('ICS 內容不正確');
  }
  if (
    !icsUnfolded.includes('出發地 Google Maps 導航：https://www.google.com/maps/search/?api=1&query=') ||
    !icsUnfolded.includes('抵達地 Google Maps 導航：https://www.google.com/maps/search/?api=1&query=') ||
    !icsUnfolded.includes('URL:https://www.google.com/maps/search/?api=1&query=')
  ) {
    throw new Error('ICS 內容未包含城市間交通／住宿／景點 Google Maps 連結');
  }
  if (icsDownload.suggestedFilename() !== '東京五日.ics') {
    throw new Error(`ICS 檔名不正確：${icsDownload.suggestedFilename()}`);
  }
  const [mdDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '下載 Markdown' }).click(),
  ]);
  const mdText = readFileSync(await mdDownload.path(), 'utf8');
  if (!mdText.includes('# 東京五日') || !mdText.includes('淺草寺')) {
    throw new Error('Markdown 內容不正確');
  }
  if (!mdText.includes('- 標籤：美食')) {
    throw new Error('Markdown 內容未包含景點標籤');
  }
  if (
    !mdText.includes('- Google Maps 導航（出發）：https://www.google.com/maps/search/?api=1&query=') ||
    !mdText.includes('- Google Maps 導航（抵達）：https://www.google.com/maps/search/?api=1&query=') ||
    !mdText.includes('- Google Maps 導航：https://www.google.com/maps/search/?api=1&query=')
  ) {
    throw new Error('Markdown 內容未包含城市間交通／住宿 Google Maps 導航連結');
  }

  log('重新整理後資料仍在（IndexedDB）');
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('h1:has-text("我的行程")');
  const tripCard = page.locator('.trip-card').filter({ hasText: '東京五日' });
  await tripCard.waitFor();
  await tripCard.getByRole('button', { name: '開啟' }).click();
  await page.waitForSelector('h2:has-text("步驟 2：骨架與預算設定")');
  await navTo('住宿');
  await page.waitForSelector('.station-box:has-text("東京站前站")');

  log('Service Worker 離線載入');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // 讓第二次線上載入經過 SW，確保 HTML 與雜湊資產進快取
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('h1:has-text("我的行程")');
  const controlled = await page.evaluate(() => Boolean(navigator.serviceWorker.controller));
  if (!controlled) throw new Error('Service Worker 未接管頁面');
  await context.setOffline(true);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('h1:has-text("我的行程")', { timeout: 10000 });
  await page.locator('.trip-card').filter({ hasText: '東京五日' }).waitFor();
  await context.setOffline(false);

  log('PWA 更新提示：新版 Service Worker 等待時顯示提示並可重新載入');
  const swOnDisk = await readFile(path.join(distDir, 'sw.js'));
  swOverride = Buffer.concat([swOnDisk, Buffer.from('\n// smoke simulated update\n')]);
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration?.update();
  });
  await page.waitForSelector('.update-banner', { timeout: 15000 });
  const updateText = await page.locator('.update-banner').innerText();
  if (!updateText.includes('有新版本可用')) throw new Error(`更新提示文字不正確：${updateText}`);
  await page.evaluate(() => {
    window.__beforeUpdateReload = true;
  });
  await page.locator('.update-banner').getByRole('button', { name: '重新載入' }).click();
  await page.waitForFunction(() => !window.__beforeUpdateReload, null, { timeout: 15000 });
  await page.waitForSelector('h1:has-text("我的行程")', { timeout: 15000 });
  const swState = await page.evaluate(async () => {
    const ready = await navigator.serviceWorker.ready;
    const registration = await navigator.serviceWorker.getRegistration();
    return { active: ready.active?.state ?? null, waiting: Boolean(registration?.waiting) };
  });
  if (swState.active !== 'activated' || swState.waiting) {
    throw new Error(`更新後 Service Worker 狀態異常：${JSON.stringify(swState)}`);
  }
  if ((await page.locator('.update-banner').count()) !== 0) throw new Error('重新載入後更新提示未消失');

  log('Web Share Target：分享內容進匯入流程');
  const sharedUrl =
    'https://www.google.com/maps/place/%E6%B7%BA%E8%8D%89%E5%AF%BA/@35.7148,139.7967,17z';
  await page.goto(
    `${baseUrl}?title=Share&text=${encodeURIComponent('分享測試')}&url=${encodeURIComponent(sharedUrl)}`,
    { waitUntil: 'load' },
  );
  await page.waitForSelector('.share-card');
  if (page.url().includes('?')) throw new Error('分享查詢參數未從網址清除');
  await page.locator('.share-card').getByRole('button', { name: '匯入到「東京五日」' }).click();
  await page.waitForSelector('h2:has-text("步驟 5：景點")');
  await page.waitForSelector('.import-panel:has-text("可匯入 1 個景點")');
  const shareDraft = await page.locator('.import-panel textarea[name="pasteText"]').inputValue();
  if (!shareDraft.includes('分享測試')) throw new Error('分享文字未預填到匯入面板');

  if (errors.length > 0) {
    throw new Error(`頁面出現錯誤：\n${errors.join('\n')}`);
  }
  log('全部通過');
} catch (error) {
  console.error('[smoke] 失敗：', error);
  if (errors.length > 0) console.error('[smoke] 頁面錯誤：\n' + errors.join('\n'));
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
