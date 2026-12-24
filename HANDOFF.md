# schedmytour HANDOFF

> 更新：2026-12-18｜AI 匯入草稿持久化、步驟 5 檢查摘要、C7 行程合理性、C8 座標異常偵測、AI 匯入預覽提示、版本序顯示皆已提交並部署（`76c1167`，workflow `50218453864`）。
> 最新功能：地名搜尋區域優先（同名其他區域列參考）與查無時鄰近參照通知已上線（`0e234af`，v0.2.0・版本序 78）；前次：C7 跨區移動長腿（> 45 分或 > 12 km）降級為提醒（`ef22b11`，版本序 76）、搜尋備援 Photon／ArcGIS、隔日跨區前日住宿錨點、AI 匯入可清除全部舊景點（`fd790db`，版本序 74）、AI 行程提示詞新增交通路線格式（`- 交通：從…搭…約 N 分鐘；路線：…`）並保留路線備註（`3df926c`，版本序 71）、可選擇導航系統（Google Maps／高德地圖／百度地圖，含 WGS84 座標轉換）（`f7ceea3`，版本序 69）、步驟 5 匯入 AI 行程自動捲到「選擇 .md 檔」、浮動「↑ 回到上方」按鈕（`db950bc`，版本序 67）、步驟 5 每日景點顯示預估時間、當日往返日 C7 交通過高降級為提醒（`25c8217`，版本序 65）、景點最早抵達時間重匯保留＋前言班機抵達時間解析、城市間交通與住宿輸出附 Google Maps 導航（`ba3fc62`，版本序 63）、景點「編輯／新增」表單開啟後自動捲入畫面（`9418c3d`，版本序 61）、景點「最早抵達時間」與 AI 行程「最快 11:30 以後抵達」解析（C9／C6／行程估算不會早於此時間）（`8fc42cf`，版本序 59）、捷運（地鐵）交通方式、景點 OSM 搜尋帶入座標、AI 行程 Markdown 交通時間解析（`c7d0193`，版本序 57）、每日活動時數上限留空＝不設限（`d6b02f5`，版本序 55）、尾段回程日納入排程＋首末日 C9 抵達／出發衝突檢查＋AI 日期標題變體解析（`8b6722b`，版本序 53）、PWA 圖示改紅色地圖釘並收窄寬度（`5421ab8`，版本序 51）、AI 行程重新匯入差異預覽與取代舊版（`05b8b76`，版本序 49）、Google Maps 分享短連結無法展開時以分享標題查 Nominatim 定位（`c90928e`，版本序 41）、候選池批次操作（`b830477`，版本序 39）、標籤延伸到步驟 8 總覽與 Markdown 輸出（`b76ccd4`，版本序 38）、標籤批次編輯（`3f6882a`，版本序 37）、PWA 圖示與頁面預覽 meta（`e1b9db8`，版本序 36）；工作目錄乾淨；網站：https://ykcnet.github.io/SchedMyTour/（路徑大小寫敏感）

## 交接快照（2026-12-24）

- 線上最新：`https://ykcnet.github.io/SchedMyTour/`，`sw.js` BUILD_ID `0.2.0-81-055f89f`；工作目錄乾淨（功能 commit `055f89f`）。
- 最新功能：步驟 8「總覽與定案」新增「輸出到行程 widget」按鈕，將目前行程（交通、每晚住宿、景點與 30 分鐘前提醒）編碼成 `schedmytour://widget?v=1&d=...`，由小祕書 App（`com.miband.secretary`）接收後更新可調整大小的週行程清單 widget（週一～週日、每天時段與行程名稱、可切換週）並排入小祕書提醒；同一行程重複輸出會覆蓋更新。小祕書已加入 `ItineraryWidgetProvider`／`ItineraryWidgetRenderer`／`ItineraryWidgetStore`／`ItineraryWidgetImportActivity` 與 `kind=itinerary` 提醒，小祕書 Android 版已安裝驗證（`花東三日遊` 20 行程、18 提醒）。
- 驗證：`npx vitest run` 31 files／429 tests passed；`tsc --noEmit`、`npm run build`、`npm run smoke` 通過；Android 實機 WebAPK `v0.2.0 #81` 在步驟 8 點擊輸出，小祕書跳出「已更新行程 widget：花東三日遊（20 個行程…）」。
- 手機無線偵錯：以 mDNS 找到 `192.168.1.104`（adb TLS 埠變動，`adb mdns services` 查目前埠）。
- 目前無待修 bug；下一步等使用者回報實機操作或新需求。HANDOFF 詳細資料見文末「已做」與「驗證」區塊。

## 目前狀態

- [已做] 資料夾由 `ShedMyTour` 改名為 `schedmytour`（符合小寫 kebab-case），於專案內 `git init`（branch `main`）。
- [已做] 規格書 `SchedMyTour-spec-Gemini.md` 升為 v1.2 審查補正版；另補上 `Place.actualTravelToNextMinutes`、`actualTravelFromAnchorMinutes`、`actualTravelToAnchorMinutes`（4.5 實填交通時間的存放位置）。
- [已做] **T1 專案初始化**：Vite 7 + TypeScript + Vitest、`base: './'`（GitHub Pages 子路徑用）、PWA manifest／Service Worker／`.nojekyll`／圖示。
- [已做] **T2 資料模型**：`src/model/types.ts`、`dates.ts`（IANA 時區＋UTC 換算、半開區間日期）、`factories.ts`、`nodes.ts`（自動移動節點同步 `syncAutoTransfers`、複製行程 `cloneTripWithNewIds`）、`validate.ts`（JSON 匯入 schema 驗證與跨欄位規則：段區間連續覆蓋、DayTrip 每日一筆、order 由 1 連號）。
- [已做] **T3 檢查引擎**：`src/check/engine.ts` 純函式 `runChecks(trip)` 實作 C1–C6 與 R1–R2；critic 修正：錨點腿實填時間、DayTrip 無效中心座標一致處理、R1/R2 一律列提醒。
- [已做] **T4 儲存層**：`src/storage/db.ts`（IndexedDB 主、localStorage 備援；開啟失敗不快取 rejected promise）、`src/storage/export.ts`（匯出、衝突偵測、合併；saveAsNew 同名自動編號、overwrite 只取代一筆）。
- [已做] **critic 第二意見**（T1–T4）已處理：匯率 0／負數改由 C5 報錯不擋匯入；SW 改導覽 network-first、資產 stale-while-revalidate、OSM 圖磚 cache-first；測試補 +1 天抵達、時間相接不算重疊、C6 邊界、1.2 km 門檻、匯入同名流程。
- [已做] **T5 導覽外殼＋步驟 1 行程列表、步驟 2 骨架與預算設定**：
  - `src/ui/app.ts`、`dom.ts`、`files.ts`、`status.ts`、`skeleton.ts`
  - 步驟 1：新增（表單驗證）、開啟、複製、刪除（確認）、JSON 匯出（常駐於頂欄）、JSON 匯入（版本／schema 驗證、衝突時可選覆蓋或另存新）。
  - 步驟 2：基本設定、匯率表（每行 `幣別=匯率`）、段列表新增／移除、儲存前驗證連續覆蓋、破壞性變更（景點移回候選池／DayTrip 刪除／刪段／Transfer 移除）先顯示摘要確認再套用；變更後 `syncAutoTransfers` 保留可對應節點的已填內容。
  - 八步導覽列可任意跳步；狀態（未開始／進行中／有警告／已完成）依 `status.ts` 計算；步驟 7 已接上唯讀檢查結果預覽（可點擊跳步驟）；步驟 3–6、8 為占位頁。
  - 測試：9 個測試檔、115 個測試全通過；`tsc --noEmit`、`vite build` 通過。

- [已做] **T6 城市間交通（步驟 3）**：
  - `src/ui/transfer.ts`：`buildTransferUpdate`（表單套用、可存草稿、價格驗證）、`isCompleteTransfer`。
  - `src/ui/searchLinks.ts`：集中式連結模板（Google Flights、Skyscanner、台灣高鐵／台鐵、JR 東日本／西日本、高速巴士、Google 搜尋 fallback）；出發日期時間有效才產生航班連結；全部為 https 外部連結、不帶 API 金鑰。
  - `app.ts` `renderStep3`／`renderTransferCard`／`renderTransferForm`：節點卡片、草稿／已完成標示、搜尋與訂票連結、完整 Transfer 編輯表單（交通方式、雙端名稱／時區、當地日期時間、班次、價格＋幣別、車站／機場、訂位代號、備註）。
  - 測試：10 files、124 tests passed。

- [已做] **T7 住宿（步驟 4）**：
  - `src/ui/lodging.ts`：`buildLodgingUpdate`（新增／編輯住宿、雙計價模式、手動車站資訊、座標與金額驗證）。
  - `src/ui/lodgingLinks.ts`：訂房連結模板，**Trip.com 排第一（使用者主要使用）**，其後 Booking.com、Agoda、Google 住宿搜尋；帶入目的地、入住／退房日期、人數（預算上限由 UI 提示手動篩選）。
  - `src/services/overpass.ts`：`lookupNearestStation`（半徑 5 km、timeout 15 秒；先捷運／地鐵含 subway_entrance，查無 fallback 火車站，再無回 none；429／504 → rate-limited、逾時／網路／其他錯誤分流；found／none 依座標小數 4 位快取於 localStorage `schedmytour:station-cache:v1`，失敗不快取可重試）。
  - 模型新增 `Lodging.nearestStation`（手動車站名稱、距離、kind）與 schema 驗證。
  - `app.ts` 步驟 4：每段住宿卡片（訂房連結、預算提示、手動／自動車站顯示、查詢／重新查詢按鈕）＋完整住宿表單；儲存後清除該段車站查詢快取結果。
  - 測試：13 files、145 tests passed（Overpass 以 mock fetch 測 found／none／限流／逾時／快取／快取壞資料，未打真實 Overpass）。

- [已做] **T8 景點（步驟 5）**：
  - 依賴新增 `leaflet`（1.9.4）與 `@types/leaflet`。
  - `src/services/nominatim.ts`：`createNominatimClient`（請求排隊、間隔 ≥ 1.1 秒、明確搜尋才送出、localStorage 快取、429／504／逾時／網路錯誤分類、不快取失敗）。
  - `src/ui/places.ts`：景點新增／編輯／刪除；結構化開放時間文字解析與格式化（`mon-fri 09:00-21:00`、`sun closed`）；`movePlaceToDay`／`reorderPlace`；`dayAnchor`／`distanceToAnchor`／`suggestDayForPlace`；`applyAssignmentSuggestion`（必去優先，依最近中心點分日，新景點以最近鄰居排序接在既有順序後）。
  - `src/ui/dayTrip.ts`：當日往返日新增（日期須在段排程日內、每日最多一筆、中心座標、半徑預設 3 km、來回交通時間可空）與移除。
  - `src/ui/importPlaces.ts`：貼上文字／Google Maps 連結／座標／多行「名稱+座標」解析；KML、CSV（name／lat／lng 別名、引號、BOM）、ICS（含 GEO 建景點並把時間地點寫入備註，無 GEO 列預覽）解析；`addImportedPlaces` 一律進候選池未分配。
  - `src/ui/app.ts` 步驟 5：每段卡片含新增景點表單、匯入面板（預覽可匯入／未解析清單、確認才寫入）、Nominatim 搜尋（結果一鍵加入候選池）、Leaflet 地圖（circleMarker：住宿藍、當日往返中心橘、已分配綠、候選灰；彈窗用 textContent 防 XSS）、每日排程（上移／下移／移回候選池）、當日往返表單與移除、候選池（顯示距住宿距離與最近中心建議日、下拉分配日期、編輯／刪除）、套用分群建議。
  - 測試：17 files、181 tests passed（Nominatim／分群／匯入解析皆為單元測試）。

- [已做] **T9 市區交通（步驟 6）**：
  - `src/ui/transit.ts`：`buildDayTransitLegs`（住宿／當日往返中心→首景點、相鄰景點、末景點→住宿／中心；直線距離＋4.5 粗估；實填優先；`isEstimate` 標示）、`googleMapsTransitUrl`（`api=1`、起訖座標、`travelmode=transit`）、`summarizeDayTransit`、`buildSegmentTransitDays`、`buildLegActualUpdate`（寫回／清除實填時間，空白 → null）。
  - `src/ui/app.ts` 步驟 6：每段每日路段清單（起訖、直線 km、粗估分鐘、估算／實填標示、Google Maps 路線連結、實際搭乘時間輸入＋儲存／清除）、每日交通合計（實填優先、估算段數）；無景點日只提示到步驟 5 分配。
  - 測試：18 files、191 tests passed。

- [已做] **T10 檢查頁完整 UI（步驟 7）**：
  - `src/ui/checkNav.ts`：`planCheckNavigation(result)` 將每條檢查結果映射到步驟、要開啟的表單與要聚焦的欄位選擇器（C1／C5 住宿 → 步驟 4 住宿表單；Transfer 相關 → 步驟 3 表單；C5 匯率／總預算 → 步驟 2 對應欄位；C2 段區間 → 段列表；步驟 5 有 placeId → 編輯景點表單；否則依日期／段捲動到當日區塊／段卡片）。
  - `src/ui/app.ts` 步驟 7：嚴重程度摘要、篩選按鈕（全部／錯誤／警告／提醒）、分組清單，點擊結果執行跳轉並開啟表單、捲動與聚焦欄位；對應表單／卡片加上 `data-*` 標記供定位。
  - 測試：19 files、199 tests passed。

- [已做] **T11 總覽與輸出（步驟 8）**：
  - `src/ui/itinerary.ts`：`buildItineraryDays`（每日景點順序、預估抵達／離開時間、交通路段、當晚住宿）、`googleMapsPlaceUrl`。
  - `src/export/ics.ts`：`buildIcs`（城市間交通 UTC 事件＋VALARM、住宿全天事件、每日景點事件含 30 分鐘提醒與預設 60 分鐘、RFC 5545 文字跳脫與 75 octets 折行、依時間排序、CRLF）。
  - `src/export/markdown.ts`：`buildMarkdown`（基本資訊、城市間交通、每日行程、市區交通、住宿聯絡資訊與 Google Maps 連結）。
  - `src/export/filenames.ts`：`safeBaseName`、`tripExportFileName`。
  - `src/ui/app.ts` 步驟 8：離線每日行程檢視（城市間交通、每日景點順序與預估時間、市區交通、當晚住宿名稱／地址／電話／訂位代號／備註、景點與路線的 Google Maps 連結）＋下載 ICS、下載 Markdown、列印／存成 PDF（`window.print()`）；列印樣式 `@media print` 隱藏頂欄、步驟列、按鈕與提示，列印區塊為 `.print-area`。
  - 測試：22 files、219 tests passed。

- [已做] **T12 桌面端對端煙霧測試＋部署準備**：
  - `scripts/smoke.mjs`（`npm run smoke`，devDependency `playwright-core` 使用系統 Chrome／Edge，不需下載瀏覽器）：把 `dist/` 掛在 `/SchedMyTour/` 子路徑，headless 走完新增行程→步驟 2 切段→步驟 3 去程交通→步驟 4 住宿→步驟 5 新增景點／Leaflet 地圖初始化／分配日期→步驟 6 路段→步驟 7 檢查頁→步驟 8 列印媒體查詢（`.topbar` 隱藏、`.overview-card` 顯示）／下載 ICS 與 Markdown 並檢查檔名與內容→重新整理 IndexedDB 資料仍在→Service Worker 接管後離線重新載入成功。
  - `README.md`：功能、開發指令、GitHub Pages 部署步驟、手機安裝與離線說明、已知限制。
  - `.github/workflows/deploy.yml`：push `main` 時 `npm ci` → `npm test` → `npm run build` → 發佈 Pages。
  - 注意：`git remote` 尚未設定、沒有 `gh` CLI，**尚未實際 push 或部署**。

- [已做] **後續改進（住宿／當日往返中心點 OSM 搜尋）**：
  - `src/ui/coordinateSearch.ts`：表單內嵌 Nominatim 搜尋框（按鈕／Enter 才送出，與景點搜尋共用同一個 client、1.1 秒間隔與快取）；`applyLodgingSearchPick`（座標必填更新，名稱／地址僅在原空白時帶入）、`applyDayTripSearchPick`（座標更新，名稱僅空白時帶入）。
  - `src/ui/app.ts`：住宿表單與當日往返表單各加入「用 OSM 搜尋…帶入座標」搜尋框。
  - `scripts/smoke.mjs`：加入 mock Nominatim 回應，驗證住宿搜尋帶入座標／名稱／地址；smoke 再次通過。
  - 測試：23 files、222 tests passed。

- [已做] **外部連結模板網路實測與校正**（2026-12-17，實際 HTTP 請求）：
  - 可正常連線且保留參數：Trip.com（200，參數保留）、Booking.com（202 為 bot 驗證頁，參數保留）、Google Hotels（200）、Google Maps 路線／搜尋（200）、台灣高鐵（200）、台鐵（200 轉址正常）、えきねっと（200）、JR おでかけネット（200）。
  - Google Flights 被導到 Google 驗證頁、Skyscanner 被導到 captcha（路徑保留），無法在伺服器端確認結果頁，但網址格式保留。
  - **Agoda 修正**：原 `/search?textToSearch=...` 會被轉到首頁且參數消失；依 2026 實測格式改為 `https://www.agoda.com/?textToSearch=...&checkIn=...&checkOut=...&los=<晚數>&rooms=1&adults=<人數>`（`los` 以 `diffDays` 計算）。
  - **日本高速巴士連結修正**：`https://www.j-bus.co.jp/` 在本機 TLS 連線失敗，改用 `https://www.kakuyasubus.jp/`（HTTP 200）。

- [已做] **後續改進（當日往返編輯、短連結展開、單日行程 manual Transfer）**：
  - **當日往返編輯**：`buildDayTripUpsert` 新增可選 `editingDayTripId`（保留 id；改日期時排除自身、不可與其他設定撞期；找不到 id 出錯）；`app.ts` 當日往返卡片新增「編輯當日往返」按鈕，表單預填既有值並以更新模式儲存（日期固定，如需換日可移除後重加或改資料）。
  - **Google Maps 短連結展開**：`importPlaces.ts` 新增 `isMapsShortLink`、`resolveMapsShortLink`（fetch follow redirect、8 秒逾時）、`parsePastedTextResolvingShortLinks`；`app.ts` 貼上解析改用非同步版本，短連結展開失敗或展開後無座標會列在未解析並附原因（瀏覽器 CORS 可能擋住，屬盡力而為）。
  - **單日行程手動 Transfer**：`NodeType` 新增 `'manual'`（`fromSegmentId`／`toSegmentId` 皆為 `null`）；驗證器新增 manual 規則；C2 對 manual 略過日期銜接但保留草稿、時序與重疊檢查；`syncAutoTransfers` 同步時保留 manual（含無段情況）；`transfer.ts` 新增 `addManualTransfer`；步驟 3 單日行程顯示「新增手動交通」按鈕並可編輯／刪除；規格書更新 3.2／3.3／4.2／4.6／C2 與決策 D24。
  - 測試：23 files、235 tests passed；`npm run smoke` 通過。

- [已做] **critic 第二意見（後續改進）已處理**：
  - 短連結解析加入 request token（`importParseSeq`），舊的非同步結果不會覆蓋新解析；新解析開始時先清掉舊 `importPreview`，避免誤按確認匯入。
  - `status.ts` 單日行程：步驟 4–6 視為略過（已完成），無手動交通時步驟 3 也視為完成，步驟 7／8 可完成；有手動交通草稿時步驟 3／7／8 為進行中。
  - `validate.ts`：非單日行程含 `manual` Transfer 會被匯入驗證拒絕（規格 3.3 與 D24 已補）。
  - ICS／Markdown 補上 `manual` 節點標籤「手動交通」。
  - `importPlaces.ts` 支援 URL 編碼座標（`%2C`）於 `q=`／`@` 連結；補測試。
  - 測試：23 files、238 tests passed；smoke 通過。

- [已做] **Web Share Target（Android 加分項，規格 4.6）**：
  - `public/manifest.webmanifest` 新增 `share_target`：`action: "./"`、`method: "GET"`、`params` 為 `title`／`text`／`url`。
  - `src/ui/shareTarget.ts`：`sharedTextFromParams`（text 與 url 合併、url 已含於 text 時不重複、只有 title 時用 title）；`src/ui/shareTarget.test.ts` 4 個測試。
  - `src/ui/app.ts`：啟動時讀取分享查詢參數並以 `history.replaceState` 清除網址；行程列表顯示「收到分享的內容」卡片，選擇行程後進入步驟 5 第一段的匯入面板，`textarea` 預填分享文字（`importDraftText`）並自動非同步解析（短連結展開、request token 防競態），可確認匯入或取消；行程尚無段時導到步驟 2 並提示；單日行程導到步驟 3 並提示。
  - `scripts/smoke.mjs` 新增分享匯入流程（直接開啟帶 share 參數的網址 → 分享卡片 → 匯入到「東京五日」→ 步驟 5 匯入面板預覽 1 個景點、文字已預填、網址參數已清除）。
  - 測試：24 files、242 tests passed；smoke 通過。

- [已做] **修正住宿附近車站查詢（Overpass 多端點 fallback）**：
  - 實測發現公開 Overpass 端點不穩：官方 `overpass-api.de` 回 502 at capacity 或逾時；`overpass.kumi.systems`／`overpass.private.coffee` 以 HTTP 200 回傳 HTML runtime error 頁（資料庫維護）；`overpass.osm.jp`／`overpass.openstreetmap.ru` 連線失敗或逾時。舊程式碼只打官方單一端點，且把 HTTP 200 HTML 誤判為網路錯誤，因此使用者看到查不到車站。
  - `src/services/overpass.ts` 改寫：單一查詢 `buildStationQuery` 取得站點與地鐵出入口再由客戶端分類（捷運優先、最近者）；`lookupNearestStation` 依序嘗試 `OVERPASS_ENDPOINTS` 五個端點（單一端點 timeout 15 秒、合計上限 30 秒），429／502／503／504 → rate-limited、非 JSON 或格式錯誤 → error、逾時 → timeout、網路錯誤 → network，失敗換下一個端點，全部失敗才回 unavailable；found／none 才快取。
  - UI 訊息：rate-limited 顯示「伺服器忙碌或限流」；仍可在住宿編輯手動輸入車站名稱與距離。
  - 測試：`src/services/overpass.test.ts` 改寫（含 502→HTML 錯誤頁→下一端點成功、全部失敗不快取、捷運優先、way center、快取等）；24 files、243 tests passed。
  - **進一步改善可靠性**：加入 `ovp.dresel.systems` 區域 Overpass（免金鑰、CORS 開放、Geofabrik 抽取隔日更新）依座標優先使用（亞洲 `api-as`／歐洲 `api`／北美 `api-na`／中美 `api-ca`／南美 `api-sa`／非洲 `api-af`／大洋洲 `api-oc`）；全域備援順序改為 `maps.mail.ru` → `private.coffee` → `overpass-api.de` → `kumi` → `osm.jp` → `openstreetmap.ru`。端點回合法空結果不立即定案，會續試其他端點，全部無法取得才降級。
  - 實測（headless Chrome，2026-12-17）：`ovp.dresel.systems/api-as` 200、1064 elements、資料基準 2026-12-16；`private.coffee` 200、1042 elements（資料較舊 2026-07-28）；`maps.mail.ru` 時好時壞（200／504）；官方 `overpass-api.de` 406／502／逾時。東京車站附近用亞洲區域端點可即時查到車站。

- [改進] **最近車站保存與欄位整合（依使用者回饋）**：
  - `NearestStation` 新增可選 `coord`（自動查詢取得）；Overpass 查詢成功後由 `handleAutoQueryStation` 直接呼叫 `setLodgingStation` 寫入 `lodging.nearestStation` 並存檔（重新整理仍保留）；`buildLodgingUpdate` 保留自動查詢的 kind／coord（未改車站欄位時保留，改了就視為手動輸入）。
  - 住宿表單欄位改為「最近車站名稱」「最近車站直線距離（km）」，新增「自動查詢帶入」按鈕（以表單目前緯經度查詢並填入欄位，儲存後生效；查無資料可自行輸入）；卡片移除舊的暫存查詢結果 `stationLookups`，改顯示已儲存的最近車站（類型＋距離）。
  - 步驟 5：每段資訊列顯示最近車站（名稱、類型、距住宿 km），Leaflet 地圖以紫色標記最近車站；步驟 8 總覽住宿資訊也顯示最近車站。
  - 直線距離統一四捨五入到小數點後 2 位（`src/model/distance.ts` 的 `roundDistanceKm`；Overpass 先用未四捨五入距離比較最近站，儲存／手動輸入／自動帶入欄位皆取 2 位）。
  - 測試：24 files、249 tests passed；`smoke` 新增 mock Overpass 查詢並驗證「已查到並儲存最近車站」、步驟 5 顯示與重新整理後仍保留。

- [已做] **AI 行程 Markdown 匯入（固定模板）**：
  - `src/ui/aiItinerary.ts`：`parseAiItineraryMarkdown`（`##/### YYYY-MM-DD` 日期標題、編號景點、括號內「停留 N 分／必去／門票 N XXX／其他→備註」、粗體、子項目 `- 備註／說明／停留／門票／必去`、警告清單）；`planAiDays`（日期對應段排程日，不在範圍內略過）；`applyAiItineraryImport`（新增景點指派日期、order 接在既有景點後連號、保留停留／必去／門票／備註、無效或無座標略過）。
  - `src/ui/app.ts`：步驟 5 新增「匯入 AI 行程 Markdown」面板（貼上或選 `.md` 檔→解析→以既有 Nominatim client 逐一查座標並顯示進度→預覽每日對應段與座標結果／警告→確認匯入或取消；request token 防取消／切換後回寫）。匯入 0 個景點時不寫入並提示。
  - `scripts/smoke.mjs` 新增 AI MD 匯入流程（mock Nominatim 依關鍵字回傳淺草寺座標），驗證匯入後自動分配到 2026-04-03。
  - 測試：25 files、256 tests passed；`smoke` 通過。

- [已做] **AI 匯入草稿（持久化，但不正式寫入行程）**：
  - `src/ui/aiImportDraft.ts`：`AiImportDraft`／`AiImportState`／`AiGeoResult` 型別、`createDraftStore`（localStorage key `schedmytour:ai-import-draft:v1`，每 tripId 一份；壞 JSON／格式錯誤回 null、setItem 丟錯安靜忽略、rawText 超過 200K 字元截斷）、`restoreAiImport`（依目前 trip 重新 `planAiDays` 對應段，段延長後原本略過的景點可沿用已查座標直接匯入）、`draftPreviewStats`／`isPreviewDraft`。
  - `saveInput` 語意：**永不覆寫／降級已存在的已解析草稿**（`existing.parsed !== null` 直接 return，空白與非空白皆然），只有現有草稿不存在或為 input-only 時才建立／更新／清除；重新解析成功（`saveParsed`）才取代 preview，中途取消或切步驟仍保留舊 preview。`isValidDraft` 深層驗證：`savedAt` 須可被 `Date.parse` 解析、`results` 每筆 entry 形狀（ok 需合法 coord＋string displayName、failed 需 string reason）、`parsed.days`／`places` 各欄位基本形狀、`warnings` 全為 string。
  - `app.ts`：步驟 5 標題卡後顯示草稿卡片（輸入／已解析兩變體：繼續編輯／繼續預覽／重新解析／捨棄草稿）；面板 textarea 預填草稿 rawText、輸入即存（不逐字 render）、選檔也存；`handleAiParse` 開始先存 input、進 preview 存完整草稿（段外日期也一併查座標，讓還原後可匯入）；`handleAiApply` 成功寫入後才清草稿（added===0 或驗證失敗不清）；取消只關面板不清草稿；`deleteTrip` 刪除後清草稿；JSON 匯入 overwrite 成功後清 incoming 與被移除舊行程的草稿；`resetPlaceUi` 仍清可見 state 但不清 localStorage 草稿。另加 `renderStep5CheckSummary`（列出本步驟 error／warning 並可跳步驟 7）。
  - `scripts/smoke.mjs` 加入草稿流程驗證：解析進預覽→切到步驟 7→回步驟 5 見草稿卡片→「繼續預覽」不重查直接回預覽→確認匯入後 localStorage 草稿清空、卡片消失。
  - 測試：新增 `src/ui/aiImportDraft.test.ts`（16 tests）。

- [已做] **座標異常偵測（C8）與行程合理性檢查（C7）**（2026-12-18，未 commit）：
  - `src/check/geo.ts`：從 engine 抽出 `haversineKm`／`estimateTravelMinutes`／`isValidCoord` 與速度常數，供 engine、route、transit 共用；`engine.ts` re-export 維持相容。
  - `src/check/route.ts`：`detectCoordAnomalies`（C8 警告，step 5，帶 placeId；距錨點 > 150 km，或無錨點時距同日其他景點中位數 > 300 km 且同日 ≥ 3 景點）；`checkRouteReasonableness`（C7 警告，step 5，帶 segmentId＋date：當日交通 > max(90 分, 30%×dailyMaxMinutes)、非當日往返日單腿 > 45 分或 > 12 km、2-opt 可省 ≥ 15 分且 ≥ 20% 時列建議順序）；`buildAiPreviewInfo`（以 `applyAiItineraryImport` 模擬匯入後計算本次匯入的 C7／C8 與當日估計交通，不寫入行程）。
  - `src/model/types.ts`：`CheckResult.code` 加 `C7`／`C8`；`engine.runChecks` 納入兩者。
  - `src/ui/app.ts`：AI 匯入預覽每景點顯示 C8 警示、每日顯示估計市區交通與 C7 警告；步驟 7 說明改 C1–C8；步驟 5 檢查摘要自動納入 C7／C8。
  - `src/check/route.test.ts`（18 tests）涵蓋座標異常門檻／中位數／當日往返中心、C7 三個子項、實填優先、最佳順序不誤報、預覽模擬。critic 修正：當日往返中心座標無效時 C8 略過不退回住宿錨點；C7 長腿有實填時分開呈現實填與直線粗估；AI 預覽排除匯入前既有的 C7 警告。
  - README／`SchedMyTour-spec-Gemini.md`（C7／C8 規則與 D10、D25）已更新。
  - 測試：27 files、290 tests passed；`tsc`、`build`、`smoke` 通過。

- [已做] **版本序顯示（2026-12-18，已部署）**：
  - `vite.config.ts`：build 時注入 `__APP_VERSION__`（`package.json` version）、`__APP_BUILD_SEQ__`（`git rev-list --count HEAD`，無 git 時 0）、`__APP_COMMIT__`（短碼）；`src/node-builtins.d.ts` 補 Node 模組宣告（未安裝 `@types/node`）。
  - `src/version.ts`：`APP_VERSION_INFO`、`formatVersionShort`（頂欄，如 `v0.2.0 #30`）、`formatVersionFull`（頁尾，如 `SchedMyTour v0.2.0・版本序 30・commit <短碼>`）；`src/version.test.ts` 5 tests。
  - `src/ui/app.ts`／`src/styles.css`：頂欄品牌旁顯示精簡版本（title 為完整資訊）；所有頁面頁尾顯示完整版本；版本文字全走 textContent。
  - `package.json`／`package-lock.json` version 升為 `0.2.0`；`.github/workflows/deploy.yml` checkout 加 `fetch-depth: 0` 讓 CI 版本序正確。
  - `scripts/smoke.mjs` 開頭驗證頂欄與頁尾版本標示。
  - 測試：28 files、295 tests passed；`tsc`、`build`、`smoke` 通過。

- [已做] **PWA 更新提示（2026-12-18）**：
  - `public/sw.js`：`CACHE` 改為 `schedmytour-shell-${BUILD_ID}`（佔位符 `__SW_BUILD_ID__` 由 vite 在建置後注入 `version-buildSeq-commit`）；install 不再自動 `skipWaiting`，新版停在 waiting；新增 `message` 事件收到 `SKIP_WAITING` 才 `self.skipWaiting()`。
  - `vite.config.ts`：新增 `injectSwBuildId` 外掛（`closeBundle` 替換 `dist/sw.js` 佔位符），讓每次部署 `sw.js` 內容不同、瀏覽器才會偵測到新版；`src/node-builtins.d.ts` 補 `existsSync`／`writeFileSync` 宣告。
  - `src/main.ts`：`initServiceWorker()` 註冊 SW；`registration.waiting` 或 `updatefound`→installed 且有 controller 時顯示底部 `.update-banner`「有新版本可用（目前 vX #Y）」＋「重新載入」（送 `SKIP_WAITING`，`controllerchange` 後 reload）／「稍後」；首次安裝不提示；`visibilitychange`／`focus`／`online` 與每 30 分鐘呼叫 `registration.update()`。
  - `src/styles.css`：`.update-banner`／`.update-banner-actions` 固定底部提示樣式（尊重 safe-area）。
  - `scripts/smoke.mjs`：SW 離線測試後以覆寫 `sw.js` 內容＋`registration.update()` 模擬新版，驗證提示出現、按「重新載入」後新 SW 啟用且提示消失。
  - 測試：28 files、295 tests passed；`tsc`、`build`、`smoke` 通過。

- [已做] **步驟 5 景點拖曳排序（2026-12-18）**：
  - `src/ui/places.ts`：新增 `movePlaceToPosition(trip, placeId, targetDate|null, targetIndex, now?)`：同日任意位置、跨日指定位置、候選池→指定日、指定日→候選池；index 自動 clamp；同位置回傳 `null` 不動 `updatedAt`；不 mutate 輸入；最後 `normalizeOrders` 將 order 重編 1..n；無效日期拋「日期不在該段排程日內」。
  - `src/ui/app.ts`：每日清單與候選池加 `.drag-handle`（`⠿`，Pointer Events，滑鼠／觸控皆可用；移動 ≥ 6px 啟動、`touch-action: none`）；拖曳中顯示幽靈 `.drag-ghost`、插入指示 `.drop-indicator`、目標高亮 `.drop-active`；各日 `.day-drop-zone`（空日可放）與 `.pool-box[data-drop-zone="pool"]`；靠近視窗上下 56px 自動捲動（rAF）；Escape／pointercancel／切 render 可取消；放開後僅有變更才 `saveTripUpdate`（notice：「已調整「X」順序」／「已將「X」移到 date」／「已將「X」移回候選池」）；保留 ↑／↓ 按鈕。
  - `src/ui/dom.ts`：`ElProps` 加 `onpointerdown`；`src/styles.css`：拖曳把手（36px 觸控友善）、幽靈、指示線、drop 區樣式。
  - `src/ui/places.test.ts`：新增 9 tests（同日多格／往前、index clamp、跨日空日、候選池↔日期、同位置 no-op、無效日期、非整數／NaN index、orders 重編、原 trip 不變）。
  - `scripts/smoke.mjs`：新增第二個景點「銀座」後，以 Playwright 滑鼠模擬 Pointer Events 把「銀座」拖到「淺草寺」前，驗證 notice「已調整「銀座」順序」與首項變成銀座。
  - critic 修正：`movePlaceToPosition` 先擋 NaN index；`startDrag` 擋拖曳中／非 primary 指標並 `setPointerCapture`（視窗外放開不卡死、cleanup 釋放）；`onDragMove`／`onDragEnd`／`onDragCancel` 過濾 `pointerId` 防第二指干擾；候選池把手標題改「拖到日期清單」、把手加 `tabindex="-1"` 並在 title 指引鍵盤用 ↑／↓；日期區缺 `data-date` 不誤當候選池；`updateDropTarget` 移入 rAF 每幀一次降低 pointermove 開銷。
  - 測試：28 files、304 tests passed；`tsc`、`build`、`smoke` 通過。

- [已做] **景點參考半徑改預設不限、選填超出只警告（2026-12-18，未 commit／部署）**：
  - 模型：`Segment.placeRadiusKm`、`DayTrip.radiusKm` 改 `number | null`（`null`＝不限）；`createSegment`／`createDayTrip` 預設 `null`；移除 `DEFAULT_PLACE_RADIUS_KM`／`DEFAULT_DAYTRIP_RADIUS_KM`。
  - 驗證：`validate.ts` 允許 `null`，數字需有限且 >0；`skeleton.ts` 輸入型別可為 `null`；`status.ts` `skeletonFieldsValid` 允許 `null` 或正有限數；`dayTrip.ts` 半徑留空→`null`、有填非正數／非數字錯誤。
  - C3：半徑為 `null` 時略過距離比對（也不因缺住宿／中心座標報 C3 距離警告）；有填才比對，超出由**錯誤改為警告**，仍帶 `segmentId`／`placeId`／`date` 可跳轉，訊息提示可調整或清空參考半徑；必去未分配、景點缺座標等警告維持。
  - UI：步驟 2 段表單「景點參考半徑（km，留空＝不限）」、當日往返表單「當日往返參考半徑（km，留空＝不限）」可留空；步驟 5 段摘要／每日卡片／當日往返摘要、步驟 8、Markdown 匯出以 `radiusText()` 顯示「不限」或 `X km`；步驟 5 標題說明改為距離僅供參考；步驟 5 摘要與步驟 7 會反映 C3 僅提醒。
  - 測試：`engine.test.ts`（設半徑才 warning、`null` 不限不報距離警、缺住宿座標搭配半徑才警告、當日往返中心半徑／dayTrip 半徑 null 不 fallback 段半徑）、`validate.test.ts`（`null` 合法、0／負數／缺欄位無效、舊格式數字半徑合法）、`dayTrip.test.ts`（留空→null、非數字錯誤）、`markdown.test.ts`（不限輸出）、`skeleton.test.ts`（null 保留／清為 null）更新；28 files、311 tests passed；`tsc`、`build`、`smoke` 通過。
  - critic 修正：`radiusText`／表單預填／Markdown 改用寬鬆 `== null`；validate 缺欄位訊息改提示「不限請填 null」；補缺欄位／舊格式數字／dayTrip null 不 fallback 等測試；`factories` 註明無效值交由 validate 擋。
  - 舊行程已存的 2.5 km／3 km 會保留，需在步驟 2 或當日往返表單清空欄位才會變不限（手機香港五日遊目前仍為 2.5 km，清空後 20 個 C3 半徑錯誤會消失）。

- [已做] **景點分類標籤（OSM 類型推測、表單自動完成、標籤篩選）（2026-12-18，未 commit／部署）**：
  - `src/model/tags.ts`：`COMMON_PLACE_TAGS`（美食、寺廟、自然、博物館、購物、街市、交通、觀景、住宿、地標）、`normalizeTags`／`parseTagsText`／`formatTagsText`、`inferTagsFromOsm(category, type)`（餐廳→美食、marketplace→街市、shop→購物、museum/gallery/arts_centre→博物館、viewpoint→觀景、attraction/historic→地標、temple/shrine/monastery/place_of_worship/religion→寺廟、park/garden/nature_reserve/natural→自然、hotel 等→住宿、station/public_transport/bus_stop/aeroway/ferry→交通；未知不標）、`completeTagToken`（表單自動完成取代最後片段並保留前段空格）、`collectPlaceTags`、`filterPlacesByTag`；`tags.test.ts` 20 tests。
  - `src/services/nominatim.ts`：`NominatimResult` 加可選 `category`／`type`；`parseResults` 讀 jsonv2 `category`（相容舊 `class`）與 `type`、trim 後非空才寫入；舊快取無欄位仍相容；`nominatim.test.ts` 補案例。
  - `src/ui/aiImportDraft.ts`／`aiItinerary.ts`：`AiGeoResult` ok 分支加可選 `category`／`type`，`isValidDraft` 驗證（缺省可、非字串拒絕）；`ResolvedAiPlace` 加 `tags?: string[]`；`applyAiItineraryImport` 寫入去重 tags。
  - `src/ui/importPlaces.ts`：`ParsedPlace` 可選 `tags`，`addImportedPlaces` 寫入 normalize 後 tags。
  - `src/ui/app.ts`：OSM 搜尋結果顯示推測標籤、加入候選池時自動帶 tags；AI 匯入 geocoding 存入 category／type、預覽顯示推測標籤、`buildResolvedDays` 依 OSM 類型附 tags；景點表單標籤欄位加 `.tag-suggestions` 自動完成（常用＋行程既有自訂標籤；partial 為空時 toggle、非空時取代並補逗號；不重建表單）；每日／候選池卡片顯示 `.place-tags` chips；每段 `.tag-filter` 標籤篩選（含數量、再點取消、全部；篩選中清單只顯示符合者、顯示無符合提示、停用 `.drag-handle` 與 ↑／↓，顯示「標籤篩選中：排序與拖曳暫停」提示；`placeTagFilters` 不持久化、`resetPlaceUi` 清除）；`dom.ts` `ElProps` 加 `'aria-pressed'`；`styles.css` 新樣式。
  - `scripts/smoke.mjs`：mock Nominatim 淺草寺加 `category:"amenity", type:"place_of_worship"`；新增表單建議點選驗證（美食帶入輸入框後清空）、AI 匯入後 2026-04-03 淺草寺出現「寺廟」標籤、切換標籤篩選只顯示寺廟景點且拖曳把手／上移停用、切回全部恢復。
  - critic 修正：自動完成改用 `completeTagToken` 保留前段空格；標籤篩選若該標籤已不存在於段內自動視同全部（`activeTagFor`）；標籤輸入加 `id` 與 `<label for>` 關聯。
  - 測試：29 files、334 tests passed；`tsc`、`build`、`smoke` 通過。

- [已做] **PWA 圖示替換與頁面預覽 meta（2026-12-18，已部署 `e1b9db8`／版本序 36）**：
  - `public/icons/icon.svg`：向量來源（青色漸層底＋波紋、白色地圖釘＋金色勾勾、底部琥珀虛線路徑）；內容皆在 maskable 中央安全區內。
  - 以 headless Chrome 由 `icon.svg` 產出 `icon-192.png`／`icon-512.png`（any）、`icon-maskable-192.png`／`icon-maskable-512.png`（maskable）、`apple-touch-icon.png`（180×180），覆蓋舊的暫用圖示。
  - `public/manifest.webmanifest`：icons 拆成 any 192／512 與 maskable 192／512 四個項目。
  - `index.html`：`description`、iOS 主畫面 meta（`apple-mobile-web-app-*`、`mobile-web-app-capable`）、Open Graph `og:title/description/type/image`（image 指向 `https://ykcnet.github.io/SchedMyTour/icons/icon-512.png`）、SVG＋PNG favicon、`apple-touch-icon` 改指 180×180 新檔。
  - `public/sw.js`：`APP_SHELL` 加入 `icon.svg`、兩個 maskable 圖示與 `apple-touch-icon.png`，離線預載。
  - `scripts/smoke.mjs`：MIME 加 `.svg`，開頭驗證 manifest 各圖示可讀取。
  - 測試：29 files、334 tests passed；`tsc`、`build`、`smoke` 通過。

- [已做] **景點標籤批次編輯（2026-12-18，未 commit／部署）**：
  - `src/ui/places.ts`：新增 `applyTagsToPlaces(trip, placeIds, tagsText, mode: 'add' | 'remove', now?)` → `{ trip, changed }`；空標籤／不存在的 id 拋錯；add 去重（既有順序＋新標籤）、remove 完全相符（trim）且空陣列保留 `tags: []`；只有實際變更的景點計入 `changed`；`changed > 0` 才更新 `updatedAt`；不 mutate 輸入；只 clone 不支援跨 trip。
  - `src/ui/app.ts`：`AppState` 加 `placeSelections`（segmentId→選取 id）、`batchTagTexts`（每段輸入草稿；`oninput` 不 render）；`resetPlaceUi()` 清空。每日 `.assigned-item` 與候選池 `.pool-item` 前加 `.place-select` checkbox（`aria-label="選取 {name}"`）；有效選取 helper `validPlaceSelection` 自動忽略已刪除 id；該段選取 ≥1 顯示 `.batch-tag-bar`（「已選取 N 個景點」、`input[name="batchTags"]`＋datalist 常用／自訂標籤、`加入標籤`／`移除標籤`／`清除選取`）；`handleBatchTag` 呼叫純函式，成功 notice `已為 N 個景點加入標籤：…`／`已從 N 個景點移除標籤：…` 並清空選取與草稿，無變更顯示「沒有變更…」不存檔，錯誤顯示 banner；點標籤篩選清空該段選取。
  - `src/styles.css`：`.place-select`（24px、accent-color）、`.batch-tag-bar`、`.batch-count`、`.batch-tags-input`（沿用 CSS 變數、flex wrap）。
  - `src/ui/places.test.ts`：新增 8 tests（跨日＋候選池批次加入、部分重複、移除部分／全部、trim、no-op 不動 updatedAt、空標籤與不存在 id 錯誤、不 mutate 輸入、空 placeIds 與移除時清重複）。
  - `scripts/smoke.mjs`：標籤篩選後新增批次編輯 flow——勾選 4/1 銀座＋4/3 淺草寺 → 批次列「已選取 2 個景點」→ 加入 `美食, 夜景` 驗證 notice 與兩景點標籤（未選的 4/1 淺草寺不變）→ 再選取移除 `夜景` 驗證 notice 與保留 `美食`。
  - critic 修正：標籤篩選「全部」在原本無篩選時不再誤清選取（僅篩選實際變更才清）；批次成功後才清 selections／輸入草稿（`saveTripUpdate` 新增 optional onSuccess；存檔失敗保留可重試）；checkbox `aria-label` 加日期／候選池脈絡、切換後保留焦點；remove 回寫 `normalizeTags` 清重複；id 比對改用 Set；空選取早退；print 隱藏 `.place-select`／`.batch-tag-bar`／`.tag-filter`／`.drag-handle`。
  - 測試：29 files、342 tests passed；`tsc`、`build`、`smoke` 通過。

- [已做] **標籤延伸到步驟 8 總覽與 Markdown 輸出（2026-12-18，未 commit／部署）**：
  - `src/ui/app.ts`：`AppState` 加 `overviewTagFilter: string | null`（`resetPlaceUi` 清空，不持久化）；`renderStep8` 以已分配景點的 `tags` 建立 `.tag-filter.overview-tag-filter.no-print`（全部＋各標籤與數量、aria-pressed、失效標籤視同全部）；啟用時只列符合標籤的每日景點（`normalizeTags(place.tags).includes`）、當日無符合顯示「本日無符合「X」標籤的景點」、隱藏該日市區交通路段、顯示提示「標籤篩選中：僅列出符合的景點（不顯示市區交通路段）；Markdown／ICS 匯出仍包含全部景點。」；每個總覽景點列以 `renderTagChips` 顯示標籤 chips。
  - `src/export/markdown.ts`：匯入 `normalizeTags`；有標籤的景點在 Google Maps 行前加 `- 標籤：${tags.join('、')}`；ICS 不變。
  - `src/export/markdown.test.ts`：測試景點標籤去重 trim 輸出 `- 標籤：寺廟、美食`。
  - `scripts/smoke.mjs`：步驟 8 驗證總覽顯示「美食」標籤、篩選「美食 2」後 4/1 只剩銀座（不含淺草寺）且顯示提示、切回全部恢復；列印媒體查詢驗證 `.overview-tag-filter` 隱藏；Markdown 下載檢查含 `- 標籤：美食`。
  - critic 修正：標籤統計與篩選改以 `buildItineraryDays` 實際列出的景點為準（孤兒景點不計）；總覽景點列「★必去」移到標籤 chips 前保持同行；列印時加 `.print-only` 註記「列印內容僅含「X」標籤的景點」。
  - 測試：29 files、342 tests passed；`tsc`、`build`、`smoke` 通過。

- [已做] **候選池批次操作（批次分配／移回候選池／刪除）（2026-12-18，已部署 `b830477`／版本序 39）**：
  - `src/ui/places.ts`：新增 `assignPlacesToDate(trip, placeIds, date | null, now?)`：批次設定 `assignedDate`／`order`（非 null 時先保留該日未選景點，再依 segment.places 原順序接在後面，最後 `normalizeOrders`；null 時清空日期與 order 並重編原日期）；無效日期（不在該段排程日內）／不存在的 id 拋錯；空 placeIds 回 changed 0；只有日期或 order 實際改變的景點計入 changed，changed>0 才更新 updatedAt；不 mutate 輸入。`removePlaces(trip, placeIds, now?)`：批次刪除多段景點、重編受影響日期 order、回 `{ trip, removed }`、缺 id 拋錯、null 不變更。
  - `src/ui/app.ts`：批次列在標籤操作下加第二列 `.batch-actions-row`：`select[name="batchAssignDate"]`（批次分配到…＋各排程日，change 即套用）、`移回候選池`、`刪除所選`（`window.confirm` 顯示數量與前 6 個名稱摘要）；`handleBatchAssign`／`handleBatchMoveToPool`／`handleBatchDelete` 呼叫純函式，成功 `saveTripUpdate` 並清空該段 selections/batchTagTexts，無變更顯示 notice 不存檔，錯誤顯示 banner；aria-label 說明作用於已選景點。
  - `src/styles.css`：`.batch-actions-row`、`.batch-assign-select`。
  - `src/ui/places.test.ts`：新增 6 tests（批次分配到空日跨日＋候選池、接到既有日／原位 no-op、目標日中間景點被移到尾端且 changed=1、移回候選池／已在池 no-op、無效日期與缺 id 錯誤、批次刪除跨日＋候選池與 order 重編）。
  - `scripts/smoke.mjs`：新增「上野公園」→ 勾選 → 批次分配到 2026-04-02 → 確認出現在該日 → 再勾選移回候選池 → 再勾選刪除（accept confirm）→ 確認消失；不影響後續步驟 8 的標籤 counts。
  - 測試：29 files、348 tests passed；`tsc`、`build`、`smoke` 通過。

- [已做] **Google Maps 分享短連結備援（2026-12-18，已部署 `c90928e`／版本序 41）**：
  - 實測 Android Google Maps 分享給 SchedMyTour 的 Web Share Target 參數為 `title=東京車站&text=https://maps.app.goo.gl/...`（無 `url`）；原流程丟棄 `title`，且瀏覽器 fetch 無法跨來源展開 `maps.app.goo.gl`（CORS），匯入 0 筆。
  - `src/ui/shareTarget.ts`：新增 `cleanSharedTitle`（trim、反覆移除 `- Google 地圖／Google Maps` 等尾綴；只剩 Google 地圖／Maps 等無意義標題回傳空字串）與 `sharedTitleFromParams`；`sharedTextFromParams` 行為不變。
  - `src/ui/importPlaces.ts`：`PasteParseAsyncOptions` 新增 `title`／`nameResolver`；短連結展開失敗且有標題時，以 `nameResolver(title)` 定位一次並加入 preview 景點；展開成功不查標題、無標題／手動貼上維持原行為、查無或失敗維持原 unparsed 提示。
  - `src/ui/app.ts`：`AppState.sharedTitle`（「忽略」與 `handleSharedImport` 清除 `sharedText` 時一併清除）；`resolvePlaceBySharedTitle` 以 `getNominatimClient().search` 取首筆結果建立 `ParsedPlace`（名稱＝清理後標題，notes＝`依分享標題定位：${displayName}`）；`handleSharedImport` 帶入 `title` 與 `nameResolver`。
  - `src/ui/shareTarget.test.ts` 新增 4 tests、`src/ui/importPlaces.test.ts` 新增 5 tests（fallback 成功／查無／丟錯／成功展開不呼叫／無標題不呼叫／標題清理）。
  - 測試：29 files、356 tests passed；`tsc`、`build` 通過；Android 實機複驗：WebAPK 更新至 `v0.2.0 #41` 後，Google Maps 分享「東京車站」→ 系統分享選單點 SchedMyTour → 「收到分享的內容」卡片 → 匯入到「香港五日遊」→ 步驟 5 預覽「可匯入 1 個景點」：東京車站（35.6810035, 139.7658621）－依分享標題定位：東京車站大飯店…，unparsed 0；已按取消未寫入，重新載入後香港五日遊仍在、分享卡片已清除。

- [已做] **AI 行程重新匯入差異預覽與取代舊版（2026-12-19，已部署 `05b8b76`／版本序 49）**：
  - `src/model/types.ts`／`validate.ts`：`Place` 新增 optional `source?: 'ai-import'`，schema 只接受 `'ai-import'` 或缺省；其他流程建立的景點不帶此欄位。
  - `src/ui/aiItinerary.ts`：`applyAiItineraryImport` 改為差異引擎（回傳 `{ trip, added, updated, deleted, unchanged, skipped, changes }`）：舊版基準為 trip 內所有 `source === 'ai-import'`（跨所有段，含新版已移除日期、以及被移回候選池者；`replaceUnmarked` 時納入未標記且已分配的既有景點），以「assignedDate＋trim 後名稱」配對新檔 ready 景點，分類新增／更新（含欄位變更摘要）／不變／刪除／略過；更新沿用原 Place id 並保留非 AI 欄位；同 key 的重複舊景點只沿用第一筆、其餘刪除；新檔同日同名重複略過；同日同名手動景點衝突時略過新檔景點；受影響日期重排為手動景點依原 order 在前、新檔 AI 景點依新檔順序在後且 order 連號；新檔完全沒有 ready 景點時不刪除舊版；`unmarkedAssignedPlaces` 提供 legacy 數量。`replaceUnmarked` 配對到內容完全相同的未標記景點時補上 `source: 'ai-import'` 並列 updated（摘要「補上 AI 來源標記」）；舊版候選池 AI 景點刪除變化以 `date: ''` 表示。
  - `src/ui/aiImportDraft.ts`／`app.ts`：`AiImportState` 加 `replaceUnmarked: boolean`（所有建立／restore 初始化 false）；預覽顯示「新增／更新（含變更摘要）／刪除／不變」摘要與每景點狀態 badge（同一天同名重複以 changes 佇列配對，第一筆新增、第二筆略過）、將刪除的舊版景點清單（候選池舊 AI 顯示「候選池・名稱」）、未標記來源景點 checkbox（勾選即重算不重查 Nominatim）；確認按鈕改「確認套用」（無變更或無 ready 景點時 disabled）；`handleAiApply` 套用 diff、成功 notice `已從 AI 行程匯入：新增 X、更新 Y、刪除 Z（略過 S 個）`，成功寫入才清草稿。
  - `src/check/route.ts`：`buildAiPreviewInfo` 接受 `AiImportOptions`，以套用 diff 後的最終 trip 模擬 C7／C8／當日交通，並以 changes 的新增／更新／不變 placeId 對應預覽 key。
  - 測試：`src/ui/aiItinerary.test.ts` 新增 11 tests（首匯標記與重匯不變、更新／刪除／新增與欄位摘要、整日移除與跨日移動、手動同名衝突略過、replaceUnmarked 預設保留與勾選取代、replaceUnmarked 相同內容補來源標記、舊版重複清理、新檔重複略過、手動 order 排序與無 ready 不刪、舊版候選池 AI 景點移除與手動候選池保留、source schema 驗證）。
  - `scripts/smoke.mjs`：AI 匯入流程按鈕與 notice 文字同步（確認套用／已從 AI 行程匯入：新增 1、更新 0、刪除 0）。
  - 測試：29 files、367 tests passed；`tsc`、`build`、`smoke` 通過；線上 `v0.2.0 #49`、`sw.js` BUILD_ID `0.2.0-49-05b8b76`（critic 審查後修正 Medium：重複同名預覽 badge 改佇列配對、舊版候選池 AI 景點重匯時一併移除並保留手動候選池景點；Low：replaceUnmarked 相同內容補來源標記摘要）。

- [已做] **PWA 圖示改紅色地圖釘並收窄寬度（2026-12-19，已部署 `5421ab8`／版本序 51）**：
  - `public/icons/icon.svg`：地圖釘漸層由白色（`#ffffff`→`#dffcf6`）改為紅色（`#ef4444`→`#b91c1c`）；地圖釘路徑水平收窄約 11%（寬 224→200 viewBox 單位），內部圓半徑 62→58 保持比例。
  - 以 headless Chrome 由 `icon.svg` 重新產出 `icon-192.png`、`icon-512.png`、`icon-maskable-192.png`、`icon-maskable-512.png`、`apple-touch-icon.png`（180×180）；README 圖示說明同步更新。
  - 測試：`npx vitest run` 29 files／367 tests、`tsc`、`build`、`smoke` 通過；線上 `v0.2.0 #51`、`sw.js` BUILD_ID `0.2.0-51-5421ab8`。

- [已做] **尾段回程日納入排程＋首末日 C9 衝突檢查＋AI 日期標題變體解析（2026-12-19，已部署 `8b6722b`／版本序 53）**：
  - 需求：香港五日遊 2027-02-03～02-07 的 AI 行程有 2027-02-07 規劃，原本因尾段排程日 `[startDate, endDate)` 半開而略過；使用者確認尾段回程日 `endDate` 納入排程，且 AI 排程已考量首末日特殊情況，只需檢查抵達／離開時間衝突並發出警告或錯誤，並加強首末日文字／日期解析。
  - `src/model/dates.ts`：新增 `isLastSegment`／`segmentScheduleDates`／`isSegmentScheduleDate`；非尾段維持 `[startDate, endDate)`，尾段（`endDate === trip.endDate`）排程日多含 `endDate`；既有 `scheduleDates` 半開 helper 不變。
  - 全專案排程日改用 helper：`src/ui/places.ts`（含 `suggestDayForPlace(trip, segment, coord)` 簽名更新）、`src/ui/dayTrip.ts`、`src/ui/skeleton.ts`、`src/check/engine.ts`（C3 範圍與 C4/C6/C7 日迴圈）、`src/check/route.ts`（C7/C8）、`src/ui/transit.ts`、`src/ui/itinerary.ts`、`src/ui/aiItinerary.ts`（planAiDays／apply diff）、`src/ui/app.ts`（日期卡、批次分配、候選池、表單選項）。
  - 新 C9「首末日景點與抵達／離開時間衝突」：`CheckResult.code` 加 `C9`；`src/check/dayTiming.ts` 抽出共用 `estimateDayArrivals`／`sortedDayPlaces`／`legMinutes`（engine 與 boundary 共用），`src/check/boundary.ts` 提供 `checkC9`（route 與 engine 共用，避免 route↔engine 循環 import）；以去程 Transfer 抵達當地時間比對首日首個景點預估抵達（早於抵達 → error），以回程 Transfer 出發當地時間比對末日最後景點預估離開（晚於出發 → error；跨日顯示「翌日」）；單日行程、Transfer 不完整／日期不符／無景點／停留時間未知不報；`runChecks` 納入、`step=5` 帶 `segmentId`/`date`/`placeId`；`buildAiPreviewInfo.boundaryByDate` 計算模擬後 C9 並在 AI 預覽每日顯示；規格與 README 更新為 C1–C9。
  - `src/ui/aiItinerary.ts`：AI 標題日期解析支援 `YYYY/M/D`、`YYYY.M.D`、`YYYY年M月D日` 並正規化為 `YYYY-MM-DD`，原 `YYYY-MM-DD` 行為不變；無效日期警告保留原始寫法。
  - 測試：新增／更新 dates helper、engine C9（乾淨行程、首日早於抵達、末日晚於出發、取首／末景點、缺 Transfer／日期不符／無景點）、route AI 預覽 C9、aiItinerary 日期變體與 2027-02-07 對應、places/dayTrip/skeleton 尾段日期、fixture 去程改為 05:00–08:00（避免乾淨行程首日 09:00 景點與 12:00 抵達造成 C9 誤報）及相關 ICS／Markdown 預期更新。
  - 測試：29 files、381 tests passed；`tsc`、`build`、`smoke` 通過。critic 審查後修正：C9 抽離 `boundary.ts`／`dayTiming.ts` 去除循環 import、補 C9 單日/缺 Transfer/同時間/缺停留等邊界測試、`aiItinerary.test` helper 改用 `isSegmentScheduleDate`、步驟 5 段摘要改顯示實際排程日範圍（尾段含退房／回程日）。
  - Android 實機（WebAPK `v0.2.0 #53`）：香港五日遊步驟 5 顯示 `排程日 2027-02-03 ～ 2027-02-07（含退房／回程日 2027-02-07）`；打開既有 AI 草稿預覽，`2027-02-07` 顯示「對應段：香港」且可新增景點（草稿新檔 25 個景點：新增 4、不變 18、略過 3，略過者為 Nominatim 查無座標／未解析）；預覽同時顯示 C9 首日「10:10 抵達，但行程預估 09:08 抵達蓮香樓」error，以及 C9 回程日「21:10 出發，但預估翌日 20:28 離開帝苑餅店」error（該草稿帝苑餅店座標被 Nominatim 誤配到屏東，C8 也同步顯示）；未按確認套用，重新載入後草稿仍在。

- [已做] **每日活動時數上限恢復「留空＝不設限」（2026-12-19，已部署 `d6b02f5`／版本序 55）**：
  - `src/model/types.ts`：`Trip.dailyMaxMinutes?: number | null`；`src/model/validate.ts` 允許 `null`／缺省，`0`／負數仍驗證失敗並提示「不限請填 null」。
  - `src/check/engine.ts`：`checkC4` 開頭若 `dailyMaxMinutes` 非正數（`null`／`undefined`／`<=0`）直接回傳空結果（不執行每日上限、缺停留、當日往返未填等 C4 檢查）；C7 未設上限時仍以預設 600 分鐘估算 30% 門檻。
  - `src/ui/skeleton.ts`／`src/ui/app.ts`：`SkeletonInput.dailyMaxMinutes` 改 `number | null`；步驟 2 欄位改「每日活動時數上限（小時，留空＝不設限）」，移除 `required`、加 `placeholder="不設限"`、`null` 顯示空白；送出時空白存 `null`，有值須有限正數且換算分鐘 >0。
  - 測試：`validate.test.ts`（null／缺省合法、0／負數無效）、`engine.test.ts`（C4 null／undefined 不產生 C4）、`skeleton.test.ts`（清為 null 可保存並通過驗證）；29 files、384 tests passed；`tsc`、`build`、`smoke` 通過。Android 實機（WebAPK `v0.2.0 #55`）步驟 2 欄位驗證：`dailyMaxHours` 顯示目前值 `12`、`placeholder="不設限"`、`required=false`、標籤「每日活動時數上限（小時，留空＝不設限）」。

- [已做] **地鐵（捷運）交通方式、景點 OSM 搜尋帶入座標、AI 行程 Markdown 交通時間解析（2026-12-19，已部署 `c7d0193`／版本序 57）**：
  - 地鐵選項：`src/model/types.ts` `TransferMode`／`DayTripMode` 加 `'metro'`；`src/model/validate.ts` 清單與錯誤訊息（含 `metro`）；`src/ui/dayTrip.ts` `DAYTRIP_MODES`／`DAYTRIP_MODE_LABELS`、`src/ui/app.ts` 城市間交通模式選項與當日往返選單；`src/export/ics.ts`／`markdown.ts` 標籤「地鐵（捷運）」。
  - 景點座標搜尋：`src/ui/coordinateSearch.ts` 新增 `applyPlaceSearchPick`（座標一律更新、名稱僅原空白時帶入）；`src/ui/app.ts` `renderPlaceForm` 加入「用 OSM 搜尋景點帶入名稱與座標」搜尋框，`onPick` 只更新 name／lat／lng input，不重建表單也不覆蓋其他欄位。
  - AI 交通時間：`src/ui/aiItinerary.ts` `AiPlacePlan` 新增 optional `travelMinutes`／`fromAnchorMinutes`／`toAnchorMinutes`；括號 meta 與子項目支援「交通 N 分」「交通時間：N 分鐘」「車程／步行／捷運／地鐵／巴士／公車／開車／的士 N 分」（可加「約」、全半形冒號）、「從酒店／住宿／住處／飯店／旅館／民宿／當日往返中心 …約 N 分鐘」「回程 N 分」「返回住宿 N 分」「回酒店 …約 N 分鐘」；第二階段掃描備註（可帶「交通：」前綴）保守解析「從酒店步行約 8 分鐘」「從<前一個景點或去城市後綴主名>步行約 8 分鐘」，不解析站口步行、登頂步行、無時間文字；0 與小數有效，負數／非數字不解析。
  - 套用規則：當日首景點 generic → `actualTravelFromAnchorMinutes`，其餘 generic → 前一個 AI 景點 `actualTravelToNextMinutes`（前一個為手動景點不覆蓋）；`fromAnchorMinutes`／`toAnchorMinutes` 直接寫對應欄位；新檔未提供且路段未變則保留；新檔重排（既有 AI 相對順序改變，記「順序變更」）或刪除使首／末景點、下一景點關係改變時，清除失效舊 AI 交通值；僅交通時間或順序變更也列 updated 並更新 `updatedAt`。
  - `src/ui/app.ts`：AI 匯入模板／格式說明補交通時間，預覽 meta 顯示「從住宿 N 分」「交通 N 分」「回住宿 N 分」。
  - 測試：`aiItinerary.test.ts`（括號／子項目／備註自然語言、0／小數／前綴／非法值、實際香港 md 片段、首匯寫入與重匯不變、只改交通列更新、未提供保留、重排清除失效值、replaceUnmarked 配對重排清除）、`coordinateSearch.test.ts`、`dayTrip.test.ts`、`validate.test.ts`（含 Transfer／DayTrip metro 與未知模式）、`ics.test.ts`、`markdown.test.ts`；29 files、396 tests passed；`tsc`、`build`、`smoke` 通過。
  - critic 審查後修正：replaceUnmarked 配對到的舊景點重排／刪除時也清除失效交通值（以套用後 `source` 判斷）；AI 預覽當日首個 AI 景點前有手動景點時，generic 交通時間標註「未套用：前有手動景點」；移除 `affectedDates` 死碼；補 DayTrip `metro` schema 驗證測試。
  - 文件：`SchedMyTour-spec-Gemini.md`（交通方式清單、景點座標搜尋、AI 交通時間規則、重匯交通時間處理）、`README.md` 同步。
  - 線上部署：`https://ykcnet.github.io/SchedMyTour/`，`sw.js` BUILD_ID `0.2.0-57-c7d0193`（GitHub Actions 部署成功）。

- [已做] **AI 行程最早抵達時間（景點 `earliestArrivalTime`）與 C9／C6／行程估算採用（2026-12-20，已部署 `8fc42cf`／版本序 59）**：
  - 背景：修正後的香港 AI md 把「10:10 抵港，通關寄行李後最快 11:30 以後抵達蓮香樓」寫在備註文字，但行程估算仍從 `dayStartTime` 09:00＋步行 8 分得 09:08，C9 仍重複「早於 10:10 抵達」錯誤。
  - `src/model/types.ts`／validate.ts：`Place.earliestArrivalTime?: LocalTime | null`（optional，schema 驗 `HH:mm` 或 null）；`src/ui/places.ts`／`app.ts` 景點表單加「最早抵達時間（選填）」`type=time` 欄位，`PlaceFormInput.earliestArrivalTime` 空字串存 null、非空驗 HH:mm。
  - `src/check/dayTiming.ts` `estimateDayArrivals` 與 `src/ui/itinerary.ts` `buildItineraryDays`：加完進入該景點交通後，若預估時間早於 `earliestArrivalTime` 即夾到該時刻，後續景點往後推；C6、C9、步驟 8、Markdown／ICS 一致採用。
  - `src/ui/aiItinerary.ts`：`AiPlacePlan.earliestArrivalTime`；括號 meta、子項目（`- 最早抵達：11:30`）與備註文字解析「最早／最快抵達（時間）HH:mm」「HH:mm 以後／之後／後抵達」，`9:05` 正規化 `09:05`，先出現者優先；不誤抓「09:00 前抵達」「開放至 18:00」「10:10 抵港」「10:00 後上行方向運行」「09:08 預估」；diff 比較摘要（新增／變更／移除）、`applyAiFields` 與 `createAddedPlace` 寫入，新檔未寫即清除（AI 管理欄位）。
  - `src/ui/app.ts`：AI 模板／格式說明與預覽 metaParts 顯示最早抵達時間。
  - 測試：`engine.test.ts`（去程 10:10、首景點最早 11:30 → 無 C9；無欄位仍報）、`itinerary.test.ts`（11:30 夾住並往後推）、`places.test.ts`（表單寫入／驗證）、`aiItinerary.test.ts`（meta／子項目／自然語言 v4 實際句子／不誤抓含「預估抵達：09:08」／非法時間續找後方合法值／meta 優先於備註／首次寫入／重匯不變／只改時間列更新／移除清除）；29 files、405 tests passed；`tsc`、`build`、`smoke` 通過。
  - critic 審查後修正：`earliestArrivalFromText` 改逐一 regex 掃描，先遇到非法時間（25:00）仍會找後方合法值；regex 3 加負向後視排除「預估／估計／預計抵達：HH:mm」；子項目最早抵達統一由備註階段解析，不再搶在交通解析前；文件改述「括號 meta 優先於子項目與備註文字；同階段先出現者優先」。
  - 文件：`SchedMyTour-spec-Gemini.md`、`README.md`、`docs/ai-itinerary-prompt.md` 同步。
  - 使用者現有行程：修正檔已匯入的景點不會自動長出欄位，需重新匯入同一份 v4 md 並在預覽按確認套用（或到景點編輯把蓮香樓最早抵達時間設 11:30）。
  - 線上部署：`https://ykcnet.github.io/SchedMyTour/`，`sw.js` BUILD_ID `0.2.0-59-8fc42cf`（GitHub Actions 部署成功）。

- [已做] **修正景點「編輯」點了看似無作用（2026-12-20，已部署 `9418c3d`／版本序 61）**：
  - 原因：景點表單固定插在段卡片上方（地圖與每日清單之前），在每日清單或候選池點「編輯」後表單其實已開啟，但頁面停在原捲動位置，表單遠在畫面上方（實測手機 scrollY 6499、表單 top -5242），看起來像沒反應。
  - `src/ui/app.ts`：新增 `pendingScrollSelector`／`applyPendingScroll`，render 後把指定元素捲入畫面中央；「新增景點」、每日清單「編輯」、候選池「編輯」設定 `pendingScrollSelector = '.place-form'`。
  - `scripts/smoke.mjs`：新增步驟 5 檢查（捲到每日清單點淺草寺「編輯」→ 表單標題為「編輯景點：淺草寺」且 bounding rect 在視窗內 → 取消）；`tsc`、29 files／405 tests、`build`、`smoke` 通過。
  - 線上部署：`sw.js` BUILD_ID `0.2.0-61-9418c3d`。

- [已做] **最早抵達時間保留／前言班機抵達時間解析、城市間交通與住宿輸出附 Google Maps 導航（2026-12-20，已部署 `ba3fc62`／版本序 63）**：
  - 背景：使用者以精簡版 AI md（`香港5日行程_SchedMyTour匯入版.md`）重新匯入，檔頭引用「> 2/3 航班 10:10 抵達香港機場…第一天行程由抵港後開始」但景點未寫最早抵達，C9 再報 09:08 早於 10:10；且原本 `earliestArrivalTime` 在新檔未提供時會被重匯清除，手動設定也留不住。
  - `src/ui/aiItinerary.ts`：`comparePlaceFields`／`applyAiFields` 改為新檔未提供 `earliestArrivalTime`（undefined）時保留既有值、不列「移除」；景點自身 meta／子項目／備註寫明者仍覆蓋。解析前言引用行（`>`）的「航班／班機 HH:mm 抵達…機場／港口」作為首日首景點最早抵達時間（景點自身指定者優先，第二階段備註解析後才套用）。
  - `src/ui/itinerary.ts`：新增 `googleMapsQueryUrl(query)` 供無座標地點（機場／港口／車站）以文字查 Google Maps。
  - 輸出 Google Maps 導航：`src/export/markdown.ts` 城市間交通加「Google Maps 導航（出發）／（抵達）」（`originStation`／`destinationStation` 優先，否則城市名），住宿改標「Google Maps 導航」；`src/export/ics.ts` 城市間交通事件加 `URL`（抵達地）與 `DESCRIPTION` 出發地／抵達地連結，住宿與景點事件加 `URL` 與 `DESCRIPTION` Google Maps 導航；`src/ui/app.ts` 步驟 8 總覽／列印的城市間交通列加出發／抵達 Google Maps 導航連結、住宿連結文字改「Google Maps 導航」。
  - 測試：`aiItinerary.test.ts`（前言班機 10:10 fallback、景點自身指定優先、前言日期不符／回程句略過、重匯未提供保留）、`itinerary.test.ts`、`markdown.test.ts`、`ics.test.ts`；`scripts/smoke.mjs` 加「編輯景點最早抵達時間 11:30 儲存後重開仍保留、清除後重開為空、取消」與步驟 8 總覽／ICS（展開折行後）／Markdown 連結檢查；29 files、406 tests passed；`tsc`、`build`、`smoke` 通過。
  - critic 審查後修正：前言班機 fallback 移除過寬的「時間＋抵達＋機場」規則，只認同句含航班／班機／飛機者；逐句比對日期與首日（不符跳過）並略過回程／返程句；`earliestArrivalFromText` 移除 lookbehind 改前綴檢查（Safari 舊版相容）；步驟 8 總覽連結補空白 query 防護；smoke 補清除後重開檢查。
  - 使用者現有行程：需重新匯入同一份精簡版 md（或到蓮香樓編輯把最早抵達時間設為實際可抵達時間）；新檔未指定時會帶入前言航班抵達 10:10，手動改成 11:30 後再重匯也不會被清掉。
  - 文件：`SchedMyTour-spec-Gemini.md`、`README.md`、`docs/ai-itinerary-prompt.md` 同步。
  - 線上部署：`sw.js` BUILD_ID `0.2.0-63-ba3fc62`。

- [已做] **步驟 5 每日景點顯示預估時間、當日往返日交通過高由警告降級為提醒（2026-12-21，已部署 `25c8217`／版本序 65）**：
  - 需求：步驟 5 每日景點看不到預估時間，需切到步驟 8 才能確認，調整行程不便；當日往返日交通時間通常較長，希望 C7 交通過高由警告降級為提醒。
  - `src/ui/app.ts`：`renderPlaceSegmentCard` 以 `buildItineraryDays(trip)` 建立該段景點時間表，傳入 `renderDayBox`；每日景點 meta 改顯示「HH:mm～HH:mm（預估）・距住宿/中心點 X km・停留 N 分」（無法推算顯示「預估時間未定」），與步驟 8 同一估算來源（含交通時間、最早抵達夾住、停留時間），拖曳排序／改停留後即時更新。
  - `src/check/route.ts` `checkRouteReasonableness`：C7 第 1 項「當日估計交通過高」在該日為當日往返日時 `severity` 由 `warning` 改 `info`，訊息改為「當日往返日交通時間較長，僅提醒」；一般日維持 warning；C7 第 2 項跨區移動原本已略過當日往返日。
  - 測試：`route.test.ts` 新增「當日往返日估計交通偏高由警告降級為提醒；一般日仍為警告」；`scripts/smoke.mjs` 新增步驟 5 每日景點顯示 `HH:mm～HH:mm（預估）` 檢查；29 files、407 tests passed；`tsc`、`build`、`smoke` 通過。
  - 文件：`SchedMyTour-spec-Gemini.md`（4.4 步驟 5 預估時間顯示、C7 第 1 項與費用說明）、`README.md` 同步。
  - 線上部署：`sw.js` BUILD_ID `0.2.0-65-25c8217`。
  - Android 實機驗證（無線偵錯 `192.168.1.104:33187`，WebAPK `v0.2.0 #65`，重新載入更新）：步驟 5 每日景點顯示「11:30～13:00（預估）・距住宿 0.51 km・停留 90 分」等時間；步驟 7 的 C7「2027-02-04 估計市區交通約 240 分鐘…當日往返日交通時間較長，僅提醒」列於「提醒」分類（警告 0），R2 同時列提醒。

- [已做] **步驟 5 匯入 AI 行程自動捲到「選擇 .md 檔」、頁面浮動「↑ 回到上方」按鈕（2026-12-21，已部署 `db950bc`／版本序 67）**：
  - `src/ui/app.ts` `openAiImportPanel`：開啟 AI 匯入面板時設 `pendingScrollSelector = '.ai-import-panel .file-btn'`，render 後自動把「選擇 .md 檔」按鈕捲入畫面中央。
  - `src/ui/app.ts`／`src/styles.css`：新增固定右下角 `.back-to-top` 按鈕（`↑ 回到上方`，列印 `.no-print` 隱藏）；`window.scroll` passive listener 與 render 後 `updateBackToTop()` 在 `scrollY > 480` 顯示，點擊 `window.scrollTo({ top: 0, behavior: 'smooth' })` 平滑回到頂端步驟選區，回到頂端後自動隱藏。
  - `scripts/smoke.mjs`：新增「向下捲動後回到上方按鈕出現、點擊後 scrollY < 5 且按鈕隱藏」與「點擊『匯入 AI 行程 Markdown』後『選擇 .md 檔』在視窗內」檢查；`tsc`、29 files／407 tests、`build`、`smoke` 通過。
  - 文件：`SchedMyTour-spec-Gemini.md`（2.3 導覽規則、AI 匯入按鈕行為）、`README.md` 同步。
  - 線上部署：`sw.js` BUILD_ID `0.2.0-67-db950bc`。
  - Android 實機驗證（無線偵錯 `192.168.1.104:33187`，WebAPK `v0.2.0 #67`）：捲到 `scrollY=1500` 時右下角「↑ 回到上方」可見（hidden=false），點擊後 `scrollY=0` 且按鈕自動隱藏；點「匯入 AI 行程 Markdown」後自動捲到 `scrollY=884`，「選擇 .md 檔」按鈕 rect top 391／bottom 427 在 817px 視窗內。

- [已做] **可選擇導航系統（Google Maps／高德地圖／百度地圖）（2026-12-22，已部署 `f7ceea3`／版本序 69）**：
  - 需求：部分地區無法使用 Google Maps 導航，需可選擇高德、百度等導航系統。
  - `src/model/types.ts`／`validate.ts`：`NavigationProvider = 'google' | 'amap' | 'baidu'`；`Trip.navigationProvider?: NavigationProvider`（optional，未設定視為 google；schema 只接受三值）。
  - `src/ui/skeleton.ts`／`app.ts`：`SkeletonInput.navigationProvider`，步驟 2 表單新增「導航系統」select（Google Maps／高德地圖／百度地圖，預設 Google Maps），提示所有導航連結與 Markdown／ICS 匯出都會使用此系統。
  - 新增 `src/ui/navigation.ts`：`normalizeNavigationProvider`／`navigationProviderLabel`／`navigationQueryUrl`／`navigationCoordUrl`／`navigationTransitUrl`；WGS84→GCJ-02→BD-09 座標轉換（中國境外原樣），Google 用 maps/search／maps/dir；高德用 `uri.amap.com/marker`／`search`／`navigation`（`coordinate=gaode`、`mode=bus`）；百度用 `api.map.baidu.com/marker`／`geocoder`／`direction`（`coord_type=bd09ll`、`mode=transit`）。
  - 串接：`src/ui/transit.ts` 市區交通 `leg.mapsUrl` 依 `trip.navigationProvider` 產生；`src/ui/app.ts` 步驟 6／8 路線、城市間交通、景點、住宿連結與按鈕文字同步；`src/export/markdown.ts` 城市間交通／住宿／景點連結與標籤同步；`src/export/ics.ts` 城市間交通／住宿／景點 `URL`／`DESCRIPTION` 同步。
  - 測試：新增 `src/ui/navigation.test.ts`（fallback／標籤／座標轉換境內外／三系統查詢、座標、大眾運輸 URL）；`transit.test.ts`、`markdown.test.ts`、`ics.test.ts`、`validate.test.ts`、`skeleton.test.ts` 補 provider 案例；`scripts/smoke.mjs` 檢查步驟 2 導航系統預設與選項；30 files、416 tests passed；`tsc`、`build`、`smoke` 通過。
  - 文件：`SchedMyTour-spec-Gemini.md`（Trip 欄位、4.1 步驟 2、4.8 輸出導航 URL 規則）、`README.md` 同步。
  - 線上部署：`sw.js` BUILD_ID `0.2.0-69-f7ceea3`。
  - Android 實機驗證（無線偵錯 `192.168.1.104:42857`，WebAPK `v0.2.0 #69`）：步驟 2 出現「導航系統」select，預設 `google`，選項 Google Maps／高德地圖／百度地圖；未改動使用者行程設定。

- [已做] **AI 行程提示詞新增交通路線格式、解析保留路線文字（2026-12-22，已部署 `3df926c`／版本序 71）**：
  - `docs/ai-itinerary-prompt.md`：規則 5 新增 `- 交通：從<住宿或上一個景點名稱>搭<交通方式>約 N 分鐘；路線：<線路／站名／出口／步行指引>` 格式與回住宿寫法；規則 4 補 `交通 15 分`；規則 7／9 與範例輸出同步（範例含住宿→景點、景點→景點、景點→住宿路線）。
  - `src/ui/aiItinerary.ts`：交通方式關鍵字加入港鐵／輕鐵／電車／渡輪／船；`- 交通：...；路線：...` 因整段備註保留（parseTravelPart 不吞整段）並在第二階段以分號切段解析時間，路線文字保留在景點備註；補測試（住宿步行 15 分＋路線、地鐵 8 分＋路線、港鐵 12 分＋路線、回住宿地鐵 20 分＋路線）。
  - `src/ui/app.ts`：AI 匯入模板與格式說明加入交通路線範例與寫法。
  - 文件：`SchedMyTour-spec-Gemini.md`（AI 匯入交通路線格式與保留規則）、`README.md` 同步。
  - 測試：30 files、417 tests passed；`tsc`、`build`、`smoke` 通過。
  - 線上部署：`sw.js` BUILD_ID `0.2.0-71-3df926c`；已把更新後提示詞另存到手機 `/sdcard/Download/ai-itinerary-prompt-v2.md`（原 `ai-itinerary-prompt.md` 保留未覆寫）。

- [已做] **搜尋備援 Photon／ArcGIS、隔日跨區前日住宿錨點、AI 匯入清除舊景點（2026-12-23，已部署 `b5f7e5b`／修正 `fd790db`／版本序 74）**：
  - 住宿／景點／AI 座標搜尋：`src/services/nominatim.ts` 新增 `enableFallbacks`（App 的 `getNominatimClient` 啟用）；Nominatim 無結果或不可用（含 429／逾時／網路錯誤）時，以 Photon（`photon.komoot.io`）與 ArcGIS World Geocoder 補查並合併去重；Photon 映射 `osm_key`／`osm_value` 分類，ArcGIS 映射地址與 `PlaceName`；舊版空快取不阻擋備援，空陣列仍快取供非備援模式。UI 提示同步；`nominatim.test.ts` 補 Photon、ArcGIS 備援測試。
  - 隔日跨區前日住宿錨點：`src/ui/transit.ts` 新增 `dayAnchors`／`nearestDayAnchor`：一般日起點為當日住宿，但若前一晚住不同住宿且當日首個有座標景點離前日住宿較近（如 12/26 先在池上玩再移動新城），起點改用「前日住宿」，終點仍為當日住宿；當日往返日仍以中心為起終點。`buildDayTransitLegs`、`check/dayTiming.ts`、`check/engine.ts` C4、`check/route.ts` C7／C8（最近錨點判斷）、`src/ui/app.ts` 步驟 5 每日景點距離（顯示「距前日住宿」）全部串接；跨區長腿自然觸發 C7 跨區移動警告、C4/C6 起算時間正確。`transit.test.ts`／`route.test.ts` 補跨區案例。
  - AI 匯入清除舊景點：`AiImportOptions.clearExisting` 與 `AiImportState.clearExisting`（不持久化）；勾選後先清空本行程所有段與候選池既有景點（含手動），新檔 ready 景點全部以新 id 建立並重排 order；diff 全部舊景點列 deleted（候選池日期空字串），預覽顯示「將刪除的既有景點（全部清除）」；與 replaceUnmarked 互斥，無 ready 景點仍不清除。`src/ui/aiItinerary.ts`／`app.ts`／`aiImportDraft.ts`／測試與 smoke（預覽 checkbox 勾選／取消提示）通過。
  - 其他：AI 路線 parser 交通方式新增腳踏車／單車／機車／摩托車／接駁車（花東 md 的「搭腳踏車」可解析），`docs/ai-itinerary-prompt.md`／skill 交通方式清單同步。
  - 測試：30 files、423 tests passed；`tsc`、`build`、`smoke` 通過；文件 `SchedMyTour-spec-Gemini.md`／`README.md`／skill 同步。
  - critic 審查後修正：`clearExisting` 時預覽交通不再誤標「未套用（前有手動景點）」；`GENERIC_TRAVEL_RE`／`stripTravelPrefix` 補火車、高鐵、計程車、船（與 skill 清單一致）；`previousNightLodging` 先驗證住宿日期格式；高德／百度座標轉換排除台灣（維持 WGS84）；Nominatim 備援空結果以 session 內 `verifiedEmptyKeys` 避免重複查詢；`aiImportDraft` 驗證 ticketPrice／最早抵達／交通分鐘欄位型別；補關鍵字與台灣座標測試（30 files、424 tests passed）。
  - 未變更（設計取捨）：C4 跨日 Transfer 兩天都計入為既有規格明訂；錨點動態切換時既有實填 `actualTravelFromAnchorMinutes` 仍優先（使用者可清除重填）；`ui/places.ts` 分配建議仍以當日住宿為基準。
  - 線上部署：`sw.js` BUILD_ID `0.2.0-74-fd790db`；手機無線偵錯 `192.168.1.104:43385` 已連線，但量測時手機鎖定/休眠、頁面僅載入到舊快取模組，未做實機操作驗證。

- [已做] **C7 跨區移動長腿由警告降級為提醒（2026-12-23，已部署 `ef22b11`／版本序 76）**：
  - `src/check/route.ts`：C7 第 2 項「單一腿過長（跨區移動）」`severity` 由 `warning` 改為 `info`，訊息改「跨區移動偏長，僅提醒（可考慮拆日或調整順序）」；`route.test.ts` 跨區案例改驗 `info`／僅提醒；`src/ui/app.ts` AI 預覽的 C7 標籤改依實際 `severity` 顯示；規格 C7 第 2 項與費用說明、README 同步。
  - 測試：30 files、424 tests passed；`tsc`、`build`、`smoke` 通過；線上部署 `sw.js` BUILD_ID `0.2.0-76-ef22b11`。

- [已做] **地名搜尋區域優先與查無鄰近參照（2026-12-23，已部署 `0e234af`／版本序 78）**：
  - 需求：地名常同名，應優先目前區域、其他區域作參考；完全找不到時以鄰近可搜尋位置替代並註明「無法查找、以鄰近為參照」。
  - `src/services/nominatim.ts`：`NominatimSearchContext { region?, near? }` 與 `search(query, context?)`；有 context 時快取 key 含區域／nearest；`rankByContext` 將名稱／displayName 含區域名稱或距 near 50 km 內的結果標 `regionMatched: true` 排前，其他標 false 排後；Nominatim 加 `viewbox`（`bounded=0`）偏好、Photon 帶 `lat`／`lon`；fallback 後仍無結果時 `buildApproximateResult` 產生 `approximate`／`notice`：有 near 用住宿／中心座標、無 near 查區域中心；`notice` 如「查無『X』；以區域『池上』附近座標為鄰近參照，請確認實際位置」。`rankByContext`／`coordDistanceKm` 匯出供測試。
  - `src/ui/app.ts`：住宿／景點／當日往返搜尋與步驟 5 OSM 搜尋、AI 匯入逐景點查座標都帶入目前段 `destinationName` 與住宿座標作為 context；`renderSearchResults` 顯示「區域內」「其他區域（參考）」「無法查找・以鄰近為參照」badge；提示文字更新。
  - `src/ui/coordinateSearch.ts`：搜尋結果顯示區域內／其他區域參考／鄰近參照 badge，`displayName` 顯示通知，選取後狀態列標「已帶入鄰近參照（無法查找）」；提示文字更新。
  - 測試：`nominatim.test.ts` 新增同名區域優先、near 排序與 viewbox、查無 near 參照、查無區域中心參照；30 files、426 tests passed；`tsc`、`build`、`smoke` 通過。
  - 文件：`SchedMyTour-spec-Gemini.md`、`README.md`、skill 同步。
  - 線上部署：`sw.js` BUILD_ID `0.2.0-78-0e234af`。

## 下一步（使用者操作）

1. 部署已完成且為最新：GitHub 倉庫 `https://github.com/ykcnet/SchedMyTour`，GitHub Pages 來源為 GitHub Actions，網站 `https://ykcnet.github.io/SchedMyTour/`（路徑大小寫敏感）；最新功能部署 `d6b02f5`（v0.2.0・版本序 55，每日活動時數上限留空＝不設限）；版本序隨每次提交自動 +1。
2. Android 實機先前已確認：線上載入、manifest、SW 接管、可安裝（`Page.getInstallabilityErrors` 為空）、離線重新載入、新增/刪除行程、PWA 更新提示、Google Maps 分享選單選 SchedMyTour 並成功匯入預覽（2026-12-18，v0.2.0 #41）、離線圖磚（v0.2.0 #42）、Chrome 選單「安裝並建立捷徑」已安裝狀態顯示可直接開啟（v0.2.0 #43）、Chrome 全新安裝提示（v0.2.0 #46）、ICS 匯出並匯入 LifeTempo 行事曆（2026-12-18，v0.2.0 #44）。
3. 無其他手機手動項目；無 iPhone 裝置，iPhone Safari 未實測。
4. 目前暫停實測：LifeTempo 測試事件（30 筆）與手機 Downloads 測試檔已清除；待使用者重新規劃香港行程資料後，再重新匯出 ICS／匯入 LifeTempo 實測。

## [待決]

- 無規格內待作項目；如實測有問題再依回報修正。
- 等待使用者重新規劃香港行程資料後，再重新匯出 ICS 並匯入 LifeTempo 實測（測試資料目前已清除）。
- 香港五日遊目前有一份**未確認套用**的 AI 草稿（可匯入 22、略過 3；預覽已含 2027-02-07 新增景點），但因使用者尚未按「確認套用」所以 2/7 仍空白；草稿中帝苑餅店座標被 Nominatim 誤配到屏東（C8/C9 警告），需修正或移除該筆後再確認匯入。
- 無 iPhone 裝置，iPhone Safari 加入主畫面與離線未實測。
- 公開 Overpass 端點可能同時異常；已做 ovp 區域端點優先＋多個全球鏡像 fallback＋手動車站欄位，若全掛時會顯示忙碌/限流並可稍後重試。
- 已做體驗改進：景點拖曳排序、景點分類標籤自動完成與篩選、批次標籤編輯、PWA 更新提示、版本序顯示、正式 PWA 圖示；目前無其他必做改進。
- 外部連結（Trip.com 以 `searchWord`、Skyscanner 以名稱 slug、Agoda 根網址參數）可能隨網站改動；城市代碼欄位可在需要時再加。
- AI 行程 MD 匯入目前只支援固定模板（不支援自由格式 AI 輸出）。

## [限制]

- 手機實機部分僅做過 Android 基本檢查（含分享選單、離線圖磚、Chrome 已安裝狀態安裝選單、Chrome 全新安裝提示、ICS 匯入 LifeTempo 行事曆）。無 iPhone 裝置，iPhone Safari 未實測。
- 單日行程（無段）目前不提供步驟 5 景點排程與地圖（會顯示提示）。
- 公開 Overpass／Nominatim 為免金鑰公共服務，無 SLA；Nominatim 每次請求間隔 ≥ 1.1 秒，AI 行程匯入景點多時需等待，且查無座標的景點會被略過。
- Google Maps 短連結展開依賴 fetch follow redirect；瀏覽器 CORS 或網路失敗時，分享匯入會改以分享標題查 Nominatim 首筆結果定位（預覽可確認）；手動貼上無標題或查無結果時仍列為未解析，需改貼完整連結。
- `sw.js` 快取名含 build id，新版 Service Worker 安裝後停在 waiting，App 顯示「有新版本可用（目前 vX #Y）」提示，使用者按「重新載入」或「稍後」；僅在 production build 註冊。PWA 圖示由 `public/icons/icon.svg` 產出（含 maskable 與 apple-touch-icon）。
- M 槽 npm 11.20 安裝時會對 install scripts 印 allowScripts 警告；以 `npm install --ignore-scripts` 完成，Vite／Vitest 執行正常。

## 關鍵決策（此次新增）

- 技術棧：Vite + TypeScript + 原生 DOM（不用框架），Vitest 測試，`fake-indexeddb` 測儲存層（使用者已確認）。
- 第一里程碑只做 T1–T4 核心（使用者已確認）。
- C4 城市間交通時長計入「出發當地日期或抵達當地日期」，跨日兩天都全額計入（保守估計）。
- C6 以 `trip.dayStartTime`（預設 09:00）起算當日景點預估抵達時間；缺停留時間者略過時段檢查。
- 單字：景點「已分配」的門票才計入總預算；未分配者列資訊小計。

## 檔案結構

```
M:\dev\projects\schedmytour
├─ SchedMyTour-spec-Gemini.md   規格書 v1.2
├─ HANDOFF.md
├─ index.html
├─ package.json / package-lock.json / tsconfig.json / vite.config.ts
├─ public/
│  ├─ manifest.webmanifest
│  ├─ sw.js
│  ├─ .nojekyll
│  ├─ icons/icon.svg, icon-192.png, icon-512.png, icon-maskable-192.png, icon-maskable-512.png, apple-touch-icon.png
└─ src/
   ├─ main.ts / styles.css
   ├─ model/   types.ts, dates.ts, factories.ts, nodes.ts, validate.ts (+ *.test.ts)
   ├─ check/   engine.ts, geo.ts, route.ts (+ *.test.ts)
   ├─ storage/ db.ts, export.ts (+ *.test.ts)
   ├─ ui/      app.ts, dom.ts, files.ts, status.ts, skeleton.ts (+ *.test.ts)
   └─ test/    fixtures.ts
```

## 最新測試與部署證據（2026-12-18）

- [證據] `npx vitest run`：29 files、367 tests passed（含 `tags.test.ts` 20 tests、`route.test.ts` 18 tests、`version.test.ts` 5 tests、`places.test.ts` 拖曳定位 9＋批次標籤 8＋批次候選池 6 tests、`shareTarget.test.ts` 8 tests、`importPlaces.test.ts` 含短連結標題備援 5 tests、`aiItinerary.test.ts` 含重新匯入差異／取代 11 tests）。
- [證據] `npx tsc --noEmit`、`npm run build`、`npm run smoke` 通過（smoke 含 mock Nominatim/Overpass、版本標示、景點拖曳排序、AI 行程 MD 匯入與草稿流程、最近車站保存、Web Share Target、離線重載、PWA 更新提示、ICS/Markdown 下載）。
- [證據] GitHub Actions：`76c1167` workflow `50218453864` success；該部署線上 `https://ykcnet.github.io/SchedMyTour/` 顯示 `v0.2.0 #30`、footer `commit 76c1167`（細節見下方驗證紀錄，較舊紀錄保留為歷史）。
- [證據] 最新功能部署（2026-12-19）：`d6b02f5` `v0.2.0 #55`，`sw.js` BUILD_ID `0.2.0-55-d6b02f5`，GitHub Actions workflow 成功；`npx vitest run` 29 files／384 tests、`npx tsc --noEmit`、`npm run build`、`npm run smoke` 通過；Android 實機驗證步驟 2 每日活動上限欄位可留空（placeholder 不設限）。
- [證據] 前次功能部署（2026-12-19）：`05b8b76` `v0.2.0 #49`，`sw.js` BUILD_ID `0.2.0-49-05b8b76`，GitHub Actions workflow 成功；`npx vitest run` 29 files／367 tests、`npx tsc --noEmit`、`npm run build`、`npm run smoke` 通過（critic 修正重複同名預覽與舊版候選池 AI 景點處理後重跑）。
- [證據] 前次功能部署（2026-12-18）：`c90928e` `v0.2.0 #41`，`sw.js` BUILD_ID `0.2.0-41-c90928e`，GitHub Actions workflow 成功；Android 實機（adb＋CDP，已安裝 WebAPK）以 `registration.update()` 觸發更新提示→按「重新載入」切到 `v0.2.0 #41`，實際從 Google Maps 分享並匯入預覽 1 個景點（東京車站，依分享標題查 Nominatim 定位），unparsed 0。
- [證據] Android 實機 ICS 匯出＋匯入 LifeTempo 行事曆（2026-12-18，adb＋uiautomator，SchedMyTour WebAPK `v0.2.0 #44` → LifeTempo Android `v1.1.17`）：SchedMyTour 步驟 8 下載 `香港五日遊.ics`（13,198 bytes；30 VEVENT、29 VALARM、29 個 `TRIGGER:-PT30M`；住宿全天事件無 VALARM）→ LifeTempo「匯入自己的行事曆 → 其他行事曆（ICS）」選檔 → 預覽「共 30 筆：新增 30 筆、更新 0 筆」→ 匯入完成 30 筆。月視圖顯示 2027-02-03 08:00「交通：桃園 → 香港（飛機）」、2027-02-04 09:17「景點：天星小輪 香港」等正確本地時間；事件編輯視窗顯示「輸入時間的時區：UTC」、開始 01:17／結束 01:47（顯示於 Asia/Taipei 為 09:17–09:47）。匯出 LifeTempo JSON 檢查：30 筆中 29 筆 timed 事件 `timezone:"UTC"` 且 `reminders:["提前 30 分鐘"]`（住宿全天事件無提醒，與原 ICS 一致）；範例 `景點：天星小輪 香港` date 2027-02-04 start 01:17 end 01:47 UTC、reminders 提前 30 分鐘。測試後已全數刪除匯入的 30 筆事件；匯出 LifeTempo 備份複驗剩餘 312 筆事件、匯入前綴（交通／住宿／景點）0 筆，原有「香港之旅」全天事件（2027-02-03～02-08）保留；手機 Downloads 內測試用 ICS／備份 JSON 已清除。
- [證據] Android 實機 Chrome 全新安裝提示（2026-12-18，adb＋uiautomator，SchedMyTour WebAPK `v0.2.0 #46`）：先於 WebAPK 匯出 JSON 備份 `schedmytour-backup-20261218-2236.json`（1 個行程、27 個景點）→ `adb uninstall` 舊 WebAPK（`a016059a4798246c5_v2`）→ Chrome 開 `https://ykcnet.github.io/SchedMyTour/` → 右上選單「自訂及管理 Google Chrome」→「安裝並建立捷徑」→ 面板顯示「安裝」與「建立捷徑」（不再顯示「已安裝這個應用程式」）→ 點「安裝」→ Android 對話框「安裝應用程式／SchedMyTour／ykcnet.github.io」→ 點安裝 → 新 WebAPK `org.chromium.webapk.a7c2575a8ea9eef3f_v2` 安裝成功；從新 WebAPK 開啟顯示 `v0.2.0 #46`、香港五日遊仍在且步驟 5 顯示 27 個景點（Chrome 站點資料未因解除安裝清除）；備份檔留存手機 Downloads。
- [證據] Android 實機 Chrome 安裝選單（2026-12-18，adb＋uiautomator／截圖，`v0.2.0 #43`）：Chrome 開啟 `https://ykcnet.github.io/SchedMyTour/`，右上選單「自訂及管理 Google Chrome」→「安裝並建立捷徑」→ 底部面板顯示「已安裝這個應用程式／點選應用程式即可直接開啟」（另列「建立捷徑」選項）；點第一列後直接開啟 SchedMyTour WebAPK（頁面顯示 `v0.2.0 #43`）。因 WebAPK 已安裝，未解除安裝重測全新安裝提示，以免清除 App 資料。
- [證據] Android 實機離線圖磚（2026-12-18，adb＋CDP，WebAPK，`v0.2.0 #42`）：以全域 HTTP 代理黑洞（`settings put global http_proxy 127.0.0.1:9`）模擬斷網（不中斷 adb），先確認未快取圖磚 fetch 失敗，再離線重新載入；SW 離線載入 app 後開啟「香港五日遊」→ 步驟 5，Leaflet 地圖 4 張圖磚（z9 417/222、418/222、417/223、418/223）皆 `complete`、`naturalWidth 256` 且都在 `schedmytour-tiles-v1` 快取；測試後已還原代理（`settings put global http_proxy :0`）並確認連線 fetch 200。線上目前 `v0.2.0 #42`、`sw.js` BUILD_ID `0.2.0-42-b3d91be`。
- [證據] 前次線上部署（2026-12-18）：`b830477` `v0.2.0 #39`（footer `commit b830477`）已上線，`sw.js` BUILD_ID `0.2.0-39-b830477`（以線上實際內容與 Playwright badge 驗證）。
- [證據] Android 實機（2026-12-18，adb＋CDP，已安裝 WebAPK）：版本 `v0.2.0 #32`、footer `commit fa2cde2`；正常重新載入後 SW `controller=true`、active=activated、無 waiting、cache 含 `schedmytour-shell-0.2.0-32-fa2cde2`；香港五日遊保留 27 個景點；步驟 7 顯示 C7 2 則（2027-02-05 估計市區交通 243 分佔 41%、住宿→昂坪 25.5 km 約 86 分）、C8 0 則（使用者已以加地區後綴名稱修正座標）、C3 20 則（2.5 km 半徑與香港市區距離）；步驟 5 摘要「20 錯誤、2 警告」與跳轉按鈕正常；console／page error 0。
- [證據] Android 實機 PWA 更新提示（2026-12-18，adb＋CDP，WebAPK）：`v0.2.0 #32` 頁面執行 `registration.update()` 後，下方出現「有新版本可用（目前 v0.2.0 #32）」＋「重新載入」／「稍後」，SW waiting=installed，新 shell cache `schedmytour-shell-0.2.0-33-173b43b` 已建立；按下「重新載入」後頁面變 `v0.2.0 #33`（footer `commit 173b43b`）、waiting 清空、active=activated、controller=true、舊 #32 shell cache 已刪除、香港五日遊仍保留 27 個景點、console／page error 0。

## 指令（先 `. M:\dev\tools\env.ps1`）

```powershell
cd M:\dev\projects\schedmytour
npm test          # vitest run
npm run typecheck # tsc --noEmit
npm run build     # tsc + vite build → dist\
npm run dev       # 本機開發
```

## 驗證紀錄

- [證據] `npx vitest run`：25 files、256 tests passed（2026-12-17，含 AI 行程 Markdown 匯入）。
- [證據] `npm run smoke`（2026-12-17，含 mock Nominatim 搜尋帶入住宿）：通過。
- [證據] `npx tsc --noEmit`：通過。
- [證據] `npm run build`：通過，`dist/` 產出相對路徑資產（`./assets/...`）與 PWA 檔（含 icons）。
- [證據] `npm run smoke`：2026-12-17 通過（headless Chrome，`/SchedMyTour/` 子路徑，含離線重載與 ICS／Markdown 下載）。
- [證據] 線上部署檢查（2026-12-17）：`https://ykcnet.github.io/SchedMyTour/` HTTP 200；manifest／sw／icons HTTP 200；headless Chrome 線上載入、SW 接管、離線重載、0 console error。
- [證據] Android 實機檢查（2026-12-17，adb + CDP）：`https://ykcnet.github.io/ShedMyTour/`（改名前的網址，改名後新網址已驗證 HTTP 200）在 Chrome 159 載入；SW controller=true；installabilityErrors 為空；離線重新載入顯示「我的行程」；手機上可新增行程進入步驟 2、刪除後無殘留；page error 0。
- [限制] 尚未實際按下 Chrome 安裝提示／iPhone Safari 加入主畫面、未在手機上走過地圖與圖磚離線快取、未將 ICS 匯入手機行事曆；Web Share Target 只以帶查詢參數的網址在桌面 smoke 驗證，尚未在 Android 安裝後的系統分享選單實測。
