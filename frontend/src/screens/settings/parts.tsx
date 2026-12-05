import type { ComponentType, ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'

type IconType = ComponentType<{ size?: number; className?: string; 'aria-hidden'?: boolean }>

/** One row in a settings card. Rows with `onClick` are buttons and show a chevron. */
export function Row({
  label,
  hint,
  value,
  onClick,
  right,
  danger,
  icon: Icon,
}: {
  label: string
  hint?: string
  value?: string
  onClick?: () => void
  right?: ReactNode
  danger?: boolean
  icon?: IconType
}) {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag
      {...(onClick ? { type: 'button' as const, onClick } : {})}
      className={`flex min-h-[3.5rem] w-full items-center gap-3 px-4 py-3 text-left ${
        onClick
          ? 'transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-purple/40 active:bg-gray-100 dark:hover:bg-white/[0.04] dark:active:bg-white/[0.06]'
          : ''
      }`}
    >
      {Icon ? (
        <span
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
            danger ? 'bg-brand-red/10 text-brand-red' : 'bg-brand-purple/10 text-brand-purple'
          }`}
        >
          <Icon size={18} aria-hidden />
        </span>
      ) : null}
      <div className="min-w-0 flex-1">
        <p className={`font-bold ${danger ? 'text-brand-red' : ''}`}>{label}</p>
        {hint && <p className="text-xs font-semibold text-gray-500 dark:text-gray-400">{hint}</p>}
      </div>
      {value && (
        <span className="max-w-[45%] truncate text-sm font-bold text-gray-500 dark:text-gray-400">{value}</span>
      )}
      {right ?? (onClick && !danger && <ChevronRight size={18} className="text-gray-300 dark:text-white/25" aria-hidden />)}
    </Tag>
  )
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`sc-settings-card divide-y divide-black/[0.06] overflow-hidden rounded-3xl bg-white shadow-sm dark:divide-white/[0.06] dark:bg-[#1a222d] dark:shadow-none dark:ring-1 dark:ring-white/[0.04] ${className}`}
    >
      {children}
    </div>
  )
}

export function SectionLabel({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h3 id={id} className="mb-2 px-2 text-sm font-extrabold text-brand-purple">
      {children}
    </h3>
  )
}

/** Labelled text input in the same style the profile page already uses. */
export function Field({
  label,
  className = '',
  ...props
}: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block text-xs font-extrabold text-gray-500 dark:text-gray-400">
      {label}
      <input
        {...props}
        className={`mt-1.5 h-12 w-full rounded-2xl bg-gray-100 px-4 text-base font-semibold text-ink outline-none focus:ring-4 focus:ring-brand-purple/20 ${className}`}
      />
    </label>
  )
}

/** Stacked sheet actions: the safe action first, the destructive one last. */
export function SheetButton({
  children,
  onClick,
  disabled,
  tone = 'secondary',
  autoFocus,
}: {
  children: ReactNode
  onClick: () => void
  disabled?: boolean
  tone?: 'primary' | 'secondary' | 'danger' | 'quiet'
  autoFocus?: boolean
}) {
  const tones = {
    primary: 'bg-brand-purple text-white shadow-md',
    danger: 'bg-brand-red text-white shadow-md',
    secondary: 'bg-gray-100 text-gray-700',
    quiet: 'text-gray-500',
  } as const
  return (
    <button
      type="button"
      autoFocus={autoFocus}
      disabled={disabled}
      onClick={onClick}
      className={`w-full rounded-full py-3.5 text-sm font-extrabold transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-purple/30 disabled:opacity-40 ${tones[tone]}`}
    >
      {children}
    </button>
  )
}

/** Round icon with a label under it. `pressed` makes it a toggle. */
export function ActionTile({
  icon,
  label,
  onClick,
  pressed,
  tint = 'purple',
}: {
  icon: ReactNode
  label: string
  onClick: () => void
  pressed?: boolean
  tint?: 'purple' | 'orange'
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      className="flex min-w-0 flex-col items-center gap-1.5 rounded-2xl px-1 py-2.5 transition active:scale-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-purple/30"
    >
      <span
        className={`flex h-12 w-12 items-center justify-center rounded-full transition ${
          pressed
            ? 'bg-brand-purple text-white'
            : tint === 'orange'
              ? 'bg-brand-orange/15 text-brand-orange'
              : 'bg-brand-purple/10 text-brand-purple'
        }`}
      >
        {icon}
      </span>
      <span className="max-w-full truncate text-xs font-extrabold text-ink">{label}</span>
    </button>
  )
}
