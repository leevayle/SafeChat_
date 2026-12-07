import { company as defaultCompany, type Company } from './company'

/** Table export helpers: CSV, Excel, PDF, JSON and print. Heavy libraries load only when used. */
export type Col<T> = { header: string; value: (row: T) => string | number | null | undefined }
export type Spec<T> = { title: string; subtitle?: string; filename: string; cols: Col<T>[]; rows: T[] }

/** Letterhead and watermark artwork. `data` is a PNG data URL, `w`/`h` its natural size. */
export type BrandImg = { data: string; w: number; h: number }
export type Brand = { emblem: BrandImg; wordmark: BrandImg; logo: BrandImg }
const asset = (name: string) => `${import.meta.env.BASE_URL}${name}`

async function loadImg(path: string): Promise<BrandImg> {
  const blob = await (await fetch(asset(path))).blob()
  const data = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(blob) })
  const size = await new Promise<{ w: number; h: number }>((res, rej) => { const i = new Image(); i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = () => rej(new Error('image')); i.src = data })
  return { data, ...size }
}
/** Fetches the brand images once: filled emblem + wordmark for the letterhead, original stacked logo for the watermark. */
let brandCache: Promise<Brand> | null = null
export const loadBrand = (): Promise<Brand> => (brandCache ??= Promise.all([loadImg('safechat-emblem-filled.png'), loadImg('safechat-wordmark-filled.png'), loadImg('safechat-logo.png')]).then(([emblem, wordmark, logo]) => ({ emblem, wordmark, logo })).catch((e) => { brandCache = null; throw e }))
export type Fmt = 'csv' | 'xlsx' | 'pdf' | 'json'
/** "Printed by @name · 6 Dec 2026, 14:05" for report subtitles. */
export const stamp = (who?: string) => `${who ? `Printed by @${who} · ` : ''}${new Date().toLocaleString()}`
export const FORMATS: { id: Fmt; label: string; hint: string }[] = [
  { id: 'xlsx', label: 'Excel', hint: '.xlsx spreadsheet' },
  { id: 'csv', label: 'CSV', hint: 'Plain text, opens anywhere' },
  { id: 'pdf', label: 'PDF', hint: 'Formatted report' },
  { id: 'json', label: 'JSON', hint: 'For developers' },
]

/** Spreadsheet apps run text starting with = + - @ as a formula; neutralise it. */
const safe = (v: string | number | null | undefined) => {
  if (v == null) return ''
  return typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
}
const matrix = <T,>(s: Spec<T>) => s.rows.map((r) => s.cols.map((c) => safe(c.value(r))))

export async function buildBlob<T>(fmt: Fmt, s: Spec<T>, brand?: Brand | null, co: Company = defaultCompany): Promise<{ blob: Blob; ext: string }> {
  const head = s.cols.map((c) => c.header)
  if (fmt === 'csv') {
    const esc = (v: string | number) => { const t = String(v); return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
    const text = [head, ...matrix(s)].map((r) => r.map(esc).join(',')).join('\r\n')
    return { blob: new Blob(['\ufeff', text], { type: 'text/csv;charset=utf-8' }), ext: 'csv' }
  }
  if (fmt === 'json') {
    const data = s.rows.map((r) => Object.fromEntries(s.cols.map((c) => [c.header, c.value(r) ?? null])))
    return { blob: new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), ext: 'json' }
  }
  if (fmt === 'xlsx') {
    const XLSX = await import('xlsx')
    const rows = matrix(s)
    const ws = XLSX.utils.aoa_to_sheet([head, ...rows])
    ws['!cols'] = head.map((h, i) => ({ wch: Math.min(60, Math.max(h.length, ...rows.slice(0, 200).map((r) => String(r[i]).length)) + 2) }))
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, s.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Export')
    const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer
    return { blob: new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), ext: 'xlsx' }
  }
  const { jsPDF } = await import('jspdf')
  // The plugin's export shape differs between bundlers/Node, so resolve it defensively.
  const mod = (await import('jspdf-autotable')) as unknown as Record<string, unknown>
  type AutoTable = (doc: unknown, opts: unknown) => void
  const pick = (x: unknown): AutoTable | undefined =>
    typeof x === 'function' ? (x as AutoTable) : x && typeof x === 'object' ? pick((x as Record<string, unknown>).default) ?? pick((x as Record<string, unknown>).autoTable) : undefined
  const autoTable = pick(mod)
  if (!autoTable) throw new Error('PDF table plugin failed to load')
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' })
  const W = doc.internal.pageSize.getWidth()
  const H = doc.internal.pageSize.getHeight()
  // Letterhead: emblem and the coloured "SafeChat." wordmark on the left; company name, email and phone (bold) on the right.
  let top = 40
  if (brand) {
    const eh = 28, ew = (eh * brand.emblem.w) / brand.emblem.h
    const wh = 18, ww = (wh * brand.wordmark.w) / brand.wordmark.h
    doc.addImage(brand.emblem.data, 'PNG', 40, 28, ew, eh)
    doc.addImage(brand.wordmark.data, 'PNG', 40 + ew + 8, 28 + (eh - wh) / 2, ww, wh)
    top = 28 + eh + 6
  }
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(107, 114, 128)
  let ry = 38
  doc.text('SafeChat Admin', W - 40, ry, { align: 'right' })
  if (co.email) { ry += 12; doc.text(co.email, W - 40, ry, { align: 'right' }) }
  if (co.phone) { ry += 12; doc.setFont('helvetica', 'bold'); doc.setTextColor(31, 41, 55); doc.text(co.phone, W - 40, ry, { align: 'right' }); doc.setFont('helvetica', 'normal') }
  top = Math.max(top, ry + 6)
  const stops: [number, number, number][] = [[255, 140, 0], [208, 47, 134], [123, 44, 191]]
  const steps = 90, band = (W - 80) / steps
  for (let k = 0; k < steps; k++) {
    const t = (k / (steps - 1)) * 2, a = Math.min(1, Math.floor(t)), f = t - a
    const c = stops[a].map((v, n) => Math.round(v + (stops[a + 1 > 2 ? 2 : a + 1][n] - v) * f))
    doc.setFillColor(c[0], c[1], c[2]); doc.rect(40 + k * band, top, band + 0.6, 2.5, 'F')
  }
  doc.setTextColor(31, 41, 55); doc.setFont('helvetica', 'bold'); doc.setFontSize(17); doc.text(s.title, 40, top + 26)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(107, 114, 128)
  const sub = s.subtitle ? (doc.splitTextToSize(s.subtitle, W - 80) as string[]) : []
  if (sub.length) doc.text(sub, 40, top + 42)
  // Faded logo in the middle of every page, drawn after the table so alternate row fills can't hide it.
  const watermark = () => {
    if (!brand) return
    const w = 210, h = (w * brand.logo.h) / brand.logo.w
    const g = doc as unknown as { GState: new (o: { opacity: number }) => unknown; setGState: (g: unknown) => void }
    doc.saveGraphicsState(); g.setGState(new g.GState({ opacity: 0.11 }))
    doc.addImage(brand.logo.data, 'PNG', (W - w) / 2, (H - h) / 2, w, h)
    doc.restoreGraphicsState()
  }
  autoTable(doc, {
    startY: top + 42 + sub.length * 11 + 10, head: [head], body: matrix(s).map((r) => r.map(String)),
    styles: { fontSize: 7.5, cellPadding: 4, overflow: 'linebreak', textColor: [31, 41, 55] },
    headStyles: { fillColor: [123, 44, 191], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [247, 242, 252] }, margin: { left: 40, right: 40, top: 40, bottom: 36 },
    didDrawPage: watermark,
  })
  const pages = doc.getNumberOfPages()
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i); doc.setFontSize(8); doc.setTextColor(150)
    doc.text(`SafeChat Admin · Page ${i} of ${pages}`, W - 40, H - 18, { align: 'right' })
  }
  return { blob: doc.output('blob'), ext: 'pdf' }
}

export async function exportRows<T>(fmt: Fmt, s: Spec<T>) {
  const brand = fmt === 'pdf' ? await loadBrand().catch(() => null) : null
  const { blob, ext } = await buildBlob(fmt, s, brand)
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: `${s.filename}.${ext}` })
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** The printable page: emblem + coloured wordmark letterhead with company contact details, brand rule, the table, and a faded logo centred on every sheet. */
export function printHtml<T>(s: Spec<T>, base = `${location.origin}${import.meta.env.BASE_URL}`, co: Company = defaultCompany): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(s.title)}</title><style>
@page{size:A4 landscape;margin:12mm 12mm 14mm}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font:11px/1.4 system-ui,Segoe UI,Arial,sans-serif;color:#1f2937;margin:0}
.wm{position:fixed;left:50%;top:50%;width:230px;transform:translate(-50%,-50%);opacity:.12;z-index:5;pointer-events:none}
.lh{display:flex;justify-content:space-between;align-items:center;gap:16px;padding-bottom:4px}
.brand{display:flex;align-items:center;gap:8px}.brand .emb{height:34px;width:auto;display:block}.brand .txt{height:24px;width:auto;display:block;object-fit:contain}
.meta{text-align:right;color:#6b7280;font-size:10.5px;line-height:1.5}.meta b{color:#111827;font-size:11.5px}
.rule{height:3px;border-radius:2px;background:linear-gradient(90deg,#ff8c00,#d02f86 55%,#7b2cbf);margin-bottom:12px}
h1{font-size:19px;margin:0 0 3px}.sub{margin:0 0 12px;color:#6b7280}
table{width:100%;border-collapse:collapse}thead{display:table-header-group}
th{background:#7b2cbf;color:#fff;text-align:left;padding:5px 6px;font-size:10px}
td{padding:5px 6px;border-bottom:1px solid #e5e7eb;vertical-align:top;word-break:break-word}tr{break-inside:avoid}tr:nth-child(even) td{background:#f7f2fc}
.foot{margin-top:10px;color:#9ca3af;font-size:9px;text-align:right}</style></head><body>
<img class="wm" src="${esc(base)}safechat-logo.png" alt="">
<header class="lh"><div class="brand"><img class="emb" src="${esc(base)}safechat-emblem-filled.png" alt=""><img class="txt" src="${esc(base)}safechat-wordmark-filled.png" alt="SafeChat"></div>
<div class="meta">SafeChat Admin${co.email ? `<br>${esc(co.email)}` : ''}${co.phone ? `<br><b>${esc(co.phone)}</b>` : ''}</div></header><div class="rule"></div>
<h1>${esc(s.title)}</h1><p class="sub">${esc(s.subtitle ?? '')}</p>
<table><thead><tr>${s.cols.map((c) => `<th>${esc(c.header)}</th>`).join('')}</tr></thead>
<tbody>${s.rows.map((r) => `<tr>${s.cols.map((c) => `<td>${esc(c.value(r))}</td>`).join('')}</tr>`).join('')}</tbody></table>
<div class="foot">${s.rows.length.toLocaleString()} ${s.rows.length === 1 ? 'row' : 'rows'} · Confidential</div></body></html>`
}

export function printRows<T>(s: Spec<T>) {
  const f = Object.assign(document.createElement('iframe'), { title: 'Print' })
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  f.onload = async () => {
    // Wait for the letterhead and watermark so they are on the first sheet.
    const imgs = [...(f.contentDocument?.images ?? [])]
    await Promise.all(imgs.map((i) => (i.complete ? Promise.resolve() : i.decode().catch(() => {}))))
    f.contentWindow?.focus(); f.contentWindow?.print(); setTimeout(() => f.remove(), 60_000)
  }
  f.srcdoc = printHtml(s)
  document.body.append(f)
}
