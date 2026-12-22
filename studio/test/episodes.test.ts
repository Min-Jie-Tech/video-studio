import { describe, expect, it } from 'vitest';
import { episodeFilePath, episodeStatus, parseCaption, parseReview, STAGES } from '../src/server/episodes.ts';

describe('影片管理：單集的文案、審片、進度', () => {
  it('caption.md 用「## 標題」切段，說明行和大標題略過', () => {
    const md = ['# 發布文案：測試', '', '> 留言關鍵字：發票', '', '## Reels（IG、FB）', '', '老闆？', '第二行', '', '## Threads', '', '一段話', '', '主題：電子發票', ''].join('\n');
    expect(parseCaption(md)).toEqual([
      { name: 'Reels（IG、FB）', text: '老闆？\n第二行' },
      { name: 'Threads', text: '一段話\n\n主題：電子發票' },
    ]);
    expect(parseCaption('沒有段落')).toEqual([]);
  });

  it('qa/review.md：判定、平均、給使用者審片時的提醒（巢狀的項目縮排）', () => {
    const md = [
      '# 審片：x',
      '',
      '判定：通過',
      '平均：4.5／5（最低：字幕 3 分）',
      '',
      '## 可以更好',
      '- 不要這個',
      '',
      '## 給使用者審片時的提醒',
      '',
      '- 請使用者聽：',
      '  - 第 1 句',
      '- 封面',
      '',
    ].join('\n');
    expect(parseReview(md)).toEqual({ verdict: '通過', average: '4.5／5（最低：字幕 3 分）', reminders: ['請使用者聽：', '　第 1 句', '封面'] });
    expect(parseReview('')).toEqual({ reminders: [] });
  });

  it('狀態：審片過了還沒發是「待發布」；四個平台都發了或 publish=done 是「已發布」；next 是第一個沒做完的階段', () => {
    const done = Object.fromEntries(STAGES.map((s) => [s, 'done']));
    expect(episodeStatus({ brief: 'done', script: 'doing' }, {})).toEqual({ status: 'making', next: 'script' });
    expect(episodeStatus({ ...done, caption: 'doing', publish: 'todo' }, {})).toEqual({ status: 'ready', next: 'caption' });
    expect(episodeStatus({ ...done, publish: 'todo' }, { instagram: '2026-11-16', facebook: '2026-11-16' })).toMatchObject({ status: 'ready' });
    expect(episodeStatus({ ...done, publish: 'todo' }, { instagram: 'x', facebook: 'x', threads: 'x', tiktok: 'x' })).toEqual({ status: 'published' });
    expect(episodeStatus(done, {})).toEqual({ status: 'published' });
    expect(episodeStatus({ ...done, review: 'skip:舊片', publish: 'todo' }, {})).toMatchObject({ status: 'ready', next: 'publish' });
  });

  it('檔案只開放單集資料夾裡的成片、首圖、檢查圖、文案，擋掉 ../', () => {
    expect(episodeFilePath('../studio', 'package.json')).toBeNull();
    expect(episodeFilePath('不存在的單集', 'publish/final.mp4')).toBeNull();
    expect(episodeFilePath('2026-11-16-30秒開電子發票', '../../studio/package.json')).toBeNull();
    expect(episodeFilePath('2026-11-16-30秒開電子發票', 'brief.yaml')).toBeNull();
    expect(episodeFilePath('2026-11-16-30秒開電子發票', 'publish/../../../etc.png')).toBeNull();
  });
});
