import { describe, expect, it } from 'vitest';
import { isTutorial, requiredPlatforms, shownPlatforms } from '../src/model/episode-stages.ts';

describe('片型和發布平台', () => {
  it('橫式教學片和完整版只發 YouTube', () => {
    for (const f of ['tutorial', 'tutorial_full']) {
      expect(isTutorial(f)).toBe(true);
      expect(requiredPlatforms(f)).toEqual(['youtube']);
      expect(shownPlatforms(f)).toEqual(['youtube']);
    }
  });
  it('示範片、真人片發四個短影音平台', () => {
    for (const f of [undefined, 'talking']) {
      expect(isTutorial(f)).toBe(false);
      expect(requiredPlatforms(f)).toEqual(['instagram', 'facebook', 'threads', 'tiktok']);
    }
  });
});
