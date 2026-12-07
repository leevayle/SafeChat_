/**
 * Persistent WebSocket client — one TCP connection for:
 *   messages, receipts, call signaling (SDP offer/answer/ICE)
 *
 * Packets (server → client):
 *   { t: "msg",  c, m }
 *   { t: "rcpt", c, id, s }
 *   { t: "ack",  ck, ok, id?, s?, err? }
 *   { t: "call", a, from, to, callId, sdp?, candidate?, kind? }
 *   { t: "pong" }
 *
 * Packets (client → server):
 *   { t: "send", c, text, ck, img? }
 *   { t: "rcpt", c, id, s }
 *   { t: "call", a, to, callId, sdp?, candidate?, kind? }
 *   { t: "ping" }
 */
import { hasAccessToken, isSessionDead, markSessionDead, getAccessToken } from './api'

import { kvGet, kvSet, kvRemove, kvGetJson, kvSetJson, hydrateKv } from './lib/kv'
import { API_ORIGIN } from './config'
export type RtMsg = {
  id: string
  from: string
  text: string
  time?: string
  type?: string
  message_type?: string
  image?: string | null
  media_attachments?: Array<{
    type?: string
    url?: string
    name?: string
    mime_type?: string
    mime?: string
    size?: number
    data?: string
  }>
  state?: string
  client_key?: string
  clientKey?: string
  reply_to_message_id?: string | null
  reply_to_text?: string | null
  replyToId?: string | null
  replyToText?: string | null
  reactions?: { emoji: string; user_id?: string }[]
}

export type RtCallPacket = {
  a: string
  from?: string
  to?: string
  callId?: string
  sdp?: string
  candidate?: RTCIceCandidateInit | null
  kind?: 'audio' | 'video'
  reason?: string
  ts?: string
}

export type RtHandlers = {
  onMessage?: (conversationId: string, message: RtMsg) => void
  onReceipt?: (conversationId: string, messageId: string, state: string) => void
  onAck?: (payload: {
    ck?: string
    ok: boolean
    id?: string
    c?: string
    s?: string
    err?: string
    ts?: string
  }) => void
  onCall?: (packet: RtCallPacket) => void
  onTyping?: (peerId: string, typing: boolean) => void
  onPresence?: (peerId: string, online: boolean, lastSeen?: string | null, extra?: { busy?: boolean; busyMessage?: string; busyUntil?: string | null }) => void
  onEdit?: (cid: string, messageId: string, text: string) => void
  onReact?: (cid: string, messageId: string, emoji: string, userId: string, removed: boolean) => void
  onStatus?: (status: 'open' | 'closed' | 'error') => void
}

type SocketState = {
  ws: WebSocket | null
  handlers: RtHandlers
  pingTimer: ReturnType<typeof setInterval> | null
  pongWatch: ReturnType<typeof setInterval> | null
  reconnectTimer: ReturnType<typeof setTimeout> | null
  intentionalClose: boolean
  retries: number
  lastPongAt: number
  listenersBound: boolean
  /** Prevent infinite reconnect with a dead token */
  authFailInflight: boolean
  authFailCount: number
  /** True while a socket is mid-handshake (CONNECTING) */
  opening: boolean
  /** Generation token so late onclose from an old socket is ignored */
  gen: number
  lastConnectAt: number
}

const state: SocketState = {
  ws: null,
  handlers: {},
  pingTimer: null,
  pongWatch: null,
  reconnectTimer: null,
  intentionalClose: false,
  retries: 0,
  lastPongAt: 0,
  listenersBound: false,
  authFailInflight: false,
  authFailCount: 0,
  opening: false,
  gen: 0,
  lastConnectAt: 0,
}

function wsUrl(token: string): string {
  if (import.meta.env.DEV || !API_ORIGIN) {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    return `${proto}//${window.location.host}/api/v1/ws?token=${encodeURIComponent(token)}`
  }
  try {
    const u = new URL(API_ORIGIN)
    u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'
    u.pathname = '/api/v1/ws'
    u.search = `token=${encodeURIComponent(token)}`
    return u.toString()
  } catch {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    return `${proto}//${window.location.host}/api/v1/ws?token=${encodeURIComponent(token)}`
  }
}

function clearTimers() {
  if (state.pingTimer) {
    clearInterval(state.pingTimer)
    state.pingTimer = null
  }
  if (state.pongWatch) {
    clearInterval(state.pongWatch)
    state.pongWatch = null
  }
  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer)
    state.reconnectTimer = null
  }
}

function scheduleReconnect() {
  if (state.intentionalClose) return
  if (!hasAccessToken() || isSessionDead()) return
  if (state.reconnectTimer) return // already scheduled
  // Already negotiating — wait for onopen/onclose instead of opening another socket
  if (state.opening || (state.ws && state.ws.readyState === WebSocket.CONNECTING)) return

  const online =
    typeof navigator === 'undefined' || navigator.onLine !== false
  // Gentler backoff: 400ms → ~30s. Prevents "Insufficient resources" storms.
  const base = online ? 400 : 1500
  let delay = Math.min(30000, base * Math.pow(1.55, Math.min(state.retries, 14)))
  // After many failures, cool down for a full minute before trying again
  if (state.retries >= 20) {
    delay = Math.max(delay, 60000)
    state.retries = 12
  }
  state.retries += 1
  state.reconnectTimer = setTimeout(() => {
    state.reconnectTimer = null
    if (state.intentionalClose) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      scheduleReconnect()
      return
    }
    // If a socket is still CONNECTING, do not abort it — that causes
    // "WebSocket is closed before the connection is established"
    if (state.ws && state.ws.readyState === WebSocket.CONNECTING) {
      scheduleReconnect()
      return
    }
    if (state.ws && state.ws.readyState === WebSocket.OPEN) return
    // Drop a fully closed / closing handle without force-closing CONNECTING
    if (state.ws && state.ws.readyState === WebSocket.CLOSING) {
      scheduleReconnect()
      return
    }
    state.ws = null
    connectRealtime(state.handlers)
  }, delay)
}

/**
 * Handshake 403 / close 4401 usually means the access JWT was rejected.
 * Try one token refresh; if that fails, mark the session dead so we stop spamming.
 */
async function handlePossibleAuthFailure() {
  if (state.intentionalClose || state.authFailInflight) return
  if (!hasAccessToken() || isSessionDead()) {
    state.intentionalClose = true
    return
  }
  state.authFailInflight = true
  try {
    // Force rotate — access JWT may still look valid client-side but be rejected by server
    const { forceRefreshSession, isSessionDead: dead } = await import('./api')
    const ok = await forceRefreshSession()
    if (ok && !dead()) {
      state.authFailCount = 0
      state.retries = 0
      // New access token — open a fresh socket
      forceReconnectRealtime()
      return
    }
    state.authFailCount += 1
    if (state.authFailCount >= 2) {
      try {
        markSessionDead()
      } catch { /* */ }
      state.intentionalClose = true
      clearTimers()
      try {
        if (state.ws && state.ws.readyState !== WebSocket.CLOSED) state.ws.close()
      } catch { /* */ }
      state.ws = null
    }
  } catch {
    state.authFailCount += 1
    if (state.authFailCount >= 2) {
      try {
        markSessionDead()
      } catch { /* */ }
      state.intentionalClose = true
    }
  } finally {
    state.authFailInflight = false
  }
}

function bindLifecycleListeners() {
  if (state.listenersBound || typeof window === 'undefined') return
  state.listenersBound = true
  const bump = () => {
    if (state.intentionalClose) return
    if (!hasAccessToken() || isSessionDead()) return
    if (state.opening) return
    const alive =
      state.ws &&
      (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)
    if (!alive) {
      // Soft reset only — keep some backoff so focus spam cannot open dozens of sockets
      state.retries = Math.min(state.retries, 3)
      if (state.reconnectTimer) {
        clearTimeout(state.reconnectTimer)
        state.reconnectTimer = null
      }
      connectRealtime(state.handlers)
    } else if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.lastPongAt = Date.now()
      rawSend({ t: 'ping' })
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') bump()
  })
  window.addEventListener('online', bump)
  // Some browsers throttle timers in background; resume aggressively
  window.addEventListener('focus', bump)
  // Periodic watchdog: if we think we should be online but socket is dead, reconnect
  window.setInterval(() => {
    if (state.intentionalClose) return
    if (!hasAccessToken() || isSessionDead()) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    const alive =
      state.ws &&
      (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)
    if (!alive && !state.reconnectTimer && !state.opening) {
      connectRealtime(state.handlers)
    }
  }, 20000)
}

function rawSend(obj: object): boolean {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) return false
  try {
    state.ws.send(JSON.stringify(obj))
    return true
  } catch {
    return false
  }
}

export function setRealtimeHandlers(handlers: RtHandlers) {
  state.handlers = { ...state.handlers, ...handlers }
}

export function connectRealtime(handlers?: RtHandlers) {
  if (handlers) state.handlers = { ...state.handlers, ...handlers }
  bindLifecycleListeners()
  if (!hasAccessToken() || isSessionDead()) return
  if (state.opening) return
  if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
    return
  }
  // Rate-limit new handshakes (avoids StrictMode / HMR double-mount storms)
  const now = Date.now()
  if (now - state.lastConnectAt < 350) {
    if (!state.reconnectTimer) scheduleReconnect()
    return
  }
  state.lastConnectAt = now

  state.intentionalClose = false
  // Access token lives in memory (api.getAccessToken) — not in kv/localStorage
  const token = getAccessToken() || kvGet('sc_access') || kvGet('sc_token') || ''
  if (!token) return

  const myGen = ++state.gen
  state.opening = true

  let ws: WebSocket
  try {
    ws = new WebSocket(wsUrl(token))
  } catch {
    state.opening = false
    scheduleReconnect()
    return
  }
  state.ws = ws

  ws.onopen = () => {
    if (myGen !== state.gen) {
      try { ws.close() } catch { /* */ }
      return
    }
    state.opening = false
    const wasReconnect = state.retries > 0
    state.retries = 0
    state.authFailCount = 0
    state.lastPongAt = Date.now()
    // Cancel any pending reconnect now that we are live
    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer)
      state.reconnectTimer = null
    }
    state.handlers.onStatus?.('open')
    if (wasReconnect && hasAccessToken() && !isSessionDead()) {
      try {
        console.log(
          '%c[SafeChat] WebSocket back online - session active',
          'color:#16a34a;font-weight:bold',
        )
      } catch { /* */ }
    }
    // Keepalive: ping every 12s (under common 30–60s proxy idle cuts)
    state.pingTimer = setInterval(() => {
      if (!rawSend({ t: 'ping' })) {
        scheduleReconnect()
      }
    }, 12000)
    // Only treat socket as dead after a long silence — avoid flapping on brief lag
    state.pongWatch = setInterval(() => {
      if (state.intentionalClose) return
      if (Date.now() - state.lastPongAt > 90000) {
        try { state.ws?.close() } catch { /* */ }
        state.ws = null
        clearTimers()
        scheduleReconnect()
      }
    }, 15000)
  }

  ws.onmessage = (ev) => {
    let data: any
    try {
      data = JSON.parse(String(ev.data))
    } catch {
      return
    }
    const t = data?.t
    if (t === 'pong' || t === 'ping') {
      state.lastPongAt = Date.now()
      return
    }
    if (t === 'msg' && data.c && data.m) {
      state.handlers.onMessage?.(String(data.c), data.m as RtMsg)
      return
    }
    if (t === 'edit' && data.c && data.id) {
      state.handlers.onEdit?.(String(data.c), String(data.id), String(data.text || ''))
      try {
        window.dispatchEvent(
          new CustomEvent('sc:rt-edit', {
            detail: { cid: String(data.c), id: String(data.id), text: String(data.text || '') },
          }),
        )
      } catch { /* */ }
      return
    }
    if (t === 'react' && data.c && data.id) {
      state.handlers.onReact?.(
        String(data.c),
        String(data.id),
        String(data.emoji || ''),
        String(data.from || ''),
        !!data.removed,
      )
      try {
        window.dispatchEvent(
          new CustomEvent('sc:rt-react', {
            detail: {
              cid: String(data.c),
              id: String(data.id),
              emoji: String(data.emoji || ''),
              userId: String(data.from || ''),
              removed: !!data.removed,
            },
          }),
        )
      } catch { /* */ }
      return
    }
    if (t === 'rcpt' && data.c && data.id && data.s) {
      state.handlers.onReceipt?.(String(data.c), String(data.id), String(data.s))
      return
    }
    if (t === 'ack') {
      state.handlers.onAck?.({
        ck: data.ck,
        ok: !!data.ok,
        id: data.id,
        c: data.c,
        s: data.s,
        err: data.err,
        ts: data.ts,
      })
      return
    }
    if (t === 'call') {
      state.handlers.onCall?.(data as RtCallPacket)
      return
    }
    if (t === 'typing' && (data.from || data.userId || data.user_id)) {
      const peerId = String(data.from || data.userId || data.user_id)
      const typingOn =
        data.typing != null
          ? !!data.typing
          : !!(data.live || (data.draft != null && String(data.draft).length > 0))
      try {
        window.dispatchEvent(
          new CustomEvent('sc:rt-typing', {
            detail: { peerId, typing: typingOn },
          }),
        )
      } catch { /* */ }
      state.handlers.onTyping?.(peerId, typingOn)
      if (data.live || data.draft != null) {
        try {
          window.dispatchEvent(
            new CustomEvent('sc:rt-live-typing', {
              detail: { peerId, draft: data.draft ?? '' },
            }),
          )
        } catch { /* */ }
      }
      return
    }
    if (t === 'presence' && (data.userId || data.user_id || data.from)) {
      const peerId = String(data.userId || data.user_id || data.from)
      const online = !!data.online
      const lastSeen = data.lastSeen || data.last_seen || null
      // Preserve "not provided" vs explicit false so clients don't wipe busy on plain online
      const hasBusyField =
        Object.prototype.hasOwnProperty.call(data, 'busy') ||
        Object.prototype.hasOwnProperty.call(data, 'busyMessage') ||
        Object.prototype.hasOwnProperty.call(data, 'busy_message')
      const extra = hasBusyField
        ? {
            busy: !!data.busy,
            busyMessage: data.busyMessage || data.busy_message || '',
            busyUntil: data.busyUntil || data.busy_until || null,
          }
        : undefined
      state.handlers.onPresence?.(peerId, online, lastSeen, extra)
      try {
        window.dispatchEvent(
          new CustomEvent('sc:rt-presence', {
            detail: {
              peerId,
              online,
              lastSeen,
              ...(extra
                ? {
                    busy: extra.busy,
                    busyMessage: extra.busyMessage,
                    busyUntil: extra.busyUntil,
                  }
                : {}),
            },
          }),
        )
      } catch { /* */ }
      return
    }
    if (t === 'status_view' && data.status_id) {
      try {
        window.dispatchEvent(
          new CustomEvent('sc:rt-status-view', {
            detail: {
              statusId: String(data.status_id),
              viewCount: data.view_count,
              viewer: data.viewer || null,
              likeOnly: !!data.like_only,
            },
          }),
        )
      } catch { /* */ }
      return
    }
    if (t === 'contact') {
      try {
        window.dispatchEvent(new CustomEvent('sc:rt-contact', { detail: data }))
      } catch { /* */ }
    }

    if (t === 'status_like' || t === 'notif') {

      try {
        window.dispatchEvent(new CustomEvent('sc:rt-notif', { detail: data }))
      } catch { /* */ }
      return
    }
    if (t === 'game_invite') {
      try {
        // Only the invited user should act on this packet
        const to = data?.to ? String(data.to) : ''
        const my = (() => {
          try {
            const u = JSON.parse(kvGet('sc_user') || 'null')
            return u?.id ? String(u.id) : ''
          } catch {
            return ''
          }
        })()
        if (to && my && to !== my) return
        window.dispatchEvent(new CustomEvent('sc:rt-game-invite', { detail: data }))
      } catch { /* */ }
      return
    }
    if (t === 'game_start') {
      try {
        window.dispatchEvent(new CustomEvent('sc:rt-game-start', { detail: data }))
      } catch { /* */ }
      return
    }
    if (t === 'game_move') {
      try {
        window.dispatchEvent(new CustomEvent('sc:rt-game-move', { detail: data }))
      } catch { /* */ }
      return
    }
    if (t === 'game_leave' || t === 'game_decline') {
      try {
        window.dispatchEvent(new CustomEvent('sc:rt-game-end', { detail: data }))
      } catch { /* */ }
      return
    }
    if (t === 'status_new' && data.status) {
      try {
        window.dispatchEvent(
          new CustomEvent('sc:rt-status-new', {
            detail: { status: data.status },
          }),
        )
        const st = data.status
        window.dispatchEvent(
          new CustomEvent('sc:rt-notif', {
            detail: {
              t: 'status_new',
              type: 'status_new',
              status: st,
              status_id: st.id || st._id,
              from: st.owner_user_id,
              from_name: st.owner?.display_name || st.owner?.username,
              title: `${st.owner?.display_name || st.owner?.username || 'Someone'} posted a status`,
              body: 'Tap to view',
            },
          }),
        )
      } catch { /* */ }
      return
    }
    if (t === 'status_delete' && data.status_id) {
      try {
        window.dispatchEvent(
          new CustomEvent('sc:rt-status-delete', {
            detail: {
              statusId: String(data.status_id),
              ownerId: data.owner_id ? String(data.owner_id) : null,
            },
          }),
        )
      } catch { /* */ }
      return
    }
  }

  ws.onerror = () => {
    // onerror is noisy (proxy drops, HMR, brief offline). Auth is decided in onclose via code.
    if (myGen === state.gen) state.handlers.onStatus?.('error')
  }

  ws.onclose = (ev) => {
    // Ignore closes from superseded sockets
    if (myGen !== state.gen) return
    state.opening = false
    clearTimers()
    if (state.ws === ws) state.ws = null
    state.handlers.onStatus?.('closed')
    if (state.intentionalClose) return
    const code = ev?.code ?? 0
    // Only 4401 is our explicit auth reject. Network drops (1006) must reconnect
    // without burning auth refresh attempts.
    if (code === 4401 || code === 1008) {
      void handlePossibleAuthFailure().then(() => {
        if (!state.intentionalClose && !isSessionDead()) scheduleReconnect()
      })
      return
    }
    scheduleReconnect()
  }
}

export function disconnectRealtime() {
  state.intentionalClose = true
  state.opening = false
  state.gen += 1
  clearTimers()
  try {
    state.ws?.close()
  } catch {
    /* */
  }
  state.ws = null
}

export function isRealtimeOpen() {
  return !!state.ws && state.ws.readyState === WebSocket.OPEN
}

/** Send chat message over the persistent socket. Returns false if offline → caller should REST-fallback. */
export function wsSendMessage(opts: {
  conversationId: string
  text: string
  clientKey: string
  image?: string | null
  replyToId?: string | null
}): boolean {
  return rawSend({
    t: 'send',
    c: opts.conversationId,
    text: opts.text || '',
    ck: opts.clientKey,
    img: opts.image || undefined,
    reply_to: opts.replyToId || undefined,
  })
}

export function wsReceipt(opts: { conversationId?: string; messageId: string; state: 'delivered' | 'read' }) {
  return rawSend({
    t: 'rcpt',
    c: opts.conversationId,
    id: opts.messageId,
    s: opts.state,
  })
}

export function wsCall(packet: {
  a: string
  to: string
  callId: string
  sdp?: string
  candidate?: RTCIceCandidateInit | null
  kind?: 'audio' | 'video'
  reason?: string
}) {
  return rawSend({ t: 'call', ...packet })
}


export function wsTyping(peerId: string, typing: boolean) {
  return rawSend({ t: 'typing', to: peerId, typing: !!typing })
}

/**
 * Live typing for all users — stream current draft (including empty on delete/clear).
 * Peer renders this in the chat header + in-chat live preview (not classic dots).
 */
export function wsLiveTyping(to: string, draft: string) {
  if (!to) return false
  const text = draft == null ? '' : String(draft).slice(0, 2000)
  return rawSend({
    t: 'typing',
    to,
    draft: text,
    live: true,
    typing: text.length > 0,
  })
}


/**
 * Reconnect only when the socket is not healthy.
 * Closing a live socket causes presence offline/online flicker for contacts.
 */
export function forceReconnectRealtime() {
  if (state.opening) return
  if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
    return
  }
  state.intentionalClose = false
  state.retries = 0
  clearTimers()
  state.ws = null
  connectRealtime(state.handlers)
}
