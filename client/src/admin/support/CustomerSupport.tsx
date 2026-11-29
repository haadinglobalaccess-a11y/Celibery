import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api, get, patch, post, put, qs } from '../../lib/api';
import { useToast } from '../../state/toast';
import { AHead, Card, dt, EmptyState, ErrorPanel, F, KpiCard, Modal, Pager, SkeletonTable, Status, Tabs } from '../kit';

/**
 * Admin → Customer Support: the storefront AI support assistant's conversations, the human support
 * requests (tickets) it creates, and its behaviour settings. Separate from the AI Store Manager
 * (/admin/ai); the server keeps the two assistants' APIs, tools and data apart.
 */
type Overview = { conversations30d: number; escalated30d: number; satisfaction: { up: number; down: number; pct: number | null }; tickets: Record<string, number>; unassignedOpen: number; daily: { date: string; conversations: number; messages: number }[] };
type TicketRow = { id: string; reference: string; status: string; name?: string; message: string; orderNumber?: string; assignedTo: string | null; replies: number; lastActivityAt: string; createdAt: string };
type Reply = { from: 'customer' | 'staff'; byName?: string; text: string; visibleToCustomer?: boolean; at: string };
type TicketDetail = TicketRow & { contact?: { name?: string; email?: string; phone?: string }; customer?: { name?: string; email?: string } | null; assignedTo: { _id: string; name: string } | null; transcript?: { role: string; text: string; at?: string }[]; replies: Reply[]; lang: string; conversation?: string };
type ConvRow = { id: string; customer: string | null; lang: string; messages: number; firstQuestion: string; positive: number; negative: number; escalated: boolean; lastMessageAt: string };
type ConvDetail = { id: string; customer: { name?: string; email?: string } | null; lang: string; escalated: boolean; messages: { id: string; role: string; text: string; blocks: { type: string }[]; toolTrace: { tool: string; ok: boolean; ms?: number; error?: string }[]; rating: string; provider?: string; at: string }[] };
type Settings = { enabled: boolean; guestAccess: boolean; welcome: { ar: string; en: string }; hours: { ar: string; en: string }; languages: string[]; channels: { whatsapp: boolean; email: boolean; tickets: boolean }; dailyLimitPerConversation: number; perMinute: number };
type Tab = 'overview' | 'tickets' | 'conversations' | 'settings';
const STATUSES = ['open', 'pending', 'resolved', 'closed'] as const;
const msg = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

export default function CustomerSupport({ perms }: { perms: Set<string> }) {
  const [tab, setTab] = useState<Tab>('overview');
  const canSettings = perms.has('settings:write');
  const tabs: [Tab, string][] = [['overview', 'Overview'], ['tickets', 'Support requests'], ['conversations', 'AI conversations'], ...(canSettings ? ([['settings', 'Chatbot settings']] as [Tab, string][]) : [])];
  return (
    <div>
      <AHead title="Customer Support">
        {perms.has('payments:manage') ? (
          <Link className="btn btn--ghost btn--sm" to="/admin/settings?tab=ai">
            AI provider & keys
          </Link>
        ) : null}
      </AHead>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <div style={{ marginTop: 16 }}>
        {tab === 'overview' ? <OverviewTab onOpen={setTab} /> : tab === 'tickets' ? <TicketsTab canHandle={perms.has('orders:write')} /> : tab === 'conversations' ? <ConversationsTab /> : <SettingsTab />}
      </div>
    </div>
  );
}

function OverviewTab({ onOpen }: { onOpen: (t: Tab) => void }) {
  const [d, setD] = useState<Overview | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    setErr('');
    get<Overview>('/api/admin/support/overview').then(setD).catch((e) => setErr(msg(e)));
  }, []);
  useEffect(load, [load]);
  if (err) return <ErrorPanel message={err} onRetry={load} />;
  if (!d) return <SkeletonTable rows={3} cols={4} />;
  const open = (d.tickets.open ?? 0) + (d.tickets.pending ?? 0);
  return (
    <>
      <div className="a-kpis">
        <KpiCard label="AI conversations (30 days)" value={d.conversations30d} tip="Storefront chats started in the last 30 days." spark={d.daily.map((x) => x.conversations)} />
        <KpiCard label="Handed to a person" value={d.escalated30d} tip="Conversations where the customer asked for human help." />
        <KpiCard label="Satisfaction" value={d.satisfaction.pct == null ? '—' : `${d.satisfaction.pct}%`} tip="Share of rated answers marked helpful." note={`${d.satisfaction.up} 👍 · ${d.satisfaction.down} 👎`} />
        <KpiCard label="Open requests" value={open} tip="Support requests waiting for the team or the customer." note={d.unassignedOpen ? `${d.unassignedOpen} unassigned` : undefined} tone={d.unassignedOpen ? 'attention' : undefined} />
      </div>
      <div className="actions" style={{ marginTop: 16 }}>
        <button type="button" className="btn btn--sm" onClick={() => onOpen('tickets')}>
          View support requests
        </button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => onOpen('conversations')}>
          Review AI conversations
        </button>
      </div>
    </>
  );
}

function TicketsTab({ canHandle }: { canHandle: boolean }) {
  const [status, setStatus] = useState('');
  const [mine, setMine] = useState(false);
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<TicketRow[] | null>(null);
  const [pages, setPages] = useState(1);
  const [err, setErr] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const load = useCallback(() => {
    setErr('');
    api<TicketRow[]>(`/api/admin/support/tickets${qs({ status: status || undefined, mine: mine ? '1' : undefined, page })}`)
      .then((r) => {
        setRows(r.data);
        setPages(Number(r.meta?.pages ?? 1));
      })
      .catch((e) => setErr(msg(e)));
  }, [status, mine, page]);
  useEffect(load, [load]);
  return (
    <Card>
      <div className="actions" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
        <select className="input" style={{ width: 'auto' }} value={status} onChange={(e) => (setPage(1), setStatus(e.target.value))} aria-label="Status">
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s[0].toUpperCase() + s.slice(1)}
            </option>
          ))}
        </select>
        <label className="checkbox">
          <input type="checkbox" checked={mine} onChange={(e) => (setPage(1), setMine(e.target.checked))} /> Assigned to me
        </label>
      </div>
      {err ? (
        <ErrorPanel message={err} onRetry={load} />
      ) : !rows ? (
        <SkeletonTable rows={5} cols={6} />
      ) : !rows.length ? (
        <EmptyState title="No support requests" text="Requests customers send from the chat appear here." />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Reference</th>
                <th>Status</th>
                <th>Customer</th>
                <th>Message</th>
                <th>Order</th>
                <th>Assigned</th>
                <th>Last activity</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="ltr">
                    <button type="button" className="link-btn" onClick={() => setOpenId(r.id)}>
                      {r.reference}
                    </button>
                  </td>
                  <td>
                    <Status value={r.status} />
                  </td>
                  <td>{r.name || '—'}</td>
                  <td style={{ maxWidth: 320 }}>{r.message}</td>
                  <td className="ltr">{r.orderNumber || '—'}</td>
                  <td>{r.assignedTo ?? <span className="muted">Unassigned</span>}</td>
                  <td>{dt(r.lastActivityAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={page} pages={pages} onPage={setPage} />
      {openId ? (
        <TicketModal
          id={openId}
          canHandle={canHandle}
          onClose={() => {
            setOpenId(null);
            load();
          }}
        />
      ) : null}
    </Card>
  );
}

function TicketModal({ id, canHandle, onClose }: { id: string; canHandle: boolean; onClose: () => void }) {
  const toast = useToast();
  const [t, setT] = useState<TicketDetail | null>(null);
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  const [text, setText] = useState('');
  const [internal, setInternal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    get<TicketDetail>(`/api/admin/support/tickets/${id}`).then(setT).catch((e) => setErr(msg(e)));
  }, [id]);
  useEffect(() => {
    load();
    get<{ id: string; name: string }[]>('/api/admin/support/staff').then(setStaff).catch(() => setStaff([]));
  }, [load]);

  const update = async (body: { status?: string; assignedTo?: string | null }) => {
    setErr('');
    try {
      await patch(`/api/admin/support/tickets/${id}`, body);
      load();
      toast('Support request updated');
    } catch (e) {
      setErr(msg(e));
    }
  };
  const reply = async () => {
    setBusy(true);
    setErr('');
    try {
      await post(`/api/admin/support/tickets/${id}/reply`, { text, visibleToCustomer: !internal });
      setText('');
      load();
      toast(internal ? 'Internal note added' : 'Reply sent to the customer');
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t ? `Support request ${t.reference}` : 'Support request'} onClose={onClose} wide>
      {!t ? (
        err ? <p className="error">{err}</p> : <SkeletonTable rows={3} cols={2} />
      ) : (
        <div className="form-grid" style={{ gap: 14 }}>
          <div className="actions" style={{ flexWrap: 'wrap', alignItems: 'end' }}>
            <F label="Status">
              <select className="input" value={t.status} disabled={!canHandle} onChange={(e) => void update({ status: e.target.value })}>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s[0].toUpperCase() + s.slice(1)}
                  </option>
                ))}
              </select>
            </F>
            <F label="Assigned to">
              <select className="input" value={t.assignedTo?._id ?? ''} disabled={!canHandle} onChange={(e) => void update({ assignedTo: e.target.value || null })}>
                <option value="">Unassigned</option>
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </F>
          </div>
          <div className="muted" style={{ fontSize: 13 }}>
            {t.contact?.name || t.customer?.name || 'Guest'}
            {t.contact?.email || t.customer?.email ? (
              <>
                {' '}
                · <a href={`mailto:${t.contact?.email || t.customer?.email}`}>{t.contact?.email || t.customer?.email}</a>
              </>
            ) : null}
            {t.contact?.phone ? (
              <>
                {' '}
                · <span className="ltr">{t.contact.phone}</span>
              </>
            ) : null}
            {t.orderNumber ? (
              <>
                {' '}
                · Order <span className="ltr">{t.orderNumber}</span>
              </>
            ) : null}{' '}
            · {t.customer ? 'Signed-in customer' : 'Guest'} · {t.lang === 'ar' ? 'Arabic' : 'English'} · {dt(t.createdAt)}
          </div>
          <div className="a-card" style={{ margin: 0 }}>
            <strong>Customer message</strong>
            <p style={{ whiteSpace: 'pre-wrap', margin: '6px 0 0' }}>{t.message}</p>
          </div>
          {t.transcript?.length ? (
            <details>
              <summary>AI chat before the request ({t.transcript.length} messages)</summary>
              <div className="form-grid" style={{ gap: 6, marginTop: 8 }}>
                {t.transcript.map((m, i) => (
                  <div key={i} style={{ fontSize: 13 }}>
                    <strong>{m.role === 'user' ? 'Customer' : 'Assistant'}:</strong> <span style={{ whiteSpace: 'pre-wrap' }}>{m.text}</span>
                  </div>
                ))}
              </div>
            </details>
          ) : null}
          {t.replies.map((r, i) => (
            <div key={i} className="a-card" style={{ margin: 0, borderInlineStart: r.from === 'staff' ? `3px solid ${r.visibleToCustomer ? 'var(--accent, #1677ff)' : '#c9a227'}` : undefined }}>
              <div className="muted" style={{ fontSize: 12 }}>
                {r.from === 'staff' ? `${r.byName ?? 'Staff'}${r.visibleToCustomer ? '' : ' · internal note'}` : 'Customer'} · {dt(r.at)}
              </div>
              <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0' }}>{r.text}</p>
            </div>
          ))}
          {canHandle ? (
            <div>
              <F label={internal ? 'Internal note (not shown to the customer)' : 'Reply to the customer'}>
                <textarea className="input" rows={4} value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} />
              </F>
              <div className="actions" style={{ marginTop: 8 }}>
                <label className="checkbox">
                  <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal note
                </label>
                <button type="button" className="btn btn--primary btn--sm" disabled={busy || !text.trim()} onClick={() => void reply()}>
                  {busy ? 'Sending…' : internal ? 'Add note' : 'Send reply'}
                </button>
              </div>
              <p className="muted" style={{ fontSize: 12 }}>
                Replies appear on the customer's request page. Contact them by email or phone as well if they need an answer quickly.
              </p>
            </div>
          ) : (
            <p className="muted">Replying and assigning need the Orders → edit permission.</p>
          )}
          {err ? (
            <p className="error" role="alert">
              {err}
            </p>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

function ConversationsTab() {
  const [filter, setFilter] = useState<'all' | 'negative' | 'escalated'>('all');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<ConvRow[] | null>(null);
  const [pages, setPages] = useState(1);
  const [err, setErr] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const load = useCallback(() => {
    setErr('');
    api<ConvRow[]>(`/api/admin/support/conversations${qs({ filter, page })}`)
      .then((r) => {
        setRows(r.data);
        setPages(Number(r.meta?.pages ?? 1));
      })
      .catch((e) => setErr(msg(e)));
  }, [filter, page]);
  useEffect(load, [load]);
  return (
    <Card>
      <div style={{ marginBottom: 12 }}>
        <Tabs
          tabs={[
            ['all', 'All'],
            ['negative', 'Marked not helpful'],
            ['escalated', 'Handed to a person'],
          ]}
          value={filter}
          onChange={(f) => (setPage(1), setFilter(f))}
        />
      </div>
      {err ? (
        <ErrorPanel message={err} onRetry={load} />
      ) : !rows ? (
        <SkeletonTable rows={5} cols={5} />
      ) : !rows.length ? (
        <EmptyState title="No conversations" text="Storefront AI chats appear here so the team can review answers and improve content." />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>First question</th>
                <th>Customer</th>
                <th>Messages</th>
                <th>Feedback</th>
                <th>Last message</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td style={{ maxWidth: 380 }}>
                    <button type="button" className="link-btn" onClick={() => setOpenId(c.id)} style={{ textAlign: 'start' }}>
                      {c.firstQuestion || '—'}
                    </button>
                    {c.escalated ? <span className="muted"> · handed to a person</span> : null}
                  </td>
                  <td>{c.customer ?? <span className="muted">Guest</span>}</td>
                  <td>{c.messages}</td>
                  <td>
                    {c.positive ? `👍 ${c.positive} ` : ''}
                    {c.negative ? `👎 ${c.negative}` : ''}
                    {!c.positive && !c.negative ? '—' : ''}
                  </td>
                  <td>{dt(c.lastMessageAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={page} pages={pages} onPage={setPage} />
      {openId ? <ConversationModal id={openId} onClose={() => setOpenId(null)} /> : null}
    </Card>
  );
}

function ConversationModal({ id, onClose }: { id: string; onClose: () => void }) {
  const [c, setC] = useState<ConvDetail | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    get<ConvDetail>(`/api/admin/support/conversations/${id}`).then(setC).catch((e) => setErr(msg(e)));
  }, [id]);
  return (
    <Modal title="AI conversation" onClose={onClose} wide>
      {!c ? (
        err ? <p className="error">{err}</p> : <SkeletonTable rows={4} cols={1} />
      ) : (
        <div className="form-grid" style={{ gap: 10 }}>
          <div className="muted" style={{ fontSize: 13 }}>
            {c.customer ? `${c.customer.name ?? ''} · ${c.customer.email ?? ''}` : 'Guest'} · {c.lang === 'ar' ? 'Arabic' : 'English'}
            {c.escalated ? ' · handed to a person' : ''}
          </div>
          {c.messages.map((m) => (
            <div key={m.id} className="a-card" style={{ margin: 0, background: m.role === 'user' ? 'var(--a-surface-2, #f5f7fa)' : undefined }}>
              <div className="muted" style={{ fontSize: 12 }}>
                {m.role === 'user' ? 'Customer' : `Assistant${m.provider ? ` · ${m.provider}` : ''}`} · {dt(m.at)}
                {m.rating === 'up' ? ' · 👍 helpful' : m.rating === 'down' ? ' · 👎 not helpful' : ''}
              </div>
              <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0' }}>{m.text}</p>
              {m.toolTrace?.length ? (
                <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                  Data used: {m.toolTrace.map((tr) => `${tr.tool}${tr.ok ? '' : ` (failed${tr.error ? `: ${tr.error}` : ''})`}`).join(', ')}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

const LANGS = [
  ['ar', 'Arabic'],
  ['en', 'English'],
  ['ur', 'Urdu / Roman Urdu'],
  ['hi', 'Hindi'],
] as const;

function SettingsTab() {
  const toast = useToast();
  const [s, setS] = useState<Settings | null>(null);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    get<Settings>('/api/admin/support/settings').then(setS).catch((e) => setErr(msg(e)));
  }, []);
  if (!s) return err ? <ErrorPanel message={err} /> : <SkeletonTable rows={4} cols={2} />;
  const save = async () => {
    setSaving(true);
    setErr('');
    try {
      const { enabled, guestAccess, welcome, hours, languages, channels, dailyLimitPerConversation, perMinute } = s;
      setS(await put<Settings>('/api/admin/support/settings', { enabled, guestAccess, welcome, hours, languages, channels, dailyLimitPerConversation, perMinute }));
      toast('Chatbot settings saved');
    } catch (e) {
      setErr(msg(e));
    } finally {
      setSaving(false);
    }
  };
  const loc = (k: 'welcome' | 'hours', lang: 'ar' | 'en', label: string, rows = 3) => (
    <F label={label}>
      <textarea className="input" rows={rows} dir={lang === 'ar' ? 'rtl' : 'ltr'} maxLength={500} value={s[k][lang]} onChange={(e) => setS({ ...s, [k]: { ...s[k], [lang]: e.target.value } })} />
    </F>
  );
  return (
    <Card title="Storefront AI chatbot">
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        The chatbot answers customers from the live catalogue, policies, FAQ and — after verification — their own orders. It never changes orders or sees other customers' data. Which AI provider and model it uses is set in Settings → AI by the Super Administrator.
      </p>
      <div className="form-grid">
        <F label="Status">
          <label className="checkbox">
            <input type="checkbox" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /> Show the AI support chat on the storefront
          </label>
        </F>
        <F label="Guests" hint="When off, visitors must sign in before chatting">
          <label className="checkbox">
            <input type="checkbox" checked={s.guestAccess} onChange={(e) => setS({ ...s, guestAccess: e.target.checked })} /> Allow guests (not signed in)
          </label>
        </F>
        {loc('welcome', 'en', 'Welcome message (English)')}
        {loc('welcome', 'ar', 'Welcome message (Arabic)')}
        {loc('hours', 'en', 'Support hours (English)', 2)}
        {loc('hours', 'ar', 'Support hours (Arabic)', 2)}
        <F label="Languages the chatbot replies in" hint="It replies in the customer's language when it is on this list">
          <div className="actions" style={{ flexWrap: 'wrap' }}>
            {LANGS.map(([k, label]) => (
              <label key={k} className="checkbox">
                <input type="checkbox" checked={s.languages.includes(k)} onChange={(e) => setS({ ...s, languages: e.target.checked ? [...s.languages, k] : s.languages.filter((x) => x !== k) })} /> {label}
              </label>
            ))}
          </div>
        </F>
        <F label="Human support channels" hint="WhatsApp and email use the numbers in Settings → Store; unset ones are never offered">
          <div className="actions" style={{ flexWrap: 'wrap' }}>
            {(['whatsapp', 'email', 'tickets'] as const).map((k) => (
              <label key={k} className="checkbox">
                <input type="checkbox" checked={s.channels[k]} onChange={(e) => setS({ ...s, channels: { ...s.channels, [k]: e.target.checked } })} /> {k === 'tickets' ? 'Support requests (tickets)' : k === 'whatsapp' ? 'WhatsApp' : 'Email'}
              </label>
            ))}
          </div>
        </F>
        <F label="Messages per conversation per day">
          <input className="input" type="number" min={1} max={1000} value={s.dailyLimitPerConversation} onChange={(e) => setS({ ...s, dailyLimitPerConversation: Math.max(1, Number(e.target.value) || 1) })} />
        </F>
        <F label="Messages per visitor per minute">
          <input className="input" type="number" min={1} max={60} value={s.perMinute} onChange={(e) => setS({ ...s, perMinute: Math.min(60, Math.max(1, Number(e.target.value) || 1)) })} />
        </F>
      </div>
      {err ? (
        <p className="error" role="alert">
          {err}
        </p>
      ) : null}
      <div className="actions" style={{ marginTop: 12 }}>
        <button type="button" className="btn btn--primary btn--sm" disabled={saving || !s.languages.length} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </Card>
  );
}
