import { Router } from 'express';
import { ah, ok } from '../../lib/http';
import { BASE_CURRENCY } from './currencies';
import { getRates } from './rates.service';

export const currencyRoutes = Router();

/**
 * GET /api/currency/context — SAR-based display rates for the currency selector. The same for every
 * visitor: prices are always SAR until the visitor picks another currency (no country detection).
 */
currencyRoutes.get(
  '/currency/context',
  ah(async (_req, res) => {
    const { set, stale } = await getRates();
    return ok(res, {
      base: BASE_CURRENCY,
      rates: set?.rates ?? { [BASE_CURRENCY]: 1 },
      ratesUpdatedAt: set ? new Date(set.fetchedAt).toISOString() : null,
      ratesStale: stale,
    });
  }),
);
