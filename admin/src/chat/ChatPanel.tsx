import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import {
  ArrowLeft, ArrowDown, Check, CheckCheck, Copy, CornerUpRight, FileText, ImageIcon, LoaderCircle, MessageSquarePlus, MessagesSquare,
  Paperclip, Pencil, RefreshCw, Reply, Search, Send, SmilePlus, Trash2, Users, X,
} from 'lucide-react'
import { api, del, patch, post, type Admin } from '../api'
import { Avatar, Empty, ErrorBox, Modal, Sk, photoSrc, useDebounced, useToast } from '../ui'
import {
  MAX_FILE, clock, fileSize, listTime, mapGroup, mapMessage, mapPrivate, mergeChats, mergeMessages, previewText, sortChats, tally, toRows,
  type Chat, type Media, type Msg,
} from './model'

const EMOJI = ['👍', '❤️', '😂', '😮', '😢', '🙏']
const PAGE = 40
type Filter = 'all' | 'unread' | 'groups'
type Draft = { kind: 'image' | 'file'; url: string; name: string; mime: string; size: number }
type Person = { id: string; username: string; display_name?: string; profile_photo?: string | null }

const uid = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`)
const visible = () => typeof document === 'undefined' || !document.hidden

/** Resize a picked photo so it travels as a small JPEG, like the SafeChat app does. */
function readImage(file: File): Promise<Draft> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Could not read that image'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('That file is not a readable image'))
      img.onload = () => {
        const scale = Math.min(1, 1280 / Math.max(img.width, img.height))
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale)
        canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height)
        const url = canvas.toDataURL('image/jpeg', 0.82)
        resolve({ kind: 'image', url, name: file.name, mime: 'image/jpeg', size: Math.round(url.length * 0.75) })
      }
      img.src = String(reader.result)
    }
    reader.readAsDataURL(file)
  })
}
function readFile(file: File): Promise<Draft> {
  return new Promise((resolve, reject) => {
    if (file.size > MAX_FILE) { reject(new Error(`Files can be up to ${fileSize(MAX_FILE)}. This one is ${fileSize(file.size)}.`)); return }
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Could not read that file'))
    reader.onload = () => resolve({ kind: 'file', url: String(reader.result), name: file.name, mime: file.type || 'application/octet-stream', size: file.size })
    reader.readAsDataURL(file)
  })
}

/* ------------------------------------------------------------------ */

export function ChatPanel({ admin, openWith }: { admin: Admin; openWith?: string }) {
  const toast = useToast()
  const [meId, setMeId] = useState(admin.id ?? '')
  const [chats, setChats] = useState<Chat[] | null>(null)
  const [chatsError, setChatsError] = useState('')
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [activeId, setActiveId] = useState<string | null>(null)
  const [newChat, setNewChat] = useState(false)
  const [forwarding, setForwarding] = useState<Msg | null>(null)
  const firstLoad = useRef(true)

  useEffect(() => {
    if (meId) return
    api<{ id: string }>('/auth/me').then((u) => setMeId(String(u.id))).catch(() => {})
  }, [meId])

  const loadChats = useCallback(async () => {
    if (!meId) return
    const first = firstLoad.current
    const [conv, grp] = await Promise.allSettled([
      api<{ conversations?: Record<string, any>[] }>(`/conversations?limit=100${first ? '' : '&lean=true'}`),
      api<any>('/groups'),
    ])
    if (conv.status === 'rejected' && grp.status === 'rejected') {
      setChatsError(conv.reason instanceof Error ? conv.reason.message : 'Could not load your chats')
      return
    }
    setChatsError('')
    const privates = conv.status === 'fulfilled' ? (conv.value.conversations ?? []).map((c) => mapPrivate(c, meId)) : []
    const raw = grp.status === 'fulfilled' ? (Array.isArray(grp.value) ? grp.value : grp.value?.groups || grp.value?.items || []) : []
    const groups = (raw as Record<string, any>[]).map(mapGroup).filter((g): g is Chat => !!g)
    firstLoad.current = false
    setChats((prev) => mergeChats(prev ?? [], [...privates, ...groups]))
  }, [meId])

  useEffect(() => { void loadChats() }, [loadChats])
  useEffect(() => {
    const t = setInterval(() => { if (visible()) void loadChats() }, 8000)
    return () => clearInterval(t)
  }, [loadChats])

  const active = chats?.find((c) => c.id === activeId) ?? null
  const dq = useDebounced(q, 150).trim().toLowerCase()
  const shown = useMemo(() => (chats ?? []).filter((c) => {
    if (filter === 'unread' && !c.unread) return false
    if (filter === 'groups' && c.kind !== 'group') return false
    return !dq || c.name.toLowerCase().includes(dq) || c.username.toLowerCase().includes(dq) || c.last.toLowerCase().includes(dq)
  }), [chats, filter, dq])
  const unreadTotal = (chats ?? []).reduce((s, c) => s + c.unread, 0)

  const openChat = (id: string) => {
    setActiveId(id)
    setChats((l) => l?.map((c) => (c.id === id ? { ...c, unread: 0 } : c)) ?? l)
  }
  // "Message" on the Admins team page lands here with the person's id.
  const openedWith = useRef('')
  useEffect(() => {
    if (!openWith || !meId || openedWith.current === openWith) return
    openedWith.current = openWith
    post<Record<string, any>>('/conversations/private', { peer_user_id: openWith })
      .then((conv) => { const c = mapPrivate(conv, meId); setChats((l) => mergeChats(l ?? [], [c, ...(l ?? []).filter((x) => x.id !== c.id)])); openChat(c.id) })
      .catch((e) => toast(e instanceof Error ? e.message : 'Could not open that chat', 'err'))
  }, [openWith, meId])  // eslint-disable-line react-hooks/exhaustive-deps
  const bumpLast = useCallback((id: string, last: string, at: string) => {
    setChats((l) => (l ? sortChats(l.map((c) => (c.id === id ? { ...c, last, lastAt: at, unread: 0 } : c))) : l))
  }, [])

  return (
    <div className={`card chat ${activeId ? 'open' : ''}`}>
      <aside className="chat-list" aria-label="Conversations">
        <div className="chat-list-head">
          <div className="row">
            <div className="search"><Search size={17} /><input aria-label="Search chats" placeholder="Search chats" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <button className="icon-btn" aria-label="New message" title="New message" onClick={() => setNewChat(true)}><MessageSquarePlus size={20} /></button>
          </div>
          <div className="seg" role="tablist" aria-label="Filter chats">
            {([['all', 'All'], ['unread', unreadTotal ? `Unread · ${unreadTotal}` : 'Unread'], ['groups', 'Groups']] as [Filter, string][]).map(([id, label]) => (
              <button key={id} role="tab" aria-selected={filter === id} className={filter === id ? 'on' : ''} onClick={() => setFilter(id)}>{label}</button>
            ))}
          </div>
        </div>
        <div className="inbox-scroll">
          {chats === null && !chatsError ? <ListSkeleton /> : chatsError && !chats ? <div style={{ padding: 14 }}><ErrorBox text={chatsError} retry={() => void loadChats()} /></div>
            : !shown.length ? <Empty text={dq ? 'No chats match your search.' : filter === 'unread' ? 'You’re all caught up.' : 'No conversations yet. Start one with the pencil above.'} />
            : shown.map((c) => (
              <button key={c.id} className={`chat-item ${c.id === activeId ? 'on' : ''}`} aria-current={c.id === activeId} onClick={() => openChat(c.id)}>
                <Avatar name={c.name} photo={c.photo} />
                <span className="mid"><b>{c.name}</b><small>{c.last || (c.kind === 'group' ? `${c.members ?? ''} members`.trim() : 'No messages yet')}</small></span>
                <span className="end">{c.lastAt && <span>{listTime(c.lastAt)}</span>}{c.unread > 0 && <span className="badge" aria-label={`${c.unread} unread`}>{c.unread > 99 ? '99+' : c.unread}</span>}</span>
              </button>))}
        </div>
      </aside>

      {active ? (
        <Thread key={active.id} chat={active} meId={meId} onBack={() => setActiveId(null)} onChatsChanged={bumpLast} onForward={setForwarding} />
      ) : (
        <section className="chat-pane chat-empty" aria-label="No chat selected">
          <div className="big"><MessagesSquare size={32} /></div>
          <h3>Your SafeChat inbox</h3>
          <p style={{ maxWidth: 360, margin: 0 }}>Pick a conversation to read and reply as <b>@{admin.username}</b>. Messages you send here arrive exactly like ones sent from the SafeChat app.</p>
          <button className="btn primary" onClick={() => setNewChat(true)}><MessageSquarePlus size={16} />New message</button>
        </section>
      )}

      {newChat && <NewChat onClose={() => setNewChat(false)} meId={meId} onOpened={(c) => { setChats((l) => mergeChats(l ?? [], [c, ...(l ?? []).filter((x) => x.id !== c.id)])); openChat(c.id); setNewChat(false) }} />}
      {forwarding && (
        <ForwardDialog msg={forwarding} chats={chats ?? []} onClose={() => setForwarding(null)}
          onDone={() => { setForwarding(null); toast('Message forwarded.') }} />
      )}
    </div>
  )
}

const ListSkeleton = () => (
  <div role="status" aria-busy="true">
    <span className="sr-only">Loading chats…</span>
    {[0, 1, 2, 3, 4, 5].map((i) => (
      <div key={i} className="chat-item" style={{ pointerEvents: 'none' }}>
        <Sk w={38} h={38} r="50%" className="flex-none" />
        <div style={{ flex: 1, display: 'grid', gap: 7 }}><Sk w={`${50 + (i * 9) % 30}%`} h={13} /><Sk w={`${68 - (i * 7) % 25}%`} h={10} /></div>
      </div>))}
  </div>
)

/* ------------------------------------------------------------------ */

function Thread({ chat, meId, onBack, onChatsChanged, onForward }: {
  chat: Chat; meId: string; onBack: () => void; onChatsChanged: (id: string, last: string, at: string) => void; onForward: (m: Msg) => void
}) {
  const toast = useToast()
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [more, setMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [text, setText] = useState('')
  const [reply, setReply] = useState<Msg | null>(null)
  const [editing, setEditing] = useState<Msg | null>(null)
  const [attach, setAttach] = useState<Draft | null>(null)
  const [busyAttach, setBusyAttach] = useState(false)
  const [openFor, setOpenFor] = useState<string | null>(null)
  const [reactFor, setReactFor] = useState<string | null>(null)
  const [toDelete, setToDelete] = useState<Msg | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)
  const [fresh, setFresh] = useState(0)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const area = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const photoInput = useRef<HTMLInputElement>(null)
  const msgsRef = useRef(msgs); msgsRef.current = msgs
  const cid = chat.id
  const isGroup = chat.kind === 'group'

  const newestReal = () => { const l = msgsRef.current.filter((m) => !m.id.startsWith('tmp-')); return l.length ? l[l.length - 1].id : '' }
  const markRead = useCallback(() => { void post(`/messages/conversations/${cid}/read`).catch(() => {}) }, [cid])
  const toBottom = (smooth = false) => { const el = scroller.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }); setFresh(0) }

  // First page.
  useEffect(() => {
    let live = true
    setLoading(true); setError('')
    api<{ messages?: Record<string, any>[] }>(`/messages/conversations/${cid}?limit=${PAGE}`)
      .then((d) => {
        if (!live) return
        const list = (d.messages ?? []).map(mapMessage)
        setMsgs(mergeMessages([], list)); setMore(list.length >= PAGE); stick.current = true
        markRead()
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : 'Could not load this chat'))
      .finally(() => live && setLoading(false))
    return () => { live = false }
  }, [cid, markRead])

  useEffect(() => { if (!loading) toBottom() }, [loading])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (stick.current) toBottom() }, [msgs.length])

  // New messages every 3 s; the latest window every 20 s so edits, deletes and reactions show up too.
  useEffect(() => {
    if (loading || error) return
    const pollNew = async () => {
      if (!visible()) return
      const after = newestReal()
      try {
        const d = await api<{ messages?: Record<string, any>[] }>(`/messages/conversations/${cid}?limit=50${after ? `&after_id=${after}` : ''}`)
        const list = (d.messages ?? []).map(mapMessage)
        if (!list.length) return
        const incoming = list.filter((m) => m.senderId !== meId).length
        setMsgs((cur) => mergeMessages(cur, list))
        if (incoming) { markRead(); if (!stick.current) setFresh((n) => n + incoming) }
      } catch { /* the next tick retries */ }
    }
    const refreshWindow = async () => {
      if (!visible()) return
      try {
        const d = await api<{ messages?: Record<string, any>[] }>(`/messages/conversations/${cid}?limit=${PAGE}`)
        setMsgs((cur) => mergeMessages(cur, (d.messages ?? []).map(mapMessage)))
      } catch { /* ignore */ }
    }
    const a = setInterval(() => void pollNew(), 3000)
    const b = setInterval(() => void refreshWindow(), 20000)
    return () => { clearInterval(a); clearInterval(b) }
  }, [cid, loading, error, meId, markRead])  // eslint-disable-line react-hooks/exhaustive-deps

  const refreshNow = async () => {
    try {
      const d = await api<{ messages?: Record<string, any>[] }>(`/messages/conversations/${cid}?limit=${PAGE}`)
      setMsgs((cur) => mergeMessages(cur, (d.messages ?? []).map(mapMessage)))
    } catch { /* ignore */ }
  }

  const loadOlder = async () => {
    const oldest = msgs.find((m) => !m.id.startsWith('tmp-'))
    if (!oldest || loadingMore) return
    setLoadingMore(true)
    const el = scroller.current; const before = el?.scrollHeight ?? 0
    try {
      const d = await api<{ messages?: Record<string, any>[] }>(`/messages/conversations/${cid}?limit=${PAGE}&before_id=${oldest.id}`)
      const list = (d.messages ?? []).map(mapMessage)
      stick.current = false
      setMsgs((cur) => mergeMessages(cur, list)); setMore(list.length >= PAGE)
      requestAnimationFrame(() => { if (el) el.scrollTop = el.scrollHeight - before })
    } catch (e) { toast(e instanceof Error ? e.message : 'Could not load earlier messages', 'err') } finally { setLoadingMore(false) }
  }

  const onScroll = () => {
    const el = scroller.current; if (!el) return
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
    if (stick.current && fresh) setFresh(0)
  }

  /* ---------- sending ---------- */
  const deliver = async (tmp: Msg, payload: Record<string, unknown>) => {
    try {
      const sent = await post<Record<string, any>>(`/messages/conversations/${cid}`, payload)
      const real = mapMessage(sent)
      setMsgs((cur) => mergeMessages(cur, [{ ...real, clientKey: tmp.clientKey }]))
      onChatsChanged(cid, previewText(real.text, real.type, real.media), real.at)
    } catch (e) {
      setMsgs((cur) => cur.map((m) => (m.id === tmp.id ? { ...m, status: 'failed' } : m)))
      toast(e instanceof Error ? e.message : 'Message not sent', 'err')
    }
  }

  const send = async () => {
    const body = text.trim()
    if (editing) {
      if (!body || body === editing.text) { setEditing(null); setText(''); return }
      const target = editing
      setEditing(null); setText('')
      setMsgs((cur) => cur.map((m) => (m.id === target.id ? { ...m, text: body, edited: true } : m)))
      try { await patch(`/messages/${target.id}`, { content: body }) } catch (e) {
        setMsgs((cur) => cur.map((m) => (m.id === target.id ? target : m)))
        toast(e instanceof Error ? e.message : 'Could not edit the message', 'err')
      }
      return
    }
    if (!body && !attach) return
    const key = uid()
    const media: Media[] | undefined = attach
      ? [attach.kind === 'image' ? { type: 'image', url: attach.url } : { type: 'file', url: attach.url, name: attach.name, mime_type: attach.mime, size: attach.size }]
      : undefined
    const tmp: Msg = {
      id: `tmp-${key}`, conversationId: cid, senderId: meId, senderName: '', type: attach ? attach.kind : 'text', text: body, media: media ?? [],
      replyToId: reply?.id ?? null, replyToText: reply ? previewText(reply.text, reply.type, reply.media) : null, forwarded: false,
      at: new Date().toISOString(), edited: false, deleted: false, status: 'sending', reactions: [], clientKey: key,
    }
    const payload: Record<string, unknown> = {
      content: body || (attach?.kind === 'file' ? attach.name : ''), message_type: attach ? attach.kind : 'text', idempotency_key: key,
      ...(media ? { media_attachments: media } : {}), ...(reply ? { reply_to_message_id: reply.id } : {}),
    }
    stick.current = true
    setMsgs((cur) => mergeMessages(cur, [tmp]))
    setText(''); setReply(null); setAttach(null)
    area.current?.focus()
    await deliver(tmp, payload)
  }

  const retry = async (m: Msg) => {
    setMsgs((cur) => cur.map((x) => (x.id === m.id ? { ...x, status: 'sending' } : x)))
    await deliver(m, {
      content: m.text, message_type: m.type, idempotency_key: m.clientKey,
      ...(m.media.length ? { media_attachments: m.media } : {}), ...(m.replyToId ? { reply_to_message_id: m.replyToId } : {}),
    })
  }

  const react = async (m: Msg, emoji: string) => {
    setReactFor(null); setOpenFor(null)
    const mine = m.reactions.find((r) => r.user_id === meId)
    const prev = m.reactions
    const next = m.reactions.filter((r) => r.user_id !== meId)
    if (mine?.emoji !== emoji) next.push({ emoji, user_id: meId })
    setMsgs((cur) => cur.map((x) => (x.id === m.id ? { ...x, reactions: next } : x)))
    try {
      if (mine?.emoji === emoji) await del(`/messages/${m.id}/reactions/${encodeURIComponent(emoji)}`)
      else await post(`/messages/${m.id}/reactions`, { emoji })
    } catch (e) {
      setMsgs((cur) => cur.map((x) => (x.id === m.id ? { ...x, reactions: prev } : x)))
      toast(e instanceof Error ? e.message : 'Could not react', 'err')
    }
  }

  const confirmDelete = async () => {
    if (!toDelete) return
    setDeleting(true)
    try {
      await del(`/messages/${toDelete.id}`)
      setMsgs((cur) => cur.map((m) => (m.id === toDelete.id ? { ...m, deleted: true, text: '', media: [] } : m)))
      setToDelete(null); toast('Message deleted for everyone.')
    } catch (e) { toast(e instanceof Error ? e.message : 'Could not delete the message', 'err') } finally { setDeleting(false) }
  }

  const pick = async (file: File | undefined, kind: 'image' | 'file') => {
    if (!file) return
    setBusyAttach(true)
    try { setAttach(file.type.startsWith('image/') && kind === 'image' ? await readImage(file) : await readFile(file)) }
    catch (e) { toast(e instanceof Error ? e.message : 'Could not attach that file', 'err') } finally { setBusyAttach(false) }
  }
  const onPaste = (e: ClipboardEvent) => {
    const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/'))
    if (f) { e.preventDefault(); void pick(f, 'image') }
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() }
    if (e.key === 'Escape') { setReply(null); if (editing) { setEditing(null); setText('') } }
  }
  const startEdit = (m: Msg) => { setEditing(m); setReply(null); setText(m.text); setOpenFor(null); setTimeout(() => area.current?.focus(), 0) }
  const startReply = (m: Msg) => { setReply(m); setEditing(null); setOpenFor(null); area.current?.focus() }
  const copy = (m: Msg) => { void navigator.clipboard?.writeText(m.text).then(() => toast('Copied.')); setOpenFor(null) }

  // Grow the textarea with its content.
  useEffect(() => { const el = area.current; if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 140)}px` } }, [text])

  const rows = useMemo(() => toRows(msgs, isGroup), [msgs, isGroup])
  const sub = chat.kind === 'group' ? `${chat.members ?? ''} members`.trim() : chat.kind === 'self' ? 'Only you can see this' : chat.username ? `@${chat.username}` : ''

  return (
    <section className="chat-pane" aria-label={`Chat with ${chat.name}`}>
      <header className="chat-head">
        <button className="icon-btn back-btn" aria-label="Back to chats" onClick={onBack}><ArrowLeft size={20} /></button>
        <Avatar name={chat.name} photo={chat.photo} />
        <div className="grow"><b className="clip">{chat.name}</b><small>{sub}</small></div>
        <button className="icon-btn" aria-label="Refresh messages" title="Refresh" onClick={() => void refreshNow()}><RefreshCw size={18} /></button>
      </header>

      <div className="chat-scroll" ref={scroller} onScroll={onScroll} onClick={(e) => { if (e.target === e.currentTarget) { setOpenFor(null); setReactFor(null) } }}>
        {loading ? <div className="chat-empty"><LoaderCircle className="spin" size={26} /><span>Loading messages…</span></div>
          : error ? <div className="chat-empty"><ErrorBox text={error} /></div>
          : !msgs.length ? <div className="chat-empty"><div className="big"><Users size={30} /></div><b>No messages yet</b><span>Say hello to {chat.name}.</span></div>
          : <>
              {more && <button className="btn sm soft" style={{ alignSelf: 'center', marginBottom: 6 }} disabled={loadingMore} onClick={() => void loadOlder()}>{loadingMore ? <LoaderCircle className="spin" size={14} /> : null}Load earlier messages</button>}
              {rows.map((r) => r.kind === 'day' ? <div key={r.key} className="day">{r.label}</div> : (
                <Bubble key={r.key} msg={r.msg} meId={meId} showName={r.showName} gap={r.gap} open={openFor === r.msg.id} reacting={reactFor === r.msg.id}
                  onToggle={() => { setOpenFor(openFor === r.msg.id ? null : r.msg.id); setReactFor(null) }}
                  onReactMenu={() => setReactFor(reactFor === r.msg.id ? null : r.msg.id)} onReact={(e) => void react(r.msg, e)}
                  onReply={() => startReply(r.msg)} onEdit={() => startEdit(r.msg)} onCopy={() => copy(r.msg)} onForward={() => { setOpenFor(null); onForward(r.msg) }}
                  onDelete={() => { setOpenFor(null); setToDelete(r.msg) }} onRetry={() => void retry(r.msg)} onDiscard={() => setMsgs((c) => c.filter((m) => m.id !== r.msg.id))}
                  onImage={setLightbox} />))}
            </>}
        {fresh > 0 && <button className="btn sm primary new-msgs" onClick={() => { stick.current = true; toBottom(true) }}><ArrowDown size={14} />{fresh} new {fresh === 1 ? 'message' : 'messages'}</button>}
      </div>

      <div className="composer">
        {editing && <div className="ctx-bar"><Pencil size={15} /><span className="grow"><b>Editing message</b> · {editing.text}</span><button className="icon-btn" aria-label="Cancel editing" onClick={() => { setEditing(null); setText('') }}><X size={16} /></button></div>}
        {reply && !editing && <div className="ctx-bar"><Reply size={15} /><span className="grow"><b>Replying to {reply.senderId === meId ? 'yourself' : reply.senderName || chat.name}</b> · {previewText(reply.text, reply.type, reply.media) || 'Message'}</span><button className="icon-btn" aria-label="Cancel reply" onClick={() => setReply(null)}><X size={16} /></button></div>}
        {(attach || busyAttach) && (
          <div className="attach-prev">
            {busyAttach ? <LoaderCircle className="spin" size={20} /> : attach?.kind === 'image' ? <img src={attach.url} alt="" /> : <span className="chip-icon"><FileText size={18} /></span>}
            <div className="grow"><b className="clip" style={{ display: 'block' }}>{busyAttach ? 'Preparing…' : attach?.name}</b><small>{attach ? fileSize(attach.size) : ''}</small></div>
            {attach && <button className="icon-btn" aria-label="Remove attachment" onClick={() => setAttach(null)}><X size={16} /></button>}
          </div>)}
        <div className="composer-bar">
          <input ref={photoInput} type="file" accept="image/*" hidden onChange={(e) => { void pick(e.target.files?.[0], 'image'); e.target.value = '' }} />
          <input ref={fileInput} type="file" hidden onChange={(e) => { void pick(e.target.files?.[0], 'file'); e.target.value = '' }} />
          {!editing && <>
            <button className="icon-btn" aria-label="Attach a photo" title="Photo" onClick={() => photoInput.current?.click()}><ImageIcon size={20} /></button>
            <button className="icon-btn" aria-label="Attach a file" title="File" onClick={() => fileInput.current?.click()}><Paperclip size={20} /></button></>}
          <textarea ref={area} rows={1} value={text} maxLength={10000} aria-label="Message" placeholder={editing ? 'Edit your message' : `Message ${chat.name}`}
            onChange={(e) => setText(e.target.value)} onKeyDown={onKey} onPaste={onPaste} />
          <button className="send" aria-label={editing ? 'Save edit' : 'Send message'} disabled={editing ? !text.trim() : !text.trim() && !attach} onClick={() => void send()}>{editing ? <Check size={20} /> : <Send size={19} />}</button>
        </div>
      </div>

      {toDelete && (
        <Modal title="Delete message" onClose={() => !deleting && setToDelete(null)}>
          <div className="stack">
            <p className="muted">This removes the message for everyone in the chat. It can’t be undone.</p>
            {toDelete.text && <div className="quote" style={{ margin: 0 }}>{toDelete.text}</div>}
            <div className="row end"><button className="btn ghost" autoFocus disabled={deleting} onClick={() => setToDelete(null)}>Cancel</button>
              <button className="btn danger" disabled={deleting} onClick={() => void confirmDelete()}>{deleting && <LoaderCircle className="spin" size={16} />}Delete for everyone</button></div>
          </div>
        </Modal>)}
      {lightbox && <Modal title="Photo" onClose={() => setLightbox(null)}><img src={photoSrc(lightbox)} alt="Sent in chat" style={{ width: '100%', borderRadius: 12 }} /></Modal>}
    </section>
  )
}

/* ------------------------------------------------------------------ */

function Bubble({ msg: m, meId, showName, gap, open, reacting, onToggle, onReactMenu, onReact, onReply, onEdit, onCopy, onForward, onDelete, onRetry, onDiscard, onImage }: {
  msg: Msg; meId: string; showName: boolean; gap: boolean; open: boolean; reacting: boolean
  onToggle: () => void; onReactMenu: () => void; onReact: (e: string) => void; onReply: () => void; onEdit: () => void; onCopy: () => void
  onForward: () => void; onDelete: () => void; onRetry: () => void; onDiscard: () => void; onImage: (url: string) => void
}) {
  const mine = m.senderId === meId
  const pending = m.status === 'sending' || m.status === 'failed'
  const img = m.media.find((x) => (x.type || '').startsWith('image') && x.url)
  const file = m.media.find((x) => !(x.type || '').startsWith('image') && x.url)
  const tick = m.status === 'sending' ? <LoaderCircle className="spin" size={12} /> : m.status === 'read' ? <CheckCheck size={14} color="#9fd0ff" /> : m.status === 'delivered' ? <CheckCheck size={14} /> : m.status === 'failed' ? null : <Check size={14} />
  return (
    <div className={`msg ${mine ? 'mine' : ''} ${gap ? 'gap' : ''} ${m.status === 'failed' ? 'failed' : ''} ${open ? 'open' : ''}`}>
      {showName && !mine && <span className="msg-who">{m.senderName || 'Member'}</span>}
      {!m.deleted && !pending && (
        <div className="msg-actions" role="toolbar" aria-label="Message actions">
          {reacting ? <div className="emoji-pop">{EMOJI.map((e) => <button key={e} aria-label={`React ${e}`} onClick={() => onReact(e)}>{e}</button>)}</div> : <>
            <button className="icon-btn" aria-label="React" title="React" onClick={onReactMenu}><SmilePlus size={16} /></button>
            <button className="icon-btn" aria-label="Reply" title="Reply" onClick={onReply}><Reply size={16} /></button>
            {m.text && <button className="icon-btn" aria-label="Copy text" title="Copy" onClick={onCopy}><Copy size={16} /></button>}
            <button className="icon-btn" aria-label="Forward" title="Forward" onClick={onForward}><CornerUpRight size={16} /></button>
            {mine && m.type === 'text' && <button className="icon-btn" aria-label="Edit message" title="Edit" onClick={onEdit}><Pencil size={16} /></button>}
            {mine && <button className="icon-btn" aria-label="Delete message" title="Delete" onClick={onDelete}><Trash2 size={16} /></button>}</>}
        </div>)}
      <div className={`msg-bubble ${m.deleted ? 'deleted' : ''}`} onClick={onToggle} tabIndex={m.deleted || pending ? -1 : 0} aria-expanded={m.deleted || pending ? undefined : open}
        onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onToggle() } }}>
        {m.deleted ? <p>This message was deleted</p> : <>
          {m.forwarded && <small style={{ display: 'block', color: 'inherit', opacity: 0.75 }}><CornerUpRight size={12} style={{ verticalAlign: -2 }} /> Forwarded</small>}
          {m.replyToId && <div className="quote">{m.replyToText || 'Original message'}</div>}
          {img && <img className="media" src={photoSrc(img.url)} alt="Shared photo" onClick={(e) => { e.stopPropagation(); onImage(img.url!) }} />}
          {file && <a className="file-chip" href={file.url} download={file.name || 'file'} onClick={(e) => e.stopPropagation()}><FileText size={18} /><span className="grow clip">{file.name || 'File'}<small style={{ display: 'block', color: 'inherit', opacity: 0.75 }}>{fileSize(file.size)}</small></span></a>}
          {m.text && !(m.type === 'file' && m.text === file?.name) && <p>{m.text}</p>}</>}
        <div className="msg-meta">{m.edited && !m.deleted && <span>edited</span>}<span>{clock(m.at)}</span>{mine && !m.deleted && tick}</div>
      </div>
      {m.status === 'failed' && <div className="row" style={{ gap: 6, marginTop: 4 }}><small style={{ color: 'var(--bad)', fontWeight: 600 }}>Not sent</small><button className="btn sm" onClick={onRetry}>Retry</button><button className="btn sm ghost" onClick={onDiscard}>Discard</button></div>}
      {!m.deleted && m.reactions.length > 0 && (
        <div className="reactions">{tally(m.reactions, meId).map((r) => <button key={r.emoji} className={r.mine ? 'me' : ''} aria-label={`${r.emoji} ${r.count}`} onClick={() => onReact(r.emoji)}>{r.emoji}{r.count > 1 && <small>{r.count}</small>}</button>)}</div>)}
    </div>
  )
}

/* ------------------------------------------------------------------ */

function NewChat({ onClose, meId, onOpened }: { onClose: () => void; meId: string; onOpened: (c: Chat) => void }) {
  const [q, setQ] = useState('')
  const dq = q.trim().replace(/^@/, '').toLowerCase()
  const [contacts, setContacts] = useState<Person[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState('')

  useEffect(() => {
    let live = true
    // Only accepted personal contacts — never the full user directory
    api<any>('/contacts')
      .then((raw) => {
        if (!live) return
        const list = Array.isArray(raw) ? raw : Array.isArray(raw?.contacts) ? raw.contacts : []
        const mapped: Person[] = list
          .map((c: any) => {
            const id = String(c.contact_user_id || c.user_id || c.peer_id || c.id || '')
            if (!id || id === meId) return null
            return {
              id,
              username: String(c.username || '').replace(/^@/, ''),
              display_name: String(c.nickname || c.display_name || c.name || c.username || 'Contact'),
              profile_photo: c.profile_photo ?? c.photo ?? null,
            } as Person
          })
          .filter(Boolean) as Person[]
        // Dedupe by id
        const seen = new Set<string>()
        setContacts(mapped.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true))))
      })
      .catch((e) => {
        if (!live) return
        setContacts([])
        setErr(e instanceof Error ? e.message : 'Could not load your contacts')
      })
    return () => { live = false }
  }, [meId])

  const people = !contacts
    ? null
    : !dq
      ? contacts
      : contacts.filter((p) => {
          const name = (p.display_name || '').toLowerCase()
          const user = (p.username || '').toLowerCase()
          return name.includes(dq) || user.includes(dq)
        })

  const open = async (p: Person) => {
    setBusy(p.id); setErr('')
    try {
      const conv = await post<Record<string, any>>('/conversations/private', { peer_user_id: p.id })
      onOpened(mapPrivate(conv, meId))
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not open that chat') } finally { setBusy(null) }
  }

  return (
    <Modal title="New message" onClose={onClose}>
      <div className="stack">
        <div className="search" style={{ flex: 'none' }}>
          <Search size={17} />
          <input
            autoFocus
            placeholder="Search your contacts"
            aria-label="Search your contacts"
            value={q}
            onChange={(e) => { setQ(e.target.value); setErr('') }}
          />
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 12 }}>
          You can only message people in your personal contacts.
        </p>
        {err && <ErrorBox text={err} />}
        <div style={{ minHeight: 120 }}>
          {people === null ? (
            <div className="row"><LoaderCircle className="spin" size={16} /><span className="muted">Loading contacts…</span></div>
          ) : !contacts?.length ? (
            <p className="muted" style={{ margin: 0 }}>No contacts yet. Add friends in the SafeChat app first.</p>
          ) : !people.length ? (
            <p className="muted" style={{ margin: 0 }}>No contacts match “{q.trim()}”.</p>
          ) : (
            people.map((p) => (
              <button key={p.id} className="person" disabled={busy !== null} onClick={() => void open(p)}>
                <Avatar name={p.display_name || p.username} photo={p.profile_photo} />
                <div className="grow">
                  <b style={{ display: 'block' }}>{p.display_name || p.username}</b>
                  <small>@{p.username}</small>
                </div>
                {busy === p.id && <LoaderCircle className="spin" size={16} />}
              </button>
            ))
          )}
        </div>
      </div>
    </Modal>
  )
}

function ForwardDialog({ msg, chats, onClose, onDone }: { msg: Msg; chats: Chat[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const list = chats.filter((c) => !q.trim() || c.name.toLowerCase().includes(q.trim().toLowerCase()))
  const go = async (c: Chat) => {
    setBusy(c.id)
    try { await post(`/messages/${msg.id}/forward`, { conversation_id: c.id }); onDone() }
    catch (e) { toast(e instanceof Error ? e.message : 'Could not forward', 'err'); setBusy(null) }
  }
  return (
    <Modal title="Forward to…" onClose={onClose}>
      <div className="stack">
        <div className="quote" style={{ margin: 0 }}>{previewText(msg.text, msg.type, msg.media) || 'Message'}</div>
        <div className="search" style={{ flex: 'none' }}><Search size={17} /><input autoFocus placeholder="Search chats" aria-label="Search chats" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div style={{ maxHeight: 300, overflowY: 'auto' }}>
          {!list.length ? <p className="muted" style={{ margin: 0 }}>No chats found.</p> : list.map((c) => (
            <button key={c.id} className="person" disabled={busy !== null} onClick={() => void go(c)}>
              <Avatar name={c.name} photo={c.photo} /><div className="grow"><b style={{ display: 'block' }}>{c.name}</b><small>{c.kind === 'group' ? 'Group' : c.username ? `@${c.username}` : ''}</small></div>
              {busy === c.id && <LoaderCircle className="spin" size={16} />}
            </button>))}
        </div>
      </div>
    </Modal>
  )
}
