'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { IC } from '@/components/layout/sidebar/icons'
import { SettingRow } from './SettingRow'
import { Input } from '@/components/ui/Input'
import { useWorkspaceStore } from '@/store'

export function WorkspaceManager() {
  const workspaces = useWorkspaceStore(s => s.workspaces)
  const activeId    = useWorkspaceStore(s => s.activeId)
  const setActive    = useWorkspaceStore(s => s.setActive)
  const add          = useWorkspaceStore(s => s.add)
  const rename        = useWorkspaceStore(s => s.rename)
  const sharing       = useWorkspaceStore(s => s.sharing)

  const [switchingId, setSwitchingId] = useState<string | null>(null)
  const [editingId, setEditingId]     = useState<string | null>(null)
  const [editName, setEditName]       = useState('')
  const [creating, setCreating]       = useState(false)
  const [newName, setNewName]         = useState('')
  const [creatingBusy, setCreatingBusy] = useState(false)

  async function handleSwitch(id: string) {
    if (id === activeId) return
    setSwitchingId(id)
    try {
      await setActive(id)
    } finally {
      setSwitchingId(null)
    }
  }

  function startEdit(id: string, name: string) {
    setEditingId(id)
    setEditName(name)
  }

  async function handleRename(e: React.FormEvent) {
    e.preventDefault()
    if (!editingId) return
    const trimmed = editName.trim()
    if (trimmed) await rename(editingId, trimmed)
    setEditingId(null)
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = newName.trim()
    if (!trimmed) return
    setCreatingBusy(true)
    try {
      const ws = await add(trimmed)
      await setActive(ws.id)
    } finally {
      setCreatingBusy(false)
      setCreating(false)
      setNewName('')
    }
  }

  return (
    <>
      {workspaces.map(ws => {
        const active = ws.id === activeId
        const isMember = sharing.member.includes(ws.id)
        const shared = isMember || sharing.owned.includes(ws.id)
        return (
          <SettingRow
            key={ws.id}
            icon={IC.folder}
            iconTone={active ? 'ok' : undefined}
            title={ws.name}
            short={active
              ? 'Şu an kullandığın alan'
              : isMember ? 'Seninle paylaşılan alan' : 'Üstteki alan seçiciden de geçebilirsin'}
            value={active ? 'Etkin' : shared ? (isMember ? 'Paylaşılan' : 'Paylaşılıyor') : undefined}
            tone={active ? 'ok' : 'off'}
            action={editingId !== ws.id && (
              <>
                {/* Paylaşılan alanı yalnız sahibi yeniden adlandırabilir (0021) —
                    üyenin yazması sunucuda reddedilir ve kuyrukta takılırdı */}
                {!isMember && (
                  <Button size="sm" variant="secondary" className="rounded-xl" onClick={() => startEdit(ws.id, ws.name)}>
                    Yeniden Adlandır
                  </Button>
                )}
                {!active && (
                  <Button size="sm" className="rounded-xl" onClick={() => handleSwitch(ws.id)} loading={switchingId === ws.id}>
                    Kullan
                  </Button>
                )}
              </>
            )}
          >
            {editingId === ws.id && (
              <form onSubmit={handleRename} className="flex items-center gap-2 max-w-md">
                <Input
                  autoFocus
                  aria-label="Alan adı"
                  value={editName}
                  onChange={e => setEditName(e.target.value)}
                  className="h-9 text-sm"
                />
                <Button type="submit" size="sm" className="rounded-xl h-9 px-3">Kaydet</Button>
                <Button type="button" size="sm" variant="secondary" className="rounded-xl h-9 px-3" onClick={() => setEditingId(null)}>
                  İptal
                </Button>
              </form>
            )}
          </SettingRow>
        )
      })}

      <SettingRow
        icon={IC.plus}
        title="Yeni çalışma alanı"
        short="Örneğin iş harcamalarını ayrı tut"
        long="Her alanın hesapları, işlemleri ve bütçeleri ayrıdır. Üstteki alan seçiciden alanlar arasında geçiş yaparsın."
        action={!creating && (
          <Button size="sm" variant="secondary" className="rounded-xl" onClick={() => setCreating(true)}>
            + Yeni Çalışma Alanı
          </Button>
        )}
      >
        {creating && (
          <form onSubmit={handleCreate} className="flex items-center gap-2 max-w-md">
            <Input
              autoFocus
              aria-label="Yeni alanın adı"
              value={newName}
              onChange={e => setNewName(e.target.value)}
              placeholder="Alan adı (ör. Şirket Bütçesi)"
              className="h-9 text-sm flex-1"
            />
            <Button type="submit" size="sm" className="rounded-xl h-9 px-4" loading={creatingBusy} disabled={!newName.trim()}>
              Ekle
            </Button>
            <Button type="button" size="sm" variant="secondary" className="rounded-xl h-9 px-4" onClick={() => { setCreating(false); setNewName('') }}>
              İptal
            </Button>
          </form>
        )}
      </SettingRow>
    </>
  )
}
