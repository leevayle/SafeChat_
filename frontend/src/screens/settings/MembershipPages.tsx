import { useEffect, useRef, useState } from 'react'
import { BadgeCheck, Check, Gift, Info, Search, Sparkles } from 'lucide-react'
import { api } from '../../api'
import { Avatar } from '../../components/Avatar'
import { Sheet } from '../../components/ui'
import { Card, Field, Row, SectionLabel, SheetButton } from './parts'

/**
 * Flip to true when the server starts accepting M-Pesa purchases
 * (POST /api/v1/payments/mpesa/stk currently answers "temporarily disabled").
 * While false, checkout shows why it is unavailable instead of failing after a tap.
 */
export const PAYMENTS_OPEN = false

type PlanId = 'daily' | 'weekly' | 'monthly'
const PLANS: { id: PlanId; label: string; price: number; days: number }[] = [
  { id: 'daily', label: 'Daily', price: 99, days: 1 },
  { id: 'weekly', label: 'Weekly', price: 499, days: 7 },
  { id: 'monthly', label: 'Monthly', price: 2999, days: 30 },
]
const perDay = (p: { price: number; days: number }) => Math.round(p.price / p.days)
const CHEAPEST_PER_DAY = Math.min(...PLANS.map(perDay))
const planById = (id: PlanId) => PLANS.find((p) => p.id === id) ?? PLANS[1]

/** Accepts 0712 345 678, 712345678, +254712345678 and returns 2547XXXXXXXX, or null. */
function parseKenyanPhone(raw: string): string | null {
  const d = raw.replace(/[\s\-()]/g, '').replace(/^\+/, '')
  const m = /^(?:254|0)?([17]\d{8})$/.exec(d)
  return m ? `254${m[1]}` : null
}

type Plan = 'free' | 'premium' | 'expired'
function readPlan(s: any, me: any): { kind: Plan; until: Date | null; left: string } {
  const isPremium = (s?.subscriptionPlan || me?.subscriptionPlan) === 'premium'
  if (!isPremium) return { kind: 'free', until: null, left: '' }
  const exp = Date.parse(s?.premiumExpiresAt || '')
  if (!exp || Number.isNaN(exp)) return { kind: 'premium', until: null, left: '' }
  const ms = exp - Date.now()
  if (ms <= 0) return { kind: 'expired', until: new Date(exp), left: '' }
  const h = Math.floor(ms / 3600000)
  const d = Math.floor(h / 24)
  const left = d > 0 ? `${d} ${d === 1 ? 'day' : 'days'} left` : `${h}h ${Math.floor((ms % 3600000) / 60000)}m left`
  return { kind: 'premium', until: new Date(exp), left }
}

/* ------------------------------------------------------------------ */
/* Plan picker                                                         */
/* ------------------------------------------------------------------ */

function PlanPicker({ value, onChange, name }: { value: PlanId; onChange: (v: PlanId) => void; name: string }) {
  return (
    <div role="radiogroup" aria-label="Plan length" className="grid gap-2">
      {PLANS.map((p) => (
        <label key={p.id} className="block cursor-pointer">
          <input
            type="radio"
            name={name}
            value={p.id}
            checked={value === p.id}
            onChange={() => onChange(p.id)}
            className="peer sr-only"
          />
          <span className="flex items-center gap-3 rounded-2xl bg-white px-4 py-3.5 shadow-sm ring-2 ring-transparent transition peer-checked:bg-brand-purple/10 peer-checked:ring-brand-purple peer-focus-visible:ring-4 peer-focus-visible:ring-brand-purple/40 dark:bg-[#1a222d]">
            <span
              aria-hidden
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
                value === p.id ? 'border-brand-purple bg-brand-purple' : 'border-gray-300'
              }`}
            >
              {value === p.id && <Check size={12} className="text-white" strokeWidth={4} />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-extrabold">
                {p.label}
                {perDay(p) === CHEAPEST_PER_DAY && (
                  <span className="ml-2 rounded-full bg-brand-orange/15 px-2 py-0.5 align-middle text-[11px] font-extrabold text-brand-orange">
                    Lowest per day
                  </span>
                )}
              </span>
              <span className="block text-xs font-semibold text-gray-500 dark:text-gray-400">
                {p.days === 1 ? '24 hours' : `${p.days} days`} · KES {perDay(p)} a day
              </span>
            </span>
            <span className="font-black">KES {p.price}</span>
          </span>
        </label>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* M-Pesa checkout (sheet + polling)                                   */
/* ------------------------------------------------------------------ */

type Phase = 'idle' | 'sending' | 'waiting' | 'paid' | 'timeout' | 'failed'

function useMpesaCheckout(onPaid: () => void) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState('')
  const stopped = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const paidCb = useRef(onPaid)
  paidCb.current = onPaid

  useEffect(
    () => () => {
      stopped.current = true
      window.clearTimeout(timer.current)
    },
    [],
  )

  const stop = () => {
    stopped.current = true
    window.clearTimeout(timer.current)
  }

  const start = async (body: { phone: string; plan: string; gift_username?: string }) => {
    stopped.current = false
    setPhase('sending')
    setError('')
    try {
      const res: any = await api.mpesaStkPush(body)
      const id = res?.checkoutRequestId || res?.checkout_request_id
      if (!id) {
        setPhase('failed')
        setError("We couldn't start the payment.")
        return
      }
      setPhase('waiting')
      let tries = 0
      const poll = async () => {
        if (stopped.current) return
        tries += 1
        try {
          const st: any = await api.mpesaStatus(id).catch(() => api.mpesaVerify(id))
          if (st?.paid) {
            if (stopped.current) return
            setPhase('paid')
            paidCb.current()
            return
          }
        } catch {
          /* keep polling */
        }
        if (stopped.current) return
        if (tries < 24) timer.current = window.setTimeout(poll, 2500)
        else setPhase('timeout')
      }
      timer.current = window.setTimeout(poll, 2500)
    } catch (e: unknown) {
      setPhase('failed')
      setError(e instanceof Error && e.message ? e.message : "We couldn't start the payment.")
    }
  }

  const cancel = () => {
    stop()
    setPhase('idle')
  }
  return { phase, error, start, cancel }
}

function CheckoutBlock({
  plan,
  giftTo,
  defaultPhone,
  onPaid,
  onFinished,
}: {
  plan: PlanId
  giftTo?: string
  defaultPhone: string
  onPaid: () => void
  onFinished?: () => void
}) {
  const p = planById(plan)
  const [open, setOpen] = useState(false)
  const [phone, setPhone] = useState(defaultPhone)
  const [phoneError, setPhoneError] = useState('')
  const checkout = useMpesaCheckout(onPaid)
  const label = giftTo
    ? `Pay KES ${p.price} for @${giftTo}`
    : `Pay KES ${p.price} with M-Pesa`

  if (!PAYMENTS_OPEN) {
    return (
      <div className="space-y-3">
        <div
          id="checkout-blocked"
          className="flex gap-3 rounded-2xl bg-brand-orange/10 px-4 py-3 text-sm font-semibold text-gray-600 dark:text-gray-300"
        >
          <Info size={18} className="mt-0.5 shrink-0 text-brand-orange" aria-hidden />
          <p>Checkout is paused. Premium purchases are switched off until payments go live. An admin can grant Premium in the meantime.</p>
        </div>
        <button
          type="button"
          disabled
          aria-describedby="checkout-blocked"
          className="w-full cursor-not-allowed rounded-full bg-brand-purple/40 py-3.5 text-sm font-extrabold text-white"
        >
          {label}
        </button>
      </div>
    )
  }

  const submit = () => {
    const parsed = parseKenyanPhone(phone)
    if (!parsed) {
      setPhoneError('Enter a Safaricom number like 0712 345 678')
      return
    }
    setPhoneError('')
    void checkout.start({ phone: parsed, plan, ...(giftTo ? { gift_username: giftTo } : {}) })
  }

  const close = () => {
    const wasPaid = checkout.phase === 'paid'
    if (checkout.phase !== 'idle') checkout.cancel()
    setOpen(false)
    if (wasPaid) onFinished?.()
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full rounded-full bg-brand-purple py-3.5 text-sm font-extrabold text-white shadow-md focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-purple/30"
      >
        {label}
      </button>
      <Sheet open={open} onClose={close} title="Pay with M-Pesa">
        <div className="space-y-3 pb-2" aria-live="polite">
          <p className="text-sm font-semibold text-gray-500">
            {p.label} Premium{giftTo ? ` for @${giftTo}` : ''} · KES {p.price}
          </p>

          {checkout.phase === 'paid' ? (
            <>
              <p className="rounded-2xl bg-brand-purple/10 px-4 py-3 text-sm font-extrabold text-brand-purple">
                {giftTo ? `Premium sent to @${giftTo}.` : "Payment received. You're on Premium."}
              </p>
              <SheetButton tone="primary" onClick={close}>
                Done
              </SheetButton>
            </>
          ) : checkout.phase === 'waiting' ? (
            <>
              <p className="rounded-2xl bg-gray-100 px-4 py-3 text-sm font-bold text-ink">
                Check your phone and enter your M-Pesa PIN. This page updates when the payment arrives.
              </p>
              <SheetButton tone="secondary" onClick={checkout.cancel}>
                Cancel
              </SheetButton>
            </>
          ) : (
            <>
              <Field
                label="M-Pesa number"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="0712 345 678"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value.replace(/[^\d+\s]/g, ''))
                  if (phoneError) setPhoneError('')
                }}
                onBlur={() => phone && !parseKenyanPhone(phone) && setPhoneError('Enter a Safaricom number like 0712 345 678')}
                onKeyDown={(e) => e.key === 'Enter' && submit()}
                aria-invalid={!!phoneError}
                aria-describedby="mpesa-help"
                disabled={checkout.phase === 'sending'}
              />
              <p id="mpesa-help" className={`text-xs font-semibold ${phoneError ? 'text-brand-red' : 'text-gray-500'}`}>
                {phoneError || "We'll send a payment prompt to this number."}
              </p>
              {checkout.phase === 'failed' && (
                <p role="alert" className="text-sm font-bold text-brand-red">
                  {checkout.error} Your number is saved above. Try again.
                </p>
              )}
              {checkout.phase === 'timeout' && (
                <p role="alert" className="text-sm font-bold text-brand-red">
                  We haven't seen the payment yet. If you already paid, wait a minute and reopen Membership. Otherwise try again.
                </p>
              )}
              <SheetButton tone="primary" disabled={checkout.phase === 'sending'} onClick={submit}>
                {checkout.phase === 'sending' ? 'Sending…' : checkout.phase === 'idle' ? 'Send payment prompt' : 'Try again'}
              </SheetButton>
              <SheetButton tone="quiet" disabled={checkout.phase === 'sending'} onClick={close}>
                Cancel
              </SheetButton>
            </>
          )}
        </div>
      </Sheet>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Membership page                                                     */
/* ------------------------------------------------------------------ */

export function MembershipPage({
  s,
  me,
  setSetting,
  setToast,
  syncSubscription,
  onOpenSponsor,
  onOpenFeatures,
}: {
  s: any
  me: any
  setSetting: (k: any, v: any) => void
  setToast: (msg: string) => void
  syncSubscription?: () => unknown
  onOpenSponsor: () => void
  onOpenFeatures: () => void
}) {
  const [plan, setPlan] = useState<PlanId>('weekly')
  const info = readPlan(s, me)
  const untilText = info.until
    ? info.until.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
    : ''

  const title =
    info.kind === 'premium' ? 'Premium' : info.kind === 'expired' ? 'Premium ended' : 'Pro'
  const sub =
    info.kind === 'premium'
      ? info.until
        ? `Until ${untilText} · ${info.left}`
        : "You're on Premium"
      : info.kind === 'expired'
        ? 'Choose a plan to get Premium back'
        : 'Free. Premium adds live typing, force receipts, a badge and status ads.'

  return (
    <div className="space-y-6">
      <div className="overflow-hidden rounded-3xl bg-gradient-to-br from-brand-purple via-[#5b21b6] to-brand-orange p-5 text-white shadow-lg">
        <p className="text-xs font-extrabold uppercase tracking-widest text-white/70">Your plan</p>
        <h2 className="mt-1 flex items-center gap-2 text-3xl font-black">
          {title}
          {info.kind === 'premium' && <BadgeCheck size={26} aria-hidden />}
        </h2>
        <p className="mt-1 text-sm font-semibold text-white/85">{sub}</p>
      </div>

      <section aria-labelledby="mem-plan">
        <SectionLabel id="mem-plan">{info.kind === 'premium' ? 'Extend Premium' : 'Choose a plan'}</SectionLabel>
        <div className="space-y-3">
          <PlanPicker value={plan} onChange={setPlan} name="plan" />
          <CheckoutBlock
            plan={plan}
            defaultPhone={String(me?.phone || s?.phone || '')}
            onPaid={() => {
              setSetting('subscriptionPlan', 'premium')
              void syncSubscription?.()
              setToast("You're on Premium")
            }}
          />
        </div>
      </section>

      <section aria-labelledby="mem-more">
        <SectionLabel id="mem-more">More</SectionLabel>
        <Card>
          <Row icon={Gift} label="Sponsor a friend" hint="Pay Premium for someone by username" onClick={onOpenSponsor} />
          <Row icon={Sparkles} label="Premium features" hint="Choose which perks are on" onClick={onOpenFeatures} />
        </Card>
      </section>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Sponsor a friend                                                    */
/* ------------------------------------------------------------------ */

type Found = { id: string; name?: string; username: string; photo?: string; hue?: [string, string] }

export function SponsorPage({
  me,
  s,
  setToast,
  onDone,
}: {
  me: any
  s: any
  setToast: (msg: string) => void
  onDone: () => void
}) {
  const [query, setQuery] = useState('')
  const [queryError, setQueryError] = useState('')
  const [results, setResults] = useState<Found[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchFailed, setSearchFailed] = useState(false)
  const [pick, setPick] = useState<Found | null>(null)
  const [plan, setPlan] = useState<PlanId>('weekly')
  const searched = useRef('')

  const search = async () => {
    const q = query.trim().replace(/^@/, '')
    if (q.length < 2) {
      setQueryError('Enter at least 2 characters of their username')
      return
    }
    setQueryError('')
    setSearching(true)
    setSearchFailed(false)
    setPick(null)
    try {
      const { users } = await api.searchUsers(q)
      searched.current = q
      setResults(((users || []) as unknown as Found[]).filter((u) => u.id !== me?.id && u.username !== s?.username))
    } catch {
      setResults(null)
      setSearchFailed(true)
    } finally {
      setSearching(false)
    }
  }

  return (
    <div className="space-y-6">
      <section aria-labelledby="sp-find">
        <SectionLabel id="sp-find">Find your friend</SectionLabel>
        <div className="space-y-3">
          <Field
            label="Username"
            value={query}
            placeholder="@username"
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            aria-invalid={!!queryError}
            aria-describedby="sp-help"
            onChange={(e) => {
              setQuery(e.target.value)
              if (queryError) setQueryError('')
            }}
            onKeyDown={(e) => e.key === 'Enter' && void search()}
          />
          <p id="sp-help" className={`text-xs font-semibold ${queryError ? 'text-brand-red' : 'text-gray-500'}`}>
            {queryError || 'Search by username, then choose who gets Premium.'}
          </p>
          <SheetButton tone="secondary" disabled={searching} onClick={() => void search()}>
            <span className="inline-flex items-center justify-center gap-2">
              <Search size={16} aria-hidden />
              {searching ? 'Searching…' : 'Search'}
            </span>
          </SheetButton>
        </div>
      </section>

      {searchFailed && (
        <p role="alert" className="text-sm font-bold text-brand-red">
          We couldn't search right now. Your text is kept. Try again.
        </p>
      )}

      {results && results.length === 0 && (
        <p role="status" className="px-2 text-sm font-semibold text-gray-500">
          No one found for "{searched.current}". Check the spelling and try again.
        </p>
      )}

      {results && results.length > 0 && (
        <fieldset>
          <legend className="mb-2 px-2 text-sm font-extrabold text-brand-purple">Who is it for?</legend>
          <div className="grid gap-2">
            {results.map((u) => (
              <label key={u.id} className="block cursor-pointer">
                <input
                  type="radio"
                  name="sponsor-friend"
                  className="peer sr-only"
                  checked={pick?.id === u.id}
                  onChange={() => setPick(u)}
                />
                <span className="flex items-center gap-3 rounded-2xl bg-white px-3 py-3 shadow-sm ring-2 ring-transparent transition peer-checked:bg-brand-purple/10 peer-checked:ring-brand-purple peer-focus-visible:ring-4 peer-focus-visible:ring-brand-purple/40 dark:bg-[#1a222d]">
                  <Avatar
                    contact={{
                      id: u.id,
                      name: u.name || u.username,
                      photo: u.photo,
                      hue: u.hue || ['#7B2CBF', '#6389EB'],
                    }}
                    size={44}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-extrabold">{u.name || u.username}</span>
                    <span className="block text-xs font-semibold text-gray-500 dark:text-gray-400">@{u.username}</span>
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {pick && (
        <section aria-labelledby="sp-plan">
          <SectionLabel id="sp-plan">Choose a plan for @{pick.username}</SectionLabel>
          <div className="space-y-3">
            <PlanPicker value={plan} onChange={setPlan} name="sponsor-plan" />
            <CheckoutBlock
              plan={plan}
              giftTo={pick.username}
              defaultPhone={String(me?.phone || s?.phone || '')}
              onPaid={() => setToast(`Premium sent to @${pick.username}`)}
              onFinished={onDone}
            />
          </div>
        </section>
      )}
    </div>
  )
}
