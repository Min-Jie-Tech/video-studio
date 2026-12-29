# 學員專案（給老師和維護者看）

學員只用手機剪片：一個學員一個**私人** GitHub 專案，放自己的品牌、片尾、習慣和剪輯紀錄；剪片的程式都在這個公開的工具包，開新對話時自動拿正式版。設計和理由在 `DESIGN.md` 14.28。

| 檔案 | 用途 |
|---|---|
| `template/` | 範本，學員的專案就是從這裡複製出去的。複製後就改不到了，所以只放不會變的東西 |
| `RULES.md` | 給學員的 Claude 看的規則，每次開對話都會讀到。要改學員的流程改這裡，發版後全班生效 |
| `student.mjs`、`get.mjs` | 開工、存檔、下載 |
| `RELEASE` | 學員現在用哪一版 |
| `release.mjs` | 發版、退版 |

## 上課帶學員設定（一個人一次）

先準備：學員有付費的 Claude 方案，手機裝好 Claude App 並登入。

1. **GitHub 帳號**：手機瀏覽器開 <https://github.com/signup> 註冊，收信驗證。密碼、驗證碼都由學員自己輸入。
2. **建自己的專案**：開這個連結（做成 QR code 給全班掃），名稱和「私人」都填好了，按最下面的綠色按鈕就好：
   `https://github.com/new?template_owner=Min-Jie-Tech&template_name=video-studio-starter&owner=@me&name=my-videos&visibility=private`
   確認寫的是 **Private**。
3. **讓 Claude 讀寫這個專案**：開 <https://github.com/apps/claude/installations/new>，選自己的帳號 → **改選 Only select repositories**（預設是全部專案）→ 選 `my-videos` → 按綠色的 **Install & Authorize**。看到「GitHub App installed」就好了。沒做這一步，在 Claude 裡會看不到專案，或存不進去。
   **登入授權不等於安裝**：在 Claude 裡用 GitHub 登入過，只是讓 Claude 知道你是誰，還是看不到私人專案。確認方法：<https://github.com/settings/installations> 的清單裡要有 Claude；只出現在旁邊的「Authorized GitHub Apps」不算。
4. **開始**：Claude App → Code → 選 `my-videos` → 說「**開始**」。**先看輸入框的專案**：第一次預設是「**無存放庫**」（英文是 Start from scratch），要點它 →「所有存放庫」→ 選 `my-videos`，不然 Claude 什麼都不知道。選過之後會帶上次選的，但每次開新對話還是看一眼。Claude 會問店名、logo、LINE、一句話，再做固定片尾，做完自動存好。

之後每次：開新對話、傳影片、說「幫我剪」。給學員看的說明在他專案的 `README.md`。

手機上怎麼按（2026-12-29 用 iPhone 走過）：

- **傳影片**：輸入框的「＋」→「照片」→ 點影片 → 右上打勾 → 等縮圖上的圈圈消失 → 送出。2 分鐘的片用 Wi-Fi 不到 30 秒。
- **回答問題**：點選項就會送出，也可以自己打字。
- **存成片**：點開影片 → 分享鈕 → 等約 10 秒（在下載，畫面不會動，不要一直按）→「儲存影片」。第一次會問能不能加入照片，按「允許」。
- **畫質**：檔案超過 25 MB 左右，App 會自動壓成 720p 再傳。講話的片夠清楚，只是皮膚紋理變少；要看清楚小字、產品細節的不適合。壓成 ZIP 沒有用。
  - **一次錄 80 秒以內最好**，要講比較久就分段錄，一次選多支一起傳。2 分鐘還可以，3 分鐘會明顯變糊。
  - 相機先調好：設定 → 相機 → 錄影，選 **1080p、30 格**，**關掉 HDR 影片**。

常見狀況：

| 狀況 | 處理 |
|---|---|
| 說了「開始」，Claude 卻不知道要做什麼 | 沒選專案（還停在「無存放庫」或 Start from scratch）。開新對話，選 `my-videos` 再說一次 |
| Claude 的 Code 裡看不到專案，或跳出「Couldn't select …」 | 第 3 步沒做完（最常見：只登入授權過，沒有安裝），或沒選到這個專案 |
| Claude 說存不進去 | 一樣是第 3 步；裝好後在同一個對話說「再存一次」 |
| 過一天再回來，Claude 說原片不在 | 正常，電腦會被收走。再傳同一支影片就會接回去 |
| Claude 說「檢查還沒過」，問要再改還是先看 | 正常，改兩次還沒過就會問。多半是原片的問題（臉出畫面、收音不好），剪接補不回來：重錄那幾句再傳，或選先看 |
| 全班同時怪怪的 | 可能是剛發的版本有問題，先退版（下面） |

## 發版

改動照平常的方式提交、推上 `main`，學員不會馬上拿到。測過之後：

```bash
node student/release.mjs '這一版改了什麼'
```

學員下次開新對話就會換，進行中的對話不動。出問題就退回上一版（編號看 `git log student/RELEASE`）：

```bash
node student/release.mjs '為什麼退' --to <提交編號>
```

- 發版前：全部測試通過，再拿固定的幾支片在雲端剪一次。
- **品牌檔案的格式不要改**。一定要改，就在 `student.mjs` 的 `prepare` 加上自動轉換，附測試，舊學員的品牌才讀得到。
- `template/` 改了只影響之後新建的專案，要另外推到範本專案。

## 範本專案

<https://github.com/Min-Jie-Tech/video-studio-starter>（公開、勾了 Template repository，2026-12-28 建立）。內容就是 `student/template/`，連 `.claude`、`.mcp.json`、`.gitignore` 這些隱藏檔。改了 `student/template/` 要把同樣的檔案推到那裡；只影響之後新建的學員專案，已經建好的不會變。

## 測試

`cd studio && npx vitest run test/student.test.ts test/media-back.test.ts test/own-ending.test.ts`。不連網，用暫存資料夾裡假的 GitHub 走完開工、存檔、換版、退版、存不進去。
