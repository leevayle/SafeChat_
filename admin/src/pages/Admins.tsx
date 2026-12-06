import { useState } from 'react'
import { LoaderCircle, MessagesSquare, Search, ShieldCheck, ShieldOff, UserCog, UserPlus, Users } from 'lucide-react'
import { post, qs, type Admin, type Paged } from '../api'
import type { Go } from '../App'
import { ChatPanel } from '../chat/ChatPanel'
import { stamp, type Col } from '../export'
import { ExportBar } from '../ExportBar'
import { toPage, toSize, useUrlState, usePaged } from '../listState'
import type { RoleRequest, UserRow } from '../types'
import { ActionDialog, Avatar, Empty, ErrorBox, Modal, NoResults, PageHead, Pager, Pill, Seg, SkTable, SkPager, Tabs, ago, fmtDate, label, useDebounced, useFetch, useToast, type SkCol } from '../ui'

type Tab = 'team' | 'requests' | 'chat'
const teamCols: Col<UserRow>[] = [
  { header: 'Name', value: (u) => u.display_name || u.username }, { header: 'Username', value: (u) => `@${u.username}` },
  { header: 'Role', value: (u) => (u.account_role === 'SUPER_ADMIN' ? 'Superadmin' : 'Admin') }, { header: 'Presence', value: (u) => (u.online ? 'Online' : u.last_seen ? `Last seen ${fmtDate(u.last_seen)}` : 'Offline') },
  { header: 'Admin since', value: (u) => fmtDate(u.created_at) },
]
const requestCols: Col<RoleRequest>[] = [
  { header: 'User', value: (r) => `@${r.target_username ?? ''}` }, { header: 'Requested by', value: (r) => `@${r.requester_username ?? ''}` }, { header: 'Reason', value: (r) => r.reason },
  { header: 'Status', value: (r) => label(r.status) }, { header: 'Created', value: (r) => fmtDate(r.created_at) }, { header: 'Decided', value: (r) => (r.decided_at ? fmtDate(r.decided_at) : '') }, { header: 'Decision note', value: (r) => r.decision_reason },
]
const ACCESS_SK: SkCol[] = [{ h: 'User', kind: 'two' }, { h: 'Requested by', kind: 'short' }, { h: 'Reason', kind: 'two' }, { h: 'Status', kind: 'pill' }, { h: 'Created', kind: 'short' }, { kind: 'btns' }]

export function AdminsPage({ admin, params, go }: { admin: Admin; params: Record<string, string>; go: Go }) {
  const tab: Tab = params.tab === 'requests' || params.tab === 'chat' ? params.tab : 'team'
  const pending = useFetch<RoleRequest[]>(`/admin/role-requests${qs({ status: 'pending' })}`, 60_000)
  const sup = admin.role === 'SUPER_ADMIN'
  const set = (t: Tab) => go('admins', t === 'team' ? {} : { tab: t })
  return (
    <>
      {tab !== 'chat' && <PageHead eyebrow="PEOPLE" title="Admins" sub="Your team, their access, and a place to talk with the people you serve." />}
      <Tabs<Tab> value={tab} onChange={set} tabs={[
        { id: 'team', label: 'Team', icon: <Users size={16} /> },
        { id: 'requests', label: 'Access requests', icon: <ShieldCheck size={16} />, n: sup ? pending.data?.length : undefined },
        { id: 'chat', label: 'My chats', icon: <MessagesSquare size={16} /> },
      ]} />
      {tab === 'team' && <TeamTab admin={admin} go={go} />}
      {tab === 'requests' && <RequestsTab admin={admin} onChanged={() => void pending.reload()} />}
      {tab === 'chat' && <ChatPanel admin={admin} openWith={params.with} />}
    </>
  )
}

/* ---------- Team ---------- */

function TeamTab({ admin, go }: { admin: Admin; go: Go }) {
  const sup = admin.role === 'SUPER_ADMIN'
  const [q, setQ] = useState('')
  const [revoke, setRevoke] = useState<UserRow | null>(null)
  const [invite, setInvite] = useState(false)
  const toast = useToast()
  const { data, error, loading, reload } = useFetch<Paged<UserRow>>(`/admin/users${qs({ role: 'staff', page_size: 100 })}`, 60_000)
  // A server without the role filter would return everyone, so keep only administrators here as well.
  const team = (data?.items ?? []).filter((u) => u.account_role === 'ADMIN' || u.account_role === 'SUPER_ADMIN')
    .filter((u) => !q.trim() || `${u.display_name ?? ''} ${u.username}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Number(b.account_role === 'SUPER_ADMIN') - Number(a.account_role === 'SUPER_ADMIN') || Number(b.online) - Number(a.online))
  return (
    <>
      <div className="toolbar">
        <div className="search"><Search size={18} /><input placeholder="Search the team" aria-label="Search the team" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <ExportBar disabled={loading || !team.length} spec={() => ({ title: 'SafeChat admin team', subtitle: `${team.length} ${team.length === 1 ? 'administrator' : 'administrators'} · ${stamp(admin.username)}`, filename: 'safechat-admin-team', cols: teamCols, rows: team })} />
        <button className="btn primary" onClick={() => setInvite(true)}><UserPlus size={16} />Add an admin</button>
      </div>
      {error && <ErrorBox text={error} retry={reload} />}
      {loading ? <div className="team">{[0, 1, 2].map((i) => <div key={i} className="card team-card"><SkTable cols={[{ kind: 'two' }]} rows={2} /></div>)}</div>
        : !team.length ? <div className="card">{q ? <NoResults text="No one on the team matches." onReset={() => setQ('')} /> : <Empty text="No administrators found." />}</div>
        : (
          <div className="team reveal">
            {team.map((u) => {
              const me = u.username === admin.username
              return (
                <article key={u.id} className={`card team-card ${me ? 'me' : ''}`}>
                  <Avatar name={u.display_name || u.username} photo={undefined} online={u.online} size="xl" />
                  <div><b>{u.display_name || u.username}{me ? ' (you)' : ''}</b><small>@{u.username}</small></div>
                  <div className="meta-line"><Pill value="admin" text={u.account_role === 'SUPER_ADMIN' ? 'superadmin' : 'admin'} /><Pill value={u.online ? 'online' : 'mute'} text={u.online ? 'online' : `seen ${ago(u.last_seen)}`} /></div>
                  <small>Admin since {fmtDate(u.created_at).split(',')[0]}</small>
                  {!me && <div className="actions">
                    <button className="btn sm soft" onClick={() => go('admins', { tab: 'chat', with: u.id })}><MessagesSquare size={14} />Message</button>
                    {sup && u.account_role === 'ADMIN' && <button className="btn sm" onClick={() => setRevoke(u)}><ShieldOff size={14} />Revoke</button>}
                  </div>}
                </article>
              )
            })}
          </div>
        )}
      {!sup && <p className="muted" style={{ marginTop: 14 }}>Only a superadmin can approve new admins or revoke access.</p>}
      {invite && <RequestAccess onClose={() => setInvite(false)} onDone={() => { toast('Request sent for superadmin review.'); go('admins', { tab: 'requests' }) }} />}
      {revoke && <ActionDialog title="Revoke admin access" danger confirm="Revoke" intro={<>@{revoke.username} will immediately lose administrator rights.</>} onClose={() => setRevoke(null)}
        onSubmit={async (reason) => { await post(`/admin/users/${revoke.id}/revoke-admin`, { reason }); toast('Admin access revoked.'); void reload() }} />}
    </>
  )
}

/** Pick a user, say why, and send the request to the superadmins. */
function RequestAccess({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [q, setQ] = useState('')
  const dq = useDebounced(q, 300).trim()
  const [pick, setPick] = useState<UserRow | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const found = useFetch<Paged<UserRow>>(dq.length >= 2 ? `/admin/users${qs({ q: dq, status: 'active', page_size: 8 })}` : null)
  const people = (found.data?.items ?? []).filter((u) => u.account_role === 'USER' || u.account_role === 'MODERATOR')
  const submit = async () => {
    if (!pick) return
    setBusy(true); setErr('')
    try { await post('/admin/role-requests', { user_id: pick.id, reason: reason.trim() }); onDone(); onClose() }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not send the request') } finally { setBusy(false) }
  }
  return (
    <Modal title="Add an admin" onClose={onClose}>
      <div className="stack">
        {!pick ? <>
          <p className="muted">Find the person by name or username. A superadmin reviews every request before access is granted.</p>
          <div className="search" style={{ flex: 'none' }}><Search size={17} /><input autoFocus placeholder="Search active users" aria-label="Search users" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <div style={{ minHeight: 120 }}>
            {dq.length < 2 ? <p className="muted" style={{ margin: 0 }}>Type at least 2 characters.</p>
              : found.loading ? <div className="row"><LoaderCircle className="spin" size={16} /><span className="muted">Searching…</span></div>
              : !people.length ? <p className="muted" style={{ margin: 0 }}>No eligible users found for “{dq}”.</p>
              : people.map((u) => (
                <button key={u.id} className="person" onClick={() => setPick(u)}>
                  <Avatar name={u.display_name || u.username} online={u.online} />
                  <div className="grow"><b style={{ display: 'block' }}>{u.display_name || u.username}</b><small>@{u.username}</small></div>
                </button>))}
          </div>
        </> : <>
          <div className="person" style={{ background: 'var(--surface-2)' }}><Avatar name={pick.display_name || pick.username} /><div className="grow"><b style={{ display: 'block' }}>{pick.display_name || pick.username}</b><small>@{pick.username}</small></div><button className="btn sm ghost" onClick={() => setPick(null)}>Change</button></div>
          <label className="field"><span>Why should they be an admin? <small>(shown to the superadmin and saved in the audit log)</small></span>
            <textarea rows={3} maxLength={500} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Their role and what they will help with" /></label>
          {err && <ErrorBox text={err} />}
          <div className="row end"><button className="btn ghost" onClick={onClose}>Cancel</button>
            <button className="btn primary" disabled={busy || reason.trim().length < 3} onClick={() => void submit()}>{busy && <LoaderCircle className="spin" size={16} />}Send request</button></div>
        </>}
      </div>
    </Modal>
  )
}

/* ---------- Access requests ---------- */

function RequestsTab({ admin, onChanged }: { admin: Admin; onChanged: () => void }) {
  const [u, setU] = useUrlState({ rs: 'pending', page: '1', size: '25' })
  const f = u.rs, page = toPage(u.page), size = toSize(u.size)
  const [act, setAct] = useState<{ r: RoleRequest; kind: 'approve' | 'reject' } | null>(null)
  const toast = useToast()
  const { data, error, loading, reload } = useFetch<RoleRequest[]>(`/admin/role-requests${qs({ status: f === 'all' ? '' : f })}`)
  const sup = admin.role === 'SUPER_ADMIN'
  const shown = usePaged(data ?? [], page, size)
  return (
    <>
      <div className="callout"><UserCog size={20} /><div><b>Two-person control</b><p>Admins can request access for a user; only a superadmin can approve or reject it. Every decision is audited.</p></div></div>
      <div className="toolbar"><Seg value={f} onChange={(v) => setU({ rs: v === '' ? 'all' : v, page: '1' })} options={[{ id: 'pending', label: 'Pending' }, { id: 'approved', label: 'Approved' }, { id: 'rejected', label: 'Rejected' }, { id: 'all', label: 'All' }]} />
        <span className="grow" /><ExportBar disabled={loading || !data?.length} spec={() => ({ title: 'SafeChat admin access requests', subtitle: `${f === 'all' ? 'All statuses' : `Status: ${label(f)}`} · ${(data ?? []).length} requests · ${stamp(admin.username)}`, filename: 'safechat-admin-requests', cols: requestCols, rows: data ?? [] })} /></div>
      {error && <ErrorBox text={error} retry={reload} />}
      <div className="card">{loading ? <SkTable cols={ACCESS_SK} rows={4} /> : !data?.length ? <Empty text="No requests in this view." /> : (
        <div className="table-wrap"><table><thead><tr><th>User</th><th>Requested by</th><th>Reason</th><th>Status</th><th>Created</th><th /></tr></thead><tbody>{shown.map((r) => (
          <tr key={r.id}><td><b>@{r.target_username}</b><small className="sub">{(r.target_role ?? '').toLowerCase()}</small></td><td>@{r.requester_username}</td>
            <td><span className="clip" style={{ display: 'block' }}>{r.reason}</span>{r.decision_reason && <small className="sub">Decision: {r.decision_reason}</small>}</td>
            <td><Pill value={r.status} /></td><td>{ago(r.created_at)}</td>
            <td>{sup && r.status === 'pending' ? <div className="row end"><button className="btn sm" onClick={() => setAct({ r, kind: 'reject' })}>Reject</button><button className="btn sm primary" onClick={() => setAct({ r, kind: 'approve' })}>Approve</button></div> : <small>{r.status === 'pending' ? 'Awaiting superadmin' : fmtDate(r.decided_at)}</small>}</td></tr>))}</tbody></table></div>)}
        {loading ? <SkPager /> : !!data?.length && <Pager page={page} total={data.length} size={size} onPage={(p) => setU({ page: String(p) })} onSize={(n) => setU({ size: String(n), page: '1' })} />}</div>
      {act && <ActionDialog title={act.kind === 'approve' ? 'Approve admin access' : 'Reject request'} danger={act.kind === 'reject'} confirm={act.kind === 'approve' ? 'Grant admin' : 'Reject'}
        intro={<>Request for <b>@{act.r.target_username}</b>.</>} onClose={() => setAct(null)}
        onSubmit={async (reason) => { await post(`/admin/role-requests/${act.r.id}/${act.kind}`, { reason }); toast('Decision recorded.'); void reload(); onChanged() }} />}
    </>
  )
}
