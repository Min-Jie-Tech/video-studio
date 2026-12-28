import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ENDING_RULES } from '../src/model/ending.ts';
import { ROOT } from '../src/server/paths.ts';

interface Settings { name: string; seconds: number; at: { logo: number; say: number; ask: number }; sfx: unknown[]; idea?: object }
interface Data { code: string; settings: Settings; brand: { say: string; ask: object; colors: Record<string, string> }; logo: { dark: Buffer; light: Buffer } }
interface Kit {
  renderEnding(d: Data, o?: { times?: number[]; others?: string[] }): Promise<{ issues: string[]; sheet?: Buffer; variants?: Buffer; look?: string }>;
  checkSettings(s: Partial<Settings>): string[]; SOUNDS: Record<string, number>; SAMPLE_LOOK: string; TOO_ALIKE: number;
  readFolder(dir: string): Data; lint(code: string): string[]; alike(a: string, b: string): number;
  RULES: { seconds: [number, number]; logoVisible: number; askHold: number };
}
const kit = (await import(join(ROOT, 'kit', 'render-ending.mjs') as string)) as Kit;
const { CHROME } = (await import(join(ROOT, 'kit', 'cdp.mjs') as string)) as { CHROME?: string };
const sample = () => kit.readFolder(join(ROOT, 'kit', 'ending', 'example'));
const swap = (from: string, to: string) => { const d = sample(); if (d.code.split(from).length !== 2) throw new Error(`範例裡找不到：${from}`); return { ...d, code: d.code.replace(from, () => to) }; };

describe('專屬片尾：不用跑就看得出來的問題', () => {
  it('範例沒有問題；亂數、時鐘、連網、非同步、模糊都擋', () => {
    expect(kit.lint(sample().code)).toEqual([]);
    for (const bad of ['Math.random()', 'Date.now()', "fetch('/x')", 'window.top', 'globalThis["x"]', "document.querySelector('a')", 'setTimeout(f, 1)', "c.filter = 'blur(4px)'", "import('x')"]) expect(kit.lint(`${bad}; return { draw(t) {} };`), bad).toHaveLength(1);
    expect(kit.lint("// Math.random() 不能用\nconst u = 'https://a.b'; return { draw(t) {} };")).toEqual([]);
  });
  it('自己的變數叫 top、parent 不算；真的拿來碰頁面才擋', () => {
    expect(kit.lint('const top = [1, 2]; const f = (parent) => parent[0]; const x = { top: 1 }; x.top.y; return { draw(t) { top[0]; } };')).toEqual([]);
    expect(kit.lint('top.location; return { draw(t) {} };').join()).toContain('換個名字');
  });
  it('設定寫錯都說得出來', () => {
    const ok = sample().settings, bad = (x: object) => kit.checkSettings({ ...ok, ...x }).join();
    expect(kit.checkSettings(ok)).toEqual([]);
    expect(kit.checkSettings({}).length).toBeGreaterThan(3);
    expect(bad({ name: '' })).toContain('名字');
    expect(bad({ idea: undefined })).toContain('idea');
    expect(bad({ at: { logo: 4, say: 4, ask: 5 } })).toMatch(/logo 只看得到 2.0 秒.*只停 1.0 秒/);
    for (const [x, want] of [[[1, 'no-such', -5], '沒有「no-such」'], [[1, 'sting-01', -5], '沒有「sting-01」'], [[99, 'pop-01', -5], '時間裡'], [[1, 'pop-01', 6], '-24 到 0'], [['1', 'pop-01', -5], '寫法'], ['pop-01', '寫法']] as const) expect(bad({ sfx: [...ok.sfx, x] })).toContain(want);
  });
  it('音效清單和素材庫一樣（有素材庫的電腦才比）', async () => {
    const dir = join(ROOT, 'library', 'sfx', 'oc');
    if (!existsSync(dir)) return;
    expect(Object.keys(kit.SOUNDS).toSorted()).toEqual(readdirSync(dir).filter((f) => f.endsWith('.wav') && !f.startsWith('sting')).map((f) => f.slice(0, -4)).toSorted());
  });
  it('長度、停留的規則和 studio 一樣', () => {
    expect(kit.RULES).toMatchObject({ logoVisible: ENDING_RULES.logoVisible, askHold: ENDING_RULES.askHold });
  });
});

describe.skipIf(!CHROME).concurrent('專屬片尾：畫出來檢查', () => {
  it('範例全部通過', async ({ expect }) => {
    const r = await kit.renderEnding(sample(), { others: [] });
    expect(r.issues).toEqual([]);
    expect([r.sheet, r.variants].map((x) => x!.subarray(0, 2).toString('hex'))).toEqual(['ffd8', 'ffd8']);
    // 存在 example-look.txt 的長相還是現在這一支：改了範例要重存（看 kit/ending/README.md）
    expect(kit.alike(r.look!, kit.SAMPLE_LOOK)).toBeGreaterThan(0.97);
  }, 60_000);
  const broken: [string, () => Data, string][] = [
    ['把那句話寫死', () => swap('[...scene.say].forEach((ch, i)', "[...'每天現烤，賣完就沒了'].forEach((ch, i)"), '不要把字寫死'],
    ['字和底色太接近', () => swap("px, { col: '#FFFFFF', align: 'left' }", "px, { col: '#8A3A2A', align: 'left' }"), '看不清楚'],
    ['放到按讚欄、說明文字下面', () => swap('c.translate(540, 1130); c.rotate(sway)', 'c.translate(700, 1500); c.rotate(sway)'), '會被平台的按鈕或文字擋住'],
    ['兩樣字疊在一起', () => swap('i).join(\'\'), px) + 0.03 * px : 0), 1010', 'i).join(\'\'), px) + 0.03 * px : 0), 1260'), '疊在一起'],
    ['東西蓋在 LINE 上面', () => swap('hero(t); words(t); tag(t);', "hero(t); words(t); tag(t); if (t > 3) box(300, 1150, 560, 260, 0, '#222');"), '被別的東西蓋住'],
    ['logo 被蓋掉一個字', () => swap('hero(t); words(t); tag(t);', "hero(t); words(t); tag(t); if (t > 2) box(700, 640, 140, 160, 0, '#FFF8EC');"), 'logo在第'],
    ['中間有一段蓋住 logo', () => swap('hero(t); words(t); tag(t);', "hero(t); words(t); tag(t); if (t > 2.3 && t < 4.5) box(200, 600, 700, 220, 0, '#FFFFFF');"), 'logo在第 2.'],
    ['停不下來', () => swap('c.translate(540, 1130); c.rotate(sway)', 'c.translate(540 + Math.sin(t * 2) * 80, 1130); c.rotate(sway)'), '還在動'],
    ['把狀態記在外面', () => ({ ...swap('  draw(t) {\n', '  draw(t) {\n    seen += 1;\n'), code: `let seen = 0;\n${swap('  draw(t) {\n', '  draw(t) {\n    seen += 1;\n').code.replace('c.translate(0, y); room(t)', 'c.translate(0, y + (seen % 7) * 9); room(t)')}` }), '不要把狀態記在外面'],
    ['logo 重畫成寫死的', () => swap('c.drawImage(img, 540 - (iw * z) / 2, y + 78 - (ih * z) / 2 + breathe * 100, iw * z, ih * z)', "box(300, y + 30, 480, 90, 0, '#7B231B')"), '沒有跟著換'],
    ['程式寫錯', () => swap('function words(t) {', 'function words(t) { if (t > 3) nothing.here();'), 'nothing is not defined'],
    ['沒蓋滿畫面', () => swap('c.fillStyle = colors.ink; c.fillRect(0, 0, W, H);', 'c.fillStyle = colors.ink; c.fillRect(0, 0, W, 1600);'), '沒有蓋滿'],
  ];
  for (const [name, data, want] of broken) it(`抓得到：${name}`, async ({ expect }) => {
    expect((await kit.renderEnding(data(), { others: [] })).issues.join('\n')).toContain(want);
  }, 60_000);
  it('停不下來的迴圈：會自己停，不會卡住', async ({ expect }) => {
    await expect(kit.renderEnding(swap('function words(t) {', 'function words(t) { while (t > 3) {}'))).rejects.toThrow('停不下來的迴圈');
  }, 60_000);
});
