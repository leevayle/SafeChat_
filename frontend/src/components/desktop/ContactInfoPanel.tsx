import { useEffect, useState } from 'react'
import { useStore } from '../../store'
import { api } from '../../api'
import { Sheet } from '../ui'
import { kvGet, kvSet } from '../../lib/kv'
import { copyText } from '../../lib/clipboard'
import { ContactProfileView } from '../ContactProfileView'
import { SheetButton } from '../../screens/settings/parts'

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

  // Block state is checked once per contact, then confirmed before changing.
  const peerId = String(c.peerId || contactId)
  const [blocked, setBlocked] = useState<boolean | null>(null)
  const [blockOpen, setBlockOpen] = useState(false)
  const [blocking, setBlocking] = useState(false)
  useEffect(() => {
    if (isSelf) return
    let live = true
    setBlocked(null)
    api
      .blockedContacts()
      .then(({ blocked: list }) => live && setBlocked(list.some((x) => x.id === peerId)))
      .catch(() => live && setBlocked(false))
    return () => {
      live = false
    }
  }, [peerId, isSelf])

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

  const first = String(c.name || '').split(' ')[0] || 'this contact'

  return (
    <div className="flex h-full flex-col bg-gray-50 dark:bg-[#0b1220]">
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
