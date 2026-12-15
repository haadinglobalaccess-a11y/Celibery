import { Page, PageRevision } from '../models';
import { applyPolicyPatches, LEGACY_DRAFT_NOTES, POLICY_PAGES } from './policies';

/**
 * Brings the policy pages to the current texts (seed/policies.ts) — safely:
 *  - a missing page is created as a draft;
 *  - a page that still holds an untouched first draft (it starts with the v1 draft note in either
 *    language) is replaced; the previous text is kept in PageRevision and it stays a draft;
 *  - a draft that still holds the v2 lines gets the v3 corrections (policies.ts → POLICY_V3_PATCHES):
 *    only those exact lines change, anything else an administrator wrote stays as it is;
 *  - an approved page is never touched (it is reported so staff can update it themselves).
 * Approval stays a deliberate step in Admin → Website content → Policy pages.
 */
export async function upgradePolicyPages(opts: { dry?: boolean; log?: (m: string) => void } = {}) {
  const log = opts.log ?? (() => undefined);
  const result = { created: [] as string[], upgraded: [] as string[], patched: [] as string[], kept: [] as string[], approvedNeedsUpdate: [] as string[] };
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
      const patched = applyPolicyPatches(p.slug, body);
      if (patched && current.status === 'approved') {
        log(`Policy page ${p.slug} is approved: v3 corrections NOT applied — update it in Admin → Website content → Policy pages`);
        result.approvedNeedsUpdate.push(p.slug);
      } else if (patched) {
        log(`Apply v3 corrections to policy page ${p.slug} (previous text kept in the page history; still a draft)`);
        if (!opts.dry) {
          await PageRevision.create({ page: current._id, slug: current.slug, title: current.title, body: current.body, status: current.status, approvedBy: current.approvedBy ?? '', approvedAt: current.approvedAt, savedByName: 'System upgrade', reason: 'Policy text v3 corrections (migration)' });
          await Page.updateOne({ _id: current._id }, { $set: { body: patched }, $inc: { version: 1 } });
        }
        result.patched.push(p.slug);
      } else result.kept.push(p.slug);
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
