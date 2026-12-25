import { BASE_URL } from './paths.ts';
import { startServer } from './http.ts';
import { pruneAllParts } from './parts.ts';
import { warmUp } from './remotion.ts';
import { Studio } from './studio.ts';

const studio = new Studio();
const server = startServer(studio);
server.on('listening', () => {
  console.log(`Studio 服務已啟動：${BASE_URL}`);
  warmUp();
  pruneAllParts();
});
server.on('error', (err: NodeJS.ErrnoException) => {
  console.error(err.code === 'EADDRINUSE' ? `連接埠已被使用：${BASE_URL}（服務可能已經在跑）` : err);
  process.exit(1);
});
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => server.close(() => process.exit(0)));
