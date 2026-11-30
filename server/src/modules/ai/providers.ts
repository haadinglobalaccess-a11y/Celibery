/**
 * Public entry point of the LLM provider layer (implementation in ./llm):
 *  - llm/types.ts        provider-neutral conversation, LLMProvider interface, error classes
 *  - llm/registry.ts     LLMProviderFactory (key → adapter)
 *  - llm/gemini.ts, llm/openai-compatible.ts (OpenAI, OpenRouter, Groq, custom), llm/anthropic.ts
 *  - llm/http.ts         timeouts, safe retry, classification, secret scrubbing
 *  - llm/safe-url.ts     SSRF protection for custom endpoints
 *  - llm/connection.ts   LLMConnectionService (step-by-step connection test)
 * Keys come from the encrypted integration store and are only ever sent to the provider's own endpoint.
 */
import { getProvider } from './llm/registry';
import type { AiProviderKey, ChatRequest, ChatResult, ProviderConfig } from './llm/types';

export * from './llm/types';
export { scrubSecrets } from './llm/http';
export { DEFAULT_MODELS, MODEL_ID_RX, providerMeta, getProvider } from './llm/registry';
export { testConnection, verifyAiCredentials, describeError } from './llm/connection';

export function chat(provider: AiProviderKey, cfg: ProviderConfig, req: ChatRequest): Promise<ChatResult> {
  return getProvider(provider).chat(cfg, req);
}
