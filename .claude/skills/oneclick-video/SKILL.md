---
name: oneclick-video
description: 做一支 OneClick 功能介紹短片（FB、IG、Threads、TikTok），照固定工作流跑九個階段：選題卡 → 腳本＋配音 → 錄真實畫面 → 痛點動畫 → 畫面合成 → studio 組片 → 自動品檢 → 審片 Agent → 使用者審片＋發布。每個階段有關卡，不過不往下。使用者說「做一支 OneClick 影片」「這週的影片」「/oneclick-video」或給了題目、單集資料夾時使用。
argument-hint: <題目> 或 <episodes/單集資料夾>
---

# OneClick 功能影片工作流

輸入：$ARGUMENTS

這支 skill 的目的是**每支片品質一致**：樣子都在模板裡（`kit/`、風格包 `oneclick-demo`、`brand/style.yaml` 的結尾），每支片只填內容；每個階段有關卡（`brand/quality.yaml`）。設計見 DESIGN.md 第 14 節，模板規則見 `kit/README.md`。

開工前讀：`CLAUDE.md`、`brand/quality.yaml`、`kit/README.md`、`brand/lessons.md`、`brand/glossary.yaml`。

**原則**
- 一個階段做完、關卡過了，才 `episode.py set` 標 done，再往下。關卡沒過就修，修不了就停下來問使用者，不要硬往下做。
- 標 ⏸ 的地方要等使用者，不要自己決定。
- 樣子不要自己改（背景、卡片範圍、字幕位置、結尾、配色）。覺得模板要改，提出來給使用者決定，改了要升 `kit/VERSION`、寫 DESIGN.md 決策紀錄。
- 標竿片：`episodes/2026-11-15-報價單LINE簽名`。拿不定主意時照它做。

指令都在專案根目錄跑；`kit` 的 Python 工具用 `uv run --project kit python kit/<工具>.py`，簡寫成 `kit <工具>` 的地方都是這個意思。

## 0. 開單集

- 給的是題目：`kit episode new <題目>`（建 `episodes/<今天>-<題目>/`）。
- 給的是單集資料夾：`kit episode status <資料夾>`，從第一個不是 done 的階段接著做。

## 1. 選題卡 ⏸

填 `brief.yaml`（欄位說明在檔案裡）。重點：
- `feature`：OneClick 真的有、demo 系統（demo.oneclick.tw；2026-11-27 起沒有一鍵登入，先由使用者跑 `node kit/demo-login.mjs` 自己登入一次，見 docs/SETUP.md）錄得到的功能。不確定就先用 headless 瀏覽器探索一下（只看不按送出），或問使用者。
- `old_way`：客戶**現在真的**怎麼做（例如報價單是 Excel、PDF 傳 LINE，不是印出來）。這是痛點動畫要演的，一定要使用者確認。
- `highlights`：這支片要講到的重點功能（3–5 個），每個都要在 demo 系統做得出來。只講「一鍵完成」太單薄，要把讓老闆省事的細節講出來（2026-11-16 使用者：電子發票要講二聯三聯、驗統編、驗載具、自動帶抬頭、手機在外面也能開）。
- `flow`：要錄的操作，電腦（desk）和手機（phone）分開寫；`needs_phone`：要不要使用者用 iPhone 錄。
- `cta_keyword`：結尾的留言關鍵字，和主題相關、兩個字左右。
- `search_keywords`：文案要埋的搜尋關鍵字 5–8 個，第一個是主關鍵字；老闆會打進搜尋框的說法，正式名稱和口語都要（統一編號／統編），加 1–2 個產業詞（`brand/caption.md`）。

⏸ 給使用者看選題卡，請他確認 `old_way` 是不是真的、批准選題。確認後把 `old_way_confirmed`、`approved` 改成 true。

## 2. 腳本＋配音 ⏸

- 寫 `script.json`（格式見 `voice-cloud/narrate.py`）。規則在 CLAUDE.md：像跟一個人講話、叫「老闆」、短句、台灣口語、第一句丟痛點（問句）；旁白 26–36 秒（成片 30 秒以上）、8–12 句。功能要講仔細：選題卡 `highlights` 的每個重點都要有一句，錄影時畫面要做出來；最後一句「追蹤 OneClick，…」。每句給英文 `mood`；`say` 照 glossary 的讀音（LINE → Line）。
- 關卡 1：`kit lint_script <單集>`（不含配音的部分要全過）。
- ⏸ 稿子給使用者看（目前每支都看）。
- 配音：`uv run --project media-ai python voice-cloud/narrate.py <單集>/script.json <單集>/voice`。
- 關卡 2：再跑一次 `kit lint_script <單集>`（這次會檢查旁白長度、每句分數）。沒過的句子：先看 `heard`，只是同音字誤判（LINE 念成「賴」、變／便）的，寫進 `voice/approved.json` 說明理由；真的念錯的重念。總長超出範圍就改稿。
- **分數過了也要看每句的 `heard`**：0.92 的門檻會放過「一個字聽錯」，句尾的重點詞最容易被吞掉（2026-11-16：「轉發票」聽成「轉發號」94%、「帶你看」聽成「帶你恨」94% 都過了）。重點詞聽錯、而且不是同音字的，用 `mood` 加一句「把最後的 XX 念清楚、不要吞掉」，只重念那一句（單句的稿子另外跑 narrate.py，再換掉 `voice/<id>.wav`、重接 `narration.wav`、更新 `timing.json`），在 `approved.json` 記一筆備註。

## 3. 錄真實畫面 ⏸

- **電腦**（Claude 錄）：照 `brief.yaml` 的 flow 寫錄影腳本，放在 `<單集>/record/`（照標竿片的 `record/record-desktop.mjs`）。用 2 倍解析度（`SCALE=2`），錄到 `footage/`，同時記下每次點擊的時間和座標。要 demo 資料就先用腳本準備（照 `record/create-quote.mjs`）。不要按任何會真的傳訊息給外部的按鈕。
- **手機**（`needs_phone: true` 時）⏸：給使用者一張錄影清單：
  1. 開勿擾模式。
  2. 用測試用的聊天室或群組；選好友的畫面不用錄。
  3. 照 flow 一步一步做，每個畫面停 1 秒，最後的結果畫面停 2 秒。
  4. 用 AirDrop 傳到這台 Mac。

  收到後複製到 `footage/phone.mp4`（原檔不要動）。
- 點擊時間要逐格確認：用 10fps 抽圖看游標什麼時候按下、畫面什麼時候變。
- **手機版網頁**（OneClick 首頁 `/oneclick/homepage` 這類）也可以由 Claude 用手機尺寸錄（390×844、3 倍；照 `episodes/2026-11-16-30秒開電子發票/record/record-phone.mjs`），要先問使用者用這個還是 iPhone 實機（LINE 這類 App 一定要實機）。按確認後如果只跳「操作完成」，要再錄一段看得到結果（號碼、狀態）的畫面接在後面（照 `record-phone-result.mjs`）。
- 錄影轉成影片時，ffconcat 最後一格要再列一次、用 `-t` 截長度，不然最後一格停留的時間會被吃掉（2026-11-16 補錄的結果畫面少了 2.5 秒）。
- 手機版網頁要選檔（上傳照片）：先 `Page.setInterceptFileChooserDialog` 攔下選檔視窗，點按鈕後收到 `Page.fileChooserOpened`，用它的 `backendNodeId` 跑 `DOM.setFileInputFiles`；`mode` 不是 `selectMultiple` 就停。派工單「留言與照片」的「相片」會先跳「拍照／相片影片」，要再點「相片影片」（照 `episodes/2026-11-17-派工照片自動歸檔/record/record-phone.mjs`）。上傳的檔名用手機拍照的樣子（IMG_xxxx），照片用複本。
- 會改資料的步驟（畫布標記另存新圖、送出）排在最後錄，乾淨畫面的段落先錄：2026-11-17 重錄前半段時，資料夾裡已經多了標記圖，那段不能用。
- 游標停在要框的字旁邊，不要壓在字上（hover 位置用元素寬度的 1.03–1.15 倍）；壓到字的段落審片會扣分。
- 會「用掉」資料的操作（開發票、確認訂單、送出）每錄一次就用掉一張單：第一次錄之前先確認有備用的單，重錄就照 `record/create-quote.mjs` 先開新的。
- 按下送出後頁面可能整頁重新載入：等待條件用網址或結果頁的字判斷（2026-11-16 電子發票：網址變成 `.../sale.order.invoice/<id>`、出現「已開立」和發票號碼）。錄影腳本裡寫在反引號字串的正規表示式，`\d` 要寫成 `\\d`。
- 關卡：電腦畫面寬 ≥ 2304；flow 的每一步都有錄到；找出要模糊的地方（聊天室名稱、別人的對話、LINE 貼圖、真實客戶資料、demo 系統的「測試環境」提示條、不是這張單客戶的名字），記下座標給 shots.json 的 `blur`。

## 4. 痛點動畫

- 複製 `kit/motion/pain-template.html` 到 `<單集>/pain/pain.html`，演 `old_way`（只畫情境、不畫假的產品介面、不用其他品牌的樣式）。**只用品牌設計系統的元件和 `var(--oc-…)`**（`kit/README.md`「品牌設計系統」，樣子對照 `kit/motion/board.png`），不自己寫色碼、緩動、字型；缺元件就加進 `kit/motion/oc.css`、`oc.js`，重算樣式板給使用者看。前半配第一句、後半配第二句，結尾用 `stage.wipe` 的品牌色圓圈轉場。
- 算成影片：`node kit/render-html.mjs <單集>/pain/pain.html <第1句+第2句秒數> <單集>/pain/pain.mp4 <第1句秒數> <第2句秒數>`。
- **第一格就要看得到主角**（試算表、文件、手機），不能從畫面外掉進來；自動品檢會量第一格。
- 關卡：抽圖檢查重要元素都在安全區內（上 285、下 1600、y 845 以下右邊 960）。
- 關卡：`kit lint_brand <單集>` 全過（顏色、字型都在品牌設計系統裡）。

## 5. 畫面合成

- 寫 `shots.json`（格式見 `kit/compose.py` 開頭，照標竿片的 `shots.json`）：
  - 第一段 `{"bg": 第1句+第2句秒數}`（痛點動畫蓋在上面）。
  - 之後每句旁白對應一段或幾段畫面，加起來等於那句的長度。
  - 電腦畫面一定要用 `cam`（鏡頭）跟著點擊移動。
  - 手機用 `"device": "phone"`，推近時整支手機一起放大。
  - 不該入鏡的地方寫進 `blur`。
- `kit compose <單集>/shots.json`（就是 `uv run --project kit python kit/compose.py ...`），輸出 `publish/screen.mp4` 和點擊紀錄 `publish/screen.mp4.events.json`。
- 手機每次點擊都要推近（cam 的 w 約 820，點擊前 0.05–0.2 秒推好）；狀態列（y 0–100）一律加進 blur。
  - 點螢幕最下面那一列（送出、底部跳出的選單）也照樣推近：cam 的 cy 設到底（例如 w 700 時 cy 1775），compose 會把手機往上移，最下面一列看得到（模板 2026.11.17-1 起；之前推近會被淡出切掉）。字小的（選單的字、日期）推到 w 560–700，字高才有 28 像素。
- 旁白講到結果的時候，畫面要同時出現結果（前後 0.5 秒），慢的段落（讀取、手寫簽名）用 speed 加速。讀取時閃回別的頁面（例如開完發票先閃回訂單）就切成兩段跳過去。
- `blur` 是整段固定在原始畫面的座標：畫面捲動、對話框內容變了（例如選了別的選項、欄位消失），就在那一刻切段，各段各自寫 blur，不然模糊會蓋到別的東西。
- 電腦畫面卡片最寬只看得到 1346（原始 2 倍座標，滿高 1728）；重點（按鈕、數字、結果）推近到 w 900 左右，字高才有 28 像素。一次放不下的表格，鏡頭照旁白順序移（例如先品名、再金額）。
- 關卡：跑 `kit review_sheets <單集>`，看 `qa/frames/` 的原尺寸圖：鏡頭有沒有跟到、有沒有切到重點、字夠不夠大、提示框在不在畫面裡。

## 6. studio 組片

用 studio MCP 工具，依序：
1. `project_create`（名稱：`<日期>-<題目>`），`kit episode set <單集> project=<專案 id>`。
2. `media_import` 畫面（`publish/screen.mp4`），再 `media_import`（append: false）痛點動畫（`pain/pain.mp4`）。
3. `transcribe` 畫面。片尾轉錄出來的雜訊句，用 `captions_edit` 設 hidden，不要剪片。
4. `pack` apply `oneclick-demo`；`project_settings` max_gap_ms 2000（不剪停頓）；`effects_edit` jump_zoom false。
5. 字幕：照稿子修同音字（`captions_edit` text）；照 `brand/captions.md` 用 `direct` 指定演法（風格包已經是 style: smart，只排一行）。正在操作畫面的句子平講，不要跟畫面搶。音效 `sfx_auto` 帶 `kinds: ["act"]`。
6. `track_edit` 加 broll（痛點動畫）、bgm（配樂）、sfx（音效）三條軌：
   - 痛點動畫放 V2，`at: start`、`duration_ms`＝它的長度、`box` 全畫面。
   - 配樂：`library` 找符合 `music_mood` 的曲子，不能和前 3 支重複（看其他單集的 `episode.yaml`），用 `music` 選副歌段落；`kit episode set <單集> music=lib:music/...`。
   - 音效：痛點動畫結束時的轉場放「咻」（品牌音效包 `lib:sfx/oc/whoosh-0X.wav`，連續幾支換著用，-3 dB；峰值對齊轉場，studio 會照素材的 hitMs 自動往前挪）；點擊用 `sfx_auto` 帶 `taps`（`publish/screen.mp4.events.json` 的秒數），它會從素材庫同用途的音輪流挑、不連續重複、加一點音量變化（舊的工作階段看不到 taps 參數的話，用 `cd studio && npx tsx test/mcp-call.ts sfx_auto '{"project":"<id>","taps":[...]}'`）。
   - 結尾的 logo 音會自動帶（`brand_kit.outro.sound`），不用自己放。片尾是品牌固定的那一款（DESIGN.md 14.17），只換留言關鍵字。
   - 音效規則（`brand/motion.yaml` 的 `sfx_*`）：一個聲音一個意思；點擊音最多比畫面早 1 格、晚 2 格；功能音比人聲低 15–20 dB、標點音低 6–10 dB；同一個剪接點最多兩個音效。素材庫只有標了「不可發布」的合成測試音時，品檢會給 warn（品牌音效包做好前，寫進 `qa/waivers.yaml` 放行）。
7. 結尾 CTA 關鍵字：`project_settings` 的 `brand.cta.keyword`＝`brief.yaml` 的 `cta_keyword`。舊的 Claude 工作階段看不到這個參數的話，用 `cd studio && npx tsx test/mcp-call.ts project_settings '{"project":"<id>","brand":{"cta":{"keyword":"<關鍵字>"}}}'`。
8. `render` full。成片複製到 `<單集>/publish/final.mp4`；使用者要無配樂版才加 `clean: true`，複製到 `final-clean.mp4`。修改後再輸出只會重算有變的片段（DESIGN.md 14.18），小修改不用先出預覽版；`kit episode set <單集> final=publish/final.mp4 studio=done`。

## 7. 自動品檢

- `kit qa <單集>`。全部通過才往下。
- 沒過的：照訊息回到該階段修，再重跑。warn 項目要放行的話，寫進 `qa/waivers.yaml`（`<訊息裡的關鍵字>: <理由>`）。

## 8. 審片 Agent

- 用 `video-reviewer` agent（`.claude/agents/video-reviewer.md`）審 `<單集>`。這個 agent 是新增的，舊的 Claude 工作階段可能還沒載入；看不到的話，開一個一般 Agent，叫它讀這份定義照做。
- 不通過：照 `qa/review.md` 退回的階段修，修完從那個階段往下重跑（品檢、審片都要重跑）。
- 通過：`kit episode set <單集> qa=done review=done`。

## 9. 文案＋使用者審片＋發布 ⏸

- 寫發布文案 `<單集>/caption.md`（規則在 `brand/caption.md`）：Reels（IG、FB）、Threads、TikTok、置頂留言、私訊回覆五段；每段都要把 `search_keywords` 寫進句子裡（主關鍵字放前兩行），帶到留言關鍵字和 LINE 官方帳號；只寫片子裡做出來的功能。
- 關卡：`kit lint_caption <單集>` 全過。
- 做 Reels 首圖（規則在 `brand/cover.md`）：
  - 寫 `<單集>/cover.json`：小標是主關鍵字；兩行標題，第一行痛點問句、第二行結果；「以前」用痛點動畫最有戲的一格，「現在」用真的系統畫面結果出來的那一格。
  - 跑 `node kit/render-cover.mjs <單集>/cover.json`，輸出 `publish/cover.png`。關卡是安全範圍、字數、小標全過。
  - 看一眼 `qa/cover-check.jpg`：卡片裡的重點字（結果、號碼）不能被箭頭或標籤蓋住。
- 給使用者：
  - 編輯台的影片頁 `http://localhost:7788/#/v/<單集資料夾名>`：成片、首圖、文案（有複製按鈕）、審片重點、進度都在這頁；使用者在這裡核准文案、首圖，發完勾平台
  - 成片（SendUserFile）
  - 文案 `caption.md`（使用者核准後 `kit episode set <單集> caption=done`）
  - 首圖 `publish/cover.png`（SendUserFile；使用者核准後 `kit episode set <單集> cover=done`）
  - `qa/review.md` 的重點和「給使用者審片時的提醒」
- 使用者要改：回到對應階段改，改完重跑 7、8。使用者改了很多，結束後建議 `/retro`，把規律寫進 `brand/lessons.md`；要動到模板的，提出來讓使用者決定。
- 發布：FB、IG、Threads 由使用者在影片頁的「自動發布」按（docs/PUBLISHING.md）。**Claude 不自己發文**：不按那個按鈕、不呼叫發布 API、不跑 `npm run publish-video -- … --go`。TikTok 是送到草稿匣（使用者在 App 裡按發布），發完在影片頁勾。
- 使用者核准：`kit episode set <單集> publish=done`。發布時提醒使用者：
  - 置頂留言寫上關鍵字
  - 留言要有人私訊回覆 LINE 官方帳號連結
  - 第一次發 Threads 時，看一下動態牆的預覽有沒有被裁到
