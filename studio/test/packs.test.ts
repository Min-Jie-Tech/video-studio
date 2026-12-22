import { describe, expect, it } from 'vitest';
import type { Project } from '../src/model/types.ts';
import { libRefs, listPacks, pickFromPalette } from '../src/server/packs.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { BRAND_DIR, PACKS_DIR } from '../src/server/paths.ts';
import { brandFrom, deepMerge, loadBrand } from '../src/server/style.ts';
import { fixture } from './fixture.ts';

describe('風格包', () => {
  it('deepMerge：物件逐層合併，陣列和數值整個換掉，不改到原本的設定', () => {
    const base = { captions: { style: 'word_pop', highlight: { color: '#FFD400', max_per_line: 1 } }, effects: { jump_zoom: { scales: [1, 1.12] } } };
    const merged = deepMerge(base, { captions: { style: 'karaoke', highlight: { color: '#B6FF3B' } }, effects: { jump_zoom: { scales: [1, 1.16] } } });
    expect(merged).toEqual({
      captions: { style: 'karaoke', highlight: { color: '#B6FF3B', max_per_line: 1 } },
      effects: { jump_zoom: { scales: [1, 1.16] } },
    });
    expect(base.captions.style).toBe('word_pop');
    expect(base.effects.jump_zoom.scales).toEqual([1, 1.12]);
  });

  it('找出風格包用到的素材庫素材（鎖定雜湊用）', () => {
    const refs = libRefs({ sfx_palette: { emphasis: ['lib:sfx/pop.wav', 'lib:sfx/boom.wav'] }, recipes: { a: { steps: [{ sfx: 'lib:sfx/pop.wav' }, { sfx: '@palette.emphasis' }] } } });
    expect([...refs].sort()).toEqual(['lib:sfx/boom.wav', 'lib:sfx/pop.wav']);
  });

  it('風格包可以帶花字樣式、字卡預設動畫、強調方式：換風格包就換一套文字效果', () => {
    const yaml = (f: string) => parse(readFileSync(f, 'utf8')) as Record<string, unknown>;
    const base = brandFrom(yaml(join(BRAND_DIR, 'style.yaml')));
    const b = brandFrom(deepMerge(yaml(join(BRAND_DIR, 'style.yaml')), yaml(join(PACKS_DIR, '2026-q4-kinetic', 'pack.yaml'))));
    expect(b.textStyles.neon_green).toMatchObject({ name: '螢光綠霓虹', glow: '#7CFF2B' });
    expect(b.textStyles.classic).toEqual(base.textStyles.classic);
    expect(b.textDefaults.title).toEqual({ style: 'neon_green', anim: { in: 'zoom', out: 'zoom_out', loop: 'breathe' } });
    expect(b.textLook.title.size).toBe(base.textLook.title.size);
    expect(b.captions.emphasis).toBe('pop');
    expect(b.effects.popStyle).toBe('depth_green');
    // 2026-11-23：基本預設就是 OneClick 品牌樣子（新的風格包沒設定也不會跑出黃字黑邊）
    expect(base.textDefaults).toEqual({ headline: { style: 'oc_title' }, hook: { style: 'oc_tag' }, title: { style: 'oc_title' }, label: { style: 'oc_sky_tag' } });
    expect(base.captions.textStyle).toBe('oc_caption');
    expect(base.captions.emphasis).toBe('marker');
    expect(base.effects.popStyle).toBe('oc_pop');
    // 結尾的 logo 音（brand_kit.outro.sound）
    expect(base.kit?.outro.sound).toEqual({ src: 'lib:sfx/oc/sting-01.wav', gainDb: 2 });
  });

  it('packs/ 底下的風格包可以列出來', () => {
    const pack = listPacks().find((p) => p.id === '2026-q4-kinetic');
    expect(pack?.name).toBe('2026 Q4 快節奏');
    expect(pack?.recipes).toContain('emphasis');
  });
});

describe('組合技', () => {
  it('style.yaml 的組合技與音效調色盤讀得到', () => {
    const brand = loadBrand();
    expect(brand.recipes.emphasis?.steps.length).toBe(3);
    expect(brand.recipes.chapter?.steps.some((s) => s.transition === 'whip')).toBe(true);
    expect(brand.sfxPalette.emphasis).toEqual(['lib:sfx/boom.wav', 'lib:sfx/pop.wav']);
  });

  it('調色盤輪流用：依專案裡已經用過幾個決定下一個', () => {
    const palette = ['lib:sfx/boom.wav', 'lib:sfx/pop.wav'];
    const { p } = fixture();
    expect(pickFromPalette(p, palette)).toBe('lib:sfx/boom.wav');
    const withOne = {
      ...p,
      layers: [{ id: 'A1', kind: 'audio', role: 'sfx', name: '音效', items: [{ id: 'i1', src: 'lib:sfx/boom.wav', start: { type: 'start' } }] }],
    } as unknown as Project;
    expect(pickFromPalette(withOne, palette)).toBe('lib:sfx/pop.wav');
  });
});
