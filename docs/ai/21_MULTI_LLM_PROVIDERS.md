# 21 — Multi-LLM provider system and the Gemini API key fix

Scope: the AI provider layer used by both assistants (Admin AI Store Manager, storefront Customer
Support). Date: 2026-11-30.

## 1. The Gemini key bug — root cause and fix

**Symptom.** Saving a Gemini API key in Admin → Settings → AI failed with
"Gemini API keys start with AIza", so the assistant could never be switched on with that key.

**Root cause.** `server/src/integrations/credentials/definitions.ts → validateFieldValue()` had
hard-coded format rules:

```ts
if (integration === 'gemini' && field === 'apiKey' && !/^AIza[A-Za-z0-9_-]{20,}$/.test(value)) return 'Gemini API keys start with AIza';
if (integration === 'openai' && field === 'apiKey' && !/^sk-[A-Za-z0-9_-]{20,}$/.test(value)) return 'OpenAI API keys start with sk-';
```

Google issues keys in more than one format (the classic `AIza…` and newer formats, e.g. ones with
a `.`), so a genuine Google-issued key was refused **before it was ever sent to Google**. The same
rule existed for OpenAI. Nothing else in the chain was wrong: the encrypted store, decryption and
the provider call used the saved key correctly once it could be saved.

Secondary issues found and fixed in the same path:

| Issue | Fix |
|---|---|
| "Test connection" only fetched the model metadata — it never proved that a request works | Real 4-step test (§4) |
| Error kinds were only auth / quota / unavailable / bad_request | 10 kinds: auth, permission, quota, rate_limit, model_not_found, timeout, network, unavailable, bad_request, config |
| Fallback switched provider on **any** error, so an invalid primary key was silently hidden | Explicit fallback policy, default "outage only" (§6) |
| Credential values were capped at 400 characters by the generic API | 2 000 (per-field limits still apply, API key 1 000) |
| Secret scrubbing knew only `AIza…` / `sk-…` patterns | Also removes the exact key in use, `gsk_…`, bearer tokens |

**Environment variables vs database.** There are no AI key environment variables and none are read
(`config/env.ts` has none). Keys live only in the encrypted integration store, so there is no
env/database conflict to resolve; this is now documented in `docs/DEPLOYMENT.md`.

**What was not done:** no key format rule replaced the old one. Keys are only checked for obvious
paste mistakes (whitespace, shorter than 8 characters); the provider itself decides validity.
Nothing generates, rewrites or truncates keys — a test asserts the provider receives exactly the
saved value.

## 2. Providers

| Key | Provider | API used | Default model | Base URL |
|---|---|---|---|---|
| `gemini` | Google Gemini | `generateContent` with function declarations (v1beta REST) | gemini-2.5-flash | fixed |
| `openai` | OpenAI | Chat Completions with tools | gpt-4o-mini | fixed |
| `anthropic` | Anthropic Claude | Messages API with tool use (`anthropic-version: 2026-10-21`) | claude-opus-5-5 | fixed |
| `openrouter` | OpenRouter | OpenAI-compatible | openai/gpt-4o-mini | fixed |
| `groq` | Groq | OpenAI-compatible | llama-3.3-70b-versatile | fixed |
| `custom` | Any OpenAI-compatible API | OpenAI-compatible | (admin sets) | admin-supplied HTTPS URL |

All calls use the providers' documented REST APIs over HTTPS (the project already called Gemini and
OpenAI this way; no SDK dependencies were added). Model lists are loaded live from each provider
(`GET …/models`); any model ID can also be typed manually and is checked by the connection test.
Provider-specific details handled by the adapters:

- Gemini: upper-case schema dialect, thought signatures replayed unchanged, `models/` prefix accepted.
- OpenAI: `max_completion_tokens`; reasoning models (`o*`, `gpt-5*`) get no temperature (they reject it).
- Claude: no sampling parameters (current models reject them), thinking blocks replayed unchanged,
  tool results as `tool_result` blocks, `refusal` stop reason reported as a refused request.

**Adding a provider:** add its key to `AI_PROVIDERS` (`llm/types.ts`), an adapter (most new
providers are one `openAiCompatible({...})` call), a registry entry and an `aiDef(...)` line in the
integration definitions. No other code changes: routes, UI cards, health, usage and settings iterate
the registry.

## 3. Architecture

```
server/src/modules/ai/
  providers.ts            public entry point (re-exports the layer, chat())
  engine.ts               callProvider(): provider order, fallback policy, generation settings,
                          health + usage per provider and assistant — every AI request goes here
  llm/
    types.ts              LLMProvider interface, conversation types, error kinds, AI_PROVIDERS
    registry.ts           LLMProviderFactory: getProvider(key), provider metadata, model-ID rule
    gemini.ts             GeminiProvider
    openai-compatible.ts  OpenAIProvider, OpenRouterProvider, GroqProvider, CustomOpenAICompatibleProvider
    anthropic.ts          AnthropicProvider
    http.ts               the only fetch path: timeout, one safe retry, classification, scrubbing
    safe-url.ts           SSRF guard for custom endpoints
    connection.ts         LLMConnectionService: the step-by-step test
    config.service.ts     LLMConfigurationService: save / test / enable / remove / list models
```

Provider-specific API calls exist only in the adapters. The Store Manager and Customer Support
services call `callProvider()`; nothing else talks to a provider.

**Configuration storage.** Keys and per-provider settings are stored in the existing encrypted
integration store (`integrationcredentials`, one record per provider). Assistant-level settings —
primary/fallback per assistant, fallback policy, temperature, max tokens, timeout — are in
`aiconfigs`. Both persist across restarts (verified with a real restart, §8).

**Admin API** (`/api/admin/ai/config/*`, `payments:manage` + password re-confirmation for changes):

| Method | Path | Purpose |
|---|---|---|
| GET | `/providers` | all providers: status, masked key, model, base URL, last test, which assistant uses it |
| PUT | `/providers/:key` | save / replace key, model, base URL (`null` removes a value) |
| POST | `/providers/:key/test` | real connection test of the saved values |
| POST | `/providers/:key/models` | live model list for the saved key |
| POST | `/providers/:key/enable` | enable (requires a passing test of exactly the saved values) / disable |
| DELETE | `/providers/:key` | remove the configuration |
| GET/PUT | `/` | Store Manager: on/off, active + fallback provider, fallback policy, generation settings, limit |
| GET/PUT | `/support` | Customer Support: active + fallback provider, model per provider |

The older `/api/admin/integrations/<provider>/…` routes keep working with the same validation and
the same real test.

## 4. Connection test

`POST /providers/:key/test` runs, in order, and stops at the first failure:

1. **Configuration** — key present (if the provider needs one), model set, model plausible for the
   provider (e.g. a `gpt-…` model on Gemini is refused), custom URL passes the SSRF checks.
2. **API key** — the provider's model listing with the key (accepted / rejected, with the reason).
3. **Model** — the chosen model is in the key's list (when the endpoint has no list: checked in step 4).
4. **Test request** — a minimal generation ("Reply with the single word OK"); latency and the
   provider's actual reply are shown.

Only a passing test of exactly the saved values (fingerprinted) allows "Enable". Changing the key,
model or URL invalidates the previous result. Replacing the key of a provider an enabled assistant
uses runs the test first and keeps the working key if the new one fails.

## 5. Security

| Requirement | Implementation |
|---|---|
| Keys never in frontend responses | Only a mask (`••••••••abcd`) and a fingerprint are returned; tests assert the key never appears in any response |
| Not in browser storage | The key input is a password field, cleared after saving; nothing is written to localStorage |
| Encrypted at rest | AES-256-GCM with `CREDENTIALS_ENCRYPTION_KEY` (outside the database), bound to provider/field context; rotation via `CREDENTIALS_ENCRYPTION_KEY_PREVIOUS` |
| Never logged | Logs carry provider, error kind and HTTP status only; error text is scrubbed of the exact key and known key patterns; audit entries list changed field names only (tested) |
| Access | `payments:manage` (Super Administrator) + recent password/2FA confirmation for every change; customers 403, guests 401 (tested) |
| Input validation | zod schemas on every route; model-ID rule; per-field length limits; unknown fields refused |
| SSRF (custom base URL) | HTTPS only; no credentials, query or fragment; IP literals in private/loopback/link-local/CGNAT/metadata/multicast ranges refused; internal names (`localhost`, `*.local`, `*.internal`, single-label) refused; the host is resolved and every address must be public — checked when saving and again before every request; redirects refused |
| HTTPS for remote providers | All fixed provider URLs are HTTPS; custom endpoints must be HTTPS (plain `http://localhost` only with `LLM_ALLOW_LOCAL_ENDPOINTS=1` outside production) |
| Secrets in error messages | Provider error text is reduced to the provider's message, scrubbed and capped at 300 characters |

## 6. Switching and fallback

- **Switching**: Settings → AI → "Active provider" for each assistant. Takes effect on the next
  request (the integration snapshot is invalidated on save), no code change or redeploy.
- **Fallback**: optional second provider per assistant. Policy (Settings → AI):
  - *Only during a temporary outage* (default): timeout, network failure, provider 5xx, rate limit,
    exhausted quota. A rejected key, missing permission, unknown model or refused request is
    reported to the admin and **not** hidden behind the fallback.
  - *On any error*: the previous behaviour, available on purpose.
- **Retries**: one retry after `Retry-After` (max 3 s, default 0.8 s) for rate limits, 5xx and
  connection failures; timeouts are not retried; never more than one retry per provider call.
- **Which provider served**: stored on every assistant message (`provider`), in provider health
  (last success / last error with kind) and in usage per assistant and provider; fallback use is logged.

## 7. Generation settings

Temperature (0–2, default 0.2), max reply tokens (256–16 384, default 2 048), timeout (10–120 s,
default 45) — Settings → AI, applied to both assistants. Providers that only allow their default
temperature (current Claude models, OpenAI reasoning models) never receive it.

**Streaming is not used.** Both assistants run a tool-calling loop and render the complete answer
with its cards/charts after the tools have run; streaming partial text would not reach the screen
earlier in a useful form. The adapters are request/response only. Adding streaming later is
adapter-local (each `LLMProvider` gets a `stream()` method) and does not affect callers.

## 8. Verification

| Check | Result |
|---|---|
| Server TypeScript, ESLint | clean |
| Client TypeScript, ESLint, production build | clean |
| `server/tests/llm-providers.test.ts` (17) | pass — Gemini key in AIza and non-AIza formats; exact key sent; short key / wrong-family model / unsupported provider refused; invalid key → auth step fails, cannot enable; empty key and missing URL fail at configuration without any call; unknown model fails at model step with the available list; quota, rate limit (one retry), permission, timeout, network classified; Claude and OpenAI-compatible request shapes; SSRF (8 bad URLs + DNS to private address); custom endpoint end to end, redirects refused; Gemini → OpenAI → Claude switching; reload from database; provider in use cannot be removed/disabled; failing replacement key not saved; keys absent from DB plaintext, audit log and all responses; access control |
| `server/tests/ai.test.ts` (14), `support-ai.test.ts` (8) | pass (fallback test updated for the explicit policy + new outage-fallback test) |
| Full server suite | see §10 |
| E2E `ai-store-manager.spec.ts` | Settings → AI shows the six provider cards; a non-AIza Gemini key is saved, shown masked, removed from the page, and the test result renders step by step |
| **Real backend restart** | One database, process A (pid 10932) saved a Gemini key (non-AIza test value), a custom endpoint, primary/fallback, policy, generation settings and a support model override; A was stopped; a **new process** B (pid 26708) read everything back: 10/10 checks passed, including the key decrypting in the new process and never appearing in a response |

**Live provider calls.** No real provider keys are available to the development environment, so no
real request was sent to Gemini, OpenAI, Claude, OpenRouter or Groq during this work (provider HTTP
is mocked with the documented response shapes in tests). The first real verification is the
"Test connection" button in Admin, which performs the full live test with the store's own key.

## 9. Limitations (honest)

- Streaming not implemented (§7).
- The SSRF guard resolves DNS before each request; a DNS answer that changes between that check and
  the connection (rebinding within milliseconds) is not fully excluded. Fixed providers are unaffected.
- The per-provider model lists come from the providers; whether a listed model supports tool calling
  is not reported by every API — the connection test checks plain generation, and the assistants'
  first tool call shows a clear error if a model cannot use tools.
- OpenRouter/Groq/custom model behaviour with tools varies by model; choose models that support tools.

## 10. Final run

Recorded at the end of the change (see the delivery message for the exact numbers of the full
server and E2E runs).

## 11. Rollback

Revert the merge commit. Data stays compatible: existing Gemini/OpenAI records are unchanged (same
store, same fields); the new `aiconfigs` fields have defaults; records for the new providers are
simply ignored by older code.
