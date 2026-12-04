import { useState } from 'react'
import { KeyRound, Lock, MonitorSmartphone, ShieldCheck } from 'lucide-react'
import { api } from '../../api'
import { Sheet, Toggle } from '../../components/ui'
import type { Settings as S } from '../../store'
import { kvGet, kvRemove } from '../../lib/kv'
import { Card, Field, Row, SectionLabel, SheetButton } from './parts'

type Step =
  | 'idle'
  | 'manage'
  | 'warn'
  | 'set'
  | 'confirm'
  | 'change'
  | 'disable'
  | 'forgot'
  | 'forgot_confirm'
  | 'forgot_list'
  | 'password'

const FORGOT_PHRASE = 'delete all my locked chats'
const digits = (v: string) => v.replace(/\D/g, '').slice(0, 8)

function PinInput({
  value,
  onChange,
  placeholder,
  label,
  autoFocus,
}: {
  value: string
  onChange: (v: string) => void
  placeholder: string
  label: string
  autoFocus?: boolean
}) {
  return (
    <input
      type="password"
      inputMode="numeric"
      autoComplete="off"
      maxLength={8}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(digits(e.target.value))}
      placeholder={placeholder}
      autoFocus={autoFocus}
      className="w-full rounded-2xl border border-gray-200 bg-gray-50 px-4 py-3 text-center text-lg font-black tracking-[0.35em] text-ink outline-none focus:border-brand-purple focus:ring-4 focus:ring-brand-purple/20"
    />
  )
}

export function SecurityPage({
  s,
  setSetting,
  setToast,
  onPasswordChanged,
  onOpenSessions,
}: {
  s: S
  setSetting: <K extends keyof S>(k: K, v: S[K]) => void
  setToast: (msg: string) => void
  onPasswordChanged: () => Promise<void>
  onOpenSessions: () => void
}) {
  const [step, setStep] = useState<Step>('idle')
  const [pin, setPin] = useState('')
  const [pin2, setPin2] = useState('')
  const [pinError, setPinError] = useState('')
  const [phrase, setPhrase] = useState('')
  const [lockedChats, setLockedChats] = useState<{ id: string; name: string }[]>([])
  const [deletingLocks, setDeletingLocks] = useState(false)
  const [hasChatPin, setHasChatPin] = useState(() => {
    try {
      return (
        kvGet('sc_chat_lock_enabled') === '1' || !!kvGet('sc_chat_lock_local_hash') || !!kvGet('sc_chat_lock_pin')
      )
    } catch {
      return false
    }
  })
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' })
  const [pwBusy, setPwBusy] = useState(false)
  const [pwError, setPwError] = useState('')

  const open = (next: Step) => {
    setPin('')
    setPin2('')
    setPinError('')
    setPhrase('')
    setStep(next)
  }
  const close = () => setStep('idle')

  const savePin = async (value: string, done: string) => {
    await api.setChatLockPin(value)
    const { saveLocalPinHash } = await import('../../lib/chatLock')
    await saveLocalPinHash(value)
    setHasChatPin(true)
    close()
    setToast(done)
  }

  const changeAccountPassword = async () => {
    if (!pw.current) return setPwError('Enter your current password')
    if (pw.next.length < 8) return setPwError('Your new password must be at least 8 characters')
    if (pw.next !== pw.confirm) return setPwError('The new passwords do not match')
    setPwBusy(true)
    setPwError('')
    try {
      await api.changePassword(pw.current, pw.next)
      await onPasswordChanged()
    } catch (e: unknown) {
      setPwError(e instanceof Error ? e.message : 'Could not change your password')
    } finally {
      setPwBusy(false)
    }
  }

  const titles: Record<Step, string | undefined> = {
    idle: undefined,
    manage: 'Chat lock',
    warn: 'Before you set a PIN',
    set: 'Choose a PIN',
    confirm: 'Confirm PIN',
    change: 'Change PIN',
    disable: 'Turn off chat lock',
    forgot: 'Forgot PIN',
    forgot_confirm: 'Confirm deletion',
    forgot_list: 'Delete these chats?',
    password: 'Change password',
  }

  return (
    <div className="space-y-5">
      <div>
        <SectionLabel>Sign-in</SectionLabel>
        <Card>
          <Row
            icon={KeyRound}
            label="Change password"
            hint="Signs you out on every device"
            onClick={() => {
              setPwError('')
              setPw({ current: '', next: '', confirm: '' })
              open('password')
            }}
          />
          <Row
            icon={MonitorSmartphone}
            label="Active sessions"
            hint="See where you're signed in"
            onClick={onOpenSessions}
          />
        </Card>
      </div>

      <div>
        <SectionLabel>Locks</SectionLabel>
        <Card>
          <Row
            icon={ShieldCheck}
            label="App lock"
            hint="Require login when opening the app"
            right={<Toggle on={!!s.appLock} onChange={(v) => setSetting('appLock', v as never)} label="App lock" />}
          />
          <Row
            icon={Lock}
            label="Chat lock"
            hint="Lock individual chats from the chat menu"
            value={hasChatPin ? 'On' : 'Off'}
            onClick={() => open(hasChatPin ? 'manage' : 'warn')}
          />
        </Card>
      </div>

      <Sheet open={step !== 'idle'} onClose={close} title={titles[step]}>
        {step === 'manage' && (
          <div className="space-y-3 pb-2">
            <SheetButton tone="primary" onClick={() => open('change')}>
              Change PIN
            </SheetButton>
            <SheetButton tone="secondary" onClick={() => open('disable')}>
              Turn off chat lock
            </SheetButton>
            <SheetButton tone="quiet" onClick={() => open('forgot')}>
              I forgot my PIN
            </SheetButton>
          </div>
        )}

        {step === 'warn' && (
          <div className="space-y-3 pb-2">
            <p className="text-sm font-semibold leading-relaxed text-gray-500">
              If you lose this PIN, locked chats stay locked. The only recovery is to permanently delete every locked
              chat on this device.
            </p>
            <SheetButton tone="primary" onClick={() => open('set')}>
              I understand
            </SheetButton>
            <SheetButton tone="quiet" onClick={close}>
              Cancel
            </SheetButton>
          </div>
        )}

        {step === 'set' && (
          <div className="space-y-3 pb-2">
            <p className="text-xs font-semibold text-gray-500">4 to 8 digits</p>
            <PinInput label="New PIN" value={pin} onChange={setPin} placeholder="••••" autoFocus />
            <SheetButton
              tone="primary"
              disabled={pin.length < 4}
              onClick={() => {
                setPin2('')
                setPinError('')
                setStep('confirm')
              }}
            >
              Continue
            </SheetButton>
            <SheetButton tone="quiet" onClick={close}>
              Cancel
            </SheetButton>
          </div>
        )}

        {step === 'confirm' && (
          <div className="space-y-3 pb-2">
            <PinInput
              label="Confirm PIN"
              value={pin2}
              onChange={(v) => {
                setPin2(v)
                setPinError('')
              }}
              placeholder="••••"
              autoFocus
            />
            {pinError && <p className="text-center text-xs font-bold text-brand-red">{pinError}</p>}
            <SheetButton
              tone="primary"
              disabled={pin2.length < 4}
              onClick={() => {
                if (pin2 !== pin) return setPinError('PINs do not match')
                void savePin(pin, 'Chat lock PIN saved').catch((e: any) =>
                  setPinError(e?.message || 'Could not save PIN'),
                )
              }}
            >
              Save PIN
            </SheetButton>
            <SheetButton tone="quiet" onClick={() => setStep('set')}>
              Back
            </SheetButton>
          </div>
        )}

        {step === 'change' && (
          <div className="space-y-3 pb-2">
            <p className="text-xs font-semibold text-gray-500">Current PIN, then new PIN</p>
            <PinInput
              label="Current PIN"
              value={pin}
              onChange={(v) => {
                setPin(v)
                setPinError('')
              }}
              placeholder="Current PIN"
              autoFocus
            />
            <PinInput
              label="New PIN"
              value={pin2}
              onChange={(v) => {
                setPin2(v)
                setPinError('')
              }}
              placeholder="New PIN"
            />
            {pinError && <p className="text-center text-xs font-bold text-brand-red">{pinError}</p>}
            <SheetButton
              tone="primary"
              onClick={() => {
                void (async () => {
                  try {
                    let ok = false
                    try {
                      await api.verifyChatLockPin(pin)
                      ok = true
                    } catch {
                      const { verifyLocalPin } = await import('../../lib/chatLock')
                      ok = await verifyLocalPin(pin)
                    }
                    if (!ok) return setPinError('Current PIN is wrong')
                    if (pin2.length < 4) return setPinError('New PIN must be at least 4 digits')
                    await savePin(pin2, 'PIN updated')
                  } catch {
                    setPinError('Could not update PIN')
                  }
                })()
              }}
            >
              Save new PIN
            </SheetButton>
            <SheetButton tone="quiet" onClick={close}>
              Cancel
            </SheetButton>
          </div>
        )}

        {step === 'disable' && (
          <div className="space-y-3 pb-2">
            <p className="text-xs font-semibold text-gray-500">Enter your PIN to unlock every chat and remove the lock.</p>
            <PinInput
              label="PIN"
              value={pin}
              onChange={(v) => {
                setPin(v)
                setPinError('')
              }}
              placeholder="PIN"
              autoFocus
            />
            {pinError && <p className="text-center text-xs font-bold text-brand-red">{pinError}</p>}
            <SheetButton
              tone="danger"
              onClick={() => {
                void (async () => {
                  try {
                    try {
                      await api.clearChatLock(pin)
                    } catch (e: any) {
                      const { verifyLocalPin } = await import('../../lib/chatLock')
                      if (!(await verifyLocalPin(pin))) return setPinError(e?.message || 'Wrong PIN')
                    }
                    const { clearLocalChatLock } = await import('../../lib/chatLock')
                    clearLocalChatLock()
                    kvRemove('sc_chats_locked')
                    setHasChatPin(false)
                    close()
                    setToast('Chat lock turned off')
                  } catch {
                    setPinError('Could not turn off chat lock')
                  }
                })()
              }}
            >
              Turn off chat lock
            </SheetButton>
            <SheetButton tone="quiet" onClick={close}>
              Cancel
            </SheetButton>
          </div>
        )}

        {step === 'forgot' && (
          <div className="space-y-3 pb-2">
            <p className="text-sm font-semibold leading-relaxed text-gray-500">
              Continuing permanently deletes all locked chats from this device and clears your chat lock PIN. This cannot
              be undone.
            </p>
            <SheetButton tone="secondary" autoFocus onClick={close}>
              Cancel
            </SheetButton>
            <SheetButton tone="danger" onClick={() => open('forgot_confirm')}>
              I understand
            </SheetButton>
          </div>
        )}

        {step === 'forgot_confirm' && (
          <div className="space-y-3 pb-2">
            <p className="text-xs font-semibold text-gray-500">
              Type <span className="font-black text-ink">{FORGOT_PHRASE}</span> exactly
            </p>
            <input
              type="text"
              aria-label="Confirmation phrase"
              value={phrase}
              onChange={(e) => {
                setPhrase(e.target.value)
                setPinError('')
              }}
              placeholder={FORGOT_PHRASE}
              autoFocus
              className="w-full rounded-2xl border border-gray-200 bg-gray-50 px-4 py-3 text-base font-semibold text-ink outline-none focus:border-brand-purple focus:ring-4 focus:ring-brand-purple/20"
            />
            {pinError && <p className="text-xs font-bold text-brand-red">{pinError}</p>}
            <SheetButton
              tone="danger"
              onClick={() => {
                if (phrase.trim().toLowerCase() !== FORGOT_PHRASE) return setPinError('Phrase does not match')
                let locks: Record<string, unknown> = {}
                try {
                  locks = JSON.parse(kvGet('sc_chat_locks') || '{}')
                } catch {
                  /* */
                }
                const ids = Object.keys(locks).filter((k) => locks[k])
                const chats = (typeof window !== 'undefined' && (window as any).__sc_chats_snap) || []
                setLockedChats(
                  ids.map((id) => {
                    const row = (chats as any[]).find(
                      (c: any) => String(c.contactId) === id || String(c.conversationId) === id,
                    )
                    const name = (row?.name || row?.savedName || '').trim()
                    return { id, name: name || `Chat ${id.slice(-6)}` }
                  }),
                )
                setStep('forgot_list')
              }}
            >
              Continue
            </SheetButton>
            <SheetButton tone="quiet" onClick={close}>
              Cancel
            </SheetButton>
          </div>
        )}

        {step === 'forgot_list' && (
          <div className="space-y-3 pb-2">
            <ul className="max-h-48 space-y-2 overflow-y-auto rounded-2xl bg-gray-50 p-3">
              {lockedChats.length === 0 ? (
                <li className="text-sm font-semibold text-gray-500">No locked chats found</li>
              ) : (
                lockedChats.map((c) => (
                  <li key={c.id} className="truncate text-sm font-extrabold text-ink">
                    {c.name}
                  </li>
                ))
              )}
            </ul>
            <SheetButton tone="secondary" autoFocus onClick={close}>
              Cancel
            </SheetButton>
            <SheetButton
              tone="danger"
              disabled={deletingLocks}
              onClick={() => {
                setDeletingLocks(true)
                const ids = lockedChats.map((c) => c.id)
                const n = ids.length
                try {
                  // The store handles server delete, cache clear and removing the chats from the home feed.
                  window.dispatchEvent(new CustomEvent('sc:delete-locked-chats', { detail: { ids } }))
                  kvRemove('sc_chat_lock_pin')
                  kvRemove('sc_chat_locks')
                  kvRemove('sc_chats_locked')
                  setHasChatPin(false)
                  setLockedChats([])
                  close()
                  setToast(`${n} chat${n === 1 ? '' : 's'} deleted`)
                } catch {
                  setToast('Could not finish deleting')
                } finally {
                  setDeletingLocks(false)
                }
              }}
            >
              {deletingLocks ? 'Deleting…' : 'Delete chats'}
            </SheetButton>
          </div>
        )}

        {step === 'password' && (
          <div className="space-y-3 pb-2">
            <p className="text-sm font-semibold text-gray-500">
              You'll be signed out on every device, including this one, and sign in again with the new password.
            </p>
            <Field
              label="Current password"
              type="password"
              autoComplete="current-password"
              value={pw.current}
              onChange={(e) => setPw((v) => ({ ...v, current: e.target.value }))}
              autoFocus
            />
            <Field
              label="New password (at least 8 characters)"
              type="password"
              autoComplete="new-password"
              value={pw.next}
              onChange={(e) => setPw((v) => ({ ...v, next: e.target.value }))}
            />
            <Field
              label="Confirm new password"
              type="password"
              autoComplete="new-password"
              value={pw.confirm}
              onChange={(e) => setPw((v) => ({ ...v, confirm: e.target.value }))}
              onKeyDown={(e) => e.key === 'Enter' && void changeAccountPassword()}
            />
            {pwError && <p className="text-sm font-bold text-brand-red">{pwError}</p>}
            <SheetButton tone="primary" disabled={pwBusy} onClick={() => void changeAccountPassword()}>
              {pwBusy ? 'Updating…' : 'Update password'}
            </SheetButton>
            <SheetButton tone="quiet" disabled={pwBusy} onClick={close}>
              Cancel
            </SheetButton>
          </div>
        )}
      </Sheet>
    </div>
  )
}
