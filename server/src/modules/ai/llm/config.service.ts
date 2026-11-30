/**
 * LLMConfigurationService: provider credentials and settings for the admin "AI providers" screen.
 * Stored in the existing encrypted integration store (one record per provider, single "live" slot),
 * so the Settings → integrations API, key rotation (CREDENTIALS_ENCRYPTION_KEY_PREVIOUS) and
 * `npm run migrate` keep working unchanged.
 *
 *  - the key is encrypted with AES-256-GCM before it is stored, only its mask/fingerprint is kept
 *    in clear, and it is never returned to the browser;
 *  - values are validated (no prefix rules for keys; model and base URL checked) before saving;
 *  - replacing the key of a provider in use is tested first, so a typo cannot stop the assistants;
 *  - enabling a provider requires a successful connection test of exactly the saved values.
 */
import { keyRing, encryptFor, invalidateIntegrations, loadIntegrations, secretContext } from '../../../integrations/credentials';
import { INTEGRATIONS, SINGLE_MODE_SLOT, missingRequired, validateFieldValue, verificationSubject } from '../../../integrations/credentials/definitions';
import { badRequest, notFound, unprocessable } from '../../../lib/errors';
import { decryptSecret, fingerprint, maskSecret } from '../../../lib/secrets';
import { AiConfig, IntegrationCredential, WITH_SECRETS } from '../../../models';
import { testConnection, type ConnectionResult } from './connection';
import { getProvider, providerMeta } from './registry';
import { AI_PROVIDERS, type AiProviderKey } from './types';

const SLOT = SINGLE_MODE_SLOT;
type Field = 'apiKey' | 'model' | 'baseUrl';
const toObj = (x: unknown): Record<string, unknown> => (x instanceof Map ? Object.fromEntries(x) : ((x as Record<string, unknown>) ?? {}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function decrypted(key: AiProviderKey, doc: any): Record<string, string> {
  const m = doc?.modes?.[SLOT] ?? {};
  const out = { ...(toObj(m.values) as Record<string, string>) };
  const ring = keyRing();
  for (const [field, cipher] of Object.entries(toObj(m.secrets) as Record<string, string>)) {
    if (!cipher) continue;
    if (!ring) throw unprocessable('ENCRYPTION_KEY_MISSING', 'CREDENTIALS_ENCRYPTION_KEY is not configured on the server');
    try {
      out[field] = decryptSecret(cipher, ring, secretContext(key, SLOT, field));
    } catch {
      throw unprocessable('CREDENTIALS_UNREADABLE', `The saved ${providerMeta(key).label} key cannot be decrypted with the server's current encryption key — enter it again`);
    }
  }
  return out;
}

const subject = (key: AiProviderKey, values: Record<string, string>) => fingerprint(verificationSubject(key, values));

/** Which assistant uses which provider (shown on the cards; blocks removing a provider in use). */
async function roles() {
  const cfg = await AiConfig.findOne({ key: 'ai' }).select('enabled primary fallback support.enabled support.primary support.fallback').lean();
  const r: Record<string, string[]> = {};
  const add = (k: string | undefined | null, label: string) => {
    if (k) (r[k] ??= []).push(label);
  };
  add(cfg?.primary ?? 'gemini', `Store Manager primary${cfg?.enabled ? '' : ' (assistant off)'}`);
  add(cfg?.fallback, `Store Manager fallback${cfg?.enabled ? '' : ' (assistant off)'}`);
  add(cfg?.support?.primary ?? 'gemini', `Customer Support primary${cfg?.support?.enabled ? '' : ' (assistant off)'}`);
  add(cfg?.support?.fallback, `Customer Support fallback${cfg?.support?.enabled ? '' : ' (assistant off)'}`);
  const live = new Set([...(cfg?.enabled ? [cfg.primary, cfg.fallback] : []), ...(cfg?.support?.enabled ? [cfg.support.primary, cfg.support.fallback] : [])].filter(Boolean) as string[]);
  return { labels: r, live };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function publicView(key: AiProviderKey, doc: any, roleLabels: string[], live: boolean) {
  const m = doc?.modes?.[SLOT] ?? {};
  const values = toObj(m.values) as Record<string, string>;
  const meta = (toObj(m.secretMeta) as Record<string, { masked?: string; fingerprint?: string; updatedAt?: Date }>).apiKey;
  const v = m.verification ?? {};
  const present = { apiKey: Boolean(meta?.fingerprint), model: Boolean(values.model), baseUrl: Boolean(values.baseUrl) };
  const missing = missingRequired(key, present);
  return {
    ...providerMeta(key),
    configured: Boolean(doc) && missing.length === 0,
    missing,
    enabled: Boolean(doc?.enabled),
    apiKey: { set: present.apiKey, masked: meta?.masked ?? '', updatedAt: meta?.updatedAt ?? null },
    model: values.model ?? '',
    effectiveModel: values.model || providerMeta(key).defaultModel,
    baseUrl: values.baseUrl ?? '',
    verification: { status: (v.status as string) ?? 'unverified', message: (v.message as string) ?? '', checkedAt: (v.checkedAt as Date) ?? null },
    usedBy: roleLabels,
    inUse: live,
    updatedAt: doc?.updatedAt ?? null,
    updatedBy: doc?.updatedBy ?? '',
  };
}

export async function listProviders() {
  const docs = await IntegrationCredential.find({ provider: { $in: [...AI_PROVIDERS] } }).lean();
  const r = await roles();
  return AI_PROVIDERS.map((k) => publicView(k, docs.find((d) => d.provider === k), r.labels[k] ?? [], r.live.has(k)));
}

async function view(key: AiProviderKey) {
  const doc = await IntegrationCredential.findOne({ provider: key }).lean();
  const r = await roles();
  return publicView(key, doc, r.labels[key] ?? [], r.live.has(key));
}

/** string = set/replace, null = remove, absent = unchanged. */
export type ProviderInput = Partial<Record<Field, string | null>>;

export async function saveProvider(key: AiProviderKey, input: ProviderInput, actor: string) {
  if (!keyRing()) throw unprocessable('ENCRYPTION_KEY_MISSING', 'CREDENTIALS_ENCRYPTION_KEY is not configured on the server. Ask the developer to set it before storing API keys.');
  const def = INTEGRATIONS[key];
  const errors: Record<string, string[]> = {};
  for (const [field, value] of Object.entries(input)) {
    if (!def.fields.some((f) => f.key === field)) errors[field] = ['Not used by this provider'];
    else if (value) {
      const e = validateFieldValue(key, field, SLOT, value);
      if (e) errors[field] = [e];
    }
  }
  if (Object.keys(errors).length) throw badRequest('VALIDATION_ERROR', 'Some values are invalid', { fieldErrors: errors });

  const doc = await IntegrationCredential.findOne({ provider: key }).select(WITH_SECRETS).lean();
  const current = doc ? decrypted(key, doc) : {};
  const next = { ...current };
  for (const [field, value] of Object.entries(input)) {
    if (value === null || value === '') delete next[field];
    else if (value !== undefined) next[field] = value;
  }
  const changed = subject(key, next) !== subject(key, current);
  const r = await roles();
  const live = Boolean(doc?.enabled) && r.live.has(key);

  // A provider an enabled assistant relies on: test the new values before replacing the working ones.
  let test: ConnectionResult | null = null;
  if (live && changed) {
    if (missingRequired(key, Object.fromEntries(Object.entries(next).map(([k, v]) => [k, Boolean(v)]))).length) throw unprocessable('REQUIRED_CREDENTIAL', 'This provider is in use — switch the assistant to another provider before removing its key or model');
    test = await testConnection(key, next);
    if (!test.ok) throw unprocessable('VERIFICATION_FAILED', `Not saved — the new settings failed the connection test: ${test.steps.find((s) => s.status === 'failed')?.message ?? 'unknown error'}`, { test });
  }

  const set: Record<string, unknown> = { updatedBy: actor, activeMode: SLOT };
  const unset: Record<string, 1> = {};
  for (const [field, value] of Object.entries(input)) {
    if (value === undefined) continue;
    const secret = def.fields.find((f) => f.key === field)?.secret;
    if (secret) {
      if (value) {
        set[`modes.${SLOT}.secrets.${field}`] = encryptFor(key, SLOT, field, value);
        set[`modes.${SLOT}.secretMeta.${field}`] = { masked: maskSecret(value), fingerprint: fingerprint(value), updatedAt: new Date() };
      } else {
        unset[`modes.${SLOT}.secrets.${field}`] = 1;
        unset[`modes.${SLOT}.secretMeta.${field}`] = 1;
      }
    } else if (value) set[`modes.${SLOT}.values.${field}`] = value;
    else unset[`modes.${SLOT}.values.${field}`] = 1;
  }
  if (changed) {
    set[`modes.${SLOT}.verification`] = test
      ? { status: 'ok', message: `Connected — ${test.model} answered in ${test.latencyMs} ms`, checkedAt: new Date(), fingerprint: subject(key, next) }
      : { status: 'unverified', message: 'Saved — run “Test connection”', checkedAt: null, fingerprint: '' };
  }
  await IntegrationCredential.updateOne({ provider: key }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { upsert: true });
  invalidateIntegrations();
  await loadIntegrations(true);
  const fields = Object.keys(input).filter((f) => input[f as Field] !== undefined);
  return { provider: await view(key), test, changedFields: fields };
}

/** Real connection test with the SAVED values (an optional model overrides the saved one for this test only). */
export async function testProvider(key: AiProviderKey, model?: string) {
  const doc = await IntegrationCredential.findOne({ provider: key }).select(WITH_SECRETS).lean();
  if (!doc) throw notFound(`Saved ${providerMeta(key).label} settings`);
  const values = decrypted(key, doc);
  const tested = model ? { ...values, model } : values;
  const result = await testConnection(key, tested);
  // Only a test of exactly the saved values counts for "enable".
  if (!model || model === values.model) {
    const failed = result.steps.find((s) => s.status === 'failed');
    await IntegrationCredential.updateOne(
      { provider: key },
      { $set: { [`modes.${SLOT}.verification`]: { status: result.ok ? 'ok' : 'failed', message: result.ok ? `Connected — ${result.model} answered in ${result.latencyMs} ms` : `${failed?.label}: ${failed?.message}`.slice(0, 480), checkedAt: new Date(), fingerprint: subject(key, values) } } },
    );
    invalidateIntegrations();
  }
  return { result, provider: await view(key) };
}

export async function listProviderModels(key: AiProviderKey) {
  const doc = await IntegrationCredential.findOne({ provider: key }).select(WITH_SECRETS).lean();
  const p = getProvider(key);
  if (!doc) return { models: p.suggestedModels, source: 'suggested' as const };
  const values = decrypted(key, doc);
  const list = await p.listModels({ apiKey: values.apiKey ?? '', baseUrl: values.baseUrl });
  return list ? { models: [...new Set(list)].sort(), source: 'provider' as const } : { models: p.suggestedModels, source: 'suggested' as const };
}

export async function setProviderEnabled(key: AiProviderKey, enabled: boolean, actor: string) {
  const doc = await IntegrationCredential.findOne({ provider: key }).select(WITH_SECRETS).lean();
  if (!doc) throw unprocessable('NOT_CONFIGURED', 'Save the provider settings first');
  if (enabled) {
    const values = decrypted(key, doc);
    const missing = missingRequired(key, Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Boolean(v)])));
    if (missing.length) throw unprocessable('NOT_CONFIGURED', `Missing: ${missing.join(', ')}`);
    const v = doc.modes?.[SLOT]?.verification;
    if (v?.status !== 'ok' || v?.fingerprint !== subject(key, values)) throw unprocessable('NOT_VERIFIED', 'Run “Test connection” successfully with the saved settings before enabling');
  } else if ((await roles()).live.has(key)) {
    throw unprocessable('PROVIDER_IN_USE', `${providerMeta(key).label} is used by an enabled assistant — choose another provider for it first`);
  }
  await IntegrationCredential.updateOne({ provider: key }, { $set: { enabled, activeMode: SLOT, updatedBy: actor } });
  invalidateIntegrations();
  await loadIntegrations(true);
  return view(key);
}

export async function removeProvider(key: AiProviderKey) {
  if ((await roles()).live.has(key)) throw unprocessable('PROVIDER_IN_USE', `${providerMeta(key).label} is used by an enabled assistant — choose another provider for it first`);
  const r = await IntegrationCredential.deleteOne({ provider: key });
  invalidateIntegrations();
  await loadIntegrations(true);
  return { removed: r.deletedCount > 0, provider: await view(key) };
}
