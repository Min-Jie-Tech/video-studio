import { describe, expect, it } from 'vitest';
import { buildCaptionPages } from '../src/model/captions.ts';
import { applyOp } from '../src/model/dispatch.ts';
import { layout } from '../src/model/ops.ts';
import { srtTime, toFcpxml, toSrt } from '../src/server/export.ts';
import { fixture } from './fixture.ts';

describe('匯出', () => {
  it('SRT 時間碼與內容', () => {
    expect(srtTime(150, 100)).toBe('00:00:01,500');
    expect(srtTime(3_600_000, 1000)).toBe('01:00:00,000');
    const { p, t } = fixture();
    const srt = toSrt(buildCaptionPages(p, [t]), 100);
    expect(srt.split('\n').slice(0, 3)).toEqual(['1', '00:00:00,500 --> 00:00:01,550', '大家好']);
    expect(srt).toContain('嗯那個AI tools');
  });

  it('FCPXML：每個片段一個 asset-clip，位置、素材起點、長度用影格有理數；變速用 timeMap；標記放在片段內', () => {
    const { p, t } = fixture();
    let q = applyOp(p, [t], 'remove_silence', {}, 'claude').project;
    q = applyOp(q, [t], 'clip_speed', { clip: 'c3', speed: 2 }, 'you').project;
    const placed = layout(q);
    const xml = toFcpxml(q, placed, [{ at: 100, text: '爆字：今天' }]);
    expect(xml).toContain('<fcpxml version="1.10">');
    expect(xml).toContain('<asset-clip ref="a1" name="c1" offset="0s" start="42/100s" duration="90/100s"');
    expect(xml).toContain('name="c2" offset="90/100s" start="192/100s" duration="120/100s"');
    // c3 2 倍速：素材 170 格 → 時間軸 85 格
    expect(xml).toContain('name="c3" offset="210/100s" start="342/100s" duration="85/100s"');
    expect(xml).toContain('<timept time="342/100s" value="342/100s" interp="linear"/>');
    expect(xml).toContain('<timept time="427/100s" value="512/100s" interp="linear"/>');
    // 標記在時間軸 100 → c2 內第 10 格 → 素材 202
    expect(xml).toContain('<marker start="202/100s" duration="1/100s" value="爆字：今天"/>');
    expect(xml).toContain('<sequence format="r1" duration="295/100s"');
    expect(xml).toContain('src="file:///tmp/a.mp4"');
  });
});
