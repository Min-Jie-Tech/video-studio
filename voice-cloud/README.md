# 雲端配音試聽（Azure、Google）

使用者決定旁白改用雲端 AI 配音（2026-11-13），先比較 Azure 與 Google 的台灣中文語音。只有旁白文字會送出去。

## 要比較的語音

| 組 | 內容 | 狀態 |
|---|---|---|
| Azure | 台灣中文（zh-TW）語音，例如曉臻、曉雨（女）、雲哲（男） | 正式版 |
| Google 一般 | 台灣中文（cmn-TW）的 Standard／WaveNet 語音 | 正式版，比較舊的技術 |
| Google Gemini | Gemini 語音念台灣華語（cmn-tw），可以用一句話指定語氣 | 預覽版 |

Google 較新的 Chirp 3 HD 語音目前沒有台灣華語，所以改試 Gemini。

## 1. Azure（約 5 分鐘）

1. 到 https://portal.azure.com 用 Microsoft 帳號登入（新帳號要綁信用卡驗證）。
2. 上方搜尋「Speech」或「語音服務」→ 建立：
   - 資源群組：新建一個，例如 `oneclick-voice`
   - 區域：**East Asia**
   - 定價層：**Free F0**（每月 50 萬字免費，不會扣款）
3. 建好後進資源頁，左側「金鑰和端點」→ 複製「金鑰 1」。
4. 把 `keys.example.env` 複製成 `keys.env`，填 `AZURE_SPEECH_KEY`（區域維持 `eastasia`）。

## 2. Google（約 10 分鐘）

1. 到 https://console.cloud.google.com 選一個專案（或新建），確認左側「帳單」有連結帳單帳戶。
2. 「API 和服務 → 程式庫」搜尋 **Cloud Text-to-Speech API** → 啟用。
3. 在終端機執行下面兩行（會開瀏覽器，由你自己登入 Google 帳號）：

```bash
gcloud auth application-default login
```

```bash
gcloud auth application-default set-quota-project 你的專案ID
```

4. 在 `keys.env` 填 `GOOGLE_PROJECT=你的專案ID`。

Google 這邊不存金鑰，用的是這台電腦上 gcloud 的登入。

## 3. 跟 Claude 說「設定好了」

Claude 會先列出可用語音（不花額度），再讓每組最多 4 個語音念同一份 6 句旁白（上下班打卡），做成 `out/index.html` 試聽頁。全部加起來約 1,000–2,000 字，在兩家的免費額度內。

## 注意

- Azure 免費層（F0）的音檔能不能用在商業影片，Microsoft 論壇上說法不一致；試聽沒問題，正式發布前要確認，必要時改成付費層（S0，用量這麼小費用很低）。
- Gemini 的台灣華語是預覽版：可以用，但沒有服務保證，之後可能改變。
- 如果 Gemini 那組出現權限錯誤，到「API 和服務 → 程式庫」再啟用 **Vertex AI API**。
