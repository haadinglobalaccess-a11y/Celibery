/**
 * Integrations whose credentials administrators can manage from Admin → Settings → Payments &
 * integrations. Pure data + validation (no database access) so it can be unit tested.
 *
 * Secret fields are encrypted at rest (see lib/secrets.ts), never returned by the API and only
 * shown masked. Public fields (publishable keys, merchant codes) are stored as plain text.
 */
import { getProvider, MODEL_ID_RX } from '../../modules/ai/llm/registry';
import { normaliseBaseUrl } from '../../modules/ai/llm/safe-url';

export type Mode = 'test' | 'live';
export const MODES: Mode[] = ['test', 'live'];

export type FieldDef = {
  key: string;
  label: string;
  secret: boolean;
  /** Required for the integration to be considered configured. */
  required: boolean;
  hint?: string;
  maxLength?: number;
  /** Allows spaces (e.g. a display name in an email sender address). Line breaks are always refused. */
  allowSpaces?: boolean;
  /** Fixed choices (rendered as a select in the admin). */
  options?: { value: string; label: string }[];
};

export const EMAIL_RX = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

export type IntegrationDef = {
  key: IntegrationKey;
  label: string;
  kind: 'payment' | 'shipping' | 'notification' | 'storage' | 'ai' | 'marketing';
  fields: FieldDef[];
  /** Whether the server can test the credentials against the provider's API. */
  verifiable: boolean;
  /** Whether the platform actually uses these credentials yet (false = stored for future use only). */
  inUse: boolean;
  docsUrl: string;
  /**
   * One set of credentials (stored in the "live" slot) instead of separate test/live sets —
   * for providers that have no test/live distinction (an SMTP server, a WhatsApp number).
   */
  singleMode?: boolean;
  /**
   * Fields whose values a verification result is tied to. Changing any of them resets the
   * verification. Defaults to the secret key (payment gateways).
   */
  verifyFields?: string[];
};

export const INTEGRATION_KEYS = ['moyasar', 'myfatoorah', 'tabby', 'imile', 'smtp', 'resend', 'whatsapp', 's3', 'meta_capi', 'tiktok_events', 'snap_capi', 'gemini', 'openai', 'anthropic', 'openrouter', 'groq', 'custom'] as const;
/** LLM providers (modules/ai/llm): same keys as the AI provider registry. */
export const AI_INTEGRATION_KEYS = ['gemini', 'openai', 'anthropic', 'openrouter', 'groq', 'custom'] as const;
export type IntegrationKey = (typeof INTEGRATION_KEYS)[number];

function aiDef(key: (typeof AI_INTEGRATION_KEYS)[number], label: string, docsUrl: string, keyHint: string, modelHint: string): IntegrationDef {
  return {
    key,
    label: `${label} (AI assistants)`,
    kind: 'ai',
    verifiable: true,
    inUse: true,
    singleMode: true,
    docsUrl,
    verifyFields: ['apiKey', 'model'],
    fields: [
      { key: 'apiKey', label: `${label} API key`, secret: true, required: true, hint: keyHint, maxLength: 1000 },
      { key: 'model', label: 'Model', secret: false, required: false, hint: modelHint, maxLength: 120 },
    ],
  };
}

/** Server-side purchase reporting (modules/tracking/conversions.ts). Not testable without creating an event: use the test event code. */
function conversionsDef(key: 'meta_capi' | 'tiktok_events' | 'snap_capi', label: string, docsUrl: string, tokenHint: string): IntegrationDef {
  return {
    key,
    label,
    kind: 'marketing',
    verifiable: false,
    inUse: true,
    singleMode: true,
    docsUrl,
    verifyFields: ['accessToken'],
    fields: [
      { key: 'accessToken', label: 'Access token', secret: true, required: true, hint: tokenHint, maxLength: 1500 },
      { key: 'testEventCode', label: 'Test event code (only while testing)', secret: false, required: false, hint: 'From the platform’s “Test events” page. Remove it afterwards, or sales are not counted.', maxLength: 60 },
    ],
  };
}

export const INTEGRATIONS: Record<IntegrationKey, IntegrationDef> = {
  moyasar: {
    key: 'moyasar',
    label: 'Moyasar (mada, Visa, Mastercard, Apple Pay, STC Pay)',
    kind: 'payment',
    verifiable: true,
    inUse: true,
    docsUrl: 'https://docs.moyasar.com',
    fields: [
      { key: 'publishableKey', label: 'Publishable key', secret: false, required: false, hint: 'pk_test_… or pk_live_…', maxLength: 200 },
      { key: 'secretKey', label: 'Secret API key', secret: true, required: true, hint: 'sk_test_… or sk_live_…', maxLength: 200 },
      { key: 'webhookSecret', label: 'Webhook shared secret', secret: true, required: false, hint: 'The secret token set on the webhook in the Moyasar dashboard', maxLength: 200 },
    ],
  },
  myfatoorah: {
    key: 'myfatoorah',
    label: 'MyFatoorah (mada, Visa, Mastercard, Apple Pay, STC Pay)',
    kind: 'payment',
    verifiable: true,
    inUse: true,
    docsUrl: 'https://docs.myfatoorah.com/docs/overview',
    verifyFields: ['apiKey', 'country'],
    fields: [
      {
        key: 'apiKey',
        label: 'API token',
        secret: true,
        required: true,
        hint: 'MyFatoorah portal → Integration Settings → API Key (test mode: the token of the demo account, demo.myfatoorah.com)',
        maxLength: 1500,
      },
      {
        key: 'country',
        label: 'Account country',
        secret: false,
        required: true,
        hint: 'Country of the MyFatoorah account — chooses the live API server (test mode always uses apitest.myfatoorah.com)',
        maxLength: 3,
        options: [
          { value: 'SAU', label: 'Saudi Arabia (api-sa.myfatoorah.com)' },
          { value: 'KWT', label: 'Kuwait (api.myfatoorah.com)' },
          { value: 'ARE', label: 'United Arab Emirates (api-ae.myfatoorah.com)' },
          { value: 'QAT', label: 'Qatar (api-qa.myfatoorah.com)' },
          { value: 'BHR', label: 'Bahrain (api.myfatoorah.com)' },
          { value: 'OMN', label: 'Oman (api.myfatoorah.com)' },
          { value: 'JOR', label: 'Jordan (api.myfatoorah.com)' },
          { value: 'EGY', label: 'Egypt (api-eg.myfatoorah.com)' },
        ],
      },
      {
        key: 'webhookSecret',
        label: 'Webhook secret key',
        secret: true,
        required: false,
        hint: 'Portal → Integration Settings → Webhook Settings: enable webhook v2 + "secret key", URL https://<api-domain>/api/webhooks/myfatoorah',
        maxLength: 500,
      },
    ],
  },
  tabby: {
    key: 'tabby',
    label: 'Tabby (buy now, pay later)',
    kind: 'payment',
    verifiable: true,
    inUse: true,
    docsUrl: 'https://docs.tabby.ai',
    fields: [
      { key: 'publicKey', label: 'Public key', secret: false, required: false, hint: 'pk_test_… or pk_…', maxLength: 200 },
      { key: 'secretKey', label: 'Secret key', secret: true, required: true, hint: 'sk_test_… or sk_…', maxLength: 200 },
      { key: 'merchantCode', label: 'Merchant code', secret: false, required: true, hint: 'Supplied by Tabby for the Saudi store', maxLength: 80 },
      { key: 'webhookSecret', label: 'Webhook header secret', secret: true, required: false, hint: 'Value Tabby sends in the X-Celibery-Webhook-Secret header', maxLength: 200 },
    ],
  },
  imile: {
    key: 'imile',
    label: 'I Mile Logistics API',
    kind: 'shipping',
    verifiable: false,
    inUse: false,
    docsUrl: '',
    fields: [
      { key: 'customerId', label: 'Customer / account ID', secret: false, required: true, maxLength: 120 },
      { key: 'apiKey', label: 'API key / secret', secret: true, required: true, maxLength: 400 },
    ],
  },
  smtp: {
    key: 'smtp',
    label: 'Email (SMTP)',
    kind: 'notification',
    verifiable: true,
    inUse: true,
    singleMode: true,
    docsUrl: '',
    verifyFields: ['host', 'port', 'security', 'user', 'pass'],
    fields: [
      { key: 'host', label: 'SMTP host', secret: false, required: true, hint: 'e.g. smtp.office365.com, smtp.gmail.com, smtp.sendgrid.net', maxLength: 253 },
      { key: 'port', label: 'SMTP port', secret: false, required: true, hint: 'Usually 587 (STARTTLS) or 465 (SSL/TLS)', maxLength: 5 },
      {
        key: 'security',
        label: 'SMTP security',
        secret: false,
        required: true,
        options: [
          { value: 'starttls', label: 'STARTTLS (port 587)' },
          { value: 'ssl', label: 'SSL/TLS (port 465)' },
        ],
        maxLength: 10,
      },
      { key: 'user', label: 'SMTP username', secret: false, required: false, hint: 'Usually the mailbox address (or "apikey" for SendGrid)', maxLength: 200 },
      { key: 'pass', label: 'SMTP password / app password', secret: true, required: false, hint: 'For Gmail / Microsoft 365 with 2-step verification use an app password', maxLength: 400 },
      { key: 'fromEmail', label: 'Sender email address (From)', secret: false, required: true, hint: 'The address customers see, e.g. orders@your-domain.com', maxLength: 200 },
      { key: 'fromName', label: 'Sender display name', secret: false, required: false, hint: 'e.g. CELIBERY International', maxLength: 100, allowSpaces: true },
      { key: 'replyTo', label: 'Reply-to email (optional)', secret: false, required: false, hint: 'Where customer replies go, e.g. support@your-domain.com', maxLength: 200 },
    ],
  },
  /**
   * Resend: email over HTTPS. For hosts that block outbound SMTP (Railway's Hobby plan blocks ports
   * 25/465/587). When switched on it is used instead of SMTP.
   */
  resend: {
    key: 'resend',
    label: 'Email (Resend API)',
    kind: 'notification',
    verifiable: true,
    inUse: true,
    singleMode: true,
    docsUrl: 'https://resend.com/docs',
    verifyFields: ['apiKey', 'fromEmail'],
    fields: [
      { key: 'apiKey', label: 'Resend API key', secret: true, required: true, hint: 'Resend → API Keys → Create (starts with re_). "Sending access" is enough.', maxLength: 200 },
      { key: 'fromEmail', label: 'Sender email address (From)', secret: false, required: true, hint: 'An address on a domain verified in Resend → Domains, e.g. orders@celibery.international', maxLength: 200 },
      { key: 'fromName', label: 'Sender display name', secret: false, required: false, hint: 'e.g. CELIBERY International', maxLength: 100, allowSpaces: true },
      { key: 'replyTo', label: 'Reply-to email (optional)', secret: false, required: false, hint: 'Where customer replies go, e.g. support@celibery.international', maxLength: 200 },
    ],
  },
  whatsapp: {
    key: 'whatsapp',
    label: 'WhatsApp Business (Cloud API)',
    kind: 'notification',
    verifiable: true,
    inUse: true,
    singleMode: true,
    docsUrl: 'https://developers.facebook.com/docs/whatsapp/cloud-api',
    verifyFields: ['businessPhoneNumber', 'phoneNumberId', 'accessToken', 'apiVersion'],
    fields: [
      // Not 'required' at storage level so WhatsApp set up before this field existed keeps sending; "Test connection" (needed to switch the channel on) refuses to pass without it.
      { key: 'businessPhoneNumber', label: 'WhatsApp Business phone number', secret: false, required: false, hint: 'Required for Test connection: the number customers receive updates from, international format, e.g. 966500000000', maxLength: 20 },
      { key: 'phoneNumberId', label: 'Phone number ID', secret: false, required: true, hint: 'Meta → WhatsApp Manager → Phone numbers (the numeric ID of the number above)', maxLength: 30 },
      { key: 'wabaId', label: 'WhatsApp Business Account ID (optional)', secret: false, required: false, hint: 'Only for reference / support; sending uses the phone number ID', maxLength: 30 },
      { key: 'accessToken', label: 'Meta access token', secret: true, required: true, hint: 'Permanent system-user token with whatsapp_business_messaging permission', maxLength: 600 },
      { key: 'apiVersion', label: 'Graph API version', secret: false, required: false, hint: 'Default v20.0', maxLength: 8 },
      { key: 'orderTemplate', label: 'Order update template name', secret: false, required: true, hint: 'Approved template with 3 body parameters: name, status text, link', maxLength: 120 },
      { key: 'templateLangAr', label: 'Arabic template language', secret: false, required: false, hint: 'Default: ar', maxLength: 10 },
      { key: 'templateLangEn', label: 'English template language', secret: false, required: false, hint: 'Default: en', maxLength: 10 },
    ],
  },
  /**
   * Access key for the S3-compatible media bucket. Only the key pair is managed here: the
   * endpoint, bucket and public URL stay server settings (S3_ENDPOINT, S3_BUCKET,
   * MEDIA_PUBLIC_BASE_URL) because stored media URLs, deletions and the upload CSP depend on them —
   * changing them at runtime would break existing images. Rotating the key does not.
   */
  s3: {
    key: 's3',
    label: 'Media storage (S3) access key',
    kind: 'storage',
    verifiable: true,
    inUse: true,
    singleMode: true,
    docsUrl: '',
    verifyFields: ['accessKeyId', 'secretAccessKey'],
    fields: [
      { key: 'accessKeyId', label: 'Access key ID', secret: false, required: true, hint: 'Key with write + delete permission on the media bucket only', maxLength: 128 },
      { key: 'secretAccessKey', label: 'Secret access key', secret: true, required: true, maxLength: 128 },
    ],
  },
  meta_capi: conversionsDef('meta_capi', 'Meta Conversions API (Facebook, Instagram)', 'https://developers.facebook.com/docs/marketing-api/conversions-api', 'Meta Events Manager → your pixel → Settings → Conversions API → Generate access token'),
  tiktok_events: conversionsDef('tiktok_events', 'TikTok Events API', 'https://ads.tiktok.com/help/article/events-api', 'TikTok Ads Manager → Events → your pixel → Settings → Events API → Generate access token'),
  snap_capi: conversionsDef('snap_capi', 'Snapchat Conversions API', 'https://developers.snap.com/marketing-api/Conversions-API/UsingTheAPI', 'Snapchat Ads Manager → Business settings → Conversions API tokens'),
  /**
   * LLM providers for the AI assistants (modules/ai/llm). Managed only here — never in source code
   * or .env — so a key can be replaced from the dashboard without a redeploy. Keys are encrypted at
   * rest like every other secret, accepted in whatever format the provider issues (no prefix rules:
   * the connection test asks the provider itself), and only the server ever calls the provider.
   */
  gemini: aiDef('gemini', 'Google Gemini', 'https://ai.google.dev/gemini-api/docs/api-key', 'Google AI Studio → Get API key. Paste it exactly as Google shows it.', 'Default gemini-2.5-flash. Must support function calling.'),
  openai: aiDef('openai', 'OpenAI', 'https://platform.openai.com/api-keys', 'platform.openai.com → API keys (project or service-account key).', 'Default gpt-4o-mini. Must support tool calling.'),
  anthropic: aiDef('anthropic', 'Anthropic Claude', 'https://platform.claude.com/settings/keys', 'Claude Console → API keys.', 'Default claude-opus-5-5.'),
  openrouter: aiDef('openrouter', 'OpenRouter', 'https://openrouter.ai/keys', 'openrouter.ai → Keys.', 'provider/model, e.g. openai/gpt-4o-mini. Must support tool calling.'),
  groq: aiDef('groq', 'Groq', 'https://console.groq.com/keys', 'console.groq.com → API Keys.', 'Default llama-3.3-70b-versatile. Must support tool use.'),
  custom: {
    ...aiDef('custom', 'Custom OpenAI-compatible API', '', 'The key issued by your endpoint (optional if it needs none).', 'Required: the model ID your endpoint serves. Must support tool calling.'),
    verifyFields: ['apiKey', 'model', 'baseUrl'],
    fields: [
      { key: 'baseUrl', label: 'Base URL', secret: false, required: true, hint: 'HTTPS endpoint that serves /chat/completions, e.g. https://api.example.com/v1', maxLength: 300 },
      { key: 'apiKey', label: 'API key', secret: true, required: false, hint: 'The key issued by your endpoint (optional if it needs none).', maxLength: 1000 },
      { key: 'model', label: 'Model', secret: false, required: true, hint: 'The model ID your endpoint serves. Must support tool calling.', maxLength: 120 },
    ],
  },
};

export function isIntegrationKey(v: string): v is IntegrationKey {
  return (INTEGRATION_KEYS as readonly string[]).includes(v);
}

/**
 * Format checks that stop the most damaging mistakes — a live key in the test slot or a test
 * key in the live slot. Returns an error message, or null when the value is acceptable.
 */
export function validateFieldValue(integration: IntegrationKey, field: string, mode: Mode, value: string): string | null {
  const def = INTEGRATIONS[integration].fields.find((f) => f.key === field);
  if (!def) return `Unknown field "${field}"`;
  if (def.allowSpaces ? /[\r\n\t]/.test(value) : /\s/.test(value)) return `${def.label} must not contain ${def.allowSpaces ? 'line breaks' : 'spaces or line breaks'}`;
  if (def.maxLength && value.length > def.maxLength) return `${def.label} is too long`;

  if (integration === 'smtp') {
    if (field === 'host' && !/^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/.test(value))
      return 'SMTP server must be a host name such as smtp.example.com (no https:// and no port)';
    if (field === 'port' && !(/^\d{1,5}$/.test(value) && Number(value) >= 1 && Number(value) <= 65535)) return 'Port must be a number between 1 and 65535';
    if (field === 'security' && !['starttls', 'ssl'].includes(value)) return 'Choose STARTTLS or SSL/TLS';
    if ((field === 'fromEmail' || field === 'replyTo') && !EMAIL_RX.test(value)) return `${def.label} must be a valid email address`;
    if (field === 'fromName' && /[<>"@]/.test(value)) return 'The display name cannot contain < > " or @';
  }
  if (integration === 'resend') {
    if (field === 'apiKey' && !/^re_[A-Za-z0-9_]{8,}$/.test(value)) return 'Resend API keys start with re_';
    if ((field === 'fromEmail' || field === 'replyTo') && !EMAIL_RX.test(value)) return `${def.label} must be a valid email address`;
    if (field === 'fromName' && /[<>"@]/.test(value)) return 'The display name cannot contain < > " or @';
  }
  if ((AI_INTEGRATION_KEYS as readonly string[]).includes(integration)) {
    // No prefix rules: providers change key formats (Google issues more than one). The key is
    // checked by the provider itself in "Test connection"; here only obvious paste mistakes.
    if (field === 'apiKey' && value.length < 8) return 'This is too short to be an API key — paste the full key';
    if (field === 'model') {
      if (!MODEL_ID_RX.test(value)) return 'Model IDs use letters, numbers and . _ : / @ - (e.g. gemini-2.5-flash, gpt-4o-mini, openai/gpt-4o-mini)';
      const mismatch = getProvider(integration).modelMismatch?.(value);
      if (mismatch) return mismatch;
    }
    if (field === 'baseUrl') {
      try {
        normaliseBaseUrl(value);
      } catch (e) {
        return (e as Error).message;
      }
    }
  }
  if (integration === 's3' && field === 'accessKeyId' && !/^[A-Za-z0-9_-]{16,128}$/.test(value)) return 'Access key IDs are 16–128 letters and digits (e.g. AKIA… or a Cloudflare R2 key)';
  if (integration === 'whatsapp') {
    if (field === 'businessPhoneNumber' && !/^\+?\d{8,15}$/.test(value)) return 'Enter the number in international format, digits only, e.g. 966500000000';
    if (field === 'phoneNumberId' && !/^\d{5,30}$/.test(value)) return 'Phone number ID is the numeric ID from Meta (not the phone number itself)';
    if (field === 'wabaId' && !/^\d{5,30}$/.test(value)) return 'The WhatsApp Business Account ID is numeric';
    if (field === 'apiVersion' && !/^v\d{1,2}\.\d$/.test(value)) return 'API versions look like v20.0';
    if (field === 'orderTemplate' && !/^[a-z0-9_]{1,120}$/.test(value)) return 'Template names use lowercase letters, numbers and underscores';
    if ((field === 'templateLangAr' || field === 'templateLangEn') && !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(value)) return 'Language codes look like ar, en or en_US';
  }

  if (integration === 'moyasar' && (field === 'secretKey' || field === 'publishableKey')) {
    const p = field === 'secretKey' ? 'sk' : 'pk';
    const expected = `${p}_${mode}_`;
    if (!value.startsWith(expected)) return `${def.label} for ${mode} mode must start with "${expected}"`;
  }
  if (integration === 'myfatoorah') {
    if (field === 'apiKey' && value.length < 20) return 'This is too short to be a MyFatoorah API token — paste the full token';
    if (field === 'country' && !['SAU', 'KWT', 'ARE', 'QAT', 'BHR', 'OMN', 'JOR', 'EGY'].includes(value)) return 'Choose the country of the MyFatoorah account';
  }
  if (integration === 'tabby' && (field === 'secretKey' || field === 'publicKey')) {
    const p = field === 'secretKey' ? 'sk' : 'pk';
    const isTestKey = value.startsWith(`${p}_test_`);
    if (mode === 'live' && isTestKey) return `${def.label}: a test key cannot be used in live mode`;
    if (mode === 'test' && value.startsWith(`${p}_`) && !isTestKey) return `${def.label}: a live key cannot be used in test mode`;
  }
  return null;
}

/** Infers the mode of legacy environment-variable credentials from the key prefix. */
export function inferModeFromKey(secretKey: string): Mode {
  return /_test_/.test(secretKey) ? 'test' : 'live';
}

/** Splits "Name <address@domain>" (or a bare address) into display name and address. */
export function parseSender(from: string): { name: string; email: string } | null {
  const m = /^\s*(?:"?([^"<>]*?)"?\s*)?<\s*([^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+)\s*>\s*$/.exec(from) ?? /^\s*()([^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+)\s*$/.exec(from);
  return m ? { name: (m[1] ?? '').trim(), email: m[2] } : null;
}

/**
 * Brings values saved in an older shape up to date (SMTP: the combined "from" → fromEmail /
 * fromName; missing security → derived from the port). Used when reading credentials and by
 * `npm run migrate`. Returns the same object when nothing changes.
 */
export function upgradeValues(integration: IntegrationKey, values: Record<string, string>): Record<string, string> {
  if (integration !== 'smtp') return values;
  const out = { ...values };
  if (!out.fromEmail && out.from) {
    const s = parseSender(out.from);
    if (s) {
      out.fromEmail = s.email;
      if (!out.fromName && s.name) out.fromName = s.name;
    }
  }
  delete out.from;
  if (!out.security && out.port) out.security = out.port === '465' ? 'ssl' : 'starttls';
  return out;
}

/** The mode slot a single-mode integration stores its one set of credentials in. */
export const SINGLE_MODE_SLOT: Mode = 'live';

/**
 * Stable digest input for the values a verification result covers: changing any of them makes a
 * previous "connection verified" result stale. Payment gateways keep their original behaviour
 * (the secret key alone) so existing verification results stay valid after upgrading.
 */
export function verificationSubject(integration: IntegrationKey, values: Record<string, string>): string {
  const fields = INTEGRATIONS[integration].verifyFields;
  if (!fields) return values.secretKey ?? values.apiKey ?? '';
  return fields.map((f) => `${f}=${values[f] ?? ''}`).join('\n');
}

export function missingRequired(integration: IntegrationKey, present: Record<string, boolean>): string[] {
  return INTEGRATIONS[integration].fields.filter((f) => f.required && !present[f.key]).map((f) => f.key);
}
