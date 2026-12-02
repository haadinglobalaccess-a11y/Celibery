/**
 * Shared AI provider engine for BOTH assistants (Admin Store Manager and storefront Customer
 * Support): provider selection with an explicit fallback policy, per-assistant model override,
 * generation settings, provider health and usage accounting. It knows nothing about tools,
 * permissions or data — each assistant passes only its own tool definitions.
 *
 * Every AI request in the application goes through callProvider() → LLM provider registry.
 */
import { AppError } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { integration, loadIntegrations } from '../../integrations/credentials';
import { AiConfig, AiUsage } from '../../models';
import { AI_PROVIDERS, AiProviderError, chat, DEFAULT_GENERATION, DEFAULT_MODELS, describeError, OUTAGE_KINDS, providerMeta, scrubSecrets, type AiProviderKey, type ChatRequest, type ChatResult, type GenerationOptions } from './providers';

export const riyadhDay = (d = new Date()) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);

export type Assistant = 'admin' | 'support';
export type FallbackPolicy = 'outage' | 'any_error';

/** Readiness of each provider: switched on in Settings, key stored, tested and decryptable. Never includes the key. */
export async function providerStatus() {
  await loadIntegrations();
  return AI_PROVIDERS.map((key) => {
    const i = integration(key);
    return {
      key,
      label: providerMeta(key).label,
      ready: i.enabled && i.configured && !i.error,
      enabled: i.enabled,
      configured: i.configured,
      model: i.values.model || DEFAULT_MODELS[key],
      baseUrl: key === 'custom' ? (i.values.baseUrl ?? '') : '',
      error: i.error ?? null,
    };
  });
}

async function recordHealth(provider: AiProviderKey, ok: boolean, err?: AiProviderError) {
  const set = ok
    ? { [`health.${provider}.lastOkAt`]: new Date() }
    : { [`health.${provider}.lastErrorAt`]: new Date(), [`health.${provider}.lastErrorKind`]: err?.kind ?? 'unavailable', [`health.${provider}.lastError`]: scrubSecrets(err?.message ?? 'error').slice(0, 300) };
  await AiConfig.updateOne({ key: 'ai' }, { $set: set }, { upsert: true }).catch(() => undefined);
}

/** Usage per day; the customer-support assistant is counted under "support:<provider>". */
export async function recordUsage(provider: string, r: { requests?: number; errors?: number; input?: number; output?: number; tools?: number }) {
  await AiUsage.updateOne(
    { day: riyadhDay(), provider },
    { $inc: { requests: r.requests ?? 0, errors: r.errors ?? 0, inputTokens: r.input ?? 0, outputTokens: r.output ?? 0, toolCalls: r.tools ?? 0 } },
    { upsert: true },
  ).catch(() => undefined);
}

/** Generation settings and fallback policy (Settings → AI), with safe defaults. */
export async function runtimeSettings(): Promise<{ generation: GenerationOptions; fallbackPolicy: FallbackPolicy }> {
  const doc = await AiConfig.findOne({ key: 'ai' }).select('generation fallbackPolicy').lean();
  const g = doc?.generation;
  return {
    generation: {
      temperature: g?.temperature ?? DEFAULT_GENERATION.temperature,
      maxOutputTokens: g?.maxOutputTokens ?? DEFAULT_GENERATION.maxOutputTokens,
      timeoutMs: (g?.timeoutSeconds ?? DEFAULT_GENERATION.timeoutMs / 1000) * 1000,
    },
    fallbackPolicy: doc?.fallbackPolicy === 'any_error' ? 'any_error' : 'outage',
  };
}

/**
 * Tries the primary, then — only when the fallback policy allows it for this failure — the fallback.
 * `models` overrides the model per provider for this assistant (empty = the model saved with the
 * provider key). The result names the provider that actually answered. Throws a 503 with every
 * provider's reason when none answers.
 */
export async function callProvider(
  order: AiProviderKey[],
  req: ChatRequest,
  /** deadline: epoch ms by which the whole call (fallback included) must be done; each provider gets only the time left. */
  opts: { assistant: Assistant; models?: Partial<Record<AiProviderKey, string>>; deadline?: number },
): Promise<{ provider: AiProviderKey; result: ChatResult; fellBack: boolean }> {
  await loadIntegrations();
  const { generation, fallbackPolicy } = await runtimeSettings();
  const reasons: string[] = [];
  const tag = (p: AiProviderKey) => (opts.assistant === 'support' ? `support:${p}` : p);
  for (const [index, provider] of order.entries()) {
    const last = index === order.length - 1;
    const i = integration(provider);
    if (!i.enabled || !i.configured || i.error) {
      reasons.push(`${providerMeta(provider).label}: ${i.error ? 'stored key cannot be read — enter it again' : !i.configured ? 'not configured' : 'switched off'}`);
      // A provider the admin has not set up or switched off is skipped (that is configuration, not a silent switch).
      continue;
    }
    const left = opts.deadline ? opts.deadline - Date.now() : Infinity;
    if (left < 3000) {
      reasons.push(`${providerMeta(provider).label}: not tried — the reply time budget is used up`);
      break;
    }
    try {
      const model = opts.models?.[provider] || i.values.model || undefined;
      const result = await chat(provider, { apiKey: i.values.apiKey ?? '', model, baseUrl: i.values.baseUrl, generation: { ...generation, timeoutMs: Math.min(generation.timeoutMs, left) } }, req);
      void recordHealth(provider, true);
      void recordUsage(tag(provider), { requests: 1, input: result.usage.input, output: result.usage.output });
      if (index > 0) logger.warn('AI request served by fallback provider', { assistant: opts.assistant, provider, primary: order[0] });
      return { provider, result, fellBack: index > 0 };
    } catch (e) {
      const err = e instanceof AiProviderError ? e : new AiProviderError(provider, 'unavailable', null, String((e as Error)?.message ?? e));
      void recordHealth(provider, false, err);
      void recordUsage(tag(provider), { requests: 1, errors: 1 });
      logger.warn('AI provider call failed', { assistant: opts.assistant, provider, kind: err.kind, status: err.httpStatus });
      reasons.push(`${providerMeta(provider).label}: ${describeError(err, i.values.apiKey).message}`);
      // Under the "outage" policy a configuration problem (rejected key, permission, unknown model,
      // refused request) is reported instead of being hidden behind the fallback provider.
      if (!last && fallbackPolicy === 'outage' && !OUTAGE_KINDS.includes(err.kind)) {
        reasons.push('Fallback not used: it is reserved for temporary outages (Settings → AI → Fallback)');
        break;
      }
    }
  }
  throw new AppError(503, 'AI_PROVIDER_UNAVAILABLE', `The AI provider is not available. ${reasons.join(' · ') || 'No provider is configured.'}`, { reasons });
}
