import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { Workspace } from '@/types'

/* ────────────────────────────────────────────────────────────────────────
   workspace.store — varsayılan çalışma alanı yalnız YETKİLİ boş sonuçta doğar

   Çıkış sonrası Dexie temizdir; girişteki çekiş ağ hatasıyla yarıda kalırsa
   reconcilingPull boş yerel kümeyi döndürür. load() bunu "hiç alan yok" sanıp
   yeni bir isDefault "Genel" oluşturuyor, bağlantı gelince kullanıcının iki
   varsayılan alanı oluyordu (eski satırlar yanlış alana düşebiliyordu).
──────────────────────────────────────────────────────────────────────── */

let pulled: Workspace[] = []
let authoritative = true
const upserts: unknown[] = []

// Paylaşım (0021): üyelik sorgusu oturumsuz tamamlanmamış sayılır, hiçbir şey silinmez
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }))
vi.mock('@/lib/sync/engine', () => ({
  reconcilingPull: async () => pulled,
  lastPullWasAuthoritative: () => authoritative,
  localUpsert: async (_table: string, entity: unknown) => { upserts.push(entity) },
  localPatch: async () => {},
  dropReadOnlyPending: async () => 0,
  isLocalOnlyPull: () => false,
}))
vi.mock('@/lib/db', () => ({ db: { workspaces: { toArray: async () => [] } } }))
vi.mock('@/lib/reload-stores', () => ({ reloadAllStores: async () => {} }))

const { useWorkspaceStore } = await import('./workspace.store')
const { getDefaultWorkspaceId, setActiveWorkspaceId, setDefaultWorkspaceId } = await import('@/lib/workspace-context')

const ws = (id: string, isDefault: boolean): Workspace => ({ id, name: id, isDefault, createdAt: '2026-01-01' })

beforeEach(() => {
  pulled = []
  authoritative = true
  upserts.length = 0
  setActiveWorkspaceId(null)
  setDefaultWorkspaceId(null)
  useWorkspaceStore.setState({ workspaces: [], activeId: null, ready: false })
})

describe('workspace.store load', () => {
  it('yetkili ve boş çekişte varsayılan "Genel" alanını oluşturur', async () => {
    await useWorkspaceStore.getState().load()

    expect(upserts).toHaveLength(1)
    const { workspaces, activeId, ready } = useWorkspaceStore.getState()
    expect(workspaces.map(w => w.name)).toEqual(['Genel'])
    expect(activeId).toBe(workspaces[0].id)
    expect(ready).toBe(true)
  })

  it('YETKİSİZ boş çekişte hiçbir alan oluşturmaz', async () => {
    authoritative = false

    await useWorkspaceStore.getState().load()

    expect(upserts).toHaveLength(0)
    const { workspaces, activeId, ready } = useWorkspaceStore.getState()
    expect(workspaces).toEqual([])
    expect(activeId).toBeNull()
    expect(ready).toBe(true)
    expect(getDefaultWorkspaceId()).toBeNull()
  })

  it('yetkisiz ama yerelde alan varsa onları kullanır', async () => {
    authoritative = false
    pulled = [ws('w-def', true), ws('w-2', false)]

    await useWorkspaceStore.getState().load()

    expect(upserts).toHaveLength(0)
    expect(useWorkspaceStore.getState().activeId).toBe('w-def')
    expect(getDefaultWorkspaceId()).toBe('w-def')
  })
})

describe('workspace.store load — sekmenin aktif alanı korunur (veri denetimi #6)', () => {
  // Tarayıcı belleği (sekmeler arası ortak) — workspace-context window'a bakar
  const mem = new Map<string, string>()
  beforeEach(() => {
    mem.clear()
    vi.stubGlobal('window', {})
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v) },
      removeItem: (k: string) => { mem.delete(k) },
    })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('başka sekme tarayıcı belleğine başka alan yazsa da bu sekmenin geçerli seçimi değişmez', async () => {
    pulled = [ws('w-def', true), ws('A', false), ws('B', false)]
    useWorkspaceStore.setState({ activeId: 'A' })
    setActiveWorkspaceId('B')            // 2. sekme B'ye geçti (ortak bellek)
    await useWorkspaceStore.getState().load()
    expect(useWorkspaceStore.getState().activeId).toBe('A')
  })

  it('sekmenin seçimi artık yoksa tarayıcı belleğine, o da yoksa varsayılana düşer', async () => {
    pulled = [ws('w-def', true), ws('B', false)]
    useWorkspaceStore.setState({ activeId: 'silinen' })
    setActiveWorkspaceId('B')
    await useWorkspaceStore.getState().load()
    expect(useWorkspaceStore.getState().activeId).toBe('B')

    useWorkspaceStore.setState({ activeId: 'silinen' })
    setActiveWorkspaceId('yok')
    await useWorkspaceStore.getState().load()
    expect(useWorkspaceStore.getState().activeId).toBe('w-def')
  })

  it('ilk açılışta (sekmede seçim yok) tarayıcı belleğindeki alan kullanılır', async () => {
    pulled = [ws('w-def', true), ws('B', false)]
    setActiveWorkspaceId('B')
    await useWorkspaceStore.getState().load()
    expect(useWorkspaceStore.getState().activeId).toBe('B')
  })
})
