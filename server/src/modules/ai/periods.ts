/**
 * Named reporting periods in Riyadh calendar days (Asia/Riyadh, UTC+3, no DST) — the same day
 * boundaries as the dashboard and reports (admin/reports.service.ts). Pure functions, unit tested.
 */
export const PERIODS = ['today', 'yesterday', 'this_week', 'last_week', 'last_7_days', 'last_30_days', 'this_month', 'last_month', 'this_year', 'last_year', 'custom'] as const;
export type Period = (typeof PERIODS)[number];

const OFFSET = 3 * 3600_000;
const DAY = 86_400_000;

/** Riyadh calendar date parts of an instant. */
function parts(d: Date) {
  const l = new Date(d.getTime() + OFFSET);
  return { y: l.getUTCFullYear(), m: l.getUTCMonth(), d: l.getUTCDate(), dow: l.getUTCDay() };
}
/** 00:00 Riyadh of the given calendar date, as a UTC instant. */
const dayStart = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d) - OFFSET);
const iso = (d: Date) => {
  const p = parts(d);
  return `${p.y}-${String(p.m + 1).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
};
/** Parses YYYY-MM-DD as a Riyadh calendar day. */
export function parseDay(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = dayStart(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export type ResolvedPeriod = {
  period: Period;
  /** First instant (00:00 Riyadh of the first day). */
  from: Date;
  /** Last instant (23:59:59.999 Riyadh of the last day). */
  to: Date;
  /** First and last calendar day, YYYY-MM-DD. */
  fromDay: string;
  toDay: string;
  days: number;
};

function make(period: Period, start: Date, lastDayStart: Date): ResolvedPeriod {
  const to = new Date(lastDayStart.getTime() + DAY - 1);
  return { period, from: start, to, fromDay: iso(start), toDay: iso(lastDayStart), days: Math.round((lastDayStart.getTime() - start.getTime()) / DAY) + 1 };
}

/** Resolves a named period ("this_month" = the 1st to today). Custom ranges are limited to 400 days. */
export function resolvePeriod(period: Period, opts: { from?: string; to?: string; now?: Date } = {}): ResolvedPeriod {
  const now = opts.now ?? new Date();
  const t = parts(now);
  const today = dayStart(t.y, t.m, t.d);
  switch (period) {
    case 'today':
      return make(period, today, today);
    case 'yesterday': {
      const y = new Date(today.getTime() - DAY);
      return make(period, y, y);
    }
    case 'this_week': // Saudi week starts on Sunday
      return make(period, new Date(today.getTime() - t.dow * DAY), today);
    case 'last_week': {
      const start = new Date(today.getTime() - (t.dow + 7) * DAY);
      return make(period, start, new Date(start.getTime() + 6 * DAY));
    }
    case 'last_7_days':
      return make(period, new Date(today.getTime() - 6 * DAY), today);
    case 'last_30_days':
      return make(period, new Date(today.getTime() - 29 * DAY), today);
    case 'this_month':
      return make(period, dayStart(t.y, t.m, 1), today);
    case 'last_month': {
      const start = dayStart(t.y, t.m - 1, 1);
      return make(period, start, new Date(dayStart(t.y, t.m, 1).getTime() - DAY));
    }
    case 'this_year':
      return make(period, dayStart(t.y, 0, 1), today);
    case 'last_year':
      return make(period, dayStart(t.y - 1, 0, 1), dayStart(t.y - 1, 11, 31));
    case 'custom': {
      const from = opts.from ? parseDay(opts.from) : null;
      const to = opts.to ? parseDay(opts.to) : null;
      if (!from || !to) throw new Error('A custom period needs "from" and "to" dates (YYYY-MM-DD)');
      if (from > to) throw new Error('"from" must not be after "to"');
      if (to.getTime() - from.getTime() > 400 * DAY) throw new Error('Custom periods are limited to 400 days');
      return make(period, from, to);
    }
  }
}

/**
 * The period to compare with. Month-to-date compares with the same days of the previous month and
 * year-to-date with the same days of last year (like-for-like); everything else with the equally long
 * period immediately before.
 */
export function previousPeriod(r: ResolvedPeriod): ResolvedPeriod {
  const p = parts(r.from);
  if (r.period === 'this_month') {
    const start = dayStart(p.y, p.m - 1, 1);
    const lastDayOfPrev = new Date(r.from.getTime() - DAY);
    const sameDay = dayStart(p.y, p.m - 1, Math.min(r.days, parts(lastDayOfPrev).d));
    return make('custom', start, sameDay);
  }
  if (r.period === 'this_year') {
    const start = dayStart(p.y - 1, 0, 1);
    return make('custom', start, new Date(start.getTime() + (r.days - 1) * DAY));
  }
  if (r.period === 'last_month') {
    const start = dayStart(p.y, p.m - 1, 1);
    return make('custom', start, new Date(r.from.getTime() - DAY));
  }
  if (r.period === 'last_year') return make('custom', dayStart(p.y - 1, 0, 1), dayStart(p.y - 1, 11, 31));
  const lastPrev = new Date(r.from.getTime() - DAY);
  return make('custom', new Date(lastPrev.getTime() - (r.days - 1) * DAY), lastPrev);
}

/** Percentage change, or null when there is no base to compare with. */
export const pctChange = (current: number, previous: number) => (previous === 0 ? null : Math.round(((current - previous) / previous) * 1000) / 10);
