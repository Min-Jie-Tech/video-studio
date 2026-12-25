---
name: talking-head
description: 做一支 OneClick 真人出鏡短片（直式 1080×1920，FB、IG、Threads、TikTok）：寫稿＋提詞示意影片 → 使用者錄影 → studio 剪人物 → 合成版型（開場大字、以前 vs 現在對照卡、系統畫面卡片、動畫元件、去背特效）→ studio 上字幕、配樂、音效、結尾 → 文案、首圖 → 使用者審片。使用者說「真人片」「我自己出鏡」「我錄了一段幫我剪」或給了真人錄影時使用。
argument-hint: <題目，或真人錄影的路徑>
---

# OneClick 真人出鏡短片

輸入：$ARGUMENTS

設計和決策在 DESIGN.md 14.6（真人出鏡模板）、14.7（品牌設計系統）；工具說明在 `kit/README.md`。第一支測試片是 `episodes/2026-11-23-真人測試-派工照片/`（`talk.json`、`talk-fx-demo.json` 是版型設定的例子）。

開工前讀 `brand/style.yaml`、`brand/glossary.yaml`、`brand/lessons.md`。標 ⏸ 的地方要等使用者。

## 0. 判斷從哪裡開始

- 開單集：`uv run --project kit python kit/episode.py new <題目> --format talking`（品質規格套 `brand/quality.yaml` 的 `formats.talking`：沒有配音、字幕來自現場講的話、沒有螢幕點擊）。
- 給的是**題目**：從 1 開始（寫稿）。
- 給的是**使用者自己錄好的影片**（不照稿子也可以）：從 3 開始；先轉錄看他講了什麼，再決定版型。

單集資料夾用 `episodes/<日期>-<題目>/`；原始錄影複製到 `footage/`，原檔不要動。

## 1. 稿子＋提詞示意影片 ⏸

- 稿子照 CLAUDE.md 的寫法：跟一個人講話、叫「老闆」、短句、第一句就丟痛點。講起來 30–40 秒，加 4.5 秒 logo 結尾。
- 每句寫成 `<單集>/talk.cue.json`：`text`（台詞）、`action`（動作）、`hand`（手掌、手指怎麼擺，每句都要寫）、`face`、`gesture`。可用的 `face`、`gesture` 寫在 `kit/cue/cue.html` 開頭，缺的動作加進模板。
- 算提詞示意影片：`node kit/render-cue.mjs <單集>/talk.cue.json <單集>/talk-cue.mp4`。沒有聲音、1920×1200，中間 x 700–1220 留給手機（使用者把手機放在筆電正中間錄）。
- 給使用者：稿子（`talk.md`，含每句「畫面會怎麼排」）＋提詞示意影片＋錄影清單（手機直拍、眼睛高度、頭在畫面上方三分之一、左右留空、安靜、先錄 5 秒底噪）。

## 2. 使用者錄影 ⏸

等使用者 AirDrop 錄影過來。錄影是他本人，Claude 不能代替。

## 3. studio 專案 A：剪人物

1. `project_create`（`<日期>-<題目>`）→ `media_import` 錄影 → `transcribe`。
2. 剪掉講錯、重講只留最後一次、贅詞；`remove_silence`（max_gap 200 ms 左右，節奏要快）。
3. `pack` 套 `oneclick-bright`（調色、字幕樣式）；跳剪交替推近保持開啟。
4. **關字幕、關結尾**（`captions_edit` enabled false；`project_settings` brand.outro false），`render` full。
5. 成片複製到 `<單集>/publish/person.mp4`。

## 4. 版型合成

- 用 `captions_get` 看每句在成片裡的秒數，寫 `<單集>/talk.json` 的段落：
  - `hook`：開場大字（`title`，兩行用 `\n`，第二行主色）
  - `compare`：以前 vs 現在對照卡（左小卡「以前的做法」動畫、右大卡人物；`beats` 是三句的開始秒數＋結束）
  - `card`：系統畫面卡片和人物並排（系統畫面在人物手指的那邊 `side`；`clip` 指到真的系統錄影和裁切範圍）
  - `full`：人物滿版
  - 任何段落可以加 `widgets`（動畫元件：功能清單、排行、數字成長、圓環進度、通知疊加、以前 vs 現在滑桿、動態大標、追蹤卡、留言框…，見 `kit/talk/talk.html` 開頭）
  - 人物滿版的段落可以加 `fx`（去背特效：背後大字、光芒、動漫衝擊、霓虹描邊、分身、殘影、定格介紹，見 `kit/talk/fx.js`）
- 系統畫面要用真的錄影（CLAUDE.md 規則）；沒有就先錄 demo 系統，或問使用者。
- 合成：`node kit/render-talk.mjs <單集>/talk.json` → `publish/talk.mp4`（有原音）和 `publish/talk.mp4.events.json`（音效事件表）。測試時可以在 `talk.json` 加 `until: 秒數` 只算前面。
- 關卡：抽格看每個段落（`ffmpeg -vf select`），確認卡片沒蓋到臉、字幕位置（y 0.66）在卡片下面、安全區內。

## 5. studio 專案 B：成片

1. `project_create`（`<日期>-<題目>-成片`）→ `media_import` `talk.mp4` → `transcribe`。
2. `pack` 套 `oneclick-bright`，**關跳剪推近、不調色**（專案 A 已經做過）、`max_gap_ms` 5000（不剪停頓）、不放角落 logo。
3. 字幕修錯字，照 `brand/captions.md` 用 `direct` 指定演法（風格包已經是 style: smart）。版型裡已經有的大字、卡片上的字，字幕不要再演一次；字不能重疊。
4. 示意動畫：他有講到「怎麼運作、為什麼會這樣」的句子才做，規則和做法同 `/rough-cut` 第 8 節「示意動畫」（一支片最多問一題、不適合就不做、做過的沿用）。只放在 `full`（人物滿版）的段落上，對照卡和系統畫面卡片的段落不放；系統功能一律用真的系統畫面，不用示意動畫代替。
5. 配樂：`library` 找輕快流行、律動嘻哈、科技感的曲子，跟最近 3 支不同；`music` 選段落。
6. 音效：`node kit/talk-sfx.mjs <單集> <成片專案>` 先看計畫，沒問題加 `--apply`（它讀音效事件表、交給 studio 的 `sfx_auto` cues）；字幕演法的音效另外用 `sfx_auto` 帶 `kinds: ["act"]`。結果、重點時刻再手動補「叮」（成功）或上升音。
7. 結尾 CTA 關鍵字：`project_settings` 的 `brand.cta.keyword`；logo 音會自動帶。片尾是品牌固定的那一款（DESIGN.md 14.17），不要改樣子。
8. `render` full → 複製到 `<單集>/publish/final.mp4`。使用者要無配樂版才加 `clean: true`，複製到 `final-clean.mp4`。修改後再輸出只會重算有變的片段（DESIGN.md 14.18）。

## 6. 自動品檢

`uv run --project kit python kit/qa.py <單集>`（`brief.yaml` 要有 `format: talking`、`cta_keyword`；`episode.yaml` 的 `project` 是成片專案）。全部通過才往下；音量對人聲用剪好的人物影片當基準。

## 7. 文案、首圖、審片 ⏸

- `caption.md`（規則 `brand/caption.md`，檢查 `kit/lint_caption.py`）、`cover.json` → `node kit/render-cover.mjs`。
- 給使用者成片和要特別聽、看的地方；使用者改了很多，結束後建議 `/retro`。
