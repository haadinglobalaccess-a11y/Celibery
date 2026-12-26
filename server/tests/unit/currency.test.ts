import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../src/config/env';
import { DISPLAY_CURRENCIES } from '../../src/modules/currency/currencies';
import {
  __resetRatesForTests,
  __setRatesFetchForTests,
  configuredProviders,
  getRates,
  parseProviderPayload,
  refreshRates,
  validateRates,
} from '../../src/modules/currency/rates.service';

const mutableEnv = env as unknown as Record<string, string | number>;
const RATES = { SAR: 1, USD: 0.2667, PKR: 74.2, EUR: 0.2301, GBP: 0.2011, AED: 0.9793, INR: 22.4, KWD: 0.0819, QAR: 0.9707, BHD: 0.1003, OMR: 0.1026, JPY: 40.1 };

const json = (body: unknown, status = 200) => Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });

it('offers the Gulf currencies and USD, SAR first', () => {
  expect(DISPLAY_CURRENCIES).toEqual(['SAR', 'AED', 'KWD', 'QAR', 'BHD', 'OMR', 'USD']);
});

describe('exchange-rate payloads', () => {
  it('reads the common provider formats', () => {
    expect(parseProviderPayload({ result: 'success', base_code: 'SAR', rates: { USD: 0.2667 } })).toEqual({ USD: 0.2667 });
    expect(parseProviderPayload({ result: 'success', base_code: 'SAR', conversion_rates: { USD: 0.2667 } })).toEqual({ USD: 0.2667 });
    expect(parseProviderPayload({ date: '2026-11-18', sar: { usd: 0.2667, pkr: 74.2 } })).toEqual({ USD: 0.2667, PKR: 74.2 });
  });

  it('rejects errors and sets based on another currency', () => {
    expect(parseProviderPayload({ result: 'error', 'error-type': 'invalid-key' })).toBeNull();
    expect(parseProviderPayload({ base_code: 'USD', rates: { SAR: 3.75 } })).toBeNull();
    expect(parseProviderPayload('nope')).toBeNull();
  });

  it('keeps only display currencies with valid rates and enforces the SAR/USD peg', () => {
    const v = validateRates({ USD: 0.2667, AED: 0.9793, QAR: -1, KWD: Number.NaN, BTC: 0.000003, PKR: 74.2, OMR: 0 })!;
    expect(v).toEqual({ SAR: 1, USD: 0.2667, AED: 0.9793 });
    expect(validateRates({ USD: 1, PKR: 280 })).toBeNull(); // USD-based data passed off as SAR
    expect(validateRates({ PKR: 74.2 })).toBeNull(); // cannot verify the base
    expect(validateRates(null)).toBeNull();
  });
});

describe('exchange-rate service (mocked provider)', () => {
  beforeEach(() => {
    __resetRatesForTests();
    mutableEnv.EXCHANGE_RATE_API_URL = 'https://rates-a.test/{base},https://rates-b.test/{base_lower}.json';
    mutableEnv.EXCHANGE_RATE_API_KEY = '';
  });
  afterEach(() => {
    __setRatesFetchForTests(null);
    __resetRatesForTests();
    mutableEnv.EXCHANGE_RATE_API_URL = '';
    vi.useRealTimers();
  });

  it('builds the provider chain from the environment and never uses plain HTTP; a key goes first', () => {
    mutableEnv.EXCHANGE_RATE_API_URL = 'http://insecure.test/x,https://ok.test/{base}';
    mutableEnv.EXCHANGE_RATE_API_KEY = 'k3y';
    const p = configuredProviders();
    expect(p.map((x) => x.url)).toEqual(['https://v6.exchangerate-api.com/v6/k3y/latest/SAR', 'https://ok.test/SAR']);
    expect(p[0].name).not.toContain('k3y'); // provider names are logged/stored; keys never are
  });

  it('retries, falls through to the next provider, and caches the result', async () => {
    const calls: string[] = [];
    __setRatesFetchForTests((url) => {
      calls.push(url);
      return url.startsWith('https://rates-a.test') ? json({}, 503) : json({ date: '2026-11-18', sar: Object.fromEntries(Object.entries(RATES).map(([k, v]) => [k.toLowerCase(), v])) });
    });
    const r = await getRates();
    expect(r.set?.rates.AED).toBe(0.9793);
    expect(r.set?.provider).toBe('rates-b.test');
    expect(calls).toEqual(['https://rates-a.test/SAR', 'https://rates-a.test/SAR', 'https://rates-b.test/sar.json']);
    await getRates();
    expect(calls).toHaveLength(3); // served from cache, no new provider call
  });

  it('concurrent refreshes share one provider call', async () => {
    let n = 0;
    __setRatesFetchForTests(() => {
      n++;
      return json({ result: 'success', base_code: 'SAR', rates: RATES });
    });
    await Promise.all([refreshRates(), refreshRates(), getRates()]);
    expect(n).toBe(1);
  });

  it('API failure with nothing cached → no rates (storefront falls back to SAR), without throwing', async () => {
    __setRatesFetchForTests(() => Promise.reject(new TypeError('fetch failed')));
    const r = await getRates();
    expect(r.set).toBeNull();
  });

  it('invalid provider data is never accepted', async () => {
    __setRatesFetchForTests(() => json({ result: 'success', base_code: 'SAR', rates: { USD: 3.75, PKR: 280 } }));
    expect((await getRates()).set).toBeNull();
  });

  it('uses the last cached rates while the provider is down, until the maximum age', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-18T00:00:00Z'));
    __setRatesFetchForTests(() => json({ result: 'success', base_code: 'SAR', rates: RATES }));
    expect((await getRates()).set?.rates.USD).toBe(0.2667);

    __setRatesFetchForTests(() => json({}, 500));
    vi.setSystemTime(new Date('2026-11-19T00:00:00Z')); // past the refresh interval
    const stale = await getRates();
    expect(stale.set?.rates.USD).toBe(0.2667);
    expect(stale.stale).toBe(true);

    vi.setSystemTime(new Date(Date.parse('2026-11-18T00:00:00Z') + (Number(env.EXCHANGE_RATE_MAX_AGE_HOURS) + 1) * 3_600_000));
    expect((await getRates()).set).toBeNull(); // too old to trust → SAR
  });
});
