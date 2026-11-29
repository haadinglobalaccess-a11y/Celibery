/**
 * AI provider adapters (Google Gemini, OpenAI) behind one interface, over plain HTTPS (no SDKs).
 *
 * The orchestrator (ai.service.ts) speaks a provider-neutral conversation (user / assistant /
 * tool messages) and tool definitions as JSON Schema; each adapter converts them to its API and
 * back. Keys come from the encrypted integration store (integrations/credentials) and are only ever
 * sent to the provider's own endpoint — never logged, never returned in an error.
 *
 * Errors are classified so the orchestrator can fall back to the other provider and the admin sees
 * the real reason: auth (invalid/expired key), quota (rate or billing limit), unavailable (timeout,
 * network, 5xx), bad_request (e.g. unknown model).
 */
import type { CredentialCheck } from '../../integrations/payments/types';

export type AiProviderKey = 'gemini' | 'openai';
export const AI_PROVIDERS: AiProviderKey[] = ['gemini', 'openai'];
export const DEFAULT_MODELS: Record<AiProviderKey, string> = { gemini: 'gemini-2.5-flash', openai: 'gpt-4o-mini' };

/** JSON Schema subset used for tool parameters (object / string / number / integer / boolean / array, enum, description, required). */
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
  /** `raw` keeps the provider's own assistant turn (Gemini thought signatures must be sent back unchanged). */
  | { role: 'assistant'; text: string; toolCalls: ToolCall[]; raw?: unknown; provider?: AiProviderKey }
  | { role: 'tool'; callId: string; name: string; result: unknown };
export type ChatRequest = { system: string; messages: ChatMessage[]; tools: ToolSpec[] };
export type ChatResult = { text: string; toolCalls: ToolCall[]; raw: unknown; usage: { input: number; output: number } };
export type ProviderConfig = { apiKey: string; model?: string };

export type AiErrorKind = 'auth' | 'quota' | 'unavailable' | 'bad_request';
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

export const AI_TIMEOUT_MS = 45_000;

/** Removes anything that looks like a credential from text that may be shown or stored. */
export function scrubSecrets(s: string): string {
  return s
    .replace(/AIza[A-Za-z0-9_-]{10,}/g, 'AIza…[redacted]')
    .replace(/sk-[A-Za-z0-9_-]{10,}/g, 'sk-…[redacted]')
    .replace(/(key|api_key|token)=([^&\s"]+)/gi, '$1=[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]');
}

function classify(provider: AiProviderKey, status: number, body: string): AiProviderError {
  const text = scrubSecrets(body.replace(/\s+/g, ' ')).slice(0, 300);
  const lower = text.toLowerCase();
  let kind: AiErrorKind = 'unavailable';
  if (status === 401 || status === 403 || lower.includes('api_key_invalid') || lower.includes('api key not valid') || lower.includes('invalid_api_key') || lower.includes('incorrect api key') || lower.includes('expired'))
    kind = 'auth';
  else if (status === 429 || lower.includes('resource_exhausted') || lower.includes('insufficient_quota') || lower.includes('quota')) kind = 'quota';
  else if (status >= 400 && status < 500) kind = 'bad_request';
  return new AiProviderError(provider, kind, status, `${provider} ${status}: ${text}`);
}

async function call(provider: AiProviderKey, url: string, init: RequestInit, timeoutMs = AI_TIMEOUT_MS): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    const timeout = (e as Error)?.name === 'TimeoutError';
    throw new AiProviderError(provider, 'unavailable', null, `${provider} ${timeout ? 'did not answer in time' : 'could not be reached'}`);
  }
  const body = await res.text().catch(() => '');
  if (!res.ok) throw classify(provider, res.status, body);
  try {
    return body ? JSON.parse(body) : {};
  } catch {
    throw new AiProviderError(provider, 'unavailable', res.status, `${provider} returned an unreadable answer`);
  }
}

// ---- Google Gemini (generateContent with function declarations) --------------------------------

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
type GeminiPart = { text?: string; functionCall?: { name: string; args?: Record<string, unknown> }; functionResponse?: { name: string; response: unknown }; thought?: boolean; thoughtSignature?: string };
type GeminiContent = { role: 'user' | 'model'; parts: GeminiPart[] };

/** Gemini's schema dialect: upper-case type names, no unsupported keywords. */
function geminiSchema(s: JsonSchema): Record<string, unknown> {
  const out: Record<string, unknown> = { type: s.type.toUpperCase() };
  if (s.description) out.description = s.description;
  if (s.enum) out.enum = s.enum;
  if (s.properties) out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, geminiSchema(v)]));
  if (s.required?.length) out.required = s.required;
  if (s.items) out.items = geminiSchema(s.items);
  return out;
}

function toGeminiContents(messages: ChatMessage[]): GeminiContent[] {
  const out: GeminiContent[] = [];
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', parts: [{ text: m.text }] });
    else if (m.role === 'assistant') {
      const raw = m.provider === 'gemini' ? (m.raw as GeminiContent | undefined) : undefined;
      if (raw?.parts?.length) out.push({ role: 'model', parts: raw.parts });
      else {
        const parts: GeminiPart[] = [];
        if (m.text) parts.push({ text: m.text });
        for (const c of m.toolCalls) parts.push({ functionCall: { name: c.name, args: c.args } });
        if (parts.length) out.push({ role: 'model', parts });
      }
    } else {
      const part: GeminiPart = { functionResponse: { name: m.name, response: { result: m.result } } };
      const last = out[out.length - 1];
      // Consecutive tool results answer one model turn: Gemini expects them in one user content.
      if (last && last.role === 'user' && last.parts.every((p) => p.functionResponse)) last.parts.push(part);
      else out.push({ role: 'user', parts: [part] });
    }
  }
  return out;
}

async function geminiChat(cfg: ProviderConfig, req: ChatRequest): Promise<ChatResult> {
  const model = cfg.model || DEFAULT_MODELS.gemini;
  const body = {
    systemInstruction: { parts: [{ text: req.system }] },
    contents: toGeminiContents(req.messages),
    ...(req.tools.length ? { tools: [{ functionDeclarations: req.tools.map((t) => ({ name: t.name, description: t.description, parameters: geminiSchema(t.parameters) })) }] } : {}),
    generationConfig: { temperature: 0.2, maxOutputTokens: 2048 },
  };
  const json = (await call('gemini', `${GEMINI}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey },
    body: JSON.stringify(body),
  })) as { candidates?: { content?: GeminiContent; finishReason?: string }[]; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number }; promptFeedback?: { blockReason?: string } };
  if (json.promptFeedback?.blockReason) throw new AiProviderError('gemini', 'bad_request', 200, `Gemini refused the request (${json.promptFeedback.blockReason})`);
  const content = json.candidates?.[0]?.content ?? { role: 'model' as const, parts: [] };
  const parts = content.parts ?? [];
  const text = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('').trim();
  const toolCalls = parts
    .filter((p) => p.functionCall)
    .map((p, i) => ({ id: `gm_${Date.now().toString(36)}_${i}`, name: p.functionCall!.name, args: (p.functionCall!.args ?? {}) as Record<string, unknown> }));
  return { text, toolCalls, raw: { role: 'model', parts }, usage: { input: json.usageMetadata?.promptTokenCount ?? 0, output: json.usageMetadata?.candidatesTokenCount ?? 0 } };
}

async function geminiVerify(values: Record<string, string>): Promise<CredentialCheck> {
  const model = values.model || DEFAULT_MODELS.gemini;
  try {
    await call('gemini', `${GEMINI}/models/${encodeURIComponent(model)}`, { headers: { 'x-goog-api-key': values.apiKey ?? '' } }, 15_000);
    return { ok: true, status: 'ok', message: `Gemini accepted the key; model ${model} is available` };
  } catch (e) {
    return { ok: false, status: 'failed', message: verifyMessage(e as AiProviderError, model) };
  }
}

// ---- OpenAI (chat completions with tools) -------------------------------------------------------

const OPENAI = 'https://api.openai.com/v1';
type OpenAiToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };

function toOpenAiMessages(system: string, messages: ChatMessage[]) {
  const out: Record<string, unknown>[] = [{ role: 'system', content: system }];
  for (const m of messages) {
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

async function openAiChat(cfg: ProviderConfig, req: ChatRequest): Promise<ChatResult> {
  const model = cfg.model || DEFAULT_MODELS.openai;
  const json = (await call('openai', `${OPENAI}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({
      model,
      messages: toOpenAiMessages(req.system, req.messages),
      ...(req.tools.length ? { tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) } : {}),
    }),
  })) as { choices?: { message?: { content?: string | null; tool_calls?: OpenAiToolCall[] } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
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
  return { text: (msg.content ?? '').trim(), toolCalls, raw: msg, usage: { input: json.usage?.prompt_tokens ?? 0, output: json.usage?.completion_tokens ?? 0 } };
}

async function openAiVerify(values: Record<string, string>): Promise<CredentialCheck> {
  const model = values.model || DEFAULT_MODELS.openai;
  try {
    await call('openai', `${OPENAI}/models/${encodeURIComponent(model)}`, { headers: { Authorization: `Bearer ${values.apiKey ?? ''}` } }, 15_000);
    return { ok: true, status: 'ok', message: `OpenAI accepted the key; model ${model} is available` };
  } catch (e) {
    return { ok: false, status: 'failed', message: verifyMessage(e as AiProviderError, model) };
  }
}

function verifyMessage(e: AiProviderError, model: string): string {
  if (!(e instanceof AiProviderError)) return 'Could not verify the key — try again';
  if (e.kind === 'auth') return `${e.provider === 'gemini' ? 'Gemini' : 'OpenAI'} rejected the API key (invalid, expired or revoked)`;
  if (e.kind === 'quota') return 'The key is valid but its quota or billing limit is reached';
  if (e.httpStatus === 404 || e.kind === 'bad_request') return `Model "${model}" was not found for this key — check the model name`;
  return `Could not reach ${e.provider === 'gemini' ? 'Gemini' : 'OpenAI'} to verify — try again`;
}

// ---- Public interface ---------------------------------------------------------------------------

export function chat(provider: AiProviderKey, cfg: ProviderConfig, req: ChatRequest): Promise<ChatResult> {
  return provider === 'gemini' ? geminiChat(cfg, req) : openAiChat(cfg, req);
}

export function verifyAiCredentials(provider: AiProviderKey, values: Record<string, string>): Promise<CredentialCheck> {
  return provider === 'gemini' ? geminiVerify(values) : openAiVerify(values);
}

export const isAiProvider = (v: string): v is AiProviderKey => (AI_PROVIDERS as string[]).includes(v);
