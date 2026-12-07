import { useEffect, useState } from 'react'
import { Headphones, Shield, FileText } from 'lucide-react'
import { useStore } from '../../store'
import { api } from '../../api'
import { Sheet } from '../ui'
import { kvGet, kvSet } from '../../lib/kv'
import { copyText } from '../../lib/clipboard'
import { ContactProfileView } from '../ContactProfileView'
import { SheetButton } from '../../screens/settings/parts'
import { LogoIcon } from '../Logo'
import { VerifiedCheck } from '../Avatar'
import { openLegal } from '../../legal/legalRoute'

type Props = {
  contactId: string
  onCall?: (kind: 'audio' | 'video') => void
  onChat?: () => void
}

/** Desktop right column: who this contact is, quick actions, mute and block. */
export function ContactInfoPanel({ contactId, onCall, onChat }: Props) {
  const { contacts, chats, presenceMap, typingPeers, busyMap, showToast, me, refreshContacts } = useStore()
  const chat = chats.find((c) => c.contactId === contactId || c.conversationId === contactId)
  const contactHit = contacts.find((c) => c.id === contactId || c.peerId === contactId)
  const c: any = contactHit
    ? {
        ...contactHit,
        photo: contactHit.photo || chat?.photo || null,
        name: contactHit.name || chat?.name || contactId,
        hue: (contactHit.hue || (chat as any)?.hue || ['#7B2CBF', '#6389EB']) as [string, string],
      }
    : {
        id: contactId,
        name: chat?.name || contactId,
        photo: chat?.photo || null,
        hue: ((chat as any)?.hue || ['#7B2CBF', '#6389EB']) as [string, string],
        username: (chat as any)?.username,
        phone: (chat as any)?.phone,
        online: false,
        bio: (chat as any)?.bio,
        verifiedBadge: (chat as any)?.verifiedBadge,
      }

  const isOfficial = !!(
    (chat as any)?.isOfficial ||
    (chat as any)?.verified ||
    contactId === '000000000000000000000001' ||
    String((chat as any)?.username || c.username || '').replace(/^@/, '').toLowerCase() === 'safechat'
  )

  const isSelf = !!(me?.id && contactId === me.id)
  const peerOnline = !!(presenceMap?.[contactId] || c.online)
  const typing = !!(typingPeers as any)?.[contactId]
  const busyInfo: any =
    busyMap?.[contactId] || (c.busy ? { message: c.busyMessage || 'busy', until: c.busyUntil } : null)
  const busyActive = !!(busyInfo?.message && (!busyInfo.until || Date.parse(String(busyInfo.until)) > Date.now()))

  const statusText = isSelf
    ? ''
    : c.onCall
      ? 'On a call'
      : typing
        ? 'Typing…'
        : peerOnline && busyActive
          ? String(busyInfo.message || 'Busy')
          : peerOnline
            ? 'Online'
            : 'Offline'

  const [muted, setMuted] = useState(() => {
    try {
      return !!JSON.parse(kvGet('sc_chat_muted') || '{}')[contactId]
    } catch {
      return false
    }
  })
  useEffect(() => {
    try {
      setMuted(!!JSON.parse(kvGet('sc_chat_muted') || '{}')[contactId])
    } catch {
      setMuted(false)
    }
  }, [contactId])

  const toggleMute = () => {
    const next = !muted
    setMuted(next)
    try {
      const map = JSON.parse(kvGet('sc_chat_muted') || '{}')
      map[contactId] = next
      kvSet('sc_chat_muted', JSON.stringify(map))
    } catch {
      /* keep the in-memory state */
    }
    showToast?.(next ? 'Chat muted' : 'Chat unmuted')
  }

  const peerId = String(c.peerId || contactId)
  const [blocked, setBlocked] = useState<boolean | null>(null)
  const [blockOpen, setBlockOpen] = useState(false)
  const [blocking, setBlocking] = useState(false)
  useEffect(() => {
    if (isSelf || isOfficial) return
    let live = true
    setBlocked(null)
    api
      .blockedContacts()
      .then(({ blocked: list }) => live && setBlocked(list.some((x) => x.id === peerId)))
      .catch(() => live && setBlocked(false))
    return () => {
      live = false
    }
  }, [peerId, isSelf, isOfficial])

  const runBlock = async () => {
    setBlocking(true)
    try {
      if (blocked) {
        await api.unblockUser(peerId)
        setBlocked(false)
        showToast?.('User unblocked')
      } else {
        await api.blockUser(peerId)
        setBlocked(true)
        showToast?.('User blocked')
      }
      setBlockOpen(false)
    } catch (e: any) {
      showToast?.(e?.message || `Could not ${blocked ? 'unblock' : 'block'}`)
    } finally {
      setBlocking(false)
    }
  }

  const first = String(c.name || 'contact').split(' ')[0]

  const openSupport = () => {
    try {
      window.dispatchEvent(
        new CustomEvent('sc:open-support', {
          detail: {
            subject: 'Help with SafeChat',
            body: 'I need help regarding an official SafeChat message / my account.',
          },
        }),
      )
    } catch {
      /* */
    }
  }

  if (isOfficial) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-gray-50 dark:bg-[#0b1220]">
        <div className="flex min-h-16 shrink-0 items-center border-b border-black/[0.06] px-4 pb-3 pt-[max(12px,env(safe-area-inset-top))] dark:border-white/10">
          <h1 className="text-lg font-black text-ink">Channel info</h1>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-10 pt-6">
          <div className="mx-auto flex max-w-sm flex-col items-center gap-4">
            <span className="relative inline-flex h-28 w-28 items-center justify-center overflow-hidden rounded-full bg-transparent">
              <LogoIcon size={112} animate={false} />
            </span>
            <div className="text-center">
              <p className="flex items-center justify-center gap-1.5 text-2xl font-black tracking-tight">
                SafeChat
                <VerifiedCheck size={18} />
              </p>
              <p className="mt-1 text-sm font-bold text-gray-500">@safechat</p>
            </div>
            <p className="rounded-2xl bg-white px-4 py-3 text-center text-sm font-semibold leading-relaxed text-gray-600 shadow-sm ring-1 ring-black/5 dark:bg-white/5 dark:text-gray-300 dark:ring-white/10">
              This is an official SafeChat channel. Messages here come from the SafeChat team only —
              announcements, security alerts, and product updates. You can react, but you cannot reply.
              For help, open a support ticket.
            </p>
            <div className="mt-1 grid w-full gap-2">
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-2xl bg-white px-4 py-3.5 text-left font-bold shadow-sm ring-1 ring-black/5 hover:bg-gray-50 dark:bg-white/5 dark:ring-white/10 dark:hover:bg-white/10"
                onClick={openSupport}
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-purple/10 text-brand-purple">
                  <Headphones size={20} />
                </span>
                <span className="flex-1">
                  <span className="block text-[15px]">Customer support</span>
                  <span className="block text-xs font-semibold text-gray-400">Open a new ticket</span>
                </span>
              </button>
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-2xl bg-white px-4 py-3.5 text-left font-bold shadow-sm ring-1 ring-black/5 hover:bg-gray-50 dark:bg-white/5 dark:ring-white/10 dark:hover:bg-white/10"
                onClick={() => openLegal('privacy')}
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-purple/10 text-brand-purple">
                  <Shield size={20} />
                </span>
                <span className="flex-1">
                  <span className="block text-[15px]">Privacy policy</span>
                  <span className="block text-xs font-semibold text-gray-400">How we handle your data</span>
                </span>
              </button>
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-2xl bg-white px-4 py-3.5 text-left font-bold shadow-sm ring-1 ring-black/5 hover:bg-gray-50 dark:bg-white/5 dark:ring-white/10 dark:hover:bg-white/10"
                onClick={() => openLegal('terms')}
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-purple/10 text-brand-purple">
                  <FileText size={20} />
                </span>
                <span className="flex-1">
                  <span className="block text-[15px]">Terms of service</span>
                  <span className="block text-xs font-semibold text-gray-400">User agreement</span>
                </span>
              </button>
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-2xl bg-white px-4 py-3.5 text-left font-bold shadow-sm ring-1 ring-black/5 hover:bg-gray-50 dark:bg-white/5 dark:ring-white/10 dark:hover:bg-white/10"
                onClick={toggleMute}
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-purple/10 text-brand-purple text-sm">
                  {muted ? '🔔' : '🔕'}
                </span>
                <span className="flex-1">
                  <span className="block text-[15px]">{muted ? 'Unmute notifications' : 'Mute notifications'}</span>
                  <span className="block text-xs font-semibold text-gray-400">Channel alerts only</span>
                </span>
              </button>
            </div>
            <p className="mt-4 text-center text-xs font-semibold text-gray-400">
              Official messages never ask for your password or payment codes. If something looks off, contact support.
            </p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-gray-50 dark:bg-[#0b1220]">
      <div className="flex min-h-16 shrink-0 items-center border-b border-black/[0.06] px-4 pb-3 pt-[max(12px,env(safe-area-inset-top))] dark:border-white/10">
        <h1 className="text-lg font-black text-ink">Contact info</h1>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-10 pt-4">
        <ContactProfileView
          contact={{
            id: contactId,
            name: c.name,
            photo: c.photo,
            hue: c.hue,
            username: c.username,
            phone: c.phone || c.phone_number,
            bio: c.bio,
            publicName: c.publicName,
            verified: !!(c.verifiedBadge || c.premium),
            online: peerOnline,
          }}
          displayName={isSelf ? `Me (${me?.name || c.publicName || c.name || 'You'})` : c.name}
          isSelf={isSelf}
          status={{ text: statusText, live: typing || peerOnline }}
          muted={muted}
          onToggleMute={toggleMute}
          blocked={blocked}
          onToggleBlock={() => setBlockOpen(true)}
          onChat={() => onChat?.()}
          showChat={false}
          onCall={(kind) => onCall?.(kind)}
          onSaveName={async (name) => {
            const id = String(c.peerId || c.id || contactId || '')
            if (!id) throw new Error('Could not update contact')
            await api.updateContact(id, { savedName: name })
            await refreshContacts()
            showToast?.('Name saved')
          }}
          onCopy={async (text, what) => {
            const ok = await copyText(text)
            showToast?.(ok ? `${what} copied` : 'Could not copy')
          }}
        />
      </div>

      <Sheet open={blockOpen} onClose={() => !blocking && setBlockOpen(false)} title={`${blocked ? 'Unblock' : 'Block'} ${first}?`}>
        <div className="space-y-3 pb-2">
          <p className="text-sm font-semibold text-gray-500">
            {blocked
              ? 'They will be able to message and call you again.'
              : 'They won’t be able to message or call you. You can unblock them at any time.'}
          </p>
          <SheetButton tone="secondary" autoFocus disabled={blocking} onClick={() => setBlockOpen(false)}>
            Cancel
          </SheetButton>
          <SheetButton tone={blocked ? 'primary' : 'danger'} disabled={blocking} onClick={() => void runBlock()}>
            {blocking ? 'Working…' : blocked ? 'Unblock' : 'Block'}
          </SheetButton>
        </div>
      </Sheet>
    </div>
  )
}
