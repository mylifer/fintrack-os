'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { IC } from '@/components/layout/sidebar/icons'
import { SettingRow } from './SettingRow'
import { Input } from '@/components/ui/Input'
import { useWorkspaceStore } from '@/store'
import {
  createInviteLink, listMembers, removeMember, revokePendingInvites, setMemberRole,
  type AssignableRole, type Membership,
} from '@/lib/sharing'
import { ROLE_LABELS } from '@/lib/workspace-permissions'
import { ReadOnlyBadge } from './ReadOnlyBadge'
import type { Workspace } from '@/types'

/* Aile paylaşımı (0021): varsayılan olmayan bir alan eşle paylaşılır —
   eşin kendi hesabıyla davet bağlantısını açar, ikiniz de aynı hesapları,
   işlemleri ve bütçeleri görür. Rol davette seçilir (0028): düzenleyebilir
   ya da salt okuma; sahip sonradan değiştirebilir. */

const ROLE_OPTIONS: AssignableRole[] = ['editor', 'viewer']


export function SharingSettings() {
  const workspaces = useWorkspaceStore(s => s.workspaces)
  const sharing    = useWorkspaceStore(s => s.sharing)
  const syncSharing = useWorkspaceStore(s => s.syncSharing)
  const add        = useWorkspaceStore(s => s.add)

  const member = workspaces.filter(w => sharing.member.includes(w.id))
  const readOnly = sharing.readOnly
  const own    = workspaces.filter(w => !w.isDefault && !sharing.member.includes(w.id))

  const [newName, setNewName] = useState('Aile')
  const [creating, setCreating] = useState(false)

  const long = <>
    Bir çalışma alanını eşinle paylaş: davet bağlantısını kendi hesabıyla açtığında ikiniz de o alandaki
    hesapları, işlemleri ve bütçeleri görürsünüz. Davette rol seç: <strong>düzenleyebilir</strong> ya da
    yalnız görebilen <strong>salt okuma</strong>. Varsayılan &quot;Genel&quot; alan paylaşılamaz; aile için
    ayrı bir alan kullan.
  </>

  if (!sharing.available) {
    return (
      <SettingRow
        id="ayar-aile-paylasimi"
        icon={IC.family}
        title="Aile paylaşımı"
        short="Paylaşım için sunucu tarafı hazır değil (0021 migration uygulanmamış)."
      />
    )
  }

  async function createShared(e: React.FormEvent) {
    e.preventDefault()
    const name = newName.trim()
    if (!name) return
    setCreating(true)
    try { await add(name) } finally { setCreating(false) }
  }

  return (
    <>
      {own.length === 0 ? (
        <SettingRow
          id="ayar-aile-paylasimi"
          icon={IC.family}
          title="Aile paylaşımı"
          short="Bir alanı eşinle paylaş"
          long={long}
          value="Paylaşım yok"
        >
          <form onSubmit={createShared} className="flex items-end gap-2 max-w-md">
            <Input label="Paylaşılacak alanın adı" value={newName} onChange={e => setNewName(e.target.value)} className="h-9" />
            <Button type="submit" size="sm" loading={creating} className="rounded-xl h-9 px-3">Alan oluştur</Button>
          </form>
        </SettingRow>
      ) : (
        own.map((ws, i) => (
          <OwnedWorkspace key={ws.id} id={i === 0 ? 'ayar-aile-paylasimi' : undefined} long={long}
            ws={ws} shared={sharing.owned.includes(ws.id)} onChanged={syncSharing} />
        ))
      )}

      {member.map(ws => <MemberWorkspace key={ws.id} ws={ws} readOnly={readOnly.includes(ws.id)} />)}
    </>
  )
}

function OwnedWorkspace({ id, long, ws, shared, onChanged }: {
  id?: string
  long: React.ReactNode
  ws: Workspace
  shared: boolean
  onChanged: () => Promise<void>
}) {
  const [members, setMembers] = useState<Membership[] | null>(null)
  const [link, setLink]       = useState('')
  const [copied, setCopied]   = useState(false)
  const [busy, setBusy]       = useState<string | null>(null)
  const [error, setError]     = useState('')
  const [inviteRole, setInviteRole] = useState<AssignableRole>('editor')

  const refresh = useCallback(async () => {
    try { setMembers(await listMembers(ws.id)) } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
  }, [ws.id])

  useEffect(() => {
    // Paylaşılmamış alanın üyesi yoktur; sorguya gerek yok
    if (!shared) return
    let alive = true
    listMembers(ws.id).then(
      m => { if (alive) setMembers(m) },
      err => { if (alive) setError(err instanceof Error ? err.message : String(err)) },
    )
    return () => { alive = false }
  }, [shared, ws.id])

  async function invite() {
    setBusy('invite'); setError(''); setCopied(false)
    try {
      setLink(await createInviteLink(ws.id, window.location.origin, inviteRole))
      if (!shared) await onChanged()   // ilk davet sahip üyeliğini açar
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(link); setCopied(true) } catch { /* kullanıcı elle kopyalar */ }
  }

  async function revoke() {
    setBusy('revoke'); setError('')
    try { await revokePendingInvites(ws.id); setLink(''); setCopied(false) }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(null) }
  }

  async function remove(m: Membership) {
    if (!window.confirm(`${m.email ?? 'Bu üye'} alandan çıkarılsın mı? Alanın verisine erişimi kalkar.`)) return
    setBusy(m.user_id); setError('')
    try {
      // Bekleyen davetler de gider: çıkarılan kişi eski bağlantıyla geri dönemesin
      await revokePendingInvites(ws.id)
      setLink(''); setCopied(false)
      await removeMember(ws.id, m.user_id)
      await refresh()
    }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(null) }
  }

  async function changeRole(m: Membership, role: AssignableRole) {
    if (role === m.role) return
    setBusy(m.user_id); setError('')
    try { await setMemberRole(ws.id, m.user_id, role); await refresh() }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(null) }
  }

  const others = (members ?? []).filter(m => m.role !== 'owner')

  return (
    <SettingRow
      id={id}
      icon={IC.family}
      iconTone={shared ? 'ok' : undefined}
      title={`Aile paylaşımı · ${ws.name}`}
      short={shared
        ? (others.length > 0 ? `${others.length} kişiyle paylaşılıyor` : 'Davet bekleniyor')
        : 'Eşine davet bağlantısı gönder'}
      long={long}
      value={shared ? 'Paylaşılıyor' : undefined}
      tone="ok"
      action={
        <>
          <select
            aria-label="Davet edilen kişinin yetkisi"
            value={inviteRole}
            onChange={e => setInviteRole(e.target.value as AssignableRole)}
            disabled={!!busy}
            className="h-9 rounded-xl border border-border bg-background px-2 text-xs"
          >
            {ROLE_OPTIONS.map(r => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </select>
          <Button size="sm" variant="secondary" className="rounded-xl" loading={busy === 'invite'} onClick={invite}>
            Davet bağlantısı oluştur
          </Button>
        </>
      }
    >
      {(link || others.length > 0 || error) && (
        <div className="flex flex-col gap-2">
          {link && (
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <input readOnly value={link} aria-label="Davet bağlantısı" onFocus={e => e.currentTarget.select()}
                  className="flex-1 min-w-40 h-8 rounded-lg border border-border bg-background px-2 text-xs font-mono" />
                <Button size="sm" className="rounded-lg h-8 px-3" onClick={copy}>{copied ? 'Kopyalandı' : 'Kopyala'}</Button>
                <Button size="sm" variant="secondary" className="rounded-lg h-8 px-3" loading={busy === 'revoke'} disabled={!!busy && busy !== 'revoke'} onClick={revoke}>
                  Bağlantıyı iptal et
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Tek kullanımlık, 7 gün geçerli; yeni bağlantı oluşturunca öncekiler geçersiz olur. Bağlantıyı yalnız eşine gönder: açan kişi bu alanın tüm verisini görür
                ({inviteRole === 'viewer' ? 'salt okuma: değiştiremez' : 'düzenleyebilir'}).
                Eşin önce kendi FinTrack hesabını açmalı.
              </p>
            </div>
          )}

          {others.length > 0 && (
            <ul className="flex flex-col gap-1">
              {others.map(m => (
                <li key={m.user_id} className="flex items-center gap-2 text-sm">
                  <span className="flex-1 min-w-0 truncate">{m.email ?? 'Üye'}</span>
                  <select
                    aria-label={`${m.email ?? 'Üye'} yetkisi`}
                    value={m.role}
                    disabled={!!busy}
                    onChange={e => changeRole(m, e.target.value as AssignableRole)}
                    className="h-7 rounded-md border border-border bg-background px-1.5 text-xs disabled:opacity-50"
                  >
                    {ROLE_OPTIONS.map(r => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                  </select>
                  <button type="button" disabled={!!busy} onClick={() => remove(m)}
                    className="text-xs text-muted-foreground hover:text-destructive disabled:opacity-50">
                    {busy === m.user_id ? 'Çıkarılıyor…' : 'Çıkar'}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
      )}
    </SettingRow>
  )
}

function MemberWorkspace({ ws, readOnly }: { ws: Workspace; readOnly: boolean }) {
  const leave = useWorkspaceStore(s => s.leave)
  const [busy, setBusy]   = useState(false)
  const [error, setError] = useState('')

  async function onLeave() {
    if (!window.confirm(`"${ws.name}" alanından ayrılınsın mı? Bu cihazdaki kopyası silinir; veri alanın sahibinde kalır.`)) return
    setBusy(true); setError('')
    try { await leave(ws.id) } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }

  return (
    <SettingRow
      icon={IC.family}
      title={ws.name}
      short="Seninle paylaşılan alan; veri alanın sahibinde"
      action={
        <>
          {readOnly && <ReadOnlyBadge />}
          <Button size="sm" variant="secondary" className="rounded-xl" loading={busy} onClick={onLeave}>Ayrıl</Button>
        </>
      }
    >
      {error && <p className="text-xs text-destructive">{error}</p>}
    </SettingRow>
  )
}
