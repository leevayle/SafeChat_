import { Component, createContext, type CSSProperties, useCallback, useContext, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from 'react'
import { AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, Inbox, LoaderCircle, X, ChevronsLeft, ChevronsRight, SearchX, Check, ChevronDown } from 'lucide-react'
import { ORIGIN, api } from './api'

/* ---------- formatting ---------- */
export const fmtDate = (v?: string | null) => {
  if (!v) return '—'
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
}
export const ago = (v?: string | null) => {
  if (!v) return 'never'
  const s = Math.max(0, (Date.now() - new Date(v).getTime()) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`
  return fmtDate(v).split(',')[0]
}
export const num = (n?: number | null) => (n ?? 0).toLocaleString()
export const bytes = (n?: number | null) => {
  if (!n) return '—'
  const u = ['B', 'KB', 'MB', 'GB']; let i = 0; let v = n
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
  return `${v.toFixed(i ? 1 : 0)} ${u[i]}`
}
export const label = (s?: string | null) => (s ? s.replace(/_/g, ' ') : '—')

/* ---------- data hook ---------- */
export function useFetch<T>(path: string | null, every?: number) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const seq = useRef(0)
  const load = useCallback(async (quiet = false) => {
    if (path === null) return
    const id = ++seq.current
    if (!quiet) setLoading(true)
    try {
      const d = await api<T>(path)
      if (id === seq.current) { setData(d); setError('') }
    } catch (e) {
      if (id === seq.current) setError(e instanceof Error ? e.message : 'Request failed')
    } finally { if (id === seq.current) setLoading(false) }
  }, [path])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!every) return
    const t = setInterval(() => void load(true), every)
    return () => clearInterval(t)
  }, [every, load])
  return { data, error, loading, reload: () => load(true) }
}

/* ---------- toasts ---------- */
type Toast = { id: number; text: string; tone: 'ok' | 'err' }
const ToastCtx = createContext<(text: string, tone?: 'ok' | 'err') => void>(() => {})
export const useToast = () => useContext(ToastCtx)
export function ToastHost({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([])
  const push = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    const id = Date.now() + Math.random()
    setItems((l) => [...l, { id, text, tone }])
    setTimeout(() => setItems((l) => l.filter((t) => t.id !== id)), 4500)
  }, [])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`}>
            {t.tone === 'ok' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}<span>{t.text}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}

/* ---------- small components ---------- */
const TONES: Record<string, string> = {
  good: 'active paid resolved approved completed online premium',
  warn: 'pending pending_review in_progress under_review open queued running replied',
  bad: 'banned failed rejected deleted',
  info: 'admin superadmin',
}
export const tone = (s?: string | null) =>
  Object.entries(TONES).find(([, v]) => v.split(' ').includes(s ?? ''))?.[0] ?? 'mute'
export const Pill = ({ value, text }: { value?: string | null; text?: string }) => (
  <span className={`pill ${tone(value)}`}>{text ?? label(value)}</span>
)

export const PageHead = ({ eyebrow, title, sub, action }: { eyebrow: string; title: string; sub: string; action?: ReactNode }) => (
  <header className="page-head">
    <div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{sub}</p></div>
    {action && <div className="page-action">{action}</div>}
  </header>
)

/** Profile photo URLs may be absolute, data: URLs, or paths relative to the API server. */
export const photoSrc = (p?: string | null) => (!p ? '' : /^(https?:|data:|blob:)/i.test(p) ? p : `${ORIGIN}${p.startsWith('/') ? '' : '/'}${p}`)

export const Avatar = ({ name, online, photo, size }: { name?: string | null; online?: boolean; photo?: string | null; size?: 'sm' | 'big' | 'xl' }) => {
  const [broken, setBroken] = useState(false)
  const src = photoSrc(photo)
  return (
    <span className={`avatar ${size ?? ''}`} aria-hidden>
      {src && !broken ? <img src={src} alt="" loading="lazy" onError={() => setBroken(true)} /> : (name || '?').trim().charAt(0).toUpperCase()}
      {online && <i className="dot" />}
    </span>
  )
}

/** Page-level tabs (underline style) with optional attention counts. */
export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { id: T; label: string; icon?: ReactNode; n?: number }[] }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === value} className={t.id === value ? 'on' : ''} onClick={() => onChange(t.id)}>
          {t.icon}{t.label}{!!t.n && <span className="n">{t.n}</span>}
        </button>
      ))}
    </div>
  )
}

export function Seg<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { id: T; label: string; n?: number }[] }) {
  return (
    <div className="seg" role="tablist">
      {options.map((o) => (
        <button key={o.id} role="tab" aria-selected={o.id === value} className={o.id === value ? 'on' : ''} onClick={() => onChange(o.id)}>{o.label}{!!o.n && <span className="n">{o.n}</span>}</button>
      ))}
    </div>
  )
}

export const Empty = ({ text }: { text: string }) => (<div className="empty"><Inbox size={26} /><p>{text}</p></div>)
export const ErrorBox = ({ text, retry }: { text: string; retry?: () => void }) => (
  <div className="errbox"><AlertCircle size={18} /><span>{text}</span>{retry && <button className="btn ghost sm" onClick={retry}>Retry</button>}</div>
)

/** Which page buttons to show: first, last, the neighbours of the current page, and "…" for the gaps. */
export function pageWindow(page: number, pages: number): (number | '…')[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1)
  if (page <= 4) return [1, 2, 3, 4, 5, '…', pages]
  if (page >= pages - 3) return [1, '…', pages - 4, pages - 3, pages - 2, pages - 1, pages]
  return [1, '…', page - 1, page, page + 1, '…', pages]
}

/** Rows-per-page dropdown: opens upward (the bar sits at the bottom), full keyboard support. */
function RowsMenu({ size, sizes, onSize }: { size: number; sizes: number[]; onSize: (n: number) => void }) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const items = useRef<(HTMLButtonElement | null)[]>([])
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])
  useEffect(() => { if (open) items.current[Math.max(0, sizes.indexOf(size))]?.focus() }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const close = (refocus = true) => { setOpen(false); if (refocus) trigger.current?.focus() }
  const move = (e: React.KeyboardEvent, i: number) => {
    const n = sizes.length
    const to = e.key === 'ArrowDown' ? (i + 1) % n : e.key === 'ArrowUp' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1
    if (to >= 0) { e.preventDefault(); items.current[to]?.focus() }
    else if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'Tab') close(false)
  }
  return (
    <div className="rows" ref={wrap}>
      <span className="rows-label" id="rows-label">Rows per page</span>
      <button ref={trigger} type="button" className="rows-btn" aria-haspopup="listbox" aria-expanded={open} aria-labelledby="rows-label rows-value" onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true) } }}>
        <span id="rows-value">{size}</span><ChevronDown size={15} aria-hidden />
      </button>
      {open && (
        <ul className="rows-pop" role="listbox" aria-label="Rows per page">
          {sizes.map((n, i) => (
            <li key={n} role="option" aria-selected={n === size}>
              <button type="button" ref={(el) => { items.current[i] = el }} className={n === size ? 'on' : ''} onKeyDown={(e) => move(e, i)} onClick={() => { close(); if (n !== size) onSize(n) }}>
                <span>{n} rows</span>{n === size && <Check size={15} aria-hidden />}
              </button>
            </li>))}
        </ul>)}
    </div>
  )
}

/** "Page [ 3 ] of 20": shows where you are and jumps on Enter or when you leave the box. */
function Jump({ at, pages, go }: { at: number; pages: number; go: (p: number) => void }) {
  const [v, setV] = useState(String(at))
  useEffect(() => setV(String(at)), [at])
  const commit = () => {
    const n = Math.floor(Number(v))
    if (v && Number.isFinite(n) && n >= 1) { if (n !== at || n > pages) go(Math.min(n, pages)); setV(String(Math.min(n, pages))) } else setV(String(at))
  }
  return (
    <label className={`pg-jump ${pages > 7 ? 'wide' : ''}`}>
      <span>Page</span>
      <input inputMode="numeric" pattern="[0-9]*" aria-label="Go to page" value={v} size={String(pages).length + 1}
        onChange={(e) => setV(e.target.value.replace(/\D/g, '').slice(0, 6))} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit() } }} onBlur={commit} onFocus={(e) => e.target.select()} />
      <span>of {num(pages)}</span>
    </label>
  )
}

/**
 * Pagination: "Showing 26–50 of 163", first / previous / numbered pages / next / last, a "go to page" box,
 * and a rows-per-page dropdown (shown once there is more data than the smallest page size).
 * Sticks to the bottom of the screen while a long table is on view. A page past the end corrects itself.
 */
export function Pager({ page, total, size, onPage, onSize, sizes = [10, 25, 50, 100] }: {
  page: number; total: number; size: number; onPage: (p: number) => void; onSize?: (s: number) => void; sizes?: number[]
}) {
  const pages = Math.max(1, Math.ceil(total / size))
  const at = Math.min(Math.max(1, page), pages)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { if (total > 0 && page !== at) onPage(at) }, [page, at, total]) // eslint-disable-line react-hooks/exhaustive-deps
  const go = (p: number) => {
    const next = Math.min(Math.max(1, p), pages)
    if (next === at) return
    onPage(next)
    // Keep the top of the table in view after jumping from the bottom of a long page.
    const card = ref.current?.closest('.card') as HTMLElement | null
    if (card && card.getBoundingClientRect().top < 0) card.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }
  const from = total ? (at - 1) * size + 1 : 0
  const to = Math.min(at * size, total)
  const canSize = !!onSize && total > Math.min(...sizes)
  if (total === 0) return null
  return (
    <div className="pager" ref={ref}>
      <span className="pager-count">Showing <b>{num(from)}–{num(to)}</b> of <b>{num(total)}</b></span>
      {pages > 1 && (
        <nav className="pager-nav" aria-label="Pagination">
          <button className="icon-btn pg-edge" aria-label="First page" disabled={at <= 1} onClick={() => go(1)}><ChevronsLeft size={18} /></button>
          <button className="icon-btn" aria-label="Previous page" disabled={at <= 1} onClick={() => go(at - 1)}><ChevronLeft size={18} /></button>
          {pageWindow(at, pages).map((p, i) => p === '…'
            ? <span key={`gap${i}`} className="pg-gap" aria-hidden>…</span>
            : <button key={p} className={`pg ${p === at ? 'on' : ''}`} aria-label={`Page ${p}`} aria-current={p === at ? 'page' : undefined} onClick={() => go(p)}>{p}</button>)}
          <Jump at={at} pages={pages} go={go} />
          <button className="icon-btn" aria-label="Next page" disabled={at >= pages} onClick={() => go(at + 1)}><ChevronRight size={18} /></button>
          <button className="icon-btn pg-edge" aria-label="Last page" disabled={at >= pages} onClick={() => go(pages)}><ChevronsRight size={18} /></button>
        </nav>)}
      {canSize && <RowsMenu size={size} sizes={sizes} onSize={onSize!} />}
    </div>
  )
}

/** Active filters as removable tags, the result count for screen readers, and a way to clear everything. */
export function FilterTags({ tags, count, noun = 'results', onReset }: { tags: { id: string; label: string; onRemove: () => void }[]; count: number | null; noun?: string; onReset?: () => void }) {
  return (
    <div className={tags.length ? 'filter-tags' : 'sr-only'}>
      <span role="status" aria-live="polite" className={tags.length ? 'filter-count' : undefined}>{count === null ? '' : `${num(count)} ${count === 1 ? noun.replace(/s$/, '') : noun}`}</span>
      {tags.map((t) => <button key={t.id} className="tag" onClick={t.onRemove} aria-label={`Remove filter: ${t.label}`}>{t.label}<X size={13} aria-hidden /></button>)}
      {tags.length > 1 && onReset && <button className="btn ghost sm" onClick={onReset}>Reset filters</button>}
    </div>
  )
}

/** Nothing matched the filters: say so, and offer the way out. (An empty list uses <Empty>.) */
export const NoResults = ({ text, onReset }: { text: string; onReset?: () => void }) => (
  <div className="empty"><SearchX size={26} /><p>{text}</p>{onReset && <button className="btn" onClick={onReset}>Reset filters</button>}</div>
)

/* ---------- modal / drawer ---------- */
export function Modal({ title, onClose, children, drawer }: { title: string; onClose: () => void; children: ReactNode; drawer?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className={drawer ? 'sheet drawer' : 'sheet'} role="dialog" aria-modal="true" aria-label={title}>
        <header><h2>{title}</h2><button className="icon-btn" aria-label="Close" onClick={onClose}><X size={18} /></button></header>
        <div className="sheet-body">{children}</div>
      </section>
    </div>
  )
}

/** Every mutating admin endpoint requires a `reason` (3–500 chars), so all actions share this dialog. */
export function ActionDialog({ title, intro, confirm, danger, extra, onClose, onSubmit }: {
  title: string; intro: ReactNode; confirm: string; danger?: boolean; extra?: ReactNode
  onClose: () => void; onSubmit: (reason: string) => Promise<void>
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const ok = reason.trim().length >= 3
  const run = async () => {
    setBusy(true); setErr('')
    try { await onSubmit(reason.trim()); onClose() } catch (e) { setErr(e instanceof Error ? e.message : 'Action failed') } finally { setBusy(false) }
  }
  return (
    <Modal title={title} onClose={onClose}>
      <div className="stack">
        <p className="muted">{intro}</p>
        {extra}
        <label className="field"><span>Reason <small>(saved to the audit log)</small></span>
          <textarea rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why are you doing this?" autoFocus />
        </label>
        {err && <ErrorBox text={err} />}
        <div className="row end">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className={danger ? 'btn danger' : 'btn primary'} disabled={!ok || busy} onClick={() => void run()}>
            {busy && <LoaderCircle className="spin" size={16} />}{confirm}
          </button>
        </div>
      </div>
    </Modal>
  )
}

/** One broken screen shouldn't blank the whole console. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(e: Error, i: ErrorInfo) { console.error('Screen crashed', e, i) }
  render() {
    return this.state.failed
      ? <div className="card card-pad stack"><h3>Something went wrong on this screen</h3><p className="muted">The rest of the portal is fine.</p><div className="row"><button className="btn primary" onClick={() => this.setState({ failed: false })}>Try again</button></div></div>
      : this.props.children
  }
}

/* ---------- skeletons (shimmer placeholders that mirror the real layout) ---------- */
type SkProps = { w?: number | string; h?: number | string; r?: number | string; className?: string; style?: CSSProperties }
/** One shimmering block. Decorative, so hidden from screen readers. */
export const Sk = ({ w = '100%', h = 14, r, className = '', style }: SkProps) => (
  <span aria-hidden className={`sk ${className}`} style={{ width: w, height: h, ...(r !== undefined ? { borderRadius: r } : null), ...style }} />
)
/** Wraps a skeleton so assistive tech announces one "Loading…" instead of dozens of empty boxes. */
export const Busy = ({ label = 'Loading', className, children }: { label?: string; className?: string; children: ReactNode }) => (
  <div role="status" aria-busy="true" className={className}><span className="sr-only">{label}…</span>{children}</div>
)
/** Deterministic pseudo-random width so rows look natural but never jump between renders. */
const pick = (seed: number, min: number, max: number) => min + ((seed * 37 + 11) % (max - min + 1))

export type SkKind = 'user' | 'two' | 'text' | 'short' | 'pill' | 'pillsub' | 'btns' | 'icon'
export type SkCol = { h?: string; kind: SkKind }
function skCell(kind: SkKind, seed: number): ReactNode {
  switch (kind) {
    case 'user': return <div className="cell-user"><Sk w={38} h={38} r={12} className="flex-none" /><div style={{ display: 'grid', gap: 6, flex: 1 }}><Sk w={pick(seed, 90, 150)} h={13} /><Sk w={pick(seed + 3, 60, 100)} h={10} /></div></div>
    case 'two': return <div style={{ display: 'grid', gap: 6 }}><Sk w={pick(seed, 100, 190)} h={13} /><Sk w={pick(seed + 5, 70, 130)} h={10} /></div>
    case 'text': return <Sk w={pick(seed, 110, 190)} h={13} />
    case 'short': return <Sk w={pick(seed, 50, 90)} h={13} />
    case 'pill': return <Sk w={pick(seed, 56, 86)} h={22} r={99} />
    case 'pillsub': return <div style={{ display: 'grid', gap: 6 }}><Sk w={62} h={22} r={99} /><Sk w={pick(seed, 50, 80)} h={10} /></div>
    case 'btns': return <div className="row end"><Sk w={64} h={32} r={10} /><Sk w={64} h={32} r={10} /></div>
    case 'icon': return <Sk w={34} h={34} r={11} />
  }
}
/** Table skeleton: real column headers stay visible, only the data cells shimmer. */
export function SkTable({ cols, rows = 6 }: { cols: SkCol[]; rows?: number }) {
  return (
    <Busy label="Loading data" className="table-wrap sk-wrap">
      <table>
        <thead><tr>{cols.map((c, i) => <th key={i}>{c.h}</th>)}</tr></thead>
        <tbody>{Array.from({ length: rows }, (_, r) => (
          <tr key={r}>{cols.map((c, i) => <td key={i}>{skCell(c.kind, r * 7 + i * 3)}</td>)}</tr>))}</tbody>
      </table>
    </Busy>
  )
}
export const SkPager = () => (
  <div className="pager" aria-hidden><Sk w={150} h={12} /><div className="row" style={{ gap: 4 }}>{[0, 1, 2, 3, 4].map((i) => <Sk key={i} w={34} h={34} r={11} />)}</div><Sk w={120} h={34} r={11} /></div>
)

/** Value that only changes after the user stops typing for `ms`. */
export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value)
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t) }, [value, ms])
  return v
}
