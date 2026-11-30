/**
 * Provider-neutral types for every LLM provider (modules/ai/llm). Both assistants (Store Manager,
 * Customer Support) speak this conversation format; each adapter converts it to its own API.
 */

/** Adding a provider: add its key here, an adapter in registry.ts and an integration definition. */
export const AI_PROVIDERS = ['gemini', 'openai', 'anthropic', 'openrouter', 'groq', 'custom'] as const;
export type AiProviderKey = (typeof AI_PROVIDERS)[number];
export const isAiProvider = (v: string): v is AiProviderKey => (AI_PROVIDERS as readonly string[]).includes(v);

/** JSON Schema subset used for tool parameters. */
export type JsonSchema = {
  type: 'object' | 'string' | 'number' | 'integer' | 'boolean' | 'array';
  description?: string;
  enum?: string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
};
export type ToolSpec = { name: string; description: string; parameters: JsonSchema };
export type ToolCall = { id: string; name: string; args: Record<string, unknown> };
export type ChatMessage =
  | { role: 'user'; text: string }
  /** `raw` keeps the provider's own assistant turn (e.g. Gemini thought signatures, Claude thinking blocks) to send back unchanged to the same provider. */
  | { role: 'assistant'; text: string; toolCalls: ToolCall[]; raw?: unknown; provider?: AiProviderKey }
  | { role: 'tool'; callId: string; name: string; result: unknown };
export type ChatRequest = { system: string; messages: ChatMessage[]; tools: ToolSpec[] };
export type ChatResult = { text: string; toolCalls: ToolCall[]; raw: unknown; usage: { input: number; output: number }; model: string };

export type GenerationOptions = { temperature: number; maxOutputTokens: number; timeoutMs: number };
export const DEFAULT_GENERATION: GenerationOptions = { temperature: 0.2, maxOutputTokens: 2048, timeoutMs: 45_000 };

/** Everything an adapter needs for one call. The key is decrypted server-side and only sent to the provider. */
export type ProviderConfig = { apiKey: string; model?: string; baseUrl?: string; generation?: Partial<GenerationOptions> };

/**
 * Error classes, so the admin sees the real reason and the fallback policy can tell a temporary
 * outage (timeout, network, 5xx, rate limit, exhausted quota) from a configuration problem
 * (rejected key, missing permission, unknown model, bad request).
 */
export type AiErrorKind = 'auth' | 'permission' | 'quota' | 'rate_limit' | 'model_not_found' | 'timeout' | 'network' | 'unavailable' | 'bad_request' | 'config';
export const OUTAGE_KINDS: AiErrorKind[] = ['timeout', 'network', 'unavailable', 'rate_limit', 'quota'];

export class AiProviderError extends Error {
  constructor(
    public provider: AiProviderKey,
    public kind: AiErrorKind,
    public httpStatus: number | null,
    message: string,
  ) {
    super(message);
  }
}

export interface LLMProvider {
  key: AiProviderKey;
  label: string;
  defaultModel: string;
  /** Shown in the model picker when the provider's model list cannot be loaded. */
  suggestedModels: string[];
  keyRequired: boolean;
  /** Custom endpoints need an admin-supplied HTTPS base URL. */
  needsBaseUrl: boolean;
  defaultBaseUrl: string;
  docsUrl: string;
  keyHint: string;
  chat(cfg: ProviderConfig, req: ChatRequest): Promise<ChatResult>;
  /** Model IDs the key can use; null when the provider has no listing endpoint. Throws AiProviderError on auth/network errors. */
  listModels(cfg: ProviderConfig): Promise<string[] | null>;
  /** A clear mismatch (e.g. a GPT model on Gemini) → message; otherwise null. */
  modelMismatch?(model: string): string | null;
}
