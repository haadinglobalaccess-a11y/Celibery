/**
 * ORIGIN_SHARED_SECRET: when the site sits behind Cloudflare, requests that reach the hosting
 * provider's own hostname directly (without the secret header the CDN adds) are refused.
 */
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { env } from '../src/config/env';
import { useDatabase } from './helpers';

useDatabase();

const SECRET = 'o'.repeat(40);
const mutableEnv = env as { ORIGIN_SHARED_SECRET: string };
afterEach(() => {
  mutableEnv.ORIGIN_SHARED_SECRET = '';
});

describe('origin protection', () => {
  it('is off by default', async () => {
    expect((await request(createApp()).get('/api/categories')).status).toBe(200);
  });

  it('refuses direct requests without the CDN header, but keeps health checks open', async () => {
    mutableEnv.ORIGIN_SHARED_SECRET = SECRET;
    const app = createApp();
    expect((await request(app).get('/api/categories')).status).toBe(403);
    expect((await request(app).get('/api/categories').set('X-Origin-Auth', 'wrong')).status).toBe(403);
    expect((await request(app).post('/api/webhooks/moyasar').send({})).status).toBe(403);
    expect((await request(app).get('/api/health/live')).status).toBe(200);
    expect((await request(app).get('/api/categories').set('X-Origin-Auth', SECRET)).status).toBe(200);
  });
});
