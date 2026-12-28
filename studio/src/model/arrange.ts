// 版面排列：字幕、常駐標題、爆字、字卡、小標籤在同一個時間點不要互相重疊，也不要放進平台介面會擋住的地方。
// 依優先順序擺放；後放的（優先順序低、而且沒被手動指定位置的）碰到前面的就往上或往下找最近的空位。
// 手動指定位置的（使用者拖過、Claude 給了 pos）不動，只回報問題。純函式，輸出和編輯台共用。
import { BLOCKED_NAME, blockedBy, type SafeZone } from './safezone.ts';

export type ElementKind = 'logo' | 'caption' | 'badge' | 'headline' | 'pop' | 'hook' | 'title' | 'label' | 'subtitle';

/** 優先順序：數字大的先放、不會被推開 */
export const PRIORITY: Record<ElementKind, number> = { logo: 7, caption: 6, badge: 5.5, headline: 5, pop: 4, hook: 3, title: 3, label: 2, subtitle: 1 };

export const KIND_NAME: Record<ElementKind, string> = {
  logo: '角落 logo',
  caption: '字幕',
  badge: '字幕的大字',
  headline: '常駐標題',
  pop: '爆字',
  hook: 'Hook 字卡',
  title: '標題字卡',
  label: '小標籤',
  subtitle: '第二字幕',
};

export interface LayoutElement {
  id: string;
  kind: ElementKind;
  /** 顯示的文字（訊息用） */
  text: string;
  /** 時間軸影格 */
  start: number;
  end: number;
  /** 中心點與大小（畫面比例） */
  x: number;
  y: number;
  w: number;
  h: number;
  /** false：手動指定的位置，不自動移動 */
  movable: boolean;
}

export interface LayoutIssue {
  kind: 'overlap' | 'unsafe' | 'contrast' | 'small' | 'stage' | 'font' | 'fx';
  /** 有問題的項目（第一個是被影響的） */
  ids: string[];
  /** 問題出現的時間（影格） */
  at: number;
  message: string;
}

const GAP = 0.012;

const timeOverlap = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start < b.end && b.start < a.end;
/** 左右有沒有交疊（置中的寬字幾乎都會；角落的小 logo 只和靠邊的字交疊） */
const xOverlap = (a: { x: number; w: number }, b: { x: number; w: number }) => Math.abs(a.x - b.x) < (a.w + b.w) / 2;
const bandOverlap = (ay: number, ah: number, by: number, bh: number) => Math.abs(ay - by) < (ah + bh) / 2 + GAP / 2;

export function arrange(elements: readonly LayoutElement[], zone: SafeZone): { y: Map<string, number>; issues: LayoutIssue[] } {
  const order = elements.toSorted((a, b) => PRIORITY[b.kind] - PRIORITY[a.kind] || a.start - b.start);
  const placed: LayoutElement[] = [];
  const out = new Map<string, number>();
  const issues: LayoutIssue[] = [];
  const lo = zone.top;
  const hi = 1 - zone.bottom;

  for (const el of order) {
    const others = placed.filter((o) => timeOverlap(o, el) && xOverlap(o, el));
    const clashes = (y: number) => others.filter((o) => bandOverlap(y, el.h, o.y, o.h));
    const inSafe = (y: number) => y - el.h / 2 >= lo - 1e-6 && y + el.h / 2 <= hi + 1e-6;
    let y = el.y;
    if (el.movable && (clashes(y).length || !inSafe(y))) {
      // 候選位置：原位夾進安全區、每個重疊對象的上方和下方；取離原位最近、又不重疊的
      const clampY = Math.min(hi - el.h / 2, Math.max(lo + el.h / 2, y));
      const cands = [clampY, ...others.flatMap((o) => [o.y - (o.h + el.h) / 2 - GAP, o.y + (o.h + el.h) / 2 + GAP])];
      const ok = cands.filter((c) => inSafe(c) && !clashes(c).length).toSorted((a, b) => Math.abs(a - el.y) - Math.abs(b - el.y));
      if (ok.length) y = ok[0]!;
    }
    out.set(el.id, y);
    const final = { ...el, y };
    for (const o of clashes(y)) {
      issues.push({
        kind: 'overlap',
        ids: [el.id, o.id],
        at: Math.max(el.start, o.start),
        message: `${KIND_NAME[el.kind]}「${el.text}」和${KIND_NAME[o.kind]}「${o.text}」重疊${el.movable ? '（附近沒有空位可以移）' : '（位置是手動指定的，沒有自動移開）'}`,
      });
    }
    const blocked = blockedBy(zone, final);
    if (blocked.length) {
      issues.push({ kind: 'unsafe', ids: [el.id], at: el.start, message: `${KIND_NAME[el.kind]}「${el.text}」${blocked.map((b) => BLOCKED_NAME[b]).join('、')}` });
    }
    placed.push(final);
  }
  // 字幕每一頁的同一種問題（例如都壓到按鈕）只回報第一次，附上一共幾頁
  const kindOf = new Map(elements.map((e) => [e.id, e.kind]));
  const groups = new Map<string, LayoutIssue[]>();
  const unique: LayoutIssue[] = [];
  for (const i of issues) {
    // 字幕本身的問題依訊息歸類；其他項目和好幾頁字幕重疊時歸成一筆
    const firstIsCaption = kindOf.get(i.ids[0]!) === 'caption';
    const withCaption = i.kind === 'overlap' && kindOf.get(i.ids[1]!) === 'caption';
    if (!firstIsCaption && !withCaption) {
      unique.push(i);
      continue;
    }
    const key = firstIsCaption ? `${i.kind}|${i.message.slice(i.message.indexOf('」') + 1)}|${i.ids.slice(1).join()}` : `caption-overlap|${i.ids[0]}`;
    const g = groups.get(key);
    if (g) g.push(i);
    else {
      groups.set(key, [i]);
      unique.push(i);
    }
  }
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    if (kindOf.get(g[0]!.ids[0]!) === 'caption') g[0]!.message += `（共 ${g.length} 頁）`;
    else g[0]!.message = g[0]!.message.replace(/和字幕「[^」]*」重疊/, `和字幕重疊（共 ${g.length} 頁）`);
  }
  return { y: out, issues: unique.toSorted((a, b) => a.at - b.at) };
}

/** 角落 logo 放哪裡（畫面比例；zone 是平台安全區） */
export function cornerLogo(w: { corner: 'top-left' | 'top-right'; size: number }, zone: { top: number; left: number; right: number }): { x: number; y: number; width: number } {
  const margin = 0.02;
  const x = w.corner === 'top-left' ? zone.left + margin : 1 - Math.max(zone.right, 0) - margin - w.size;
  return { x: Math.round(x * 1000) / 1000, y: Math.round((zone.top + 0.012) * 1000) / 1000, width: w.size };
}
/** 角落 logo 佔的範圍 [x, y, 寬, 高]（畫面比例），其他字不能碰 */
export const logoBox = (m: { x: number; y: number; width: number }, W: number, H: number): [number, number, number, number] => [m.x, m.y, m.width, (m.width * W * 0.8) / H];
