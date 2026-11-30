import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, get, put } from '../../lib/api';
import { useToast } from '../../state/toast';
import { Card, dt, F } from '../kit';
import { PROVIDER_KEYS, PROVIDER_NAMES, type ProviderKey } from './AiProviders';

/**
 * Settings → AI (Super Administrator): which provider each assistant uses, the fallback policy,
 * generation settings, provider health and 30-day usage. Keys are managed in the "AI providers"
 * cards below (encrypted on the server).
 */
type Health = { lastOkAt?: string; lastErrorAt?: string; lastErrorKind?: string; lastError?: string };
type Provider = { key: ProviderKey; label: string; ready: boolean; enabled: boolean; configured: boolean; model: string; error: string | null };
type Generation = { temperature: number; maxOutputTokens: number; timeoutSeconds: number };
type Config = { enabled: boolean; primary: ProviderKey; fallback: '' | ProviderKey; dailyLimitPerUser: number; fallbackPolicy: 'outage' | 'any_error'; generation: Generation; health: Record<string, Health>; providers: Provider[] };
type Draft = Omit<Config, 'health' | 'providers'>;
type Usage = { since: string; totals: Record<string, { requests: number; errors: number; inputTokens: number; outputTokens: number; toolCalls: number }>; conversations: number; cost: string };

const usageName = (k: string) => (k.startsWith('support:') ? `Customer Support · ${PROVIDER_NAMES[k.slice(8) as ProviderKey] ?? k.slice(8)}` : `Store Manager · ${PROVIDER_NAMES[k as ProviderKey] ?? k}`);
const errText = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

function ProviderSelect({ value, providers, onChange, allowNone, exclude, label }: { value: string; providers: Provider[]; onChange: (v: string) => void; allowNone?: boolean; exclude?: string; label: string }) {
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      {allowNone ? <option value="">None</option> : null}
      {PROVIDER_KEYS.filter((k) => k !== exclude).map((k) => {
        const p = providers.find((x) => x.key === k);
        return (
          <option key={k} value={k}>
            {PROVIDER_NAMES[k]}
            {p?.ready ? ` · ${p.model}` : ' (not ready)'}
          </option>
        );
      })}
    </select>
  );
}

export function AiSettingsPanel({ refresh }: { refresh: number }) {
  const toast = useToast();
  const [cfg, setCfg] = useState<Config | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    get<Config>('/api/admin/ai/config')
      .then((c) => {
        setCfg(c);
        setDraft({ enabled: c.enabled, primary: c.primary, fallback: c.fallback, dailyLimitPerUser: c.dailyLimitPerUser, fallbackPolicy: c.fallbackPolicy, generation: c.generation });
      })
      .catch((e) => setErr(errText(e)));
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
      setErr(errText(e));
    } finally {
      setSaving(false);
    }
  };

  if (!cfg || !draft) return <Card title="AI Store Manager">{err ? <p className="error">{err}</p> : <p className="muted">Loading…</p>}</Card>;
  const gen = (k: keyof Generation, v: number) => setDraft({ ...draft, generation: { ...draft.generation, [k]: v } });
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
        <F label="Active provider">
          <ProviderSelect label="Active provider" value={draft.primary} providers={cfg.providers} onChange={(v) => setDraft({ ...draft, primary: v as ProviderKey, fallback: draft.fallback === v ? '' : draft.fallback })} />
        </F>
        <F label="Fallback provider" hint="Optional second provider">
          <ProviderSelect label="Fallback provider" value={draft.fallback} providers={cfg.providers} allowNone exclude={draft.primary} onChange={(v) => setDraft({ ...draft, fallback: v as Config['fallback'] })} />
        </F>
        <F label="When to use the fallback" hint="Applies to both assistants">
          <select className="input" value={draft.fallbackPolicy} onChange={(e) => setDraft({ ...draft, fallbackPolicy: e.target.value as Config['fallbackPolicy'] })} disabled={!draft.fallback}>
            <option value="outage">Only during a temporary outage (recommended)</option>
            <option value="any_error">On any error, including a rejected key</option>
          </select>
        </F>
        <F label="Requests per staff member per day" hint="0 = no limit. Each question may use several provider calls.">
          <input className="input" type="number" min={0} max={10000} value={draft.dailyLimitPerUser} onChange={(e) => setDraft({ ...draft, dailyLimitPerUser: Math.max(0, Number(e.target.value) || 0) })} />
        </F>
        <F label="Temperature" hint="0 = most consistent, 2 = most varied. Ignored by models that only allow their default.">
          <input className="input" type="number" min={0} max={2} step={0.1} value={draft.generation.temperature} onChange={(e) => gen('temperature', Math.min(2, Math.max(0, Number(e.target.value) || 0)))} />
        </F>
        <F label="Max reply tokens" hint="256–16384">
          <input className="input" type="number" min={256} max={16384} step={256} value={draft.generation.maxOutputTokens} onChange={(e) => gen('maxOutputTokens', Math.min(16384, Math.max(256, Number(e.target.value) || 2048)))} />
        </F>
        <F label="Timeout (seconds)" hint="Per provider request, 10–120">
          <input className="input" type="number" min={10} max={120} value={draft.generation.timeoutSeconds} onChange={(e) => gen('timeoutSeconds', Math.min(120, Math.max(10, Number(e.target.value) || 45)))} />
        </F>
      </div>
      <p className="muted" style={{ fontSize: 12 }}>
        Outage = timeout, network failure, provider error, rate limit or exhausted quota. A rejected key, missing permission or unknown model is shown as an error instead of being hidden behind the fallback. One automatic retry is made for temporary failures; never more.
      </p>
      {err ? (
        <p className="error" role="alert">
          {err}
        </p>
      ) : null}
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
                  <td>{PROVIDER_NAMES[p.key] ?? p.key}</td>
                  <td>{p.ready ? 'Yes' : !p.configured ? 'Not configured' : !p.enabled ? 'Switched off' : (p.error ?? 'No')}</td>
                  <td className="ltr">{p.model || '—'}</td>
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
                  <th>Assistant · provider</th>
                  <th>Requests</th>
                  <th>Errors</th>
                  <th>Tool calls</th>
                  <th>Input tokens</th>
                  <th>Output tokens</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(usage.totals)
                  .filter(([, v]) => v.requests > 0)
                  .map(([k, v]) => (
                    <tr key={k}>
                      <td>{usageName(k)}</td>
                      <td>{v.requests}</td>
                      <td>{v.errors}</td>
                      <td>{v.toolCalls}</td>
                      <td>{v.inputTokens.toLocaleString('en-US')}</td>
                      <td>{v.outputTokens.toLocaleString('en-US')}</td>
                    </tr>
                  ))}
                {!Object.values(usage.totals).some((v) => v.requests > 0) ? (
                  <tr>
                    <td colSpan={6} className="muted">
                      No AI requests in the last 30 days.
                    </td>
                  </tr>
                ) : null}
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

type SupportProvider = { primary: ProviderKey; fallback: '' | ProviderKey; models: Partial<Record<ProviderKey, string>>; providers: Provider[] };

/**
 * Settings → AI → Customer Support assistant: its own provider order and model per provider, kept
 * apart from the Store Manager's. Behaviour (on/off, guests, texts, limits) is in Admin → Customer Support.
 */
export function SupportAiProviderPanel({ refresh }: { refresh: number }) {
  const toast = useToast();
  const [d, setD] = useState<SupportProvider | null>(null);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    get<SupportProvider>('/api/admin/ai/config/support')
      .then(setD)
      .catch((e) => setErr(errText(e)));
  }, [refresh]);
  if (!d) return <Card title="Customer Support assistant">{err ? <p className="error">{err}</p> : <p className="muted">Loading…</p>}</Card>;
  const save = async () => {
    setSaving(true);
    setErr('');
    try {
      setD(await put<SupportProvider>('/api/admin/ai/config/support', { primary: d.primary, fallback: d.fallback, models: d.models }));
      toast('Customer Support AI provider saved');
    } catch (e) {
      setErr(errText(e));
    } finally {
      setSaving(false);
    }
  };
  const used = [d.primary, ...(d.fallback ? [d.fallback] : [])] as ProviderKey[];
  return (
    <Card title="Customer Support assistant (storefront)">
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        Uses the same encrypted keys, with its own provider order and model. It has separate, read-only customer tools — it can never use the Store Manager's tools or see business reports. Switch it on and edit its texts in{' '}
        <Link className="a-link" to="/admin/customer-support">
          Customer Support
        </Link>
        .
      </p>
      <div className="form-grid">
        <F label="Active provider">
          <ProviderSelect label="Customer Support active provider" value={d.primary} providers={d.providers} onChange={(v) => setD({ ...d, primary: v as ProviderKey, fallback: d.fallback === v ? '' : d.fallback })} />
        </F>
        <F label="Fallback provider">
          <ProviderSelect label="Customer Support fallback provider" value={d.fallback} providers={d.providers} allowNone exclude={d.primary} onChange={(v) => setD({ ...d, fallback: v as SupportProvider['fallback'] })} />
        </F>
        {used.map((k) => (
          <F key={k} label={`${PROVIDER_NAMES[k]} model for this assistant`} hint={`Empty = the model saved with the key (${d.providers.find((p) => p.key === k)?.model || '—'})`}>
            <input className="input ltr" value={d.models[k] ?? ''} onChange={(e) => setD({ ...d, models: { ...d.models, [k]: e.target.value.trim() } })} spellCheck={false} />
          </F>
        ))}
      </div>
      {err ? (
        <p className="error" role="alert">
          {err}
        </p>
      ) : null}
      <div className="actions" style={{ marginTop: 12 }}>
        <button type="button" className="btn btn--primary btn--sm" disabled={saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </Card>
  );
}
