// 專屬片尾：從風格包拿品牌資料、檢查後存回風格包（/my-ending 用）。寫法看 kit/ending/README.md。
//   npx tsx src/tools/own-ending.ts brief <風格包 id> <資料夾>   寫好 brand.json 和兩張 logo；做過的會把 ending.js、ending.json 也拿出來
//   npx tsx src/tools/own-ending.ts save  <風格包 id> <資料夾>   檢查，過了才存進風格包、選定成固定片尾
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDocument } from 'yaml';
import { OpError } from '../model/ops.ts';
import { brandWith, buildEnding, lockEnding, PACK_SCRIPT } from '../server/ending.ts';
import { PACKS_DIR, ROOT } from '../server/paths.ts';
import { packBrand } from '../server/style.ts';

interface Settings { name: string; seconds: number; at: { logo: number; say: number; ask: number }; sfx: [number, string, number, number?][]; idea: { hero: string; action: string; scene: string }; look?: string }
interface Kit {
  renderEnding(d: { code: string; settings: Settings; brand: Record<string, unknown>; logo: { dark: Buffer; light: Buffer } }, o: { others: string[] }): Promise<{ issues: string[]; look?: string }>;
  SAMPLE_LOOK: string;
}
const RECORD = 'ending.json';

export function brandOf(pack: string) {
  if (!/^[\w.-]+$/.test(pack) || !existsSync(join(PACKS_DIR, pack, 'pack.yaml'))) throw new OpError(`找不到風格包 ${pack}`);
  const b = packBrand(pack), kit = b.kit;
  // 沒有 LINE、也沒寫過行動句：用結尾卡的那一句（例如「追蹤月光麵包」）
  const line = b.ending?.line ?? kit?.outro.line?.id, ask = b.ending?.ask ?? (line ? undefined : kit?.outro.title);
  const e = buildEnding(brandWith(b, { act: 'own', ...(ask && { ask }) }), undefined, { fps: 30, url: (f) => f })?.ending;
  if (!e?.logo || !kit) throw new OpError('這個品牌還沒有 logo，先用 kit/new_brand.py 補上（沒有圖就用 --logo-text）');
  if (!e.say) throw new OpError('這個品牌還沒有那句話（片尾一定要有），先問使用者，再用 kit/new_brand.py 的 --slogan 補上');
  return { brand: { name: kit.name, industry: b.captions.fx.tone, say: e.say, ask: e.ask, colors: e.colors }, logo: { dark: e.logo.dark, light: e.logo.light } };
}

const recordOf = (pack: string): Settings | null => {
  const f = join(PACKS_DIR, pack, RECORD);
  return existsSync(f) && existsSync(join(PACKS_DIR, pack, PACK_SCRIPT)) ? (JSON.parse(readFileSync(f, 'utf8')) as Settings) : null;
};

export function brief(pack: string, dir: string): string {
  const { brand, logo } = brandOf(pack), own = recordOf(pack);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'brand.json'), JSON.stringify(brand, null, 1));
  copyFileSync(logo.dark, join(dir, 'logo-dark.png'));
  copyFileSync(logo.light, join(dir, 'logo-light.png'));
  if (own && !existsSync(join(dir, PACK_SCRIPT))) {
    const { look: _look, ...rest } = own;
    writeFileSync(join(dir, RECORD), JSON.stringify(rest, null, 1));
    copyFileSync(join(PACKS_DIR, pack, PACK_SCRIPT), join(dir, PACK_SCRIPT));
  }
  return `品牌資料放好了：${dir}\n${JSON.stringify(brand, null, 1)}${own ? `\n這個品牌已經有「${own.name}」（${own.idea.hero}${own.idea.action}），檔案也拿出來了：要改就從這份開始，要重做就換一個故事` : ''}`;
}

export async function saveOwn(pack: string, dir: string, today = new Date().toLocaleDateString('sv-SE')): Promise<string> {
  const { brand, logo } = brandOf(pack), code = readFileSync(join(dir, PACK_SCRIPT), 'utf8'), settings = JSON.parse(readFileSync(join(dir, RECORD), 'utf8')) as Settings;
  const kit = (await import(join(ROOT, 'kit', 'render-ending.mjs') as string)) as Kit;
  const others = readdirSync(PACKS_DIR).flatMap((id) => (id === pack ? [] : (recordOf(id)?.look ?? [])));
  const { issues, look } = await kit.renderEnding({ code, settings, brand, logo: { dark: readFileSync(logo.dark), light: readFileSync(logo.light) } }, { others: [kit.SAMPLE_LOOK, ...others] });
  if (issues.length) throw new OpError(`還不能存，要先改：\n${issues.map((x) => `- ${x}`).join('\n')}`);

  const at = (f: string) => join(PACKS_DIR, pack, f), files = ['pack.yaml', PACK_SCRIPT, RECORD], old = files.map((f) => (existsSync(at(f)) ? readFileSync(at(f)) : null));
  try {
    const { name, seconds, at: times, sfx, idea } = settings, doc = parseDocument(readFileSync(at('pack.yaml'), 'utf8'));
    doc.set('ending', doc.createNode({ act: 'own', name, seconds, at: times, sfx: sfx.map(([t, sound, ...r]) => [t, `lib:sfx/oc/${sound}.wav`, ...r]) }));
    writeFileSync(at('pack.yaml'), doc.toString({ lineWidth: 0 }));
    writeFileSync(at(PACK_SCRIPT), code);
    writeFileSync(at(RECORD), JSON.stringify({ name, seconds, at: times, sfx, idea, ...(look && { look }) }, null, 1));
    return await lockEnding(pack, { act: 'own', say: brand.say, ...(brand.ask?.line ? { line: brand.ask.big, ...(brand.ask.small && { sub: brand.ask.small }) } : { ask: brand.ask?.big }) }, today);
  } catch (err) {
    files.forEach((f, i) => { const o = old[i]; if (o) writeFileSync(at(f), o); else rmSync(at(f), { force: true }); });
    throw err;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, pack, dir] = process.argv.slice(2);
  try {
    if (!pack || !dir || !['brief', 'save'].includes(cmd ?? '')) throw new OpError('用法：npx tsx src/tools/own-ending.ts brief|save <風格包 id> <資料夾>');
    console.log(cmd === 'brief' ? brief(pack, resolve(dir)) : await saveOwn(pack, resolve(dir)));
  } catch (err) {
    console.error(err instanceof OpError ? err.message : err);
    process.exitCode = 1;
  }
}
