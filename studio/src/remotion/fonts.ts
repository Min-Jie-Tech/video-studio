// 字型載入：載入完成前先暫停算圖，避免第一格用到替代字型。字幕、英文字型、字幕調性的字型共用。
import { useEffect, useState } from 'react';
import { continueRender, delayRender, staticFile } from 'remotion';
import type { CaptionLook } from './props.ts';

export type FontSpec = { family: string; file: string; weight: string; unicodeRange?: string; src?: string };

const loaded = new Set<string>();
const keyOf = (f: FontSpec) => `${f.family}|${f.src ?? f.file}`;

/** 回傳載入好的字型數；畫布（canvas）的字不會自己重畫，數字變了就重畫一次 */
export function useFonts(fonts: readonly FontSpec[]): number {
  const missing = fonts.filter((f) => !loaded.has(keyOf(f)));
  const [handle] = useState(() => (missing.length ? delayRender(`載入字型 ${missing.map((f) => f.family).join('、')}`) : null));
  const [n, setN] = useState(loaded.size);
  const key = fonts.map(keyOf).join();
  useEffect(() => {
    let live = true;
    const todo = fonts.filter((f) => !loaded.has(keyOf(f)));
    void Promise.all(
      todo.map((f) =>
        new FontFace(f.family, `url(${f.src ?? staticFile(`fonts/${f.file}`)})`, { weight: f.weight, ...(f.unicodeRange && { unicodeRange: f.unicodeRange }) })
          .load()
          .then((x) => {
            document.fonts.add(x);
            loaded.add(keyOf(f));
          })
          .catch((err: unknown) => {
            loaded.add(keyOf(f)); // 載不到就用替代字型，不要一直等
            console.error('字型載入失敗', err);
          }),
      ),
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

/** 字幕字型、品牌的英文字型（只涵蓋拉丁字母、數字、標點，中文字會往後用字幕字型） */
export const lookFonts = (look: CaptionLook): FontSpec[] => [
  { family: look.fontFamily, file: 'NotoSansTC-Black.ttf', weight: String(look.fontWeight), ...(look.fontSrc && { src: look.fontSrc }) },
  ...(look.latin
    ? [{ family: look.latin.family, file: look.latin.file, weight: '200 800', unicodeRange: 'U+0000-024F, U+2000-206F, U+20A0-20CF, U+2100-214F', ...(look.latin.src && { src: look.latin.src }) }]
    : []),
];
