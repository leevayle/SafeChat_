import type { ReactNode } from 'react'
/** Shared link / contact detection for message & status text. */

const LINK_RE =
  /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+|\+?\d[\d\s\-().]{7,}\d|@[a-zA-Z0-9_]{2,32})/g

function copyText(value: string) {
  try {
    void navigator.clipboard.writeText(value)
  } catch {
    /* */
  }
}

/**
 * Turn URLs, phone numbers, and @handles into underlined, tappable spans.
 * Long-press / right-click copies the matched text.
 */
export function linkifyText(text: string, opts?: { mine?: boolean }) {
  const mine = !!opts?.mine
  const parts = String(text || '').split(LINK_RE)
  return parts.map((part, i) => {
    if (!part) return null
    const isUrl = /^(https?:\/\/|www\.)/i.test(part)
    const isPhone = /^\+?\d[\d\s\-().]{7,}\d$/.test(part)
    const isHandle = /^@[a-zA-Z0-9_]{2,32}$/.test(part)
    if (!isUrl && !isPhone && !isHandle) return <span key={i}>{part}</span>

    const href = isUrl
      ? part.startsWith('http')
        ? part
        : `https://${part}`
      : isPhone
        ? `tel:${part.replace(/[\s().-]/g, '')}`
        : undefined

    const linkClass = mine
      ? 'underline decoration-white/70 underline-offset-2 break-all'
      : 'underline decoration-brand-purple/60 text-brand-purple underline-offset-2 break-all'

    const onContextMenu = (e: { preventDefault: () => void; stopPropagation: () => void }) => {
      e.preventDefault()
      e.stopPropagation()
      copyText(part)
    }

    const onTouchStart = (e: { currentTarget: EventTarget & { addEventListener: Function; removeEventListener: Function } }) => {
      const t = window.setTimeout(() => copyText(part), 450)
      const clear = () => {
        window.clearTimeout(t)
        e.currentTarget.removeEventListener('touchend', clear)
        e.currentTarget.removeEventListener('touchmove', clear)
      }
      e.currentTarget.addEventListener('touchend', clear)
      e.currentTarget.addEventListener('touchmove', clear)
    }

    if (href) {
      return (
        <a
          key={i}
          href={href}
          target={isUrl ? '_blank' : undefined}
          rel={isUrl ? 'noopener noreferrer' : undefined}
          className={linkClass}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={onContextMenu}
          onTouchStart={onTouchStart as any}
        >
          {part}
        </a>
      )
    }

    return (
      <span
        key={i}
        role="button"
        tabIndex={0}
        className={`${linkClass} cursor-pointer`}
        onContextMenu={onContextMenu}
        onTouchStart={onTouchStart as any}
      >
        {part}
      </span>
    )
  })
}


/**
 * Lightweight markdown for chat: **bold**, *italic*, __underline__, then linkify leaves.
 */
export function formatRichText(text: string, opts?: { mine?: boolean }): ReactNode {
  const src = String(text || '')
  if (!src) return null

  // Tokenize by markdown markers (non-greedy, no nesting across types)
  const TOKEN = /(\*\*[^*]+?\*\*|\*[^*]+?\*|__[^_]+?__)/g
  const chunks = src.split(TOKEN)

  const out: ReactNode[] = []
  chunks.forEach((chunk, i) => {
    if (!chunk) return
    if (chunk.startsWith('**') && chunk.endsWith('**') && chunk.length > 4) {
      const inner = chunk.slice(2, -2)
      out.push(
        <strong key={`b${i}`} className="font-black">
          {linkifyText(inner, opts)}
        </strong>,
      )
    } else if (chunk.startsWith('__') && chunk.endsWith('__') && chunk.length > 4) {
      const inner = chunk.slice(2, -2)
      out.push(
        <span key={`u${i}`} className="underline underline-offset-2">
          {linkifyText(inner, opts)}
        </span>,
      )
    } else if (chunk.startsWith('*') && chunk.endsWith('*') && chunk.length > 2 && !chunk.startsWith('**')) {
      const inner = chunk.slice(1, -1)
      out.push(
        <em key={`i${i}`} className="italic font-semibold">
          {linkifyText(inner, opts)}
        </em>,
      )
    } else {
      out.push(<span key={`t${i}`}>{linkifyText(chunk, opts)}</span>)
    }
  })
  return out
}
