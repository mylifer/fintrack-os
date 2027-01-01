'use client'

import type { RefObject } from 'react'
import { PencilLine } from 'lucide-react'

/** Yeni işlemin en üstündeki "tek cümleyle yaz" alanı. Enter kaydeder. */
export function QuickSentence({
  text, hint, inputRef, onChange, onSubmit,
}: {
  text: string
  hint: string | null
  inputRef: RefObject<HTMLInputElement | null>
  onChange: (v: string) => void
  onSubmit: () => void
}) {
  return (
    <div className="mt-3">
      <div className="relative">
        <PencilLine aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          ref={inputRef}
          type="text"
          value={text}
          onChange={e => onChange(e.target.value)}
          onKeyDown={e => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
            e.preventDefault()
            onSubmit()
          }}
          autoComplete="off"
          aria-label="Tek cümleyle yaz"
          aria-describedby={hint ? 'quick-sentence-hint' : undefined}
          placeholder="Tek cümleyle yaz: Migros 250 Bonus"
          className="h-10 w-full rounded-lg border border-input bg-background dark:bg-muted pl-9 pr-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/50"
        />
      </div>
      {hint && <p id="quick-sentence-hint" className="mt-1.5 text-xs text-amber-700 dark:text-amber-400">{hint}</p>}
    </div>
  )
}
