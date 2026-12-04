import { useCallback, useEffect, useRef, useState } from 'react'
import { Monitor, Smartphone, Tablet } from 'lucide-react'
import { api, type ApiSession } from '../../api'
import { Sheet } from '../../components/ui'
import { parseUtc, formatLocalDateTime } from '../../time'
import { Card, SectionLabel, SheetButton } from './parts'

const ICONS = { mobile: Smartphone, tablet: Tablet, desktop: Monitor } as const
const KIND = { mobile: 'phone', tablet: 'tablet', desktop: 'computer' } as const

function lastActive(iso: string | null, isCurrent: boolean): string {
  if (isCurrent) return 'Active now'
  const d = parseUtc(iso)
  if (!d) return 'Last active unknown'
  const diff = Date.now() - d.getTime()
  if (diff < 3600_000) return `Last active ${Math.max(1, Math.floor(diff / 60_000))} min ago`
  return `Last active ${formatLocalDateTime(d)}`
}

function signedIn(iso: string | null): string {
  const d = parseUtc(iso)
  return d ? `Signed in ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''
}

type Target = { kind: 'one'; session: ApiSession } | { kind: 'others'; count: number }

export function SessionsPage({ setToast }: { setToast: (msg: string) => void }) {
  const [sessions, setSessions] = useState<ApiSession[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [target, setTarget] = useState<Target | null>(null)
  const [busy, setBusy] = useState(false)
  const othersHeading = useRef<HTMLHeadingElement>(null)

  const load = useCallback(async () => {
    setLoadError('')
    try {
      setSessions(await api.activeSessions())
    } catch (e: unknown) {
      setLoadError(e instanceof Error ? e.message : 'Could not load your devices')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const current = sessions?.find((s) => s.is_current) ?? null
  const others = sessions?.filter((s) => !s.is_current) ?? []

  const confirmSignOut = async () => {
    if (!target) return
    setBusy(true)
    try {
      if (target.kind === 'one') {
        await api.signOutSession(target.session.id)
        setToast(`Signed out ${target.session.label}`)
      } else {
        await api.signOutOtherSessions()
        setToast(target.count === 1 ? 'Signed out your other device' : `Signed out ${target.count} other devices`)
      }
      setTarget(null)
      await load()
      othersHeading.current?.focus()
    } catch (e: unknown) {
      setTarget(null)
      setToast(e instanceof Error ? `${e.message}. Nothing was changed.` : 'Could not sign out. Try again.')
      void load()
    } finally {
      setBusy(false)
    }
  }

  const Icon = (s: ApiSession) => ICONS[s.device_type] ?? Monitor

  const row = (s: ApiSession) => {
    const I = Icon(s)
    const meta = [s.is_current ? null : signedIn(s.created_at), s.ip ? `IP ${s.ip}` : null].filter(Boolean)
    return (
      <li key={s.id} className="flex items-center gap-3 px-4 py-3.5">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-purple/10 text-brand-purple">
          <I size={22} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold">
            {s.label}
            {s.is_current && (
              <span className="ml-2 rounded-full bg-brand-purple/10 px-2 py-0.5 align-middle text-[11px] font-extrabold text-brand-purple">
                This device
              </span>
            )}
          </p>
          <p className="truncate text-xs font-semibold text-gray-500 dark:text-gray-400">
            {lastActive(s.last_active_at, s.is_current)}
          </p>
          {meta.length > 0 && (
            <p className="truncate text-xs font-semibold text-gray-500 dark:text-gray-400">{meta.join(' · ')}</p>
          )}
        </div>
        {!s.is_current && (
          <button
            type="button"
            aria-label={`Sign out ${s.label}`}
            onClick={() => setTarget({ kind: 'one', session: s })}
            className="shrink-0 rounded-full bg-brand-red/10 px-3.5 py-2 text-xs font-extrabold text-brand-red focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-red/25"
          >
            Sign out
          </button>
        )}
      </li>
    )
  }

  return (
    <div className="space-y-5">
      <p className="px-2 text-sm font-semibold text-gray-500 dark:text-gray-400">
        Your account can be signed in on one phone, one tablet and one computer at a time. Signing in on a second phone
        signs out the first.
      </p>

      {sessions === null && !loadError && (
        <Card>
          {[0, 1].map((i) => (
            <div key={i} className="flex items-center gap-3 px-4 py-3.5">
              <span className="h-11 w-11 animate-pulse rounded-2xl bg-gray-200 dark:bg-white/10" />
              <div className="flex-1 space-y-2">
                <span className="block h-3.5 w-2/5 animate-pulse rounded bg-gray-200 dark:bg-white/10" />
                <span className="block h-3 w-3/5 animate-pulse rounded bg-gray-100 dark:bg-white/5" />
              </div>
            </div>
          ))}
        </Card>
      )}

      {loadError && (
        <Card>
          <div className="space-y-3 px-4 py-5 text-center">
            <p className="text-sm font-bold text-brand-red">{loadError}</p>
            <SheetButton tone="secondary" onClick={() => void load()}>
              Try again
            </SheetButton>
          </div>
        </Card>
      )}

      {sessions !== null && (
        <>
          {current && (
            <div>
              <SectionLabel>This device</SectionLabel>
              <Card>
                <ul>{row(current)}</ul>
              </Card>
            </div>
          )}

          <div>
            <h3
              ref={othersHeading}
              tabIndex={-1}
              className="mb-2 px-2 text-sm font-extrabold text-brand-purple outline-none"
            >
              Other devices
            </h3>
            <Card>
              {others.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm font-semibold text-gray-500 dark:text-gray-400">
                  No other devices are signed in.
                </p>
              ) : (
                <ul className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">{others.map(row)}</ul>
              )}
            </Card>
          </div>

          {others.length > 0 && (
            <button
              type="button"
              onClick={() => setTarget({ kind: 'others', count: others.length })}
              className="w-full rounded-2xl bg-white py-3.5 text-sm font-extrabold text-brand-red shadow-sm ring-1 ring-black/[0.06] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-red/25 dark:bg-[#1a222d] dark:ring-white/[0.06]"
            >
              {others.length === 1 ? 'Sign out my other device' : `Sign out all ${others.length} other devices`}
            </button>
          )}
        </>
      )}

      <Sheet
        open={!!target}
        onClose={() => !busy && setTarget(null)}
        title={
          target?.kind === 'one'
            ? `Sign out ${target.session.label}?`
            : target
              ? target.count === 1
                ? 'Sign out your other device?'
                : `Sign out ${target.count} other devices?`
              : undefined
        }
      >
        {target && (
          <div className="space-y-3 pb-2">
            <p className="text-sm font-semibold text-gray-500 dark:text-gray-400">
              {target.kind === 'one'
                ? `That ${KIND[target.session.device_type] ?? 'device'} is signed out right away. Signing in again needs your password. This device stays signed in.`
                : 'They are signed out right away and need your password to sign in again. This device stays signed in.'}
            </p>
            <SheetButton tone="secondary" autoFocus disabled={busy} onClick={() => setTarget(null)}>
              Cancel
            </SheetButton>
            <SheetButton tone="danger" disabled={busy} onClick={() => void confirmSignOut()}>
              {busy ? 'Signing out…' : target.kind === 'one' ? 'Sign out' : 'Sign out all'}
            </SheetButton>
          </div>
        )}
      </Sheet>
    </div>
  )
}
