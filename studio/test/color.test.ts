import { describe, expect, it } from 'vitest';
import { contrast, parseColor, readability } from '../src/model/color.ts';

describe('顏色對比', () => {
  it('對比和 WCAG 一致；漸層取第一個顏色、半透明先疊上去', () => {
    expect(contrast('#FFFFFF', '#000000')).toBe(21);
    expect(contrast('#BFE5EC', '#FFFFFF')).toBe(1.3);
    expect(contrast('#12324A', '#BFE5EC')).toBe(9.9);
    expect(contrast('#007C8A', '#FFFFFF')).toBe(4.9);
    expect(parseColor('linear-gradient(180deg, #F5F8F9 0%, #EAF1F2 100%)')).toEqual([245, 248, 249, 1]);
    expect(contrast('rgba(0,0,0,0.5)', '#FFFFFF')).toBeLessThan(contrast('#000000', '#FFFFFF')!);
    expect(parseColor('var(--x)')).toBeNull();
  });

  it('可讀性：亮底上的天空藍字不行；深藍字可以；壓在影片上要有描邊或底框', () => {
    const navy = { fill: '#12324A', highlight: '#BFE5EC', highlightText: '#12324A' };
    expect(readability(navy, '#F5F8F9')).toBeNull();
    expect(readability({ ...navy, fill: '#BFE5EC' }, '#F5F8F9')).toContain('對比只有 1.');
    // 【】強調字用天空藍：用變色會看不清楚，用螢光筆底就可以
    expect(readability(navy, '#F5F8F9', { highlight: true })).toContain('對比只有');
    expect(readability(navy, '#F5F8F9', { highlight: true, marker: true })).toBeNull();
    expect(readability(navy, 'video')).toContain('沒有描邊或底框');
    expect(readability({ fill: '#FFFFFF', stroke: { color: '#12324A', width: 0.13 }, highlight: '#BFE5EC' }, 'video', { highlight: true })).toBeNull();
    // 白字細描邊也算（夠粗才算）；有底框就看字和底框
    expect(readability({ fill: '#FFFFFF', stroke: { color: '#12324A', width: 0.02 }, highlight: '#FFD400' }, 'video')).toContain('沒有描邊');
    expect(readability({ fill: '#FFFFFF', box: { color: '#007C8A' }, highlight: '#BFE5EC' }, 'video')).toBeNull();
    expect(readability({ fill: '#FFFFFF', box: { color: '#BFE5EC' }, highlight: '#12324A' }, 'video')).toContain('底框對比');
    // 白字在亮底上，但有深色粗描邊：看得清楚
    expect(readability({ fill: '#FFFFFF', stroke: { color: '#12324A', width: 0.12 }, highlight: '#BFE5EC' }, '#F5F8F9')).toBeNull();
  });
});
