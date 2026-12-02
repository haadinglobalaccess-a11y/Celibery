import { z } from 'zod';
import { Router, type RequestHandler } from 'express';
import { ah } from '../../lib/http';
import { newsletterLimiter, searchLimiter } from '../../middleware/security';
import { validate } from '../../middleware/validate';
import * as c from './catalog.controller';
import { publicFaq } from '../faq/faq.routes';
import { newsletterSchema, productListQuery, slugParam } from './catalog.schemas';

export const catalogRoutes = Router();

catalogRoutes.get('/home', ah(c.home));
catalogRoutes.get('/settings/public', ah(c.settings));
catalogRoutes.get('/categories', ah(c.categories));
catalogRoutes.get('/categories/:slug', validate(slugParam, 'params'), ah(c.category));
/**
 * The shared (MongoDB-backed) search limit costs a database write per request. Listings without a text
 * search or id lookup are served from the public cache (catalog.service listProducts), so only the
 * uncached, expensive queries go through it; every request still passes the global apiLimiter.
 * Measured 29 Nov 2026: the limiter write added ~240 ms to every cached /api/products response.
 */
const searchLimitIfUncached: RequestHandler = (req, res, next) =>
  req.query.q || req.query.ids ? searchLimiter(req, res, next) : next();

catalogRoutes.get('/products', searchLimitIfUncached, validate(productListQuery, 'query'), ah(c.products));
catalogRoutes.get('/products/:slug', validate(slugParam, 'params'), ah(c.product));
catalogRoutes.get('/collections/:slug', validate(slugParam, 'params'), ah(c.collection));
catalogRoutes.get('/campaigns/:slug', validate(slugParam, 'params'), ah(c.campaign));
catalogRoutes.get('/faq', ah(publicFaq));
catalogRoutes.get('/pages/:slug', validate(slugParam, 'params'), ah(c.page));
catalogRoutes.post('/newsletter', newsletterLimiter, validate(newsletterSchema), ah(c.newsletter));
catalogRoutes.post('/newsletter/confirm', newsletterLimiter, validate(z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,64}$/) })), ah(c.confirmNewsletter));
