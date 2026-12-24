# SchedMyTour

旅遊行程規劃 PWA（繁體中文、手機優先、可離線查看）。規格書見 [`SchedMyTour-spec-Gemini.md`](./SchedMyTour-spec-Gemini.md)，開發交接見 [`HANDOFF.md`](./HANDOFF.md)。

## 功能（步驟 1–8）

1. **行程列表**：新增／開啟／複製／刪除行程；JSON 匯出與匯入（版本驗證、衝突可選覆蓋或另存新）。
2. **骨架與預算**：出發地與時區、總日期區間、同行人數、幣別與匯率表、預算上限、每日活動上限（可留空＝不設限）、每日起始時間與導航系統（Google Maps／高德地圖／百度地圖）；切段（連續半開區間、可選填景點參考半徑留空＝不限）、破壞性變更前確認、自動同步城市間交通節點。
3. **城市間交通**：去程／段間／回程統一表單（含捷運／地鐵交通方式），可存草稿；Google Flights／Skyscanner 與區域訂票連結模板。
4. **住宿**：每段一筆住宿、每晚單價或總價；Trip.com（優先）、Booking.com、Agoda、Google 住宿搜尋連結；Overpass 最近車站查詢（5 km、15 秒逾時；依座標優先使用 ovp.dresel.systems 區域端點，再 fallback 多個全球公開鏡像、捷運優先後火車站、座標快取；查詢結果自動存入「最近車站名稱／直線距離」欄位並保存，查無資料或伺服器異常時可自行輸入；車站位置會顯示在步驟 5 地圖與資訊列供規劃參考）。
5. **景點**：候選池、Nominatim 搜尋（間隔 ≥ 1.1 秒、快取；查無結果或不可用時自動以 Photon／ArcGIS World Geocoder 備援並合併去重，加強民宿／商家 POI；同名地點優先目前段區域並標「區域內」、其他區域排後標「參考」，全數查無時以住宿／中心或區域中心產生標註「無法查找・以鄰近為參照」的結果；景點新增／編輯表單提供「用 OSM 搜尋景點帶入名稱與座標」，座標一律更新、名稱僅原空白時帶入）、Leaflet 地圖、結構化開放時間、分群建議分配、每日上移／下移與**拖曳排序**（Pointer Events，支援觸控與滑鼠：同日調整順序、跨日移動、拖回候選池／由候選池拖入日期，靠近畫面邊緣自動捲動；每日景點清單直接顯示預估抵達～離開時間，調整整體行程不必切到步驟 8）、**分類標籤**（常用標籤＋自訂標籤、表單自動完成建議、OSM 搜尋結果與 AI 匯入依 `category`／`type` 自動推測標籤可修改、每段標籤篩選；篩選中暫停拖曳排序）、**批次操作**（勾選多個景點一次加入或移除標籤、批次分配到日期、移回候選池、刪除所選、清除選取）、當日往返日（可編輯；尾段回程日可排程）、貼上文字／Google Maps 連結（含短連結嘗試展開）／KML／CSV／ICS 匯入、**AI 行程 Markdown 匯入**（固定模板：`## YYYY-MM-DD（三）目的地` 底下 `1. 景點（停留 90 分，必去）`，無座標景點以 Nominatim 查詢並在預覽確認後自動分配到對應日期；重新匯入新版時預覽新增／更新／刪除差異並取代舊版 AI 景點、保留手動景點，預覽可勾選「匯入前先清除本行程所有既有景點（含手動景點與候選池）」整份重來避免新舊干擾；日期標題支援 `YYYY/M/D`、`YYYY.M.D`、`YYYY年M月D日`；交通時間支援「交通 N 分」「車程 …」與「從酒店／前一個景點步行約 N 分鐘」「回程 N 分」，也支援 `- 交通：從上一個景點搭地鐵約 N 分鐘；路線：…`（路線文字保留在備註、時間寫入實際交通欄位），填入景點實際交通時間欄位供檢查估算採用，重排／刪除時清除失效舊值；支援「最早抵達 11:30」與備註「最快 11:30 以後抵達」，行程估算、C6 與 C9 不會早於該時刻）；Android 已安裝 PWA 支援 Web Share Target 分享匯入（2026-12-18 實機驗證系統分享選單；Google Maps 短連結若因 CORS 無法展開，會以分享標題查 Nominatim 定位並在匯入預覽確認）。
6. **市區交通**：直線距離粗估（步行 4 km/h；> 1.2 km 大眾運輸 20 km/h + 候車 10 分鐘）、Google Maps／高德／百度大眾運輸路線連結、實際搭乘時間回填（C4／C6／C7 優先採用）；隔日跨區且新段首日景點靠近前日住宿時，起點錨點自動改用前日住宿（終點仍為當日住宿），跨區長腿會觸發 C7 警告。
7. **檢查**：C1–C6 自動檢查（C3 距離限制改為可選填參考半徑、預設不限，超出僅提醒），加上 C7 每日路線合理性（當日估計交通過高、單一腿跨區過長、順序折返建議；當日往返日的交通過高與跨區長腿皆降級為提醒）、C8 疑似座標查錯偵測與 C9 首末日景點與去程抵達／回程出發時間衝突檢查，及 R1–R2 人工提醒；依嚴重度分組／篩選，點擊結果跳步驟並開啟對應編輯欄位。步驟 5 直接顯示本步驟檢查摘要；AI 匯入預覽會先顯示每日估計交通、座標／路線異常與 C9 首末日衝突警示。尾段（含回程日 `endDate`）納入可排程日，支援尾段回程日安排景點與當日往返。
8. **總覽與輸出**：離線每日行程檢視（顯示景點標籤，可按標籤篩選檢視；篩選僅影響畫面與列印）、ICS 行事曆檔（含 30 分鐘提醒）、Markdown 行程檔（含景點標籤）、列印／存成 PDF、輸出到小祕書 App 的「行程 widget」（以 `schedmytour://widget?...` 傳送目前行程，覆蓋更新小祕書桌面週行程清單小工具並排入 30 分鐘前提醒）；城市間交通（機場／港口等出發與抵達地）、住宿與景點在總覽、ICS（`URL`／`DESCRIPTION`）與 Markdown 皆附所選導航系統的導航連結（Google Maps／高德地圖／百度地圖；高德與百度自動轉換 WGS84 座標，適合無法使用 Google Maps 的地區）。

畫面捲離頂端後右下角會顯示「↑ 回到上方」浮動按鈕；步驟 5 按下「匯入 AI 行程 Markdown」會自動捲到面板的「選擇 .md 檔」位置，方便直接選檔或貼上內容。

所有資料只存在瀏覽器本機（IndexedDB，備援 localStorage），不上傳伺服器、不呼叫需要 API 金鑰的服務。

頂欄顯示目前版本（例如 `v0.2.0 #30`）：`#` 後為版本序（git 提交數，每次提交自動 +1），完整 semver、版本序與 commit 短碼顯示在頁尾。建置時由 `vite.config.ts` 注入；發佈時更新 `package.json` 的 `version`，沒有 git 的環境會退回 `v0.0.0`／未提供。

部署新版後，已開啟的 PWA 會在回到前景（或每 30 分鐘檢查）時偵測到新的 Service Worker，畫面下方顯示「有新版本可用（目前 vX #Y）」；按「重新載入」切換到新版，或按「稍後」繼續使用目前版本。Service Worker 快取名含 build id，切換後舊版快取會自動清除。

PWA 圖示來源為 `public/icons/icon.svg`（青色漸層底、紅色地圖釘與金色勾勾、虛線路徑）；提供 192／512 的 `any` 圖示、192／512 的 `maskable` 圖示（內容都在中央安全區）及 180×180 `apple-touch-icon.png`；`index.html` 含 iOS 主畫面與 Open Graph 頁面預覽 meta。

## 開發

```powershell
. M:\dev\tools\env.ps1   # M 槽可攜環境
cd M:\dev\projects\schedmytour
npm ci --ignore-scripts
npm run dev              # 本機開發
npm test                 # Vitest 單元測試
npm run typecheck        # tsc --noEmit
npm run build            # 產出 dist/
npm run smoke            # 端對端煙霧測試（需先 build，使用系統 Chrome／Edge）
```

- 技術棧：Vite 7 + TypeScript（原生 DOM）、Vitest、`fake-indexeddb`、Leaflet、`playwright-core`（僅煙霧測試用，不下載瀏覽器而是使用系統 Chrome／Edge；找不到時可用 `CHROME_PATH` 指定）。
- `npm run smoke` 會把 `dist/` 掛在 `/SchedMyTour/` 子路徑下，跑完新增行程→步驟 2–8→下載 ICS／Markdown→列印樣式→重新整理資料仍在→Service Worker 離線載入的完整流程。

## 部署到 GitHub Pages

GitHub 倉庫為 `https://github.com/ykcnet/SchedMyTour`（public）。首次部署步驟：

1. 本機已設定 remote `origin` 並推送 `main`：
   ```powershell
   git push -u origin main
   ```
2. 到倉庫 **Settings → Pages → Build and deployment → Source** 選 **GitHub Actions**（只需設定一次）。
3. `.github/workflows/deploy.yml` 會在 push 到 `main` 時執行 `npm ci`、`npm test`、`npm run build`，並把 `dist/` 發佈到 `https://ykcnet.github.io/SchedMyTour/`。

> 程式全部使用相對路徑（`base: './'`、manifest `start_url`／`scope`、Service Worker 相對註冊），不依賴倉庫名稱。

`vite.config.ts` 使用 `base: './'`、manifest 使用相對路徑 `start_url`／`scope`，`dist/.nojekyll` 與 Service Worker scope 皆已配合子路徑。

## 手機安裝與離線

- **Android Chrome**：開啟網址 → 網址列／選單「安裝應用程式」或「加到主畫面」；安裝後可離線開啟，已瀏覽過的 OSM 圖磚會由 Service Worker 快取。
- **iPhone Safari**：分享 → 「加入主畫面」；可離線開啟。iOS 可能回收長期未開的 PWA 儲存空間，請定期用頂欄「匯出 JSON 備份」。
- 離線時可查看行程、地圖（已快取圖磚）；Nominatim／Overpass 搜尋與外部訂票連結需要網路。

## 已知限制

- 手機實機（Android Chrome）安裝與離線已基本確認；煙霧測試在桌面 headless Chrome/Edge 跑過。Web Share Target 已於 2026-12-18 Android 實機驗證（Google Maps 分享選單可選 SchedMyTour）；短連結若因瀏覽器 CORS 無法展開，會以分享地點標題查 Nominatim 定位，查無結果時仍需改貼完整連結。
- 外部連結（Trip.com、Booking.com、Agoda、Skyscanner、Google Flights／Hotels／Maps、各地訂票網站）的查詢參數已依 2026-12-17 實際 HTTP 請求校正；這些網站參數可能改動，且 Agoda 以地名查詢時仍需在網站上按一次搜尋。Google Maps 短連結（maps.app.goo.gl）無法離線解析。
- 住宿與當日往返中心點可用 OSM（Nominatim）搜尋帶入座標與名稱／地址（需網路）；當日往返設定可新增／編輯（日期固定）／移除；景點未提供拖曳排序（以按鈕操作）。
- 單日行程（無段）可在步驟 3 以「新增手動交通」新增 `manual` 城市間交通（見規格 D24）；Google Maps 短連結會嘗試線上展開，若被瀏覽器跨來源限制擋住請改貼完整連結。
