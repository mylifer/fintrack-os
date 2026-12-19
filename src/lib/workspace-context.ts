/* ── Çalışma alanı bağlamı ────────────────────────────────────────────────
   Bellek-içi tekil (singleton) + localStorage kalıcılığı. Kasıtlı olarak
   store/engine katmanlarından hiçbir şey import ETMEZ (lib/auth.ts'in
   getUserId() rolüne benzer bir yaprak modül): sync engine hem bunu okuyup
   (yeni kayıtları damgalamak için) hem de workspace.store.ts bu modülü VE
   engine'i birlikte kullanır — engine bu modülü import ederse ve bu modül de
   engine'i import etseydi döngüsel bağımlılık oluşurdu.

   Hesap değişimi/çıkış senaryosunda ek temizlik kodu GEREKMİYOR:
   lib/auth.ts'teki clearLocalData() zaten tema hariç tüm localStorage'ı
   siliyor, bu modülün anahtarı da otomatik silinir. */

const ACTIVE_KEY = 'fintrack.activeWorkspaceId'

let activeWorkspaceId: string | null = null
let defaultWorkspaceId: string | null = null

/* ── Tüm alanlar (birleşik, salt okunur görünüm) ─────────────────────────
   Alan menüsündeki "Tüm alanlar" seçimi gerçek bir alan değildir: aktif alan
   bu işarete ayarlanınca her satır "aktif alanda" sayılır (store'lar bütün
   alanların verisini yükler) ve yerel yazma katmanı (sync/engine
   assertWritable) workspaces dışındaki HER yazmayı reddeder. Yeni satır bu
   işaretle damgalanamaz; bakım yazmaları da (maintenanceWritesAllowed) koşmaz.
   Alan kimlikleri UUID olduğu için gerçek bir alanla çakışmaz. */
export const ALL_WORKSPACES = 'all-workspaces'

/** Alanların sırası (varsayılan önce) — birleşik görünümde aynı adlı
 *  kategorilerden hangisinin kalacağını belirler. workspace.store yazar. */
let workspaceOrder: string[] = []
export function getWorkspaceOrder(): string[] { return workspaceOrder }
export function setWorkspaceOrder(ids: string[]): void { workspaceOrder = [...ids] }

export function isAllWorkspaces(id: string | null | undefined = activeWorkspaceId): boolean {
  return id === ALL_WORKSPACES
}

export function getActiveWorkspaceId(): string | null {
  return activeWorkspaceId
}

export function setActiveWorkspaceId(id: string | null): void {
  activeWorkspaceId = id
  if (typeof window === 'undefined') return
  try {
    if (id) localStorage.setItem(ACTIVE_KEY, id)
    else localStorage.removeItem(ACTIVE_KEY)
  } catch { /* storage kapalı */ }
}

export function getPersistedActiveWorkspaceId(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return localStorage.getItem(ACTIVE_KEY)
  } catch {
    return null
  }
}

export function getDefaultWorkspaceId(): string | null {
  return defaultWorkspaceId
}

export function setDefaultWorkspaceId(id: string | null): void {
  defaultWorkspaceId = id
}

/** Bir satırın VERİLEN çalışma alanına ait olup olmadığını söyler. workspaceId
 *  taşımayan (legacy) satırlar varsayılan çalışma alanına ait sayılır. */
export function rowInWorkspace(row: { workspaceId?: string | null }, workspaceId: string | null): boolean {
  if (workspaceId === ALL_WORKSPACES) return true
  const owner = row.workspaceId ?? defaultWorkspaceId
  return owner === workspaceId
}

/** Bir satırın AKTİF çalışma alanına ait olup olmadığını söyler. */
export function rowInActiveWorkspace(row: { workspaceId?: string | null }): boolean {
  return rowInWorkspace(row, activeWorkspaceId)
}

/* ── Paylaşılan alanlar (0021) ────────────────────────────────────────────
   Üyesi olduğum ama SAHİBİ OLMADIĞIM alanlar. Eşitleme motoru buluttan
   "user_id = ben VEYA workspaceId bu kümede" satırlarını çeker (RLS'e ek
   savunma katmanı). Çevrimdışı açılışta da bilinsin diye localStorage'da
   tutulur; çıkışta clearLocalData ile silinir. */

const MEMBER_KEY = 'fintrack.memberWorkspaceIds'
let memberWorkspaceIds: string[] | null = null

export function getMemberWorkspaceIds(): string[] {
  if (memberWorkspaceIds) return memberWorkspaceIds
  if (typeof window === 'undefined') return []
  try {
    const parsed = JSON.parse(localStorage.getItem(MEMBER_KEY) ?? '[]')
    memberWorkspaceIds = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    memberWorkspaceIds = []
  }
  return memberWorkspaceIds
}

export function setMemberWorkspaceIds(ids: string[]): void {
  memberWorkspaceIds = [...new Set(ids)].sort()
  if (typeof window === 'undefined') return
  try { localStorage.setItem(MEMBER_KEY, JSON.stringify(memberWorkspaceIds)) } catch { /* storage kapalı */ }
}

/* ── Salt okuma alanları (0028) ───────────────────────────────────────────
   "viewer" rolüyle üyesi olduğum alanlar. Yerel yazma katmanı (sync/engine)
   bu kümedeki alana dokunan her yazmayı outbox'a girmeden reddeder. Üyelik
   listesiyle aynı desen: çevrimdışı açılışta da bilinsin diye localStorage'da,
   çıkışta clearLocalData ile silinir. Sunucu 0028'siz ise küme boş kalır
   (rol yok → herkes editör, eskisi gibi). */

const READONLY_KEY = 'fintrack.readOnlyWorkspaceIds'
let readOnlyWorkspaceIds: string[] | null = null

export function getReadOnlyWorkspaceIds(): string[] {
  if (readOnlyWorkspaceIds) return readOnlyWorkspaceIds
  if (typeof window === 'undefined') return []
  try {
    const parsed = JSON.parse(localStorage.getItem(READONLY_KEY) ?? '[]')
    readOnlyWorkspaceIds = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    readOnlyWorkspaceIds = []
  }
  return readOnlyWorkspaceIds
}

export function setReadOnlyWorkspaceIds(ids: string[]): void {
  readOnlyWorkspaceIds = [...new Set(ids)].sort()
  if (typeof window === 'undefined') return
  try { localStorage.setItem(READONLY_KEY, JSON.stringify(readOnlyWorkspaceIds)) } catch { /* storage kapalı */ }
}

export function isWorkspaceReadOnly(id: string | null | undefined): boolean {
  return !!id && getReadOnlyWorkspaceIds().includes(id)
}

/** Kendiliğinden bakım yazmaları (yüklemedeki göçler, varsayılanlar, onarım
 *  geçişleri) AKTİF alana yazabilir mi? Salt okuma alanında (0028) bakım hiç
 *  denenmez — kullanıcı eylemi olmadığından bildirim de çıkmamalı. Kullanıcı
 *  yazmaları bu kapıdan geçmez; onları engine'deki kilit reddeder ve bildirir. */
export function maintenanceWritesAllowed(): boolean {
  return !isAllWorkspaces() && !isWorkspaceReadOnly(activeWorkspaceId)
}
