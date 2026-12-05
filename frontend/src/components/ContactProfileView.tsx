import { useState } from 'react'
import { Ban, BellOff, Bell, Copy, MessageCircle, Pencil, Phone, Video, AtSign, Tag, ShieldCheck } from 'lucide-react'
import { Avatar, VerifiedCheck } from './Avatar'
import { Sheet } from './ui'
import { ActionTile, Card, Field, Row, SectionLabel, SheetButton } from '../screens/settings/parts'

export type ContactProfileData = {
  id: string
  name: string
  photo?: string | null
  hue?: [string, string]
  username?: string
  phone?: string
  bio?: string
  publicName?: string
  verified?: boolean
  online?: boolean
}

type Props = {
  contact: ContactProfileData
  /** Name as shown at the top ("Me (Ann)" for the notes chat). */
  displayName: string
  isSelf: boolean
  /** Presence line, already worked out by the caller (typing, online, busy message, last seen). */
  status: { text: string; live: boolean }
  muted: boolean
  onToggleMute: () => void
  /** null while it is still being checked. */
  blocked: boolean | null
  onToggleBlock: () => void
  onChat: () => void
  /** Hide the Message tile when the chat is already open (desktop side panel). */
  showChat?: boolean
  onCall: (kind: 'audio' | 'video') => void
  /** Saves the name you see for this contact. Throw to show the reason and keep the input. */
  onSaveName: (name: string) => Promise<void>
  onCopy: (text: string, what: string) => void
}

export function ContactProfileView({
  contact: c,
  displayName,
  isSelf,
  status,
  muted,
  onToggleMute,
  blocked,
  onToggleBlock,
  onChat,
  showChat = true,
  onCall,
  onSaveName,
  onCopy,
}: Props) {
  const [nameOpen, setNameOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [nameError, setNameError] = useState('')
  const [saving, setSaving] = useState(false)

  const username = (c.username || '').replace(/^@/, '')
  const bio = (c.bio || '').trim()
  const first = (c.name || '').split(' ')[0] || 'contact'

  const openName = () => {
    setDraft(String(c.name || ''))
    setNameError('')
    setNameOpen(true)
  }

  const saveName = async () => {
    const name = draft.trim()
    if (!name) {
      setNameError('Enter a name for this contact')
      return
    }
    setSaving(true)
    setNameError('')
    try {
      await onSaveName(name)
      setNameOpen(false)
    } catch (e: unknown) {
      setNameError(e instanceof Error && e.message ? `${e.message}. Try again.` : 'Could not save the name. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="overflow-hidden rounded-[28px] bg-white shadow-sm dark:bg-[#1a222d] dark:shadow-none dark:ring-1 dark:ring-white/[0.04]">
        <div className="h-24 bg-gradient-to-br from-brand-purple/30 via-brand-purple/10 to-brand-orange/25" aria-hidden />
        <div className="-mt-14 flex flex-col items-center px-5 text-center">
          <div
            className="flex shrink-0 items-center justify-center rounded-full bg-white shadow-md dark:bg-[#1a222d]"
            style={{ width: 116, height: 116 }}
          >
            <Avatar
              contact={{ ...c, online: !!c.online, premium: !!c.verified } as any}
              size={104}
              premium={!!c.verified}
            />
          </div>
          <h2 className="mt-3 flex max-w-full items-center justify-center gap-1.5 text-2xl font-black text-ink">
            <span className="truncate">{displayName}</span>
            {c.verified && !isSelf && <VerifiedCheck size={18} />}
          </h2>
          {username && <p className="mt-0.5 text-sm font-bold text-brand-purple">@{username}</p>}
          {status.text && (
            <p
              role="status"
              className={`mt-2 inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-extrabold ${
                status.live ? 'bg-brand-blue/10 text-brand-blue' : 'bg-black/[0.05] text-gray-500 dark:bg-white/10 dark:text-gray-400'
              }`}
            >
              <span
                aria-hidden
                className={`h-2 w-2 rounded-full ${status.live ? 'bg-brand-blue' : 'bg-gray-300 dark:bg-gray-500'}`}
              />
              {status.text}
            </p>
          )}
        </div>

        {!isSelf && (
          <div className={`mt-4 grid ${showChat ? 'grid-cols-4' : 'grid-cols-3'} gap-1 border-t border-black/[0.06] px-3 py-2 dark:border-white/[0.06]`}>
            {showChat && <ActionTile icon={<MessageCircle size={22} />} label="Message" onClick={onChat} />}
            <ActionTile icon={<Phone size={22} />} label="Audio" onClick={() => onCall('audio')} />
            <ActionTile icon={<Video size={22} />} label="Video" onClick={() => onCall('video')} />
            <ActionTile
              icon={muted ? <BellOff size={22} /> : <Bell size={22} />}
              label={muted ? 'Muted' : 'Mute'}
              pressed={muted}
              onClick={onToggleMute}
            />
          </div>
        )}
      </div>

      <section aria-labelledby="cp-about">
        <SectionLabel id="cp-about">About</SectionLabel>
        <Card>
          <p className={`whitespace-pre-wrap break-words px-4 py-4 text-sm font-semibold ${bio ? 'text-ink' : 'text-gray-500 dark:text-gray-400'}`}>
            {bio || 'No bio yet'}
          </p>
        </Card>
      </section>

      <section aria-labelledby="cp-details">
        <SectionLabel id="cp-details">Details</SectionLabel>
        <Card>
          {!isSelf && <Row icon={Tag} label="Saved name" value={c.name} hint="How this contact appears to you" onClick={openName} right={<Pencil size={16} className="text-gray-400" aria-hidden />} />}
          {!isSelf && c.publicName && c.publicName !== c.name && (
            <Row icon={ShieldCheck} label="Public name" value={c.publicName} />
          )}
          {username && (
            <Row
              icon={AtSign}
              label="Username"
              value={`@${username}`}
              onClick={() => onCopy(`@${username}`, 'Username')}
              right={<Copy size={16} className="text-gray-400" aria-hidden />}
            />
          )}
          <Row
            icon={Phone}
            label="Phone"
            value={c.phone || undefined}
            hint={c.phone ? undefined : isSelf ? 'Not added' : 'Not shared with you'}
            onClick={c.phone ? () => onCopy(String(c.phone), 'Phone number') : undefined}
            right={c.phone ? <Copy size={16} className="text-gray-400" aria-hidden /> : <span />}
          />
        </Card>
      </section>

      {!isSelf && (
        <Card>
          <Row
            icon={Ban}
            danger
            label={blocked === null ? 'Checking block status…' : blocked ? `Unblock ${first}` : `Block ${first}`}
            hint={blocked ? 'Blocked. They cannot message or call you.' : undefined}
            onClick={blocked === null ? undefined : onToggleBlock}
          />
        </Card>
      )}

      <Sheet open={nameOpen} onClose={() => !saving && setNameOpen(false)} title="Saved name">
        <div className="space-y-3 pb-2">
          <Field
            label="Name"
            value={draft}
            maxLength={64}
            autoFocus
            autoComplete="off"
            aria-invalid={!!nameError}
            aria-describedby="cp-name-help"
            onChange={(e) => {
              setDraft(e.target.value)
              if (nameError) setNameError('')
            }}
            onKeyDown={(e) => e.key === 'Enter' && void saveName()}
          />
          <p id="cp-name-help" role={nameError ? 'alert' : undefined} className={`text-xs font-semibold ${nameError ? 'text-brand-red' : 'text-gray-500'}`}>
            {nameError || 'Changes how this contact appears in your chats.'}
          </p>
          <SheetButton tone="primary" disabled={saving} onClick={() => void saveName()}>
            {saving ? 'Saving…' : 'Save name'}
          </SheetButton>
          <SheetButton tone="quiet" disabled={saving} onClick={() => setNameOpen(false)}>
            Cancel
          </SheetButton>
        </div>
      </Sheet>
    </div>
  )
}
