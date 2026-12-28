import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { changedUrls, indexNowKey, submitIndexNow } from '../src/modules/seo/indexnow';
import { saveCrawlerVisits } from '../src/modules/seo/crawler-visits';
import { app, useDatabase } from './helpers';

useDatabase();

describe('IndexNow', () => {
  it('serves its key file, and nothing for another key', async () => {
    const key = indexNowKey();
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    const r = await request(app).get(`/${key}.txt`);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/text\/plain/);
    expect(r.text).toBe(key);
    expect((await request(app).get(`/${'0'.repeat(32)}.txt`)).text).not.toBe(key);
  });

  it('picks only the pages changed since the last submission', () => {
    const urls = [{ loc: 'a', lastmod: new Date('2026-12-01') }, { loc: 'b', lastmod: new Date('2026-12-20') }, { loc: 'c' }];
    expect(changedUrls(urls)).toEqual(['a', 'b', 'c']);
    expect(changedUrls(urls, new Date('2026-12-10'))).toEqual(['b']);
  });

  it('sends every page once, retries after a refusal, and stays silent outside the live site', async () => {
    const answer = (status: number) => vi.fn(async () => new Response(null, { status })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
    const never = answer(200);
    expect(await submitIndexNow(never)).toEqual({ skipped: true });
    expect(never).not.toHaveBeenCalled();
    const refused = answer(429);
    expect(await submitIndexNow(refused, true)).toMatchObject({ sent: 0, status: 429 });
    const accepted = answer(202);
    const first = await submitIndexNow(accepted, true);
    expect(first.sent).toBeGreaterThan(5);
    const body = JSON.parse((accepted.mock.calls[0][1] as RequestInit).body as string);
    expect(body.keyLocation).toContain(`/${body.key}.txt`);
    expect(body.urlList.every((u: string) => /\/(ar|en)(\/|$)/.test(u))).toBe(true);
    expect(await submitIndexNow(accepted, true)).toEqual({ sent: 0 });
    const down = vi.fn(async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    await mongoose.connection.db!.collection('seo_state').deleteMany({});
    expect(await submitIndexNow(down, true)).toEqual({ sent: 0 });
  });
});

describe('crawler visits', () => {
  it('counts named crawlers with their answers, and never ordinary visitors', async () => {
    const ua = 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)';
    await request(app).get('/robots.txt').set('User-Agent', ua);
    await request(app).get('/robots.txt').set('User-Agent', ua);
    await request(app).get('/robots.txt').set('User-Agent', 'Mozilla/5.0 Chrome/150');
    expect(await saveCrawlerVisits()).toBe(1);
    const rows = await mongoose.connection.db!.collection('crawler_visits').find().toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ bot: 'bingbot', hits: 2, status: { 200: 2 }, path: '/robots.txt' });
  });
});
