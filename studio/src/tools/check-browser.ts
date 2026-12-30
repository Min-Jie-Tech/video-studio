/** 下載算圖用的瀏覽器並試開一次（studio/bin/wsl-setup 用） */
import { ensureBrowser, openBrowser } from '@remotion/renderer';
import { findBrowser } from '../server/browser.ts';
import { STUDIO_DIR } from '../server/paths.ts';

try {
  const found = findBrowser(STUDIO_DIR);
  if (!found) await ensureBrowser({ logLevel: 'error' });
  const browser = await openBrowser('chrome', found ? { browserExecutable: found.path, chromeMode: found.mode } : {});
  await browser.close({ silent: true });
  console.log('✓ 算圖的瀏覽器');
  process.exit(0);
} catch (e) {
  console.log(`✗ 算圖的瀏覽器：${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
