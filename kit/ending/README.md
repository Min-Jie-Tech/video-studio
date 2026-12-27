# 專屬片尾的寫法

一支片尾是一個 `ending.js`，用 canvas 畫，手機和電腦用同一份引擎（`studio/src/remotion/ending/engine.ts`）算，看起來一樣。範例在 `example/`（虛構的麵包店）。

```bash
node kit/render-ending.mjs <資料夾>                # 12 格總覽 sheet.jpg＋全部檢查
node kit/render-ending.mjs <資料夾> --at 1.2,1.5   # 只看這幾秒，frames.jpg（4 格以內會放大，最多 12 格）
```

第一種也會寫出 `variants.jpg`：換了話、LINE、顏色、logo 的樣子，要打開來看有沒有破版。

只要 Node 22.13 以上和 Chrome，不用安裝 studio。檢查包含程式、`ending.json` 的寫法、看不看得清楚、有沒有被蓋住、和範例像不像；**好不好看、音效合不合，它不知道**。

改了範例之後，把新的長相（`renderEnding` 回傳的 `look`）存回 `example-look.txt`，測試會檢查。

## 資料夾裡的檔案

| 檔案 | 內容 |
| --- | --- |
| `brand.json` | 品牌：`say` 那句話、`ask` 聯絡方式（`big`、`small`、`line`）、`colors`。不要改 |
| `logo-dark.png`、`logo-light.png` | 深色版放淺底，白色版放深底。不要改 |
| `ending.json` | `name`、`seconds`（4–6.5）、`at`（logo、say、ask 各在第幾秒站定）、`sfx`、`idea`（主角、動作、場景） |
| `ending.js` | 畫法 |

## ending.js

整份是一個函式的內容，拿到 `E`，最後 `return { draw(t) { … } }`。`t` 是秒，畫布固定 1080×1920。

| 名稱 | 用途 |
| --- | --- |
| `E.c` | 畫布。每次 `draw` 都要重新拿（`c = E.c`），不要在外面先存起來 |
| `E.W`、`E.H` | 1080、1920 |
| `E.part(名稱, f)` | 畫 logo 和字時一定要包：`logo`、`say`、`ask`、`sub`。底板、圖案畫在外面 |
| `E.scene.logo.dark`／`.light` | logo 的圖，用 `drawImage` 畫，照原本的比例 |
| `E.scene.say`、`E.scene.ask` | 那句話、`{ big, small, line }`。`small`、`line` 可能沒有 |
| `E.colors` | `main` 主色、`ink` 深色、`accent` 重點色 |
| `E.txt(字, x, y, 大小, { col, align, font, ls })` | 寫字。y 是字的中間；`align` 是 `center`（預設）或 `left`；英文帳號用 `font: 'latin'` |
| `E.fit(字, 想要的大小, 最寬, 最小, 選項)`、`E.span(字, 大小, 選項)` | 字太長自動縮小、量寬度 |
| `E.lineIcon(x, y, 大小)` | LINE 圖示，x、y 是中心 |
| `E.rnd(整數)`、`E.clamp`、`E.lerp`、`E.rr(x, y, w, h, 圓角)` | 固定的亂數（0–1）、夾住、內插、圓角路徑 |
| `E.at(x, y, 縮放, 旋轉, f)` | 移到那裡、縮放、轉（弧度）之後畫 `f`，畫完自動還原 |

**品牌以後會自己換那句話、LINE、顏色、logo，沒有人會再檢查一次**，所以字、顏色、logo 都要從 `E` 拿，不能寫死；字用 `E.fit` 縮，位置跟著寬度算。檢查工具會真的換成短的話、長的話、沒有 LINE、別的顏色、別的 logo 各畫一次。

## 位置和時間

- 字和 logo 放在 x 60–960、y 285–1600。背景、圖案可以到邊。y 845 以下的右邊 120 是按讚欄。
- 0–0.3 秒蓋上來，蓋滿之前底下是影片最後一格；0.5 秒以後整個畫面都要有底。
- logo 要看得到 2.5 秒以上，聯絡方式停 1.5 秒以上，最後 1 秒字都不動（圖案可以輕輕動）。
- logo 和字從 `at` 那一秒起，一直到最後都不能被任何東西蓋住。主角有手臂時最容易出事：手肘常壓到 logo 或臉，手放在 logo 的旁邊或底板後面。
- 字的大小：那句話 48 以上、聯絡方式 44 以上、小字 30 以上；和底色的對比 3 以上。

## 不能用

- 程式 45000 字以內。
- 亂數、時鐘、計時器、`async`、連網、`window`、`document`（只能 `document.createElement('canvas')`）。
- 畫布的 `filter`（iPhone 沒有）：光暈用漸層，陰影用 `shadowBlur`。
- 把上一格的狀態留到下一格：影片是跳著算的，每一格都只能從 `t` 算出來。
- 細節很多又不會動的背景：先畫在另一張畫布，之後直接貼（範例的 `still`）。

## 音效

`[第幾秒, 名稱, 音量 dB, 只放幾秒]`。檔案在作者的電腦上，這裡聽不到，照用途挑：

| 用途 | 名稱（長度，秒） |
| --- | --- |
| 快速移動、轉場 | `whoosh-01` 0.3、`whoosh-02` 0.2、`whoosh-03` 0.7 |
| 滑過 | `swipe-01` 0.4、`swipe-02` 0.2 |
| 撞、落地、關上 | `impact-01` 1.3、`impact-02` 1.6 |
| 彈出 | `pop-01` 0.2、`pop-02` 0.1 |
| 輕點、喀 | `tap-01`–`tap-04` 0.1、`tap-05` 0.2 |
| 完成 | `ding-01` 0.8 |
| 訊息 | `notify-01` 0.2、`notify-02` 0.8 |
| 鋪陳、快要發生（要提早放，讓最高點落在動作上） | `riser-01` 1、`riser-02` 0.9、`riser-03` 0.8 |
| 快門 | `shutter-01` 0.2 |
| 打字（要給「只放幾秒」） | `type-01`、`type-02` 2.5 |
| 故障 | `glitch-01` 0.3、`glitch-02` 0.6 |
