// 呼叫單一 MCP 工具（開發除錯用）：npx tsx test/mcp-call.ts <工具> '<JSON 參數>'；STUDIO_PORT 可以指到另一個測試用的服務
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { join } from 'node:path';
import { STUDIO_DIR } from '../src/server/paths.ts';

const [name, json = '{}'] = process.argv.slice(2);
if (!name) {
  console.error("用法：npx tsx test/mcp-call.ts <工具> '<JSON 參數>'");
  process.exit(1);
}
const client = new Client({ name: 'mcp-call', version: '0' });
await client.connect(new StdioClientTransport({ command: join(STUDIO_DIR, 'bin', 'studio-mcp'), env: process.env as Record<string, string> }));
const r = (await client.callTool({ name, arguments: JSON.parse(json) as Record<string, unknown> })) as {
  content: { type: string; text?: string; data?: string }[];
  isError?: boolean;
};
for (const c of r.content) console.log(c.type === 'text' ? c.text : `[${c.type} ${Math.round(((c.data?.length ?? 0) * 3) / 4 / 1024)}KB]`);
if (r.isError) process.exitCode = 1;
await client.close();
