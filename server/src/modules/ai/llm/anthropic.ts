/**
 * Anthropic Claude — Messages API with tool use (documented REST API; the other providers are also
 * called over plain HTTPS, so no SDK is added). Notes for current Claude models:
 *  - sampling parameters (temperature) are not sent: current models reject non-default values;
 *  - thinking blocks in a reply are passed back unchanged on the next turn (kept in `raw`);
 *  - stop_reason "refusal" is reported as a refused request.
 */
import { requestJson } from './http';
import { AiProviderError, DEFAULT_GENERATION, type ChatMessage, type ChatRequest, type ChatResult, type LLMProvider, type ProviderConfig } from './types';

const BASE = 'https://api.anthropic.com/v1';
const VERSION = '2026-10-21';
type Block = { type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown>; [k: string]: unknown };
type Message = { role: 'user' | 'assistant'; content: Block[] };

function toMessages(list: ChatMessage[]): Message[] {
  const out: Message[] = [];
  const push = (role: Message['role'], blocks: Block[]) => {
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };
  for (const m of list) {
    if (m.role === 'user') push('user', [{ type: 'text', text: m.text }]);
    else if (m.role === 'assistant') {
      const raw = m.provider === 'anthropic' && Array.isArray(m.raw) ? (m.raw as Block[]) : null;
      if (raw?.length) push('assistant', raw);
      else {
        const blocks: Block[] = [];
        if (m.text) blocks.push({ type: 'text', text: m.text });
        for (const c of m.toolCalls) blocks.push({ type: 'tool_use', id: c.id, name: c.name, input: c.args });
        if (blocks.length) push('assistant', blocks);
      }
    } else push('user', [{ type: 'tool_result', tool_use_id: m.callId, content: JSON.stringify(m.result) }]);
  }
  return out;
}

const headers = (cfg: ProviderConfig, json = true) => ({ ...(json ? { 'Content-Type': 'application/json' } : {}), 'x-api-key': cfg.apiKey, 'anthropic-version': VERSION });

export const anthropicProvider: LLMProvider = {
  key: 'anthropic',
  label: 'Anthropic Claude',
  defaultModel: 'claude-opus-5-5',
  suggestedModels: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
  keyRequired: true,
  needsBaseUrl: false,
  defaultBaseUrl: BASE,
  docsUrl: 'https://platform.claude.com/settings/keys',
  keyHint: 'Claude Console → API keys.',

  async chat(cfg: ProviderConfig, req: ChatRequest): Promise<ChatResult> {
    const model = cfg.model || this.defaultModel;
    const g = { ...DEFAULT_GENERATION, ...cfg.generation };
    const json = (await requestJson(
      'anthropic',
      `${BASE}/messages`,
      {
        method: 'POST',
        headers: headers(cfg),
        body: JSON.stringify({
          model,
          // Current Claude models think before answering; leave room for that on top of the reply.
          max_tokens: Math.max(g.maxOutputTokens, 8192),
          system: req.system,
          messages: toMessages(req.messages),
          ...(req.tools.length ? { tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) } : {}),
        }),
      },
      { timeoutMs: g.timeoutMs, secret: cfg.apiKey },
    )) as { model?: string; content?: Block[]; stop_reason?: string; usage?: { input_tokens?: number; output_tokens?: number } };
    if (json.stop_reason === 'refusal') throw new AiProviderError('anthropic', 'bad_request', 200, 'Claude declined this request');
    const content = json.content ?? [];
    const text = content
      .filter((b) => b.type === 'text')
      .map((b) => b.text ?? '')
      .join('')
      .trim();
    const toolCalls = content.filter((b) => b.type === 'tool_use').map((b) => ({ id: String(b.id), name: String(b.name), args: (b.input ?? {}) as Record<string, unknown> }));
    return { text, toolCalls, raw: content, usage: { input: json.usage?.input_tokens ?? 0, output: json.usage?.output_tokens ?? 0 }, model: json.model || model };
  },

  async listModels(cfg: ProviderConfig) {
    const ids: string[] = [];
    let after = '';
    for (let page = 0; page < 5; page++) {
      const json = (await requestJson('anthropic', `${BASE}/models?limit=100${after ? `&after_id=${encodeURIComponent(after)}` : ''}`, { headers: headers(cfg, false) }, { timeoutMs: 15_000, secret: cfg.apiKey })) as {
        data?: { id: string }[];
        has_more?: boolean;
        last_id?: string;
      };
      ids.push(...(json.data ?? []).map((m) => m.id));
      if (!json.has_more || !json.last_id) break;
      after = json.last_id;
    }
    return ids;
  },

  modelMismatch(model: string) {
    return /^claude-/i.test(model) ? null : `"${model}" is not an Anthropic Claude model ID (they start with claude-)`;
  },
};
