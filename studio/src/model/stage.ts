// 示意動畫（DESIGN.md 14.23）：講到一個具體的東西時，畫面換成插圖演給觀眾看，講話的人去背縮小、站在畫面裡繼續講。純函式。
// 用字的 ID 錨定，剪輯後跟著走；怎麼畫在 src/remotion/stage/engine.ts。
import { timelineWords } from './captions.ts';
import { effectSettings } from './effects.ts';
import { layout, OpError } from './ops.ts';
import { parseRefs } from './transcript.ts';
import type { Project, StageScene, Transcript } from './types.ts';

export const STAGE_ARTS = {
  house: '房子、住家', office: '大樓、公司、商辦', shop: '店面', person: '一個人、客人', people: '一群人、團隊', worker: '師傅、工人', phone: '手機', message: '訊息、對話', paper: '單子、文件、合約', sheet: '試算表、Excel',
  money: '鈔票、付錢', coin: '硬幣、利潤', clock: '時間、等很久', calendar: '日期、排程', truck: '貨車、出貨', box: '箱子、包裹、庫存', cart: '購物、下單', car: '汽車', hammer: '鐵鎚、施工', wrench: '扳手、維修', roller: '油漆、裝潢',
  drop: '水、漏水', plug: '電、插頭', computer: '電腦、網站、系統', camera: '拍照', video: '影片', heart: '喜歡、健康', star: '好評、品質', bulb: '想法、方法', warning: '出事、小心', lock: '安全、保密', key: '鑰匙、交屋、關鍵',
  food: '餐點、吃', cup: '飲料、咖啡', tree: '植物、環保', book: '學習、課程', medical: '醫療、急救', gift: '禮物、優惠', search: '找、檢查', robot: 'AI、自動化', gear: '設定、流程', thumb: '讚、推薦', fire: '熱門、火、很急',
} as const;
export type StageArt = keyof typeof STAGE_ARTS;
export const STAGE_ART_IDS = Object.keys(STAGE_ARTS) as [StageArt, ...StageArt[]];

export const STAGE_KINDS = {
  map: { name: '台灣地圖', hint: '講到地點、範圍：「全台灣」整座島由北往南亮起來，講到的縣市亮起來插旗。每個地點寫 place；再講到這裡有什麼、做什麼，寫 art（圓窗裡換成那個東西）', min: 1, max: 6 },
  change: { name: '前後變化', hint: '以前 → 現在、沒做 → 做了：正好兩項，第一項舊的、第二項新的，都要 art', min: 2, max: 2 },
  pile: { name: '越堆越多', hint: '很多、一直來、忙不過來、浪費：東西從天上掉下來堆滿。第一項寫 art，要的話第二項只寫 text（講到時跳出來的結論）', min: 1, max: 2 },
  list: { name: '逐項出現', hint: '列舉 2–6 樣具體的東西，講一個出一個，每項 art＋text；ok: true 打勾、false 打叉（對比、該做和不該做）', min: 2, max: 6 },
  flow: { name: '流程', hint: '先…再…最後…、東西從哪裡到哪裡：2–4 步，每步 art＋text，講到哪一步亮到哪一步', min: 2, max: 4 },
  grow: { name: '漲跌', hint: '變多、變少、成長、下滑：長條一根根長上去；down: true 是往下掉。第一項寫 text（什麼東西），要的話第二項只寫 text（結果，例如「兩倍」）', min: 1, max: 2 },
} as const;
export type StageKind = keyof typeof STAGE_KINDS;
export const STAGE_KIND_IDS = Object.keys(STAGE_KINDS) as [StageKind, ...StageKind[]];

const COUNTIES = ['基隆市', '台北市', '新北市', '桃園市', '新竹市', '新竹縣', '苗栗縣', '台中市', '彰化縣', '南投縣', '雲林縣', '嘉義市', '嘉義縣', '台南市', '高雄市', '屏東縣', '宜蘭縣', '花蓮縣', '台東縣', '澎湖縣', '金門縣', '連江縣'];
const REGIONS: Record<string, string[]> = {
  全台灣: COUNTIES, 台灣: COUNTIES, 全台: COUNTIES, 全國: COUNTIES,
  北部: ['基隆市', '台北市', '新北市', '桃園市', '新竹市', '新竹縣'], 雙北: ['台北市', '新北市'], 大台北: ['基隆市', '台北市', '新北市'], 桃竹苗: ['桃園市', '新竹市', '新竹縣', '苗栗縣'],
  中部: ['苗栗縣', '台中市', '彰化縣', '南投縣', '雲林縣'], 中彰投: ['台中市', '彰化縣', '南投縣'], 雲嘉南: ['雲林縣', '嘉義市', '嘉義縣', '台南市'], 南部: ['嘉義市', '嘉義縣', '台南市', '高雄市', '屏東縣'], 高屏: ['高雄市', '屏東縣'], 東部: ['宜蘭縣', '花蓮縣', '台東縣'], 花東: ['花蓮縣', '台東縣'], 離島: ['澎湖縣', '金門縣', '連江縣'], 馬祖: ['連江縣'],
};
/** 地名 → 縣市；認不得回傳空的 */
export function countiesOf(place: string): string[] {
  const q = place.replaceAll('臺', '台').replace(/地區$/, '');
  return REGIONS[q] ?? COUNTIES.filter((c) => c === q || c.slice(0, -1) === q);
}

/** 檢查、整理 Claude 給的一段；寫錯就講清楚要改什麼 */
export function parseStage(raw: Record<string, unknown>, transcripts: readonly Transcript[], id: string): StageScene {
  const kind = raw.kind as StageKind, K = STAGE_KINDS[kind];
  if (!K) throw new OpError(`示意動畫的 kind 只能是 ${STAGE_KIND_IDS.map((k) => `${k}（${STAGE_KINDS[k].name}）`).join('、')}`);
  const range = (ref: unknown) => {
    const runs = parseRefs(transcripts, [String(ref)]);
    if (runs.length !== 1) throw new OpError(`示意動畫要指定連續的一段：${String(ref)}`);
    const t = transcripts.find((x) => x.media === runs[0]!.media)!;
    return { t, a: runs[0]!.from, b: runs[0]!.to - 1 };
  };
  const span = range(raw.word), who = `${K.name}（${String(raw.word)}）`;
  const items = (Array.isArray(raw.items) ? (raw.items as Record<string, unknown>[]) : []).map((x, i) => {
    const w = range(x.word), n = `${who}第 ${i + 1} 項`;
    if (w.t !== span.t || w.a < span.a || w.a > span.b) throw new OpError(`${n}的「${String(x.word)}」不在這一段裡`);
    if (x.art !== undefined && !(String(x.art) in STAGE_ARTS)) throw new OpError(`${n}的插圖「${String(x.art)}」沒有。可用：${STAGE_ART_IDS.map((a) => `${a} ${STAGE_ARTS[a]}`).join('；')}`);
    const text = typeof x.text === 'string' ? x.text.trim() : '', place = typeof x.place === 'string' ? x.place.trim() : '';
    if ([...text].length > 7) throw new OpError(`${n}的 text 要 7 個字以內：「${text}」`);
    if (place && !countiesOf(place).length) throw new OpError(`${n}的地點「${place}」不認得：寫縣市（台中、花蓮縣）、區域（北部、中彰投、離島）或全台灣`);
    return { at: w.a, item: { word: span.t.words[w.a]!.id, ...(x.art !== undefined && { art: x.art as StageArt }), ...(text && { text }), ...(place && { place }), ...(typeof x.ok === 'boolean' && { ok: x.ok }) } };
  }).sort((a, b) => a.at - b.at).map((x) => x.item);
  if (items.length < K.min || items.length > K.max) throw new OpError(`${who}要 ${K.min === K.max ? K.min : `${K.min}–${K.max}`} 項，現在 ${items.length} 項。${K.hint}`);
  const lack = (ok: boolean, what: string) => { if (!ok) throw new OpError(`${who}：${what}。${K.hint}`); };
  if (kind === 'map') { lack(Boolean(items[0]!.place), '第一項要寫 place'); lack(items.every((x) => x.place || x.art), '每一項要寫 place 或 art'); }
  if (kind === 'change') lack(items.every((x) => x.art) && items[0]!.art !== items[1]!.art, '兩項都要 art，而且不能一樣');
  if (kind === 'list' || kind === 'flow') lack(items.every((x) => x.art && x.text), '每一項都要 art 和 text');
  if (kind === 'pile') { lack(Boolean(items[0]!.art), '第一項要 art'); lack(!items[1] || Boolean(items[1].text), '第二項要 text'); }
  if (kind === 'grow') lack(items.every((x) => x.text), '每一項都要 text');
  return { id, from: span.t.words[span.a]!.id, to: span.t.words[span.b]!.id, kind, items, ...(kind === 'grow' && raw.down === true && { down: true }) };
}

/** 時間軸上的一段示意動畫；items 的 at 是離這段開頭幾格 */
export interface StageSpan {
  id: string;
  start: number;
  end: number;
  kind: StageKind;
  items: { at: number; art?: StageArt; text?: string; counties?: string[]; place?: string; ok?: boolean }[];
  down?: boolean;
  /** 結尾是剪接點：直接切回去；不是就收回來 */
  cut: boolean;
}
/** 動畫的時候字幕放多高（畫面比例）：剛好在前面的矮牆上 */
export const STAGE_CAPTION_Y = 0.778;
/** 牆的上緣到平台介面之間只有這麼高（px），放不下就縮小 */
export const STAGE_CAPTION_H = 224;
/** 太短看不懂、太長會膩 */
const SHORT = 1.6, LONG = 8;

export function buildStages(p: Project, transcripts: readonly Transcript[]): { spans: StageSpan[]; issues: string[] } {
  const list = effectSettings(p).stages ?? [];
  if (!list.length) return { spans: [], issues: [] };
  const placed = timelineWords(p, transcripts), clips = layout(p), total = clips.at(-1)?.end ?? 0, near = 0.35 * p.fps, issues: string[] = [];
  const cuts = [...clips.flatMap((c, i) => { const b = clips[i - 1]; return !b || b.media !== c.media || b.out !== c.in ? [c.start] : []; }), total];
  const spans = list.flatMap((s): StageSpan[] => {
    const t = transcripts.find((x) => x.words.some((w) => w.id === s.from));
    if (!t) return [];
    const ix = (id: string) => t.words.findIndex((w) => w.id === id), ids = new Set(t.words.slice(ix(s.from), ix(s.to) + 1).map((w) => w.id));
    const on = placed.filter((w) => ids.has(w.id)).toSorted((a, b) => a.start - b.start), name = STAGE_KINDS[s.kind].name;
    if (!on.length) { issues.push(`${name}的那段話都剪掉了，動畫不會出現`); return []; }
    const snap = (f: number, d: number) => cuts.filter((c) => Math.abs(c - f) <= d).sort((a, b) => Math.abs(a - f) - Math.abs(b - f))[0];
    const start = snap(on[0]!.start, near) ?? on[0]!.start, last = on.at(-1)!.end, close = snap(last, near), end = close ?? Math.min(total, last + Math.round(0.2 * p.fps));
    // 比講到那個字早一點點開始動，看起來剛好對上；剪掉的字用後面留下來的第一個
    const items = s.items.flatMap((x) => { const w = on.find((q) => ix(q.id) >= ix(x.word)); if (!w) return []; const { word: _, ...rest } = x; return [{ ...rest, ...(x.place && { counties: countiesOf(x.place) }), at: Math.max(0, w.start - start - 3) }]; });
    if (items.length < STAGE_KINDS[s.kind].min) { issues.push(`${name}有幾項的字剪掉了，剩下的不夠演，動畫不會出現`); return []; }
    const sec = (end - start) / p.fps;
    if (sec < SHORT) issues.push(`${name}只有 ${sec.toFixed(1)} 秒，觀眾來不及看懂：多蓋一句，或拿掉`);
    if (sec > LONG) issues.push(`${name}有 ${sec.toFixed(1)} 秒，太久了：縮到最關鍵的一兩句`);
    if ((end - start - items.at(-1)!.at) / p.fps < 0.7) issues.push(`${name}最後一項出來不到 1 秒就切走：多蓋幾個字`);
    return [{ id: s.id, start, end, kind: s.kind, items, ...(s.down && { down: true }), cut: close !== undefined }];
  }).toSorted((a, b) => a.start - b.start);
  const out = spans.filter((s, i) => { const b = spans[i - 1]; if (b && s.start < b.end) { issues.push(`${STAGE_KINDS[s.kind].name}和前一段動畫的時間重疊，拿掉了`); return false; } return true; });
  const share = out.reduce((n, s) => n + s.end - s.start, 0) / Math.max(1, total);
  if (share > 0.5) issues.push(`示意動畫佔了整支片 ${Math.round(share * 100)}%：觀眾要看得到人，留最需要畫面的幾段`);
  return { spans: out, issues };
}
