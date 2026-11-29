import { useCallback, useEffect, useState } from 'react';
import { ApiError, get, put } from '../../lib/api';
import { useToast } from '../../state/toast';
import { Card, dt, F } from '../kit';

/**
 * Settings → AI Store Manager (Super Administrator): on/off, primary and fallback provider, daily
 * request limit, provider health and 30-day usage. API keys are managed in the provider cards below
 * this panel (encrypted integration credentials).
 */
type Health = { lastOkAt?: string; lastErrorAt?: string; lastErrorKind?: string; lastError?: string };
type Provider = { key: 'gemini' | 'openai'; ready: boolean; enabled: boolean; configured: boolean; model: string; error: string | null };
type Config = { enabled: boolean; primary: 'gemini' | 'openai'; fallback: '' | 'gemini' | 'openai'; dailyLimitPerUser: number; health: Record<string, Health>; providers: Provider[] };
type Usage = { since: string; totals: Record<string, { requests: number; errors: number; inputTokens: number; outputTokens: number; toolCalls: number }>; conversations: number; cost: string };

const NAMES = { gemini: 'Google Gemini', openai: 'OpenAI' } as const;

export function AiSettingsPanel({ refresh }: { refresh: number }) {
  const toast = useToast();
  const [cfg, setCfg] = useState<Config | null>(null);
  const [draft, setDraft] = useState<Omit<Config, 'health' | 'providers'> | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    get<Config>('/api/admin/ai/config')
      .then((c) => {
        setCfg(c);
        setDraft({ enabled: c.enabled, primary: c.primary, fallback: c.fallback, dailyLimitPerUser: c.dailyLimitPerUser });
      })
      .catch((e) => setErr(e instanceof ApiError ? e.message : String(e)));
    get<Usage>('/api/admin/ai/config/usage').then(setUsage).catch(() => setUsage(null));
  }, []);
  useEffect(load, [load, refresh]);

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setErr('');
    try {
      const c = await put<Config>('/api/admin/ai/config', draft);
      setCfg(c);
      toast('AI settings saved');
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  if (!cfg || !draft) return <Card title="AI Store Manager">{err ? <p className="error">{err}</p> : <p className="muted">Loading…</p>}</Card>;
  return (
    <Card title="AI Store Manager">
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        The assistant answers from live store data through permission-checked tools. Changes it proposes (prices, stock, offers, order status) run only after the staff member confirms them; high-risk ones also need their password.
      </p>
      <div className="form-grid">
        <F label="Status">
          <label className="checkbox">
            <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} /> AI Store Manager enabled
          </label>
        </F>
        <F label="Primary provider">
          <select className="input" value={draft.primary} onChange={(e) => setDraft({ ...draft, primary: e.target.value as Config['primary'], fallback: draft.fallback === e.target.value ? '' : draft.fallback })}>
            <option value="gemini">Google Gemini</option>
            <option value="openai">OpenAI</option>
          </select>
        </F>
        <F label="Fallback provider" hint="Used when the primary key is rejected, out of quota or unreachable">
          <select className="input" value={draft.fallback} onChange={(e) => setDraft({ ...draft, fallback: e.target.value as Config['fallback'] })}>
            <option value="">None</option>
            {(['gemini', 'openai'] as const)
              .filter((p) => p !== draft.primary)
              .map((p) => (
                <option key={p} value={p}>
                  {NAMES[p]}
                </option>
              ))}
          </select>
        </F>
        <F label="Requests per staff member per day" hint="0 = no limit. Each question may use several provider calls.">
          <input className="input" type="number" min={0} max={10000} value={draft.dailyLimitPerUser} onChange={(e) => setDraft({ ...draft, dailyLimitPerUser: Math.max(0, Number(e.target.value) || 0) })} />
        </F>
      </div>
      {err ? <p className="error" role="alert">{err}</p> : null}
      <div className="actions" style={{ marginTop: 12 }}>
        <button type="button" className="btn btn--primary btn--sm" disabled={saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>

      <h3 style={{ marginTop: 24 }}>Provider health</h3>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Provider</th>
              <th>Ready</th>
              <th>Model</th>
              <th>Last successful call</th>
              <th>Last error</th>
            </tr>
          </thead>
          <tbody>
            {cfg.providers.map((p) => {
              const h = cfg.health?.[p.key] ?? {};
              return (
                <tr key={p.key}>
                  <td>{NAMES[p.key]}</td>
                  <td>{p.ready ? 'Yes' : !p.configured ? 'No key saved' : !p.enabled ? 'Switched off' : p.error ?? 'No'}</td>
                  <td className="ltr">{p.model}</td>
                  <td>{h.lastOkAt ? dt(h.lastOkAt) : '—'}</td>
                  <td>{h.lastErrorAt ? `${dt(h.lastErrorAt)} · ${h.lastErrorKind}: ${h.lastError}` : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {usage ? (
        <>
          <h3 style={{ marginTop: 24 }}>Usage since {usage.since}</h3>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Provider</th>
                  <th>Requests</th>
                  <th>Errors</th>
                  <th>Tool calls</th>
                  <th>Input tokens</th>
                  <th>Output tokens</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(usage.totals).map(([k, v]) => (
                  <tr key={k}>
                    <td>{NAMES[k as keyof typeof NAMES] ?? k}</td>
                    <td>{v.requests}</td>
                    <td>{v.errors}</td>
                    <td>{v.toolCalls}</td>
                    <td>{v.inputTokens.toLocaleString('en-US')}</td>
                    <td>{v.outputTokens.toLocaleString('en-US')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ fontSize: 13 }}>
            {usage.conversations} conversations in the last 30 days. {usage.cost}
          </p>
        </>
      ) : null}
    </Card>
  );
}
