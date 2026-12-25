'use client'

import { useState, useEffect, useRef } from 'react'
import { useWorkspaceStore } from '@/store'
import { useEscapeKey } from '@/lib/hooks/useEscapeKey'
import { ReadOnlyBadge } from '@/components/settings/ReadOnlyBadge'
import { Input } from '@/components/ui/Input'
import { ALL_WORKSPACES } from '@/lib/workspace-context'

/* `brand`: Sade kenar çubuğunun başlığı — logo karesi, iri alan adı ve
   yukarı/aşağı oku; tetikleyici aynı zamanda uygulamanın başlığıdır. */
export function WorkspaceSwitcher({ brand = false }: { brand?: boolean }) {
  const workspaces = useWorkspaceStore(s => s.workspaces)
  const activeId    = useWorkspaceStore(s => s.activeId)
  const ready        = useWorkspaceStore(s => s.ready)
  const setActive    = useWorkspaceStore(s => s.setActive)
  const sharing      = useWorkspaceStore(s => s.sharing)
  const add          = useWorkspaceStore(s => s.add)

  const [open, setOpen]           = useState(false)
  const [creating, setCreating]   = useState(false)
  const [name, setName]           = useState('')
  const [switching, setSwitching] = useState(false)
  const [error, setError]         = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEscapeKey(open, () => { setOpen(false); setCreating(false); setName(''); setError(null) }, ref)

  useEffect(() => {
    // pointerdown: iOS Safari tıklanamaz alana dokunuşta mousedown üretmiyor,
    // mobilde dışarı dokununca menü kapanmıyordu.
    function onClickOutside(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
        setCreating(false)
        setName('')
        setError(null)
      }
    }
    if (open) document.addEventListener('pointerdown', onClickOutside)
    return () => document.removeEventListener('pointerdown', onClickOutside)
  }, [open])

  if (!ready) return null

  const active = workspaces.find(w => w.id === activeId)
  const allActive = activeId === ALL_WORKSPACES
  // "Tüm alanlar" (birleşik, salt okunur) yalnız birden çok alan varken anlamlı
  const showAll = workspaces.length > 1

  async function handleSelect(id: string) {
    if (id === activeId) { setOpen(false); return }
    setSwitching(true)
    setError(null)
    try {
      await setActive(id)
      setOpen(false)
    } catch (err) {
      // Hata yutulmasın: menü açık kalır, nedeni gösterilir
      console.error('[workspace:switch]', err)
      setError('Çalışma alanına geçilemedi. Tekrar dene.')
    } finally {
      setSwitching(false)
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    setSwitching(true)
    setError(null)
    try {
      const ws = await add(trimmed)
      await setActive(ws.id)
      setCreating(false)
      setName('')
      setOpen(false)
    } catch (err) {
      // Yazılan ad kaybolmasın; form açık kalır, yeniden denenebilir
      console.error('[workspace:create]', err)
      setError('Çalışma alanı oluşturulamadı. Tekrar dene.')
    } finally {
      setSwitching(false)
    }
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        disabled={switching}
        title="Çalışma alanını değiştir"
        aria-label="Çalışma alanını değiştir"
        aria-haspopup="menu"
        aria-expanded={open}
        className={brand
          ? 'w-full flex items-center gap-2.5 text-left px-1.5 py-1 rounded-lg hover:bg-secondary transition-colors disabled:opacity-60'
          : 'w-full flex items-center gap-1.5 text-left transition-colors disabled:opacity-60 px-2.5 py-2 rounded-lg hover:bg-muted'}
      >
        {brand && (
          <span className="w-6 h-6 rounded-[7px] bg-primary text-primary-foreground flex items-center justify-center text-[13px] font-bold select-none flex-shrink-0" aria-hidden>
            F
          </span>
        )}
        <span className={`${brand ? 'min-w-0 text-[15px]' : 'flex-1 min-w-0 text-xs'} truncate font-semibold text-foreground`}>
          {switching ? 'Geçiş yapılıyor…' : allActive ? 'Tüm alanlar' : (active?.name ?? 'Çalışma Alanı')}
        </span>
        {activeId && sharing.readOnly.includes(activeId) && !switching && <ReadOnlyBadge />}
        {brand ? (
          <svg fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" width={15} height={15} className="flex-shrink-0 text-muted-foreground mr-auto" aria-hidden>
            <path strokeLinecap="round" strokeLinejoin="round" d="m7 15 5 5 5-5M7 9l5-5 5 5" />
          </svg>
        ) : (
        <svg
          fill="none" stroke="currentColor" strokeWidth={2}
          viewBox="0 0 24 24" width={13} height={13}
          className={`flex-shrink-0 transition-transform duration-200 opacity-50`}
          style={{ transform: open ? 'rotate(180deg)' : 'none' }}
          aria-hidden
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5" />
        </svg>
        )}
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1 z-50 w-full min-w-[220px] rounded-xl border border-border bg-background shadow-xl overflow-hidden py-1">
          <div className="px-3 py-1.5 text-xs font-medium text-muted-foreground">
            Çalışma Alanları
          </div>
          {workspaces.map(ws => (
            <button
              key={ws.id}
              type="button"
              onClick={() => handleSelect(ws.id)}
              className={[
                'w-full flex items-center gap-2 px-3 py-2 text-sm text-left transition-colors',
                ws.id === activeId ? 'bg-muted text-foreground font-medium' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              ].join(' ')}
            >
              <span className="flex-1 min-w-0 truncate">{ws.name}</span>
              {sharing.readOnly.includes(ws.id) && <ReadOnlyBadge />}
              {(sharing.owned.includes(ws.id) || sharing.member.includes(ws.id)) && (
                <span className="flex-shrink-0 text-xs" title={sharing.member.includes(ws.id) ? 'Seninle paylaşılan alan' : 'Paylaştığın alan'} aria-label="Paylaşılan alan">👥</span>
              )}
              {ws.id === activeId && (
                <svg fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" width={14} height={14} className="flex-shrink-0" aria-hidden>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                </svg>
              )}
            </button>
          ))}

          {showAll && (
            <div className="border-t border-border mt-1 pt-1">
              <button
                type="button"
                onClick={() => handleSelect(ALL_WORKSPACES)}
                className={[
                  'w-full flex items-center gap-2 px-3 py-2 text-sm text-left transition-colors',
                  allActive ? 'bg-muted text-foreground font-medium' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                ].join(' ')}
              >
                <span className="flex-1 min-w-0">
                  <span className="block truncate">Tüm alanlar</span>
                  <span className="block text-xs text-muted-foreground font-normal">Birleşik rapor · salt okunur</span>
                </span>
                {allActive && (
                  <svg fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" width={14} height={14} className="flex-shrink-0" aria-hidden>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                  </svg>
                )}
              </button>
            </div>
          )}

          {error && (
            <p role="alert" className="px-3 py-1.5 text-xs text-destructive">{error}</p>
          )}

          <div className="border-t border-border mt-1 pt-1">
            {creating ? (
              <form onSubmit={handleCreate} className="px-3 py-1.5 flex items-center gap-1.5">
                <Input
                  autoFocus
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="Alan adı"
                  className="h-8 text-sm"
                />
                <button
                  type="submit"
                  className="h-8 px-2.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold disabled:opacity-50"
                  disabled={!name.trim() || switching}
                >
                  Ekle
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="w-full flex items-center gap-2 px-3 py-2 text-sm text-primary hover:bg-muted transition-colors"
              >
                <svg fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" width={14} height={14} className="flex-shrink-0" aria-hidden>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                </svg>
                Yeni Çalışma Alanı
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
