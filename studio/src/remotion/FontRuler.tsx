// 量字型：在算影片的同一個瀏覽器裡把每個字真的畫一次，量寬度和墨水的位置。
// 不用畫面：在 calculateMetadata 裡量完，結果放在 props 傳回去（server/fonts.ts 用 selectComposition 拿）。
// 瀏覽器打不開的字型在這裡就會失敗，不會等到輸出才發現。
import { type FontMetrics, type Ink, summarize } from '../model/ownfont.ts';
import type { Ranges } from '../model/fontfile.ts';

export type RulerProps = { src: string; cover: Ranges; weights: number[]; result?: { metrics?: FontMetrics; error?: string } };

const EM = 200;

/** 一個字的墨水左右各留多少（em） */
export type Sides = (ch: string) => readonly [number, number] | undefined;

/** ink：iPhone 用的。WebKit 的 measureText 只回報凸出格子的部分、沒凸出去一律說 0，左右留白要由 App 用系統的文字引擎量（App/Fonts.swift） */
export async function rule({ src, cover, weights }: RulerProps, ink?: (weight: number) => Promise<Sides>): Promise<{ metrics?: FontMetrics; error?: string }> {
  // 名字每次不同：瀏覽器是共用的，不能量到上一款
  const family = `ruler-${Math.random().toString(36).slice(2)}`;
  const face = new FontFace(family, `url(${src})`, { weight: '1 1000' });
  try {
    await face.load();
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
  document.fonts.add(face);
  try {
    const c = document.createElement('canvas').getContext('2d')!;
    const rows = new Map<string, Ink>();
    for (const w of weights) {
      c.font = `${w} ${EM}px "${family}"`;
      const sides = await ink?.(w);
      for (const [a, z] of cover)
        for (let cp = Math.max(a, 0x20); cp <= z; cp++) {
          if (cp >= 0xd800 && cp <= 0xdfff) continue;
          const ch = String.fromCodePoint(cp);
          const m = c.measureText(ch);
          const [left, right] = sides?.(ch) ?? [-m.actualBoundingBoxLeft / EM, (m.width - m.actualBoundingBoxRight) / EM];
          const now: Ink = [m.width / EM, left, right, m.actualBoundingBoxAscent / EM, m.actualBoundingBoxDescent / EM];
          const was = rows.get(ch);
          // 好幾種粗細：每個方向都留最佔位子的
          rows.set(ch, was ? [Math.max(was[0], now[0]), Math.min(was[1], now[1]), Math.min(was[2], now[2]), Math.max(was[3], now[3]), Math.max(was[4], now[4])] : now);
        }
    }
    return { metrics: summarize([...rows]) };
  } finally {
    document.fonts.delete(face);
  }
}

export const FontRuler: React.FC<RulerProps> = () => null;
