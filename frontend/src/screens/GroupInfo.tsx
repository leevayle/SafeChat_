import { useEffect, useMemo, useState } from 'react'
import {
  Bell,
  BellOff,
  Camera,
  Link2,
  LogOut,
  Pencil,
  Pin,
  Search,
  Share2,
  Shield,
  ShieldOff,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react'
import { Avatar } from '../components/Avatar'
import { ImageCropper } from '../components/ImageCropper'
import { ScreenHeader, Sheet, Toast, Toggle } from '../components/ui'
import { Tabs, tabPanelProps } from '../components/Tabs'
import { api } from '../api'
import { useStore } from '../store'
import { groupInviteUrl } from '../config'
import { copyText } from '../lib/clipboard'
import { ActionTile, Card, Field, Row, SectionLabel, SheetButton } from './settings/parts'

type SheetState = null | 'edit' | 'add' | 'leave' | { member: string; confirmRemove?: boolean }
type TabId = 'members' | 'settings'

const TAB_KEY = (id: string) => `sc_group_info_tab:${id}`
const readTab = (id: string): TabId => {
  try {
    return sessionStorage.getItem(TAB_KEY(id)) === 'settings' ? 'settings' : 'members'
  } catch {
    return 'members'
  }
}

export function GroupInfo({
  groupId,
  onBack,
  onLeft,
}: {
  groupId: string
  onBack: () => void
  onLeft: () => void
}) {
  const { groups, contacts, me, refreshGroups, showToast } = useStore()
  const local = groups.find((x) => x.id === groupId)
  const [g, setG] = useState<any>(local || null)
  const [sheet, setSheet] = useState<SheetState>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [tab, setTabState] = useState<TabId>(() => readTab(groupId))
  const [draft, setDraft] = useState({ name: '', desc: '' })
  const [nameError, setNameError] = useState('')
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [cropSrc, setCropSrc] = useState<string | null>(null)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [searchQ, setSearchQ] = useState('')
  const [searchHits, setSearchHits] = useState<any[]>([])
  const [searchBusy, setSearchBusy] = useState(false)
  const [descOpen, setDescOpen] = useState(false)
  const myId = me?.id || ''

  const setTab = (t: TabId) => {
    setTabState(t)
    try {
      sessionStorage.setItem(TAB_KEY(groupId), t)
    } catch {
      /* the tab still switches */
    }
  }

  useEffect(() => {
    setTabState(readTab(groupId))
  }, [groupId])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const { group } = await api.group(groupId)
        if (!cancelled) setG(group)
      } catch {
        if (!cancelled && local) setG(local)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [groupId, local])

  const members = useMemo(() => {
    const list = Array.isArray(g?.members) ? [...g.members] : []
    return list.sort((a: any, b: any) => Number(!!b.admin) - Number(!!a.admin))
  }, [g?.members])
  const joined = members.filter((m: any) => !m.pending)
  const invited = members.filter((m: any) => m.pending)

  const isAdmin = !!(
    (g?.adminIds || []).map(String).includes(String(myId)) ||
    members.find((m: any) => String(m.id) === String(myId))?.admin ||
    String(g?.creatorId || '') === String(myId)
  )
  const canEditInfo = isAdmin || !(g?.permissions?.onlyAdminsCanEditInfo !== false)
  const canAddMembers = isAdmin || !g?.permissions?.onlyAdminsCanAddMembers

  const displayName = (m: any) => {
    if (m.id === myId) return 'You'
    const c = contacts.find((x) => x.id === m.id || x.peerId === m.id)
    if (c) return c.savedName || c.name || c.username || m.name || m.username || 'Member'
    return m.name || m.username || 'Member'
  }
  const usernameOf = (m: any) => {
    const c = contacts.find((x) => x.id === m.id || x.peerId === m.id)
    const u = (c?.username || m.username || '').replace(/^@/, '')
    return u ? `@${u}` : ''
  }
  const isSavedContact = (uid: string) => contacts.some((c) => c.id === uid || c.peerId === uid)

  const matches = (m: any) => {
    const qq = q.trim().toLowerCase()
    if (!qq) return true
    return displayName(m).toLowerCase().includes(qq) || (m.username || '').toLowerCase().includes(qq)
  }
  const shownJoined = joined.filter(matches)
  const shownInvited = invited.filter(matches)

  const addable = contacts.filter((c) => !members.some((m: any) => m.id === c.id || m.id === c.peerId))

  const inviteUrl: string = g?.inviteLink || groupInviteUrl(g?.inviteCode) || ''

  /* ---------------------------- actions ---------------------------- */

  const saveGroupPhoto = async (dataUrl: string | null) => {
    const prev = g
    setPhotoBusy(true)
    setCropSrc(null)
    setG((cur: any) => ({ ...cur, photo: dataUrl }))
    setToast(dataUrl ? 'Group photo updated' : 'Group photo removed')
    try {
      const { group } = await api.patchGroup(groupId, { photo: dataUrl })
      setG(group)
      await refreshGroups()
    } catch (e: any) {
      setG(prev)
      setToast(e?.message || 'Could not update photo')
    } finally {
      setPhotoBusy(false)
    }
  }

  const openEdit = () => {
    setDraft({ name: g.name || '', desc: g.desc || '' })
    setNameError('')
    setSheet('edit')
  }

  const saveEdits = async () => {
    const nextName = draft.name.trim()
    if (!nextName) {
      setNameError('Enter a group name')
      return
    }
    const prev = g
    const nextDesc = draft.desc.trim()
    setBusy(true)
    setG((cur: any) => ({ ...cur, name: nextName, desc: nextDesc }))
    setSheet(null)
    setToast('Group updated')
    try {
      const { group } = await api.patchGroup(groupId, { name: nextName, desc: nextDesc })
      setG(group)
      await refreshGroups()
    } catch (e: any) {
      setG(prev)
      setToast(e?.message || 'Could not update group')
    } finally {
      setBusy(false)
    }
  }

  const runMemberSearch = async (value: string) => {
    setSearchQ(value)
    const query = value.trim()
    if (query.length < 2) {
      setSearchHits([])
      return
    }
    setSearchBusy(true)
    try {
      const res: any = await api.searchUsers(query)
      const users = Array.isArray(res) ? res : res?.users || res?.results || []
      const memberIds = new Set((g?.memberIds || members.map((m: any) => m.id) || []).map(String))
      const pending = new Set((g?.pendingMemberIds || []).map(String))
      setSearchHits(
        (users || []).filter((u: any) => u?.id && !memberIds.has(String(u.id)) && !pending.has(String(u.id))),
      )
    } catch {
      setSearchHits([])
    } finally {
      setSearchBusy(false)
    }
  }

  const addMembers = async () => {
    if (!adding.length) return
    setBusy(true)
    try {
      const usernames = adding
        .map((id) => {
          const c = contacts.find((x) => x.id === id || x.peerId === id)
          if (c?.username) return String(c.username).replace(/^@/, '').trim()
          const hit = searchHits.find((u: any) => String(u.id) === id)
          if (hit?.username) return String(hit.username).replace(/^@/, '').trim()
          return ''
        })
        .filter(Boolean)
      if (!usernames.length) {
        setToast('Selected people need usernames')
        setBusy(false)
        return
      }
      await api.addGroupMembers(groupId, usernames)
      const { group } = await api.group(groupId)
      setG(group)
      await refreshGroups()
      setAdding([])
      setSheet(null)
      setToast(usernames.length === 1 ? 'Invite sent' : `${usernames.length} invites sent`)
    } catch (e: any) {
      setToast(e?.message || 'Could not add members')
    } finally {
      setBusy(false)
    }
  }

  const leave = async () => {
    setBusy(true)
    try {
      await api.leaveGroup(groupId)
      await refreshGroups()
      onLeft()
    } catch (e: any) {
      setToast(e?.message || 'Could not leave group')
    } finally {
      setBusy(false)
    }
  }

  const changeAdmin = async (uid: string, makeAdmin: boolean) => {
    const who = displayName(members.find((m: any) => m.id === uid) || { id: uid })
    const prev = g
    setG((cur: any) => ({
      ...cur,
      adminIds: makeAdmin
        ? Array.from(new Set([...(cur.adminIds || []), uid].map(String)))
        : (cur.adminIds || []).filter((id: string) => String(id) !== String(uid)),
      members: (cur.members || []).map((m: any) => (String(m.id) === String(uid) ? { ...m, admin: makeAdmin } : m)),
    }))
    setSheet(null)
    setToast(makeAdmin ? `${who} is now an admin` : `${who} is no longer an admin`)
    try {
      await (makeAdmin ? api.promoteGroupAdmin(groupId, uid) : api.demoteGroupAdmin(groupId, uid))
      const { group } = await api.group(groupId)
      setG(group)
      await refreshGroups()
    } catch (e: any) {
      setG(prev)
      setToast(e?.message || (makeAdmin ? 'Could not make admin' : 'Could not remove admin'))
    }
  }

  const removeMember = async (uid: string) => {
    const who = displayName(members.find((m: any) => m.id === uid) || { id: uid })
    const prev = g
    setG((cur: any) => ({
      ...cur,
      memberIds: (cur.memberIds || []).filter((id: string) => String(id) !== String(uid)),
      members: (cur.members || []).filter((m: any) => String(m.id) !== String(uid)),
    }))
    setSheet(null)
    setToast(`${who} removed from the group`)
    try {
      await api.removeGroupMember(groupId, uid)
      const { group } = await api.group(groupId)
      setG(group)
      await refreshGroups()
    } catch (e: any) {
      setG(prev)
      setToast(e?.message || 'Could not remove')
    }
  }

  const requestSave = async (uid: string, username?: string) => {
    setSheet(null)
    try {
      await api.sendContactRequest({ username: (username || '').replace(/^@/, '') || undefined, peerId: uid })
      setToast('Save request sent')
      showToast?.('Save request sent')
    } catch (e: any) {
      setToast(e?.message || 'Could not send save request')
    }
  }

  const setLocalFlag = (storeKey: string, key: 'muted' | 'pinned', v: boolean) => {
    setG((prev: any) => ({ ...prev, [key]: v }))
    try {
      const map = JSON.parse(localStorage.getItem(storeKey) || '{}')
      map[groupId] = v
      localStorage.setItem(storeKey, JSON.stringify(map))
    } catch {
      /* the in-memory state still applies */
    }
  }
  const setMuted = (v: boolean) => {
    setLocalFlag('sc_group_muted', 'muted', v)
    setToast(v ? 'Group muted' : 'Group unmuted')
  }

  const setPermission = (key: 'onlyAdminsCanEditInfo' | 'onlyAdminsCanAddMembers' | 'onlyAdminsCanPost', v: boolean) => {
    const prev = g
    setG((cur: any) => ({ ...cur, permissions: { ...(cur.permissions || {}), [key]: v } }))
    void (async () => {
      try {
        const { group } = await api.patchGroup(groupId, { permissions: { ...(g.permissions || {}), [key]: v } })
        setG(group)
      } catch (e: any) {
        setG(prev)
        setToast(e?.message ? `${e.message}. Nothing was changed.` : 'Could not update. Nothing was changed.')
      }
    })()
  }

  const copyInvite = async () => {
    if (!inviteUrl) return
    const ok = await copyText(inviteUrl)
    setToast(ok ? 'Invite link copied' : 'Could not copy the link')
  }
  const shareInvite = async () => {
    if (!inviteUrl) return
    try {
      if (typeof navigator !== 'undefined' && (navigator as any).share) {
        await (navigator as any).share({ title: g.name, url: inviteUrl })
        return
      }
    } catch (e: any) {
      if (e?.name === 'AbortError') return
    }
    void copyInvite()
  }

  /* ----------------------------- render ---------------------------- */

  if (!g) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-gray-50 dark:bg-[#0b1220]">
        <p className="font-bold text-gray-500">Group not found</p>
        <button type="button" onClick={onBack} className="mt-2 font-bold text-brand-purple">
          Back
        </button>
      </div>
    )
  }

  const target = sheet && typeof sheet === 'object' ? members.find((m: any) => m.id === sheet.member) : null
  const hue: [string, string] | null = Array.isArray(g.hue) && g.hue.length >= 2 ? [g.hue[0], g.hue[1]] : null
  const creator = members.find((m: any) => String(m.id) === String(g.creatorId))
  const createdRaw = g.createdAt || g.created_at
  const createdText = (() => {
    const d = createdRaw ? new Date(createdRaw) : null
    if (!d || Number.isNaN(d.getTime())) return ''
    const on = d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
    return creator ? `Created by ${displayName(creator)} on ${on}` : `Created ${on}`
  })()
  const longDesc = (g.desc || '').length > 140
  const memberCount = joined.length || g.memberIds?.length || 0
  const muted = !!g.muted

  const roleTag = (m: any) =>
    String(m.id) === String(g.creatorId) ? 'Creator' : m.admin ? 'Admin' : ''

  const permissionRows: {
    key: 'onlyAdminsCanEditInfo' | 'onlyAdminsCanAddMembers' | 'onlyAdminsCanPost'
    icon: typeof Pencil
    label: string
    on: boolean
    hintOn: string
    hintOff: string
  }[] = [
    {
      key: 'onlyAdminsCanEditInfo',
      icon: Pencil,
      label: 'Only admins can edit info',
      on: g.permissions?.onlyAdminsCanEditInfo !== false,
      hintOn: 'Members cannot change the name, photo or description',
      hintOff: 'Everyone can change the name, photo and description',
    },
    {
      key: 'onlyAdminsCanAddMembers',
      icon: UserPlus,
      label: 'Only admins can add members',
      on: !!g.permissions?.onlyAdminsCanAddMembers,
      hintOn: 'Members cannot invite people',
      hintOff: 'Anyone in the group can invite people',
    },
    {
      key: 'onlyAdminsCanPost',
      icon: Users,
      label: 'Only admins can send messages',
      on: !!g.permissions?.onlyAdminsCanPost,
      hintOn: 'Members can read but not send',
      hintOff: 'Everyone can send messages',
    },
  ]

  const memberRow = (m: any) => {
    const uname = usernameOf(m)
    const saved = isSavedContact(m.id)
    const sub = [uname, !saved && m.id !== myId ? 'Not in your contacts' : ''].filter(Boolean).join(' · ')
    const tag = roleTag(m)
    return (
      <li key={m.id}>
        <button
          type="button"
          onClick={() => setSheet({ member: m.id })}
          className="flex min-h-[3.75rem] w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-purple/40 dark:hover:bg-white/[0.04]"
        >
          <Avatar
            contact={{ id: m.id, name: displayName(m), photo: m.photo, online: false, hue: undefined }}
            size={44}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-extrabold">{displayName(m)}</span>
            <span className="block truncate text-xs font-semibold text-gray-500 dark:text-gray-400">
              {m.pending ? 'Invite pending' : sub || 'Member'}
            </span>
          </span>
          {tag && (
            <span className="shrink-0 rounded-full bg-brand-purple/10 px-2.5 py-1 text-[11px] font-extrabold text-brand-purple">
              {tag}
            </span>
          )}
        </button>
      </li>
    )
  }

  const personPick = (id: string, name: string, sub: string, photo: any, hueIn?: any) => {
    const on = adding.includes(id)
    return (
      <li key={id}>
        <button
          type="button"
          role="checkbox"
          aria-checked={on}
          onClick={() => setAdding((s) => (on ? s.filter((x) => x !== id) : [...s, id]))}
          className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-purple/30 dark:hover:bg-white/5"
        >
          <Avatar contact={{ id, name, photo, hue: hueIn }} size={40} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-extrabold">{name}</span>
            <span className="block truncate text-xs font-semibold text-gray-500 dark:text-gray-400">{sub}</span>
          </span>
          <span
            aria-hidden
            className={`flex h-6 w-6 items-center justify-center rounded-full border-2 ${
              on ? 'border-brand-purple bg-brand-purple text-white' : 'border-gray-300'
            }`}
          >
            {on && (
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
                <path d="M5 12l5 5 9-10" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </span>
        </button>
      </li>
    )
  }

  return (
    <div className="relative flex h-full flex-col bg-gray-50 dark:bg-[#0b1220]">
      <ScreenHeader
        title="Group info"
        onBack={onBack}
        right={
          canEditInfo ? (
            <button
              type="button"
              onClick={openEdit}
              aria-label="Edit group"
              className="flex h-10 w-10 items-center justify-center rounded-full text-brand-purple hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-purple/30"
            >
              <Pencil size={20} />
            </button>
          ) : undefined
        }
      />

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-10 pt-4">
        {/* Header card: stays the same on both tabs */}
        <div className="overflow-hidden rounded-[28px] bg-white shadow-sm dark:bg-[#1a222d] dark:shadow-none dark:ring-1 dark:ring-white/[0.04]">
          <div
            aria-hidden
            className="h-24 bg-gradient-to-br from-brand-purple/30 via-brand-purple/10 to-brand-orange/25"
            style={hue ? { background: `linear-gradient(135deg, ${hue[0]}66, ${hue[1]}44)` } : undefined}
          />
          <div className="-mt-14 flex flex-col items-center px-5 text-center">
            <div
              className="relative flex shrink-0 items-center justify-center rounded-full bg-white shadow-md dark:bg-[#1a222d]"
              style={{ width: 116, height: 116 }}
            >
              <Avatar contact={{ id: g.id, name: g.name, photo: g.photo, hue: g.hue, online: false }} size={104} />
              {canEditInfo && (
                <label className="absolute -bottom-0.5 -right-0.5 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-brand-purple text-white shadow-md ring-2 ring-white focus-within:ring-4 focus-within:ring-brand-purple/40 dark:ring-[#1a222d]">
                  <Camera size={16} aria-hidden />
                  <span className="sr-only">{photoBusy ? 'Updating group photo' : 'Change group photo'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    disabled={photoBusy}
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      e.target.value = ''
                      if (!f) return
                      const reader = new FileReader()
                      reader.onload = () => setCropSrc(String(reader.result || ''))
                      reader.readAsDataURL(f)
                    }}
                  />
                </label>
              )}
            </div>
            <h2 className="mt-3 max-w-full break-words text-2xl font-black text-ink">{g.name}</h2>
            <p className="text-sm font-bold text-gray-500 dark:text-gray-400">
              Group · {memberCount} {memberCount === 1 ? 'member' : 'members'}
            </p>
            {createdText && <p className="mt-0.5 text-xs font-semibold text-gray-500 dark:text-gray-400">{createdText}</p>}
            {g.desc ? (
              <div className="mt-3 max-w-sm">
                <p
                  className={`whitespace-pre-wrap break-words text-sm font-semibold text-gray-600 dark:text-gray-300 ${
                    longDesc && !descOpen ? 'line-clamp-3' : ''
                  }`}
                >
                  {g.desc}
                </p>
                {longDesc && (
                  <button
                    type="button"
                    onClick={() => setDescOpen((v) => !v)}
                    aria-expanded={descOpen}
                    className="mt-1 text-xs font-extrabold text-brand-purple"
                  >
                    {descOpen ? 'Show less' : 'Read more'}
                  </button>
                )}
              </div>
            ) : canEditInfo ? (
              <button type="button" onClick={openEdit} className="mt-2 text-sm font-extrabold text-brand-purple">
                Add a description
              </button>
            ) : (
              <p className="mt-2 text-sm font-semibold text-gray-500 dark:text-gray-400">No description</p>
            )}
          </div>

          <div
            className={`mt-4 grid gap-1 border-t border-black/[0.06] px-3 py-2 dark:border-white/[0.06] ${
              (canAddMembers ? 1 : 0) + (inviteUrl ? 1 : 0) + 1 === 3 ? 'grid-cols-3' : 'grid-cols-2'
            }`}
          >
            {canAddMembers && (
              <ActionTile
                icon={<UserPlus size={22} />}
                label="Add"
                onClick={() => {
                  setAdding([])
                  setSearchQ('')
                  setSearchHits([])
                  setSheet('add')
                }}
              />
            )}
            {inviteUrl && <ActionTile icon={<Share2 size={22} />} label="Invite link" onClick={() => void shareInvite()} />}
            <ActionTile
              icon={muted ? <BellOff size={22} /> : <Bell size={22} />}
              label={muted ? 'Muted' : 'Mute'}
              pressed={muted}
              onClick={() => setMuted(!muted)}
            />
          </div>
        </div>

        <div className="mt-5">
          <Tabs
            idBase="gi"
            label="Group sections"
            value={tab}
            onChange={(id) => setTab(id as TabId)}
            tabs={[
              { id: 'members', label: 'Members', count: joined.length },
              { id: 'settings', label: 'Settings' },
            ]}
          />
        </div>

        <div className="mt-4" {...tabPanelProps('gi', 'members')} hidden={tab !== 'members'}>
          {tab === 'members' && (
            <div className="space-y-5">
              {joined.length > 7 && (
                <label className="flex h-11 items-center gap-2 rounded-full bg-white px-4 shadow-sm focus-within:ring-4 focus-within:ring-brand-purple/20 dark:bg-[#1a222d]">
                  <Search size={16} className="text-gray-400" aria-hidden />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    aria-label="Search members"
                    placeholder="Search members"
                    className="w-full bg-transparent text-sm font-semibold outline-none"
                  />
                </label>
              )}
              <Card>
                {shownJoined.length ? (
                  <ul className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">{shownJoined.map(memberRow)}</ul>
                ) : (
                  <p className="px-4 py-6 text-center text-sm font-semibold text-gray-500 dark:text-gray-400">
                    {q.trim() ? `No members match "${q.trim()}"` : 'No members yet'}
                  </p>
                )}
              </Card>
              {shownInvited.length > 0 && (
                <section aria-labelledby="gi-invited">
                  <SectionLabel id="gi-invited">Invited ({shownInvited.length})</SectionLabel>
                  <Card>
                    <ul className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">{shownInvited.map(memberRow)}</ul>
                  </Card>
                </section>
              )}
            </div>
          )}
        </div>

        <div className="mt-4" {...tabPanelProps('gi', 'settings')} hidden={tab !== 'settings'}>
          {tab === 'settings' && (
            <div className="space-y-5">
              <section aria-labelledby="gi-device">
                <SectionLabel id="gi-device">On this device</SectionLabel>
                <Card>
                  <Row
                    icon={BellOff}
                    label="Mute notifications"
                    hint="Stops alerts from this group"
                    right={<Toggle on={muted} onChange={setMuted} label="Mute notifications" />}
                  />
                  <Row
                    icon={Pin}
                    label="Pin group"
                    hint="Keeps it at the top of your chats"
                    right={
                      <Toggle
                        on={!!g.pinned}
                        onChange={(v) => {
                          setLocalFlag('sc_group_pinned', 'pinned', v)
                          setToast(v ? 'Group pinned' : 'Group unpinned')
                        }}
                        label="Pin group"
                      />
                    }
                  />
                </Card>
              </section>

              <section aria-labelledby="gi-invite">
                <SectionLabel id="gi-invite">Invite link</SectionLabel>
                <Card>
                  <div className="flex items-center gap-3 px-4 py-3.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-purple/10 text-brand-purple">
                      <Link2 size={18} aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-bold">{inviteUrl || 'Generating link…'}</p>
                      <p className="text-xs font-semibold text-gray-500 dark:text-gray-400">Share it to invite people to this group</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 p-3">
                    <SheetButton tone="secondary" disabled={!inviteUrl} onClick={() => void copyInvite()}>
                      Copy link
                    </SheetButton>
                    <SheetButton tone="secondary" disabled={!inviteUrl} onClick={() => void shareInvite()}>
                      Share
                    </SheetButton>
                  </div>
                </Card>
              </section>

              {isAdmin && (
                <section aria-labelledby="gi-perms">
                  <SectionLabel id="gi-perms">Admin permissions</SectionLabel>
                  <Card>
                    {permissionRows.map((p) => (
                      <Row
                        key={p.key}
                        icon={p.icon}
                        label={p.label}
                        hint={p.on ? p.hintOn : p.hintOff}
                        right={<Toggle on={p.on} onChange={(v) => setPermission(p.key, v)} label={p.label} />}
                      />
                    ))}
                  </Card>
                </section>
              )}

              <Card>
                <Row icon={LogOut} label="Leave group" danger onClick={() => setSheet('leave')} />
              </Card>
            </div>
          )}
        </div>
      </div>

      {/* Edit name and description */}
      <Sheet open={sheet === 'edit'} onClose={() => setSheet(null)} title="Edit group">
        <div className="space-y-3 pb-2">
          <Field
            label="Group name"
            value={draft.name}
            maxLength={64}
            autoComplete="off"
            aria-invalid={!!nameError}
            aria-describedby={nameError ? 'gi-name-error' : undefined}
            onChange={(e) => {
              setDraft((d) => ({ ...d, name: e.target.value }))
              if (nameError) setNameError('')
            }}
          />
          {nameError && (
            <p id="gi-name-error" role="alert" className="text-xs font-bold text-brand-red">
              {nameError}
            </p>
          )}
          <label className="block text-xs font-extrabold text-gray-500 dark:text-gray-400">
            Description (optional)
            <textarea
              value={draft.desc}
              rows={3}
              maxLength={500}
              onChange={(e) => setDraft((d) => ({ ...d, desc: e.target.value }))}
              className="mt-1.5 w-full resize-none rounded-2xl bg-gray-100 px-4 py-3 text-base font-semibold text-ink outline-none focus:ring-4 focus:ring-brand-purple/20"
            />
          </label>
          {g.photo && (
            <SheetButton tone="quiet" disabled={photoBusy} onClick={() => { setSheet(null); void saveGroupPhoto(null) }}>
              Remove group photo
            </SheetButton>
          )}
          <SheetButton tone="primary" disabled={busy} onClick={() => void saveEdits()}>
            {busy ? 'Saving…' : 'Save changes'}
          </SheetButton>
        </div>
      </Sheet>

      {/* Add members */}
      <Sheet
        open={sheet === 'add'}
        onClose={() => {
          setSheet(null)
          setSearchQ('')
          setSearchHits([])
        }}
        title="Add members"
      >
        <div className="pb-2">
          <label className="mb-3 flex h-11 items-center gap-2 rounded-full bg-gray-100 px-4 focus-within:ring-4 focus-within:ring-brand-purple/20 dark:bg-white/10">
            <Search size={16} className="text-brand-purple" aria-hidden />
            <input
              value={searchQ}
              onChange={(e) => void runMemberSearch(e.target.value)}
              aria-label="Search by username or phone"
              placeholder="Search username or phone"
              className="w-full bg-transparent text-sm font-semibold outline-none"
            />
          </label>
          <ul className="mb-4 max-h-72 overflow-y-auto" aria-label="People to invite">
            {searchQ.trim().length >= 2 ? (
              searchHits.length ? (
                searchHits.map((u: any) => {
                  const id = String(u.id)
                  const uname = (u.username || '').replace(/^@/, '')
                  return personPick(
                    id,
                    u.display_name || u.name || uname || 'User',
                    uname ? `@${uname}` : u.phone_number || u.phone || '',
                    u.profile_photo ?? u.photo ?? null,
                  )
                })
              ) : (
                <li className="py-6 text-center text-sm font-bold text-gray-500">
                  {searchBusy ? 'Searching…' : `No one found for "${searchQ.trim()}"`}
                </li>
              )
            ) : addable.length ? (
              addable.map((c) =>
                personPick(
                  c.id,
                  c.savedName || c.name || c.username || 'Contact',
                  c.username ? `@${String(c.username).replace(/^@/, '')}` : c.phone || '',
                  c.photo,
                  c.hue,
                ),
              )
            ) : (
              <li className="py-6 text-center text-sm font-bold text-gray-500">Search by username or phone to invite people</li>
            )}
          </ul>
          <SheetButton tone="primary" disabled={!adding.length || busy} onClick={() => void addMembers()}>
            {busy ? 'Sending…' : adding.length ? `Invite ${adding.length} ${adding.length === 1 ? 'person' : 'people'}` : 'Choose people to invite'}
          </SheetButton>
        </div>
      </Sheet>

      {/* Leave */}
      <Sheet open={sheet === 'leave'} onClose={() => !busy && setSheet(null)} title={`Leave ${g.name}?`}>
        <div className="space-y-3 pb-2">
          <p className="text-sm font-semibold text-gray-500">You will stop receiving messages from this group.</p>
          <SheetButton tone="secondary" autoFocus disabled={busy} onClick={() => setSheet(null)}>
            Cancel
          </SheetButton>
          <SheetButton tone="danger" disabled={busy} onClick={() => void leave()}>
            {busy ? 'Leaving…' : 'Leave group'}
          </SheetButton>
        </div>
      </Sheet>

      {/* Member actions */}
      <Sheet open={!!target} onClose={() => setSheet(null)} title={target ? displayName(target) : 'Member'}>
        {target && sheet && typeof sheet === 'object' && (
          <div className="space-y-3 pb-2">
            {sheet.confirmRemove ? (
              <>
                <p className="text-sm font-semibold text-gray-500">
                  Remove {displayName(target)} from {g.name}? They stop receiving messages from this group.
                </p>
                <SheetButton tone="secondary" autoFocus onClick={() => setSheet({ member: target.id })}>
                  Cancel
                </SheetButton>
                <SheetButton tone="danger" onClick={() => void removeMember(target.id)}>
                  Remove from group
                </SheetButton>
              </>
            ) : (
              <>
                {usernameOf(target) && (
                  <p className="text-center text-sm font-bold text-gray-500">
                    {usernameOf(target)}
                    {roleTag(target) ? ` · ${roleTag(target)}` : ''}
                  </p>
                )}
                {(() => {
                  const canManage = isAdmin && target.id !== myId
                  const canRemove = canManage && String(target.id) !== String(g.creatorId)
                  const needsSave = !isSavedContact(target.id) && target.id !== myId
                  const hasActions = needsSave || canManage
                  return hasActions ? (
                    <>
                      <Card>
                        {needsSave && (
                          <Row icon={UserPlus} label="Request to save contact" onClick={() => void requestSave(target.id, target.username)} />
                        )}
                        {canManage && !target.admin && (
                          <Row icon={Shield} label="Make group admin" onClick={() => void changeAdmin(target.id, true)} />
                        )}
                        {canManage && target.admin && String(target.id) !== String(g.creatorId) && (
                          <Row icon={ShieldOff} label="Dismiss as admin" onClick={() => void changeAdmin(target.id, false)} />
                        )}
                      </Card>
                      {canRemove && (
                        <Card>
                          <Row
                            icon={UserMinus}
                            label="Remove from group"
                            danger
                            onClick={() => setSheet({ member: target.id, confirmRemove: true })}
                          />
                        </Card>
                      )}
                    </>
                  ) : (
                    <p className="py-2 text-center text-sm font-semibold text-gray-500">
                      {target.id === myId ? 'This is you.' : 'No actions available for this member.'}
                    </p>
                  )
                })()}
              </>
            )}
          </div>
        )}
      </Sheet>

      {cropSrc ? (
        <ImageCropper
          src={cropSrc}
          title="Group photo"
          onCancel={() => setCropSrc(null)}
          onDone={(dataUrl) => {
            void saveGroupPhoto(dataUrl)
          }}
        />
      ) : null}
      <Toast msg={toast} clear={() => setToast(null)} />
    </div>
  )
}
