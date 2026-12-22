import { describe, expect, it } from 'vitest';
import { parseCaption } from '../src/server/episodes.ts';
import {
  type Api,
  captionTexts,
  checkTexts,
  checkVideo,
  type Ctx,
  parseProbe,
  type PlatformState,
  publishFacebook,
  publishInstagram,
  PublishError,
  publishThreads,
  threadsLength,
} from '../src/server/publish.ts';
import { findTunnelUrl, parseRange } from '../src/server/tunnel.ts';

const MD = ['# 發布文案', '', '## Reels（IG、FB）', '', '老闆？', '#施工照片 #OneClick', '', '## Threads', '', '做完工…', '', '你們呢？', '', '主題：施工照片', '', '## TikTok', '', 'x', '', '## 置頂留言', '', '留言「照片」', '', '## 私訊回覆', '', '嗨'].join('\n');

describe('自動發布：文案、規格', () => {
  it('captionTexts：Reels、Threads（拿掉「主題：」那行）、主題、置頂留言', () => {
    expect(captionTexts(parseCaption(MD))).toEqual({ reels: '老闆？\n#施工照片 #OneClick', threads: '做完工…\n\n你們呢？', topic: '施工照片', comment: '留言「照片」' });
  });

  it('checkTexts：IG 2200 字／30 個 hashtag、Threads 500 字、主題不能有 . &', () => {
    const t = { reels: 'a', threads: 'b', topic: 'ok' };
    expect(checkTexts(t, ['facebook', 'instagram', 'threads'])).toEqual([]);
    expect(checkTexts({ ...t, reels: 'x'.repeat(2201) }, ['instagram'])[0]).toMatch(/2,200/);
    expect(checkTexts({ ...t, reels: Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' ') }, ['facebook'])[0]).toMatch(/30/);
    expect(checkTexts({ ...t, threads: '字'.repeat(501) }, ['threads'])[0]).toMatch(/500/);
    expect(checkTexts({ ...t, topic: 'a.b' }, ['threads'])[0]).toMatch(/主題/);
    expect(checkTexts({ ...t, threads: '' }, ['facebook'])).toEqual([]); // 沒發 Threads 就不檢查
    expect(threadsLength('ab🙂')).toBe(4);
  });

  it('parseProbe + checkVideo：我們的成片三邊都過；FB 超過 90 秒擋', () => {
    const info = parseProbe({
      streams: [
        { codec_type: 'video', codec_name: 'h264', width: 1080, height: 1920, r_frame_rate: '30/1' },
        { codec_type: 'audio', codec_name: 'aac', sample_rate: '48000' },
      ],
      format: { duration: '31.2', size: '10888065' },
    });
    expect(info).toMatchObject({ width: 1080, height: 1920, fps: 30, vcodec: 'h264', acodec: 'aac', duration: 31.2 });
    for (const p of ['facebook', 'instagram', 'threads'] as const) expect(checkVideo(info, p)).toEqual([]);
    expect(checkVideo({ ...info, duration: 95 }, 'facebook')[0]).toMatch(/90/);
    expect(checkVideo({ ...info, vcodec: 'vp9' }, 'threads')[0]).toMatch(/H\.264/);
  });

  it('臨時通道：Range 標頭、從 cloudflared 輸出找網址', () => {
    expect(parseRange('bytes=0-99', 1000)).toEqual([0, 99]);
    expect(parseRange('bytes=900-', 1000)).toEqual([900, 999]);
    expect(parseRange('bytes=-100', 1000)).toEqual([900, 999]);
    expect(parseRange('bytes=1200-', 1000)).toBeNull();
    expect(parseRange(undefined, 1000)).toBeNull();
    expect(findTunnelUrl('INF |  https://silly-cat-123.trycloudflare.com  |')).toBe('https://silly-cat-123.trycloudflare.com');
    expect(findTunnelUrl('nothing')).toBeNull();
  });
});

// ── 假的 API：照順序回應，記下每一次呼叫 ──
type Call = [string, string, Record<string, string>?];
function fakeApi(handler: (kind: string, url: string, params: Record<string, string>) => any): { api: Api; calls: Call[] } {
  const calls: Call[] = [];
  const run = async (kind: string, url: string, params: Record<string, string> = {}) => {
    calls.push([kind, url, params]);
    return handler(kind, url, params);
  };
  return {
    calls,
    api: {
      get: (u, p) => run('get', u, p),
      post: (u, p) => run('post', u, p),
      upload: (u) => run('upload', u),
      postFile: (u, p) => run('file', u, p),
      json: (u, b) => run('json', u, b as Record<string, string>),
      put: (u, h, _f, start, end) => run('put', u, { ...h, range: `${start}-${end}` }),
      resumable: (u, meta) => run('resumable', u, meta as Record<string, string>),
      media: (u) => run('media', u),
    },
  };
}
const KEYS = { META_GRAPH_VERSION: 'v27.0', FB_PAGE_ID: 'PAGE', FB_PAGE_TOKEN: 'PTOK', IG_USER_ID: 'IG', THREADS_USER_ID: 'TID', THREADS_TOKEN: 'TTOK' };
const TEXTS = { reels: 'Reels 文案', threads: 'Threads 文案', topic: '施工照片', comment: '留言「照片」' };
function ctxFor(api: Api, extra: Partial<Ctx> = {}): { ctx: Ctx; state: Partial<PlatformState> } {
  const state: Partial<PlatformState> = {};
  return {
    state,
    ctx: {
      api,
      keys: KEYS,
      texts: TEXTS,
      video: '/tmp/video.mp4',
      cover: '/tmp/cover.jpg',
      publicUrl: (n) => `https://x.trycloudflare.com/secret/${n}`,
      sleep: async () => {},
      pollMs: 0,
      step: (p) => Object.assign(state, p),
      ...extra,
    },
  };
}

describe('自動發布：FB Reels', () => {
  it('start → 上傳本機檔 → 縮圖 → finish（PUBLISHED）→ 等狀態 → 網址 → 留言', async () => {
    let polls = 0;
    const { api, calls } = fakeApi((kind, url, p) => {
      if (url.endsWith('/PAGE/video_reels') && p.upload_phase === 'start') return { video_id: 'V1', upload_url: 'https://rupload.facebook.com/video-upload/v27.0/V1' };
      if (kind === 'get' && p.fields === 'status') return { status: { publishing_phase: { status: ++polls > 1 ? 'complete' : 'in_progress' } } };
      if (kind === 'get' && p.fields === 'permalink_url') return { permalink_url: '/reel/V1' };
      return { success: true, id: 'C1' };
    });
    const { ctx, state } = ctxFor(api);
    await publishFacebook(ctx);
    expect(calls.map((c) => c[0] + ' ' + c[1].replace(/^https:\/\/[^/]+\/(v27\.0\/)?/, ''))).toEqual([
      'post PAGE/video_reels',
      'upload video-upload/v27.0/V1',
      'file V1/thumbnails',
      'post PAGE/video_reels',
      'get V1',
      'get V1',
      'get V1',
      'post V1/comments',
    ]);
    expect(calls[3]![2]).toMatchObject({ upload_phase: 'finish', video_id: 'V1', video_state: 'PUBLISHED', description: 'Reels 文案' });
    expect(calls[7]![2]).toMatchObject({ message: '留言「照片」' });
    expect(state).toMatchObject({ status: 'done', postId: 'V1', url: 'https://www.facebook.com/reel/V1', comment: 'done' });
  });

  it('草稿：video_state=DRAFT、等處理完就好、不留言', async () => {
    const { api, calls } = fakeApi((kind, url, p) => {
      if (p.upload_phase === 'start') return { video_id: 'V2' };
      if (p.fields === 'status') return { status: { processing_phase: { status: 'complete' } } };
      return {};
    });
    const { ctx, state } = ctxFor(api, { draft: true });
    await publishFacebook(ctx);
    expect(calls.find((c) => c[2]?.upload_phase === 'finish')![2]).toMatchObject({ video_state: 'DRAFT' });
    expect(calls.some((c) => c[1].endsWith('/comments'))).toBe(false);
    expect(state.status).toBe('draft');
  });

  it('縮圖失敗不算失敗，記成注意事項；處理失敗要丟錯', async () => {
    const { api } = fakeApi((kind, url, p) => {
      if (kind === 'file') throw new PublishError('不支援');
      if (p.upload_phase === 'start') return { video_id: 'V3' };
      if (p.fields === 'status') return { status: { video_status: 'error', processing_phase: { error: { message: '格式不對' } } } };
      return {};
    });
    const { ctx, state } = ctxFor(api);
    await expect(publishFacebook(ctx)).rejects.toThrow(/格式不對/);
    expect(state.warnings?.[0]).toMatch(/縮圖/);
  });
});

describe('自動發布：IG Reels', () => {
  it('建容器（resumable、首圖用公開網址）→ 上傳 → 等 FINISHED → media_publish → 網址 → 留言', async () => {
    let polls = 0;
    const { api, calls } = fakeApi((kind, url, p) => {
      if (url.endsWith('/IG/media')) return { id: 'CON', uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/CON' };
      if (p.fields === 'status_code,status') return { status_code: ++polls > 1 ? 'FINISHED' : 'IN_PROGRESS' };
      if (url.endsWith('/IG/media_publish')) return { id: 'M1' };
      if (p.fields === 'permalink') return { permalink: 'https://www.instagram.com/reel/abc/' };
      return { id: 'C' };
    });
    const { ctx, state } = ctxFor(api);
    await publishInstagram(ctx);
    expect(calls[0]![2]).toMatchObject({ media_type: 'REELS', upload_type: 'resumable', caption: 'Reels 文案', share_to_feed: 'true', cover_url: 'https://x.trycloudflare.com/secret/cover.jpg' });
    expect(calls[1]![1]).toBe('https://rupload.facebook.com/ig-api-upload/v27.0/CON');
    expect(calls.find((c) => c[1].endsWith('/media_publish'))![2]).toMatchObject({ creation_id: 'CON' });
    expect(calls.at(-1)![1]).toMatch(/\/M1\/comments$/);
    expect(state).toMatchObject({ status: 'done', postId: 'M1', url: 'https://www.instagram.com/reel/abc/', comment: 'done' });
  });

  it('IG 處理失敗（ERROR）要丟錯，不會發布', async () => {
    const { api, calls } = fakeApi((kind, url, p) => {
      if (url.endsWith('/IG/media')) return { id: 'CON' };
      if (p.fields === 'status_code,status') return { status_code: 'ERROR', status: 'Error: video too short' };
      return {};
    });
    await expect(publishInstagram(ctxFor(api).ctx)).rejects.toThrow(/ERROR/);
    expect(calls.some((c) => c[1].endsWith('/media_publish'))).toBe(false);
  });

  it('之前已經發出去（有 postId）：不重發，只補留言', async () => {
    const { api, calls } = fakeApi(() => ({ id: 'C' }));
    const prev: PlatformState = { status: 'done', postId: 'M9', comment: '留言失敗：x', updated: '' };
    const { ctx, state } = ctxFor(api, { prev });
    await publishInstagram(ctx);
    expect(calls.map((c) => c[1])).toEqual(['https://graph.facebook.com/v27.0/M9/comments']);
    expect(state.comment).toBe('done');
  });
});

describe('自動發布：Threads', () => {
  it('建容器（影片用公開網址、主題標籤）→ 等 FINISHED → 發布 → 網址 → 回覆自己當第一則留言', async () => {
    let polls = 0;
    const { api, calls } = fakeApi((kind, url, p) => {
      if (url.endsWith('/TID/threads') && p.media_type === 'VIDEO') return { id: 'TC' };
      if (url.endsWith('/TID/threads') && p.media_type === 'TEXT') return { id: 'RC' };
      if (p.fields === 'status,error_message') return { status: ++polls > 1 ? 'FINISHED' : 'IN_PROGRESS' };
      if (url.endsWith('/threads_publish')) return { id: p.creation_id === 'TC' ? 'T1' : 'R1' };
      if (p.fields === 'permalink') return { permalink: 'https://www.threads.com/@oneclick.tw/post/xyz' };
      return {};
    });
    const { ctx, state } = ctxFor(api);
    await publishThreads(ctx);
    expect(calls[0]![2]).toMatchObject({ media_type: 'VIDEO', video_url: 'https://x.trycloudflare.com/secret/video.mp4', text: 'Threads 文案', topic_tag: '施工照片' });
    const reply = calls.find((c) => c[2]?.media_type === 'TEXT')!;
    expect(reply[2]).toMatchObject({ text: '留言「照片」', reply_to_id: 'T1' });
    expect(calls.at(-1)![2]).toMatchObject({ creation_id: 'RC' });
    expect(state).toMatchObject({ status: 'done', postId: 'T1', url: 'https://www.threads.com/@oneclick.tw/post/xyz', comment: 'done' });
  });

  it('沒有公開網址就不發', async () => {
    const { api } = fakeApi(() => ({}));
    await expect(publishThreads(ctxFor(api, { publicUrl: undefined }).ctx)).rejects.toThrow(/公開網址/);
  });
});

describe('自動發布：TikTok（送到草稿匣）', () => {
  it('PKCE：verifier 43–128 個安全字元、challenge 是 SHA-256 十六進位；授權網址帶齊參數、轉回 127.0.0.1', async () => {
    const { createHash } = await import('node:crypto');
    const { pkcePair, tiktokAuthorizeUrl, TIKTOK_REDIRECT } = await import('../src/server/social.ts');
    const { verifier, challenge } = pkcePair();
    expect(verifier).toMatch(/^[A-Za-z0-9\-._~]{43,128}$/);
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('hex'));
    expect(pkcePair().verifier).not.toBe(verifier);
    const u = new URL(tiktokAuthorizeUrl('KEY', 'ST', challenge));
    expect(u.origin + u.pathname).toBe('https://www.tiktok.com/v2/auth/authorize/');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      client_key: 'KEY',
      response_type: 'code',
      scope: 'user.info.basic,video.upload',
      redirect_uri: TIKTOK_REDIRECT,
      state: 'ST',
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    expect(TIKTOK_REDIRECT).toBe('http://127.0.0.1:3455/callback/');
  });

  it('分段：64 MB 以內一次傳完；更大切 10 MB，最後一段吃掉尾巴', async () => {
    const { tiktokChunks } = await import('../src/server/publish.ts');
    expect(tiktokChunks(10_888_065)).toEqual({ chunkSize: 10_888_065, count: 1, ranges: [[0, 10_888_064]] });
    const MB = 1024 * 1024;
    const big = tiktokChunks(100 * MB + 123);
    expect(big.count).toBe(10);
    expect(big.ranges[0]).toEqual([0, 10 * MB - 1]);
    expect(big.ranges.at(-1)).toEqual([90 * MB, 100 * MB + 122]);
  });

  it('init（FILE_UPLOAD）→ PUT 影片 → 等到 SEND_TO_USER_INBOX → 狀態 inbox（不寫成已發布）', async () => {
    const { publishTikTok } = await import('../src/server/publish.ts');
    const { writeFileSync, mkdtempSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const video = join(mkdtempSync(join(tmpdir(), 'tt-')), 'v.mp4');
    writeFileSync(video, Buffer.alloc(1000));
    let polls = 0;
    const { api, calls } = fakeApi((kind, url) => {
      if (url.endsWith('/inbox/video/init/')) return { data: { publish_id: 'P1', upload_url: 'https://open-upload.tiktokapis.com/upload?x=1' }, error: { code: 'ok' } };
      if (url.endsWith('/status/fetch/')) return { data: { status: ++polls > 1 ? 'SEND_TO_USER_INBOX' : 'PROCESSING_UPLOAD' } };
      return {};
    });
    const { ctx, state } = ctxFor(api, { video, tiktokToken: async () => 'TT' });
    await publishTikTok(ctx);
    expect(calls[0]![2]).toEqual({ source_info: { source: 'FILE_UPLOAD', video_size: 1000, chunk_size: 1000, total_chunk_count: 1 } });
    expect(calls[1]).toEqual(['put', 'https://open-upload.tiktokapis.com/upload?x=1', { 'Content-Type': 'video/mp4', 'Content-Range': 'bytes 0-999/1000', range: '0-999' }]);
    expect(calls.filter((c) => c[1].endsWith('/status/fetch/'))).toHaveLength(2);
    expect(state).toMatchObject({ status: 'inbox', postId: 'P1' });
  });

  it('TikTok 處理失敗要丟錯；之前已經送到收件匣就不再送', async () => {
    const { publishTikTok } = await import('../src/server/publish.ts');
    const { api } = fakeApi((kind, url) => {
      if (url.endsWith('/inbox/video/init/')) return { data: { publish_id: 'P2', upload_url: 'https://u' } };
      if (url.endsWith('/status/fetch/')) return { data: { status: 'FAILED', fail_reason: 'duration_check_failed' } };
      return {};
    });
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const video = join(mkdtempSync(join(tmpdir(), 'tt-')), 'v.mp4');
    writeFileSync(video, Buffer.alloc(10));
    await expect(publishTikTok(ctxFor(api, { video, tiktokToken: async () => 'TT' }).ctx)).rejects.toThrow(/duration_check_failed/);
    const none = fakeApi(() => ({}));
    await publishTikTok(ctxFor(none.api, { prev: { status: 'inbox', postId: 'P0', updated: '' } }).ctx);
    expect(none.calls).toEqual([]);
  });

  it('只發 TikTok 不用檢查 Reels、Threads 文案', () => {
    expect(checkTexts({ reels: '', threads: '' }, ['tiktok'])).toEqual([]);
  });
});

describe('自動發布：YouTube（存成私人影片）', () => {
  const YT_TEXTS = { ...TEXTS, youtube: { title: '合約管理教學', description: '說明\n0:00 開場', tags: ['合約管理', '電子合約'] } };

  it('captionTexts 讀 YouTube 標題、說明、標籤（逗號、頓號分開，拿掉 #）', () => {
    const t = captionTexts(parseCaption('## YouTube 標題\n\n合約管理教學\n\n## YouTube 說明\n\n第一行\n第二行\n\n## YouTube 標籤\n\n合約管理, 電子合約、#OneClick\n'));
    expect(t.youtube).toEqual({ title: '合約管理教學', description: '第一行\n第二行', tags: ['合約管理', '電子合約', 'OneClick'] });
    expect(captionTexts(parseCaption('## Reels\n\nx\n')).youtube).toBeUndefined();
  });

  it('checkTexts：沒有 YouTube 段落、標題超過 100 字、有 < >、說明超過 5000 位元組都擋', () => {
    expect(checkTexts({ reels: '', threads: '' }, ['youtube'])).toEqual(['caption.md 沒有「YouTube 標題」那段']);
    const bad = checkTexts({ reels: '', threads: '', youtube: { title: 'a'.repeat(101), description: '<b>' + '字'.repeat(1700), tags: [] } }, ['youtube']);
    expect(bad.join('；')).toMatch(/100/);
    expect(bad.join('；')).toMatch(/< 或 >/);
    expect(bad.join('；')).toMatch(/5,000/);
    expect(checkTexts(YT_TEXTS, ['youtube'])).toEqual([]);
  });

  it('上傳（private、教學分類）→ 縮圖 → 播放清單；私人影片不打留言 API、提醒手動貼；狀態 private（不寫成已發布）', async () => {
    const { publishYouTube } = await import('../src/server/publish.ts');
    const { api, calls } = fakeApi((kind, url) => {
      if (kind === 'resumable') return { id: 'VID1', status: { privacyStatus: 'private' } };
      return {};
    });
    const { ctx, state } = ctxFor(api, { texts: YT_TEXTS, youtubeToken: async () => 'YT', youtube: { thumbnail: '/tmp/t.jpg', playlist: 'PL1', category: '27' } });
    await publishYouTube(ctx);
    expect(calls.map((c) => c[0])).toEqual(['resumable', 'media', 'json']);
    expect(calls[0]![1]).toMatch(/upload\/youtube\/v3\/videos\?uploadType=resumable&part=snippet,status/);
    expect(calls[0]![2]).toMatchObject({ snippet: { title: '合約管理教學', categoryId: '27', tags: ['合約管理', '電子合約'] }, status: { privacyStatus: 'private', selfDeclaredMadeForKids: false } });
    expect(calls[1]![1]).toMatch(/thumbnails\/set\?videoId=VID1/);
    expect(calls[2]![2]).toEqual({ snippet: { playlistId: 'PL1', resourceId: { kind: 'youtube#video', videoId: 'VID1' } } });
    expect(state).toMatchObject({ status: 'private', postId: 'VID1', url: 'https://youtu.be/VID1' });
    expect(state.comment).toMatch(/私人影片不能留言.*置頂留言/);
  });

  it('YT_PRIVACY=public：直接公開（狀態留給 runPublish 標 done）；YouTube 把它鎖成私人時記注意事項', async () => {
    const { publishYouTube } = await import('../src/server/publish.ts');
    const { api } = fakeApi((kind) => (kind === 'resumable' ? { id: 'VID2', status: { privacyStatus: 'private' } } : {}));
    const { ctx, state } = ctxFor(api, { keys: { ...KEYS, YT_PRIVACY: 'public' }, texts: YT_TEXTS, youtubeToken: async () => 'YT' });
    await publishYouTube(ctx);
    expect(state.status).toBeUndefined();
    expect(state.warnings?.join('')).toMatch(/private/);
  });

  it('縮圖、播放清單、留言失敗都不算失敗；之前已經上傳過（有 postId）就不重傳，只補還沒成功的', async () => {
    const { publishYouTube, PublishError } = await import('../src/server/publish.ts');
    const { api, calls } = fakeApi((kind) => {
      if (kind === 'resumable') throw new Error('不應該重傳');
      throw new PublishError('The user is not allowed');
    });
    const { ctx, state } = ctxFor(api, { texts: YT_TEXTS, youtubeToken: async () => 'YT', youtube: { thumbnail: '/tmp/t.jpg', playlist: 'PL1' }, prev: { status: 'private', postId: 'VID0', updated: '' } });
    await publishYouTube(ctx);
    expect(calls.map((c) => c[0])).toEqual(['media', 'json']);
    expect(state.status).toBe('private');
    expect(state.warnings).toHaveLength(2);
    expect(state.comment).toMatch(/私人影片不能留言/);
  });

  it('公開上傳（沒被鎖）才用 API 留言', async () => {
    const { publishYouTube } = await import('../src/server/publish.ts');
    const { api, calls } = fakeApi((kind) => (kind === 'resumable' ? { id: 'VID3', status: { privacyStatus: 'public' } } : {}));
    const { ctx, state } = ctxFor(api, { keys: { ...KEYS, YT_PRIVACY: 'public' }, texts: YT_TEXTS, youtubeToken: async () => 'YT' });
    await publishYouTube(ctx);
    expect(calls.at(-1)![1]).toMatch(/commentThreads/);
    expect(state.comment).toBe('done');
  });

  it('重跑補好縮圖：上次的「縮圖沒設成功」警告要清掉', async () => {
    const { publishYouTube } = await import('../src/server/publish.ts');
    const { api, calls } = fakeApi(() => ({}));
    const { ctx, state } = ctxFor(api, { texts: { ...YT_TEXTS, comment: undefined }, youtubeToken: async () => 'YT', youtube: { thumbnail: '/tmp/t.jpg' }, prev: { status: 'private', postId: 'VID0', warnings: ['縮圖沒設成功'], updated: '' } });
    Object.assign(state, { warnings: ['縮圖沒設成功'] });
    await publishYouTube(ctx);
    expect(calls.map((c) => c[0])).toEqual(['media']);
    expect(state.containerId).toBe('thumbnail');
    expect(state.warnings).toBeUndefined();
  });

  it('播放清單已經加過（重跑）就不重複加', async () => {
    const { publishYouTube } = await import('../src/server/publish.ts');
    const { api, calls } = fakeApi(() => ({}));
    const { ctx } = ctxFor(api, { texts: { ...YT_TEXTS, comment: undefined }, youtubeToken: async () => 'YT', youtube: { thumbnail: '/tmp/t.jpg', playlist: 'PL1' }, prev: { status: 'error', postId: 'VID0', containerId: 'thumbnail', playlist: 'PL1', updated: '' } });
    await publishYouTube(ctx);
    expect(calls).toHaveLength(0);
  });

  it('Google 的 PKCE 是 S256（base64url），授權網址要 offline、prompt=consent、兩個 scope', async () => {
    const { createHash } = await import('node:crypto');
    const { googlePkce, youtubeAuthorizeUrl, YT_REDIRECT, YT_SCOPES } = await import('../src/server/social.ts');
    const { verifier, challenge } = googlePkce();
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
    const u = new URL(youtubeAuthorizeUrl('123-abc.apps.googleusercontent.com', 'ST', challenge));
    expect(u.searchParams.get('redirect_uri')).toBe(YT_REDIRECT);
    expect(u.searchParams.get('access_type')).toBe('offline');
    expect(u.searchParams.get('prompt')).toBe('consent');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('scope')!.split(' ')).toEqual([...YT_SCOPES]);
  });
});
