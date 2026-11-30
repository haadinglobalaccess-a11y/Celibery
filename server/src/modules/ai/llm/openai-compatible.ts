/**
 * OpenAI Chat Completions with tools — used by OpenAI itself and by every OpenAI-compatible API
 * (OpenRouter, Groq, and an admin-configured custom endpoint). One implementation, different base
 * URLs, headers and model-name rules.
 */
import { requestJson } from './http';
import { assertPublicEndpoint } from './safe-url';
import { AiProviderError, DEFAULT_GENERATION, type AiProviderKey, type ChatMessage, type ChatRequest, type ChatResult, type LLMProvider, type ProviderConfig } from './types';

type ToolCallWire = { id: string; type: 'function'; function: { name: string; arguments: string } };

function messages(system: string, list: ChatMessage[]) {
  const out: Record<string, unknown>[] = [{ role: 'system', content: system }];
  for (const m of list) {
    if (m.role === 'user') out.push({ role: 'user', content: m.text });
    else if (m.role === 'assistant') {
      out.push({
        role: 'assistant',
        content: m.text || null,
        ...(m.toolCalls.length ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}),
      });
    } else out.push({ role: 'tool', tool_call_id: m.callId, content: JSON.stringify(m.result) });
  }
  return out;
}

type Options = {
  key: AiProviderKey;
  label: string;
  baseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  docsUrl: string;
  keyHint: string;
  keyRequired?: boolean;
  needsBaseUrl?: boolean;
  /** OpenAI's newer models take max_completion_tokens; most compatible APIs still take max_tokens. */
  tokenParam?: 'max_tokens' | 'max_completion_tokens';
  extraHeaders?: Record<string, string>;
  modelMismatch?: (model: string) => string | null;
  /** Models that only accept the default temperature (OpenAI reasoning models). */
  fixedTemperature?: (model: string) => boolean;
};

export function openAiCompatible(o: Options): LLMProvider {
  async function base(cfg: ProviderConfig) {
    if (!o.needsBaseUrl) return o.baseUrl;
    if (!cfg.baseUrl) throw new AiProviderError(o.key, 'config', null, 'No base URL is configured for this endpoint');
    try {
      return await assertPublicEndpoint(cfg.baseUrl);
    } catch (e) {
      throw new AiProviderError(o.key, 'config', null, (e as Error).message);
    }
  }
  const headers = (cfg: ProviderConfig, json = true) => ({
    ...(json ? { 'Content-Type': 'application/json' } : {}),
    ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
    ...o.extraHeaders,
  });

  return {
    key: o.key,
    label: o.label,
    defaultModel: o.defaultModel,
    suggestedModels: o.suggestedModels,
    keyRequired: o.keyRequired !== false,
    needsBaseUrl: Boolean(o.needsBaseUrl),
    defaultBaseUrl: o.baseUrl,
    docsUrl: o.docsUrl,
    keyHint: o.keyHint,
    modelMismatch: o.modelMismatch,

    async chat(cfg: ProviderConfig, req: ChatRequest): Promise<ChatResult> {
      const url = await base(cfg);
      const model = cfg.model || o.defaultModel;
      if (!model) throw new AiProviderError(o.key, 'config', null, 'No model is configured');
      const g = { ...DEFAULT_GENERATION, ...cfg.generation };
      const json = (await requestJson(
        o.key,
        `${url}/chat/completions`,
        {
          method: 'POST',
          headers: headers(cfg),
          body: JSON.stringify({
            model,
            messages: messages(req.system, req.messages),
            ...(req.tools.length ? { tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) } : {}),
            ...(o.fixedTemperature?.(model) ? {} : { temperature: g.temperature }),
            [o.tokenParam ?? 'max_tokens']: g.maxOutputTokens,
          }),
        },
        { timeoutMs: g.timeoutMs, secret: cfg.apiKey },
      )) as { model?: string; choices?: { message?: { content?: string | null; tool_calls?: ToolCallWire[] }; finish_reason?: string }[]; usage?: { prompt_tokens?: number; completion_tokens?: number }; error?: { message?: string } };
      // Some compatible gateways answer 200 with an error object.
      if (json.error && !json.choices) throw new AiProviderError(o.key, 'bad_request', 200, `${o.key}: ${String(json.error.message ?? 'error').slice(0, 200)}`);
      const msg = json.choices?.[0]?.message ?? {};
      const toolCalls = (msg.tool_calls ?? []).map((c) => {
        let args: Record<string, unknown>;
        try {
          args = JSON.parse(c.function.arguments || '{}') as Record<string, unknown>;
        } catch {
          args = { __invalid: true };
        }
        return { id: c.id, name: c.function.name, args };
      });
      return { text: (msg.content ?? '').trim(), toolCalls, raw: msg, usage: { input: json.usage?.prompt_tokens ?? 0, output: json.usage?.completion_tokens ?? 0 }, model: json.model || model };
    },

    async listModels(cfg: ProviderConfig) {
      const url = await base(cfg);
      try {
        const json = (await requestJson(o.key, `${url}/models`, { headers: headers(cfg, false) }, { timeoutMs: 15_000, secret: cfg.apiKey })) as { data?: { id: string }[] };
        return Array.isArray(json.data) ? json.data.map((m) => m.id).filter(Boolean) : null;
      } catch (e) {
        // Some compatible servers have no model listing; the test request still checks the model.
        if (o.needsBaseUrl && e instanceof AiProviderError && (e.kind === 'model_not_found' || e.kind === 'bad_request')) return null;
        throw e;
      }
    },
  };
}

const notOpenAi = (m: string) => (/^(gemini|claude|models\/|llama|mixtral|deepseek)/i.test(m) ? `"${m}" is not an OpenAI model` : null);

export const openAiProvider = openAiCompatible({
  key: 'openai',
  label: 'OpenAI',
  baseUrl: 'https://api.openai.com/v1',
  defaultModel: 'gpt-4o-mini',
  suggestedModels: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4.1', 'gpt-4o'],
  docsUrl: 'https://platform.openai.com/api-keys',
  keyHint: 'platform.openai.com → API keys. Project and service-account keys both work.',
  tokenParam: 'max_completion_tokens',
  modelMismatch: notOpenAi,
  fixedTemperature: (m) => /^(o\d|gpt-5)/i.test(m),
});

export const openRouterProvider = openAiCompatible({
  key: 'openrouter',
  label: 'OpenRouter',
  baseUrl: 'https://openrouter.ai/api/v1',
  defaultModel: 'openai/gpt-4o-mini',
  suggestedModels: ['openai/gpt-4o-mini', 'google/gemini-2.5-flash', 'meta-llama/llama-3.3-70b-instruct'],
  docsUrl: 'https://openrouter.ai/keys',
  keyHint: 'openrouter.ai → Keys. Model IDs look like provider/model (e.g. openai/gpt-4o-mini).',
  extraHeaders: { 'X-Title': 'CELIBERY' },
  modelMismatch: (m) => (m.includes('/') ? null : `OpenRouter model IDs include the provider, e.g. openai/${m}`),
});

export const groqProvider = openAiCompatible({
  key: 'groq',
  label: 'Groq',
  baseUrl: 'https://api.groq.com/openai/v1',
  defaultModel: 'llama-3.3-70b-versatile',
  suggestedModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
  docsUrl: 'https://console.groq.com/keys',
  keyHint: 'console.groq.com → API Keys. Choose a model that supports tool use.',
  modelMismatch: (m) => (/^(gemini|claude|gpt-)/i.test(m) ? `"${m}" is not served by Groq` : null),
});

export const customProvider = openAiCompatible({
  key: 'custom',
  label: 'Custom OpenAI-compatible API',
  baseUrl: '',
  defaultModel: '',
  suggestedModels: [],
  docsUrl: '',
  keyHint: 'The key issued by your endpoint (leave empty only if the endpoint needs none).',
  keyRequired: false,
  needsBaseUrl: true,
});
