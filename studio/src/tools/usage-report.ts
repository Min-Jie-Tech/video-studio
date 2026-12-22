// 額度紀錄：統計這個資料夾的 Claude Code 工作階段用了多少 token，並對照每個專案的 MCP 工具呼叫。
// 訂閱額度不是直接用 token 計算，但大致成正比，可以用來比較「剪一支片大概花多少」。
// 用法：npm run usage [-- --days 7] [-- --dir /其他/資料夾]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { PROJECTS_DIR, ROOT } from '../server/paths.ts';

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const dir = opt('dir') ?? ROOT;
const days = Number(opt('days') ?? 30);
const since = Date.now() - days * 86400_000;

interface Usage {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}
interface Session {
  id: string;
  first: number;
  last: number;
  messages: number;
  byModel: Map<string, Usage>;
}

function jsonlFiles(path: string): string[] {
  if (!existsSync(path)) return [];
  return readdirSync(path, { withFileTypes: true }).flatMap((d) => {
    const p = join(path, d.name);
    return d.isDirectory() ? jsonlFiles(p) : d.name.endsWith('.jsonl') ? [p] : [];
  });
}

const encoded = dir.replace(/[^A-Za-z0-9]/g, '-');
const transcriptDir = join(homedir(), '.claude', 'projects', encoded);
const sessions = new Map<string, Session>();

for (const file of jsonlFiles(transcriptDir)) {
  if (statSync(file).mtimeMs < since) continue;
  // 子代理的紀錄放在 <工作階段 id>/ 底下，算進同一個工作階段
  const rel = file.slice(transcriptDir.length + 1);
  const sessionId = rel.split('/')[0]!.replace(/\.jsonl$/, '');
  const s = sessions.get(sessionId) ?? { id: sessionId, first: Infinity, last: 0, messages: 0, byModel: new Map() };
  const seen = new Map<string, { model: string; usage: Usage; ts: number }>();
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.includes('"usage"')) continue;
    let d: { type?: string; timestamp?: string; message?: { id?: string; model?: string; usage?: Record<string, number> } };
    try {
      d = JSON.parse(line);
    } catch {
      continue;
    }
    const m = d.message;
    if (d.type !== 'assistant' || !m?.usage || !m.id) continue;
    // 串流時同一則訊息會寫好幾行，以最後一行為準
    seen.set(m.id, {
      model: m.model ?? '?',
      ts: Date.parse(d.timestamp ?? '') || 0,
      usage: {
        input: m.usage.input_tokens ?? 0,
        cacheWrite: m.usage.cache_creation_input_tokens ?? 0,
        cacheRead: m.usage.cache_read_input_tokens ?? 0,
        output: m.usage.output_tokens ?? 0,
      },
    });
  }
  for (const { model, usage, ts } of seen.values()) {
    if (ts && ts < since) continue;
    s.messages += 1;
    if (ts) {
      s.first = Math.min(s.first, ts);
      s.last = Math.max(s.last, ts);
    }
    const u = s.byModel.get(model) ?? { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
    u.input += usage.input;
    u.cacheWrite += usage.cacheWrite;
    u.cacheRead += usage.cacheRead;
    u.output += usage.output;
    s.byModel.set(model, u);
  }
  if (s.messages) sessions.set(sessionId, s);
}

// 每個專案的 MCP 工具呼叫
interface ToolCall {
  at: number;
  project: string;
  tool: string;
  chars: number;
  images: number;
}
const calls: ToolCall[] = [];
if (existsSync(PROJECTS_DIR)) {
  for (const project of readdirSync(PROJECTS_DIR)) {
    const file = join(PROJECTS_DIR, project, 'work', 'usage.jsonl');
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
      try {
        const d = JSON.parse(line) as { at: string; tool: string; chars?: number; images?: number };
        const at = Date.parse(d.at);
        if (at >= since) calls.push({ at, project, tool: d.tool, chars: d.chars ?? 0, images: d.images ?? 0 });
      } catch {
        // 壞掉的行略過
      }
    }
  }
}

const k = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const time = (ms: number) => new Date(ms).toLocaleString('zh-TW', { hour12: false }).slice(0, 16);

console.log(`資料夾：${dir}\n期間：最近 ${days} 天\n`);
if (!sessions.size) console.log(`找不到工作階段紀錄（${transcriptDir}）`);
for (const s of [...sessions.values()].toSorted((a, b) => a.first - b.first)) {
  console.log(`■ 工作階段 ${s.id.slice(0, 8)}｜${time(s.first)} – ${time(s.last)}｜${s.messages} 則回覆`);
  for (const [model, u] of s.byModel) {
    console.log(`  ${model}：輸入 ${k(u.input)}、寫入快取 ${k(u.cacheWrite)}、讀取快取 ${k(u.cacheRead)}、輸出 ${k(u.output)}`);
  }
  const inSession = calls.filter((c) => c.at >= s.first - 60_000 && c.at <= s.last + 60_000);
  const byProject = new Map<string, ToolCall[]>();
  for (const c of inSession) byProject.set(c.project, [...(byProject.get(c.project) ?? []), c]);
  for (const [project, list] of byProject) {
    const images = list.reduce((n, c) => n + c.images, 0);
    const chars = list.reduce((n, c) => n + c.chars, 0);
    console.log(`  專案 ${project}：工具呼叫 ${list.length} 次、回傳文字 ${k(chars)} 字元、預覽圖 ${images} 張`);
  }
  console.log('');
}
