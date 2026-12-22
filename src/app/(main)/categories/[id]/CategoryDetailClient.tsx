'use client'

import { useSettledRecurring } from '@/store/recurring-settled'
import { useState, useMemo, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { useCategoryStore, useTransactionStore, useSettingsStore } from '@/store'
import { projectPlannedTransactions } from '@/lib/utils/planned'
import { isFutureDate } from '@/components/transactions/views/shared'
import { today } from '@/lib/utils/date'
import { CategoryIcon } from '@/components/categories/CategoryIcon'
import dynamic from 'next/dynamic'
import { TransactionList } from '@/components/transactions/TransactionList'
import { FlowOverview } from '@/components/overview/FlowOverview'
import { BatchEditDrawer } from '@/components/transactions/BatchEditDrawer'
import { useTxSelection } from '@/lib/hooks/useTxSelection'
import { useWorkspaceSwitchFallback } from '@/lib/hooks/useWorkspaceSwitchFallback'
import { SelectField } from '@/components/ui/Select'
import { compareCategoriesByName, categorySubtreeHeight } from '@/lib/utils/categories'
import { suggestCategoryIcon, isPlaceholderIcon } from '@/lib/category-icon-suggest'
import { DEFAULT_COLOR } from '@/lib/category-palette'
import { isFlowTx, listTypeOf } from '@/lib/utils/calculations'
import { collapseInstallments } from '@/lib/utils/installments'
import { expandByCategory, txCategoryIds } from '@/lib/utils/categorySplits'

// Tabler'ın tüm ikon seti (~500 KB gzip) yalnız seçici açıldığında yüklenir
const CategoryIconPicker = dynamic(
  () => import('@/components/categories/CategoryIconPicker').then(m => m.CategoryIconPicker),
  { ssr: false, loading: () => <div className="h-10 rounded-xl border border-border bg-muted/40 animate-pulse" aria-hidden /> },
)

interface Props { id: string }

export default function CategoryDetailClient({ id }: Props) {
  const router       = useRouter()
  const categories   = useCategoryStore(s => s.categories)
  const ready        = useCategoryStore(s => s.ready)
  const update       = useCategoryStore(s => s.update)
  const transactions = useTransactionStore(s => s.transactions)
  const recurring    = useSettledRecurring().recurring
  // İşlemler ve hesap detayıyla ORTAK ayar: bir yerde açılan kutu her yerde açık
  const showFuture    = useSettingsStore(s => s.showFutureTxs)
  const setShowFuture = useSettingsStore(s => s.setShowFutureTxs)

  const cat = categories.find(c => c.id === id)

  /* ── Filter state ── */
  const [search,     setSearch]     = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  // Toplu düzenleme seçimi — filtre değişince temizlenir
  const sel = useTxSelection(`${search}|${typeFilter}|${showFuture}`)

  /* ── Helpers ── */
  const getLevel = useCallback((catId: string): 0 | 1 | 2 => {
    const c = categories.find(x => x.id === catId)
    if (!c?.parentId) return 0
    const p = categories.find(x => x.id === c.parentId)
    return p?.parentId ? 2 : 1
  }, [categories])

  /* Ancestor chain */
  const ancestors = useMemo(() => {
    const chain: typeof categories = []
    let cur = cat?.parentId ? categories.find(c => c.id === cat.parentId) : undefined
    while (cur) {
      chain.unshift(cur)
      cur = cur.parentId ? categories.find(c => c.id === cur!.parentId) : undefined
    }
    return chain
  }, [cat, categories])

  /* All descendants */
  const descendantIds = useMemo(() => {
    if (!cat) return new Set<string>()
    const walk = (cid: string): string[] =>
      [cid, ...categories.filter(c => c.parentId === cid).flatMap(c => walk(c.id))]
    return new Set(walk(cat.id))
  }, [cat, categories])

  /* Direct children */
  const children = useMemo(
    () => categories.filter(c => c.parentId === id).sort(compareCategoriesByName),
    [categories, id],
  )

  /* Transactions */
  // Liste TAM işlem satırlarını gösterir: bölünmüş bir işlem paylarından biri
  // bu kategoriye düşüyorsa satır tamamıyla listelenir (tıklanınca düzenleme
  // açar). Başlıktaki toplam ise yalnızca bu kategoriye düşen PAYI sayar; Miktar
  // sütunu da bu payı (kategori + alt kategoriler) ana tutar olarak gösterir,
  // işlemin toplamı altında küçük yazılır (focusCategoryIds).
  const catTxs = useMemo(
    () => transactions
      .filter(t => {
        if (!txCategoryIds(t).some(cid => descendantIds.has(cid))) return false
        if (typeFilter && listTypeOf(t) !== typeFilter) return false
        if (search && !t.description.toLowerCase().includes(search.toLowerCase())) return false
        return true
      })
      .sort((a, b) => b.date.localeCompare(a.date)),
    [transactions, descendantIds, typeFilter, search],
  )

  // Planlanan gelecek işlemler (tekrarlayan şablonlardan, 12 ay ileri) — bu
  // kategori ağacına düşenler, listeyle aynı tür/arama süzgecinden geçer.
  const projectedTxs = useMemo(() => {
    if (!showFuture) return []
    return projectPlannedTransactions({
      recurring,
      periodType:  'all',
      periodEnd:   '',
      todayStr:    today(),
      existingIds: new Set(transactions.map(t => t.id)),
    }).filter(t => {
      if (!txCategoryIds(t).some(cid => descendantIds.has(cid))) return false
      if (typeFilter && listTypeOf(t) !== typeFilter) return false
      if (search && !t.description.toLowerCase().includes(search.toLowerCase())) return false
      return true
    })
  }, [showFuture, recurring, transactions, descendantIds, typeFilter, search])
  const projectedIds = useMemo(() => new Set(projectedTxs.map(t => t.id)), [projectedTxs])

  // Kutu kapalıyken yalnız planlananlar değil, deftere kaydedilmiş gelecek
  // tarihli işlemler (ileri tarihli fatura, gelecek taksit) de gizlenir.
  const listTxs = useMemo(
    () => (showFuture ? [...catTxs, ...projectedTxs] : catTxs.filter(t => !isFutureDate(t.date))),
    [showFuture, catTxs, projectedTxs],
  )

  // Başlıktaki Toplam + İşlem sayısı AYNI akış kuralıyla (isFlowTx) ve tüm-zaman
  // kapsamıyla hesaplanır: onay bekleyen/gelecek, mutabakat ghost'u ve yatırım
  // anaparası hariç, arama/tür kutusundan bağımsız (o yalnız listeyi süzer) →
  // Dashboard/Raporlar akış kapsamıyla tutarlı, toplam↔sayaç aynı kümeden.
  // collapseInstallments: taksitli alışverişler Raporlar ile aynı "satın alma
  // ayına toplu yaz" kuralıyla sayılır — LİSTE (`catTxs`, ham) buna dahil değil.
  const flowCatTxs = useMemo(
    () => expandByCategory(collapseInstallments(transactions))
      .filter(t => t.categoryId && descendantIds.has(t.categoryId) && isFlowTx(t)),
    [transactions, descendantIds],
  )
  /* ── Parent options for the two-dropdown edit form ── */
  // Derinlik koruması (CategoryEditModal ile aynı kural): en fazla 3 seviye
  // (0,1,2). Alt kategorisi olan bir kategoriyi daha derine taşımak torunları
  // 4. seviyeye iterdi → yeni seviye + alt ağaç yüksekliği 2'yi aşamaz.
  const subtreeHeight = useMemo(
    () => cat ? categorySubtreeHeight(cat.id, categories) : 0,
    [cat, categories],
  )

  const l0Options = useMemo(() => {
    if (!cat || 1 + subtreeHeight > 2) return []
    return categories
      .filter(c => c.scope === cat.scope && !c.isArchived && getLevel(c.id) === 0 && !descendantIds.has(c.id))
      .sort(compareCategoriesByName)
      .map(c => ({ id: c.id, label: c.name }))
  }, [cat, categories, descendantIds, getLevel, subtreeHeight])

  const l1Options = useMemo(() => {
    if (!cat || 2 + subtreeHeight > 2) return []
    return categories
      .filter(c => c.scope === cat.scope && !c.isArchived && getLevel(c.id) === 1 && !descendantIds.has(c.id))
      .sort(compareCategoriesByName)
      .map(c => {
        const parent = categories.find(p => p.id === c.parentId)
        return { id: c.id, label: `${c.name} (${parent?.name ?? ''})` }
      })
  }, [cat, categories, descendantIds, getLevel, subtreeHeight])

  /* ── Edit state ── */
  const [editing,      setEditing]      = useState(false)
  const [editName,     setEditName]     = useState('')
  const [editIcon,     setEditIcon]     = useState('')
  const [editColor,    setEditColor]    = useState('')
  const [editParentL0, setEditParentL0] = useState('')
  const [editParentL1, setEditParentL1] = useState('')
  /* Ad değişince simge/renk yalnızca kategori hâlâ varsayılan görünümdeyse
     (yer tutucu ikon + hiç değiştirilmemiş renk) otomatik güncellenir; bilinçli
     bir seçim yeniden adlandırma yüzünden ezilmez. Seçiciye elle dokunulduğu
     anda kilitlenir. CategoryEditModal ile aynı kural. */
  const [iconLocked,   setIconLocked]   = useState(true)

  function startEdit() {
    if (!cat) return
    const level = getLevel(cat.id)
    setEditName(cat.name)
    setEditIcon(cat.icon)
    setEditColor(cat.color)
    setEditParentL0(level === 1 ? (cat.parentId ?? '') : '')
    setEditParentL1(level === 2 ? (cat.parentId ?? '') : '')
    setIconLocked(!(isPlaceholderIcon(cat.icon) && cat.color === DEFAULT_COLOR))
    setEditing(true)
  }

  function applyEditName(next: string) {
    setEditName(next)
    if (iconLocked || !cat) return
    const s = suggestCategoryIcon(next, cat.scope)
    setEditIcon(s.icon)
    setEditColor(s.color)
  }

  function pickL0(id: string) { setEditParentL0(id); setEditParentL1('') }
  function pickL1(id: string) { setEditParentL1(id); setEditParentL0('') }

  async function saveEdit() {
    if (!cat || !editName.trim()) return
    const parentId = editParentL1 || editParentL0 || undefined
    // Seçenekler zaten süzülü; yine de geçersiz bir hedefe (4. seviye) yazma.
    const newLevel = parentId ? getLevel(parentId) + 1 : 0
    if (newLevel + subtreeHeight > 2) return
    await update(cat.id, {
      name:     editName.trim(),
      icon:     editIcon || 'package',
      color:    editColor || '#6366F1',
      parentId,
    })
    setEditing(false)
  }

  // Alan değişince bu kategori yeni alanda yoksa aynı adlı (aynı kapsamdaki)
  // kategoriye, yoksa Kategoriler'e geç
  const redirecting = useWorkspaceSwitchFallback(cat, ready, {
    candidates: categories.filter(c => !c.isArchived),
    listHref:   '/categories',
    hrefFor:    c => `/categories/${c.id}`,
    keyOf:      c => `${c.scope}:${c.name}`,
  })

  /* ── Not found ── */
  // Store yüklenmeden "Kategori bulunamadı" gösterme (ilk render'da liste boş)
  if ((!ready && !cat) || redirecting) return null
  if (!cat) {
    return (
      <div className="flex flex-col h-full">
        <div className="flex items-center gap-3 px-6 py-5 border-b border-border">
          <button onClick={() => router.push('/categories')}
            className="text-muted-foreground hover:text-foreground transition-colors text-sm">
            ← Kategoriler
          </button>
        </div>
        <div className="flex-1 flex items-center justify-center text-muted-foreground text-sm">
          Kategori bulunamadı.
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full">
      {/* ── Header / breadcrumb ── */}
      <div className="flex items-center gap-2 px-6 py-4 border-b border-border bg-background sticky top-[var(--safe-top)] z-30 flex-shrink-0 flex-wrap">
        <button onClick={() => router.push('/categories')}
          className="flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors text-sm flex-shrink-0">
          <svg fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24" width={15} height={15}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" />
          </svg>
          Kategoriler
        </button>

        {ancestors.map(anc => (
          <span key={anc.id} className="flex items-center gap-2 flex-shrink-0">
            <span className="text-border text-xs">›</span>
            <button onClick={() => router.push(`/categories/${anc.id}`)}
              className="text-sm text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1">
              <CategoryIcon icon={anc.icon} color={anc.color} size={11} />
              {anc.name}
            </button>
          </span>
        ))}

        <span className="text-border text-xs flex-shrink-0">›</span>

        <div className="flex items-center gap-2 flex-1 min-w-0">
          <CategoryIcon icon={cat.icon} color={cat.color} size={13} />
          <span className="text-sm font-semibold text-foreground truncate">{cat.name}</span>
          {cat.isSystem && <span className="text-xs text-muted-foreground/50">sistem</span>}
        </div>

      </div>

      {/* ── Edit form ── */}
      {editing && (
        <div className="flex items-center gap-2 px-6 py-3 bg-accent/20 border-b border-border flex-shrink-0 flex-wrap">
          <CategoryIconPicker icon={editIcon} color={editColor}
            onChange={(ico, col) => { setEditIcon(ico); setEditColor(col); setIconLocked(true) }} />

          <input type="text" value={editName} autoFocus
            onChange={e => applyEditName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') saveEdit() }}
            className="flex-1 min-w-[140px] text-sm border border-border rounded-lg px-3 h-9 bg-background focus:outline-none focus:border-primary" />

          {/* Üst Kategori (L0) */}
          {l0Options.length > 0 && (
            <SelectField
              value={editParentL0}
              onChange={e => pickL0(e.target.value)}
              options={[
                { value: '', label: 'Üst kategori' },
                ...l0Options.map(o => ({ value: o.id, label: o.label })),
              ]}
              className="w-fit max-w-[160px] flex-shrink-0 rounded-lg bg-background text-xs"
            />
          )}

          {/* Alt Kategori (L1) */}
          {l1Options.length > 0 && (
            <SelectField
              value={editParentL1}
              onChange={e => pickL1(e.target.value)}
              options={[
                { value: '', label: 'Alt kategori' },
                ...l1Options.map(o => ({ value: o.id, label: o.label })),
              ]}
              className="w-fit max-w-[160px] flex-shrink-0 rounded-lg bg-background text-xs"
            />
          )}

          <button onClick={saveEdit} disabled={!editName.trim()}
            className="px-3 h-9 bg-primary text-primary-foreground rounded-lg text-xs font-medium disabled:opacity-40 hover:bg-primary/85 transition-colors flex-shrink-0">
            Kaydet
          </button>
          <button onClick={() => setEditing(false)}
            className="px-2.5 h-9 border border-border rounded-lg text-xs text-muted-foreground hover:text-foreground transition-colors flex-shrink-0">
            İptal
          </button>
        </div>
      )}

      {/* ── Özet (etiket sayfasıyla ortak: FlowOverview) ── */}
      {/* Tutarlar bu kategoriye (ve alt kategorilerine) düşen PAYlardır;
          işlem sayısı bölünmüş satırları tek sayar. */}
      <FlowOverview
        testId="category-stats"
        txs={flowCatTxs}
        heading={
          <div className="flex items-center gap-2 min-w-0">
            <CategoryIcon icon={cat.icon} color={cat.color} size={16} />
            <h1 className="text-base font-semibold text-foreground truncate">{cat.name}</h1>
            {cat.isSystem && <span className="text-xs text-muted-foreground">sistem</span>}
            {!editing && (
              <button
                type="button"
                onClick={startEdit}
                aria-label="Kategoriyi düzenle"
                title="Kategoriyi düzenle"
                className="flex-shrink-0 size-7 rounded-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
              >
                <svg fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24" width={14} height={14}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125" />
                </svg>
              </button>
            )}
          </div>
        }
      />

      {/* ── Children chips ── */}
      {children.length > 0 && (
        <div className="px-6 py-3 border-b border-border bg-background flex-shrink-0">
          <div className="text-xs font-medium text-muted-foreground mb-2">Alt kategoriler · {descendantIds.size - 1}</div>
          <div className="flex flex-wrap gap-1.5">
            {children.map(child => (
              <button key={child.id} onClick={() => router.push(`/categories/${child.id}`)}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-border text-xs font-medium text-foreground hover:bg-accent transition-colors">
                <CategoryIcon icon={child.icon} color={child.color} size={11} />
                {child.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Search + type filter ── */}
      <div className="flex items-center gap-2 px-6 py-3 border-b border-border flex-shrink-0">
        <input
          type="text"
          placeholder="İşlem ara..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="flex-1 min-w-32 text-sm bg-background px-4 py-2 rounded-xl border border-transparent focus:border-border outline-none placeholder:text-muted-foreground/60 text-foreground"
        />
        <SelectField
          value={typeFilter}
          onChange={e => setTypeFilter(e.target.value)}
          options={[
            { value: '',         label: 'Tüm Türler' },
            { value: 'expense',  label: 'Gider' },
            { value: 'income',   label: 'Gelir' },
            { value: 'transfer', label: 'Transfer' },
          ]}
          className="w-fit bg-card text-xs"
        />
        <label className="flex items-center gap-2 cursor-pointer select-none whitespace-nowrap pl-1">
          <input
            type="checkbox"
            checked={showFuture}
            onChange={e => setShowFuture(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-input accent-primary cursor-pointer"
          />
          <span className="text-xs font-medium text-muted-foreground">Gelecek işlemler</span>
        </label>
      </div>

      {/* ── Transactions ── */}
      {/* Standart işlem tablosu (İşlemler sayfasıyla aynı: çerçeve + Ekstre/Liste) */}
      <div className="flex-1 px-4 pt-4 pb-28 lg:px-6 lg:pb-6">
        <TransactionList
          dense
          heightClass="h-[calc(100dvh-160px)]"
          pageScroll
          transactions={listTxs}
          projectedIds={projectedIds}
          focusCategoryIds={descendantIds}
          showAccount
          emptyTitle="İşlem bulunamadı"
          emptyDescription={search || typeFilter ? 'Filtreyle eşleşen işlem yok.' : 'Bu kategoriye ait henüz işlem yok.'}
          selectable
          selectedIds={sel.selectedIds}
          onToggleSelect={sel.toggle}
          onSelectMany={sel.selectMany}
        />
      </div>

      <BatchEditDrawer selectedIds={sel.list} onClose={sel.clear} />
    </div>
  )
}
