# Video Studio

本機自動剪輯系統。完整設計見 DESIGN.md；設計有變動先改那份文件。

## 剪輯時

- 一律透過 `studio` MCP 工具操作時間軸，不要直接改 `projects/*/project.json`。
- 用句子或字的 ID（`S012`、`W00123`、`S004-S006`）指定位置，不要自己算時間碼。
- 不要修改、移動、刪除原始素材。
- 旁白用 AI 配音（示範片模板；真人出鏡模板用出鏡的人現場收音，見 DESIGN.md 14.6）：Google Gemini 語音 Aoede，設定在 `voice-cloud/brand-voice.json`。用 `uv run --project media-ai python voice-cloud/narrate.py <稿子.json> <輸出資料夾>` 產生，每句會自動轉錄檢查、不清楚就重做；沒達標的句子請使用者聽。只有旁白文字會送到 Google。macOS 內建語音只做草稿，不可用在發布的影片。
- 稿子要像跟一個人講話，不是念稿：直接叫對方（例如「老闆」），用短句和台灣口語（例如「小撇步」），加上反應和語氣（「來」「好」、嘆氣 `[sigh]`）；每句給情緒指示（`mood`）。成片要 30 秒以上（旁白 26–36 秒，加 4.5 秒 logo 結尾），把功能講仔細：選題卡列的每個重點功能都要有一句旁白、畫面上真的做出來。節奏還是要快：第一句就丟痛點當 hook（前五秒會被滑走），每句短，轉場要短。
- 每支都要墊配樂和音效，乾的 AI 人聲最容易被聽出來：配樂用 `music` 放（說話時會自動壓低）；畫面轉場配「咻」，點按鈕配輕的點擊音，和點擊波紋同步（`sfx_auto` 帶 `taps`，同用途的音輪流用）。音效規則在 `brand/motion.yaml` 的 `sfx_*`，素材要記用途和永久授權（`kit/README.md`「品牌設計系統」），合成的測試音（標籤「不可發布」）不用在發布的影片。配樂從 Pixabay 挑：沒有標示「Content ID Registered」、也不是 AI 做的曲子。下載前先問使用者，匯入素材庫時記下授權和網址。素材庫裡程式合成的測試音樂（標籤「不可發布」）不要用在發布的影片。素材庫的配樂用情境標籤分類（輕快流行、律動嘻哈、科技感），依影片調性挑，連續幾支不要用同一首。使用者喜歡有活力的流行、帶爵士味的嘻哈、科技感；不要烏克麗麗、卡通搞笑、lofi、木吉他這類可愛或放鬆的曲子。
- 無配樂版（乾淨版）使用者說要才做（`render` 帶 `clean: true`），平常不做（使用者 2026-12-25 決定）。審片通過、交片之前先用 `render` 的 `ahead: true` 在背景輸出成品；小修改再輸出只會重算有變的片段（DESIGN.md 14.18）。
- 每支片都要寫發布文案（單集的 `caption.md`：Reels、Threads、TikTok、置頂留言、私訊回覆），每篇都要把選題卡的 `search_keywords` 埋進句子裡（主關鍵字放前兩行），規則在 `brand/caption.md`，檢查用 `kit/lint_caption.py`。
- 每支片都要有一張 Reels 首圖（縮圖）：寫單集的 `cover.json`，用 `node kit/render-cover.mjs` 套固定模板 `kit/cover/cover.html`，輸出 `publish/cover.png`。版面是主關鍵字小標＋兩行標題＋「以前 vs 現在」（痛點動畫一格 vs 真的系統畫面一格）＋logo，規則在 `brand/cover.md`。風格包有寫 `cover:` 的客戶品牌，一律用風格包指定的首圖版型（`brand/cover.md`「客戶品牌」）。
- 功能介紹影片不能只帶功能介面：開頭講痛點的地方要用示意動畫把情境演出來（紙本、Excel、LINE 群組這類「以前的做法」，用品牌色的動態圖像），講到解法才切到真的系統畫面。示意動畫只畫情境，不畫假的產品介面。「以前的做法」要照客戶真的在用的方式（例如報價單是 Excel、PDF 傳 LINE，不是印出來），不確定就問使用者。
- **做 OneClick 功能影片一律用 `/oneclick-video`**：九個階段，每個階段有關卡（品質規格 `brand/quality.yaml`、自動品檢 `kit/qa.py`、審片 Agent `video-reviewer`），不過關不往下；設計見 DESIGN.md 第 14 節，給人看的說明在 `docs/WORKFLOW.md`。標竿片是 `episodes/2026-11-15-報價單LINE簽名`。
- 用 `/rough-cut` 剪的片（任何品牌、不是單集）交給使用者前要過通用審片：`kit/review_cut.py <專案 id>`（規格是 `brand/quality.yaml` 的 `general`）＋審片 Agent `video-reviewer`，見 DESIGN.md 14.14。
- 真人口播片（任何品牌）中間插示意動畫時，要把講話的人去背、融進動畫裡一起出現，不要整個畫面只有動畫。去背用 `kit/segment/`，手上有拿東西（麥克風、工具）加 `objects`；做法見 `brand/lessons.md`「包裝」。
- 影片有講「怎麼運作、為什麼會這樣」時，示意動畫用情境模型（`kit/render-scene.mjs`，DESIGN.md 14.15、`kit/README.md`「情境模型」），人會自動去背融進去。一支片最多問一題、不適合就不做、做過的模型自動沿用；模型放 `models/`（只在本機）。引擎 `kit/scene/` 裡不寫任何行業或客戶的東西。
- 橫式的操作教學片（YouTube／說明中心）用橫式教學片模板（DESIGN.md 14.8、`kit/README.md`「橫式教學片」）：1920×1080、分章節、步驟字幕，目前不配音；範例 `episodes/2026-11-24-電腦版開電子發票教學`。
- 放進投影片裡播的公司介紹影片用橫式品牌介紹片（DESIGN.md 14.9、`kit/README.md`「橫式品牌介紹片」）：16:9、約 25 秒、深色底、沒有旁白、大字、切點對拍子，結尾 3 秒 logo＋品牌 slogan＋LINE 官方帳號；範例 `episodes/2026-12-01-OneClick公司介紹25秒`。結尾一律用品牌 slogan，不換成投影片上的標語。
- 幫客戶做的直式科普片（講原理、發在客戶的帳號）用直式科普動畫片（DESIGN.md 14.10）：先寫 `research.md` 查證，整支 canvas 動畫＋AI 旁白，客戶的色票、風格包、結尾卡，不套 OneClick 的品牌設計系統；範例 `episodes/2026-12-16-RO水通道蛋白原理`。
- 功能介紹、系統操作的片固定用示範片模板（`kit/README.md`）：畫面用 `kit/compose.py` 排（動態品牌背景、只取正在操作的那一塊放大成滿版寬的卡片、點擊效果），studio 套風格包 `oneclick-demo`；結尾是 OneClick logo 動畫＋slogan＋CTA（留言關鍵字卡＋LINE 官方帳號卡＋追蹤），每支片用 `project_settings` 的 `brand.cta.keyword` 換留言關鍵字（CTA 漏斗：留言關鍵字 → 私訊 → LINE 官方帳號約 Demo）。電腦畫面用 2 倍解析度錄。影片會直接發 FB、IG、Threads、TikTok，重要的東西都要在五個平台的安全區內（上 285、下 320、y 845 以下右邊 120 是按讚欄，見 `kit/README.md`）。
- **做真人出鏡的片一律用 `/talking-head`**（流程：稿子＋提詞示意影片 → 使用者錄影 → studio 剪人物 → `kit/render-talk.mjs` 合成版型 → studio 上字幕、配樂、音效、結尾）；使用者自己錄、不照稿子的也用它，從剪人物開始。
- 真人出鏡的稿子，一律附一支**提詞示意影片**給出鏡的人邊看邊講邊做：沒有聲音，1920×1200（筆電 16:10）全螢幕播。使用者把手機放在筆電正中間錄，中間 x 700–1220 是看不到的死區，什麼都不放；左區是示意人物（像照鏡子），動作、手掌手指、表情、動作記號（箭頭、弧線）全部畫在人物身上，整個人物不能被裁切；右區只放大字台詞、下一句、進度條、「停 1 秒」，不要另外的文字提示。開頭有「安靜 5 秒錄底噪」和倒數。稿子寫成 `.cue.json`（每句 `text`、`action`、`hand`、`face`、`gesture`；`action`、`hand` 是給稿子 .md 看的說明），用 `node kit/render-cue.mjs <稿子.cue.json> <輸出.mp4>` 算（模板 `kit/cue/cue.html`，可用的動作、表情寫在它開頭；缺的動作就加進模板；螢幕或手機位置不同用 `dead_zone` 改）。
- 做系統、產品演示影片時，一律用真的系統畫面（使用者給的螢幕錄影，或使用者指定的系統網址、測試環境實際操作錄製），不要自己畫示意畫面來代替。沒有真實素材就先問使用者；登入由使用者自己來，不要輸入真實密碼。
- **先看 `brand/local.yaml`**（這台電腦的品牌，`/getting-started` 設的，不進 GitHub）：`default_pack` 不是 `oneclick-` 開頭，就是別的品牌在用。那時用他的風格包，這份文件裡 OneClick 專屬的規定（logo、色票、CIS 元件、CTA、LINE 帳號、slogan、「追蹤 OneClick」）都不適用，片子裡不能出現 OneClick。沒有這個檔就是還沒設品牌：先做 `/getting-started` 第 3 步，不要拿 OneClick 來用。
- 第一次用、裝不起來、要換品牌：`/getting-started`；檢查電腦缺什麼：`studio/bin/doctor`。
- 開工前讀 `brand/style.yaml`、`brand/glossary.yaml`、`brand/lessons.md`；上字幕前讀 `brand/captions.md`。
- 編輯台在 http://localhost:7788 。首頁「影片」分頁是每支片（`episodes/`）的成片、首圖、文案、進度，使用者在那裡複製文案、下載、核准文案和首圖、勾已發布的平台（寫回 `episode.yaml` 的 `stages`、`published`）；「剪輯專案」分頁是 studio 的時間軸。使用者在那裡的修改（`by: you`）要尊重、不要覆蓋；先用 `history`（action: changes）看他改了什麼。
- 成效（FB、IG 的觀看、3 秒內離開、平均看多久）：影片頁的「成效」，或 `cd studio && npm run insights`（`--saved` 不連網）。只能同平台的片互相比，觀看不到幾百次的不下結論；怎麼看見 `docs/PUBLISHING.md` 第 15 節。
- 對使用者一律用繁體中文（台灣用語）。
- 同一種效果要套好幾處時優先用 `recipe`（組合技）；專案的風格包用 `pack` 管理，不要直接改 `projects/*/pack.yaml`。
- 品牌（OneClick）：色票、logo、字型在 `brand/style.yaml` 的 `brand_kit`，樣式用 `@navy` 這類名稱引用色票；品牌整套樣子是風格包 `oneclick-bright`。亮色（天空藍）不要當字的顏色。
- 特效一律用品牌設計系統（CIS，DESIGN.md 14.7）：動態規格在 `brand/motion.yaml`，元件在 `kit/motion/`（痛點動畫從 `pain-template.html` 開始），長相對照樣式板 `kit/motion/board.png`。不自己寫色碼、緩動、字型；缺的元件加進 `kit/motion/` 並重算樣式板給使用者看。`kit/lint_brand.py` 會擋。
- **字不能重疊**（使用者 2026-12-25 的硬性要求）：字幕、字卡、爆字、徽章、插入畫面裡的字，任何兩樣都不能疊；相鄰的字不能黏住，粗描邊不能蓋到旁邊的字。自動品檢會真的畫出來比對，有一處就不通過；審片 Agent 看到也一律退回。
- 字幕預設用「隨內容變化」（`captions_edit` style: smart）：演法由內容決定、質感由產業決定，先讀 `brand/captions.md`，不用問使用者。改字幕的畫法後跑 `cd studio && npx tsx test/capfx-gallery.ts`。
- 花字、文字動畫的可用值用 `text_styles` 查；卡點（BGM 節拍、對齊拍點）用 `beats`；匯入音樂、選用哪一段用 `music`。不從 IG／TikTok 網址下載音樂。
- **每個品牌一款固定片尾**（DESIGN.md 14.17）：寫在風格包的 `ending:`，每支片都一樣，單支片只能換留言關鍵字和小字（`project_settings` 的 `brand.cta`），不要為了單支片改片尾，也不要另外做片尾動畫接上去。品牌還沒選過才用 `ending` 工具（suggest 三款 → 使用者選 → pick），選過就不再問。改片尾的畫法後跑 `cd studio && npx tsx test/ending-gallery.ts <輸出資料夾>`。
- 使用者審片時改了很多，輸出後建議 `/retro`；要跟上新風格用 `/trend-scan`（只分析使用者給的本機檔案，不下載平台影片）。

## 給別台電腦、同事

- **GitHub 是公開的**（使用者 2026-12-22 決定）：只放工具、模板、文件。單集（`episodes/`）、客戶的風格包、參考影片、決策紀錄（`docs/internal/`）只在本機，用 `.gitignore` 擋。要進 GitHub 的檔案不寫客戶名稱、客戶數字、內部網址；風格包、配音設定是白名單，客戶的預設就不會上傳。推送前先檢查。
- 維護者提交到 GitHub 時：改動驗證完（測試都過、公開內容檢查過），直接提交到 `main` 再推，不另外開分支和合併請求（使用者 2026-12-25 決定）。
- 這個專案會推上 GitHub，給別台電腦或同事用。規則、說明、決策一律寫進專案（CLAUDE.md、DESIGN.md、`docs/`、`kit/README.md`、`brand/`），不要只記在自己的記憶裡。
- 不要寫死這台電腦的路徑（例如 `/Users/<名字>/...`）；用相對路徑或環境變數。素材、成品、金鑰、音樂原檔不進 GitHub（見 `.gitignore`、`docs/SETUP.md`）。
- kit 的 Python 工具用 `uv run --project kit python kit/<工具>.py`，不要依賴系統的 python3。

## 省額度

- 讀句子層級的逐字稿；只有需要精細判斷時才看字層級。
- 預覽圖按需取用；要看一段時間用 `preview_strip` 一次看多格。
- 能批次就批次（`cut` 一次傳多個 ID）。
- 「往左一點」這類小修改，建議使用者直接在編輯台調整。

## 開發

- `studio/`：Node + TypeScript。`npm test`（vitest）、`npm run typecheck`、`npm run build:web`。
- 時間軸操作都在 `studio/src/model/`，全部是純函式；改動要附測試。
- `media-ai/`：Python（uv）。`uv run --project media-ai python -m media_ai.transcribe --help`。
- 服務：`studio/bin/studio-daemon`（MCP 啟動時會自動帶起）。日誌在 `studio/.run/daemon.log`。改了 `studio/src/server/` 要重啟服務才會生效。Remotion 共用的瀏覽器取用前會做健康檢查、合成太久沒進度會自動重開瀏覽器重試一次，再卡住工作會失敗並寫明原因，不用手動重啟服務。升級 Remotion 後跑 `cd studio && npx tsx test/remotion-recover.ts` 確認這套恢復機制還有效。
- 編輯台在 `studio/web/`，改完要 `npm run build:web`。
- 字幕與畫面合成在 `studio/src/remotion/`（Remotion）；改了要重啟服務才會重新打包。
- MCP 煙霧測試：`cd studio && npx tsx test/mcp-smoke.ts <專案 id>`；呼叫單一工具：`npx tsx test/mcp-call.ts <工具> '<JSON>'`。新增的 MCP 工具要開新的 Claude 工作階段才看得到。
- 改了輸出流程（`studio/src/server/parts.ts`、`remotion.ts`、`src/model/picture-keys.ts`、`src/media/ffmpeg.ts`）後跑 `cd studio && npx tsx test/frame-accuracy.ts` 和 `test/remotion-recover.ts`，再拿真的專案用 `test/parts-check.ts` 比對「沿用片段」和「整支重算」。`ShortProps` 加新欄位時不用處理也安全（會整支重畫）；只影響某段時間的欄位才要到 `picture-keys.ts` 加上它的時間範圍。
- 額度紀錄：`cd studio && npm run usage`。
- 參考影片分析結果在 `references/<檔名>/`（report.md、report.json、sheet.jpg）。
- 學員專案（只用手機剪片的人，一人一份私人專案）在 `student/`（DESIGN.md 14.28、`student/README.md`）：推上 `main` 學員還拿不到，測過再用 `node student/release.mjs '說明'` 標正式版；品牌檔案的格式不要改，要改就附自動轉換；改到學員會用的流程，`student/RULES.md` 一起改（全文會印給 Claude，連開工狀態要在 10,000 字內）。
- Windows 用 WSL2 跑（DESIGN.md 14.29、`docs/SETUP.md`「Windows」）：裝法是 `studio/bin/wsl-setup`，其他和雲端走同一套 Linux 的做法；和作業系統有關的指令（開網頁、剪貼簿、Windows 路徑）放 `studio/src/server/host.ts`，不要直接呼叫 `open`、`pbpaste`。
- 雲端（Linux，手機的 Claude Code）也要能跑（DESIGN.md 14.26）：新功能不能只有 Mac 做得到；Mac 專用的要有雲端的替代，或清楚說不能做。改了 `media-ai/` 的聽寫後在 Mac 用雲端的引擎比對一次。
- 節拍偵測：`uv run --project media-ai python -m media_ai.beats <音樂檔>`（在 media-ai/ 裡執行）；結果快取在 `studio/.cache/beats/`。
