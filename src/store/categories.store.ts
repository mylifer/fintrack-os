'use client'

import { create } from 'zustand'
import { db } from '@/lib/db'
import { isLive } from '@/lib/sync/tombstone'
import { localUpsert, localBulkUpsert, localPatch, reconcilingPull, lastPullWasAuthoritative } from '@/lib/sync/engine'
import { maintenanceWritesAllowed, rowInActiveWorkspace } from '@/lib/workspace-context'
import type { Category, CategoryScope, DefaultCategoryDef } from '@/types'
import { DEFAULT_CATEGORIES } from '@/types'
// One-time icon migration map (emoji / Lucide PascalCase / noto: → Tabler kebab).
// Shared with the Dexie v6 upgrade — single source of truth in lib/legacy-icon-map.
// Run every load() so Supabase is always corrected on fetch, regardless of
// whether prior async Supabase writes succeeded.
import { NOTO_TO_TABLER, LEGACY_COLOR } from '@/lib/legacy-icon-map'
import { compareCategoriesByName } from '@/lib/utils/categories'
import { autoIconPatch } from '@/lib/category-icon-suggest'
import { recolorPatch } from '@/lib/category-recolor'
import { getActiveWorkspaceId, getDefaultWorkspaceId, getWorkspaceOrder, isAllWorkspaces } from '@/lib/workspace-context'
import { mergeCategoriesByName } from '@/lib/all-workspaces'
import { useUndoStore, type RemoveOptions } from './undo.store'

function applyIconMigration(raw: Category[]): { categories: Category[]; dirty: Category[] } {
  const dirty: Category[] = []
  const categories = raw.map(c => {
    const m = NOTO_TO_TABLER[c.icon]
    if (!m) return c
    const patched = { ...c, icon: m.icon, ...(c.color === LEGACY_COLOR && { color: m.color }) }
    dirty.push(patched)
    return patched
  })
  return { categories, dirty }
}

/* ── Tek seferlik otomatik ikon/renk ataması ──────────────────────────────
   Var olan kullanıcı kategorilerini lib/category-icon-suggest ile adlarına
   göre yeniden ikonlar/renklendirir (kural: autoIconPatch). Sonuç bir
   "Geri al" bildirimiyle gösterilir; elle seçilmiş bir ikon ezildiyse tek
   dokunuşla eski haline döner.

   Sistem kategorilerine DOKUNULMAZ: onlar zaten DEFAULT_CATEGORIES'ten
   initDefaults() Faz 3 tarafından her açılışta senkronlanıyor, buradaki bir
   değişiklik bir sonraki yüklemede geri alınırdı.

   Çalışma alanı başına bir kez çalışır: aksi halde kullanıcının sonradan
   değiştirdiği bir seçim her açılışta yeniden ezilirdi. Yalnızca YETKİLİ bir
   çekişten sonra çalışır ve ancak o zaman "bitti" işaretlenir — yeni bir
   cihazda bulut henüz gelmemişken boş yerel küme üzerinde koşup kendini
   tamamlanmış saymasın (initDefaults ile aynı koruma). Bayrak localStorage'da;
   lib/auth.ts'teki clearLocalData() çıkışta temizliyor.

   v1 yalnızca yer tutucu ikonlu kategorilere dokunuyordu ve pratikte hiçbir
   şey değiştirmedi; kural genişletildiği için anahtar v2'ye çıktı. */
const AUTO_ICON_KEY = 'fintrack.categoryAutoIcon.v2'

/* ── Tek seferlik anlamsal renk düzeni ────────────────────────────────────
   lib/category-recolor'daki haritayı (varsayılan listede OLMAYAN kategoriler)
   uygular; sistem kategorileri zaten Faz 3'te DEFAULT_CATEGORIES'ten boyanır.
   Otomatik ikon geçişiyle aynı sözleşme (çalışma alanı başına bir kez, yalnız
   yetkili çekişten sonra, "Geri al" bildirimiyle). İkon geçişinden SONRA
   koşar: o anahtar kelimeye göre renk yazabilir, son sözü bu harita söyler. */
const RECOLOR_KEY = 'fintrack.categoryRecolor.v1'

function passFlagKey(key: string): string {
  return `${key}:${getActiveWorkspaceId() ?? 'default'}`
}

function passDone(key: string): boolean {
  if (typeof window === 'undefined') return true
  try {
    return localStorage.getItem(passFlagKey(key)) === '1'
  } catch {
    return true   // storage kapalıysa geçişi hiç denemeyiz (tekrar tekrar yazmasın)
  }
}

function markPassDone(key: string): void {
  try {
    localStorage.setItem(passFlagKey(key), '1')
  } catch { /* storage kapalı */ }
}

interface PassUpdate {
  id: string
  patch: Partial<Category>
  /** Geri alma için yamadan önceki değerler. */
  prev: Partial<Pick<Category, 'icon' | 'color'>>
}

async function runAutoIconPass(categories: Category[]): Promise<PassUpdate[]> {
  const updates: PassUpdate[] = []
  for (const cat of categories) {
    if (cat.isSystem) continue
    const patch = autoIconPatch(cat)
    if (!patch) continue
    await localPatch('categories', cat.id, patch as Record<string, unknown>)
    updates.push({ id: cat.id, patch, prev: { icon: cat.icon, color: cat.color } })
  }
  markPassDone(AUTO_ICON_KEY)
  return updates
}

async function runRecolorPass(categories: Category[]): Promise<PassUpdate[]> {
  const updates: PassUpdate[] = []
  for (const cat of categories) {
    const patch = recolorPatch(cat)
    if (!patch) continue
    await localPatch('categories', cat.id, patch)
    updates.push({ id: cat.id, patch, prev: { color: cat.color } })
  }
  markPassDone(RECOLOR_KEY)
  return updates
}

interface CategoryState {
  categories: Category[]
  loading: boolean
  ready: boolean
  load: () => Promise<void>
  initDefaults: () => Promise<void>
  add: (cat: Category) => Promise<void>
  update: (id: string, patch: Partial<Category>) => Promise<void>
  remove: (id: string, opts?: RemoveOptions) => Promise<void>
  restore: (id: string) => Promise<void>
  getByScope: (scope: CategoryScope) => Category[]
  getById: (id: string) => Category | undefined
}

/* "Tüm alanlar" birleşik görünümünde aynı adlı kategoriler birleşir (bkz.
   lib/all-workspaces). Birleşen kategorilerin kimlikleri kalan kategoriye
   yönlendirilir; işlem ve tekrarlayan store'ları yüklenirken bu eşlemeyi
   uygular. Tek alan görünümünde eşleme boştur. */
let categoryAlias: ReadonlyMap<string, string> = new Map()
export function getCategoryAlias(): ReadonlyMap<string, string> {
  return categoryAlias
}

function viewCategories(rows: Category[]): Category[] {
  if (!isAllWorkspaces()) { categoryAlias = new Map(); return rows }
  const merged = mergeCategoriesByName(rows, getWorkspaceOrder(), getDefaultWorkspaceId())
  categoryAlias = merged.alias
  return merged.categories
}

export const useCategoryStore = create<CategoryState>()((set, get) => ({
  categories: [],
  loading: false,
  ready: false,

  load: async () => {
    set({ loading: true })
    try {
      const rows = viewCategories(await reconcilingPull<Category>('categories'))
      const { categories, dirty } = applyIconMigration(rows.sort(compareCategoriesByName))
      set({ categories, loading: false, ready: true })
      // Persist migrated icons durably (Dexie + outbox). Salt okuma alanında
      // (0028) bakım yazması denenmez — göç yalnız bellekte görünür.
      for (const cat of maintenanceWritesAllowed() ? dirty : []) {
        await localPatch('categories', cat.id, { icon: cat.icon, color: cat.color })
      }
    } catch (err) {
      console.error('[categories:load]', err)
      const raw = viewCategories((await db.categories.toArray()).filter(isLive).filter(rowInActiveWorkspace) as Category[])
      const { categories } = applyIconMigration(raw.sort(compareCategoriesByName))
      set({ categories, loading: false, ready: true })
    }

    // Tek seferlik geçişler — yalnızca yetkili bir çekişten sonra (bkz.
    // AUTO_ICON_KEY / RECOLOR_KEY açıklamaları). Yazmalar outbox üzerinden kalıcı.
    if (!lastPullWasAuthoritative('categories') || !maintenanceWritesAllowed()) return

    const announce = (updates: PassUpdate[], label: string) => {
      if (updates.length === 0) return
      const applyEach = (pick: (u: PassUpdate) => Partial<Category>) =>
        set(s => ({
          categories: s.categories.map(c => {
            const u = updates.find(x => x.id === c.id)
            return u ? { ...c, ...pick(u) } : c
          }),
        }))
      applyEach(u => u.patch)
      useUndoStore.getState().pushUndo(
        label,
        async () => {
          for (const u of updates) {
            await localPatch('categories', u.id, u.prev as Record<string, unknown>)
          }
          applyEach(u => u.prev)
        },
        20_000,
      )
    }

    if (!passDone(AUTO_ICON_KEY)) {
      const updates = await runAutoIconPass(get().categories)
      announce(updates, `${updates.length} kategorinin simgesi ve rengi adına göre güncellendi`)
    }
    if (!passDone(RECOLOR_KEY)) {
      const updates = await runRecolorPass(get().categories)
      announce(updates, `${updates.length} kategorinin rengi yeni renk düzenine göre güncellendi`)
    }
  },

  initDefaults: async () => {
    // Yetkisiz (başarısız/eksik) bir çekişten sonra yerel boşluk "kategori yok"
    // demek değildir — varsayılanları eklemek, bulut kategorileri gelince hepsini
    // ÇİFTLİYORDU. Bir sonraki başarılı yüklemede zaten yeniden çalışır.
    // Salt okuma alanına (0028) varsayılan kategori yazılmaz
    if (!lastPullWasAuthoritative('categories') || !maintenanceWritesAllowed()) return

    // Sadece AKTİF çalışma alanının kategorileri sayılır — aksi halde başka
    // bir çalışma alanında zaten var olan bir isim burada da "var" sayılıp
    // yeni (boş) çalışma alanına hiç varsayılan kategori eklenmezdi.
    const existing = (await db.categories.toArray()).filter(rowInActiveWorkspace)
    const byName   = new Map(existing.map(c => [c.name, c.id]))

    // Phase 1: üst kategoriler — _parentName olmayanlar
    const nameToId = new Map<string, string>(byName)
    const toInsert: Category[] = []

    for (const def of DEFAULT_CATEGORIES.filter((d: DefaultCategoryDef) => !d._parentName)) {
      if (byName.has(def.name)) continue
      const id = crypto.randomUUID()
      nameToId.set(def.name, id)
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { _parentName, ...cat } = def
      toInsert.push({ ...cat, id, isArchived: false })
    }

    // Phase 2: alt kategoriler — _parentName olanlar
    for (const def of DEFAULT_CATEGORIES.filter((d: DefaultCategoryDef) => !!d._parentName)) {
      if (byName.has(def.name)) continue
      const parentId = nameToId.get(def._parentName!)
      const id = crypto.randomUUID()
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { _parentName, ...cat } = def
      toInsert.push({ ...cat, id, isArchived: false, ...(parentId && { parentId }) })
    }

    if (toInsert.length > 0) {
      await localBulkUpsert('categories', toInsert)
      set(s => ({
        categories: [...s.categories, ...toInsert].sort(compareCategoriesByName),
      }))
    }

    // Phase 3: icon sync for ALL system categories.
    // Pass A — name match: update categories whose name is in current DEFAULT_CATEGORIES.
    // Pass B — format detect: update any remaining system category whose icon is still a
    //          legacy format (emoji, Lucide PascalCase, noto:) using NOTO_TO_TABLER map.
    const defByName = new Map(
      DEFAULT_CATEGORIES.map(d => [d.name, { icon: d.icon, color: d.color }])
    )

    const isLegacyIcon = (icon: string) =>
      icon in NOTO_TO_TABLER ||          // known legacy format
      icon.includes(':') ||              // noto: / iconify
      /^[A-Z]/.test(icon) ||            // Lucide PascalCase
      !/^[a-z]/.test(icon)              // emoji or any non-kebab start

    const toSync = existing.filter(c => {
      if (!c.isSystem) return false
      const def = defByName.get(c.name)
      if (def) return c.icon !== def.icon || c.color !== def.color  // Pass A
      return isLegacyIcon(c.icon)                                    // Pass B
    })

    if (toSync.length > 0) {
      const updates: Array<{ id: string; patch: Partial<Category> }> = []
      for (const cat of toSync) {
        const def = defByName.get(cat.name)
        let patch: Partial<Category>
        if (def) {
          patch = { icon: def.icon, color: def.color }
        } else {
          const m = NOTO_TO_TABLER[cat.icon]
          patch = m
            ? { icon: m.icon }
            : { icon: 'package' }  // last-resort fallback for unknown icons
        }
        await localPatch('categories', cat.id, patch as Record<string, unknown>)
        updates.push({ id: cat.id, patch })
      }
      set(s => ({
        categories: s.categories.map(c => {
          if (!c.isSystem) return c
          const u = updates.find(x => x.id === c.id)
          return u ? { ...c, ...u.patch } : c
        }),
      }))
    }
  },

  add: async (cat) => {
    const entry: Category = { ...cat, isArchived: false }
    await localUpsert('categories', entry)
    set(s => ({ categories: [...s.categories, entry].sort(compareCategoriesByName) }))
  },

  update: async (id, patch) => {
    await localPatch('categories', id, patch as Record<string, unknown>)
    set(s => ({
      categories: s.categories.map(c => c.id === id ? { ...c, ...patch } : c),
    }))
  },

  remove: async (id, opts) => {
    const cat = get().categories.find(c => c.id === id)
    if (cat?.isSystem) return

    // Categories use archive (isArchived), not tombstones — still durable via outbox.
    await localPatch('categories', id, { isArchived: true })
    set(s => ({
      categories: s.categories.map(c => c.id === id ? { ...c, isArchived: true } : c),
    }))

    if (cat && opts?.undoable !== false) {
      useUndoStore.getState().pushUndo('Kategori arşivlendi', async () => {
        await get().restore(id)
      })
    }
  },

  restore: async (id) => {
    await localPatch('categories', id, { isArchived: false })
    set(s => ({
      categories: s.categories.map(c => c.id === id ? { ...c, isArchived: false } : c),
    }))
  },

  getByScope: (scope) => {
    return get().categories.filter(c => c.scope === scope && !c.isArchived)
  },

  getById: (id) => get().categories.find(c => c.id === id),
}))
