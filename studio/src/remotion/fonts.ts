// 字型載入：載入完成前先暫停算圖，避免第一格用到替代字型。字幕、英文字型、字幕調性的字型共用。
import { useEffect, useState } from 'react';
import { cancelRender, continueRender, delayRender, getRemotionEnvironment, staticFile } from 'remotion';
import { DRAW_ROLES, type OwnFonts } from '../model/ownfont.ts';
import type { CaptionLook } from './props.ts';

/** must：使用者自己的字型，輸出時載不到就要停下來，不能偷偷換成別的字型 */
export type FontSpec = { family: string; file: string; weight: string; unicodeRange?: string; src?: string; must?: boolean; look?: FontFaceDescriptors };

const loaded = new Set<string>();
/** 載入中的；編輯台同時有好幾個小預覽，同一個檔案只載一次 */
const loading = new Map<string, Promise<void>>();
const keyOf = (f: FontSpec) => `${f.family}|${f.src ?? f.file}`;

/** 回傳載入好的字型數；畫布（canvas）的字不會自己重畫，數字變了就重畫一次 */
export function useFonts(fonts: readonly FontSpec[]): number {
  const missing = fonts.filter((f) => !loaded.has(keyOf(f)));
  const [handle] = useState(() => (missing.length ? delayRender(`載入字型 ${missing.map((f) => f.family).join('、')}`, { timeoutInMilliseconds: 60_000 }) : null));
  const [n, setN] = useState(loaded.size);
  const key = fonts.map(keyOf).join();
  useEffect(() => {
    let live = true;
    const todo = fonts.filter((f) => !loaded.has(keyOf(f)));
    void Promise.all(
      todo.map((f) => {
        const busy = loading.get(keyOf(f));
        if (busy) return busy;
        const job = new FontFace(f.family, `url(${f.src ?? staticFile(`fonts/${f.file}`)})`, { weight: f.weight, ...f.look, ...(f.unicodeRange && { unicodeRange: f.unicodeRange }) })
          .load()
          .then((x) => {
            document.fonts.add(x);
            loaded.add(keyOf(f));
          })
          .catch((err: unknown) => {
            if (f.must && getRemotionEnvironment().isRendering) cancelRender(new Error(`字幕的字型載不到（${f.src}），先不輸出，免得換成別的字型：${String(err)}`));
            loaded.add(keyOf(f)); // 載不到就用替代字型，不要一直等
            console.error('字型載入失敗', err);
          })
          .finally(() => loading.delete(keyOf(f)));
        loading.set(keyOf(f), job);
        return job;
      }),
    ).then(() => {
      if (live && todo.length) setN(loaded.size);
      if (handle !== null) continueRender(handle);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line
  }, [handle, key]);
  return n;
}

/** 都載好了嗎（畫布要等字型好了才畫，不然第一格會是替代字型） */
export const fontsReady = (fonts: readonly FontSpec[]) => fonts.every((f) => loaded.has(keyOf(f)));

/** 已經自己載好的（手機 App 的網頁要先改過字體檔才載），元件就不要再載一次原本的蓋過去 */
export const alreadyLoaded = (fonts: readonly FontSpec[]) => fonts.forEach((f) => loaded.add(keyOf(f)));

/** 字幕字型、品牌的英文字型（只涵蓋拉丁字母、數字、標點，中文字會往後用字幕字型） */
export const lookFonts = (look: CaptionLook): FontSpec[] => [
  { family: look.fontFamily, file: 'NotoSansTC-Black.ttf', weight: String(look.fontWeight), ...(look.fontSrc && { src: look.fontSrc }) },
  ...(look.latin
    ? [{ family: look.latin.family, file: look.latin.file, weight: '200 800', unicodeRange: 'U+0000-024F, U+2000-206F, U+20A0-20CF, U+2100-214F', ...(look.latin.src && { src: look.latin.src }) }]
    : []),
];

/** 使用者自己匯入的字型。粗細標成全部都有，瀏覽器才不會自己把只有一種粗細的字型硬加粗 */
export const ownSpecs = (own: OwnFonts | undefined): FontSpec[] =>
  DRAW_ROLES.flatMap((role, i) => {
    const f = own?.[role];
    // 同一款用在兩個地方：只載一次
    if (!f || DRAW_ROLES.slice(0, i).some((r) => own?.[r]?.family === f.family)) return [];
    const look = { ascentOverride: f.line.ascent, descentOverride: f.line.descent, lineGapOverride: '0%', ...(f.adjust && { sizeAdjust: `${f.adjust * 100}%` }) } as FontFaceDescriptors;
    return [{ family: f.family, file: '', src: f.src, weight: '1 1000', must: true, look, ...(f.range && { unicodeRange: f.range }) }];
  });
