import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addStats, biggestDrop, facebookStats, instagramStats, left3, matchPost, parseCurve, type PostStats } from '../src/model/insights.ts';
import { type Api, PublishError } from '../src/server/publish.ts';

// 單集放暫存區，不碰真的 episodes/ 和 social/keys.env
const root = vi.hoisted(() => ({ dir: '' }));
vi.mock('../src/server/paths.ts', async (load) => {
  root.dir = mkdtempSync(join(tmpdir(), 'insights-'));
  return { ...(await load<typeof import('../src/server/paths.ts')>()), ROOT: root.dir };
});
const { insightsView, readInsights, refreshInsights } = await import('../src/server/insights.ts');
afterAll(() => rmSync(root.dir, { recursive: true, force: true }));

const row = (name: string, value: unknown) => ({ name, period: 'lifetime', values: [{ value }] });
const FB: Record<string, unknown> = {
  blue_reels_play_count: 850, fb_reels_replay_count: 40, post_impressions_unique: 700, post_video_avg_time_watched: 11240, post_video_followers: 3,
  post_video_likes_by_reaction_type: { REACTION_LIKE: 12, REACTION_LOVE: 3 }, post_video_social_actions: { COMMENT: 4, SHARE: 2 },
  post_video_retention_graph: { '0': 1, '1': 0.9, '2': 0.62, '3': 0.6, '10': 0.4 },
};
const IG: Record<string, unknown> = { views: 1200, reach: 900, ig_reels_avg_watch_time: 9800, reels_skip_rate: 38.5, likes: 30, comments: 5, shares: 6, saved: 9 };
const KEYS = { FB_PAGE_ID: 'page', FB_PAGE_TOKEN: 'secret-page-token', IG_USER_ID: 'ig' };
const CAPTION = '# 發布文案\n\n## Reels（IG、FB）\n\n老闆，派工照片還在 LINE 群組裡翻嗎？\n\n#派工 #OneClick\n';

/** 假的 Meta：記下問了什麼；reply 可以換掉某個網址的回應 */
function meta(reply: (url: string, q: Record<string, string>) => unknown = () => undefined) {
  const asked: { url: string; q: Record<string, string> }[] = [];
  const get = async (url: string, q: Record<string, string>) => {
    asked.push({ url, q });
    const own = reply(url, q);
    if (own !== undefined) return own;
    const from = url.endsWith('/video_insights') ? FB : IG;
    if (url.endsWith('insights')) return { data: q.metric!.split(',').map((m) => row(m, from[m])) };
    throw new Error(`沒想到會問 ${url}`);
  };
  return { api: { get } as unknown as Api, asked };
}
function episode(id: string, o: { published?: string[]; state?: object; caption?: string } = {}) {
  mkdirSync(join(root.dir, 'episodes', id, 'publish'), { recursive: true });
  writeFileSync(join(root.dir, 'episodes', id, 'episode.yaml'), `title: ${id}\n${o.published ? `published:\n${o.published.map((p) => `  ${p}: 2026-11-17\n`).join('')}` : ''}`);
  writeFileSync(join(root.dir, 'episodes', id, 'caption.md'), o.caption ?? CAPTION);
  if (o.state) writeFileSync(join(root.dir, 'episodes', id, 'publish', 'publish-state.json'), JSON.stringify(o.state));
  return id;
}
const sent = { facebook: { status: 'done', postId: 'fb1', url: 'https://fb/1', updated: '' }, instagram: { status: 'done', postId: 'ig1', url: 'https://ig/1', updated: '' } };

describe('成效：整理數字', () => {
  it('FB：毫秒換成秒，各種讚加總，留言和分享分開；沒給的空著', () => {
    expect(facebookStats(FB, 't')).toEqual({ at: 't', views: 850, reach: 700, replays: 40, avgWatch: 11.2, follows: 3, likes: 15, comments: 4, shares: 2, curve: [[0, 1], [1, 0.9], [2, 0.62], [3, 0.6], [10, 0.4]] });
    expect(facebookStats({}, 't')).toEqual({ at: 't' });
  });
  it('IG：前 3 秒滑掉的比例直接用；0 是真的 0，不是沒有', () => {
    expect(instagramStats({ ...IG, comments: 0 }, 't')).toMatchObject({ skip3: 38.5, avgWatch: 9.8, comments: 0, saved: 9 });
  });
  it('前 3 秒離開：FB 從曲線算；曲線沒有第 3 秒就不猜', () => {
    expect(left3(facebookStats(FB, 't'))).toBe(40);
    expect(left3({ at: 't', skip3: 0 })).toBe(0);
    expect(left3({ at: 't', curve: [[0, 1], [1, 0.8]] })).toBeUndefined();
  });
  it('曲線：0–100 的也換成 0–1；最多人離開的是哪一秒', () => {
    expect(parseCurve({ '1': 80, '0': 100 })).toEqual([[0, 1], [1, 0.8]]);
    expect(parseCurve({})).toBeUndefined();
    expect(biggestDrop(facebookStats(FB, 't').curve)).toEqual({ from: 1, to: 2, lost: 28 });
    expect(biggestDrop([[0, 0.5], [1, 0.6]])).toBeUndefined();
  });
  it('手動發的用文案開頭對：標點、空白、表情符號不同沒關係；有兩篇一樣或太短就不猜', () => {
    const cap = '老闆，派工照片還在 LINE 群組裡翻嗎？\n#派工';
    const a = { id: '1', text: '老闆 派工照片還在LINE群組裡翻嗎❓ 看這支' }, b = { id: '2', text: '別的影片，別的文案寫得很長' };
    expect(matchPost(cap, [b, a])?.id).toBeUndefined(); // 後面接的字不一樣
    const same = { id: '3', text: `🔥${cap}\n後面多寫的` };
    expect(matchPost(cap, [b, same])?.id).toBe('3');
    expect(matchPost(cap, [same, { ...same, id: '4' }])).toBeUndefined();
    expect(matchPost('新片', [{ id: '5', text: '新片' }])).toBeUndefined();
  });
  it('一天留一筆，曲線只留最新的', () => {
    const s = (at: string, views: number): PostStats => ({ at, views, curve: [[0, 1], [1, 0.5]] });
    let h = addStats([], s('2026-12-27T04:00:00Z', 1));
    h = addStats(h, s('2026-12-28T04:00:00Z', 2));
    h = addStats(h, s('2026-12-28T06:00:00Z', 3));
    expect(h.map((x) => [x.views, !!x.curve])).toEqual([[1, false], [3, true]]);
  });
});

describe('成效：讀 Meta、存在單集', () => {
  beforeEach(() => rmSync(join(root.dir, 'episodes'), { recursive: true, force: true }));

  it('自動發布的片：直接用記下來的貼文編號，不用找貼文；存檔裡沒有權杖', async () => {
    const id = episode('a', { published: ['facebook', 'instagram'], state: sent }), { api, asked } = meta();
    expect(insightsView(id)).toMatchObject({ stale: true, platforms: { facebook: { url: 'https://fb/1' } } });
    const v = await refreshInsights(id, { api, keys: KEYS, now: new Date() });
    expect(v.problems).toEqual([]);
    expect(v.stale).toBe(false);
    expect(v.platforms.facebook?.latest?.views).toBe(850);
    expect(v.platforms.instagram?.latest?.skip3).toBe(38.5);
    expect(asked.map((x) => x.url.split('/').slice(-2).join('/')).sort()).toEqual(['fb1/video_insights', 'ig1/insights']);
    expect(readFileSync(join(root.dir, 'episodes', id, 'publish', 'insights.json'), 'utf8')).not.toContain('secret');
    expect(insightsView(id, [], Date.now() + 7 * 3600_000).stale).toBe(true);
  });

  it('手動發的片：用文案找到貼文；IG 只看 Reels；下次不用再找', async () => {
    const id = episode('b', { published: ['instagram'] }), text = CAPTION.split('\n\n').slice(2).join('\n\n');
    const { api, asked } = meta((url) => {
      if (url.endsWith('/page/video_reels')) return { data: [] };
      if (url.endsWith('/ig/media')) return { data: [{ id: 'photo', caption: text, media_product_type: 'FEED' }, { id: 'ig9', caption: text, media_product_type: 'REELS', permalink: 'https://ig/9' }] };
      return undefined;
    });
    const v = await refreshInsights(id, { api, keys: KEYS });
    expect(v.platforms).toMatchObject({ instagram: { url: 'https://ig/9', latest: { views: 1200 } } });
    expect(v.platforms.facebook).toBeUndefined();
    expect(v.problems).toEqual([]); // FB 沒勾已發布，找不到不用提醒
    expect(readInsights(id).instagram).toMatchObject({ postId: 'ig9', from: 'caption' });
    asked.length = 0;
    await refreshInsights(id, { api, keys: KEYS });
    expect(asked.some((x) => x.url.endsWith('/ig/media'))).toBe(false);
  });

  it('一個平台沒有權限：說要加哪個，另一個照樣讀；舊的數據不會被蓋掉', async () => {
    const id = episode('c', { published: ['facebook', 'instagram'], state: sent });
    await refreshInsights(id, { api: meta().api, keys: KEYS });
    const { api } = meta((url) => {
      if (url.endsWith('/video_insights')) throw new PublishError('(#200) Provide valid permission（code 200）');
      return undefined;
    });
    const v = await refreshInsights(id, { api, keys: KEYS });
    expect(v.problems).toHaveLength(1);
    expect(v.problems[0]).toContain('read_insights');
    expect(v.platforms.facebook?.latest?.views).toBe(850);
    expect(v.platforms.instagram?.latest?.views).toBe(1200);
  });

  it('有一項數據 Meta 改名了：其他的照樣拿得到', async () => {
    const id = episode('d', { state: sent });
    const { api } = meta((url, q) => {
      if (url.endsWith('/insights') && q.metric!.includes('reels_skip_rate')) throw new PublishError('invalid metric（code 100）');
      return undefined;
    });
    const s = (await refreshInsights(id, { api, keys: KEYS })).platforms.instagram?.latest;
    expect(s).toMatchObject({ views: 1200, avgWatch: 9.8 });
    expect(s?.skip3).toBeUndefined();
  });

  it('剛發還沒有數據：說要等，不存成 0；沒連結帳號：說怎麼設定', async () => {
    const id = episode('e', { published: ['facebook'], state: { facebook: sent.facebook } });
    const { api } = meta((url) => (url.endsWith('/video_insights') ? { data: [] } : url.endsWith('/ig/media') ? { data: [] } : undefined));
    expect((await refreshInsights(id, { api, keys: KEYS })).problems[0]).toContain('48 小時');
    expect(existsSync(join(root.dir, 'episodes', id, 'publish', 'insights.json'))).toBe(false);
    expect((await refreshInsights(id)).problems[0]).toContain('還沒連結帳號');
  });

  it('同一支同時按兩次只問一遍；發過又重發的，舊貼文的紀錄不混在一起', async () => {
    const id = episode('f', { state: { facebook: sent.facebook } }), { api, asked } = meta((url) => (url.endsWith('/ig/media') ? { data: [] } : undefined));
    await Promise.all([refreshInsights(id, { api, keys: KEYS, now: new Date('2026-12-01') }), refreshInsights(id, { api, keys: KEYS })]);
    expect(asked.filter((x) => x.url.endsWith('/video_insights'))).toHaveLength(1);
    episode('f', { state: { facebook: { ...sent.facebook, postId: 'fb2' } } });
    await refreshInsights(id, { api, keys: KEYS });
    expect(readInsights(id).facebook).toMatchObject({ postId: 'fb2', history: [{ views: 850 }] });
    expect(readInsights(id).facebook?.history).toHaveLength(1);
  });
});
