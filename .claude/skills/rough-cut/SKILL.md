---
name: rough-cut
description: 直式短影音粗剪：匯入、轉錄、剪 NG 與贅詞、去停頓、挑開頭 hook 與字卡、整理字幕、放爆字、配樂與音效、做封面，過自動品檢和審片 Agent，最後請使用者在編輯台審片。使用者說「剪這支」「幫我粗剪」或給了影片路徑時使用。
argument-hint: <影片路徑或專案 id> [專案名稱]
---

# 直式短影音粗剪

輸入：$ARGUMENTS

先讀 `brand/style.yaml`（pacing、shorts）和 `brand/lessons.md`（使用者過去修正的規律，照著做）。全程用 `studio` MCP 工具，用句子／字 ID 指定位置，不要自己算時間碼。

## 1. 準備

- 在雲端電腦（手機的 Claude Code）：先跑 `studio/bin/cloud-setup`。看不到 `studio` 工具就在 `studio/` 用 `npx tsx test/mcp-call.ts <工具> '<JSON>'`，參數一樣。使用者傳的影片在 `~/.claude/uploads/`。人像去背不能用，成片用傳檔案的工具交給他。
- 給的是影片路徑：`project_create`（名稱用使用者給的，沒給就用檔名），再 `media_import`。
- 給的是專案 id：`project_summary`。若版本比上次多了使用者的變更，先 `history`（action: changes）看他改了什麼，**不要覆蓋**。
- 素材是橫式（螢幕錄影、Podcast、橫拍）時，用 `project_settings` 的 layout 設成框式版型（例如 {aspect: "4:3", background: "blur"}）：上方常駐標題、中間畫面、下方字幕；字幕和標題會自動移到框外。不要直接裁切填滿（會切掉重點）。

- **品牌**：新專案用 `pack` 套用這台電腦的預設風格包：`brand/local.yaml` 的 `default_pack`（`/getting-started` 設的）；沒有這個檔就是還沒設品牌：先做 `/getting-started` 第 3 步，建好再剪，不要拿 OneClick 的來用。使用者指定了別的風格包就用他指定的；框式版型的背景用 `background: "brand"`。使用者說不要 logo 或片尾時，用 `project_settings` 的 brand 關掉。
- **片尾**：品牌固定的那一款會自動接上，不用做、不用問（DESIGN.md 14.17）。`ending` 的 show（project）看這支片能改什麼：有留言關鍵字的，從內容挑兩三個字填 `brand.cta.keyword`。顯示「還沒選」時先用一般的結尾卡剪完，交片時提一句可以用他的 logo 做三款片尾來選，不要中途問。

## 2. 轉錄並校字

- `transcribe`。完成後用 `transcript_get` 讀**句子層級**。
- 發現專有名詞錯字時，告訴使用者，並建議加進 `brand/glossary.yaml` 的 corrections（下次自動修正）。不要為了錯字重新轉錄。

## 3. 剪 NG 和贅詞（這是你的主要判斷）

- **NG 重講**：同一句講了不只一次，保留最後一次完整、流暢的，前面的剪掉。看不出差異時才用 `transcript_get`（words: true）看字層級。
- **贅詞**：`find_fillers` 只是候選，要看語意。「句子開頭的贅字」是量過邊界的，逐個判斷，沒有意思就剪。「那個人」的「那個」不是贅詞；句尾的「啊」常是語氣，保留。
- 一次 `cut` 把所有要剪的 ID 一起送出。

## 4. 去停頓

- `remove_silence`，用專案預設值即可。
- 螢幕錄影、軟體操作：只剪句子之間的停頓（max_gap_ms 500–600），句子裡的短停頓剪掉會讓游標、數字動畫跳格；並用 `effects_edit` 關掉 jump_zoom（畫面不是人，交替推近只會晃）。
- 系統演示（真實操作）：沒講話但畫面在操作的空檔（點選、讀取）不要剪掉，用 `clip_edit` split 出來再 speed 3–4 倍；區域放大要等畫面真的出現那個區塊再推近（看 preview_frame 確認）。

## 5. 開頭 hook（前 3 秒）

- 從逐字稿挑 2–3 句最能讓人停下來的候選（結論、數字、反差、問句），列給使用者選。
- 使用者選了之後：用 `clip_edit`（split）把那句切成獨立片段，再用 `clip_edit`（move, to: 0）移到最前面。原位置要不要保留，問使用者。
- **hook 字卡**：把 hook 濃縮成兩行、每行 7 個字以內（用 `\n` 換行，數字用阿拉伯數字，重點詞用【】包起來變色），不要給 scale 縮小（字級要是字幕的 1.3 倍以上，系統會自動放大），放在標題字卡軌：沒有就先 `track_edit` add role: title，再 `items_edit` add { track, at: "start", text, template: "hook", duration_ms: 2500 }。

## 6. 檢查

- `project_summary` 看長度是否在目標區間（style.yaml 的 `shorts.target_seconds`）。太長時，提出可以再剪的句子，讓使用者決定。
- 使用者有說要發哪個平台時，用 `project_settings` 的 platform 設定（決定安全區）；沒說就維持全部平台。
- `project_summary` 出現「⚠ 版面」時要處理：沒有指定位置的字卡、爆字系統會自動移開，列出來的是移不開或有 pos 的。用 `items_edit` 調整 pos（或拿掉 pos 讓系統自動排）、縮短長度，或縮小 scale，直到沒有問題；使用者手動放的位置先問過再動。對比問題（字和背景分不開）：換有描邊或底框的花字（`text_styles` 查），或強調方式改 marker。
- `preview_strip`（n: 6）看一次整支片的構圖和節奏。只看這一張，不要逐格看。
- 結尾：最後一句後面不要留長停頓（短影音會自動重播）。

## 7. 字幕

字幕會依逐字稿和時間軸自動產生（樣式、字級、位置在 `brand/style.yaml` 的 captions），剪輯改了會自動跟著變。

- 直式口播、知識型影片用 `captions_edit` 的 style: smart（隨內容變化）；風格包已經寫了就不用再設。怎麼指定演法、規則、產業調性都在 `brand/captions.md`，**先讀再做**，不用問使用者。太小或太大用 scale 調整。
- 使用者說字幕要安靜、簡單，就用 style: bold（整句一次出現、字大）；背景很花看不清楚時加 box: true。

- `captions_get` 看每一頁。
- **錯字**：用 `captions_edit` 的 text 修正（範圍時第一個字換成新文字、其餘隱藏）。字幕照他講的寫，只有贅字、口誤可以藏，其他的字不要拿掉。同一個錯字以後還會出現的話，建議使用者加進 `brand/glossary.yaml`。
- **演法**（smart）：錯字、剪接都定了，用 `direct` 一次指定整支。約七成的頁平講。
- **強調字**（其他樣式）：每頁最多 1 個，挑數字、結論、關鍵名詞；整支片不要超過三分之一的頁有強調。
- **字不能重疊**：字幕、字卡、爆字、徽章、插入畫面裡的字，任何兩樣都不能疊。`captions_get` 或 `project_summary` 說有重疊就馬上改，不要留到品檢。
- **斷頁怪怪的**（例如一頁只有一兩個字，或把詞拆開）：用 break: before／join 調整。
- 用 `preview_frame` 抽看 1–2 頁確認字幕位置和強調色，不要每頁都看。

## 8. 畫面特效

- **跳剪推近是自動的**：同一段素材被剪開的地方會交替 1.0／1.12 倍，藏住跳接。`effects_get` 看哪些片段推近了。推近後臉被裁掉、或構圖怪怪的片段，用 `effects_edit` 的 clip_zoom 改成 1（或其他倍率）。
- **爆字**：用 `effects_edit` 的 add_pops 加在最有記憶點的地方，例如 hook 那句的關鍵詞、數字、結論、反差。
  - 數量不超過 `effects_get` 顯示的建議上限（預設每 10 秒 1 個），寧缺勿濫。
  - 文字要短（2–6 個字）。原文太長時，用 text 改寫成精簡版。
  - 爆字的字通常也設成字幕強調字，視覺會一致。
  - 字幕是 smart 時通常不用爆字，也不放和演法內容一樣的字卡（「第 1 點」「先關水！」）：同一句話會出現兩次，還會疊在一起。
- **組合技**：`recipe`（list）看目前可用的組合技（例如 emphasis：爆字＋強調＋低音；chapter：甩鏡轉場＋咻＋標題字卡）。同一個效果要套好幾處時，用 `recipe`（apply, word）一次完成，比分別呼叫省額度，也能一鍵復原。
- **開頭大字、字卡、爆字的特效**：意思對得上才加 `fx`（碎裂、砸裂…，選法在 `brand/captions.md`「字的特效」），和字幕的合起來一支片最多 3 次。
- 專案套用了風格包時（`project_summary` 會顯示），組合技和音效會跟著風格包換。
- **區域放大**（螢幕錄影、軟體教學、簡報）：講到某個按鈕、選單、數字時，用 `effects_edit` 的 add_focus（word、x、y、zoom）推近過去，講完自動拉回。先用 `preview_frame` 看那一格決定 x、y（框式版型時是框裡畫面的比例），倍率 1.5–2.5 最常用；同一段不要連續放大太多次。
- **慢慢推近**：整支片最重要的那一句（結論、最想讓人記住的），用 add_focus 帶 `push: true`，整句 1.02 → 1.10 慢慢靠近臉。通常一支片一句，不要和轉場、插入畫面同一句。
- **插照片**：有講到人、合照、現場，而使用者給了照片時，用 `kit/render-photo.mjs`（`kit/README.md`「照片運鏡」）：講到誰只亮誰，同一張照片再出現會換構圖。它說避不開路人時，交片要講。
- 用 `preview_strip` 看一次爆字前後幾格，確認大字和字幕沒有重疊、推近後構圖還好。

- **常駐標題**：口播、知識型影片在 hook 定案後加一個 template: headline 的文字項目（at: start、end: end），兩行內、用 `\n` 換行，關鍵字用【】包起來變色，例如「用 Claude【10 分鐘】\n剪好一支短影音」。
- **花字與動畫**：`text_styles` 看可用的樣式和動畫。字卡預設用範本的樣子；風格包或使用者沒指定時，同一支片花字最多 2–3 種（例如標題 gradient、小標籤 news），不要每張都不同。重點字卡可以用 `items_edit` 的 style（例如 neon、depth、bubble）和 anim（例如 { in: "drop" }、{ in: "typewriter" }、{ loop: "breathe" }）；循環動畫只用在停留比較久的字卡。字幕的強調方式用 `captions_edit` 的 emphasis（口播大字幕常用 marker 或 pop）。爆字可以用 add_pops 的 style（例如 depth）。
- **字卡位置**：hook 字卡、標題字卡預設用範本位置。會擋到臉或和爆字重疊時，用 `items_edit` 的 pos（中心點，畫面比例，例如 {x:0.5,y:0.22}）移開，必要時 scale 縮小；要留在 style.yaml 的安全區內。

### 示意動畫（影片有講「怎麼運作、為什麼會這樣」才做）

使用者不用另外開口，也不用學新的指令；做得出來就放進粗剪，讓他直接看成果。三條規則：
- **不適合就不做**：沒講到原理或流程（開箱、日常、純推薦）就跳過這一節，不硬塞。一支片 1–2 段、每段 4–12 秒就夠。
- **一支片最多問一題**：只有不問就會把原理講錯時才問，而且附上你的預設答案，他不回也能往下做。長相、角度、零件怎麼畫都不要問，自己選一個；他說「換一個」再換。
- **做過的自動沿用**：先用現成的模型，不要每支重做。

做法（格式都在 `kit/README.md`「情境模型」）。字幕校完、剪接都定了再做，因為動畫的時間跟著字走：
1. `node kit/render-scene.mjs suggest <專案 id>` 看有沒有對得上的模型。有就用；差一點就把它複製到 `models/` 改。
2. 沒有就照 `kit/scene/models/` 的範例寫 `models/<id>.yaml`，把零件怎麼連寫清楚。資料從逐字稿和畫面來（要看他現場長怎樣就用 `preview_frame`）；他沒講、你補的因果，`rules` 寫 `src: claude`。不確定對不對就去查，查證過寫 `known`。`check` 過了才往下。
3. 寫 `projects/<id>/scenes/<名稱>.yaml`，`--frames` 看圖：對照「推演」和他講的是不是同一件事，把 ✗ 修完，看標籤、鏡頭、人的位置。
4. 算影片，照它最後印的做：`media_import`（append: false）→ `items_edit` 放 role: broll 的軌（沒有就 `track_edit` 加）→ `sfx_auto` 帶 `cues`、`kinds: ["cue"]`。
5. 動畫蓋住的地方不要再放爆字、區域放大。之後又改了那一段的剪接，要重算換上去。

## 9. 音樂與音效

- **BGM**：使用者給了音樂檔（或要用某支影片的聲音）時，用 `music` 的 import（會放到背景音樂軌、長度跟著影片）；沒給就用 `library`（search, category: music）挑一首符合語氣的，`track_edit` 加 role: bgm 軌，`items_edit` add { track, at: "start", end: "end", src }。音量、淡入淡出、說話時自動壓低都有預設值，不用另外設。
- **用哪一段**：歌比影片長很多時，`music`（不帶參數）看建議段落，通常用 section: 1（副歌進來或最熱鬧的段落）；使用者指定了就用 from_ms。告訴使用者可以在編輯台雙擊音樂打開「剪輯音樂」自己挑。
- 不要從 IG、TikTok 網址下載音樂；使用者要用平台熱門音樂時，說明要在 App 裡加。
- **音效**：爆字用「啵」或「碰」、hook 字卡用「咻」。`library` 搜尋 category: sfx，放在 role: sfx 軌，at 用爆字的第一個字 ID；系統會自動依打點對齊。每分鐘不超過 6 個。
- 使用者營利的話，只用 `library` 顯示可商用的素材（commercial_only: true）。
- **卡點**（有 BGM 時）：`beats` 查 BPM 和可靠度（2 以下代表節奏不明顯，不要做卡點）。音效、字卡、爆字都放好之後，`beats` 的 align 一次對齊到最近的拍點（300 毫秒內，常駐標題、BGM、配音不動）；結尾用 bgm_end：音樂比影片長很多且有明顯結尾時用 song_end，否則用 downbeat。節奏感強的影片（開箱、清單、轉場多）可以加 add_effects，例如每小節 pulse（推近彈一下）；閃白、震動只用在高潮段落（word 指定範圍）。口播主軌的切點不要為了拍子移動。

## 10. 封面

- 先看風格包有沒有 `cover:`（`packs/<id>/pack.yaml`）。有就照那個品牌固定的首圖版型做：寫單集的 `cover.json`，跑 `node kit/render-cover.mjs`（規則在 `brand/cover.md`「客戶品牌」），放到單集的 `publish/cover.png`，不用下面的 `cover` 工具。
- 沒有的話用 `cover`：at 選 hook 那句或表情最好的畫面，title 用 hook 字卡的文字，關鍵字用【】包起來變成強調色。
- 回報封面預覽圖給使用者看。

## 11. 審片（交給使用者之前）

任何品牌都一樣，標準是 `brand/quality.yaml` 的 `general`，不用建單集資料夾。

1. `render`（quality: preview），等它完成。
2. 自動品檢＋抽圖（約半分鐘）：
   ```bash
   uv run --project kit python kit/review_cut.py <專案 id>
   ```
   - ✗ 一定要修好，重新 render 預覽版再跑，直到通過。
   - ⚠ 逐項看：是問題就修；是刻意的（例如閃白卡點），在 `projects/<id>/qa/waivers.yaml` 寫一行 `"<提醒裡的幾個字>": <理由>`。長度超過理想秒數不用自己硬剪，列出可以剪的句子讓使用者決定。
3. 品檢通過後，叫 `video-reviewer` Agent 看一次，只給它專案資料夾 `projects/<id>/`，不要告訴它你覺得哪裡好。結果在 `projects/<id>/qa/review.md`。
4. 不通過就照它寫的改，再從第 1 步跑一次。**最多兩輪**；還是不過就停，把剩下的問題照實告訴使用者。通過的話不用為了「可以更好」再跑一次 Agent，順手能改的改掉就好。
   - 使用者改過的地方（`by: you`）Agent 有意見時，不要自己改，列給使用者決定。

5. 都通過了，**交片之前先在背景開始輸出成品**：`render`（quality: full, ahead: true），不用等它完成就回報使用者。使用者看片的時候電腦就在算；他一改專案，系統會自動取消，不用你處理。授權檢查沒過就不會開始，照訊息先處理授權。

使用者說「不用審」「先給我看」就跳過 Agent（省額度），自動品檢還是要跑。

## 12. 交給使用者

用幾句話回報：

- 原長度 → 現在長度
- 剪了什麼（NG 幾處、贅詞幾處、停頓幾秒）
- hook 候選
- 字幕：幾頁、改了哪些錯字、強調了哪些字
- 特效：推近了幾段、爆字放在哪裡、卡點（BPM、對齊了幾個、卡點特效）
- 字卡、音樂、音效、封面
- 示意動畫：放在哪裡、講什麼。算圖時列出「他沒講過、Claude 補的」那幾點，逐條列給他確認；他自己講的不用再問
- 審片結果：品檢過了沒、Agent 給幾分、改了哪些；還沒解決的問題和要請他特別聽、看的地方
- 編輯台網址（在 `project_summary` 裡），請使用者在那裡審片、手動微調

使用者說可以了，再 `render`（quality: full）：背景那份還在跑就會接手，跑完了就沿用片段很快收尾。不含配樂的版本使用者有說要才做（`clean: true`）。然後對成品再跑一次 `kit/review_cut.py`（只跑自動品檢，不用再叫 Agent；加 `--no-sheets` 比較快）。有 ✗ 就修好重新輸出，不要把沒過的成品交出去。

輸出後提醒使用者：如果在編輯台改了不少地方，可以說「/retro」讓 Claude 學起來，下一支會更接近他的習慣。
