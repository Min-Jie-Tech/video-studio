// 品牌結尾的 CTA：style.yaml 給句型（例如「留言「{keyword}」」），每支片在專案設定換關鍵字或整句。純函式。
import type { BrandCta } from './types.ts';

export interface CtaTemplate {
  /** 主 CTA 句型，{keyword} 會換成專案的關鍵字 */
  text: string;
  /** 小字 */
  sub?: string;
}

/**
 * 算出這支片結尾要放的 CTA：
 * - 專案給了 text 就用專案的整句；沒給就用句型，把 {keyword} 換掉
 * - 句型要關鍵字、專案卻沒給：不放主 CTA（只剩追蹤），免得出現「留言「」」
 * - 小字：專案的優先，再來是句型的
 */
export function resolveCta(template: CtaTemplate | undefined, project: BrandCta | undefined): { text: string; keyword?: string; sub?: string } | undefined {
  const keyword = project?.keyword?.trim() || undefined;
  const sub = project?.sub?.trim() || template?.sub;
  if (project?.text?.trim()) return { text: project.text.trim(), ...(keyword && { keyword }), ...(sub && { sub }) };
  if (!template?.text) return undefined;
  if (template.text.includes('{keyword}')) {
    if (!keyword) return undefined;
    return { text: template.text.replaceAll('{keyword}', keyword), keyword, ...(sub && { sub }) };
  }
  return { text: template.text, ...(keyword && { keyword }), ...(sub && { sub }) };
}
