'use client'

import { create } from 'zustand'
import { db } from '@/lib/db'
import { isLive } from '@/lib/sync/tombstone'
import { localUpsert, localPatch, reconcilingPull, lastPullWasAuthoritative, purgeWorkspacesLocal, dropReadOnlyPending, isLocalOnlyPull } from '@/lib/sync/engine'
import {
  getPersistedActiveWorkspaceId, setActiveWorkspaceId, setDefaultWorkspaceId,
  getMemberWorkspaceIds, setMemberWorkspaceIds, getReadOnlyWorkspaceIds, setReadOnlyWorkspaceIds,
  ALL_WORKSPACES, setWorkspaceOrder,
} from '@/lib/workspace-context'
import { readOnlyWorkspaceIdsOf } from '@/lib/workspace-permissions'
import { fetchMyMemberships, memberWorkspaceIdsOf, removeMember } from '@/lib/sharing'
import { useSyncStatusStore } from '@/store/sync-status.store'
import { supabase } from '@/lib/supabase'
import { reloadAllStores, resetDataStores } from '@/lib/reload-stores'
import type { Workspace } from '@/types'

/** Paylaşım durumu (0021). owned: paylaştığım alanlar; member: üyesi olduklarım;
 *  readOnly: member'ın salt okuma (viewer, 0028) olanları. */
export interface SharingState {
  available: boolean
  owned: string[]
  member: string[]
  readOnly: string[]
}

interface WorkspaceState {
  workspaces: Workspace[]
  activeId: string | null
  /** "Tüm alanlar"a geçmeden önce açık olan alan — birleşik görünümden
   *  "… alanına dön" düğmesi buraya döner (yoksa varsayılan alana). */
  lastSingleId: string | null
  ready: boolean
  sharing: SharingState
  /** Üyelikleri buluttan tazeler; erişimi kalkan alanların yerel verisini siler. */
  syncSharing: () => Promise<void>
  /** Üyesi olduğum alandan ayrılır. */
  leave: (id: string) => Promise<void>
  load: () => Promise<void>
  add: (name: string) => Promise<Workspace>
  rename: (id: string, name: string) => Promise<void>
  setActive: (id: string) => Promise<void>
}

function sortWorkspaces(list: Workspace[]): Workspace[] {
  return [...list].sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1
    return a.createdAt.localeCompare(b.createdAt)
  })
}

/** Aktif alan salt okuma mı (0028)? Yalnız arayüz ipucu — asıl kilit
 *  yerel yazma katmanında (sync/engine) ve sunucuda. */
export function selectActiveReadOnly(s: Pick<WorkspaceState, 'activeId' | 'sharing'>): boolean {
  return s.activeId === ALL_WORKSPACES || (s.activeId !== null && s.sharing.readOnly.includes(s.activeId))
}

/** "Tüm alanlar" (birleşik, salt okunur görünüm) seçili mi? */
export function selectAllWorkspaces(s: Pick<WorkspaceState, 'activeId'>): boolean {
  return s.activeId === ALL_WORKSPACES
}

export const useWorkspaceStore = create<WorkspaceState>()((set, get) => ({
  workspaces: [],
  activeId: null,
  lastSingleId: null,
  ready: false,
  sharing: { available: false, owned: [], member: getMemberWorkspaceIds(), readOnly: getReadOnlyWorkspaceIds() },

  syncSharing: async () => {
    const m = await fetchMyMemberships()
    if (!m.complete) {
      // Çevrimdışı / hata: bilinen üyeliklerle devam — hiçbir şey silinmez
      set(s => ({ sharing: { ...s.sharing, available: m.available, member: getMemberWorkspaceIds(), readOnly: getReadOnlyWorkspaceIds() } }))
      return
    }
    const next = memberWorkspaceIdsOf(m.mine)
    const readOnly = readOnlyWorkspaceIdsOf(m.mine)
    const revoked = getMemberWorkspaceIds().filter(id => !next.includes(id))
    if (revoked.length) {
      const names = get().workspaces.filter(w => revoked.includes(w.id)).map(w => w.name)
      await purgeWorkspacesLocal(revoked)
      useSyncStatusStore.getState().notify(
        `${names.length ? names.join(', ') : 'Paylaşılan bir alan'} artık seninle paylaşılmıyor; bu cihazdaki kopyası kaldırıldı.`,
      )
    }
    setMemberWorkspaceIds(next)
    // Salt okuma kümesi yerel yazma kilidinden (engine) ÖNCE güncellenir;
    // salt okumaya düşen alanın kuyrukta kalmış yazmaları sunucuda kalıcı
    // reddedileceği için düşürülür (bkz. dropReadOnlyPending).
    setReadOnlyWorkspaceIds(readOnly)
    const dropped = await dropReadOnlyPending(readOnly)
    if (dropped > 0) {
      useSyncStatusStore.getState().notify(
        `${dropped} bekleyen değişiklik gönderilmedi: alan artık seninle salt okuma olarak paylaşılıyor.`,
      )
    }
    set({
      sharing: {
        available: true,
        owned: m.mine.filter(x => x.role === 'owner').map(x => x.workspace_id),
        member: next,
        readOnly,
      },
    })
  },

  leave: async (id) => {
    const { data } = await supabase.auth.getSession()
    const uid = data.session?.user.id
    if (!uid) throw new Error('Oturum yok.')
    await removeMember(id, uid)
    await get().syncSharing()
    await get().load()
    await reloadAllStores()
  },

  load: async () => {
    // Üyelikler ÖNCE: çekiş filtresi (engine) paylaşılan alanları bunlardan bilir.
    // Yerel-önce açılış turunda buluta gidilmez; bilinen üyeliklerle devam.
    if (!isLocalOnlyPull()) await get().syncSharing()

    let rows: Workspace[]
    try {
      rows = await reconcilingPull<Workspace>('workspaces')
    } catch (err) {
      console.error('[workspace:load]', err)
      rows = (await db.workspaces.toArray()).filter(isLive)
    }

    // Boş sonuç yalnız çekiş YETKİLİYSE "hiç alan yok" demektir. Eksik bir
    // çekişte (ağ hatası + çıkış sonrası boş Dexie) varsayılan oluşturmak,
    // buluttaki "Genel"in yanına ikinci bir isDefault alan ekliyordu. Bu durumda
    // alan çözülmeden devam edilir: aktif/varsayılan null kalır, yeni kayıtlar
    // workspaceId'siz (= varsayılan alana ait) yazılır; sonraki açılışta düzelir.
    if (rows.length === 0 && !lastPullWasAuthoritative('workspaces')) {
      set({ workspaces: [], activeId: null, ready: true })
      return
    }

    // İlk çalıştırma: hiç çalışma alanı yoksa bir varsayılan oluştur
    // (categories.store.ts'teki initDefaults() ile aynı desen).
    if (rows.length === 0) {
      const def: Workspace = {
        id: crypto.randomUUID(),
        name: 'Genel',
        isDefault: true,
        createdAt: new Date().toISOString(),
      }
      await localUpsert('workspaces', def)
      rows = [def]
    }

    const defaultWs = rows.find(w => w.isDefault) ?? rows[0]
    setDefaultWorkspaceId(defaultWs.id)

    // Sekmenin KENDİ seçimi önce (hâlâ geçerliyse). Tarayıcı belleğindeki kayıt
    // sekmeler arasında ortaktır: başka sekme alan değiştirdiyse, bu sekmede
    // canlı eşitlemenin tetiklediği yeniden yükleme aktif alanı sessizce o
    // alana çeviriyor, açık formdan kaydedilen işlem yanlış alana yazılıyordu
    // (veri denetimi #6). Tarayıcı belleği yalnız ilk açılışta kullanılır.
    // "Tüm alanlar" yalnız birden çok alan varken geçerlidir (tek alan
    // kalırsa birleşik görünümün anlamı yok, o alana dönülür).
    const current = get().activeId
    const persisted = getPersistedActiveWorkspaceId()
    const valid = (id: string | null) =>
      !!id && (id === ALL_WORKSPACES ? rows.length > 1 : rows.some(w => w.id === id))
    const activeId = valid(current)
      ? current!
      : valid(persisted) ? persisted! : defaultWs.id
    setActiveWorkspaceId(activeId)

    const sorted = sortWorkspaces(rows)
    setWorkspaceOrder(sorted.map(w => w.id))
    set({ workspaces: sorted, activeId, ready: true })
  },

  add: async (name) => {
    const ws: Workspace = {
      id: crypto.randomUUID(),
      name,
      isDefault: false,
      createdAt: new Date().toISOString(),
    }
    await localUpsert('workspaces', ws)
    set(s => ({ workspaces: sortWorkspaces([...s.workspaces, ws]) }))
    return ws
  },

  rename: async (id, name) => {
    await localPatch('workspaces', id, { name })
    set(s => ({
      workspaces: s.workspaces.map(w => w.id === id ? { ...w, name } : w),
    }))
  },

  setActive: async (id) => {
    const prev = get().activeId
    if (id === prev) return
    setActiveWorkspaceId(id)
    set({ activeId: id, ...(id === ALL_WORKSPACES && prev ? { lastSingleId: prev } : {}) })
    // Eski alanın verisi ekranda kalmasın: önce "yükleniyor" hâline dön,
    // sayfalar ilk açılıştaki iskeletleri göstersin.
    resetDataStores()
    await reloadAllStores()
  },
}))
