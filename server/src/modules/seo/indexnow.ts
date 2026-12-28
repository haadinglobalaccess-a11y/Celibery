import mongoose from 'mongoose';
import { env, isProd } from '../../config/env';
import { logger } from '../../lib/logger';
import { sha256 } from '../../lib/tokens';
import { indexableUrls } from '../catalog/catalog.controller';

/**
 * IndexNow (https://www.indexnow.org): tells Bing, and the engines that share its list, which pages are
 * new or changed, so they need not wait for the next crawl. Google does not take part; it reads the sitemap.
 *
 * The key only proves that the sender controls the site. It is public by design (served at /<key>.txt), so
 * it is derived from the address instead of being one more setting to fill in.
 */
export const indexNowKey = () => sha256(`indexnow:${new URL(env.PUBLIC_SITE_URL).host}`).slice(0, 32);

const ENDPOINT = 'https://api.indexnow.org/indexnow';
const MAX_URLS = 10_000;

const state = () => mongoose.connection.db!.collection<{ _id: string; sentThrough?: Date; urls?: number }>('seo_state');

/** Pages changed since the last accepted submission; every page the first time. Pages without a date count only then. */
export const changedUrls = (urls: { loc: string; lastmod?: Date }[], since?: Date | null) =>
  urls.filter((u) => !since || (u.lastmod && u.lastmod > since)).map((u) => u.loc).slice(0, MAX_URLS);

/** Runs with the maintenance job. Never throws: a search engine being down must not fail the job. */
export async function submitIndexNow(send: typeof fetch = fetch, live = isProd && env.PUBLIC_SITE_URL.startsWith('https://')) {
  if (!live) return { skipped: true };
  try {
    const startedAt = new Date();
    const last = await state().findOne({ _id: 'indexnow' });
    const urlList = changedUrls(await indexableUrls(), last?.sentThrough);
    if (!urlList.length) return { sent: 0 };
    const key = indexNowKey();
    const site = new URL(env.PUBLIC_SITE_URL);
    const r = await send(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ host: site.host, key, keyLocation: `${site.origin}/${key}.txt`, urlList }),
      signal: AbortSignal.timeout(15_000),
    });
    if (r.status !== 200 && r.status !== 202) {
      logger.warn('IndexNow did not accept the pages', { status: r.status, urls: urlList.length });
      return { sent: 0, status: r.status }; // sentThrough is unchanged, so the next run tries again
    }
    await state().updateOne({ _id: 'indexnow' }, { $set: { sentThrough: startedAt, urls: urlList.length } }, { upsert: true });
    return { sent: urlList.length, status: r.status };
  } catch (err) {
    logger.warn('IndexNow submission failed', { err: String((err as Error)?.message ?? err) });
    return { sent: 0 };
  }
}
