import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { resolveCta } from '../src/model/brand.ts';
import { applyOp } from '../src/model/dispatch.ts';
import { projectOps } from '../src/server/packs.ts';
import { BRAND_DIR, PACKS_DIR } from '../src/server/paths.ts';
import { brandFrom, composeStyle, resolveColors } from '../src/server/style.ts';
import { fixture } from './fixture.ts';

const yaml = (f: string) => parse(readFileSync(f, 'utf8')) as Record<string, unknown>;

describe('品牌色票', () => {
  it('@名稱換成色票的色碼；組合技的 @palette.xxx、不在色票裡的名稱不動', () => {
    const style = resolveColors({
      brand_kit: { colors: { sky: '#BFE5EC', navy: '#12324A' } },
      captions: { color: '@navy', box_color: 'linear-gradient(180deg, @sky 0%, @navy 100%)' },
      recipes: { a: { steps: [{ sfx: '@palette.emphasis' }] } },
      other: '@unknown',
    });
    expect(style.captions).toEqual({ color: '#12324A', box_color: 'linear-gradient(180deg, #BFE5EC 0%, #12324A 100%)' });
    expect((style.recipes as { a: { steps: { sfx: string }[] } }).a.steps[0]!.sfx).toBe('@palette.emphasis');
    expect(style.other).toBe('@unknown');
  });

  it('brand/style.yaml 的 OneClick 品牌：色票、logo 路徑、英文字型、結尾卡', () => {
    const b = brandFrom(composeStyle(yaml(join(BRAND_DIR, 'style.yaml')), {}));
    expect(b.kit?.colors.sky).toBe('#BFE5EC');
    expect(b.kit?.logo.dark).toBe(join(BRAND_DIR, 'logo', 'oneclick-dark.png'));
    expect(b.kit?.latinFont).toEqual({ family: 'Manrope', file: 'Manrope-Variable.ttf' });
    expect(b.kit?.flash).toBe('#BFE5EC');
    expect(b.kit?.outro).toMatchObject({ title: '追蹤 OneClick', background: '#EAF1F2', accent: '#007C8A' });
    // 品牌花字：引用的色票已經換成色碼；新的樣式不會繼承經典白字的黑描邊
    expect(b.textStyles.oc_light).toEqual({ name: '品牌字幕・亮底', fill: '#12324A', highlight: '#BFE5EC', highlightText: '#12324A' });
    expect(b.textStyles.oc_tag!.box).toMatchObject({ color: '#007C8A', padX: 0.4 });
  });

  it('別的品牌的風格包：結尾卡不放 OneClick 的圓圈圖形，空的 logo、招牌音、LINE 蓋掉預設', () => {
    const over = { brand_kit: { logo: { light: null, dark: null }, outro: { style: 'card', shapes: false, sound: null, logo_parts: null, line: null, cta: null, title: '追蹤 測試店' } } };
    const kit = brandFrom(composeStyle(yaml(join(BRAND_DIR, 'style.yaml')), over)).kit!;
    expect(kit.outro).toMatchObject({ style: 'card', shapes: false, title: '追蹤 測試店' });
    expect([kit.outro.sound, kit.outro.line, kit.outro.cta, kit.outro.logoParts, kit.logo.light, kit.logo.dark]).toEqual(Array(6).fill(undefined));
    expect(brandFrom(composeStyle(yaml(join(BRAND_DIR, 'style.yaml')), {})).kit!.outro.shapes).toBe(true);
  });

  it('OneClick 亮色風格包：全螢幕用白字深藍描邊；框式版型改用亮底的深藍字', () => {
    const base = yaml(join(BRAND_DIR, 'style.yaml'));
    const pack = yaml(join(PACKS_DIR, 'oneclick-bright', 'pack.yaml'));
    const full = brandFrom(composeStyle(base, pack));
    const framed = brandFrom(composeStyle(base, pack, true));
    expect(full.captions.textStyle).toBe('oc_caption');
    expect(framed.captions.textStyle).toBe('oc_light');
    expect(full.textDefaults.headline?.style).toBe('oc_title');
    expect(framed.textDefaults.headline?.style).toBe('oc_title_light');
    expect(framed.textDefaults.hook?.style).toBe('oc_tag');
    expect(full.captions.emphasis).toBe('marker');
    expect(full.effects.popStyle).toBe('oc_pop');
  });

  it('品牌標記開關；風格包的 project 區塊換成操作，並記下要還原的值', () => {
    const { p, t } = fixture();
    let q = applyOp(p, [t], 'settings', { brand: { watermark: true, outro: true } }, 'you').project;
    expect(q.settings.brand).toEqual({ watermark: true, outro: true });
    q = applyOp(q, [t], 'settings', { brand: { outro: false } }, 'you').project;
    expect(q.settings.brand).toEqual({ watermark: true });
    expect(applyOp(q, [t], 'settings', { brand: null }, 'you').project.settings.brand).toBeUndefined();
    expect(() => applyOp(p, [t], 'settings', { layout: { background: 'brand' } }, 'you')).not.toThrow();

    const framed = applyOp(p, [t], 'settings', { layout: { background: 'blur' } }, 'you').project;
    const { ops, restore } = projectOps(framed, { brand: { watermark: true }, frame_background: 'brand', grade: { lut: 'lib:lut/x.cube', lut_mix: 0.7 } });
    expect(ops).toEqual([
      ['settings', { brand: { watermark: true } }],
      ['settings', { layout: { background: 'brand' } }],
      ['effects', { grade: { lut: 'lib:lut/x.cube', lutMix: 0.7, brightness: undefined, contrast: undefined, saturation: undefined } }],
    ]);
    expect(restore).toEqual({ brand: null, frameBackground: 'blur', grade: null });
    // 全螢幕專案：不動版型背景
    expect(projectOps(p, { frame_background: 'brand' }).ops).toEqual([]);
  });
});

describe('結尾 logo 動畫與 CTA', () => {
  it('style.yaml 的結尾：logo 動畫版、零件檔、slogan、CTA 句型、追蹤', () => {
    const b = brandFrom(composeStyle(yaml(join(BRAND_DIR, 'style.yaml')), {}));
    expect(b.kit?.outro).toMatchObject({
      style: 'logo',
      logoParts: join(BRAND_DIR, 'logo', 'parts', 'parts.json'),
      dot: '#007C8A',
      slogan: '沒有做不到，只有想不到',
      cta: { text: '留言「{keyword}」', sub: '私訊你，一對一示範給你看' },
      follow: '追蹤 OneClick',
      line: { label: '加入 LINE 官方帳號', id: '@oneclick.tw' },
    });
    expect(b.kit!.outro.seconds).toBeGreaterThan(3);
  });

  it('CTA：關鍵字填進句型；要關鍵字卻沒給就不放；專案可以整句換、換小字', () => {
    const tpl = { text: '留言「{keyword}」', sub: '私訊你' };
    expect(resolveCta(tpl, { keyword: '簽名' })).toEqual({ text: '留言「簽名」', keyword: '簽名', sub: '私訊你' });
    expect(resolveCta(tpl, undefined)).toBeUndefined();
    expect(resolveCta(tpl, { keyword: '  ' })).toBeUndefined();
    expect(resolveCta(tpl, { text: '加 LINE 約 Demo', sub: '專人示範' })).toEqual({ text: '加 LINE 約 Demo', sub: '專人示範' });
    expect(resolveCta({ text: '分享給老闆朋友' }, undefined)).toEqual({ text: '分享給老闆朋友' });
    expect(resolveCta(undefined, { keyword: '簽名' })).toBeUndefined();
  });

  it('專案設定 brand.cta：設定、只改一部分、清掉；brand: null 一起拿掉', () => {
    const { p, t } = fixture();
    let r = applyOp(p, [t], 'settings', { brand: { outro: true, cta: { keyword: '簽名' } } }, 'you');
    expect(r.project.settings.brand).toEqual({ outro: true, cta: { keyword: '簽名' } });
    r = applyOp(r.project, [t], 'settings', { brand: { cta: { sub: '一對一示範' } } }, 'you');
    expect(r.project.settings.brand?.cta).toEqual({ keyword: '簽名', sub: '一對一示範' });
    r = applyOp(r.project, [t], 'settings', { brand: { cta: { keyword: null } } }, 'you');
    expect(r.project.settings.brand?.cta).toEqual({ sub: '一對一示範' });
    r = applyOp(r.project, [t], 'settings', { brand: { cta: null } }, 'you');
    expect(r.project.settings.brand).toEqual({ outro: true });
    r = applyOp(r.project, [t], 'settings', { brand: { cta: { keyword: '報價' } } }, 'you');
    expect(applyOp(r.project, [t], 'settings', { brand: null }, 'you').project.settings.brand).toBeUndefined();
    expect(() => applyOp(p, [t], 'settings', { brand: { cta: 'x' } }, 'you')).toThrow();
    expect(() => applyOp(p, [t], 'settings', { brand: { cta: { keyword: 3 } } }, 'you')).toThrow();
  });
});
