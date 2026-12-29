// 把合成資料裡的字幕、字卡、爆字交給版面排列：估出每個元素的位置和大小，重疊或進到遮擋區的自動移開，
// 移不開的（手動指定位置、沒有空位）記成版面問題，給編輯台和 Claude 看。
import { arrange, KIND_NAME, logoBox, type LayoutElement, type LayoutIssue } from '../model/arrange.ts';
import { readability } from '../model/color.ts';
import { behindLayout, fitY, joinFaces, pageBox, TRAIL } from '../model/capfx.ts';
import { advance, blockSpan, captionSpan, fitSize } from '../model/textmetrics.ts';
import type { SafeZone } from '../model/safezone.ts';
import { styleExtent, type TextStyleSpec } from '../model/textstyle.ts';
import type { ShortProps } from '../remotion/props.ts';
import { captionSpec, cardBand, HOOK_RATIO, popSpec, templateSpec } from '../remotion/styles.ts';

/** 估一塊字畫出來的大小（px），和合成元件用同一套算法：字寬、字距、描邊、底框；高度含描邊 */
function blockSize(text: string, spec: TextStyleSpec, size: number, lineHeight: number, wide?: readonly number[]) {
  return { w: blockSpan(text, spec, wide) * size, h: (text.split('\n').length * lineHeight + styleExtent(spec).y) * size };
}

/** 字卡放哪個高度才不會蓋到臉：蓋到的最少、離原本最近 */
export function clearOfFaces(faces: readonly (readonly number[])[], want: number, x: number, w: number, h: number, top: number, bottom: number): number {
  const beside = faces.filter((f) => f[0]! < x + w / 2 && f[0]! + f[2]! > x - w / 2);
  let best = { y: want, cost: Infinity };
  for (let y = top + h / 2; y <= Math.max(top, bottom - h) + h / 2 + 1e-6; y += 0.005) {
    const cost = Math.max(0, ...beside.map((f) => Math.min(y + h / 2, f[1]! + f[3]!) - Math.max(y - h / 2, f[1]!))) * 20 + Math.abs(y - want);
    if (cost < best.cost) best = { y: Math.round(y * 1e4) / 1e4, cost };
  }
  return best.y;
}

type Box = { x: number; y: number; w: number; h: number };
/** 常駐標題蓋到臉的時間佔幾成：碰到額頭一點點不算 */
export const onFaces = (faces: readonly (readonly number[])[], b: Box) =>
  faces.filter((f) => f[0]! < b.x + b.w / 2 && f[0]! + f[2]! > b.x - b.w / 2 && Math.min(b.y + b.h / 2, f[1]! + f[3]!) - Math.max(b.y - b.h / 2, f[1]!) > f[3]! * 0.1).length / Math.max(1, faces.length);

/** 角落 logo 把標題擠到臉上時：改放在 logo 旁邊、和 logo 齊高，放不下就縮小一點；縮太多會看不清楚，回傳 null */
export function besideLogo(b: Box, logo: readonly [number, number, number, number], zone: Pick<SafeZone, 'top' | 'left' | 'right'>): (Box & { k: number }) | null {
  const [lx, ly, lw, lh] = logo, gap = 0.02;
  const [from, to] = lx + lw / 2 < 0.5 ? [lx + lw + gap, 1 - zone.right] : [zone.left, lx - gap];
  const k = Math.min(1, (to - from) / b.w);
  return k < 0.7 ? null : { k, x: (from + to) / 2, y: Math.max(zone.top + (b.h * k) / 2, ly + lh / 2), w: b.w * k, h: b.h * k };
}

type Card = Extract<ShortProps['visuals'][number], { kind: 'text' }>;
/** 一張字卡多大、放在哪裡（還沒自動移開之前）；字級 px，其他是畫面比例 */
export function cardBox(v: Card, textLook: ShortProps['textLook'], look: ShortProps['look'], W: number, H: number) {
  const t = textLook[v.template];
  const spec = v.styleSpec ?? templateSpec(v.template, textLook, look);
  const size = fitSize(t.size * (v.scale ?? 1), cardBand(v.template, look).fit * W, () => blockSpan(v.text, spec, v.wide));
  const b = blockSize(v.text, spec, size, v.template === 'headline' ? 1.2 : 1.15, v.wide);
  return { size, w: b.w / W, h: b.h / H, x: v.pos?.x ?? (v.template === 'label' ? look.safeLeft + b.w / W / 2 : 0.5), y: v.pos?.y ?? t.y };
}
/** 開頭大字跟著字幕的大小走，縮成滑動時的小圖也看得清楚 */
export const hookLook = (textLook: ShortProps['textLook'], captionPx: number): ShortProps['textLook'] => ({
  ...textLook,
  hook: { ...textLook.hook, size: Math.max(textLook.hook.size, Math.round(captionPx * HOOK_RATIO.make)) },
});

/** 字幕平常的字級（px） */
export const captionSize = (cap: ShortProps['captions'], look: ShortProps['look']) => cap?.fx?.size ?? look.size * (cap?.scale ?? 1) * (cap?.style === 'bold' ? 1.35 : 1);

/** facesAt：這段時間（影格）出現過的臉，畫面比例 */
export function arrangeLayout(props: ShortProps, zone: SafeZone, facesAt: (start: number, end: number) => readonly (readonly number[])[] = () => []): ShortProps {
  const { width: W, height: H, look } = props;
  const margin = Math.max(look.safeLeft, look.safeRight);
  const els: LayoutElement[] = [];
  const small: LayoutIssue[] = [];
  const captionPx = captionSize(props.captions, look);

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
    const want = captionPx;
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
    const { size, x, ...b } = cardBox(v, props.textLook, look, W, H);
    if (v.template === 'hook' && !props.frame && size < captionPx * HOOK_RATIO.min) small.push({ kind: 'small', ids: [v.id], at: v.start, message: `開頭大字「${v.text.replace(/\n/g, ' ')}」只有字幕的 ${(size / captionPx).toFixed(2)} 倍，滑到的時候看不清楚（至少 ${HOOK_RATIO.min} 倍）：分成兩行、每行 7 個字以內，不要縮小` });
    // 開頭大字不蓋臉：在按鈕欄上面找離原本最近、不碰到臉的高度
    const faces = v.template === 'hook' && !v.pos ? facesAt(v.start, v.end) : [];
    const y = v.pos?.y ?? (faces.length ? clearOfFaces(faces, t.y, x, b.w, b.h, zone.top, zone.column?.from ?? 1 - zone.bottom) : t.y);
    els.push({ id: v.id, kind: v.template, text: v.text.replace(/\n/g, ' '), start: v.start, end: v.end, x, y, w: b.w, h: b.h, movable: !v.pos });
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
    const q = behindLayout(b.token.text, W, b.em);
    const [l, r] = [Math.min(...q.map((x) => x.x - x.w / 2)), Math.max(...q.map((x) => x.x + x.w / 2))];
    els.push({ id: b.token.id, kind: 'badge', text: b.token.text, start: b.token.start, end: b.end, x: (l + r) / 2 / W, y: b.y, w: (r - l) / W, h: Math.max(...q.map((x) => x.size)) / H, movable: false });
  }

  // 爆字
  for (const pop of props.pops) {
    const specAt = (px: number) => pop.styleSpec ?? popSpec(props.effectLook, px);
    const size = fitSize(props.effectLook.popSize, (1 - 2 * margin) * 0.92 * W, (px) => blockSpan(pop.text, specAt(px), pop.wide));
    const b = blockSize(pop.text, specAt(size), size, 1.1, pop.wide);
    els.push({ id: pop.id, kind: 'pop', text: pop.text, start: pop.start, end: pop.end, x: 0.5, y: props.effectLook.popY, w: b.w / W, h: b.h / H, movable: true });
  }

  let { y, issues } = arrange(els, zone);
  // 開頭大字不蓋臉：角落 logo 佔住臉上面的位置時，大字先用，它退場 logo 才出現（大字不能縮小，放不到 logo 旁邊）
  let markFrom: number | undefined;
  const opener = props.frame ? undefined : els.find((e) => e.kind === 'hook' && e.movable && e.start < props.fps / 2);
  const mark = els.find((e) => e.kind === 'logo');
  if (opener && mark) {
    const faces = facesAt(opener.start, opener.end), covers = (at: typeof y) => onFaces(faces, { ...opener, y: at.get(opener.id) ?? opener.y });
    if (covers(y) > 0.1) {
      mark.start = opener.end;
      const next = arrange(els, zone);
      if (covers(next.y) < covers(y)) [{ y, issues }, markFrom] = [next, opener.end];
      else mark.start = 0;
    }
  }
  // 常駐標題不蓋臉：它停很久，臉上面被 logo 佔住就放到 logo 旁邊；沒有地方放就講出來
  const beside = new Map<string, { pos: { x: number; y: number }; scale: number }>();
  if (!props.frame) {
    const titles = els.filter((e) => e.kind === 'headline' && e.movable).map((e) => ({ e, faces: facesAt(e.start, e.end) }));
    const covers = ({ e, faces }: (typeof titles)[number]) => onFaces(faces, { ...e, y: y.get(e.id) ?? e.y });
    for (const t of titles) {
      const v = props.visuals.find((x): x is Card => x.kind === 'text' && x.id === t.e.id)!, now = covers(t);
      const to = now > 0.1 && wm ? besideLogo(t.e, logoBox(wm, W, H), zone) : null;
      if (!to || onFaces(t.faces, to) >= now) continue;
      const { k, ...box } = to;
      beside.set(v.id, { pos: { x: Math.round(to.x * 1e4) / 1e4, y: Math.round(to.y * 1e4) / 1e4 }, scale: Math.floor((cardBox(v, props.textLook, look, W, H).size * k * 1e3) / props.textLook.headline.size) / 1e3 });
      Object.assign(t.e, box, { movable: false });
    }
    if (beside.size) ({ y, issues } = arrange(els, zone));
    for (const t of titles) {
      const seconds = (covers(t) * (t.e.end - t.e.start)) / props.fps;
      if (seconds > 3) issues.push({ kind: 'overlap', ids: [t.e.id], at: t.e.start, message: `常駐標題「${t.e.text}」蓋到臉約 ${Math.round(seconds)} 秒，臉的上面放不下：改成一行、縮小（scale），或只留前面幾秒` });
    }
  }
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
  // 有特效的字：碎片、裂縫不能蓋到臉和別的字
  const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
  const keepOf = (x: { id: string; fx?: unknown; start: number; end: number }) => {
    if (!x.fx) return {};
    const end = x.end + TRAIL;
    const others = els.filter((e) => e.id !== x.id && e.kind !== 'caption' && e.start < end && e.end > x.start).map((e) => [e.x - e.w / 2, (y.get(e.id) ?? e.y) - e.h / 2, e.w, e.h, 0].map(r4));
    const faces = frame ? [] : joinFaces(facesAt(x.start, end)).map((f) => [...f, 1]);
    return others.length + faces.length ? { keep: [...others, ...faces] } : {};
  };
  const contrastIssues: LayoutIssue[] = [];
  const check = (id: string, kind: string, text: string, at: number, spec: Parameters<typeof readability>[0], cy: number, opts: Parameters<typeof readability>[2] = {}) => {
    const problem = readability(spec, backgroundAt(cy), opts);
    if (problem) contrastIssues.push({ kind: 'contrast', ids: [id], at, message: `${kind}「${text}」${problem}` });
  };

  const visuals = props.visuals.map((v) => {
    if (v.kind !== 'text') return v;
    const aside = beside.get(v.id);
    const ny = v.pos || aside ? undefined : moved(v.id, props.textLook[v.template].y);
    const cy = v.pos?.y ?? aside?.pos.y ?? ny ?? props.textLook[v.template].y;
    // 被排到影片上（例如被常駐標題擠下來）：改用壓在影片上的樣式
    const swap = v.videoSpec && backgroundAt(cy) === 'video';
    const next = { ...v, ...keepOf(v), ...aside, ...(ny !== undefined && { y: ny }), ...(swap && { styleSpec: v.videoSpec }) };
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
    ...(wm && markFrom !== undefined && { watermark: { ...wm, from: markFrom } }),
    pops: props.pops.map((pop) => {
      const ny = moved(pop.id, props.effectLook.popY);
      return ny === undefined && !pop.fx ? pop : { ...pop, ...keepOf(pop), ...(ny !== undefined && { y: ny }) };
    }),
    safeZone: zone,
    layoutIssues: [...issues, ...contrastIssues, ...small].toSorted((a, b) => a.at - b.at),
  };
}
