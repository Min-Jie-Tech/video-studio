// MCP 煙霧測試：用 Claude Code 同樣的方式（stdio）啟動 studio MCP，列出工具並呼叫幾個。
// 用法：npx tsx test/mcp-smoke.ts <專案 id>
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { join } from 'node:path';
import { STUDIO_DIR } from '../src/server/paths.ts';

const project = process.argv[2];
const client = new Client({ name: 'smoke', version: '0' });
await client.connect(new StdioClientTransport({ command: join(STUDIO_DIR, 'bin', 'studio-mcp') }));

const { tools } = await client.listTools();
const schemaChars = JSON.stringify(tools).length;
console.log(`工具 ${tools.length} 個（定義約 ${schemaChars} 字元）：${tools.map((t) => t.name).join(', ')}`);

type Content = { type: string; text?: string; data?: string };
const show = async (name: string, args: Record<string, unknown>) => {
  const r = (await client.callTool({ name, arguments: args })) as { content: Content[]; isError?: boolean };
  const parts = r.content.map((c) => (c.type === 'text' ? c.text : `[${c.type} ${Math.round(((c.data?.length ?? 0) * 3) / 4 / 1024)}KB]`));
  console.log(`\n▶ ${name}${r.isError ? '（錯誤）' : ''}\n${parts.join('\n')}`);
};

if (project) {
  await show('project_summary', { project });
  await show('transcript_get', { project, hide_removed: true });
  await show('preview_frame', { project, at: 'S007' });
  await show('cut', { project, remove: ['S999'] });
  await show('history', { project, action: 'changes', since: 8 });
} else {
  await show('project_list', {});
}
await client.close();
