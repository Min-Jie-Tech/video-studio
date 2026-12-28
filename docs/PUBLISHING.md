# 自動發布到 FB、IG、Threads（規劃）

2026-11-17 使用者決定：自動發布走 **Meta 官方 API**，先做 Facebook 粉專 Reels、Instagram Reels、Threads 三個平台。TikTok 先不做（要 TikTok 審核過的 App 才能直接公開發布）。設計摘要在 DESIGN.md 14.4。

> 還沒開工。下面的 API 細節是 2026-11-17 照 Meta 開發者文件整理的，標「要實測」的地方，第一次串的時候要確認。

## 1. 要做到什麼

在編輯台的影片頁（`http://localhost:7788/#/v/<單集>`）加「發布」區塊：

- 文案、首圖都核准之後才能按。
- 勾要發的平台，先預覽每個平台實際會送出的文字。
- **使用者按了才發。Claude 不自己發文**（MCP 不提供發布工具）。
- 發完自動：
  - 勾好「發布到」的平台、記下日期（寫回 `episode.yaml`）。
  - 記下貼文網址。
  - 用 `caption.md` 的「置頂留言」留第一則留言。

## 2. 三個平台怎麼發

| | FB 粉專 Reels | IG Reels | Threads |
|---|---|---|---|
| 登入 | Facebook 登入（企業版），粉專權杖 | 同一個登入，IG 帳號要連結粉專 | Threads 自己的登入和權杖 |
| 發文權限 | `pages_show_list`、`pages_read_engagement`、`pages_manage_posts` | `instagram_basic`、`instagram_content_publish`、`pages_read_engagement` | `threads_basic`、`threads_content_publish` |
| 影片怎麼上傳 | 從這台 Mac 直接傳檔案（三段：start → 上傳 → finish） | 從這台 Mac 直接傳（`upload_type=resumable`） | **要公開網址**（`video_url`，Threads 自己來抓） |
| 文案 | `description`：用「Reels」那段 | `caption`：同一段（上限 2,200 字、30 個 hashtag） | `text`：「Threads」那段（500 字內），`topic_tag`：用「主題：」那行 |
| 首圖 | 縮圖 API（要實測 Reels 能不能用） | `cover_url`：**要公開網址**，JPEG、8 MB 內、9:16 | 沒有封面，顯示影片第一格 |
| 第一則留言 | 在影片下留言（要多 `pages_manage_engagement`） | 在貼文下留言（要多 `instagram_manage_comments`） | 回覆自己的貼文（`reply_to_id`，權限要實測） |
| 置頂 | API 查不到置頂功能，**發完要自己到 App 置頂** | 同左 | 同左 |
| 排時間 | Meta 幫你排（`video_state=SCHEDULED`，10 分鐘到 29 天後） | 沒有排程，要自己排 | 沒有排程，要自己排 |
| 每天上限 | 30 支／24 小時 | 100 則／24 小時 | 250 則／24 小時 |
| 影片規格 | 9:16、3–90 秒、H.264、AAC 48 kHz | 3 秒–15 分鐘、300 MB 內 | 5 分鐘內、1 GB 內 |

- 我們的成片（1080×1920、30 fps、H.264、AAC、約 31 秒）三邊都符合。
- 實作時發前會再用 ffprobe 檢查一次。

發布流程都是同一個樣子：

1. 建一個「容器」，把影片交給平台。
2. 等平台處理好：每隔一段時間問狀態，IG 建議每分鐘問一次、最多 5 分鐘；Threads 建議至少等 30 秒。
3. 正式發布，拿到貼文 ID 和網址。

## 3. 公開網址（Threads 的影片、IG 的首圖）

FB、IG 的影片可以從這台 Mac 直接傳，但 **Threads 的影片和 IG 的首圖，平台只接受網址、自己來抓**。所以發布的那幾分鐘，檔案要放在一個外面連得到的地方。兩種做法：

- **A. 臨時通道（使用者 2026-11-17 選這個）**
  - 做法：
    1. 發布時在這台 Mac 開一個很小的檔案伺服器，只放這一支的成片和首圖，路徑是隨機的。
    2. 用 Cloudflare 的快速通道（`cloudflared`，不用註冊帳號）暫時對外。
    3. 平台抓完就關掉。
  - 好處：不用雲端帳號、檔案不會留在外面。
  - 要注意：
    - 要先裝 `cloudflared`（下載前會先問）。
    - 電腦和網路要開著。
    - 通道只開那個小伺服器，**不會開放編輯台**。
- **B. 雲端儲存**（Cloudflare R2、AWS S3 這類）：
  - 上傳後產生限時網址，發完刪掉。
  - 比較穩，但要開帳號、多一組金鑰。

不管哪一種，伺服器都要讓 Meta 的抓取程式（`facebookexternalhit`）進得來，網址不能要登入。

## 4. 帳號與權杖（使用者自己做）

建 App、登入授權都由使用者自己操作，Claude 不碰密碼。只發自己的帳號，所以 **App 停在開發模式、不用送審**。

1. **帳號準備**
   - IG 要是商業或創作者帳號，並且連結到 FB 粉專。
   - Threads 用同一個 IG 帳號登入。
2. **建 Meta App**（[developers.facebook.com](https://developers.facebook.com)）：類型選「商業」，加上這兩個用途：
   - 「Facebook 登入（企業版）」：管理粉專和 IG。
   - 「Threads API」。
3. **加角色**：把自己的 FB 帳號設成 App 的管理員；Threads 帳號加為測試人員，並在 Threads App 的設定裡接受邀請。
4. **登入授權**
   - 照 `docs/SETUP.md` 第 6 節跑一次授權：
     1. 在瀏覽器登入。
     2. 勾粉專和 IG 帳號。
     3. 按允許。
   - 程式拿到的權杖存在本機 `social/keys.env`：
     - `*.env` 已經被 `.gitignore` 排除，不會進 GitHub。
     - 範本是 `social/keys.example.env`。
5. **權杖期限**
   - 粉專權杖：從長效登入換來的，不會過期。
   - Threads 權杖：60 天，程式在到期前自動換新；換不了就在編輯台提醒重新登入。

## 5. 編輯台的發布流程

1. 影片頁的「發布」區塊顯示檢查清單：成片、首圖、文案都核准了才能按。
2. 勾平台：FB、IG、Threads，預設全勾，已經發過的平台不能再勾。
3. 預覽：每個平台實際送出的文字和字數，例如 Threads 有沒有超過 500 字。
4. 第一版只有「現在發」（排時間之後再加）。
5. 按「發布」，進度一格一格顯示：上傳 → 平台處理中 → 已發布 → 已留言。
   - 失敗會寫原因，可以單獨重試那個平台。
   - 會記住做到哪一步，不會重複發。
6. 發完：
   - 「發布到」自動打勾，記日期和貼文網址（`episode.yaml` 的 `published`、`post_urls`）。
   - 提醒使用者到 App 把第一則留言置頂。

程式放在 studio 服務裡（`studio/src/server/` 加發布模組，給編輯台的 API 用）。不做成 MCP 工具，Claude 沒辦法發文。

## 6. 規則

- **發布一定由使用者按**：Claude 不發文、不排程。
- **權杖安全**：
  - 權杖只在本機，不印在畫面和日誌，不進 GitHub。
  - 發布伺服器只在發布的時候開，發完就關。
- **只發自己的帳號**。
- **超過上限就不發**：每天的上限照第 2 節，發前先查。

## 7. 留言關鍵字自動私訊（之後再做）

CTA 漏斗是「留言關鍵字 → 私訊 → 加 LINE 官方帳號」。要自動私訊留言的人，要另外申請。

- **要送審**：
  - 私訊沒有在 App 裡有角色的人（就是一般觀眾），要 Advanced Access。
  - Advanced Access 要 App 審核和商業驗證，要準備隱私權政策網址、示範影片。
- **私訊的限制**：
  - IG 的「留言私訊」一則留言只能私訊一次，而且要在留言後 7 天內。
  - 也要接收新留言的通知（webhook）。
- **在那之前的做法**：
  - 照現在的做法人工回，用 `caption.md` 的「私訊回覆」範本。
  - 可以先做「有人留關鍵字就提醒」：編輯台列出新留言，一鍵複製私訊範本。

## 8. 分期

1. **設定與連線測試**（2026-11-17 完成：`social/keys.example.env`、`studio/src/server/social.ts`、`cd studio && npm run social`）：
   - 使用者建 App、登入，程式讀得到粉專、IG、Threads 的帳號名稱，不發文。
2. **發布核心**（2026-11-17 完成並實測成功，見第 12 節：`studio/src/server/publish.ts`、`tunnel.ts`、`cd studio && npm run publish-video`，用法見第 11 節）：三個平台的上傳、等處理、發布、寫回 `episode.yaml`。
   - FB 可以先發「草稿」（`video_state=DRAFT`）測試；IG、Threads 沒有草稿，第一次就是真的發。
   - 用使用者指定的一支片測。
3. **編輯台發布介面**（2026-11-17 完成：影片頁的「自動發布」區塊，`studio/src/server/publish-jobs.ts`）：檢查清單、預覽、進度、重試。
4. **第一則留言**：跟發布一起做（第一版就要）。
5. **排程**（第一版先不做）：FB 交給 Meta 排；IG、Threads 由 studio 服務到時間發，電腦要開著。
6. **成效數據**（2026-12-28 做好程式，還沒用真的帳號測）：FB、IG 的數據抓回影片頁，見第 15 節。
7. **之後**：留言關鍵字提醒；送審後自動私訊；Threads 成效。

## 9. 已決定（使用者 2026-11-17）

- **公開網址**：用 A 臨時通道。要裝 `cloudflared`，下載前先問使用者。
- **排時間**：第一版只做「現在發」，排程之後再加。
- **第一則留言**：要自動留，發完在編輯台提醒使用者到 App 置頂。
- **帳號**：都準備好了。
  - IG 是商業／創作者帳號，已連結 FB 粉專。
  - Threads 用同一個 IG 帳號。


## 10. 第一期完成（2026-11-17）

- **Meta App**：「OneClick 影片發布」，停在開發模式，沒有連結商家資產管理組合。
  - 用途：粉絲專頁、Instagram（含有 Facebook 登入的 API 設定）、Threads。
  - 使用者原本選用現有的「One Click」App，後來改成另建一個，不動到產品在用的 App。
- **連上的帳號**：
  - 粉專「OneClick 企業管理系統」。
  - IG @oneclick.tw。
  - Threads @oneclick.tw（測試人員，邀請在 threads.com 的「設定 → 網站權限 → 邀請」接受）。
- **權杖**：
  - 粉專權杖不會過期。
  - Threads 權杖到 2027-01-16，到期前跑 `npm run social` 會換新。
- **遇到的狀況**：
  - 圖形 API 測試工具會自動多要 `pages_read_user_content`，App 沒加就授權失敗，所以粉絲專頁用途也加了這個權限。
  - 用文字編輯手動貼權杖容易沒存檔，或被另一個開著的視窗蓋回去，所以加了 `npm run social -- --paste <欄位>`，從剪貼簿直接存。
  - 授權時勾了三個粉專，`FB_PAGE_ID` 指定只發 OneClick 企業管理系統。
- **API 版本**：Graph API 目前是 v27.0。

## 11. 怎麼發

**平常用編輯台**（第三期起）。打開影片頁 `http://localhost:7788/#/v/<單集>`，右邊有「自動發布」區塊：

1. 先在文案、首圖旁按「核准」，紅字的問題清掉，按鈕才按得下去。
2. 勾要發的平台（已經發過的不會出現）。要測試，可以勾「只把 FB 存成草稿」。
3. 按「發布到 …」，確認視窗按確定才會發。
4. 區塊會顯示每個平台做到哪一步；發布在服務裡跑，關掉頁面也會繼續。
5. 發完會出現「看貼文」連結，「發布到」也會自動打勾。記得到各平台 App 把第一則留言置頂。

如果 IG、Threads 失敗，訊息是「通道開了，但外面一直連不到」：在自己的終端機跑 `studio/bin/studio-restart` 重開服務，再按一次。
- 2026-11-17 在 Claude 工作階段裡測，臨時通道外面連不到；使用者自己的終端機正常。
- 所以服務要從自己的終端機或開機自動啟動，不要用 Claude 工作階段裡重開的。

**也可以用指令**（和按鈕做的事一樣），在 `studio/` 裡跑。先預覽，確定了再在同一行最後加 `--go`。**`--go` 由使用者自己跑，Claude 不自己發文。**

```bash
npm run publish-video -- episodes/<單集>                      # 預覽：每個平台會送出的文字、檢查、缺什麼（不發）
npm run publish-video -- episodes/<單集> --go                 # 發 FB、IG、Threads
npm run publish-video -- episodes/<單集> --only fb --draft --go   # FB 存成草稿（不公開），測試用
npm run publish-video -- --tunnel-test                         # 只測臨時通道（一張測試圖，不發文）
```

- **發之前要先核准**：影片頁的文案、首圖都要按「核准」。已經發過的平台會跳過；真的要重發，加 `--again`。
- **各平台送出的內容**（都從單集的 `caption.md` 拿）：
  - FB、IG：「Reels」那段，首圖用 `publish/cover.png`。IG 當封面；FB 試著設成縮圖，不行會提醒。
  - Threads：「Threads」那段，「主題：」那行當主題標籤。
  - 三個平台發完都會留「置頂留言」那段當第一則留言，置頂要自己到 App 按。
- **發完**：
  - `episode.yaml` 自動記下日期（`published`）和貼文網址（`post_urls`），影片頁的「發布到」會打勾。
  - 進度在單集的 `publish/publish-state.json`。發到一半失敗再跑一次，已經發出去的不會重發，只補留言。
- **臨時通道**：IG 首圖、Threads 影片要公開網址，發布時開 Cloudflare 快速通道。
  - 只放這一支的影片和首圖，路徑是隨機的，發完就關。
  - 第一次用前先跑 `--tunnel-test`，確認外面連得到。

## 12. 第二期實測（2026-11-17）

使用者用「派工照片自動歸檔」實測，指令都由使用者自己在終端機跑：

1. `--tunnel-test`：通道 10 秒開好，外面抓得到測試圖（HTTP 200），亂猜路徑是 404。
   - 在 Claude 的執行環境裡，外面連不到通道，原因沒查。實際發布要在使用者自己的終端機跑。
2. `--only fb --draft --go`：FB 草稿存好（不公開）。
3. `--go`：三個平台都發出去了，各自留了第一則留言，沒有注意事項（FB 的首圖有設成縮圖）。
   - 三個平台的發布日期和貼文網址，自動寫進了 `episode.yaml` 的 `published`、`post_urls`。
   - TikTok 還沒做，所以這支的 `publish` 還是 doing。
   - 2026-12-28 使用者確認：FB 那支影片看得到。

收尾要使用者自己做：

- 到三個平台把第一則留言置頂。
- 到 Meta Business Suite 刪掉測試用的 FB 草稿。

## 13. TikTok：送到草稿匣（2026-11-17 使用者選的做法）

TikTok 要直接公開發布，App 得先通過 TikTok 審核。
- 沒審核前，發出去的影片只能是私人的，帳號也得設成私人。
- 審核要準備隱私權政策、示範影片，還要照 TikTok 的發布介面規範。

所以先做「送到草稿匣」：

- **怎麼用**：影片頁「自動發布」勾「TikTok（草稿）」。按下去後：
  1. 影片從這台電腦直接上傳，不用公開網址。
  2. 手機收到 TikTok 通知。
  3. 在 App 裡貼 `caption.md` 的「TikTok」那段，選封面（`publish/cover.png`），按發布。
- **發完**：在影片頁「發布到」勾 TikTok。草稿匣沒辦法知道你什麼時候按發布，所以不會自動勾。
- **限制**：
  - 文案、封面沒辦法用 API 帶過去。
  - 24 小時內最多 5 個還沒處理的草稿。
  - 每分鐘最多 6 次上傳。
- **流程**：`POST /v2/post/publish/inbox/video/init/`（FILE_UPLOAD）→ PUT 影片（64 MB 以內一次傳完）→ `POST /v2/post/publish/status/fetch/` 等到 `SEND_TO_USER_INBOX`。
- **登入**：
  - 用 TikTok 的桌面版 Login Kit，轉回 `http://127.0.0.1:3455/callback/`，要 PKCE：challenge 是 SHA-256 的十六進位，這是 TikTok 桌面版的規定。
  - 權杖 2 小時過期，用 refresh token（約 180 天）自動換新，換新後 refresh token 也會換。
- **設定**：`docs/SETUP.md` 第 6.6 節。
- **之後**：想要完全一鍵就送審 Direct Post（`video.publish`），和草稿匣不衝突。

## 14. YouTube：上傳成私人影片（2026-11-27）

使用者問「YouTube 能不能也從後台一起上」，決定做。

- **哪些片會發**：
  - 橫式教學片（`brief.yaml` 的 `format: tutorial`）：只發 YouTube，影片頁只顯示 YouTube。
  - 直式短片：`caption.md` 有 `## YouTube 標題` 才會一起上傳（當 Shorts）；沒寫就不發，影片頁照舊是 IG、FB、Threads、TikTok。
- **文案**：`caption.md` 的 `## YouTube 標題`（100 字內、不能有 `<` `>`）、`## YouTube 說明`（5000 位元組內，章節時間軸寫在這裡）、`## YouTube 標籤`（逗號或換行分開，合計 500 字內）、`## 置頂留言`。
- **怎麼用**：影片頁「自動發布」勾「YouTube（私人）」。按下去依序：
  1. 上傳影片（續傳式上傳，從這台電腦直接傳，不用公開網址）。
  2. 設縮圖：橫式用 `publish/thumbnail.jpg`，沒有就用 `cover.png`；自動壓到 2 MB、1280 寬以內。
  3. 加進播放清單：`episode.yaml` 的 `youtube.playlist`（播放清單 ID），沒寫就不加。
  4. 留言：`## 置頂留言` 那段。**私人影片不能留言、API 也沒辦法置頂**：私人、不公開的上傳不會呼叫留言 API，只提醒你改公開時在 YouTube 工作室貼上、置頂。通過稽核、改成直接公開後要自動留言，得多加 `youtube.force-ssl` 權限（同意畫面「資料存取權」和 `social.ts` 的 `YT_SCOPES` 都加，再跑一次 `--youtube-login`）；現在的 `youtube` 權限留言會回「insufficient authentication scopes」（2026-11-27 第一次實測）。
  - 縮圖、播放清單、留言失敗只會警告，影片已經上傳。上傳中途失敗再按一次，會從沒做完的步驟接著做，不會重複上傳或重複加播放清單。
- **為什麼是私人**：Google 規定，API 專案沒通過 YouTube 稽核前，上傳的影片一律鎖成私人。所以預設 `YT_PRIVACY=private`，影片頁狀態顯示「已上傳（私人）」；你到 YouTube 工作室 看過再改公開，回影片頁「發布到」勾 YouTube。通過稽核後把 `YT_PRIVACY` 改成 `public`，按下去就直接公開。
- **分類**：教學片預設「教育」（27），可以用 `episode.yaml` 的 `youtube.category` 改。
- **流程**：
  - `POST /upload/youtube/v3/videos?uploadType=resumable&part=snippet,status` 拿上傳網址 → `PUT` 影片。
  - `POST /upload/youtube/v3/thumbnails/set?videoId=` 傳縮圖。
  - `POST /youtube/v3/playlistItems?part=snippet`、`POST /youtube/v3/commentThreads?part=snippet`。
- **登入**：
  - Google 的電腦版 OAuth：轉回 `http://127.0.0.1:3456/callback`，PKCE（S256），`access_type=offline` 拿 refresh token。
  - 範圍 `youtube.upload`（上傳）、`youtube`（縮圖、播放清單、留言）。
  - 權杖 1 小時過期，自動換新。同意畫面停在「測試」的話 refresh token 7 天失效，所以要改成「正式版」。
- **第一次實測（2026-11-27，電腦版開電子發票教學）**：上傳成功、存成私人，標題、說明、標籤、教育分類都對。縮圖沒設上（頻道還沒做電話驗證，403），留言沒留成（權限不夠，見上面第 4 步）。Google Cloud 專案「OneClick Video Studio」建在使用者自己的 Google 帳號下（使用者決定），頻道是用 OneClick 的帳號授權。
- **額度**：每天 10,000 單位；上傳約 100、縮圖 50、播放清單 50、留言 50。
- **設定**：`docs/SETUP.md` 第 6.7 節。

## 15. 成效數據（2026-12-28）

影片頁的「成效」和 `cd studio && npm run insights`（所有片列在一起比較）。只讀，不發文、不改貼文。權限設定見 `docs/SETUP.md` 第 6.8 節。

程式：`studio/src/server/insights.ts`（讀 Meta、存檔）、`studio/src/model/insights.ts`（整理和判讀）。

- **哪一篇貼文**：自動發布的用記下來的編號。手動發的要先在「發布到」打勾，再用 `caption.md` 的 Reels 文案開頭 30 個字去對，剛好一篇才算。按表格上的「FB」「IG」可以打開貼文確認。
- **什麼時候更新**：打開影片頁時，數據超過 6 小時就自動更新；也可以按「更新」。
- **存在哪裡**：單集的 `publish/insights.json`，一天留一筆。
- **Meta 沒給的數字顯示「—」**，不當成 0。

| 欄位 | FB | IG |
|---|---|---|
| 3 秒內離開 | 從觀看曲線算 | Meta 直接給（估計值） |
| 觀看曲線 | 一秒一個點，最多到第 40 秒 | 沒有 |
| 收藏 | 沒有 | 有 |
| 帶來追蹤 | 有 | 沒有 |

看的時候要注意：

- 兩個平台的「3 秒內離開」算法不同，**同平台的片互相比，不要拿 FB 跟 IG 比**。
- 觀看不到幾百次時，比例跳動很大。FB 的曲線只取一部分播放來算，觀看少時更不準。
- IG 的數據最多晚 48 小時。
- FB 的曲線把重播算成繼續看，所以可能超過片長。

還要實測的：粉專整體數據要 100 個讚以上才有，單支影片會不會也受限。

出處（2026-12-28 查）：[FB 影片數據](https://developers.facebook.com/docs/graph-api/reference/video/video_insights/)、[IG 影片數據](https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/insights)、[免送審條件](https://developers.facebook.com/docs/graph-api/overview/access-levels)。曲線的格式官方沒寫清楚，參考 [Zernio 的說明](https://docs.zernio.com/analytics/get-analytics)。

## 出處（2026-11-17 查）

- [Instagram 發布內容](https://developers.facebook.com/docs/instagram-platform/content-publishing)、[IG 媒體參數](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media)、[IG 留言](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-media/comments)
- [Facebook 粉專 Reels 發布](https://developers.facebook.com/docs/video-api/guides/reels-publishing)
- [Threads 發文](https://developers.facebook.com/docs/threads/posts)、[Threads 回覆](https://developers.facebook.com/documentation/threads/retrieve-and-manage-replies/create-replies)
- [IG 留言私訊（Private Replies）](https://developers.facebook.com/docs/messenger-platform/instagram/features/private-replies/)
- [YouTube 上傳影片](https://developers.google.com/youtube/v3/docs/videos/insert)、[續傳式上傳](https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol)、[縮圖](https://developers.google.com/youtube/v3/docs/thumbnails/set)、[電腦版 OAuth](https://developers.google.com/identity/protocols/oauth2/native-app)、[API 稽核](https://support.google.com/youtube/answer/7302153)（2026-11-27 查）
