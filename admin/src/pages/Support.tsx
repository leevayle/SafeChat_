import { useEffect, useState, type KeyboardEvent } from 'react'
import { ArrowLeft, CheckCheck, Inbox, LoaderCircle, Send } from 'lucide-react'
import { fetchAll, patch, post, qs, type Admin, type Paged } from '../api'
import { stamp, type Col, type Spec } from '../export'
import { ExportBar, PrintButton } from '../ExportBar'
import { toPage, toSize, useUrlState } from '../listState'
import type { Ticket } from '../types'
import { ActionDialog, Avatar, Empty, ErrorBox, FilterTags, NoResults, PageHead, Pager, Pill, Seg, Sk, ago, fmtDate, label, useFetch, useToast } from '../ui'

type F = '' | 'pending' | 'in_progress' | 'closed'
const wide = () => typeof matchMedia !== 'undefined' && matchMedia('(min-width: 901px)').matches

const ticketCols: Col<Ticket>[] = [
  { header: 'Subject', value: (t) => t.subject }, { header: 'From', value: (t) => (t.display_name ? `${t.display_name} (@${t.username})` : `@${t.username ?? ''}`) },
  { header: 'Status', value: (t) => label(t.status) }, { header: 'Assigned to', value: (t) => (t.assigned_admin_username ? `@${t.assigned_admin_username}` : 'Unassigned') },
  { header: 'Replies', value: (t) => t.replies.length }, { header: 'Opened', value: (t) => fmtDate(t.created_at) }, { header: 'Updated', value: (t) => fmtDate(t.updated_at) },
]
const STATUS_LABEL: Record<string, string> = { pending: 'Pending', in_progress: 'In progress', closed: 'Closed' }

export function SupportPage({ admin }: { admin: Admin }) {
  const [u, setU, resetU] = useUrlState({ status: '', page: '1', size: '25' })
  const f = u.status as F, page = toPage(u.page), size = toSize(u.size)
  const [open, setOpen] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const { data, error, loading, reload } = useFetch<Paged<Ticket>>(`/admin/support/tickets${qs({ status: f, page, page_size: size })}`, 30_000)
  const tags = f ? [{ id: 'status', label: `Status: ${STATUS_LABEL[f] ?? f}`, onRemove: () => { setU({ status: '', page: '1' }); setOpen(null) } }] : []
  const ticket = data?.items.find((t) => t.id === open) ?? null

  // On a wide screen the first ticket opens by itself so the right-hand pane is never empty.
  useEffect(() => {
    if (data?.items.length && wide() && !data.items.some((t) => t.id === open)) setOpen(data.items[0].id)
  }, [data, open])

  return (
    <>
      <PageHead eyebrow="MODERATION" title="Support inbox" sub="Tickets are assigned to online admins. Superadmins see every ticket." action={<ExportBar disabled={loading || !data?.total} spec={async (): Promise<Spec<Ticket>> => {
        const { rows, truncated } = await fetchAll<Ticket>((p) => `/admin/support/tickets${qs({ status: f, page: p, page_size: 100 })}`)
        return { title: 'SafeChat support tickets', subtitle: `${f ? `Status: ${STATUS_LABEL[f] ?? f} · ` : ''}${rows.length.toLocaleString()} tickets${truncated ? ' (newest only)' : ''} · ${stamp(admin.username)}`, filename: `safechat-support${f ? '_' + f : ''}`, cols: ticketCols, rows }
      }} />} />
      {error && <ErrorBox text={error} retry={reload} />}
      <div className={`card inbox ${open ? 'open' : ''}`}>
        <section className="inbox-list" aria-label="Tickets">
          <div style={{ padding: 12, borderBottom: '1px solid var(--line)' }}>
            <Seg<F> value={f} onChange={(v) => { setU({ status: v, page: '1' }); setOpen(null) }} options={[{ id: '', label: 'All' }, { id: 'pending', label: 'Pending' }, { id: 'in_progress', label: 'In progress' }, { id: 'closed', label: 'Closed' }]} />
          </div>
          {tags.length > 0 && <div style={{ padding: '0 12px' }}><FilterTags tags={tags} count={loading ? null : data?.total ?? 0} noun="tickets" /></div>}
          <div className="inbox-scroll">
            {loading ? [0, 1, 2, 3, 4].map((i) => <div key={i} className="inbox-item" style={{ pointerEvents: 'none' }}><Sk w="70%" h={14} /><Sk w="90%" h={11} /></div>)
              : !data?.items.length ? (tags.length ? <NoResults text="No tickets with this status." onReset={() => resetU(['status', 'page'])} /> : <Empty text="Inbox zero. Nothing here." />)
              : data.items.map((t) => (
                <button key={t.id} className={`inbox-item ${t.id === open ? 'on' : ''}`} aria-current={t.id === open} onClick={() => setOpen(t.id)}>
                  <span className="top"><b>{t.subject}</b><Pill value={t.status} /></span>
                  <p>{t.body}</p>
                  <small>@{t.username ?? 'unknown'} · {ago(t.updated_at)}{t.assigned_admin_username ? ` · ${t.assigned_admin_username === admin.username ? 'assigned to you' : `@${t.assigned_admin_username}`}` : ' · unassigned'}</small>
                </button>))}
          </div>
          {data && <Pager page={page} total={data.total} size={data.page_size} onPage={(p) => setU({ page: String(p) })} onSize={(n) => setU({ size: String(n), page: '1' })} />}
        </section>
        {ticket
          ? <TicketPane key={ticket.id} t={ticket} admin={admin} draft={drafts[ticket.id] ?? ''} onDraft={(v) => setDrafts((d) => ({ ...d, [ticket.id]: v }))} onBack={() => setOpen(null)} onChanged={() => void reload()} />
          : <section className="inbox-pane chat-empty" aria-label="No ticket selected"><div className="big"><Inbox size={30} /></div><b>Select a ticket</b><span>Pick one from the list to read and answer it.</span></section>}
      </div>
    </>
  )
}

function TicketPane({ t, admin, draft, onDraft, onBack, onChanged }: { t: Ticket; admin: Admin; draft: string; onDraft: (v: string) => void; onBack: () => void; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<'in_progress' | 'closed' | null>(null)
  const toast = useToast()
  const closed = t.status === 'closed'
  const send = async () => {
    if (!draft.trim() || busy) return
    setBusy(true)
    try { await post(`/admin/support/tickets/${t.id}/replies`, { body: draft.trim() }); onDraft(''); toast('Reply sent.'); onChanged() }
    catch (e) { toast(e instanceof Error ? e.message : 'Could not send reply', 'err') } finally { setBusy(false) }
  }
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send() } }
  return (
    <section className="inbox-pane" aria-label={`Ticket: ${t.subject}`}>
      <header>
        <button className="icon-btn back-btn" aria-label="Back to tickets" onClick={onBack}><ArrowLeft size={20} /></button>
        <Avatar name={t.display_name || t.username} />
        <div className="grow"><b className="clip" style={{ display: 'block', maxWidth: 'none' }}>{t.subject}</b><small>{t.display_name || t.username} · @{t.username} · opened {fmtDate(t.created_at)}</small></div>
        <Pill value={t.status} />
        <PrintButton iconOnly label="Print this ticket" spec={(): Spec<{ who: string; at?: string; body: string }> => ({
          title: `Support ticket: ${t.subject}`, subtitle: `From ${t.display_name || t.username} (@${t.username}) · ${label(t.status)} · opened ${fmtDate(t.created_at)} · ${stamp(admin.username)}`, filename: `ticket-${t.id}`,
          cols: [{ header: 'From', value: (r) => r.who }, { header: 'When', value: (r) => fmtDate(r.at) }, { header: 'Message', value: (r) => r.body }],
          rows: [{ who: `@${t.username}`, at: t.created_at, body: t.body }, ...t.replies.map((r) => ({ who: r.author_role === 'USER' ? `@${t.username}` : `@${r.author_username ?? 'admin'} (admin)`, at: r.created_at, body: r.body }))],
        })} />
      </header>
      <div className="inbox-body">
        <div className="thread">
          <div className="bubble"><small>@{t.username}</small><p>{t.body}</p></div>
          {t.replies.map((r) => (
            <div key={r.id} className={`bubble ${r.author_role === 'USER' ? '' : 'admin'}`}>
              <small>{r.author_role === 'USER' ? `@${t.username}` : r.author_username === admin.username ? 'You' : `@${r.author_username ?? 'admin'}`} · {ago(r.created_at)}</small><p>{r.body}</p>
            </div>))}
        </div>
      </div>
      <div className="inbox-foot">
        {closed ? <small>This ticket is closed.</small> : <>
          <textarea rows={3} maxLength={2000} aria-label="Your reply" value={draft} onChange={(e) => onDraft(e.target.value)} onKeyDown={onKey} placeholder="Write a clear, kind answer…  (Ctrl+Enter to send)" />
          <div className="row wrap">
            <button className="btn primary" disabled={!draft.trim() || busy} onClick={() => void send()}>{busy ? <LoaderCircle className="spin" size={16} /> : <Send size={16} />}Send reply</button>
            {t.status !== 'in_progress' && <button className="btn" onClick={() => setStatus('in_progress')}>Mark in progress</button>}
            <button className="btn ghost" onClick={() => setStatus('closed')}><CheckCheck size={16} />Close ticket</button>
          </div></>}
      </div>
      {status && <ActionDialog title={status === 'closed' ? 'Close ticket' : 'Mark in progress'} confirm="Confirm" intro="The user will see the new status."
        onClose={() => setStatus(null)} onSubmit={async (reason) => { await patch(`/admin/support/tickets/${t.id}/status`, { status, reason }); toast('Ticket updated.'); onChanged() }} />}
    </section>
  )
}
