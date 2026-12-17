# schedmytour HANDOFF

> 更新：2026-12-17｜T1–T4 完成、critic 審查修正完成、T5 完成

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

## 下一步（依序）

1. **T6 城市間交通（步驟 3）**：Transfer 表單、搜尋連結模板、草稿提示。
2. **T7 住宿（步驟 4）**：住宿表單、Booking/Agoda 搜尋連結、Overpass 最近車站＋快取＋fallback。
3. **T8 景點（步驟 5）**：Nominatim 搜尋、Leaflet 地圖、候選池、分群建議、4.6 匯入（貼上文字/CSV/KML/ICS）。
4. **T9 市區交通（步驟 6）**、**T10 檢查頁完整 UI**、**T11 總覽與輸出**、**T12 手機安裝與離線實測**。
5. 完成 T5 後建議先跑一次瀏覽器手動煙霧測試（本環境無瀏覽器自動化工具，`app.ts` 僅經型別檢查與 build，未做 DOM 實測）。

## [待決]

- GitHub Pages 遠端 repo／帳號尚未設定，尚未 push。
- 手機實機（Android Chrome、iPhone Safari）PWA 安裝與離線尚未驗證（目前環境無實機／未部署）。
- T5 的 UI 尚未經真實瀏覽器手動操作驗證（僅型別檢查、build、純函式與狀態運算單元測試）；建議下次開發前先 `npm run dev` 手動走一遍步驟 1–2。
- 步驟 6 的狀態目前跟隨步驟 5（完成／進行中／未開始），等 T9 有實際欄位後再細化。
- 匯入 ICS 的「含 GEO 建景點」規則、字串檢索等 UI 細節，留到 T8 再確認。
- 是否補 `README.md`（目前只有 HANDOFF 與規格書）。

## [限制]

- 尚未部署、尚未做手機實機驗證；目前只證明單元測試、型別檢查與 production build 通過。
- PWA 圖示是腳本產生的暫用圖（純色圓環），之後可替換。
- `sw.js` 是簡單 cache-first＋動態快取；只在 production build 註冊，尚未針對版本更新做提示。
- M 槽 npm 11.20 安裝時會對 install scripts 印 allowScripts 警告（`npm install` 回傳碼 1 但套件已裝妥）；後續以 `npm install --ignore-scripts` 可正常完成，Vite／Vitest 執行正常。
- 規格 v1.2 的 `single-day trip` 沒有自動 Transfer 節點；`syncAutoTransfers` 在 0 段時回傳空陣列，單日手動 Transfer 的 UI 行為待 T5/T6 決定。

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
│  └─ icons/icon-192.png, icon-512.png
└─ src/
   ├─ main.ts / styles.css
   ├─ model/   types.ts, dates.ts, factories.ts, nodes.ts, validate.ts (+ *.test.ts)
   ├─ check/   engine.ts (+ engine.test.ts)
   ├─ storage/ db.ts, export.ts (+ *.test.ts)
   ├─ ui/      app.ts, dom.ts, files.ts, status.ts, skeleton.ts (+ *.test.ts)
   └─ test/    fixtures.ts
```

## 指令（先 `. M:\dev\tools\env.ps1`）

```powershell
cd M:\dev\projects\schedmytour
npm test          # vitest run
npm run typecheck # tsc --noEmit
npm run build     # tsc + vite build → dist\
npm run dev       # 本機開發
```

## 驗證紀錄

- [證據] `npx vitest run`：9 files、115 tests passed（2026-12-17）。
- [證據] `npx tsc --noEmit`：通過。
- [證據] `npm run build`：通過，`dist/` 產出相對路徑資產（`./assets/...`）與 PWA 檔（含 icons）。
- [限制] 尚無瀏覽器 DOM 實測與手機實機驗證。
