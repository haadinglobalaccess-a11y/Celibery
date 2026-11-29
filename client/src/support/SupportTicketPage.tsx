import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ErrorState, Field, Spinner } from '../components/ui';
import { useI18n } from '../i18n/I18n';
import { ApiError, get, post, qs } from '../lib/api';
import { useSeo } from '../lib/useSeo';
import { statusLabel, type Lang } from './strings';

/** /:lang/support/ticket?ref=SUP-…&token=… — a customer follows a support request opened from the chat. */
type Ticket = { reference: string; status: string; message: string; orderNumber: string | null; createdAt: string; lastActivityAt: string; replies: { from: string; text: string; at: string }[] };

const T = {
  en: { title: 'Support request', from: 'Your message', staff: 'CELIBERY Support', you: 'You', reply: 'Add a reply', send: 'Send reply', notFound: 'We could not find this request. Please use the full link you received.', closed: 'This request is closed. Please open a new one from the chat if you still need help.', order: 'Order', updated: 'Last update', waiting: 'Our team will reply here and by email or phone.' },
  ar: { title: 'طلب دعم', from: 'رسالتك', staff: 'دعم سيليبري', you: 'أنت', reply: 'أضف ردًا', send: 'إرسال الرد', notFound: 'لم نجد هذا الطلب. يرجى استخدام الرابط الكامل الذي وصلك.', closed: 'هذا الطلب مغلق. افتح طلبًا جديدًا من المحادثة إن احتجت مساعدة.', order: 'الطلب', updated: 'آخر تحديث', waiting: 'سيرد فريقنا هنا وعبر البريد أو الجوال.' },
};

export default function SupportTicketPage() {
  const { lang } = useI18n();
  const t = T[lang as Lang];
  const [params] = useSearchParams();
  const ref = (params.get('ref') ?? '').toUpperCase();
  const token = params.get('token') ?? '';
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  useSeo(t.title, undefined, { noindex: true });

  useEffect(() => {
    if (!/^SUP-\d+$/.test(ref)) return setError(t.notFound);
    get<Ticket>(`/api/support-ai/tickets/${ref}${qs({ token: token || undefined })}`)
      .then(setTicket)
      .catch(() => setError(t.notFound));
  }, [ref, token, t.notFound]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      setTicket(await post<Ticket>(`/api/support-ai/tickets/${ref}/reply`, { token: token || undefined, text }));
      setText('');
    } catch (x) {
      setError(x instanceof ApiError && x.code === 'TICKET_CLOSED' ? t.closed : x instanceof Error ? x.message : String(x));
    } finally {
      setBusy(false);
    }
  };

  const date = (d: string) => new Date(d).toLocaleString(lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <div className="container" style={{ maxWidth: 760, paddingBottom: 64 }}>
      <div className="page-head">
        <h1>
          {t.title} {ticket ? <span dir="ltr">{ticket.reference}</span> : null}
        </h1>
        {ticket ? (
          <p className="muted">
            <strong>{statusLabel(ticket.status, lang as Lang)}</strong> · {t.updated}: {date(ticket.lastActivityAt)}
            {ticket.orderNumber ? (
              <>
                {' '}
                · {t.order} <span dir="ltr">{ticket.orderNumber}</span>
              </>
            ) : null}
          </p>
        ) : null}
      </div>
      {error && !ticket ? (
        <ErrorState message={error} />
      ) : !ticket ? (
        <Spinner />
      ) : (
        <div className="form-grid" style={{ gap: 12 }}>
          <div className="panel">
            <div className="muted" style={{ fontSize: '0.85rem', marginBottom: 6 }}>
              {t.from} · {date(ticket.createdAt)}
            </div>
            <div style={{ whiteSpace: 'pre-wrap' }}>{ticket.message}</div>
          </div>
          {ticket.replies.map((r, i) => (
            <div key={i} className="panel" style={r.from === 'You' ? undefined : { borderInlineStart: '3px solid var(--accent)' }}>
              <div className="muted" style={{ fontSize: '0.85rem', marginBottom: 6 }}>
                {r.from === 'You' ? t.you : t.staff} · {date(r.at)}
              </div>
              <div style={{ whiteSpace: 'pre-wrap' }}>{r.text}</div>
            </div>
          ))}
          {!ticket.replies.some((r) => r.from !== 'You') ? <p className="muted">{t.waiting}</p> : null}
          {ticket.status === 'closed' ? (
            <p className="muted">{t.closed}</p>
          ) : (
            <form className="panel form-grid" onSubmit={send}>
              <Field label={t.reply}>
                <textarea className="input" rows={4} required minLength={1} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />
              </Field>
              {error ? <p className="alert alert--error">{error}</p> : null}
              <button className="btn btn--primary" disabled={busy || !text.trim()}>
                {t.send}
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
