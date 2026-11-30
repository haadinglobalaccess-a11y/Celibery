/**
 * The one place LLM provider HTTP calls go through: timeout, a single safe retry for temporary
 * failures, error classification and secret scrubbing. Redirects are refused (a provider never
 * needs them, and following one could send the key to another host).
 */
import { AiProviderError, type AiErrorKind, type AiProviderKey } from './types';

/** Removes anything that looks like a credential (and the exact key, when known) from text that may be shown or stored. */
export function scrubSecrets(s: string, ...secrets: (string | undefined)[]): string {
  let out = s;
  for (const secret of secrets) if (secret && secret.length >= 6) out = out.split(secret).join('[redacted]');
  return out
    .replace(/AIza[A-Za-z0-9_-]{10,}/g, 'AIza…[redacted]')
    .replace(/sk-[A-Za-z0-9_-]{10,}/g, 'sk-…[redacted]')
    .replace(/gsk_[A-Za-z0-9_-]{10,}/g, 'gsk_…[redacted]')
    .replace(/(key|api_key|token)=([^&\s"]+)/gi, '$1=[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]');
}

/** Pulls the provider's own message out of a JSON error body, if there is one. */
function providerMessage(body: string): string {
  try {
    const j = JSON.parse(body) as { error?: { message?: string; code?: string | number; status?: string; type?: string } | string; message?: string };
    if (typeof j.error === 'string') return j.error;
    const e = j.error;
    return [e?.message ?? j.message, e?.status ?? e?.type, typeof e?.code === 'string' ? e.code : undefined].filter(Boolean).join(' · ');
  } catch {
    return body;
  }
}

export function classify(provider: AiProviderKey, status: number, body: string, secret?: string): AiProviderError {
  const text = scrubSecrets(providerMessage(body).replace(/\s+/g, ' '), secret).slice(0, 300);
  const lower = `${text} ${body.slice(0, 2000)}`.toLowerCase();
  let kind: AiErrorKind;
  if (status === 401 || /api_key_invalid|api key not valid|invalid_api_key|incorrect api key|invalid x-api-key|authentication_error|unauthenticated|api key expired|key expired/.test(lower)) kind = 'auth';
  else if (status === 403 || /permission_denied|permission_error|not have access|forbidden/.test(lower)) kind = 'permission';
  else if (/insufficient_quota|quota exceeded|exceeded your current quota|resource_exhausted.*quota|billing|credit balance|insufficient credits|payment required/.test(lower) || status === 402) kind = 'quota';
  else if (status === 429) kind = 'rate_limit';
  else if (status === 404 || /model_not_found|model not found|does not exist|is not found for api version|unknown model|not_found_error|no endpoints found/.test(lower)) kind = 'model_not_found';
  else if (status === 408 || status === 504) kind = 'timeout';
  else if (status >= 500) kind = 'unavailable';
  else kind = 'bad_request';
  return new AiProviderError(provider, kind, status, `${provider} ${status}: ${text || 'no details'}`);
}

const RETRYABLE: AiErrorKind[] = ['rate_limit', 'unavailable', 'network'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * JSON request with one retry (after Retry-After, capped at 3 s, default 0.8 s) for rate limits,
 * 5xx and connection failures. Timeouts are not retried (the caller already waited the full time).
 */
export async function requestJson(
  provider: AiProviderKey,
  url: string,
  init: RequestInit,
  opts: { timeoutMs: number; secret?: string; retries?: number },
): Promise<unknown> {
  const retries = Math.min(opts.retries ?? 1, 2);
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(opts.timeoutMs) });
    } catch (e) {
      const name = (e as Error)?.name;
      const err =
        name === 'TimeoutError' || name === 'AbortError'
          ? new AiProviderError(provider, 'timeout', null, `${provider} did not answer within ${Math.round(opts.timeoutMs / 1000)} s`)
          : new AiProviderError(provider, 'network', null, `${provider} could not be reached (${scrubSecrets(String((e as Error)?.cause ?? (e as Error)?.message ?? e), opts.secret).slice(0, 120)})`);
      if (err.kind === 'network' && attempt < retries) {
        await sleep(800);
        continue;
      }
      throw err;
    }
    const body = await res.text().catch(() => '');
    if (!res.ok) {
      const err = classify(provider, res.status, body, opts.secret);
      if (RETRYABLE.includes(err.kind) && attempt < retries) {
        const after = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(after) && after > 0 ? Math.min(after * 1000, 3000) : 800);
        continue;
      }
      throw err;
    }
    try {
      return body ? JSON.parse(body) : {};
    } catch {
      throw new AiProviderError(provider, 'unavailable', res.status, `${provider} returned an unreadable answer`);
    }
  }
}
