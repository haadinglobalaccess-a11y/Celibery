import { Page, PageRevision } from '../models';
import { LEGACY_DRAFT_NOTES, POLICY_PAGES } from './policies';

/**
 * Brings the policy pages to the current texts (seed/policies.ts) — safely:
 *  - a missing page is created as a draft;
 *  - a page that still holds an untouched first draft (it starts with the v1 draft note in either
 *    language) is replaced; the previous text is kept in PageRevision and it stays a draft;
 *  - any page an administrator has edited or approved is never touched.
 * Approval stays a deliberate step in Admin → Website content → Policy pages.
 */
export async function upgradePolicyPages(opts: { dry?: boolean; log?: (m: string) => void } = {}) {
  const log = opts.log ?? (() => undefined);
  const result = { created: [] as string[], upgraded: [] as string[], kept: [] as string[] };
  for (const p of POLICY_PAGES) {
    const current = await Page.findOne({ slug: p.slug }).lean();
    if (!current) {
      log(`Create draft page ${p.slug}`);
      if (!opts.dry) await Page.create({ ...p, status: 'draft' });
      result.created.push(p.slug);
      continue;
    }
    const body = (current.body ?? {}) as { ar?: string | null; en?: string | null };
    const legacy = current.status !== 'approved' && [body.ar ?? '', body.en ?? ''].some((t) => LEGACY_DRAFT_NOTES.some((n) => t.trimStart().startsWith(n)));
    if (!legacy) {
      result.kept.push(p.slug);
      continue;
    }
    log(`Upgrade policy page ${p.slug} to the v2 text (previous text kept in the page history; still a draft)`);
    if (!opts.dry) {
      await PageRevision.create({ page: current._id, slug: current.slug, title: current.title, body: current.body, status: current.status, approvedBy: current.approvedBy ?? '', approvedAt: current.approvedAt, savedByName: 'System upgrade', reason: 'Replaced by policy text v2 (migration)' });
      await Page.updateOne({ _id: current._id }, { $set: { title: p.title, body: p.body, status: 'draft', approvedBy: '', approvedAt: null }, $inc: { version: 1 } });
    }
    result.upgraded.push(p.slug);
  }
  return result;
}
