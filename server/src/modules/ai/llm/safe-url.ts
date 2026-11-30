/**
 * SSRF protection for admin-supplied LLM endpoints (the custom OpenAI-compatible provider).
 *  - HTTPS only, standard or explicit port, no credentials in the URL, no query/fragment;
 *  - the host must resolve only to public addresses (no loopback, private, link-local, CGNAT,
 *    metadata, multicast or reserved ranges, IPv4 or IPv6) — checked when saving AND before every
 *    call, so a DNS change cannot point a saved endpoint inside the network later;
 *  - redirects are refused by the HTTP helper.
 * Development/test may allow http://localhost explicitly (LLM_ALLOW_LOCAL_ENDPOINTS=1) for local model servers.
 */
import { lookup } from 'node:dns/promises';
import net from 'node:net';

export class UnsafeUrlError extends Error {}

function privateV4(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) return privateV4(ip);
  const v = ip.toLowerCase();
  if (v === '::' || v === '::1') return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
  if (mapped) return privateV4(mapped[1]);
  return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v) || v.startsWith('64:ff9b') || v.startsWith('2001:db8');
}

const allowLocal = () => process.env.LLM_ALLOW_LOCAL_ENDPOINTS === '1' && process.env.NODE_ENV !== 'production';

/** Static checks (no DNS): used by request validation. Returns a normalised base URL without a trailing slash. */
export function normaliseBaseUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new UnsafeUrlError('Enter a full URL such as https://api.example.com/v1');
  }
  const local = allowLocal() && u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !local) throw new UnsafeUrlError('The endpoint must use HTTPS');
  if (u.username || u.password) throw new UnsafeUrlError('Do not put credentials in the URL — use the API key field');
  if (u.search || u.hash) throw new UnsafeUrlError('The base URL must not contain a query string or fragment');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!local) {
    if (net.isIP(host) && isPrivateAddress(host)) throw new UnsafeUrlError('Private, loopback and internal addresses are not allowed');
    if (!net.isIP(host) && (/^(localhost|.*\.localhost|.*\.local|.*\.internal|metadata\.google\.internal)$/i.test(host) || !host.includes('.'))) throw new UnsafeUrlError('Internal host names are not allowed');
  }
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

/** Full check including DNS resolution, right before a request is sent. */
export async function assertPublicEndpoint(raw: string): Promise<string> {
  const base = normaliseBaseUrl(raw);
  const host = new URL(base).hostname.replace(/^\[|\]$/g, '');
  if (allowLocal() && ['localhost', '127.0.0.1'].includes(host)) return base;
  if (net.isIP(host)) return base;
  let addrs: { address: string }[];
  try {
    addrs = await lookup(host, { all: true });
  } catch {
    throw new UnsafeUrlError(`The host ${host} could not be resolved`);
  }
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new UnsafeUrlError(`${host} resolves to a private or internal address — not allowed`);
  return base;
}
