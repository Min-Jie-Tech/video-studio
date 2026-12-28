// 專屬片尾從風格包拿品牌資料、檢查後存回去（src/tools/own-ending.ts）。真的用 Chrome 畫
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';

const ROOT = resolve(import.meta.dirname, '../..'); // paths.ts 要等下面的資料夾設好才能載入
const dir = mkdtempSync(join(tmpdir(), 'own-')), packs = join(dir, 'packs'), work = join(dir, 'work'), sample = join(ROOT, 'kit/ending/example');
process.env.STUDIO_PACKS_DIR = packs;
let own: typeof import('../src/tools/own-ending.ts');
const logos = join(ROOT, 'brand/logo/local/test-own-ending');
const pack = (id: string, line?: string) => {
  mkdirSync(join(packs, id), { recursive: true });
  writeFileSync(join(packs, id, 'pack.yaml'), stringify({
    pack: { name: '河邊修車' },
    brand_kit: {
      name: '河邊修車', colors: { teal: '#C6392C', navy: '#7B231B', sky: '#F2B544' }, logo: { dark: 'brand/logo/local/test-own-ending/dark.png', light: 'brand/logo/local/test-own-ending/light.png' },
      outro: { title: line ? `加 LINE ${line}` : '追蹤 河邊修車', subtitle: '壞了就來', slogan: '壞了就來', ...(line && { line: { id: line } }) },
    },
    captions: { fx: { tone: 'craft' } },
  }));
};

beforeAll(async () => {
  mkdirSync(logos, { recursive: true });
  for (const k of ['dark', 'light']) cpSync(join(sample, `logo-${k}.png`), join(logos, `${k}.png`));
  pack('river', '@river'); pack('noline');
  own = await import('../src/tools/own-ending.ts');
});
afterAll(() => { rmSync(dir, { recursive: true, force: true }); rmSync(logos, { recursive: true, force: true }); });

describe('專屬片尾存進風格包', () => {
  it('brief：品牌資料、logo 放好；沒有 LINE 的改請觀眾追蹤', () => {
    own.brief('river', work);
    const b = JSON.parse(readFileSync(join(work, 'brand.json'), 'utf8')) as Record<string, unknown>;
    expect(b).toMatchObject({ name: '河邊修車', industry: 'craft', say: '壞了就來', ask: { big: '@river', line: true }, colors: { main: '#C6392C' } });
    expect(readFileSync(join(work, 'logo-dark.png')).equals(readFileSync(join(sample, 'logo-dark.png')))).toBe(true);
    expect(own.brandOf('noline').brand.ask).toMatchObject({ big: '追蹤 河邊修車' });
    expect(() => own.brief('nobody', work)).toThrow('找不到風格包');
  });

  it('save：照抄範例會被退，風格包原封不動', { timeout: 90_000 }, async () => {
    for (const f of ['ending.js', 'ending.json']) cpSync(join(sample, f), join(work, f));
    const before = readFileSync(join(packs, 'river/pack.yaml'), 'utf8');
    await expect(own.saveOwn('river', work)).rejects.toThrow('還不能存');
    expect(readFileSync(join(packs, 'river/pack.yaml'), 'utf8')).toBe(before);
    expect(existsSync(join(packs, 'river/ending.js'))).toBe(false);
  });

  it('save：過了就選定成固定片尾；之後 brief 拿得回來', { timeout: 90_000 }, async () => {
    // 自己的畫法：整片品牌色，logo 從下面頂上來
    writeFileSync(join(work, 'ending.js'), `
const ease = (x) => 1 - Math.pow(1 - E.clamp(x), 3);
return { draw(t) {
  const c = E.c, { main, ink, accent } = E.colors, up = ease(t / 0.3);
  c.fillStyle = '#FFF7EC'; c.fillRect(0, E.H * (1 - up), E.W, E.H);
  c.fillStyle = main; for (let i = 0; i < 9; i++) { const h = 90 + 60 * E.rnd(i); c.fillRect(i * 125, E.H - h * up, 110, h); }
  c.fillStyle = accent; E.rr(330, 330, 420, 40, 20); if (t > 0.3) c.fill();
  const L = E.scene.logo.dark, w = 520, h = w * L.height / L.width, k = ease((t - 0.8) / 0.6);
  if (t > 0.8) E.part('logo', () => c.drawImage(L, 540 - w / 2, 760 - h / 2 + 500 * (1 - k), w, h));
  if (t > 1.8) E.part('say', () => E.txt(E.scene.say, 510, 1120, E.fit(E.scene.say, 84, 860, 48), { col: ink }));
  if (t > 2.4) E.part('ask', () => E.txt(E.scene.ask.big, 510, 1290, E.fit(E.scene.ask.big, 72, 860, 44), { col: ink }));
  if (t > 2.4 && E.scene.ask.small) E.part('sub', () => E.txt(E.scene.ask.small, 510, 1390, E.fit(E.scene.ask.small, 40, 860, 30), { col: ink }));
} };`);
    writeFileSync(join(work, 'ending.json'), JSON.stringify({ name: '頂上來', seconds: 5.5, at: { logo: 1.6, say: 2, ask: 2.6 }, sfx: [[0, 'whoosh-02', -6], [1.3, 'impact-01', -5], [2.5, 'tap-03', -6]], idea: { hero: '千斤頂', action: '把車頂起來', scene: '河邊的車庫' } }));
    expect(await own.saveOwn('river', work, '2026-12-28')).toContain('片尾選定');
    const p = parse(readFileSync(join(packs, 'river/pack.yaml'), 'utf8')) as { ending: Record<string, unknown>; captions: unknown };
    expect(p.ending).toMatchObject({ act: 'own', name: '頂上來', seconds: 5.5, say: '壞了就來', line: '@river', locked: '2026-12-28', sfx: [[0, 'lib:sfx/oc/whoosh-02.wav', -6], [1.3, 'lib:sfx/oc/impact-01.wav', -5], [2.5, 'lib:sfx/oc/tap-03.wav', -6]] });
    expect(p.ending.seal).toBeTruthy();
    expect(p.captions).toEqual({ fx: { tone: 'craft' } });

    const again = join(dir, 'again');
    expect(own.brief('river', again)).toContain('已經有「頂上來」');
    expect(readFileSync(join(again, 'ending.js'), 'utf8')).toBe(readFileSync(join(work, 'ending.js'), 'utf8'));
  });
});
