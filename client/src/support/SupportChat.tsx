import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Price } from '../components/ui';
import { useI18n } from '../i18n/I18n';
import { ApiError, post } from '../lib/api';
import { cloudinaryAt } from '../lib/media';
import type { PublicSettings } from '../lib/types';
import { useSpeechInput, useSpeechOutput, VOICE_LANGS } from '../lib/voice';
import { useAuth } from '../state/auth';
import { useMoney } from '../state/currency';
import { S, statusLabel, type Lang } from './strings';
import './support.css';

/**
 * Storefront AI Customer Support (server: /api/support-ai/*, modules/support-ai). The browser only
 * holds an opaque conversation token; who the customer is comes from the session cookie on the
 * server, never from anything this component sends.
 */
type Cfg = NonNullable<PublicSettings['supportChat']>;
type ProductCard = { slug: string; name: string; image: string; price: number; compareAt: number | null; available: boolean; lowStock: boolean; url: string; highlights: string[] };
type Block =
  | { type: 'products'; items: ProductCard[] }
  | { type: 'order'; orderNumber: string; status: string; paymentStatus: string; total: number; placedAt: string; items: { name: string; quantity: number }[]; tracking: { courier?: string; number?: string; url?: string } | null; url?: string; returns?: { eligible: boolean; windowDays: number } }
  | { type: 'orders'; items: { orderNumber: string; status: string; total: number; placedAt: string; url: string }[] }
  | { type: 'escalation'; whatsapp: string | null; email: string | null; tickets: boolean; hours: string; reason: string }
  | { type: 'links'; title: string; items: { label: string; url: string }[] }
  | { type: 'signin'; reason: string };
type Msg = { id: string; role: 'user' | 'assistant'; text: string; blocks?: Block[]; rating?: 'up' | 'down' | ''; error?: boolean };
type ChatReply = { token?: string; conversationId: string; message: { id: string; role: 'assistant'; text: string; blocks: Block[] } };

const STORE_KEY = 'celibery.support.v1';
type Saved = { token: string; messages: Msg[]; owner: string; mode: 'guest' | 'customer' };
function load(): Saved | null {
  try {
    const raw = sessionStorage.getItem(STORE_KEY);
    return raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    return null;
  }
}
function save(v: Saved | null) {
  try {
    if (v) sessionStorage.setItem(STORE_KEY, JSON.stringify({ ...v, messages: v.messages.slice(-40) }));
    else sessionStorage.removeItem(STORE_KEY);
  } catch {
    /* storage unavailable: the chat still works for this page view */
  }
}

/** Minimal, safe text formatting: paragraphs, bullet lines and **bold** (no HTML from the model). */
function Rich({ text }: { text: string }) {
  const parts = text.split(/\n{2,}/);
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith('**') && p.endsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong> : p));
  return (
    <>
      {parts.map((para, i) => {
        const lines = para.split('\n');
        if (lines.every((l) => /^\s*([-*•]|\d+\.)\s+/.test(l))) {
          return (
            <ul key={i}>
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(/^\s*([-*•]|\d+\.)\s+/, ''))}</li>
              ))}
            </ul>
          );
        }
        return <p key={i}>{lines.map((l, j) => (j ? [<br key={`b${j}`} />, ...inline(l)] : inline(l)))}</p>;
      })}
    </>
  );
}

function Blocks({ blocks, lang, onTicket }: { blocks: Block[]; lang: Lang; onTicket: (reason: string, orderNumber?: string) => void }) {
  const t = S[lang];
  const money = useMoney();
  const { pathname } = useLocation();
  const date = (d: string) => new Date(d).toLocaleDateString(lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <>
      {blocks.map((b, i) => {
        switch (b.type) {
          case 'products':
            return (
              <div key={i} className="sc-products">
                {b.items.map((p) => (
                  <Link key={p.slug} to={p.url} className="sc-product">
                    <span className="sc-product__img">{p.image ? <img src={cloudinaryAt(p.image, 240)} alt="" loading="lazy" width={96} height={96} /> : null}</span>
                    <span className="sc-product__body">
                      <span className="sc-product__name">{p.name}</span>
                      <Price price={p.price} compareAt={p.compareAt} />
                      <span className={`sc-chip ${p.available ? (p.lowStock ? 'is-warn' : 'is-ok') : 'is-off'}`}>{p.available ? (p.lowStock ? t.lowStock : t.inStock) : t.outOfStock}</span>
                    </span>
                  </Link>
                ))}
              </div>
            );
          case 'order':
            return (
              <div key={i} className="sc-card">
                <div className="sc-card__head">
                  <strong dir="ltr">{b.orderNumber}</strong>
                  <span className="sc-chip">{statusLabel(b.status, lang)}</span>
                </div>
                <div className="sc-card__meta">
                  {date(b.placedAt)} · {money(b.total)}
                </div>
                {b.items.length ? (
                  <ul className="sc-card__items">
                    {b.items.map((it, j) => (
                      <li key={j}>
                        {it.quantity} × {it.name}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {b.tracking?.number ? (
                  <div className="sc-card__meta">
                    {t.tracking}: {b.tracking.courier ? `${b.tracking.courier} · ` : ''}
                    {b.tracking.url ? (
                      <a href={b.tracking.url} target="_blank" rel="noopener noreferrer" dir="ltr">
                        {b.tracking.number}
                      </a>
                    ) : (
                      <span dir="ltr">{b.tracking.number}</span>
                    )}
                  </div>
                ) : null}
                <div className="sc-card__actions">
                  {b.url ? (
                    <Link to={b.url} className="sc-btn sc-btn--ghost">
                      {t.viewOrder}
                    </Link>
                  ) : null}
                  <button type="button" className="sc-btn sc-btn--ghost" onClick={() => onTicket(t.helpWithOrder, b.orderNumber)}>
                    {t.helpWithOrder}
                  </button>
                </div>
              </div>
            );
          case 'orders':
            return (
              <div key={i} className="sc-card">
                {b.items.map((o) => (
                  <Link key={o.orderNumber} to={o.url} className="sc-row">
                    <span dir="ltr">{o.orderNumber}</span>
                    <span className="sc-chip">{statusLabel(o.status, lang)}</span>
                    <span className="sc-row__end">{money(o.total)}</span>
                  </Link>
                ))}
              </div>
            );
          case 'escalation':
            return (
              <div key={i} className="sc-card sc-card--human">
                <strong>{t.humanTitle}</strong>
                {b.hours ? <div className="sc-card__meta">{b.hours}</div> : null}
                <div className="sc-card__actions">
                  {b.whatsapp ? (
                    <a className="sc-btn sc-btn--wa" href={b.whatsapp} target="_blank" rel="noopener noreferrer">
                      WhatsApp
                    </a>
                  ) : null}
                  {b.email ? (
                    <a className="sc-btn sc-btn--ghost" href={`mailto:${b.email}`}>
                      {t.email}
                    </a>
                  ) : null}
                  {b.tickets ? (
                    <button type="button" className="sc-btn" onClick={() => onTicket(b.reason)}>
                      {t.openTicket}
                    </button>
                  ) : null}
                </div>
              </div>
            );
          case 'links':
            return (
              <div key={i} className="sc-links">
                {b.items.map((l) => (
                  <Link key={l.url} to={l.url} className="sc-link">
                    {l.label}
                  </Link>
                ))}
              </div>
            );
          case 'signin':
            return (
              <div key={i} className="sc-card">
                <div>{t.signinForOrders}</div>
                <div className="sc-card__actions">
                  <Link className="sc-btn" to={`/${lang}/login?next=${encodeURIComponent(pathname)}`}>
                    {t.signIn}
                  </Link>
                </div>
              </div>
            );
          default:
            return null;
        }
      })}
    </>
  );
}

function TicketForm({ lang, token, prefill, onDone, onCancel }: { lang: Lang; token: string; prefill: { message: string; orderNumber?: string }; onDone: (ref: { reference: string; url: string }) => void; onCancel: () => void }) {
  const t = S[lang];
  const { user } = useAuth();
  const [f, setF] = useState({ name: user?.name ?? '', email: user?.email ?? '', phone: '', orderNumber: prefill.orderNumber ?? '', message: prefill.message });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.email && !f.phone) return setErr(t.needContact);
    setBusy(true);
    setErr('');
    try {
      const r = await post<{ reference: string; url: string }>('/api/support-ai/tickets', { ...f, phone: f.phone.replace(/[\s-]/g, ''), token: token || undefined, lang });
      onDone(r);
    } catch (x) {
      setErr(x instanceof ApiError ? x.message : t.failed);
    } finally {
      setBusy(false);
    }
  };
  const field = (k: keyof typeof f, label: string, type = 'text', extra: Record<string, unknown> = {}) => (
    <label className="sc-field">
      <span>{label}</span>
      <input type={type} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...extra} />
    </label>
  );
  return (
    <form className="sc-ticket" onSubmit={submit}>
      <strong>{t.openTicket}</strong>
      <p className="sc-card__meta">{t.ticketIntro}</p>
      {field('name', t.name, 'text', { autoComplete: 'name', maxLength: 120 })}
      {field('email', t.email, 'email', { autoComplete: 'email', dir: 'ltr' })}
      {field('phone', t.phone, 'tel', { autoComplete: 'tel', dir: 'ltr', placeholder: '+9665…' })}
      {field('orderNumber', t.orderNumber, 'text', { dir: 'ltr', placeholder: 'CEL-…' })}
      <label className="sc-field">
        <span>{t.message}</span>
        <textarea rows={3} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} required minLength={5} maxLength={4000} />
      </label>
      {err ? (
        <div className="sc-error" role="alert">
          {err}
        </div>
      ) : null}
      <div className="sc-card__actions">
        <button type="submit" className="sc-btn" disabled={busy}>
          {busy ? t.sending : t.send}
        </button>
        <button type="button" className="sc-btn sc-btn--ghost" onClick={onCancel}>
          {t.cancel}
        </button>
      </div>
    </form>
  );
}

export default function SupportChat({ open, onClose, config }: { open: boolean; onClose: () => void; config: Cfg }) {
  const { lang: pageLang } = useI18n();
  const lang = pageLang as Lang;
  const t = S[lang];
  const { user, ready } = useAuth();
  const isCustomer = user?.type === 'customer';
  const owner = isCustomer ? user._id : 'guest';
  const { pathname } = useLocation();

  const saved = load();
  const valid = saved && saved.owner === owner ? saved : null;
  const [token, setToken] = useState(valid?.token ?? '');
  const [messages, setMessages] = useState<Msg[]>(valid?.messages ?? []);
  const [mode, setMode] = useState<'guest' | 'customer' | null>(valid?.mode ?? (isCustomer ? 'customer' : null));
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState<{ message: string; orderNumber?: string } | null>(null);
  const [voiceLang, setVoiceLang] = useState(lang === 'ar' ? 'ar-SA' : 'en-US');
  const [autoSpeak, setAutoSpeak] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const tts = useSpeechOutput();

  // Signing in or out starts a new conversation: a guest chat never carries into an account or back.
  useEffect(() => {
    if (!ready) return;
    const s = load();
    if (s && s.owner !== owner) {
      save(null);
      setToken('');
      setMessages([]);
      setTicket(null);
      setMode(isCustomer ? 'customer' : null);
    } else if (isCustomer) setMode('customer');
  }, [owner, ready, isCustomer]);

  useEffect(() => {
    if (token || messages.length) save({ token, messages, owner, mode: mode ?? 'guest' });
  }, [token, messages, owner, mode]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, busy, ticket]);

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    setTimeout(() => (inputRef.current ?? panelRef.current)?.focus(), 30);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [open, onClose, mode]);

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || busy) return;
    setInput('');
    const mine: Msg = { id: `u${Date.now()}`, role: 'user', text };
    setMessages((m) => [...m, mine]);
    setBusy(true);
    try {
      const r = await post<ChatReply>('/api/support-ai/chat', { token: token || undefined, message: text, lang });
      if (r.token) setToken(r.token);
      setMessages((m) => [...m, { id: r.message.id, role: 'assistant', text: r.message.text, blocks: r.message.blocks, rating: '' }]);
      if (autoSpeak) tts.speak(r.message.text);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      const status = e instanceof ApiError ? e.status : 0;
      const msg = status === 401 ? t.signinRequired : code === 'SUPPORT_AI_LIMIT' || status === 429 ? t.limit : code === 'SUPPORT_AI_DISABLED' ? t.disabled : status === 503 ? t.unavailable : t.failed;
      setMessages((m) => [...m, { id: `e${Date.now()}`, role: 'assistant', text: msg, error: true, blocks: status === 401 ? [{ type: 'signin', reason: '' }] : status === 503 && config.channels.tickets ? [{ type: 'escalation', whatsapp: null, email: null, tickets: true, hours: '', reason: '' }] : [] }]);
      // A conversation that no longer exists for this visitor: start a fresh one next time.
      if (status === 404) setToken('');
    } finally {
      setBusy(false);
    }
  };

  const speech = useSpeechInput((said) => void send(said));

  const rate = async (m: Msg, rating: 'up' | 'down') => {
    if (!token || m.error) return;
    const next = m.rating === rating ? '' : rating;
    setMessages((all) => all.map((x) => (x.id === m.id ? { ...x, rating: next } : x)));
    await post('/api/support-ai/feedback', { token, messageId: m.id, rating: next }).catch(() => undefined);
  };

  const reset = () => {
    tts.stop();
    save(null);
    setToken('');
    setMessages([]);
    setTicket(null);
  };

  const welcome = (lang === 'ar' ? config.welcome.ar : config.welcome.en) || t.welcome;
  const hours = lang === 'ar' ? config.hours.ar : config.hours.en;
  const voices = VOICE_LANGS.filter((v) => config.languages.includes(v.code.slice(0, 2)));
  const canGuest = config.guestAccess;
  const suggestions = isCustomer ? t.suggestCustomer : t.suggestGuest;
  const needsChoice = !mode && !isCustomer;

  if (!open) return null;
  return (
    <div className="sc-panel" role="dialog" aria-modal="false" aria-label={t.title} ref={panelRef} tabIndex={-1} dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <header className="sc-head">
        <span className="sc-head__avatar" aria-hidden="true">
          C
        </span>
        <span className="sc-head__text">
          <strong>{t.title}</strong>
          <small>{isCustomer ? t.signedInAs(user.name) : t.subtitle}</small>
        </span>
        {messages.length ? (
          <button type="button" className="sc-icon" onClick={reset} aria-label={t.newChat} title={t.newChat}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        ) : null}
        <button type="button" className="sc-icon" onClick={onClose} aria-label={t.close} title={t.close}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </header>

      <div className="sc-body" ref={listRef} aria-live="polite">
        <div className="sc-msg sc-msg--assistant">
          <div className="sc-bubble">
            <Rich text={welcome} />
            {hours ? <p className="sc-card__meta">{hours}</p> : null}
          </div>
        </div>

        {needsChoice ? (
          <div className="sc-choice">
            {canGuest ? (
              <button type="button" className="sc-btn" onClick={() => setMode('guest')}>
                {t.continueGuest}
              </button>
            ) : (
              <p className="sc-card__meta">{t.signinRequired}</p>
            )}
            <Link className="sc-btn sc-btn--ghost" to={`/${lang}/login?next=${encodeURIComponent(pathname)}`}>
              {t.signInForOrders}
            </Link>
          </div>
        ) : null}

        {!needsChoice && !messages.length ? (
          <div className="sc-suggest">
            {suggestions.map((s) => (
              <button key={s} type="button" className="sc-pill" onClick={() => void send(s)}>
                {s}
              </button>
            ))}
          </div>
        ) : null}

        {messages.map((m) => (
          <div key={m.id} className={`sc-msg sc-msg--${m.role}${m.error ? ' is-error' : ''}`}>
            {m.text ? (
              <div className="sc-bubble">
                <Rich text={m.text} />
              </div>
            ) : null}
            {m.blocks?.length ? <Blocks blocks={m.blocks} lang={lang} onTicket={(message, orderNumber) => setTicket({ message, orderNumber })} /> : null}
            {m.role === 'assistant' && !m.error ? (
              <div className="sc-tools">
                {tts.supported ? (
                  <button type="button" className="sc-icon sc-icon--sm" onClick={() => (tts.speaking ? tts.stop() : tts.speak(m.text))} aria-label={t.listen} title={t.listen}>
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                      <path d="M11 5 6 9H3v6h3l5 4V5ZM15.5 8.5a5 5 0 0 1 0 7" />
                    </svg>
                  </button>
                ) : null}
                <button type="button" className={`sc-icon sc-icon--sm ${m.rating === 'up' ? 'is-on' : ''}`} onClick={() => void rate(m, 'up')} aria-label={t.helpful} aria-pressed={m.rating === 'up'}>
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M7 10v11H3V10h4Zm0 0 4-8a3 3 0 0 1 3 3v4h5.5a2 2 0 0 1 2 2.3l-1.4 8A2 2 0 0 1 18 21H7" />
                  </svg>
                </button>
                <button type="button" className={`sc-icon sc-icon--sm ${m.rating === 'down' ? 'is-on' : ''}`} onClick={() => void rate(m, 'down')} aria-label={t.notHelpful} aria-pressed={m.rating === 'down'}>
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ transform: 'rotate(180deg)' }}>
                    <path d="M7 10v11H3V10h4Zm0 0 4-8a3 3 0 0 1 3 3v4h5.5a2 2 0 0 1 2 2.3l-1.4 8A2 2 0 0 1 18 21H7" />
                  </svg>
                </button>
              </div>
            ) : null}
          </div>
        ))}

        {busy ? (
          <div className="sc-msg sc-msg--assistant">
            <div className="sc-bubble sc-typing" aria-label={t.typing}>
              <i />
              <i />
              <i />
            </div>
          </div>
        ) : null}

        {ticket ? (
          <TicketForm
            lang={lang}
            token={token}
            prefill={ticket}
            onCancel={() => setTicket(null)}
            onDone={(r) => {
              setTicket(null);
              setMessages((m) => [...m, { id: `t${Date.now()}`, role: 'assistant', text: t.ticketCreated(r.reference), blocks: [{ type: 'links', title: '', items: [{ label: t.followTicket, url: r.url }] }] }]);
            }}
          />
        ) : null}
      </div>

      {!needsChoice ? (
        <form
          className="sc-compose"
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
        >
          {speech.listening && speech.interim ? <div className="sc-interim">{speech.interim}</div> : null}
          {speech.error ? (
            <div className="sc-interim" role="status">
              {t.voiceError[speech.error]}
            </div>
          ) : null}
          <div className="sc-compose__row">
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              placeholder={t.placeholder}
              aria-label={t.placeholder}
              maxLength={2000}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send(input);
                }
              }}
            />
            <button
              type="button"
              className={`sc-icon ${speech.listening ? 'is-live' : ''}`}
              onClick={() => (speech.listening ? speech.stop() : speech.start(voiceLang))}
              aria-label={speech.listening ? t.stopVoice : t.voice}
              aria-pressed={speech.listening}
              title={speech.supported ? t.voice : t.voiceError.unsupported}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
              </svg>
            </button>
            <button type="submit" className="sc-send" disabled={busy || !input.trim()} aria-label={t.send}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="sc-send__icon">
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </button>
          </div>
          <div className="sc-compose__opts">
            {speech.supported && voices.length > 1 ? (
              <label>
                <span className="sr-only">{t.voiceLang}</span>
                <select value={voiceLang} onChange={(e) => setVoiceLang(e.target.value)} aria-label={t.voiceLang}>
                  {voices.map((v) => (
                    <option key={v.code} value={v.code}>
                      🎙 {v.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {tts.supported ? (
              <label className="sc-check">
                <input type="checkbox" checked={autoSpeak} onChange={(e) => setAutoSpeak(e.target.checked)} /> {t.readAloud}
              </label>
            ) : null}
            {config.channels.tickets && !ticket ? (
              <button type="button" className="sc-linkbtn" onClick={() => setTicket({ message: '' })}>
                {t.talkToHuman}
              </button>
            ) : null}
          </div>
          <p className="sc-disclaimer">{t.disclaimer}</p>
        </form>
      ) : null}
    </div>
  );
}
