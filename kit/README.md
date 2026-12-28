# OneClick 示範片模板（kit/）

工作流（九個階段、關卡）見 `.claude/skills/oneclick-video/SKILL.md` 和 DESIGN.md 第 14 節；給人看的說明在 `docs/WORKFLOW.md`。kit 的 Python 工具都用 `uv run --project kit python kit/<工具>.py` 跑（第一次先 `uv sync --project kit`）。

| 工具 | 用途 |
|---|---|
| `episode.py` | 建單集資料夾、看進度、更新階段狀態 |
| `lint_script.py` | 稿子檢查（階段 2 的關卡） |
| `render-cover.mjs` | Reels 首圖：照單集的 `cover.json` 套 `cover/cover.html`，輸出 `publish/cover.png`，檢查安全範圍（規則在 `brand/cover.md`）。風格包寫了 `cover: { style: scene }` 的品牌改用 `cover/scene.html`：情境模型的剖面圖＋去背加白邊的人（`segment/sticker.py`）＋logo、口號 |
| `lint_caption.py` | 發布文案檢查（階段 9 的關卡：段落、搜尋關鍵字、留言關鍵字、LINE 帳號、字數；規則在 `brand/caption.md`） |
| `compose.py` | 畫面合成（動態背景、操作畫面卡片、鏡頭、點擊效果） |
| `qa.py` | 自動品檢（階段 7），照 `brand/quality.yaml` |
| `review_cut.py` | 通用審片（`/rough-cut` 用，任何品牌）：`review_cut.py <專案 id>` 量剪輯專案最新的輸出、抽圖、寫 `qa/timeline.md`，照 `brand/quality.yaml` 的 `general`（DESIGN.md 14.14） |
| `review_sheets.py` | 審片抽圖（階段 8），標竿片的抽圖在 `kit/reference/` |
| `render-html.mjs` | HTML 動畫算成影片（背景、痛點動畫）；`cdp.mjs` 是共用的 headless Chrome 工具。2026-11-27 起預設開 4 個瀏覽器分段平行截圖（約快 2.5 倍），頁面的 `render(t)` 一定要只看 t 決定畫面；要改回單一瀏覽器設 `RENDER_JOBS=1` |
| `new_brand.py` | 把使用者的品牌（名稱、logo、主色、LINE）做成風格包，設成這台電腦的預設（`/getting-started` 用，DESIGN.md 14.13）。`--no-default` 只做品牌、不動預設（手機建立品牌用）；`--tone` 給產業，決定字幕特效的質感；`--logo-text` 沒有 logo 時用品牌名稱做一個；沒給 `--accent` 會自動配，改主色時跟著換 |
| `frames-html.mjs` | 不算整支片、只抽幾個秒數的畫面看（`node kit/frames-html.mjs <頁面.html> <輸出資料夾> 1 5 12.5`），頁面出錯會印出來；改動畫時先用它看關鍵格再算整支（2026-12-18 加） |
| `talk-sfx.mjs` | 真人片自動配音效：`node kit/talk-sfx.mjs <單集> <studio 成片專案>` 讀 `talk.json` 的音效事件表，交給 studio 的 `sfx_auto`（`cues`）；預設只列計畫，`--apply` 才放上去 |
| `tests/` | kit 工具的自動測試：`uv run --project kit python -m unittest discover -s kit/tests`（品牌檢查、tokens、清理）；`render-talk.mjs` 的事件表測試在 `studio/test/kit-talk.test.ts` |
| `cleanup.py` | 列出可以清的東西（studio 輸出的舊版本、算圖暫存、音效試聽候選），預設只列；`--trash` 才移到垃圾桶 |
| `render-talk.mjs` | （2026-11-27：段落可以放 `widgets` 動畫元件；同時輸出 `<成片>.events.json` 音效事件表，給 studio 的 `sfx_auto` 帶 `cues` 自動配音效）真人出鏡模板的版型合成：剪好的人物影片＋`talk.json`（開場大字、左右對照卡、功能卡片並排）→ 有原音的影片，再進 studio 上字幕、配樂、結尾（模板 `talk/talk.html`，流程見 DESIGN.md 14.6） |
| `segment/segment.swift` | 人像去背：影格資料夾 → 每格的遮罩 PNG（macOS 內建 Vision，不用下載模型）。`render-talk.mjs` 遇到段落有 `fx` 會自動編譯、自動跑；只去背有 `fx` 的段落，遮罩快取在單集的 `work/mask-*`（人物影片沒變就沿用，不進 GitHub）。人像分割只認人，手上拿的麥克風、工具會被挖成洞：單獨跑時最後加 `objects`（`segment <影格> <遮罩> accurate objects`，macOS 14 以上）會一起留著 |
| `talk/fx.js` | 真人模板的去背特效：`text_behind`（背後大字）、`halo`（光芒）、`anime`（動漫衝擊）、`neon`（霓虹描邊）、`clone`（分身同框）、`echo`（動作殘影）、`freeze`（定格介紹）；在 `talk.json` 的段落加 `fx` |
| `render-scene.mjs` | 情境模型 → 示意動畫（任何行業、任何品牌）：零件怎麼連寫成模型，哪個字講到什麼寫成分鏡，誰會受影響由引擎推演；講話的人自動去背、融進動畫。見下面「情境模型」 |
| `person.mjs`、`segment/cutout.py` | 從 studio 專案的主軌取一段，把講話的人去背（和成片同一格）；`render-scene.mjs` 會自動用，快取在分鏡旁邊的 `work/` |
| `render-cue.mjs` | 真人出鏡的提詞示意影片：稿子 `.cue.json` → 沒有聲音的影片（1920×1200；中間 x 700–1220 是手機擋住的死區；左邊示意人物做完整的動作、手勢、表情，右邊大字台詞、下一句、進度條），每份真人稿都要附（模板 `cue/cue.html`） |
| `brand_tokens.py` | 從 `brand/style.yaml` 的 `brand_kit` 和 `brand/motion.yaml` 產生 `kit/motion/tokens.css`、`tokens.js`（改了色票、動態規格就跑一次） |
| `lint_brand.py` | 品牌一致（CIS）檢查：顏色只能用色票、字型只能用品牌字型、痛點動畫要用 `kit/motion/`（自動品檢也會跑） |
| `music_check.py` | 檢查配樂原檔在不在（換電腦要重新下載） |

功能介紹、系統操作的短片固定用這套。每支片要準備的是：旁白、痛點動畫、真的系統錄影、`shots.json`、這支的留言關鍵字。其他（背景、版面、結尾）都是固定的。

## 固定的部分

| 項目 | 檔案 | 說明 |
|---|---|---|
| 動態品牌背景 | `kit/bg/bg.html` → `brand/motion/bg-loop.mp4` | 10 秒無縫循環：漂動的「O」圓環、logo 圓點、點陣、偶爾的點擊漣漪。改了 html 才要重算：`node kit/render-html.mjs kit/bg/bg.html 10 brand/motion/bg-loop.mp4 10` |
| 操作畫面版面 | `kit/compose.py` | 操作畫面放在 x 60–960、y 285–1440：五個平台（IG、FB、Threads、TikTok、YouTube）都不會被擋到或裁掉，字幕在下面 1460–1580。鏡頭（cam）跟著操作移動：先看全貌，點擊前推近按鈕，對話框跳出來時拉開。手機用整個畫面加手機外框，重點時推近。點擊時：畫面上的點擊波紋、卡片彈一下、背景泛起品牌色漣漪 |
| 字幕、結尾 | 風格包 `packs/oneclick-demo` | 字幕放在 y 0.79（卡片下面），不調色（系統畫面顏色要真）。不放角落 logo：安全區上緣剛好是卡片頂端，角落 logo 會壓到操作畫面 |
| 結尾 logo 動畫 | `brand/style.yaml` 的 `brand_kit.outro`（`style: logo`）、`brand/logo/parts/` | 圓點掉下來被點一下 → 漣漪長出 O → 圓點彈回右上角 → ONECLICK 字母一個個跳出來 → slogan → 留言關鍵字卡（游標點一下）→ LINE 官方帳號卡（`outro.line`，@oneclick.tw）→ 追蹤按鈕。4.5 秒。整組從 y 380 往下排，slogan、兩張卡、追蹤按鈕之間等距。logo 音 `lib:sfx/oc/sting-01.wav`（`brand_kit.outro.sound`）自動放在結尾第一格，每個動作都有對應的聲音（點圓點、漣漪、圓點彈上去、八個字母、卡片升上來、游標點留言卡、追蹤按鈕）；動畫時間改了要用 `sfx-local/sting.py` 重做 |
| HTML 動畫算成影片 | `kit/render-html.mjs` | 頁面提供 `window.render(t, ...args)`；痛點動畫也用它 |

## 品牌設計系統（CIS，2026-11-23 起）

所有特效從同一套東西拿，每支片的樣子才會一致。**改顏色、圓角、秒數只改 `brand/` 那兩份**，不要在單集裡自己寫。

| 東西 | 檔案 | 說明 |
|---|---|---|
| 色票、字型、logo | `brand/style.yaml` 的 `brand_kit` | 情境色 `alert`（警示紅）、`pen_ink`（手寫藍）只能用在痛點動畫；`alert` 另外用在字幕的警告類演法（`brand/captions.md`） |
| 動態規格 | `brand/motion.yaml` | 顏色用途、圓角、陰影、字級、緩動（只有 out、inout、back 三種）、秒數、畫面節奏、動作配什麼音效 |
| tokens | `kit/motion/tokens.css`、`tokens.js` | 自動產生（`kit/brand_tokens.py`），不要手改 |
| 元件 | `kit/motion/oc.css`、`oc.js` | `OC.stage`（背景點綴＋結尾圓圈轉場）、`chip`、`tag`、`name`、`label`、`counter`、`win`＋`sheet`（試算表）、`doc`（文件、PDF）、`phone`（聊天）、`cursor`、`mag`、`stamp`、`card`（真人模板的彈出卡片）；動作 `pop`、`enter`、`show`、`wiggle` |
| 元件・第二批 | `kit/motion/oc-fx.css`、`oc-fx.js`（2026-11-27） | 學「20 種特效」參考片（`references/SaveClip.App_…/`）做的：`pill`（左上單元標籤 01/03）、`checklist`（功能清單一項項打勾）、`tierList`（排行長條，`best` 指定要強調的列）、`growth`（數字往上跳＋折線）、`orbit`（關鍵字繞圈）、`notifStack`（通知一則則疊上來）、`ring`（圓環進度）、`beforeAfter`（以前 vs 現在滑桿）、`kinetic`（動態大標，`onVideo` 疊在影片上）、`followCard`（追蹤卡＋游標點追蹤）、`commentBox`（留言框打出關鍵字＋送出）。每個元件有 `update(t)`，t 從元件開始算。樣子看 `kit/motion/board-fx.png`（`board-fx.html` 算出來） |
| 元件・第三批（深色舞台） | `oc.css`、`oc-fx.css`、`oc-fx.js`（2026-12-01） | 橫式品牌介紹片用：`OC.stage({ wide: true, dark: true })` 深色舞台（字白色、強調字天空藍，同 `kinetic` 的 onVideo 規則；底下墊 `brand/motion/bg-loop-16x9-dark.mp4` 的影格，`kit/bg/bg-16x9-dark.html` 算的）、`stage.wipe(t, end, { toLight: true })` 最後接到亮色的品牌結尾、`shot`（真的系統畫面卡片：錄影切出來的影格 `await load(網址, { cx, cy, z })`，`phone` 是手機外框）、`scan`（掃描光，發票辨識）、`spot`（重點框，圈住結果）、`orbitLinks`（`orbit` 的字一條條連到中心）。樣子看 `kit/motion/board-dark.png`（`board-dark.html` 算出來） |
| 光效疊層 | `kit/fx/overlays.html` → `library/overlay/oc-rays.mp4`、`oc-shockwave.mp4`、`oc-sparkle.mp4`、`oc-speedlines.mp4` | 黑底的光芒、震波、星光、速度線，studio 會自動用 screen 疊上去（黑色消失）；光的顏色只用天空藍、白色。改了 html 用 `node kit/render-html.mjs kit/fx/overlays.html <秒數> library/overlay/oc-<種類>.mp4 <種類>` 重算 |
| 痛點動畫起手模板 | `kit/motion/pain-template.html` | 每支從這裡複製 |
| 樣式板 | `kit/motion/board.html` → `board.png`、`board.mp4` | 所有元件排在一頁，使用者核准過的樣子；改了元件就重算：`node kit/render-html.mjs kit/motion/board.html 4.5 kit/motion/board.mp4`，再用 ffmpeg 取最後一格存成 `board.png` |

音效也是設計系統的一部分（`brand/motion.yaml` 的 `sfx`、`sfx_roles`、`sfx_timing`、`sfx_variation`、`sfx_density`、`sfx_mix`）。素材庫的音效在 `library/sfx/*.asset.json` 記：
- `sfx.roles`（用途：tap pop whoosh swipe ding notify type impact riser glitch sting shutter）、`sfx.variantGroup`、`sfx.signature`（招牌音每次一樣）、`sfx.segment`（old-way、system、any）、`sfx.template`（demo、talking-head、any）、`sfx.tonal`
- `license.perpetual`（取消訂閱後還能用；音效包只收 true）、`license.adsAllowed`、`license.author`、`license.downloadedAt`、`license.url`
- AI 或程式產生的音效另外記 `generator`（工具、模型、方案、提示、種子、日期）
- 合成的測試音標「不可發布」。
- **品牌音效包在 `library/sfx/oc/`**（2026-11-23，21 個 Freesound CC0，使用者試聽挑的）：`tap-01…05`、`pop-01…02`（`tap-03` 也當彈出）、`whoosh-01…03`、`swipe-01…02`、`ding-01`（招牌音）、`notify-01…02`、`type-01…02`、`impact-01…02`、`glitch-01…02`（只用在痛點動畫）、`shutter-01`；logo 音 `sting-01`（招牌音，程式合成，結尾自動帶）；上升音 `riser-01…03` 是本機 AI 產生的（`sfx-local/`，授權記「自製」，hitMs 在尾端，對齊揭曉那一格）。檔案峰值都是 -6 dBFS，所以 `sfx_auto` 的音量（標點音 -3、點擊 -11）直接對應「比人聲低多少」。只收 CC0、要能用在廣告（`brand/quality.yaml` 的 `sfx`）。

規則：
- 顏色用 `var(--oc-…)` 或元件，不寫色碼；陰影用深藍帶透明度，不用黑色。
- 字型只有 Noto Sans TC（`var(--oc-font)`）、Manrope（`var(--oc-font-latin)`，數字、英文）、手寫字（`var(--oc-font-hand)`，只在痛點動畫）。
- 天空藍不當字的顏色。
- 品檢：`kit/lint_brand.py` 擋色票外的顏色、非品牌字型、沒用元件的痛點動畫；`kit/qa.py` 的「品牌一致」會跑它（模板 2026.11.23-1 之後的單集）。2026-11-23 之前的三支片用的是舊寫法，已經發布，不回頭改。

## 一定要做到的（審片 Agent 會抓）

- **第一格就要有主體**：痛點動畫的主角（試算表、文件、手機）在第 0 格就看得到，不能只有背景和字幕（自動品檢：第一格灰階標準差至少 20）。
- **講到結果時，畫面要同時出現結果**：前後 0.5 秒內。例如講「直接變訂單」時，畫面就要看到「訂單已確認」。等待、讀取、手寫簽名這種慢的段落，用加速縮短。
- **手機每次點擊都要推近**：重點字在成片原尺寸裡至少 28 像素高；點擊波紋很淡，不能蓋住按鈕字。
- **片子跳過的步驟要交代**：例如電腦出現 QR 碼之後，手機要掃、要在 LINE 選聊天室，不能讓人以為一按就送到。
- **隱私**：手機狀態列（時間、錄影紅點）、聊天室名稱、別人的對話、LINE 貼圖、真實客戶資料都要模糊。分享連結、token、QR 碼只有 demo 系統、而且會失效的才可以清楚出現。

## 安全區（五個平台）

- 上方 285 像素（Threads 動態牆把 9:16 裁成中間 4:5）、下方 320 像素（TikTok 帳號、說明文字）、左右 60 像素。
- y 845 以下，右邊 120 像素會被 TikTok、IG 的按讚欄蓋住。
- 卡片、結尾 CTA、痛點動畫裡的重要元素都要在這個範圍內。背景圓環、裝飾可以超出。
- studio 的「全部平台」安全區已經包含 Threads，字幕、字卡擋到會在輸出時提醒。

## 每支片要做的

1. 旁白稿 → `voice-cloud/narrate.py`（見 CLAUDE.md）。
2. 痛點動畫：複製 `kit/motion/pain-template.html` 到 `<單集>/pain/pain.html` 再改（只用品牌設計系統的元件，見下面），`node kit/render-html.mjs pain.html <秒數> pain.mp4 <第一句秒數> <第二句秒數>`。
3. 錄真的系統畫面：
   - 電腦：用 2 倍解析度錄（標竿片 `episodes/2026-11-15-報價單LINE簽名/record/record-desktop.mjs` 的寫法，`SCALE=2`），字才清楚。
   - 手機：使用者用 iPhone 錄。
4. 寫 `shots.json`（格式見 `kit/compose.py` 開頭；例子：標竿片的 `episodes/2026-11-15-報價單LINE簽名/shots.json`），跑 `uv run --project kit python kit/compose.py shots.json`。
   - 每段都用 `cam`（鏡頭關鍵格）：電腦畫面一定要跟著點擊移動，不要整段固定裁一塊。做法是先看全貌（w 約 1340），點擊前 0.3 秒推近按鈕（w 約 950），新的視窗跳出來時拉開到看得到整個視窗。
   - 手機畫面設 `"device": "phone"`，會放整個手機畫面加外框。推近（w 約 820–950）時是整支手機（外框連畫面）一起放大，不是裁手機裡的畫面：裁裡面會把左右的字切掉，看起來像破版。放大後超出範圍的上下用淡出切掉；鏡頭對準手機畫面最下面（送出鈕、底部跳出的選單）時，整支手機會往上移，最下面一列不會被淡出切掉（2026.11.17-1 起）。框選提示會限制在手機螢幕裡。
   - 聊天室名稱、別人的對話、LINE 貼圖這種不該入鏡的地方，用 `blur` 模糊掉。
   - 點擊時間要逐格確認（10fps 抽圖看游標什麼時候按下、畫面什麼時候變），鏡頭和音效都靠這個時間。
   - 輸出的 `<out>.events.json` 有每次點擊在成品裡的秒數，給 studio 的 `sfx_auto`（`taps`）配點擊音用。
5. studio：
   1. 匯入畫面和痛點動畫，套風格包 `oneclick-demo`。
   2. 痛點動畫放 V2，配樂放 A2（素材庫、依情境挑），音效放 A3：轉場「咻」；點擊音用 `sfx_auto` 的 `taps` 自動放（同用途的音輪流用，規則在 `brand/motion.yaml` 的 `sfx_*`）。
   3. 設這支的留言關鍵字：`project_settings` 的 `brand.cta.keyword`。新開的 Claude 工作階段才看得到這個參數；舊的工作階段用 `cd studio && npx tsx test/mcp-call.ts project_settings '{"project":"<id>","brand":{"cta":{"keyword":"簽名"}}}'`。
   4. 沒給關鍵字的話，結尾只放追蹤按鈕。

## 橫式教學片（YouTube／說明中心，2026-11-24 起）

操作教學（例如「電腦版開電子發票」）用橫式 1920×1080，和直式短片分開。設計見 DESIGN.md 14.8，範例 `episodes/2026-11-24-電腦版開電子發票教學/`。

- 單集 `brief.yaml` 寫 `format: tutorial`；品質規格是 `brand/quality.yaml` 的 `formats.tutorial`（`kit/qa.py` 自動套）。
- 目前沒有配音：每段長度照步驟字幕讀得完排（每句至少 1.8 秒、每秒不超過 7 字）。
- 畫面：`shots.json` 加 `"size": [1920, 1080]`、背景 `brand/motion/bg-loop-16x9.mp4`、卡片 `"box": [210, 96, 1500, 844]`；`chapters`（左上章節標籤）、`captions`（卡片下面的步驟字幕，「」裡的字用主色）都寫成品秒數。標題卡、章節卡用 `{"full": "title/intro.mp4", "dur": 4.8}`。
- shots.json 用單集的 `build_shots.py` 產生（照錄影的 `record/*-marks.json` 換算秒數、帶入點擊），不要手改。
  - 鏡頭要對準游標指的地方，但錄影只記點擊、沒記游標移動：用 `episodes/2026-12-08-*/record/cursor_track.py` 從畫面找出游標（rec.mjs 畫的白色箭頭，每秒 4 格，要 numpy 所以用 media-ai 的環境），同一集的 `build_shots.py` 照游標停的地方自動定鏡頭（`auto_view`），要看整塊的步驟再手動給 `view`。
  - 不用等 compose.py 合成就能檢查鏡頭：同一集的 `check_views.py` 把每一步最後鏡頭停住的那一格照鏡頭裁好，排成 `qa/views-*.jpg`（模糊的地方畫紅框）。2026-12-08 用它抓到：步驟結尾已經換到下一個畫面（對話框打開、換頁）、模糊框套到捲動前或視窗關掉後。手機那幾步它只畫紅框（compose.py 的 `device: phone` 推近是整支手機一起放大、左右不裁、上下淡出，裁一塊的預覽不準；2026-12-09 審片指正），手機要合成一小段來看。
  - 要剪掉一段（下拉清單露出不該出現的名字、載入中的白畫面），切點前後各多留 0.1 秒以上，合成後逐格看：錄影的格是不規則的（畫面不動就不出新格），用 ffmpeg 抽到的最後一格乾淨，合成時那一刻還可能是前一格（2026-12-09：剪 5.9–6.35，合成後 6.35 那格還是沒篩好的客戶清單）。
  - 時間點（mark）是做完一個動作才記，所以「前一個 mark 到這個 mark」才是這個動作；看錄影腳本的 hover 位置有沒有算錯（2026-12-08 第一章客戶設定的游標指到右邊那一欄，重錄）。
- 標題卡、章節卡、YouTube 縮圖：`OC.stage({ wide: true })` ＋ `OC.title`、`OC.step`、`OC.chip`、`OC.label`、`OC.card`（範例 `title/cards.html`、`title/thumb.html`），`node kit/render-html.mjs` 算。縮圖存 `publish/thumbnail.jpg`（1280×720）。
- 錄影：1440×810、2 倍；會用掉資料的步驟先 `REHEARSE=1` 彩排；彩排留在 demo 的多餘資料不用清（使用者 2026-12-02）。
  - **點之前先確認游標底下就是要點的元素**：用 `elementFromPoint` 檢查；被固定的表頭蓋住就捲到中間再看，還是不對就停下來、不點。範例是 `episodes/2026-12-08-*/record/ch1.mjs` 的 `clickSafe`。
    - 2026-12-08 彩排時，清單往下捲，「訂單明細」分頁躲到固定表頭後面，結果點到「通過審核」。
    - Bootstrap 停用的按鈕不接受點擊，也會被判成被擋住：先讓它能按再點。
  - 對話框裡打完一格馬上點下一格，系統可能正好在重算、重畫輸入框，打到一半的字會被清掉。打完按 Tab、等重算完再打下一格，最後核對值（同一個檔案的 `enterSize`）。
  - 沒有改動時，儲存按鈕藏起來、大小是 0：先檢查看得到再按，不然會點到畫面左上角 (0,0)。
  - 錄完把瀏覽器裡最新的登入代碼存回登入檔（同一個資料夾 `common.mjs` 的 `keepLogin`）。
    - Odoo 19 每 3 小時會換一次 session 代碼，舊的 2 分鐘後作廢（`odoo/http.py` 的 `SESSION_ROTATION_INTERVAL`）。
    - 開著的瀏覽器會拿到新代碼，但 `studio/.cache/login-*.json` 裡還是舊的，下一支腳本就會「登入已過期」。
    - 存之前先問系統有沒有登入（`/web/session/get_session_info` 的 `uid`）：有一段先登出、用客戶身分簽名，結束時拿到的是訪客代碼，存下去整個登入就壞了（2026-12-08）。
    - 登入過期時先重跑 `node kit/demo-login.mjs <網址>`：它開的是同一個 Chrome 設定檔，使用者在那裡的登入還有效就會馬上偵測到、存好，不用再登一次。
    - 正式錄之前先跑一支只讀的小腳本試登入（例如 `record/explore/check-quote.mjs`）。
  - 錄影停止後還會收到幾格畫面：收格的程式要在停止後就不寫檔，不然寫進已刪的資料夾會報錯，腳本來不及存登入（同一個資料夾 `rec.mjs` 的 `capturing`）。
  - 要拍手機畫面（例如拍照上傳）就用手機尺寸＋觸控模式錄，`shots.json` 那段寫 `"kind": "phone", "device": "phone"`、用 cam 推近（範例 `episodes/2026-11-27-合約模組教學/record/rec.mjs` 的 `session({ phone: true })`）。
- 登入：demo 沒有一鍵登入了，先 `node kit/demo-login.mjs` 讓使用者自己登入；本機開發環境帶網址（例如 `'http://127.0.0.1:8069/web/login?db=contract_demo'`），錄影時設 `ODOO_BASE`。要用另一個帳號錄（例如師傅的手機畫面）：登入和錄影都加 `LOGIN_AS=<名稱>`（例如 `LOGIN_AS=tech3`），登入狀態另存一份、Chrome 設定檔也分開，不會蓋掉 demo 帳號的。
- 配樂音量（2026-12-09）：沒有人聲時，每首配樂預設是「原檔音量 -8 dB」，各首原檔響度差很多（technology-synthpop -5.6 LUFS，其他約 -10.5），成片整體拉到 -14 LUFS 時，大聲那首的鼓點會衝過真峰值上限。
  - 一支用好幾首時，照素材庫的 LUFS 把每首調到一樣：`gain_db` ＝ -18.5 − 原檔 LUFS。
  - `items_edit` 的 `gain_db` 是取代預設的 -8，不是再加上去：設 -5 反而比預設大聲。
  - 成片真峰值沒過，先用 `ffmpeg -v verbose -i 成片 -af ebur128=peak=true:framelog=verbose -f null -` 的 FTPK 找出是哪一秒、哪一首。
- studio：`project_create` 帶 `width: 1920, height: 1080`，套風格包 `oneclick-tutorial`；結尾 CTA 用 `project_settings` 的 `brand.cta`（text「有問題，問我們」、sub「加 LINE，一對一教你操作」；主句 7 個字以內，不然會超出卡片），不放留言關鍵字。
- 文案：`caption.md` 寫 `## YouTube 標題`、`## YouTube 說明`（含章節時間軸）、`## YouTube 標籤`、`## 置頂留言`。YouTube 章節第一個要是 0:00、每段至少 10 秒、至少 3 段，不然整個章節不會出現：開場卡（4.8 秒）不要單獨一段，併進第一章（2026-12-02）。
- 完整版（幾集接成一支）：`brief.yaml` 寫 `format: tutorial_full` 和 `parts:`，單集的 `build.py` 接各集的 `publish/screen.mp4`、前面加完整版開場卡，產生 `shots.json`、`screen.mp4.events.json`、`plan.json`（每段配樂、咻聲、YouTube 章節）；studio 每段放那一集的配樂、最後一個結尾。範例 `episodes/2026-12-02-報價系統完整教學/`（DESIGN.md 14.8）。

## 橫式品牌介紹片（放進投影片裡播，2026-12-01 起）

公司介紹這種放進投影片框裡播的影片（例如上台自我介紹），和直式短片、橫式教學片都不一樣。設計見 DESIGN.md 14.9，第一支 `episodes/2026-12-01-OneClick公司介紹25秒/`（`outline.md` 有完整分鏡、錄影環境、彩排紀錄）。

- 單集 `brief.yaml` 寫 `format: intro`；品質規格是 `brand/quality.yaml` 的 `formats.intro`（25 秒、16:9、沒有旁白和字幕、避開投影片框上的裝飾）。`brief.yaml` 的 `wipes` 寫品牌色圓圈轉場結束的秒數，自動品檢不算空白格。
- 畫面全部在一頁 HTML 時間軸排（單集的 `intro/intro.html`，用深色舞台和第三批元件），算成影片：`node kit/render-html.mjs <intro.html> <秒數> <intro.mp4>`。
- 真的系統畫面：`intro/clips.py` 把每段錄影照起點、加速、裁切、模糊切成一格格的圖（`intro/frames/`，不進 GitHub），HTML 一格格放。舊單集的錄影可以直接拿來用（模糊範圍沿用舊單集的 `shots.json`）。
- 切點對在配樂的拍子上：先看配樂 BPM（studio 的 `music`），每段長度用拍子的倍數；配樂從哪裡開始放，算到副歌剛好在最重要的段落進來。
- 音效：單集的 `intro/sfx.json` 寫每個事件的秒數和用途（轉場「咻」、錄影裡真的點擊、結果出現的「叮」），交給 studio 的 `sfx_auto`（`cues`）；自動品檢從這份檢查點擊都有點擊音。
- studio：`project_create` 帶 `width: 1920, height: 1080`，套風格包 `oneclick-intro`（3 秒結尾：logo 動畫＋品牌 slogan＋LINE 官方帳號，不放留言卡和追蹤；logo 音用 3 秒版 `lib:sfx/oc/sting-02.wav`）。HTML 算出來的影片沒有聲音，匯入前先補一條靜音音軌。studio 用檔名認素材，畫面改了要用新檔名匯入、再把舊的片段刪掉。
- 成片直接用 studio 的輸出。第一支的 `intro/assemble.sh`（前 22.2 秒換回原始畫面、只拿 studio 的結尾和聲音）是 studio 掉格修好前的暫時做法，2026-12-01 已修好（DESIGN.md 決策紀錄 2026-12-01），之後的介紹片不用再接。那支片的 studio 專案匯入的是舊版畫面，要改成不用接得先重新匯入新版 `intro.mp4`（見 `assemble.sh` 開頭）。
- 另外輸出「放進投影片的樣子」（`publish/slide-mockup.jpg`），確認大字讀得到、沒撞到投影片框上的裝飾。
- 還沒上 demo 的新功能，在本機開發環境用虛構資料的庫錄。AI 流程要多程序模式的 Odoo 才跑得動：`.claude/launch.json` 的 `intro-demo-odoo`（只給錄影庫用，macOS 要加的設定寫在第一支的 `outline.md`）。

## 情境模型（講原理的示意動畫，2026-12-24 起）

設計見 DESIGN.md 14.15。三層分開：
- **引擎**（共用）：`scene/solve.js` 推演「哪裡壞了 → 誰受影響、先後順序」，`scene/draw.js` 畫出來。沒有任何行業知識。
- **模型**（每個人自己的行業）：`models/<id>.yaml`，剪片時 Claude 建，只留在這台電腦。範例 `scene/models/`：`bath-drain`（浴室排水）、`aircon-leak`（分離式冷氣）。同一個 id 自己的優先。
- **長相**（品牌）：色票從風格包來，材質、動法、帶路的主角寫在風格包的 `scene:`。

```bash
node kit/render-scene.mjs suggest <專案 id>       # 逐字稿對得上哪個現成的模型
node kit/render-scene.mjs check <模型 id 或檔案>   # 模型有沒有寫錯；每個零件出事會怎樣
node kit/render-scene.mjs <分鏡.yaml> --frames     # 每一拍一格＋推演結果＋版面問題（約 10 秒）
node kit/render-scene.mjs <分鏡.yaml>              # 算影片（9 秒的片約 40 秒，含去背）
```

### 分鏡（`projects/<id>/scenes/<名稱>.yaml`）

```yaml
model: bath-drain
project: <專案 id>
span: [W00256, W00310]       # 動畫蓋住哪幾個字；離剪接點很近會自動貼齊
beats:                       # at 是講到的字（照逐字稿，依序往後找）
  - { at: 如果只有, fault: { trap: { block: hair } }, already: true, look: all, check: true }
  - { at: 存水彎, look: [trap], say: trap }
  - { at: 好幾處, fix: trap, fault: { main: block }, look: all, hush: true }
```

- 標籤、時間：`text` 標籤換字、`pos: [x, y]` 自己指定位置（畫面比例；先讓系統自己找，找不到再用）、`px` 字級、`alert: true/false` 強制紅色或一般色、`keep` 留到最後、`fly: false` 字不要從字幕飛出來、`flyText` 字幕上是別的寫法時、`zoom` 最多推近幾倍（預設 2.5）、`marks: false` 這一拍不要驚嘆號和勾勾
- `fault` 出事（一種狀態，或 `{ block: hair }` 帶卡住的東西：hair、sludge、dust、scale、paper、leaf）；`fix` 修好（`all` 全部）；`use` 正在用（會流水）
- `look` 鏡頭看哪裡（零件、清單、`all`）；`say` 標籤指哪個零件，字幕上同樣的字會飛過去；`go` 帶路的主角走到哪（`from` 從哪出發，沿著線走）；`check` 沒事的打勾；`hush` 收掉上一個標籤；`already` 一開場就是這樣（只有第一拍）
- `fix` 加 `over: 0.85`（秒）：慢慢修好。動手修的零件花這麼久退掉（結冰的會化、滴水），它害到的別人等它好了才跟著好
- `tool: { art, at, side, gap, dy, tilt, scale, blow }`：拿工具進來處理某個零件（吹風機、刷子、扳手），停到下一個寫 `tool` 的拍子，`tool: false` 收掉。`art` 畫在模型裡（往右畫，`tip` 是出口的座標）；`side: left`（預設）從左邊進來、`right` 從右邊；`gap` 離零件多遠；`blow` 是吹出去的顏色，不寫就不吹
- **講到「把它除掉、清掉、換掉」時，要畫出除掉什麼、怎麼除**：推近那個零件、標籤寫出名字、工具進來做，做完再拉回看結果。不要一講就直接變好（使用者 2026-12-26：「除掉什麼很不清楚」）
- **只寫原因，不寫結果**：誰會滿、誰會停由引擎推演。推演的跟他講的不一樣時，先懷疑模型接錯，不要用 `fault` 硬指定結果
- 後面的拍子才講到（`say`）的零件，它的結果會等講到那一刻才發生。`already` 的那一拍例外：一開場就全部是結果的樣子。「平常就這樣」和「後來才出事」要分兩拍寫
- `--frames` 每格左上角印第幾拍，畫面是那一拍快結束的時候，所以字幕可能已經換下一句
- 影片本身不含字幕（字幕由 studio 疊上去）；想連字幕一起看就加 `--captions`
- `person: left`（預設）、`center`、`right`，或 `false` 不放人；主軌上沒有人（螢幕錄影、整支動畫）會自動不放
- 還沒進 studio 的 AI 配音片：不寫 `project`、`span`，改 `voice: ../voice/timing.json`（要指定 `pack`；`caption_y` 是字幕高度）。只想試就用 `lines: [{ text, start, dur }]` 直接寫台詞

### 模型（`models/<id>.yaml`）

照範例寫，畫布寬約 1080，y 往下。
- `say`：逐字稿講到哪些字時會想到這個模型
- `media`：什麼東西在流。`kind`：`liquid`（往低處流，堵住會往回積）、`flow`（有方向：風、有壓力的水）、`loop`（循環：冷媒）、`power`（電）、`items`（一件一件的：訂單、貨、人）；`color` 用角色名或 `colors:` 裡自己取的名字
- `parts`：`name`、`at`、`art`（圖）；會排水的要寫 `rim`（水滿到哪個 y 會溢出來）；`outfall: true` 是出口；`breaker: true` 會跳電；`needs: all` 是每一條進來的都到齊才能做（組裝、打包；沒寫就是有一邊到就算有）；`behind`、`front` 前後圖層；`scale` 大小；`pin: [x, y]` 標籤指在圖上的哪裡（沒寫就是 `at`）；`fade: false` 停下來時不要變淡（人在等的時候用）；沒有 `art` 的是看不見的端點
- `links`：`from`、`to`（可以接在 `零件.接口`）、`via` 轉折點、`medium`、`width`、`bend` 圓角、`color`、`name`（要出現在推演裡、要貼標籤的線才取名）、`pin`（標籤指在線上的哪裡，0–1；也是堵住的地方。有名字的線，這一點會算進 `look: all`，通到畫面外的線寫小一點）、`stuff` 堵住時卡什麼；`look: stream` 沒有管子的一道水、`look: drip` 一滴一滴掉（`drops` 幾滴；都是有在流才畫）；`joints` 是單純的接頭
- 一件一件的（`items`）：零件 block、off、break、overload 時，東西會塞在它前面、越積越多；後面等不到或變慢。「顧不來、人不夠」用 `overload`，不是 `weak`（`weak` 只會讓後面變慢，前面不會塞）
- `view: [左, 上, 右, 下]`：自己指定 `look: all` 的範圍（沒寫就自動抓）
- `rules`：引擎推不出來的因果，例如「冷排風量不夠 → 結冰」。一定要寫 `why` 和 `src`：`said`（他自己講的）、`known`（查證過）、`claude`（Claude 補的，交片時會列出來請他看）
- `art`：圖庫 `scene/art.yaml` 沒有的零件自己畫（格式寫在那個檔的開頭；`ports` 接口、`mark` 驚嘆號位置、`drip` 滿出來時從哪裡滴、`tank` 會積水的地方）。`box` 要貼著圖，結冰、過熱都照它畫。顏色只寫角色名，品牌才套得上去
- `stage`：背景分區（`tile` 磁磚、`plain` 牆、`below` 地下、`slab` 樓板、`outside` 戶外、`panel` 面板）
- 狀態只有：block 堵住、leak 漏、break 斷掉、off 停掉、trip 跳掉、dirty 髒了、weak 變弱、worn 壞掉、ice 結冰、hot 過熱、overload 過載、high 水位過高（有 `tank` 的零件水位升到 `top`）、dye 染色（水慢慢變成模型 `colors.dye` 的顏色，滴墨水測漏用；要染到下游就寫規則）（推演出來的：overflow 滿出來、gurgle 排不掉、starved 沒東西來、pile 塞住堆積）

### 長相（風格包的 `scene:`，可以不寫）

```yaml
scene:
  finish: paper      # flat 平面、paper 紙雕、blueprint 藍圖
  motion: heavy      # liquid 水感、snap 俐落、grow 生長、heavy 有重量
  tone: dark         # dark、light
  colors: { alert: "#FF7A59" }
  guide: { box: [0, 0, 100, 120], paths: [{ d: "M50 0 …Z", fill: accent }] }   # 帶路的主角，從 logo 的圖形來
```

沒寫就照品牌名固定挑一種：同一個品牌每次一樣，不同品牌不一樣。

## 照片運鏡（口播插照片，2026-12-27 起）

口播講到合照、現場時插照片，用這個算成影片再放進 studio。講到誰只亮誰、同一張照片不會連續用一樣的構圖、盡量不拍到路人（規則和門檻在 DESIGN.md 14.22）。

```bash
node kit/render-photo.mjs look <照片>            # 照片裡有誰（編號、臉、畫面裡的字）
node kit/render-photo.mjs <分鏡.yaml> --frames   # 先看一張總表，檢查構圖
node kit/render-photo.mjs <分鏡.yaml> [段落…]    # 算影片，旁邊留一份 .photo.json（取景、路人、名牌位置）
```

分鏡放在 `projects/<id>/scenes/photos.yaml`：

```yaml
project: <專案 id>
people:
  group.jpg: [小華, 小明, null]        # 照片裡的人由左到右；不認識的寫 null，當成路人
shots:
  - id: hua
    photo: group.jpg
    span: [W00037, W00043]             # 蓋住哪幾個字；沒有對應的話就寫 seconds: 3
    beats: [{ at: W00037, light: 小華 }]   # 講到這個字時只亮誰；all 是全部亮
  - id: all
    photo: group.jpg
    span: [W00048, W00055]
    fit: whole                         # 整張都要看得到（合照）
    beats: [{ at: W00050, snap: true, light: all }]   # snap：對焦框＋按快門
  - { id: place, photo: venue.jpg, span: [W00060, W00066], show: [招牌上的字] }   # show：這個範圍一定要拍到
```

- 運鏡（`move`：push／pull／pan）、取景範圍（`window`）不寫就自動選。
- 印出避不開路人的提醒時，交片要告訴使用者。
- 名牌的位置讀 `.photo.json` 的 `labels`（頭頂中間），不要自己猜。

## 固定片尾（每個品牌一款，2026-12-25 起）

設計、規則見 DESIGN.md 14.17。片尾由 studio 畫，寫在風格包的 `ending:`，這裡沒有要另外算的東西。

```yaml
ending:
  act: stamp            # stay stamp shutter neon fill card note chat；dot 是 OneClick 專屬、own 是自己寫的 ending.js
  seconds: 5
  say: 修好才收錢          # 固定的一句話
  ask: 留言「{keyword}」    # 行動；沒寫就放 LINE 官方帳號
  sub: 拍照傳來，先幫你看     # 小字，單支片可以換
  line: "@xxx"
  fallback: card        # stay 才要：這支片沒有人時改用哪一款
  locked: 2026-12-25    # 選定的日期和指紋由 ending 工具寫，不要手動改
  seal: "…"
```

- 選片尾：studio 的 `ending` 工具，`suggest`（用真的 logo 做三款）→ 使用者選 → `pick`。之後要改就再 `pick` 一次；手動改 `ending:` 會被品檢擋下來（指紋對不上）。
- 單支片只能改留言關鍵字和小字：`project_settings` 的 `brand.cta`，或編輯台「風格」分頁的「片尾」。
- `qa.py`、`review_cut.py` 會拿成品最後的畫面和品牌選定的那一款比。
- 替手機上的品牌做專屬片尾（在 Claude Code，不用裝 studio）：說明 `.claude/skills/my-ending/`，寫法和檢查 `kit/ending/README.md`、`kit/render-ending.mjs`。
- 專屬片尾（`act: own`）：`packs/<代號>/ending.js` 回傳 `{ draw(t) }`，照原本的影片搬進來時跑 `cd studio && npx tsx test/ending-own.ts <代號> <原本的影片> <輸出資料夾>` 一格一格比。
