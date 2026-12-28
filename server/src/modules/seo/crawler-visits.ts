import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { logger } from '../../lib/logger';

/**
 * Which search and AI crawlers really reach the site: visits per day, crawler and address, with the answer
 * they got. The hosting provider refuses some crawler names before the app sees them, and only a visit from
 * the crawler's own network proves access (28 Dec 2026). Anyone can claim a crawler's name, so the address
 * must be checked (reverse DNS for Bing, Apple and Google; the published list for OpenAI) before it counts.
 *
 * Collected in memory and written with the 5-minute job; deleted after 60 days. No visitor data: only
 * requests that name one of these crawlers are counted.
 */
const CRAWLERS = ['bingbot', 'Applebot', 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'ClaudeBot', 'Googlebot'];
const RE = new RegExp(`(${CRAWLERS.join('|')})(?!-Extended)`, 'i');
const MAX_PENDING = 500; // a flood of forged names cannot fill the memory
const KEEP_SECONDS = 60 * 24 * 3600;

type Visit = { day: string; bot: string; ip: string; hits: number; status: Record<string, number>; path: string; at: Date };
const pending = new Map<string, Visit>();
let indexed = false;

export function crawlerVisits(req: Request, res: Response, next: NextFunction) {
  const name = RE.exec(req.get('user-agent') ?? '')?.[1];
  if (name && !req.path.startsWith('/assets/')) {
    const bot = CRAWLERS.find((c) => c.toLowerCase() === name.toLowerCase())!;
    const path = req.path.slice(0, 200);
    res.on('finish', () => {
      const at = new Date();
      const day = at.toISOString().slice(0, 10);
      const ip = req.ip ?? '';
      const id = `${day}|${bot}|${ip}`;
      let v = pending.get(id);
      if (!v) {
        if (pending.size >= MAX_PENDING) return;
        v = { day, bot, ip, hits: 0, status: {}, path, at };
        pending.set(id, v);
      }
      v.hits += 1;
      v.status[res.statusCode] = (v.status[res.statusCode] ?? 0) + 1;
      v.path = path;
      v.at = at;
    });
  }
  next();
}

/** Writes the collected visits. Never throws. */
export async function saveCrawlerVisits() {
  if (!pending.size) return 0;
  const visits = [...pending];
  pending.clear();
  try {
    const col = mongoose.connection.db!.collection<{ _id: string }>('crawler_visits');
    if (!indexed) {
      await col.createIndex({ at: 1 }, { expireAfterSeconds: KEEP_SECONDS });
      indexed = true;
    }
    await col.bulkWrite(
      visits.map(([_id, v]) => ({
        updateOne: {
          filter: { _id },
          update: {
            $set: { day: v.day, bot: v.bot, ip: v.ip, path: v.path, at: v.at },
            $inc: { hits: v.hits, ...Object.fromEntries(Object.entries(v.status).map(([code, n]) => [`status.${code}`, n])) },
          },
          upsert: true,
        },
      })),
    );
    return visits.length;
  } catch (err) {
    logger.warn('Crawler visits were not saved', { err: String((err as Error)?.message ?? err) });
    return 0;
  }
}
