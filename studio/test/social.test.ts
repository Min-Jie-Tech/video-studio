import { describe, expect, it } from 'vitest';
import { choosePage, FB_SCOPES, missingScopes, parseEnv, redact, updateEnv } from '../src/server/social.ts';

describe('自動發布：keys.env、權限、選粉專', () => {
  it('parseEnv：略過註解和空行，去掉引號', () => {
    const env = parseEnv(['# 說明', 'META_APP_ID=123', '', 'META_APP_SECRET="abc"', 'FB_PAGE_ID=', '  THREADS_TOKEN = xyz  '].join('\n'));
    expect(env).toEqual({ META_APP_ID: '123', META_APP_SECRET: 'abc', FB_PAGE_ID: '', THREADS_TOKEN: 'xyz' });
  });

  it('updateEnv：只改指定的值、保留註解和順序，沒有的加在最後', () => {
    const before = ['# 你要填的', 'META_APP_ID=1', 'FB_PAGE_TOKEN=', '', '# 自動填', 'IG_USER_ID=old', ''].join('\n');
    const after = updateEnv(before, { FB_PAGE_TOKEN: 'tok', IG_USER_ID: '99', THREADS_USER_ID: '7' });
    expect(after).toBe(['# 你要填的', 'META_APP_ID=1', 'FB_PAGE_TOKEN=tok', '', '# 自動填', 'IG_USER_ID=99', '', 'THREADS_USER_ID=7', ''].join('\n'));
    expect(parseEnv(after).META_APP_ID).toBe('1');
  });

  it('missingScopes：列出少了哪些權限', () => {
    expect(missingScopes([...FB_SCOPES], FB_SCOPES)).toEqual([]);
    expect(missingScopes(['pages_show_list', 'instagram_basic'], ['pages_show_list', 'pages_manage_posts', 'instagram_basic'])).toEqual(['pages_manage_posts']);
  });

  it('choosePage：指定的 > 只有一個 > 只有一個連結 IG > 要使用者選', () => {
    const a = { id: '1', name: 'A' };
    const b = { id: '2', name: 'B', instagram_business_account: { id: 'ig2', username: 'b.ig' } };
    const c = { id: '3', name: 'C', instagram_business_account: { id: 'ig3' } };
    expect(choosePage([a])).toEqual({ page: a });
    expect(choosePage([a, b])).toEqual({ page: b });
    expect(choosePage([a, b, c], '3')).toEqual({ page: c });
    const many = choosePage([a, b, c]);
    expect('error' in many && many.choices).toEqual([{ id: '1', name: 'A' }, { id: '2', name: 'B', ig: 'b.ig' }, { id: '3', name: 'C' }]);
    expect('error' in choosePage([a], '9')).toBe(true);
    expect('error' in choosePage([])).toBe(true);
  });

  it('redact：錯誤訊息裡的權杖遮掉，短字串不動', () => {
    const tok = 'EAAGabcdefghijklmnop';
    expect(redact(`bad token ${tok} here`, [tok, undefined, 'short'])).toBe('bad token EAAG…（已遮） here');
  });
});

describe('自動發布：從剪貼簿存值的檢查', () => {
  it('validateKeyValue：權杖、密鑰的樣子', async () => {
    const { validateKeyValue } = await import('../src/server/social.ts');
    expect(validateKeyValue('META_USER_TOKEN', `EAA${'x'.repeat(200)}`)).toBeNull();
    expect(validateKeyValue('META_USER_TOKEN', '')).toMatch(/空/);
    expect(validateKeyValue('META_USER_TOKEN', 'EAA abc')).toMatch(/空白/);
    expect(validateKeyValue('META_USER_TOKEN', `"EAA${'x'.repeat(50)}"`)).toMatch(/引號/);
    expect(validateKeyValue('META_USER_TOKEN', `THAA${'x'.repeat(50)}`)).toMatch(/EA 開頭/);
    expect(validateKeyValue('META_APP_SECRET', '0123456789abcdef0123456789abcdef')).toBeNull();
    expect(validateKeyValue('THREADS_APP_SECRET', '123')).toMatch(/32/);
    expect(validateKeyValue('THREADS_TOKEN', `THAA${'y'.repeat(100)}`)).toBeNull();
  });
});
