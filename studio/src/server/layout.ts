// 把合成資料裡的字幕、字卡、爆字交給版面排列：估出每個元素的位置和大小，重疊或進到遮擋區的自動移開，
// 移不開的（手動指定位置、沒有空位）記成版面問題，給編輯台和 Claude 看。
import { arrange, KIND_NAME, logoBox, type LayoutElement, type LayoutIssue } from '../model/arrange.ts';
import { readability } from '../model/color.ts';
import { behindLayout, fitY, pageBox } from '../model/capfx.ts';
import { advance, blockSpan, captionSpan, fitSize } from '../model/textmetrics.ts';
import type { SafeZone } from '../model/safezone.ts';
import { styleExtent, type TextStyleSpec } from '../model/textstyle.ts';
import type { ShortProps } from '../remotion/props.ts';
import { captionSpec, popSpec, templateSpec } from '../remotion/styles.ts';

/** 估一塊字畫出來的大小（px），和合成元件用同一套算法：字寬、字距、描邊、底框；高度含描邊 */
function blockSize(text: string, spec: TextStyleSpec, size: number, lineHeight: number) {
  return { w: blockSpan(text, spec) * size, h: (text.split('\n').length * lineHeight + styleExtent(spec).y) * size };
}

export function arrangeLayout(props: ShortProps, zone: SafeZone): ShortProps {
  const { width: W, height: H, look } = props;
  const margin = Math.max(look.safeLeft, look.safeRight);
  const els: LayoutElement[] = [];

  // 字幕：每一頁一個元素（不會被推開，位置由版型和避開人臉決定）
  const cap = props.captions;
  const fx = cap?.fx;
  if (fx) {
    const band = (1 - 2 * margin) * W;
    const [top, bottom] = [zone.top * H, (1 - zone.bottom) * H];
    for (const pg of fx.pages) {
      const box = pageBox(pg, fx, band);
      const y = fitY((pg.y ?? look.positionY) * H, box.h, top, bottom);
      els.push({ id: pg.id, kind: 'caption', text: pg.rows.flat().map((k) => k.text).join(''), start: pg.start, end: pg.end, x: 0.5, y: y / H, w: box.w / W, h: box.h / H, movable: false });
    }
  } else {
    const want = look.size * (cap?.scale ?? 1) * (cap?.style === 'bold' ? 1.35 : 1);
    const box = cap?.styleSpec?.box ?? (cap?.box ? { padX: 0.38, padY: 0.12 } : undefined);
    const specAt = (px: number): TextStyleSpec =>
      cap?.styleSpec ? { ...cap.styleSpec, box: undefined } : captionSpec(cap?.style === 'bold' ? { ...look, strokeWidth: look.strokeWidth * 1.3 } : look, px);
    for (const pg of cap?.pages ?? []) {
      const spanAt = (px: number) => captionSpan(pg.words, specAt(px), cap!.emphasis ?? 'color');
      const size = fitSize(want, (1 - 2 * margin) * (box ? 0.86 : 0.94) * W, spanAt);
      const w = (spanAt(size) + (box ? 2 * box.padX : 0)) * size;
      const h = (1.25 + styleExtent(specAt(size)).y + (box ? 2 * box.padY : 0)) * size;
      els.push({ id: pg.id, kind: 'caption', text: pg.words.map((x) => x.text).join(''), start: pg.start, end: pg.end, x: 0.5, y: pg.y ?? look.positionY, w: w / W, h: h / H, movable: false });
    }
  }

  // 文字項目：常駐標題、字卡、小標籤、第二字幕
  for (const v of props.visuals) {
    if (v.kind !== 'text') continue;
    const t = props.textLook[v.template];
    const headline = v.template === 'headline';
    const spec = v.styleSpec ?? templateSpec(v.template, props.textLook, look);
    const maxW = (v.template === 'label' ? (1 - look.safeLeft - look.safeRight) * 0.7 : headline ? (1 - 2 * margin) * 0.96 : (1 - look.safeLeft - look.safeRight) * 0.9) * W;
    const size = fitSize(t.size * (v.scale ?? 1), maxW, () => blockSpan(v.text, spec));
    const b = blockSize(v.text, spec, size, headline ? 1.2 : 1.15);
    const x = v.pos?.x ?? (v.template === 'label' ? look.safeLeft + b.w / W / 2 : 0.5);
    els.push({ id: v.id, kind: v.template, text: v.text.replace(/\n/g, ' '), start: v.start, end: v.end, x, y: v.pos?.y ?? t.y, w: b.w / W, h: b.h / H, movable: !v.pos });
  }

  // 角落 logo：固定不動，其他字碰到它就讓開
  const wm = props.watermark;
  if (wm) {
    const [x, y, w, h] = logoBox(wm, W, H);
    els.push({ id: 'logo', kind: 'logo', text: 'logo', start: 0, end: props.outro?.from ?? props.durationInFrames, x: x + w / 2, y: y + h / 2, w, h, movable: false });
  }

  // 條列徽章：縮到左上角之後和標題一起留著
  for (const k of fx?.chips ?? []) {
    const u = fx!.size / 88;
    const w = (124 + (k.title ? advance(k.title) * 52 + 40 : 0)) * u;
    const top = Math.max(zone.top * H + 12, wm && wm.x < 0.5 ? wm.y * H + wm.width * W * 0.9 + 12 : 0);
    els.push({ id: k.id, kind: 'badge', text: `${k.n}${k.title ? ` ${k.title}` : ''}`, start: k.land, end: k.end, x: Math.max(look.safeLeft, 0.05) + w / W / 2, y: (top + 54 * u) / H, w: w / W, h: (108 * u) / H, movable: false });
  }
  // 人後大字
  for (const b of fx?.behind ?? []) {
    if (!b.mask) continue;
    const q = behindLayout(b.token.text, W);
    const [l, r] = [Math.min(...q.map((x) => x.x - x.w / 2)), Math.max(...q.map((x) => x.x + x.w / 2))];
    els.push({ id: b.token.id, kind: 'badge', text: b.token.text, start: b.token.start, end: b.end, x: (l + r) / 2 / W, y: b.y, w: (r - l) / W, h: Math.max(...q.map((x) => x.size)) / H, movable: false });
  }

  // 爆字
  for (const pop of props.pops) {
    const specAt = (px: number) => pop.styleSpec ?? popSpec(props.effectLook, px);
    const size = fitSize(props.effectLook.popSize, (1 - 2 * margin) * 0.92 * W, (px) => blockSpan(pop.text, specAt(px)));
    const b = blockSize(pop.text, specAt(size), size, 1.1);
    els.push({ id: pop.id, kind: 'pop', text: pop.text, start: pop.start, end: pop.end, x: 0.5, y: props.effectLook.popY, w: b.w / W, h: b.h / H, movable: true });
  }

  const { y, issues } = arrange(els, zone);
  const moved = (id: string, base: number) => {
    const v = y.get(id);
    return v !== undefined && Math.abs(v - base) > 1e-4 ? v : undefined;
  };

  // 字的背後是什麼：框式版型的框外是版型背景（純色、漸層），框裡和全螢幕是影片
  const frame = props.frame;
  const backgroundAt = (cy: number): string => {
    if (!frame || frame.background === 'blur') return 'video';
    const top = frame.y / H;
    const bottom = (frame.y + frame.h) / H;
    if (cy >= top && cy <= bottom) return 'video';
    return frame.background === 'black' ? '#000000' : frame.background === 'white' ? '#FFFFFF' : frame.background;
  };
  const elOf = new Map(els.map((e) => [e.id, e]));
  const contrastIssues: LayoutIssue[] = [];
  const check = (id: string, kind: string, text: string, at: number, spec: Parameters<typeof readability>[0], cy: number, opts: Parameters<typeof readability>[2] = {}) => {
    const problem = readability(spec, backgroundAt(cy), opts);
    if (problem) contrastIssues.push({ kind: 'contrast', ids: [id], at, message: `${kind}「${text}」${problem}` });
  };

  const visuals = props.visuals.map((v) => {
    if (v.kind !== 'text') return v;
    const ny = v.pos ? undefined : moved(v.id, props.textLook[v.template].y);
    const cy = v.pos?.y ?? ny ?? props.textLook[v.template].y;
    // 被排到影片上（例如被常駐標題擠下來）：改用壓在影片上的樣式
    const swap = v.videoSpec && backgroundAt(cy) === 'video';
    const next = { ...v, ...(ny !== undefined && { y: ny }), ...(swap && { styleSpec: v.videoSpec }) };
    const spec = next.styleSpec ?? templateSpec(v.template, props.textLook, look);
    check(v.id, KIND_NAME[v.template], v.text.replace(/\n/g, ' '), v.start, spec, cy, { highlight: v.text.includes('【') });
    return next;
  });
  // 隨內容變化的字幕自己帶描邊、底框，不用再查
  if (cap?.pages.length && !fx) {
    const pg = cap.pages[0]!;
    const el = elOf.get(pg.id)!;
    const spec = cap.styleSpec ?? captionSpec(look, look.size);
    check(pg.id, '字幕', el.text, pg.start, spec, el.y, { highlight: cap.pages.some((p) => p.words.some((w) => w.highlight)), marker: cap.emphasis === 'marker' });
  }
  for (const pop of props.pops) {
    check(pop.id, '爆字', pop.text, pop.start, pop.styleSpec ?? popSpec(props.effectLook, props.effectLook.popSize), y.get(pop.id) ?? props.effectLook.popY);
  }

  return {
    ...props,
    visuals,
    pops: props.pops.map((pop) => {
      const ny = moved(pop.id, props.effectLook.popY);
      return ny === undefined ? pop : { ...pop, y: ny };
    }),
    safeZone: zone,
    layoutIssues: [...issues, ...contrastIssues].toSorted((a, b) => a.at - b.at),
  };
}
