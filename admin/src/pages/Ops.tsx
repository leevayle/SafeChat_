import { useState } from 'react'
import { CircleCheck, CircleDashed, CircleX } from 'lucide-react'
import { fetchAll, patch, qs, type Admin, type Paged } from '../api'
import { toPage, toSize, useUrlState } from '../listState'
import { stamp, type Col, type Spec } from '../export'
import { ExportBar } from '../ExportBar'
import type { Payment, Report } from '../types'
import { ActionDialog, Empty, ErrorBox, FilterTags, NoResults, PageHead, Pager, Pill, Seg, SkPager, SkTable, ago, fmtDate, label, num, useFetch, useToast, type SkCol } from '../ui'

function Shell<T>({ d, e, l, r, empty, none, onReset, sk, children }: { d: Paged<T> | null; e: string; l: boolean; r: () => void; empty: string; none?: string; onReset?: () => void; sk: SkCol[]; children: (items: T[]) => React.ReactNode }) {
  return <>{e && <ErrorBox text={e} retry={r} />}<div className="card">{l ? <SkTable cols={sk} /> : !d?.items.length ? (none ? <NoResults text={none} onReset={onReset} /> : <Empty text={empty} />) : <div className="table-wrap">{children(d.items)}</div>}</div></>
}
const REPORT_SK: SkCol[] = [{ h: 'Target', kind: 'two' }, { h: 'Reason', kind: 'text' }, { h: 'Status', kind: 'pill' }, { h: 'Reported', kind: 'short' }, { kind: 'btns' }]
const PAYMENT_SK: SkCol[] = [{ h: 'User', kind: 'two' }, { h: 'Plan', kind: 'short' }, { h: 'Amount', kind: 'short' }, { h: 'Provider', kind: 'short' }, { h: 'Status', kind: 'pill' }, { h: 'Created', kind: 'text' }, { h: 'Paid', kind: 'text' }]
const PagerCard = ({ loading, data, page, onPage, onSize }: { loading: boolean; data: { total: number; page_size: number } | null; page: number; onPage: (p: number) => void; onSize: (n: number) => void }) =>
  loading || (data && data.total > 0) ? <div className="card" style={{ marginTop: 12 }}>{loading ? <SkPager /> : <Pager page={page} total={data!.total} size={data!.page_size} onPage={onPage} onSize={onSize} />}</div> : null

/* ---------- Reports ---------- */
const reportCols: Col<Report>[] = [
  { header: 'Target type', value: (r) => label(r.target_type) }, { header: 'Target ID', value: (r) => r.target_id },
  { header: 'Reason', value: (r) => r.reason }, { header: 'Status', value: (r) => label(r.status) }, { header: 'Reported', value: (r) => fmtDate(r.created_at) },
]
const REPORT_STATUS = [{ id: '', label: 'All' }, { id: 'open', label: 'Open' }, { id: 'under_review', label: 'Under review' }, { id: 'resolved', label: 'Resolved' }, { id: 'dismissed', label: 'Dismissed' }]
export function ReportsPage({ admin }: { admin: Admin }) {
  const [u, setU, resetU] = useUrlState({ status: '', page: '1', size: '25' })
  const page = toPage(u.page), size = toSize(u.size)
  const [act, setAct] = useState<{ r: Report; to: 'under_review' | 'resolved' | 'dismissed' } | null>(null)
  const toast = useToast()
  const { data, error, loading, reload } = useFetch<Paged<Report>>(`/admin/reports${qs({ status: u.status, page, page_size: size })}`, 30_000)
  const tags = u.status ? [{ id: 'status', label: `Status: ${label(u.status)}`, onRemove: () => setU({ status: '', page: '1' }) }] : []
  return (
    <>
      <PageHead eyebrow="MODERATION" title="Reports" sub="Content and account reports submitted by users." action={<ExportBar disabled={loading || !data?.total} spec={async (): Promise<Spec<Report>> => {
        const { rows, truncated } = await fetchAll<Report>((p) => `/admin/reports${qs({ status: u.status, page: p, page_size: 100 })}`)
        return { title: 'SafeChat reports', subtitle: `${u.status ? `Status: ${label(u.status)} · ` : ''}${rows.length.toLocaleString()} reports${truncated ? ' (newest only)' : ''} · ${stamp(admin.username)}`, filename: `safechat-reports${u.status ? '_' + u.status : ''}`, cols: reportCols, rows }
      }} />} />
      <div className="toolbar"><Seg value={u.status} onChange={(v) => setU({ status: v, page: '1' })} options={REPORT_STATUS} /></div>
      <FilterTags tags={tags} count={loading ? null : data?.total ?? 0} noun="reports" onReset={() => resetU(['status', 'page'])} />
      <Shell d={data} e={error} l={loading} r={reload} sk={REPORT_SK} empty="No reports yet. They will appear here when users file them." none="No reports in this view." onReset={tags.length ? () => resetU(['status', 'page']) : undefined}>{(items) => (
        <table><thead><tr><th>Target</th><th>Reason</th><th>Status</th><th>Reported</th><th /></tr></thead><tbody>{items.map((r) => (
          <tr key={r.id}><td><b>{label(r.target_type)}</b><small className="sub">{r.target_id}</small></td><td><span className="clip" style={{ display: 'block' }}>{r.reason || '—'}</span></td>
            <td><Pill value={r.status} /></td><td>{ago(r.created_at)}</td>
            <td><div className="row end">{r.status !== 'under_review' && r.status !== 'resolved' && r.status !== 'dismissed' && <button className="btn sm" onClick={() => setAct({ r, to: 'under_review' })}>Review</button>}
              {r.status !== 'resolved' && <button className="btn sm primary" onClick={() => setAct({ r, to: 'resolved' })}>Resolve</button>}
              {r.status !== 'dismissed' && <button className="btn sm ghost" onClick={() => setAct({ r, to: 'dismissed' })}>Dismiss</button>}</div></td></tr>))}</tbody></table>)}</Shell>
      <PagerCard loading={loading} data={data} page={page} onPage={(p) => setU({ page: String(p) })} onSize={(n) => setU({ size: String(n), page: '1' })} />
      {act && <ActionDialog title={`${label(act.to)} report`} confirm="Confirm" intro="Add a short note for the audit trail." onClose={() => setAct(null)}
        onSubmit={async (reason) => { await patch(`/admin/reports/${act.r.id}`, { status: act.to, reason }); toast('Report updated.'); void reload() }} />}
    </>
  )
}

/* ---------- Payments ---------- */
const payCols: Col<Payment>[] = [
  { header: 'Created', value: (p) => fmtDate(p.created_at) }, { header: 'User', value: (p) => (p.username ? `@${p.username}` : '') },
  { header: 'Plan', value: (p) => p.plan }, { header: 'Amount', value: (p) => p.amount }, { header: 'Currency', value: (p) => p.currency },
  { header: 'Provider', value: (p) => p.provider }, { header: 'Status', value: (p) => p.status }, { header: 'Paid at', value: (p) => (p.paid_at ? fmtDate(p.paid_at) : '') },
]
export function PaymentsPage({ admin }: { admin: Admin }) {
  const [u, setU, resetU] = useUrlState({ status: '', page: '1', size: '25' })
  const f = u.status, page = toPage(u.page), size = toSize(u.size)
  const { data, error, loading, reload } = useFetch<Paged<Payment>>(`/admin/payments${qs({ status: f, page, page_size: size })}`)
  const tags = f ? [{ id: 'status', label: `Status: ${label(f)}`, onRemove: () => setU({ status: '', page: '1' }) }] : []
  const paid = data?.items.filter((p) => p.status === 'paid').reduce((s, p) => s + (p.amount ?? 0), 0) ?? 0
  return (
    <>
      <PageHead eyebrow="BUSINESS" title="Payments" sub="Subscription payments and their provider status." action={<div className="row wrap">{data && <span className="pill good">{num(paid)} {data.items[0]?.currency ?? 'KES'} paid on this page</span>}<ExportBar disabled={!data?.total} spec={async (): Promise<Spec<Payment>> => {
        const { rows, truncated } = await fetchAll<Payment>((p) => `/admin/payments${qs({ status: f, page: p, page_size: 100 })}`)
        return { title: 'SafeChat payments', subtitle: `${f ? `Status: ${label(f)} · ` : ''}${rows.length.toLocaleString()} payments${truncated ? ' (newest only)' : ''} · ${stamp(admin.username)}`, filename: `safechat-payments${f ? '_' + f : ''}`, cols: payCols, rows }
      }} /></div>} />
      {data && data.items.length > 0 && (
        <div className="grid g3 reveal" style={{ marginBottom: 16 }}>
          {([['g', CircleCheck, 'paid', 'Paid on this page'], ['o', CircleDashed, 'pending', 'Pending on this page'], ['r', CircleX, 'failed', 'Failed on this page']] as const).map(([k, I, st, text]) => (
            <div key={st} className={`card kpi ${k}`}><div className="chip"><I size={19} /></div><b>{num(data.items.filter((p) => p.status === st).length)}</b><span>{text}</span></div>))}
        </div>)}
      <div className="toolbar"><Seg value={f} onChange={(v) => setU({ status: v, page: '1' })} options={[{ id: '', label: 'All' }, { id: 'paid', label: 'Paid' }, { id: 'pending', label: 'Pending' }, { id: 'failed', label: 'Failed' }]} /></div>
      <FilterTags tags={tags} count={loading ? null : data?.total ?? 0} noun="payments" onReset={() => resetU(['status', 'page'])} />
      <Shell d={data} e={error} l={loading} r={reload} sk={PAYMENT_SK} empty="No payments yet." none="No payments with this status." onReset={tags.length ? () => resetU(['status', 'page']) : undefined}>{(items) => (
        <table><thead><tr><th>User</th><th>Plan</th><th>Amount</th><th>Provider</th><th>Status</th><th>Created</th><th>Paid</th></tr></thead><tbody>{items.map((p) => (
          <tr key={p.id}><td><b>{p.display_name || p.username || '—'}</b><small className="sub">@{p.username}</small></td><td style={{ textTransform: 'capitalize' }}>{p.plan}</td>
            <td><b>{num(p.amount)}</b> <small>{p.currency}</small></td><td style={{ textTransform: 'capitalize' }}>{p.provider}</td><td><Pill value={p.status} /></td><td>{fmtDate(p.created_at)}</td><td>{p.paid_at ? fmtDate(p.paid_at) : '—'}</td></tr>))}</tbody></table>)}</Shell>
      <PagerCard loading={loading} data={data} page={page} onPage={(p) => setU({ page: String(p) })} onSize={(n) => setU({ size: String(n), page: '1' })} />
    </>
  )
}
