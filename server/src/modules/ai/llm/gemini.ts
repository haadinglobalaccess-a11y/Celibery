/** Google Gemini — generateContent with function declarations (documented REST API, v1beta). */
import { requestJson } from './http';
import { AiProviderError, DEFAULT_GENERATION, type ChatMessage, type ChatRequest, type ChatResult, type JsonSchema, type LLMProvider, type ProviderConfig } from './types';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
type Part = { text?: string; functionCall?: { name: string; args?: Record<string, unknown> }; functionResponse?: { name: string; response: unknown }; thought?: boolean; thoughtSignature?: string };
type Content = { role: 'user' | 'model'; parts: Part[] };

/** "models/gemini-2.5-flash" and "gemini-2.5-flash" are the same model. */
const modelId = (m: string) => m.replace(/^models\//, '');

/** Gemini's schema dialect: upper-case type names, no unsupported keywords. */
function schema(s: JsonSchema): Record<string, unknown> {
  const out: Record<string, unknown> = { type: s.type.toUpperCase() };
  if (s.description) out.description = s.description;
  if (s.enum) out.enum = s.enum;
  if (s.properties) out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, schema(v)]));
  if (s.required?.length) out.required = s.required;
  if (s.items) out.items = schema(s.items);
  return out;
}

function contents(messages: ChatMessage[]): Content[] {
  const out: Content[] = [];
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', parts: [{ text: m.text }] });
    else if (m.role === 'assistant') {
      const raw = m.provider === 'gemini' ? (m.raw as Content | undefined) : undefined;
      if (raw?.parts?.length) out.push({ role: 'model', parts: raw.parts });
      else {
        const parts: Part[] = [];
        if (m.text) parts.push({ text: m.text });
        for (const c of m.toolCalls) parts.push({ functionCall: { name: c.name, args: c.args } });
        if (parts.length) out.push({ role: 'model', parts });
      }
    } else {
      const part: Part = { functionResponse: { name: m.name, response: { result: m.result } } };
      const last = out[out.length - 1];
      // Consecutive tool results answer one model turn: Gemini expects them in one user content.
      if (last && last.role === 'user' && last.parts.every((p) => p.functionResponse)) last.parts.push(part);
      else out.push({ role: 'user', parts: [part] });
    }
  }
  return out;
}

const headers = (cfg: ProviderConfig) => ({ 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey });

export const geminiProvider: LLMProvider = {
  key: 'gemini',
  label: 'Google Gemini',
  defaultModel: 'gemini-2.5-flash',
  suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.5-flash-lite'],
  keyRequired: true,
  needsBaseUrl: false,
  defaultBaseUrl: BASE,
  docsUrl: 'https://ai.google.dev/gemini-api/docs/api-key',
  keyHint: 'Google AI Studio → Get API key. Paste the key exactly as Google shows it.',

  async chat(cfg: ProviderConfig, req: ChatRequest): Promise<ChatResult> {
    const model = modelId(cfg.model || this.defaultModel);
    const g = { ...DEFAULT_GENERATION, ...cfg.generation };
    const body = {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: contents(req.messages),
      ...(req.tools.length ? { tools: [{ functionDeclarations: req.tools.map((t) => ({ name: t.name, description: t.description, parameters: schema(t.parameters) })) }] } : {}),
      generationConfig: { temperature: g.temperature, maxOutputTokens: g.maxOutputTokens },
    };
    const json = (await requestJson('gemini', `${BASE}/models/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: headers(cfg), body: JSON.stringify(body) }, { timeoutMs: g.timeoutMs, secret: cfg.apiKey })) as {
      candidates?: { content?: Content; finishReason?: string }[];
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      promptFeedback?: { blockReason?: string };
    };
    if (json.promptFeedback?.blockReason) throw new AiProviderError('gemini', 'bad_request', 200, `Gemini refused the request (${json.promptFeedback.blockReason})`);
    const content = json.candidates?.[0]?.content ?? { role: 'model' as const, parts: [] };
    const parts = content.parts ?? [];
    const text = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('').trim();
    const toolCalls = parts
      .filter((p) => p.functionCall)
      .map((p, i) => ({ id: `gm_${Date.now().toString(36)}_${i}`, name: p.functionCall!.name, args: (p.functionCall!.args ?? {}) as Record<string, unknown> }));
    return { text, toolCalls, raw: { role: 'model', parts }, usage: { input: json.usageMetadata?.promptTokenCount ?? 0, output: json.usageMetadata?.candidatesTokenCount ?? 0 }, model };
  },

  async listModels(cfg: ProviderConfig) {
    const ids: string[] = [];
    let token = '';
    for (let page = 0; page < 5; page++) {
      const json = (await requestJson('gemini', `${BASE}/models?pageSize=1000${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`, { headers: headers(cfg) }, { timeoutMs: 15_000, secret: cfg.apiKey })) as {
        models?: { name: string; supportedGenerationMethods?: string[] }[];
        nextPageToken?: string;
      };
      for (const m of json.models ?? []) if (!m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent')) ids.push(modelId(m.name));
      if (!json.nextPageToken) break;
      token = json.nextPageToken;
    }
    return ids;
  },

  modelMismatch(model: string) {
    return /^(gpt-|o\d|claude|llama|mixtral|deepseek)/i.test(modelId(model)) ? `"${model}" is not a Google Gemini model` : null;
  },
};
