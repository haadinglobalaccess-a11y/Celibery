/**
 * LLMProviderFactory: the only place that maps a provider key to its adapter. All AI requests in
 * the application go through `getProvider(key).chat(...)` (via modules/ai/engine.ts).
 */
import { anthropicProvider } from './anthropic';
import { geminiProvider } from './gemini';
import { customProvider, groqProvider, openAiProvider, openRouterProvider } from './openai-compatible';
import { AI_PROVIDERS, AiProviderError, isAiProvider, type AiProviderKey, type LLMProvider } from './types';

const REGISTRY: Record<AiProviderKey, LLMProvider> = {
  gemini: geminiProvider,
  openai: openAiProvider,
  anthropic: anthropicProvider,
  openrouter: openRouterProvider,
  groq: groqProvider,
  custom: customProvider,
};

export function getProvider(key: string): LLMProvider {
  if (!isAiProvider(key)) throw new AiProviderError('custom', 'config', null, `Unsupported AI provider "${key}"`);
  return REGISTRY[key];
}

export const DEFAULT_MODELS = Object.fromEntries(AI_PROVIDERS.map((k) => [k, REGISTRY[k].defaultModel])) as Record<AiProviderKey, string>;

/** What the admin UI needs to render a provider card (no secrets). */
export function providerMeta(key: AiProviderKey) {
  const p = REGISTRY[key];
  return { key, label: p.label, defaultModel: p.defaultModel, suggestedModels: p.suggestedModels, keyRequired: p.keyRequired, needsBaseUrl: p.needsBaseUrl, defaultBaseUrl: p.defaultBaseUrl, docsUrl: p.docsUrl, keyHint: p.keyHint };
}

/** Model IDs: letters, digits and . _ : / @ - (OpenRouter uses provider/model; Gemini accepts models/…). */
export const MODEL_ID_RX = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,119}$/;
