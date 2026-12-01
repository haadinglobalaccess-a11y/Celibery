import { useCallback, useEffect, useState } from 'react';
import { ApiError, del, get, post, put } from '../../lib/api';
import { useToast } from '../../state/toast';
import { Card, dt } from '../kit';
import './ai.css';

/**
 * Settings → AI → AI providers: one card per LLM provider (Gemini, OpenAI, Claude, OpenRouter,
 * Groq, custom OpenAI-compatible). Keys are typed here once, sent to the server over the session
 * (with password re-confirmation), stored encrypted and only ever shown masked — the browser never
 * receives a saved key and nothing is kept in localStorage.
 */
export type ProviderKey = 'gemini' | 'openai' | 'anthropic' | 'openrouter' | 'groq' | 'custom';
export const PROVIDER_KEYS: ProviderKey[] = ['gemini', 'openai', 'anthropic', 'openrouter', 'groq', 'custom'];
export const PROVIDER_NAMES: Record<ProviderKey, string> = { gemini: 'Google Gemini', openai: 'OpenAI', anthropic: 'Anthropic Claude', openrouter: 'OpenRouter', groq: 'Groq', custom: 'Custom OpenAI-compatible' };

type Provider = {
  key: ProviderKey;
  label: string;
  defaultModel: string;
  suggestedModels: string[];
  keyRequired: boolean;
  needsBaseUrl: boolean;
  docsUrl: string;
  keyHint: string;
  configured: boolean;
  missing: string[];
  enabled: boolean;
  apiKey: { set: boolean; masked: string; updatedAt: string | null };
  model: string;
  effectiveModel: string;
  baseUrl: string;
  verification: { status: 'ok' | 'failed' | 'unverified' | string; message: string; checkedAt: string | null };
  usedBy: string[];
  inUse: boolean;
};
type Step = { step: string; label: string; status: 'ok' | 'failed' | 'skipped' | 'warning'; message: string; ms?: number };
type TestResult = { ok: boolean; model: string; steps: Step[]; latencyMs: number | null; reply: string | null; errorKind: string | null; models: string[] | null; recommendedModel?: string | null };

const errText = (e: unknown) => {
  if (e instanceof ApiError) {
    const fe = (e.details as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors;
    return fe ? Object.values(fe).flat().join(' ') : e.message;
  }
  return String(e);
};

function statusOf(p: Provider): { label: string; cls: string } {
  if (p.enabled && p.verification.status === 'ok') return { label: 'Enabled', cls: 'badge--success' };
  if (p.verification.status === 'failed') return { label: 'Test failed', cls: 'badge--danger' };
  if (p.verification.status === 'ok') return { label: 'Tested — not enabled', cls: 'badge--warning' };
  if (p.configured) return { label: 'Saved — not tested', cls: 'badge--warning' };
  return { label: 'Not configured', cls: '' };
}

const ICON: Record<Step['status'], string> = { ok: '✓', failed: '✕', skipped: '–', warning: '!' };

function Steps({ result, onUse, busy }: { result: TestResult; onUse?: (model: string) => void; busy?: boolean }) {
  return (
    <div className={`ai-test ${result.ok ? 'is-ok' : 'is-failed'}`} role="status">
      <strong>{result.ok ? `Connected — ${result.model} answered in ${result.latencyMs} ms` : 'Connection test failed'}</strong>
      <ol className="ai-steps">
        {result.steps.map((s) => (
          <li key={s.step} className={`ai-step ai-step--${s.status}`}>
            <span className="ai-step__icon" aria-hidden="true">
              {ICON[s.status]}
            </span>
            <span>
              <b>{s.label}</b> {s.message}
              {s.ms != null ? <span className="muted"> · {s.ms} ms</span> : null}
            </span>
          </li>
        ))}
      </ol>
      {!result.ok && result.recommendedModel && onUse ? (
        <button type="button" className="btn btn--primary btn--sm" style={{ marginTop: 8 }} disabled={busy} onClick={() => onUse(result.recommendedModel!)}>
          Use {result.recommendedModel} — save and test
        </button>
      ) : null}
    </div>
  );
}

function ProviderCard({ p, onChanged }: { p: Provider; onChanged: (p: Provider) => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [model, setModel] = useState(p.model);
  const [baseUrl, setBaseUrl] = useState(p.baseUrl);
  const [models, setModels] = useState<{ list: string[]; source: string } | null>(null);
  const [busy, setBusy] = useState<'' | 'save' | 'test' | 'models' | 'enable' | 'remove'>('');
  const [err, setErr] = useState('');
  const [test, setTest] = useState<TestResult | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const st = statusOf(p);
  const dirty = Boolean(apiKey) || model !== p.model || (p.needsBaseUrl && baseUrl !== p.baseUrl);

  useEffect(() => {
    setModel(p.model);
    setBaseUrl(p.baseUrl);
  }, [p.model, p.baseUrl]);

  const run = async <T,>(kind: typeof busy, fn: () => Promise<T>) => {
    setBusy(kind);
    setErr('');
    try {
      return await fn();
    } catch (e) {
      setErr(errText(e));
      const t = (e instanceof ApiError ? (e.details as { test?: TestResult } | undefined)?.test : undefined) ?? null;
      if (t) setTest(t);
      return undefined;
    } finally {
      setBusy('');
    }
  };

  const save = () =>
    run('save', async () => {
      const body: Record<string, string | null> = {};
      if (apiKey) body.apiKey = apiKey;
      if (model !== p.model) body.model = model.trim() || null;
      if (p.needsBaseUrl && baseUrl !== p.baseUrl) body.baseUrl = baseUrl.trim() || null;
      const r = await put<{ provider: Provider; test: TestResult | null }>(`/api/admin/ai/config/providers/${p.key}`, body);
      setApiKey('');
      setShowKey(false);
      onChanged(r.provider);
      if (r.test) setTest(r.test);
      toast(r.test ? `${p.label} updated and tested` : `${p.label} saved — run “Test connection”`);
    });

  const runTest = () =>
    run('test', async () => {
      const r = await post<{ result: TestResult; provider: Provider }>(`/api/admin/ai/config/providers/${p.key}/test`, {});
      setTest(r.result);
      if (r.result.models?.length) setModels({ list: r.result.models, source: 'provider' });
      if (r.provider) onChanged(r.provider);
    });

  /** One click from a failed test: save the model the server found working, then test the saved settings. */
  const switchModel = (m: string) =>
    run('save', async () => {
      const r = await put<{ provider: Provider; test: TestResult | null }>(`/api/admin/ai/config/providers/${p.key}`, { model: m });
      setModel(m);
      onChanged(r.provider);
      let t = r.test;
      if (!t) {
        const tr = await post<{ result: TestResult; provider: Provider }>(`/api/admin/ai/config/providers/${p.key}/test`, {});
        t = tr.result;
        if (tr.provider) onChanged(tr.provider);
      }
      setTest(t);
      toast(t.ok ? `${p.label} now uses ${m}` : `${m} saved — the test still failed`);
    });

  const loadModels = () =>
    run('models', async () => {
      const r = await post<{ models: string[]; source: 'provider' | 'suggested' }>(`/api/admin/ai/config/providers/${p.key}/models`, {});
      setModels({ list: r.models, source: r.source });
    });

  const toggle = () =>
    run('enable', async () => {
      const v = await post<Provider>(`/api/admin/ai/config/providers/${p.key}/enable`, { enabled: !p.enabled });
      onChanged(v);
      toast(v.enabled ? `${p.label} enabled` : `${p.label} disabled`);
    });

  const remove = () =>
    run('remove', async () => {
      const r = await del<{ provider: Provider }>(`/api/admin/ai/config/providers/${p.key}`);
      onChanged(r.provider);
      setConfirmRemove(false);
      setTest(null);
      setApiKey('');
      toast(`${p.label} configuration removed`);
    });

  // Opening the editor of a saved provider loads the models its key can use (no extra click needed).
  useEffect(() => {
    if (open && p.configured && !models) void loadModels();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, p.configured]);

  const listId = `models-${p.key}`;
  const options = models?.list ?? p.suggestedModels;
  return (
    <section className={`a-card ai-provider ${p.inUse ? 'is-active' : ''}`} aria-label={p.label}>
      <div className="ai-provider__head">
        <div>
          <h3 style={{ margin: 0 }}>{p.label}</h3>
          <div className="muted" style={{ fontSize: 12 }}>
            {p.configured ? (
              <>
                Model <span className="ltr">{p.effectiveModel || '—'}</span>
                {p.apiKey.set ? (
                  <>
                    {' '}
                    · key <span className="ltr">{p.apiKey.masked}</span>
                  </>
                ) : null}
              </>
            ) : (
              'No settings saved'
            )}
          </div>
        </div>
        <div className="actions" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {p.inUse ? <span className="badge badge--success">Active</span> : null}
          <span className={`badge ${st.cls}`}>{st.label}</span>
        </div>
      </div>
      {p.usedBy.length ? <p className="muted" style={{ fontSize: 12, margin: '6px 0 0' }}>Selected for: {p.usedBy.join(' · ')}</p> : null}
      {p.verification.message && p.verification.status !== 'unverified' ? (
        <p className={`muted ${p.verification.status === 'failed' ? 'error' : ''}`} style={{ fontSize: 12, margin: '4px 0 0' }}>
          {p.verification.message}
          {p.verification.checkedAt ? ` · ${dt(p.verification.checkedAt)}` : ''}
        </p>
      ) : null}

      <div className="actions" style={{ marginTop: 10, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn--sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? 'Close' : p.configured ? 'Edit' : 'Configure'}
        </button>
        {p.configured ? (
          <button type="button" className="btn btn--ghost btn--sm" disabled={Boolean(busy)} onClick={() => void runTest()}>
            {busy === 'test' ? 'Testing…' : 'Test connection'}
          </button>
        ) : null}
        {p.configured ? (
          <button type="button" className="btn btn--ghost btn--sm" disabled={Boolean(busy) || (!p.enabled && p.verification.status !== 'ok')} onClick={() => void toggle()} title={!p.enabled && p.verification.status !== 'ok' ? 'Run a successful connection test first' : undefined}>
            {busy === 'enable' ? 'Saving…' : p.enabled ? 'Disable' : 'Enable'}
          </button>
        ) : null}
      </div>

      {open ? (
        <div className="form-grid" style={{ marginTop: 12 }}>
          {p.needsBaseUrl ? (
            <label className="field">
              <span>Base URL (HTTPS)</span>
              <input className="input ltr" value={baseUrl} placeholder="https://api.example.com/v1" onChange={(e) => setBaseUrl(e.target.value)} autoComplete="off" spellCheck={false} />
              <small className="muted">Must serve /chat/completions. Private, loopback and internal addresses are refused.</small>
            </label>
          ) : null}
          <label className="field">
            <span>
              API key{p.keyRequired ? '' : ' (optional)'} {p.apiKey.set ? <span className="muted">— saved: {p.apiKey.masked}{p.apiKey.updatedAt ? `, ${dt(p.apiKey.updatedAt)}` : ''}</span> : null}
            </span>
            <span className="ai-key">
              <input
                className="input ltr"
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                placeholder={p.apiKey.set ? 'Enter a new key to replace the saved one' : 'Paste the key exactly as the provider shows it'}
                onChange={(e) => setApiKey(e.target.value)}
                autoComplete="new-password"
                spellCheck={false}
                aria-label={`${p.label} API key`}
              />
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowKey((v) => !v)} aria-pressed={showKey} disabled={!apiKey}>
                {showKey ? 'Hide' : 'Show'}
              </button>
            </span>
            <small className="muted">
              {p.keyHint}{' '}
              {p.docsUrl ? (
                <a href={p.docsUrl} target="_blank" rel="noopener noreferrer">
                  Get a key
                </a>
              ) : null}
            </small>
          </label>
          <label className="field">
            <span>Model — choose from the list</span>
            <span className="ai-key">
              <select className="input ltr" id={listId} value={options.includes(model) ? model : ''} onChange={(e) => setModel(e.target.value)} aria-label={`${p.label} model list`}>
                <option value="">{model && !options.includes(model) ? `Typed below: ${model}` : `— Default (${p.defaultModel || 'none'}) —`}</option>
                {options.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <button type="button" className="btn btn--ghost btn--sm" disabled={Boolean(busy) || !p.configured} onClick={() => void loadModels()} title={p.configured ? 'Load the models this key can use' : 'Save the key first'}>
                {busy === 'models' ? 'Loading…' : 'Reload list'}
              </button>
            </span>
          </label>
          <label className="field">
            <span>…or type any model ID</span>
            <input className="input ltr" value={model} placeholder={p.defaultModel || 'model-id'} onChange={(e) => setModel(e.target.value.trim())} autoComplete="off" spellCheck={false} aria-label={`${p.label} model ID`} />
            <small className="muted">
              {models ? (models.source === 'provider' ? `${models.list.length} models available to this key — pick one or type an ID.` : 'This endpoint has no model list — type the model ID.') : `Empty = ${p.defaultModel || 'required for this provider'}. Type any model ID the provider offers; the test checks it.`}
            </small>
          </label>
          <div className="actions" style={{ flexWrap: 'wrap' }}>
            <button type="button" className="btn btn--primary btn--sm" disabled={Boolean(busy) || !dirty} onClick={() => void save()}>
              {busy === 'save' ? (p.inUse ? 'Testing and saving…' : 'Saving…') : 'Save'}
            </button>
            {p.configured ? (
              confirmRemove ? (
                <>
                  <button type="button" className="btn btn--danger btn--sm" disabled={Boolean(busy)} onClick={() => void remove()}>
                    {busy === 'remove' ? 'Removing…' : 'Confirm remove'}
                  </button>
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfirmRemove(false)}>
                    Keep
                  </button>
                </>
              ) : (
                <button type="button" className="btn btn--ghost btn--sm" disabled={Boolean(busy)} onClick={() => setConfirmRemove(true)}>
                  Remove configuration
                </button>
              )
            ) : null}
          </div>
          {p.inUse ? <p className="muted" style={{ fontSize: 12, margin: 0 }}>This provider is selected for an assistant: new settings are tested before they replace the working ones.</p> : null}
        </div>
      ) : null}

      {err ? (
        <p className="error" role="alert" style={{ marginTop: 10 }}>
          {err}
        </p>
      ) : null}
      {test ? <Steps result={test} busy={Boolean(busy)} onUse={(m) => void switchModel(m)} /> : null}
    </section>
  );
}

export function AiProvidersPanel({ refresh, onChanged }: { refresh: number; onChanged: () => void }) {
  const [list, setList] = useState<Provider[] | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    get<Provider[]>('/api/admin/ai/config/providers')
      .then(setList)
      .catch((e) => setErr(errText(e)));
  }, []);
  useEffect(load, [load, refresh]);
  const active = list?.filter((p) => p.inUse) ?? [];
  return (
    <Card title="AI providers">
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        Add a key for any provider, test it, and enable it. Keys are encrypted on the server (CREDENTIALS_ENCRYPTION_KEY), shown only masked and never sent back to the browser. Choose which provider each assistant uses in the panels above — switching takes effect on the next request, no redeploy.
      </p>
      {active.length ? (
        <p style={{ fontSize: 13 }}>
          <strong>In use now:</strong> {active.map((p) => `${p.label} (${p.effectiveModel})`).join(' · ')}
        </p>
      ) : null}
      {err ? <p className="error">{err}</p> : null}
      {!list ? (
        <p className="muted">Loading…</p>
      ) : (
        <div className="ai-providers">
          {list.map((p) => (
            <ProviderCard
              key={p.key}
              p={p}
              onChanged={(next) => {
                setList((all) => all?.map((x) => (x.key === next.key ? next : x)) ?? null);
                onChanged();
              }}
            />
          ))}
        </div>
      )}
    </Card>
  );
}
