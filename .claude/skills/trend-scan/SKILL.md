---
name: trend-scan
description: 分析使用者提供的參考短影音（本機檔案），歸納剪接節奏、字幕樣式、響度、音效密度等共同特徵，草擬一個新的風格包 packs/<名稱>/pack.yaml，並列出缺少的素材。使用者說「最近流行什麼風格」「照這幾支的感覺做一個風格」「分析這些爆紅影片」時使用。
argument-hint: <影片路徑或資料夾> [風格包名稱]
---

# 參考影片 → 風格包

輸入：$ARGUMENTS

只分析使用者**自己提供的本機檔案**。不要下載平台上的影片；使用者沒給檔案就請他先存幾支到本機（3–5 支同類型的最好）。

## 1. 逐支分析

- 給的是資料夾：列出裡面的影片，跟使用者確認要分析哪幾支。
- 每支呼叫 `analyze_reference`（path）。結果會附縮圖總表，**一定要看**：數據之外的風格（字幕有沒有底框、配色、貼圖、構圖、轉場）只能從畫面判斷。
- 單支報告存在 `references/<檔名>/report.md`，不用重貼全文，摘重點就好。

## 2. 找共同點

把幾支的數字並排比較，只採用**多數影片一致**的特徵：

| 觀察 | 對應到風格包（覆蓋 brand/style.yaml 的同名設定） |
|---|---|
| 每 10 秒跳動次數多、每段 < 2 秒 | `effects.jump_zoom`（scales 拉大，例如 [1.0, 1.18]；min_clip_ms 調小）、`pacing.max_gap_ms` 調小 |
| 第一次跳動很早（< 1.5 秒） | 在 description 寫「開頭 1 秒內要有變化」，並建議 hook 字卡 |
| 字幕高度、字高、一行字數 | `captions.position_y`、`captions.size`、`captions.max_chars_per_line` |
| 字幕整句出現 vs 逐字跳 | `captions.style`（static／karaoke／word_pop），看縮圖總表判斷 |
| 字幕強調色、描邊、底框 | `captions.highlight.color`、`captions.stroke`（從縮圖判斷顏色） |
| 中上方有大字 | `effects.pop`（size、position_y、color）；多支都有才加 |
| 頂端常駐標題 | `text_templates.hook`／`title` 的位置和大小 |
| 聲音起伏密、安靜時間少 | 建議配 BGM、`audio.sfx_auto.max_per_minute` 調高 |
| 語速快（每秒 > 5 字） | 在 description 註明節奏快，`pacing.pad_tail_ms` 可以調小 |
| 響度 | 平台會統一響度，輸出一律維持 −14 LUFS，不用跟 |

數字差很多（例如一支 0.8 秒一刀、一支 4 秒一刀）就不要硬平均，告訴使用者這幾支其實是不同風格，問要跟哪一種。

## 3. 草擬風格包

寫成 `packs/<名稱>/pack.yaml`（名稱用英數和連字號，例如 `2026-11-fast-talk`），格式照 `packs/2026-q4-kinetic/pack.yaml`：

```yaml
pack:
  name: 2026 11 月 快講
  description: 一句話說明風格與適用的內容；附上分析了哪幾支、主要數據
  era: 2026-11
captions: { style: static, size: 84, position_y: 0.62, highlight: { color: "#00E5FF" } }
effects:
  jump_zoom: { scales: [1.0, 1.18], min_clip_ms: 300 }
sfx_palette:
  emphasis: [lib:sfx/pop.wav]
recipes:
  emphasis: { description: …, steps: [ … ] }
```

- 只寫和 `brand/style.yaml` **不一樣**的設定，其他沿用。
- `sfx_palette`、recipes 只能引用素材庫裡**真的存在**的素材（用 `library` 搜尋確認）。

## 4. 列出缺少的素材

風格需要但素材庫沒有的（例如某種轉場音效、特定字型、貼圖），列成清單：用途、建議的關鍵字、要找可商用的授權。**不要自己下載**；使用者找到後用 `library` 匯入並記錄授權。

## 5. 確認後套用

先把 pack.yaml 內容和缺少的素材給使用者看，同意才寫檔。寫好後可以建議：找一支已剪好的專案用 `pack`（apply）試套，`preview_frame` 看效果；不滿意就 `pack`（apply, pack: null）還原。
