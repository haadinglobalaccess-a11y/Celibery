/**
 * LLMConnectionService: a real, step-by-step connection test against the provider —
 *  1. configuration (key present, endpoint allowed, model name plausible for the provider),
 *  2. the provider accepts the key (model listing / key endpoint),
 *  3. the selected model is available to this key,
 *  4. a minimal generation request succeeds (latency measured, reply shown).
 * Nothing is reported as successful unless the provider actually answered.
 */
import type { CredentialCheck } from '../../../integrations/payments/types';
import { scrubSecrets } from './http';
import { getProvider } from './registry';
import { assertPublicEndpoint } from './safe-url';
import { AiProviderError, type AiErrorKind, type AiProviderKey, type ProviderConfig } from './types';

export type StepStatus = 'ok' | 'failed' | 'skipped' | 'warning';
export type TestStep = { step: 'config' | 'auth' | 'model' | 'request'; label: string; status: StepStatus; message: string; ms?: number };
export type ConnectionResult = { ok: boolean; provider: AiProviderKey; model: string; steps: TestStep[]; latencyMs: number | null; reply: string | null; errorKind: AiErrorKind | null; models: string[] | null };

const REASON: Record<AiErrorKind, string> = {
  auth: 'The provider rejected the API key (invalid, expired or revoked).',
  permission: 'The key is valid but does not have permission for this request or model.',
  quota: 'The key is valid but its quota, credit or billing limit is exhausted.',
  rate_limit: 'The provider is rate-limiting this key right now — try again shortly.',
  model_not_found: 'The model was not found or is not available to this key.',
  timeout: 'The provider did not answer in time.',
  network: 'The provider could not be reached (network or DNS problem).',
  unavailable: 'The provider is temporarily unavailable (server error).',
  bad_request: 'The provider refused the request.',
  config: 'The configuration is incomplete or not allowed.',
};

export function describeError(e: unknown, secret?: string): { kind: AiErrorKind; message: string } {
  if (e instanceof AiProviderError) {
    const detail = scrubSecrets(e.message, secret);
    return { kind: e.kind, message: `${REASON[e.kind]}${e.kind === 'config' ? ` ${detail}` : ` (${detail})`}` };
  }
  return { kind: 'unavailable', message: `Unexpected error: ${scrubSecrets(String((e as Error)?.message ?? e), secret).slice(0, 200)}` };
}

const normalise = (key: AiProviderKey, m: string) => (key === 'gemini' ? m.replace(/^models\//, '') : m);

export async function testConnection(key: AiProviderKey, values: Record<string, string>): Promise<ConnectionResult> {
  const provider = getProvider(key);
  const model = normalise(key, values.model || provider.defaultModel);
  const cfg: ProviderConfig = { apiKey: values.apiKey ?? '', model, baseUrl: values.baseUrl, generation: { temperature: 0, maxOutputTokens: 256, timeoutMs: 30_000 } };
  const steps: TestStep[] = [];
  const result = (extra: Partial<ConnectionResult> = {}): ConnectionResult => ({ ok: !steps.some((s) => s.status === 'failed'), provider: key, model, steps, latencyMs: null, reply: null, errorKind: null, models: null, ...extra });

  // 1. Configuration
  const problems: string[] = [];
  if (provider.keyRequired && !cfg.apiKey) problems.push('No API key is saved.');
  if (!model) problems.push('No model is selected.');
  const mismatch = model ? provider.modelMismatch?.(model) : null;
  if (mismatch) problems.push(mismatch);
  if (provider.needsBaseUrl) {
    if (!cfg.baseUrl) problems.push('No base URL is saved.');
    else
      try {
        cfg.baseUrl = await assertPublicEndpoint(cfg.baseUrl);
      } catch (e) {
        problems.push((e as Error).message);
      }
  }
  steps.push({ step: 'config', label: 'Configuration', status: problems.length ? 'failed' : 'ok', message: problems.length ? problems.join(' ') : `${provider.label}, model ${model}` });
  if (problems.length) return result({ errorKind: 'config' });

  // 2. Key accepted + 3. model available
  let models: string[] | null;
  let t = Date.now();
  try {
    models = await provider.listModels(cfg);
    steps.push({ step: 'auth', label: 'API key', status: models ? 'ok' : 'skipped', message: models ? `Accepted by ${provider.label} (${models.length} models available)` : 'This endpoint has no model list — the key is checked by the test request below', ms: Date.now() - t });
  } catch (e) {
    const d = describeError(e, cfg.apiKey);
    steps.push({ step: 'auth', label: 'API key', status: 'failed', message: d.message, ms: Date.now() - t });
    return result({ errorKind: d.kind });
  }
  if (models) {
    const available = models.map((m) => normalise(key, m)).includes(model);
    steps.push({
      step: 'model',
      label: 'Model',
      status: available ? 'ok' : 'failed',
      message: available ? `${model} is available` : `${model} is not available to this key. Pick one from the list (e.g. ${models.slice(0, 3).join(', ') || 'none returned'}).`,
    });
    if (!available) return result({ errorKind: 'model_not_found', models });
  } else steps.push({ step: 'model', label: 'Model', status: 'skipped', message: 'Checked by the test request below' });

  // 4. Minimal request
  t = Date.now();
  try {
    const r = await provider.chat(cfg, { system: 'You are a connection test. Reply with the single word OK.', messages: [{ role: 'user', text: 'ping' }], tools: [] });
    const latencyMs = Date.now() - t;
    const reply = r.text.slice(0, 120) || '(empty reply)';
    steps.push({ step: 'request', label: 'Test request', status: 'ok', message: `Answered in ${latencyMs} ms by ${r.model}: “${reply}”`, ms: latencyMs });
    return result({ latencyMs, reply, models });
  } catch (e) {
    const d = describeError(e, cfg.apiKey);
    steps.push({ step: 'request', label: 'Test request', status: 'failed', message: d.message, ms: Date.now() - t });
    return result({ errorKind: d.kind, models });
  }
}

/** Integration-store verifier (Settings → "Test connection"): the full test, summarised. */
export async function verifyAiCredentials(key: AiProviderKey, values: Record<string, string>): Promise<CredentialCheck> {
  const r = await testConnection(key, values);
  const failed = r.steps.find((s) => s.status === 'failed');
  if (failed) return { ok: false, status: 'failed', message: `${failed.label}: ${failed.message}`.slice(0, 480) };
  return { ok: true, status: 'ok', message: `Connected — ${r.model} answered in ${r.latencyMs} ms`.slice(0, 480) };
}
