---
name: getting-started
description: 第一次使用 Video Studio 的帶路：檢查電腦缺什麼、安裝、換成使用者自己的品牌、選要用的功能，再陪使用者剪出第一支片。使用者剛下載專案、說「怎麼開始」「第一次用」「幫我安裝」「換成我的品牌」「更新到最新版」、studio 工具連不上，或輸入 /getting-started 時使用。
argument-hint: [影片路徑（選填）]
---

# 上手

輸入：$ARGUMENTS

使用者可能沒有工程背景：一次只講一步，用白話，不要貼整串指令要他自己跑。你能跑的指令就你跑，只有要電腦密碼、要登入帳號的才請他做。可以中途停下來，下次再輸入 `/getting-started` 會從沒做完的地方接下去。

## 1. 看缺什麼

```bash
studio/bin/doctor
```

- 「✓ Linux（雲端電腦）」：缺的東西跑一次 `studio/bin/cloud-setup` 就裝好，不用問、不用做第 2 步；人像去背不能用。
- 「✓ Windows 的 WSL2」：有「✗」就跑 `studio/bin/wsl-setup`（可以重跑），不用做第 2 步的 1–3，第 4、5 點照做。它說需要 Ubuntu 的密碼時，請使用者打開 Ubuntu 視窗自己跑那一行。使用者給的 `C:\…` 路徑可以直接交給 studio 工具；你自己要讀那個檔案時用 `wslpath -u '<路徑>'` 換。人像去背不能用。
- 「Windows 不能直接用」：帶使用者照 `docs/SETUP.md` 的「Windows」一步一步設定。要重開機、改在 WSL 裡開工作階段，這個工作階段到這裡為止，先把後面的步驟講清楚。
- 其他電腦（例如 Intel 的 Mac）：直接說這台電腦不能用，停在這裡；可以改用手機或瀏覽器的雲端版（`student/README.md`）。
- 「✗」是必要的，做第 2 步。「－」是選用或之後會自動下載的，不用處理，也不要唸給使用者聽。
- 「✓ 品牌：…」：品牌選過了，跳過第 3 步（使用者說要換才重做）。

## 2. 安裝

1. 用一句話說明要裝哪幾樣、大約多大（套件約 2.5 GB，第一次轉字幕再下載約 1.6 GB），**使用者同意才裝**。
2. 沒有 Homebrew：請使用者自己照 https://brew.sh 安裝（要電腦密碼，你不能代打），裝好再繼續。
3. 其他的照 doctor 列的「怎麼做」跑。`npm ci`、兩個 `uv sync` 互不相關，可以一起跑；`build:web` 要等 `npm ci` 完成。時間長的放背景。
4. 再跑一次 `studio/bin/doctor`，然後跑 `(cd studio && npm test)` 確認。失敗就看錯誤訊息處理，不要跳過。
5. **看你有沒有 `studio` 的工具**（例如 `project_create`；延後載入的要先搜尋）。沒有的話通常是因為這個工作階段打開時套件還沒裝好：請使用者在這個資料夾開一個新的工作階段，允許 `studio` MCP 伺服器，再輸入 `/getting-started`。第 3 步不需要 studio 工具，可以先做完再請他重開，只要重開一次。

## 3. 品牌

問使用者：影片是要用 **OneClick** 的品牌（公司同事），還是**自己的品牌**？（不要猜。）

**OneClick 同事**：

```bash
uv run --project kit python kit/new_brand.py use oneclick-bright
```

**自己的品牌**：一次問齊下面幾項，沒有的可以空著。

- 品牌名稱（必要）
- logo 檔案的位置：去背的 PNG 最好，寬 1200 以上；有深色、白色兩版就都要
- 主色（必要）：給色碼，或讓你看 logo 取色（取完跟他確認）。強調色選填
- LINE 官方帳號 ID、片尾固定放的一句話（12 個字以內最好，每支片都一樣），選填

```bash
uv run --project kit python kit/new_brand.py create <英文代號> --name '<品牌名>' --main '#RRGGBB' --logo '<檔案>' --line '@xxx' --slogan '<一句話>'
```

其他選項看 `--help`。代號由你取（小寫英文，例如 `wang-plumbing`），不用問。做完：

- 把「⚠」的內容用白話告訴使用者。
- 看 `brand/logo/local/<代號>/` 的 `dark.png`、`light.png`：自動做的版本有沒有糊成一塊。壞了就請他給另一個版本，用 `--logo-dark`／`--logo-light` 重跑（加 `--force`）。
- **選固定片尾**（有 logo 才做）：用 studio 的 `ending`，action `suggest`、pack 填代號，會用他的 logo 做三款。行動預設放 LINE；他想要留言關鍵字就帶 `ask`（例如 留言「{keyword}」）。把三支影片給他看，只問「要哪一款」，選好用 `pick` 寫進風格包。之後每支片都用這一款，不用再選。工具看不到就先重開 Claude 工作階段；他想之後再說就跳過，先用一般的結尾卡。
- 不要去改 `brand/style.yaml`：風格包會疊在上面；改了它，之後更新專案會衝突。
- 建一個 `brand/lessons.local.md`（內容複製 `student/lessons.start.md`），之後他的剪片習慣記在這裡，不寫進共用的 `brand/lessons.md`。
- OneClick 的名稱和 logo 不在 MIT 授權裡，別的品牌不能用。

## 4. 選功能

問他要不要，預設都**先不要**，之後隨時可以再設：

| 功能 | 需要什麼 |
|---|---|
| 剪片、字幕、特效、封面 | 現在就能用 |
| 配樂 | 給自己有授權的音樂檔就好；專案不含配樂原檔，要用清單上的照 `docs/SETUP.md` 第 5 節自己下載 |
| AI 配音 | 自己的 Google Cloud 專案（會產生費用），`docs/SETUP.md` 第 4 節 |
| 自動發布 | 自己的 Meta、TikTok、Google 開發者帳號，`docs/SETUP.md` 第 6 節 |

登入、金鑰都由使用者自己操作，不要請他把金鑰貼到對話裡。

## 5. 剪第一支

1. 請他給一段手機拍的講話影片（20–60 秒最好，把檔案拖進對話框）。沒有的話請他現在錄 30 秒：介紹自己是誰、賣什麼、為什麼要找他。原始檔不會被改到。
2. 用 `/rough-cut` 剪。第一次會下載語音模型，先告訴他要等一下。
3. 剪好後給他編輯台網址 http://localhost:7788 ，請他看一次。確認三件事：角落 logo、顏色、片尾是不是他的品牌。不對就改 `packs/<代號>/pack.yaml`，再用 `pack` 重新套用到專案（專案裡是套用當時的複本，不會自動跟著變）。
4. 他說可以了再輸出。

## 6. 收尾

用幾句話告訴他以後怎麼用：

- 剪片：給影片路徑，說「剪這支」（`/rough-cut`）。交給他之前會先過自動品檢和審片 Agent；想省額度可以說「不用審」
- 剪完改了很多：說「學一下我改了什麼」（`/retro`），下一支會更像他的習慣
- 想跟某種風格：給本機的參考影片，說「照這個感覺」（`/trend-scan`）
- `/oneclick-video`、`/talking-head` 是照 OneClick 的產品、品牌寫的。別的品牌要用，先說明稿子規則、版型和動畫元件還是 OneClick 的樣子，要另外改

## 更新到最新版

使用者說要更新時：

```bash
git pull --rebase --autostash
```

再跑 `studio/bin/doctor`、`(cd studio && npm ci && npm run build:web)`、兩個 `uv sync`，Windows 的 WSL2 改成只跑 `studio/bin/wsl-setup`。最後重啟服務（`studio/bin/studio-restart`；先確認沒有影片正在輸出）。他的品牌、專案、單集都不在 git 裡，不會被動到；自己的習慣和用字寫在 `brand/lessons.local.md`、`brand/glossary.local.yaml`，不會和更新衝突。
