import { useEffect, useState } from 'react'
import { Ban, Copy, Crown, KeyRound, LogOut, Power, Search, ShieldCheck, ShieldOff, UserCheck } from 'lucide-react'
import { fetchAll, patch, post, qs, type Admin, type Paged } from '../api'
import type { Col, Spec } from '../export'
import { stamp } from '../export'
import { ExportBar } from '../ExportBar'
import { toPage, toSize, useUrlState } from '../listState'
import type { UserRow } from '../types'
import { ActionDialog, Avatar, Empty, ErrorBox, FilterTags, Modal, NoResults, PageHead, Pager, Pill, Seg, SkPager, SkTable, ago, fmtDate, label, useDebounced, useFetch, useToast, type SkCol } from '../ui'

const SK: SkCol[] = [{ h: 'User', kind: 'user' }, { h: 'Contact', kind: 'two' }, { h: 'Role', kind: 'pill' }, { h: 'Status', kind: 'pill' }, { h: 'Plan', kind: 'pillsub' }, { h: 'Joined', kind: 'short' }, { h: 'Last seen', kind: 'short' }]

type Act = { kind: 'status'; to: 'active' | 'deactivated' | 'banned' } | { kind: 'plan' } | { kind: 'sessions' } | { kind: 'reset' } | { kind: 'request-admin' } | { kind: 'revoke-admin' }
const STATUSES = [{ id: '', label: 'All' }, { id: 'active', label: 'Active' }, { id: 'pending_review', label: 'Pending review' }, { id: 'deactivated', label: 'Deactivated' }, { id: 'banned', label: 'Banned' }]

const userCols: Col<UserRow>[] = [
  { header: 'Name', value: (u) => u.display_name || u.username }, { header: 'Username', value: (u) => `@${u.username}` },
  { header: 'Email', value: (u) => u.email }, { header: 'Phone', value: (u) => u.phone_number },
  { header: 'Role', value: (u) => u.account_role.replace('_', ' ').toLowerCase() }, { header: 'Status', value: (u) => label(u.account_status) },
  { header: 'Plan', value: (u) => u.subscription_plan }, { header: 'Plan until', value: (u) => (u.premium_expires_at ? fmtDate(u.premium_expires_at) : '') },
  { header: 'Joined', value: (u) => fmtDate(u.created_at) }, { header: 'Last seen', value: (u) => (u.online ? 'Online' : u.last_seen ? fmtDate(u.last_seen) : '') },
]
const FRESH = { q: '', status: '', plan: '', page: '1', size: '25' }

export function UsersPage({ admin, initialStatus, initialQuery }: { admin: Admin; initialStatus?: string; initialQuery?: string }) {
  const [f, setF, resetF] = useUrlState(FRESH)
  const dq = useDebounced(f.q, 300)
  const page = toPage(f.page), size = toSize(f.size)
  const [openId, setOpenId] = useState<string | null>(null)
  const [act, setAct] = useState<{ user: UserRow; a: Act } | null>(null)
  const [secret, setSecret] = useState<{ username: string; pw: string } | null>(null)
  const toast = useToast()
  // A search or status chosen from elsewhere (the jump menu, the overview) while this page is open.
  useEffect(() => { if (initialQuery !== undefined && initialQuery !== f.q) setF({ q: initialQuery, page: '1' }) }, [initialQuery]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (initialStatus !== undefined && initialStatus !== f.status) setF({ status: initialStatus, page: '1' }) }, [initialStatus]) // eslint-disable-line react-hooks/exhaustive-deps
  const filter = (patch: Partial<typeof FRESH>) => setF({ ...patch, page: '1' })
  const { data, error, loading, reload } = useFetch<Paged<UserRow>>(`/admin/users${qs({ q: dq, status: f.status, plan: f.plan, page, page_size: size })}`)
  const opened = data?.items.find((u) => u.id === openId) ?? null
  const tags = [
    ...(dq.trim() ? [{ id: 'q', label: `Search: “${dq.trim()}”`, onRemove: () => filter({ q: '' }) }] : []),
    ...(f.status ? [{ id: 'status', label: `Status: ${STATUSES.find((s) => s.id === f.status)?.label ?? f.status}`, onRemove: () => filter({ status: '' }) }] : []),
    ...(f.plan ? [{ id: 'plan', label: `Plan: ${label(f.plan)}`, onRemove: () => filter({ plan: '' }) }] : []),
  ]
  const printSpec = async (): Promise<Spec<UserRow>> => {
    const { rows, truncated } = await fetchAll<UserRow>((p) => `/admin/users${qs({ q: dq, status: f.status, plan: f.plan, page: p, page_size: 100 })}`)
    return { title: 'SafeChat users', subtitle: `${tags.length ? `${tags.map((t) => t.label).join(' · ')} · ` : ''}${rows.length.toLocaleString()} users${truncated ? ' (newest only)' : ''} · ${stamp(admin.username)}`, filename: `safechat-users${f.status ? '_' + f.status : ''}`, cols: userCols, rows }
  }

  const submit = async (reason: string, planArgs?: { plan: 'pro' | 'premium'; days: number }) => {
    if (!act) return
    const { user: u, a } = act
    if (a.kind === 'status') await patch(`/admin/users/${u.id}/status${qs({ status: a.to })}`, { reason }) // status is a query param, reason is the body
    if (a.kind === 'plan' && planArgs) await patch(`/admin/users/${u.id}/subscription`, { ...planArgs, reason })
    if (a.kind === 'sessions') await post(`/admin/users/${u.id}/revoke-sessions`, { reason })
    if (a.kind === 'revoke-admin') await post(`/admin/users/${u.id}/revoke-admin`, { reason })
    if (a.kind === 'request-admin') await post('/admin/role-requests', { user_id: u.id, reason })
    if (a.kind === 'reset') {
      const r = await post<{ temporary_password: string }>('/admin/users/reset-password', { username: u.username, reason })
      setSecret({ username: u.username, pw: r.temporary_password })
    }
    toast('Done — recorded in the audit log.')
    void reload()
  }

  return (
    <>
      <PageHead eyebrow="PEOPLE" title="Users" sub="Search accounts, manage status and plans, and handle account recovery." action={<ExportBar spec={printSpec} disabled={loading || !data?.total} />} />
      <div className="toolbar">
        <div className="search"><Search size={18} /><input placeholder="Search name, username, email or phone" aria-label="Search users" value={f.q} onChange={(e) => filter({ q: e.target.value })} /></div>
        <select aria-label="Plan" value={f.plan} onChange={(e) => filter({ plan: e.target.value })}>
          <option value="">All plans</option><option value="premium">Premium</option><option value="pro">Pro</option>
        </select>
      </div>
      <div className="toolbar"><Seg value={f.status} onChange={(v) => filter({ status: v })} options={STATUSES} /></div>
      <FilterTags tags={tags} count={loading ? null : data?.total ?? 0} noun="users" onReset={() => resetF(['q', 'status', 'plan', 'page'])} />
      {error && <ErrorBox text={error} retry={reload} />}
      <div className="card">
        {loading ? <SkTable cols={SK} rows={8} /> : !data?.items.length ? (tags.length ? <NoResults text="No users match these filters." onReset={() => resetF(['q', 'status', 'plan', 'page'])} /> : <Empty text="No users yet." />) : (
          <div className="table-wrap"><table>
            <thead><tr><th>User</th><th>Contact</th><th>Role</th><th>Status</th><th>Plan</th><th>Joined</th><th>Last seen</th></tr></thead>
            <tbody>{data.items.map((u) => (
              <tr key={u.id} className="click" tabIndex={0} onClick={() => setOpenId(u.id)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setOpenId(u.id))} aria-label={`Open ${u.username}`}>
                <td><div className="cell-user"><Avatar name={u.display_name || u.username} online={u.online} /><div><b>{u.display_name || u.username}</b><small>@{u.username}</small></div></div></td>
                <td>{u.phone_number || '—'}<small className="sub">{u.email || ''}</small></td>
                <td><Pill value={u.account_role === 'USER' ? 'mute' : 'admin'} text={u.account_role.replace('_', ' ').toLowerCase()} /></td>
                <td><Pill value={u.account_status} /></td>
                <td><Pill value={u.subscription_plan === 'premium' ? 'premium' : 'pro'} text={u.subscription_plan} />{u.premium_expires_at && <small className="sub">until {fmtDate(u.premium_expires_at).split(',')[0]}</small>}</td>
                <td>{fmtDate(u.created_at).split(',')[0]}</td>
                <td>{u.online ? 'Online' : ago(u.last_seen)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        {loading ? <SkPager /> : data && <Pager page={page} total={data.total} size={data.page_size} onPage={(p) => setF({ page: String(p) })} onSize={(n) => setF({ size: String(n), page: '1' })} />}
      </div>

      {opened && <UserDrawer admin={admin} u={opened} onClose={() => setOpenId(null)} onPick={(a) => setAct({ user: opened, a })} />}
      {act && <UserAction act={act} onClose={() => setAct(null)} onSubmit={submit} />}
      {secret && (
        <Modal title="Temporary password" onClose={() => setSecret(null)}>
          <div className="stack">
            <p className="muted">Share this with <b>@{secret.username}</b> over a secure channel. It is shown only once and all their sessions were signed out.</p>
            <div className="secret"><code>{secret.pw}</code><button className="btn sm" onClick={() => { void navigator.clipboard?.writeText(secret.pw); toast('Copied') }}><Copy size={14} />Copy</button></div>
            <div className="row end"><button className="btn primary" onClick={() => setSecret(null)}>Done</button></div>
          </div>
        </Modal>
      )}
    </>
  )
}

/** Everything about one account, with the actions an admin can take on it. */
function UserDrawer({ admin, u, onClose, onPick }: { admin: Admin; u: UserRow; onClose: () => void; onPick: (a: Act) => void }) {
  const toast = useToast()
  const sup = admin.role === 'SUPER_ADMIN'
  const manageable = sup ? u.account_role !== 'SUPER_ADMIN' : !['ADMIN', 'SUPER_ADMIN'].includes(u.account_role)
  const isMe = u.username === admin.username
  const pick = (a: Act) => { onClose(); onPick(a) }
  const copy = (text: string) => { void navigator.clipboard?.writeText(text); toast('Copied') }
  return (
    <Modal drawer title="Account" onClose={onClose}>
      <div className="stack">
        <div className="row" style={{ gap: 16 }}>
          <Avatar name={u.display_name || u.username} online={u.online} size="xl" />
          <div style={{ minWidth: 0 }}>
            <h3 style={{ fontSize: 20, margin: 0 }}>{u.display_name || u.username}</h3>
            <small>@{u.username}</small>
            <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>
              <Pill value={u.account_status} />
              <Pill value={u.account_role === 'USER' ? 'mute' : 'admin'} text={u.account_role.replace('_', ' ').toLowerCase()} />
              <Pill value={u.subscription_plan === 'premium' ? 'premium' : 'pro'} text={u.subscription_plan} />
            </div>
          </div>
        </div>
        <div className="kvs" style={{ marginTop: 0 }}>
          <div className="kv"><span>Presence</span><b>{u.online ? 'Online now' : `Last seen ${ago(u.last_seen)}`}</b></div>
          <div className="kv"><span>Email</span><b>{u.email || '—'}</b></div>
          <div className="kv"><span>Phone</span><b>{u.phone_number || '—'}</b></div>
          <div className="kv"><span>Joined</span><b>{fmtDate(u.created_at)}</b></div>
          <div className="kv"><span>Plan</span><b>{u.subscription_plan}{u.premium_expires_at ? ` · until ${fmtDate(u.premium_expires_at).split(',')[0]}` : ''}</b></div>
          <div className="kv"><span>Verification</span><b>{label(u.verification_status)}{u.verified_badge ? ' · badge' : ''}</b></div>
          <div className="kv"><span>Account ID</span><b className="clip" style={{ maxWidth: 230 }}>{u.id}</b><button className="icon-btn" aria-label="Copy account ID" onClick={() => copy(u.id)}><Copy size={16} /></button></div>
        </div>

        {isMe ? <div className="callout" style={{ margin: 0 }}><ShieldCheck size={20} /><p style={{ margin: 0 }}>This is your own account. Manage it from <b>My account</b>.</p></div>
          : !manageable ? <div className="callout" style={{ margin: 0 }}><ShieldCheck size={20} /><p style={{ margin: 0 }}>{u.account_role === 'SUPER_ADMIN' ? 'Superadmin accounts can’t be changed here.' : 'Only a superadmin can manage another administrator.'}</p></div>
          : (
            <>
              <div className="grid g2e" style={{ gap: 10 }}>
                {u.account_status !== 'active' && <button className="btn" onClick={() => pick({ kind: 'status', to: 'active' })}><UserCheck size={16} />Activate account</button>}
                {u.account_status !== 'deactivated' && <button className="btn" onClick={() => pick({ kind: 'status', to: 'deactivated' })}><Power size={16} />Deactivate</button>}
                <button className="btn" onClick={() => pick({ kind: 'plan' })}><Crown size={16} />Grant plan</button>
                <button className="btn" onClick={() => pick({ kind: 'sessions' })}><LogOut size={16} />Sign out everywhere</button>
                <button className="btn" onClick={() => pick({ kind: 'reset' })}><KeyRound size={16} />Reset password</button>
                {['USER', 'MODERATOR'].includes(u.account_role) && <button className="btn" onClick={() => pick({ kind: 'request-admin' })}><ShieldCheck size={16} />Request admin access</button>}
                {sup && u.account_role === 'ADMIN' && <button className="btn" onClick={() => pick({ kind: 'revoke-admin' })}><ShieldOff size={16} />Revoke admin</button>}
              </div>
              {u.account_status !== 'banned' && <button className="btn danger" onClick={() => pick({ kind: 'status', to: 'banned' })}><Ban size={16} />Ban account</button>}
            </>
          )}
      </div>
    </Modal>
  )
}

function UserAction({ act, onClose, onSubmit }: { act: { user: UserRow; a: Act }; onClose: () => void; onSubmit: (reason: string, planArgs?: { plan: 'pro' | 'premium'; days: number }) => Promise<void> }) {
  const { user: u, a } = act
  const [planSel, setPlanSel] = useState<'pro' | 'premium'>('premium')
  const [days, setDays] = useState(30)
  const who = <b>@{u.username}</b>
  if (a.kind === 'plan') {
    return (
      <ActionDialog title="Grant plan" confirm="Apply plan" intro={<>Change the subscription for {who}.</>} onClose={onClose}
        extra={<div className="row">
          <label className="field" style={{ flex: 1 }}><span>Plan</span><select value={planSel} onChange={(e) => setPlanSel(e.target.value as 'pro' | 'premium')}><option value="premium">Premium</option><option value="pro">Pro</option></select></label>
          <label className="field" style={{ flex: 1 }}><span>Days (1–3650)</span><input type="number" min={1} max={3650} value={days} onChange={(e) => setDays(Math.min(3650, Math.max(1, Number(e.target.value) || 1)))} /></label>
        </div>}
        onSubmit={(reason) => onSubmit(reason, { plan: planSel, days })} />
    )
  }
  const copy: Record<string, [string, string, string, boolean]> = {
    status: [a.kind === 'status' && a.to === 'banned' ? 'Ban account' : a.kind === 'status' && a.to === 'active' ? 'Activate account' : 'Deactivate account', 'Confirm', a.kind === 'status' && a.to === 'banned' ? 'They will lose access immediately.' : 'This changes whether they can sign in.', a.kind === 'status' && a.to === 'banned'],
    sessions: ['Sign out everywhere', 'Sign out', 'Revokes every active session for this account.', false],
    reset: ['Reset password', 'Reset password', 'Generates a one-time temporary password and signs them out of every device.', false],
    'request-admin': ['Request admin access', 'Submit request', 'A superadmin must approve this before the role changes.', false],
    'revoke-admin': ['Revoke admin access', 'Revoke', 'They will immediately lose administrator rights.', true],
  }
  const [title, confirm, text, danger] = copy[a.kind]
  return <ActionDialog title={title} confirm={confirm} danger={danger} intro={<>{text} Target: {who}.</>} onClose={onClose} onSubmit={onSubmit} />
}
