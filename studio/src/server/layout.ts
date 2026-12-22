// 把合成資料裡的字幕、字卡、爆字交給版面排列：估出每個元素的位置和大小，重疊或進到遮擋區的自動移開，
// 移不開的（手動指定位置、沒有空位）記成版面問題，給編輯台和 Claude 看。
import { arrange, KIND_NAME, type LayoutElement, type LayoutIssue } from '../model/arrange.ts';
import { readability } from '../model/color.ts';
import { textWidth } from '../model/captions.ts';
import type { SafeZone } from '../model/safezone.ts';
import { styleExtent } from '../model/textstyle.ts';
import type { ShortProps } from '../remotion/props.ts';
import { captionSpec, popSpec, templateSpec } from '../remotion/styles.ts';

const widest = (text: string) => Math.max(...text.split('\n').map((l) => textWidth(l.replace(/[【】]/g, ''))));

export function arrangeLayout(props: ShortProps, zone: SafeZone): ShortProps {
  const { width: W, height: H, look } = props;
  const margin = Math.max(look.safeLeft, look.safeRight);
  const els: LayoutElement[] = [];

  // 字幕：每一頁一個元素（不會被推開，位置由版型和避開人臉決定）
  const cap = props.captions;
  const capSize = look.size * (cap?.scale ?? 1) * (cap?.style === 'bold' ? 1.35 : 1);
  const capBox = cap?.styleSpec?.box ?? (cap?.box ? { padX: 0.38, padY: 0.12 } : undefined);
  const capEdge = cap?.styleSpec ? styleExtent({ ...cap.styleSpec, box: undefined }).x : 0;
  for (const pg of cap?.pages ?? []) {
    const text = pg.words.map((w) => w.text).join('');
    const maxW = (1 - 2 * margin) * (capBox ? 0.86 : 0.94) * W;
    const perPx = textWidth(text) * 1.04 + capEdge;
    const size = perPx * capSize > maxW ? maxW / perPx : capSize;
    const w = (perPx * size + (capBox ? 2 * capBox.padX * size : 0)) / W;
    const h = (size * 1.3 + (capBox ? 2 * capBox.padY * size : 0)) / H;
    els.push({ id: pg.id, kind: 'caption', text, start: pg.start, end: pg.end, x: 0.5, y: pg.y ?? look.positionY, w, h, movable: false });
  }

  // 文字項目：常駐標題、字卡、小標籤、第二字幕
  for (const v of props.visuals) {
    if (v.kind !== 'text') continue;
    const t = props.textLook[v.template];
    const want = t.size * (v.scale ?? 1);
    const headline = v.template === 'headline';
    // 和合成元件同樣的算法：字寬加上底框留白、描邊，太寬就縮小
    const ext = styleExtent(v.styleSpec ?? templateSpec(v.template, props.textLook, look));
    const maxW = (v.template === 'label' ? (1 - look.safeLeft - look.safeRight) * 0.7 : headline ? (1 - 2 * margin) * 0.96 : (1 - look.safeLeft - look.safeRight) * 0.9) * W;
    const perPx = widest(v.text) * 1.05 + ext.x;
    const size = perPx * want > maxW ? maxW / perPx : want;
    const lines = v.text.split('\n').length;
    const w = (perPx * size) / W;
    const h = (lines * size * (headline ? 1.2 : 1.15) + ext.y * size) / H;
    const x = v.pos?.x ?? (v.template === 'label' ? look.safeLeft + w / 2 : 0.5);
    els.push({ id: v.id, kind: v.template, text: v.text.replace(/\n/g, ' '), start: v.start, end: v.end, x, y: v.pos?.y ?? t.y, w, h, movable: !v.pos });
  }

  // 角落 logo：固定不動，其他字碰到它就讓開
  const wm = props.watermark;
  if (wm) {
    const h = (wm.width * W * 0.8) / H;
    els.push({ id: 'logo', kind: 'logo', text: 'logo', start: 0, end: props.outro?.from ?? props.durationInFrames, x: wm.x + wm.width / 2, y: wm.y + h / 2, w: wm.width, h, movable: false });
  }

  // 爆字
  for (const pop of props.pops) {
    const ext = pop.styleSpec ? styleExtent(pop.styleSpec) : { x: 0, y: 0 };
    const perPx = textWidth(pop.text.replace(/[【】]/g, '')) * 1.05 + ext.x;
    const maxW = (1 - 2 * margin) * 0.92 * W;
    const size = perPx * props.effectLook.popSize > maxW ? maxW / perPx : props.effectLook.popSize;
    els.push({ id: pop.id, kind: 'pop', text: pop.text, start: pop.start, end: pop.end, x: 0.5, y: props.effectLook.popY, w: (perPx * size) / W, h: (size * (1.2 + ext.y)) / H, movable: true });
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
  if (cap?.pages.length) {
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
