import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./ignore-cloud', async importOriginal => ({
  ...(await importOriginal<typeof import('./ignore-cloud')>()),
  pullDecisions: async () => { await onPull?.(); return { uid: 'u', rows: [...cloud.values()] } },
  currentUserId: async () => 'u',
  pushDecisions: async (_uid: string, ids: readonly string[], all: Record<string, { on: boolean; at: string }>) => {
    for (const id of ids) cloud.set(id, { id, ignored: all[id].on, updatedAt: all[id].at })
  },
}))

let onPull: (() => void) | null = null
const cloud = new Map<string, { id: string; ignored: boolean; updatedAt: string }>()
const store = new Map<string, string>()
const win = new EventTarget()
vi.stubGlobal('window', win)
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: (k: string) => { store.delete(k) },
})

const { _resetHealthDismissCache, clearHealthDecisions, ignoreFindings, syncHealthDecisions, unignoreFindings } = await import('./dismiss')
const { STORAGE_CLEARED_EVENT } = await import('@/lib/storage-cleared')
const wipe = () => { store.clear(); win.dispatchEvent(new Event(STORAGE_CLEARED_EVENT)) }
const saved = () => JSON.parse(store.get('fintrack:health-decisions') ?? '{}') as Record<string, { on: boolean }>

describe('"Sorun değil" deposu', () => {
  beforeEach(() => { onPull = null; cloud.clear(); store.clear(); _resetHealthDismissCache() })

  it('eşitlemeden önce verilmiş kararlar kaybolmaz, buluta taşınır', async () => {
    store.set('fintrack:health-ignored', '["kurus:g1"]')
    store.set('fintrack:regroup-ignored', '["kart|netflix"]')
    await syncHealthDecisions()
    expect([...cloud.values()].map(r => [r.id, r.ignored])).toEqual([['kurus:g1', true], ['taksit-degil:kart|netflix', true]])
  })
  it('gizle → yeniden göster buluta son haliyle gider', async () => {
    ignoreFindings(['kurus:g1'])
    await syncHealthDecisions()
    expect(cloud.get('kurus:g1')?.ignored).toBe(true)
    await new Promise(r => setTimeout(r, 5))
    unignoreFindings(['kurus:g1'])
    await syncHealthDecisions()
    expect(cloud.get('kurus:g1')?.ignored).toBe(false)
    expect(saved()['kurus:g1'].on).toBe(false)
  })
  it('tüm verileri silince eski kararlar geri yazılmaz', async () => {
    store.set('fintrack:health-ignored', '["kurus:g1"]')
    await syncHealthDecisions()
    cloud.clear()
    clearHealthDecisions()
    await syncHealthDecisions()
    expect(cloud.size).toBe(0)
  })
  it('saati ileri bir cihazın kararından sonra verilen karar da geçerlidir', async () => {
    cloud.set('kurus:g1', { id: 'kurus:g1', ignored: true, updatedAt: '2099-01-01T00:00:00+00:00' })
    await syncHealthDecisions()
    unignoreFindings(['kurus:g1'])
    await syncHealthDecisions()
    expect(cloud.get('kurus:g1')?.ignored).toBe(false)
  })
  it('hesap değişince önceki hesabın kararları yeni hesaba gitmez', async () => {
    ignoreFindings(['kurus:g1'])
    await syncHealthDecisions()
    cloud.clear() // yeni hesabın bulutu
    wipe()
    await syncHealthDecisions()
    expect(cloud.size).toBe(0)
  })
  it('eşitleme sürerken çıkış yapılırsa sonuç cihaza yazılmaz', async () => {
    cloud.set('kurus:g1', { id: 'kurus:g1', ignored: true, updatedAt: '2026-12-24T10:00:00.000Z' })
    onPull = wipe
    await syncHealthDecisions()
    expect(saved()).toEqual({})
  })
})
