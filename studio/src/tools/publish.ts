/**
 * 自動發布（第二期）：cd studio && npm run publish-video -- <單集> [選項]
 *
 *   不加 --go：只預覽（每個平台會送出的文字、檢查、缺什麼），不打任何會寫入的 API。
 *   --go          真的發。發布由使用者自己按（跑這行）；Claude 不自己加 --go。
 *   --only fb,ig,threads,tiktok,youtube   只發這幾個（沒指定：橫式教學片只發 YouTube；直式短片發 FB、IG、Threads，加上已連結的 TikTok、YouTube）
 *                 YouTube 審核通過前存成私人影片：到 YouTube 工作室改公開
 *                 TikTok 是送到草稿匣：手機會收到通知，在 TikTok App 裡貼文案、按發布
 *   --draft       FB 存成草稿（不公開，用來測試；IG、Threads 沒有草稿）
 *   --again       已經發過的平台也再發一次
 *
 *   npm run publish-video -- --tunnel-test   只測臨時通道：放一張程式產生的小測試圖，看外面抓不抓得到，馬上關掉（不發文）
 *
 * 進度在單集的 publish/publish-state.json；發到一半失敗再跑一次，已經發出去的不會重發，只補留言。
 * 規劃見 docs/PUBLISHING.md。
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AUTO_NAMES, type AutoPlatform, planPublish, PublishError, runPublish, threadsLength } from '../server/publish.ts';
import { readKeys } from '../server/social.ts';
import { openPublicFiles } from '../server/tunnel.ts';

/** 只測通道：一張程式產生的 64×64 測試圖，用 Meta 抓檔程式的 User-Agent 從外面抓一次 */
async function tunnelTest() {
  const dir = mkdtempSync(join(tmpdir(), 'oneclick-tunnel-'));
  const img = join(dir, 'test.jpg');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x007C8A:s=64x64', '-frames:v', '1', img]);
  const t0 = Date.now();
  console.log('開臨時通道（只放一張測試圖）…');
  try {
    const pub = await openPublicFiles({ 'cover.jpg': img });
    try {
      const r = await fetch(pub.url('cover.jpg'), { headers: { 'User-Agent': 'facebookexternalhit/1.1' } });
      const bad = await fetch(pub.url('cover.jpg').replace(/[0-9a-f]{32}/, 'guess'));
      console.log(`✓ 通道 ${((Date.now() - t0) / 1000).toFixed(1)} 秒開好；從外面抓測試圖：HTTP ${r.status}（${r.headers.get('content-type')}）；亂猜路徑：HTTP ${bad.status}`);
    } finally {
      await pub.close();
      console.log('通道關了');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const opt = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const ALIAS: Record<string, AutoPlatform> = { fb: 'facebook', facebook: 'facebook', ig: 'instagram', instagram: 'instagram', threads: 'threads', th: 'threads', tiktok: 'tiktok', tt: 'tiktok', youtube: 'youtube', yt: 'youtube' };

async function main() {
  if (flag('tunnel-test')) return tunnelTest();
  const target = args.find((a) => !a.startsWith('--') && a !== opt('only'));
  if (!target) {
    console.log('用法：npm run publish-video -- <單集資料夾或名稱> [--only fb,ig,threads,tiktok,youtube] [--draft] [--again] [--go]');
    process.exit(1);
  }
  const id = target.replace(/\/+$/, '').split('/').pop()!;
  let platforms: AutoPlatform[] | undefined;
  if (opt('only')) {
    platforms = opt('only')!.split(',').map((s) => {
      const p = ALIAS[s.trim().toLowerCase()];
      if (!p) throw new PublishError(`不認得的平台：${s}（用 fb、ig、threads、tiktok、youtube）`);
      return p;
    });
  }
  const keys = readKeys();
  const plan = planPublish(id, keys, { ...(platforms && { platforms }), draft: flag('draft'), again: flag('again') });

  console.log(`── ${plan.title}（${join('episodes', id)}）`);
  if (plan.info) console.log(`成片：${plan.info.width}×${plan.info.height}、${plan.info.duration.toFixed(1)} 秒、${(plan.info.size / 1e6).toFixed(1)} MB`);
  console.log(`要發：${plan.platforms.map((p) => AUTO_NAMES[p] + (p === 'facebook' && flag('draft') ? '（草稿）' : '')).join('、') || '（無）'}`);
  for (const s of plan.skipped) console.log(`跳過 ${AUTO_NAMES[s.platform]}：${s.why}`);
  if (!flag('go')) {
    if (plan.platforms.includes('youtube') && plan.texts.youtube) {
      const y = plan.texts.youtube;
      console.log(`\n【YouTube】標題：${y.title}\n標籤：${y.tags.join('、')}\n說明：\n${y.description}`);
      console.log(`縮圖：${plan.thumbnail ? plan.thumbnail.split('/').slice(-2).join('/') : '（沒有，YouTube 自動挑）'}｜播放清單：${plan.youtube?.playlist ?? '（不加）'}｜分類：${plan.youtube?.category ?? '28 科學與技術'}`);
    }
    if (plan.platforms.some((p) => p === 'facebook' || p === 'instagram')) console.log(`\n【FB、IG 文案】（${[...plan.texts.reels].length} 字）\n${plan.texts.reels}`);
    if (plan.platforms.includes('threads')) console.log(`\n【Threads】（約 ${threadsLength(plan.texts.threads)} 字，主題：${plan.texts.topic ?? '無'}）\n${plan.texts.threads}`);
    if (plan.texts.comment) console.log(`\n【第一則留言】\n${plan.texts.comment}`);
    if (plan.cover) console.log('\n首圖：publish/cover.png（IG 當封面；FB 試著設成縮圖）');
  }
  for (const w of plan.warnings) console.log(`注意：${w}`);
  if (plan.problems.length) {
    console.log('\n還不能發：');
    for (const p of plan.problems) console.log(`  ✗ ${p}`);
    process.exit(1);
  }
  if (!flag('go')) {
    console.log('\n這是預覽，沒有發任何東西。確定要發，就在同一行最後加 --go 再跑一次。');
    return;
  }

  console.log('\n開始發布…');
  const state = await runPublish(plan, keys, {
    draft: flag('draft'),
    openTunnel: openPublicFiles,
    onLog: (p, msg) => console.log(`${p ? `[${AUTO_NAMES[p]}] ` : ''}${msg}`),
  });
  console.log('\n── 結果');
  let ok = true;
  for (const p of plan.platforms) {
    const s = state[p];
    if (!s) continue;
    const label =
      s.status === 'done'
        ? '✓ 已發布'
        : s.status === 'draft'
          ? '✓ 草稿存好了（到粉專的 Meta Business Suite 看）'
          : s.status === 'private'
            ? '✓ 已上傳成私人影片：到 YouTube 工作室把它改成公開，再到影片頁勾 YouTube'
            : s.status === 'inbox'
            ? '✓ 已送到收件匣：打開 TikTok App 的通知，貼 caption.md 的「TikTok」那段、選封面、按發布；發完在影片頁勾 TikTok'
            : `✗ ${s.error ?? s.status}`;
    console.log(`${AUTO_NAMES[p]}：${label}${s.url ? `  ${s.url}` : ''}`);
    if (s.comment && s.comment !== 'done') console.log(`    ${s.comment}`);
    if (s.status === 'error') ok = false;
  }
  if (plan.platforms.some((p) => p !== 'tiktok' && state[p]?.status === 'done')) console.log('\n第一則留言 API 沒辦法置頂：到各平台 App 把它置頂。影片頁的「發布到」已經自動勾好。');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.log(`✗ ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});

