// Studio 的功能層：匯入、轉錄、預覽、輸出。HTTP API 和 MCP 都透過這裡。
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { extractAudio, frameJpeg, gradeFilter, loudnessReport, makeGradedProxy, makeProxy, measureChannels, measureLufs, normalizeLoudness, probe, renderSegments, run, tileJpegs } from '../media/ffmpeg.ts';
import { applyOp } from '../model/dispatch.ts';
import { FUNCTIONAL_ROLES, pickSfxVariants, planAutoSfx, type SfxCandidate, type SfxEvent } from '../model/sfx.ts';
import { buildCaptionPages, type CaptionPage, captionLines, captionSettings, textWidth, timelineWords } from '../model/captions.ts';
import { buildStages, STAGE_CAPTION_H, STAGE_CAPTION_Y, type StageSpan } from '../model/stage.ts';
import { type BakedText, bakedText, coversAll, mediaIdOf, type TextScan } from '../model/baked.ts';
import { ACTS, byShot, type CaptionAct, cardNeeds, cardTurn, fxCues, isWordFx, lostFx, MAX_WORD_FX, settleShots, shadeFaces } from '../model/capfx.ts';
import { centeredGainDb, channelNote, mainChannel } from '../model/channels.ts';
import { avoidY, clearY, cropLeft, cropXExpr, type ReframeKeys, reframeKeys, type TrackData, visibleFraction, xAt } from '../model/reframe.ts';
import { buildPops, buildTransitions, computeFraming, effectLines, type EffectRules, effectSettings } from '../model/effects.ts';
import { layersOf, mainAudioOf, naturalFrames, resolveAnchor, resolveItems, speechSpans, trackLines } from '../model/tracks.ts';
import { appendMedia, layout, OpError, timelineDuration, timelineToSource } from '../model/ops.ts';
import { resolvePosition, sentenceAt } from '../model/position.ts';
import { PLATFORM_LIMITS } from '../model/project.ts';
import { applyCorrections, buildTranscript, fmtTime, parseRefs, type RawTranscript } from '../model/transcript.ts';
import type { Author, CaptionStyle, Media, Project, Settings, Track, TrackRole } from '../model/types.ts';
import { ANIM_IN, ANIM_LOOP, ANIM_NAMES, ANIM_OUT, animText } from '../model/anim.ts';
import { advance, plainLines } from '../model/textmetrics.ts';
import { BEAT_KIND_NAMES, type BeatMark, beatGrid, buildBeatHits, type MusicPlacement } from '../model/beats.ts';
import { suggestSections } from '../model/music.ts';
import { faceExtent, faceFocus, faceFraming } from '../model/face-room.ts';
import { buildFocus, type FocusSpan } from '../model/focus.ts';
import { resolveCta } from '../model/brand.ts';
import { WIDE_ZONE } from '../model/ending.ts';
import { EMPHASIS, EMPHASIS_NAMES } from '../model/textstyle.ts';
import { frameBox, frameGuides, mainAspect } from '../model/layout.ts';
import { PLATFORMS, type SafeZone, zoneFor } from '../model/safezone.ts';
import { retroDiff, retroText } from '../model/retro.ts';
import type { AudioLayer, EndingProps, FrameProps, ShortProps, VideoSource, VisualLayer } from '../remotion/props.ts';
import { fromWindowsPath, hostOf, mountRoot } from './host.ts';
import { isOver, type Job, JobManager } from './jobs.ts';
import { checkReused, cutKey, type Drawn, drawPicture, drawSound, fileStamp, joinParts, type PartsJob, pruneParts } from './parts.ts';
import { toFcpxml, toSrt } from './export.ts';
import { buildFx, cutBehind, measureLoudness, needsCut, savedLoudness, toneName, lightKey, measureLight, savedLight, type Spot } from './capfx.ts';
import { cornerLogo, logoBox } from '../model/arrange.ts';
import { levelRuns, orderedRuns, reorderJoins, type RunGain } from '../model/reorder.ts';
import { arrangeLayout, captionSize, cardBox, hookLook } from './layout.ts';
import { findOverlaps } from './overlap.ts';
import { fontProblems, ownFonts, pickFonts, pickTitle } from './fonts.ts';
import { packLockWarnings } from './packs.ts';
import { analyzeBeats, cachedBeats, waveform } from './beats.ts';
import { cachedAsset, getAsset, importAsset, listAssets, updateAsset } from './library.ts';
import type { Brand, BrandKit } from './style.ts';
import { buildEnding, endingAudio, endingInfo, endingSeal, OWNER } from './ending.ts';
import { checkEnding } from './ending-check.ts';
import { packExists, suggestEndings, type SuggestOptions } from './ending-pick.ts';
import { cutStill } from '../../../kit/person.mjs';
import { synthesize } from './tts.ts';
import { BASE_URL, BRAND_DIR, ensureDir, libraryFile, MEDIA_AI_DIR, projectDir } from './paths.ts';
import { renderFrame, renderVideo } from './remotion.ts';
import { applyState, type ChangeEvent, EDIT_KEYS, ProjectStore } from './store.ts';
import { loadBrand, packBrand } from './style.ts';

const VIDEO_EXT = /\.(mp4|mov|m4v|mkv|webm|avi|mts|m2ts|3gp)$/i;
export const AUDIO_EXT = /\.(mp3|m4a|aac|wav|aiff?|flac|ogg|opus)$/i;

/** 影片取出聲音時記下來源，同一支影片再匯入就不用重取 */
const originKey = (file: string) => {
  const st = statSync(file);
  return `${file}|${st.size}|${Math.round(st.mtimeMs)}`;
};
const IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i;

export function expandPath(p: string): string {
  const s = hostOf() === 'wsl' ? fromWindowsPath(p, mountRoot()).trim() : p.trim();
  if (s === '~' || s.startsWith('~/')) return join(homedir(), s.slice(1));
  return isAbsolute(s) ? s : resolve(s);
}

export const work = (id: string, ...sub: string[]) => ensureDir(join(projectDir(id), 'work', ...sub));

/** 專案的工作檔（目前只開放 work/tts/），擋掉跳出資料夾的路徑 */
export function projectFile(id: string, rel: string): string | null {
  const base = join(projectDir(id), 'work');
  const path = resolve(base, rel);
  return path.startsWith(`${join(base, 'tts')}/`) ? path : null;
}

/** 是不是同一支影片：檔名會變（手機每次傳都可能不同），看長度、大小、有沒有聲音 */
export const sameVideo = (m: Pick<Media, 'durationFrames' | 'width' | 'height' | 'hasAudio'>, v: { duration: number; width: number; height: number; hasAudio: boolean }, fps: number) =>
  Math.abs(m.durationFrames - Math.floor(v.duration * fps)) <= 1 && m.width === v.width && m.height === v.height && m.hasAudio === v.hasAudio;

export function proxyPath(id: string, media: string) {
  return join(projectDir(id), 'work', 'proxy', `${media}.mp4`);
}

const orientation = (w: number, h: number) => (w === h ? '方形' : w > h ? '橫式' : '直式');
const STYLE_NAME: Record<CaptionStyle, string> = { word_pop: '逐字彈跳', karaoke: '卡拉 OK', static: '靜態', bold: '大字幕', smart: '隨內容變化' };
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err)).split('\n')[0]!.slice(0, 200);

export class Studio {
  constructor(
    readonly store = new ProjectStore(),
    readonly jobs = new JobManager(),
  ) {
    // 專案一改，先跑的成品就過期了：馬上停掉，把電腦讓出來（畫好的片段會留著，下次輸出接著用）
    this.store.on('change', (e: ChangeEvent) => {
      if (this.ahead?.project === e.project && this.ahead.version !== e.version) this.stopAhead('專案改了，之後再輸出');
    });
  }

  /** 審片通過後先在背景輸出的成品（同時最多一個） */
  private ahead: { job: Job; project: string; version: number; quality: string; clean: boolean } | null = null;

  private stopAhead(why: string) {
    if (this.ahead) this.jobs.cancel(this.ahead.job.id, why);
    this.ahead = null;
  }

  createProject(name: string, opts: { fps?: number; width?: number; height?: number } = {}): Project {
    const { pacing, captions, effects } = loadBrand();
    const settings: Partial<Settings> = Object.fromEntries(Object.entries(pacing).filter(([, v]) => v !== undefined));
    return this.store.create(name, { ...opts, settings, captionStyle: captions.style, jumpZoom: effects.jumpZoom });
  }

  /**
   * 合成元件的輸入。預設影片層是「時間軸片段 + 代理檔」（預覽圖、編輯台用）；
   * 輸出成品時改用已剪好的一支影片（baked）。forPlayer：編輯台用相對網址載入影片和字型。
   */
  /** 素材網址：編輯台用相對網址；輸出成品用專案素材原檔，其他情況用代理檔 */
  private srcUrl(p: Project, src: string, opts: { forPlayer?: boolean; final?: boolean }): string {
    const base = opts.forPlayer ? '' : BASE_URL;
    if (src.startsWith('lib:')) return `${base}/library/${src.slice(4).split('/').map(encodeURIComponent).join('/')}`;
    if (src.startsWith('proj:')) return `${base}/project-file/${encodeURIComponent(p.id)}/${src.slice(5).split('/').map(encodeURIComponent).join('/')}`;
    return `${base}/${opts.final ? 'media-original' : 'media'}/${encodeURIComponent(p.id)}/${src}`;
  }

  shortProps(p: Project, video?: VideoSource, opts: { forPlayer?: boolean; final?: boolean; muteRoles?: TrackRole[] } = {}): ShortProps {
    // 框式版型時疊上 style.yaml 的 framed 區塊（字在版型背景上，配色不同）
    const brand = loadBrand(p.id, { framed: Boolean(p.settings.layout) });
    const brandOnVideo = p.settings.layout ? loadBrand(p.id) : brand;
    const cs = captionSettings(p);
    const placed = layout(p);
    const base = opts.forPlayer ? '' : BASE_URL;
    const fx = brand.effects;
    const transcripts = this.store.transcripts(p.id);
    const pops = buildPops(p, transcripts, fx.rules);
    const ms = (v: number | undefined) => Math.round(((v ?? 0) / 1000) * p.fps);

    // 其他軌道：影像在下、文字在上（各自依 layers 順序）；隱藏的軌道與被剪掉的項目不出現
    const resolved = resolveItems(p, transcripts).filter((r) => r.state !== 'missing');
    const tracks = layersOf(p);
    const anySolo = tracks.some((t) => t.kind === 'audio' && t.solo);
    const visuals: VisualLayer[] = [];
    for (const kind of ['video', 'text'] as const) {
      for (const t of tracks.filter((x) => x.kind === kind && !x.hidden)) {
        for (const r of resolved.filter((x) => x.track === t)) {
          const it = r.item;
          if (kind === 'video' && it.src!.endsWith('.json')) {
            visuals.push({
              kind: 'lottie',
              id: it.id,
              start: r.start,
              end: r.end,
              animation: this.lottieData(it.src!),
              loop: Boolean(it.loop),
              ...(it.box && { box: it.box }),
              ...(it.opacity !== undefined && { opacity: it.opacity }),
            });
            continue;
          }
          if (kind === 'text') {
            const template = it.template ?? (t.role === 'caption' ? 'subtitle' : 'title');
            const def = brand.textDefaults[template];
            const spec = brand.textStyles[it.style ?? def?.style ?? ''];
            // 框式版型：同一個字卡如果被排到影片上，改用一般（不是 framed）的樣式
            const onVideo = brandOnVideo.textStyles[it.style ?? brandOnVideo.textDefaults[template]?.style ?? ''];
            const anim = it.anim || def?.anim ? { ...def?.anim, ...it.anim } : undefined;
            visuals.push({
              kind: 'text',
              id: it.id,
              start: r.start,
              end: r.end,
              text: it.text ?? '',
              template,
              ...(it.pos && { pos: it.pos }),
              ...(it.scale && { scale: it.scale }),
              ...(spec && { styleSpec: spec }),
              ...(onVideo && onVideo !== spec && JSON.stringify(onVideo) !== JSON.stringify(spec) && { videoSpec: onVideo }),
              ...(anim && { anim }),
              ...(it.fx && { fx: it.fx }),
            });
          } else {
            visuals.push({
              kind: 'video',
              id: it.id,
              start: r.start,
              end: r.end,
              src: this.srcUrl(p, it.src!, opts),
              image: IMAGE_EXT.test(it.src!),
              trimBefore: (it.trimBefore ?? 0) + r.shift,
              ...(it.box && { box: it.box }),
              ...(it.mask && { mask: it.mask }),
              ...(it.opacity !== undefined && { opacity: it.opacity }),
              ...(it.blend && { blend: it.blend }),
              ...(it.backdrop && { backdrop: it.backdrop }),
              ...(it.drift && { drift: it.drift }),
              ...(it.gainDb !== undefined && { gainDb: it.gainDb }),
            });
          }
        }
      }
    }
    const audio: AudioLayer[] = [];
    const audible = (x: Track) => x.kind === 'audio' && !x.muted && (!anySolo || x.solo) && !(x.role && opts.muteRoles?.includes(x.role));
    for (const t of tracks.filter(audible)) {
      for (const r of resolved.filter((x) => x.track === t)) {
        const it = r.item;
        const natural = naturalFrames(p, it);
        audio.push({
          id: it.id,
          start: r.start,
          end: r.end,
          src: this.srcUrl(p, it.src!, { ...opts, final: false }),
          trimBefore: (it.trimBefore ?? 0) + r.shift,
          ...(natural !== undefined && { length: natural + (it.trimBefore ?? 0) }),
          loop: Boolean(it.loop),
          gainDb: (t.gainDb ?? 0) + (it.gainDb ?? 0),
          fadeIn: ms(it.fadeInMs),
          fadeOut: ms(it.fadeOutMs),
          duck: t.role === 'bgm',
        });
      }
    }
    // 卡點：背景音樂的拍點換算到時間軸上（還沒分析的音樂在背景分析，好了編輯台會重新整理）
    const grid = this.beatGridOf(p, resolved);
    const ma = mainAudioOf(p);
    const grade = this.gradeOf(p);
    const mainSrc = (media: string) => {
      if (grade && !opts.final && existsSync(this.gradedProxyPath(p.id, media, grade.hash))) {
        return `${base}/media-graded/${encodeURIComponent(p.id)}/${media}/${grade.hash}`;
      }
      return `${base}/${opts.final ? 'media-original' : 'media'}/${encodeURIComponent(p.id)}/${media}`;
    };
    const kit = brand.kit;
    // 框式版型：框的位置大小，字幕放框下方、標題放框上方、爆字放框中央
    const frame = this.frameOf(p, kit?.frameBackground);
    const zone = this.zoneOf(p);
    const guides = frame ? frameGuides(frame, p.height, zone) : null;
    const captionY = guides?.captionY ?? brand.captions.look.positionY;
    // 字幕的花字樣式、每頁進場動畫：專案設定優先，否則用 style.yaml
    const capStyle = brand.textStyles[cs.textStyle ?? brand.captions.textStyle ?? ''];
    const capAnim = cs.anim ?? brand.captions.anim;
    const smart = cs.style === 'smart';
    const rules = { ...brand.captions.rules, ...((cs.phrasing || smart) && { phrasing: true }) };
    // 大字幕：每頁字少一點（字放大後一行才放得下）；隨內容變化會自己排兩行，可以多兩個字
    if (cs.style === 'bold') rules.maxChars = Math.min(rules.maxChars, 8);
    if (smart && brand.captions.fx.rows !== 1) rules.maxChars += 2;
    // 使用者自己匯入的字型：排版用字型自己的寬度，斷頁、縮小、檢查都照這個算
    const picks = cs.enabled ? pickFonts(cs.fonts, brand.fonts) : {};
    const use = ownFonts(picks, [...transcripts.flatMap((t) => t.words.map((w) => w.text)), ...Object.values(cs.edits).flatMap((e) => [e.text ?? '', e.title ?? ''])].join(''), Boolean(opts.forPlayer));
    if (use) rules.wide = (t) => Math.max(textWidth(t), use.em(t, 'main'));
    const pages = cs.enabled ? buildCaptionPages(p, transcripts, rules) : [];
    if (use && !smart) for (const w of pages.flatMap((g) => g.words)) w.w = use.em(w.text, w.highlight ? 'key' : 'main', advance);
    // 開頭大字、字卡、爆字：用同一套字型，寬度一樣照字型自己的算
    const cards = visuals.filter((v) => v.kind === 'text');
    const titles = cards.length + pops.length ? pickTitle(cs.fonts, brand.fonts) : {};
    const big = ownFonts(titles, [...cards, ...pops].map((x) => x.text).join(''), Boolean(opts.forPlayer));
    const wideOf = (text: string) => plainLines(text).map((l) => big!.em(l, 'main', advance));
    if (big) for (const v of cards) v.wide = wideOf(v.text);
    // 角落 logo 佔的位置：人後大字、字幕都要讓開
    const corner = p.settings.brand?.watermark && brand.kit ? logoBox(cornerLogo(brand.kit.watermark, zone), p.width, p.height) : null;
    // 示意動畫：那幾秒畫面是動畫，字幕固定放在前面的矮牆上，不用讓開臉
    const stage = buildStages(p, transcripts), staged = (a: number, b: number) => stage.spans.some((s) => (a + b) / 2 >= s.start && (a + b) / 2 < s.end);
    const smartFx = cs.enabled && smart ? buildFx({ p, staged: stage.spans.map((s) => [s.start, s.end] as const), ...(corner && { logo: corner }), transcripts, brand, pages, visuals, frame, zone, captionY, track: this.mainTrack(p), base, forPlayer: Boolean(opts.forPlayer), ...(use && { wide: use.em }) }) : null;
    // 左右邊界依這個專案的平台安全區（右邊避開按鈕欄）
    const look: ShortProps['look'] = {
      ...brand.captions.look,
      positionY: captionY,
      safeLeft: zone.left,
      safeRight: Math.max(zone.right, zone.column?.width ?? 0),
      safeEdge: zone.right,
      ...(opts.forPlayer && { fontSrc: '/fonts/NotoSansTC-Black.ttf' }),
      ...(kit?.latinFont && {
        latin: { family: `Studio ${kit.latinFont.family}`, file: kit.latinFont.file, ...(opts.forPlayer && { src: `/fonts/${encodeURIComponent(kit.latinFont.file)}` }) },
      }),
    };
    const captionPx = cs.enabled ? captionSize({ style: cs.style, scale: cs.scale, fx: smartFx?.fx } as ShortProps['captions'], look) : look.size;
    // 框式版型的標題區另外排
    const textLook = guides
      ? {
          ...brand.textLook,
          hook: { ...brand.textLook.hook, y: guides.titleY },
          title: { ...brand.textLook.title, y: guides.titleY },
          headline: { ...brand.textLook.headline, y: guides.titleY },
        }
      : hookLook(brand.textLook, captionPx);
    // 手動擺好位置的字卡（常見的是開頭大字）不會自己讓開，換字幕讓它
    const pinned = cards.filter((v) => v.pos).map((v) => {
      const b = cardBox(v, textLook, look, p.width, p.height);
      return { id: v.id, start: v.start, end: v.end, box: [b.x - b.w / 2, b.y - b.h / 2, b.w, b.h] };
    });
    // 框式版型的字幕在框外，不會壓到人臉
    if (smartFx && !frame) {
      const margin = Math.max(zone.left, zone.right, zone.column?.width ?? 0);
      const labels = [...this.bakedIn(p, visuals), ...pinned];
      const under = (a: number, b: number) => pinned.filter((l) => l.start < b && l.end > a).map((l) => l.id).join();
      const { size, tone, maxHeight, pages: planned } = smartFx.fx;
      smartFx.fx.pages = settleShots(
        smartFx.fx.pages.map((g) => ({
          page: staged(g.start, g.end) && g.y === undefined ? { ...g, y: STAGE_CAPTION_Y, maxHeight: STAGE_CAPTION_H } : g,
          // 手動擺好的字卡在的那幾頁另外算高度，字卡收掉就回到平常的位置
          shot: `${staged(g.start, g.end) ? '示意動畫' : this.shotAt(p, g.start, g.end, visuals)}${under(g.start, g.end) && `｜${under(g.start, g.end)}`}`,
          faces: p.settings.avoidFaces === false || staged(g.start, g.end) ? [] : this.facesIn(p, g.start, g.end, visuals),
          labels: [...labels.filter((l) => l.start < g.end && l.end > g.start).map((l) => l.box), ...(corner ? [corner] : [])],
        })),
        { want: captionY, H: p.height, W: p.width, top: zone.top, bottom: 1 - zone.bottom, size, tone, ...(maxHeight && { maxHeight }), maxWidth: (1 - 2 * margin) * p.width },
      ).map((g) => shadeFaces(g, staged(g.start, g.end) ? [] : this.facesIn(p, g.start, g.end, visuals)));
      smartFx.fx.issues.push(...lostFx(planned, smartFx.fx.pages));
    }
    // 一般字幕也讓開手動擺好的字卡；同一張字卡底下的幾頁一起換高度
    const clearPages = (list: CaptionPage[]): CaptionPage[] => list.map((g) => {
      const boxes = pinned.filter((l) => l.start < g.end && l.end > g.start && l.box[0]! < 0.92 && l.box[0]! + l.box[2]! > 0.08).map((l) => l.box);
      if (!boxes.length) return g;
      const faces = frame || p.settings.avoidFaces === false ? [] : this.facesIn(p, g.start, g.end, visuals);
      const half = (captionPx * 0.8) / p.height;
      const y = clearY(boxes, g.y ?? captionY, half, zone.top, 1 - zone.bottom, (at) => (faces.some((f) => f[1]! < at + half && f[1]! + f[3]! > at - half) ? 0.5 : 0));
      return y === undefined || y === (g.y ?? captionY) ? g : { ...g, y };
    });
    const props: ShortProps = {
      fps: p.fps,
      width: p.width,
      height: p.height,
      durationInFrames: placed.at(-1)?.end ?? 0,
      fit: p.settings.fit,
      frame,
      video: video ?? {
        kind: 'segments',
        segments: placed.map((c) => ({
          from: c.start,
          duration: c.end - c.start,
          ...(c.speed && { playbackRate: c.speed }),
          ...(c.gainDb && { gainDb: c.gainDb }),
          src: mainSrc(c.media),
          ...(this.reframeFor(p, c.media) && { reframe: this.reframeFor(p, c.media)! }),
          trimBefore: c.in,
        })),
      },
      captions: cs.enabled
        ? {
            style: cs.style,
            pages: smartFx ? pages : clearPages(frame ? pages : this.withFaceY(p, pages, captionY, visuals)),
            ...(smartFx && { fx: smartFx.fx }),
            ...(use && { own: use.own }),
            ...(cs.scale && { scale: cs.scale }),
            ...(cs.box && { box: true }),
            ...(capStyle && { styleSpec: capStyle }),
            emphasis: cs.emphasis ?? brand.captions.emphasis,
            ...(capAnim && { anim: capAnim }),
          }
        : null,
      look,
      framing: this.faceFramings(p, fx.rules, pops, (a, b) => Boolean(frame) || stage.spans.some((s) => s.start < b && s.end > a)),
      punches: pops.filter((e) => e.zoom).map((e) => ({ start: e.start, end: e.end, amount: fx.rules.punchAmount })),
      pops: pops.map(({ id, start, end, text, style, fx: act }) => {
        const spec = brand.textStyles[style ?? fx.popStyle ?? ''];
        return { id, start, end, text, ...(spec && { styleSpec: spec }), ...(big && { wide: wideOf(text) }), ...(act && { fx: act }) };
      }),
      ...(big && { titleFonts: big.own }),
      effectLook: guides ? { ...fx.look, popY: guides.popY } : fx.look,
      visuals,
      audio,
      mainGainDb: ma.muted || anySolo ? null : ma.gainDb,
      speech: speechSpans(p, transcripts, Math.round(0.3 * p.fps)),
      duck: { db: brand.audio.bgm.duckDb, rampFrames: Math.max(1, ms(brand.audio.bgm.rampMs)) },
      textLook,
      transitions: buildTransitions(p).map(({ at, type, frames }) => ({ at, type, frames })),
      grain: effectSettings(p).grain ?? 0,
      vignette: effectSettings(p).vignette ?? 0,
      focus: [],
      beats: grid,
      beatHits: buildBeatHits(p, transcripts, grid),
      ...(kit?.flash && { flashColor: kit.flash }),
    };
    props.focus = frame ? buildFocus(p, transcripts) : this.faceFocuses(p, buildFocus(p, transcripts), props.framing);
    if (stage.spans.length) {
      props.stages = this.stageView(p, stage.spans, props, brand);
      // 動畫自己會打開、收回，那裡不再疊轉場
      props.transitions = props.transitions.filter((t) => !stage.spans.some((s) => t.at + t.frames > s.start && t.at - t.frames < s.end));
    }
    if (kit) this.applyBrandMarks(p, props, brand, zone, base);
    const done = arrangeLayout(props, zone, (a, b) => (p.settings.avoidFaces === false ? [] : this.facesIn(p, a, b, visuals)));
    const clash = stage.spans.flatMap((s) => visuals.filter((v) => v.start < s.end && v.end > s.start).map((v) => ({ at: s.start, ids: [s.id, v.id], message: `示意動畫（${fmtTime(s.start / p.fps)}）和${v.kind === 'text' ? `字卡「${v.text.replaceAll('\n', ' ')}」` : '插入畫面'}的時間重疊：動畫換到後面一點的句子` })));
    clash.push(...stage.spans.flatMap((s) => (props.focus ?? []).filter((z) => z.start < s.end && z.end > s.start).map(() => ({ at: s.start, ids: [s.id], message: `示意動畫（${fmtTime(s.start / p.fps)}）和鏡頭推近在同一句：推近會看不到，換到別句` }))));
    const issues = [...stage.issues.map((message) => ({ at: 0, ids: [] as string[], message })), ...clash].map((x) => ({ kind: 'stage' as const, ...x }));
    // 字的特效：停太短演不完、整支片太多
    const shown = [...done.visuals.flatMap((v) => (v.kind === 'text' && v.fx ? [{ ...v, fx: v.fx, name: v.template === 'hook' ? '開頭大字' : '字卡' }] : [])), ...done.pops.flatMap((x) => (x.fx ? [{ ...x, fx: x.fx, name: '爆字' }] : []))];
    const tricks = shown.filter((v) => (v.end - v.start) / p.fps < cardNeeds(v.fx)).map((v) => ({ kind: 'fx' as const, at: v.start, ids: [v.id], message: `${v.name}「${v.text.replaceAll('\n', ' ')}」只停 ${((v.end - v.start) / p.fps).toFixed(1)} 秒，${ACTS[v.fx].name}來不及演：至少停 ${cardNeeds(v.fx)} 秒，或換別的` }));
    for (const v of shown) if (v.start === 0 && v.fx === 'metal') tricks.push({ kind: 'fx', at: 0, ids: [v.id], message: `${v.name}「${v.text.replaceAll('\n', ' ')}」用液態金屬，第一格還沒有字，滑到的人看不到重點：開頭改用砸裂、裂痕、碎裂` });
    const inCaptions = (smartFx?.fx.pages ?? []).flatMap((g) => g.rows.flat().filter((k) => k.act !== 'step' && isWordFx(k.act)));
    if (shown.length && shown.length + inCaptions.length > MAX_WORD_FX) tricks.push({ kind: 'fx', at: shown[0]!.start, ids: shown.map((v) => v.id), message: `字的特效用了 ${shown.length + inCaptions.length} 次（大字、字卡、爆字 ${shown.length} 次，字幕 ${inCaptions.length} 次），一支片最多 ${MAX_WORD_FX} 次，留最重要的` });
    const lost = fontProblems([...Object.values(picks), ...Object.values(titles)]).missing.map((message) => ({ kind: 'font' as const, at: 0, ids: [], message }));
    return issues.length + lost.length + tricks.length ? { ...done, layoutIssues: [...(done.layoutIssues ?? []), ...issues, ...lost, ...tricks] } : done;
  }

  /** 項目的音訊檔（素材庫、專案素材原檔、專案檔案） */
  audioFile(p: Project, src: string): string | null {
    if (src.startsWith('lib:')) return libraryFile(src.slice(4));
    if (src.startsWith('proj:')) return join(projectDir(p.id), src.slice(5));
    return p.media[src]?.path ?? null;
  }

  /** 背景音樂軌（沒靜音）上的音樂：時間軸位置和節拍分析；沒分析過的排進背景工作 */
  musicOf(p: Project, resolved = resolveItems(p, this.store.transcripts(p.id))): (MusicPlacement & { id: string; src: string })[] {
    const out: (MusicPlacement & { id: string; src: string })[] = [];
    for (const r of resolved) {
      if (r.state === 'missing' || r.track.role !== 'bgm' || r.track.muted || !r.item.src) continue;
      const file = this.audioFile(p, r.item.src);
      if (!file || !existsSync(file)) continue;
      const info = cachedBeats(file);
      if (!info) {
        this.queueBeats(p.id, file, r.item.src);
        continue;
      }
      const natural = naturalFrames(p, r.item);
      out.push({
        id: r.item.id,
        src: r.item.src,
        start: r.start,
        end: r.end,
        trimBefore: (r.item.trimBefore ?? 0) + r.shift,
        ...(natural !== undefined && { length: natural + (r.item.trimBefore ?? 0) }),
        loop: Boolean(r.item.loop),
        info,
      });
    }
    return out;
  }

  private beatGridOf(p: Project, resolved: ReturnType<typeof resolveItems>): BeatMark[] {
    return beatGrid(this.musicOf(p, resolved), p.fps);
  }

  private queuedBeats = new Set<string>();
  /** 背景分析一首音樂的節拍（同一個檔案只排一次） */
  queueBeats(id: string, file: string, src: string) {
    if (this.queuedBeats.has(file)) return;
    this.queuedBeats.add(file);
    this.jobs.create('beats', id, `分析節拍 ${basename(src)}`, async () => {
      try {
        const info = await analyzeBeats(file);
        return { summary: `${info.bpm} BPM，${info.beats.length} 拍` };
      } finally {
        this.queuedBeats.delete(file);
      }
    });
  }

  /** 卡點操作：補上拍點（時間軸影格）、音效打點、音樂長度與重拍（音樂內影格） */
  private async prepareBeats(id: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const p = this.store.get(id);
    const resolved = resolveItems(p, this.store.transcripts(id));
    const out = { ...args };
    const needsBeats = args.align !== undefined || args.bgmEnd !== undefined;
    if (needsBeats) {
      // 等背景音樂分析完（通常 1 秒內）
      for (const r of resolved) {
        if (r.state === 'missing' || r.track.role !== 'bgm' || !r.item.src) continue;
        const f = this.audioFile(p, r.item.src);
        if (f && existsSync(f)) await analyzeBeats(f);
      }
    }
    if (args.align !== undefined) {
      const grid = beatGrid(this.musicOf(p, resolved), p.fps);
      const hits: Record<string, number> = {};
      for (const r of resolved) {
        const it = r.item;
        if (r.track.role !== 'sfx' || !it.src?.startsWith('lib:')) continue;
        const hitMs = (await getAsset(it.src.slice(4)).catch(() => null))?.hitMs;
        if (hitMs) hits[it.id] = Math.max(0, Math.round((hitMs / 1000) * p.fps) - (it.trimBefore ?? 0) - r.shift);
      }
      out.align = { ...(args.align as object), grid: grid.map((b) => b.frame), hits };
    }
    if (args.bgmEnd !== undefined) {
      const b = args.bgmEnd as Record<string, unknown>;
      const r = resolved.find((x) => x.item.id === b.item);
      if (r?.item.src) {
        const f = this.audioFile(p, r.item.src);
        const info = f ? cachedBeats(f) : null;
        const srcFrames = r.item.srcFrames ?? (/^m\d+$/.test(r.item.src) ? p.media[r.item.src]?.durationFrames : undefined) ?? (info ? Math.round(info.duration * p.fps) : 0);
        // 音樂實際結束：最後一拍再過一點（節拍追蹤常會多抓一拍到收尾的長音裡，所以不再加一整拍；後面的靜音不算）
        const lastBeat = info?.beats.at(-1);
        const musicEnd = lastBeat !== undefined && info!.bpm > 0 ? Math.min(srcFrames, Math.round((lastBeat + 0.25 * (60 / info!.bpm)) * p.fps)) : undefined;
        // 品牌結尾卡：放到影片結尾的背景音樂會延長到結尾卡結束
        const kit = loadBrand(id).kit;
        const outroFrames = p.settings.brand?.outro && kit && r.end >= timelineDuration(p) - 1 ? Math.round(kit.outro.seconds * p.fps) : 0;
        out.bgmEnd = { ...b, srcFrames, ...(musicEnd && { musicEnd }), ...(outroFrames && { outroFrames }), downbeats: (info?.downbeats ?? []).map((t) => Math.round(t * p.fps)) };
      }
    }
    return out;
  }

  /**
   * 匯入音樂當背景音樂：音訊檔複製進素材庫 music/，影片檔取出聲音（AAC）。授權記成「使用者自備」（不可商用，營利頻道輸出前會擋下來問）。
   * 放到背景音樂軌（沒有就新增）從頭到尾，replace 時拿掉軌上原本的音樂；等節拍分析完才回覆（音樂剪輯器馬上要用）。
   */
  async importMusic(id: string, path: string, by: Author, opts: { replace?: boolean } = {}) {
    const file = expandPath(path);
    if (!existsSync(file) || !statSync(file).isFile()) throw new OpError(`找不到檔案：${file}`);
    const license = { source: '使用者自備', type: '使用者自備（授權請自行確認）', commercial: false };
    let asset;
    // 同一個檔案匯入過就直接用素材庫裡那份（不重複複製）
    const same = await this.findLibraryMusic(file);
    if (same) asset = await getAsset(same);
    else if (AUDIO_EXT.test(file)) asset = await importAsset(file, { category: 'music', tags: ['使用者匯入'], license });
    else if (VIDEO_EXT.test(file)) {
      const info = await probe(file);
      if (!info.hasAudio) throw new OpError('這支影片沒有聲音');
      const dir = ensureDir(join(libraryFile('music')!));
      const stem = basename(file).replace(/\.[^.]+$/, '');
      let name = `${stem}.m4a`;
      for (let n = 2; existsSync(join(dir, name)); n++) name = `${stem}-${n}.m4a`;
      await run('ffmpeg', ['-v', 'error', '-i', file, '-vn', '-c:a', 'aac', '-b:a', '256k', join(dir, name)]);
      await getAsset(`music/${name}`);
      asset = await updateAsset(`music/${name}`, { tags: ['music', '使用者匯入', '影片取出'], license });
      writeFileSync(join(dir, `${name}.origin`), originKey(file));
    } else throw new OpError('只支援音訊檔（mp3、m4a、wav、aac、flac、aiff、ogg）或影片檔（取出聲音）');

    let p = this.store.get(id);
    let track = layersOf(p).find((t) => t.role === 'bgm');
    if (!track) {
      const r = await this.store.edit(id, by, 'tracks', (q) => applyOp(q, this.store.transcripts(id), 'tracks', { add: [{ role: 'bgm', name: '配樂' }] }, by));
      p = r.project;
      track = layersOf(p).find((t) => t.role === 'bgm')!;
    }
    const remove = opts.replace === false ? [] : track.items.map((i) => i.id);
    const args = await this.prepareOp(id, 'items', { add: [{ track: track.id, at: 'start', end: 'end', src: asset.id }], ...(remove.length && { remove }) });
    const r = await this.store.edit(id, by, 'items', (q) => applyOp(q, this.store.transcripts(id), 'items', args, by));
    const item = layersOf(r.project).find((t) => t.id === track.id)!.items.at(-1)!;
    const beats = await analyzeBeats(libraryFile(asset.rel)!).catch(() => null);
    const tail = beats ? `；${beats.bpm} BPM、長度 ${fmtTime(beats.duration)}` : '';
    return { summary: `匯入 ${asset.id}（${asset.name}）放到 ${track.id} 背景音樂，項目 ${item.id}${tail}。${r.summary}`, item: item.id, asset: asset.id, version: r.project.version };
  }

  /** 素材庫 music/ 裡和這個檔案相同的那份：音訊比對內容雜湊，影片比對取出聲音時記下的來源（路徑、大小、修改時間） */
  private async findLibraryMusic(file: string): Promise<string | null> {
    const dir = libraryFile('music')!;
    if (!existsSync(dir)) return null;
    const names = readdirSync(dir).filter((n) => !n.endsWith('.asset.json') && !n.endsWith('.origin'));
    if (VIDEO_EXT.test(file)) {
      const key = originKey(file);
      const hit = names.find((n) => existsSync(join(dir, `${n}.origin`)) && readFileSync(join(dir, `${n}.origin`), 'utf8') === key);
      return hit ? `music/${hit}` : null;
    }
    const size = statSync(file).size;
    const hash = (f: string) => createHash('sha1').update(readFileSync(f)).digest('hex');
    let mine: string | undefined;
    for (const n of names) {
      if (statSync(join(dir, n)).size !== size) continue;
      mine ??= hash(file);
      if (hash(join(dir, n)) === mine) return `music/${n}`;
    }
    return null;
  }

  /** 音樂剪輯器用：波形、拍點、建議段落、目前用哪一段、授權 */
  async musicInfo(id: string, itemId: string, lengthSec?: number) {
    const p = this.store.get(id);
    const resolved = resolveItems(p, this.store.transcripts(id));
    // 沒指定項目：背景音樂軌上第一個
    const r = itemId ? resolved.find((x) => x.item.id === itemId) : resolved.find((x) => x.track.role === 'bgm' && x.state !== 'missing');
    if (!r || r.track.kind !== 'audio' || !r.item.src) throw new OpError(itemId ? `找不到音樂項目 ${itemId}` : '背景音樂軌上沒有音樂（先用 music 的 import 匯入）');
    const file = this.audioFile(p, r.item.src);
    if (!file || !existsSync(file)) throw new OpError(`找不到音樂檔 ${r.item.src}`);
    const [info, wave] = await Promise.all([analyzeBeats(file), waveform(file)]);
    const asset = r.item.src.startsWith('lib:') ? await getAsset(r.item.src.slice(4)).catch(() => null) : null;
    const total = timelineDuration(p);
    const used = (r.end - r.start) / p.fps;
    const length = lengthSec ?? used;
    return {
      item: r.item.id,
      src: r.item.src,
      url: this.srcUrl(p, r.item.src, { forPlayer: true }),
      name: asset?.name ?? r.item.src,
      duration: info.duration,
      bpm: info.bpm,
      confidence: info.confidence,
      beats: info.beats,
      downbeats: info.downbeats,
      peaks: wave,
      sections: suggestSections(info.bars ?? [], info.duration, length),
      /** 目前：從音樂第幾秒開始、用多長、是不是跟著影片結尾 */
      current: {
        from: (r.item.trimBefore ?? 0) / p.fps,
        length: used,
        start: r.start / p.fps,
        followEnd: r.item.end?.type === 'end',
        fadeInMs: r.item.fadeInMs ?? 0,
        fadeOutMs: r.item.fadeOutMs ?? 0,
        loop: Boolean(r.item.loop),
      },
      /** 音樂實際結束的地方（秒；最後一拍再過一點，後面的靜音不算） */
      musicEnd: info.beats.length && info.bpm > 0 ? Math.min(info.duration, info.beats.at(-1)! + 0.25 * (60 / info.bpm)) : info.duration,
      /** 影片長度、這個項目開始的地方到影片結尾還有多長；outro：品牌結尾卡（音樂會延長到那裡） */
      video: {
        duration: total / p.fps,
        remaining: (total - r.start) / p.fps,
        outro: p.settings.brand?.outro && r.end >= total - 1 ? (loadBrand(id).kit?.outro.seconds ?? 0) : 0,
      },
      license: asset?.license ?? null,
      asset: asset?.id ?? null,
    };
  }

  /** 卡點資訊：背景音樂的 BPM、拍點數、卡點特效 */
  async beatsText(id: string, analyze = false): Promise<string> {
    const p = this.store.get(id);
    const resolved = resolveItems(p, this.store.transcripts(id));
    const bgm = resolved.filter((r) => r.state !== 'missing' && r.track.role === 'bgm' && r.item.src);
    if (!bgm.length) return '背景音樂軌上沒有音樂（先用 items_edit 放音樂到 role 是 bgm 的軌道）';
    if (analyze) {
      for (const r of bgm) {
        const f = this.audioFile(p, r.item.src!);
        if (f && existsSync(f)) await analyzeBeats(f);
      }
    }
    const music = this.musicOf(p, resolved);
    const grid = beatGrid(music, p.fps);
    const lines = bgm.map((r) => {
      const m = music.find((x) => x.id === r.item.id);
      if (!m) return `${r.item.id} ${r.item.src}：節拍分析中（幾秒後再查）`;
      const mine = beatGrid([m], p.fps);
      const weak = m.info.confidence < 2 ? '（節奏不明顯，拍點可能不準）' : '';
      return `${r.item.id} ${r.item.src}：${m.info.bpm} BPM，可靠度 ${m.info.confidence}${weak}｜時間軸上 ${mine.length} 拍（重拍 ${mine.filter((b) => b.pos === 0).length}）`;
    });
    const fmtF = (f: number) => fmtTime(f / p.fps);
    if (grid.length) lines.push(`前幾個重拍：${grid.filter((b) => b.pos === 0).slice(0, 8).map((b) => fmtF(b.frame)).join('、')}`);
    const effects = effectSettings(p).beats ?? [];
    lines.push(`卡點特效：${effects.length ? '' : '無'}`);
    for (const e of effects) {
      lines.push(`  ${e.id} ${BEAT_KIND_NAMES[e.kind]}，${e.every === 1 ? '每拍' : e.every === 2 ? '每兩拍' : '每小節'}${e.amount ? `，強度 ${e.amount}` : ''}${e.from ? `（${e.from}–${e.to}）` : '（整支片）'}`);
    }
    return lines.join('\n');
  }

  /** 這個專案的安全區：專案指定的平台，或 style.yaml 的設定 */
  zoneOf(p: Project): SafeZone {
    const brand = loadBrand(p.id);
    return zoneFor(p.settings.platform ?? brand.shorts.platform, brand.shorts.customZone);
  }

  /**
   * 寫入前的預處理（需要讀檔或讀風格設定的部分，純函式做不到）：
   * 素材庫檔案量出長度、依軌道用途套用預設音量與淡入淡出。
   */
  async prepareOp(id: string, op: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    this.checkStyles(id, op, args);
    if (op === 'beats') return this.prepareBeats(id, args);
    if (op === 'arrange') return { ...args, gains: await this.joinGains(id, args) };
    // 慢慢推近沒寫位置：對準臉
    if (op === 'effects' && Array.isArray(args.addFocus)) return { ...args, addFocus: (args.addFocus as Record<string, unknown>[]).map((f) => (f.push === true && f.x === undefined && typeof f.word === 'string' ? { ...f, ...this.faceOn(this.store.get(id), f.word) } : f)) };
    if (op !== 'items' || !Array.isArray(args.add)) return args;
    const p = this.store.get(id);
    const brand = loadBrand(id);
    const add = await Promise.all(
      (args.add as Record<string, unknown>[]).map(async (raw) => {
        const r = { ...raw };
        const role = layersOf(p).find((t) => t.id === r.track)?.role;
        if (typeof r.src === 'string' && r.src.startsWith('lib:')) {
          const asset = await getAsset(r.src.slice(4));
          if (r.srcFrames === undefined && asset.durationMs) r.srcFrames = Math.round((asset.durationMs / 1000) * p.fps);
          // 音效用打點對齊：最響的那一下落在錨點上，而不是檔案開頭
          if (role === 'sfx' && r.offsetMs === undefined && asset.hitMs) r.offsetMs = -asset.hitMs;
          // 疊層、素材轉場（光斑、灰塵、燒片）多半是黑底：預設用 screen 混合，黑色部分會變透明
          if ((asset.category === 'overlay' || asset.category === 'transition') && r.blend === undefined && !asset.alpha) r.blend = 'screen';
          // 素材轉場：中間（最亮、遮住切點的那一下）對準錨點（通常掛在切點後的片段 c5）
          if (asset.category === 'transition' && r.offsetMs === undefined && asset.durationMs) r.offsetMs = -Math.round(asset.durationMs / 2);
        }
        if (typeof r.src === 'string' && r.src.startsWith('proj:') && r.srcFrames === undefined) {
          const file = projectFile(id, r.src.slice(5));
          if (!file || !existsSync(file)) throw new OpError(`找不到專案檔案 ${r.src}`);
          const info = await probe(file);
          if (info.duration > 0) r.srcFrames = Math.round(info.duration * p.fps);
        }
        if (role === 'bgm') {
          // 音量依人聲決定：沒人說話時比人聲小 gain_db（說話時再壓低 duck_db），不管音樂檔本身多大聲
          if (r.gainDb === undefined && typeof r.src === 'string' && r.src.startsWith('lib:')) {
            const voice = await this.voiceLufs(id);
            const music = (await getAsset(r.src.slice(4))).lufs;
            if (voice !== null && music !== undefined) r.gainDb = Math.max(-40, Math.min(12, Math.round((voice + brand.audio.bgm.gainDb - music) * 10) / 10));
          }
          r.gainDb ??= brand.audio.bgm.gainDb;
          r.fadeInMs ??= brand.audio.bgm.fadeInMs;
          r.fadeOutMs ??= brand.audio.bgm.fadeOutMs;
        } else if (role === 'sfx') r.gainDb ??= brand.audio.sfxGainDb;
        else if (role === 'voice') r.gainDb ??= brand.audio.voiceGainDb;
        return r;
      }),
    );
    return { ...args, add };
  }

  /**
   * 封面：用 project.cover 指定的畫面，只疊大標題（不放字幕、爆字、文字軌），
   * 輸出 1080×1920 PNG，另外回傳一張小預覽圖。
   */
  async renderCover(id: string) {
    const p = this.store.get(id);
    if (!p.cover) throw new OpError('還沒設定封面：先指定畫面和標題');
    const transcripts = this.store.transcripts(id);
    const at = resolveAnchor(p, transcripts, p.cover.at, 'snap');
    if (at.state === 'missing') throw new OpError('封面的畫面已被剪掉，請重新指定');
    let base = this.shortProps(p, undefined, { final: true });
    const grade = this.gradeOf(p);
    if (grade) {
      const pos = timelineToSource(p, at.frame);
      if (pos) {
        const still = join(work(id, 'preview'), `cover-still-${Date.now()}.png`);
        const m = p.media[pos.clip.media]!;
        const fr = this.frameOf(p);
        const fit = fr
          ? `scale=${fr.w}:${fr.h}:force_original_aspect_ratio=increase,crop=${fr.w}:${fr.h}`
          : p.settings.fit === 'fill'
            ? `scale=${p.width}:${p.height}:force_original_aspect_ratio=increase,crop=${p.width}:${p.height}`
            : `scale=${p.width}:${p.height}:force_original_aspect_ratio=decrease,pad=${p.width}:${p.height}:(ow-iw)/2:(oh-ih)/2`;
        await run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-ss', (pos.frame / p.fps).toFixed(4), '-i', m.path, '-frames:v', '1', '-vf', `${grade.filter},${fit}`, still]);
        base = { ...base, video: { kind: 'still', src: `${BASE_URL}/work/${encodeURIComponent(id)}/preview/${encodeURIComponent(basename(still))}` } };
      }
    }
    // 品牌：封面標題用壓在影片上的常駐標題花字、下方用品牌深色壓暗
    const coverBrand = loadBrand(id);
    const coverSpec = coverBrand.textStyles[coverBrand.textDefaults.headline?.style ?? coverBrand.captions.textStyle ?? ''];
    const coverLook = { ...(coverSpec && { spec: coverSpec }), ...(coverBrand.kit?.colors.navy && { shade: coverBrand.kit.colors.navy }) };
    const props: ShortProps = {
      ...base,
      captions: null,
      pops: [],
      punches: [],
      visuals: base.visuals.filter((v) => v.kind === 'video'),
      audio: [],
      cover: { title: p.cover.title, ...(p.cover.subtitle && { subtitle: p.cover.subtitle }), ...coverLook },
    };
    const safeName = p.name.replace(/[/\\:*?"<>|]/g, '_');
    const file = join(ensureDir(join(projectDir(id), 'out')), `${safeName}-cover.png`);
    await renderFrame(props, at.frame, file, 1, 'png');
    const preview = join(work(id, 'preview'), `cover-${Date.now()}.jpg`);
    await renderFrame(props, at.frame, preview, 1 / 3);
    return {
      file,
      url: `${BASE_URL}/out/${encodeURIComponent(id)}/${encodeURIComponent(basename(file))}`,
      preview,
      label: `封面：${p.cover.title || '（無標題）'}｜畫面 ${fmtTime(at.frame / p.fps)}${at.state === 'snapped' ? '（原本的字被剪掉，已貼齊下一個字）' : ''}`,
    };
  }

  private trackCache = new Map<string, { mtime: number; data: TrackData; keys: ReframeKeys }>();

  /** 讀取素材的追蹤資料（人臉／顯著區）與平滑後的關鍵點 */
  trackOf(id: string, media: string): { data: TrackData; keys: ReframeKeys } | null {
    const file = join(projectDir(id), 'work', 'track', `${media}.json`);
    if (!existsSync(file)) return null;
    const key = `${id}/${media}`;
    const mtime = statSync(file).mtimeMs;
    const cached = this.trackCache.get(key);
    if (cached && cached.mtime === mtime) return cached;
    const data = JSON.parse(readFileSync(file, 'utf8')) as TrackData;
    const entry = { mtime, data, keys: reframeKeys(data) };
    this.trackCache.set(key, entry);
    return entry;
  }

  /** 替還沒追蹤的素材在背景跑主體追蹤（很快：19 秒的片約 2 秒）。換過電腦、接回原片的，資料檔不在了也要重做，不然字會忘記閃開臉 */
  ensureTracking(id: string) {
    const p = this.store.get(id);
    const todo = Object.values(p.media).filter((m) => m.status === 'ready' && ((m.tracked ?? 'none') === 'none' || (m.tracked === 'ready' && !existsSync(join(projectDir(id), 'work', 'track', `${m.id}.json`)))));
    if (!todo.length) return;
    this.jobs.create('track', id, `追蹤人臉／主體 ${todo.map((m) => m.id).join('、')}`, async (update) => {
      for (const [i, m] of todo.entries()) {
        await this.store.meta(id, 'track_start', `開始追蹤 ${m.id}`, (q) => {
          q.media[m.id]!.tracked = 'running';
        });
        try {
          const out = join(work(id, 'track'), `${m.id}.json`);
          await run('uv', ['run', '--project', MEDIA_AI_DIR, 'python', '-m', 'media_ai.track', '--video', proxyPath(id, m.id), '--out', out], {
            cwd: MEDIA_AI_DIR,
            onStdout: (chunk) => {
              const pr = /PROGRESS (\d+)\/(\d+)/.exec(chunk);
              if (pr) update({ progress: (i + Number(pr[1]) / Number(pr[2])) / todo.length, message: `追蹤 ${m.id}` });
            },
          });
          const faces = (JSON.parse(readFileSync(out, 'utf8')) as TrackData).samples.filter((s) => s.faces.length).length;
          await this.store.meta(id, 'track_done', `${m.id} 追蹤完成（${faces} 個取樣有人臉）`, (q) => {
            q.media[m.id]!.tracked = 'ready';
          });
        } catch (err) {
          await this.store.meta(id, 'track_error', `${m.id} 追蹤失敗`, (q) => {
            q.media[m.id]!.tracked = 'error';
          });
          throw err;
        }
      }
      return { summary: `追蹤完成（${todo.length} 個素材）` };
    });
  }

  /** 這個素材要不要跟著主體裁切：專案設成 track、填滿模式、而且素材比輸出寬 */
  private reframeFor(p: Project, media: string): { keys: ReframeKeys; visible: number } | null {
    if (p.settings.reframe !== 'track' || p.settings.fit !== 'fill' || p.settings.layout) return null;
    const m = p.media[media];
    if (!m) return null;
    const visible = visibleFraction(m.width, m.height, p.width, p.height);
    if (visible >= 1) return null;
    const tr = this.trackOf(p.id, media);
    return tr ? { keys: tr.keys, visible } : null;
  }

  /** 主軌的影像（相對網址），去背用：和編輯台看到的同一份 */
  private mainTrack(p: Project) {
    const grade = this.gradeOf(p);
    const src = (m: string) =>
      grade && existsSync(this.gradedProxyPath(p.id, m, grade.hash)) ? `/media-graded/${encodeURIComponent(p.id)}/${m}/${grade.hash}` : `/media/${encodeURIComponent(p.id)}/${m}`;
    return {
      fps: p.fps,
      width: p.width,
      height: p.height,
      video: { segments: layout(p).map((c) => ({ from: c.start, duration: c.end - c.start, src: src(c.media), trimBefore: c.in, ...(c.speed && { playbackRate: c.speed }) })) },
    };
  }

  /** 隨內容變化的字幕要先算好的東西：每個字的音量、人後大字的去背。frames 有給就只做那幾格用得到的 */
  private async prepareCaptions(id: string, frames?: readonly number[]) {
    await this.prepareEnding(id);
    const p = this.store.get(id);
    const cs = captionSettings(p);
    if (!cs.enabled || cs.style !== 'smart') return;
    for (const t of this.store.transcripts(id)) {
      const m = p.media[t.media];
      if (m && existsSync(m.path) && !savedLoudness(id, t)) await measureLoudness(id, t, m.path).catch((err: unknown) => console.error(`量不到 ${t.media} 的音量：`, errText(err)));
    }
    await this.scanInserts(id).catch((err: unknown) => console.error('讀不到插入畫面裡的字，字幕可能會壓到：', errText(err)));
    const light = this.lightSpots(p);
    if (light && savedLight(id)?.key !== lightKey(light.spots, light.y)) await measureLight(id, light.spots, light.y).catch((err: unknown) => console.error('量不到字幕底下的亮度：', errText(err)));
    const fx = this.shortProps(p).captions?.fx;
    if (fx?.behind.length) await cutBehind(p, this.mainTrack(p), fx, BASE_URL, frames).catch((err: unknown) => console.error('去背失敗，人後大字改成一般大字：', errText(err)));
  }

  /** 量亮度要看哪幾格：平均取 12 頁字幕的中間；風格包寫死深淺、框式版型不用量 */
  private lightSpots(p: Project): { spots: Spot[]; y: number } | null {
    const brand = loadBrand(p.id, { framed: Boolean(p.settings.layout) });
    if (p.settings.layout || brand.captions.fx.onLight !== undefined) return null;
    const props = this.shortProps(p);
    const pages = props.captions?.fx?.pages ?? [];
    const full = props.visuals.filter(coversAll).toReversed();
    const spots = Array.from({ length: Math.min(12, pages.length) }, (_, i) => pages[Math.floor(((i + 0.5) * pages.length) / Math.min(12, pages.length))]!).flatMap((g): Spot[] => {
      const f = Math.round((g.start + g.end) / 2);
      const over = full.find((v) => f >= v.start && f < v.end);
      const media = over && mediaIdOf(over.src);
      if (over) return media ? [{ file: proxyPath(p.id, media), at: over.image ? 0 : (over.trimBefore + f - over.start) / p.fps }] : [];
      const hit = timelineToSource(p, f);
      return hit ? [{ file: proxyPath(p.id, hit.clip.media), at: hit.frame / p.fps }] : [];
    });
    return spots.length ? { spots: spots.filter((s) => existsSync(s.file)), y: brand.captions.look.positionY } : null;
  }

  private queuedCaptions = new Set<string>();
  /** 編輯台：在背景把字幕要的東西算好，好了會重新整理 */
  queueCaptions(id: string) {
    const p = this.store.get(id);
    const cs = captionSettings(p);
    if (this.queuedCaptions.has(id)) return;
    const person = loadBrand(id).ending?.act === 'stay' && p.settings.brand?.outro && p.tracks.V1.length > 0 && this.lastPerson(p, this.shortProps(p), '') === undefined;
    if (!person && (!cs.enabled || cs.style !== 'smart')) return;
    const loud = this.store.transcripts(id).every((t) => savedLoudness(id, t) || !existsSync(p.media[t.media]?.path ?? ''));
    const fx = this.shortProps(p).captions?.fx;
    const light = this.lightSpots(p);
    const lit = !light || savedLight(id)?.key === lightKey(light.spots, light.y);
    if (!person && loud && lit && !this.unscanned(p).length && !(fx && needsCut(p, this.mainTrack(p), fx))) return;
    this.queuedCaptions.add(id);
    this.jobs.create('captions', id, person ? '準備片尾和字幕效果' : '準備字幕效果', async () => {
      try {
        await this.prepareCaptions(id);
        return { summary: '字幕效果準備好了' };
      } finally {
        this.queuedCaptions.delete(id);
      }
    });
  }

  /** 跳剪推近：人靠一邊時往臉那一邊放大，臉不會被推出畫面。off：這段不調（框式版型、示意動畫） */
  private faceFramings(p: Project, rules: EffectRules, pops: readonly { start: number; end: number; zoom: boolean }[], off: (from: number, to: number) => boolean): ShortProps['framing'] {
    return computeFraming(p, rules).map(({ from, duration, scale, manual }) => {
      const end = from + duration, punch = pops.some((e) => e.zoom && e.start < end && e.end > from) ? rules.punchAmount : 0;
      if ((scale <= 1 && !punch) || off(from, end)) return { from, duration, scale };
      return { from, duration, ...faceFraming(scale, manual, faceExtent(this.facesIn(p, from, end)), punch) };
    });
  }

  /** 推近臉的倍率和位置收到臉不出畫面、下巴不壓到字幕；推近按鈕、產品的不動 */
  private faceFocuses(p: Project, spans: FocusSpan[], framing: ShortProps['framing']): FocusSpan[] {
    return spans.map((f) => faceFocus(f, faceExtent(this.facesIn(p, f.start, f.end)), Math.max(1, ...framing.filter((x) => x.from < f.end && x.from + x.duration > f.start).map((x) => x.scale))));
  }

  /** 這段時間臉的中心（輸出畫面的比例）；沒有臉回傳 null。推近時對準用 */
  faceAt(p: Project, start: number, end: number): { x: number; y: number } | null {
    const f = this.facesIn(p, start, end), mid = (v: number[]) => v.toSorted((a, b) => a - b)[v.length >> 1]!;
    const clamp = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;
    return f.length ? { x: clamp(mid(f.map((b) => b[0]! + b[2]! / 2))), y: clamp(mid(f.map((b) => b[1]! + b[3]! / 2))) } : null;
  }

  /** 示意動畫要用的：那段時間臉在哪裡、主畫面放大幾倍（整段固定，人才不會忽大忽小）、品牌色 */
  private stageView(p: Project, spans: StageSpan[], props: ShortProps, brand: ReturnType<typeof loadBrand>): NonNullable<ShortProps['stages']> {
    const mid = (v: number[]) => v.toSorted((a, b) => a - b)[v.length >> 1]!, colors = brand.kit?.colors ?? {}, fx = props.captions?.fx?.colors;
    const dark = colors.navy ?? colors.ink ?? '#25264A', hex = (c: string | undefined, d: string) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : d);
    return {
      look: { base: hex(dark, '#25264A'), accent: hex(fx?.accent ?? colors.sky, '#F6D164'), alert: hex(fx?.alert, '#FF7A59'), paper: '#FFFFFF', family: props.look.fontFamily },
      spans: spans.map((s) => {
        const f = this.facesIn(p, s.start, s.end), scale = props.framing.find((x) => s.start >= x.from && s.start < x.from + x.duration)?.scale ?? 1, ay = props.effectLook.anchorY, at = (v: number, o: number) => Math.round((o + (v - o) * scale) * 1e4) / 1e4;
        return { ...s, scale, face: f.length ? { x: at(mid(f.map((b) => b[0]! + b[2]! / 2)), 0.5), y: at(mid(f.map((b) => b[1]! + b[3]! / 2)), ay), h: Math.round(mid(f.map((b) => b[3]!)) * scale * 1e4) / 1e4 } : null };
      }),
    };
  }

  /** 講這幾個字（W00033-W00036、S012）時臉在哪裡；都剪掉了或沒有臉就給畫面中間偏上 */
  faceOn(p: Project, ref: string): { x: number; y: number } {
    const ts = this.store.transcripts(p.id), ids = new Set(parseRefs(ts, [ref]).flatMap((r) => ts.find((t) => t.media === r.media)!.words.slice(r.from, r.to).map((w) => w.id)));
    const on = timelineWords(p, ts).filter((w) => ids.has(w.id));
    return (on.length && this.faceAt(p, Math.min(...on.map((w) => w.start)), Math.max(...on.map((w) => w.end)))) || { x: 0.5, y: 0.35 };
  }

  /** 這段時間出現過的人臉（輸出畫面的比例）；給 visuals 時，全螢幕的插入畫面蓋住主畫面，看插入畫面裡的臉（人去背融進動畫） */
  private facesIn(p: Project, start: number, end: number, visuals?: readonly VisualLayer[]): number[][] {
    const step = Math.max(1, Math.round(p.fps / 4));
    const boxes: number[][] = [];
    const full = (visuals ?? []).filter(coversAll).toReversed();
    for (let f = start; f < end; f += step) {
      const over = full.find((v) => f >= v.start && f < v.end);
      if (over) {
        const media = mediaIdOf(over.src);
        const tr = media ? this.trackOf(p.id, media) : null;
        const sample = tr?.data.samples[Math.min(tr.data.samples.length - 1, Math.round(((over.trimBefore + f - over.start) / p.fps) * tr.data.rate))];
        for (const x of sample?.faces ?? []) if ((x[4] ?? 1) >= 0.5) boxes.push([x[0]!, x[1]!, x[2]!, x[3]!]);
        continue;
      }
      const hit = timelineToSource(p, f);
      if (!hit) continue;
      const tr = this.trackOf(p.id, hit.clip.media);
      if (!tr) continue;
      const t = hit.frame / p.fps;
      const sample = tr.data.samples[Math.min(tr.data.samples.length - 1, Math.round(t * tr.data.rate))];
      if (!sample) continue;
      const m = p.media[hit.clip.media]!;
      const visible = p.settings.fit === 'fill' ? visibleFraction(m.width, m.height, p.width, p.height) : 1;
      const rf = this.reframeFor(p, hit.clip.media);
      const left = cropLeft(rf ? xAt(rf.keys, t) : 0.5, visible);
      for (const face of sample.faces.filter((x) => (x[4] ?? 1) >= 0.5)) {
        const x = (face[0]! - left) / visible;
        const w = face[2]! / visible;
        if (x + w > 0 && x < 1) boxes.push([x, face[1]!, w, face[3]!]);
      }
    }
    return boxes;
  }

  private scanCache = new Map<string, TextScan>();
  private scanFile = (id: string, media: string) => join(projectDir(id), 'work', 'track', `${media}.text.json`);
  private scanOf(id: string, media: string): TextScan | null {
    const file = this.scanFile(id, media);
    const hit = this.scanCache.get(file);
    if (hit) return hit;
    if (!existsSync(file)) return null;
    const scan = JSON.parse(readFileSync(file, 'utf8')) as TextScan;
    this.scanCache.set(file, scan);
    return scan;
  }

  /** 插入畫面裡本來就有的字（示意動畫的標籤、圖卡的標題）；還沒讀的先當成沒有，scanInserts 讀完就有 */
  private bakedIn(p: Project, visuals: readonly VisualLayer[]): BakedText[] {
    return bakedText(visuals, (m) => this.scanOf(p.id, m), p);
  }

  /** 用到的插入畫面裡，還沒讀過字的 */
  private unscanned(p: Project): string[] {
    const used = this.shortProps(p).visuals.flatMap((v) => (v.kind === 'video' ? [mediaIdOf(v.src)] : []));
    return [...new Set(used)].filter((m): m is string => Boolean(m && p.media[m]?.status === 'ready' && !existsSync(this.scanFile(p.id, m))));
  }

  /** 讀出插入畫面裡的字（一個素材讀一次）；字幕要避開、「字不能重疊」要檢查 */
  private async scanInserts(id: string) {
    const p = this.store.get(id);
    const dir = ensureDir(join(projectDir(id), 'work', 'track'));
    const one = async (m: string) => {
      const tmp = join(dir, `${m}.text.${process.pid}.tmp`);
      await run('uv', ['run', '--project', MEDIA_AI_DIR, 'python', '-m', 'media_ai.ocr', '--video', proxyPath(id, m), '--out', tmp, '--rate', '4'], { cwd: MEDIA_AI_DIR });
      renameSync(tmp, this.scanFile(id, m));
    };
    const todo = this.unscanned(p);
    for (let i = 0; i < todo.length; i += 2) await Promise.all(todo.slice(i, i + 2).map(one));
  }

  private withFaceY(p: Project, pages: readonly CaptionPage[], captionY: number, visuals: readonly VisualLayer[]): CaptionPage[] {
    if (p.settings.avoidFaces === false) return [...pages];
    // 同一個鏡頭有一頁要讓開，整個鏡頭一起換高度，字才不會上下跳
    const shots = byShot(pages.map((g) => ({ g, shot: this.shotAt(p, g.start, g.end, visuals) })));
    const y = new Map(shots.flatMap((list) => {
      const at = avoidY(list.flatMap(({ g }) => this.facesIn(p, g.start, g.end, visuals)), captionY);
      return at === undefined ? [] : list.map(({ g }) => [g, at] as const);
    }));
    return pages.map((g) => (y.has(g) ? { ...g, y: y.get(g)! } : g));
  }

  /** 這段時間大部分在哪個鏡頭：蓋滿畫面的插入素材，或主畫面的素材（跳剪、推近都算同一個鏡頭） */
  private shotAt(p: Project, start: number, end: number, visuals: readonly VisualLayer[]): string {
    const full = visuals.filter(coversAll).toReversed(), count = new Map<string, number>();
    for (let f = start; f < Math.max(end, start + 1); f += 2) {
      const over = full.find((v) => f >= v.start && f < v.end);
      const shot = over ? `插入 ${over.id}` : `主畫面 ${timelineToSource(p, f)?.clip.media ?? ''}`;
      count.set(shot, (count.get(shot) ?? 0) + 1);
    }
    return [...count].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  }

  private lottieCache = new Map<string, { mtime: number; data: Record<string, unknown> }>();

  /** 讀取素材庫的 Lottie JSON（依修改時間快取） */
  private lottieData(src: string): Record<string, unknown> {
    const file = libraryFile(src.replace(/^lib:/, ''));
    if (!file || !existsSync(file)) throw new OpError(`找不到 Lottie：${src}`);
    const mtime = statSync(file).mtimeMs;
    const cached = this.lottieCache.get(file);
    if (cached && cached.mtime === mtime) return cached.data;
    const data = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    this.lottieCache.set(file, { mtime, data });
    return data;
  }

  /** 專案的調色濾鏡與它的雜湊（用來命名調色代理檔）；沒有調色時回傳 null */
  gradeOf(p: Project): { filter: string; hash: string } | null {
    const g = p.grade;
    if (!g) return null;
    let lutFile: string | undefined;
    if (g.lut) {
      const f = libraryFile(g.lut.slice(4));
      if (!f || !existsSync(f)) throw new OpError(`找不到 LUT：${g.lut}`);
      lutFile = f;
    }
    const filter = gradeFilter({ ...g, lutFile });
    return filter ? { filter, hash: createHash('sha1').update(filter).digest('hex').slice(0, 10) } : null;
  }

  gradedProxyPath(id: string, media: string, hash: string) {
    return join(projectDir(id), 'work', 'proxy', `${media}.g-${hash}.mp4`);
  }

  /** 調色設定改變後：在背景替每個素材產生調色代理檔（編輯台與預覽圖用） */
  ensureGradedProxies(id: string) {
    const p = this.store.get(id);
    const g = this.gradeOf(p);
    if (!g) return;
    const todo = Object.values(p.media).filter((m) => m.status === 'ready' && !existsSync(this.gradedProxyPath(id, m.id, g.hash)));
    if (!todo.length) return;
    this.jobs.create('grade', id, `產生調色預覽 ${todo.map((m) => m.id).join('、')}`, async (update) => {
      for (const [i, m] of todo.entries()) {
        update({ progress: i / todo.length, message: `調色預覽 ${m.id}` });
        const dst = this.gradedProxyPath(id, m.id, g.hash);
        await makeGradedProxy(proxyPath(id, m.id), `${dst}.tmp.mp4`, g.filter);
        renameSync(`${dst}.tmp.mp4`, dst);
      }
      this.store.emit('change', { project: id, version: this.store.get(id).version, by: 'system', op: 'grade_proxy', summary: '調色預覽完成' });
      return { summary: `調色預覽完成（${todo.length} 個素材）` };
    });
  }

  /** 這個專案用到的素材庫素材（軌道項目、LUT） */
  usedAssets(p: Project): string[] {
    const ids = new Set<string>();
    for (const t of layersOf(p)) for (const it of t.items) if (it.src?.startsWith('lib:')) ids.add(it.src);
    if (p.grade?.lut) ids.add(p.grade.lut);
    if (p.settings.brand?.outro) for (const x of buildEnding(loadBrand(p.id), undefined, { fps: p.fps, url: () => undefined })?.sounds ?? []) ids.add(x.src);
    return [...ids].toSorted();
  }

  /** 這支片每個用途選了哪一款自己匯入的字型（專案選的，沒選就是品牌的） */
  fontPicks(p: Project) {
    return pickFonts(captionSettings(p).fonts, loadBrand(p.id).fonts);
  }
  /** 畫面上真的會出現的字型：字幕關掉、沒有字卡的時候就不用管那幾款的授權 */
  fontsShown(p: Project): string[] {
    const cs = captionSettings(p);
    const brand = loadBrand(p.id).fonts;
    const cards = layersOf(p).some((t) => t.kind === 'text' && !t.hidden && t.items.length) || effectSettings(p).pops.length > 0;
    return [...new Set([...(cs.enabled ? Object.entries(pickFonts(cs.fonts, brand)).flatMap(([r, id]) => (r === 'title' ? [] : [id])) : []), ...(cards ? Object.values(pickTitle(cs.fonts, brand)) : [])])];
  }

  /**
   * 授權檢查：未記錄授權一律列為問題；營利頻道再擋下不可商用的素材。
   * 需要標註的素材（CC-BY 類或有標註文字）整理成可以貼到影片說明的文字。
   */
  async licenseReport(p: Project) {
    const problems: string[] = [];
    const credits: string[] = [];
    const ok: string[] = [];
    for (const id of this.usedAssets(p)) {
      let asset;
      try {
        asset = await getAsset(id.slice(4));
      } catch {
        problems.push(`${id}：素材庫找不到這個檔案`);
        continue;
      }
      const lic = asset.license;
      if (!lic) problems.push(`${id}：授權未記錄`);
      else if (p.settings.commercial && !lic.commercial) problems.push(`${id}：${lic.type} 不可商用`);
      else ok.push(id);
      if (lic && (lic.attribution || /BY/i.test(lic.type))) {
        credits.push(lic.attribution ?? `${asset.name} — ${lic.source}（${lic.type}）${lic.url ? ` ${lic.url}` : ''}`);
      }
    }
    const fonts = this.fontsShown(p);
    const bad = fontProblems(fonts);
    problems.push(...bad.missing, ...bad.unlicensed);
    if (!bad.missing.length && !bad.unlicensed.length) ok.push(...fonts);
    return { problems, credits, ok };
  }

  /**
   * 匯出到剪輯軟體：fcpxml（主軌剪接點＋爆字、字卡標記）、srt（字幕）、
   * overlay（字幕、爆字、字卡、貼圖的透明 ProRes 4444，疊在剪輯軟體的時間軸上）。
   */
  exportFor(id: string, formats: ('fcpxml' | 'srt' | 'overlay')[]) {
    if (!formats.length) throw new OpError('請指定要匯出的格式：fcpxml、srt、overlay');
    const p = this.store.get(id);
    if (!p.tracks.V1.length) throw new OpError('時間軸是空的');
    return this.jobs.create('render', id, `匯出 ${formats.join('、')}`, async (update) => {
      await this.prepareCaptions(id);
      const snap = this.store.get(id);
      const props = this.shortProps(snap, undefined, { final: true });
      const safeName = snap.name.replace(/[/\\:*?"<>|]/g, '_');
      const outDir = ensureDir(join(projectDir(id), 'out'));
      const files: string[] = [];
      if (formats.includes('fcpxml')) {
        const markers = [
          ...props.pops.map((x) => ({ at: x.start, text: `爆字：${x.text}` })),
          ...props.visuals.filter((v) => v.kind === 'text').map((v) => ({ at: v.start, text: `字卡：${v.kind === 'text' ? v.text : ''}` })),
        ];
        const file = join(outDir, `${safeName}-v${snap.version}.fcpxml`);
        writeFileSync(file, toFcpxml(snap, layout(snap), markers));
        files.push(file);
      }
      if (formats.includes('srt')) {
        if (!props.captions?.pages.length) throw new OpError('沒有字幕可以匯出（字幕關閉或還沒轉錄）');
        const file = join(outDir, `${safeName}-v${snap.version}.srt`);
        writeFileSync(file, toSrt(props.captions.pages, snap.fps));
        files.push(file);
      }
      if (formats.includes('overlay')) {
        update({ message: '輸出透明疊層' });
        const file = join(outDir, `${safeName}-v${snap.version}-疊層.mov`);
        await renderVideo(
          {
            ...props,
            video: { kind: 'none' },
            framing: [],
            punches: [],
            transitions: [],
            grain: 0,
            vignette: 0,
            audio: [],
            mainGainDb: null,
          },
          file,
          { transparent: true, onProgress: (r) => update({ progress: r * 0.98, message: `透明疊層 ${Math.round(r * 100)}%` }) },
        );
        files.push(file);
      }
      return {
        file: files[0],
        url: `${BASE_URL}/out/${encodeURIComponent(id)}/${encodeURIComponent(basename(files[0]!))}`,
        summary: `匯出完成：${files.map((f) => basename(f)).join('、')}${formats.includes('fcpxml') && layout(snap).some((c) => c.speed) ? '（變速片段以 timeMap 匯出，請在剪輯軟體確認）' : ''}`,
      };
    });
  }

  /** 框式版型的畫面框（像素）；全螢幕回傳 null */
  frameOf(p: Project, brandBackground?: string): FrameProps | null {
    const lay = p.settings.layout;
    if (!lay) return null;
    // brand：用 style.yaml 的品牌背景（色碼或漸層）
    const background = lay.background === 'brand' ? (brandBackground ?? loadBrand(p.id).kit?.frameBackground ?? '#F5F8F9') : lay.background;
    return { ...frameBox(lay, mainAspect(p), p.width, p.height), background, radius: lay.radius ?? 0 };
  }

  /** brand/ 裡的檔案（logo）的網址 */
  private brandUrl(file: string | undefined, base: string): string | undefined {
    if (!file || !file.startsWith(`${BRAND_DIR}/`) || !existsSync(file)) return undefined;
    return `${base}/brand-file/${relative(BRAND_DIR, file).split('/').map(encodeURIComponent).join('/')}`;
  }

  /**
   * 品牌標記（專案設定 settings.brand 打開的才加）：
   * - 角落 logo：在安全區內；底下是亮色版型背景用深色 logo，壓在影片上用白色 logo
   * - 結尾卡：接在內容後面，影片變長；背景音樂延長到結尾卡結束並在那裡淡出
   */
  private applyBrandMarks(p: Project, props: ShortProps, brand: Brand, zone: SafeZone, base: string) {
    const kit = brand.kit!;
    const marks = p.settings.brand ?? {};
    if (marks.watermark) {
      const w = kit.watermark;
      const lightBg = Boolean(props.frame) && props.frame!.background !== 'blur' && props.frame!.background !== 'black';
      const file = w.logo === 'full' ? (lightBg ? kit.logo.dark : kit.logo.light) : lightBg ? kit.logo.iconDark : kit.logo.iconLight;
      const src = this.brandUrl(file, base);
      if (src) {
        props.watermark = { src, ...cornerLogo(w, zone), opacity: w.opacity };
      }
    }
    if (marks.outro) {
      const from = props.durationInFrames;
      const own = buildEnding(brand, marks.cta, {
        fps: p.fps,
        url: (f) => this.brandUrl(f, base),
        forPlayer: base === '',
        ...(brand.ending?.act === 'stay' && { person: this.lastPerson(p, props, base) }),
      });
      // 別的品牌沒選片尾，不能放 OneClick 的 logo 動畫：退回只有自己名字的結尾卡
      const foreign = !own && kit.name !== OWNER && kit.outro.style === 'logo';
      const frames = own?.frames ?? Math.round(kit.outro.seconds * p.fps);
      props.outro = {
        from,
        frames,
        title: kit.outro.title,
        ...(kit.outro.subtitle && { subtitle: kit.outro.subtitle }),
        background: kit.outro.background,
        color: kit.outro.color,
        accent: kit.outro.accent,
        ...(kit.colors.sky && { dot: kit.colors.sky }),
        ...(!kit.outro.shapes && { shapes: false }),
        ...(this.brandUrl(kit.logo.dark, base) && { logo: this.brandUrl(kit.logo.dark, base) }),
        ...(own ? { kind: 'act' as const, ending: own.ending } : foreign ? {} : this.logoOutro(p, kit, base)),
      };
      props.durationInFrames = from + frames;
      // 放到影片結尾的背景音樂：延長到結尾卡結束，在那裡淡出
      props.audio = props.audio.map((a) => (a.duck && a.end >= from - 1 ? { ...a, end: from + frames } : a));
      if (own) props.audio.push(...endingAudio(own.sounds, from, frames, p.fps, base));
      // 結尾的 logo 音（brand_kit.outro.sound）：從結尾第一格開始，和 logo 動畫對齊；乾淨版也有（它不是配樂）
      if (kit.outro.sound && props.outro?.kind === 'logo') {
        const len = cachedAsset(kit.outro.sound.src.slice(4))?.durationMs;
        props.audio.push({
          id: 'outro-sound',
          start: from,
          end: from + Math.min(frames, len ? Math.ceil((len / 1000) * p.fps) : frames),
          src: `${base}/library/${kit.outro.sound.src.slice(4).split('/').map(encodeURIComponent).join('/')}`,
          trimBefore: 0,
          loop: false,
          gainDb: kit.outro.sound.gainDb,
          fadeIn: 0,
          fadeOut: 0,
          duck: false,
        });
      }
    }
  }

  // ── 片尾「人留下來」：最後一格的人去背 ──

  /** 最後一格長什麼樣子（剪輯、插入畫面、調色變了就重做） */
  private lastFrameKey(p: Project, props: ShortProps): string {
    const at = (props.outro?.from ?? props.durationInFrames) - 1;
    const seg = props.video.kind === 'segments' ? props.video.segments.find((s) => at >= s.from && at < s.from + s.duration) : undefined;
    const plain = <T extends { src?: string }>(x: T) => ({ ...x, src: x.src && (mediaIdOf(x.src) ?? x.src.replace(/^https?:\/\/[^/]+/, '')) });
    const over = props.visuals.filter((v) => v.kind !== 'text' && v.start <= at && v.end > at).map((v) => (v.kind === 'video' ? plain(v) : v.id));
    return createHash('sha1')
      .update(JSON.stringify([2, at, seg && plain({ ...seg, src: seg.src.replace(/\/[0-9a-f]{10}$/, '') }), over, props.framing.find((f) => at >= f.from && at < f.from + f.duration), p.grade, p.settings.layout, p.width, p.height]))
      .digest('hex')
      .slice(0, 10);
  }

  /** 去背好的人；沒有人回傳 null，還沒算過回傳 undefined */
  private lastPerson(p: Project, props: ShortProps, base: string): EndingProps['person'] | null {
    const key = this.lastFrameKey(p, props);
    const info = join(projectDir(p.id), 'work', 'ending', `person-${key}.json`);
    if (!existsSync(info)) return undefined;
    const meta = JSON.parse(readFileSync(info, 'utf8')) as { box: [number, number, number, number]; cut: boolean } | null;
    return meta && { ...meta, src: `${base}/work/${encodeURIComponent(p.id)}/ending/person-${key}.png` };
  }

  /** 片尾要先算好的東西（人留下來：最後一格去背，約十秒） */
  private async prepareEnding(id: string) {
    const p = this.store.get(id);
    if (p.settings.brand?.outro && loadBrand(id).ending?.act === 'stay') await this.personAtEnd(id);
  }

  /** 最後一格的人（沒有人是 null）；選片尾時也用得到 */
  async personAtEnd(id: string): Promise<EndingProps['person'] | null> {
    const p = this.store.get(id);
    if (!p.tracks.V1.length) return null;
    const props = this.shortProps(p, undefined, { final: true });
    const done = this.lastPerson(p, props, BASE_URL);
    if (done !== undefined) return done;
    const file = join(work(id, 'ending'), `person-${this.lastFrameKey(p, props)}`);
    const { outro, watermark: _, ...rest } = props;
    const still = `${file}.frame.png`;
    const end = outro?.from ?? props.durationInFrames;
    await renderFrame({ ...rest, durationInFrames: end, captions: null, pops: [], audio: [], visuals: props.visuals.filter((v) => v.kind !== 'text') }, end - 1, still, 1, 'png');
    const got = await cutStill(still, `${file}.png`, p.width, p.height);
    writeFileSync(`${file}.json`, JSON.stringify(got));
    rmSync(still, { force: true });
    return this.lastPerson(p, props, BASE_URL) ?? null;
  }

  /** 這支片的片尾：哪一款、這支填了什麼、要處理的（編輯台、摘要用，不用算圖） */
  ending(id: string) {
    const p = this.store.get(id);
    const brand = loadBrand(id);
    const info = endingInfo(brand);
    if (!info) return null;
    const on = Boolean(p.settings.brand?.outro);
    const cta = p.settings.brand?.cta;
    const issues = on ? [...info.problems] : [];
    const notes: string[] = [];
    if (on && p.tracks.V1.length) {
      const props = this.shortProps(p);
      const built = buildEnding(brand, cta, { fps: p.fps, url: (f) => this.brandUrl(f, ''), ...(brand.ending?.act === 'stay' && { person: this.lastPerson(p, props, '') }) });
      for (const x of built?.issues ?? []) if (!issues.includes(x)) issues.push(x);
      notes.push(...(built?.notes ?? []));
    }
    const lock = join(projectDir(id), 'pack.lock.json');
    const pack = existsSync(lock) ? (JSON.parse(readFileSync(lock, 'utf8')) as { pack?: string }).pack : undefined;
    const now = pack && packExists(pack) ? packBrand(pack) : undefined;
    /** 風格包的片尾後來換過 */
    const stale = Boolean(now && endingSeal(now) !== endingSeal(brand));
    if (on && stale) issues.push(`${brand.kit!.name} 的片尾後來換過了，這支片還是舊的：重新套用風格包 ${pack} 就會換成現在這一款`);
    if (on && info.changed) issues.push('片尾選定之後被改過（和選定時的指紋不一樣）：用 ending 的 pick 重新選定，或改回來');
    return { ...info, on, stale, ...(pack && { pack }), cta: { keyword: cta?.keyword ?? '', sub: cta?.sub ?? '', text: cta?.text ?? '' }, issues, notes };
  }

  /** 審片用：片尾每一樣字真的畫出來量，再照風格包現在那一款算一格給成品比對 */
  async endingCheck(id: string) {
    await this.prepareEnding(id);
    const p = this.store.get(id);
    const info = this.ending(id);
    const props = this.shortProps(p, undefined, { final: true });
    const o = props.outro;
    if (!info || !o) return { info, issues: info?.issues ?? [] };
    const dir = work(id, 'preview');
    const issues = [...info.issues, ...(await checkEnding(props, dir, p.width > p.height ? WIDE_ZONE : this.zoneOf(p)))];
    const frame = o.from + o.frames - 3;
    const still = join(dir, `ending-${p.version}.png`);
    await renderFrame(props, frame, still, 0.5, 'png');
    return { info, issues, from: o.from / p.fps, seconds: o.frames / p.fps, still, at: frame / p.fps };
  }

  /** 用真的 logo 算幾款片尾給人選（project：拿這支片最後一格的人） */
  suggestEnding(pack: string, o: SuggestOptions & { project?: string }) {
    if (!packExists(pack)) throw new OpError(`找不到風格包 ${pack}`);
    const { project, ...rest } = o;
    return this.jobs.create('ending', project ?? '', `挑片尾：${pack}`, async (update) =>
      suggestEndings(pack, { ...rest, ...(project && { person: await this.personAtEnd(project) }) }, update));
  }

  /** logo 動畫版的結尾：logo 零件（O、字母、圓點）、slogan、這支片的 CTA；零件讀不到就退回舊的結尾卡 */
  private logoOutro(p: Project, kit: BrandKit, base: string): Partial<NonNullable<ShortProps['outro']>> {
    const o = kit.outro;
    if (o.style !== 'logo' || !o.logoParts || !existsSync(o.logoParts)) return {};
    try {
      const raw = JSON.parse(readFileSync(o.logoParts, 'utf8')) as {
        size: [number, number];
        o: { file: string; x: number; y: number; w: number; h: number };
        dot: { cx: number; cy: number; r: number };
        letters: { file: string; x: number; y: number; w: number; h: number }[];
      };
      const dir = dirname(o.logoParts);
      const part = (x: { file: string; x: number; y: number; w: number; h: number }) => {
        const src = this.brandUrl(join(dir, x.file), base);
        if (!src) throw new Error(`logo 零件 ${x.file} 不在 brand/ 裡`);
        return { src, x: x.x, y: x.y, w: x.w, h: x.h };
      };
      const cta = resolveCta(o.cta, p.settings.brand?.cta);
      return {
        kind: 'logo',
        parts: { size: raw.size, o: part(raw.o), dot: raw.dot, letters: raw.letters.map(part) },
        ...(o.dot && { dot: o.dot }),
        ...(o.ink && { ink: o.ink }),
        ...(o.slogan && { slogan: o.slogan }),
        ...(cta && { cta }),
        ...(o.follow && { follow: o.follow }),
        ...(o.line && { line: o.line }),
      };
    } catch {
      return {};
    }
  }

  /** 調順序之後，接點兩邊的音量差多少、各要調多少（model/reorder.ts） */
  private async joinGains(id: string, args: Record<string, unknown>): Promise<RunGain[]> {
    const p = this.store.get(id);
    const ts = this.store.transcripts(id);
    const { project } = applyOp(p, ts, 'arrange', { order: args.order }, 'you');
    if (!reorderJoins(project, ts).length) return [];
    const runs = orderedRuns(project, ts);
    const lufs = await Promise.all(
      runs.map(async (r) => {
        const m = p.media[r.media]!;
        if (!m.hasAudio) return null;
        const v = await measureLufs(proxyPath(id, r.media), r.kept.map(([a, b]) => [a / p.fps, b / p.fps])).catch(() => null);
        return v !== null && mainChannel(m, p.settings) ? v + centeredGainDb(m.channels!.diffDb) : v;
      }),
    );
    return levelRuns(runs, lufs);
  }

  /** 專案人聲的響度：主軌素材（有聲音的）響度平均；沒量過的現在量並記下來 */
  async voiceLufs(id: string): Promise<number | null> {
    const p = this.store.get(id);
    const used = [...new Set(p.tracks.V1.map((c) => c.media))].map((m) => p.media[m]).filter((m) => m?.hasAudio && m.status === 'ready');
    const values: number[] = [];
    for (const m of used) {
      let v = m!.lufs;
      if (v === undefined) {
        const measured = await measureLufs(proxyPath(id, m!.id));
        if (measured === null) continue;
        v = measured;
        await this.store.meta(id, 'media_lufs', `量 ${m!.id} 的響度 ${measured} LUFS`, (q) => {
          q.media[m!.id]!.lufs = measured;
        });
      }
      // 輸出時會把大聲的聲道放到兩邊的素材，成片裡的人聲比原檔大
      values.push(mainChannel(m!, p.settings) ? v + centeredGainDb(m!.channels!.diffDb) : v);
    }
    return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  }

  /** 素材縮圖（編輯台素材清單用）：取素材 10% 處的畫面，第一次要的時候產生、之後沿用 */
  async mediaThumb(id: string, media: string): Promise<string> {
    const p = this.store.get(id);
    const m = p.media[media];
    if (!m || m.status !== 'ready') throw new OpError(`素材 ${media} 還沒準備好`);
    const file = join(ensureDir(join(projectDir(id), 'work', 'thumbs')), `${media}.jpg`);
    if (!existsSync(file)) await frameJpeg(proxyPath(id, media), Math.round(m.durationFrames * 0.1), p.fps, file, { width: 320 });
    return file;
  }

  /** 編輯台用：每條軌道和解析後的項目 */
  tracksJson(id: string) {
    const p = this.store.get(id);
    const resolved = resolveItems(p, this.store.transcripts(id));
    return {
      main: mainAudioOf(p),
      tracks: layersOf(p).map((t) => ({
        ...t,
        items: t.items.map((it) => {
          const r = resolved.find((x) => x.item.id === it.id)!;
          const hitMs = t.role === 'sfx' && it.src?.startsWith('lib:') ? cachedAsset(it.src.slice(4))?.hitMs : undefined;
          const hit = hitMs ? Math.round((hitMs / 1000) * p.fps) - (it.trimBefore ?? 0) - r.shift : undefined;
          return { ...it, at: r.start, until: r.end, state: r.state, ...(hit !== undefined && hit > 0 && { hit }) };
        }),
      })),
    };
  }

  tracksText(id: string): string {
    const p = this.store.get(id);
    const lines = trackLines(p, this.store.transcripts(id));
    lines.push(`T1 自動字幕｜${captionSettings(p).enabled ? '開啟' : '關閉'}（細節用 captions_get）`, 'FX 爆字與推近（細節用 effects_get）');
    return lines.join('\n');
  }

  effectsText(id: string): string {
    const p = this.store.get(id);
    const { rules, maxPopsPer10s } = loadBrand(id).effects;
    const seconds = timelineDuration(p) / p.fps;
    const transcripts = this.store.transcripts(id);
    const lines = effectLines(p, transcripts, rules);
    // 臉靠邊時實際推近的和設定的不一樣，要講清楚
    const shown = this.shortProps(p), wants = computeFraming(p, rules);
    const less = [
      ...wants.flatMap((f, i) => (shown.framing[i]!.scale < f.scale ? [`${f.clip} ×${shown.framing[i]!.scale}`] : [])),
      ...buildFocus(p, transcripts).flatMap((f) => { const got = shown.focus?.find((x) => x.id === f.id); return got && got.zoom < f.zoom ? [`${f.id} ${got.zoom}×`] : []; }),
    ];
    const moved = shown.framing.filter((f) => f.x !== undefined).length;
    if (moved || less.length) lines.push(`臉靠邊：${[moved && `${moved} 段往臉那一邊放大`, less.length && `收小到 ${less.join('、')}`].filter(Boolean).join('；')}，臉才不會被切掉、下巴不會壓到字幕（自動，不用改）`);
    lines.push(`（爆字建議上限：每 10 秒 ${maxPopsPer10s} 個，這支片約 ${Math.max(1, Math.round((seconds / 10) * maxPopsPer10s))} 個）`);
    return lines.join('\n');
  }

  /** 可以用的花字樣式和文字動畫（內建加上 style.yaml、風格包的） */
  textStylesText(id?: string): string {
    const brand = loadBrand(id);
    const styles = Object.entries(brand.textStyles).map(([k, v]) => `${k} ${v.name}`);
    const defaults = Object.entries(brand.textDefaults).map(([k, v]) => `${k}：${[v.style && `花字 ${v.style}`, v.anim && animText(v.anim)].filter(Boolean).join('、')}`);
    return [
      `花字樣式（style／textStyle）：${styles.join('、')}`,
      `進場（anim.in）：${ANIM_IN.map((k) => `${k} ${ANIM_NAMES[k]}`).join('、')}`,
      `出場（anim.out）：${ANIM_OUT.map((k) => `${k} ${ANIM_NAMES[k]}`).join('、')}`,
      `循環（anim.loop）：${ANIM_LOOP.map((k) => `${k} ${ANIM_NAMES[k]}`).join('、')}`,
      `字幕強調字（emphasis）：${EMPHASIS.map((k) => `${k} ${EMPHASIS_NAMES[k]}`).join('、')}`,
      `預設：字幕 ${brand.captions.textStyle ?? '依 style.yaml 顏色'}、爆字 ${brand.effects.popStyle ?? '依 style.yaml 顏色'}${defaults.length ? `、${defaults.join('；')}` : ''}`,
    ].join('\n');
  }

  /** 檢查操作裡的花字樣式 ID 存在（樣式在 style.yaml、風格包裡，純函式查不到） */
  private checkStyles(id: string, op: string, args: Record<string, unknown>) {
    const ids: unknown[] = [];
    if (op === 'items') for (const k of ['add', 'update']) for (const r of (args[k] as Record<string, unknown>[] | undefined) ?? []) ids.push(r?.style);
    if (op === 'captions') ids.push(args.textStyle);
    if (op === 'effects') for (const k of ['addPops', 'updatePops']) for (const r of (args[k] as Record<string, unknown>[] | undefined) ?? []) ids.push(r?.style);
    const styles = loadBrand(id).textStyles;
    for (const v of ids) {
      if (typeof v === 'string' && !styles[v]) throw new OpError(`沒有花字樣式「${v}」。可以用：${Object.keys(styles).join('、')}`);
    }
  }

  captionsText(id: string): string {
    const p = this.store.get(id);
    const cs = captionSettings(p);
    const props = this.shortProps(p);
    if (props.captions?.fx) return this.smartCaptionsText(p, props);
    const pages = props.captions?.pages ?? buildCaptionPages(p, this.store.transcripts(id), loadBrand(id).captions.rules);
    const brand = loadBrand(id, { framed: Boolean(p.settings.layout) });
    const look = [
      `花字 ${cs.textStyle ?? brand.captions.textStyle ?? '預設'}`,
      `強調字${EMPHASIS_NAMES[cs.emphasis ?? brand.captions.emphasis]}`,
      (cs.anim ?? brand.captions.anim) && `每頁${ANIM_NAMES[(cs.anim ?? brand.captions.anim)!]}`,
    ].filter(Boolean);
    const head = `字幕：${cs.enabled ? '開啟' : '關閉'}｜樣式 ${STYLE_NAME[cs.style]}｜${look.join('、')}｜${pages.length} 頁｜修改 ${Object.keys(cs.edits).length} 個字`;
    if (!pages.length) return `${head}\n（沒有字幕：還沒轉錄，或時間軸上沒有保留的字）`;
    return [head, ...captionLines(pages, p.fps)].join('\n');
  }

  /** 疊字檢查：字幕、字卡、爆字、徽章真的畫出來比對，也比對插入畫面裡的字（審片用） */
  async overlaps(id: string) {
    await this.prepareCaptions(id);
    // 讀不到就讓它失敗：沒檢查不能算通過
    await this.scanInserts(id);
    const p = this.store.get(id);
    const props = this.shortProps(p, undefined, { final: true });
    return findOverlaps(props, work(id, 'preview'), this.bakedIn(p, props.visuals));
  }

  /** 隨內容變化的字幕清單：每一頁、怎麼演、哪些要改 */
  private smartCaptionsText(p: Project, props: ShortProps): string {
    const cs = captionSettings(p);
    const cap = props.captions!;
    const fx = cap.fx!;
    const brand = loadBrand(p.id, { framed: Boolean(p.settings.layout) });
    const by = new Map(Object.entries(cs.edits).flatMap(([id, e]) => (e.act ? [[id, e.actBy] as const] : [])));
    const shown = new Map<string, string[]>();
    const add = (id: string, act: CaptionAct, text: string) => {
      const pg = cap.pages.find((g) => g.words.some((w) => w.id === id));
      if (!pg || act === 'calm') return;
      const who = by.has(id) ? (by.get(id) === 'you' ? '，使用者指定' : '') : '，自動';
      shown.set(pg.id, [...(shown.get(pg.id) ?? []), `${act} ${ACTS[act].name}「${text}」${who}`]);
    };
    for (const g of fx.pages) for (const k of g.rows.flat()) if (k.act !== 'behind') add(k.id, k.act, k.text);
    for (const k of fx.chips) add(k.id, 'step', `${k.n}${k.title ? ` ${k.title}` : ''}`);
    for (const b of fx.behind) add(b.token.id, 'behind', `${b.token.text}${b.mask ? '' : '（還沒去背，或放不下）'}`);
    const lines = captionLines(cap.pages, p.fps).map((l) => {
      const acts = shown.get(l.split(' ')[0]!);
      return acts ? `${l} ← ${acts.join('；')}` : l;
    });
    const source = cs.tone ? '專案指定' : brand.captions.fx.tone ? '風格包' : '從內容判斷';
    return [
      `字幕：${cs.enabled ? '開啟' : '關閉'}｜樣式 ${STYLE_NAME.smart}｜調性 ${fx.tone} ${toneName(fx.tone)}（${source}）｜${cs.directed ? 'Claude 已指定演法' : '演法由規則判斷（只抓得到一部分，請讀完整支再用 captions_edit 的 direct 指定）'}｜${cap.pages.length} 頁`,
      ...lines,
      ...(fx.issues.length ? ['', '要改的：', ...fx.issues.map((x) => `- ${x}`)] : []),
    ].join('\n');
  }

  importMedia(id: string, rawPath: string, by: Author, append = true) {
    const project = this.store.get(id);
    const path = expandPath(rawPath);
    if (!existsSync(path) || !statSync(path).isFile()) throw new OpError(`找不到檔案：${path}`);
    if (!VIDEO_EXT.test(path)) throw new OpError(`目前只支援影片檔（mp4、mov 等）：${basename(path)}`);
    // 換了電腦（雲端電腦被回收）：時間軸還在，原片和代理檔不在了
    const lost = (m: Media) => m.status !== 'importing' && (!existsSync(m.path) || !existsSync(proxyPath(id, m.id)));
    const dup = Object.values(project.media).find((m) => m.path === path && !lost(m));
    if (dup) throw new OpError(`這個檔案已經匯入過了（${dup.id}）`);
    return this.jobs.create('import', id, `匯入 ${basename(path)}`, async (update) => {
      update({ message: '讀取素材資訊' });
      const info = await probe(path);
      if (!info.hasVideo) throw new Error('這個檔案沒有影像軌');
      if (!info.duration) throw new Error('讀不到影片長度');
      const back = Object.values(this.store.get(id).media).find((m) => lost(m) && sameVideo(m, info, project.fps));
      let mediaId = back?.id ?? '';
      if (back) {
        await this.store.meta(id, 'media_back', `接回素材 ${back.id}`, (p) => {
          Object.assign(p.media[mediaId]!, { path, name: basename(path), status: 'importing', tracked: 'none' });
        });
      } else await this.store.meta(id, 'media_add', `新增素材 ${basename(path)}`, (p) => {
        p.counters.media += 1;
        mediaId = `m${p.counters.media}`;
        const media: Media = {
          id: mediaId,
          path,
          name: basename(path),
          durationFrames: Math.floor(info.duration * p.fps),
          srcFps: Math.round(info.fps * 100) / 100,
          width: info.width,
          height: info.height,
          hasAudio: info.hasAudio,
          status: 'importing',
          transcript: 'none',
        };
        p.media[mediaId] = media;
      });
      try {
        update({ message: '產生編輯用代理檔', progress: 0.02 });
        const proxy = join(work(id, 'proxy'), `${mediaId}.mp4`);
        const [gap] = await Promise.all([
          // 量不到就當作平均，不擋匯入
          info.audioChannels === 2
            ? measureChannels(path).catch((err: unknown) => {
                console.error(`量不到 ${mediaId} 的左右聲道：`, errText(err));
                return null;
              })
            : null,
          makeProxy(path, proxy, project.fps, info.hasAudio, (s) => update({ progress: Math.min(0.98, s / info.duration) })),
          info.hasAudio ? extractAudio(path, join(work(id, 'audio'), `${mediaId}.wav`)) : Promise.resolve(),
        ]);
        await this.store.meta(id, 'media_ready', `素材 ${mediaId} 就緒`, (p) => {
          p.media[mediaId]!.status = 'ready';
          if (gap) p.media[mediaId]!.channels = gap;
        });
        if (append && !back) await this.store.edit(id, by, 'append_media', (p) => appendMedia(p, mediaId, by));
        this.ensureGradedProxies(id);
        this.ensureTracking(id);
      } catch (err) {
        await this.store.meta(id, 'media_error', `素材 ${mediaId} 匯入失敗`, (p) => {
          p.media[mediaId]!.status = 'error';
          p.media[mediaId]!.error = err instanceof Error ? err.message.slice(0, 500) : String(err);
        });
        throw err;
      }
      const m = this.store.get(id).media[mediaId]!;
      const p = this.store.get(id);
      const note =
        orientation(m.width, m.height) !== orientation(p.width, p.height)
          ? `；素材是${orientation(m.width, m.height)}，輸出時會${p.settings.fit === 'fill' ? '裁切填滿' : '補黑邊'}成${orientation(p.width, p.height)}`
          : '';
      const sound = channelNote(m, p.settings);
      if (back) return { media: mediaId, summary: `接回 ${mediaId} ${m.name}（長度、大小和原本的一樣）：時間軸、逐字稿、字幕都照原本的，不用重新轉錄。看一格預覽，確認是同一支` };
      return {
        media: mediaId,
        summary: `${mediaId} ${m.name}：${fmtTime(m.durationFrames / p.fps)}，${m.width}×${m.height}${note}${sound ? `\n⚠ ${sound}` : ''}`,
      };
    });
  }

  /** 真人講話的素材會再量一次贅字的邊界、把字裡面的停頓拿出來（media_ai.edges），剪贅字才剪得乾淨 */
  transcribe(id: string, mediaId?: string, force = false) {
    const p = this.store.get(id);
    const targets = mediaId
      ? [p.media[mediaId] ?? (() => { throw new OpError(`找不到素材 ${mediaId}`); })()]
      : Object.values(p.media).filter((m) => m.status === 'ready' && (force || m.transcript !== 'ready'));
    for (const m of targets) {
      if (m.status !== 'ready') throw new OpError(`素材 ${m.id} 還沒準備好（${m.status}）`);
      if (!m.hasAudio) throw new OpError(`素材 ${m.id} 沒有聲音，無法轉錄`);
      if (m.transcript === 'ready' && !force) {
        throw new OpError(`素材 ${m.id} 已經轉錄過。重新轉錄會產生新的字句 ID，確定要的話請加上 force: true`);
      }
    }
    if (!targets.length) throw new OpError('沒有需要轉錄的素材');
    return this.jobs.create('transcribe', id, `轉錄 ${targets.map((m) => m.id).join('、')}`, async (update) => {
      const brand = loadBrand(id);
      const results: string[] = [];
      for (const [k, m] of targets.entries()) {
        await this.store.meta(id, 'transcribe_start', `開始轉錄 ${m.id}`, (q) => {
          q.media[m.id]!.transcript = 'running';
        });
        try {
          const audio = join(projectDir(id), 'work', 'audio', `${m.id}.wav`);
          const out = join(work(id, 'asr'), `${m.id}.json`);
          let duration = m.durationFrames / p.fps;
          const base = k / targets.length;
          // AI 配音的片：素材旁邊有 <素材>.script.json（稿子＋每句時間），字幕用稿子的字、時間對齊 Whisper（漏句、同音字都照稿子）
          const script = `${m.path}.script.json`;
          const scriptArgs = existsSync(script) ? ['--script', script] : [];
          await run(
            'uv',
            ['run', '--project', MEDIA_AI_DIR, 'python', '-m', 'media_ai.transcribe', '--audio', audio, '--out', out, '--prompt', brand.terms.join('、'), ...scriptArgs],
            {
              cwd: MEDIA_AI_DIR,
              onStdout: (chunk) => {
                const d = /DURATION ([\d.]+)/.exec(chunk);
                if (d) duration = Number(d[1]) || duration;
                const stamps = [...chunk.matchAll(/\[(?:(\d+):)?(\d+):(\d+\.\d+) -->/g)];
                const last = stamps.at(-1);
                if (last) {
                  const t = Number(last[1] ?? 0) * 3600 + Number(last[2]) * 60 + Number(last[3]);
                  update({ progress: base + Math.min(0.99, t / duration) / targets.length, message: `轉錄 ${m.id}：${fmtTime(t)}` });
                }
              },
            },
          );
          // 量不出來就用原本的逐字稿，不要整個轉錄失敗；AI 配音照稿子唸，沒有贅字
          let measured = '';
          if (!scriptArgs.length) {
            update({ message: `量 ${m.id} 的贅字和停頓` });
            try {
              await run('uv', ['run', '--project', MEDIA_AI_DIR, 'python', '-m', 'media_ai.edges', '--audio', audio, '--raw', out, '--out', out], {
                cwd: MEDIA_AI_DIR,
                onStdout: (chunk) => {
                  const at = [...chunk.matchAll(/MEASURE (\d+)\/(\d+)/g)].at(-1);
                  if (at) update({ message: `量 ${m.id} 的贅字和停頓：${at[1]}／${at[2]}` });
                  measured = /DONE (.+)/.exec(chunk)?.[1] ?? measured;
                },
              });
            } catch (err) {
              measured = `贅字邊界量不出來（${errText(err)}），剪贅字時要自己聽有沒有切乾淨`;
            }
          }
          const raw = JSON.parse(readFileSync(out, 'utf8')) as RawTranscript & { dropped?: number };
          const { raw: fixed, count } = applyCorrections(raw, brand.corrections);
          let summary = '';
          await this.store.meta(id, 'transcribe_done', `${m.id} 轉錄完成`, (q) => {
            const t = buildTranscript(m.id, fixed, q.counters);
            this.store.saveTranscript(id, t);
            q.media[m.id]!.transcript = 'ready';
            const first = t.sentences[0]?.id ?? '-';
            const last = t.sentences.at(-1)?.id ?? '-';
            summary = `${m.id}：${t.sentences.length} 句（${first}–${last}）、${t.words.length} 字；過濾幻覺句 ${raw.dropped ?? 0} 段；依詞彙表校正 ${count} 處${measured && `；${measured}`}${scriptArgs.length ? '；字照稿子（' + script.split('/').pop() + '）' : ''}`;
          });
          results.push(summary);
        } catch (err) {
          await this.store.meta(id, 'transcribe_error', `${m.id} 轉錄失敗`, (q) => {
            q.media[m.id]!.transcript = 'error';
          });
          throw err;
        }
      }
      return { summary: results.join('\n') };
    });
  }

  /**
   * 單格預覽：時間軸上的位置用 Remotion 算圖（含字幕，和成品一致）；
   * 已剪掉的畫面（source）或 Remotion 失敗時，退回 ffmpeg 抽原始畫面。
   */
  async preview(id: string, at: string | number, opts: { source?: boolean; longSide?: number } = {}) {
    const p = this.store.get(id);
    const pos = resolvePosition(p, this.store.transcripts(id), at, opts);
    const longSide = opts.longSide ?? 640;
    const file = join(work(id, 'preview'), `f-${Date.now()}-${pos.media}-${pos.srcFrame}.jpg`);
    let note = '';
    if (pos.timeline !== null) {
      try {
        await this.prepareCaptions(id, [pos.timeline]);
        await renderFrame(this.shortProps(p), pos.timeline, file, longSide / Math.max(p.width, p.height));
      } catch (err) {
        note = `（字幕算圖失敗，改顯示原始畫面：${errText(err)}）`;
        await frameJpeg(proxyPath(id, pos.media), pos.srcFrame, p.fps, file, this.frameSize(p, longSide));
      }
    } else {
      await frameJpeg(proxyPath(id, pos.media), pos.srcFrame, p.fps, file, this.frameSize(p, longSide));
    }
    this.cleanupPreviews(id);
    return { file, label: this.label(id, pos.media, pos.srcFrame, pos.timeline) + note };
  }

  /** 一段時間平均抽 n 格拼成一張（含字幕） */
  async strip(id: string, from?: string | number, to?: string | number, n = 6) {
    const p = this.store.get(id);
    const total = timelineDuration(p);
    if (!total) throw new OpError('時間軸是空的');
    const transcripts = this.store.transcripts(id);
    const a = from === undefined ? 0 : resolvePosition(p, transcripts, from).timeline!;
    const b = to === undefined ? total - 1 : resolvePosition(p, transcripts, to).timeline!;
    const count = Math.max(2, Math.min(12, Math.round(n)));
    const frames = Array.from({ length: count }, (_, i) => Math.round(a + ((b - a) * i) / (count - 1)));
    const dir = work(id, 'preview', `strip-${Date.now()}`);
    await this.prepareCaptions(id, frames);
    const props = this.shortProps(p);
    const longSide = 400;
    let remotionOk = true;
    let note = '';
    const files: string[] = [];
    const labels: string[] = [];
    for (const [i, f] of frames.entries()) {
      const pos = resolvePosition(p, transcripts, f);
      const file = join(dir, `f${i}.jpg`);
      if (remotionOk) {
        try {
          await renderFrame(props, f, file, longSide / Math.max(p.width, p.height));
        } catch (err) {
          remotionOk = false;
          note = `（字幕算圖失敗，改顯示原始畫面：${errText(err)}）`;
        }
      }
      if (!remotionOk) await frameJpeg(proxyPath(id, pos.media), pos.srcFrame, p.fps, file, this.frameSize(p, longSide));
      files.push(file);
      labels.push(`#${i + 1} ${this.label(id, pos.media, pos.srcFrame, pos.timeline)}`);
    }
    const cols = p.height > p.width ? Math.min(count, 6) : Math.min(count, 3);
    const out = join(work(id, 'preview'), `strip-${Date.now()}.jpg`);
    await tileJpegs(files, cols, out, join(dir, 'tile'));
    rmSync(dir, { recursive: true, force: true });
    this.cleanupPreviews(id);
    return { file: out, labels: note ? [...labels, note] : labels };
  }

  private frameSize(p: Project, longSide: number) {
    const aspect = p.width / p.height;
    const width = aspect >= 1 ? longSide : Math.round((longSide * aspect) / 2) * 2;
    return { width, cropAspect: p.settings.fit === 'fill' ? aspect : undefined };
  }

  private label(id: string, media: string, srcFrame: number, timeline: number | null) {
    const p = this.store.get(id);
    const sec = srcFrame / p.fps;
    const s = sentenceAt(this.store.transcript(id, media), sec);
    const where = timeline === null ? '（已剪掉）' : `時間軸 ${fmtTime(timeline / p.fps)}`;
    return `${where}｜${media} ${fmtTime(sec)}${s ? `｜${s.id}` : ''}`;
  }

  private cleanupPreviews(id: string) {
    const dir = work(id, 'preview');
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.jpg'))
      .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
      .toSorted((x, y) => y.t - x.t);
    for (const { f } of files.slice(40)) rmSync(join(dir, f), { force: true });
  }

  /**
   * 輸出：ffmpeg 精準剪接（切點有音訊淡入淡出）→ 有字幕、特效、其他軌道時交給 Remotion 合成
   * → 響度標準化（影像直接複製）。預覽版用代理檔、解析度減半，速度快很多。
   * 合成時只重畫有變的片段（parts.ts）；接起來的檢查沒過就整支重算。
   * clean：另外輸出不含 BGM 的乾淨版（畫面一樣，只多算一條聲音）。
   * ahead：審片通過後先在背景跑，專案一改、或有別的輸出要跑就自動取消；同一版再要求一次輸出就直接接手。
   */
  async render(id: string, quality: 'preview' | 'full', opts: { clean?: boolean; overrideLicense?: boolean; ahead?: boolean } = {}) {
    const p = this.store.get(id);
    if (!p.tracks.V1.length) throw new OpError('時間軸是空的，沒有東西可以輸出');
    // 授權閘門：輸出成品前檢查（預覽版不擋）
    const license = await this.licenseReport(p);
    if (quality === 'full' && license.problems.length && !opts.overrideLicense) {
      throw new OpError(
        `授權檢查沒通過，先不輸出成品：\n${license.problems.map((x) => `- ${x}`).join('\n')}\n` +
          '請用 library 補上授權、換成可商用的素材，或在使用者明確同意後加上 override_license 輸出。',
      );
    }
    const version = p.version;
    const askClean = opts.clean ?? loadBrand(id).audio.cleanVersion;
    const going = this.ahead && !isOver(this.ahead.job.status) ? this.ahead : null;
    if (going && going.project === id && going.version === version && going.quality === quality && going.clean === askClean) {
      // 使用者要的就是正在先跑的這一支：接手，之後不會因為專案又改了而停掉
      if (!opts.ahead) this.ahead = null;
      return going.job;
    }
    this.stopAhead('有別的輸出要跑');
    const job = this.jobs.create('render', id, `${opts.ahead ? '先在背景' : ''}輸出${quality === 'full' ? '成品' : '預覽版'} v${version}`, async (update, signal) => {
      const snap = this.store.get(id);
      const brand = loadBrand(id);
      const preview = quality === 'preview';
      const scale = preview ? 0.5 : 1;
      const width = Math.round((snap.width * scale) / 2) * 2;
      const height = Math.round((snap.height * scale) / 2) * 2;
      const gradeNow = this.gradeOf(snap);
      const segments = layout(snap).map((c) => {
        const m = snap.media[c.media]!;
        const channel = mainChannel(m, snap.settings);
        return {
          src: preview ? proxyPath(id, c.media) : m.path,
          hasAudio: m.hasAudio,
          ...(channel && { channel }),
          ...(c.gainDb && { gainDb: c.gainDb }),
          start: c.in / snap.fps,
          frames: c.end - c.start,
          speed: c.speed,
          grade: gradeNow?.filter,
          ...(() => {
            const rf = this.reframeFor(snap, c.media);
            if (!rf) return {};
            const scaledW = Math.round((height * (m.width / m.height)) / 2) * 2;
            const xExpr = cropXExpr(rf.keys, { start: c.in / snap.fps, duration: (c.end - c.start) / snap.fps, speed: c.speed ?? 1, scaledW, outW: width });
            return { reframe: { scaledW, xExpr } };
          })(),
        };
      });
      await this.prepareCaptions(id);
      const props = this.shortProps(snap, undefined, { final: !preview });
      // 有字幕、特效、其他軌道或主軌音量調整時才需要 Remotion；全都沒有就只跑 ffmpeg
      const needsRemotion =
        Boolean(props.captions?.pages.length) ||
        props.pops.length > 0 ||
        props.framing.some((f) => f.scale !== 1) ||
        props.visuals.length > 0 ||
        props.audio.length > 0 ||
        props.transitions.length > 0 ||
        props.grain > 0 ||
        props.vignette > 0 ||
        Boolean(props.frame) ||
        Boolean(props.focus?.length) ||
        Boolean(props.beatHits?.length) ||
        Boolean(props.watermark || props.outro) ||
        props.mainGainDb !== 0;
      const hasBgm = layersOf(snap).some((t) => t.role === 'bgm' && !t.muted && t.items.length > 0);
      const lockWarnings = packLockWarnings(id);
      const wantClean = hasBgm && askClean;
      const safeName = snap.name.replace(/[/\\:*?"<>|]/g, '_');
      const outDir = ensureDir(join(projectDir(id), 'out'));
      const out = join(outDir, `${safeName}-v${version}${preview ? '-preview' : ''}.mp4`);
      const cleanOut = join(outDir, `${safeName}-v${version}${preview ? '-preview' : ''}-乾淨版.mp4`);
      const tmp = work(id, 'render');
      const mixed = join(tmp, `mix-v${version}-${quality}.mov`);
      const mixedClean = join(tmp, `mix-v${version}-${quality}-clean.mov`);
      // 進度：剪接 10%、合成 80%、響度和收尾 10%
      const step = (from: number, share: number) => (r: number) => update({ progress: Math.min(0.99, from + share * r) });

      // 區域放大：成品用比較高的解析度剪接（素材夠大的話，最多放大倍率那麼多），放大後字才清楚
      const maxZoom = Math.max(1, ...(props.focus ?? []).map((f) => f.zoom));
      const even = (v: number) => Math.round(v / 2) * 2;
      const bakeK = (outW: number, outH: number) => {
        if (maxZoom <= 1 || preview || segments.some((s) => 'reframe' in s && s.reframe)) return 1;
        const m = snap.media[snap.tracks.V1[0]?.media ?? ''];
        if (!m) return 1;
        const a = outW / outH;
        const cropW = m.width / m.height > a ? m.height * a : m.width;
        return Math.min(maxZoom, 3, Math.max(1, cropW / outW));
      };
      const fw = props.frame ? props.frame.w * scale : 0;
      const fh = props.frame ? props.frame.h * scale : 0;
      const kFrame = props.frame ? bakeK(fw, fh) : 1;
      const kFull = props.frame ? 1 : bakeK(width, height);
      const spec = {
        segments,
        fps: snap.fps,
        width: even(width * kFull),
        height: even(height * kFull),
        fadeMs: snap.settings.cutFadeMs,
        fit: snap.settings.fit,
        ...(props.frame && { frame: { w: even(fw * kFrame), h: even(fh * kFrame) } }),
        quality,
        // 之後還要再壓一次，中間檔用較高畫質
        crf: needsRemotion && !preview ? 14 : undefined,
      };
      // 剪接沒變就沿用上次剪好的（檔名是內容的指紋）
      const cut = join(tmp, `cut-${quality}-${await cutKey(spec, segments.map((s) => s.src))}.mp4`);
      if (!existsSync(cut)) {
        const half = join(tmp, `half-${process.pid}-${quality}.mp4`);
        await renderSegments({
          ...spec,
          workDir: work(id, `render-${Date.now()}`),
          out: half,
          onProgress: (d, total) => {
            update({ message: `剪接 ${d}/${total} 段` });
            step(0, 0.1)(d / (total + 1));
          },
        });
        renameSync(half, cut);
      }
      signal.throwIfAborted();
      const baked: VideoSource = { kind: 'baked', src: `${BASE_URL}/work/${encodeURIComponent(id)}/render/${encodeURIComponent(basename(cut))}` };
      const crf = preview ? 24 : 18;
      // 背景先跑的少用一點電腦，使用者正在編輯台看片
      const slow = opts.ahead ? { concurrency: 3 } : {};
      const stamp = new Map(await Promise.all([...new Set(segments.map((s) => s.src))].map(async (f) => [f, await fileStamp(f)] as const)));
      let at = 0;
      const mainClips = segments.map((s) => {
        const from = at;
        at += s.frames;
        const { channel, gainDb, ...picture } = s;
        return { from, frames: s.frames, data: { ...picture, file: stamp.get(s.src) }, ...((channel || gainDb) && { sound: [channel, gainDb] }) };
      });
      const { segments: _segments, ...size } = spec;
      const partsJob = (muteBgm: boolean): PartsJob => ({
        props: { ...(muteBgm ? this.shortProps(snap, undefined, { final: !preview, muteRoles: ['bgm'] }) : props), video: baked },
        main: mainClips,
        also: size,
        dir: tmp,
        scale,
        crf,
        ...slow,
        signal,
        onProgress: step(0.1, 0.75),
      });
      let saved = '';
      let drawn: Drawn | null = null;
      const compose = async (target: string, muteBgm: boolean) => {
        if (!needsRemotion) return cut;
        const j = partsJob(muteBgm);
        try {
          // 乾淨版和有配樂的畫面完全一樣，用同一批片段
          if (!drawn) {
            update({ message: '合成字幕、特效' });
            drawn = await drawPicture(j);
          }
          update({ message: muteBgm ? '混音（不含 BGM）' : '混音' });
          const sound = await drawSound(j);
          await joinParts(drawn.files, sound.file, j.props, target);
          if (!muteBgm) {
            update({ message: '抽查沿用的畫面' });
            step(0.85, 0.05)(0);
            const seen = await checkReused(j, drawn, target);
            const all = j.props.durationInFrames;
            if (drawn.frames < all) saved = `只重算 ${drawn.frames}/${all} 格，其餘沿用上次畫好的（抽查 ${seen.frames.length} 格一致${seen.confirmed.length ? `，其中 ${seen.confirmed.length} 格差得比較多，重畫那幾段確認過一樣` : ''}）`;
          }
          return target;
        } catch (err) {
          signal.throwIfAborted();
          // 片段接得不對，或哪裡沒算準：不冒險，整支重算（和以前的做法一樣），舊片段不再用
          console.error('只重算有變的片段失敗，改成整支重算：', err);
          drawn = null;
          rmSync(join(tmp, 'parts'), { recursive: true, force: true });
          saved = `⚠ 片段沿用沒成功，已整支重算（${errText(err)}）`;
          update({ message: '合成字幕、特效與混音（整支重算）' });
          const whole = target.replace(/\.mov$/, '-whole.mp4');
          await renderVideo(j.props, whole, { scale, crf, signal, ...slow, onProgress: step(0.1, 0.75) });
          return whole;
        }
      };
      let loud: Awaited<ReturnType<typeof normalizeLoudness>>;
      let cleanLoud: typeof loud | undefined;
      const made: string[] = [];
      try {
        const main = await compose(mixed, false);
        if (main !== cut) made.push(main);
        signal.throwIfAborted();
        update({ message: '響度標準化' });
        step(0.9, 0.05)(0);
        loud = await normalizeLoudness(main, out, brand.audio.loudnessLufs, brand.audio.truePeakDb);
        if (wantClean) {
          const clean = await compose(mixedClean, true);
          if (clean !== cut) made.push(clean);
          cleanLoud = await normalizeLoudness(clean, cleanOut, brand.audio.loudnessLufs, brand.audio.truePeakDb);
        }
      } finally {
        for (const f of [mixed, mixedClean, ...made]) rmSync(f, { force: true });
        pruneParts(tmp);
      }
      // 響度寫量到的值；限幅壓太多、偏離目標時加警告（乾淨版只列警告）
      const loudLines = loudnessReport(loud, brand.audio.loudnessLufs, brand.audio.truePeakDb);
      const cleanWarnings = cleanLoud ? loudnessReport(cleanLoud, brand.audio.loudnessLufs, brand.audio.truePeakDb).filter((l) => l.startsWith('⚠')) : [];
      // 需要標註的素材：寫一份可以貼到影片說明的文字
      const creditsFile = join(outDir, `${safeName}-v${version}-素材標註.txt`);
      if (license.credits.length) writeFileSync(creditsFile, `使用素材：\n${license.credits.map((c) => `・${c}`).join('\n')}\n`);
      // 成品長度（有品牌結尾卡時比時間軸長）
      const seconds = props.durationInFrames / snap.fps;
      const pages = props.captions?.pages.length ?? 0;
      const url = (f: string) => `${BASE_URL}/out/${encodeURIComponent(id)}/${encodeURIComponent(basename(f))}`;
      return {
        file: out,
        url: url(out),
        ...(wantClean && { cleanFile: cleanOut, cleanUrl: url(cleanOut) }),
        loudness: loud,
        summary: [
          `輸出完成：${basename(out)}（${fmtTime(seconds)}${props.outro ? '，含品牌結尾卡' : ''}，${width}×${height}，${segments.length} 段，${pages ? `字幕 ${pages} 頁` : '無字幕'}）`,
          ...loudLines,
          saved,
          wantClean ? `乾淨版：${basename(cleanOut)}` : '',
          ...cleanWarnings.map((l) => l.replace('⚠ ', '⚠ 乾淨版')),
          license.credits.length ? `素材標註：${basename(creditsFile)}` : '',
          license.problems.length ? `⚠ 授權：${license.problems.length} 個問題（使用者同意後輸出）` : '',
          ...this.layoutIssueLines(snap, 3),
          ...(this.ending(id)?.issues ?? []).map((x) => `⚠ 片尾：${x}`),
          lockWarnings.length ? `⚠ 風格包素材變動：${lockWarnings.join('、')}` : '',
        ]
          .filter(Boolean)
          .join('；'),
      };
    });
    this.ahead = opts.ahead ? { job, project: id, version, quality, clean: askClean } : null;
    return job;
  }

  /** 配音：合成語音，放到配音軌（沒有就新增），掛在指定的字上 */
  async tts(id: string, opts: { text: string; at: string | number; voice?: string; rate?: number; track?: string; gainDb?: number }, by: Author) {
    const brand = loadBrand(id);
    const p = this.store.get(id);
    let track = opts.track ?? layersOf(p).find((t) => t.role === 'voice')?.id;
    if (!track) {
      const r = await this.store.edit(id, by, 'tracks', (q) => applyOp(q, this.store.transcripts(id), 'tracks', { add: [{ role: 'voice' }] }, by));
      track = layersOf(r.project).find((t) => t.role === 'voice')!.id;
    }
    const dir = work(id, 'tts');
    const n = readdirSync(dir).filter((f) => f.endsWith('.wav')).length + 1;
    const name = `v${n}-${Date.now().toString(36)}.wav`;
    await synthesize(opts.text, join(dir, name), {
      voice: opts.voice ?? brand.voice.voice,
      rate: opts.rate ?? brand.voice.rate,
      pronunciation: brand.pronunciation,
    });
    const args = await this.prepareOp(id, 'items', {
      add: [{ track, at: opts.at, src: `proj:tts/${name}`, text: opts.text, ...(opts.gainDb !== undefined && { gainDb: opts.gainDb }) }],
    });
    const r = await this.store.edit(id, by, 'items', (q) => applyOp(q, this.store.transcripts(id), 'items', args, by));
    const info = await probe(join(dir, name));
    return { summary: `${r.summary}（配音 ${info.duration.toFixed(1)} 秒）`, version: r.project.version };
  }

  /** 自動配音效：依 brand/style.yaml 的 sfx_auto，幫 hook／標題字卡、爆字、點擊（taps 秒數）配音效；同用途的音從素材庫輪流挑 */
  async sfxAuto(id: string, opts: { dryRun?: boolean; kinds?: SfxEvent[]; taps?: number[]; cues?: { t: number; role: string }[] }, by: Author) {
    const brand = loadBrand(id);
    const cfg = brand.audio.sfxAuto;
    const wanted = opts.kinds ?? (['hook', 'title', 'pop', 'act', ...(opts.taps?.length ? ['tap'] : []), ...(opts.cues?.length ? ['cue'] : [])] as SfxEvent[]);
    const kinds = wanted.filter((k) => k === 'cue' || k === 'act' || cfg[k]);
    const p = this.store.get(id);
    // 隨內容變化的字幕：每種演法配自己的音
    const film = this.shortProps(p);
    const fx = film.captions?.fx;
    const cards = [...film.visuals, ...film.pops].flatMap((v) => ('text' in v && v.fx ? [{ id: v.id, start: v.start, end: v.end, text: v.text, fx: v.fx }] : []));
    const acts = fx && wanted.includes('act') ? fxCues(fx, p.fps) : [];
    const plan = planAutoSfx(p, this.store.transcripts(id), { kinds, maxPerMinute: cfg.maxPerMinute, ...(opts.taps && { taps: opts.taps }), ...(opts.cues && { cues: opts.cues }), acts, cards });
    if (!plan.length) return { summary: '沒有需要配音效的地方（或已達每分鐘上限、附近已有音效）', version: p.version };
    const pool: SfxCandidate[] = (await listAssets())
      .filter((a) => a.category === 'sfx' && a.type === 'audio')
      .map((a) => ({ id: a.id, roles: a.sfx?.roles ?? [], ...(a.sfx?.signature && { signature: true }), ...(a.tags.includes('不可發布') && { unpublishable: true }) }));
    const picks = pickSfxVariants(plan.map((e) => (e.kind === 'cue' || e.kind === 'act' ? `role:${e.role}` : cfg[e.kind]!)), pool, cfg.gainJitterDb);
    // 事件表的音效：功能音照點擊的音量、其他照彈出的音量（都是「比人聲低多少」，見 brand/motion.yaml 的 sfx_roles）
    const baseGain = (e: { kind: SfxEvent; role?: string; gainDb?: number }) =>
      e.kind === 'act' ? brand.audio.sfxGainDb + (e.gainDb ?? 0) + 4 : e.kind === 'cue' ? (FUNCTIONAL_ROLES.includes(e.role ?? '') ? cfg.gainDb.tap : cfg.gainDb.pop) : cfg.gainDb[e.kind];
    const gainOf = (e: { kind: SfxEvent; role?: string; gainDb?: number }, j: number) => Math.round(((baseGain(e) ?? brand.audio.sfxGainDb) + j) * 10) / 10;
    const rows = plan.map((e, i) => ({ e, pick: picks[i]! })).filter((x) => x.pick.src);
    const lines = rows.map(({ e, pick }) => `${fmtTime(e.frame / p.fps)} ${e.label} → ${pick.src}（${gainOf(e, pick.jitterDb)} dB）`);
    const warns = [...new Set(picks.flatMap((x) => (x.warn ? [x.warn] : [])))].map((w) => `⚠ ${w}`);
    if (opts.dryRun || !rows.length) return { summary: [`預計加入 ${rows.length} 個音效：`, ...lines, ...warns].join('\n'), version: p.version };
    let track = layersOf(p).find((t) => t.role === 'sfx')?.id;
    if (!track) {
      const r = await this.store.edit(id, by, 'tracks', (q) => applyOp(q, this.store.transcripts(id), 'tracks', { add: [{ role: 'sfx' }] }, by));
      track = layersOf(r.project).find((t) => t.role === 'sfx')!.id;
    }
    const args = await this.prepareOp(id, 'items', {
      add: rows.map(({ e, pick }) => ({ track, at: e.at, ...(e.offsetMs !== undefined && { offsetMs: e.offsetMs }), src: pick.src, gainDb: gainOf(e, pick.jitterDb) })),
    });
    const r = await this.store.edit(id, by, 'sfx_auto', (q) => applyOp(q, this.store.transcripts(id), 'items', args, by));
    return { summary: [`自動配音效 ${rows.length} 個：`, ...lines, ...warns].join('\n'), version: r.project.version };
  }

  /** 回顧：Claude 最後一次剪輯之後（或 since 版本之後），使用者改了什麼 */
  retro(id: string, since?: number): string {
    const p = this.store.get(id);
    const log = this.store.log(id, 0, 500);
    const base = since ?? log.filter((e) => e.by === 'claude' && e.op !== 'undo' && e.op !== 'redo').at(-1)?.version;
    if (base === undefined) return '找不到 Claude 的剪輯紀錄；用 since 指定要從哪個版本開始比較。';
    const snap = this.store.stateAt(id, base);
    if (!snap) return `v${base} 之後沒有剪輯變更。`;
    const notes: string[] = [];
    // 快照是「那個版本當時」的狀態；中間如果還有剪輯，代表 base 的快照已經被擠出復原紀錄
    if (log.some((e) => e.version > base && e.version <= snap.version && e.by !== 'system')) {
      notes.push(`⚠ v${base} 的快照已不在復原紀錄（只保留最近 100 步），改從 v${snap.version} 開始比較`);
    }
    const missing = EDIT_KEYS.filter((k) => !(k in snap.state));
    if (missing.length) notes.push(`⚠ v${snap.version} 是舊格式的快照，比較不到：${missing.join('、')}`);
    const from = snap.version;
    const userEdits = log.filter((e) => e.version > from && e.by === 'you');
    const report = retroDiff(applyState(p, snap.state), p, this.store.transcripts(id));
    return [
      `比較 v${from}（${since === undefined ? 'Claude 最後一次剪輯' : '指定版本'}）→ 目前 v${p.version}`,
      ...notes,
      userEdits.length ? `使用者做了 ${userEdits.length} 個操作：` : '',
      ...userEdits.slice(-30).map((e) => `  v${e.version} ${e.op}：${e.summary}`),
      '',
      '差異：',
      retroText(report),
    ]
      .filter((l, i) => l !== '' || i > 0)
      .join('\n');
  }

  summary(id: string): string {
    const p = this.store.get(id);
    const transcripts = this.store.transcripts(id);
    const seconds = timelineDuration(p) / p.fps;
    const { shorts } = loadBrand(id);
    const [lo, hi] = shorts.targetSeconds;
    const fit = seconds > shorts.maxSeconds ? `超過你設定的上限 ${shorts.maxSeconds} 秒` : seconds > hi ? `比目標 ${lo}–${hi} 秒長` : seconds < lo ? `比目標 ${lo}–${hi} 秒短` : `在目標 ${lo}–${hi} 秒內`;
    const over = PLATFORM_LIMITS.filter((l) => seconds > l.seconds).map((l) => l.name);
    const lines = [
      `專案：${p.name}（id: ${p.id}，v${p.version}）`,
      `格式：${p.width}×${p.height} @${p.fps}fps（${orientation(p.width, p.height)}），${
        p.settings.layout ? `框式版型（${p.settings.layout.aspect}、背景 ${p.settings.layout.background === 'brand' ? '品牌色' : p.settings.layout.background}）` : `比例不同的素材${p.settings.fit === 'fill' ? '裁切填滿' : '補黑邊'}`
      }｜安全區：${PLATFORMS.find(([k]) => k === (p.settings.platform ?? shorts.platform))![1]}（一般貼文）${
        p.settings.brand?.watermark || p.settings.brand?.outro
          ? `｜品牌：${[p.settings.brand.watermark && '角落 logo', p.settings.brand.outro && this.endingLine(id)].filter(Boolean).join('、')}`
          : ''
      }`,
      `時間軸：${fmtTime(seconds)}（${fit}${over.length ? `；已超過 ${over.join('、')}` : ''}），${p.tracks.V1.length} 個片段`,
      `節奏設定：停頓超過 ${p.settings.maxGapMs}ms 剪掉，切點前留 ${p.settings.padHeadMs}ms、後留 ${p.settings.padTailMs}ms`,
      this.captionsText(id).split('\n')[0]!,
      effectLines(p, transcripts, loadBrand(id).effects.rules).filter((l) => !l.startsWith('  ')).join('｜'),
      '素材：',
    ];
    const media = Object.values(p.media);
    if (!media.length) lines.push('  （尚未匯入）');
    for (const m of media) {
      const t = transcripts.find((x) => x.media === m.id);
      const tr =
        m.transcript === 'ready' && t
          ? `已轉錄 ${t.sentences.length} 句（${t.sentences[0]?.id}–${t.sentences.at(-1)?.id}）`
          : { none: '未轉錄', running: '轉錄中', error: '轉錄失敗', ready: '已轉錄' }[m.transcript];
      const st = { importing: '匯入中', ready: '就緒', error: `匯入失敗：${m.error ?? ''}` }[m.status];
      lines.push(`  ${m.id} ${m.name}｜${fmtTime(m.durationFrames / p.fps)}｜${m.width}×${m.height} ${orientation(m.width, m.height)}｜${st}｜${tr}`);
      const sound = channelNote(m, p.settings);
      if (sound) lines.push(`    ⚠ ${sound}`);
    }
    const recent = this.store.log(id, 0, 5).filter((e) => e.by !== 'system');
    if (recent.length) {
      lines.push('最近的剪輯變更：');
      for (const e of recent) lines.push(`  v${e.version} ${e.by} ${e.op}：${e.summary}`);
    }
    lines.push(...this.layoutIssueLines(p));
    const ending = this.ending(id);
    lines.push(...[...(ending?.issues ?? []), ...(ending?.notes ?? [])].map((x) => `⚠ 片尾：${x}`));
    lines.push(`編輯台：${BASE_URL}/#/p/${encodeURIComponent(p.id)}`);
    return lines.join('\n');
  }

  private endingLine(id: string): string {
    const e = this.ending(id);
    return e ? `片尾「${e.name}」（成品多 ${e.seconds} 秒${e.cta.keyword ? `，關鍵字「${e.cta.keyword}」` : ''}）` : '結尾卡';
  }

  /** 版面問題（重疊、被平台介面擋住），給 Claude 看；沒有問題回傳空陣列 */
  layoutIssueLines(p: Project, limit = 6): string[] {
    if (!p.tracks.V1.length) return [];
    const issues = this.shortProps(p).layoutIssues ?? [];
    if (!issues.length) return [];
    return [
      `⚠ 版面：${issues.length} 個問題（重疊：字卡沒指定位置的會自動移開，下面是移不開或手動指定位置的；對比：字和背景分不開、看不清楚）`,
      ...issues.slice(0, limit).map((i) => `  ${fmtTime(i.at / p.fps)} ${i.message}（${i.ids.join('、')}）`),
      ...(issues.length > limit ? [`  …還有 ${issues.length - limit} 個`] : []),
    ];
  }

  timelineText(id: string): string {
    const p = this.store.get(id);
    const placed = layout(p);
    if (!placed.length) return '時間軸是空的';
    const rows = placed.map((c) => {
      const t = this.store.transcript(id, c.media);
      const s = sentenceAt(t, c.in / p.fps + 0.05);
      return `${c.index} ${c.id} ${c.media} ${fmtTime(c.start / p.fps)}→${fmtTime(c.end / p.fps)} 素材 ${fmtTime(c.in / p.fps)}–${fmtTime(c.out / p.fps)}（${c.in}–${c.out}）${s ? ` 從 ${s.id}` : ''} ${c.by}${c.locked ? ' 🔒' : ''}`;
    });
    return [`# 序號 片段 素材 時間軸位置 素材內範圍（影格） 起始句 作者`, ...rows, `總長 ${fmtTime(timelineDuration(p) / p.fps)}`].join('\n');
  }
}
