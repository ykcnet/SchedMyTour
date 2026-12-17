# schedmytour HANDOFF

> 更新：2026-12-17｜第一里程碑 T1–T4 完成，待 critic 第二意見與 T5 開工

## 目前狀態

- [已做] 資料夾由 `ShedMyTour` 改名為 `schedmytour`（符合小寫 kebab-case），於專案內 `git init`（branch `main`）。
- [已做] 規格書 `SchedMyTour-spec-Gemini.md` 升為 v1.2 審查補正版；另補上 `Place.actualTravelToNextMinutes` 欄位定義（4.5 實填交通時間的存放位置）。
- [已做] **T1 專案初始化**：Vite 7 + TypeScript + Vitest、`base: './'`（GitHub Pages 子路徑用）、PWA manifest／Service Worker 骨架／`.nojekyll`／圖示。
- [已做] **T2 資料模型**：`src/model/types.ts`、`dates.ts`（IANA 時區＋UTC 換算、半開區間日期）、`factories.ts`、`nodes.ts`（自動移動節點同步 `syncAutoTransfers`、複製行程 `cloneTripWithNewIds`）、`validate.ts`（JSON 匯入 schema 驗證，version `1.2`）。
- [已做] **T3 檢查引擎**：`src/check/engine.ts` 純函式 `runChecks(trip)` 實作 C1–C6 與 R1–R2，回傳含 `code`、`severity`、`step`、`message` 與可定位欄位。
- [已做] **T4 儲存層**：`src/storage/db.ts`（IndexedDB 主、localStorage 備援，`TripStore` 介面）、`src/storage/export.ts`（匯出檔建立、衝突偵測 `findImportConflicts`、合併 `applyImport`：overwrite／saveAsNew）。
- [已做] 測試：6 個測試檔、85 個測試全通過；`tsc --noEmit` 與 `vite build` 通過。
- [已做] 最小 App 外殼 `src/main.ts`（僅顯示目前階段；正式 UI 留待 T5）。

## 下一步（依序）

1. 等 critic 第二意見並修正發現（若尚未看到結果，先問使用者）。
2. **T5 導覽外殼＋步驟 1 行程列表、步驟 2 骨架與預算設定**：接上 `TripStore`、`syncAutoTransfers`、`validateExportFile`／`applyImport`；做出可操作 UI 與單元測試（DOM 邏輯抽成純函式較好測）。
3. 之後 T6–T12 見規格書與下方待決事項。

## [待決]

- GitHub Pages 遠端 repo／帳號尚未設定，尚未 push。
- 手機實機（Android Chrome、iPhone Safari）PWA 安裝與離線尚未驗證（目前環境無實機／未部署）。
- 各步驟「必要資料」明細要在 T5 做 UI 時依 4.7 與步驟規格具體化。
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

- [證據] `npx vitest run`：6 files、85 tests passed（2026-12-17）。
- [證據] `npx tsc --noEmit`：通過。
- [證據] `npm run build`：通過，`dist/` 產出相對路徑資產（`./assets/...`）與 PWA 檔。
