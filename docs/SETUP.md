# 新電腦安裝

把這個專案搬到另一台電腦，或給同事用時照這份做。專案本身（程式、模板、規則、文件）在 GitHub，是公開的；做過的單集（`episodes/`）、客戶資料、決策紀錄不在裡面，文件提到的範例單集要另外跟維護者拿；素材、成品、金鑰、音樂原檔不在，要各台電腦自己準備（見最後一節）。

> 最快的方法：用 Claude Code 打開專案資料夾，輸入 `/getting-started`，Claude 會照這份帶你做。隨時可以跑 `studio/bin/doctor` 看還缺什麼。

## 1. 需要什麼

> 沒有電腦、只用手機（Claude App 的 Code 分頁）：不用照這份裝，照 [student/README.md](../student/README.md) 建一份自己的專案就好，見 DESIGN.md 14.26、14.28。

> Windows 電腦：這一節和第 2 節不用做，改照下面的[「Windows」](#windows用-wsl2)。

- **Mac，Apple 晶片（M 系列）**：轉錄用 mlx-whisper，只能在 Apple 晶片上跑（Intel 的 Mac 不能用）。
- [Homebrew](https://brew.sh)，再裝：
  ```bash
  brew install node ffmpeg uv
  brew install --cask google-cloud-sdk
  ```
  目前這台的版本：Node 22、ffmpeg 9、macOS 27。
- [Claude Code](https://claude.com/claude-code)（Claude App 的 Code 分頁，或終端機的 `claude`）。
- **Xcode 命令列工具**（真人模板的人像去背要用 `swiftc`；去背用 macOS 內建的 Vision，不用下載模型）：
  ```bash
  xcode-select --install
  ```
  第一次用到去背時，`kit/render-talk.mjs` 會自動編譯 `kit/segment/segment.swift`（編好的檔在 `kit/segment/.bin/`，不進 GitHub）。

## Windows（用 WSL2）

不能直接裝在 Windows 上，要裝在 WSL2（Windows 內建的 Linux 環境）裡。需要 Windows 10 或 11、記憶體 16 GB 以上、硬碟剩 15 GB 以上。

> 2026-12-30 做好，在 Ubuntu 24.04 容器裡測過安裝；**還沒在真的 Windows 電腦上從頭到尾跑過**。第一位用的人遇到問題請告訴維護者。

1. **裝 Ubuntu**：用系統管理員身分打開 PowerShell，執行下面這行，重開機後照畫面設定 Ubuntu 的帳號密碼。
   ```powershell
   wsl --install -d Ubuntu-24.04
   ```
2. **調高記憶體**：WSL2 預設只用電腦一半的記憶體，輸出影片可能不夠。16 GB 的電腦調到 12 GB：用記事本建立 `C:\Users\<你的名字>\.wslconfig`（檔名後面不能有 `.txt`），內容如下，存檔後在 PowerShell 執行 `wsl --shutdown`。
   ```ini
   [wsl2]
   memory=12GB
   ```
3. **下載專案、安裝**：打開「Ubuntu」，一行一行執行。會問一次 Ubuntu 的密碼；約下載 2 GB，中斷了可以重跑最後一行。
   ```bash
   cd ~ && sudo apt-get update && sudo apt-get install -y git
   ```
   ```bash
   git clone https://github.com/Min-Jie-Tech/video-studio.git
   ```
   ```bash
   cd video-studio && studio/bin/wsl-setup
   ```
   專案要放在 Ubuntu 自己的家目錄，不要放在 `C:`（`/mnt/c`）。
4. **用 Claude 打開**：在 Windows 的 Claude App「Code」分頁開新的工作階段，在「Runs on」→「Other machines」選 Ubuntu，資料夾選 `/home/<帳號>/video-studio`，允許 `studio` MCP 伺服器，再輸入 `/getting-started`。（官方說明：[Claude Code Desktop in WSL](https://code.claude.com/docs/en/desktop-wsl)）

用的時候：
- **給影片**：直接貼 Windows 的路徑就好，例如 `C:\Users\小明\Videos\a.mp4`；編輯台選檔案也會從 Windows 的使用者資料夾開始。
- **編輯台**：在 Windows 的瀏覽器開 http://localhost:7788 。Claude 關掉一陣子後 WSL2 可能會自己停，網頁就打不開；回 Claude 做任何剪輯動作會再啟動。
- **拿成片**：在編輯台下載，或在檔案總管的網址列輸入 `\\wsl.localhost\Ubuntu-24.04\home\<帳號>\video-studio\projects`。

和 Mac 不一樣的地方：
- 不能把人去背（真人片的去背效果、融進動畫的人），也沒有草稿配音。
- 聽稿子用一般處理器算，會比 Mac 慢。
- AI 旁白（第 4 節）可以用：先照 [Google 的說明](https://cloud.google.com/sdk/docs/install#deb)在 Ubuntu 裡裝 `gcloud`。
- 自動發布要用到 `cloudflared` 時，照 [Cloudflare 的說明](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)裝 Linux 版。
- `kit/demo-login.mjs`（錄 demo 系統前登入）要在 Ubuntu 裡另外裝 Google Chrome。

## 2. 安裝

```bash
git clone https://github.com/Min-Jie-Tech/video-studio.git
cd video-studio
```

```bash
cd studio && npm ci && npm run build:web && cd ..
```

```bash
uv sync --project media-ai
```

```bash
uv sync --project kit
```

檢查 studio 的測試都會過：

```bash
cd studio && npm test && npm run typecheck && cd ..
```

第一次用 Claude Code 打開這個資料夾時，會問要不要允許專案的 `studio` MCP 伺服器，選允許。打開後可以用：
- `/oneclick-video`：做 OneClick 功能影片（見 [WORKFLOW.md](WORKFLOW.md)）
- `/rough-cut`、`/retro`、`/trend-scan`
- 審片 Agent `video-reviewer`：`/rough-cut`（任何品牌）和 `/oneclick-video` 交片前會自動用

## 3. 第一次會自動下載的東西

- **轉錄模型**：第一次轉錄時自動下載 mlx-community/whisper-large-v3-turbo，約 1.6 GB，存在 `~/.cache/huggingface`。
- **合成用的 headless Chrome**：第一次用 studio 輸出影片時，Remotion 會自動下載。`kit/` 的錄影、動畫工具也用這個 Chrome；還沒輸出過的話，先隨便輸出一支。

## 4. 配音（Google Gemini 語音）

旁白用 Google Gemini 語音 Aoede。只有旁白文字會送到 Google。

1. 請專案管理者把你的 Google 帳號加進 Google Cloud 專案，要能用 Cloud Text-to-Speech API。專案 ID 問管理者。
2. 建自己的設定檔（不要上傳到 GitHub，`.gitignore` 已經排除）：
   ```bash
   cp voice-cloud/keys.example.env voice-cloud/keys.env
   ```
   打開 `voice-cloud/keys.env`，填 `GOOGLE_PROJECT=<專案 ID>`。
3. 用自己的帳號登入（會開瀏覽器，權限全部勾選）：
   ```bash
   gcloud auth application-default login
   ```
4. 試念兩句，確認設定正確：
   ```bash
   uv run --project media-ai python voice-cloud/narrate.py voice-cloud/example-script.json /tmp/voice-test
   ```

詳細說明見 `voice-cloud/README.md`。

## 5. 配樂和素材

**配樂**：音樂原檔不在 GitHub（Pixabay 的授權不允許轉散布原檔），授權和下載頁網址記在 `library/music/*.asset.json`。檢查缺哪些：

```bash
uv run --project kit python kit/music_check.py
```

照列出的網址到 Pixabay 下載，存成同樣的檔名放進 `library/music/`。

**圓體、宋體、手寫字型（選用）**：食品、美容、醫療、房產、教育調性的字幕，和引述、語氣的字會用到。沒下載會借用 macOS 內建的，畫面每台電腦可能不一樣。都是 OFL 授權，可以商用；檔案太大（共 31 MB）沒有放進 GitHub：

```bash
B=https://raw.githubusercontent.com/google/fonts/main/ofl; D=studio/remotion-public/fonts; curl -fL -o $D/StudioRound.ttf $B/huninn/Huninn-Regular.ttf && curl -fL -o $D/StudioSerif.ttf "$B/notoseriftc/NotoSerifTC%5Bwght%5D.ttf" && curl -fL -o $D/StudioHand.ttf $B/iansui/Iansui-Regular.ttf
```

下載完要重啟服務。自己的字型不用放這裡，在編輯台「字幕」的「字型」匯入就好。

**demo 系統**：錄電腦畫面用 demo.oneclick.tw。2026-11-27 起登入頁拿掉了「DEMO 一鍵登入」，改成先執行 `node kit/demo-login.mjs`：會開一個獨立設定檔的 Google Chrome 視窗，由使用者自己輸入帳號密碼登入（Claude 不輸入、不看密碼），登入成功後只把 demo 的登入 cookie 存到 `studio/.cache/demo-cookies.json`（不進 GitHub）。之後 `kit/cdp.mjs` 的 `demoLogin` 自動沿用；過期了（錄影時又跳回登入頁）就再跑一次。一鍵登入如果恢復，`demoLogin` 會優先按它。第二個帳號（例如派工系統教學用的師傅帳號）用 `LOGIN_AS=<名稱> node kit/demo-login.mjs [網址]` 登入，存成 `demo-cookies-<名稱>.json`；錄影時同樣加 `LOGIN_AS`。網址可以直接給「重設密碼連結」，使用者在跳出來的視窗設好密碼就會自動存下登入狀態。

**手機畫面**：需要客戶手機畫面的題目（例如 LINE），由使用者用 iPhone 螢幕錄影，AirDrop 到 Mac。

**品牌音效包**：`library/sfx/oc/` 是 CC0 和自製的音效，檔案在 GitHub 上，不用另外下載（授權、來源記在各自的 `.asset.json`）。

**本機產生音效（選用）**：要重做 logo 音、或再產生上升音這類 AI 音效才需要：
```bash
uv sync --project sfx-local
```
第一次產生時會從 Hugging Face 下載 Stable Audio 3 音效模型（約 3.5 GB，放在 Hugging Face 快取）。授權是 Stability 社群授權（年營收 100 萬美元以下可商用），見 `sfx-local/README.md`。

**算圖速度**：`kit/render-html.mjs` 預設開 4 個瀏覽器平行截圖（記憶體 16 GB 夠用）；記憶體小的電腦設 `RENDER_JOBS=2`。

## 6. 自動發布帳號設定（FB 粉專、IG、Threads）

自動發布的規劃見 `docs/PUBLISHING.md`。這一節讓這台電腦連上三個帳號。**這一步只讀帳號資料、不發任何文。**

建 App、登入授權都由你自己操作。產生的權杖只貼到這台電腦的 `social/keys.env`，不要貼到聊天、截圖或別的檔案裡。只發自己的帳號，所以 App 停在開發模式、不用送審。

開始前要準備好：

- IG 是商業或創作者帳號，並且連結到 FB 粉專。
- Threads 用同一個 IG 帳號登入。
- 你在粉專有「建立內容」的權限。

### 6.1 建 Meta App

1. 到 [developers.facebook.com](https://developers.facebook.com)，用管理粉專的 FB 帳號登入。
   - 第一次用要先註冊成開發者，照畫面做。
2. 「我的應用程式」→「建立應用程式」。
   - 名稱：自己認得就好，例如「OneClick 發布」。
3. 選用途時勾這三個（2026-11-17 的名稱，在「內容管理」分類）：
   - 管理粉絲專頁的所有內容。
   - 管理 Instagram 的訊息和內容。
   - 存取 Threads API。
4. 商家資產管理組合：選「我還不想連結」（只發自己的帳號用不到，之後可以補）。
5. 按「建立應用程式」（等於同意 Meta 開放平台使用條款和開發商政策）。建好後停在「尚未發佈」（開發模式），不要按發佈。
6. 補設定（主控板 → 每個用途的「自訂」）：
   - **Instagram**：選「含有 Facebook 登入的 API 設定」→ 按「Add required content permissions」。
     - Meta 把它標成舊版設定，但能用。
     - 「統一登入」那種要先連結商家資產管理組合。
     - 用 Facebook 登入，影片才能從這台電腦直接上傳。
     - 再到「權限和功能」新增 `instagram_manage_comments`。
   - **粉絲專頁**：「權限和功能」新增 `pages_manage_posts`、`pages_manage_engagement`。
   - **Threads**：「權限和功能」新增 `threads_content_publish`、`threads_manage_replies`。
7. 「應用程式設定 → 基本資料」：複製「應用程式編號」和「應用程式密鑰」。
   - 密鑰要按「顯示」，可能會要你再輸入一次密碼。

### 6.2 填 `social/keys.env`

```bash
cp social/keys.example.env social/keys.env
```

打開 `social/keys.env`，填 `META_APP_ID`（應用程式編號）、`META_APP_SECRET`（應用程式密鑰）。

### 6.3 產生 FB、IG 的權杖

1. 打開[圖形 API 測試工具](https://developers.facebook.com/tools/explorer)，右邊「Meta 應用程式」選剛剛建的 App。
2. 「權限」的「新增權限」勾這幾個（清單裡只會出現 App 有加的權限）：
   - `pages_show_list`
   - `pages_read_engagement`
   - `pages_manage_posts`
   - `pages_manage_engagement`
   - `instagram_basic`
   - `instagram_content_publish`
   - `instagram_manage_comments`
   - `business_management`（粉專在企業管理平台底下時要有，才列得出粉專）

   少了的話，設定指令會列出來。
3. 按「Generate Access Token」，照畫面授權：
   1. 登入。
   2. 勾要發的粉專和 IG 帳號。
   3. 按允許。
4. 用權杖欄位旁邊的複製鈕複製權杖，存進 `social/keys.env` 的 `META_USER_TOKEN`。
   - 建議用指令從剪貼簿直接存（不會印出內容，也不會有沒存檔、貼錯行、引號被換掉的問題）：`cd studio && npm run social -- --paste META_USER_TOKEN`。
   - 密鑰、Threads 權杖也一樣，把欄位名稱換成 `META_APP_SECRET`、`THREADS_TOKEN`、`THREADS_APP_SECRET`。
   - 用文字編輯手動貼也可以，但存檔前先關掉其他開著 keys.env 的視窗，免得舊內容蓋回去。
   - 短效的也可以，設定指令會換成長效的。

### 6.4 產生 Threads 的權杖

1. App 主控台 →「用途」→「存取 Threads API」→「自訂」。
   - 權限加 `threads_basic`、`threads_content_publish`、`threads_manage_replies`。
2. 「應用程式角色」→ 新增「Threads 測試人員」，輸入你的 Threads 帳號。
3. 到 Threads App 接受邀請。
   - 位置大約在「設定 → 帳號 → 網站權限 → 邀請」，以畫面為準。
4. 回到「存取 Threads API → 設定」：
   1. 用「使用者權杖產生器」產生權杖，貼到 `THREADS_TOKEN`。
   2. 「Threads 應用程式密鑰」貼到 `THREADS_APP_SECRET`。

### 6.5 連線檢查

```bash
cd studio && npm run social
```

這個指令會做這些事：

- 把使用者權杖換成長效的，找出粉專和連結的 IG。
- 讀 Threads 帳號。
- 把粉專權杖、IG 編號、Threads 編號、Threads 權杖到期日自動填回 `social/keys.env`。
- 最後印出三個帳號的名稱，不會印出任何權杖。

印出來的結果：

- 有好幾個粉專時，會列出來，請你在 `FB_PAGE_ID` 填要發的那個。
- 粉專權杖不會過期。
- Threads 權杖約 60 天，到期前再跑一次就會換新。
- 剛產生的長效 Threads 權杖要滿 24 小時才能換新，第一次跑看到「還不能換新」是正常的。

### 6.6 TikTok（送到草稿匣）

TikTok 自動發布是「送到草稿匣」：編輯台按一下，影片送到 TikTok 收件匣；你在 App 裡貼文案、選封面、按發布。原因見 `docs/PUBLISHING.md` 第 13 節。

1. 到 [developers.tiktok.com](https://developers.tiktok.com) 登入，建一個 App（個人開發者就可以）。
2. **平台**選 Desktop。
3. 加兩個產品：
   - Login Kit：轉回網址（Redirect URI）填 `http://127.0.0.1:3455/callback/`。
   - Content Posting API：用 Upload（送到草稿匣），不用 Direct Post。
4. **權限**：`user.info.basic`、`video.upload`。
5. **Sandbox**：建一個 Sandbox，把要發片的 TikTok 帳號加為目標使用者（Target users）。不用送審就能用。
6. 複製 Client key、Client secret（用 Sandbox 的就複製 Sandbox 那組），從剪貼簿存進 keys.env：

   ```bash
   cd studio && npm run social -- --paste TIKTOK_CLIENT_KEY
   ```

   ```bash
   cd studio && npm run social -- --paste TIKTOK_CLIENT_SECRET
   ```

7. **連結帳號**（在自己的終端機跑，會打開瀏覽器）：

   ```bash
   cd studio && npm run social -- --tiktok-login
   ```

   登入要發片的 TikTok 帳號、按允許，看到「TikTok 連結好了」就可以關掉那頁。
8. 跑 `npm run social` 檢查，出現 TikTok 的帳號名稱就好了。
   - 權杖 2 小時過期，會自動換新。
   - 授權大約半年到期，到期前再跑一次第 7 步。

### 6.7 YouTube（上傳成私人影片）

橫式教學片（`format: tutorial`）預設發 YouTube；直式短片的 `caption.md` 有寫「YouTube 標題」才會一起當 Shorts 上傳。編輯台按一下：上傳影片、設縮圖（`publish/thumbnail.jpg`）、加進播放清單。原因和限制見 `docs/PUBLISHING.md` 第 14 節。

**API 專案通過 YouTube 審核前，上傳的影片一律是「私人」**：上傳後到 YouTube 工作室看一下，自己改成公開，順便貼上置頂留言。

1. **帳號和頻道**（你自己做）：用 OneClick 的 Google 帳號開 YouTube 頻道（品牌帳號也可以），到 [youtube.com/verify](https://www.youtube.com/verify) 做電話驗證，才能上傳超過 15 分鐘的影片、用自訂縮圖。
2. 到 [console.cloud.google.com](https://console.cloud.google.com) 用同一個 Google 帳號建一個專案（例如「OneClick Video Studio」）。
3. 「API 和服務 › 程式庫」搜尋 **YouTube Data API v3**，按「啟用」。
4. 「OAuth 同意畫面」（Google Auth Platform）：
   - 使用者類型選「外部」，App 名稱、支援信箱、開發人員信箱填 OneClick 的。
   - 範圍（Data Access）加 `.../auth/youtube.upload`、`.../auth/youtube`。
   - **發布狀態改成「正式版」（In production）**：停在「測試」的話，連結 7 天就會失效。改成正式版不用送審（只有自己用），登入時會出現「Google 尚未驗證這個應用程式」，按「進階 › 前往」就好。
5. 「憑證 › 建立憑證 › OAuth 用戶端 ID」，應用程式類型選 **電腦版應用程式**（Desktop app），名稱隨意。
6. 複製用戶端 ID、用戶端密鑰，從剪貼簿存進 keys.env：

   ```bash
   cd studio && npm run social -- --paste YT_CLIENT_ID
   ```

   ```bash
   cd studio && npm run social -- --paste YT_CLIENT_SECRET
   ```

7. **連結頻道**（在自己的終端機跑，會打開瀏覽器）：

   ```bash
   cd studio && npm run social -- --youtube-login
   ```

   選 OneClick 的帳號和頻道、按允許，看到「YouTube 連結好了」就可以關掉那頁。
8. 跑 `npm run social` 檢查，出現頻道名稱就好了。它也會提醒電話驗證有沒有做。
9. **送 YouTube 審核**（之後要讓影片直接公開才需要）：填 [YouTube API Services 稽核表單](https://support.google.com/youtube/contact/yt_api_form)，說明是自家頻道上傳自己做的教學影片。通過後把 keys.env 的 `YT_PRIVACY` 改成 `public`（或 `unlisted`）。
   - 每天上傳的額度：API 預設每天 10,000 單位，上傳一支約 100 單位，夠用。

### 6.8 看成效（FB、IG）

影片頁的「成效」會讀 FB、IG 的觀看、前 3 秒離開、平均看多久。用同一個 Meta App，多加兩個權限，不用送審。

1. App 主控台 →「用途」，各按「自訂」，到「權限和功能」新增（名稱以畫面為準）：
   - 粉絲專頁：`read_insights`。
   - Instagram：`instagram_manage_insights`。
2. 照第 6.3 節重新產生權杖。**原本那幾個權限也要一起勾**，再加上這兩個。授權畫面選同一個粉專和 IG。
3. 在權杖欄位按複製，再跑：

   ```bash
   cd studio && npm run social -- --paste META_USER_TOKEN
   ```

4. 檢查連線，看到「可以讀 FB、IG 成效」就好了：

   ```bash
   cd studio && npm run social
   ```

5. 看數據：打開影片頁，或跑：

   ```bash
   cd studio && npm run insights
   ```

App 一樣停在「尚未發佈」，不要按發佈。

## 7. 不在 GitHub 的東西

| 東西 | 在哪裡 | 怎麼來 |
|---|---|---|
| 金鑰、Google 專案 ID | `voice-cloud/keys.env` | 第 4 節 |
| 自動發布的權杖（FB、IG、Threads、TikTok、YouTube） | `social/keys.env` | 第 6 節 |
| studio 專案 | `projects/` | 每台電腦自己建（裡面記的是這台電腦的素材路徑） |
| 每支片的單集資料夾（稿子、錄影、配音、成品） | `episodes/` | 做片時產生；要交接請另外傳檔 |
| 自己的品牌 | `brand/local.yaml`、`brand/logo/local/`、`packs/<代號>/` | `/getting-started`，或 `kit/new_brand.py` |
| 配樂原檔 | `library/music/*.mp3` | 第 5 節 |
| 圓體、宋體、手寫字型 | `studio/remotion-public/fonts/Studio*.ttf` | 第 5 節（選用） |
| 自己匯入的字型 | `library/fonts/` | 在編輯台「字幕」的「字型」重新匯入同一個檔案（授權是你的，不能放上 GitHub） |
| 試做的素材 | `samples/` | 不需要（只是試做過程，結論都寫在 DESIGN.md） |
| 編好的去背工具 | `kit/segment/.bin/` | 第一次去背時自動編譯（要 Xcode 命令列工具） |
| 音效試聽候選、AI 音效模型 | `sfx-local/out/`、Hugging Face 快取 | 第 5 節（選用） |

單集整個資料夾（稿子、選題卡、畫面設定、錄影腳本、品檢報告）從 2026-12-22 起也不進 GitHub，要交接請另外傳。

## 8. 清理空間

studio 每輸出一次會多一個版本，算圖中斷會留下暫存。先列出可以清的東西（只列不動）：

```bash
uv run --project kit python kit/cleanup.py
```

確定要清再加 `--trash`（只移到垃圾桶，清空垃圾桶由你決定）。原始素材、單集資料夾、素材庫、studio 的代理檔不會動。
