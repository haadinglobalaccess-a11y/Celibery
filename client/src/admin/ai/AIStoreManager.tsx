import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, del, get, post } from '../../lib/api';
import { useAT } from '../i18n';
import { AIcon } from '../icons';
import { Blocks, type Block } from './Blocks';
import { useSpeechInput, useSpeechOutput, VOICE_LANGS } from './voice';
import './ai.css';

/**
 * Admin → AI Store Manager. Talks to /api/admin/ai: the server runs the AI provider and the tools
 * (store data, confirmed actions); this page only renders the conversation, the report blocks and the
 * confirmation cards. No API key or provider call ever happens in the browser.
 */
type Action = { id: string; tool: string; summary: string; risk: 'write' | 'high'; status: 'pending' | 'executing' | 'done' | 'cancelled' | 'failed' | 'expired'; result: string; expiresAt: string };
type Msg = { id: string; role: 'user' | 'assistant'; text: string; blocks: Block[]; actions: Action[]; provider?: string; at: string; error?: boolean };
type ConvRow = { id: string; title: string; updatedAt: string };
type Status = { enabled: boolean; ready: boolean; primary: string; fallback: string | null; canConfigure: boolean; providers: { key: string; ready: boolean; model: string; health?: { lastError?: string; lastErrorKind?: string; lastErrorAt?: string } }[] };

const COPY = {
  en: {
    title: 'AI Store Manager',
    subtitle: 'Ask about sales, orders, products, stock, customers and offers — answers come from your live store data.',
    newChat: 'New conversation',
    search: 'Search conversations',
    noConvs: 'No conversations yet',
    placeholder: 'Ask anything about your store… (Enter to send, Shift+Enter for a new line)',
    send: 'Send',
    thinking: 'Analysing your store data…',
    mic: 'Speak',
    micStop: 'Stop listening',
    speakReplies: 'Read replies aloud',
    stopSpeaking: 'Stop speaking',
    voiceLang: 'Voice language',
    unsupported: 'Voice input is not supported in this browser — use Chrome, Edge or Safari, or type your question.',
    denied: 'Microphone access was blocked. Allow the microphone for this site in the browser settings.',
    noSpeech: 'No speech was detected. Try again.',
    voiceError: 'Voice input stopped unexpectedly. Try again.',
    disabled: 'The AI Store Manager is switched off.',
    notReady: 'No AI provider is ready.',
    configure: 'Open Settings → AI',
    askAdmin: 'Ask a Super Administrator to configure it in Settings → AI.',
    confirm: 'Confirm',
    cancel: 'Cancel',
    high: 'High-risk change',
    change: 'Proposed change',
    status: { pending: 'Waiting for your confirmation', executing: 'Applying…', done: 'Done', cancelled: 'Cancelled', failed: 'Failed', expired: 'Expired — ask again' },
    deleteConv: 'Delete conversation',
    deleteAsk: 'Delete this conversation?',
    suggestions: ['How much did we sell today?', 'Show me this month\'s sales performance', 'Which top-selling products need restocking?', 'How is my store performing?', 'Show pending orders', 'Which discount codes are active?'],
    providerError: 'Provider problem',
    via: 'via',
  },
  ar: {
    title: 'مدير المتجر الذكي',
    subtitle: 'اسأل عن المبيعات والطلبات والمنتجات والمخزون والعملاء والعروض — الإجابات من بيانات متجرك الفعلية.',
    newChat: 'محادثة جديدة',
    search: 'بحث في المحادثات',
    noConvs: 'لا توجد محادثات بعد',
    placeholder: 'اسأل أي شيء عن متجرك… (Enter للإرسال، Shift+Enter لسطر جديد)',
    send: 'إرسال',
    thinking: 'جارٍ تحليل بيانات متجرك…',
    mic: 'تحدّث',
    micStop: 'إيقاف الاستماع',
    speakReplies: 'قراءة الردود بصوت مسموع',
    stopSpeaking: 'إيقاف القراءة',
    voiceLang: 'لغة الصوت',
    unsupported: 'الإدخال الصوتي غير مدعوم في هذا المتصفح — استخدم Chrome أو Edge أو Safari، أو اكتب سؤالك.',
    denied: 'تم حظر الوصول إلى الميكروفون. اسمح للموقع باستخدام الميكروفون من إعدادات المتصفح.',
    noSpeech: 'لم يتم التقاط أي كلام. حاول مرة أخرى.',
    voiceError: 'توقف الإدخال الصوتي بشكل غير متوقع. حاول مرة أخرى.',
    disabled: 'مدير المتجر الذكي متوقف.',
    notReady: 'لا يوجد مزوّد ذكاء اصطناعي جاهز.',
    configure: 'فتح الإعدادات ← الذكاء الاصطناعي',
    askAdmin: 'اطلب من المدير العام تفعيله من الإعدادات ← الذكاء الاصطناعي.',
    confirm: 'تأكيد',
    cancel: 'إلغاء',
    high: 'تغيير عالي الخطورة',
    change: 'تغيير مقترح',
    status: { pending: 'بانتظار تأكيدك', executing: 'جارٍ التطبيق…', done: 'تم', cancelled: 'أُلغي', failed: 'فشل', expired: 'انتهت صلاحيته — اطلب مجددًا' },
    deleteConv: 'حذف المحادثة',
    deleteAsk: 'حذف هذه المحادثة؟',
    suggestions: ['كم بعنا اليوم؟', 'اعرض أداء المبيعات لهذا الشهر', 'أي المنتجات الأكثر مبيعًا تحتاج إلى إعادة تخزين؟', 'كيف أداء متجري؟', 'اعرض الطلبات المعلقة', 'ما أكواد الخصم النشطة؟'],
    providerError: 'مشكلة لدى المزوّد',
    via: 'عبر',
  },
};

/** Light formatting for replies: paragraphs, bullet lines and **bold**, rendered as React elements (never HTML). */
function RichText({ text }: { text: string }) {
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((part, i) => (part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>));
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={`l${blocks.length}`}>{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>);
    list = [];
  };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const bullet = /^([-*•]|\d+[.)])\s+(.*)$/.exec(line);
    if (bullet) {
      list.push(bullet[2]);
      continue;
    }
    flush();
    if (!line) continue;
    const h = /^#{1,4}\s+(.*)$/.exec(line);
    blocks.push(h ? <h4 key={`h${blocks.length}`}>{inline(h[1])}</h4> : <p key={`p${blocks.length}`}>{inline(line)}</p>);
  }
  flush();
  return <div className="ai-text" dir="auto">{blocks}</div>;
}

function ActionCard({ action, onChange }: { action: Action; onChange: (a: Action) => void }) {
  const { lang } = useAT();
  const c = COPY[lang];
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const run = async (kind: 'confirm' | 'cancel') => {
    setBusy(true);
    setErr('');
    try {
      // High-risk confirmations may answer REAUTH_REQUIRED: the admin's step-up prompt appears and the request is retried.
      onChange(await post<Action>(`/api/admin/ai/actions/${action.id}/${kind}`));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const pending = action.status === 'pending' && new Date(action.expiresAt) > new Date();
  return (
    <div className={`ai-action ${action.risk === 'high' ? 'is-high' : ''} is-${pending ? 'pending' : action.status}`}>
      <div className="ai-action__head">
        <span className="ai-action__badge">{action.risk === 'high' ? c.high : c.change}</span>
        <span className="ai-action__state">{c.status[pending ? 'pending' : action.status === 'pending' ? 'expired' : action.status]}</span>
      </div>
      <p className="ai-action__summary" dir="auto">{action.summary}</p>
      {action.result && !pending ? <p className="ai-action__result" dir="auto">{action.result}</p> : null}
      {err ? <p className="ai-action__error">{err}</p> : null}
      {pending ? (
        <div className="ai-action__buttons">
          <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void run('confirm')}>
            {c.confirm}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => void run('cancel')}>
            {c.cancel}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export default function AIStoreManager() {
  const { lang } = useAT();
  const c = COPY[lang];
  const [status, setStatus] = useState<Status | null>(null);
  const [convs, setConvs] = useState<ConvRow[]>([]);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [voiceLang, setVoiceLang] = useState<string>(lang === 'ar' ? 'ar-SA' : 'en-US');
  const [readAloud, setReadAloud] = useState(false);
  const [sidebar, setSidebar] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const out = useSpeechOutput();

  const loadConvs = useCallback((q = '') => {
    get<ConvRow[]>(`/api/admin/ai/conversations${q ? `?q=${encodeURIComponent(q)}` : ''}`)
      .then(setConvs)
      .catch(() => setConvs([]));
  }, []);

  useEffect(() => {
    get<Status>('/api/admin/ai/status').then(setStatus).catch(() => setStatus(null));
    loadConvs();
  }, [loadConvs]);
  useEffect(() => {
    const id = window.setTimeout(() => loadConvs(query.trim()), 250);
    return () => window.clearTimeout(id);
  }, [query, loadConvs]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, busy]);

  const open = async (id: string) => {
    setSidebar(false);
    out.stop();
    setActive(id);
    try {
      const conv = await get<{ id: string; messages: Msg[] }>(`/api/admin/ai/conversations/${id}`);
      setMessages(conv.messages);
    } catch {
      setMessages([]);
    }
  };
  const newChat = () => {
    out.stop();
    setActive(null);
    setMessages([]);
    setSidebar(false);
  };
  const remove = async (id: string) => {
    if (!window.confirm(c.deleteAsk)) return;
    await del(`/api/admin/ai/conversations/${id}`).catch(() => undefined);
    if (active === id) newChat();
    loadConvs(query.trim());
  };

  const send = useCallback(
    async (textIn?: string) => {
      const text = (textIn ?? draft).trim();
      if (!text || busy) return;
      setDraft('');
      out.stop();
      const mine: Msg = { id: `local-${Date.now()}`, role: 'user', text, blocks: [], actions: [], at: new Date().toISOString() };
      setMessages((m) => [...m, mine]);
      setBusy(true);
      try {
        const r = await post<{ conversationId: string; message: Msg }>('/api/admin/ai/chat', { conversationId: active ?? undefined, message: text, lang });
        setActive(r.conversationId);
        setMessages((m) => [...m, r.message]);
        if (readAloud && r.message.text) out.speak(r.message.text);
        loadConvs(query.trim());
      } catch (e) {
        const message = e instanceof ApiError ? e.message : String(e);
        setMessages((m) => [...m, { id: `err-${Date.now()}`, role: 'assistant', text: message, blocks: [], actions: [], at: new Date().toISOString(), error: true }]);
        if (e instanceof ApiError && (e.code === 'AI_DISABLED' || e.code === 'AI_PROVIDER_UNAVAILABLE')) get<Status>('/api/admin/ai/status').then(setStatus).catch(() => undefined);
      } finally {
        setBusy(false);
      }
    },
    [draft, busy, active, lang, readAloud, out, loadConvs, query],
  );

  const mic = useSpeechInput((text) => void send(text));
  const voiceMsg = mic.error === 'unsupported' ? c.unsupported : mic.error === 'denied' ? c.denied : mic.error === 'no-speech' ? c.noSpeech : mic.error ? c.voiceError : '';

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send();
  };
  const updateAction = (msgId: string, a: Action) => setMessages((m) => m.map((x) => (x.id === msgId ? { ...x, actions: x.actions.map((y) => (y.id === a.id ? a : y)) } : x)));

  const banner = useMemo(() => {
    if (!status) return null;
    if (status.enabled && status.ready) return null;
    const problems = status.providers.filter((p) => p.health?.lastError).map((p) => `${p.key}: ${p.health!.lastError}`);
    return (
      <div className="ai-banner" role="status">
        <strong>{status.enabled ? c.notReady : c.disabled}</strong>
        {problems.length ? <span className="ai-banner__detail">{problems.join(' · ')}</span> : null}
        {status.canConfigure ? <Link to="/admin/settings?tab=ai">{c.configure}</Link> : <span>{c.askAdmin}</span>}
      </div>
    );
  }, [status, c]);

  const providerWarn = status?.enabled && status.providers.some((p) => p.health?.lastErrorKind === 'auth' || p.health?.lastErrorKind === 'quota');

  return (
    <div className={`ai-page ${sidebar ? 'is-sidebar-open' : ''}`}>
      <aside className="ai-side" aria-label={c.title}>
        <button type="button" className="btn btn--primary ai-new" onClick={newChat}>
          + {c.newChat}
        </button>
        <input className="input ai-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={c.search} aria-label={c.search} />
        <ul className="ai-convs">
          {convs.length ? (
            convs.map((v) => (
              <li key={v.id} className={v.id === active ? 'is-active' : ''}>
                <button type="button" className="ai-conv" onClick={() => void open(v.id)} dir="auto">
                  {v.title || '—'}
                </button>
                <button type="button" className="ai-conv-del" aria-label={c.deleteConv} title={c.deleteConv} onClick={() => void remove(v.id)}>
                  ×
                </button>
              </li>
            ))
          ) : (
            <li className="ai-muted">{c.noConvs}</li>
          )}
        </ul>
      </aside>

      <section className="ai-main">
        <header className="ai-head">
          <button type="button" className="btn ai-side-toggle" onClick={() => setSidebar((s) => !s)} aria-expanded={sidebar}>
            ☰
          </button>
          <div>
            <h1>
              <AIcon name="ai" /> {c.title}
            </h1>
            <p className="ai-muted">{c.subtitle}</p>
          </div>
        </header>
        {banner}
        {providerWarn && status?.ready ? (
          <div className="ai-banner ai-banner--warn" role="status">
            <strong>{c.providerError}</strong>
            <span className="ai-banner__detail">{status.providers.filter((p) => p.health?.lastErrorKind === 'auth' || p.health?.lastErrorKind === 'quota').map((p) => `${p.key}: ${p.health?.lastError}`).join(' · ')}</span>
            {status.canConfigure ? <Link to="/admin/settings?tab=ai">{c.configure}</Link> : null}
          </div>
        ) : null}

        <div className="ai-thread" aria-live="polite">
          {!messages.length ? (
            <div className="ai-empty">
              <AIcon name="ai" />
              <div className="ai-suggestions">
                {c.suggestions.map((s) => (
                  <button key={s} type="button" className="ai-suggestion" onClick={() => void send(s)} disabled={busy || !status?.ready} dir="auto">
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {messages.map((m) => (
            <article key={m.id} className={`ai-msg ai-msg--${m.role} ${m.error ? 'is-error' : ''}`}>
              {m.text ? <RichText text={m.text} /> : null}
              <Blocks blocks={m.blocks} />
              {m.actions?.map((a) => <ActionCard key={a.id} action={a} onChange={(next) => updateAction(m.id, next)} />)}
              {m.role === 'assistant' && m.provider ? (
                <footer className="ai-msg__meta">
                  {c.via} {m.provider}
                  {out.supported && m.text ? (
                    <button type="button" className="ai-linkbtn" onClick={() => (out.speaking ? out.stop() : out.speak(m.text))}>
                      {out.speaking ? c.stopSpeaking : '🔊'}
                    </button>
                  ) : null}
                </footer>
              ) : null}
            </article>
          ))}
          {busy ? (
            <div className="ai-msg ai-msg--assistant ai-typing" role="status">
              <span />
              <span />
              <span />
              <em>{c.thinking}</em>
            </div>
          ) : null}
          <div ref={endRef} />
        </div>

        <form className="ai-composer" onSubmit={onSubmit}>
          {mic.listening && mic.interim ? <div className="ai-interim" dir="auto">{mic.interim}</div> : null}
          {voiceMsg ? <div className="ai-voice-error" role="alert">{voiceMsg}</div> : null}
          <textarea
            className="input"
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            placeholder={c.placeholder}
            aria-label={c.placeholder}
            maxLength={4000}
            dir="auto"
            disabled={!status?.ready}
          />
          <div className="ai-composer__bar">
            <label className="ai-voice-lang">
              <span className="sr-only">{c.voiceLang}</span>
              <select value={voiceLang} onChange={(e) => setVoiceLang(e.target.value)} aria-label={c.voiceLang} disabled={mic.listening}>
                {VOICE_LANGS.map((v) => (
                  <option key={v.code} value={v.code}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className={`btn ai-mic ${mic.listening ? 'is-listening' : ''}`}
              onClick={() => (mic.listening ? mic.stop() : mic.start(voiceLang))}
              aria-pressed={mic.listening}
              disabled={!status?.ready || busy}
              title={mic.supported ? (mic.listening ? c.micStop : c.mic) : c.unsupported}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                <path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zM5 11a7 7 0 0 0 14 0M12 18v3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <span>{mic.listening ? c.micStop : c.mic}</span>
            </button>
            {out.supported ? (
              <label className="ai-read">
                <input type="checkbox" checked={readAloud} onChange={(e) => (setReadAloud(e.target.checked), e.target.checked ? undefined : out.stop())} />
                {c.speakReplies}
              </label>
            ) : null}
            {out.speaking ? (
              <button type="button" className="btn" onClick={out.stop}>
                {c.stopSpeaking}
              </button>
            ) : null}
            <button type="submit" className="btn btn--primary ai-send" disabled={busy || !draft.trim() || !status?.ready}>
              {c.send}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
