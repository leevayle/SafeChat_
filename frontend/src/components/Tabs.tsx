import { useRef, type KeyboardEvent } from 'react'

export type TabDef = { id: string; label: string; count?: number }

/** Segmented tabs: arrow keys, Home and End move between tabs, focus stays on the tab. */
export function Tabs({
  tabs,
  value,
  onChange,
  label,
  idBase,
}: {
  tabs: TabDef[]
  value: string
  onChange: (id: string) => void
  label: string
  idBase: string
}) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({})

  const onKey = (e: KeyboardEvent, i: number) => {
    let next = -1
    if (e.key === 'ArrowRight') next = (i + 1) % tabs.length
    else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = tabs.length - 1
    if (next < 0) return
    e.preventDefault()
    onChange(tabs[next].id)
    refs.current[tabs[next].id]?.focus()
  }

  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex gap-1 rounded-2xl bg-black/[0.06] p-1 dark:bg-white/10"
    >
      {tabs.map((t, i) => {
        const active = t.id === value
        return (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[t.id] = el
            }}
            type="button"
            role="tab"
            id={`${idBase}-tab-${t.id}`}
            aria-selected={active}
            aria-controls={`${idBase}-panel-${t.id}`}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => onKey(e, i)}
            className={`flex-1 rounded-xl px-3 py-2 text-sm font-extrabold transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-purple/30 ${
              active
                ? 'bg-white text-brand-purple shadow-sm dark:bg-[#1a222d]'
                : 'text-gray-500 hover:text-ink dark:text-gray-400 dark:hover:text-white'
            }`}
          >
            {t.label}
            {typeof t.count === 'number' && <span className="ml-1.5 font-bold opacity-70">{t.count}</span>}
          </button>
        )
      })}
    </div>
  )
}

export const tabPanelProps = (idBase: string, id: string) => ({
  role: 'tabpanel' as const,
  id: `${idBase}-panel-${id}`,
  'aria-labelledby': `${idBase}-tab-${id}`,
  tabIndex: 0,
})
