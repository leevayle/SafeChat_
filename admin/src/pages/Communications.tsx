import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  Bold, Calendar, Clock, ImagePlus, Inbox, Italic, LoaderCircle, Mail, Megaphone,
  Bell, Send, Underline, X, Eye, LayoutDashboard, Plus, CheckCircle2,
} from 'lucide-react'
import { post, qs, type Admin, type Paged } from '../api'
import { Empty, ErrorBox, PageHead, Pager, Pill, Seg, Sk, useFetch, useToast, ago, fmtDate } from '../ui'
import { toPage, toSize, useUrlState } from '../listState'

type Audience = 'all' | 'premium' | 'pro' | 'custom'
type Channel = 'inbox' | 'notification' | 'email'

type Reactions = { thumbs_up: number; fist_bump: number; thumbs_down: number }

type CommRow = {
  id: string
  audience: Audience
  channels?: Channel[]
  channel?: string
  title?: string | null
  body?: string | null
  media_attachments?: { url?: string; type?: string; mime_type?: string; name?: string }[]
  target_count: number
  inbox_delivered?: number
  notifications_delivered?: number
  email_delivered?: number
  reactions?: Reactions
  status?: string
  schedule_at?: string | null
  actor_username?: string
  created_at?: string
}

type Dash = {
  audience: { all: number; premium: number; pro: number }
  sent_total: number
  scheduled_total: number
  pending_total?: number
  sent_this_week: number
  reactions: Reactions
  targets_reached: number
  latest: CommRow[]
  upcoming: CommRow[]
  pending?: CommRow[]
}

const AUDIENCE_LABEL: Record<Audience, string> = {
  all: 'All users',
  premium: 'Premium',
  pro: 'Pro',
  custom: 'Custom',
}

const FRESH = { page: '1', size: '25', status: '' }

function mdToHtml(src: string): string {
  const esc = src
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
  return esc
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/__(.+?)__/g, '<u>$1</u>')
    .replace(/\n/g, '<br/>')
}

function ReactPills({ r }: { r?: Reactions }) {
  const x = r || { thumbs_up: 0, fist_bump: 0, thumbs_down: 0 }
  return (
    <span style={{ display: 'inline-flex', gap: 8, fontSize: 12, fontWeight: 600 }}>
      <span title="Thumbs up">👍 {x.thumbs_up}</span>
      <span title="Fist bump">👊 {x.fist_bump}</span>
      <span title="Thumbs down">👎 {x.thumbs_down}</span>
    </span>
  )
}

function UserPreviewShell({
  title,
  body,
  media,
  onClose,
  onConfirmSend,
  onSubmitApproval,
  onSchedule,
  busy,
  isSuper,
}: {
  title: string
  body: string
  media: { url: string; name?: string }[]
  onClose: () => void
  onConfirmSend: () => void
  onSubmitApproval: () => void
  onSchedule: () => void
  busy: boolean
  isSuper: boolean
}) {
  const [reacts, setReacts] = useState<Record<string, number>>({ '👍': 0, '👊': 0, '👎': 0 })
  const [mine, setMine] = useState<string | null>(null)
  const time = useMemo(() => {
    const d = new Date()
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  }, [])

  const toggle = (e: string) => {
    setReacts((prev) => {
      const next = { ...prev }
      if (mine && mine !== e) next[mine] = Math.max(0, (next[mine] || 0) - 1)
      if (mine === e) {
        next[e] = Math.max(0, (next[e] || 0) - 1)
        setMine(null)
      } else {
        next[e] = (next[e] || 0) + 1
        setMine(e)
      }
      return next
    })
  }

  return (
    <div
      role="dialog"
      aria-modal
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 80,
        background: 'rgba(8,12,24,0.55)',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(420px, 100%)',
          maxHeight: '92vh',
          borderRadius: 20,
          overflow: 'hidden',
          background: '#f6f3fb',
          boxShadow: '0 24px 80px rgba(0,0,0,0.35)',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            padding: '12px 8px 12px 8px',
            background: 'rgba(255,255,255,0.92)',
            borderBottom: '1px solid rgba(0,0,0,0.06)',
            backdropFilter: 'blur(8px)',
            minHeight: 64,
          }}
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="Back"
            style={{
              display: 'flex',
              height: 40,
              width: 40,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 999,
              border: 'none',
              background: 'transparent',
              cursor: 'pointer',
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 12H5" />
              <path d="M12 19l-7-7 7-7" />
            </svg>
          </button>
          <img src="/safechat-mark.svg" alt="" width={40} height={40} style={{ borderRadius: 999 }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: 15 }}>
              SafeChat
              <span
                style={{
                  width: 15,
                  height: 15,
                  borderRadius: 99,
                  background: '#1DA1F2',
                  color: '#fff',
                  fontSize: 10,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                ✓
              </span>
            </div>
            <div style={{ fontSize: 12, color: '#8b8798', fontWeight: 600 }}>@safechat</div>
          </div>
        </div>

        <div
          style={{
            flex: 1,
            overflow: 'auto',
            padding: '16px 12px 24px',
            backgroundColor: '#f3eef9',
          }}
        >
          <div style={{ textAlign: 'center', marginBottom: 14 }}>
            <span
              style={{
                display: 'inline-block',
                background: '#fff',
                borderRadius: 999,
                padding: '4px 12px',
                fontSize: 11,
                fontWeight: 700,
                color: '#7a7488',
                boxShadow: '0 1px 2px rgba(0,0,0,0.06)',
              }}
            >
              Today · Preview
            </span>
          </div>

          <div
            style={{
              maxWidth: '88%',
              background: '#fff',
              borderRadius: 16,
              padding: '12px 14px',
              boxShadow: '0 2px 10px rgba(80,40,120,0.08)',
              border: '1px solid rgba(0,0,0,0.04)',
            }}
          >
            {title && <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 6 }}>{title}</div>}
            <div
              style={{ fontSize: 14, lineHeight: 1.45, color: '#1a1523' }}
              dangerouslySetInnerHTML={{ __html: mdToHtml(body || '') }}
            />
            {media.map((m, i) => (
              <div key={i} style={{ marginTop: 10 }}>
                <img src={m.url} alt="" style={{ maxWidth: '100%', borderRadius: 12, display: 'block' }} />
              </div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8, fontSize: 11, color: '#9a94a8', fontWeight: 600 }}>
              {time}
            </div>
            <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
              {(['👍', '👊', '👎'] as const).map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => toggle(e)}
                  style={{
                    border: mine === e ? '1.5px solid #7B2CBF' : '1px solid #e6e1ef',
                    background: mine === e ? 'rgba(123,44,191,0.08)' : '#faf8fc',
                    borderRadius: 999,
                    padding: '4px 10px',
                    fontSize: 13,
                    cursor: 'pointer',
                  }}
                >
                  {e} {reacts[e] ? reacts[e] : ''}
                </button>
              ))}
            </div>
          </div>
          <p style={{ textAlign: 'center', fontSize: 11, color: '#9a94a8', marginTop: 18, fontWeight: 600 }}>
            Dummy preview — reactions stay local. Nothing is sent yet.
          </p>
        </div>

        <div
          style={{
            padding: '10px 12px',
            background: '#fff',
            borderTop: '1px solid #ece8f4',
            fontSize: 12,
            fontWeight: 600,
            color: '#8b8798',
            textAlign: 'center',
          }}
        >
          Replies disabled · react with 👍 👊 👎
        </div>

        <div style={{ display: 'flex', gap: 8, padding: 12, background: '#fff', borderTop: '1px solid #ece8f4', flexWrap: 'wrap' }}>
          <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>
            Edit
          </button>
          <button type="button" className="btn ghost" onClick={onSchedule} disabled={busy}>
            <Calendar size={15} /> Schedule
          </button>
          <span style={{ flex: 1 }} />
          {!isSuper && (
            <button type="button" className="btn primary" onClick={onSubmitApproval} disabled={busy}>
              {busy ? <LoaderCircle className="spin" size={16} /> : <Send size={16} />}
              {busy ? 'Submitting…' : 'Submit for approval'}
            </button>
          )}
          {isSuper && (
            <button type="button" className="btn primary" onClick={onConfirmSend} disabled={busy}>
              {busy ? <LoaderCircle className="spin" size={16} /> : <Send size={16} />}
              {busy ? 'Sending…' : 'Send now'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function StatCard({ label, value, sub, icon }: { label: string; value: ReactNode; sub?: string; icon: ReactNode }) {
  return (
    <div className="card" style={{ padding: 16, display: 'grid', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--muted)' }}>
        {icon}
        <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0.3 }}>{label}</span>
      </div>
      <div style={{ fontSize: 26, fontWeight: 800, lineHeight: 1.1 }}>{value}</div>
      {sub && <div className="muted" style={{ fontSize: 12 }}>{sub}</div>}
    </div>
  )
}

export function CommunicationsPage({ admin }: { admin: Admin }) {
  const isSuper = admin.role === 'SUPER_ADMIN'
  const toast = useToast()
  const [f, setF] = useUrlState(FRESH)
  const page = toPage(f.page)
  const size = toSize(f.size)
  const statusFilter = f.status || ''

  const dash = useFetch<Dash>('/admin/communications/dashboard', 45_000)
  const history = useFetch<Paged<CommRow> & { items?: CommRow[] }>(
    `/admin/communications${qs({ page, page_size: size, status: statusFilter || undefined })}`,
    30_000,
  )

  const [mode, setMode] = useState<'dash' | 'compose'>('dash')
  const [audience, setAudience] = useState<Audience>('all')
  const [channels, setChannels] = useState<Channel[]>(['inbox'])
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [customIds, setCustomIds] = useState('')
  const [media, setMedia] = useState<{ url: string; name?: string; mime_type?: string; type?: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [scheduleLocal, setScheduleLocal] = useState('')
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [atMenu, setAtMenu] = useState<{ top: number; left: number } | null>(null)

  const loadIntoCompose = (row: CommRow) => {
    setAudience((row.audience as Audience) || 'all')
    setChannels((row.channels as Channel[]) || ['inbox'])
    setTitle(row.title || '')
    setBody(row.body || '')
    setMedia(
      (row.media_attachments || [])
        .filter((m) => m.url)
        .map((m) => ({
          url: String(m.url),
          name: m.name,
          mime_type: m.mime_type,
          type: m.type || 'image',
        })),
    )
    setCustomIds('')
    setMode('compose')
    setPreviewOpen(false)
  }

  const insertToken = (token: string) => {
    const el = bodyRef.current
    if (!el) {
      setBody((b) => b + token)
      setAtMenu(null)
      return
    }
    const start = el.selectionStart ?? body.length
    // Remove trailing @ if user typed it
    let s = start
    if (s > 0 && body[s - 1] === '@') s -= 1
    const next = body.slice(0, s) + token + body.slice(start)
    setBody(next)
    setAtMenu(null)
    requestAnimationFrame(() => {
      el.focus()
      const pos = s + token.length
      el.setSelectionRange(pos, pos)
    })
  }

  const onBodyKeyUp = () => {
    const el = bodyRef.current
    if (!el) return
    const pos = el.selectionStart ?? 0
    if (pos > 0 && body[pos - 1] === '@') {
      const rect = el.getBoundingClientRect()
      // Approximate caret position near bottom of textarea
      setAtMenu({ top: rect.bottom - 8, left: rect.left + 12 })
    } else {
      setAtMenu(null)
    }
  }

  const approve = async (id: string) => {
    try {
      const res = await post<{ status: string; target_count?: number }>(`/admin/communications/${id}/approve`, {})
      toast(res.status === 'scheduled' ? 'Approved & scheduled' : `Approved & sent to ${res.target_count ?? 0} users`, 'ok')
      void history.reload()
      void dash.reload()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Approve failed', 'err')
    }
  }

  const reject = async (id: string) => {
    try {
      await post(`/admin/communications/${id}/reject`, { reason: 'Rejected by superadmin' })
      toast('Rejected', 'ok')
      void history.reload()
      void dash.reload()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Reject failed', 'err')
    }
  }

  const counts = dash.data?.audience
  const estimated = useMemo(() => {
    if (audience === 'custom') {
      return customIds.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean).length
    }
    if (!counts) return null
    return counts[audience === 'all' ? 'all' : audience] ?? null
  }, [audience, counts, customIds])

  const items = (history.data as any)?.items ?? []
  const total = (history.data as any)?.total ?? 0
  const pages = (history.data as any)?.pages ?? 1

  const canPreview =
    (body.trim().length > 0 || title.trim().length > 0 || media.length > 0) &&
    channels.length > 0 &&
    (audience !== 'custom' || customIds.trim().length > 0)

  const wrapSelection = (before: string, after: string) => {
    const el = bodyRef.current
    if (!el) {
      setBody((b) => `${before}${b}${after}`)
      return
    }
    const start = el.selectionStart ?? 0
    const end = el.selectionEnd ?? 0
    const selected = body.slice(start, end) || 'text'
    const next = body.slice(0, start) + before + selected + after + body.slice(end)
    setBody(next)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + before.length, start + before.length + selected.length)
    })
  }

  const toggleChannel = (c: Channel) => {
    setChannels((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]))
  }

  const onPickMedia = (file: File | null) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result || '')
      if (!url) return
      setMedia((m) => [
        ...m,
        {
          url,
          name: file.name,
          mime_type: file.type,
          type: file.type.startsWith('image/') ? 'image' : 'file',
        },
      ])
    }
    reader.readAsDataURL(file)
  }

  const payload = (scheduleIso?: string | null) => {
    const user_ids =
      audience === 'custom'
        ? customIds.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean)
        : undefined
    return {
      audience,
      channels,
      title: title.trim() || null,
      body: body.trim(),
      user_ids,
      media_attachments: media.map((m) => ({
        url: m.url,
        name: m.name,
        mime_type: m.mime_type,
        type: m.type || 'image',
      })),
      format: 'markdown',
      schedule_at: scheduleIso || null,
    }
  }

  const doSend = async (scheduleIso?: string | null, opts?: { submitOnly?: boolean }) => {
    if (!canPreview) return
    setBusy(true)
    try {
      const bodyPayload = { ...payload(scheduleIso), submit_only: !!opts?.submitOnly }
      const res = await post<{
        target_count: number
        status: string
        inbox_delivered?: number
        notifications_delivered?: number
        email_delivered?: number
      }>('/admin/communications', bodyPayload)
      if (res.status === 'pending_approval') {
        toast('Submitted for superadmin approval', 'ok')
      } else if (res.status === 'scheduled') {
        toast(`Scheduled for ${estimated != null ? estimated.toLocaleString() : 'selected'} users`, 'ok')
      } else {
        toast(
          `Sent to ${res.target_count.toLocaleString()} · inbox ${res.inbox_delivered || 0} · notif ${res.notifications_delivered || 0} · email ${res.email_delivered || 0}`,
          'ok',
        )
      }
      setTitle('')
      setBody('')
      setCustomIds('')
      setMedia([])
      setPreviewOpen(false)
      setScheduleOpen(false)
      setMode('dash')
      void history.reload()
      void dash.reload()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to send', 'err')
    } finally {
      setBusy(false)
    }
  }

  const submitSchedule = (e: FormEvent) => {
    e.preventDefault()
    if (!scheduleLocal) {
      toast('Pick a date and time', 'err')
      return
    }
    const dt = new Date(scheduleLocal)
    if (Number.isNaN(dt.getTime()) || dt.getTime() <= Date.now()) {
      toast('Schedule time must be in the future', 'err')
      return
    }
    void doSend(dt.toISOString())
  }

  return (
    <>
      <PageHead
        eyebrow="BUSINESS"
        title="Communications"
        sub="Broadcast official SafeChat messages to inbox, notifications, or email. Recipients can react — not reply."
        action={
          mode === 'dash' ? (
            <button type="button" className="btn primary" onClick={() => setMode('compose')}>
              <Plus size={16} /> Compose
            </button>
          ) : (
            <button type="button" className="btn ghost" onClick={() => setMode('dash')}>
              <LayoutDashboard size={16} /> Dashboard
            </button>
          )
        }
      />

      {mode === 'dash' && (
        <>
          {dash.error && <ErrorBox text={dash.error} retry={dash.reload} />}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 16 }}>
            <StatCard
              label="SENT"
              value={dash.loading && !dash.data ? <Sk w={48} h={28} /> : (dash.data?.sent_total ?? 0).toLocaleString()}
              sub={`${dash.data?.sent_this_week ?? 0} this week`}
              icon={<Megaphone size={15} />}
            />
            <StatCard
              label="SCHEDULED"
              value={dash.loading && !dash.data ? <Sk w={48} h={28} /> : (dash.data?.scheduled_total ?? 0).toLocaleString()}
              sub="Waiting to go out"
              icon={<Calendar size={15} />}
            />
            <StatCard
              label="PENDING"
              value={dash.loading && !dash.data ? <Sk w={48} h={28} /> : (dash.data?.pending_total ?? 0).toLocaleString()}
              sub="Awaiting superadmin"
              icon={<Clock size={15} />}
            />
            <StatCard
              label="REACH"
              value={dash.loading && !dash.data ? <Sk w={48} h={28} /> : (dash.data?.targets_reached ?? 0).toLocaleString()}
              sub={counts ? `${counts.all.toLocaleString()} active · ${counts.premium.toLocaleString()} premium` : 'Audience'}
              icon={<Inbox size={15} />}
            />
            <StatCard
              label="FEEDBACK"
              value={<ReactPills r={dash.data?.reactions} />}
              sub="Across all sends"
              icon={<span style={{ fontSize: 14 }}>💬</span>}
            />
          </div>


          {!!(dash.data?.pending?.length) && (
            <div className="card" style={{ padding: 0, overflow: 'hidden', marginBottom: 16, borderColor: 'color-mix(in oklab, #f59e0b 40%, var(--line))' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                Awaiting approval
                <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>{dash.data?.pending_total ?? dash.data.pending.length}</span>
              </div>
              {dash.data.pending.map((row) => (
                <div key={row.id} style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', display: 'grid', gap: 8 }}>
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => loadIntoCompose(row)}
                    style={{ cursor: 'pointer' }}
                  >
                    <div style={{ fontWeight: 700, fontSize: 13 }}>{row.title || (row.body || '').slice(0, 80) || 'Untitled'}</div>
                    <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                      {AUDIENCE_LABEL[row.audience] || row.audience} · by @{row.actor_username || 'admin'} · {row.created_at ? ago(row.created_at) : ''}
                    </div>
                  </div>
                  {isSuper && (
                    <div style={{ display: 'flex', gap: 8 }} onClick={(e) => e.stopPropagation()}>
                      <button type="button" className="btn primary sm" onClick={() => void approve(row.id)}>Approve &amp; send</button>
                      <button type="button" className="btn ghost sm" onClick={() => void reject(row.id)}>Reject</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16, marginBottom: 16 }}>
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 700 }}>Latest sends</div>
              {!dash.data?.latest?.length ? (
                <Empty text="No sends yet." />
              ) : (
                dash.data.latest.map((row) => (
                  <div
                    key={row.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => loadIntoCompose(row)}
                    onKeyDown={(e) => e.key === 'Enter' && loadIntoCompose(row)}
                    style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', cursor: 'pointer' }}
                  >
                    <div style={{ fontWeight: 700, fontSize: 13 }}>{row.title || (row.body || '').slice(0, 80) || 'Untitled'}</div>
                    <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                      {AUDIENCE_LABEL[row.audience] || row.audience} · {(row.channels || []).join(', ')} · {row.created_at ? ago(row.created_at) : ''}
                    </div>
                    <div style={{ marginTop: 6 }}>
                      <ReactPills r={row.reactions} />
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', fontWeight: 700 }}>Upcoming scheduled</div>
              {!dash.data?.upcoming?.length ? (
                <Empty text="Nothing scheduled." />
              ) : (
                dash.data.upcoming.map((row) => (
                  <div key={row.id} style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>{row.title || (row.body || '').slice(0, 80) || 'Untitled'}</div>
                    <div className="muted" style={{ fontSize: 12, marginTop: 4, display: 'flex', gap: 6, alignItems: 'center' }}>
                      <Clock size={12} />
                      {row.schedule_at ? fmtDate(row.schedule_at) : '—'}
                      <span>· {AUDIENCE_LABEL[row.audience] || row.audience}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 15 }}>All communications</strong>
              <span className="grow" />
              <Seg<string>
                value={statusFilter}
                onChange={(v) => setF({ status: v, page: '1' })}
                options={[
                  { id: '', label: 'All' },
                  { id: 'sent', label: 'Sent' },
                  { id: 'scheduled', label: 'Scheduled' },
                ]}
              />
            </div>
            {history.error && (
              <div style={{ padding: 12 }}>
                <ErrorBox text={history.error} retry={history.reload} />
              </div>
            )}
            <div style={{ maxHeight: 480, overflow: 'auto' }}>
              {history.loading && !items.length ? (
                [0, 1, 2, 3].map((i) => (
                  <div key={i} style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
                    <Sk w="50%" h={14} />
                    <Sk w="80%" h={12} style={{ marginTop: 6 }} />
                  </div>
                ))
              ) : !items.length ? (
                <Empty text="No communications yet." />
              ) : (
                items.map((row: CommRow) => (
                  <article
                    key={row.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => loadIntoCompose(row)}
                    onKeyDown={(e) => e.key === 'Enter' && loadIntoCompose(row)}
                    style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', display: 'grid', gap: 6, cursor: 'pointer' }}
                  >
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <Pill value={row.audience} text={AUDIENCE_LABEL[row.audience] || row.audience} />
                      <Pill value={row.status || 'sent'} text={row.status || 'sent'} />
                      {(row.channels || [row.channel || 'inbox']).map((c) => (
                        <Pill key={String(c)} value={String(c)} text={String(c)} />
                      ))}
                      <span className="muted" style={{ fontSize: 12, marginLeft: 'auto' }}>
                        {row.created_at ? ago(row.created_at) : ''} · @{row.actor_username || 'admin'}
                      </span>
                    </div>
                    {row.title && <div style={{ fontWeight: 700, fontSize: 13 }}>{row.title}</div>}
                    <div className="muted" style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>
                      {(row.body || '').slice(0, 240)}
                      {(row.body || '').length > 240 ? '…' : ''}
                    </div>
                    <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                      <ReactPills r={row.reactions} />
                      <span className="muted" style={{ fontSize: 11 }}>
                        {(row.target_count || 0).toLocaleString()} targets
                        {row.inbox_delivered ? ` · ${row.inbox_delivered} inbox` : ''}
                        {row.notifications_delivered ? ` · ${row.notifications_delivered} notifs` : ''}
                        {row.email_delivered ? ` · ${row.email_delivered} email` : ''}
                        {row.schedule_at ? ` · ${fmtDate(row.schedule_at)}` : ''}
                      </span>
                    </div>
                  </article>
                ))
              )}
            </div>
            {pages > 1 && (
              <div style={{ padding: 12, borderTop: '1px solid var(--line)' }}>
                <Pager page={page} total={total} size={size} onPage={(p) => setF({ page: String(p) })} onSize={(s) => setF({ size: String(s), page: '1' })} />
              </div>
            )}
          </div>
        </>
      )}

      {mode === 'compose' && (
        <form
          className="card"
          style={{ padding: 0, overflow: 'hidden', width: '100%' }}
          onSubmit={(e) => {
            e.preventDefault()
            if (canPreview) setPreviewOpen(true)
          }}
        >
          <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--line)', display: 'flex', gap: 10, alignItems: 'center' }}>
            <Megaphone size={18} />
            <strong style={{ fontSize: 15 }}>Compose official message</strong>
            <span className="grow" />
            {counts && (
              <span className="muted" style={{ fontSize: 12 }}>
                {counts.all.toLocaleString()} active · {counts.premium.toLocaleString()} premium · {counts.pro.toLocaleString()} pro
              </span>
            )}
          </div>

          <div style={{ padding: 16, display: 'grid', gap: 14 }}>
            <div>
              <div className="muted" style={{ marginBottom: 8, fontSize: 12, fontWeight: 700 }}>Audience</div>
              <Seg<Audience>
                value={audience}
                onChange={setAudience}
                options={[
                  { id: 'all', label: 'All', n: counts?.all },
                  { id: 'premium', label: 'Premium', n: counts?.premium },
                  { id: 'pro', label: 'Pro', n: counts?.pro },
                  { id: 'custom', label: 'Custom' },
                ]}
              />
            </div>
            {audience === 'custom' && (
              <label className="field">
                <span>User IDs or @usernames</span>
                <textarea value={customIds} onChange={(e) => setCustomIds(e.target.value)} rows={3} placeholder="507f… or alice, bob" style={{ fontFamily: 'ui-monospace, monospace', fontSize: 13 }} />
              </label>
            )}

            <div>
              <div className="muted" style={{ marginBottom: 8, fontSize: 12, fontWeight: 700 }}>Channels</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {(
                  [
                    { id: 'inbox' as Channel, label: 'Inbox', icon: <Inbox size={14} /> },
                    { id: 'notification' as Channel, label: 'Notification', icon: <Bell size={14} /> },
                    { id: 'email' as Channel, label: 'Email', icon: <Mail size={14} /> },
                  ] as const
                ).map((c) => {
                  const on = channels.includes(c.id)
                  return (
                    <button key={c.id} type="button" className={`btn ${on ? 'primary' : 'ghost'} sm`} onClick={() => toggleChannel(c.id)}>
                      {c.icon} {c.label}
                    </button>
                  )
                })}
              </div>
              <p className="muted" style={{ margin: '8px 0 0', fontSize: 12 }}>
                Inbox is the official @safechat chat (reactions only). Notifications appear in the bell list. Email uses SMTP when configured.
              </p>
            </div>

            <label className="field">
              <span>Title (optional)</span>
              <input value={title} onChange={(e) => setTitle(e.target.value.slice(0, 120))} maxLength={120} placeholder="e.g. Welcome to SafeChat" />
            </label>

            <div>
              <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                <button type="button" className="btn ghost sm" onClick={() => wrapSelection('**', '**')} title="Bold">
                  <Bold size={14} />
                </button>
                <button type="button" className="btn ghost sm" onClick={() => wrapSelection('*', '*')} title="Italic">
                  <Italic size={14} />
                </button>
                <button type="button" className="btn ghost sm" onClick={() => wrapSelection('__', '__')} title="Underline">
                  <Underline size={14} />
                </button>
                <button type="button" className="btn ghost sm" onClick={() => fileRef.current?.click()} title="Add image">
                  <ImagePlus size={14} /> Media
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    onPickMedia(e.target.files?.[0] || null)
                    e.target.value = ''
                  }}
                />
              </div>
              <label className="field">
                <span>Message</span>
                <textarea
                  ref={bodyRef}
                  value={body}
                  onChange={(e) => setBody(e.target.value.slice(0, 8000))}
                  onKeyUp={onBodyKeyUp}
                  onClick={onBodyKeyUp}
                  rows={8}
                  maxLength={8000}
                  placeholder="Write the official message… Type @ for inserts. Use **bold**, *italic*, __underline__."
                />
                {atMenu && (
                  <div
                    style={{
                      position: 'fixed',
                      top: atMenu.top,
                      left: atMenu.left,
                      zIndex: 60,
                      background: 'var(--card, #fff)',
                      border: '1px solid var(--line)',
                      borderRadius: 12,
                      boxShadow: '0 12px 40px rgba(0,0,0,0.12)',
                      padding: 6,
                      minWidth: 220,
                    }}
                  >
                    {[
                      { t: '{{first_name}}', l: 'First name', d: 'Hi {{first_name}}' },
                      { t: '{{username}}', l: 'Username', d: '@handle' },
                      { t: '{{display_name}}', l: 'Display name', d: 'Full name' },
                      { t: '{{time}}', l: 'Current time', d: 'HH:MM at send' },
                      { t: '{{date}}', l: 'Current date', d: 'YYYY-MM-DD' },
                      { t: '{{day}}', l: 'Weekday', d: 'Monday…' },
                      { t: '{{link:https://example.com|Open link}}', l: 'Insert link', d: 'url|label' },
                    ].map((opt) => (
                      <button
                        key={opt.t}
                        type="button"
                        className="btn ghost sm"
                        style={{ width: '100%', justifyContent: 'flex-start', marginBottom: 2 }}
                        onClick={() => insertToken(opt.t)}
                      >
                        <span style={{ fontWeight: 700 }}>{opt.l}</span>
                        <span className="muted" style={{ marginLeft: 8, fontSize: 11 }}>{opt.d}</span>
                      </button>
                    ))}
                    <button type="button" className="btn ghost sm" style={{ width: '100%' }} onClick={() => setAtMenu(null)}>
                      Dismiss
                    </button>
                  </div>
                )}
                <span className="muted" style={{ fontSize: 11 }}>{body.length}/8000</span>
              </label>
            </div>

            {media.length > 0 && (
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {media.map((m, i) => (
                  <div key={i} style={{ position: 'relative' }}>
                    <img src={m.url} alt="" style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 12 }} />
                    <button type="button" className="btn ghost sm" style={{ position: 'absolute', top: 4, right: 4, padding: 4 }} onClick={() => setMedia((list) => list.filter((_, j) => j !== i))}>
                      <X size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="callout" style={{ margin: 0, display: 'grid', gap: 8, background: 'var(--bg-soft, var(--bg))' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <img src="/safechat-mark.svg" alt="" width={28} height={28} />
                <strong style={{ fontSize: 14 }}>SafeChat</strong>
                <span className="muted" style={{ fontSize: 12 }}>@safechat</span>
                <span className="muted" style={{ fontSize: 12, marginLeft: 'auto' }}>
                  {channels.join(' + ') || 'no channel'} · {AUDIENCE_LABEL[audience]}
                  {estimated != null ? ` · ~${estimated.toLocaleString()}` : ''}
                </span>
              </div>
              {title.trim() && <div style={{ fontWeight: 700 }}>{title.trim()}</div>}
              <div style={{ fontSize: 13, lineHeight: 1.45 }} dangerouslySetInnerHTML={{ __html: mdToHtml(body.trim() || '_Message preview…_') }} />
            </div>

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button type="button" className="btn ghost" onClick={() => setMode('dash')}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={!canPreview}>
                <Eye size={16} /> Preview as user
              </button>
            </div>
          </div>
        </form>
      )}

      {previewOpen && (
        <UserPreviewShell
          title={title.trim()}
          body={body.trim()}
          media={media}
          busy={busy}
          isSuper={isSuper}
          onClose={() => setPreviewOpen(false)}
          onConfirmSend={() => void doSend(null)}
          onSubmitApproval={() => void doSend(null, { submitOnly: true })}
          onSchedule={() => {
            setPreviewOpen(false)
            setScheduleOpen(true)
          }}
        />
      )}

      {scheduleOpen && (
        <div
          role="dialog"
          aria-modal
          style={{ position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(8,12,24,0.45)', display: 'grid', placeItems: 'center', padding: 16 }}
          onClick={() => setScheduleOpen(false)}
        >
          <form className="card" style={{ width: 'min(400px, 100%)', padding: 20, display: 'grid', gap: 14 }} onClick={(e) => e.stopPropagation()} onSubmit={submitSchedule}>
            <strong style={{ fontSize: 16 }}>Schedule send</strong>
            <label className="field">
              <span>When</span>
              <input type="datetime-local" value={scheduleLocal} onChange={(e) => setScheduleLocal(e.target.value)} required />
            </label>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="btn ghost" onClick={() => setScheduleOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn primary" disabled={busy}>
                {busy ? <LoaderCircle className="spin" size={16} /> : <CheckCircle2 size={16} />}
                Confirm schedule
              </button>
            </div>
          </form>
        </div>
      )}

      <p className="muted" style={{ fontSize: 12, marginTop: 12 }}>
        Signed in as @{admin.username}. Sends are written to the audit log. Feedback reactions: 👍 👊 👎.
      </p>
    </>
  )
}
