import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  ArchiveRestore, CornerDownLeft, CreditCard, Flag, LayoutDashboard, LifeBuoy, LoaderCircle, LogOut, Megaphone, Menu, Moon, ScrollText, Search,
  ShieldCheck, Sun, UserRound, Users as UsersIcon, UserCog, type LucideIcon,
} from 'lucide-react'
import { login, logout, put, restoreSession, type Admin } from './api'
import { Avatar, Busy, ErrorBoundary, Sk, SkTable, ToastHost, useFetch, useToast } from './ui'
import { useTheme } from './theme'
import { company } from './company'
import type { Health, Overview as OverviewData } from './types'
import { Overview, OverviewSkeleton } from './pages/Overview'
import { UsersPage } from './pages/Users'
import { AdminsPage } from './pages/Admins'
import { SupportPage } from './pages/Support'
import { ReportsPage, PaymentsPage } from './pages/Ops'
import { AuditPage } from './pages/Audit'
import { AccountPage } from './pages/Account'
import { BackupsPage } from './pages/Backups'
import { CommunicationsPage } from './pages/Communications'

export type PageId = 'overview' | 'users' | 'admins' | 'support' | 'reports' | 'payments' | 'communications' | 'audit' | 'backups' | 'account'
export type Go = (page: PageId, params?: Record<string, string>) => void

type NavItem = { id: PageId; label: string; icon: LucideIcon }
const NAV: { group: string; items: NavItem[] }[] = [
  { group: 'Monitor', items: [{ id: 'overview', label: 'Overview', icon: LayoutDashboard }] },
  { group: 'People', items: [{ id: 'users', label: 'Users', icon: UsersIcon }, { id: 'admins', label: 'Admins', icon: UserCog }] },
  { group: 'Moderation', items: [{ id: 'support', label: 'Support inbox', icon: LifeBuoy }, { id: 'reports', label: 'Reports', icon: Flag }] },
  { group: 'Business', items: [{ id: 'payments', label: 'Payments', icon: CreditCard }, { id: 'communications', label: 'Communications', icon: Megaphone }] },
  { group: 'System', items: [{ id: 'audit', label: 'Audit log', icon: ScrollText }, { id: 'backups', label: 'Backups', icon: ArchiveRestore }] },
]
const ALL: NavItem[] = [...NAV.flatMap((g) => g.items), { id: 'account', label: 'My account', icon: UserRound }]
const IDLE_MS = 30 * 60 * 1000
const IDS = ALL.map((i) => i.id) as string[]

/** `#/users?status=banned` → page + params. The old `#/access` link now opens Admins → Requests. */
const parseHash = (): { page: PageId; params: Record<string, string> } => {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?')
  const params = Object.fromEntries(new URLSearchParams(query))
  if (path === 'access') return { page: 'admins', params: { tab: 'requests' } }
  return { page: (IDS.includes(path) ? path : 'overview') as PageId, params }
}
const hashFor = (p: PageId, q: Record<string, string>) => {
  const s = new URLSearchParams(q).toString()
  return `#/${p}${s ? `?${s}` : ''}`
}
const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening' }

function Login({ onLogin, notice }: { onLogin: (a: Admin) => void; notice?: string }) {
  const [username, setU] = useState('')
  const [password, setP] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('')
    try { onLogin(await login(username.trim(), password)) } catch (x) { setErr(x instanceof Error ? x.message : 'Unable to sign in.') } finally { setBusy(false) }
  }
  return (
    <main className="login">
      <section className="login-art" aria-label="SafeChat">
        <img className="logo" src="/safechat-logo.png" alt="SafeChat" width={340} />
        <p className="foot" style={{ margin: 0 }}><span>YOUR PEOPLE</span><i aria-hidden /><span>YOUR CONVERSATIONS</span><i aria-hidden /><span>YOUR SPACE</span></p>
      </section>
      <section className="login-main">
        <form className="login-card" onSubmit={(e) => void submit(e)}>
          <div className="brand"><img src="/safechat-mark.svg" alt="" /><div><strong>SafeChat</strong><small>Admin</small></div></div>
          <div><h1>Welcome back</h1><p>Sign in with an authorized administrator account.</p></div>
          <label className="field"><span>Username</span><input value={username} onChange={(e) => setU(e.target.value)} autoComplete="username" autoFocus required /></label>
          <label className="field"><span>Password</span><input type="password" value={password} onChange={(e) => setP(e.target.value)} autoComplete="current-password" required /></label>
          {notice && !err && <div className="callout" style={{ margin: 0 }}><ShieldCheck size={18} /><p style={{ margin: 0 }}>{notice}</p></div>}
          {err && <div className="errbox" role="alert" style={{ margin: 0 }}>{err}</div>}
          <button className="btn primary" style={{ height: 44 }} disabled={busy || !username || !password}>{busy ? <LoaderCircle className="spin" size={16} /> : <ShieldCheck size={16} />}Sign in</button>
        </form>
      </section>
    </main>
  )
}

/** Ctrl/⌘+K: jump to a page, or search users by typing a name. */
function Palette({ onClose, go }: { onClose: () => void; go: Go }) {
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const items = useMemo(() => {
    const t = q.trim().toLowerCase()
    const pages = ALL.filter((i) => !t || i.label.toLowerCase().includes(t)).map((i) => ({ key: i.id, icon: i.icon, label: `Go to ${i.label}`, run: () => go(i.id) }))
    const chat = !t || 'messages chat inbox'.includes(t) ? [{ key: 'chat', icon: UserCog, label: 'Open my chats', run: () => go('admins', { tab: 'chat' }) }] : []
    const users = t ? [{ key: 'users-q', icon: Search, label: `Search users for “${q.trim()}”`, run: () => go('users', { q: q.trim() }) }] : []
    return [...chat, ...pages, ...users]
  }, [q, go])
  useEffect(() => setSel(0), [q])
  const run = (i: number) => { items[i]?.run(); onClose() }
  return (
    <div className="palette-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Jump to">
        <input autoFocus placeholder="Jump to a page, or type a name to find a user" aria-label="Jump to" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose()
            else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)) }
            else if (e.key === 'Enter') run(sel)
          }} />
        <ul role="listbox">{items.map((it, i) => { const I = it.icon; return (
          <li key={it.key} role="option" aria-selected={i === sel}><button className={i === sel ? 'on' : ''} onMouseEnter={() => setSel(i)} onClick={() => run(i)}><I size={18} />{it.label}</button></li>) })}
          {!items.length && <li className="muted" style={{ padding: 16 }}>Nothing matches.</li>}</ul>
        <div className="palette-foot"><CornerDownLeft size={12} style={{ verticalAlign: -2 }} /> to open · ↑ ↓ to move · Esc to close</div>
      </div>
    </div>
  )
}

function Shell({ admin, onAdmin, onSignOut }: { admin: Admin; onAdmin: (a: Admin) => void; onSignOut: (notice?: string) => void }) {
  const initial = useRef(parseHash())
  const [page, setPage] = useState<PageId>(initial.current.page)
  const [params, setParams] = useState<Record<string, string>>(initial.current.params)
  const [open, setOpen] = useState(false)
  const [palette, setPalette] = useState(false)
  const { theme, toggle } = useTheme()
  const toast = useToast()
  const ov = useFetch<OverviewData>('/admin/overview', 30_000)
  const health = useFetch<Health>('/admin/health', 30_000)

  const go: Go = useCallback((p, q = {}) => { setParams(q); setPage(p); setOpen(false); location.hash = hashFor(p, q) }, [])
  useEffect(() => {
    const on = () => { const h = parseHash(); setPage(h.page); setParams(h.params) }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((v) => !v) } }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [])

  // Presence lets the backend route new support tickets to admins who are online.
  useEffect(() => {
    const beat = () => void put('/admin/presence').catch(() => {})
    beat()
    const t = setInterval(beat, 45_000)
    return () => clearInterval(t)
  }, [])

  // Security: end the session after 30 minutes without interaction.
  useEffect(() => {
    let last = Date.now()
    const bump = () => { last = Date.now() }
    const events = ['pointerdown', 'pointermove', 'keydown', 'scroll', 'touchstart'] as const
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }))
    const t = setInterval(() => {
      if (Date.now() - last > IDLE_MS) { void logout().catch(() => {}).finally(() => onSignOut('You were signed out after 30 minutes of inactivity.')) }
    }, 30_000)
    return () => { events.forEach((e) => window.removeEventListener(e, bump)); clearInterval(t) }
  }, [onSignOut])

  // Show open work in the browser tab title.
  const attention = (ov.data?.support_tickets_open ?? 0) + (ov.data?.reports_open ?? 0)
  useEffect(() => { document.title = `${attention ? `(${attention}) ` : ''}SafeChat Admin` }, [attention])

  const badge: Partial<Record<PageId, number>> = {
    support: ov.data?.support_tickets_open, reports: ov.data?.reports_open, users: ov.data?.users.pending_review,
  }
  const online = health.data?.api === 'online' && health.data?.mongodb === 'online'
  const out = async () => { try { await logout() } catch { toast('Signed out locally; the server could not confirm.', 'err') } onSignOut() }
  const name = admin.display_name || admin.username

  const pageLabel = ALL.find((i) => i.id === page)?.label ?? 'SafeChat Admin'
  return (
    <>
    <div className="print-only" aria-hidden><img className="print-wm" src="/safechat-logo.png" alt="" /></div>
    <header className="print-only print-lh" aria-hidden>
      <div className="brand"><img className="emb" src="/safechat-emblem-filled.png" alt="" /><img className="txt" src="/safechat-wordmark-filled.png" alt="SafeChat" /></div>
      <div className="meta">SafeChat Admin{company.email && <><br />{company.email}</>}{company.phone && <><br /><b>{company.phone}</b></>}</div>
    </header>
    <div className="print-only print-rule" aria-hidden />
    <p className="print-only print-title" aria-hidden><b>{pageLabel}</b> · Printed by @{admin.username} · {new Date().toLocaleString()}</p>
    <div className="shell">
      {open && <div className="backdrop" onClick={() => setOpen(false)} />}
      <aside className={`side ${open ? 'open' : ''}`} aria-label="Primary">
        <div className="brand"><img src="/safechat-mark.svg" alt="" /><div><strong>SafeChat</strong><small>Admin</small></div></div>
        {NAV.map((g) => (
          <div key={g.group}>
            <div className="nav-group">{g.group}</div>
            {g.items.map(({ id, label, icon: Icon }) => (
              <button key={id} className={`nav ${page === id ? 'on' : ''}`} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}>
                <Icon size={19} />{label}{!!badge[id] && <span className="count">{badge[id]}</span>}
              </button>
            ))}
          </div>
        ))}
        <div className="side-foot">
          <button className="usercard" onClick={() => go('account')} aria-label="Open my account">
            <Avatar name={name} />
            <div><strong>{name}</strong><small>@{admin.username} · {admin.role === 'SUPER_ADMIN' ? 'Superadmin' : 'Admin'}</small></div>
          </button>
          <button className="btn ghost sm" onClick={() => void out()}><LogOut size={15} />Sign out</button>
        </div>
      </aside>
      <div className="main">
        <div className="topbar">
          <button className="icon-btn menu-btn" aria-label="Open menu" onClick={() => setOpen(true)}><Menu size={20} /></button>
          <button className="kbd-btn" onClick={() => setPalette(true)} aria-label="Search or jump to a page"><Search size={16} /><span>Search or jump to…</span><kbd>Ctrl K</kbd></button>
          <span className="grow" />
          {!health.data
            ? <Sk w={150} h={14} r={99} />
            : <span className={`live ${online ? '' : 'off'}`}><i />{online ? 'All systems normal' : 'Service issue'}</span>}
          <button className="icon-btn" aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} onClick={toggle}>{theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}</button>
        </div>
        <div className={`content ${page === 'support' || (page === 'admins' && params.tab === 'chat') ? 'flush' : ''}`} key={page}><ErrorBoundary>
          {page === 'overview' && <Overview ov={ov.data} health={health.data} error={ov.error} reload={() => { void ov.reload(); void health.reload() }} go={go} name={name} greeting={greeting()} />}
          {page === 'users' && <UsersPage admin={admin} initialStatus={params.status} initialQuery={params.q} />}
          {page === 'admins' && <AdminsPage admin={admin} params={params} go={go} />}
          {page === 'support' && <SupportPage admin={admin} />}
          {page === 'reports' && <ReportsPage admin={admin} />}
          {page === 'payments' && <PaymentsPage admin={admin} />}
          {page === 'communications' && <CommunicationsPage admin={admin} />}
          {page === 'audit' && <AuditPage admin={admin} />}
          {page === 'backups' && <BackupsPage admin={admin} />}
          {page === 'account' && <AccountPage admin={admin} onAdmin={onAdmin} onSignedOut={onSignOut} />}
        </ErrorBoundary></div>
      </div>
      {palette && <Palette onClose={() => setPalette(false)} go={go} />}
    </div>
    </>
  )
}

/** Shown while the saved session is checked on load: a wireframe of the real shell (sidebar, top bar, page). */
function AppSkeleton() {
  const groups = [1, 2, 2, 1, 2]
  return (
    <div className="shell">
      <aside className="side" aria-hidden>
        <div className="brand"><Sk w={38} h={38} r={12} className="flex-none" /><div style={{ display: 'grid', gap: 6 }}><Sk w={84} h={16} /><Sk w={44} h={9} /></div></div>
        {groups.map((n, g) => (
          <div key={g}>
            <Sk w={64} h={10} style={{ margin: '16px 12px 8px' }} />
            {Array.from({ length: n }, (_, i) => (
              <div key={i} className="nav" style={{ pointerEvents: 'none' }}><Sk w={19} h={19} r={6} className="flex-none" /><Sk w={72 + ((g * 3 + i * 5) % 5) * 14} h={14} /></div>))}
          </div>))}
      </aside>
      <div className="main">
        <div className="topbar" aria-hidden><Sk w={220} h={38} r={12} /><span className="grow" /><Sk w={150} h={14} r={99} /><Sk w={36} h={36} r={11} /></div>
        <Busy label="Loading the admin portal" className="content">
          <header className="page-head"><div style={{ display: 'grid', gap: 8 }}><Sk w={78} h={14} r={99} /><Sk w={230} h={30} /><Sk w={300} h={14} /></div></header>
          {fromInitial() === 'overview' ? <OverviewSkeleton /> : <div className="card"><SkTable cols={[{ h: '', kind: 'user' }, { h: '', kind: 'two' }, { h: '', kind: 'pill' }, { h: '', kind: 'short' }]} rows={7} /></div>}
        </Busy>
      </div>
    </div>
  )
}
const fromInitial = () => parseHash().page

export default function App() {
  const [admin, setAdmin] = useState<Admin | null | undefined>(undefined)
  const [notice, setNotice] = useState<string | undefined>()
  useEffect(() => { void restoreSession().then(setAdmin) }, [])
  useEffect(() => {
    const expired = () => setAdmin(null)
    window.addEventListener('admin:session-expired', expired)
    return () => window.removeEventListener('admin:session-expired', expired)
  }, [])
  const signedOut = useCallback((msg?: string) => { setNotice(msg); setAdmin(null); location.hash = '' }, [])
  if (admin === undefined) return <AppSkeleton />
  return <ToastHost>{admin ? <Shell admin={admin} onAdmin={setAdmin} onSignOut={signedOut} /> : <Login notice={notice} onLogin={(a) => { setNotice(undefined); setAdmin(a) }} />}</ToastHost>
}
