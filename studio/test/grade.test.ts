import { describe, expect, it } from 'vitest';
import { gradeFilter } from '../src/media/ffmpeg.ts';
import { applyOp } from '../src/model/dispatch.ts';
import { fixture } from './fixture.ts';

describe('調色', () => {
  it('濾鏡：eq 調亮度對比飽和度，LUT 全強度直接套、部分強度和原畫面混合', () => {
    expect(gradeFilter(undefined)).toBeNull();
    expect(gradeFilter({ contrast: 1, saturation: 1 })).toBeNull();
    expect(gradeFilter({ brightness: 0.05, saturation: 1.2 })).toBe('eq=brightness=0.05:saturation=1.2');
    expect(gradeFilter({ lutFile: '/lib/lut/warm.cube' })).toBe("lut3d=file='/lib/lut/warm.cube'");
    expect(gradeFilter({ lutFile: '/l/w.cube', lutMix: 0.6, contrast: 1.1 })).toBe(
      "eq=contrast=1.1,split[gA][gB];[gB]lut3d=file='/l/w.cube'[gC];[gA][gC]blend=all_mode=normal:all_opacity=0.6",
    );
    expect(() => gradeFilter({ lutFile: "/a'b.cube" })).toThrow(/單引號/);
  });

  it('設定、部分清除、範圍檢查', () => {
    const { p, t } = fixture();
    let q = applyOp(p, [t], 'effects', { grade: { lut: 'lib:lut/warm.cube', lutMix: 0.8, saturation: 1.2 } }, 'you').project;
    expect(q.grade).toEqual({ lut: 'lib:lut/warm.cube', lutMix: 0.8, saturation: 1.2 });
    q = applyOp(q, [t], 'effects', { grade: { lut: null, lutMix: null } }, 'you').project;
    expect(q.grade).toEqual({ saturation: 1.2 });
    q = applyOp(q, [t], 'effects', { grade: null }, 'you').project;
    expect(q.grade).toBeUndefined();
    expect(() => applyOp(p, [t], 'effects', { grade: { saturation: 3 } }, 'you')).toThrow(/0 到 2/);
    expect(() => applyOp(p, [t], 'effects', { grade: { lut: 'warm.cube' } }, 'you')).toThrow(/\.cube/);
  });
});
