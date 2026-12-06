import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

/**
 * Keeps a list's filters, page and page size in the address (`#/users?status=banned&page=3`),
 * so a reload, a shared link or the browser's back button lands on the same view.
 * Values equal to their default are left out of the URL. Other parameters (like `tab`) are kept.
 */
export function useUrlState<T extends Record<string, string>>(defaults: T) {
  const base = useRef(defaults)
  const read = (): T => {
    const q = new URLSearchParams(location.hash.split('?')[1] ?? '')
    return Object.fromEntries(Object.keys(base.current).map((k) => [k, q.get(k) ?? base.current[k]])) as T
  }
  const [state, setState] = useState<T>(read)
  useEffect(() => {
    const [path, query = ''] = location.hash.replace(/^#/, '').split('?')
    const q = new URLSearchParams(query)
    for (const k of Object.keys(base.current)) {
      if (state[k] === base.current[k] || state[k] === '') q.delete(k)
      else q.set(k, state[k])
    }
    const s = q.toString()
    const next = `#${path}${s ? `?${s}` : ''}`
    if (next !== location.hash) history.replaceState(null, '', next)
  }, [state])
  const update = useCallback((patch: Partial<T>) => setState((s) => ({ ...s, ...patch })), [])
  const reset = useCallback((keys?: (keyof T)[]) => setState((s) => ({ ...s, ...Object.fromEntries((keys ?? Object.keys(base.current)).map((k) => [k, base.current[k as string]])) } as T)), [])
  return [state, update, reset] as const
}

export const SIZES = [10, 25, 50, 100]
/** `?page=` and `?size=` as safe numbers. */
export const toPage = (v: string) => Math.max(1, Math.floor(Number(v)) || 1)
export const toSize = (v: string, allowed = SIZES, fallback = 25) => (allowed.includes(Number(v)) ? Number(v) : allowed.includes(fallback) ? fallback : allowed[0])

/** Page through a list that is already in memory. */
export function usePaged<T>(items: T[], page: number, size: number) {
  return useMemo(() => items.slice((page - 1) * size, page * size), [items, page, size])
}
