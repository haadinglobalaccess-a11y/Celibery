/**
 * Shared AI provider engine for BOTH assistants (Admin Store Manager and storefront Customer
 * Support): provider selection with fallback, per-assistant model override, provider health and
 * usage accounting. It knows nothing about tools, permissions or data — each assistant passes only
 * its own tool definitions (separate registries, routes and contexts).
 */
import { AppError } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { integration, loadIntegrations } from '../../integrations/credentials';
import { AiConfig, AiUsage } from '../../models';
import { AI_PROVIDERS, AiProviderError, chat, DEFAULT_MODELS, scrubSecrets, type AiProviderKey, type ChatRequest, type ChatResult } from './providers';

export const riyadhDay = (d = new Date()) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);

export type Assistant = 'admin' | 'support';

/** Readiness of each provider: switched on in Settings, key stored, verified and decryptable. */
export async function providerStatus() {
  await loadIntegrations();
  return AI_PROVIDERS.map((key) => {
    const i = integration(key);
    return { key, ready: i.enabled && i.configured && !i.error, enabled: i.enabled, configured: i.configured, model: i.values.model || DEFAULT_MODELS[key], error: i.error ?? null };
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

const WHY: Record<AiProviderError['kind'], string> = {
  auth: 'API key rejected (invalid, expired or revoked) — replace it in Settings → AI',
  quota: 'quota or billing limit reached',
  unavailable: 'provider not reachable or timed out',
  bad_request: 'request refused (check the model name)',
};

/**
 * Tries the providers in order. `models` overrides the model per provider for this assistant (empty =
 * the model saved with the provider key). Throws a 503 listing every provider's reason when none answers.
 */
export async function callProvider(
  order: AiProviderKey[],
  req: ChatRequest,
  opts: { assistant: Assistant; models?: Partial<Record<AiProviderKey, string>> },
): Promise<{ provider: AiProviderKey; result: ChatResult }> {
  await loadIntegrations();
  const reasons: string[] = [];
  const tag = (p: AiProviderKey) => (opts.assistant === 'support' ? `support:${p}` : p);
  for (const provider of order) {
    const i = integration(provider);
    if (!i.enabled || !i.configured || i.error) {
      reasons.push(`${provider}: ${i.error ? 'stored key cannot be read' : !i.configured ? 'no API key saved' : 'switched off'}`);
      continue;
    }
    try {
      const model = opts.models?.[provider] || i.values.model;
      const result = await chat(provider, { apiKey: i.values.apiKey, model }, req);
      void recordHealth(provider, true);
      void recordUsage(tag(provider), { requests: 1, input: result.usage.input, output: result.usage.output });
      return { provider, result };
    } catch (e) {
      const err = e instanceof AiProviderError ? e : new AiProviderError(provider, 'unavailable', null, String((e as Error)?.message ?? e));
      void recordHealth(provider, false, err);
      void recordUsage(tag(provider), { requests: 1, errors: 1 });
      logger.warn('AI provider call failed', { assistant: opts.assistant, provider, kind: err.kind, status: err.httpStatus });
      reasons.push(`${provider}: ${WHY[err.kind]}`);
    }
  }
  throw new AppError(503, 'AI_PROVIDER_UNAVAILABLE', `The AI provider is not available. ${reasons.join(' · ') || 'No provider is configured.'}`, { reasons });
}
