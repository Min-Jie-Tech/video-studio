# 本機產生音效（sfx-local/）

品牌音效包（`library/sfx/oc/`）從免費素材庫找不到的音（logo 音、上升音），在這台 Mac 上用 AI 產生。研究和選擇的理由在 `reports/短影音音效工具研究.md`，決策在 DESIGN.md 決策紀錄（2026-11-23）。

- 模型：Stable Audio 3 Small SFX 的 MLX 版（Hugging Face `mlx-community/stable-audio-3-small-sfx`，約 3.5 GB，第一次跑時自動下載到 Hugging Face 快取，不在專案裡）。
- 授權：Stability AI Community License，年營收 100 萬美元以下可以商用（OneClick 符合，2026-11-23 使用者確認）；文字編碼器是 Google 的 T5Gemma（Gemma 使用條款）。產生的音效歸我們，匯入素材庫時授權記「自製」，並在 `generator` 記模型、提示、種子、日期。營收超過門檻要改用 Stability 企業授權或別的來源。
- 不付費的雲端工具（ElevenLabs）使用者決定不用。

## 用法

```bash
uv sync --project sfx-local
uv run --project sfx-local python sfx-local/generate.py sfx-local/prompts.json sfx-local/out
```

`prompts.json` 每一筆是一個提示：`role`（用途，和 `brand/motion.yaml` 的 sfx_roles 一樣）、`name`、`prompt`（英文描述）、`duration`（秒）、`seeds`（種子，一個種子一個候選）。同一個提示和種子會產生同一個聲音，可以重做。

輸出在 `sfx-local/out/`（不進 GitHub），附 `manifest.json`。挑中的照 `library/sfx/oc/` 的做法處理（去頭尾靜音、高通 150 Hz、單聲道、峰值 -6 dBFS）再匯入素材庫。

## logo 音（sting.py）

AI 直接產生的 logo 音對不上 logo 動畫，使用者也覺得不夠科技感（2026-11-23）。`sting.py` 照結尾 logo 動畫的每個動作分層合成：點一下（品牌音效包的點擊音）→ 漣漪（亮的掃頻＋空氣聲）→ 圓點彈上去（往上滑的電子音）→ 八個字母（往上的晶亮撥弦）→ 收一個和弦；可以再疊一層 AI 產生的亮光（`--shimmer`）。動畫時間改了（`studio/src/remotion/Brand.tsx` 的 `LogoOutro`），這裡的格數也要跟著改。

```bash
uv run --project sfx-local python sfx-local/sting.py sfx-local/out/logo.wav --palette bright
```

## 寫提示的方向

- 使用者喜歡有活力的流行、帶爵士味的嘻哈、科技感；不要卡通搞笑、烏克麗麗、lofi、木吉他。
- 招牌音（logo 音、成功叮）要每集一樣，挑定之後就固定那個檔，不要每集重新產生。
