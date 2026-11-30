/**
 * Fake LLM provider APIs for tests: answers model listings and minimal generation requests the way
 * each real API does (shapes from the providers' documentation), so the real connection test runs
 * end to end without network access or real keys.
 */
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const MODEL_LISTS = {
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro'],
  openai: ['gpt-4o-mini', 'gpt-4.1'],
  anthropic: ['claude-opus-5-5', 'claude-sonnet-5-5'],
  openrouter: ['openai/gpt-4o-mini', 'google/gemini-2.5-flash'],
  groq: ['llama-3.3-70b-versatile'],
  custom: ['local-model'],
};

/** Responds like the provider for `url`; returns null for URLs it does not know. */
export function providerApi(url: string, method = 'GET'): Response | null {
  if (url.includes('generativelanguage.googleapis.com')) {
    if (url.includes(':generateContent')) return json({ candidates: [{ content: { role: 'model', parts: [{ text: 'OK' }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 1 } });
    if (/\/models\?/.test(url)) return json({ models: MODEL_LISTS.gemini.map((m) => ({ name: `models/${m}`, supportedGenerationMethods: ['generateContent'] })) });
    return json({ name: 'models/gemini-2.5-flash' });
  }
  if (url.includes('api.anthropic.com')) {
    if (url.endsWith('/messages')) return json({ id: 'msg_1', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 1 } });
    return json({ data: MODEL_LISTS.anthropic.map((id) => ({ id })), has_more: false });
  }
  const list = url.includes('openrouter.ai') ? MODEL_LISTS.openrouter : url.includes('api.groq.com') ? MODEL_LISTS.groq : url.includes('api.openai.com') ? MODEL_LISTS.openai : MODEL_LISTS.custom;
  if (url.endsWith('/chat/completions') && method === 'POST') return json({ model: list[0], choices: [{ message: { content: 'OK' } }], usage: { prompt_tokens: 5, completion_tokens: 1 } });
  if (url.endsWith('/models')) return json({ data: list.map((id) => ({ id })) });
  return null;
}
