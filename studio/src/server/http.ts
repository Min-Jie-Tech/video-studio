// HTTP API + 編輯台靜態檔 + 影片串流 + SSE 即時通知。只綁 127.0.0.1。
import { appendFileSync, createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { applyOp } from '../model/dispatch.ts';
import { OpError } from '../model/ops.ts';
import { readingLines } from '../model/reorder.ts';
import { resolvePosition } from '../model/position.ts';
import { fillerSpots, findFillers, fmtTime, isWordKept, joinWords, parseRefs, transcriptLines } from '../model/transcript.ts';
import type { Author } from '../model/types.ts';
import type { Job } from './jobs.ts';
import { BRAND_DIR, HOST, libraryFile, PORT, projectDir, ROOT, STUDIO_DIR, WEB_DIR } from './paths.ts';
import type { ChangeEvent } from './store.ts';
import type { SfxEvent } from '../model/sfx.ts';
import { AUDIO_EXT, expandPath, projectFile, proxyPath, Studio, work } from './studio.ts';
import { type EndingPick, lockEnding } from './ending.ts';
import { endingText, type SuggestOptions } from './ending-pick.ts';
import { loadBrand } from './style.ts';
import { assetLine, type AssetType, type Category, importAsset, type License, searchAssets, updateAsset } from './library.ts';
import { analyzeReference } from './analyze.ts';
import { episodeFilePath, getEpisode, listEpisodes, updateEpisode } from './episodes.ts';
import { hostOf, mountRoot } from './host.ts';
import { insightsView, refreshInsights } from './insights.ts';
import { publishPreview, startPublish } from './publish-jobs.ts';
import { fileStamp } from './parts.ts';
import { followBrandFonts, fontsOf, fontsText, importFont, type ImportResult, MAX_FONT_BYTES, removeFont, saveBrandFonts, sendFont, serveFonts, setBrandFonts, setFontLicense, useFonts, viewFont } from './fonts.ts';
import { applyPack, applyRecipe, listPacks, packText, recipesJson, recipesText } from './packs.ts';

type Params = Record<string, string>;
type Handler = (ctx: { req: IncomingMessage; res: ServerResponse; params: Params; url: URL; body: Record<string, unknown> }) => unknown;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json',
  '.json': 'application/json',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.ttf': 'font/ttf',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.webm': 'video/webm',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.woff2': 'font/woff2',
};

const VIDEO_EXT = /\.(mp4|mov|m4v|mkv|webm|avi|mts|m2ts|3gp)$/i;

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

function text(res: ServerResponse, body: string) {
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

/** 支援 Range，影片才能在瀏覽器裡拖動播放頭 */
function sendFile(req: IncomingMessage, res: ServerResponse, path: string) {
  if (!existsSync(path)) return json(res, 404, { error: `找不到檔案 ${basename(path)}` });
  const size = statSync(path).size;
  const type = MIME[extname(path).toLowerCase()] ?? 'application/octet-stream';
  if (req.method === 'HEAD') {
    const head = () => res.writeHead(200, { 'content-type': type, 'content-length': size }).end();
    if (!req.headers['x-studio']) return head();
    // 片段快取用（parts.ts）：檔案換過內容，用到它的片段就要重畫。讀不到就不給，那邊會當成換過
    return void fileStamp(path)
      .then((mark) => res.setHeader('x-file-stamp', mark))
      .catch(() => {})
      .then(head);
  }
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '');
  if (range) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      res.writeHead(416, { 'content-range': `bytes */${size}` });
      return res.end();
    }
    res.writeHead(206, {
      'content-type': type,
      'content-range': `bytes ${start}-${end}/${size}`,
      'accept-ranges': 'bytes',
      'content-length': end - start + 1,
      'cache-control': 'no-cache',
    });
    createReadStream(path, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { 'content-type': type, 'content-length': size, 'accept-ranges': 'bytes', 'cache-control': 'no-cache' });
  createReadStream(path).pipe(res);
}

async function readRaw(req: IncomingMessage, max: number, tooBig: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw new OpError(tooBig);
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (req.method === 'GET' || req.method === 'HEAD') return {};
  const all = await readRaw(req, 2_000_000, '請求內容太大');
  if (!all.length) return {};
  try {
    return JSON.parse(all.toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new OpError('請求內容不是合法的 JSON');
  }
}

const author = (v: unknown): Author => (v === 'claude' ? 'claude' : v === 'system' ? 'system' : 'you');
const bool = (v: string | null) => v === '1' || v === 'true';

function waitMs(v: unknown, max = 120_000) {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? Math.max(0, Math.min(max, n)) : 0;
}

function jobView(j: Job | undefined) {
  if (!j) return undefined;
  const { id, type, project, label, status, progress, message, result, error, createdAt, endedAt } = j;
  return { id, type, project, label, status, progress: Math.round(progress * 100) / 100, message, result, error, createdAt, endedAt };
}

export function startServer(studio: Studio) {
  const { store, jobs } = studio;
  const routes: { method: string; pattern: RegExp; keys: string[]; handler: Handler; raw: boolean }[] = [];
  /** raw：內容不是 JSON（上傳檔案），由 handler 自己讀 */
  const route = (method: string, path: string, handler: Handler, raw = false) => {
    const keys: string[] = [];
    const pattern = new RegExp(`^${path.replace(/:(\w+)/g, (_, k: string) => (keys.push(k), '([^/]+)'))}$`);
    routes.push({ method, pattern, keys, handler, raw });
  };

  // ── 專案 ────────────────────────────────────────────────
  route('GET', '/api/health', () => ({ ok: true, pid: process.pid, root: STUDIO_DIR }));
  route('GET', '/api/brand', () => loadBrand().shorts);
  // 品牌：色票、logo 網址、框式背景、結尾卡（編輯台「風格」分頁用）
  route('GET', '/api/brand-kit', ({ url: at }) => {
    const id = at.searchParams.get('project');
    const kit = loadBrand(id ? store.get(id).id : undefined).kit;
    if (!kit) return null;
    const url = (f?: string) => (f && f.startsWith(`${BRAND_DIR}/`) ? `/brand-file/${relative(BRAND_DIR, f).split('/').map(encodeURIComponent).join('/')}` : null);
    return {
      name: kit.name,
      colors: kit.colors,
      logo: { light: url(kit.logo.light), dark: url(kit.logo.dark), iconLight: url(kit.logo.iconLight), iconDark: url(kit.logo.iconDark) },
      frameBackground: kit.frameBackground,
      flash: kit.flash ?? null,
      latinFont: kit.latinFont?.family ?? null,
      outro: kit.outro,
    };
  });
  route('GET', '/api/projects', () =>
    store.list().map((p) => ({ id: p.id, name: p.name, version: p.version, updatedAt: p.updatedAt, media: Object.keys(p.media).length })),
  );
  route('POST', '/api/projects', ({ body }) => {
    const name = String(body.name ?? '').trim();
    if (!name) throw new OpError('請提供專案名稱');
    if (typeof body.copy_from === 'string') return store.copy(body.copy_from, name);
    const num = (k: string) => (typeof body[k] === 'number' ? (body[k] as number) : undefined);
    return studio.createProject(name, { fps: num('fps'), width: num('width'), height: num('height') });
  });
  route('GET', '/api/projects/:id', ({ params }) => {
    const p = store.get(params.id!);
    return { project: p, history: store.canUndo(p.id), jobs: jobs.list(p.id).map(jobView) };
  });
  route('GET', '/api/projects/:id/summary', ({ params, res }) => text(res, studio.summary(params.id!)));
  route('GET', '/api/projects/:id/timeline', ({ params, res }) => text(res, studio.timelineText(params.id!)));
  route('GET', '/api/projects/:id/captions.txt', ({ params, res }) => text(res, studio.captionsText(params.id!)));
  route('GET', '/api/projects/:id/effects.txt', ({ params, res }) => text(res, studio.effectsText(params.id!)));
  route('POST', '/api/projects/:id/music', ({ params, body }) =>
    studio.importMusic(params.id!, String(body.path ?? ''), author(body.by), { replace: body.replace !== false }),
  );
  route('GET', '/api/projects/:id/music-info', ({ params, url }) => {
    const len = Number(url.searchParams.get('length'));
    return studio.musicInfo(params.id!, url.searchParams.get('item') ?? '', len > 0 ? len : undefined);
  });
  route('GET', '/api/projects/:id/beats.txt', async ({ params, url, res }) => text(res, await studio.beatsText(params.id!, bool(url.searchParams.get('analyze')))));
  route('GET', '/api/projects/:id/tracks.txt', ({ params, res }) => text(res, studio.tracksText(params.id!)));
  route('GET', '/api/projects/:id/tracks', ({ params }) => studio.tracksJson(params.id!));
  // 疊字檢查（kit/review_cut.py、kit/qa.py 用）：畫出來比對，要算幾十秒
  route('GET', '/api/projects/:id/overlaps', ({ params }) => studio.overlaps(params.id!));
  // 編輯台 Player 用的合成資料（和輸出成品同一份）
  route('GET', '/api/projects/:id/short-props', ({ params }) => {
    studio.queueCaptions(params.id!);
    return studio.shortProps(store.get(params.id!), undefined, { forPlayer: true });
  });

  // ── 逐字稿 ──────────────────────────────────────────────
  route('GET', '/api/projects/:id/transcript', ({ params }) => {
    const p = store.get(params.id!);
    return store.transcripts(p.id).map((t) => ({
      media: t.media,
      sentences: t.sentences.map((s) => ({
        id: s.id,
        words: t.words.slice(s.from, s.to).map((w) => ({ id: w.id, text: w.text, start: w.start, end: w.end, kept: isWordKept(p, t, w), ...(w.filler && { filler: w.filler }) })),
      })),
    }));
  });
  // 現在的內容照播放順序，一句一行，調過順序的接點標出來
  route('GET', '/api/projects/:id/reading.txt', ({ params, res }) => {
    const p = store.get(params.id!);
    return text(res, readingLines(p, store.transcripts(p.id)).join('\n'));
  });
  route('GET', '/api/projects/:id/transcript.txt', ({ params, url, res }) => {
    const p = store.get(params.id!);
    const ts = store.transcripts(p.id);
    if (!ts.length) return text(res, '還沒有逐字稿，請先轉錄');
    const media = url.searchParams.get('media');
    const opts = {
      from: url.searchParams.get('from') ?? undefined,
      to: url.searchParams.get('to') ?? undefined,
      words: bool(url.searchParams.get('words')),
      hideRemoved: bool(url.searchParams.get('hide_removed')),
    };
    const blocks = ts
      .filter((t) => !media || t.media === media)
      .map((t) => {
        // from/to 只適用於包含那句的素材
        const has = (id?: string) => !id || t.sentences.some((s) => s.id === id);
        if (!has(opts.from) || !has(opts.to)) return '';
        return [`## ${t.media} ${p.media[t.media]?.name ?? ''}`, ...transcriptLines(p, t, opts)].join('\n');
      })
      .filter(Boolean);
    text(res, blocks.join('\n\n') || '指定範圍內沒有句子');
  });
  route('GET', '/api/projects/:id/search', ({ params, url, res }) => {
    const q = (url.searchParams.get('q') ?? '').trim();
    if (!q) throw new OpError('請提供搜尋字詞');
    const p = store.get(params.id!);
    const hits: string[] = [];
    for (const t of store.transcripts(p.id)) {
      for (const line of transcriptLines(p, t)) {
        const plain = line.replace(/\[-|-\]/g, '');
        if (plain.replace(/\s/g, '').includes(q.replace(/\s/g, ''))) hits.push(line);
      }
    }
    text(res, hits.length ? hits.join('\n') : `找不到「${q}」`);
  });
  route('GET', '/api/projects/:id/fillers', ({ params, url }) => {
    const p = store.get(params.id!);
    const list = url.searchParams.get('list');
    const { fillers } = loadBrand(p.id);
    const words = list ? list.split(',').map((s) => s.trim()).filter(Boolean) : fillers;
    return store.transcripts(p.id).flatMap((t) => {
      // 量過邊界的（轉錄時聽出來的）排前面，清單比對到的同一個字就不重複列
      const spots = list ? [] : fillerSpots(p, t), seen = new Set(spots.flatMap((s) => s.ref.split('-')));
      return [...spots.map((s) => ({ ref: s.ref, text: s.text, context: `${s.sentence}：…【${s.text}】${s.after}…`, where: s.where })), ...findFillers(p, t, words).filter((h) => !h.ref.split('-').some((r) => seen.has(r)))];
    });
  });

  // ── 剪輯（唯一寫入口） ─────────────────────────────────
  route('POST', '/api/projects/:id/ops', async ({ params, body }) => {
    const id = params.id!;
    const op = String(body.op ?? '');
    const args = (body.args ?? {}) as Record<string, unknown>;
    const by = author(body.by);
    const expected = typeof body.expectedVersion === 'number' ? body.expectedVersion : undefined;
    const prepared = await studio.prepareOp(id, op, args);
    const r = await store.edit(id, by, op, (p) => applyOp(p, store.transcripts(id), op, prepared, by), expected);
    // 調色改了：在背景產生調色預覽
    if (op === 'effects' && args.grade !== undefined && r.changed) studio.ensureGradedProxies(id);
    // 改成跟著人臉裁切：補跑還沒追蹤的素材
    if (op === 'settings' && r.changed) studio.ensureTracking(id);
    return { version: r.project.version, changed: r.changed, summary: r.summary };
  });
  route('POST', '/api/projects/:id/undo', async ({ params, body }) => {
    const r = await store.undo(params.id!, author(body.by));
    return { version: r.project.version, summary: r.summary };
  });
  route('POST', '/api/projects/:id/redo', async ({ params, body }) => {
    const r = await store.redo(params.id!, author(body.by));
    return { version: r.project.version, summary: r.summary };
  });
  route('GET', '/api/projects/:id/log', ({ params, url }) => store.log(params.id!, Number(url.searchParams.get('since') ?? 0), 100));

  // ── 工作：匯入、轉錄、輸出 ─────────────────────────────
  const startJob = async (job: Job, wait: unknown) => jobView(await jobs.wait(job.id, waitMs(wait)));
  route('POST', '/api/projects/:id/import', ({ params, body }) =>
    startJob(studio.importMedia(params.id!, String(body.path ?? ''), author(body.by), body.append !== false), body.wait_ms),
  );
  route('POST', '/api/projects/:id/transcribe', ({ params, body }) =>
    startJob(studio.transcribe(params.id!, typeof body.media === 'string' ? body.media : undefined, body.force === true), body.wait_ms),
  );
  route('POST', '/api/projects/:id/render', async ({ params, body }) =>
    startJob(
      await studio.render(params.id!, body.quality === 'full' ? 'full' : 'preview', {
        clean: typeof body.clean === 'boolean' ? body.clean : undefined,
        overrideLicense: body.overrideLicense === true,
        ahead: body.ahead === true,
      }),
      body.wait_ms,
    ),
  );
  route('POST', '/api/projects/:id/export', ({ params, body }) =>
    startJob(studio.exportFor(params.id!, (Array.isArray(body.formats) ? body.formats : []) as ('fcpxml' | 'srt' | 'overlay')[]), body.wait_ms),
  );
  // ── 風格包與組合技 ──────────────────────────────────────
  route('GET', '/api/text-styles.txt', ({ url, res }) => text(res, studio.textStylesText(url.searchParams.get('project') ?? undefined)));
  route('GET', '/api/text-styles', ({ url }) => loadBrand(url.searchParams.get('project') ?? undefined).textStyles);
  // 影片管理（episodes/ 的單集：成片、首圖、文案、進度）
  route('GET', '/api/episodes', () => listEpisodes());
  route('GET', '/api/episodes/:id', ({ params }) => getEpisode(params.id!));
  route('POST', '/api/episodes/:id', ({ params, body }) =>
    updateEpisode(params.id!, body as { stage?: string; value?: string; platform?: string; published?: boolean }),
  );
  // 自動發布（FB、IG、Threads）：預覽／進度、開始發布。只有使用者在編輯台按（x-studio 標頭、localhost 來源）；不做 MCP 工具
  route('GET', '/api/episodes/:id/publish', ({ params }) => publishPreview(params.id!));
  route('POST', '/api/episodes/:id/publish', ({ params, body }) => startPublish(params.id!, body));
  // 成效（FB、IG）：看存好的、跟 Meta 要最新的（只讀，不改貼文）
  route('GET', '/api/episodes/:id/insights', ({ params }) => insightsView(params.id!));
  route('POST', '/api/episodes/:id/insights', ({ params }) => refreshInsights(params.id!));
  route('GET', '/api/packs', () => listPacks());
  route('GET', '/api/packs/:pack', ({ params, res }) => text(res, packText(params.pack!)));
  route('POST', '/api/projects/:id/pack', async ({ params, body }) => ({
    summary: await applyPack(studio, params.id!, body.pack === null ? null : String(body.pack ?? ''), author(body.by)),
  }));
  // 自己匯入的字型：清單（附這支片缺哪些字）、匯入（編輯台上傳檔案，Claude 給本機路徑）、授權、用在哪裡、存進品牌
  const imported = (r: ImportResult, project: string) => ('choose' in r ? r : { font: viewFont(r.font, project ? fontsOf(studio, project).chars : '') });
  const faceOf = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number(v));
  const tooBig = `字體檔最大 ${MAX_FONT_BYTES / 1024 / 1024} MB`;
  route('GET', '/api/projects/:id/fonts', ({ params }) => fontsOf(studio, params.id!).view);
  route('GET', '/api/projects/:id/fonts.txt', ({ params, res }) => text(res, fontsText(studio, params.id!)));
  route('POST', '/api/fonts/upload', async ({ req, url: at }) =>
    imported(await importFont(await readRaw(req, MAX_FONT_BYTES, tooBig), at.searchParams.get('name') ?? '字型', faceOf(at.searchParams.get('face'))), at.searchParams.get('project') ?? ''), true);
  route('POST', '/api/fonts/import', async ({ body }) => {
    const file = expandPath(String(body.path ?? ''));
    if (!/\.(ttf|otf|ttc|otc|woff2?)$/i.test(file) || !existsSync(file)) throw new OpError(`找不到字體檔：${file}（可以用 TTF、OTF、TTC、WOFF、WOFF2）`);
    if (statSync(file).size > MAX_FONT_BYTES) throw new OpError(tooBig);
    return imported(await importFont(readFileSync(file), basename(file), faceOf(body.face)), typeof body.project === 'string' ? body.project : '');
  });
  route('POST', '/api/fonts/:font/license', ({ params, body }) => {
    const font = setFontLicense(params.font!, body.ok === true, author(body.by), typeof body.note === 'string' ? body.note : undefined);
    return { summary: font.license ? `「${font.family}」已確認可以用在商業影片` : `「${font.family}」改成還沒確認授權，只能做預覽` };
  });
  route('POST', '/api/fonts/:font/remove', ({ params }) => ({ summary: removeFont(studio, params.font!) }));
  route('POST', '/api/projects/:id/fonts', async ({ params, body }) => useFonts(studio, params.id!, body.fonts, author(body.by)));
  route('POST', '/api/projects/:id/fonts/save', async ({ params, body }) => ({ summary: await saveBrandFonts(studio, params.id!, author(body.by)) }));
  // 品牌的固定字型：每種用途直接指定一款；follow＝品牌後來改過，這支片換成現在的
  route('POST', '/api/projects/:id/fonts/brand', async ({ params, body }) => ({ summary: await (body.follow ? followBrandFonts(studio, params.id!) : setBrandFonts(studio, params.id!, body.fonts)) }));
  // 固定片尾：看這支片用哪一款、審片檢查；幫品牌挑三款、選定
  route('GET', '/api/projects/:id/ending', ({ params }) => studio.ending(params.id!));
  route('GET', '/api/projects/:id/ending/check', ({ params }) => studio.endingCheck(params.id!));
  route('GET', '/api/packs/:pack/ending', async ({ params, res }) => text(res, await endingText(params.pack!)));
  route('POST', '/api/packs/:pack/ending/suggest', ({ params, body }) => {
    const { wait_ms, project, ...o } = body as SuggestOptions & { wait_ms?: number; project?: string };
    return startJob(studio.suggestEnding(params.pack!, { ...o, ...(project && { project: store.get(project).id }) }), wait_ms);
  });
  route('POST', '/api/packs/:pack/ending', async ({ params, body }) => ({
    summary: await lockEnding(params.pack!, body as unknown as EndingPick, new Date().toLocaleDateString('sv-SE')),
  }));
  route('GET', '/api/projects/:id/recipes', ({ params }) => recipesJson(store.get(params.id!).id));
  route('GET', '/api/projects/:id/recipes.txt', ({ params, res }) => text(res, recipesText(store.get(params.id!).id)));
  route('POST', '/api/projects/:id/recipe', async ({ params, body }) => ({
    summary: await applyRecipe(
      studio,
      params.id!,
      String(body.recipe ?? ''),
      String(body.word ?? ''),
      typeof body.text === 'string' && body.text.trim() ? body.text.trim() : undefined,
      author(body.by),
    ),
  }));
  route('POST', '/api/analyze', ({ body }) =>
    startJob(
      analyzeReference(jobs, String(body.path ?? ''), {
        transcribe: body.transcribe !== false,
        ocr: body.ocr !== false,
      }),
      body.wait_ms,
    ),
  );
  route('GET', '/api/projects/:id/retro.txt', ({ params, url, res }) => {
    const since = url.searchParams.get('since');
    text(res, studio.retro(params.id!, since ? Number(since) : undefined));
  });
  route('GET', '/api/projects/:id/license.txt', async ({ params, res }) => {
    const p = store.get(params.id!);
    const r = await studio.licenseReport(p);
    const lines = [
      `營利頻道：${p.settings.commercial ? '是（不可商用的素材會被擋）' : '否'}`,
      `用到 ${studio.usedAssets(p).length} 個素材庫素材；沒問題 ${r.ok.length} 個`,
      ...r.problems.map((x) => `⚠ ${x}`),
      ...(r.credits.length ? ['需要標註：', ...r.credits.map((c) => `・${c}`)] : []),
    ];
    text(res, lines.join('\n'));
  });
  route('POST', '/api/projects/:id/tts', ({ params, body }) =>
    studio.tts(
      params.id!,
      {
        text: String(body.text ?? ''),
        at: (body.at as string | number | undefined) ?? 'start',
        voice: typeof body.voice === 'string' ? body.voice : undefined,
        rate: typeof body.rate === 'number' ? body.rate : undefined,
        track: typeof body.track === 'string' ? body.track : undefined,
        gainDb: typeof body.gainDb === 'number' ? body.gainDb : undefined,
      },
      author(body.by),
    ),
  );
  route('POST', '/api/projects/:id/sfx-auto', ({ params, body }) =>
    studio.sfxAuto(
      params.id!,
      {
        dryRun: body.dryRun === true,
        kinds: Array.isArray(body.kinds) ? (body.kinds as SfxEvent[]) : undefined,
        taps: Array.isArray(body.taps) ? (body.taps as unknown[]).map(Number).filter((n) => Number.isFinite(n) && n >= 0) : undefined,
        cues: Array.isArray(body.cues)
          ? (body.cues as unknown[]).flatMap((c) => {
              const o = (c ?? {}) as Record<string, unknown>;
              const t = Number(o.t);
              return typeof o.role === 'string' && Number.isFinite(t) && t >= 0 ? [{ t, role: o.role }] : [];
            })
          : undefined,
      },
      author(body.by),
    ),
  );
  route('GET', '/api/jobs', ({ url }) => jobs.list(url.searchParams.get('project') ?? undefined).map(jobView));
  route('GET', '/api/jobs/:id', async ({ params, url }) => {
    const job = await jobs.wait(params.id!, waitMs(url.searchParams.get('wait_ms')));
    if (!job) throw new OpError(`找不到工作 ${params.id}（服務重啟後工作紀錄會清空）`);
    return jobView(job);
  });

  // ── 預覽 ────────────────────────────────────────────────
  route('GET', '/api/projects/:id/position', ({ params, url }) =>
    resolvePosition(store.get(params.id!), store.transcripts(params.id!), url.searchParams.get('at') ?? '0', {
      source: bool(url.searchParams.get('source')),
    }),
  );
  route('GET', '/api/projects/:id/preview', async ({ params, url }) => {
    const r = await studio.preview(params.id!, url.searchParams.get('at') ?? '0', {
      source: bool(url.searchParams.get('source')),
      longSide: Number(url.searchParams.get('long') ?? 640) || 640,
    });
    return { label: r.label, mime: 'image/jpeg', data: readFileSync(r.file).toString('base64') };
  });
  route('GET', '/api/projects/:id/strip', async ({ params, url }) => {
    const r = await studio.strip(
      params.id!,
      url.searchParams.get('from') ?? undefined,
      url.searchParams.get('to') ?? undefined,
      Number(url.searchParams.get('n') ?? 6),
    );
    return { labels: r.labels, mime: 'image/jpeg', data: readFileSync(r.file).toString('base64') };
  });

  // ── 編輯台的選取（只放記憶體）：Claude 用 selection_get 知道使用者說的「這段」是哪裡 ──
  const selections = new Map<string, { words?: string; item?: string; clip?: string; playhead?: number; at: number }>();
  route('POST', '/api/projects/:id/selection', ({ params, body }) => {
    store.get(params.id!);
    selections.set(params.id!, {
      words: typeof body.words === 'string' ? body.words : undefined,
      item: typeof body.item === 'string' ? body.item : undefined,
      clip: typeof body.clip === 'string' ? body.clip : undefined,
      playhead: typeof body.playhead === 'number' ? body.playhead : undefined,
      at: Date.now(),
    });
    return { ok: true };
  });
  route('GET', '/api/projects/:id/selection.txt', ({ params, res }) => {
    const p = store.get(params.id!);
    const sel = selections.get(p.id);
    if (!sel) return text(res, '使用者在編輯台沒有選取任何東西（或編輯台沒開）');
    const lines: string[] = [];
    if (sel.words) {
      const runs = parseRefs(store.transcripts(p.id), [sel.words]);
      const t = store.transcripts(p.id).find((x) => x.media === runs[0]?.media);
      const words = t && runs[0] ? t.words.slice(runs[0].from, runs[0].to) : [];
      lines.push(`逐字稿：${sel.words}「${joinWords(words.map((w) => w.text))}」`);
    }
    if (sel.item) lines.push(`軌道項目：${sel.item}`);
    if (sel.clip) lines.push(`主軌片段：${sel.clip}`);
    if (sel.playhead !== undefined) lines.push(`播放頭：時間軸 ${fmtTime(sel.playhead / p.fps)}（影格 ${sel.playhead}）`);
    const ago = Math.round((Date.now() - sel.at) / 1000);
    lines.push(`（${ago < 60 ? `${ago} 秒` : `${Math.round(ago / 60)} 分鐘`}前更新）`);
    text(res, lines.join('\n'));
  });

  // ── 封面 ────────────────────────────────────────────────
  route('POST', '/api/projects/:id/cover', async ({ params, body }) => {
    const id = params.id!;
    const by = author(body.by);
    if (body.at !== undefined || body.title !== undefined || body.subtitle !== undefined) {
      const args = { at: body.at, title: body.title, subtitle: body.subtitle };
      await store.edit(id, by, 'cover', (p) => applyOp(p, store.transcripts(id), 'cover', args, by));
    }
    const r = await studio.renderCover(id);
    return { file: r.file, url: r.url, label: r.label, mime: 'image/jpeg', data: readFileSync(r.preview).toString('base64') };
  });

  // ── 素材庫 ──────────────────────────────────────────────
  const libQuery = (url: URL) => ({
    query: url.searchParams.get('q') ?? undefined,
    type: (url.searchParams.get('type') || undefined) as AssetType | undefined,
    category: url.searchParams.get('category') || undefined,
    commercialOnly: bool(url.searchParams.get('commercial')),
  });
  route('GET', '/api/library', ({ url }) => searchAssets({ ...libQuery(url), limit: 200 }));
  route('GET', '/api/library.txt', async ({ url, res }) => {
    const list = await searchAssets(libQuery(url));
    text(res, list.length ? list.map(assetLine).join('\n') : '找不到符合的素材（素材庫在 library/，可以用 library 工具匯入）');
  });
  route('POST', '/api/library/import', async ({ body }) => {
    const asset = await importAsset(expandPath(String(body.path ?? '')), {
      category: body.category as Category | undefined,
      tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
      license: body.license as License | undefined,
    });
    return asset;
  });
  route('POST', '/api/library/update', async ({ body }) => {
    const id = String(body.id ?? '').replace(/^lib:/, '');
    return updateAsset(id, {
      tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
      license: body.license as License | undefined,
    });
  });

  // ── 額度紀錄 ────────────────────────────────────────────
  route('POST', '/api/usage', ({ body }) => {
    const project = typeof body.project === 'string' ? body.project : '';
    if (project && store.exists(project)) {
      const line = JSON.stringify({ at: new Date().toISOString(), tool: body.tool, chars: body.chars, images: body.images, imageBytes: body.imageBytes });
      appendFileSync(join(work(project), 'usage.jsonl'), `${line}\n`);
    }
    return { ok: true };
  });

  // ── 本機檔案瀏覽器（限家目錄） ─────────────────────────
  route('GET', '/api/fs', ({ url }) => {
    // WSL2：影片通常在 Windows 那邊，沒指定就從那裡開始；其他 Linux 沒有 Movies 就從家目錄開始
    const own = homedir();
    const windows = hostOf() === 'wsl' ? `${mountRoot()}c/Users` : null;
    const start = [windows, join(own, 'Movies')].find((d) => d && existsSync(d)) ?? own;
    const target = resolve(expandPath(url.searchParams.get('path') || start));
    const home = [own, windows].find((d) => d && !relative(d, target).startsWith('..'));
    if (!home) throw new OpError('只能瀏覽家目錄裡的資料夾');
    if (!existsSync(target) || !statSync(target).isDirectory()) throw new OpError(`不是資料夾：${target}`);
    // accept=music：音樂檔和影片都列（影片會取出聲音）
    const music = url.searchParams.get('accept') === 'music';
    type Entry = { name: string; path: string; type: 'dir' | 'video' | 'audio'; size?: number; mtime?: number };
    const entries = readdirSync(target, { withFileTypes: true })
      .filter((d) => !d.name.startsWith('.'))
      .flatMap((d): Entry[] => {
        const path = join(target, d.name);
        try {
          if (d.isDirectory()) return [{ name: d.name, path, type: 'dir' }];
          if (d.isFile() && (VIDEO_EXT.test(d.name) || (music && AUDIO_EXT.test(d.name)))) {
            const st = statSync(path);
            return [{ name: d.name, path, type: AUDIO_EXT.test(d.name) ? 'audio' : 'video', size: st.size, mtime: st.mtimeMs }];
          }
        } catch {
          // 沒有權限讀取的項目直接略過
        }
        return [];
      })
      .toSorted((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, 'zh-Hant') : a.type === 'dir' ? -1 : 1));
    return { path: target, parent: target === home ? null : dirname(target), home, entries };
  });

  // ── SSE：專案變更與工作進度 ─────────────────────────────
  const clients = new Set<{ res: ServerResponse; project: string | null }>();
  const broadcast = (event: string, project: string, data: unknown) => {
    for (const c of clients) {
      if (c.project && c.project !== project) continue;
      c.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };
  store.on('change', (e: ChangeEvent) => broadcast('change', e.project, e));
  jobs.on('job', (j: Job) => broadcast('job', j.project, jobView(j)));
  setInterval(() => {
    for (const c of clients) c.res.write(': ping\n\n');
  }, 25_000).unref();

  const server = createServer(async (req, res) => {
    try {
      const host = req.headers.host ?? '';
      // 擋 DNS rebinding：只接受 localhost／127.0.0.1
      if (host !== `localhost:${PORT}` && host !== `127.0.0.1:${PORT}`) return json(res, 403, { error: 'host not allowed' });
      const url = new URL(req.url ?? '/', `http://${host}`);
      // 字體檔：輸出時的網頁在另一個連接埠，要在來源檢查之前處理（只讀、只給這台電腦的網頁）
      if (sendFont(req, res, decodeURIComponent(url.pathname))) return;
      const origin = req.headers.origin;
      if (origin && origin !== `http://localhost:${PORT}` && origin !== `http://127.0.0.1:${PORT}`) {
        return json(res, 403, { error: 'origin not allowed' });
      }
      // 寫入請求必須帶自訂標頭：跨站網頁做不到（會觸發 CORS 預檢，而這裡不回應 CORS）
      if (req.method === 'OPTIONS') return json(res, 403, { error: 'cors not allowed' });
      if (req.method !== 'GET' && !req.headers['x-studio']) return json(res, 403, { error: 'missing x-studio header' });

      const path = decodeURIComponent(url.pathname);
      if (path === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(': connected\n\n');
        const client = { res, project: url.searchParams.get('project') };
        clients.add(client);
        req.on('close', () => clients.delete(client));
        return;
      }
      const media = /^\/media\/([^/]+)\/([^/]+)$/.exec(path);
      if (media) {
        store.get(media[1]!);
        return sendFile(req, res, proxyPath(media[1]!, basename(media[2]!, '.mp4')));
      }
      // 輸出成品時，疊在其他軌道的專案素材用原檔
      const original = /^\/media-original\/([^/]+)\/([^/]+)$/.exec(path);
      if (original) {
        const m = store.get(original[1]!).media[original[2]!];
        if (!m) return json(res, 404, { error: `找不到素材 ${original[2]}` });
        return sendFile(req, res, m.path);
      }
      const pf = /^\/project-file\/([^/]+)\/(.+)$/.exec(path);
      if (pf) {
        const file = projectFile(pf[1]!, pf[2]!);
        if (!file) return json(res, 403, { error: '不在專案的工作檔資料夾裡' });
        return sendFile(req, res, file);
      }
      if (path.startsWith('/library/')) {
        const file = libraryFile(path.slice('/library/'.length));
        if (!file) return json(res, 403, { error: '不在素材庫裡' });
        return sendFile(req, res, file);
      }
      const out = /^\/out\/([^/]+)\/([^/]+)$/.exec(path);
      if (out) return sendFile(req, res, join(projectDir(out[1]!), 'out', basename(out[2]!)));
      // 輸出時 Remotion 讀取剪接好的中間檔
      const cut = /^\/work\/([^/]+)\/(render|preview|ending)\/([^/]+)$/.exec(path);
      if (cut) return sendFile(req, res, join(projectDir(cut[1]!), 'work', cut[2]!, basename(cut[3]!)));
      // 人後大字的去背遮罩（kit/person.mjs 算的，一格一張）
      const person = /^\/person\/([^/]+)\/([0-9a-f]+)\/(\d+\.png)$/.exec(path);
      if (person) return sendFile(req, res, join(projectDir(person[1]!), 'work', 'person', `person-${person[2]!}`, 'out', person[3]!));
      const graded = /^\/media-graded\/([^/]+)\/([^/]+)\/([0-9a-f]+)$/.exec(path);
      if (graded) return sendFile(req, res, studio.gradedProxyPath(graded[1]!, basename(graded[2]!), graded[3]!));
      const thumb = /^\/thumb\/([^/]+)\/(m\d+)\.jpg$/.exec(path);
      if (thumb) return sendFile(req, res, await studio.mediaThumb(decodeURIComponent(thumb[1]!), thumb[2]!));
      // 品牌設計系統的樣式板（只開放 kit/motion/ 的 board*.png、board*.mp4，編輯台「素材」頁用）
      const kitBoard = /^\/kit-board\/(board(?:-fx)?\.(?:png|mp4))$/.exec(path);
      if (kitBoard) {
        const f = join(ROOT, 'kit', 'motion', kitBoard[1]!);
        if (!existsSync(f)) return json(res, 404, { error: `還沒有 ${kitBoard[1]}（用 kit/render-html.mjs 算樣式板）` });
        return sendFile(req, res, f);
      }
      // 品牌 logo（只開放 brand/ 裡的圖片）
      const brandFile = /^\/brand-file\/(.+\.(png|jpe?g|webp|svg))$/i.exec(path);
      if (brandFile) {
        const f = resolve(BRAND_DIR, brandFile[1]!);
        if (!f.startsWith(`${BRAND_DIR}/`)) return json(res, 403, { error: 'forbidden' });
        return sendFile(req, res, f);
      }
      // 影片管理：單集資料夾裡的成片、首圖（?download=檔名 → 下載）
      const epf = /^\/episode-file\/([^/]+)\/(.+)$/.exec(path);
      if (epf) {
        const file = episodeFilePath(epf[1]!, epf[2]!);
        if (!file) return json(res, 404, { error: '找不到檔案' });
        const dl = url.searchParams.get('download');
        if (dl) res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(dl)}`);
        return sendFile(req, res, file);
      }
      const font = /^\/fonts\/([^/]+)$/.exec(path);
      if (font) return sendFile(req, res, join(STUDIO_DIR, 'remotion-public', 'fonts', basename(font[1]!)));
      if (path.startsWith('/api/')) {
        for (const r of routes) {
          if (r.method !== req.method) continue;
          const m = r.pattern.exec(path);
          if (!m) continue;
          const params = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]!]));
          const body = r.raw ? {} : await readBody(req);
          const result = await r.handler({ req, res, params, url, body });
          if (!res.headersSent) json(res, 200, result ?? { ok: true });
          return;
        }
        return json(res, 404, { error: `沒有這個 API：${req.method} ${path}` });
      }
      // 編輯台
      if (path === '/' || path === '/index.html') return sendFile(req, res, join(WEB_DIR, 'index.html'));
      const asset = join(WEB_DIR, 'dist', basename(path));
      if (path.startsWith('/dist/') && existsSync(asset)) return sendFile(req, res, asset);
      json(res, 404, { error: 'not found' });
    } catch (err) {
      const status = err instanceof OpError ? 400 : 500;
      if (status === 500) console.error(err);
      if (!res.headersSent) json(res, status, { error: err instanceof Error ? err.message : String(err) });
      else res.end();
    }
  });
  serveFonts();
  server.listen(PORT, HOST);
  return server;
}

