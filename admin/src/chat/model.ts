/** Pure helpers for the admin chat window: mapping API rows, merging, labels. No React, no network. */

export type Reaction = { emoji: string; user_id: string }
export type Media = { type?: string; url?: string; name?: string; mime_type?: string; size?: number }
export type MsgStatus = 'sending' | 'failed' | 'sent' | 'delivered' | 'read'
export type Msg = {
  id: string
  conversationId: string
  senderId: string
  senderName: string
  type: string
  text: string
  media: Media[]
  replyToId: string | null
  replyToText: string | null
  forwarded: boolean
  at: string
  edited: boolean
  deleted: boolean
  status: MsgStatus
  reactions: Reaction[]
  clientKey?: string
}
export type Chat = {
  id: string
  kind: 'private' | 'group' | 'self'
  name: string
  username: string
  photo: string | null
  peerId: string
  last: string
  lastAt: string
  unread: number
  members?: number
}

/** The API sometimes returns timestamps without a zone; they are UTC. */
export function utcIso(v: unknown): string {
  const s = String(v ?? '')
  if (!s) return ''
  return /^\d{4}-\d{2}-\d{2}T/.test(s) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? `${s}Z` : s
}

type Raw = Record<string, any>

export function mapMessage(m: Raw): Msg {
  const status = ['sent', 'delivered', 'read'].includes(m.delivery_status) ? m.delivery_status : 'sent'
  return {
    id: String(m.id ?? m._id ?? ''),
    conversationId: String(m.conversation_id ?? ''),
    senderId: String(m.sender_id ?? ''),
    senderName: String(m.sender_display_name || m.sender_username || ''),
    type: String(m.message_type || 'text'),
    text: m.deleted_at ? '' : String(m.content ?? ''),
    media: Array.isArray(m.media_attachments) ? m.media_attachments : [],
    replyToId: m.reply_to_message_id ? String(m.reply_to_message_id) : null,
    replyToText: m.reply_to_text ? String(m.reply_to_text) : null,
    forwarded: !!m.forwarded_from,
    at: utcIso(m.created_at),
    edited: !!m.edited,
    deleted: !!m.deleted_at,
    status,
    reactions: Array.isArray(m.reactions) ? m.reactions.filter((r: Raw) => r && r.emoji).map((r: Raw) => ({ emoji: String(r.emoji), user_id: String(r.user_id) })) : [],
    clientKey: m.idempotency_key ? String(m.idempotency_key) : undefined,
  }
}

export function previewText(content: unknown, type: unknown, media?: Media[]): string {
  const t = String(type || 'text')
  const text = String(content ?? '').trim()
  if (t === 'image') return text ? `📷 ${text}` : '📷 Photo'
  if (t === 'file') return `📎 ${media?.[0]?.name || text || 'File'}`
  if (t === 'voice') return '🎤 Voice message'
  if (t === 'video') return '🎬 Video'
  return text
}

export function mapPrivate(c: Raw, meId: string): Chat {
  const parts: Raw[] = Array.isArray(c.participants) ? c.participants : []
  const ids: string[] = (c.participant_ids || []).map(String)
  const self = !!c.is_self || (ids.length === 1 && ids[0] === meId)
  const other = self ? parts.find((p) => String(p.id) === meId) || parts[0] || {} : parts.find((p) => String(p.id) !== meId) || {}
  const last = c.last_message || {}
  return {
    id: String(c.id),
    kind: self ? 'self' : 'private',
    name: self ? 'Saved messages' : String(other.display_name || other.username || 'Unknown'),
    username: String(other.username || ''),
    photo: other.profile_photo ?? null,
    peerId: String(other.id || ''),
    last: previewText(last.content, last.message_type),
    lastAt: utcIso(c.last_message_at || last.created_at || c.created_at),
    unread: Number(c.unread_count || 0),
  }
}

export function mapGroup(g: Raw): Chat | null {
  const cid = g.conversation_id ?? g.conversationId
  if (!cid) return null
  const last = g.last_message || {}
  const members = Array.isArray(g.members) ? g.members.length : Array.isArray(g.member_ids) ? g.member_ids.length : undefined
  return {
    id: String(cid),
    kind: 'group',
    name: String(g.group_name || g.name || 'Group'),
    username: '',
    photo: g.group_photo ?? g.photo ?? null,
    peerId: String(g.id || g._id || ''),
    last: previewText(last.content ?? last.text, last.message_type),
    lastAt: utcIso(g.last_message_at || last.created_at || g.updated_at || g.created_at),
    unread: Number(g.unread_count || g.unread || 0),
    members,
  }
}

export const sortChats = (list: Chat[]) =>
  [...list].sort((a, b) => (Date.parse(b.lastAt) || 0) - (Date.parse(a.lastAt) || 0))

/** Combine two chat lists, keeping photos the lean refresh leaves out. */
export function mergeChats(prev: Chat[], next: Chat[]): Chat[] {
  const photos = new Map(prev.map((c) => [c.id, c.photo]))
  return sortChats(next.map((c) => (c.photo ? c : { ...c, photo: photos.get(c.id) ?? null })))
}

/** Add or replace messages by id (an optimistic one is replaced by its real twin via clientKey). */
export function mergeMessages(old: Msg[], incoming: Msg[]): Msg[] {
  const byId = new Map<string, Msg>()
  for (const m of old) byId.set(m.id, m)
  for (const m of incoming) {
    if (m.clientKey) for (const [id, o] of byId) if (id !== m.id && o.clientKey === m.clientKey && id.startsWith('tmp-')) byId.delete(id)
    byId.set(m.id, m)
  }
  return [...byId.values()].sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0) || a.id.localeCompare(b.id))
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
export function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const diff = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  if (diff > 1 && diff < 7) return d.toLocaleDateString([], { weekday: 'long' })
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
}
export const clock = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}
/** Chat-list time: clock for today, short day otherwise. */
export function listTime(iso: string, now = new Date()): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return startOfDay(d) === startOfDay(now) ? clock(iso) : dayLabel(iso, now)
}

export type Row = { kind: 'day'; key: string; label: string } | { kind: 'msg'; key: string; msg: Msg; showName: boolean; gap: boolean }
/** Day dividers and "same sender" grouping for the thread. */
export function toRows(msgs: Msg[], isGroup: boolean, now = new Date()): Row[] {
  const rows: Row[] = []
  let lastDay = ''
  let prev: Msg | null = null
  for (const m of msgs) {
    const day = dayLabel(m.at, now) + '|' + new Date(m.at).toDateString()
    if (day !== lastDay) { rows.push({ kind: 'day', key: `d-${m.id}`, label: dayLabel(m.at, now) }); lastDay = day; prev = null }
    const same = !!prev && prev.senderId === m.senderId && Date.parse(m.at) - Date.parse(prev.at) < 5 * 60_000
    rows.push({ kind: 'msg', key: m.id, msg: m, showName: isGroup && !same && m.senderId !== '', gap: !same })
    prev = m
  }
  return rows
}

/** Group reactions by emoji: [{emoji, count, mine}] */
export function tally(reactions: Reaction[], meId: string) {
  const map = new Map<string, { emoji: string; count: number; mine: boolean }>()
  for (const r of reactions) {
    const t = map.get(r.emoji) ?? { emoji: r.emoji, count: 0, mine: false }
    t.count++; if (r.user_id === meId) t.mine = true
    map.set(r.emoji, t)
  }
  return [...map.values()]
}

export const fileSize = (n?: number) => {
  if (!n) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}
export const MAX_FILE = 5 * 1024 * 1024
