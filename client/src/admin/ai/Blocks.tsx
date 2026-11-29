import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAT } from '../i18n';

/** Report blocks produced by the server tools (server/src/modules/ai/tools.ts → Block). */
export type Fmt = 'sar' | 'int' | 'pct' | 'text' | 'date' | 'status';
export type Block =
  | { type: 'kpis'; title?: string; items: { label: string; value: number; format: Fmt; delta?: number | null; note?: string }[] }
  | { type: 'line'; title: string; format: Fmt; series: { label: string; points: { x: string; y: number }[] }[] }
  | { type: 'bar'; title: string; format: Fmt; items: { label: string; value: number }[] }
  | { type: 'table'; title: string; columns: { key: string; label: string; format?: Fmt }[]; rows: Record<string, unknown>[]; link?: string }
  | { type: 'alert'; tone: 'info' | 'warn' | 'danger' | 'success'; title: string; items: string[] };

function useFmt() {
  const { sar, n, d } = useAT();
  return (v: unknown, f?: Fmt) => {
    if (v == null || v === '') return '—';
    switch (f) {
      case 'sar':
        return sar(Number(v));
      case 'int':
        return n(Number(v));
      case 'pct':
        return `${Number(v).toFixed(1)}%`;
      case 'date':
        return d(String(v));
      default:
        return String(v);
    }
  };
}

function Delta({ value }: { value?: number | null }) {
  if (value == null) return null;
  const up = value > 0;
  const flat = value === 0;
  return (
    <span className={`ai-delta ${flat ? '' : up ? 'is-up' : 'is-down'}`} aria-label={`${up ? '+' : ''}${value}%`}>
      {flat ? '±0%' : `${up ? '▲' : '▼'} ${Math.abs(value).toFixed(1)}%`}
    </span>
  );
}

function Kpis({ b }: { b: Extract<Block, { type: 'kpis' }> }) {
  const fmt = useFmt();
  return (
    <section className="ai-block">
      {b.title ? <h4>{b.title}</h4> : null}
      <div className="ai-kpis">
        {b.items.map((k) => (
          <div key={k.label} className="ai-kpi">
            <span className="ai-kpi__label">{k.label}</span>
            <strong className="ai-kpi__value ltr">{fmt(k.value, k.format)}</strong>
            <span className="ai-kpi__meta">
              <Delta value={k.delta} />
              {k.note ? <small>{k.note}</small> : null}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

const PALETTE = ['var(--accent)', '#8a94a6'];

/** Multi-series line chart (SVG): hover shows the values of the nearest point. */
function Line({ b }: { b: Extract<Block, { type: 'line' }> }) {
  const fmt = useFmt();
  const [hover, setHover] = useState<number | null>(null);
  const W = 640;
  const H = 220;
  const P = { l: 8, r: 8, t: 12, b: 24 };
  const len = Math.max(...b.series.map((s) => s.points.length), 1);
  const max = Math.max(1, ...b.series.flatMap((s) => s.points.map((p) => p.y)));
  const x = (i: number) => P.l + (len <= 1 ? 0 : (i / (len - 1)) * (W - P.l - P.r));
  const y = (v: number) => H - P.b - (v / max) * (H - P.t - P.b);
  const first = b.series[0]?.points ?? [];
  const ticks = useMemo(() => (len > 1 ? [0, Math.floor((len - 1) / 2), len - 1] : [0]), [len]);
  return (
    <section className="ai-block">
      <h4>{b.title}</h4>
      <div className="ai-legend">
        {b.series.map((s, i) => (
          <span key={s.label}>
            <i style={{ background: PALETTE[i % PALETTE.length] }} />
            {s.label}
          </span>
        ))}
      </div>
      <div className="ai-chart ltr" onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={b.title} preserveAspectRatio="none">
          {[0.25, 0.5, 0.75, 1].map((f) => (
            <line key={f} x1={P.l} x2={W - P.r} y1={y(max * f)} y2={y(max * f)} className="ai-grid" />
          ))}
          {b.series.map((s, si) => (
            <polyline key={s.label} fill="none" stroke={PALETTE[si % PALETTE.length]} strokeWidth={si === 0 ? 2.5 : 1.75} strokeDasharray={si === 0 ? undefined : '5 4'} points={s.points.map((p, i) => `${x(i)},${y(p.y)}`).join(' ')} vectorEffect="non-scaling-stroke" />
          ))}
          {hover !== null ? <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} className="ai-cursor" /> : null}
          {first.map((_, i) => (
            <rect key={i} x={x(i) - (W / len) / 2} y={0} width={W / len} height={H} fill="transparent" onMouseEnter={() => setHover(i)} onTouchStart={() => setHover(i)} />
          ))}
          {ticks.map((i) => (
            <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? 'start' : i === len - 1 ? 'end' : 'middle'} className="ai-tick">
              {first[i]?.x ?? ''}
            </text>
          ))}
        </svg>
        {hover !== null ? (
          <div className="ai-tip">
            {b.series.map((s, i) => (
              <div key={s.label}>
                <i style={{ background: PALETTE[i % PALETTE.length] }} /> {s.points[hover]?.x ?? ''}: <strong>{fmt(s.points[hover]?.y ?? null, b.format)}</strong>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function Bars({ b }: { b: Extract<Block, { type: 'bar' }> }) {
  const fmt = useFmt();
  const max = Math.max(1, ...b.items.map((i) => i.value));
  return (
    <section className="ai-block">
      <h4>{b.title}</h4>
      <ul className="ai-bars">
        {b.items.map((it) => (
          <li key={it.label}>
            <span className="ai-bars__label" title={it.label}>
              {it.label}
            </span>
            <span className="ai-bars__track">
              <span className="ai-bars__fill" style={{ width: `${Math.max(2, (it.value / max) * 100)}%` }} />
            </span>
            <span className="ai-bars__value ltr">{fmt(it.value, b.format)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Table({ b }: { b: Extract<Block, { type: 'table' }> }) {
  const fmt = useFmt();
  const { lang } = useAT();
  return (
    <section className="ai-block">
      <div className="ai-block__head">
        <h4>{b.title}</h4>
        {b.link ? (
          <Link to={b.link} className="ai-open">
            {lang === 'ar' ? 'فتح ←' : 'Open →'}
          </Link>
        ) : null}
      </div>
      {b.rows.length ? (
        <div className="ai-table-wrap">
          <table className="ai-table">
            <thead>
              <tr>
                {b.columns.map((c) => (
                  <th key={c.key}>{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i}>
                  {b.columns.map((c) => (
                    <td key={c.key} className={c.format === 'sar' || c.format === 'int' ? 'num ltr' : ''}>
                      {c.format === 'status' ? <span className={`ai-status ai-status--${String(r[c.key] ?? '').replace(/\s+/g, '_')}`}>{String(r[c.key] ?? '—')}</span> : fmt(r[c.key], c.format)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="ai-muted">—</p>
      )}
    </section>
  );
}

function Alert({ b }: { b: Extract<Block, { type: 'alert' }> }) {
  return (
    <section className={`ai-block ai-alert ai-alert--${b.tone}`} role={b.tone === 'danger' ? 'alert' : undefined}>
      <h4>{b.title}</h4>
      <ul>
        {b.items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </section>
  );
}

export function Blocks({ blocks }: { blocks: Block[] }) {
  if (!blocks?.length) return null;
  const out: ReactNode[] = blocks.map((b, i) => {
    switch (b.type) {
      case 'kpis':
        return <Kpis key={i} b={b} />;
      case 'line':
        return <Line key={i} b={b} />;
      case 'bar':
        return <Bars key={i} b={b} />;
      case 'table':
        return <Table key={i} b={b} />;
      case 'alert':
        return <Alert key={i} b={b} />;
      default:
        return null;
    }
  });
  return <div className="ai-blocks">{out}</div>;
}
