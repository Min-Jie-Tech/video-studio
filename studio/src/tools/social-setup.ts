/**
 * 自動發布帳號設定與連線檢查（第一期，不發文）：cd studio && npm run social
 * 讀 social/keys.env → 使用者權杖換長效、找粉專和 IG、讀 Threads 帳號 → 把自動填的欄位寫回 keys.env → 印出帳號名稱。
 * 不印任何權杖。步驟見 docs/SETUP.md「自動發布帳號設定」。
 *
 * 連結 TikTok（只要一次，在自己的終端機跑，會打開瀏覽器授權）：npm run social -- --tiktok-login
 * 連結 YouTube（只要一次，同上）：npm run social -- --youtube-login
 * 從剪貼簿存一個值：npm run social -- --paste META_USER_TOKEN
 *   先在網頁按複製鈕，再跑這行；直接寫進 keys.env，不經過文字編輯器（避免沒存檔、貼錯行、引號被換成彎引號），也不印出內容。
 */
import { clipboard, openUrl } from '../server/host.ts';
import { FB_SCOPES, INSIGHT_SCOPES, PASTE_KEYS, readKeys, saveKeys, setupFacebook, setupThreads, setupTikTok, setupYouTube, THREADS_SCOPES, TIKTOK_REDIRECT, tiktokLogin, validateKeyValue, YT_REDIRECT, youtubeLogin } from '../server/social.ts';

const line = (ok: boolean, text: string) => console.log(`${ok ? '✓' : '✗'} ${text}`);

function pasteFromClipboard(key: string) {
  if (!(PASTE_KEYS as readonly string[]).includes(key)) {
    console.log(`✗ 只能存這幾個：${PASTE_KEYS.join('、')}`);
    process.exit(1);
  }
  readKeys(); // 沒有 keys.env 就先提示
  let value: string;
  try {
    value = clipboard();
  } catch {
    console.log('✗ 讀不到這台電腦的剪貼簿：用編輯器打開 social/keys.env 自己貼上');
    process.exit(1);
  }
  const problem = validateKeyValue(key, value);
  if (problem) {
    console.log(`✗ 剪貼簿裡的東西不像 ${key}：${problem}（長度 ${value.length}）。請在網頁按複製鈕後再跑一次`);
    process.exit(1);
  }
  saveKeys({ [key]: value });
  console.log(`✓ 已存入 ${key}（${value.length} 字，內容不顯示）`);
}

async function main() {
  const pi = process.argv.indexOf('--paste');
  if (pi >= 0) return pasteFromClipboard(process.argv[pi + 1] ?? '');
  if (process.argv.includes('--tiktok-login')) {
    console.log(`打開瀏覽器到 TikTok 授權（轉回 ${TIKTOK_REDIRECT}），請登入要發片的 TikTok 帳號、按允許…`);
    const r = await tiktokLogin(readKeys(), saveKeys, (url) => {
      try {
        openUrl(url);
      } catch {
        console.log(`沒辦法自動打開瀏覽器，請手動打開：\n${url}`);
      }
    });
    console.log(`✓ TikTok 連結好了（權限：${r.scope ?? '—'}）。再跑一次 npm run social 檢查`);
    return;
  }
  if (process.argv.includes('--youtube-login')) {
    console.log(`打開瀏覽器到 Google 授權（轉回 ${YT_REDIRECT}），請用 OneClick 的 Google 帳號登入、選 OneClick 的 YouTube 頻道、按允許…`);
    const r = await youtubeLogin(readKeys(), saveKeys, (url) => {
      try {
        openUrl(url);
      } catch {
        console.log(`沒辦法自動打開瀏覽器，請手動打開：\n${url}`);
      }
    });
    console.log(`✓ YouTube 連結好了（權限：${r.scope ?? '—'}）。再跑一次 npm run social 檢查`);
    return;
  }
  let keys: Record<string, string>;
  try {
    keys = readKeys();
  } catch (e) {
    console.log(`✗ ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  }
  let allOk = true;

  console.log('── Facebook 粉專、Instagram ──');
  try {
    const fb = await setupFacebook(keys, saveKeys);
    if (fb.page) line(true, `粉專：${fb.page.name}（${fb.page.id}）`);
    if (fb.instagram) line(true, `IG：@${fb.instagram.username ?? fb.instagram.id}${fb.instagram.quota ? `｜24 小時內 API 發文 ${fb.instagram.quota}` : ''}`);
    if (fb.userTokenExpires) line(true, `使用者權杖${fb.userTokenExpires === 'never' ? '不會過期' : `到 ${fb.userTokenExpires}`}；粉專權杖從長效權杖換來，不會過期`);
    if (fb.missing.length) line(false, `權杖少了這些權限：${fb.missing.join('、')}（重新產生權杖時勾上，要勾的完整清單：${[...FB_SCOPES, ...INSIGHT_SCOPES].join('、')}）`);
    if (fb.missingInsights?.length) console.log(`  · 還不能讀成效：權杖少了 ${fb.missingInsights.join('、')}（不影響發布；要看成效照 docs/SETUP.md 第 6.8 節加）`);
    else if (fb.missingInsights) line(true, '可以讀 FB、IG 成效（npm run insights，或影片頁的「成效」）');
    for (const p of fb.problems) line(false, p);
    for (const c of fb.choices ?? []) console.log(`    FB_PAGE_ID=${c.id}　${c.name}${c.ig ? `（IG @${c.ig}）` : '（沒有連結 IG）'}`);
    allOk &&= fb.ok;
  } catch (e) {
    line(false, `Facebook：${e instanceof Error ? e.message : e}`);
    allOk = false;
  }

  console.log('── Threads ──');
  try {
    const th = await setupThreads(readKeys(), saveKeys);
    if (th.user) line(true, `Threads：@${th.user.username ?? th.user.id}`);
    if (th.tokenExpires) line(true, `Threads 權杖到 ${th.tokenExpires}（到期前跑一次 npm run social 就會換新）`);
    for (const n of th.notes) console.log(`  · ${n}`);
    for (const p of th.problems) line(false, p);
    if (th.problems.length) console.log(`    產生權杖時要勾：${THREADS_SCOPES.join('、')}`);
    allOk &&= th.ok;
  } catch (e) {
    line(false, `Threads：${e instanceof Error ? e.message : e}`);
    allOk = false;
  }

  const k2 = readKeys();
  if (k2.TIKTOK_CLIENT_KEY || k2.TIKTOK_REFRESH_TOKEN) {
    console.log('── TikTok（送到草稿匣）──');
    try {
      const tt = await setupTikTok(k2, saveKeys);
      if (tt.name) line(true, `TikTok：${tt.name}`);
      if (tt.refreshExpires) line(true, `TikTok 授權到 ${tt.refreshExpires}（權杖每 2 小時自動換新；授權到期前再跑一次 --tiktok-login）`);
      for (const p of tt.problems) line(false, p);
      allOk &&= tt.ok;
    } catch (e) {
      line(false, `TikTok：${e instanceof Error ? e.message : e}`);
      allOk = false;
    }
  }

  const k3 = readKeys();
  if (k3.YT_CLIENT_ID || k3.YT_REFRESH_TOKEN) {
    console.log('── YouTube（審核通過前存成私人影片）──');
    try {
      const yt = await setupYouTube(k3, saveKeys);
      if (yt.channel) line(true, `YouTube 頻道：${yt.channel}（${yt.channelId}）`);
      if (yt.longUploads && yt.longUploads !== 'allowed') console.log(`  · 頻道還沒完成電話驗證（${yt.longUploads}）：自訂縮圖、超過 15 分鐘的影片要先驗證（youtube.com/verify）`);
      const privacy = k3.YT_PRIVACY || 'private';
      console.log(`  · 上傳後的狀態：${privacy}${privacy === 'private' ? '（API 專案通過 YouTube 審核前一律是私人，到 YouTube 工作室改公開）' : ''}`);
      for (const p of yt.problems) line(false, p);
      allOk &&= yt.ok;
    } catch (e) {
      line(false, `YouTube：${e instanceof Error ? e.message : e}`);
      allOk = false;
    }
  } else {
    console.log('── YouTube ──\n  · 還沒設定（選用；教學片要自動上傳 YouTube 時照 docs/SETUP.md 第 6.7 節）');
  }

  console.log(allOk ? '\n通過：帳號都連得上（這一步沒有發任何文）' : '\n還沒好：照上面的 ✗ 修，再跑一次 npm run social');
  process.exit(allOk ? 0 : 1);
}

main();
